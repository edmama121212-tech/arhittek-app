// ============================================================
// FEE CALCULATOR
// ============================================================
// Порог для правила «кто несёт расходы» (только проектный отдел — не Стройка):
// гонорар исполнителя от полной цены > 30 000₽ — расходы вычитаются из его гонорара;
// иначе расходы ложатся на доход компании, а исполнитель получает гонорар целиком.
const EXECUTOR_FEE_EXPENSE_THRESHOLD = 30000;

function classifyProjectRole(value){
  const role=String(value||'').trim().toLowerCase().replace(/ё/g,'е');
  if(/(^|\s)менеджер(?=\s|$)/.test(role)) return 'manager';
  if(/(^|\s)архитектор(?=\s|$)/.test(role)) return 'architect';
  return 'other';
}
function projectEmployeeRole(id){
  return classifyProjectRole(findEmployee(id)?.role);
}
function projectPayrollAdvanceAmount(projectId,employeeId){
  if(!employeeId)return 0;
  const rows=(state.ledger||[]).filter(row=>row.payroll_advance&&row.type==='fee_payment'&&!row.deleted_at&&
    row.project_id===projectId&&row.payee_employee_id===employeeId);
  if(!rows.length)return 0;
  const today=financeToday();
  return Math.round(rows.reduce((sum,row)=>sum+(row.entry_date&&row.entry_date<=today?Number(row.amount||0)*100:0),0))/100;
}
function projectFeePercent(p){
  // Explicit historical terms stay intact. Salary alone does not imply a category fee.
  if(p.fee_percent !== null && p.fee_percent !== undefined) return Number(p.fee_percent) || 0;
  if(findEmployee(p.employee_id)?.is_salaried) return 0;
  return Number(findCategory(p.category_id)?.fee_percent) || 0;
}
function projectManagerSlots(p, roleFor=projectEmployeeRole){
  if(isConstructionProject(p)||p.fee_base==='m2')return [];
  return [[p.employee_id,projectFeePercent(p)],
    [p.co_employee_id,p.co_fee_percent||0]].filter(([id])=>id&&roleFor(id)==='manager');
}

// New contracts keep the original two employee slots and their actual rates.
// Without a per-person choice, historical calculation rules stay in force.
function feePlanLine(p,key){
  const rule=p.fee_plan?.[key];
  if(!rule)return null;
  const rate=key==='main'?Number(p.fee_percent)||0:Number(p.co_fee_percent)||0;
  if(rule.kind==='fixed')return {title:'Фиксированная сумма',amount:Number(rule.amount)||0};
  const item=rule.kind==='service'?p.fee_plan.services.find(s=>s.id===rule.id):null;
  const base=Number(rule.kind==='contract'?p.price:item?.amount)||0;
  const amount=feeProportion(base,rate,100);
  return {title:item?.name||'Весь договор',base,rate,amount};
}

// Integer kopecks, including the final cent when several payments are combined.
function feeProportion(amount,part,whole){
  const cents=v=>BigInt(Math.max(0,Math.round((Number(v)||0)*100))||0);
  if(![amount,part,whole].every(v=>Number.isSafeInteger(Math.round(Number(v)*100))))return 0;
  const d=cents(whole);
  return d?Number((cents(amount)*cents(part)+d/2n)/d)/100:0;
}

function projectFeeLabel(p,key){
  const line=feePlanLine(p,key);
  if(line)return line.rate==null?line.title:line.title+' · '+fmtMoney(line.base)+' × '+fmt(line.rate)+'%';
  return fmt(key==='co'?p.co_fee_percent:projectFeePercent(p))+'%';
}

function managerFeeToDate(p,id,rate,received){
  const line=feePlanLine(p,p.employee_id===id?'main':'co');
  if(!line)return Math.max(0,Number(received)||0)*Math.max(0,Number(rate)||0)/100;
  return feeProportion(line.amount,Math.min(Number(p.price),Number(received)||0),p.price);
}

