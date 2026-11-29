/* ARHITTEK FINANCE OBLIGATIONS V4 */
(()=>{
'use strict';
if(window.__arhittekFinanceObligationsV4)return;
window.__arhittekFinanceObligationsV4=true;
const $=id=>document.getElementById(id), n=v=>Number.isFinite(Number(v))?Number(v):0;
const cash=v=>fmtMoney(n(v));
const esc=v=>{try{return escapeHtml(String(v??''));}catch(e){return String(v??'');}};
const dateISO=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const today=financeToday, isAdmin=()=>!!(window.session?.isAdmin||session?.isAdmin);
const monthName=k=>{const a=String(k||'').split('-').map(Number);return a[0]&&a[1]?new Date(a[0],a[1]-1,1).toLocaleDateString('ru-RU',{month:'long',year:'numeric'}):k;};
const day=(key,d)=>Math.max(1,Math.min(28,parseInt(localStorage.getItem(key)||d,10)||d));
const payroll=month=>{
 const {from,to}=timesheetMonthRange(month);
 return splitPayrollByEmployee(completedProjectEarningsForRange(from,to).employees).result;
};
const accrued=(emp,month)=>n(payroll(month)[emp]?.payout);
const paid=(emp,month,total)=>salaryPaymentState(emp,month,total).paid;
const balance=(emp,month,total)=>salaryPaymentState(emp,month,total).remaining;
function salaryDue(month){const a=month.split('-').map(Number),d=day('finance_salary_due_day',5),x=new Date(a[0],a[1],d);return dateISO(x);}
function dueThisMonth(month,key,def){const a=month.split('-'),d=day(key,def);return a[0]+'-'+a[1]+'-'+String(d).padStart(2,'0');}
const overdue=(sum,due)=>n(sum)>0&&today()>due;
window.salaryPaidForMonth=paid;
window.salaryBalanceForMonth=balance;
window.salaryPaymentsForMonth=(emp,month)=>salaryPaymentState(emp,month,0).rows;

function style(){
 if($('financeObligationStyle'))return;
 const s=document.createElement('style');s.id='financeObligationStyle';s.textContent=`
 #timesheetCard{padding:0;background:transparent;border:0}
 .payroll-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:8px}
 .payroll-summary>div,.payroll-card{border:1px solid var(--line);border-radius:14px;background:var(--card)}
 .payroll-summary>div{min-width:0;padding:12px}
 .payroll-summary>div:first-child{border-color:var(--blue);background:var(--blue-soft)}
 .payroll-summary span,.payroll-caption,.payroll-detail-label{display:block;font-size:.84rem;color:var(--text-dim)}
 .payroll-summary strong{display:block;margin-top:4px;font-size:clamp(1.125rem,3vw,1.55rem);line-height:1.2;overflow-wrap:anywhere}
 .payroll-card{margin:0 0 10px;overflow:hidden}
 .payroll-card.late{border-color:var(--red)}
 .payroll-head{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:56px;padding:13px;text-align:left;color:var(--text);background:none;border:0;cursor:pointer;font:inherit}
 .payroll-head>span{min-width:0;overflow-wrap:anywhere}
 .payroll-head .payroll-balance{text-align:right}
 .payroll-head[aria-expanded=true] .payroll-arrow{transform:rotate(90deg)}
 .payroll-arrow{display:inline-block;color:var(--text-dim);margin-right:6px}
 .payroll-caption{margin-top:3px}
 .payroll-metrics{display:flex;flex-wrap:wrap;justify-content:space-between;gap:7px 15px;margin:0;padding:0 13px 12px;font-size:.86rem}
 .payroll-metrics>div{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px}
 .payroll-metrics dt{color:var(--text-dim)}
 .payroll-metrics dd{margin:0;font-weight:650}
 .payroll-paid{color:var(--green)}
 .payroll-due{color:var(--red)}
 .payroll-pay{margin:0 13px 12px;width:calc(100% - 26px);min-height:44px}
 .payroll-more{border-top:1px solid var(--line);padding:12px 13px}
 .payroll-more h3{font:inherit;font-weight:700;margin:0 0 2px}
 .payroll-more section+section{margin-top:16px}
 .payroll-detail{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line);font-size:.9rem}
 .payroll-detail>div{min-width:0;overflow-wrap:anywhere}
 .payroll-detail-amount{text-align:right;font-variant-numeric:tabular-nums}
 .payroll-detail button{min-width:44px;min-height:44px}
 .payroll-status{margin:0 13px 10px;font-size:.85rem}
 .payroll-period-notes{margin:8px 0 14px}
 .payroll-period-notes .note{margin:6px 0}
 .payroll-advance-picker{margin:0 0 12px;padding:0 12px 10px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
 .payroll-advance-picker summary{cursor:pointer;padding-top:11px;font-size:.91rem;font-weight:650;color:var(--blue)}
 .payroll-advance-picker .field{margin:10px 0}
 .status-pill{font-size:9px;font-weight:700;padding:3px 7px;border-radius:15px;background:rgba(232,163,61,.1);color:var(--gold)}
 .status-pill.ok{background:rgba(50,170,105,.1);color:var(--green)}
 .status-pill.late{background:rgba(220,70,70,.1);color:var(--red)}
 .obligation-row{border:1px solid var(--line);border-radius:12px;padding:11px;margin-bottom:7px}.obligation-top{display:flex;justify-content:space-between;gap:10px}.obligation-top>div:last-child{text-align:right}.obligation-settings{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.obligation-settings .field{margin:0}
 @media(max-width:520px){.payroll-summary{grid-template-columns:1fr 1fr}.payroll-summary>div:first-child{grid-column:1/-1}.obligation-settings{grid-template-columns:1fr}}
 `;
 document.head.appendChild(s);
}
function pill(left,due){return left<=0?'<span class="status-pill ok">Оплачено</span>':overdue(left,due)?'<span class="status-pill late">Просрочено</span>':'<span class="status-pill">К оплате</span>';}

function payrollDetail(title,description,label,amount,kind='',action=''){
 return '<div class="payroll-detail"><div><strong>'+esc(title)+'</strong>'+
  (description?'<span class="payroll-caption">'+esc(description)+'</span>':'')+'</div>'+
  '<div class="payroll-detail-amount '+kind+'"><span class="payroll-detail-label">'+esc(label)+'</span><strong>'+cash(amount)+'</strong>'+action+'</div></div>';
}

renderTimesheet=function(){
 if(!isOwner())return;
 const input=$('ts-month'),card=$('timesheetCard');
 if(!input||!card)return;
 if(!state.salaryHistory){
  card.innerHTML='<div class="empty-state">История окладов недоступна. Обновите данные.</div>';
  return;
 }
 style();
 if(!input.value)input.value=today().slice(0,7);
 const month=input.value,{from,to}=timesheetMonthRange(month);
 const {employees:earned}=completedProjectEarningsForRange(from,to);
 const projects=new Map(getFinancialProjects().map(project=>[project.id,project]));
 const rows=payrollEmployees().map(employee=>{
  const accrual=earned[employee.id];
  const total=n(accrual?.salary)+n(accrual?.earned);
  return {employee,accrual,...salaryPaymentState(employee.id,month,total,accrual||{})};
 }).filter(x=>x.due||x.actualPaid||x.openAdvances||x.advanceReview.size)
  .sort((a,b)=>b.overdue-a.overdue||b.remaining-a.remaining||a.employee.name.localeCompare(b.employee.name,'ru'));
 const total=rows.reduce((sum,row)=>{
  sum.due+=row.due;
  sum.paid+=row.actualPaid;
  sum.remaining+=row.remaining;
  if(row.overdue)sum.overdue+=row.remaining;
  if(row.legacyMarked)sum.legacy+=row.paid;
  return sum;
 },{due:0,paid:0,remaining:0,overdue:0,legacy:0});
 const tile=(caption,amount,kind='')=>'<div><span>'+caption+'</span><strong class="'+kind+'">'+cash(amount)+'</strong></div>';
 const assignmentEdits=new Set((state.salaryHistory.assignment_edits||[]).filter(edit=>{
  const project=projects.get(edit.entity_id);
  if(!project?.completed_at||edit.changes?.status_id)return false;
  const reference=timesheetProjectRefDate(project);
  const baseline=state.salaryHistory.project_versions?.find(v=>v.project_id===project.id);
  return reference>=from&&reference<=to&&Date.parse(edit.created_at)>Date.parse(project.completed_at)&&
   (!baseline||Date.parse(edit.created_at)<Date.parse(baseline.at));
 }).map(edit=>edit.entity_id));
 const notices=payrollHistoryNotice(from,to)+
  (total.overdue?'<p class="payroll-due">Из остатка просрочено '+cash(total.overdue)+'</p>':'')+
  (total.legacy?'<p class="note">По прежним отметкам о выплатах учтено '+cash(total.legacy)+' без денежных записей в журнале.</p>':'')+
  (assignmentEdits.size?'<details class="note"><summary>Сверить получателей старых начислений</summary><p>После сдачи менялись исполнители. Проектов за этот месяц — '+assignmentEdits.size+'. По этим проектам сохранён последний известный расчёт.</p></details>':'');
 const header='<div class="payroll-summary">'+tile('Осталось выплатить',total.remaining)+
  tile('Начислено за месяц',total.due)+tile('Выплачено по журналу',total.paid,'payroll-paid')+'</div>';
 const advanceProjects=state.financialDataReady?state.projects.filter(canRecordProjectPayrollAdvance):[];
 const currentPicker=card.querySelector('.payroll-advance-picker');
 const chosenProject=$('payrollAdvanceProject')?.value;
 const retainedProject=advanceProjects.some(p=>p.id===chosenProject)?chosenProject:'';
 const pickerFocus=currentPicker?.contains(document.activeElement)?document.activeElement.id:'';
 const advancePicker=advanceProjects.length?'<details class="payroll-advance-picker"'+(currentPicker?.open?' open':'')+'><summary>Записать аванс за проект</summary>'+
   '<div class="field"><label for="payrollAdvanceProject">Проект</label><select id="payrollAdvanceProject"><option value="">Выберите проект</option>'+
   advanceProjects.map(p=>'<option value="'+esc(p.id)+'"'+(retainedProject===p.id?' selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select></div>'+
   '<button class="btn btn-secondary" type="button" id="payrollAdvanceContinue"'+(retainedProject?'':' disabled')+'>Указать выплату</button></details>':'';
 const activeToggle=card.contains(document.activeElement)?document.activeElement.dataset.payrollToggle:null;
 card.innerHTML=header+advancePicker+(notices?'<div class="payroll-period-notes">'+notices+'</div>':'')+(rows.length?rows.map(x=>{
  const person=x.employee,id=esc(person.id),expanded=!!timesheetExpanded[person.id];
  const items=(x.accrual?.items||[]).map(it=>payrollDetail(it.name,it.role,'Начислено',it.amount));
  if(x.accrual?.salary)items.unshift(payrollDetail('Оклад за месяц','','Начислено',x.accrual.salary));
  for(const [projectId,value] of x.creditByProject){
   items.push(payrollDetail(projects.get(projectId)?.name||'Проект','','Зачтено из аванса',value,'payroll-paid'));
  }
  const payments=x.payments.map(payment=>{
   const project=projects.get(payment.project_id);
   const edit=payment.type==='salary_payment'&&!window.ARHITTEKJournal?.active()?
    '<button type="button" class="icon-btn" data-payroll-edit="'+esc(payment.id)+'" data-employee="'+id+'" aria-label="Изменить выплату">✎</button>':'';
   const note=[project?.name,payment.paid_in_balance_check?'Учтено при сверке остатка':'',payrollPaymentNote(payment)].filter(Boolean).join(' · ');
   return payrollDetail(fmtDate(payment.entry_date),note,payment.payroll_advance?'Выдано авансом':'Выплачено',payment.amount,'payroll-paid',edit);
  });
  const details=expanded?'<div class="payroll-more" id="payroll-'+id+'"><section><h3>Начисления</h3>'+
    (items.join('')||'<p class="payroll-caption">За этот месяц начислений нет</p>')+'</section>'+
    '<section><h3>Выплаты</h3>'+(payments.join('')||'<p class="payroll-caption">В журнале выплат нет</p>')+'</section></div>':'';
  const notice=x.legacyMarked?'Оплата отмечена в старом табеле':x.overpaid?'Сверх начисления выплачено '+cash(x.overpaid):
   x.overdue?'Срок выплаты прошёл '+fmtDate(x.dueDate):x.remaining?'Выплатить до '+fmtDate(x.dueDate):'';
  return '<article class="payroll-card '+(x.overdue?'late':'')+'"><button class="payroll-head" type="button" data-payroll-toggle="'+id+
    '" aria-expanded="'+expanded+'"'+(expanded?' aria-controls="payroll-'+id+'"':'')+'><span><strong><span class="payroll-arrow" aria-hidden="true">▸</span>'+
    esc(person.name)+'</strong><span class="payroll-caption">'+esc(person.role||'Сотрудник')+'</span></span>'+
    '<span class="payroll-balance"><span class="payroll-caption">Осталось выплатить</span><strong class="'+(x.overdue?'payroll-due':'')+'">'+
    cash(x.remaining)+'</strong></span></button><dl class="payroll-metrics"><div><dt>Начислено</dt><dd>'+cash(x.due)+
    '</dd></div><div><dt>Выплачено</dt><dd class="payroll-paid">'+cash(x.actualPaid)+'</dd></div></dl>'+
    (notice?'<p class="payroll-status '+(x.overdue?'payroll-due':'')+'">'+esc(notice)+'</p>':'')+
    (x.openAdvances?'<p class="payroll-status">Авансы до сдачи · '+cash(x.openAdvances)+'</p>':'')+
    (x.credited?'<p class="payroll-status payroll-paid">Зачтено из аванса · '+cash(x.credited)+'</p>':'')+
    (x.advanceReview.size?'<p class="payroll-status payroll-due">Сверить аванс · '+esc([...x.advanceReview].map(id=>projects.get(id)?.name||'Проект').join(', '))+'</p>':'')+
    (x.remaining?'<button class="btn btn-secondary payroll-pay" type="button" data-payroll-pay="'+id+'">Записать выплату</button>':'')+
    details+'</article>';
 }).join(''):'<div class="empty-state">За этот месяц начислений и выплат нет</div>');
 card.querySelectorAll('[data-payroll-toggle]').forEach(button=>{
  button.onclick=()=>toggleTimesheetRow(button.dataset.payrollToggle);
  if(button.dataset.payrollToggle===activeToggle)button.focus({preventScroll:true});
 });
 card.querySelectorAll('[data-payroll-pay]').forEach(button=>{button.onclick=()=>openSalaryPaymentSheet(button.dataset.payrollPay,month);});
 card.querySelectorAll('[data-payroll-edit]').forEach(button=>{
  button.onclick=()=>openSalaryPaymentSheet(button.dataset.employee,month,button.dataset.payrollEdit);
 });
 const advanceSelect=$('payrollAdvanceProject'),advanceButton=$('payrollAdvanceContinue');
 if(advanceSelect){
  advanceSelect.onchange=()=>{advanceButton.disabled=!advanceSelect.value;};
  advanceButton.onclick=()=>openPaymentSheet(advanceSelect.value,{advanceOnly:true});
  if(pickerFocus)$(pickerFocus)?.focus({preventScroll:true});
 }
};
toggleTimesheetPaid=async function(emp,month,checked){if(!isAdmin()||!state.salaryHistory)return;if(!checked){renderTimesheet();return;}const left=balance(emp,month,accrued(emp,month));if(left<=0){showToast('Зарплата уже выплачена');return;}openSalaryPaymentSheet(emp,month);};

function expensePaid(month,re){return (state.companyExpenses||[]).filter(x=>!x.deleted_at&&String(x.expense_date||'').slice(0,7)===month&&re.test(String(x.category||'')+' '+String(x.description||''))).reduce((a,x)=>a+n(x.amount),0);}
function obligations(month){const rp=n(localStorage.getItem('forecast_rent')??110000),ip=n(localStorage.getItem('forecast_internet')??2500),r=expensePaid(month,/аренд/i),i=expensePaid(month,/интернет|связь/i);return [{id:'rent',name:'Аренда офиса',plan:rp,paid:r,left:Math.max(0,rp-r),due:dueThisMonth(month,'finance_rent_due_day',5),cat:'Аренда'},{id:'internet',name:'Интернет / связь',plan:ip,paid:i,left:Math.max(0,ip-i),due:dueThisMonth(month,'finance_internet_due_day',10),cat:'Связь и интернет'}];}
function renderObligations(){
 style();const team=document.querySelector('.finance-visual-panel[data-fin-panel="team"]'),expense=document.querySelector('.finance-visual-panel[data-fin-panel="expense"]');if(!team||!expense)return;
 let month=today().slice(0,7);try{const r=financeCurrentRange();if(r?.from)month=String(r.from).slice(0,7);}catch(e){}
 const pp=payroll(month),people=payrollEmployees().map(e=>{const total=n(pp[e.id]?.payout),got=paid(e.id,month,total),left=Math.max(0,total-got),due=salaryDue(month);return {total,got,left,late:overdue(left,due)};}).filter(x=>x.total||x.got),a=people.reduce((s,x)=>({t:s.t+x.total,p:s.p+x.got,l:s.l+x.left,o:s.o+(x.late?x.left:0)}),{t:0,p:0,l:0,o:0});
 let ps=$('financePayrollStatus');if(!ps){ps=document.createElement('div');ps.id='financePayrollStatus';$('financeTeamVisual')?.insertAdjacentElement('beforebegin',ps);}if(ps)ps.innerHTML='<div class="finance-v-hero team-hero"><span>Расчёты с сотрудниками · '+esc(monthName(month))+'</span><strong>'+cash(a.l)+' к выплате</strong><small>Начислено '+cash(a.t)+' · выплачено '+cash(a.p)+(a.o?' · просрочено '+cash(a.o):'')+'</small></div>';
 let box=$('financeObligations');if(!box){box=document.createElement('div');box.id='financeObligations';$('financeExpenseVisual')?.insertAdjacentElement('beforebegin',box);}const list=obligations(month);
 const obligationLeft=list.reduce((s,x)=>s+x.left,0),obligationLate=list.reduce((s,x)=>s+(overdue(x.left,x.due)?x.left:0),0),allLeft=a.l+obligationLeft,allLate=a.o+obligationLate;
 let commitment=$('financeCommitmentStatus');
 if(!commitment){commitment=document.createElement('div');commitment.id='financeCommitmentStatus';const flow=$('financeFlowMap');flow?.insertAdjacentElement('beforebegin',commitment);}
 if(commitment)commitment.innerHTML='<div class="finance-v-hero '+(allLate>0?'expense-hero':'reserve-hero')+'"><span>Обязательства компании · '+esc(monthName(month))+'</span><strong>'+cash(allLeft)+' ещё нужно оплатить</strong><small>Зарплата '+cash(a.l)+' · офис '+cash(obligationLeft)+(allLate>0?' · просрочено '+cash(allLate):' · просрочки нет')+'</small></div>';

 if(box)box.innerHTML='<div class="finance-v-section-head"><strong>Обязательные платежи · '+esc(monthName(month))+'</strong><span>'+list.filter(x=>x.left>0).length+' открыто</span></div>'+list.map(o=>'<div class="obligation-row"><div class="obligation-top"><div><strong>'+esc(o.name)+'</strong><small>Срок '+fmtDate(o.due)+' · план '+cash(o.plan)+'</small></div><div>'+pill(o.left,o.due)+'<strong style="display:block">'+cash(o.left)+' осталось</strong><small>оплачено '+cash(o.paid)+'</small></div></div>'+(isAdmin()&&o.left>0?'<button class="btn btn-secondary" style="margin-top:8px" data-obligation="'+o.id+'">+ Записать оплату</button>':'')+'</div>').join('')+(isAdmin()?'<details class="finance-visual-disclosure"><summary>Сроки обязательных платежей</summary><div class="obligation-settings"><div class="field"><label>Зарплата — до числа следующего месяца</label><input id="salaryDueDay" type="number" min="1" max="28" value="'+day('finance_salary_due_day',5)+'"></div><div class="field"><label>Аренда — до числа</label><input id="rentDueDay" type="number" min="1" max="28" value="'+day('finance_rent_due_day',5)+'"></div><div class="field"><label>Интернет — до числа</label><input id="internetDueDay" type="number" min="1" max="28" value="'+day('finance_internet_due_day',10)+'"></div></div></details>':'');
 box?.querySelectorAll('[data-obligation]').forEach(b=>b.onclick=()=>{const o=list.find(x=>x.id===b.dataset.obligation);if(o)openCompanyExpenseSheet(null,o.cat);});
 [['salaryDueDay','finance_salary_due_day'],['rentDueDay','finance_rent_due_day'],['internetDueDay','finance_internet_due_day']].forEach(a=>$(a[0])?.addEventListener('change',e=>{localStorage.setItem(a[1],String(Math.max(1,Math.min(28,parseInt(e.target.value)||1))));renderObligations();}));
}
window.renderFinanceObligations=renderObligations;
const oldVisual=window.renderFinanceVisualPanels;if(typeof oldVisual==='function')window.renderFinanceVisualPanels=function(){const r=oldVisual.apply(this,arguments);try{renderObligations();}catch(e){}return r;};
const oldAll=window.renderAll;if(typeof oldAll==='function')window.renderAll=function(){const r=oldAll.apply(this,arguments);setTimeout(()=>{try{renderObligations();}catch(e){}},0);return r;};
$('ts-month')?.addEventListener('change',()=>{renderTimesheet();try{renderObligations();}catch(e){}});
setTimeout(()=>{try{renderTimesheet();renderObligations();}catch(e){console.warn('[Finance obligations]',e);}},1200);
})();

