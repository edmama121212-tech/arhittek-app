// ============================================================
// PROJECTS VIEW
// ============================================================
function renderCategoryFilters(){
  const el = document.getElementById('categoryFilters');
  const constrDept = state.departments.find(d=>d.name==='Строительный отдел');
  // Only show non-construction categories in the projects filter
  const cats = state.categories.filter(c=>{
    if(constrDept && c.department_id === constrDept.id) return false;
    const nm = (c.name||'').toLowerCase();
    if(nm.includes('строительств') || nm.includes('ремонт') || nm.includes('монтаж')) return false;
    return true;
  });
  projectFilter(el,'Направление',cats,activeCategoryFilter,value=>{activeCategoryFilter=value;});
}

function projectFilter(el,label,choices,current,apply){
  const wrap=document.createElement('label');
  const title=document.createElement('span');
  title.textContent=label;
  const select=document.createElement('select');
  select.add(new Option('Все','all'));
  choices.forEach(item=>select.add(new Option(item.name,item.id)));
  select.value=current;
  wrap.classList.toggle('chosen',current!=='all');
  select.onchange=()=>{
    apply(select.value);
    wrap.classList.toggle('chosen',select.value!=='all');
    renderProjects();
  };
  wrap.append(title,select);
  el.replaceChildren(wrap);
}

function renderStatusFilters(){
  projectFilter(document.getElementById('statusFilters'),'Статус',state.statuses,activeStatusFilter,value=>{activeStatusFilter=value;});
}

function renderPaymentFilters(){
  const el = document.getElementById('paymentFilters');
  el.querySelectorAll('.filter-chip').forEach(chip=>{
    chip.classList.toggle('active', chip.dataset.pay === activePaymentFilter);
  });
}

function renderEmployeeFilters(){
  const el = document.getElementById('employeeFilters');
  if(session && !session.isAdmin){
    // Executors only see their own projects — no employee filter needed
    el.innerHTML = '';
    return;
  }
  const choices=[{id:'none',name:'Без исполнителя'},...state.employees.filter(e=>e.active!==false)];
  projectFilter(el,'Исполнитель',choices,activeEmployeeFilter,value=>{activeEmployeeFilter=value;});
}

const PROJECT_RECEIPT_TYPES = ['advance','final_payment','income','materials_budget','construction_budget'];

function projectClientPaymentCap(project){
  if(project?.client_payment_limit==null)return null;
  const cents=value=>Math.round((Number(value)||0)*100);
  const limit=cents(project.client_payment_limit);
  let confirmed=0;
  for(const row of state.ledger||[]){
    if(row.project_id!==project.id||row.deleted_at)continue;
    if(PROJECT_RECEIPT_TYPES.includes(row.type))confirmed+=cents(row.amount);
    else if(row.type==='client_refund'||row.purpose==='client_refund')confirmed-=cents(row.amount);
  }
  const received=Math.max(cents(project.advance),confirmed);
  const remaining=Math.max(0,limit-received)/100;
  const paid=cents(project.price)>0&&received>=cents(project.price);
  const message=remaining>0?'Лимит договора '+fmtMoney(limit/100)+'. Можно принять ещё '+fmtMoney(remaining)+'.'
    :(paid?'Договор полностью оплачен. ':'')+'Лимит '+fmtMoney(limit/100)+' исчерпан. Новые платежи от клиента недоступны.';
  return {limit:limit/100,remaining,message};
}

function projectClientPayment(project){
  const price=Math.round((Number(project.price)||0)*100);
  const received=Math.round((Number(project.advance)||0)*100);
  const remaining=Math.max(0,price-received);
  const status=price>0&&received>=price?'Оплачен':received>0?'Частично оплачен':'Ждём оплату';
  return {received:received/100,remaining:remaining/100,status};
}

function paymentBadgeColor(status){
  if(status === 'Оплачен') return {bg:'rgba(111,174,140,0.18)', fg:'var(--green)'};
  if(status === 'Частично оплачен') return {bg:'rgba(232,163,61,0.18)', fg:'var(--gold)'};
  return {bg:'rgba(217,104,79,0.18)', fg:'var(--red)'};
}

