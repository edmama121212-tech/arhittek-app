// ============================================================
// ПРИЁМ ПЛАТЕЖА (для карточки проекта)
// ============================================================
let paymentType = 'advance';
let paymentProjectId = null;
let paymentAdvanceOnly = false;

function projectAdvanceRecipients(project){
  return [...new Set([project?.employee_id,project?.co_employee_id].filter(id=>id&&findEmployee(id)&&
    !findEmployee(id).deleted_at&&projectEmployeeRole(id)!=='manager'))];
}
function canRecordProjectPayrollAdvance(project){
  return state.financialJournal?.active&&state.financialJournal.workspace?.project_payroll_advances&&
    project&&!project.deleted_at&&!isConstructionProject(project)&&!project.completed_at&&
    findStatus(project.status_id)?.name!=='Завершён'&&projectAdvanceRecipients(project).length>0;
}
function isEarlyProjectFee(project,payee){
  return paymentType==='fee_payment'&&canRecordProjectPayrollAdvance(project)&&projectAdvanceRecipients(project).includes(payee);
}
function projectFeeAfterAdvance(project,payee){
  if(!project||!payee||!state.salaryHistory||!projectPayrollAdvanceAmount(project.id,payee)||
    !project.completed_at&&findStatus(project.status_id)?.name!=='Завершён')return null;
  const month=timesheetProjectRefDate(project)?.slice(0,7);
  if(!month)return 0;
  const {from,to}=timesheetMonthRange(month);
  const accrual=completedProjectEarningsForRange(from,to).employees[payee];
  const total=(accrual?.items||[]).filter(item=>item.projectId===project.id&&item.advanceEligible).reduce((sum,item)=>sum+item.amount,0);
  const paid=(state.ledger||[]).filter(row=>row.type==='fee_payment'&&!row.deleted_at&&row.project_id===project.id&&
    row.payee_employee_id===payee&&row.entry_date&&row.entry_date<=financeToday()).reduce((sum,row)=>sum+Number(row.amount||0),0);
  const left=salaryPaymentState(payee,month,Number(accrual?.salary||0)+Number(accrual?.earned||0),accrual||{}).remaining;
  return Math.max(0,Math.min(left,Math.round((total-paid)*100)/100));
}
function renderProjectPayrollBalanceChoice(project){
  if(!window.ARHITTEKJournal?.payrollBalanceMarkup)return;
  const id='projectPaymentBalance';
  if(!document.getElementById(id))document.getElementById('payment-payroll-controls').innerHTML=ARHITTEKJournal.payrollBalanceMarkup(id);
  ARHITTEKJournal.renderPayrollBalanceChoice(id,paymentType==='fee_payment'&&project&&!isConstructionProject(project)?
    document.getElementById('payment-date').value:'');
}

const paymentHints = {
  advance: 'Запишите сумму аванса, которую уже получили от клиента.',
  final_payment: 'Запишите сумму, которую клиент уже перечислил в счёт оставшейся оплаты.',
  materials_budget: 'Запишите деньги, которые клиент передал на закупку материалов.',
  fee_payment: 'Фактическая выплата выбранному сотруднику. Уменьшит деньги компании и будет учтена в табеле; оплату клиента не меняет.',
  withdrawal: 'Укажите сумму, которую забрали из бюджета объекта, и причину вывода.',
  expense: 'Запишите уже оплаченные работы, материалы или другие расходы объекта.',
};

