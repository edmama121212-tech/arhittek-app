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
