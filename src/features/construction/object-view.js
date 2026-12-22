// ============================================================
// OBJECT DETAIL VIEW (separate screen)
// ============================================================
let currentObjectId = null;
let constructionReturnScrollY = 0;
let activeObjTab = 'materials';

function openObjectView(id){
  if(!canAccessConstructionProject(id)){showToast('Нет доступа к этому объекту');return;}
  const activeView=document.querySelector('.view.active');
  if(activeView?.id==='view-construction') constructionReturnScrollY=window.scrollY||0;
  currentObjectId = id;
  activeObjTab = studioPrefs.objectTab;
  const p = state.projects.find(x=>x.id===id);
  if(!p) return;

  document.getElementById('objTitle').textContent = p.name;
  renderObjectSummary(p);

  // Always show and render tabs regardless of admin/non-admin
  const tabsEl = document.getElementById('objTabs');
  if(tabsEl) tabsEl.style.display = '';
  renderObjTabs();
  renderObjTabContent();

  // Navigate to object view
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('view-object').classList.add('active');
  document.querySelector('.nav-btn[data-view="view-construction"]')?.classList.add('active');
  const fab = document.getElementById('addProjectFab');
  if(fab) fab.style.display = 'none';
  window.scrollTo(0,0);
}

function renderObjectSummary(p){
  const showFinance = !!session?.isAdmin;
  const el = document.getElementById('objSummary');
  const pdfBtn = document.getElementById('objPdfBtn');
  const filesBtn = document.getElementById('objFilesBtn');
  const editBtn = document.getElementById('objEditBtn');

  if(pdfBtn){ pdfBtn.style.display = showFinance&&state.financialDataReady!==false ? '' : 'none'; pdfBtn.onclick = ()=>exportConstrPdf(p.id); }
  if(filesBtn){
    filesBtn.hidden=!isOwner()||!canAccessConstructionProject(p.id);
    filesBtn.onclick=()=>{
      if(currentObjectId!==p.id||!isOwner()||!canAccessConstructionProject(p.id)||!filesBtn.closest('#view-object')?.classList.contains('active'))return;
      if(activeObjTab!=='photos')switchObjTab('photos');
      const download=document.querySelector('#objTabContent [data-object-files-download]');
      if(!download)return;
      download.closest('[data-object-files]').scrollIntoView({block:'center',behavior:'instant'});
      download.focus({preventScroll:true});
      download.click();
    };
  }
  if(editBtn){ editBtn.style.display = ''; editBtn.onclick = ()=>openProjectSheet(p.id); }

  if(!showFinance){
    el.innerHTML = '';
    window.ARHITTEKEstimate?.mount(p);
    return;
  }

  if(state.financialDataReady===false||state.financialDataError){el.innerHTML='<div class="note">Финансовые данные не подтверждены. Обновите приложение.</div>';return;}
  const fin=getConstructionFinancials(p);
  const editableTerms=isOwner()&&!!state.financialJournal?.workspace?.construction_fee_agreements;
  const editTerms=editableTerms?
    '<button type="button" class="btn btn-secondary" style="display:block;width:auto;margin-inline-start:auto;padding:6px 12px;font-size:12px;" data-edit-site-fee-terms>Условия гонорара</button>':'';

  el.innerHTML = `
    <div class="fee-card">${constructionSummaryHtml(fin)}${editTerms}</div>
    ${isOwner()?'<section id="estimateControl" aria-label="Контроль сметы"></section>':''}
    ${constructionFeeActionsHtml(p,fin)}
    <div id="objIncomeHistoryBlock"></div>
  `;
  const termsButton=el.querySelector('[data-edit-site-fee-terms]');
  if(termsButton)termsButton.onclick=()=>ARHITTEKJournal.editSiteFeeTerms(p.id);
  const feeButton=el.querySelector('[data-record-site-fee]');
  if(feeButton)feeButton.onclick=()=>ARHITTEKJournal.receiveSiteFee(p.id);
  el.querySelectorAll('[data-site-fee-plan]').forEach(button=>{
    button.onclick=()=>ARHITTEKFinanceWorkspace.paySiteFeePlan(p.id,button.dataset.siteFeePlan).catch(error=>showToast(error.message));
  });
  renderObjectIncomeHistory(p.id);
  window.ARHITTEKEstimate?.mount(p);
}