function paymentConstructionBudget(project){
  if(!project||!['expense','withdrawal','fee_payment'].includes(paymentType))return null;
  return ARHITTEKCash.constructionSpending(project.id,paymentType==='expense');
}
function updateProjectPaymentHint(){
  const project=state.projects.find(item=>item.id===paymentProjectId);
  const field=document.getElementById('payment-amount');
  const cap=PROJECT_RECEIPT_TYPES.includes(paymentType)?projectClientPaymentCap(project):null;
  const payee=document.getElementById('payment-payee').value;
  const earlyFee=isEarlyProjectFee(project,payee);
  const overLimit=cap&&Number(field.value)>cap.remaining;
  let hint=paymentHints[paymentType]||'';
  if(cap){
    field.max=String(cap.remaining);
    field.step='0.01';
    hint=cap.message+(overLimit&&cap.remaining>0?' Уменьшите сумму платежа.':'');
  }else{
    field.removeAttribute('max');
    field.removeAttribute('step');
  }
  const budget=paymentConstructionBudget(project);
  if(budget){
    field.max=String(budget.available??0);field.step='0.01';
    hint=budget.message+(paymentType==='expense'?' Укажите в комментарии, что оплатили.':'');
  }
  const blockedByBudget=budget&&(budget.available===null||budget.available<=0||Number(field.value)>budget.available);
  document.getElementById('payment-save').disabled=paymentSaveInFlight||!!cap&&(cap.remaining===0||overLimit)||!!blockedByBudget;
  if(!cap&&project&&!isConstructionProject(project)&&['advance','final_payment'].includes(paymentType)){
    const {remaining}=projectClientPayment(project);
    const entered=Number(document.getElementById('payment-amount').value)||0;
    hint+=' По договору осталось получить '+fmtMoney(remaining)+'.';
    if(entered>remaining&&Number(project.price)>0)hint+=' Вы указали на '+fmtMoney(Math.round((entered-remaining)*100)/100)+' больше.';
  }
  if(earlyFee){
    const already=projectPayrollAdvanceAmount(project.id,payee);
    hint='Аванс исполнителю за этот проект. При сдаче он уменьшит сумму к доплате.'+
      (already?' Уже выдано авансом '+fmtMoney(already)+'.':'');
    field.step='0.01';
  }
  if(paymentType==='fee_payment'&&project&&!isConstructionProject(project)){
    const afterAdvance=projectFeeAfterAdvance(project,payee);
    if(afterAdvance!==null){
      field.max=String(afterAdvance);field.step='0.01';
      hint='Выдано авансом '+fmtMoney(projectPayrollAdvanceAmount(project.id,payee))+'. Осталось по гонорару '+fmtMoney(afterAdvance)+'.';
      if(!afterAdvance||Number(field.value)>afterAdvance)document.getElementById('payment-save').disabled=true;
    }
  }
  if(paymentAdvanceOnly)document.getElementById('payment-save').disabled=paymentSaveInFlight||!earlyFee;
  document.getElementById('payment-before-fields').hidden=!PROJECT_RECEIPT_TYPES.includes(paymentType);
  document.getElementById('payment-save').textContent=earlyFee?'Сохранить аванс':'Сохранить платёж';
  document.getElementById('payment-hint').textContent=hint;
  renderProjectPayrollBalanceChoice(project);
}
document.getElementById('payment-amount').addEventListener('input',updateProjectPaymentHint);
document.getElementById('payment-date').addEventListener('input',updateProjectPaymentHint);
document.getElementById('payment-payee').addEventListener('change',updateProjectPaymentHint);

function openPaymentSheet(projectId,{advanceOnly=false}={}){
  paymentProjectId = projectId || editingProjectId;
  if(!paymentProjectId) return;
  paymentAdvanceOnly=advanceOnly;
  paymentType=advanceOnly?'fee_payment':'advance';
  const p=state.projects.find(p=>p.id===paymentProjectId);
  if(advanceOnly&&!canRecordProjectPayrollAdvance(p)){showToast('Укажите незавершённый проект с назначенным исполнителем');return;}
  document.getElementById('payment-sheet-title').textContent=advanceOnly?'Аванс за проект':'Записать платёж';
  document.getElementById('payment-type-field').hidden=advanceOnly;
  const projectLabel=document.getElementById('payment-advance-project');
  projectLabel.hidden=!advanceOnly;
  projectLabel.textContent=advanceOnly?p.name:'';
  document.getElementById('payment-before-start').checked=false;
  document.querySelectorAll('#payment-type .yn-btn').forEach(b=>b.classList.toggle('selected',b.dataset.value===paymentType));
  document.getElementById('payment-amount').value = '';
  document.getElementById('payment-note').value = '';
  document.getElementById('payment-date').max = financeToday();
  document.getElementById('payment-date').value = financeToday();
  document.querySelector('#payment-type [data-value="expense"]').hidden=!isConstructionProject(p);
  const ids=advanceOnly?projectAdvanceRecipients(p):[...new Set([p?.employee_id,p?.co_employee_id,
    ...projectRolePayoutEntries(paymentProjectId).map(r=>r.payee_employee_id),
    ...(state.ledger||[]).filter(r=>r.project_id===paymentProjectId&&r.payroll_advance&&!r.deleted_at).map(r=>r.payee_employee_id)
  ].filter(Boolean))];
  document.getElementById('payment-payee').innerHTML=ids.map(id=>`<option value="${escapeHtml(id)}">${escapeHtml(findEmployee(id)?.name||'Сотрудник')}</option>`).join('');
  document.getElementById('payment-payee-field').hidden=!advanceOnly;
  if(document.getElementById('projectPaymentBalance-choice'))document.getElementById('projectPaymentBalance-choice').value='';
  updateProjectPaymentHint();
  document.getElementById('paymentSheetOverlay').classList.add('active');
  window.ARHITTEKCash?.attachCountField('payment-note');
}

