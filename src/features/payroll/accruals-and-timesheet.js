// ============================================================
// ЗАРАБОТОК ПО ЗАКОНЧЕННЫМ ПРОЕКТАМ — общий расчёт, используется и в
// табеле по сотрудникам, и в финансовой сводке компании (Обзор).
// Менеджерам считаем комиссию по оплатам клиента, остальным исполнителям
// начисляем гонорар на дату завершения проекта.
// Гонорар и оклад складываются. Реальные выплаты берутся отдельно из журнала.
// ============================================================
function timesheetProjectRefDate(p){
  return ARHITTEKBudget.completionDate(state,p);
}

function payrollDayEnd(day){
  return Date.parse(day+'T23:59:59.999+03:00');
}

function payrollReceiptTime(row){
  const timestamp=Date.parse(row.created_at);
  return Number.isFinite(timestamp)&&ARHITTEKCash.day(new Date(timestamp))===row.entry_date?
    timestamp:payrollDayEnd(row.entry_date);
}

function projectPayrollVersions(p){
  return (state.salaryHistory?.project_versions||[]).filter(v=>v.project_id===p.id);
}

function projectPayrollContext(p,timestamp,versions=projectPayrollVersions(p)){
  // Seeded terms preserve the last known calculation for dates before this feature.
  const version=versions.findLast(v=>Date.parse(v.at)<=timestamp)||versions[0];
  if(!version)return {project:p,role:projectEmployeeRole};
  const terms=version.terms;
  const role=id=>classifyProjectRole(id===terms.employee_id?terms.employee_role:
    id===terms.co_employee_id?terms.co_employee_role:findEmployee(id)?.role);
  // Versions written before contract splitting never inherit today's choices.
  return {project:{...p,fee_plan:null,...terms},role};
}

function managerReceiptContext(p,row){
  const at=payrollReceiptTime(row),versions=projectPayrollVersions(p);
  const {project,role}=projectPayrollContext(p,at,versions);
  const slots=projectManagerSlots(project,role);
  const original={project,slots};
  if(slots.length||row.type!=='advance'||project.fee_base==='m2'||isConstructionProject(project))return original;

  // An advance can be entered before the team is set up. Only fill a vacant
  // slot from that Moscow day's service split. Never transfer an existing fee.
  const end=payrollDayEnd(row.entry_date);
  if(!versions.some(v=>Date.parse(v.at)>at&&Date.parse(v.at)<=end))return original;
  const saved=projectPayrollContext(p,end,versions),terms=saved.project;
  if(!terms.fee_plan||terms.category_id!==project.category_id||terms.price!==project.price)return original;
  const added=projectManagerSlots(terms,saved.role).filter(([id,rate])=>{
    const main=id===terms.employee_id,field=main?'employee_id':'co_employee_id';
    const rule=terms.fee_plan[main?'main':'co'];
    if(project[field]||rule?.kind!=='service'||!(rate>0))return false;
    return !versions.some(v=>Date.parse(v.at)>at&&Date.parse(v.at)<=end&&v.terms[field]&&v.terms[field]!==id);
  });
  return {project:terms,slots:added};
}

function eachManagerAccrual(projects,ledger,through,visit,from=''){
  const lookup=new Map(projects.map(p=>[p.id,p])),received=new Map();
  const receipts=ledger.filter(l=>!l.deleted_at&&['advance','final_payment','income'].includes(l.type)
    && l.entry_date && l.entry_date<=through && lookup.has(l.project_id));
  receipts.sort((a,b)=>a.entry_date.localeCompare(b.entry_date)||payrollReceiptTime(a)-payrollReceiptTime(b)
    ||String(a.id).localeCompare(String(b.id)));
  for(const row of receipts){
    const project=lookup.get(row.project_id);
    const before=received.get(project.id)||0,amount=Math.max(0,Number(row.amount)||0);
    const after=before+Math.round(amount*100);
    received.set(project.id,after);
    if(row.entry_date<from)continue;
    const {project:terms,slots}=managerReceiptContext(project,row);
    for(const [id,rate] of slots){
      const key=id===terms.employee_id?'main':'co';
      const due=terms.fee_plan?.[key]
        ? managerFeeToDate(terms,id,rate,after/100)-managerFeeToDate(terms,id,rate,before/100)
        : amount*Math.max(0,Number(rate)||0)/100;
      visit(project,row,id,Math.round(due*100)/100,terms,key);
    }
  }
}