function constructionFeeActionsHtml(project,fin){
  const journal=state.financialJournal,fees=journal?.active&&journal.workspace?.construction_fees_received;
  const confirmed=fees&&typeof fees==='object',held=Number(journal?.balances?.['project:'+project.id]||0);
  const pending=window.ARHITTEKJournal?.pendingSiteFee?.(project.id);
  const supportsDirect=!!journal?.workspace?.construction_fee_sources,directOnly=fin.feeMode==='percent';
  const disabled=!confirmed||(!pending&&!supportsDirect&&(directOnly||held<=0))||!!state.financialDataError;
  const plans=directOnly?[]:(journal?.workspace?.items||[]).filter(item=>item.project_id===project.id&&item.direction==='release'&&Number(item.remaining)>0);
  const planned=plans.map(item=>'<button type="button" class="btn btn-secondary" data-site-fee-plan="'+escapeHtml(item.key)+'" '+(disabled||pending||held<=0?'disabled':'')+'>Подтвердить по плану «'+escapeHtml(item.label)+'» · '+fmtMoney(item.remaining)+'</button>').join('');
  return planned+'<button type="button" class="btn btn-primary" data-record-site-fee '+(disabled?'disabled':'')+'>'+(pending?'Проверить запись гонорара':plans.length?'Записать гонорар вне плана':'Записать полученный гонорар')+'</button>';
}

// История поступлений от заказчика по объекту стройки — когда и сколько пришло
function renderObjectIncomeHistory(projectId){
  const container = document.getElementById('objIncomeHistoryBlock');
  if(!container) return;
  const incomeTypes = ['advance','final_payment','materials_budget','construction_budget','income'];
  const entries = (state.ledger||[])
    .filter(l=>l.project_id===projectId && !l.deleted_at && incomeTypes.includes(l.type)&&(!l.entry_date||l.entry_date<=financeToday()))
    .sort((a,b)=> new Date(b.entry_date) - new Date(a.entry_date) || new Date(b.created_at) - new Date(a.created_at));

  const addBtn = `<button class="btn btn-secondary" style="width:auto;padding:6px 14px;font-size:12px;" onclick="openPaymentSheet('${projectId}')">Записать платёж</button>`;

  const rows = entries.length
    ? entries.map(e=>{
        const emp = e.received_by ? findEmployee(e.received_by) : null;
        return `<div class="list-item">
          <div>
            <div class="li-name" style="color:var(--green);">+ ${fmtMoney(e.amount)}</div>
            <div class="li-meta">${fmtDate(e.entry_date)}${emp?' · принял: '+escapeHtml(emp.name):''}${e.description?' · '+escapeHtml(e.description):''}</div>
          </div>
          <div class="li-actions">
            <button class="icon-btn danger" title="Отменить приход" onclick="cancelPayment('${e.id}')">↩</button>
          </div>
        </div>`;
      }).join('')
    : '<div class="empty-state">Поступлений пока нет</div>';

  container.innerHTML = '<div style="margin:10px 0">'+addBtn+'</div>'+
    (entries.length?'<details><summary>История поступлений</summary>'+rows+'</details>':'');
}

