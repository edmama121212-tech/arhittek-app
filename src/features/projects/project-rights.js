// Separate staff actions from the owner's editor and accounting controls.
function createProjectRights({$,sheet,panels,selectTab}){
 const overlay=$('projectSheetOverlay');
 const actions=document.createElement('div');
 actions.className='pr-actions';
 actions.innerHTML='<button type="button" class="btn btn-secondary" id="pf-report-pdf">Скачать отчёт для директора (PDF)</button><button type="button" class="btn btn-secondary" id="pf-finish">Завершить проект</button>';
 $('pf-save').after(actions);
 const report=$('pf-report-pdf'),finish=$('pf-finish');
 const makeView=panel=>{
   const el=document.createElement('div');el.className='pr-view';el.hidden=true;panel.append(el);return el;
 };
 const money=makeView(panels.money),team=makeView(panels.team);
 money.setAttribute('aria-live','polite');
 let context=null,sequence=0,timer=null,working=false,teamDirty=false,overviewDirty=false;
 const project=()=>state.projects.find(p=>p.id===editingProjectId);
 function allowed(key){
   if(!hasVerifiedAccess())return false;
   if(isOwner()&&(key==='team'||key==='money'))return true;
   const p=project();
   if(!p||p.deleted_at||isConstructionProject(p))return false;
   if(key==='pdf'&&findStatus(p.status_id)?.name!=='Завершён')return false;
   if(isOwner())return key==='pdf';
   const e=findEmployee(session.employeeId);
   if(!e||e.active===false||e.deleted_at||!canSeeProjects()||state.projectMembersDataError||!isProjectMember(p.id))return false;
   if(key==='pdf'&&!['ведущий архитектор','ведущий дизайнер'].includes(String(e.role||'').trim().toLowerCase()))return false;
   if((key==='team'||key==='finish')&&findStatus(p.status_id)?.name==='Завершён')return false;
   return Array.isArray(e.project_rights)&&e.project_rights.includes(key);
 }
 function clearMoney(){
   clearTimeout(timer);sequence++;money.replaceChildren();money.hidden=true;
 }
 function reset(){
   clearMoney();team.replaceChildren();team.hidden=true;
   team.inert=panels.overview.inert=false;
   context=null;teamDirty=overviewDirty=working=false;report.disabled=finish.disabled=false;
   sheet.classList.remove('pr-staff-tab');
 }
 function same(c){
   return !!c&&c===context&&c.id===editingProjectId&&c.token===session?.token&&
     c.draft===projectNumberDraftVersion&&overlay.classList.contains('active');
 }
 function sync(){
   if(context&&(context.id!==editingProjectId||context.token!==session?.token||context.draft!==projectNumberDraftVersion))reset();
   const staff=!isOwner();
   for(const key of ['money','team']){
     panels[key].classList.toggle('pr-delegated',staff);
     const visible=allowed(key);
     $('project-tab-'+key).hidden=!visible;
     if(!visible&&!panels[key].hidden)selectTab('overview');
     if(!staff||!visible){
       if(key==='money')clearMoney();
       else{team.replaceChildren();team.hidden=true;teamDirty=false;}
     }
   }
   report.hidden=!allowed('pdf');finish.hidden=!allowed('finish');
   actions.hidden=report.hidden&&finish.hidden;
   sheet.classList.toggle('pr-staff-tab',staff&&(!panels.team.hidden||!panels.money.hidden));
 }
 function open(key){
   clearMoney();
   if(!same(context))reset();
   if(!context&&editingProjectId&&overlay.classList.contains('active')){
     context={id:editingProjectId,token:session?.token,draft:projectNumberDraftVersion};
   }
   sheet.classList.toggle('pr-staff-tab',!isOwner()&&(key==='money'||key==='team'));
   if(!same(context)||isOwner()||!allowed(key))return;
   if(key==='money')readMoney();
   if(key==='team'&&!team.childElementCount)renderTeam(project());
 }
 async function readout(c,pdf){
   const {data,error}=await sb.rpc('get_project_readout',{p_id:c.id,p_report:pdf});
   if(!same(c)||!allowed(pdf?'pdf':'money'))return null;
   if(error||data?.id!==c.id)throw error||new Error('Unavailable');
   return data;
 }
 async function readMoney(){
   const c=context;
   if(!same(c)||document.hidden||panels.money.hidden||isOwner()||!allowed('money'))return;
   const seq=++sequence;
   money.hidden=false;
   if(!money.childElementCount)money.textContent='Загружаем суммы…';
   try{
     const data=await readout(c,false);
     if(seq!==sequence||!same(c))return;
     if(!data?.money)throw new Error('Unavailable');
     const list=document.createElement('dl');list.className='pr-amounts';
     for(const [label,value] of projectReadoutAmounts(data.money)){
       const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
       dt.textContent=label;dd.textContent=value;row.append(dt,dd);list.append(row);
     }
     const note=document.createElement('p');note.className='project-note';note.textContent='Только просмотр. Данные на момент загрузки.';
     money.replaceChildren(list,note);
     timer=setTimeout(readMoney,30000);
   }catch(e){
     if(seq!==sequence||!same(c))return;
     money.textContent='Суммы недоступны. Откройте карточку заново.';
     if(e?.code==='42501')await loadAll();
   }
 }
 report.onclick=async()=>{
   const c=context;
   if(!same(c)||!allowed('pdf')||report.disabled)return;
   if((overviewDirty||teamDirty)&&!confirm('В отчёт войдут только сохранённые данные. Скачать?'))return;
   report.disabled=true;
   try{
     const data=await readout(c,true);
     if(data&&data.status!=='Завершён')throw Error('Статус изменился');
     if(data)saveProjectReadoutPdf(data,allowed('money'));
   }catch(e){
     if(same(c))showToast('Не удалось скачать отчёт. Проверьте доступ и подключение.');
   }finally{if(same(c))report.disabled=false;}
 };
 function renderTeam(p){
   team.hidden=false;
   team.innerHTML='<label>Основной исполнитель<select id="pf-team-main"></select></label>'+
     '<label>Второй исполнитель<select id="pf-team-second"></select></label>'+
     '<label>Дополнительные участники<select id="pf-team-add"></select></label>'+
     '<div id="pf-team-list"></div><p class="project-note">При замене исполнителя ставка сохраняется. Меняется получатель начислений. Дополнительные участники работают без проектных доплат.</p>'+
     '<button type="button" class="btn btn-primary" id="pf-team-save">Сохранить команду</button>';
   const main=$('pf-team-main'),second=$('pf-team-second'),add=$('pf-team-add'),list=$('pf-team-list'),save=$('pf-team-save');
   const previous=currentProjectMembers.map(m=>m.employee_id);
   const members=new Set(previous.filter(id=>id!==p.employee_id&&id!==p.co_employee_id));
   const employees=state.employees.filter(e=>e.active!==false&&!e.deleted_at);
   function options(el,empty,value){
     el.replaceChildren(new Option(empty,''));
     for(const e of employees)el.add(new Option(e.name,e.id));
     if(value&&!employees.some(e=>e.id===value))el.add(new Option((findEmployee(value)?.name||'Сотрудник')+' (архив)',value));
     el.value=value||'';
   }
   options(main,'Выберите сотрудника',p.employee_id);options(second,'Без второго исполнителя',p.co_employee_id);
   function rows(){
     list.replaceChildren();options(add,'Добавить участника…','');
     for(const el of [main,second,add])for(const opt of el.options){
       opt.disabled=!!opt.value&&((el!==main&&opt.value===main.value)||(el!==second&&opt.value===second.value)||members.has(opt.value));
     }
     for(const id of members){
       const row=document.createElement('div'),button=document.createElement('button');
       row.className='pr-member';row.textContent=findEmployee(id)?.name||'Сотрудник из архива';
       button.type='button';button.textContent='×';button.setAttribute('aria-label','Убрать из команды — '+row.textContent);
       button.onclick=()=>{members.delete(id);teamDirty=true;rows();};
       row.append(button);list.append(row);
     }
     save.disabled=working||!main.value||!teamDirty;
   }
   for(const el of [main,second,add])el.onchange=()=>{
     if(add.value)members.add(add.value);
     teamDirty=true;rows();
   };
   rows();
   save.onclick=()=>act('team',{main:main.value,second:second.value||null,members:[...members],previous});
 }
 async function act(key,values=null){
   const c=context;
   if(working||!same(c)||!allowed(key))return;
   if(key==='finish'&&!requireHandover(c.id))return;
   if(overviewDirty||key==='finish'&&teamDirty){showToast('Сначала сохраните изменения в карточке или откройте её заново.');return;}
   let warning=key==='finish'?'Завершить проект «'+project().name+'»? Это повлияет на начисления. После завершения исправить карточку сможет владелец.':
     'Сохранить команду? Ставки сохранятся, начисления будут рассчитаны для выбранных исполнителей.';
   if(values&&![values.main,values.second,...values.members].includes(session.employeeId))warning+='\nВы выйдете из команды и потеряете доступ к проекту.';
   if(!confirm(warning))return;
   working=true;finish.disabled=true;team.inert=true;panels.overview.inert=true;
   try{
     const {data,error}=await sb.rpc('apply_project_action',{p_id:c.id,p_expected:editingProjectLoadedAt,p_action:key,p_team:values});
     if(!same(c))return;
     if(error||data?.id!==c.id||data.action!==key)throw error||new Error('Unavailable');
     closeProjectSheet();showToast(key==='finish'?'Проект завершён':'Команда сохранена');
     await loadAll();
   }catch(e){
     if(same(c)){
       showToast(e?.message?.includes('исходных файлов')?'Обновите этапы и подтвердите передачу исходных файлов':e?.code==='23514'?'Состав команды связан с условиями договора. Обратитесь к владельцу.':e?.code==='40001'?'Карточка изменилась. Откройте её заново.':'Изменения не подтверждены. Обновите карточку и проверьте доступ.');
       await loadAll();
     }
   }finally{
     if(context===c){working=false;finish.disabled=false;team.inert=panels.overview.inert=false;}
   }
 }
 finish.onclick=()=>act('finish');
 for(const event of ['input','change'])panels.overview.addEventListener(event,e=>{
   if(same(context)&&e.target.matches('#pf-name,#pf-client-name,#pf-area,#pf-start,#pf-duration-days,#pf-end,#pf-address,#pf-phone,#pf-status,#pf-notes'))overviewDirty=true;
 });
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearMoney();else readMoney();});
 new MutationObserver(()=>{if(!overlay.classList.contains('active'))reset();}).observe(overlay,{attributes:true,attributeFilter:['class']});
 return {allowed,sync,open,reset,canSaveOverview:()=>!working&&(!teamDirty||confirm('Сохранить данные карточки и отменить несохранённые изменения команды?'))};
}