function calcFee(p, roleFor=projectEmployeeRole){
  const cat = findCategory(p.category_id);
  const feePercent = projectFeePercent(p);
  const feeBase = p.fee_base || (cat ? cat.fee_base : 'profit');
  const coFeePercent = Number(p.co_fee_percent) || 0;

  const price = Number(p.price) || 0;
  const expenses = Number(p.expenses) || 0;
  const profit = price - expenses;

  const slots = [{id:p.employee_id,rate:Math.max(0,feePercent),line:feePlanLine(p,'main')},
    {id:p.co_employee_id,rate:Math.max(0,coFeePercent),line:feePlanLine(p,'co')}];
  const manager = slot => roleFor(slot.id) === 'manager';
  const managerCommission = slots.filter(slot=>slot.id && manager(slot))
    .reduce((sum,slot)=>sum+(slot.line?.amount??Math.max(0,price)*slot.rate/100),0);
  const architectBase = Math.max(0,price-managerCommission-expenses);
  const legacyBase = feeBase === 'profit' ? Math.max(0,profit) : Math.max(0,price);
  const slotAmount = slot => !slot.id ? 0 : slot.line ? slot.line.amount : (manager(slot) ? Math.max(0,price)
    : roleFor(slot.id)==='architect' ? architectBase : legacyBase)*slot.rate/100;
  const mainFeeAmount = slotAmount(slots[0]);
  const coFeeAmount = slotAmount(slots[1]);
  const grossMainFee = mainFeeAmount;
  const companyExpenseShare = expenses;

  const feeAmount = p.fee_plan?Math.round((mainFeeAmount+coFeeAmount)*100)/100:mainFeeAmount+coFeeAmount;
  const mainPaid = (Number(p.fee_paid)||0)+projectPayrollAdvanceAmount(p.id,p.employee_id);
  const coPaid = (Number(p.co_fee_paid)||0)+(p.co_employee_id===p.employee_id?0:projectPayrollAdvanceAmount(p.id,p.co_employee_id));
  const paid = mainPaid + coPaid;
  const remaining = feeAmount - paid;

  return {feePercent, feeBase, coFeePercent, profit, feeAmount, paid, remaining, mainFeeAmount, coFeeAmount, mainPaid, coPaid, grossMainFee, companyExpenseShare, managerCommission, architectBase, companyRemainder:profit-feeAmount};
}

function renderEmployeeFeeSummary(){
  const container = document.getElementById('employeeFeeSummary');
  if(!container) return;

  const employees = state.employees.filter(e=>!e.deleted_at);
  const rows = employees.map(emp=>{
    const projectIds = new Set(
      state.projects.filter(p=>p.employee_id===emp.id || p.co_employee_id===emp.id).map(p=>p.id)
    );
    (state.projectMembers||[]).filter(m=>m.employee_id===emp.id).forEach(m=>projectIds.add(m.project_id));
    const projects = state.projects.filter(p=>projectIds.has(p.id));
    let earned = 0, paid = 0;
    projects.forEach(p=>{
      const f = getProjectFee(p);
      // У каждого своя доля гонорара — исполнителю mainFeeAmount, соисполнителю coFeeAmount,
      // иначе при совпадении обоих полей на одном проекте сумма считалась бы дважды.
      if(p.employee_id === emp.id){ earned += projectEmployeeRole(emp.id)==='manager'&&!isConstructionProject(p)&&p.fee_base!=='m2' ? managerFeeToDate(p,emp.id,f.feePercent,p.advance) : f.mainFeeAmount; paid += f.mainPaid; }
      if(p.co_employee_id === emp.id){ earned += projectEmployeeRole(emp.id)==='manager'&&!isConstructionProject(p)&&p.fee_base!=='m2' ? managerFeeToDate(p,emp.id,f.coFeePercent,p.advance) : f.coFeeAmount; paid += f.coPaid; }
    });
    return {emp, count: projects.length, earned, paid, remaining: Math.max(0, earned - paid)};
  });

  if(!rows.length){
    container.innerHTML = '<div class="empty-state">Нет данных по сотрудникам</div>';
    return;
  }

  rows.sort((a,b)=>b.earned - a.earned);

  container.innerHTML = rows.map(r=>`
    <div class="fee-card">
      <div style="font-weight:700; font-size:13.5px; margin-bottom:8px;">${escapeHtml(r.emp.name)}</div>
      <div class="fee-row"><div class="fl">Проектов</div><div class="fv">${r.count}</div></div>
      <div class="fee-row"><div class="fl">Начислено гонорара</div><div class="fv">${fmtMoney(r.earned)}</div></div>
      <div class="fee-row"><div class="fl">Получено на руки</div><div class="fv">${fmtMoney(r.paid)}</div></div>
      <div class="fee-row remaining"><div class="fl">Осталось выплатить</div><div class="fv">${fmtMoney(r.remaining)}</div></div>
    </div>
  `).join('');
}