// Строка накладной (с категорией) для плоского списка материалов/работ
function makeInvoiceRow(inv){
  const typeCls = inv.item_type==='Работа'?'work':inv.item_type==='Доставка'?'del':'mat';
  const payment=session?.isAdmin&&!inv.paid_by_client?window.ARHITTEKCash?.invoicePaymentState(state,inv):null;
  const paymentLabel=payment?.paid>0?(payment.remaining===0?'Оплачено':'Оплачено частично'):'';
  return `<div data-key-activate tabindex="0" role="button" class="inv-row" onclick="openInvoiceSheet('${inv.id}')" style="cursor:pointer;" title="Открыть накладную">
      <div style="min-width:0;">
        <div class="inv-num">${escapeHtml(inv.number||inv.description||'—')}</div>
        ${inv.description && inv.number && inv.description!==inv.number ? `<div class="inv-desc">${escapeHtml(inv.description)}</div>` : ''}
        <span class="inv-type-badge inv-type-${typeCls}">${escapeHtml(inv.item_type)}</span>
        ${window.ARHITTEKEstimate?.badge(inv)||''}
        ${inv.category ? `<span class="inv-type-badge" style="background:rgba(22,35,58,0.08);color:var(--text-dim);">${escapeHtml(inv.category)}</span>` : ''}
        ${inv.paid_by_client ? `<span class="inv-type-badge" style="background:rgba(232,163,61,0.15);color:var(--gold);" title="Заказчик оплатил напрямую, минуя компанию">🤝 Оплачено заказчиком</span>` : ''}
        ${paymentLabel?`<span class="inv-type-badge" style="color:var(--green);">${paymentLabel}</span>`:''}
      </div>
      <div class="inv-right">
        <div class="inv-amount ${typeCls}">${fmtMoney(inv.amount)}</div>
        ${inv.invoice_date ? `<div class="inv-date">${fmtDate(inv.invoice_date)}</div>` : ''}
        ${inv.photo_url ? `<span style="font-size:14px;" title="Есть фото">📎</span>` : ''}
      </div>
    </div>`;
}

// Поиск по накладной: номер / цена / дата / описание
function invoiceMatchesQuery(inv, q){
  if(!q) return true;
  q = q.trim().toLowerCase();
  if(!q) return true;
  const num  = (inv.number||'').toLowerCase();
  const desc = (inv.description||'').toLowerCase();
  const amt  = String(inv.amount||'').toLowerCase();
  const dISO = (inv.invoice_date||'').toLowerCase();
  const dRu  = inv.invoice_date ? fmtDate(inv.invoice_date).toLowerCase() : '';
  return num.indexOf(q)!==-1 || desc.indexOf(q)!==-1 || amt.indexOf(q)!==-1 || dISO.indexOf(q)!==-1 || dRu.indexOf(q)!==-1;
}

let objSearch = {materials:'', works:''};

// Рендер плоского списка накладных с учётом поиска и сортировки по дате (новые сверху)
function renderObjInvoiceList(kind){
  const listEl = document.getElementById('objInvList');
  if(!listEl) return;
  const projInvoices = state.invoices.filter(inv=>inv.project_id===currentObjectId&&!inv.deleted_at);
  let base = kind==='works'
    ? projInvoices.filter(i=>i.item_type==='Работа')
    : projInvoices.filter(i=>i.item_type!=='Работа');
  const q = objSearch[kind] || '';
  const filtered = base.filter(inv=>invoiceMatchesQuery(inv, q));
  // сортировка по дате, самая новая запись сверху
  filtered.sort((a,b)=>(b.invoice_date||'').localeCompare(a.invoice_date||'') || String(b.created_at||'').localeCompare(String(a.created_at||'')));
  if(!filtered.length){
    listEl.innerHTML = `<div class="empty-state">${q ? 'Ничего не найдено' : 'Записей нет'}</div>`;
    return;
  }
  const total = filtered.reduce((s,i)=>s+Number(i.amount||0),0);
  listEl.innerHTML =
    `<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 2px 8px;font-size:11px;color:var(--text-dim);">
       <span>${filtered.length} ${q?'найдено':'записей'}</span>
       <span style="font-weight:700;color:var(--text);">Итого: ${fmtMoney(total)}</span>
     </div>` +
    filtered.map(makeInvoiceRow).join('');
}

function onObjSearchInput(kind, val){
  objSearch[kind] = val;
  renderObjInvoiceList(kind);
}

function renderObjTabs(){
  const el = document.getElementById('objTabs');
  const tabs = [
    {id:'materials', label:'📦 Материалы'},
    {id:'works', label:'🔨 Работы'},
    {id:'add', label:'+ Добавить'},
    {id:'photos', label:'📷 Фото'},
    {id:'audit', label:'🔍 Сверка'},
  ];
  el.innerHTML = tabs.map(t=>{
    return `<button type="button" aria-pressed="${activeObjTab===t.id}" class="filter-chip ${activeObjTab===t.id?'active':''}" onclick="switchObjTab('${t.id}')">${t.label}</button>`;
  }).join('');
}

function switchObjTab(tab){
  activeObjTab = tab;
  renderObjTabs();
  renderObjTabContent();
}

