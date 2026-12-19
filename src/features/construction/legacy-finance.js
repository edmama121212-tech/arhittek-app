// ============================================================
// CONSTRUCTION OBJECTS (Строительный отдел)
// ============================================================
// ============================================================
// ЕДИНЫЙ РАСЧЁТ ФИНАНСОВ СТРОИТЕЛЬНОГО ОБЪЕКТА
// ============================================================
const CONSTRUCTION_INCOME_TYPES = ['advance','final_payment','materials_budget','construction_budget','income'];

function isConstructionProject(p){
  if(!p) return false;
  const cat = findCategory(p.category_id);
  const constrDept = state.departments.find(d=>d.name==='Строительный отдел');
  if(cat){
    if(constrDept && cat.department_id === constrDept.id) return true;
    const nm = (cat.name||'').toLowerCase();
    if(nm.includes('строительств') || nm.includes('ремонт') || nm.includes('монтаж')) return true;
  }
  return (state.invoices||[]).some(inv=>inv.project_id===p.id&&!inv.deleted_at);
}

function sumConstructionMoney(rows, amount = row => row.amount){
  return rows.reduce((kopeks,row)=>kopeks+Math.round(Number(amount(row)||0)*100),0)/100;
}

function getConstructionReceived(projectId, ledgerOverride=null){
  const ledger = ledgerOverride || state.ledger || [];
  return sumConstructionMoney(ledger.filter(e => e.project_id === projectId && CONSTRUCTION_INCOME_TYPES.includes(e.type) && !e.deleted_at));
}

function getConstructionExpenses(p, ledgerOverride=null){
  const today=financeToday();
  const projInvoices = (state.invoices||[]).filter(inv=>inv.project_id===p.id && !inv.deleted_at && (!inv.invoice_date||inv.invoice_date<=today));
  const matTotal = sumConstructionMoney(projInvoices.filter(i=>['Материал','Инструмент','Расходник','Доставка'].includes(i.item_type)));
  const workTotal = sumConstructionMoney(projInvoices.filter(i=>i.item_type==='Работа'));
  const otherTotal = sumConstructionMoney(projInvoices.filter(i=>!['Материал','Инструмент','Расходник','Доставка','Работа'].includes(i.item_type)));
  const directPaid = sumConstructionMoney(projInvoices.filter(i=>i.paid_by_client));
  const manualEntries = (ledgerOverride||state.ledger||[])
    .filter(e=>e.project_id===p.id && !e.deleted_at && (!e.entry_date||e.entry_date<=today) && (['expense','project_expense'].includes(e.type)||(e.type==='payment'&&!e.payee_employee_id)) && !['client_refund','cash_handover','company_fee_expense'].includes(e.purpose) && e.funding_source!=='company_fee' && !isInvoiceLinkedExpense(e));
  const manualTotal = sumConstructionMoney(manualEntries);
  return {matTotal, workTotal, otherTotal, manualTotal, directPaid, projInvoices, manualEntries, expenses: Math.round((matTotal + workTotal + otherTotal + manualTotal)*100)/100};
}

function constructionAmount(value){
  return value===null||value===undefined||!Number.isFinite(Number(value))?'—':Number(value).toLocaleString('ru-RU',{maximumFractionDigits:2});
}
function constructionMoney(value){return constructionAmount(value)+(value===null||value===undefined?'':' ₽');}
function constructionCompanyMarkup(p,costBase){
  const raw=p.fee_percent,number=Number(raw);
  const rate=raw!==null&&raw!==undefined&&raw!==''&&Number.isFinite(number)&&number>=0&&number<=100&&Math.abs(number*100-Math.round(number*100))<0.000001?number:null;
  const cost=Number(costBase??0),roundedMinor=Number.isFinite(cost)&&cost>=0?Math.round(cost*100):null;
  const minor=Number.isSafeInteger(roundedMinor)?roundedMinor:null;
  const base=minor===null?null:minor/100;
  const feeMinor=rate===null||minor===null?null:Number((BigInt(minor)*BigInt(Math.round(rate*100))+5000n)/10000n);
  const amount=feeMinor===null?null:feeMinor/100;
  const confirmedFees=state.financialJournal?.active&&state.financialJournal.workspace?.construction_fees_received;
  return {companyMarkupRate:rate,companyMarkupBase:base,companyMarkupAmount:amount,
    totalWithMarkup:amount===null||!Number.isSafeInteger(minor+feeMinor)?null:(minor+feeMinor)/100,
    companyMarkupRecordedPaid:confirmedFees?Number(confirmedFees[p.id]||0):Math.max(0,Number(p.fee_paid)||0)};
}