function completedPayrollContext(p){
  return projectPayrollContext(p,p.completed_at?Date.parse(p.completed_at):payrollDayEnd(timesheetProjectRefDate(p)));
}

function financeDeptOf(p){
  if(isConstructionCategory(p.category_id)) return 'Строительство';
  const cat = findCategory(p.category_id);
  const nm = (cat && cat.name || '').toLowerCase();
  if(nm.includes('ландшафт')) return 'Ландшафт';
  if(nm.includes('архитект')) return 'Архитектура';
  return 'Дизайн интерьера';
}

// Возвращает: { employees: {empId: {earned, items:[{projectId,name,amount}]}},
//               revenue, projectCosts, byDeptProfit: {dept: profit} }
function payrollEmployees(){
  if(!state.salaryHistory||state.salaryHistory.version!==1){
    throw new Error('История окладов не загружена. Обновите данные.');
  }
  return state.salaryHistory.employees.map(employee=>{
    const current=state.employees.find(row=>row.id===employee.id);
    return current?{...employee,name:current.name,role:current.role||employee.role}:employee;
  });
}
function payrollEmployee(employeeId){
  return payrollEmployees().find(e=>e.id===employeeId);
}
// Versions use the server's Moscow calendar date. The last change on a day is
// effective for that day; a later card edit cannot rewrite an earlier day.
function salaryDetailsForRange(emp,from,to){
  const employee=payrollEmployee(emp.id);
  if(!employee){
    throw new Error('История оклада сотрудника не загружена');
  }
  if(!from||!to||from>to)return {amount:0,uncertain:false};
  const versions=employee.versions;
  const last=Date.parse(to+'T00:00:00Z');
  let index=-1,total=0,uncertain=false;
  for(let stamp=Date.parse(from+'T00:00:00Z');stamp<=last;stamp+=86400000){
    const date=new Date(stamp),day=date.toISOString().slice(0,10);
    while(index+1<versions.length&&versions[index+1].effective_from<=day){
      index++;
    }
    const version=versions[index];
    if(version?.uncertain)uncertain=true;
    if(!version||!version.active||version.deleted||!version.is_salaried)continue;
    const days=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
    total+=version.fixed_salary/days;
  }
  return {amount:Math.round(total*100)/100,uncertain};
}
function salaryForRange(emp,from,to){
  return salaryDetailsForRange(emp,from,to).amount;
}
function payrollHistoryNotice(from,to){
  return payrollEmployees().some(e=>salaryDetailsForRange(e,from,to).uncertain)?
    '<details class="note" data-salary-history-note><summary>Как восстановлены старые оклады</summary>За часть месяца оклад рассчитан по начальной записи. Сверьте его с действовавшим на тот момент окладом.</details>':'';
}