function buildInvoiceGroupsHtml(invoices){
  if(!invoices.length) return '<div class="empty-state">Записей нет</div>';
  const catGroups = {};
  invoices.forEach(inv=>{
    const cat = inv.category || 'Прочее';
    if(!catGroups[cat]) catGroups[cat] = [];
    catGroups[cat].push(inv);
  });
  return Object.entries(catGroups)
    .sort((a,b)=>b[1].reduce((s,x)=>s+Number(x.amount),0)-a[1].reduce((s,x)=>s+Number(x.amount),0))
    .map(([catName, items])=>{
      const catTotal = items.reduce((s,i)=>s+Number(i.amount),0);
      const sorted = [...items].sort((a,b)=>(b.invoice_date||'').localeCompare(a.invoice_date||''));
      const makeRow = inv => `<div data-key-activate tabindex="0" role="button" class="inv-row" onclick="openInvoiceSheet('${inv.id}')" style="cursor:pointer;" title="Открыть накладную">
          <div>
            <div class="inv-num">${escapeHtml(inv.number||inv.description||'—')}</div>
            ${inv.description && inv.number && inv.description!==inv.number ? `<div class="inv-desc">${escapeHtml(inv.description)}</div>` : ''}
            <span class="inv-type-badge inv-type-${inv.item_type==='Работа'?'work':inv.item_type==='Доставка'?'del':'mat'}">${escapeHtml(inv.item_type)}</span>
          </div>
          <div class="inv-right">
            <div class="inv-amount ${inv.item_type==='Работа'?'work':inv.item_type==='Доставка'?'del':'mat'}">${fmtMoney(inv.amount)}</div>
            ${inv.invoice_date ? `<div class="inv-date">${fmtDate(inv.invoice_date)}</div>` : ''}
            ${inv.photo_url ? `<span style="font-size:14px;" title="Есть фото">📎</span>` : ''}
          </div>
        </div>`;
      const top5Html = sorted.slice(0,5).map(makeRow).join('');
      const restHtml = sorted.length > 5 ? sorted.slice(5).map(makeRow).join('') : '';
      const uid = 'cat_' + Math.random().toString(36).slice(2,8);
      const hasMore = sorted.length > 5;
      const moreCount = sorted.length - 5;
      return `<div class="inv-cat-group">
        <div class="inv-cat-head" style="cursor:pointer;" onclick="(function(h){
          const rest=document.getElementById('${uid}');
          const btn=document.getElementById('${uid}_btn');
          const tog=h.querySelector('.cat-toggle');
          if(!rest)return;
          const open=rest.style.display!=='none';
          rest.style.display=open?'none':'block';
          tog.textContent=open?'▶':'▼';
          if(btn)btn.style.display=open?'flex':'none';
        })(this)">
          <div class="inv-cat-name">${escapeHtml(catName)}</div>
          <div style="display:flex;align-items:center;gap:6px">
            <div class="inv-cat-total">${fmtMoney(catTotal)}</div>
            ${hasMore?`<span style="font-size:10px;color:var(--text-muted)">${sorted.length} шт.</span>`:''}
            <span class="cat-toggle" style="font-size:10px;color:var(--text-muted)">▼</span>
          </div>
        </div>
        ${hasMore?`<div id="${uid}" style="display:block;">${restHtml}</div>
        <div id="${uid}_btn" onclick="(function(btn){
          const rest=document.getElementById('${uid}');
          const tog=btn.parentElement.querySelector('.cat-toggle');
          rest.style.display='none';
          tog.textContent='▶';
          btn.style.display='none';
        })(this)" style="display:flex;align-items:center;justify-content:center;gap:4px;padding:6px 0;color:var(--text-muted);font-size:11px;cursor:pointer;border-top:1px solid var(--line)">▲ Свернуть</div>`:''}
        <div style="border-top:${hasMore?'1px solid var(--line)':''}">${top5Html}</div>
      </div>`;
    }).join('');
}
function syncConstructionInvoicePaymentDate(){
  const payment = document.getElementById('inv-payment-date-obj');
  if(!payment) return;
  const invoice = document.getElementById('inv-date-obj');
  const journal = state.financialJournal;
  const activation = new Date(journal?.activated_at || NaN);
  const start = (Number.isFinite(activation.getTime()) ? window.ARHITTEKCash?.day(activation) : null)
    || journal?.workspace?.start_date || '';
  const direct = document.getElementById('inv-paid-client-obj').checked;
  const budget = document.getElementById('inv-budget-expense-obj').checked;
  document.getElementById('inv-budget-expense-wrap-obj').hidden = direct;
  document.getElementById('inv-payment-date-wrap-obj').hidden = direct || !budget;
  payment.disabled = direct || !budget;
  payment.required = !payment.disabled;
  payment.min = start;
  payment.max = financeToday();
  const beforeStart = start && invoice.value && invoice.value < start;
  if(payment.dataset.manual !== '1'){
    payment.value = !beforeStart && invoice.value <= payment.max ? invoice.value : '';
  }
  document.getElementById('inv-payment-date-note-obj').textContent = beforeStart
    ? 'Дата накладной сохранится. Для списания укажите фактическую дату оплаты начиная с '+fmtDate(start)+'. Накладную можно сохранить без списания.'
    : 'В журнал попадёт дата фактической оплаты. Дата накладной сохраняется отдельно.';
  return {value:payment.value,start};
}

function bindObjectFileArchive(controls,projectId){
  const actor={employeeId:session.employeeId,token:session.token,isAdmin:session.isAdmin};
  const download=controls.querySelector('[data-object-files-download]');
  const share=controls.querySelector('[data-object-files-share]');
  const status=controls.querySelector('[data-object-files-status]');
  const shareFallback='Скачайте архив и прикрепите его к сообщению.';
  const isCurrent=()=>controls.isConnected&&controls.closest('#view-object')?.classList.contains('active')&&
    currentObjectId===projectId&&activeObjTab==='photos'&&isOwner()&&canAccessConstructionProject(projectId,actor);
  const fileVersion=()=>JSON.stringify([state.invoices,state.photos].map(rows=>(rows||[])
    .filter(row=>row.project_id===projectId&&!row.deleted_at&&row.photo_url)
    .map(row=>[row.id,row.photo_url]).sort()));
  let archive=null,archiveVersion='',busy=false;

  async function exportFiles(sharing){
    if(busy||!isCurrent())return;
    const api=window.ARHITTEKConstructionAttachments;
    if(!api){status.textContent='Не удалось открыть скачивание файлов. Обновите приложение.';return;}
    const version=fileVersion();
    if(archiveVersion!==version)archive=null;
    busy=download.disabled=share.disabled=true;
    try{
      if(!archive){
        status.textContent='Собираем ZIP-архив…';
        try{
          const file=await api.prepareArchive(projectId);
          if(!isCurrent())return;
          if(fileVersion()!==version){status.textContent='Список файлов обновился. Нажмите кнопку ещё раз.';return;}
          archive=file;
          archiveVersion=version;
        }catch(error){
          if(isCurrent())status.textContent=error.message||'Не удалось собрать архив. Попробуйте ещё раз.';
          return;
        }
        if(sharing){status.textContent='Архив готов. Нажмите «Поделиться файлами» ещё раз.';return;}
      }
      if(sharing){
        const shared=await api.shareArchive(projectId,archive);
        if(isCurrent())status.textContent=shared?'Архив передан на отправку.':
          'Браузер не поддерживает отправку ZIP. '+shareFallback;
      }else{
        api.downloadArchive(projectId,archive);
        status.textContent='Скачивание ZIP-архива началось.';
      }
    }catch(error){
      if(isCurrent())status.textContent=error.name==='AbortError'?'Отправка отменена.':sharing?
        'Не удалось открыть меню отправки. '+shareFallback:'Не удалось скачать архив. Попробуйте ещё раз.';
    }finally{
      busy=download.disabled=share.disabled=false;
      if(!isCurrent())archive=null;
    }
  }
  download.onclick=()=>exportFiles(false);
  share.onclick=()=>exportFiles(true);
}

function renderObjTabContent(){
  const el = document.getElementById('objTabContent');
  const projInvoices = state.invoices.filter(inv=>inv.project_id===currentObjectId&&!inv.deleted_at);

  if(activeObjTab === 'materials'){
    objSearch.materials = '';
    el.innerHTML = `
      <div class="field" style="margin:4px 0 8px;">
        <input type="text" id="objSearchInput" placeholder="Материал, номер, цена или дата" oninput="onObjSearchInput('materials', this.value)">
      </div>
      <div class="card" style="margin-top:4px;"><div id="objInvList"></div></div>`;
    renderObjInvoiceList('materials');
  }
  else if(activeObjTab === 'works'){
    objSearch.works = '';
    el.innerHTML = `
      <div class="field" style="margin:4px 0 8px;">
        <input type="text" id="objSearchInput" placeholder="Работа, номер, цена или дата" oninput="onObjSearchInput('works', this.value)">
      </div>
      <div class="card" style="margin-top:4px;"><div id="objInvList"></div></div>`;
    renderObjInvoiceList('works');
  }
  else if(activeObjTab === 'add'){
    const categories = [...new Set(projInvoices.map(i=>i.category).filter(Boolean))];
    el.innerHTML = `<div class="card" style="margin-top:4px;">
      <div class="add-invoice-form">
        <div data-invoice-progress role="status"></div>
        <label for="inv-num-obj">Номер накладной</label>
        <input type="text" id="inv-num-obj" placeholder="например: БИ 14.04.26">
        <label for="inv-date-obj">Дата накладной</label>
        <input type="date" id="inv-date-obj" value="${financeToday()}">
        <label for="inv-cat-obj">Категория</label>
        <select id="inv-cat-obj" onchange="(function(s){var c=document.getElementById('inv-cat-obj-custom');c.style.display=s.value==='__other__'?'block':'none';})(this)">
          <option value="">— выберите —</option>
          ${categories.map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
          <option value="__other__">Другое…</option>
        </select>
        <input type="text" id="inv-cat-obj-custom" placeholder="Введите категорию вручную" style="display:none;margin-top:6px">
        <label for="inv-desc-obj">Описание</label>
        <textarea rows="3" id="inv-desc-obj" placeholder="что куплено / какая работа"></textarea>
        <label for="inv-type-obj">Тип записи</label>
        <select id="inv-type-obj">
          <option value="Материал">Материал</option>
          <option value="Работа">Работа</option>
          <option value="Доставка">Доставка</option>
          <option value="Инструмент">Инструмент</option>
          <option value="Расходник">Расходник</option>
        </select>
        <label for="inv-amount-obj">Сумма, ₽</label>
        <input type="number" id="inv-amount-obj" min="0.01" step="0.01" placeholder="0">
        <div id="ecNewInvoice"></div>
        <div style="display:flex;align-items:center;gap:8px;margin:6px 0;">
          <input type="checkbox" role="switch" id="inv-paid-client-obj">
          <label style="margin:0;" for="inv-paid-client-obj">🤝 Оплачено заказчиком напрямую (минуя компанию)</label>
        </div>
        ${session?.isAdmin?`<div id="inv-budget-expense-wrap-obj">
          <div style="display:flex;align-items:center;gap:8px;margin:6px 0;">
            <input type="checkbox" role="switch" id="inv-budget-expense-obj" checked>
            <label style="margin:0;" for="inv-budget-expense-obj">Учесть как расход из бюджета объекта</label>
          </div>
          <div id="inv-payment-date-wrap-obj">
            <label for="inv-payment-date-obj">Фактическая дата оплаты</label>
            <input type="date" id="inv-payment-date-obj" aria-describedby="inv-payment-date-note-obj">
            <p class="note" id="inv-payment-date-note-obj"></p>
          </div>
        </div>`:''}
        <label for="inv-photo-obj">Документы и фотографии (необязательно)</label>
        <label for="inv-photo-obj" class="photo-upload-label" style="display:block;text-align:center;padding:24px;margin-bottom:8px;border:1px dashed var(--blue);border-radius:8px;" ondragover="event.preventDefault();event.stopPropagation();this.style.background='rgba(40,88,161,.12)'" ondragleave="this.style.background=''" ondrop="this.style.background='';invoiceDocumentDrop(event,'inv-photo-obj')">Перетащите документ сюда или нажмите для выбора<br>PDF, JPG, JPEG, PNG · до 25 МБ</label>
        <div style="display:flex; gap:8px; margin-bottom:6px;">
          <label class="photo-upload-label" tabindex="0" role="button" data-key-activate style="flex:1; margin:0;" for="inv-photo-obj">📁 Выбрать файл</label>
          <label class="photo-upload-label" tabindex="0" role="button" data-key-activate style="flex:1; margin:0;" for="inv-camera-obj">📷 Сделать фото</label>
        </div>
        <input type="file" id="inv-photo-obj" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" style="display:none;" onchange="onInvoicePhotoPicked(this,'inv-photo-status-obj')">
        <input type="file" id="inv-camera-obj" accept="image/*" capture="environment" style="display:none;" onchange="handleInvoicePhotoCapture(this,'inv-photo-obj')">
        <div id="inv-photo-status-obj" style="font-size:11px; color:var(--text-dim); margin-bottom:8px;"></div>
        <div class="invoice-scan-note" role="status"></div>
        <div class="invoice-entry-actions">
          <button type="button" class="btn btn-secondary" data-invoice-cancel onclick="ARHITTEKConstructionOperations.cancelInvoice(this)">Отмена</button>
          <button type="button" class="btn btn-primary" onclick="addInvoiceFromView()">Добавить запись</button>
        </div>
      </div>
    </div>`;
    window.ARHITTEKEstimate?.field();
    const payment = document.getElementById('inv-payment-date-obj');
    if(payment){
      for(const field of ['inv-paid-client-obj','inv-budget-expense-obj']){
        document.getElementById(field).addEventListener('change',syncConstructionInvoicePaymentDate);
      }
      const invoice = document.getElementById('inv-date-obj');
      invoice.addEventListener('input',syncConstructionInvoicePaymentDate);
      invoice.addEventListener('change',syncConstructionInvoicePaymentDate);
      const markManual = ()=>{payment.dataset.manual='1';};
      payment.addEventListener('input',markManual);
      payment.addEventListener('change',markManual);
      syncConstructionInvoicePaymentDate();
    }
    window.InvoiceEntry?.mount(el.querySelector('.add-invoice-form'),currentObjectId);
  }
  else if(activeObjTab === 'photos'){
    const photoMap=new Map();
    state.photos.filter(ph=>ph.project_id===currentObjectId&&!ph.deleted_at&&ph.photo_url).forEach(ph=>photoMap.set(ph.photo_url,{...ph,sourceLabel:'Фото объекта'}));
    projInvoices.filter(inv=>!inv.deleted_at&&inv.photo_url).forEach(inv=>photoMap.set(inv.photo_url,{photo_url:inv.photo_url,amount:inv.amount,invoice_id:inv.id,sourceLabel:inv.description||inv.number||'Накладная'}));
    const photos=[...photoMap.values()];
    el.innerHTML = `<div class="card" style="margin-top:4px;">
      ${isOwner()?`<div data-object-files>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary" data-object-files-download>Скачать файлы</button>
          <button type="button" class="btn btn-secondary" data-object-files-share>Поделиться файлами</button>
        </div>
        <div class="note" role="status" data-object-files-status></div>
      </div>`:''}
      <div class="photo-grid">
        ${photos.length ? photos.map(ph=>`
          <div class="photo-thumb">
            ${isInvoicePdf(ph.photo_url)?'<div style="padding:16px;text-align:center">📄 PDF</div>':`<img src="${escapeHtml(ph.photo_url)}" alt="" loading="lazy">`}
            ${ph.amount ? `<div class="photo-amt">${fmtMoney(ph.amount)}</div>` : ''}
            ${ph.invoice_id?`<button type="button" class="btn btn-secondary" style="padding:6px;font-size:11px" data-photo-invoice="${escapeHtml(ph.invoice_id)}">${escapeHtml(ph.sourceLabel)}</button>`:''}
          </div>`).join('') : '<div class="empty-state" style="grid-column:1/-1; padding:14px;">Фото пока нет</div>'}
      </div>
    </div>`;
    const archiveControls=el.querySelector('[data-object-files]');
    if(archiveControls)bindObjectFileArchive(archiveControls,currentObjectId);
    el.querySelectorAll('[data-photo-invoice]').forEach(button=>button.addEventListener('click',()=>openInvoiceSheet(button.dataset.photoInvoice)));
  }
  else if(activeObjTab === 'audit'){
    el.innerHTML = buildObjectAuditHtml(currentObjectId);
  }
}