function getConstructionFinancials(p, ledgerOverride=null){
  const {matTotal, workTotal, otherTotal, manualTotal, directPaid, expenses: directCosts} = getConstructionExpenses(p,ledgerOverride);
  const today=financeToday(),ledger = (ledgerOverride || state.ledger || []).filter(e=>!e.deleted_at&&(!e.entry_date||e.entry_date<=today));
  const received = getConstructionReceived(p.id, ledger);
  const rolePayouts = sumConstructionMoney(ledger
    .filter(e=>e.project_id===p.id && e.type==='role_payout' && !e.deleted_at));
  // Документ и начисление описывают стоимость/обязательство, а не выплату.
  // Прямая оплата клиента не проходит через кассу компании.
  const totalCosts = Math.round((directCosts + rolePayouts)*100)/100;
  const outgoingTypes=['expense','project_expense','payment','withdrawal','fee_payment','salary_payment','client_refund'];
  const paidRows=ledger.filter(e=>e.project_id===p.id&&outgoingTypes.includes(e.type)&&
    !(e.type==='project_expense'&&(e.description==='Ранее внесённые расходы'||String(e.description||'').startsWith('[cash:historical-expense]'))));
  const cashOutgoing=sumConstructionMoney(paidRows);
  const journal=state.financialJournal,siteBalances=journal?.active&&journal.workspace?.construction_cash_by_project;
  const hasJournalBalance=!!siteBalances&&typeof siteBalances==='object';
  const budgetActivity=hasJournalBalance&&journal.workspace.construction_budget_activity;
  const movement=budgetActivity?.[p.id];
  // Completed projects from before the journal keep their saved figures for
  // display. Only the journal's live balance can fund a new payment.
  const archivedBudget=hasJournalBalance&&!Number(siteBalances[p.id])&&!Number(movement?.received)&&!Number(movement?.spent)&&
    Date.parse(p.completed_at||p.created_at)<Date.parse(journal.workspace.start_date||journal.activated_at)&&
    !!state.statuses?.some(status=>status.id===p.status_id&&status.name==='Завершён');
  const budgetReceived=archivedBudget?(received||Number(p.advance)||0):
    budgetActivity?Number(movement?.received||0):received;
  const feeFromBudget=hasJournalBalance?Number(journal.workspace.construction_fees_from_budget?.[p.id]||0):0;
  const budgetSpent=archivedBudget?Math.round(Number(p.expenses??cashOutgoing)*100)/100:
    budgetActivity?Number(movement?.spent||0):
    sumConstructionMoney([cashOutgoing,feeFromBudget],amount=>amount);
  const invoiceTotal=sumConstructionMoney([matTotal,otherTotal],amount=>amount);
  let balance=Math.round((received-cashOutgoing)*100)/100;
  if(hasJournalBalance){
    balance=Number(siteBalances[p.id]||0);
    if(ledgerOverride){
      const start=journal.activated_at?ARHITTEKCash.day(new Date(journal.activated_at)):'';
      const currentCash=rows=>ARHITTEKCash.cashEvents({ledger:rows}).filter(event=>event.row.project_id===p.id&&
        event.date>=start&&event.date<=today&&!ARHITTEKCash.isImportedExpense(event.row)).reduce((cents,event)=>cents+Math.round(event.amount*100),0);
      balance=(Math.round(balance*100)+currentCash(ledgerOverride)-currentCash(state.ledger||[]))/100;
    }
  }
  const projectInvoices=(state.invoices||[]).filter(i=>i.project_id===p.id&&!i.deleted_at&&!i.paid_by_client&&(!i.invoice_date||i.invoice_date<=today));
  const unpaidInvoices=sumConstructionMoney(projectInvoices,i=>window.ARHITTEKCash?.invoicePaymentState({ledger},i,today).remaining??i.amount);
  const undatedCashRows=ledger.filter(e=>e.project_id===p.id&&!e.entry_date&&(CONSTRUCTION_INCOME_TYPES.includes(e.type)||outgoingTypes.includes(e.type))).length;
  const pct = received > 0 ? Math.max(0,Math.min(100,Math.round(cashOutgoing/received*100))) : cashOutgoing>0?100:0;
  const agreedFee=journal?.workspace?.construction_fee_agreements?.[p.id]??null;
  const agreedRate=journal?.workspace?.construction_fee_percentage_terms?.[p.id]??null;
  const markup=constructionCompanyMarkup(agreedRate===null?p:{...p,fee_percent:agreedRate},directCosts);
  const companyMarkupRecordedPaid=archivedBudget?sumConstructionMoney(
    [Math.max(0,Number(p.fee_paid)||0),journal.workspace.construction_fees_received?.[p.id]],amount=>amount):
    markup.companyMarkupRecordedPaid;
  const cashRemaining=Math.max(0,balance);
  const budgetRemaining=archivedBudget?Math.round(Number(p.balance||0)*100)/100:balance;
  const percentTerms=agreedRate!==null||(!archivedBudget&&markup.companyMarkupRate>0);
  const feeMode=agreedFee!==null?'fixed':percentTerms?'percent':null;
  const accruedFee=feeMode==='percent'?markup.companyMarkupAmount:agreedFee;
  const feeDueMinor=accruedFee===null?null:Math.round(accruedFee*100)-Math.round(companyMarkupRecordedPaid*100);
  const remainingFee=feeDueMinor===null?null:Math.max(0,feeDueMinor)/100;
  const excessFee=feeDueMinor===null?null:Math.max(0,-feeDueMinor)/100;
  // A document-based advance calculation is separate from cash history. A
  // direct client purchase funds the same document without entering our cash.
  // Only object costs draw on its advance. Earned fees are tracked separately.
  const costFromAdvance=Math.round((directCosts-directPaid)*100)/100;
  const calculatedAdvanceBalance=Math.round((received-costFromAdvance)*100)/100;
  const documentaryPct=received>0?Math.max(0,Math.min(100,Math.round(costFromAdvance/received*100))):costFromAdvance>0?100:0;
  return {received, directPaid, matTotal, workTotal, otherTotal, manualTotal, rolePayouts,
    directCosts, expenses: totalCosts, cashOutgoing, budgetReceived, budgetSpent, budgetRemaining, archivedBudget, invoiceTotal, unpaidInvoices, undatedCashRows, feeMode, accruedFee, remainingFee, excessFee,
    balance, hasJournalBalance, cashRemaining, cashOverspend:Math.max(0,-balance), pct, isOverspent: balance < 0,...markup,companyMarkupRecordedPaid,costFromAdvance,calculatedAdvanceBalance,documentaryPct,
    advanceRemaining:Math.max(0,calculatedAdvanceBalance),
    advanceShortfall:Math.max(0,-calculatedAdvanceBalance),
    isCalculatedDeficit:calculatedAdvanceBalance<0};
}