document.querySelectorAll('#payment-type .yn-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('#payment-type .yn-btn').forEach(b=>b.classList.remove('selected'));
    btn.classList.add('selected');
    paymentType = btn.dataset.value;
    const receipt=PROJECT_RECEIPT_TYPES.includes(paymentType),historical=document.getElementById('payment-before-start');
    if(!receipt)historical.checked=false;
    document.getElementById('payment-before-fields').hidden=!receipt;
    document.getElementById('payment-payee-field').hidden=paymentType!=='fee_payment';
    const project=state.projects.find(item=>item.id===paymentProjectId);
    const amount=document.getElementById('payment-amount');
    if(paymentType==='final_payment'&&project&&!isConstructionProject(project)&&!amount.value){
      const remaining=Math.min(projectClientPayment(project).remaining,projectClientPaymentCap(project)?.remaining??Infinity);
      if(remaining>0)amount.value=remaining;
    }
    updateProjectPaymentHint();
  });
});

let paymentSaveInFlight=false;
function projectFeePaidField(project,entry){
  if(!project||project.fee_base==='m2')return null;
  const payee=entry?.payee_employee_id;
  // Older payments without a recipient used the primary executor's counter.
  if(!payee||payee===project.employee_id)return 'fee_paid';
  if(payee===project.co_employee_id)return 'co_fee_paid';
  return null;
}
async function savePayment(){
  if(paymentSaveInFlight) return;
  if(!session?.isAdmin){showToast('Финансовые операции сохраняет администратор');return;}
  const projectId = paymentProjectId || editingProjectId;
  if(!projectId) return;
  const amount = parseFloat(document.getElementById('payment-amount').value);
  const entry_date = document.getElementById('payment-date').value || financeToday();
  const note = document.getElementById('payment-note').value.trim();

  if(entry_date>financeToday()){showToast('Укажите день, когда деньги уже поступили или были выплачены');return;}
  if(!Number.isFinite(amount) || amount <= 0){ showToast('Укажите сумму платежа'); return; }
  if(paymentType === 'withdrawal' && !note){ showToast('Укажите причину вывода средств'); return; }

  const p = state.projects.find(x=>x.id===projectId);
  if(!p) return;
  if(paymentType==='expense'&&(!isConstructionProject(p)||!note)){showToast('Укажите, что оплатили по строительному объекту');return;}
  const budget=paymentConstructionBudget(p);
  if(budget&&(budget.available===null||amount>budget.available)){updateProjectPaymentHint();showToast(budget.message);return;}
  const cap=PROJECT_RECEIPT_TYPES.includes(paymentType)?projectClientPaymentCap(p):null;
  if(cap&&amount>cap.remaining){updateProjectPaymentHint();showToast(cap.message);return;}
  const payeeEmployeeId=paymentType==='fee_payment'?document.getElementById('payment-payee').value:null;
  if(paymentType==='fee_payment'&&!payeeEmployeeId){showToast('Укажите сотрудника в команде проекта');return;}
  const payrollAdvance=isEarlyProjectFee(p,payeeEmployeeId);
  if(paymentAdvanceOnly&&!payrollAdvance){showToast('Проект или исполнитель изменился. Обновите данные.');return;}
  const afterAdvance=paymentType==='fee_payment'&&!isConstructionProject(p)?projectFeeAfterAdvance(p,payeeEmployeeId):null;
  if(afterAdvance!==null&&amount>afterAdvance){updateProjectPaymentHint();showToast('Осталось выплатить '+fmtMoney(afterAdvance));return;}
  let paidInBalanceCheck=null;
  if(paymentType==='fee_payment'&&!isConstructionProject(p)&&document.getElementById('projectPaymentBalance')){
    try{paidInBalanceCheck=ARHITTEKJournal.payrollBalancePayment('projectPaymentBalance',entry_date);}
    catch(e){showToast(e.message);return;}
  }

  const historical=document.getElementById('payment-before-start').checked;
  if(historical&&!PROJECT_RECEIPT_TYPES.includes(paymentType)){showToast('Прежняя оплата доступна только для поступлений клиента');return;}
  const updates = {};
  if(paymentType === 'fee_payment'&&!payrollAdvance){
    const field=projectFeePaidField(p,{payee_employee_id:payeeEmployeeId});
    if(field)updates[field]=(Number(p[field])||0)+amount;
  }else if(PROJECT_RECEIPT_TYPES.includes(paymentType)){
    const newAdvance = (Number(p.advance)||0) + amount;
    updates.advance = newAdvance;
    updates.balance = Math.max(0, (Number(p.price)||0) - newAdvance);
  }

  paymentSaveInFlight=true;
  document.getElementById('payment-save').disabled=true;
  showToast('Сохранение…');
  let insertedPayment=null,projectSynced=false;
  try{
    const t = ledgerTypeLabels[paymentType];
    const title=payrollAdvance?'Аванс за проект':t?.label||'Платёж';
    const description=paidInBalanceCheck?(note||title):(window.ARHITTEKCash?.operationDescription?.('payment-note',note||title)||note||title);
    const {data, error} = await sb.from('ledger_entries').insert({
      type: paymentType, project_id: projectId, description, amount, entry_date,
      ...(paymentType==='fee_payment'?{payee_employee_id:payeeEmployeeId}:{}),
      ...(payrollAdvance?{payroll_advance:true}:{}),
      ...(paidInBalanceCheck?{paid_in_balance_check:paidInBalanceCheck}:{}),
      received_by: session ? session.employeeId : null,
      received_before_start:historical,
    }).select().single();
    if(error) throw error;
    insertedPayment=data;

    if(isConstructionProject(p)){
      const finAfterPayment = getConstructionFinancials(p, [...(state.ledger||[]), data]);
      updates.balance=finAfterPayment.balance;
      if(CONSTRUCTION_INCOME_TYPES.includes(paymentType))updates.advance=finAfterPayment.received;
    }
    if(Object.keys(updates).length){
      let query=sb.from('projects').update(updates).eq('id',projectId);
      for(const field of Object.keys(updates)) query=p[field]==null?query.is(field,null):query.eq(field,p[field]);
      const {data:updated,error:projErr}=await query.select().maybeSingle();
      if(projErr) throw projErr;
      if(!updated) throw new Error('Проект изменился на другом устройстве. Обновите данные перед повтором.');
    }
    projectSynced=true;

    await logAudit('project', projectId, p.name, 'update', {
      payment: {old:null, new: `${title} — ${fmtMoney(amount)}${note?' ('+note+')':''}`}
    });

    document.getElementById('paymentSheetOverlay').classList.remove('active');
    showToast(payrollAdvance?'Аванс сохранён':'Платёж сохранён');
    await loadAll();

    // Refresh project sheet fields with updated values
    if(editingProjectId === projectId){
      const updated = state.projects.find(x=>x.id===projectId);
      if(updated){
        document.getElementById('pf-advance').value = updated.advance ?? '';
        document.getElementById('pf-balance').value = updated.balance ?? '';
        document.getElementById('pf-feepaid').value = updated.fee_paid ?? '';
      }
      renderPaymentHistory(projectId);
      renderFeeSummaryForProject(updated);
      window.refreshProjectWorkspace?.();
    }

    // Refresh construction object detail view if it's open behind the sheet
    if(currentObjectId === projectId){
      const updatedObj = state.projects.find(x=>x.id===projectId);
      if(updatedObj) renderObjectSummary(updatedObj);
    }
  }catch(e){
    console.error(e);
    if(insertedPayment&&!projectSynced){
      const rollback=await sb.from('ledger_entries').update({deleted_at:new Date().toISOString()}).eq('id',insertedPayment.id);
      showToast(rollback.error?'Не удалось завершить платёж. Проверьте журнал перед повтором':'Платёж не сохранён: данные проекта изменились или недоступны');
    }else showToast(ARHITTEKCash.insufficientFundsNotice(e)||(projectSynced?'Платёж сохранён. Обновите страницу для проверки':'Платёж не сохранён. Проверьте журнал перед повтором'));
    await loadAll();
  }finally{
    paymentSaveInFlight=false;
    updateProjectPaymentHint();
  }
}