function projectReadoutAmounts(m){
 return [['Стоимость договора',m.price],['Поступило',m.received],['Осталось оплатить',m.remaining],['Прямые расходы',m.expenses]]
   .map(([label,value])=>[label,Number(value).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽']);
}

function saveProjectReadoutPdf(data,showAmounts){
 const doc=new window.jspdf.jsPDF({unit:'mm',format:'a4',compress:true,putOnlyUsedFonts:true});
 registerPdfFonts(doc);
 const navy=[27,47,75],blue=[32,84,150],muted=[83,103,127],green=[28,117,86];
 const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
 const date=v=>!v?'':String(v).includes('T')?new Date(v).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'}):String(v).slice(0,10).split('-').reverse().join('.');
 const type=(size,bold,color)=>{doc.setFont('Roboto',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(...color);};
 const line=y=>{doc.setDrawColor(216,225,236);doc.setLineWidth(.25);doc.line(17,y,193,y);};
 let y;
 function head(){
   type(13,true,blue);doc.text('ARHITTEK',17,17);
   type(10,false,muted);doc.text('Отчёт по проекту   /   '+date(data.issued),193,17,{align:'right'});
   line(22);y=33;
 }
 function room(height){if(y+height>274){doc.addPage();head();}}
 function section(title){
   room(23);
   doc.setFillColor(235,242,250);doc.roundedRect(17,y-5.5,176,9,1,1,'F');
   type(10.5,true,blue);doc.text(title,20,y+.5);y+=11;
 }
 function row(label,value,highlight=false,stage=false){
   const split=stage?116:54,first=stage?navy:muted;
   type(10,false,first);const left=doc.splitTextToSize(clean(label),split-6);
   type(10,true,navy);const right=doc.splitTextToSize(clean(value)||'—',174-split);
   const length=Math.max(left.length,right.length);
   for(let i=0;i<length;i++){
     room(7);
     if(left[i]){type(10,false,first);doc.text(left[i],18,y);}
     if(right[i]){type(10,true,highlight?green:navy);doc.text(right[i],18+split,y);}
     y+=5;
   }
   line(y-1.6);y+=4.5;
 }
 head();
 type(19,true,navy);
 for(const text of doc.splitTextToSize(clean(data.name)||'Проект',174)){
   room(10);type(19,true,navy);doc.text(text,17,y);y+=8.5;
 }
 y+=4;
 section('Сведения о проекте');
 row('Направление',data.category);row('Статус',data.status);
 if(data.client)row('Заказчик',data.client);
 if(data.address)row('Адрес',data.address);
 if(Number(data.area)>0)row('Площадь',Number(data.area).toLocaleString('ru-RU')+' м²');
 row('Сроки',[data.start?'с '+date(data.start):'',data.end?'до '+date(data.end):''].filter(Boolean).join('  '));
 row('Команда',(data.team||[]).join(', '));
 const stages=projectDisplayStages(data,data.stages||[]);
 y+=5;
 section('Этапы   /   Выполнено '+stages.filter(s=>s.done).length+' из '+stages.length);
 if(!stages.length)row('Этапы','Пока не добавлены');
 stages.forEach((s,i)=>row((i+1)+'.  '+s.name,s.done?'Готово '+date(s.done_at):s.due_date?'До '+date(s.due_date):'Не завершён',s.done,true));
 if(showAmounts&&data.money){
   y+=5;room(55);section('Финансы проекта');
   for(const [label,value] of projectReadoutAmounts(data.money))row(label,value.replace(' ₽',' руб.'));
 }
 y+=5;room(43);section('Передача отчёта');
 for(const role of ['Подготовил','Директор']){
   type(10,true,navy);doc.text(role,18,y+3);
   type(9,false,muted);doc.text('________________     ______________________________     ______________',52,y+3);
   doc.text('Подпись',58,y+8);doc.text('Фамилия и инициалы',97,y+8);doc.text('Дата',161,y+8);y+=14;
 }
 const count=doc.getNumberOfPages();
 for(let i=1;i<=count;i++){
   doc.setPage(i);line(280);type(9,false,muted);doc.text('Сохранённые данные проекта',17,286);doc.text(i+' / '+count,193,286,{align:'right'});
 }
 const name=clean(data.name).replace(/[^а-яёa-z0-9._ -]/gi,'').slice(0,72).trim()||'Проект';
 doc.save('ARHITTEK - '+name+' - '+data.issued+'.pdf');
}