function constructionSummaryRows(fin,{includeDocumentTotals=true}={}){
  const budgetBalance=[fin.archivedBudget?'Остаток при закрытии':'Остаток бюджета объекта',fin.budgetRemaining];
  const feePaid=['Полученный гонорар',fin.companyMarkupRecordedPaid];
  return [
    ['Поступления в бюджет',fin.budgetReceived],
    ['Потрачено из бюджета',fin.budgetSpent],
    ...(includeDocumentTotals?[
      ['Сумма накладных',fin.invoiceTotal],
      ['Сумма работ',fin.workTotal],
      budgetBalance,
      [fin.feeMode==='percent'?'Начислено гонорара · '+constructionAmount(fin.companyMarkupRate)+'% сверху':'Начислено гонорара',fin.accruedFee],
      feePaid,
      ['Осталось выплатить',fin.remainingFee],
      ...(fin.excessFee>0?[['Выплачено сверх начисленного',fin.excessFee]]:[]),
    ]:[feePaid,budgetBalance]),
  ];
}

function constructionSummaryHtml(fin,options){
  return constructionSummaryRows(fin,options).map(([label,amount])=>
    '<div class="fee-row"><div class="fl">'+label+'</div><div class="fv">'+(amount===null?'—':fmtMoney(amount))+'</div></div>'
  ).join('');
}

function syncConstructionProjectBalance(p, ledgerOverride=null){
  if(!p || !isConstructionProject(p)) return null;
  const f = getConstructionFinancials(p, ledgerOverride);
  return f;
}

function calcConstrFee(p){
  // Строительный процент — открытая наценка компании. Наличие исполнителя
  // не превращает эту сумму в его личное начисление. Выплаты за работы
  // учитываются отдельными записями, существующие условия/суммы не меняем.
  const price = Number(p.price)||0;
  const expenses = Number(p.expenses)||0;
  const profit = price - expenses;
  return {feePercent:0,feeBase:'expenses',coFeePercent:0,profit,feeAmount:0,paid:0,remaining:0,
    mainFeeAmount:0,coFeeAmount:0,mainPaid:0,coPaid:0,grossMainFee:0,companyExpenseShare:0,
    ...constructionCompanyMarkup(p,expenses)};
}

