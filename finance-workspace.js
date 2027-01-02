/* Owner-only, read-only reconciliation. Mount on demand, never persist a report or post money. */
(() => {
'use strict';
const money=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'});
const dateTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'});
const cents=value=>Math.round(Number(value)*100);
const rub=n=>money.format(n/100);
const clean=s=>String(s||'').replace(/\[(?:salary|cash|plan|invoice-payment|funded):[^\]]*\]/g,'').trim();
const line=(...fields)=>fields.filter(Boolean).join(' · ');
function node(tag,text,cls){
 const el=document.createElement(tag);
 if(cls)el.className=cls;
 if(text!=null)el.textContent=text;
 return el;
}
function list(items,title){
 const ul=node('ul');
 ul.tabIndex=0;
 ul.setAttribute('aria-label',title);
 for(const item of items)ul.append(node('li',item));
 return ul;
}
function group(key,title,note,items,action){
 const details=node('details',null,'fw-card fw-review');
 details.dataset.review=key;
 details.append(node('summary',title+' · '+items.length),node('p',note));
 if(items.length)details.append(list(items,title));
 if(action){
  const button=node('button',action[1],'btn btn-secondary');
  button.type='button';
  button.onclick=()=>{if(isOwner())ARHITTEKFinanceWorkspace.openTools(action[0]);};
  details.append(button);
 }
 return details;
}
function paymentSearch(state,s,extra,projects,people){
 const card=node('article',null,'fw-card fw-review');
 card.dataset.review='payments';
 const date=d=>d?dateTime.format(new Date(d))+' МСК':'нет записи';
 card.append(node('h2','Поиск выплаты'),node('p',extra?
  'Последняя запись в журнале · '+date(extra.last_posted)+'. Последняя сверка или начальный остаток · '+date(extra.last_count)+'.':
  'Дополнительные записи журнала пока не подтверждены.'));
 const box=node('div',null,'fw-grid');
 function field(title,type){
  const label=node('label',title),control=node('input');
  control.type=type;
  if(type==='date')control.max=s.as_of;
  label.append(control);box.append(label);return control;
 }
 const from=field('С даты','date'),to=field('По дату','date');
 const amount=field('Сумма, ₽','number'),query=field('Получатель или назначение','search');
 amount.step='0.01';amount.min='0.01';
 from.value=s.as_of.slice(0,7)+'-01';to.value=s.as_of;
 const footer=node('p'),rows=node('div');
 footer.setAttribute('role','status');
 card.append(box,footer,rows,node('p','Сопоставьте дату, сумму и получателя с выпиской или чеком. При оплате частями очистите сумму и проверьте итог по получателю. Повторно деньги не списываются.'));
 const events=ARHITTEKCash.cashEvents(state).filter(e=>e.amount<0&&!ARHITTEKCash.isImportedExpense(e.row)&&!ARHITTEKCash.isAdjustment(e.row))
 .map(({row:r,amount,date})=>({
  date,posted:r.created_at?ARHITTEKCash.day(new Date(r.created_at)):null,amount:-cents(amount),
  label:line(projects.get(r.project_id),people.get(r.payee_employee_id),r.category,clean(r.description),
   r.paid_in_balance_check?'Уже учтено при сверке':'')||'Выплата'
 }));
 // Aggregate split funding for the search, retaining each allocation for the object list.
 const withdrawals=new Map();
 for(const x of extra?.unlinked||[]){
  const payment=withdrawals.get(x.revision)||{...x,parts:0,projects:new Set()};
  payment.parts+=cents(x.allocated);
  if(projects.has(x.project_id))payment.projects.add(projects.get(x.project_id));
  withdrawals.set(x.revision,payment);
 }
 for(const x of withdrawals.values())events.push({date:x.posted,posted:x.posted,amount:x.amount!=null?cents(x.amount):x.parts,
  label:line('По дате записи №'+x.revision,...x.projects,clean(x.reason))});
 events.sort((a,b)=>String(b.date).localeCompare(String(a.date)));
 const update=()=>{
  rows.replaceChildren();
  if(![amount,from,to].every(f=>f.validity.valid)||from.value&&to.value&&from.value>to.value){
   footer.textContent='Проверьте даты и сумму до копейки.';return;
  }
  const inRange=day=>day&&(!from.value||from.value<=day)&&day<=(to.value||s.as_of);
  const search=query.value.trim().toLocaleLowerCase('ru');
  const matches=events.filter(e=>(inRange(e.date)||inRange(e.posted))&&
   (!amount.value||cents(amount.value)===e.amount)&&e.label.toLocaleLowerCase('ru').includes(search));
  footer.textContent=matches.length?'По дате оплаты или записи · '+matches.length+' · '+rub(matches.reduce((sum,e)=>sum+e.amount,0)):
   'В загруженных данных совпадений нет. Проверьте другой период и оплаты частями.';
  if(matches.length)rows.append(list(matches.map(e=>line(fmtDate(e.date),e.posted&&e.posted!==e.date?'записано '+fmtDate(e.posted):'',rub(e.amount),e.label)),'Выплаты'));
 };
 box.oninput=update;update();
 return card;
}
function report(s,extra){
 const output=document.createDocumentFragment(),projects=new Map(getFinancialProjects().map(p=>[p.id,p.name]));
 const people=new Map(state.employees.map(e=>[e.id,e.name]));
 output.append(node('p','На '+fmtDate(s.as_of)+' · журнал №'+s.revision+'. Проверка не меняет записи.','fw-status'));
 if(!extra){
  const warning=node('div','Проверка неприкреплённых списаний и дробных копеек недоступна. Обновите данные для полной сверки.','fw-warning');
  warning.setAttribute('role','alert');output.append(warning);
 }
 output.append(paymentSearch(state,s,extra,projects,people));
 const docs=[],history=[],costs=[],cases=[],excess=[],sites=[],wages=[],ledgerTotals=new Map();
 const cutoff=s.start_date||state.financialJournal.activated_at?.slice(0,10);
 const linked=new Map();
 for(const r of state.ledger){
  if(r.deleted_at||r.entry_date>s.as_of)continue;
  if(['income','advance','final_payment','construction_budget','materials_budget','client_refund'].includes(r.type)){
   const value=(r.type==='client_refund'?-1:1)*cents(r.amount);
   ledgerTotals.set(r.project_id,(ledgerTotals.get(r.project_id)||0)+value);
  }
  const id=ARHITTEKCash.invoicePaymentId(r);
  if(id&&['expense','project_expense','payment'].includes(r.type)&&r.entry_date&&r.project_id){
   const key=r.project_id+'/'+id;
   linked.set(key,(linked.get(key)||0)+cents(r.amount));
  }
 }
 for(const i of state.invoices){
  if(i.deleted_at||i.invoice_date>s.as_of)continue;
  const label=line(projects.get(i.project_id),i.number||i.description||'Документ '+i.id,fmtDate(i.invoice_date),rub(cents(i.amount)));
  if(!i.invoice_date||cents(i.amount)<=0){
   history.push(line(label,!i.invoice_date?'Нет даты документа':'Проверьте сумму'));continue;
  }
  const paid=linked.get(i.project_id+'/'+i.id)||0;
  if(i.paid_by_client){
   if(paid>0)docs.push(line(label,'Оплата клиента и списание компании',rub(paid)));
   continue;
  }
  if(paid!==cents(i.amount)){
   const status=paid>0?'Связано '+rub(paid):'Нет связи с оплатой';
   if(cutoff&&i.invoice_date<cutoff)history.push(line(label,status));
   else docs.push(line(label,status));
  }
 }
 for(const d of extra?.unlinked||[])if(d.project_id){
  costs.push(line(projects.get(d.project_id)||'Объект',fmtDate(d.posted),'Запись №'+d.revision,rub(cents(d.allocated)),clean(d.reason)));
 }
 output.append(group('invoices','Проверить оплату документов','Сверьте с чеками и списаниями по этому же объекту. Отсутствие связи само по себе не подтверждает долг.',docs));
 if(extra)output.append(group('unlinked','Списания объекта без ссылки на реестр','Проверьте операции по дате записи. Совпадение суммы ещё не подтверждает связь с накладной.',costs,['history','Открыть журнал']));
 const due=s.items.filter(i=>i.due_date&&i.due_date<s.as_of&&i.remaining>0&&i.direction!=='release');
 const total=direction=>rub(due.reduce((a,i)=>a+(i.direction===direction?cents(i.remaining):0),0));
 const plan=i=>line(i.direction==='income'?'Поступление':'Выплата',fmtDate(i.due_date),i.label,people.get(i.employee_id),rub(cents(i.remaining)));
 output.append(group('due','Просроченные строки календаря',
  'Выплаты '+total('expense')+'. Поступления '+total('income')+'. Проверьте уже внесённые оплаты вне календаря перед повторным списанием.',
  due.map(plan),['calendar','Сопоставить с календарём']));
 const month=s.as_of.slice(0,7),day=month+'-01',previous=ARHITTEKCash.shift(month,-1);
 const range=timesheetMonthRange(previous),byEmployee=new Map();
 for(const r of state.ledger){
  if(r.deleted_at||r.type!=='salary_payment'||r.project_id||!r.entry_date||r.entry_date>s.as_of||
   !r.description?.includes('[salary:'+previous+']'))continue;
  const id=r.payee_employee_id;
  byEmployee.set(id,(byEmployee.get(id)||0)+cents(r.amount));
 }
 for(const e of payrollEmployees()){
  const earned=salaryDetailsForRange(e,range.from,range.to);
  const accrued=cents(earned.amount);
  const rules=(s.rules||[]).filter(r=>r.employee_id===e.id&&r.direction==='expense'&&r.start_month<=day&&(!r.end_month||r.end_month>=day));
  const plans=s.items.filter(i=>i.employee_id===e.id&&i.origin==='plan'&&!i.project_id&&i.direction==='expense'&&
   (i.terms?.payroll_month?i.terms.payroll_month===previous:i.due_date?.slice(0,7)===month));
  if(!rules.length&&!accrued)continue;
  const paid=byEmployee.get(e.id)||0;
  const marked=state.timesheetPayments?.some(x=>x.employee_id===e.id&&x.month===previous&&x.paid);
  const remaining=s.items.filter(i=>i.origin==='rule'&&i.employee_id===e.id&&i.direction==='expense'&&i.key?.endsWith(':'+month))
   .reduce((n,i)=>n+cents(i.remaining),0);
  const reason=rules.length>1?'Несколько правил':!rules.length?'Нет персонального правила на месяц':
   cents(rules[0].amount)!==accrued?'Сумма правила отличается от начисленного оклада':'';
  const reviewPayment=remaining>0&&(marked||paid+remaining>accrued);
  if(reason||plans.length||reviewPayment||earned.uncertain)wages.push(line(e.name,reason,'Оклад за период '+rub(accrued),
   rules.length?'По правилам '+rub(rules.reduce((n,r)=>n+cents(r.amount),0)):'',
   plans.length?'Открытых персональных планов '+plans.length:'',
   paid?'По табелю оплачено '+rub(paid):marked?'Есть отметка об оплате':'',
   reviewPayment?'Проверьте связь выплаты с календарём':'',earned.uncertain?'Сверьте восстановленную ставку':''));
 }
 output.append(group('payroll','Оклады и календарь',
  'Срок выплаты в '+month+' за '+previous+'. Сверьте оклад за период с табелем и общими планами. Оставьте одно правило на срок выплаты.',
  wages,['settings','Проверить регулярные выплаты']));
 for(const p of getFinancialProjects()){
  if(p.deleted_at)continue;
  if(ARHITTEKCash.constructionProject(state,p)){
   const fin=getConstructionFinancials(p);
   if(fin.hasJournalBalance&&!fin.archivedBudget&&p.balance!=null&&cents(p.balance)!==cents(fin.budgetRemaining))
    sites.push(line(p.name,'Старое поле '+money.format(p.balance),'Бюджет по журналу '+money.format(fin.budgetRemaining)));
   continue;
  }
  const advance=cents(p.advance??0),recorded=ledgerTotals.get(p.id)||0;
  if(advance!==recorded)cases.push(line(p.name,'Карточка '+rub(advance),'По записям '+rub(recorded),'Разница '+rub(advance-recorded)));
  if(p.price!=null&&Math.max(advance,recorded)>cents(p.price))excess.push(line(p.name,'Цена '+money.format(p.price),
   'Сверх цены по карточке '+rub(Math.max(0,advance-cents(p.price))),'По записям '+rub(Math.max(0,recorded-cents(p.price)))));
 }
 output.append(group('advances','Поступления и карточки','Сверьте входящие остатки и историю. Авансы до начала учёта нельзя заносить повторно.',cases),
  group('excess','Поступления сверх цены','Проверьте допработы и условия договора до решения о возврате.',excess),
  group('sites','Бюджеты строительных объектов','Для активного объекта используйте расчёт по журналу. Старое поле может относиться к другому периоду.',sites),
  group('archive','История документов','Для документов без даты, с неверной суммой или без подтверждённой оплаты до начала учёта сверьте первичные документы.',history));
 if(extra){
  const labels={balance:'Остаток',expenses:'Расходы',price:'Цена',advance:'Аванс',invoice_amount:'Накладная',
   ledger_amount:'Движение проекта',expense_amount:'Общий расход',income_amount:'Поступление компании'};
  const decimal=x=>String(x).replace('.',',')+' ₽';
  output.append(group('precision','Доли копейки','Исходная запись, округление до копейки и разность. Проверьте основание каждой суммы до изменения.',
   extra.precision_rows.map(v=>line(projects.get(v.project_id),labels[v.field],v.row_id,decimal(v.original)+' → '+decimal(v.rounded),'Разность '+decimal(v.difference)))));
 }
 return output;
}
async function mount(el,s){
 if(!el||!isOwner()||!state.financialDataReady||state.financialDataError||el.reviewData===s)return;
 const token=session.token,employee=session.employeeId;
 const current=()=>el.isConnected&&el.reviewData===s&&isOwner()&&session?.token===token&&session.employeeId===employee&&
  state.financialJournal?.workspace===s&&state.financialDataReady&&!state.financialDataError;
 el.reviewData=s;
 if(!el.childElementCount)el.append(node('p','Проверяем записи…'));
 el.setAttribute('aria-busy','true');
 let extra=null,denied=false;
 const forbidden=error=>[401,403].includes(error?.status)||['42501','PGRST301','PGRST302','PGRST303'].includes(error?.code);
 try{
  const result=await sb.rpc('get_owner_money_review');
  if(!current())return;
  denied=forbidden(result)||forbidden(result.error);
  if(!result.error&&result.data?.revision===s.revision&&result.data.as_of===s.as_of&&
   Array.isArray(result.data.unlinked)&&Array.isArray(result.data.precision_rows))extra=result.data;
 }catch(error){denied=forbidden(error);}
 if(!current())return;
 try{
  if(denied){
   const message=node('div','Доступ к сверке не подтверждён. Войдите как владелец.','fw-warning');
   message.setAttribute('role','alert');el.replaceChildren(message);return;
  }
  const open=new Set([...el.querySelectorAll('details[open]')].map(d=>d.dataset.review));
  const fields=[...el.querySelectorAll('input')],focus=fields.indexOf(document.activeElement);
  const fragment=report(s,extra);
  for(const d of fragment.querySelectorAll('details'))d.open=open.has(d.dataset.review);
  const next=Array.from(fragment.querySelectorAll('input'));
  fields.forEach((f,i)=>{next[i].value=f.value;});
  if(fields.length)next[0].dispatchEvent(new Event('input',{bubbles:true}));
  el.replaceChildren(fragment);
  if(focus>=0)next[focus].focus({preventScroll:true});
 }catch(_){
  const message=node('div','Не удалось сверить все разделы. Обновите финансовые данные.','fw-warning');
  message.setAttribute('role','alert');el.replaceChildren(message);
 }finally{el.removeAttribute('aria-busy');}
}
window.ARHITTEKMoneyReview={mount};
})();
/* One server snapshot for money, funded obligations and the payment calendar. */
(()=>{
'use strict';
const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(Number(n)||0),number=n=>Number(n)||0;
let tab='overview',settingsLink=null,modal=null,busy=false,refreshing=null,renderQueued=false,lastRead=0;
const owner=()=>typeof isOwner==='function'&&isOwner(),snapshot=()=>state.financialJournal?.workspace;
const enabled=()=>owner()&&snapshot()?.version===2;
function validWorkspace(j){
 const s=j?.workspace;if(!ARHITTEKJournal.valid(j)||s?.version!==2||s.active!==j.active||s.revision!==j.revision||!Array.isArray(s.wallets)||!Array.isArray(s.items)||!Array.isArray(s.forecast)||s.forecast.length!==91)return false;
 const minor=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e12?Math.round(v*100):NaN;
 const sum=values=>values.reduce((a,v)=>a+minor(v),0);
 return minor(s.cash)===sum(Object.values(j.balances))&&minor(s.cash)===sum(s.wallets.map(w=>w.balance))&&minor(s.reserve)===minor(j.balances.reserve||0)&&s.as_of===String(s.as_of).match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
}
const ready=()=>enabled()&&validWorkspace(state.financialJournal)&&state.financialDataReady&&!state.financialDataError&&!loadAllInFlight;
const pendingKey=()=> 'arhittek_finance_pending_v2_'+session.employeeId;
const pending=()=>{try{return JSON.parse(sessionStorage.getItem(pendingKey())||'null')}catch(_){return null}};
const btn=(label,action,id='',disabled=false)=>'<button type="button" class="btn btn-secondary" data-fw="'+action+'" data-id="'+esc(id)+'" '+(disabled?'disabled':'')+'>'+esc(label)+'</button>';
const journalBtn=(label,action,id='')=>'<button type="button" class="btn btn-secondary" data-journal="'+action+'" data-id="'+esc(id)+'" '+(!ready()?'disabled':'')+'>'+esc(label)+'</button>';
const row=(label,value)=>'<div class="fw-row"><span>'+esc(label)+'</span><strong>'+money(value)+'</strong></div>';
function withdrawalBalance(s){
 const cash=companyCash(s),held=s?.company_amortization?.total;
 const months=s?.company_amortization?.months;
 if(!months||Object.values(months).some(n=>!Number.isFinite(n)||n<0)||Object.values(months).reduce((sum,n)=>sum+Math.round(n*100),0)!==Math.round(held*100))return null;
 if(cash===null||!Number.isFinite(held)||held<0)return null;
 return (Math.round(cash*100)-Math.round(held*100))/100;
}
function amortizationCard(s){
 const available=withdrawalBalance(s),a=s.company_amortization;
 if(available===null||!a?.months)return '<div class="fw-card">Обновите данные для расчёта амортизации.</div>';
 return '<section class="fw-card" data-fw-amortization style="margin:12px 0">'+
  row('Доступно к выводу',Math.max(0,available))+
  row('Амортизация · 5% за месяц',a.months[s.as_of.slice(0,7)]||0)+
  row('Отложено с 01.01.2027',a.total)+
  '<small>Отложенная сумма входит в баланс компании. Учтены поступления компании и полученные гонорары за стройку.</small></section>';
}
function accountName(key){if(key==='reserve')return 'Средства компании';if(key==='amortization')return 'Амортизация';if(key.startsWith('obligation:'))return 'Начисленный долг · '+(snapshot()?.items?.find(x=>x.funding===key)?.label||'обязательство');const [kind,p,e]=key.split(':');const project=(state.financialProjects||state.projects||[]).find(x=>x.id===p)?.name||p;return (kind==='project'?'Деньги проекта':kind==='team'?'Гонорар '+((state.employees||[]).find(x=>x.id===e)?.name||''):'Расходы')+' · '+project;}
function accepted(j,actor){
 if(!owner()||actor.token!==session?.token||actor.id!==session?.employeeId||!validWorkspace(j)) return false;
 const old=state.financialJournal;if(old?.revision>j.revision||old?.revision===j.revision&&old.workspace?.as_of>j.workspace.as_of)return false;
 state.financialJournal=j;lastRead=Date.now();return true;
}
async function refresh(){
 if(refreshing||!owner()||loadAllInFlight)return refreshing;
 const actor={token:session.token,id:session.employeeId};refreshing=(async()=>{try{const r=await sb.rpc('get_financial_journal');if(r.error)throw r.error;if(r.data?.revision!==state.financialJournal?.revision||r.data?.workspace?.as_of!==snapshot()?.as_of){await loadAll();lastRead=Date.now();return;}if(accepted(r.data,actor)){state.financialLoadedAt=new Date().toISOString();if(state.financialDataReady)state.financialDataError=null;render();}}catch(e){if(actor.token===session?.token){state.financialDataError=e.message||'Журнал не обновлён';render();}}finally{refreshing=null;}})();return refreshing;
}
function schedule(){if(renderQueued)return;renderQueued=true;setTimeout(()=>{renderQueued=false;render();},0);}
// Actual flows are dated. Outstanding project work spans all contract dates.
function constructionIds(s,projects){
 return new Set(projects.filter(p=>ARHITTEKCash.constructionProject(s,p)).map(p=>p.id));
}
const firstOfMonth=day=>day.slice(0,7)+'-01';
function monthActuals(s,workspace,projects){
 const minor=value=>Math.round(Number(value||0)*100);
 const asOf=workspace.as_of,from=firstOfMonth(asOf);
 const construction=constructionIds(s,projects);
 const directFeeIds=new Set(workspace.construction_direct_fee_ids||[]);
 const projectCategories=new Map(projects.map(p=>[p.id,p.category_id]));
 const directions=new Map();
 const register=(key,label)=>{
  if(!directions.has(key))directions.set(key,{label,cents:0});
  return directions.get(key);
 };
 for(const category of s.categories||[]){
  if(category.deleted_at)continue;
  if(isConstructionCategory(category.id))register('construction','Строительство');
  else register('category:'+category.id,category.name);
 }
 const constructionRevenue=minor(workspace.construction_month?.revenue);
 register('construction','Строительство').cents=constructionRevenue;
 register('rent','Аренда помещений');
 const other=register('other','Прочие поступления');
 let expense=0,salary=0,fees=0,withdrawn=0;
 const expenseLines=[],staffLines=[],withdrawalLines=[];
 const employees=new Map((s.employees||[]).map(e=>[e.id,e.name]));
 const projectNames=new Map(projects.map(p=>[p.id,p.name]));
 const reportedFees=workspace.construction_month?.fee_lines;
 const feeLines=Array.isArray(reportedFees)?reportedFees:[];
 const revenueLines=feeLines.map(fee=>({
  date:fee.date,amount:fee.amount,project:projectNames.get(fee.project_id)||'Строительный объект',
  name:fee.amount<0?'Отмена гонорара строительства':'Гонорар строительства'
 }));
 // Older snapshots may contain just the total. A partial list must never masquerade as the full breakdown.
 const feesVerified=!workspace.construction_month || Array.isArray(reportedFees) &&
  feeLines.reduce((sum,fee)=>sum+minor(fee.amount),0)===constructionRevenue;
 const receiptLabels={advance:'Аванс',final_payment:'Окончательный платёж',income:'Поступление по проекту'};
 const typeLabels={salary_payment:'Зарплата',fee_payment:'Гонорар исполнителя',project_expense:'Расход проекта',payment:'Оплата'};
 for(const event of ARHITTEKCash.cashEvents(s)){
  const r=event.row,date=String(event.date).slice(0,10);
  if(r.received_before_start||date<from||date>asOf||construction.has(r.project_id)||
     event.kind==='income'&&directFeeIds.has(r.id)||ARHITTEKCash.isAdjustment(r)||ARHITTEKCash.isImportedExpense(r))continue;
  const refund=r.type==='client_refund'||r.purpose==='client_refund';
  const withdrawal=r.type==='withdrawal'||r.purpose==='cash_handover'||r.category==='Вывод средств';
  const cents=minor(event.amount);
  if(cents<0&&!refund){
   const note=ARHITTEKCash.displayNote(r.description).replace(/\[(?:salary|funded|plan):[^\]]+\]/g,'').trim();
   const line={date,amount:-cents/100,project:projectNames.get(r.project_id)||''};
   if(withdrawal){
    withdrawn-=cents;
    withdrawalLines.push({...line,name:note||'Вывод средств'});
   }else if(r.type==='salary_payment'||r.type==='fee_payment'||r.type==='payment'&&r.payee_employee_id){
    const isSalary=r.type==='salary_payment'&&!r.payroll_advance;
    if(isSalary)salary-=cents;else fees-=cents;
    const label=r.payroll_advance?'Аванс за проект':isSalary?'Зарплата':'Гонорар';
    const employeeId=r.payee_employee_id;
    const employeeName=employees.get(employeeId)||s.salaryHistory?.employees?.find(e=>e.id===employeeId)?.name||'Сотрудник не указан';
    staffLines.push({...line,employeeId,employeeName,isSalary,name:[label,employeeName,note].filter(Boolean).join(' · ')});
   }else{
    expense-=cents;
    expenseLines.push({...line,name:workspace.company_expense_labels?.[r.id]||note||r.category||typeLabels[r.type]||'Расход'});
   }
   continue;
  }
  let destination;
  if(r.project_id)destination=directions.get('category:'+projectCategories.get(r.project_id));
  else if(r.category==='Аренда помещений')destination=directions.get('rent');
  (destination||other).cents+=cents;
  const note=ARHITTEKCash.displayNote(r.description).replace(/\[(?:cash|salary|plan):[^\]]+\]/g,'').trim();
  const name=refund?'Возврат клиенту':receiptLabels[r.type]||note||r.category||'Поступление компании';
  revenueLines.push({name,date,amount:cents/100,project:projectNames.get(r.project_id)||''});
 }
 const rows=[...directions.entries()].map(([key,value])=>({key,...value}));
 const revenue=rows.reduce((sum,row)=>sum+row.cents,0);
 return {revenue:revenue/100,expense:expense/100,staff:(salary+fees)/100,salary:salary/100,fees:fees/100,withdrawn:withdrawn/100,staffLines,withdrawalLines,from,
  expenseLines,revenueLines:feesVerified?revenueLines.sort((a,b)=>b.date.localeCompare(a.date)):null,
  directions:rows.map(row=>({key:row.key,name:row.label,amount:row.cents/100}))};
}
function managementSummary(s,workspace){
 const minor=v=>Math.round(Number(v||0)*100);
 const projects=getFinancialProjects(),construction=constructionIds(s,projects);
 const actuals=monthActuals(s,workspace,projects);
 const asOf=workspace.as_of,budget=ARHITTEKBudget.calculate(s,asOf,{includeAllProjects:true});
 let forecast=0;
 const details=[];
 for(const p of projects){
  if(construction.has(p.id))continue;
  const invoices=(s.invoices||[]).filter(i=>i.project_id===p.id&&!i.deleted_at&&!i.paid_by_client);
  const invoiceDue=invoices.reduce((sum,i)=>sum+minor(ARHITTEKCash.invoicePaymentState(s,i,asOf).remaining),0);
  const obligations=workspace.items.filter(i=>i.project_id===p.id&&i.direction==='expense');
  const team=new Map(),heldTeam=new Map();
  for(const fee of ARHITTEKCash.forecastProject(p,budget).payouts)team.set(fee.id,minor(fee.amount));
  let heldCosts=0,plannedCosts=0;
  for(const item of obligations){
   if(item.origin==='funded'&&item.employee_id)heldTeam.set(item.employee_id,(heldTeam.get(item.employee_id)||0)+minor(item.remaining));
   else if(item.origin==='funded')heldCosts+=minor(item.remaining);
   else plannedCosts+=minor(item.remaining);
  }
  for(const [employee,held] of heldTeam)team.set(employee,Math.max(team.get(employee)||0,held));
  const costs=Math.max(invoiceDue,heldCosts)+plannedCosts+[...team.values()].reduce((a,b)=>a+b,0);
  const debt=p.deleted_at?0:minor(ARHITTEKCash.expected(p));
  if(debt||costs)details.push({name:p.name,debt:debt/100,costs:costs/100});
  forecast+=debt-costs;
 }
 return {...actuals,forecast:forecast/100,details};
}
// The system wallet is identified by the server flag, including snapshots made before the rename.
function walletName(wallet){return wallet.is_default===true?'Основной счёт':wallet.name;}
// The sole unallocated wallet carries both the signed object budgets and company cash.
function isPooledWallet(workspace,wallet){
 return workspace.wallets.length===1&&wallet?.active&&wallet.is_default===true&&wallet.kind==='unallocated';
}
function walletOptionsFor(workspace){
 return workspace.wallets.filter(w=>w.active).sort((a,b)=>Number(b.is_default===true)-Number(a.is_default===true))
  .map(w=>[w.id,walletName(w)]);
}
function walletField(label,options){
 if(options.length===1)return '<input name="wallet_id" type="hidden" value="'+esc(options[0][0])+'">';
 return select(label,'wallet_id',options);
}
const payrollMonthLabel=new Intl.DateTimeFormat('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
function historyTitle(reason){
 const source=String(reason||'');
 const months=new Set();
 const clean=source.replace(/\[salary:(\d{4})-(0[1-9]|1[0-2])\]/g,(_,year,month)=>{
  months.add(payrollMonthLabel.format(new Date(year+'-'+month+'-01T00:00:00Z')));
  return '';
 })
  .replace(/\[funded:\d+(?:\.\d+)?\]|\[plan:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\]/gi,'')
  .replace(/ {2,}/g,' ').trim();
 return [clean||'Операция',...months].join(' · ');
}
function normalizeHistoryText(value){
 return value.trim().toLocaleLowerCase('ru').replace(/\s+/g,' ')
  .replace(/(\d) (?=\d)/g,'$1').replace(/№ /g,'№').replace(/−/g,'-');
}
function historyPayment(operation,operations){
 if(!operation||operation.is_reversed||operation.reverses||operations.some(o=>o.reverses===operation.id))return null;
 const {source_table:table,source_id:id,kind}=operation;
 if(['payment','receipt','salary_paid_before_check'].includes(kind)){
  const [rows,field]={
   company_expenses:[state.companyExpenses,'expense_date'],
   company_income:[state.companyIncome,'income_date'],
   ledger_entries:[state.ledger,'entry_date']
  }[table]||[];
  const row=rows?.find(r=>r.id===id&&!r.deleted_at);
  if(row?.[field]&&!row.received_before_start&&(kind==='salary_paid_before_check'||number(row.amount)===Math.abs(number(operation.cash_delta)))){
   return {date:String(row[field]).slice(0,10),amount:row.amount};
  }
 }
 if(kind==='receipt'&&operation.date_details?.construction_fee_receipt===true&&operation.date_details.date&&number(operation.cash_delta)>0){
  return {date:operation.date_details.date,amount:operation.cash_delta};
 }
 if(kind==='transfer'){
  const received=number(operation.changes?.reserve);
  const fee=received>0&&Object.entries(operation.changes||{}).some(([key,value])=>
   key.startsWith('project:')&&value===-received&&calendarSite(key.slice(8)));
  if(fee){
   const current=operations.find(o=>o.kind==='payment_date_correction'&&o.date_details?.source_operation===operation.id);
   const date=current?.date_details.date||operation.date_details?.date||ARHITTEKCash.day(new Date(operation.created_at));
   return {date,amount:received};
  }
 }
 return null;
}
const homeMoney = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
const reportDate = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
function incomeByDirection(actuals,heading='fw-income-heading'){
 if(!actuals)return '';
 const level=heading==='fw-income-heading'?'h2':'h3';
 const section=(name,entries)=>entries.length?'<tbody aria-label="'+esc(name)+'"><tr class="fw-income-group"><th scope="rowgroup" colspan="2">'+esc(name)+'</th></tr>'+
  entries.map(r=>'<tr data-direction-row><th scope="row">'+esc(r.name)+'</th><td>'+homeMoney.format(r.amount)+'</td></tr>').join('')+'</tbody>':'';
 const rows=actuals.directions;
 const design=rows.filter(r=>r.key.startsWith('category:'));
 const fees=rows.filter(r=>r.key==='construction').map(r=>({...r,name:'Полученный гонорар'}));
 const general=rows.filter(r=>(r.key==='rent'||r.key==='other')&&r.amount!==0);
 return '<section class="fw-direction-income"><'+level+' id="'+heading+'">Поступления по направлениям</'+level+'>'+
  '<table aria-labelledby="'+heading+'"><thead><tr><th scope="col">Направление</th><th scope="col">Поступления за месяц</th></tr></thead>'+
  section('Проектирование',design)+section('Строительство',fees)+section('Другие поступления компании',general)+'</table></section>';
}
function staffDetails(totals){
 return totals?'Зарплаты '+homeMoney.format(totals.salary)+' · Гонорары и авансы '+homeMoney.format(totals.fees):'';
}
function breakdown(key,lines,open){
 if(!lines?.length)return '';
 const label={receipts:'поступления',expenses:'расходы',staff:'выплаты',withdrawn:'выводы'}[key];
 return '<details class="fw-breakdown fw-company-'+key+'" data-flow="'+key+'" '+(open?'open':'')+'><summary>'+
  'Посмотреть '+label+'</summary><ul tabindex="0" aria-label="'+
  label[0].toUpperCase()+label.slice(1)+' за месяц">'+
  lines.map(r=>'<li><div>'+esc(r.name)+'<small>'+esc([fmtDate(r.date),r.project].filter(Boolean).join(' · '))+'</small></div><b>'+homeMoney.format(r.amount)+'</b></li>').join('')+'</ul></details>';
}
function breakdownState(root,key){
 const panel=root?.querySelector('.fw-company-'+key);
 return {open:!!panel?.open,scrollTop:panel?.querySelector('ul')?.scrollTop||0};
}
function restoreBreakdown(root,key,saved){
 const panel=root?.querySelector('.fw-company-'+key);
 if(!panel)return;
 panel.open=saved?.open===true;
 if(panel.open&&Number.isFinite(saved.scrollTop))panel.querySelector('ul').scrollTop=saved.scrollTop;
}
const projectDirections=['Архитектура','Дизайн интерьера','Строительство','Другие'];
function projectDirection(project){
 const category=(state.categories||[]).find(item=>item.id===project.category_id);
 const name=String(category?.name||'').toLocaleLowerCase('ru');
 if(isConstructionCategory(project.category_id))return 'Строительство';
 if(name.includes('архитект'))return 'Архитектура';
 if(name.includes('интерьер'))return 'Дизайн интерьера';
 return 'Другие';
}
function projectEventDay(value){
 if(!value)return '';
 const date=String(value);
 if(/^\d{4}-\d{2}-\d{2}$/.test(date))return date;
 const timestamp=new Date(value);
 return Number.isFinite(timestamp.getTime())?ARHITTEKCash.day(timestamp):'';
}
function projectMonthStatistics(asOf){
 const month=asOf.slice(0,7),projects=getFinancialProjects();
 const statuses=new Map((state.statuses||[]).map(status=>[status.id,status.name]));
 const doneIds=new Set([...statuses].filter(([,name])=>name==='Завершён').map(([id])=>id));
 const workingId=[...statuses].find(([,name])=>name==='В процессе')?.[0];
 const changes=new Map();
 for(const event of state.financialStatusHistory||[]){
  if(!event.changes?.status_id||!projectEventDay(event.created_at))continue;
  if(!changes.has(event.entity_id))changes.set(event.entity_id,[]);
  changes.get(event.entity_id).push(event);
 }
 for(const rows of changes.values())rows.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 const completed=[],working=[];
 for(const project of projects){
  const created=projectEventDay(project.created_at||project.start_date);
  if(!created||created>asOf)continue;
  const rows=changes.get(project.id)||[];
  const completionRows=rows.filter(event=>doneIds.has(event.changes.status_id.new)&&
   event.changes.status_id.old!==event.changes.status_id.new);
  const completedThisMonth=completionRows.some(event=>{
   const day=projectEventDay(event.created_at);
   return day<=asOf&&day.slice(0,7)===month;
  });
  const legacyCompletion=!completionRows.length&&doneIds.has(project.status_id)?
   projectEventDay(project.completed_at||ARHITTEKBudget.completionDate(state,project)):'';
  if(completedThisMonth||legacyCompletion.slice(0,7)===month)completed.push(project);
  const deleted=projectEventDay(project.deleted_at);
  if(deleted&&deleted<=asOf)continue;
  let statusId=project.status_id;
  for(const event of rows){
   if(projectEventDay(event.created_at)>asOf)statusId=event.changes.status_id.old;
  }
  if(!rows.length&&doneIds.has(statusId)&&projectEventDay(project.completed_at)>asOf)statusId=workingId;
  if(statuses.get(statusId)==='В процессе')working.push(project);
 }
 const group=items=>projectDirections.map(name=>({name,projects:items.filter(project=>projectDirection(project)===name)
  .sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'ru'))}));
 return {completed:group(completed),working:group(working),completedCount:completed.length,workingCount:working.length};
}
function projectMonthReport(asOf,heading,current=false){
 const report=projectMonthStatistics(asOf);
 const categoryName=project=>state.categories?.find(category=>category.id===project.category_id)?.name||'Без направления';
 const column=(kind,title,count,groups)=>'<article class="fw-project-column" data-project-metric="'+kind+'"><h3>'+title+
  ' <strong>'+count+'</strong></h3>'+groups.map(group=>'<div class="fw-project-direction"><div class="fw-project-direction-title">'+
  '<span>'+group.name+'</span><strong>'+group.projects.length+'</strong></div>'+
  (group.projects.length?'<ul>'+group.projects.map(project=>'<li>'+esc(project.name||'Без названия')+
   (group.name==='Другие'?'<small>'+esc(categoryName(project))+'</small>':'')+'</li>').join('')+'</ul>':'')+'</div>').join('')+'</article>';
 return '<section class="fw-project-month" aria-labelledby="'+heading+'"><h2 id="'+heading+'">Проекты за месяц</h2>'+
  '<p>Завершено за месяц и осталось в работе '+(current?'на '+esc(fmtDate(asOf)):'на конец месяца')+'.</p>'+
  '<div class="fw-project-month-grid">'+column('completed','Завершено',report.completedCount,report.completed)+
  column('working','В работе',report.workingCount,report.working)+'</div>'+ 
  '<p class="fw-project-note">В работе — проекты со статусом «В процессе». Замороженные проекты не учитываются.</p></section>';
}
function pastMonths(workspace){
 if(!workspace?.as_of)return [];
 const current=workspace.as_of.slice(0,7);
 const [year,month]=current.split('-').map(Number);
 const previous=new Date(Date.UTC(year,month-1,0)).toISOString().slice(0,7);
 const activity=ARHITTEKCash.cashEvents(state).map(event=>String(event.date).slice(0,7));
 const projectDates=getFinancialProjects().map(project=>projectEventDay(project.created_at||project.start_date).slice(0,7));
 const statusDates=(state.financialStatusHistory||[]).map(event=>projectEventDay(event.created_at).slice(0,7));
 const start=(workspace.start_date||'').slice(0,7);
 const keys=[previous,start,...activity,...Object.keys(workspace.construction_history||{}),...projectDates,...statusDates]
  .filter(key=>/^\d{4}-(0[1-9]|1[0-2])$/.test(key)&&key<current).sort();
 if(!keys.length)return [];
 const result=[];
 for(let date=new Date(keys[0]+'-01T12:00:00Z');date.toISOString().slice(0,7)<current;date.setUTCMonth(date.getUTCMonth()+1))
  result.push(date.toISOString().slice(0,7));
 return result.reverse();
}
function financeArchive(workspace){
 const months=pastMonths(workspace);
 if(!months.length)return '';
 return '<section class="fw-month-archive" aria-labelledby="fw-archive-heading"><h2 id="fw-archive-heading">Прошлые месяцы</h2>'+
  months.map(month=>'<details class="fw-archive-month" data-archive-month="'+month+'"><summary>'+
    esc(payrollMonthLabel.format(new Date(month+'-01T12:00:00Z')))+'</summary><div data-archive-report></div></details>').join('')+'</section>';
}
function saveClosedMonth(month,s,totals){
 if(!owner()||!ready()||s!==snapshot()||!s.active||!pastMonths(s).includes(month))throw Error('Обновите данные');
 if(!totals.revenueLines)throw Error('Неполный отчёт');
 const doc=new window.jspdf.jsPDF({unit:'mm',format:'a4',compress:true,putOnlyUsedFonts:true});
 registerPdfFonts(doc);
 const period=payrollMonthLabel.format(new Date(month+'-01T12:00:00Z'));
 const format=n=>money(n).replace(/\s/g,' ').replace('₽','руб.');
 const ink=[26,47,76],blue=[32,84,150],muted=[84,103,127];
 const type=(size,bold=false,color=ink)=>{doc.setFont('Roboto',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(...color);};
 const line=y=>{doc.setDrawColor(217,226,236);doc.line(16,y,194,y);};
 const groups=new Map();
 for(const r of totals.staffLines){
  const key=r.employeeId||null;
  if(!groups.has(key))groups.set(key,{name:r.employeeName,salary:0,fees:0,rows:[]});
  const g=groups.get(key);
  g.rows.push(r);
  g[r.isSalary?'salary':'fees']+=Math.round(r.amount*100);
 }
 const staff=[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
 for(const k of ['salary','fees']){
  if(staff.reduce((v,g)=>v+g[k],0)!==Math.round(totals[k]*100))throw Error('Проверьте выплаты сотрудникам');
 }
 const amount=n=>format(n).replace(/ *руб\.$/,'');
 const fill=(color,h)=>{doc.setFillColor(...color);doc.rect(16,y,178,h,'F');};
 let y;
 function head(){
  type(14,true,blue);doc.text('ARHITTEK',16,17);type(10,false,muted);
  doc.text('ФИН / '+month+'     •     '+period,194,17,{align:'right'});line(22);y=28;
 }
 function next(){doc.addPage();head();}
 function table(title,labels,widths,rows){
  function draw(cells,h,header,total,index){
   if(header||total||index%2)fill(header?ink:total?[222,235,250]:[244,247,251],h);
   let x=16;
   cells.forEach((v,i)=>{
    const right=i>0&&i!==labels.indexOf('Назначение');
    const bold=header||total||i===cells.length-1;
    type(header?9:9.5,bold,header?[255,255,255]:total?blue:ink);
    doc.text(v,x+(right?widths[i]-3:3),y+5.5,{align:right?'right':'left',lineHeightFactor:1.3});
    x+=widths[i];
   });
   y+=h;
  }
  function begin(more){
   type(12,true,blue);doc.text(title+(more?'  /  продолжение':''),16,y+5);y+=8;
   draw(labels,8,true,false,0);
  }
  rows.forEach((row,index)=>{
   type(9.5,true);
   const cells=row.map((v,i)=>doc.splitTextToSize(String(v).replace(/\s+/g,' '),widths[i]-6));
   let left=Math.max(1,...cells.map(v=>v.length));
   if(!index){
    if(y+16+Math.min(220,4+4.5*left)>274)next();
    begin(false);
   }
   while(left){
    if(y+Math.min(226,4+4.5*left)>274){next();begin(true);}
    const n=Math.min(left,Math.floor((274-y-4)/4.5));
    draw(cells.map(v=>v.length?v.splice(0,n):['']),4+n*4.5,false,row[0]==='Итого',index);
    left-=n;
   }
  });
  line(y);y+=6;
 }
 head();type(20,true);doc.text('Финансовый отчёт',16,y+7);
 type(12,false,muted);doc.text(period,194,y+7,{align:'right'});y+=14;
 const summary=[['Поступления с учётом возвратов',totals.revenue],['Расходы',totals.expense],['Выплаты сотрудникам',totals.staff],['Выведено',totals.withdrawn]];
 if(month>='2027-01'){
  if(withdrawalBalance(s)===null)throw Error('Нет данных');
  summary.push(['Амортизация за месяц · 5% от поступлений',s.company_amortization.months[month]||0]);
 }
 table('01   Итоги месяца',['Показатель','Сумма, руб.'],[128,50],summary.map(([k,v])=>[k,amount(v)]));
 type(9,false,muted);doc.text('По стройке учтены только полученные гонорары и их отмены.',16,y);y+=5;
 const directions=totals.directions.filter(d=>d.amount);
 if(!directions.length)directions.push({name:'Нет поступлений',amount:0});
 table('02   Поступления по направлениям',['Направление','Сумма, руб.'],[128,50],directions.map(d=>[d.name,amount(d.amount)]));
 const employeeRows=staff.map(g=>[g.name,g.rows.length,amount(g.salary/100),amount(g.fees/100),amount((g.salary+g.fees)/100)]);
 employeeRows.push(['Итого',totals.staffLines.length,amount(totals.salary),amount(totals.fees),amount(totals.staff)]);
 table('03   Сводка по сотрудникам, руб.',['Сотрудник','Выплат','Зарплата','Гонорары и авансы','Всего'],[51,19,33,42,33],employeeRows);
 if(y+36>274)next();
 type(11,true,blue);doc.text('Утверждение отчёта',16,y+5);y+=19;
 type(10,true);doc.text('Директор',16,y);
 for(const [x,w,label] of [[45,35,'Подпись'],[86,66,'Фамилия и инициалы'],[158,36,'Дата']]){
  doc.setDrawColor(...muted);doc.line(x,y,x+w,y);type(8,false,muted);doc.text(label,x+w/2,y+5,{align:'center'});
 }
 let section=4;
 for(const [name,lines,total] of [['Поступления',totals.revenueLines,totals.revenue],['Расходы',totals.expenseLines,totals.expense],['Выплаты сотрудникам',staff.flatMap(g=>g.rows),totals.staff],['Выведено',totals.withdrawalLines,totals.withdrawn]]){
  if(!lines.length)continue;
  if(section===4)next();
  if(lines.reduce((sum,r)=>sum+Math.round(r.amount*100),0)!==Math.round(total*100))throw Error('Проверьте итог по разделу '+name);
  const rows=lines.map(r=>[fmtDate(r.date),[r.project,r.name].filter(Boolean).join(' · '),amount(r.amount)]);
  rows.push(['Итого','',amount(total)]);
  table('0'+(section++)+'   '+name,['Дата','Назначение','Сумма, руб.'],[29,106,43],rows);
 }
 const pages=doc.getNumberOfPages();
 for(let i=1;i<=pages;i++){doc.setPage(i);line(280);type(9,false,muted);doc.text('Сформировано '+fmtDate(s.as_of),16,287);doc.text(i+' / '+pages,194,287,{align:'right'});}
 doc.save('ARHITTEK-Finance-'+month+'.pdf');
}
function fillArchiveMonth(details,workspace,saved){
 if(!details.open)return;
 const month=details.dataset.archiveMonth,[year,number]=month.split('-').map(Number);
 const asOf=new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
 const totals=monthActuals(state,{as_of:asOf,
  construction_direct_fee_ids:workspace.construction_direct_fee_ids,
  construction_month:workspace.construction_history?.[month]||{revenue:0,fee_lines:[]}},getFinancialProjects());
 const body=details.querySelector('[data-archive-report]');
 const card=(metric,title,list='')=>'<article data-archive-metric="'+metric+'"><span>'+title+'</span><strong>'+
  homeMoney.format(totals[metric])+'</strong>'+list+'</article>';
 const html='<div class="studio-money-grid fw-overview-grid">'+
  card('revenue','Поступления',breakdown('receipts',totals.revenueLines,false))+
  card('expense','Расходы',breakdown('expenses',totals.expenseLines,false))+
  card('staff','Выплаты сотрудникам','<small>'+staffDetails(totals)+'</small>'+breakdown('staff',totals.staffLines,false))+
  card('withdrawn','Выведено',breakdown('withdrawn',totals.withdrawalLines,false))+
  '</div>'+(month>='2027-01'&&workspace.company_amortization?row('Амортизация · 5%',workspace.company_amortization.months?.[month]||0):'')+
  incomeByDirection(totals,'fw-income-'+month)+projectMonthReport(asOf,'fw-project-'+month)+
  '<button type="button" class="btn btn-secondary" data-month-pdf>Скачать отчёт в PDF</button>';
 body.onclick=e=>{
  if(!e.target.closest('[data-month-pdf]'))return;
  try{saveClosedMonth(month,workspace,totals);}catch(error){showToast('Не удалось собрать полный отчёт. Обновите данные и повторите.');}
 };
 if(body.archiveMarkup===html)return;
 const receipts=saved?.receipts||breakdownState(body,'receipts'),expenses=saved?.expenses||breakdownState(body,'expenses');
 const staff=saved?.staff||breakdownState(body,'staff'),withdrawn=saved?.withdrawn||breakdownState(body,'withdrawn');
 body.innerHTML=html;body.archiveMarkup=html;
 restoreBreakdown(body,'receipts',receipts);restoreBreakdown(body,'expenses',expenses);
 restoreBreakdown(body,'staff',staff);restoreBreakdown(body,'withdrawn',withdrawn);
}
function companyCash(workspace){
 if(!workspace)return null;
 const {cash,company_cash,object_cash}=workspace;
 const cents=value=>Math.round(value*100);
 if(Number.isFinite(company_cash)&&Number.isFinite(object_cash)&&
    cents(company_cash)+cents(object_cash)===cents(cash))return company_cash;
 // Older snapshots with only studio-wide accounts cannot contain an object balance.
 if(company_cash===undefined&&object_cash===undefined&&workspace.balances&&
    Object.entries(workspace.balances).every(([key,value])=>!Number(value)||['reserve','amortization'].includes(key)))return cash;
 return null;
}
function financeHome(root, retainHeadingFocus){
 const journal=state.financialJournal, workspace=journal?.workspace;
 const verified=state.financialDataReady&&!state.financialDataError&&ARHITTEKJournal.valid(journal)&&(!workspace||validWorkspace(journal));
 const day=verified&&workspace?workspace.as_of:ARHITTEKCash.day();
 const totals=verified?monthActuals(state,workspace||{as_of:day},getFinancialProjects()):null;
 const cash=verified&&journal.active?companyCash(workspace):null;
 const amount=value=>value==null?'—':homeMoney.format(value);
 const card=(metric,label,detail,extra='')=>'<article data-metric="'+metric+'"><span>'+esc(label)+'</span><strong>'+amount(totals?.[metric])+'</strong><small>'+esc(detail)+'</small>'+extra+'</article>';
 const period=reportDate.formatRange(new Date(firstOfMonth(day)+'T00:00:00Z'),new Date(day+'T00:00:00Z'));
 let status='';
 if(!verified){
  status=state.financialDataError||state.financialDataReady?'Не удалось подтвердить суммы.':'Загружаем данные…';
 }else if(!journal.active){
  status=workspace?.opening_mode==='zero'?'Учёт остатка начнётся '+fmtDate(workspace.start_date)+'.':'Укажите начальный остаток в настройках денег.';
 }else if(cash===null){
  status='Не удалось сверить остаток компании. Обновите данные.';
 }else if(cash<0){
  status='Отрицательный остаток. Сверьте деньги компании.';
 }
 const balanceState=!verified&&!state.financialDataReady&&!state.financialDataError?'loading':cash===null?'unverified':cash<0?'negative':cash===0?'zero':'verified';
 const retry=!!(state.financialDataError||state.financialDataReady&&!verified||verified&&journal.active&&cash===null);
 const receipts=breakdownState(root,'receipts'),expenses=breakdownState(root,'expenses');
 const staff=breakdownState(root,'staff'),withdrawn=breakdownState(root,'withdrawn');
 const recordExpense=btn('Добавить общий расход','record-company-expense','',cash===null||cash<=0||!workspace?.active||!workspace.wallets.some(w=>w.active));
 const balanceNote=status?'<div class="fw-home-status" role="status">'+esc(status)+(retry?' '+btn('Обновить','refresh'):'')+'</div>':'';
 const html='<div class="fw-overview-title"><h1>Финансы</h1>'+
  '<div class="fw-company-balance" data-balance-state="'+balanceState+'" title="Без денег заказчиков на ремонт"><span>Баланс компании</span><strong>'+amount(cash)+'</strong>'+balanceNote+'</div>'+
  '<p>'+esc(period)+'</p></div>'+
  (verified&&workspace?.active?amortizationCard(workspace):'')+
  '<div class="studio-money-grid fw-overview-grid">'+
  card('revenue','Поступления','С учётом авансов и возвратов',totals?.revenueLines===null
   ?'<small>Обновите данные для просмотра всех поступлений.</small>':breakdown('receipts',totals?.revenueLines,receipts.open))+
  card('expense','Расходы','Проектирование и общие расходы',recordExpense+breakdown('expenses',totals?.expenseLines,expenses.open))+
  card('staff','Выплаты сотрудникам',staffDetails(totals),breakdown('staff',totals?.staffLines,staff.open))+
  card('withdrawn','Выведено','Вывод средств с баланса компании',breakdown('withdrawn',totals?.withdrawalLines,withdrawn.open))+
  '</div>'+
  incomeByDirection(totals)+
  (verified?projectMonthReport(day,'fw-project-current',true):'')+
  (verified&&workspace?.active?'<div class="fw-review-link">'+btn('Проверить учёт','review')+'</div>':'')+
  (pending()?'<div class="fw-warning">Проверьте результат последней операции. '+btn('Проверить','retry')+'</div>':'')+
  (verified?financeArchive(workspace):'');
 const archiveToggles=()=>Array.from(root.querySelectorAll('[data-archive-month]'));
 if(root.financeMarkup===html){archiveToggles().forEach(details=>fillArchiveMonth(details,workspace));return;}
 const active=document.activeElement;
 const focusedArchive=active?.closest('[data-archive-month]')?.dataset.archiveMonth;
 const archiveStates=new Map(archiveToggles().filter(details=>details.open).map(details=>[details.dataset.archiveMonth,{
  receipts:breakdownState(details,'receipts'),expenses:breakdownState(details,'expenses'),staff:breakdownState(details,'staff'),withdrawn:breakdownState(details,'withdrawn')
 }]));
 const expenseButtonFocused=root.contains(active)&&active?.dataset.fw==='record-company-expense';
 const focused=focusedArchive?null:active?.closest('.fw-breakdown');
 const focusSelector=focused?'.fw-company-'+focused.dataset.flow+' '+active.localName:null;
 root.innerHTML=html;root.financeMarkup=html;
 bind(root,retainHeadingFocus);
 restoreBreakdown(root,'receipts',receipts);
 restoreBreakdown(root,'expenses',expenses);
 restoreBreakdown(root,'staff',staff);restoreBreakdown(root,'withdrawn',withdrawn);
 for(const details of archiveToggles()){
  const saved=archiveStates.get(details.dataset.archiveMonth);
  if(saved){details.open=true;fillArchiveMonth(details,workspace,saved);}
  details.addEventListener('toggle',()=>{const current=snapshot();if(current)fillArchiveMonth(details,current);});
  if(details.dataset.archiveMonth===focusedArchive)details.querySelector('summary')?.focus({preventScroll:true});
 }
 if(focusSelector)root.querySelector(focusSelector)?.focus({preventScroll:true});
 else if(expenseButtonFocused)root.querySelector('[data-fw="record-company-expense"]')?.focus({preventScroll:true});
}
function render(){
 const view=$('view-finance');if(!view)return;
 if(!owner()){clear();return;}
 modal?.updateReceiptLimit?.();
 view.classList.add('finance-unified');let root=$('financeWorkspace');if(!root){root=document.createElement('section');root.id='financeWorkspace';view.appendChild(root);}
 const retainHeadingFocus=root.querySelector('h1')===document.activeElement;
 if(tab==='overview'||!enabled()){financeHome(root,retainHeadingFocus);return;}
 const s=snapshot(),j=state.financialJournal,locked=!ready()||busy,zero=s.opening_mode==='zero';
 if(!validWorkspace(j)){root.financeMarkup=null;root.innerHTML='<article class="fw-card">Не удалось загрузить все финансовые данные. '+btn('Обновить','refresh')+'</article>';bind(root,retainHeadingFocus);return;}
 const names = {review:'Проверка учёта',more:'Операции и планы', calendar:'Платёжный календарь', history:'История операций', accounts:'Счета и сверка', settings:'Регулярные платежи', forecast:'Прогноз по проектам', archive:'Архив операций'};
 const navigate = (key,label) => '<button type="button" class="fw-route" data-fw-tab="'+key+'">'+label+'</button>';
 const group = (title,actions) => '<section class="fw-group"><h2>'+title+'</h2><div>'+actions+'</div></section>';
 const recordActions=group('Поступления',btn('Записать поступление','record-income','',locked||!s.active));
 let html='<div class="fw-page-head"><div>';
 if(tab!=='overview'){
  html+='<nav aria-label="Путь в финансах" class="fw-path">'+(settingsLink?'<button type="button" class="fw-route" data-fw="back-settings">Настройки</button><span aria-hidden="true">/</span>':'')+navigate('overview','Финансы')+(tab==='more'?'':'<span aria-hidden="true">/</span>'+navigate('more','Операции и планы'))+'</nav>';
 }
 html+='<h1>'+(names[tab]||'Финансы')+'</h1></div>'+btn('Обновить','refresh')+'</div>';
 if(pending())html+='<div class="fw-warning">Операция ожидает подтверждения. '+btn('Проверить','retry')+'</div>';
 if(!state.financialDataReady||state.financialDataError){root.financeMarkup=null;root.innerHTML=html+'<article class="fw-card">Обновите данные, чтобы продолжить.</article>';bind(root,retainHeadingFocus);return;}
 if(!s.active&&!zero)html+='<article class="fw-card"><h2>Начальный остаток</h2>'+journalBtn('Указать начальный остаток','activate')+'</article>';
 if(!s.active&&zero)html+='<p>Учёт остатка начнётся '+esc(fmtDate(s.start_date))+'.</p>';
 if(tab==='review'){
  html+='<div data-fw-review data-revision="'+s.revision+'" data-day="'+esc(s.as_of)+'"></div>';
 }else if(tab==='more'||tab==='forecast'){
  const kpi=(label,value,note)=>'<article class="fw-card"><small>'+label+'</small><strong class="fw-amount">'+money(value)+'</strong><p>'+note+'</p></article>';
  if(tab==='more'){
   const m=monthActuals(state,s,getFinancialProjects());
   const period=esc(fmtDate(m.from))+' — '+esc(fmtDate(s.as_of));
   html+='<div class="fw-directory">'+
    recordActions+
    group('Найти операцию',navigate('history','История операций')+navigate('review','Проверить учёт')+(zero?navigate('archive','Архив до начала учёта'):''))+
    group('Запланировать',navigate('calendar','Платёжный календарь')+navigate('forecast','Прогноз по проектам'))+
    group('Настроить',navigate('accounts',names.accounts)+navigate('settings','Регулярные платежи'))+'</div>';
   html+='<details class="fw-card fw-report" data-fw-section="month-report"><summary>Отчёт за месяц</summary><div class="fw-grid">'+kpi('Поступления',m.revenue,'Оплаты клиентов, авансы и другие поступления за '+period+' за вычетом возвратов.')+kpi('Расходы',m.expense,'Проектирование и общие расходы')+kpi('Выплаты сотрудникам',m.staff,staffDetails(m))+kpi('Выведено',m.withdrawn,'Вывод средств с баланса компании')+'</div></details>';
  }else{
   const m=managementSummary(state,s);
   html+='<article class="fw-card"><h2>Итого по проектам</h2>'+row('Ожидаемый чистый остаток',m.forecast)+'<p>По всем срокам, включая договоры без графика оплаты.</p></article>';
   for(const project of m.details)html+='<article class="fw-card"><h3>'+esc(project.name)+'</h3>'+row('Долг клиента',project.debt)+row('Предстоит оплатить',project.costs)+row('Прогноз',project.debt-project.costs)+'</article>';
  }
 }else if(tab==='calendar'){
  html+='<div class="fw-actions">'+btn('Запланировать поступление','income','',locked)+btn('Запланировать расход','expense','',locked)+btn('Запланировать распределение','release','',locked)+'</div>';
  const items=[...(s.items||[])].sort((a,b)=>String(a.due_date||'').localeCompare(String(b.due_date||'')));
  html+=items.map(x=>'<article class="fw-card"><div class="fw-row"><h3>'+esc(x.label)+'</h3><b>'+money(x.remaining)+'</b></div><p>'+esc(x.direction==='income'?'Ожидается поступление':x.direction==='release'?'Распределение внутри денег':'Осталось оплатить')+' · '+(x.due_date?esc(fmtDate(x.due_date)):'Без срока')+(x.due_date&&x.due_date<s.as_of?' · просрочено':'')+' · '+esc(accountName(x.funding))+'</p><p>'+esc(x.certainty==='confirmed'?'Подтверждено':'Требует согласования')+'</p><div class="fw-actions">'+btn(x.direction==='income'?'Получил оплату':x.direction==='release'?'Подтвердить распределение':'Оплатить частично / полностью','pay',x.key,locked||!s.active)+btn('Перенести срок','reschedule',x.key,locked)+(x.origin==='plan'?btn('Отменить остаток плана','cancel',x.id,locked):'')+'</div></article>').join('')||'<article class="fw-card">В календаре пока нет платежей.</article>';
  if(s.unmatched?.length)html+='<details class="fw-card" data-fw-section="unmatched"><summary>Оплаты, внесённые вне календаря</summary><p>Выберите оплату и укажите, какой платёж она погашает.</p>'+(s.unmatched||[]).map(o=>'<div class="fw-row"><span>'+esc(o.reason)+' · '+money(o.remaining)+'</span>'+btn('Связать с планом','link',o.id,locked)+'</div>').join('')+'</details>';
  if(s.unscheduled_projects?.length)html+='<article class="fw-card"><h2>Поступления без графика</h2><p>Укажите согласованную с клиентом дату оплаты.</p>'+(s.unscheduled_projects||[]).map(p=>'<div class="fw-row"><span>'+esc(p.name)+' · '+money(p.remaining)+'</span>'+btn('Указать график','project-plan',p.id,locked)+'</div>').join('')+'</article>';
 }else if(tab==='accounts'){
  const accounts=walletOptionsFor(s);
  const balance=companyCash(s);
  html+='<article class="fw-card">'+(balance===null?'<p>Баланс компании пока недоступен.</p>':row('Баланс компании',balance))+
   '<div class="fw-actions">'+btn('Изменить баланс компании','company-balance','',locked||!s.active||balance===null)+'</div></article>';
  html+='<details class="fw-card" data-fw-section="payment-accounts"><summary>Платёжные счета</summary>'+
   (accounts.length>1?'<ul>'+accounts.map(([,name])=>'<li>'+esc(name)+'</li>').join('')+'</ul>':'')+
   '<div class="fw-actions">'+btn('Добавить счёт','wallet','',locked)+
   (accounts.length>1?btn('Перевести между счетами','wallet-transfer','',locked||!s.active)+btn('Сверить отдельный счёт','wallet-reconcile','',locked||!s.active):'')+'</div></details>';
  html+='<article class="fw-card"><h2>Распределение средств</h2><p>Баланс компании · '+(companyCash(s)===null?'—':money(companyCash(s)))+'</p><p>Перенос между назначениями сохраняет общую сумму денег компании.</p>'+journalBtn('Распределить деньги','transfer')+'</article>';

  html+='<details class="fw-card" data-fw-section="project-closing"><summary>Подтвердить финансовое закрытие проектов</summary>'+(state.projects||[]).filter(p=>/заверш/i.test(findStatus(p.status_id)?.name||'')&&!ARHITTEKCash.constructionProject(state,p)).map(p=>'<div class="fw-row"><span>'+esc(p.name)+'</span>'+journalBtn('Проверить закрытие','close',p.id)+'</div>').join('')+'</details>';
 }else if(tab==='settings'){
  html+='<article class="fw-card"><h2>Регулярные поступления и расходы</h2><p>Новую сумму можно установить с выбранного месяца.</p>'+btn('+ Регулярный платёж','rule','',locked)+'</article>'+(s.rules||[]).map(r=>'<article class="fw-card"><h3>'+esc(r.label)+'</h3>'+row(r.direction==='income'?'Поступление в месяц':'Расход в месяц',r.amount)+'<p>До '+r.due_day+' числа · с '+esc(String(r.start_month).slice(0,7))+(r.end_month?' по '+esc(String(r.end_month).slice(0,7)):'')+'</p>'+(r.end_month?'':btn('Новая сумма с нового месяца','replace-rule',r.id,locked)+btn('Остановить после этого месяца','stop-rule',r.id,locked))+'</article>').join('');
  const salaryCards=(state.employees||[]).filter(e=>e.is_salaried&&e.active!==false&&!e.deleted_at).map(e=>{
   const current=(s.rules||[]).find(r=>r.employee_id===e.id&&r.direction==='expense'&&!r.end_month);
   const detail=current?'В календаре с '+esc(String(current.start_month).slice(0,7))+' · '+money(current.amount):
    btn('Внести оклад в календарь','salary-rule',e.id,locked||number(e.fixed_salary)<=0);
   return '<div class="fw-row"><span>'+esc(e.name)+' · '+money(e.fixed_salary)+'</span><span>'+detail+'</span></div>';
  }).join('');
  html+='<article class="fw-card"><h2>Оклады из карточек сотрудников</h2><p>Сначала проверьте общие планы и оплаты по табелю. Измените действующее правило с нового месяца, если оклад изменился.</p>'+salaryCards+'</article>';
 }else if(tab==='archive'){
  const events=ARHITTEKCash.cashEvents(state).filter(x=>x.date<s.start_date);
  html+='<article class="fw-card"><h2>Операции до '+esc(fmtDate(s.start_date))+'</h2><p>Сохранённая история прежнего учёта. Эти записи не меняют амортизацию или остатки счетов. При необходимости прежний долг можно отдельно внести в платёжный календарь.</p></article>'+events.slice(0,100).map(x=>'<article class="fw-card"><p>'+esc(fmtDate(x.date))+' · '+esc(x.row.description||x.row.category||x.row.type||'Операция')+'</p>'+row(x.amount>0?'Поступление':'Расход',Math.abs(x.amount))+'</article>').join('')+(events.length>100?'<p>Показаны последние 100 архивных операций; остальные записи сохранены в исходных разделах.</p>':'');
 }else{
  const ops=[...(j.operations||[]),...(j.history||[])],reversed=new Set(ops.map(x=>x.reverses).filter(Boolean));
  html+='<label class="fw-search">Поиск по загруженным операциям<input type="search" data-fw-search placeholder="Название, дата или сумма"></label><p data-fw-no-match hidden>Операций по запросу нет.</p>';
  const receipts=(state.ledger||[]).filter(x=>!x.deleted_at&&['advance','final_payment','income','materials_budget','construction_budget'].includes(x.type));
  const receiptCorrections=receipts.length?'<details class="fw-card" data-fw-section="receipt-corrections"><summary>Исправить дату или учёт оплаты клиента</summary><p>По дате получения оплата попадает в отчёт за свой месяц. Для исправления укажите причину.</p>'+receipts.map(x=>'<div class="fw-row"><span>'+esc((state.projects||[]).find(p=>p.id===x.project_id)?.name||'Оплата клиента')+' · '+money(x.amount)+' · '+esc(x.received_before_start?'Ранее получено, дата неизвестна':fmtDate(x.entry_date))+'</span>'+btn('Исправить оплату','correct-receipt',x.id,locked)+'</div>').join('')+'</details>':'';
  if(!ops.length)html+='<p class="fw-empty" data-fw-empty>В истории пока нет подтверждённых операций.</p>';
  const closedReceipts=new Map(receipts.filter(r=>r.entry_date<s.start_date).map(r=>[r.id,r]));
  const payrollBySource=new Map((state.ledger||[]).filter(r=>r.payroll_advance||r.paid_in_balance_check).map(r=>[r.id,r]));
  for(const o of ops){
   const originalDelta=number(o.cash_delta),closed=o.source_table==='ledger_entries'&&o.kind==='receipt'?closedReceipts.get(o.source_id):null;
   const corrected=closed&&number(closed.amount)!==originalDelta;
   const delta=corrected?number(closed.amount):originalDelta;
   const dateEdit=o.kind==='payment_date_correction';
   const movement=delta<0?'Расход':delta>0?'Поступление':'Движение денег';
   const payroll=o.source_table==='ledger_entries'?payrollBySource.get(o.source_id):null;
   const payment=historyPayment(o,ops);
   const dateLabel=payment?'Дата оплаты '+fmtDate(payment.date):new Date(o.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'});
   const canReverse=!closed&&!dateEdit&&!o.request?.duplicate_debit&&!['activate','obligation','obligation_release','receipt_correction','historical_receipt'].includes(o.kind)&&!o.reverses&&!o.is_reversed&&!reversed.has(o.id);
   const edit=s.active&&payment?btn('Редактировать','correct-payment-date',o.id,locked):'';
   const cancel=canReverse?journalBtn('Отменить с причиной','reverse',o.id):'';
   html+='<article class="fw-card" data-fw-operation data-fw-delta="'+esc(delta)+'" data-fw-reason="'+esc(o.reason)+'"><h3>'+esc(payroll?.payroll_advance?'Аванс за проект':historyTitle(o.reason))+'</h3><p>'+esc(dateLabel)+' · №'+o.revision+'</p>'+
    (dateEdit?row('Дата оплаты '+fmtDate(o.date_details?.previous_date)+' → '+fmtDate(o.date_details?.date),o.date_details?.amount):
      payroll?.paid_in_balance_check?row('Учтено при сверке остатка',payroll.amount):row(movement,Math.abs(delta)))+
    (corrected?'<details><summary>Исправление до сверки</summary>'+row('Изначально было записано',originalDelta)+'</details>':'')+
    (edit?'<div class="fw-operation-actions">'+cancel+edit+'</div>':cancel)+'</article>';
  }
  html+=btn('Более ранние операции','history','',locked)+receiptCorrections+journalBtn('Распределить деньги','transfer');
  if(s.links?.length)html+='<details class="fw-card" data-fw-section="payment-links"><summary>Связи ранее внесённых оплат</summary>'+(s.links||[]).map(l=>'<div class="fw-row"><span>'+esc(l.reason)+' · '+money(l.amount)+'</span>'+btn('Отменить связь','unlink',l.id,locked)+'</div>').join('')+'</details>';
  if(s.changes?.length)html+='<details class="fw-card" data-fw-section="plan-history"><summary>История планов и переводов</summary>'+(s.changes||[]).map(h=>'<div class="fw-card"><b>'+esc(h.after_value?.label||h.after_value?.reason||({plan:'План платежа',pay:'Фактическая оплата',rule:'Регулярное обязательство',wallet_transfer:'Перевод между счетами',reschedule:'Перенос срока',cancel:'Отмена остатка плана',wallet:'Новый счёт',stop_rule:'Остановка регулярного платежа'}[h.entity]||'Финансовое действие'))+'</b><p>'+esc(new Date(h.created_at).toLocaleString('ru-RU'))+'</p>'+(h.before_value?.amount?row('Сумма до',h.before_value.amount):'')+(h.after_value?.amount?row('Сумма после / операции',h.after_value.amount):'')+'<p>Прежний срок: '+esc(h.before_value?.due_date||'—')+' · Новый срок: '+esc(h.after_value?.due_date||'—')+'</p></div>').join('')+'</details>';
 }
 if(root.financeMarkup===html){
  if(tab==='review')ARHITTEKMoneyReview.mount(root.querySelector('[data-fw-review]'),s);
  return;
 }
 root.financeMarkup=html;
 const activeAction=root.contains(document.activeElement)?document.activeElement.dataset.fw:null;
 const activeId=document.activeElement?.dataset.id;
 const openSections = new Set(Array.from(root.querySelectorAll("details[data-fw-section][open]"), element => element.dataset.fwSection));
 const search=root.querySelector('[data-fw-search]');
 const query=search?.value||'';
 const searchFocused=search&&document.activeElement===search;
 root.innerHTML=html;
 if(tab==='review')ARHITTEKMoneyReview.mount(root.querySelector('[data-fw-review]'),s);
 const searchField=root.querySelector('[data-fw-search]');
 if(searchField){
  searchField.value=query;
  const entries=Array.from(root.querySelectorAll('[data-fw-operation]'),card=>{
   // Index the operation itself. Balance after posting and action buttons are separate information.
   const movement=card.querySelector('.fw-row');
   const fields=[card.querySelector('h3').textContent,card.dataset.fwReason,card.querySelector('p').textContent,
    movement.querySelector('span').textContent,movement.querySelector('strong').textContent,card.dataset.fwDelta];
   return {card,fields:fields.map(normalizeHistoryText)};
  });
  searchField.oninput=()=>{
   const needle=normalizeHistoryText(searchField.value);
   for(const {card,fields} of entries)card.hidden=!fields.some(field=>field.includes(needle));
   const empty=root.querySelector('[data-fw-empty]');
   if(empty)empty.hidden=!!needle;
   root.querySelector('[data-fw-no-match]').hidden=!needle||entries.some(({card})=>!card.hidden);
  };
  searchField.oninput();
  if(searchFocused)searchField.focus({preventScroll:true});
 }
 for (const section of root.querySelectorAll("details[data-fw-section]")) section.open = openSections.has(section.dataset.fwSection);
 bind(root,retainHeadingFocus);
 if(activeAction){
  const restored=[...root.querySelectorAll('[data-fw]')].find(button=>button.dataset.fw===activeAction&&button.dataset.id===activeId);
  restored?.focus({preventScroll:true});
 }
}
function routeState(){
 const root=$('financeWorkspace'),expenses=breakdownState(root,'expenses'),receipts=breakdownState(root,'receipts');
 return {tab,settingsLink,staff:breakdownState(root,'staff'),withdrawn:breakdownState(root,'withdrawn'),expensesOpen:expenses.open,expensesScrollTop:expenses.scrollTop,
  receiptsOpen:receipts.open,receiptsScrollTop:receipts.scrollTop};
}
function restoreRouteState(saved){
 if(!owner())return;
 if(enabled()&&['more','calendar','history','accounts','settings','forecast','archive','review'].includes(saved.tab)){
  tab=saved.tab;
  settingsLink=['more','history','settings','calendar','accounts','forecast','review'].includes(saved.settingsLink)?saved.settingsLink:null;
 }
 render();
 const root=$('financeWorkspace');
 restoreBreakdown(root,'expenses',{open:saved.expensesOpen,scrollTop:saved.expensesScrollTop});
 restoreBreakdown(root,'receipts',{open:saved.receiptsOpen,scrollTop:saved.receiptsScrollTop});
 restoreBreakdown(root,'staff',saved.staff);restoreBreakdown(root,'withdrawn',saved.withdrawn);
}
function openTools(section){
 if(!owner())return;
 if(!state.financialDataReady||state.financialDataError||loadAllInFlight){showToast('Обновите финансовые данные, чтобы продолжить');return;}
 if(section==='record-withdrawal'){
  if(enabled()&&!ready()){showToast('Обновите финансовые данные, чтобы продолжить');return;}
  if(enabled()&&!snapshot().active){showToast('Сначала подтвердите остаток компании');return;}
  openCompanyWithdrawal();
  return;
 }
 if(!enabled()){
  if(!state.financialJournal?.active&&['balance','activate'].includes(section)){ARHITTEKJournal.activate().catch(error=>showToast(error.message));return;}
  if(section==='record-income'){openCompanyIncomeSheet(null);return;}
  showToast('Для этого действия требуется обновлённый журнал');return;
 }
 if(!ready()){showToast('Обновите финансовые данные, чтобы продолжить');return;}
 if(['record-income','balance','activate'].includes(section)){
  if(!snapshot().active){
   if(snapshot().opening_mode==='zero'){showToast('Учёт остатка начнётся '+fmtDate(snapshot().start_date));return;}
   ARHITTEKJournal.activate().catch(error=>showToast(error.message));return;
  }
  const action=section==='record-income'?'record-income':'company-balance';
  act(action).catch(error=>showToast(error.message));
  return;
 }
 if(!['more','settings','history','calendar','accounts','forecast','review'].includes(section))return;
 const fromSettings=$('view-settings')?.classList.contains('active');
 if(!$('view-finance')?.classList.contains('active'))$('nav-finance')?.click();
 settingsLink=fromSettings?section:null;
 tab=section;render();
 const root=$('financeWorkspace');if(root)focusPageTitle(root);
}
function focusPageTitle(root){
 const heading=root.querySelector('h1');
 if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
}
function bind(root,retainHeadingFocus){
 if(retainHeadingFocus)focusPageTitle(root);
 for(const button of root.querySelectorAll('[data-fw-tab]')){
  button.onclick=()=>{
   tab=button.dataset.fwTab;
   render();
   focusPageTitle(root);
   root.scrollIntoView?.({block:'start'});
  };
 }
 for(const button of root.querySelectorAll('[data-fw]')){
  button.onclick=()=>{button.focus({preventScroll:true});return act(button.dataset.fw,button.dataset.id).catch(error=>showToast(error.message));};
 }
}
function input(label,name,value='',type='text'){
 if(name==='reason')return '<label>'+esc(label)+'<textarea name="reason" rows="3">'+esc(value)+'</textarea></label>';
 return '<label>'+esc(label)+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(type==='number'?'min="0.01" step="0.01"':'')+'></label>';}
function select(label,name,options,value=''){return '<label>'+esc(label)+'<select name="'+name+'">'+options.map(([id,label])=>'<option value="'+esc(id)+'" '+(String(id)===String(value)?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>';}
function calendarSite(id){
 const project=id&&getFinancialProjects().find(p=>p.id===id);
 return project&&ARHITTEKCash.constructionProject(state,project)?project:null;
}
function siteFundingOwner(key){
 const [kind,id]=String(key||'').split(':');
 return ['project','costs','team'].includes(kind)?calendarSite(id):null;
}
function sitePlanPayment(item){
 const site=calendarSite(item.project_id);
 const held=item.funding.startsWith('obligation:');
 const source=held?item.terms?.original_funding:item.funding;
 if(!site&&!siteFundingOwner(source))return null;
 const project='project:'+item.project_id;
 const allowed=site&&(source===project||item.direction==='expense'&&(
  source==='costs:'+item.project_id||item.employee_id&&String(source).startsWith('team:'+item.project_id+':'+item.employee_id+':')
 ))&&(!held||item.direction==='expense'&&item.funding==='obligation:'+item.id);
 if(!allowed)return {error:'Источник оплаты не соответствует объекту. Отмените неоплаченный остаток плана и создайте план из бюджета нужного объекта.'};
 if(item.direction==='income')return null;
 const available=Math.max(0,number(snapshot()?.balances?.[item.funding]));
 return {available,message:'На эту оплату из денег объекта «'+site.name+'» доступно '+money(available)+'.'};
}
function bindPlanFunding(fields,options,direction){
 const hint=document.createElement('p');
 hint.setAttribute('role','status');fields.project_id.closest('label').after(hint);
 const general=options.filter(([key])=>!siteFundingOwner(key));
 const update=()=>{
  const site=calendarSite(fields.project_id.value);
  if(fields.funding){
   const choices=site?[['project:'+site.id,'Бюджет объекта · '+site.name]]:general;
   const previous=fields.funding.value;
   fields.funding.replaceChildren(...choices.map(([key,name])=>new Option(name,key)));
   if(choices.some(([key])=>key===previous))fields.funding.value=previous;
  }
  hint.hidden=!site;
  if(site)hint.textContent=direction==='income'?'Деньги поступят на объект «'+site.name+'».':
   'Источник — бюджет объекта «'+site.name+'». Доступно '+money(Math.max(0,number(snapshot()?.balances?.['project:'+site.id])))+'.';
 };
 fields.project_id.addEventListener('change',update);update();
}
function bindReceiptLimit(dialog,projectId,planKey){
 const form=dialog.querySelector('form'),fields=form.elements,amount=fields.amount;
 const submit=form.querySelector('button[type="submit"]'),hint=document.createElement('p');
 hint.id='fw-receipt-limit';hint.setAttribute('role','status');amount.closest('label').after(hint);
 amount.setAttribute('aria-describedby',hint.id);
 const alert=form.querySelector('.fw-form-error');
 let lastError='';
 const update=(initial=false)=>{
  const id=projectId(fields),project=id&&getFinancialProjects().find(p=>p.id===id);
  const cap=project&&projectClientPaymentCap(project);
  let error='',message=cap?cap.message:'';
  if(cap){
   const pending=planKey?snapshot()?.items?.find(item=>item.key===planKey)?.remaining:cap.remaining;
   const maximum=Math.min(cap.remaining,number(pending));
   const planMessage='По плану осталось получить '+money(maximum)+'.';
   if(maximum<cap.remaining)message+=' '+planMessage;
   amount.max=String(maximum);
   if(initial&&planKey&&amount.valueAsNumber>maximum)amount.value=maximum>0?String(maximum):'';
   if(cap.remaining<=0||amount.valueAsNumber>cap.remaining)error=cap.message;
   else if(maximum<=0||amount.valueAsNumber>maximum)error=planMessage;
  }else amount.removeAttribute('max');
  hint.hidden=!cap;
  if(hint.textContent!==message)hint.textContent=message;
  if(lastError&&alert.textContent===lastError&&error!==lastError)alert.textContent='';
  lastError=error;
  amount.setCustomValidity(error);submit.disabled=!!error;
  return error;
 };
 fields.project_id?.addEventListener('change',()=>update());
 amount.addEventListener('input',()=>update());
 dialog.updateReceiptLimit=()=>update();
 update(true);
}
function bindActualDate(input,day){
 input.max=day;
 const validate=()=>{
  const value=input.value;
  const parsed=new Date(value+'T00:00:00Z');
  const valid=!value||(/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value);
  input.setCustomValidity(!valid?'Укажите дату в формате ГГГГ-ММ-ДД':value>day?'Дата оплаты не может быть в будущем':value&&input.min&&value<input.min?'Дата раньше начала учёта':'');
 };
 input.addEventListener('input',validate);input.addEventListener('change',validate);validate();
}
function form(title,html,build,options={}){
 if(!ready())throw new Error('Сначала обновите подтверждённые данные');modal?.remove();modal=document.createElement('div');modal.id='financeWorkspaceModal';modal.className='sheet-overlay active';
 const reasonField=options.reasonFromLabel?'':input('Основание операции','reason');
 const opener=document.activeElement;
 modal.innerHTML='<form class="sheet fw-form" role="dialog" aria-modal="true" aria-labelledby="fw-form-title"><h2 id="fw-form-title" tabindex="-1">'+esc(title)+'</h2>'+html+reasonField+'<p class="fw-form-error" role="alert"></p><button class="btn btn-primary" type="submit">'+esc(options.submit||'Подтвердить')+'</button><button class="btn btn-secondary" data-close type="button">Закрыть</button></form>';
 $('toast')?.classList.remove('show');
 document.body.appendChild(modal);
 modal.querySelector('h2').focus();
 const close=()=>{
  modal?.remove();modal=null;
  const restored=opener?.isConnected?opener:[...document.querySelectorAll('#financeWorkspace [data-fw]')].find(b=>b.dataset.fw===opener?.dataset.fw&&b.dataset.id===opener?.dataset.id);
  queueMicrotask(()=>{if(!modal&&restored?.isConnected)restored.focus({preventScroll:true});});
 };
 modal.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.stopPropagation();if(!busy)close();return;}
  if(event.key!=='Tab')return;
  const stops=[...modal.querySelectorAll('input,select,button,summary,textarea')].filter(el=>!el.disabled&&el.getClientRects().length);
  const first=stops[0],last=stops.at(-1);
  if(event.shiftKey&&(document.activeElement===first||document.activeElement===modal.querySelector('h2'))){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 });
 modal.querySelector('[name="funding"]')?.addEventListener('change',e=>{const parts=e.target.value.split(':');if(parts[0]==='team'||parts[0]==='costs'){const project=modal.querySelector('[name="project_id"]'),employee=modal.querySelector('[name="employee_id"]');if(project)project.value=parts[1];if(employee)employee.value=parts[0]==='team'?parts[2]:'';}});
 const reasonError=options.reasonFromLabel?'Уточните назначение платежа (минимум 3 символа)':'Укажите основание';
 modal.querySelector('form').addEventListener('input',event=>{
  if(!['reason','label'].includes(event.target.name))return;
  const fields=event.currentTarget.elements;
  const value=fields.reason?.value.trim()||(options.reasonFromLabel?fields.label?.value.trim():'');
  const alert=event.currentTarget.querySelector('[role="alert"]');
  if(value?.length>=3&&alert.textContent===reasonError)alert.textContent='';
 });
 if(options.receiptProject)bindReceiptLimit(modal,options.receiptProject,options.planKey);
 const actor=session.token;modal.querySelector('[data-close]').onclick=()=>{if(!busy)close();};
 modal.querySelector('form').onsubmit=async e=>{e.preventDefault();if(busy||actor!==session?.token||!owner())return;const f=Object.fromEntries(new FormData(e.target));try{const limitError=modal.updateReceiptLimit?.();if(limitError)throw new Error(limitError);if(options.reasonFromLabel&&!f.reason?.trim())f.reason=f.label.trim();if(f.reason.trim().length<3)throw new Error(reasonError);const command=build(f);await send(command.command,command.payload);if(actor===session?.token)close();}catch(error){if(actor===session?.token&&modal)modal.querySelector('[role="alert"]').textContent=error.message;}};
}
function showReconciliationDifference(balance,workspace){
 const fields=modal.querySelector('form').elements;
 const preview=document.createElement('p');
 preview.dataset.fwCountPreview='';
 preview.setAttribute('aria-live','polite');
 const impact=document.createElement('div');
 impact.className='fw-impact';
 impact.dataset.fwCountImpact='';
 impact.setAttribute('aria-live','polite');
 fields.target.closest('label').after(preview,impact);
 const update=()=>{
  const current=balance(fields.wallet_id?.value);
  const counted=fields.target.valueAsNumber;
  preview.hidden=!Number.isFinite(current)||!Number.isFinite(counted)||!fields.target.validity.valid;
  impact.hidden=preview.hidden;
  if(preview.hidden){preview.textContent='';impact.textContent='';return;}
  const difference=Math.round(counted*100)-Math.round(current*100);
  const cash=companyCash(workspace);
  const account=workspace.wallets.find(w=>w.active&&w.id===fields.wallet_id?.value);
  const transition=(label,was)=>label+' '+money(was)+' → '+money((Math.round(was*100)+difference)/100);
  impact.textContent=(cash===null?'Баланс компании не подтверждён':transition('Компания',cash))+'\n'+

   (account&&workspace.wallets.length>1?transition(walletName(account),account.balance)+'\n':'')+
   'Бюджеты объектов без изменений.';
  preview.textContent=difference<0?'По пересчёту меньше на '+money(-difference/100):difference>0?'По пересчёту больше на '+money(difference/100):'Пересчёт совпадает с учётом.';
 };
 fields.target.addEventListener('input',()=>{fields.confirmed.checked=false;update();});
 fields.wallet_id?.addEventListener('change',()=>{fields.confirmed.checked=false;update();});
 update();
}
async function send(command,payload,restore=null){
 if(busy||!ready())throw new Error('Дождитесь обновления финансов');const old=pending();if(old&&!restore)throw new Error('Сначала повторите подтверждение предыдущей отправки');
 const request=restore||{command,payload,operation:crypto.randomUUID(),revision:state.financialJournal.revision};sessionStorage.setItem(pendingKey(),JSON.stringify(request));busy=true;const actor={token:session.token,id:session.employeeId},key=pendingKey();
 try{const r=await sb.rpc('confirm_finance_workspace',{p_command:request.command,p_payload:request.payload,p_operation:request.operation,p_revision:request.revision});if(r.error){if(/^(22|23|40|42)/.test(String(r.error.code||''))||r.error.code==='PGRST202'){sessionStorage.removeItem(key);}throw new Error(r.error.message||'Операция не подтверждена');}if(!accepted(r.data,actor))throw new Error('Сервер вернул устаревшую версию. Обновите журнал.');sessionStorage.removeItem(key);await loadAll();showToast('Финансовые данные подтверждены');}
 finally{busy=false;render();}
}
function correctReceipt(id){
 if(!ready())throw new Error('Обновите финансовые данные');
 const e=(state.ledger||[]).find(x=>x.id===id);if(!e)return;
 form('Исправить оплату клиента',row('Оплата клиента',e.amount)+
 select('Как получены деньги','mode',[['date','Известна фактическая дата'],['before','До начала текущего учёта · дата неизвестна']])+
 input('Фактическая дата получения','date',e.entry_date,'date')+
 '<p>Дата получения определяет месяц поступления. Без точной даты оплата учитывается только в расчётах с клиентом. Для остатка кассы учитываются изменения с '+esc(fmtDate(snapshot().start_date))+'.</p>',
 f=>({command:'correct_receipt',payload:{source:id,date:f.mode==='date'?f.date:null,before_start:f.mode==='before',reason:f.reason}}));
 const mode=modal.querySelector('[name="mode"]'),date=modal.querySelector('[name="date"]');
 mode.value=e.received_before_start?'before':'date';date.max=snapshot().as_of;
 const sync=()=>{date.disabled=mode.value==='before';};mode.onchange=sync;sync();
}
function correctPaymentDate(id){
 if(!ready())throw new Error('Обновите историю операций');
 const journal=state.financialJournal,ops=[...(journal.operations||[]),...(journal.history||[])];
 const operation=ops.find(row=>row.id===id),payment=historyPayment(operation,ops);
 if(!payment)throw new Error('Оплата больше не найдена');
 const latest=snapshot();
 form('Изменить дату оплаты',row(historyTitle(operation.reason),payment.amount)+
  input('Фактическая дата оплаты','date',payment.date,'date')+
  '<input type="hidden" name="reason" value="Исправлена фактическая дата оплаты">'+
  '<p>По дате оплаты операция попадёт в нужный месяц.</p>',
  fields=>({command:'correct_payment_date',payload:{operation:id,date:fields.date,previous_date:payment.date,reason:fields.reason}}),
  {reasonFromLabel:true,submit:'Сохранить дату'});
 const date=modal.querySelector('[name="date"]');
 date.required=true;
 date.max=latest.as_of;
 if(latest.start_date)date.min=latest.start_date;
}
async function paySiteFeePlan(projectId,key){
 const item=snapshot()?.items?.find(row=>row.key===key&&row.project_id===projectId&&row.direction==='release');
 if(!item||!calendarSite(projectId)||!canAccessConstructionProject(projectId))throw new Error('План гонорара изменился. Обновите карточку объекта.');
 return act('pay',key);
}
async function act(action,id){
 if(!owner())return;
 if(action==='back-settings'){
  const link=settingsLink;
  tab='overview';settingsLink=null;
  $('settingsBtn')?.click();
  document.querySelector('[data-finance-tool="'+link+'"]')?.focus();
  return;
 }
 if(action==='correct-receipt'){correctReceipt(id);return;}
 if(action==='correct-payment-date'){correctPaymentDate(id);return;}
 if(action==='refresh'){await loadAll();lastRead=Date.now();render();return;}if(['overview','calendar','forecast'].includes(action)){tab=action;render();return;}
 if(action==='review'){openTools('review');$('financeWorkspace')?.scrollIntoView?.({block:'start'});return;}
 if(action==='retry'){const p=pending();if(p)await send(p.command,p.payload,p);return;}
 if(!ready())throw new Error('Сначала обновите данные');const s=snapshot();
 if(action==='record-company-expense'){
  const wallets=s.wallets.filter(w=>w.active);
  const cash=companyCash(s);
  if(!s.active||!wallets.length||cash===null)throw new Error('Сначала подтвердите остаток компании');
  if(cash<=0)throw new Error('Недостаточно денег компании для расхода.');
  const wallet=wallets.length===1?'<input type="hidden" name="wallet_id" value="'+esc(wallets[0].id)+'">':
   select('Счёт оплаты','wallet_id',[['','Выберите счёт'],...wallets.map(w=>[w.id,walletName(w)])]);
  form('Общий расход компании','<div class="fw-impact" role="status" data-fw-expense-preview></div>'+input('На что потратили','label')+input('Сумма, ₽','amount','','number')+
   input('Дата оплаты','date',s.as_of,'date')+wallet,f=>{
    if(snapshot().revision!==s.revision||snapshot().as_of!==s.as_of||companyCash(snapshot())!==cash)throw new Error('Остаток изменился. Откройте расход заново.');
    const account=wallets.find(w=>w.id===f.wallet_id),amount=Math.round(Number(f.amount)*100);
    if(!account)throw new Error('Выберите счёт оплаты.');
    if(amount>Math.round(cash*100))throw new Error('Сумма превышает баланс компании.');
    if(!isPooledWallet(s,account)&&amount>Math.round(account.balance*100))throw new Error('На выбранном счёте недостаточно денег.');
    return {command:'record',payload:{
    label:f.label.trim(),reason:f.reason.trim(),amount:Number(f.amount),date:f.date,wallet_id:f.wallet_id,
    direction:'expense',funding:'reserve'
   }};
   },{reasonFromLabel:true,submit:'Сохранить расход'});
  const fields=modal.querySelector('form').elements;
  fields.label.required=true;
  fields.label.minLength=3;
  fields.label.maxLength=180;
  fields.amount.required=true;
  fields.date.required=true;
  bindActualDate(fields.date,s.as_of);
  if(s.start_date)fields.date.min=s.start_date;
  fields.wallet_id.required=true;
  const preview=modal.querySelector('[data-fw-expense-preview]');
  const update=()=>{
   const account=wallets.find(w=>w.id===fields.wallet_id.value);
   const entered=fields.amount.valueAsNumber;
   const after=(Math.round(cash*100)-Math.round(entered*100))/100;
   const source=account?walletName(account):'Выберите счёт';
   preview.textContent='Средства компании · '+source+'\nБаланс компании '+money(cash)+
    (Number.isFinite(entered)&&fields.amount.validity.valid?' → '+money(after):'')+
    (wallets.length>1&&account?'\nНа счёте '+money(account.balance):'')+
    (after<0?'\nСумма превышает баланс компании.':'');
  };
  fields.wallet_id.onchange=fields.amount.oninput=update;update();
  return;
 }
 const projects=[['','Без проекта'],...(state.financialProjects||state.projects||[]).filter(p=>!p.deleted_at).map(p=>[p.id,p.name])],employees=[['','Без сотрудника'],...(state.employees||[]).filter(e=>!e.deleted_at).map(e=>[e.id,e.name])];
 const walletOptions=walletOptionsFor(s);
 const funding=[['reserve','Средства компании'],...Object.keys(s.balances||{}).filter(k=>k!=='reserve'&&k!=='amortization'&&!k.startsWith('obligation:')).map(k=>[k,accountName(k)])];
 if(['income','expense','release','project-plan','record-income'].includes(action)){
  const project=s.unscheduled_projects.find(p=>p.id===id),record=action==='record-income',direction=action==='project-plan'?'income':action.replace('record-','');
  const income=direction==='income',release=direction==='release';
  const title=record?'Записать поступление':(income?'Запланировать поступление':release?'Запланировать распределение':'Запланировать расход');
  const label=input(release?'На что распределить деньги':income?'За что поступление':'На что расход','label',project?'Оплата · '+project.name:'');
  const amount=input('Сумма, ₽','amount',project?.remaining||'','number');
  const timing=record?input('Дата оплаты','date',s.as_of,'date')+walletField(income?'Куда поступили деньги':'Откуда оплатили',walletOptions):input('Плановая дата (если известна)','due_date','','date');
  const projectField=select('Проект','project_id',projects,project?.id);
  const debt=direction==='expense'&&!record?select('Вид платежа','obligation',[['false','Запланированный расход'],['true','Начисленный долг — зарезервировать сумму']]):'';
  const details=select('Сотрудник','employee_id',employees)+input('Месяц начисления','payroll_month','','month')+
   (direction==='expense'?select('Источник средств','funding',funding):'')+
   (record?'<input type="hidden" name="certainty" value="confirmed">':select('Согласование','certainty',[['confirmed','Согласовано'],['expected','Требует уточнения']],project?'expected':'confirmed'))+
   input('Отдельный комментарий для журнала','reason');
  const extra='<details class="fw-extra"><summary>Сотрудник, '+(direction==='expense'?'источник средств и ':'')+'другие реквизиты</summary>'+details+'</details>';
  form(title,label+amount+timing+projectField+debt+extra,f=>{
   const site=calendarSite(f.project_id),obligation=f.obligation==='true';
   const source=direction==='expense'&&!site?f.funding:f.project_id?'project:'+f.project_id:'reserve';
   if(!site&&siteFundingOwner(source))throw new Error('Выберите бюджет того же объекта.');
   if(site&&obligation&&number(f.amount)>number(snapshot()?.balances?.[source]))throw new Error('В бюджете этого объекта недостаточно денег для резервирования.');
   return {command:record?'record':'plan',payload:{...f,amount:number(f.amount),obligation,direction,funding:source,terms:{payroll_month:f.payroll_month||null,recorded_at:new Date().toISOString(),basis:f.reason,employee:f.employee_id?(state.employees||[]).filter(e=>e.id===f.employee_id).map(e=>({id:e.id,role:e.role,fixed_salary:e.fixed_salary}))[0]:null}}};
  },{reasonFromLabel:true,submit:record?'Записать оплату':'Добавить в план',receiptProject:record?fields=>fields.project_id.value:null});
  const fields=modal.querySelector('form').elements;
  bindPlanFunding(fields,funding,direction);
  fields.label.required=true;
  fields.label.minLength=2;
  fields.label.maxLength=180;
  fields.amount.required=true;
  if(record){fields.date.required=true;bindActualDate(fields.date,s.as_of);fields.wallet_id.required=true;}

 }else if(action==='company-balance'){
  const wallets=s.wallets.filter(w=>w.active).sort((a,b)=>Number(b.is_default===true)-Number(a.is_default===true));
  const ownCash=companyCash(s);
  if(!wallets.length||ownCash===null)throw new Error('Обновите данные для сверки остатка компании');
  const choose=wallets.length>1?select('На каком счёте обнаружена разница','wallet_id',[['','Выберите счёт'],...walletOptions]):'';
  form('Изменить остаток компании',row('Текущий остаток компании',ownCash)+choose+input('Сколько денег у компании сейчас, ₽','target','','number').replace('min="0.01"','required min="0"')+
   '<p>Сложите наличные и деньги на счетах компании. Деньги заказчиков на ремонт учитываются в бюджетах объектов.</p>'+
   '<label class="fw-count-confirmation"><input name="confirmed" type="checkbox" role="switch" required> Сумму проверил</label>',f=>{
    if(snapshot().revision!==s.revision)throw new Error('Данные изменились. Откройте сверку заново.');
    const difference=Math.round(Number(f.target)*100)-Math.round(ownCash*100);
    const wallet=wallets.length===1?wallets[0]:wallets.find(w=>w.id===f.wallet_id);
    if(!difference)throw new Error('Указанная сумма уже совпадает с остатком');
    if(!wallet)throw new Error('Укажите счёт, на котором обнаружена разница.');
    const target=(Math.round(wallet.balance*100)+difference)/100;
    if(target<0&&!isPooledWallet(s,wallet))throw new Error(wallets.length===1?
     'На выбранном счёте недостаточно денег. Проверьте сумму и бюджеты объектов.':
     'На выбранном счёте недостаточно денег. Если разница затрагивает несколько счетов, выберите «Сверить отдельный счёт».');
    return {command:'wallet_reconcile',payload:{wallet_id:wallet.id,target,reason:f.reason,confirmed:f.confirmed==='on'}};
   });
  if(choose)modal.querySelector('[name="wallet_id"]').required=true;
  showReconciliationDifference(()=>ownCash,s);
 }else if(action==='wallet-reconcile'){
  if(companyCash(s)===null)throw new Error('Сначала обновите остаток компании.');
  form('Сверка отдельного счёта',walletField('Где пересчитали деньги',walletOptions)+
   input('Сколько денег при пересчёте','target','','number').replace('min="0.01"','min="0" required')+
   '<p>Разница изменит баланс компании. Укажите фактический остаток выбранного счёта.</p>'+
   '<label class="fw-count-confirmation"><input name="confirmed" type="checkbox" role="switch" required> Фактическую сумму проверил</label>',f=>{
    if(snapshot().revision!==s.revision)throw new Error('Данные изменились. Откройте сверку заново.');
    const w=s.wallets.find(w=>w.id===f.wallet_id&&w.active);
    if(!w||!f.target.trim())throw new Error('Проверьте счёт и сумму.');
    const delta=Math.round(Number(f.target)*100)-Math.round(w.balance*100);
    if(!delta)throw new Error('Указанная сумма уже совпадает с остатком');
    if(delta<0&&Math.round(companyCash(s)*100)+delta<0)throw new Error('Сверка не может расходовать деньги объектов.');
    return {command:'wallet_reconcile',payload:{...f,target:number(f.target),confirmed:f.confirmed==='on'}};
  });
  showReconciliationDifference(id=>s.wallets.find(w=>w.id===id)?.balance,s);
 }else if(action==='pay'){
  const item=s.items.find(x=>x.key===id);if(!item)throw new Error('Обязательство уже изменено');
  const siteFunds=sitePlanPayment(item);
  if(siteFunds?.error)throw new Error(siteFunds.error);
  if(siteFunds?.available===0)throw new Error(siteFunds.message);
  const maximum=Math.min(item.remaining,siteFunds?.available??item.remaining);
  const siteFee=item.direction==='release'&&calendarSite(item.project_id);
  const wallet=siteFee?'<input type="hidden" name="wallet_id" value="'+esc(walletOptions[0]?.[0]||'')+'">':walletField('Место оплаты',walletOptions);
  const info=siteFunds?'<p>'+esc(siteFunds.message)+'</p>':'';
  form(item.direction==='income'?'Подтвердить поступление':item.direction==='release'?(siteFee?'Получить гонорар по плану':'Подтвердить распределение'):'Подтвердить фактическую выплату','<p>'+esc(item.label)+' · '+esc(accountName(item.funding))+'</p>'+info+input('Сумма фактической оплаты','amount',maximum,'number')+input(siteFee?'Дата получения':'Дата','date',s.as_of,'date')+wallet,f=>{
   const current=snapshot()?.items?.find(x=>x.key===id);
   if(!current||current.project_id!==item.project_id||current.funding!==item.funding)throw new Error('План изменился. Откройте его заново.');
   const funds=sitePlanPayment(current);
   if(funds?.error)throw new Error(funds.error);
   if(funds&&number(f.amount)>funds.available)throw new Error(funds.message);
   return {command:'pay',payload:{...f,key:id,amount:number(f.amount)}};
  },
   {receiptProject:item.direction==='income'&&item.project_id?()=>item.project_id:null,planKey:id});
  if(siteFunds)modal.querySelector('[name="amount"]').max=String(maximum);
 }else if(action==='reschedule'){
  const item=s.items.find(x=>x.key===id);
  if(!item)throw new Error('Обязательство уже изменено');
  const currentDate=item.due_date?fmtDate(item.due_date):'Без срока';
  const details='<p><strong>'+esc(item.label)+'</strong> · '+money(item.remaining)+'</p><p>Текущий срок: '+esc(currentDate)+'</p>';
  form('Перенести срок',details+input('Новая дата','due_date',item.due_date||'','date'),f=>({command:'reschedule',payload:{...f,key:id}}));
 }else if(action==='cancel')form('Отменить неоплаченный остаток плана','<p>Фактические оплаты и история сохранятся.</p>',f=>({command:'cancel',payload:{...f,id}}));
 else if(action==='wallet')form('Добавить счёт',input('Название','name')+select('Тип','kind',[['cash','Наличные'],['bank','Банковский счёт']]),f=>({command:'wallet',payload:f}));
 else if(action==='wallet-transfer')form('Перевести между счетами',select('Откуда','from',walletOptions)+select('Куда','to',walletOptions,walletOptions[1]?.[0])+input('Сумма','amount','','number')+'<p>Перевод меняет только остатки выбранных счетов.</p>',f=>({command:'wallet_transfer',payload:{...f,amount:number(f.amount)}}));
 else if(['rule','replace-rule','salary-rule'].includes(action)){
  const old=s.rules.find(x=>x.id===id),employee=action==='salary-rule'?(state.employees||[]).find(e=>e.id===id):null;
  if(action==='salary-rule'&&(!employee||employee.active===false||employee.deleted_at||!employee.is_salaried||number(employee.fixed_salary)<=0))throw new Error('Проверьте оклад в карточке сотрудника.');
  if(employee&&s.rules.some(r=>r.employee_id===employee.id&&r.direction==='expense'&&!r.end_month))throw new Error('Оклад уже есть в регулярных обязательствах. Измените его с нового месяца.');
  if(action==='replace-rule' && (!old || old.end_month))throw new Error('Выберите действующую версию регулярного платежа.');
  const baseMonth=action==='replace-rule' && old.start_month>s.as_of?old.start_month:s.as_of;
  const d=new Date(baseMonth.slice(0,7)+'-01T12:00:00Z');if(action==='replace-rule'||employee)d.setUTCMonth(d.getUTCMonth()+1);const month=[d.toISOString().slice(0,7),s.opening_mode==='zero'?String(s.start_date||'').slice(0,7):''].sort().at(-1);
  const payroll=!!(employee||old?.employee_id);
  const direction=payroll?'<input type="hidden" name="direction" value="expense"><p>Выплата оклада по табелю</p>':
   select('Направление','direction',[['expense','Расход'],['income','Поступление']],old?.direction||'expense');
  form(action==='replace-rule'?'Изменить регулярный платёж':'Регулярный платёж',input('Название','label',employee?'Оклад · '+employee.name:old?.label||'')+direction+input('Сумма в месяц','amount',employee?.fixed_salary||old?.amount||'','number')+input('Первый месяц оплаты','start_month',month,'month')+input('До какого числа (1–28)','due_day',old?.due_day||10,'number')+'<p>Укажите месяц срока выплаты. Например, оклад за октябрь со сроком в ноябре начинается с ноября. Уже оплаченные суммы первого месяца не вносите повторно: проверьте исходный остаток обязательств.</p>',f=>({command:'rule',payload:{...f,amount:number(f.amount),due_day:number(f.due_day),start_month:f.start_month+'-01',certainty:'confirmed',...(action==='replace-rule'?{replace_id:id}:{}),employee_id:employee?.id||old?.employee_id||null,terms:{salary:employee?{employee_id:employee.id,amount:employee.fixed_salary,role:employee.role}:old?.terms||null,as_of:s.as_of}}}));
 }else if(action==='stop-rule')form('Остановить регулярный платёж','<p>Этот месяц остаётся в календаре. Новые месяцы создаваться не будут.</p>',f=>({command:'stop_rule',payload:{...f,id}}));
 else if(action==='link'){
  const source=s.unmatched.find(x=>x.id===id);
  if(!source)throw new Error('Оплата изменилась. Обновите журнал.');
  let projectId=null,employeeId=null;
  if(source.source_table==='ledger_entries'){
   const payment=(state.ledger||[]).find(x=>x.id===source.source_id&&!x.deleted_at);
   if(!payment)throw new Error('Исходная оплата не загружена. Обновите журнал.');
   projectId=payment.project_id||null;
   employeeId=payment.payee_employee_id||null;
  }else if(!['company_income','company_expenses'].includes(source.source_table)){
   throw new Error('Обновите журнал для проверки исходной оплаты.');
  }
  const items=s.items.filter(x=>x.origin!=='funded'&&x.direction!=='release'&&
   (source.cash_delta>0)===(x.direction==='income')&&
   (x.project_id||null)===projectId&&(x.employee_id||null)===employeeId);
  if(!items.length)throw new Error('Нет неоплаченного плана для этого сотрудника и проекта. Создайте соответствующий план.');
  form('Связать ранее внесённую оплату',select('Какой план погашает оплата','key',items.map(x=>[x.key,x.label+' · '+money(x.remaining)]))+input('Связываемая часть оплаты','amount',Math.min(source.remaining,items[0].remaining),'number')+'<p>Денежный остаток не изменится. При отмене исходной оплаты остаток плана восстановится автоматически.</p>',f=>({command:'link',payload:{...f,source:id,amount:number(f.amount)}}));
 }else if(action==='unlink')form('Отменить связь оплаты с планом','<p>Сама денежная операция сохранится. Неоплаченная часть плана восстановится.</p>',f=>({command:'unlink',payload:{...f,id}}));
 else if(action==='history'){
  const j=state.financialJournal,ops=[...(j.operations||[]),...(j.history||[])],actor=session.token;const r=await sb.rpc('get_financial_journal_history',{p_before:ops.length?Math.min(...ops.map(o=>o.revision)):null});if(r.error)throw r.error;if(actor!==session?.token||!owner())return;const seen=new Set(ops.map(o=>o.id));j.history=[...(j.history||[]),...(r.data||[]).filter(o=>!seen.has(o.id))];render();
 }
}
const moneyForms=new Set(['companyExpenseSheetOverlay','companyIncomeSheetOverlay','paymentSheetOverlay','salaryPaymentSheetOverlay','cashInvoiceOverlay']);
function attachWallet(overlay){
 if(!enabled()||!snapshot().active||!moneyForms.has(overlay.id)||!overlay.classList.contains('active'))return;
 const sheet=overlay.querySelector('.sheet')||overlay;
 let picker=sheet.querySelector('.fw-wallet-picker');
 const previous=picker?.querySelector('[name="wallet_id"]')?.value||overlay.dataset.financeWallet;
 if(!picker){
  picker=document.createElement('div');picker.className='field fw-wallet-picker';
  const target=sheet.querySelector('input[type="number"]')?.closest('.field');
  if(target)target.after(picker);else sheet.appendChild(picker);
 }
 const options=walletOptionsFor(snapshot());
 picker.innerHTML=walletField('Место оплаты',options);
 picker.hidden=options.length===1;
 const control=picker.querySelector('[name="wallet_id"]');
 control.classList.add('fw-wallet-select');
 if(previous&&options.some(([id])=>id===previous))control.value=previous;
 control.onchange=()=>overlay.dataset.financeWallet=control.value;
}
function observeMoneyForm(overlay){if(!moneyForms.has(overlay.id))return;new MutationObserver(()=>attachWallet(overlay)).observe(overlay,{attributes:true,attributeFilter:['class'],childList:true});attachWallet(overlay);}
function selectedWallet(){if(!enabled()||!snapshot().active)return null;return [...document.querySelectorAll('.sheet-overlay.active .fw-wallet-select')].find(el=>el.closest('.sheet')?.getClientRects().length)?.value||null;}
for(const id of moneyForms){if($(id))observeMoneyForm($(id));}
new MutationObserver(records=>{for(const r of records)for(const node of r.addedNodes)if(node.nodeType===1)observeMoneyForm(node);}).observe(document.body,{childList:true});
function clear(){tab='overview';settingsLink=null;document.querySelectorAll('.fw-wallet-picker').forEach(el=>el.remove());for(const id of moneyForms)if($(id))delete $(id).dataset.financeWallet;modal?.remove();modal=null;$('financeWorkspace')?.remove();document.getElementById('view-finance')?.classList.remove('finance-unified');}
const style=document.createElement('style');style.textContent=`#view-finance>:not(#financeWorkspace){display:none!important}#financeWorkspace{max-width:1100px;margin:auto;color:var(--text)}.fw-head,.fw-row,.fw-actions{display:flex;justify-content:space-between;align-items:center;gap:12px}.fw-head h1{margin:0;font-size:28px}.fw-head p,.fw-card p,.fw-status{font-size:13px;line-height:1.6;color:var(--text-dim)}.fw-tabs{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0}.fw-tabs button{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:10px;padding:12px;min-height:44px;cursor:pointer}.fw-tabs .active{background:var(--blue);color:white}.fw-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.fw-card{background:var(--card);border:1px solid var(--line);padding:20px;border-radius:14px;margin-bottom:14px;min-width:0}.fw-card h2{font-size:19px;margin-top:0}.fw-card h3{font-size:16px;margin:0}.fw-amount{display:block;font-size:26px;margin-top:12px}.fw-row{padding:10px 0;border-bottom:1px solid var(--line);align-items:flex-start}.fw-row>span{min-width:0;overflow-wrap:anywhere}.fw-row>strong{flex-shrink:0}.fw-actions{justify-content:flex-start;flex-wrap:wrap;margin:12px 0}.fw-card .btn,.fw-actions .btn,.fw-head .btn,.fw-warning .btn,#financeWorkspace>.btn{width:auto;min-height:44px;padding:11px 14px}.fw-warning{padding:14px;border:1px solid var(--line);border-radius:10px;line-height:1.5;margin:10px 0;color:var(--text)}.fw-form label{display:grid;gap:7px;margin:14px 0;font-size:13px}.fw-form input,.fw-form textarea,.fw-form select{font:inherit;width:100%;box-sizing:border-box;min-height:44px;border:1px solid var(--line);border-radius:8px;padding:11px;background:var(--card);color:var(--text)}.fw-form{max-width:700px}.fw-form-error{color:var(--red)}.fw-table{overflow:auto}.fw-table table{border-collapse:collapse;width:100%;font-size:13px}.fw-table td,.fw-table th{padding:10px;border-bottom:1px solid var(--line);white-space:nowrap}@media(max-width:600px){.fw-grid{grid-template-columns:1fr}.fw-row{flex-wrap:wrap}.fw-head{align-items:flex-start}.fw-tabs button{flex:1 0 27%}.fw-card{padding:16px}.fw-amount{font-size:24px}}`;document.head.appendChild(style);
style.textContent += `
.fw-form .fw-count-confirmation{display:flex;align-items:center;gap:10px;min-height:44px;cursor:pointer}
#financeWorkspace .fw-page-head{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:0 0 20px}
#financeWorkspace .fw-page-head h1{margin:4px 0;font-size:clamp(23px,3vw,32px);line-height:1.18}
#financeWorkspace .fw-page-head .btn{width:auto;flex:none}
#financeWorkspace .fw-path{display:flex;align-items:center;gap:8px;color:var(--text-dim)}
#financeWorkspace .fw-path .fw-route{background:none;border:0;padding:7px 0;color:var(--blue);font:inherit;font-size:13px;min-height:44px;cursor:pointer}
#financeWorkspace .fw-directory{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-bottom:16px}
#financeWorkspace .fw-group{min-width:0;border:1px solid var(--line);background:var(--card);border-radius:16px;padding:16px 20px}
#financeWorkspace .studio-money-grid + .fw-group{box-sizing:border-box;max-width:640px;margin:0 auto}
#financeWorkspace .fw-group h2{margin:0 0 6px;font-size:17px;line-height:1.35}
#financeWorkspace .fw-group .btn,#financeWorkspace .fw-group .fw-route{display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%;min-height:44px;padding:10px 0;background:none;border:none;border-radius:0;color:var(--text);text-align:left;cursor:pointer;font:inherit;font-size:15px}
#financeWorkspace .fw-group button + button{border-top:1px solid var(--line)}
#financeWorkspace .fw-group button::after{content:'';width:7px;height:7px;border:solid var(--blue);border-width:1.5px 1.5px 0 0;transform:rotate(45deg);margin-right:3px;flex:none}
#financeWorkspace .fw-group button:disabled{opacity:.45;cursor:default}
#financeWorkspace .fw-report .fw-grid{margin-top:14px;grid-template-columns:repeat(2,minmax(0,1fr))}
@media(max-width:740px){#financeWorkspace .fw-report .fw-grid{grid-template-columns:1fr}}

#financeWorkspace .fw-direction-income{background:var(--card);border:1px solid var(--line);border-radius:18px;margin-top:16px;padding:clamp(16px,2.5vw,26px)}
#financeWorkspace .fw-breakdown summary{cursor:pointer;color:var(--blue);font-size:.86rem;padding:4px 0}
#financeWorkspace .fw-breakdown ul{list-style:none;margin:6px 0 0;padding:0;max-height:min(18rem,42vh);overflow-y:auto;overscroll-behavior-y:contain;scrollbar-width:thin}
#financeWorkspace .fw-breakdown ul:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
#financeWorkspace .fw-breakdown li{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:9px 0;border-top:1px solid var(--line);font-size:.85rem}
#financeWorkspace .fw-breakdown li div{min-width:0;overflow-wrap:anywhere}
#financeWorkspace .fw-breakdown li small{display:block}
#financeWorkspace .fw-breakdown li b{font-variant-numeric:tabular-nums;white-space:nowrap}
#financeWorkspace .fw-direction-income .fw-income-group th{width:auto;text-align:left;padding:14px 0 4px;border-bottom:0;font-weight:650}
#financeWorkspace .fw-direction-income h2{font-size:1.15rem;margin:0 0 12px;color:var(--text)}
#financeWorkspace .fw-direction-income table{width:100%;border-collapse:collapse;font:inherit;table-layout:fixed}
#financeWorkspace .fw-direction-income th,#financeWorkspace .fw-direction-income td{padding:10px 0;border-bottom:1px solid var(--line);text-align:left;font-weight:400;overflow-wrap:anywhere;color:var(--text)}
#financeWorkspace .fw-direction-income thead th{font-size:.85rem;color:var(--text-dim)}
#financeWorkspace .fw-direction-income th:last-child,#financeWorkspace .fw-direction-income td{text-align:right;padding-left:8px;width:43%;font-variant-numeric:tabular-nums}
#financeWorkspace .fw-direction-income tbody tr:last-child > *{border-bottom:0}
#financeWorkspace .fw-overview-title{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,3.6fr) minmax(0,1fr);grid-template-areas:"heading balance period";align-items:center;gap:12px;margin:6px 0 22px}
#financeWorkspace .fw-company-balance{grid-area:balance;display:grid;justify-items:center;gap:2px;min-width:0;padding:10px 16px;border:1px solid var(--line);border-radius:16px;background:var(--card)}
#financeWorkspace .fw-company-balance span{font-size:.9rem;color:var(--text)}
#financeWorkspace .fw-company-balance[data-balance-state=verified]{background:var(--blue-soft);border-color:var(--blue)}
#financeWorkspace .fw-company-balance:is([data-balance-state=negative],[data-balance-state=unverified]){border-color:var(--red)}
#financeWorkspace .fw-company-balance .fw-home-status{color:var(--text);text-align:center;line-height:1.35;overflow-wrap:anywhere}
#financeWorkspace .fw-review-link{margin-block:14px}
#financeWorkspace .fw-review-link button{width:100%}
#financeWorkspace .fw-review{min-width:0;overflow-wrap:anywhere}
#financeWorkspace .fw-review summary{font-weight:650;cursor:pointer;line-height:1.4;padding:10px 0}
#financeWorkspace .fw-review p{line-height:1.5;margin:10px 0}
#financeWorkspace .fw-review ul{padding:0 6px;max-height:min(50vh,420px);overflow-y:auto;list-style:none;overscroll-behavior:contain}
#financeWorkspace .fw-review li{border-bottom:1px solid var(--line);padding:11px 0;font-variant-numeric:tabular-nums;line-height:1.45}
#financeWorkspace .fw-review .fw-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:10px}
#financeWorkspace .fw-review input{box-sizing:border-box;width:100%;min-width:0;min-height:44px;padding:8px;font-size:16px;border:1px solid var(--line);border-radius:9px;color:var(--text);background:var(--card)}
#financeWorkspace .fw-review label{display:grid;min-width:0;gap:6px}
.fw-impact{font-size:14px;line-height:1.65;white-space:pre-line;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;background:var(--blue-soft);padding:12px;border-radius:12px;color:var(--text)}
#financeWorkspace .fw-company-balance strong{color:var(--text);font-size:clamp(1.5rem,3vw,2rem);line-height:1.15;letter-spacing:-.03em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
#financeWorkspace .fw-overview-title h1{grid-area:heading;margin:0;font-size:clamp(1.55rem,3vw,2.1rem);color:var(--text)}
#financeWorkspace .fw-overview-title p{grid-area:period;text-align:right;margin:0;color:var(--text-dim);font-size:.92rem}
#financeWorkspace .fw-overview-title p::first-letter{text-transform:uppercase}
#financeWorkspace .fw-overview-grid{max-width:none;margin:0;display:grid;align-items:start;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
#financeWorkspace .fw-overview-grid article{aspect-ratio:auto;min-width:0;min-height:148px;justify-content:flex-start;gap:10px;padding:clamp(16px,2.5vw,26px);border:1px solid var(--line);border-radius:18px;background:var(--card);color:var(--text);font:inherit}
#financeWorkspace .fw-overview-grid span{font-size:1rem;font-weight:600;line-height:1.35}
#financeWorkspace .fw-overview-grid strong{font-variant-numeric:tabular-nums;font-size:clamp(1.45rem,3vw,2.45rem);letter-spacing:-.03em;line-height:1.15;overflow-wrap:anywhere}
#financeWorkspace .fw-overview-grid small,.fw-home-status{color:var(--text-dim);font-size:.85rem;line-height:1.45}
#financeWorkspace .fw-overview-grid [data-fw="record-company-expense"]{min-height:44px;width:auto;max-width:100%;margin:4px 0 0;padding:8px 14px;white-space:normal}
#financeWorkspace .fw-operation-actions{display:flex;flex-wrap:wrap;gap:8px}
#financeWorkspace .fw-operation-actions [data-fw="correct-payment-date"]{margin-left:auto}
#financeWorkspace .fw-overview-grid article:first-child{border-color:var(--blue);background:var(--blue-soft);color:var(--text)}
#financeWorkspace .fw-month-archive{margin-top:22px}
#financeWorkspace .fw-month-archive h2{margin-bottom:9px;font-size:1.05rem}
#financeWorkspace .fw-archive-month{margin-bottom:8px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
#financeWorkspace .fw-archive-month>summary{cursor:pointer;padding:12px 15px;font-weight:650;text-transform:capitalize}
#financeWorkspace .fw-archive-month[open]>summary{border-bottom:1px solid var(--line)}
#financeWorkspace .fw-archive-month [data-archive-report]{padding:12px}
#financeWorkspace .fw-archive-month .fw-overview-grid article{min-height:0;padding:14px}
#financeWorkspace .fw-archive-month h3{margin:0 0 8px;font-size:1rem}
#financeWorkspace .fw-project-month{background:var(--card);border:1px solid var(--line);border-radius:18px;margin-top:16px;padding:clamp(16px,2.5vw,26px);min-width:0}
#financeWorkspace .fw-project-month h2{font-size:1.15rem;margin:0 0 5px}
#financeWorkspace .fw-project-month>p{margin:0 0 14px;color:var(--text-dim);font-size:.85rem;line-height:1.45}
#financeWorkspace .fw-project-month-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
#financeWorkspace .fw-project-column{min-width:0;border:1px solid var(--line);border-radius:12px;padding:14px}
#financeWorkspace .fw-project-column h3{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:1rem;margin:0 0 9px}
#financeWorkspace .fw-project-column h3 strong{font-size:1.45rem;font-variant-numeric:tabular-nums}
#financeWorkspace .fw-project-direction{border-top:1px solid var(--line);padding:9px 0}
#financeWorkspace .fw-project-direction-title{display:flex;justify-content:space-between;gap:12px;font-size:.92rem;font-weight:600}
#financeWorkspace .fw-project-direction-title strong{font-variant-numeric:tabular-nums}
#financeWorkspace .fw-project-direction ul{list-style:none;padding:0 0 0 12px;margin:6px 0 0;max-height:210px;overflow:auto;overscroll-behavior:contain}
#financeWorkspace .fw-project-direction li{padding:5px 0;line-height:1.35;overflow-wrap:anywhere}
#financeWorkspace .fw-project-direction li+li{border-top:1px solid var(--line)}
#financeWorkspace .fw-project-direction li small{display:block;color:var(--text-dim)}
#financeWorkspace .fw-project-month .fw-project-note{margin:12px 0 0}
@media(max-width:600px){
 #financeWorkspace .fw-overview-title{grid-template-columns:1fr auto;grid-template-areas:"heading period" "balance balance";gap:14px 8px}
 #financeWorkspace .fw-company-balance{justify-items:center}
 #financeWorkspace .fw-project-month-grid{grid-template-columns:1fr}
}
@media(max-width:780px){#financeWorkspace .fw-overview-grid{grid-template-columns:1fr}#financeWorkspace .fw-overview-grid article{min-height:0;gap:6px}#financeWorkspace .fw-overview-grid strong{font-size:1.8rem}}
#financeWorkspace details>summary{cursor:pointer;min-height:44px;align-content:center}
#financeWorkspace .fw-search{display:grid;gap:6px;margin:12px 0 18px;font-size:14px;font-weight:600}
#financeWorkspace .fw-search input{width:100%;min-height:44px;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--text);font:inherit}
#financeWorkspace [hidden]{display:none!important}
@media(max-width:640px){#financeWorkspace .fw-directory{grid-template-columns:1fr;gap:10px}#financeWorkspace .fw-group{padding:12px 16px}#financeWorkspace .fw-page-head{margin-bottom:12px}}
`;
for(const name of ['renderAll','renderCashFinance']){const old=window[name];if(typeof old==='function')window[name]=function(){const r=old.apply(this,arguments);schedule();return r;};}
for(const name of ['renderAnalytics','renderFinanceSalaries']){const old=window[name];if(typeof old==='function')window[name]=function(){if(enabled())return schedule();return old.apply(this,arguments);};}
const oldClear=ARHITTEKJournal.clear;ARHITTEKJournal.clear=function(){clear();oldClear();};
window.ARHITTEKFinanceWorkspace={withdrawalBalance:()=>ready()&&snapshot().active?withdrawalBalance(snapshot()):null,routeState,restoreRouteState,paySiteFeePlan,correctReceipt,enabled,render,schedule,refresh,accepted,clear,selectedWallet,managementSummary,openTools};
document.querySelector('.nav-btn[data-view="view-finance"]')?.addEventListener('click',()=>{tab='overview';settingsLink=null;schedule();if(enabled()&&Date.now()-lastRead>15000)void refresh();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&enabled()&&Date.now()-lastRead>30000)void refresh();});
setInterval(()=>{if(enabled()&&!document.hidden&&(snapshot().as_of!==ARHITTEKCash.day()||document.getElementById('view-finance')?.classList.contains('active')&&Date.now()-lastRead>25000))void refresh();},30000);
render();
})();