function completedProjectEarningsForRange(from, to){
  const employees = {};
  const projects=getFinancialProjects();
  function addEarn(empId, amount, projectId, projectName, role, advanceEligible=false){
    if(!empId) return;
    amount = Math.round((Number(amount)||0)*100)/100;
    if(!amount)return;
    if(!employees[empId]) employees[empId] = {earned:0, items:[]};
    employees[empId].earned = Math.round((employees[empId].earned+amount)*100)/100;
    employees[empId].items.push({projectId, name: projectName, amount, role, advanceEligible});
  }

  let revenue = 0, projectCosts = 0;
  const byDeptProfit = {};

  projects.forEach(p=>{
    if(!p.completed_at&&findStatus(p.status_id)?.name!=='Завершён') return;
    const refDate = timesheetProjectRefDate(p);
    if(!refDate || refDate < from || refDate > to) return;

    const {project:terms,role}=completedPayrollContext(p);
    const isConstr = isConstructionProject(terms);
    let rev, cost;
    if(isConstr){
      // Customer advances and purchases are agency funds, not company revenue.
      // A documented markup is shown in the object card; it is not a cash allocation.
      rev = 0; cost = 0;
    } else {
      rev = Number(p.price) || 0; cost = getProjectExpenses(terms);
    }
    revenue += rev; projectCosts += cost;
    const dept = financeDeptOf(p);
    byDeptProfit[dept] = (byDeptProfit[dept]||0) + (rev - cost);

    const method = terms.fee_base === 'm2' ? 'm2' : 'percent';
    if(method === 'percent'){
      const fee=getProjectFee(terms,role);
      [[terms.employee_id,fee.mainFeeAmount,'Гонорар исполнителя'],
        [terms.co_employee_id,fee.coFeeAmount,'Гонорар соисполнителя']].forEach(([id,value,label])=>{
        if(!id||role(id)==='manager')return;
        byDeptProfit[dept]-=Number(value)||0;
        const key=id===terms.employee_id?'main':'co';
        addEarn(id,value,p.id,p.name,terms.fee_plan?.[key]?projectFeeLabel(terms,key):label,!isConstr);
      });
    }
  });

  // Manager commission accrues in the receipt month, independently of project completion.
  eachManagerAccrual(projects,state.ledger||[],to,(project,l,id,due,terms,key)=>{
    const title=terms.fee_plan?.[key]?projectFeeLabel(terms,key):'Комиссия за оплату клиента';
    addEarn(id,due,project.id,project.name,title+' · '+fmtDate(l.entry_date));
  },from);

  // Начисления по м² учитываются в табеле только после завершения проекта и относятся
  // к месяцу сдачи проекта, а не к дате, когда бухгалтер/руководитель создал запись.
  (state.ledger||[]).forEach(l=>{
    if(l.type !== 'role_payout' || l.deleted_at) return;
    const proj = projects.find(p=>p.id===l.project_id);
    if(!proj) return;
    if(!proj.completed_at&&findStatus(proj.status_id)?.name!=='Завершён') return;
    if(completedPayrollContext(proj).project.fee_base!=='m2') return;
    const refDate = timesheetProjectRefDate(proj);
    if(!refDate || refDate < from || refDate > to) return;
    if(l.payee_employee_id) byDeptProfit[financeDeptOf(proj)] -= Number(l.amount)||0;
    addEarn(l.payee_employee_id, Number(l.amount)||0, l.project_id, (proj.name||'') + ' — ' + (l.description||'начисление по м²'), 'начисление по м²',!isConstructionProject(proj));
  });

  // Премии не привязаны к завершению проекта: они попадают в табель и ФОТ
  // в месяц даты назначения и уменьшают финансовый результат компании этого периода.
  (state.ledger||[]).forEach(l=>{
    if(l.type !== 'bonus' || l.deleted_at) return;
    if(!l.payee_employee_id || !l.entry_date || l.entry_date < from || l.entry_date > to) return;
    addEarn(
      l.payee_employee_id,
      Number(l.amount)||0,
      null,
      'Премия' + (l.description ? ' — ' + l.description : ''),
      'премия'
    );
  });

  // Гарантированный оклад всегда присутствует в табеле текущего месяца,
  // даже если сотрудник не участвовал ни в одном завершённом проекте.
  payrollEmployees().forEach(emp=>{
    const salary=salaryForRange(emp,from,to);
    if(!salary)return;
    if(!employees[emp.id]) employees[emp.id] = {earned:0, items:[]};
    employees[emp.id].salary = salary;
  });

  return {employees, revenue, projectCosts, byDeptProfit};
}

