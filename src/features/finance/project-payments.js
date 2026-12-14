// ============================================================
// ПРИЁМ ПЛАТЕЖА (для карточки проекта)
// ============================================================
let paymentType = 'advance';
let paymentProjectId = null;
let paymentAdvanceOnly = false;
let paymentFormVersion = 0;
let paymentRecoveryIds = [];
let paymentNotice = '';
const paymentStoragePrefix=(owner,project)=>'arhittek-payment:'+owner+':'+project+':';
function pendingProjectPaymentIds(owner,project){
  const prefix=paymentStoragePrefix(owner,project);
  return Object.keys(localStorage).filter(key=>key.startsWith(prefix)).map(key=>key.slice(prefix.length));
}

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
  document.getElementById('payment-hint').textContent=paymentNotice+hint;
  renderProjectPayrollBalanceChoice(project);
}
document.getElementById('payment-amount').addEventListener('input',updateProjectPaymentHint);
document.getElementById('payment-date').addEventListener('input',updateProjectPaymentHint);
document.getElementById('payment-payee').addEventListener('change',updateProjectPaymentHint);

function openPaymentSheet(projectId,{advanceOnly=false}={}){
  paymentFormVersion++;
  paymentNotice='';
  paymentProjectId = projectId || editingProjectId;
  if(!paymentProjectId) return;
  // Each open form has its own intent. An already-open tab must not pick
  // up a UUID another tab allocated later, even for the same project.
  try{paymentRecoveryIds=pendingProjectPaymentIds(session?.employeeId,paymentProjectId);}
  catch{showToast('Нет доступа к памяти устройства. Проверьте настройки браузера.');return;}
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
  document.querySelectorAll('#payment-type [data-value="expense"],#payment-type [data-value="withdrawal"]')
    .forEach(button=>button.hidden=!isConstructionProject(p));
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
    if(paymentSaveInFlight)paymentFormVersion++;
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
document.getElementById('paymentSheetOverlay').addEventListener('input',()=>{
  if(paymentSaveInFlight)paymentFormVersion++;
});
// Persist a separate UUID and one-way fingerprint per unconfirmed request.
// Amounts, dates, session tokens and comments are never stored here.
async function submitProjectPayment(payload,actor,recovery){
  const client=sb;
  const previous=recovery[0];
  const id=previous||crypto.randomUUID();
  const key=paymentStoragePrefix(actor.employeeId,payload.project_id)+id;
  const signature=JSON.stringify([payload,window.ARHITTEKFinanceWorkspace?.selectedWallet()||null]);
  const hash=crypto.subtle?await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature)):null;
  const fingerprint=hash?Array.from(new Uint8Array(hash)).join('-'):'';
  const clear=()=>{
    localStorage.removeItem(key);
    if(recovery[0]===id)recovery.shift();
  };
  const request=async body=>{
    const {data,error}=await client.rpc('save_project_payment',{p_operation:id,p_payload:body});
    if(error)throw error;
    if(data?.id!==id||!['unknown','posted','reversed'].includes(data.state)||
      (data.state!=='unknown'&&data.project_id!==payload.project_id))throw new Error('Проверьте журнал платежей');
    return data;
  };
  if(previous){
    showToast('Проверяем предыдущий платёж…');
    const prior=await request(null);
    const changed=!fingerprint||localStorage.getItem(key)!==fingerprint;
    if(prior.state!=='unknown'){
      clear();return {...prior,preserveDraft:changed};
    }
    if(changed&&!confirm('Предыдущий платёж пока не подтверждён. Данные изменились. Отправить текущие данные под тем же номером операции?')){
      return {...prior,preserveDraft:true};
    }
  }
  if(actor.token!==session?.token||!session?.isAdmin)throw new Error('Войдите снова');
  localStorage.setItem(key,fingerprint);
  if(!previous)recovery.unshift(id);
  try{
    const result=await request(payload);
    if(result.state==='unknown')throw new Error('Не получено подтверждение');
    clear();return result;
  }catch(error){
    if(/^(22|23|40|42)/.test(error?.code||'')||error?.code==='PGRST202'){
      clear();throw error;
    }
    if(actor.token!==session?.token)throw error;
    showToast('Проверяем, прошёл ли платёж…');
    const result=await request(null);
    if(result.state==='unknown')throw error;
    clear();return result;
  }
}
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
  const amount = Number(document.getElementById('payment-amount').value);
  const entry_date = document.getElementById('payment-date').value || financeToday();
  const note = document.getElementById('payment-note').value.trim();

  if(entry_date>financeToday()){showToast('Укажите день, когда деньги уже поступили или были выплачены');return;}
  if(!Number.isFinite(amount) || amount <= 0){ showToast('Укажите сумму платежа'); return; }
  const cents=Math.round(amount*100);
  if(!Number.isSafeInteger(cents)||amount!==cents/100){showToast('Укажите сумму с точностью до копейки');return;}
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
  const actor={employeeId:session.employeeId,token:session.token};
  const version=paymentFormVersion;
  const current=()=>session?.token===actor.token&&session?.isAdmin;
  const sameSheet=()=>version===paymentFormVersion&&current();
  paymentNotice='';
  paymentSaveInFlight=true;
  document.getElementById('payment-save').disabled=true;
  showToast('Сохранение…');
  let confirmed=null;
  try{
    const t = ledgerTypeLabels[paymentType];
    const title=payrollAdvance?'Аванс за проект':t?.label||'Платёж';
    const description=paidInBalanceCheck?(note||title):(window.ARHITTEKCash?.operationDescription?.('payment-note',note||title)||note||title);
    confirmed=await submitProjectPayment({
      type:paymentType,project_id:projectId,description,amount,entry_date,
      ...(paymentType==='fee_payment'?{payee_employee_id:payeeEmployeeId}:{}),
      ...(payrollAdvance?{payroll_advance:true}:{}),
      ...(paidInBalanceCheck?{paid_in_balance_check:paidInBalanceCheck}:{}),
      received_before_start:historical,
    },actor,paymentRecoveryIds);
    if(!current())return;
    if(!confirmed.repeated&&!confirmed.preserveDraft)await logAudit('project',projectId,p.name,'update',{
      payment:{old:null,new:title+' — '+fmtMoney(amount)+(note?' ('+note+')':'')}
    });
    if(!current())return;
    if(sameSheet()&&!confirmed.preserveDraft)document.getElementById('paymentSheetOverlay').classList.remove('active');
    showToast(confirmed.preserveDraft?'Новый платёж не отправлен. Проверьте введённые данные.':
      confirmed.state==='reversed'?'Предыдущий платёж отменён. Нового платежа нет':
      confirmed.repeated?'Предыдущий платёж уже сохранён. Повторной записи нет':
      payrollAdvance?'Аванс сохранён':'Платёж сохранён');
    await loadAll();
    if(!current())return;

    // Refresh project sheet fields with updated values
    if(editingProjectId === projectId){
      const updated = state.projects.find(x=>x.id===projectId);
      if(updated){
        document.getElementById('pf-advance').value = updated.advance ?? '';
        document.getElementById('pf-balance').value = updated.balance ?? '';
        document.getElementById('pf-feepaid').value = updated.fee_paid ?? '';
        document.getElementById('pf-co-feepaid').value = updated.co_fee_paid ?? '';
        // Advance the editor lock only across our own committed write.
        if(confirmed.updated_at&&confirmed.previous_updated_at===editingProjectLoadedAt&&
          updated.updated_at===confirmed.updated_at)editingProjectLoadedAt=confirmed.updated_at;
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
    if(!current())return;
    const rejected=/^(22|23|40|42)/.test(e?.code||'');
    const message=confirmed?'Платёж проверен. Обновите страницу для сверки':
      ARHITTEKCash.insufficientFundsNotice(e)||
      (e?.code==='PGRST202'?'Сервис платежей ещё не обновлён. Платёж не отправлен':
      rejected?(e.message||'Платёж отклонён. Проверьте сумму и дату'):
      'Нет подтверждения. Повторите отправку без изменения данных. Сначала проверим предыдущий платёж.');
    showToast(message);
    if(rejected||confirmed)await loadAll();
  }finally{
    paymentSaveInFlight=false;
    if(sameSheet()&&confirmed?.preserveDraft){
      const status=confirmed.state==='posted'?'уже сохранён':confirmed.state==='reversed'?'отменён':'не подтверждён';
      paymentNotice='Предыдущий платёж '+status+'. Новый платёж не отправлен. Проверьте сумму и дату перед сохранением. ';
    }
    if(current())updateProjectPaymentHint();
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

