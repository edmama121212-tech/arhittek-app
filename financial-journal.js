/* Server-confirmed balances and explicit owner-approved financial allocations. */
(()=>{
'use strict';
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(Number(n)||0);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v)||0,round=v=>Math.round(v*100)/100,$=id=>document.getElementById(id);
const active=()=>typeof state!=='undefined'&&state.financialJournal?.active===true;
const owner=()=>typeof isOwner==='function'&&isOwner();
const ready=()=>owner()&&state.financialDataReady&&!state.financialDataError&&!loadAllInFlight;
const total=b=>round(Object.values(b||{}).reduce((a,v)=>a+num(v),0));
function valid(j){return j?.version===1&&typeof j.active==='boolean'&&Number.isSafeInteger(j.revision)&&j.balances&&Array.isArray(j.operations);}
function budget(s){
 const b=s.financialJournal.balances,sum=prefix=>round(Object.entries(b).filter(([k])=>k.startsWith(prefix)).reduce((a,[,v])=>a+num(v),0));
 const projects=(s.financialProjects||s.projects||[]).map(p=>({id:p.id,name:p.name,projectHeld:num(b['project:'+p.id]),costsHeld:num(b['costs:'+p.id]),teamHeld:sum('team:'+p.id+':'),
  construction:window.ARHITTEKCash.constructionProject(s,p),completed:/заверш/i.test((s.statuses||[]).find(x=>x.id===p.status_id)?.name||''),team:Object.entries(b).filter(([k])=>k.startsWith('team:'+p.id+':')).map(([k,v])=>({employeeId:k.split(':')[2],month:k.split(':')[3],remaining:num(v),due:num(v),paid:0})),companyContribution:0,openingProjectFunds:0,receivedAfterSnapshot:0,amortization:0,directPaidAfterSnapshot:0,teamPaidAfterSnapshot:0}));
 return {cashBalance:total(b),companyReserve:num(b.reserve),available:num(b.reserve),amortization:num(b.amortization),projectsHeld:sum('project:'),teamHeld:sum('team:'),costsHeld:round(sum('costs:')+sum('obligation:')),constructionHeld:projects.filter(p=>p.construction).reduce((a,p)=>a+p.projectHeld,0),projects,warnings:[],countedCash:true,releasedOpeningFunds:0,openingFundsUsed:0};
}
async function rpc(name,args){const r=await sb.rpc(name,args);if(r.error)throw Object.assign(new Error(r.error.message||'Не удалось подтвердить операцию'),{code:r.error.code});return r.data;}
let modal=null,busy=false;
function field(label,id,value='',type='number'){
 if(id==='journalReason')return '<label class="field">'+esc(label)+'<textarea id="journalReason" rows="3">'+esc(value)+'</textarea></label>';
 return '<label class="field">'+esc(label)+'<input id="'+id+'" type="'+type+'" '+(type==='number'?'step="0.01" min="0" ':'')+'value="'+esc(value)+'"></label>';}
function sheet(title,html,save,retry=null){
 if(!ready())return showToast('Сначала обновите финансовые данные');
 if(modal)modal.remove();modal=document.createElement('div');modal.className='sheet-overlay active';modal.id='financialJournalSheet';
 modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');modal.setAttribute('aria-labelledby','financialJournalHeading');
 modal.innerHTML='<div class="sheet" style="max-width:760px"><h3 id="financialJournalHeading">'+esc(title)+'</h3>'+html+'<p id="journalFormError" role="alert" style="color:var(--red)"></p><button class="btn btn-primary" id="journalConfirm">Подтвердить</button><button class="btn btn-secondary" id="journalCancel">Закрыть</button></div>';
 document.body.appendChild(modal);$('journalCancel').onclick=()=>{if(!busy){modal.remove();modal=null;}};
 const operation=retry?.pending?.operation||crypto.randomUUID(),actor={employee:session.employeeId,token:session.token};let lockedPayload=retry?.pending?.proposal||null;
 $('journalConfirm').onclick=async()=>{if(busy||!ready()||actor.employee!==session?.employeeId||actor.token!==session?.token)return;busy=true;$('journalConfirm').disabled=true;$('journalFormError').textContent='';try{
  const proposal=retry?.pending?.proposal||await save();
  // Keep the same request through uncertain delivery; changed payload requires a new review.
  if(lockedPayload&&JSON.stringify(lockedPayload)!==JSON.stringify(proposal))throw new Error('Предыдущая отправка могла сохраниться. Закройте форму и обновите журнал перед изменением суммы.');
  lockedPayload=proposal;
  if(retry)sessionStorage.setItem(retry.key,JSON.stringify({operation,proposal}));
  const j=await rpc('confirm_financial_operation',{p_command:proposal.command,p_payload:proposal.payload,p_operation:operation,p_revision:proposal.revision});
  if(actor.employee!==session?.employeeId||actor.token!==session?.token||!owner())return;
  if(!valid(j))throw new Error('Сервер не подтвердил полный остаток');state.financialJournal=j;
  if(retry)sessionStorage.removeItem(retry.key);
  modal.remove();modal=null;await loadAll();showToast(proposal.successMessage||'Финансовая операция подтверждена');
 }catch(e){
  if(retry&&/^(22|23|40|42)/.test(String(e.code||''))){sessionStorage.removeItem(retry.key);lockedPayload=null;}
  if(actor.employee===session?.employeeId&&actor.token===session?.token&&$('journalFormError'))$('journalFormError').textContent=e.message;
 }finally{busy=false;if($('journalConfirm'))$('journalConfirm').disabled=false;}};
}
const reasonField=()=>field('Причина / комментарий','journalReason','','text');
function positive(id){const raw=$(id).value;if(raw==='')throw new Error('Заполните все суммы');const v=Number(raw);if(!Number.isFinite(v)||v<0||Math.abs(round(v)-v)>1e-8)throw new Error('Суммы должны быть неотрицательными, до копейки');return v;}
function reason(){const s=$('journalReason').value.trim();if(s.length<3)throw new Error('Укажите причину');return s;}
function teamFields(rows,prefix){return rows.map((r,i)=>'<div class="card">'+esc(findEmployee(r.employee)?.name||'Сотрудник')+' · '+esc(r.month)+field('Осталось зарезервировать',prefix+i,r.amount)+'</div>').join('');}
function extraTeamEditor(projects){
 const host=$('journalExtraTeam');if(!host)return ()=>[];
 const add=document.createElement('button');add.type='button';add.className='btn btn-secondary';add.textContent='Добавить обязательство сотруднику';host.appendChild(add);
 add.onclick=()=>{const row=document.createElement('div');row.className='card journal-extra-team';row.innerHTML='<label class="field">Проект<select data-team-project>'+projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('')+'</select></label><label class="field">Сотрудник<select data-team-employee>'+state.employees.map(e=>'<option value="'+esc(e.id)+'">'+esc(e.name)+'</option>').join('')+'</select></label><label class="field">Месяц<input data-team-month type="month" value="'+ARHITTEKCash.day().slice(0,7)+'"></label><label class="field">Осталось выплатить<input data-team-amount type="number" min="0" step="0.01"></label><button type="button" class="btn btn-secondary" data-team-remove>Убрать строку</button>';host.insertBefore(row,add);row.querySelector('[data-team-remove]').onclick=()=>row.remove();};
 return ()=>[...host.querySelectorAll('.journal-extra-team')].map(row=>{const raw=row.querySelector('[data-team-amount]').value,amount=Number(raw),month=row.querySelector('[data-team-month]').value;if(raw===''||!Number.isFinite(amount)||amount<0||round(amount)!==amount||!month)throw new Error('Заполните месяц и сумму добавленных обязательств');return {project:row.querySelector('[data-team-project]').value,employee:row.querySelector('[data-team-employee]').value,month,amount};});
}
function pendingButton(){return '<div class="card" id="journalPending"><h3>Переход на подтверждённый журнал</h3><p class="note">Сначала сверьте все деньги и обязательства. Показанный сейчас резерв расчётный. Новая схема начнёт работать после вашего подтверждения.</p><button class="btn btn-primary" data-journal="activate">Сверить и включить журнал</button></div>';}
async function activate(){
 if(!ready())return;
 const first=await rpc('get_financial_journal');await loadAll();const snap=state.financialJournal;
 if(!valid(first)||!valid(snap)||snap.active||first.fingerprint!==snap.fingerprint)throw new Error('Данные изменились. Обновите и повторите сверку.');
 const old=ARHITTEKBudget.calculate(state,ARHITTEKCash.day());
 const projects=(state.financialProjects||state.projects).map(p=>{const d=old.projects.find(d=>d.id===p.id);return {id:p.id,name:p.name,funds:d?.projectHeld||0,costs:d?.costsHeld||0,team:(d?.team||[]).filter(t=>t.remaining>0&&d.teamHeld>0).map(t=>({employee:t.employeeId,month:t.month,amount:t.remaining}))};});
 const html='<p>Для начальной сверки сложите наличные и деньги на банковских счетах, включая средства заказчиков. Каждую сумму учтите один раз. Проверьте предварительный список обязательств и прежних авансов.</p>'+field('Все деньги фактически, ₽','journalCash')+field('Амортизация','journalAmort',old.amortization)+
 '<details open><summary>Деньги и обязательства по проектам</summary>'+projects.map((p,i)=>'<details class="card" '+((p.funds||p.costs||p.team.length)?'open':'')+'><summary>'+esc(p.name)+'</summary>'+field('Деньги, оставшиеся у проекта','journalFunds'+i,p.funds)+field('Неоплаченные прямые расходы','journalCosts'+i,p.costs)+teamFields(p.team,'journalTeam'+i+'-')+'</details>').join('')+'</details><div id="journalExtraTeam"></div>'+reasonField()+'<label><input type="checkbox" role="switch" id="journalChecked"> Я сверил деньги, авансы и обязательства по всем проектам</label><p id="journalOpeningPreview" class="note"></p>';
 let extra=()=>[];
 sheet('Начальная сверка',html,async()=>{
  if(!$('journalChecked').checked)throw new Error('Подтвердите сверку денег и обязательств');
  return {command:'activate',revision:snap.revision,payload:{reason:reason(),confirmed:true,fingerprint:snap.fingerprint,cash:positive('journalCash'),amortization:positive('journalAmort'),projects:projects.map((p,i)=>({id:p.id,funds:positive('journalFunds'+i),costs:positive('journalCosts'+i),team:p.team.map((t,j)=>({...t,amount:positive('journalTeam'+i+'-'+j)})).concat(extra().filter(t=>t.project===p.id).map(({project,...t})=>t))}))}};
 });
 extra=extraTeamEditor(projects);
 const preview=()=>{try{let held=positive('journalAmort')+extra().reduce((a,t)=>a+t.amount,0);projects.forEach((p,i)=>{held+=positive('journalFunds'+i)+positive('journalCosts'+i);p.team.forEach((t,j)=>held+=positive('journalTeam'+i+'-'+j));});const free=positive('journalCash')-held;$('journalOpeningPreview').textContent='Свободно для расходов: '+money(Math.max(0,free))+(free<0?' · Не покрыто деньгами: '+money(-free):'');}catch(_){$('journalOpeningPreview').textContent='Введите фактическую сумму всех денег';}};modal.addEventListener('input',preview);preview();
}
async function closeProject(id){
 const first=await rpc('review_financial_project',{p_id:id});await loadAll();const check=await rpc('review_financial_project',{p_id:id});
 if(!first||!check||first.fingerprint!==check.fingerprint||first.revision!==check.revision||check.revision!==state.financialJournal.revision)throw new Error('Данные изменились. Повторите расчёт закрытия.');
 const p=state.projects.find(p=>p.id===id);if(!p)throw new Error('Проект недоступен');
 const legacyState={...state,financialJournal:null};const d=ARHITTEKBudget.calculate(legacyState,ARHITTEKCash.day()).projects.find(p=>p.id===id);
 const b=state.financialJournal.balances,team=(d?.team||[]).map(t=>({employee:t.employeeId,month:t.month,amount:t.remaining}));
 // Keep already frozen obligations visible even if the work card was changed.
 for(const [key,value] of Object.entries(b)){const parts=key.split(':');if(parts[0]==='team'&&parts[1]===id&&!team.some(t=>t.employee===parts[2]&&t.month===parts[3]))team.push({employee:parts[2],month:parts[3],amount:num(value)});}
 let extra=()=>[];
 sheet('Финансовое закрытие · '+p.name,'<p>Проверьте оставшиеся обязательства. Эти суммы фиксируются отдельно от статуса, сроков и дальнейших правок карточки.</p><p>Деньги проекта: <strong>'+money(b['project:'+id])+'</strong></p>'+teamFields(team,'journalCloseTeam')+'<div id="journalExtraTeam"></div>'+field('Осталось оплатить прямые расходы','journalCloseCosts',d?.costsHeld||num(b['costs:'+id]))+reasonField()+'<p id="journalClosePreview"></p>',async()=>({command:'close',revision:check.revision,payload:{project:id,project_fingerprint:check.fingerprint,reason:reason(),costs:positive('journalCloseCosts'),team:team.map((t,i)=>({...t,amount:positive('journalCloseTeam'+i)})).concat(extra().map(({project,...t})=>t))}}));
 extra=extraTeamEditor([p]);
 const preview=()=>{try{const existing=Object.entries(b).filter(([k])=>k==='costs:'+id||k.startsWith('team:'+id+':')).reduce((a,[,v])=>a+num(v),0);const held=extra().reduce((a,t)=>a+t.amount,0)+positive('journalCloseCosts')+team.reduce((a,t,i)=>a+positive('journalCloseTeam'+i),0);$('journalClosePreview').textContent='Изменение свободного резерва: '+money(num(b['project:'+id])+existing-held)+'. Общая сумма денег не изменится.';}catch(_){}};modal.addEventListener('input',preview);preview();
}
function accountName(k){if(k==='reserve')return 'Свободный резерв';if(k==='amortization')return 'Амортизация';const [kind,p,e,m]=k.split(':');const name=(state.financialProjects||state.projects).find(x=>x.id===p)?.name||p;return (kind==='project'?'Деньги проекта':kind==='costs'?'Расходы проекта':'Гонорар '+(findEmployee(e)?.name||'')+' '+m)+' · '+name;}
function siteFeeKey(id){return 'arhittek_site_fee_'+session.employeeId+'_'+id;}
function pendingSiteFee(id){
 try{return JSON.parse(sessionStorage.getItem(siteFeeKey(id))||'null');}catch(_){return null;}
}
function editSiteFeeTerms(id){
 const snap=state.financialJournal,agreements=snap?.workspace?.construction_fee_agreements;
 const project=state.projects.find(p=>p.id===id);
 if(!ready()||!agreements||!project||!isConstructionProject(project)||!canAccessConstructionProject(id)){
  showToast('Обновите данные объекта перед сохранением гонорара');return;
 }
 const fin=getConstructionFinancials(project),rateId='journalSiteFeeRate',amountId='journalAgreedSiteFee';
 sheet('Условия гонорара','<p>'+esc(project.name)+'</p>'+
  row('Получено компанией',fin.companyMarkupRecordedPaid)+
  '<label class="field">Способ расчёта<select id="journalSiteFeeMode"><option value="">Выберите способ</option>'+
  '<option value="percent">Процент от расходов</option><option value="fixed">Фиксированная сумма</option></select></label>'+
  '<div id="journalSiteFeePercent">'+field('Ставка от расходов, %',rateId,fin.companyMarkupRate>0||fin.feeMode==='percent'?fin.companyMarkupRate:'')+
  '<p class="note">Гонорар начисляется сверху расходов объекта. Заказчик оплачивает его отдельно.</p></div>'+
  '<div id="journalSiteFeeFixed">'+field('Весь гонорар за услуги по объекту, ₽',amountId,agreements[id]??'')+'</div>',()=>{
   const mode=$('journalSiteFeeMode').value,payload={project_id:id,mode};
   if(mode==='percent'){
    const rate=positive(rateId);
    if(rate>100)throw new Error('Укажите ставку от 0 до 100%.');
    payload.rate=rate;
   }else if(mode==='fixed'){
    const amount=positive(amountId);
    if(amount>1e12)throw new Error('Проверьте фиксированную сумму гонорара.');
    payload.amount=amount;
   }else throw new Error('Выберите способ расчёта гонорара.');
   return {command:'set_site_fee_terms',revision:snap.revision,payload,successMessage:'Условия гонорара сохранены'};
 });
 const method=$('journalSiteFeeMode'),rate=$(rateId),amount=$(amountId);
 rate.max='100';amount.max='1000000000000';
 method.value=fin.feeMode??'';
 const syncFields=()=>{
  rate.disabled=$('journalSiteFeePercent').hidden=method.value!=='percent';
  amount.disabled=$('journalSiteFeeFixed').hidden=method.value!=='fixed';
  $('journalFormError').textContent='';
 };
 method.onchange=syncFields;syncFields();
 method.focus();
 $('journalConfirm').textContent='Сохранить условия';
}
function receiveSiteFee(id){
 const project=(state.projects||[]).find(p=>p.id===id),snap=state.financialJournal;
 if(!ready()||!snap?.active||!snap.workspace?.construction_fees_received||!project||!isConstructionProject(project)||!canAccessConstructionProject(id)){
  showToast('Обновите данные объекта перед записью гонорара');return;
 }
 const from='project:'+id,available=num(snap.balances[from]),pending=pendingSiteFee(id),retry={key:siteFeeKey(id),pending};
 const directOnly=getConstructionFinancials(project).feeMode==='percent';
 if(pending){
  if(directOnly&&pending.proposal.command!=='receive_site_fee_direct'){
   showToast('Проверьте прежнюю запись в журнале. Этот гонорар заказчик оплачивает отдельно.');
   return;
  }
  const prior=pending.proposal.payload;
  sheet('Проверить запись гонорара','<p>'+esc(project.name)+'</p>'+row('Гонорар к проверке',prior.amount)+
   '<p>'+esc(fmtDate(prior.date))+' · '+esc(prior.reason)+'</p>',()=>pending.proposal,retry);
  $('journalConfirm').textContent='Проверить запись';return;
 }
 const supportsDirect=!!snap.workspace.construction_fee_sources,chooseSource=supportsDirect&&!directOnly;
 if(directOnly&&!supportsDirect){showToast('Обновите данные для записи отдельной оплаты гонорара');return;}
 if(available<=0&&!supportsDirect){showToast('На объекте нет свободных денег для выплаты гонорара');return;}
 const today=snap.workspace.as_of,start=snap.activated_at?ARHITTEKCash.day(new Date(snap.activated_at)):snap.workspace.start_date;
 const accounts=(snap.workspace.wallets||[]).filter(wallet=>wallet.active);
 const source=chooseSource?
  '<label class="field">Как получен гонорар<select id="journalSiteFeeSource"><option value="">Выберите источник</option>'+
   '<option value="direct">Заказчик оплатил отдельно</option><option value="budget" '+(available<=0?'disabled':'')+'>Получен из бюджета объекта</option></select></label>':
   directOnly?'<p class="note">Заказчик оплатил гонорар отдельно.</p>':'';
 const walletField=supportsDirect?
   '<div id="journalSiteFeeWalletField" '+(!directOnly||accounts.length===1?'hidden':'')+'><label class="field">Куда поступили деньги<select id="journalSiteFeeWallet">'+
    (accounts.length===1?'':'<option value="">Выберите счёт</option>')+accounts.map(wallet=>
    '<option value="'+esc(wallet.id)+'">'+esc(wallet.is_default?'Наличные':wallet.name)+'</option>').join('')+
    '</select></label></div>':'';
 sheet('Записать полученный гонорар','<p>'+esc(project.name)+'</p>'+source+walletField+
  field('Сумма, полученная компанией, ₽','journalSiteFeeAmount','','number')+
  field('Дата получения','journalSiteFeeDate',today,'date')+
  field('Основание выплаты','journalReason','','text'),async()=>{
   const amount=positive('journalSiteFeeAmount'),date=$('journalSiteFeeDate').value,current=state.financialJournal;
   if(!date||date>today||start&&date<start)throw new Error('Укажите фактическую дату получения в действующем периоде учёта');
   const mode=directOnly?'direct':chooseSource?$('journalSiteFeeSource').value:'budget';
   if(!mode)throw new Error('Выберите источник гонорара');
   if(amount<=0)throw new Error('Укажите полученную сумму');
   if(!canAccessConstructionProject(id)||current?.revision!==snap.revision)throw new Error('Данные объекта изменились. Откройте форму заново.');
   if(mode==='direct'){
    const wallet=$('journalSiteFeeWallet').value;
    if(!accounts.some(account=>account.id===wallet))throw new Error('Выберите счёт для поступления');
    const purpose=reason();
    return {command:'receive_site_fee_direct',revision:snap.revision,payload:{project_id:id,amount,date,wallet_id:wallet,purpose,reason:purpose}};
   }
   if(amount>available)throw new Error('Укажите сумму от 0,01 ₽ до '+money(available));
   return {command:'transfer',revision:snap.revision,payload:{from,to:'reserve',amount,date,reason:reason()}};
  },retry);
 const amount=$('journalSiteFeeAmount'),date=$('journalSiteFeeDate');
 amount.min='0.01';amount.step='0.01';date.max=today;if(start)date.min=start;
 if(chooseSource){
  $('journalSiteFeeSource').onchange=event=>{
   const mode=event.target.value;
   $('journalSiteFeeWalletField').hidden=mode!=='direct'||accounts.length===1;
   if(mode==='budget')amount.max=String(available);else amount.removeAttribute('max');
   $('journalFormError').textContent='';
  };
 }else if(!directOnly)amount.max=String(available);
 $('journalConfirm').textContent='Подтвердить получение';amount.focus();
}
function transfer(){
 const snap=state.financialJournal,b=snap.balances,projects=getFinancialProjects();
 const sites=new Set(projects.filter(isConstructionProject).map(p=>p.id));
 const sources=Object.keys(b).filter(key=>num(b[key])>0&&!key.startsWith('obligation:')&&!sites.has(key.split(':')[1]));
 if(!sources.length){showToast('Свободных денег компании для распределения нет. Гонорар за стройку записывается в карточке объекта.');return;}
 const destinations=['reserve','amortization',...projects.filter(p=>!p.deleted_at&&!sites.has(p.id)).map(p=>'project:'+p.id)];
 const select=(id,keys)=>'<select id="'+id+'">'+keys.map(k=>'<option value="'+esc(k)+'">'+esc(accountName(k))+(id==='journalFrom'?' · '+money(b[k]):'')+'</option>').join('')+'</select>';
 sheet('Распределить имеющиеся деньги','<p>Перенос между назначениями сохраняет баланс компании. Гонорар за стройку записывается в карточке объекта.</p><label class="field">Откуда'+select('journalFrom',sources)+'</label><label class="field">Куда'+select('journalTo',destinations)+'</label>'+field('Сумма','journalTransferAmount')+reasonField()+'<div class="fw-impact" id="journalTransferPreview" role="status"></div>',async()=>{
  const from=$('journalFrom').value,to=$('journalTo').value;
  if(!sources.includes(from)||!destinations.includes(to))throw new Error('Выберите источник и назначение денег компании');
  if(from===to)throw new Error('Выберите другое назначение.');
  const amount=positive('journalTransferAmount');
  if(amount<=0)throw new Error('Укажите сумму больше нуля.');
  if(amount>num(b[from]))throw new Error('Сумма превышает остаток по выбранному источнику.');
  if(state.financialJournal?.revision!==snap.revision)throw new Error('Данные изменились. Откройте распределение заново.');
  return {command:'transfer',revision:snap.revision,payload:{from,to,amount,reason:reason()}};
 });
 const source=$('journalFrom'),target=$('journalTo'),amount=$('journalTransferAmount');
 const update=()=>{
  const from=source.value,to=target.value,cents=Math.round(amount.valueAsNumber*100);
  const move=(account,change)=>accountName(account)+' '+money(b[account])+' → '+money((Math.round(num(b[account])*100)+change)/100);
  let impact='Укажите сумму для предварительного расчёта.';
  if(from===to)impact='Выберите другое назначение.';
  else if(cents>Math.round(num(b[from])*100))impact='Сумма превышает остаток по выбранному источнику.';
  else if(cents>0&&amount.validity.valid)impact=move(from,-cents)+'\n'+move(to,cents)+'\nИзменение денег компании 0 ₽';
  $('journalTransferPreview').textContent=impact;
 };
 if(source.value===target.value)target.selectedIndex=1;
 source.onchange=target.onchange=amount.oninput=update;update();
}
function reconcile(){const snap=state.financialJournal;sheet('Повторная сверка','<p>Все деньги по журналу: '+money(total(snap.balances))+'. Разница будет отдельной записью с вашей причиной и изменит свободный резерв.</p>'+field('Все деньги фактически','journalCash')+reasonField()+'<label><input type="checkbox" role="switch" id="journalChecked"> Фактическую сумму проверил</label>',async()=>{if(!$('journalChecked').checked)throw new Error('Подтвердите сверку');return {command:'reconcile',revision:snap.revision,payload:{cash:positive('journalCash'),reason:reason(),confirmed:true}};});}
async function adjustReserve(){
 if(!ready())return;
 if(state.financialJournal?.workspace?.version===2)return window.ARHITTEKFinanceWorkspace?.openTools('accounts');
 const first=await rpc('get_financial_journal');await loadAll();const snap=state.financialJournal;
 if(!ready()||!valid(snap)||first.active!==snap.active||first.revision!==snap.revision||first.fingerprint!==snap.fingerprint)throw new Error('Данные изменились. Повторите корректировку');
 const current=snap.active?budget(state):ARHITTEKBudget.calculate(state,ARHITTEKCash.day());
 const before=current.companyReserve,cash=current.cashBalance;
 sheet('Корректировать резерв','<p>Доступно только Мансуру. Деньги проектов, обязательства команде и амортизация сохранятся. Общая сумма денег изменится на разницу.</p>'+displayedBalance('Свободно для расходов',before)+field('Новый остаток резерва, ₽','journalReserve',before<0?'':before)+reasonField()+'<p id="journalReservePreview"></p><label><input type="checkbox" role="switch" id="journalChecked"> Подтверждаю сумму и причину корректировки</label>',async()=>{
  const raw=$('journalReserve').value,target=Number(raw);
  if(raw===''||!Number.isFinite(target)||target<0||target>1e12||Math.abs(round(target)-target)>1e-8)throw new Error('Укажите сумму до копейки');
  if(round(cash+target-before)<0)throw new Error('Общая сумма денег не может быть отрицательной');
  if(target===before)throw new Error('Резерв уже совпадает с указанной суммой');
  if(!$('journalChecked').checked)throw new Error('Подтвердите корректировку');
  return {command:snap.active?'adjust_reserve':'adjust_reserve_legacy',revision:snap.revision,payload:{target,reason:reason(),confirmed:true,...(snap.active?{}:{before,cash,fingerprint:snap.fingerprint})}};
 });
 $('journalReserve').required=true;
 const preview=()=>{const target=Number($('journalReserve').value);$('journalReservePreview').textContent=$('journalReserve').value!==''&&Number.isFinite(target)&&target>=0?'Изменение резерва: '+money(target-before)+'. Все деньги после корректировки: '+money(cash+target-before):'';};
 $('journalReserve').addEventListener('input',preview);preview();
}
function reverse(id){const snap=state.financialJournal,o=[...(snap.operations||[]),...(snap.history||[])].find(x=>x.id===id);if(!o)return;sheet('Отмена финансовой записи','<p>'+esc(o.reason)+'</p><p>Исходная запись сохранится в истории. Сервер проверит, что зависимые распределения позволяют отмену.</p>'+reasonField(),async()=>({command:'reverse',revision:snap.revision,payload:{operation:id,reason:reason()}}));}
function panel(id,html){let p=$('cash-panel-'+id);if(!p){const target=document.querySelector('.finance-visual-panel[data-fin-panel="'+id+'"]');if(!target)return;target.classList.add('cash-managed');p=document.createElement('section');p.id='cash-panel-'+id;target.appendChild(p);}p.innerHTML=html;}
const btn=(text,action,id='')=>'<button class="btn btn-secondary" data-journal="'+action+'" data-id="'+esc(id)+'">'+esc(text)+'</button>';
const row=(label,value)=>'<div class="fee-row"><div class="fl">'+esc(label)+'</div><div class="fv">'+money(value)+'</div></div>';
function displayedBalance(label,value,shortfall='Не покрыто деньгами'){
 return row(label,Math.max(0,num(value)))+(num(value)<0?row(shortfall,-num(value)):'');
}
function renderFinance(){
 if(!owner())return;const snap=state.financialJournal;
 if(snap?.active&&!valid(snap)){
  for(const id of ['overview','reserve','amortization'])panel(id,'<p role="alert">Загрузите полный журнал перед изменением остатков.</p>');
  return;
 }
 if(!snap?.active){const el=$('cash-panel-reserve');if(el&&!$('journalPending'))el.insertAdjacentHTML('afterbegin',pendingButton());
  if(el&&!el.querySelector('[data-journal="adjust-reserve"]'))el.insertAdjacentHTML('afterbegin',btn('Корректировать резерв','adjust-reserve')+'<details class="card"><summary>История корректировок резерва</summary>'+(state.cashCounts||[]).filter(o=>o.changes?.reserve_adjustment).map(o=>{const a=o.changes.reserve_adjustment;return '<div class="card"><strong>'+esc(o.changes.cash_count?.new?.note)+'</strong><p>'+esc(new Date(o.created_at).toLocaleString('ru-RU'))+'</p>'+displayedBalance('Свободно до операции',a.before,'Не покрыто до операции')+displayedBalance('Свободно после операции',a.after,'Не покрыто после операции')+row('Изменение',a.delta)+'</div>';}).join('')+'</details>');return;}
 if($('cashMonthPicker')){$('cashMonthPicker').hidden=false;if(!$('journalPeriodNote')){const note=document.createElement('p');note.id='journalPeriodNote';note.className='note';note.textContent='Месяц относится к спискам поступлений и выплат. Подтверждённые остатки показаны на текущий момент.';$('cashMonthPicker').appendChild(note);}}
 const b=budget(state),companyBalance=snap.workspace?.company_cash??round(b.cashBalance-b.constructionHeld);
 const summary='<div class="card"><h3>Текущие подтверждённые остатки</h3>'+displayedBalance('Баланс компании',companyBalance,'Недостача по учёту денег')+row('Деньги проектов и заказчиков',b.projectsHeld)+row('Зарезервировано команде',b.teamHeld)+row('Зарезервировано на расходы',b.costsHeld)+row('Амортизация',b.amortization)+displayedBalance('Свободно для расходов',b.companyReserve)+'<p class="note">Подтверждено сервером · запись №'+snap.revision+'. Обычные правки карточек не изменяют эти суммы.</p></div>';
 const operations=[...(snap.operations||[]),...(snap.history||[])],reversed=new Set(operations.map(o=>o.reverses).filter(Boolean));
 const history='<details class="card"><summary>Журнал · '+operations.length+' записей</summary>'+operations.map(o=>'<div class="card"><strong>'+esc(o.reason)+'</strong><p class="note">'+esc(new Date(o.created_at).toLocaleString('ru-RU'))+' · '+esc(findEmployee(o.actor)?.name||'Владелец')+'</p>'+row('Изменение всех денег',o.cash_delta)+row('Изменение свободного резерва',o.changes.reserve||0)+displayedBalance('Свободно до операции',num(o.balances_after.reserve)-num(o.changes.reserve),'Не покрыто до операции')+displayedBalance('Свободно для расходов',o.balances_after.reserve)+(o.kind!=='activate'&&!o.reverses&&!o.is_reversed&&!reversed.has(o.id)?btn('Отменить с причиной','reverse',o.id):'<p class="note">'+(o.is_reversed||reversed.has(o.id)?'Отменено отдельной записью':'Зафиксировано')+'</p>')+'</div>').join('')+(snap.moreHistory===false||operations.length<100?'':btn('Показать более ранние операции','history'))+'</details>';
 panel('overview',summary+btn('Добавить доход компании','income')+history);
 panel('reserve','<div class="finance-v-hero reserve-hero"><span>Свободно для расходов</span><strong data-company-reserve>'+money(Math.max(0,b.companyReserve))+'</strong></div>'+summary+btn('Корректировать резерв','adjust-reserve')+btn('Распределить деньги','transfer')+btn('Сверить все деньги','reconcile')+'<details class="card"><summary>Финансовое закрытие проектов</summary>'+(state.projects||[]).map(p=>'<div class="card"><strong>'+esc(p.name)+'</strong>'+row('Деньги проекта',snap.balances['project:'+p.id])+(ARHITTEKCash.constructionProject(state,p)?'<p class="note">Средства заказчика. Вознаграждение компании — через «Распределить деньги» с основанием.</p>':/заверш/i.test(findStatus(p.status_id)?.name||'')?btn('Проверить финансовое закрытие','close',p.id):'<p class="note">После завершения появится расчёт для подтверждения.</p>')+'</div>').join('')+'</details>'+history);
 panel('amortization','<div class="card">'+row('Зафиксировано на амортизацию',b.amortization)+'<p>5% новых поступлений проектного отдела и прочих доходов. Средства заказчиков стройки исключены.</p>'+btn('Распределить деньги','transfer')+'</div>');
 // Existing cash forms, invoice payment and payroll controls are retained by the caller.
}
async function olderHistory(){
 const snap=state.financialJournal,actor=session.employeeId,token=session.token,ops=[...(snap.operations||[]),...(snap.history||[])];
 const rows=await rpc('get_financial_journal_history',{p_before:Math.min(...ops.map(o=>o.revision))});
 if(!owner()||session.employeeId!==actor||session.token!==token||state.financialJournal!==snap)return;
 if(!Array.isArray(rows))throw new Error('Не удалось загрузить историю');
 const seen=new Set(ops.map(o=>o.id));snap.history=[...(snap.history||[]),...rows.filter(o=>!seen.has(o.id))];snap.moreHistory=rows.length===100;renderFinance();
}
async function reverseProjectPayment(sourceId){
 if(!ready()){showToast('Обновите финансовые данные перед отменой платежа');return;}
 const snap=state.financialJournal,actor={employee:session.employeeId,token:session.token};
 const current=()=>state.financialJournal===snap&&owner()&&actor.employee===session.employeeId&&actor.token===session.token;
 const operations=()=>[...(snap.operations||[]),...(snap.history||[])];
 const source=()=>operations().find(o=>o.source_table==='ledger_entries'&&o.source_id===sourceId);
 let original=source();
 while(!original&&snap.operations?.length===100&&snap.moreHistory!==false){
  await olderHistory();
  if(!current())return;
  original=source();
 }
 if(!original||original.kind==='historical_receipt'){
  showToast('Платёж внесён до начала учёта. Дату и период можно изменить в истории платежей проекта.');return;
 }
 if(original.is_reversed||operations().some(o=>o.reverses===original.id)){showToast('Платёж уже отменён');return;}
 reverse(original.id);
}
function salaryField(employee,month){
 $('journalSalaryField')?.remove();if(!active())return;
 const held=Object.entries(state.financialJournal.balances).filter(([k])=>k.startsWith('team:')&&k.split(':')[2]===employee&&k.split(':')[3]===month).reduce((a,[,v])=>a+num(v),0);
 const div=document.createElement('div');div.id='journalSalaryField';div.innerHTML=field('Из этой выплаты — за счёт зарезервированных гонораров (доступно '+money(held)+')','journalSalaryFunded','')+'<p class="note">Остальная часть выплаты спишется из свободного резерва. Укажите только гонорары, уже включённые в резервирование.</p>';$('salaryPaymentNote').parentElement.after(div);$('journalSalaryFunded').max=held;
}
function salaryDescription(description,amount){if(!active())return description;const funded=positive('journalSalaryFunded');if(funded>amount||funded>num($('journalSalaryFunded').max))throw new Error('Проверьте часть выплаты из зарезервированных гонораров');return description.replace(/\s*\[funded:[^\]]*\]/g,'')+' [funded:'+funded+']';}
function payrollBalanceMarkup(id){
 return '<div class="field" id="'+id+'" hidden><label for="'+id+'-choice">Учёт в остатке</label>'+
  '<select id="'+id+'-choice" aria-describedby="'+id+'-note"><option value="">Выберите вариант</option>'+
  '<option value="debit">Вычесть из остатка компании</option><option value="included">Уже учтено при сверке</option></select>'+
  '<p class="note" id="'+id+'-note"></p></div>';
}
function renderPayrollBalanceChoice(id,date){
 const field=$(id),choice=$(id+'-choice');
 const check=active()&&state.financialJournal.workspace?.last_balance_check;
 const available=check?.id&&date&&date<=check.date;
 const identity=available?check.id+'|'+date:'';
 if(field.dataset.check!==identity)choice.value='';
 field.hidden=!available;field.dataset.check=identity;
 $(id+'-note').textContent=available?'Сверка остатка была '+fmtDate(check.date)+'. Вспомните, учли ли тогда эту выплату.':'';
 return available?check:null;
}
function payrollBalancePayment(id,date){
 const check=renderPayrollBalanceChoice(id,date);
 if(!check)return null;
 const choice=$(id+'-choice');
 if(!choice.value){choice.focus();throw new Error('Укажите, как учесть выплату в остатке компании.');}
 return choice.value==='included'?check.id:null;
}
// Stable source UUIDs survive a lost response. No retry manufactures another debit.
async function safeFetch(input,options={}){
 const chosenWallet=window.ARHITTEKFinanceWorkspace?.selectedWallet();if(chosenWallet){const h=new Headers(options.headers||{});h.set('x-finance-wallet',chosenWallet);options={...options,headers:h};}
 const url=String(input?.url||input),method=(options.method||'GET').toUpperCase();const match=url.match(/\/rest\/v1\/(ledger_entries|company_income|company_expenses)(?:\?|$)/);
 if(method!=='POST'||!match||!options.body)return fetch(input,{...options,cache:'no-store'});
 let body;try{body=JSON.parse(options.body);}catch(_){return fetch(input,{...options,cache:'no-store'});}
 const list=Array.isArray(body)?body:[body];if(!list.length)return fetch(input,{...options,cache:'no-store'});
 const walletHeader=new Headers(options.headers||{}).get('x-finance-wallet');const signature=JSON.stringify(walletHeader?[match[1],body,walletHeader]:[match[1],body]),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature));
 const key='arhittek-money-pending-'+Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');
 const pendingKey='arhittek-money-unconfirmed-'+match[1],pending=JSON.parse(sessionStorage.getItem(pendingKey)||'null');
 if(pending&&pending.key!==key){
  const checkUrl=new URL(url);checkUrl.search='';checkUrl.searchParams.set('id','eq.'+pending.ids[0]);checkUrl.searchParams.set('select','id');const h=new Headers(options.headers||{});h.delete('Prefer');h.set('Accept','application/json');
  const verification=await fetch(checkUrl,{headers:h,cache:'no-store'});
  if(verification.ok&&pending.ids.length===1&&(await verification.json()).some(r=>r.id===pending.ids[0])){sessionStorage.removeItem(pending.key);sessionStorage.removeItem(pendingKey);throw new Error('Предыдущая денежная запись сохранена. Обновите журнал перед новой оплатой.');}
  throw new Error('Результат предыдущей отправки не подтверждён. Повторите её без изменения суммы и даты; затем при необходимости отмените запись в журнале.');
 }
 let ids=JSON.parse(sessionStorage.getItem(key)||'null')||list.map(r=>r.id||crypto.randomUUID());sessionStorage.setItem(key,JSON.stringify(ids));sessionStorage.setItem(pendingKey,JSON.stringify({key,ids}));
 const confirmed=()=>{sessionStorage.removeItem(key);sessionStorage.removeItem(pendingKey);};
 list.forEach((r,i)=>r.id=ids[i]);const headers=new Headers(options.headers||{});headers.set('x-finance-client','1');
 const res=await fetch(input,{...options,headers,body:JSON.stringify(Array.isArray(body)?list:list[0]),cache:'no-store'});
 if(res.ok){confirmed();return res;}
 // Primary-key conflict after uncertain delivery: verify exact monetary payload.
 if(res.status===409&&list.length===1){const u=new URL(url);u.search='';u.searchParams.set('id','eq.'+ids[0]);u.searchParams.set('select','*');const readHeaders=new Headers(headers);readHeaders.delete('Prefer');readHeaders.set('Accept','application/json');const check=await fetch(u,{headers:readHeaders,cache:'no-store'});
 if(check.ok){const rows=await check.json(),r=rows[0];if(r&&Object.keys(list[0]).every(k=>k==='created_at'||String(r[k]??'')===String(list[0][k]??''))){confirmed();const one=(headers.get('Accept')||'').includes('vnd.pgrst.object');return new Response(JSON.stringify(one?r:[r]),{status:200,headers:{'Content-Type':'application/json'}});}}
 }
 if(res.status>=400&&res.status<500&&![408,409,429].includes(res.status))confirmed();
 return res;
}
document.addEventListener('click',async e=>{const button=e.target.closest('[data-journal]');if(!button||!ready())return;button.disabled=true;try{
 const action=button.dataset.journal,id=button.dataset.id;
 if(action==='adjust-reserve')await adjustReserve();else if(action==='history')await olderHistory();else if(action==='activate')await activate();else if(action==='close')await closeProject(id);else if(action==='transfer')transfer();else if(action==='reconcile')reconcile();else if(action==='reverse')reverse(id);else if(action==='income')openCompanyIncomeSheet(null);
 }catch(error){showToast(error.message);}finally{button.disabled=false;}});
function clear(){modal?.remove();modal=null;$('journalSalaryField')?.remove();}
window.ARHITTEKJournal={activate,adjustReserve,clear,active,valid,budget,renderFinance,pendingSiteFee,editSiteFeeTerms,receiveSiteFee,reverseProjectPayment,salaryField,salaryDescription,payrollBalanceMarkup,renderPayrollBalanceChoice,payrollBalancePayment,safeFetch};
})();