document.getElementById('pf-add-payment').addEventListener('click', ()=>openPaymentSheet());
document.getElementById('pf-expense-add-btn').addEventListener('click', addProjectExpense);
document.getElementById('pf-expense-cancel-edit')?.addEventListener('click', resetProjectExpenseEditor);
document.getElementById('paymentSheetClose').addEventListener('click', ()=>{
  document.getElementById('paymentSheetOverlay').classList.remove('active');
});
document.getElementById('payment-save').addEventListener('click', savePayment);

async function deleteLedgerEntry(id){
  try{
    const e = state.ledger.find(x=>x.id===id);
    if(e?.project_id&&e.type==='project_expense'){await deleteProjectExpense(id,e.project_id);return;}
    if(e?.project_id&&e.type==='role_payout'){await deleteProjectRolePayout(id,e.project_id);return;}
    if(e?.project_id&&['advance','final_payment','materials_budget','construction_budget','fee_payment'].includes(e.type)){await cancelPayment(id);return;}
    const {error} = await sb.from('ledger_entries').update({deleted_at: new Date().toISOString()}).eq('id', id);
    if(error) throw error;
    const proj = e ? state.projects.find(p=>p.id===e.project_id) : null;
    await logAudit('ledger_entry', id, (proj?proj.name+' — ':'')+(e?.description||''), 'delete', {});
    showToast('Запись перемещена в корзину');
    await loadAll();
  }catch(e){
    console.error(e);
    showToast('Ошибка удаления');
  }
}