// Разбивает заработок сотрудников на «фактически выплачено» и «осталось
// в прибыли компании» — для сотрудников с фиксированной ЗП (is_salaried).
function splitPayrollByEmployee(employeesEarned){
  const result = {}; // empId -> {earned, payout, retained, isSalaried, salary}
  let payrollPaidOut = 0, companyRetained = 0;
  // Гарантированный оклад выплачивается независимо от количества завершённых проектов.
  // Проектные начисления добавляются сверху, если они есть.
  payrollEmployees().filter(e=>e.active!==false&&!e.deleted_at || employeesEarned[e.id]?.earned || employeesEarned[e.id]?.salary).forEach(emp=>{
    const earned = employeesEarned[emp.id]?.earned || 0;
    const salary = employeesEarned[emp.id]?.salary || 0;
    const payout = salary + earned;
    result[emp.id] = {earned, payout, retained:0, isSalaried:salary>0, salary};
    payrollPaidOut += payout;
  });
  return {result, payrollPaidOut, companyRetained};
}

function timesheetMonthRange(monthStr){
  const [y, m] = monthStr.split('-').map(Number);
  const from = `${y}-${String(m).padStart(2,'0')}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const to = `${y}-${String(m).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
  return {from, to};
}

function isTimesheetPaid(employeeId, monthStr){
  return (state.timesheetPayments||[]).some(t=>t.employee_id===employeeId && t.month===monthStr && t.paid);
}

async function toggleTimesheetPaid(employeeId, monthStr, checked){
  if(!session?.isAdmin){showToast('Отмечать выплаты может только администратор');return;}
  try{
    const existing = (state.timesheetPayments||[]).find(t=>t.employee_id===employeeId && t.month===monthStr);
    if(existing){
      const {error} = await sb.from('timesheet_payments').update({paid: checked, paid_at: checked ? new Date().toISOString() : null}).eq('id', existing.id);
      if(error) throw error;
      existing.paid = checked;
      existing.paid_at = checked ? new Date().toISOString() : null;
    }else{
      const {data, error} = await sb.from('timesheet_payments').insert({employee_id: employeeId, month: monthStr, paid: checked, paid_at: checked ? new Date().toISOString() : null}).select().single();
      if(error) throw error;
      state.timesheetPayments = state.timesheetPayments || [];
      state.timesheetPayments.push(data);
    }
    renderTimesheet();
    showToast(checked ? 'Отмечено как оплачено' : 'Отметка снята');
  }catch(e){
    console.error(e);
    showToast('Ошибка сохранения — проверьте, что миграция timesheet_payments выполнена в Supabase');
    renderTimesheet();
  }
}

let timesheetExpanded = {}; // employeeId -> bool

function toggleTimesheetRow(employeeId){
  timesheetExpanded[employeeId] = !timesheetExpanded[employeeId];
  renderTimesheet();
}

function renderTimesheet(){
  if(!isOwner())return;
  const monthInput = document.getElementById('ts-month');
  if(!monthInput) return;
  if(!monthInput.value){
    const now = new Date();
    monthInput.value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  }
  const monthStr = monthInput.value;
  if(!state.salaryHistory){
    const card=document.getElementById('timesheetCard');
    if(card)card.innerHTML='<div class="empty-state">История окладов недоступна. Обновите данные.</div>';
    return;
  }
  const {from, to} = timesheetMonthRange(monthStr);
  const {employees: earnedMap} = completedProjectEarningsForRange(from, to);
  const {result: payrollByEmp} = splitPayrollByEmployee(earnedMap);

  const card = document.getElementById('timesheetCard');
  if(!card) return;

  const rows = payrollEmployees().filter(e=>e.active!==false&&!e.deleted_at || earnedMap[e.id]?.earned || earnedMap[e.id]?.salary).filter(e=>session?.isAdmin || e.id===session?.employeeId).map(emp=>{
    const e = earnedMap[emp.id];
    const p = payrollByEmp[emp.id] || {earned:0, payout:0, retained:0, isSalaried:false, salary:0};
    return {
      id: emp.id,
      name: emp.name,
      earned: p.earned,
      payout: p.payout,
      retained: p.retained,
      isSalaried: p.isSalaried,
      salary: p.salary || 0,
      items: e ? e.items : [],
      paid: isTimesheetPaid(emp.id, monthStr),
    };
  }).sort((a,b)=>b.payout-a.payout);

  const totalPayout = rows.reduce((s,r)=>s+r.payout, 0);
  const totalRetained = rows.reduce((s,r)=>s+r.retained, 0);
  const totalPaid=rows.filter(r=>r.paid).reduce((s,r)=>s+r.payout,0);
  const totalOutstanding=totalPayout-totalPaid;

  card.innerHTML = payrollHistoryNotice(from,to)+rows.map(r=>{
    const expanded = !!timesheetExpanded[r.id];
    const projectItems = r.items.filter(it=>it.role!=='премия');
    const bonusItems = r.items.filter(it=>it.role==='премия');
    const itemsHtml = r.items.length ? r.items.map(it=>`
      <div class="list-item" style="padding-left:34px;${it.projectId?'cursor:pointer;':''}" ${it.projectId?`onclick="openProjectSheet('${it.projectId}')"`:''}>
        <div class="li-name" style="font-size:12.5px;">${escapeHtml(it.name)}${it.role==='соисполнитель'?' <span style="color:var(--text-dim); font-weight:400;">(соисполнитель)</span>':it.role==='премия'?' <span style="color:var(--gold); font-weight:600;">(премия)</span>':''}</div>
        <div class="proj-sum" style="font-size:12.5px; ${it.role==='премия'?'color:var(--gold);':it.amount===0?'color:var(--text-dim);':''}">${fmtMoney(it.amount)}${it.amount===0 && it.role==='соисполнитель' ? ' · нет %' : ''}</div>
      </div>`).join('') : '<div class="empty-state" style="padding:8px 0 8px 34px;">Нет начислений за месяц</div>';
    return `
    <div class="list-item" style="cursor:pointer;" onclick="toggleTimesheetRow('${r.id}')">
      <div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">
        <input type="checkbox" role="switch" ${r.paid?'checked':''} ${session?.isAdmin?'':'disabled'} aria-label="Выплата ${escapeHtml(r.name)}"
          onclick="event.stopPropagation();" onchange="toggleTimesheetPaid('${r.id}','${monthStr}', this.checked)">
        <div style="min-width:0;">
          <div class="li-name">${expanded?'▾':'▸'} ${escapeHtml(r.name)}${r.isSalaried?' <span style="color:var(--text-dim); font-weight:400;">(фикс. ЗП)</span>':''}</div>
          <div class="li-meta">${r.isSalaried ? 'Гарантированный оклад '+fmtMoney(r.salary) : ''}${projectItems.length ? (r.isSalaried ? ' · ' : '') + projectItems.length + ' проект(ов)' : ''}${bonusItems.length ? ((r.isSalaried||projectItems.length) ? ' · ' : '') + bonusItems.length + ' прем.' : ((!r.isSalaried && !projectItems.length) ? 'Нет начислений' : '')}${r.paid?' · оплачено':''}</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <div class="proj-sum" style="${r.paid?'color:var(--green);':''}">${fmtMoney(r.payout)}</div>
        <button class="icon-btn" title="Скачать табель этого сотрудника за месяц (PDF)" onclick="event.stopPropagation(); exportTimesheetToPdf('${r.id}','${monthStr}')" style="font-size:15px;">📄</button>
      </div>
    </div>
    ${expanded ? itemsHtml : ''}`;
  }).join('') +
    `<div class="list-item" style="border-top:1px solid var(--line-strong);">
      <div class="li-name" style="font-weight:700;">Всего начислено за месяц</div>
      <div class="proj-sum" style="font-weight:700;">${fmtMoney(totalPayout)}</div>
    </div>` +
    `<div class="list-item"><div class="li-name">Отмечено выплаченным</div><div class="proj-sum" style="color:var(--green)">${fmtMoney(totalPaid)}</div></div><div class="list-item"><div class="li-name">Осталось выплатить</div><div class="proj-sum" style="color:var(--gold)">${fmtMoney(totalOutstanding)}</div></div>` +
    (totalRetained > 0 ? `<div class="list-item">
      <div class="li-name" style="color:var(--text-dim);">Осталось в прибыли компании (сверх фикс. ЗП)</div>
      <div class="proj-sum" style="color:var(--gold);">${fmtMoney(totalRetained)}</div>
    </div>` : '');
}