function getConstrProjects(){
  return state.projects.filter(p=>isConstructionProject(p));
}

let activeConstrStatusFilter = 'all';
let constrSearchQuery = '';

function renderConstrStatusFilters(){
  const el = document.getElementById('constrStatusFilters');
  if(!el) return;
  let html = `<div class="filter-chip ${activeConstrStatusFilter==='all'?'active':''}" data-cst="all">Все</div>`;
  state.statuses.forEach(s=>{
    html += `<div class="filter-chip ${activeConstrStatusFilter===s.id?'active':''}" data-cst="${s.id}">${escapeHtml(s.name)}</div>`;
  });
  el.innerHTML = html;
  el.querySelectorAll('.filter-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      activeConstrStatusFilter = chip.dataset.cst;
      renderConstrStatusFilters();
      renderConstruction();
    });
  });
}

function renderConstruction(){
  const list = document.getElementById('constructionList');
  let projects = getConstrProjects();

  const listHeading = document.getElementById('construction-list-heading');
  if(listHeading) listHeading.textContent = studioPrefs.objectCompleted ? 'Объекты строительства' : 'Объекты строительства · активные';
  list.classList.toggle('studio-hide-object-address', !studioPrefs.objectAddress);
  list.classList.toggle('studio-hide-object-costs', !studioPrefs.objectCosts);
  if(session && !session.isAdmin) projects = projects.filter(p=>isProjectMember(p.id));
  const completedStatus = state.statuses.find(s=>s.name==='Завершён');
  if(activeConstrStatusFilter !== 'all') projects = projects.filter(p=>p.status_id === activeConstrStatusFilter);
  else if(completedStatus && !studioPrefs.objectCompleted) projects = projects.filter(p=>p.status_id !== completedStatus.id);
  if(constrSearchQuery.trim()){
    const q = constrSearchQuery.trim().toLowerCase();
    projects = projects.filter(p=>(p.name||'').toLowerCase().includes(q) || (p.address||'').toLowerCase().includes(q));
  }

  if(!projects.length){
    const isFiltered = activeConstrStatusFilter !== 'all' || constrSearchQuery.trim();
    list.innerHTML = `<div class="empty-state">${isFiltered ? 'Нет объектов по этому фильтру' : '<div style="font-size:32px;margin-bottom:10px;">🏗</div><div>Объектов строительства пока нет</div><button class="btn btn-primary" style="margin-top:14px;width:auto;padding:10px 24px;" onclick="document.querySelector(\'.fab\').click()">+ Добавить объект</button>'}</div>`;
    return;
  }

  const showFinance = !session || session.isAdmin;

  list.innerHTML = projects.map(p=>{
    const st = findStatus(p.status_id);
    const fin = getConstructionFinancials(p);
    const {pct} = fin;

    if(!showFinance){
      return `<div data-key-activate tabindex="0" role="button" class="obj-card" onclick="openObjectView('${p.id}')">
        <div class="obj-head"><div><div class="obj-title">${escapeHtml(p.name)}</div><div class="obj-sub">${escapeHtml(p.address||'Нажмите для просмотра')}</div></div><div class="obj-chevron">›</div></div>
        ${st ? `<div class="status-chip" data-status="${escapeHtml(st.name)}" style="margin-top:8px; display:inline-block;">${escapeHtml(st.name)}</div>` : ''}
        <div class="obj-bar" style="margin-top:10px;"><i style="width:${pct}%"></i></div>
        <div class="obj-bar-lbl"><span>Выплачено ${pct}%</span><span>${(state.invoices||[]).filter(i=>i.project_id===p.id&&!i.deleted_at).length} записей</span></div>
      </div>`;
    }

    return `<div data-key-activate tabindex="0" role="button" class="obj-card" onclick="openObjectView('${p.id}')">
      <div class="obj-head"><div><div class="obj-title">${escapeHtml(p.name)}</div><div class="obj-sub">${escapeHtml(p.address||'')}</div></div><div style="display:flex; align-items:center; gap:6px;">${st ? `<span class="status-chip" data-status="${escapeHtml(st.name)}">${escapeHtml(st.name)}</span>` : ''}<div class="obj-chevron">›</div></div></div>
      <span class="customer-unread" data-customer-unread-project="${escapeHtml(p.id)}" role="img" hidden></span>
      <div class="studio-object-costs" style="margin-top:12px;">
        ${constructionSummaryHtml(fin,{includeDocumentTotals:false})}
      </div>
    </div>`;
  }).join('');
  window.ARHITTEKCustomerUnread?.paint();
}