function renderProjects(){
  updateFilterBadge();
  const constrDept = state.departments.find(d=>d.name==='Строительный отдел');

  // A project is a CONSTRUCTION OBJECT if its category belongs to Строительный отдел
  // OR its category name contains "Строительство" / "Ремонт"
  const isConstrObject = (p)=>{
    const cat = findCategory(p.category_id);
    if(!cat) return false;
    if(constrDept && cat.department_id === constrDept.id) return true;
    const nm = (cat.name||'').toLowerCase();
    return nm.includes('строительств') || nm.includes('ремонт') || nm.includes('монтаж');
  };

  // "Проектный" shows everything that is NOT a construction object
  const isProjectItem = (p) => !isConstrObject(p);

  let list;
  if(session && !session.isAdmin){
    list = state.projects.filter(p=> isProjectItem(p) && isProjectMember(p.id));
  }else{
    list = state.projects.filter(isProjectItem);
  }

  if(activeCategoryFilter !== 'all') list = list.filter(p=>p.category_id === activeCategoryFilter);
  if(activeStatusFilter !== 'all') list = list.filter(p=>p.status_id === activeStatusFilter);
  if(activePaymentFilter !== 'all') list = list.filter(p=>projectClientPayment(p).status === activePaymentFilter);
  const hasAnyAssignedEmployee = p => !!(p.employee_id || p.co_employee_id || (state.projectMembers||[]).some(m=>m.project_id===p.id));
  const employeeParticipates = (p, employeeId) => p.employee_id === employeeId || p.co_employee_id === employeeId || (state.projectMembers||[]).some(m=>m.project_id===p.id && m.employee_id===employeeId);
  if(activeEmployeeFilter === 'none') list = list.filter(p=>!hasAnyAssignedEmployee(p));
  else if(activeEmployeeFilter !== 'all') list = list.filter(p=>employeeParticipates(p, activeEmployeeFilter));

  if(projectSearchQuery.trim()){
    const q = projectSearchQuery.trim().toLowerCase();
    const requestedNumber = q.match(/^№\s*(\d+)$/)?.[1];
    const phoneDigits = /^[+\d()\s-]+$/.test(q) ? q.replace(/\D/g, '') : '';
    const normalizePhone = digits => digits.replace(/^[78](?=\d{10}$)/, '');
    const phoneQuery = normalizePhone(phoneDigits);
    list = list.filter(p=>{
      if ([p.name, p.address, p.phone, p.client_name, p.notes].some(value=>String(value||'').toLowerCase().includes(q))) return true;
      if (requestedNumber) {
        const ordinal = projectOrdinal(p);
        if (ordinal && String(ordinal.sequence) + String(ordinal.year).slice(-2) === requestedNumber) return true;
      }
      return !!phoneQuery && normalizePhone(String(p.phone||'').replace(/\D/g, '')).includes(phoneQuery);
    });
  }

  renderNextProjectNumbers();
  list = list.slice().sort((a,b)=>{
    if(studioPrefs.projectOrder === 'name') return String(a.name||'').localeCompare(b.name||'','ru',{numeric:true}) || compareProjectNumbers(a,b);
    if(studioPrefs.projectOrder === 'deadline') return (a.end_date||'9999').localeCompare(b.end_date||'9999') || compareProjectNumbers(a,b);
    return compareProjectNumbers(a,b);
  });

  const card = document.getElementById('projectsCard');
  if(!list.length){
    const isFiltered = activeCategoryFilter !== 'all' || activeStatusFilter !== 'all' || activePaymentFilter !== 'all' || activeEmployeeFilter !== 'all' || projectSearchQuery.trim();
    card.innerHTML = `<div class="empty-state">
      ${isFiltered
        ? 'Нет проектов по этому фильтру'
        : '<div style="font-size:32px;margin-bottom:10px;">📋</div><div>Проектов пока нет</div><button class="btn btn-primary" style="margin-top:14px;width:auto;padding:10px 24px;" onclick="openProjectSheet(null)">+ Создать первый проект</button>'}
    </div>`;
    return;
  }

  card.innerHTML = list.map(renderProjectRow).join('');
}

function renderProjectRow(p){
    const cat = findCategory(p.category_id);
    const st = findStatus(p.status_id);
    const emp = findEmployee(p.employee_id);
    const d = p.end_date ? daysUntil(p.end_date) : null;
    const payment = projectClientPayment(p);
    const payStatus = payment.status;
    const payColor = paymentBadgeColor(payStatus);
    const isDone = st && st.name === 'Завершён';
    const frozen = isFrozen(p);

    let metaParts = [];
    if(cat) metaParts.push(escapeHtml(cat.name));
    if(studioPrefs.projectClient && p.client_name) metaParts.push('👤 '+escapeHtml(p.client_name));
    if(studioPrefs.projectTeam && emp) metaParts.push(escapeHtml(emp.name));
    const coEmp = findEmployee(p.co_employee_id);
    if(studioPrefs.projectTeam && coEmp) metaParts.push('+ '+escapeHtml(coEmp.name));
    if(studioPrefs.projectAddress && p.address) metaParts.push(escapeHtml(p.address));

    let statusChips = '';
    if(st){
      statusChips += `<span class="status-chip" data-status="${escapeHtml(st.name)}">${escapeHtml(st.name)}</span>`;
    }
    statusChips += `<span class="status-chip" style="background:${payColor.bg}; color:${payColor.fg};">${escapeHtml(payStatus)}</span>`;
    if(!frozen && d !== null && d < 0 && !isDone){
      statusChips += `<span class="status-chip overdue">просрочен ${Math.abs(d)} дн.</span>`;
    } else if(!frozen && d !== null && d >= 0 && d <= 7 && !isDone){
      statusChips += `<span class="status-chip" data-status="Ждём оплату">${d} дн. до сдачи</span>`;
    }
    const overdueStages = frozen ? [] : state.projectStages.filter(s=>s.project_id===p.id && !s.done && s.due_date && daysUntil(s.due_date)<0);
    if(overdueStages.length && !isDone){
      statusChips += `<span class="status-chip overdue">⚠ этап просрочен (${overdueStages.length})</span>`;
    }

    const showFinance = studioPrefs.projectMoney && (!session || session.isAdmin);

    const statusPrefix = frozen ? '❄ ' : '';

    return `<div data-key-activate tabindex="0" role="button" class="proj-row" onclick="openProjectSheet('${p.id}')">
      <div>
        <div class="proj-name" title="${escapeHtml(p.name)}">${statusPrefix}${escapeHtml(p.name)}</div>
        <div class="proj-meta">${metaParts.join(' · ')}</div>
        ${statusChips}
      </div>
      ${showFinance ? `<div class="proj-right">
        <div class="proj-sum">Получено ${fmtMoney(payment.received)}</div>
        <div class="proj-rest ${payment.remaining>0?'has-balance':''}">Осталось получить ${fmtMoney(payment.remaining)}</div>
      </div>` : ''}
    </div>`;
}

