/* Customer-only construction portal. No employee client, database key, or table fallback. */
(function (root) {
  'use strict';
  const MAX_MONEY = 1000000000000; // Integer kopeks; calculations remain within safe integers.
  const MAX_ROWS = 10000, MAX_DOCUMENT_BYTES = 25 * 1024 * 1024, MAX_JSON_BYTES = 5 * 1024 * 1024;
  const LARGE_THUMBNAIL_BYTES = 8 * 1024 * 1024, THUMBNAIL_SIZE = 144, THUMBNAIL_CONCURRENCY = 2;
  const MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
  const FILE_EXTENSIONS = {'application/pdf':['pdf'],'image/jpeg':['jpg','jpeg'],'image/png':['png'],'image/webp':['webp']};
  const STATES = new Set(['planned', 'in_progress', 'completed', 'accepted']);
  const STATUS_LABELS = {planned:'Запланировано',in_progress:'В работе',completed:'Выполнено',reported:'Завершение уточняется',accepted:'Принято'};
  const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
  const SCOPE_PATTERN = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const SNAPSHOT_ACCEPT = 'application/json; profile=invoice-entry-date';
  function invalid() { throw new Error('Invalid client portal response'); }
  function object(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    const own = Object.keys(value);
    if (own.length !== keys.length || own.some(key => !keys.includes(key))) invalid();
    return value;
  }
  function text(value, max = 250, empty = false) {
    if (typeof value !== 'string' || (!empty && !value.trim()) || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) invalid();
    return value;
  }
  function id(value) { if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) invalid(); return value; }
  function money(value, signed = false) {
    if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_MONEY || (!signed && value < 0)) invalid();
    return value;
  }
  function add(a, b) { const result = a + b; if (!Number.isSafeInteger(result) || Math.abs(result) > MAX_MONEY) invalid(); return result; }
  function date(value, nullable = true) {
    if (value === null && nullable) return value;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid();
    const parsed = new Date(value + 'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== value) invalid();
    return value;
  }
  function instant(value, nullable = false) {
    if (value === null && nullable) return value;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) invalid();
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) invalid();
    date(value.slice(0,10), false);
    return parsed;
  }
  function collection(value) { if (!Array.isArray(value) || value.length > MAX_ROWS) invalid(); return value; }
  function unique(rows) { const set = new Set(); for (const row of rows) { if (set.has(row.id)) invalid(); set.add(row.id); } return set; }
  function scope(row, expected) { if (id(row.scope_ref) !== expected) invalid(); }
  function exactFee(amount,rateBps = 1500) { if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10000) invalid(); return Number((BigInt(amount) * BigInt(rateBps) + 5000n) / 10000n); }
  function feeExcess(a) {
    if (a.fee_agreed_kopeks === null || a.fee_paid_kopeks === null) return null;
    return Math.max(0, a.fee_paid_kopeks - a.fee_agreed_kopeks);
  }
  function quantityAmount(quantity,unitPrice) {
    const [whole,fraction = ''] = quantity.split('.'), denominator = 10n ** BigInt(fraction.length);
    return Number((BigInt(whole + fraction) * BigInt(unitPrice) + denominator / 2n) / denominator);
  }
  function validatePricing(p) {
    object(p,['terms_confirmed','fee_basis','fee_rate_bps','fee_mode','cost_facts_complete','confirmed_cost_base_kopeks','fee_total_kopeks','chargeable_cost_total_kopeks']);
    if (typeof p.terms_confirmed !== 'boolean' || typeof p.cost_facts_complete !== 'boolean' || (!Number.isSafeInteger(p.fee_rate_bps) || p.fee_rate_bps < 0 || p.fee_rate_bps > 10000) || p.fee_basis !== 'actual_cost_markup' || p.fee_mode !== 'on_top') invalid();
    if (p.cost_facts_complete) money(p.confirmed_cost_base_kopeks);
    else if (p.confirmed_cost_base_kopeks !== null) invalid();
    if (!p.terms_confirmed || !p.cost_facts_complete) {
      if (p.fee_total_kopeks !== null || p.chargeable_cost_total_kopeks !== null) invalid();
      return;
    }
    const fee = exactFee(p.confirmed_cost_base_kopeks,p.fee_rate_bps);
    if (money(p.fee_total_kopeks) !== fee || money(p.chargeable_cost_total_kopeks) !== add(p.confirmed_cost_base_kopeks,fee)) invalid();
  }
  function validateSnapshot(s, now = Date.now()) {
    const keys = ['schema_version','scope','complete','generated_at','access_expires_at','project','pricing','cash','stages','work_items','invoices','other_costs','receipts','refunds','row_counts'];
    if (s && Object.hasOwn(s,'accounting')) keys.push('accounting');
    object(s,keys);
    if (s.schema_version !== 2 || s.scope !== 'construction_client_readonly' || s.complete !== true) invalid();
    const generated = instant(s.generated_at), expires = instant(s.access_expires_at,true);
    if (generated > now + 120000 || generated < now - 300000) {
      throw Object.assign(new Error('Invalid client portal response'),{clockMismatch:true});
    }
    if (expires !== null && expires <= now) invalid();
    const asOf = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(generated));
    function actualDate(value) { date(value,false); if (value > asOf) invalid(); }
    function actualInstant(value) { const timestamp = instant(value,true); if (timestamp !== null && timestamp > generated) invalid(); }
    object(s.project,['reference','name','address','status']);
    const project = id(s.project.reference);
    text(s.project.name,250); text(s.project.address,500,true); text(s.project.status,100);
    validatePricing(s.pricing);
    if (Object.hasOwn(s,'accounting')) {
      const accountingKeys = ['received_kopeks','spent_kopeks','remaining_kopeks','fee_from_budget_kopeks','fee_paid_kopeks','fee_agreed_kopeks','fee_remaining_kopeks'];
      const a = object(s.accounting,accountingKeys);
      for (const key of accountingKeys) if (a[key] !== null) money(a[key],key === 'remaining_kopeks');
      // These totals share one journal cut. Opening entries, corrections and
      // refunds are movements already; never deduct the separate cash rows again.
      const {received_kopeks:received,spent_kopeks:spent,remaining_kopeks:remaining} = a;
      if (received === null || spent === null || remaining === null) {
        if (received !== null || spent !== null || remaining !== null) invalid();
      } else if (add(received,-spent) !== remaining) invalid();
      const remainingFee = a.fee_agreed_kopeks === null || a.fee_paid_kopeks === null ? null : Math.max(0,a.fee_agreed_kopeks - a.fee_paid_kopeks);
      if (a.fee_remaining_kopeks !== remainingFee) invalid();
    }
    object(s.cash,['classification_ok','received_kopeks','direct_paid_kopeks','company_spent_kopeks','fee_allocated_kopeks','refunded_kopeks','held_kopeks','accountable_outstanding_kopeks']);
    if (typeof s.cash.classification_ok !== 'boolean') invalid();
    for (const key of ['received_kopeks','direct_paid_kopeks','fee_allocated_kopeks','refunded_kopeks']) money(s.cash[key]);
    if (s.cash.classification_ok) {
      money(s.cash.company_spent_kopeks); money(s.cash.held_kopeks,true); money(s.cash.accountable_outstanding_kopeks);
      add(s.cash.held_kopeks,-s.cash.accountable_outstanding_kopeks);
      if (s.cash.held_kopeks !== add(add(add(s.cash.received_kopeks,-s.cash.company_spent_kopeks),-s.cash.fee_allocated_kopeks),-s.cash.refunded_kopeks)) invalid();
      if (s.pricing.terms_confirmed && s.pricing.fee_total_kopeks !== null && s.cash.fee_allocated_kopeks > s.pricing.fee_total_kopeks) invalid();
    } else if (s.cash.company_spent_kopeks !== null || s.cash.held_kopeks !== null || s.cash.accountable_outstanding_kopeks !== null) invalid();
    collection(s.stages); collection(s.work_items); collection(s.invoices); collection(s.other_costs); collection(s.receipts); collection(s.refunds);
    const stageIds = unique(s.stages); unique(s.work_items); unique(s.invoices); unique(s.other_costs); unique(s.receipts); unique(s.refunds);
    for (const st of s.stages) {
      object(st,['id','scope_ref','name','status','due_date','completed_at']);
      id(st.id); scope(st,project); text(st.name,250);
      if ((!STATES.has(st.status) && st.status !== 'reported') || st.status === 'accepted') invalid();
      date(st.due_date); actualInstant(st.completed_at);
      if ((st.status === 'completed') !== (st.completed_at !== null)) invalid();
    }
    for (const w of s.work_items) {
      object(w,['id','scope_ref','stage_id','name','zone','quantity','unit','unit_price_kopeks','amount_kopeks','status','planned_date','completed_at','inspected_at','accepted_at']);
      id(w.id); scope(w,project);
      if (w.stage_id !== null && !stageIds.has(id(w.stage_id))) invalid();
      text(w.name,250); text(w.zone,150,true); text(w.unit,30);
      if (typeof w.quantity !== 'string' || !/^\d{1,9}(\.\d{1,4})?$/.test(w.quantity)) invalid();
      money(w.unit_price_kopeks); money(w.amount_kopeks);
      if (w.amount_kopeks !== quantityAmount(w.quantity,w.unit_price_kopeks)) invalid();
      if (!STATES.has(w.status)) invalid();
      date(w.planned_date); actualInstant(w.completed_at); actualInstant(w.inspected_at); actualInstant(w.accepted_at);
      if (['completed','accepted'].includes(w.status) !== (w.completed_at !== null) || (w.status === 'accepted') !== (w.accepted_at !== null)) invalid();
      if (w.inspected_at && !w.completed_at) invalid();
      if (w.completed_at && w.inspected_at && Date.parse(w.inspected_at) < Date.parse(w.completed_at)) invalid();
      if (w.completed_at && w.accepted_at && Date.parse(w.accepted_at) < Date.parse(w.completed_at)) invalid();
    }
    let invoiceCompanyPaid = 0, invoiceDirectPaid = 0, documentCount = 0, costBase = 0;
    const docIds = new Set();
    const invoiceKeys = ['id','scope_ref','number','date','kind','title','amount_kopeks','credit_kopeks','net_amount_kopeks','company_paid_kopeks','direct_paid_kopeks','overpaid_kopeks','documents'];
    for (const invoice of s.invoices) {
      const extraKeys = ['created_on','document_date_missing'].filter(key => invoice && Object.hasOwn(invoice,key));
      object(invoice,extraKeys.length ? [...invoiceKeys,...extraKeys] : invoiceKeys);
      id(invoice.id); scope(invoice,project); text(invoice.number,100,true); actualDate(invoice.date); text(invoice.kind,80); text(invoice.title,300);
      if (extraKeys.includes('created_on') && invoice.created_on !== null) actualDate(invoice.created_on);
      if (extraKeys.includes('document_date_missing') &&
          (invoice.document_date_missing !== true || invoice.created_on !== invoice.date)) invalid();
      money(invoice.amount_kopeks); money(invoice.credit_kopeks); money(invoice.net_amount_kopeks); money(invoice.company_paid_kopeks); money(invoice.direct_paid_kopeks); money(invoice.overpaid_kopeks);
      if (invoice.credit_kopeks > invoice.amount_kopeks || invoice.net_amount_kopeks !== invoice.amount_kopeks - invoice.credit_kopeks || invoice.overpaid_kopeks !== Math.max(0,add(invoice.company_paid_kopeks,invoice.direct_paid_kopeks) - invoice.net_amount_kopeks)) invalid();
      costBase = add(costBase,invoice.net_amount_kopeks);
      invoiceCompanyPaid = add(invoiceCompanyPaid,invoice.company_paid_kopeks);
      invoiceDirectPaid = add(invoiceDirectPaid,invoice.direct_paid_kopeks);
      if (collection(invoice.documents).length > 50) invalid();
      for (const document of invoice.documents) {
        object(document,['id','scope_ref','invoice_id','name','media_type','size_bytes']);
        id(document.id); scope(document,project);
        if (document.invoice_id !== invoice.id || docIds.has(document.id)) invalid();
        docIds.add(document.id); text(document.name,200);
        if (!MIME_TYPES.has(document.media_type) || !Number.isSafeInteger(document.size_bytes) || document.size_bytes <= 0 || document.size_bytes > MAX_DOCUMENT_BYTES) invalid();
        if (/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(document.name) || !FILE_EXTENSIONS[document.media_type].includes(document.name.split('.').pop().toLowerCase())) invalid();
        documentCount++;
      }
    }
    let otherSpent = 0, received = 0, refunded = 0;
    for (const row of s.other_costs) {
      object(row,['id','scope_ref','title','date','amount_kopeks','credit_kopeks','net_amount_kopeks']); id(row.id); scope(row,project); text(row.title,300); actualDate(row.date); otherSpent = add(otherSpent,money(row.amount_kopeks)); money(row.credit_kopeks); money(row.net_amount_kopeks); if (row.credit_kopeks > row.amount_kopeks || row.net_amount_kopeks !== row.amount_kopeks - row.credit_kopeks) invalid(); costBase = add(costBase,row.net_amount_kopeks);
    }
    for (const row of s.receipts) {
      object(row,['id','scope_ref','title','date','amount_kopeks']); id(row.id); scope(row,project); text(row.title,300); actualDate(row.date); received = add(received,money(row.amount_kopeks));
    }
    for (const row of s.refunds) {
      object(row,['id','scope_ref','title','date','amount_kopeks']); id(row.id); scope(row,project); text(row.title,300); actualDate(row.date); refunded = add(refunded,money(row.amount_kopeks));
    }
    if (s.pricing.cost_facts_complete && costBase !== s.pricing.confirmed_cost_base_kopeks) invalid();
    if (received !== s.cash.received_kopeks || refunded !== s.cash.refunded_kopeks || invoiceDirectPaid !== s.cash.direct_paid_kopeks || (s.cash.classification_ok && add(invoiceCompanyPaid,otherSpent) !== s.cash.company_spent_kopeks)) invalid();
    object(s.row_counts,['stages','work_items','invoices','documents','other_costs','receipts','refunds']);
    for (const key of ['stages','work_items','invoices','other_costs','receipts','refunds']) if (s.row_counts[key] !== s[key].length) invalid();
    if (s.row_counts.documents !== documentCount || documentCount > MAX_ROWS) invalid();
    return s;
  }
  const exported = Object.freeze({validateSnapshot,exactFee,quantityAmount,feeExcess});
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (root) root.ARHITTEKClientPortal = exported;
  if (!root || !root.document) return;
  const doc = root.document, $ = id => doc.getElementById(id);
  const numberFormat = new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
  const rubles = value => numberFormat.format(value / 100);
  const dayFormat = value => new Date(value.length === 10 ? value + 'T12:00:00Z' : value).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'});
  const timeFormat = value => new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  function el(tag,className,value) { const node = doc.createElement(tag); if (className) node.className = className; if (value !== undefined) node.textContent = value; return node; }
  function row(label,value) { const node = el('div','detail-row'); node.append(el('span','',label),el('strong','',value)); return node; }
  function listPanel(rows,render,empty) { const panel = el('div',rows.length ? 'list-panel' : 'empty'); if (!rows.length) panel.textContent = empty; else rows.forEach(item => panel.append(render(item))); return panel; }
  function metric(label,value,note,featured = false) { const node = el('div','metric' + (featured ? ' featured' : '') + (value !== null && value < 0 ? ' negative' : '')), formatted = value === null ? '—' : rubles(value); node.append(el('div','metric-label',label),el('div','metric-value' + (formatted.length > 12 ? ' compact' : ''),formatted)); if (note) node.append(el('div','metric-note',note)); return node; }
  const isWorkInvoice = invoice => invoice.kind === 'Работа';
  function renderAccounting(s, section, metrics) {
    const a = s.accounting;
    const unconfirmed = amount => amount === null ? 'Данные уточняются' : '';
    metrics.classList.add('accounting-metrics');
    metrics.append(
      metric('Остаток бюджета',a.remaining_kopeks,a.remaining_kopeks < 0 ? 'Перерасход бюджета' : unconfirmed(a.remaining_kopeks),true),
      metric('Поступило в бюджет',a.received_kopeks,unconfirmed(a.received_kopeks)),
      metric('Потрачено из бюджета',a.spent_kopeks,unconfirmed(a.spent_kopeks))
    );
    section.append(metrics);
    const spending = el('div','budget-panel');
    const paid = [0,0];
    for (const invoice of s.invoices) paid[isWorkInvoice(invoice) ? 1 : 0] += invoice.company_paid_kopeks;
    spending.append(el('h3','panel-title','Оплаты по опубликованным документам'),
      row('По накладным',rubles(paid[0])),row('За работы',rubles(paid[1])));
    if (a.fee_from_budget_kopeks) spending.append(row('На гонорар из бюджета',rubles(a.fee_from_budget_kopeks)));
    if (s.cash.direct_paid_kopeks) spending.append(row('Оплачено вами напрямую',rubles(s.cash.direct_paid_kopeks)));
    if (s.cash.refunded_kopeks) spending.append(row('Возвращено вам',rubles(s.cash.refunded_kopeks)));
    const fee = el('div','budget-panel');
    fee.append(el('h3','panel-title','Гонорар ARHITTEK'),
      row('Начислено',a.fee_agreed_kopeks === null ? 'Сумма не указана' : rubles(a.fee_agreed_kopeks)),
      row('Выплачено',a.fee_paid_kopeks === null ? 'Данные уточняются' : rubles(a.fee_paid_kopeks)),
      row('Осталось выплатить',a.fee_remaining_kopeks !== null ? rubles(a.fee_remaining_kopeks) :
        a.fee_agreed_kopeks === null ? 'Общая сумма не указана' : 'Данные уточняются'));
    const excess = feeExcess(a);
    if (excess > 0) fee.append(row('Выплачено сверх начисленного',rubles(excess)));
    section.append(spending,fee);
  }
  function renderMoney(s) {
    const b = s.pricing, feePercent = b.fee_rate_bps / 100, c = s.cash, section = $('money-content'), metrics = el('div','metrics');
    if (s.accounting) { renderAccounting(s,section,metrics); return; }
    metrics.append(metric('Остаток средств объекта',c.held_kopeks,c.classification_ok ? 'По журналу после затрат, гонорара и возвратов' : 'Станет известен после сверки платежей',true),metric('Вы передали компании',c.received_kopeks,'Переводы на ведение этого объекта'),metric('Оплачено на объект',c.company_spent_kopeks,c.classification_ok ? 'Затраты из переданных вами средств' : 'Распределение затрат требует сверки'),metric('Вы оплатили напрямую',c.direct_paid_kopeks,'Эти деньги не поступали компании'));
    section.append(metrics);
    if (c.held_kopeks !== null && c.held_kopeks < 0) section.append(el('p','warning','Перерасход по журналу — '+rubles(-c.held_kopeks)+'. Выплаты и выделенный гонорар превышают полученные средства.'));
    if (!c.classification_ok) section.append(el('p','warning','Часть платежей объекта требует сверки. Непроверенный остаток и распределение затрат пока не показаны; переводы и возвраты сохранены как отдельные факты.'));
    const panel = el('div','budget-panel'); panel.append(el('h3','panel-title','Расходы + ' + feePercent + '% услуг ARHITTEK'));
    if (b.cost_facts_complete) panel.append(row('Расходы по документам объекта',rubles(b.confirmed_cost_base_kopeks)));
    else panel.append(el('p','warning','Подтверждение расходов ещё не завершено. Итоговая база, наценка и полная сумма появятся после сверки документов.'));
    if (!b.terms_confirmed) panel.append(el('p','warning','Условия услуг ещё не подтверждены. Сохранённая ставка: ' + feePercent + '% сверху расходов объекта.'));
    if (b.fee_total_kopeks !== null) panel.append(row('Услуги ARHITTEK · ' + feePercent + '% сверху',rubles(b.fee_total_kopeks)),row('Расходы с услугами компании',rubles(b.chargeable_cost_total_kopeks)));
    panel.append(el('p','money-note','Наценка рассчитывается от расходов по документам. Поступление аванса само по себе не создаёт гонорар. Оплата и остаток показаны отдельно по журналу.'));
    panel.append(row('Из денег объекта выделено на гонорар',rubles(c.fee_allocated_kopeks)));
    if (!b.terms_confirmed && c.fee_allocated_kopeks) panel.append(el('p','money-note','В журнале уже есть выделенный гонорар. Его условия нужно подтвердить; записанная сумма сохраняется как отдельный факт.'));
    panel.append(row('Возвращено вам',rubles(c.refunded_kopeks)));
    if (c.classification_ok && c.accountable_outstanding_kopeks !== null && c.held_kopeks !== null && c.accountable_outstanding_kopeks > 0) {
      const withoutAdvance = c.held_kopeks - c.accountable_outstanding_kopeks;
      panel.append(row('Непогашенный подотчёт',rubles(c.accountable_outstanding_kopeks)),row('Расчётный остаток без подотчёта',rubles(withoutAdvance)));
      if (withoutAdvance < 0) panel.append(el('p','warning','Без непогашенного подотчёта расчётная денежная часть объекта имеет дефицит ' + rubles(-withoutAdvance) + '. Требуется сверка финансирования.'));
    }
    panel.append(el('p','money-note','Из переданных средств вычитаются оплаченные затраты, выделенный гонорар и возвраты. Прямые оплаты заказчика показаны отдельно. Подотчёт показан отдельно; его выдача не считается окончательным расходом. Накладные и начисления сами по себе деньги не списывают.'));
    section.append(panel);
  }
  function renderStages(s) {
    const section = $('stages-content'), done = s.stages.filter(st => st.status === 'completed').length;
    section.append(el('div','progress-note',`Выполнено этапов: ${done} из ${s.stages.length}`));
    const progress = el('div','progress-track'), fill = el('i'); fill.style.width = (s.stages.length ? Math.round(done / s.stages.length * 100) : 0) + '%'; progress.append(fill); section.append(progress);
    section.append(listPanel(s.stages,st => { const item = el('div','item stage-item ' + st.status), copy = el('div','stage-copy'); item.append(el('span','stage-mark')); copy.append(el('div','item-title',st.name),el('span','badge ' + st.status,STATUS_LABELS[st.status])); if (st.due_date) copy.append(el('div','item-meta','Плановый срок: ' + dayFormat(st.due_date))); if (st.completed_at) copy.append(el('div','item-meta','Завершён: ' + dayFormat(st.completed_at))); item.append(copy); return item; },'Этапы появятся после публикации плана объекта.'));
  }
  function renderWorks(s) {
    const section = $('works-content');
    const invoices = s.accounting ? s.invoices.filter(isWorkInvoice) : [];
    if (invoices.length) section.append(listPanel(invoices,renderInvoice,''));
    if (!invoices.length || s.work_items.length) section.append(listPanel(s.work_items,w => { const item = el('div','item'), header = el('div','item-heading'); header.append(el('div','item-title',w.name),el('div','item-amount',rubles(w.amount_kopeks))); item.append(header); if (w.zone) item.append(el('div','item-meta',w.zone)); item.append(el('div','item-meta',`${w.quantity} ${w.unit} × ${rubles(w.unit_price_kopeks)}`),el('span','badge ' + w.status,STATUS_LABELS[w.status])); for (const [key,label] of [['planned_date','План'],['completed_at','Выполнено'],['inspected_at','Проверено прорабом'],['accepted_at','Принято заказчиком']]) if (w[key]) item.append(el('div','item-meta',label + ': ' + dayFormat(w[key]))); return item; },'Работы по объекту пока не опубликованы.'));
  }
  function invoicePaymentBadge(invoice) {
    const paid = invoice.company_paid_kopeks + invoice.direct_paid_kopeks;
    const settled = paid >= invoice.net_amount_kopeks;
    return el('span','badge ' + (settled ? 'completed' : paid ? 'in_progress' : 'planned'),
      settled ? 'Оплачена' : paid ? 'Оплачена частично' : 'Не оплачена');
  }
  function renderInvoice(invoice) {
    const item = el('div','item'), header = el('div','item-heading');
    header.append(el('div','item-title',invoice.title),el('div','item-amount',rubles(invoice.net_amount_kopeks)));
    const documentDate = invoice.document_date_missing ? '—' : dayFormat(invoice.date);
    item.append(header,el('div','item-meta',`${invoice.number ? '№ ' + invoice.number + ' · ' : ''}${invoice.kind}`),
      el('div','item-meta','Дата документа ' + documentDate));
    if (invoice.created_on && (invoice.document_date_missing || invoice.created_on !== invoice.date)) {
      item.append(el('div','item-meta','Добавлено в приложение ' + dayFormat(invoice.created_on)));
    }
    item.append(invoicePaymentBadge(invoice));
    if (invoice.credit_kopeks) item.append(el('div','item-meta','Стоимость документа: ' + rubles(invoice.amount_kopeks) + ' · Уменьшение: ' + rubles(invoice.credit_kopeks)));
    if (invoice.overpaid_kopeks) item.append(el('p','warning','Переплата по документу: ' + rubles(invoice.overpaid_kopeks) + '. Уменьшение стоимости само по себе не возвращает деньги.'));
    item.append(el('div','item-meta','Оплачено компанией: ' + rubles(invoice.company_paid_kopeks)));
    if (invoice.direct_paid_kopeks) item.append(el('div','item-meta','Оплачено вами напрямую: ' + rubles(invoice.direct_paid_kopeks)));
    if (invoice.documents.length) { const buttons = el('div','document-buttons'); for (const file of invoice.documents) { const button = el('button','document-button','Открыть файл · ' + file.name); button.type = 'button'; button.dataset.document = file.id; buttons.append(button); } item.append(buttons); }
    else item.append(el('div','item-meta','Файл накладной пока не опубликован.'));
    if (accountMode) { const question = el('button','document-button','Задать вопрос'); question.type = 'button'; question.dataset.invoiceQuestion = invoice.id; item.append(question); }
    return item;
  }
  function invoiceLabel(invoice) {
    return invoice.number.trim() ? 'Накладная № ' + invoice.number.trim() : 'Накладная';
  }
  function isListedInvoice(s,invoice) { return !s.accounting || !isWorkInvoice(invoice); }
  function invoiceAt(id) { return snapshot?.invoices.find(invoice => invoice.id === id && isListedInvoice(snapshot,invoice)); }
  function makeInvoiceTile(file,button = false) {
    const tile = el(button ? 'button' : 'span','invoice-tile');
    const symbol = el('span','invoice-file-symbol',file?.media_type === 'application/pdf' ? 'PDF' : '');
    symbol.setAttribute('aria-hidden','true');
    tile.append(symbol);
    if (file && file.media_type !== 'application/pdf') watchThumbnail(tile,symbol,file);
    return tile;
  }
  function renderInvoiceRow(invoice) {
    const row = el('div','invoice-row'), summary = el('button','invoice-summary');
    summary.type = 'button';
    summary.dataset.invoiceOpen = invoice.id;
    const knownDate = !invoice.document_date_missing;
    const dateLabel = el(knownDate ? 'time' : 'span','invoice-date',knownDate ? dayFormat(invoice.date) : 'Дата не указана');
    if (knownDate) dateLabel.dateTime = invoice.date;
    summary.append(el('span','invoice-title',invoiceLabel(invoice)),dateLabel);
    const file = invoice.documents.find(document => document.media_type.startsWith('image/')) || invoice.documents[0];
    const tile = makeInvoiceTile(file,!!file);
    if (file) {
      tile.type = 'button';
      tile.dataset.document = file.id;
      tile.setAttribute('aria-label',`Открыть на весь экран: ${invoiceLabel(invoice)}`);
    }
    row.append(summary,tile);
    return row;
  }
  function renderInvoiceDetails(invoice) {
    const content = $('invoice-detail-content');
    const facts = el('div','invoice-details'), totals = el('div','invoice-totals'), amount = el('div');
    amount.append(el('span','invoice-total-label','Сумма'),el('strong','invoice-total-value',rubles(invoice.net_amount_kopeks)));
    totals.append(amount,invoicePaymentBadge(invoice));
    facts.append(totals);
    const rows = [['Дата документа',invoice.document_date_missing ? 'Не указана' : dayFormat(invoice.date)]];
    if (invoice.created_on) rows.push(['Добавлено в приложение',dayFormat(invoice.created_on)]);
    if (invoice.credit_kopeks) rows.push(['Стоимость документа',rubles(invoice.amount_kopeks)],['Уменьшение',rubles(invoice.credit_kopeks)]);
    rows.push(['Оплачено компанией',rubles(invoice.company_paid_kopeks)]);
    if (invoice.direct_paid_kopeks) rows.push(['Оплачено вами напрямую',rubles(invoice.direct_paid_kopeks)]);
    for (const [label,value] of rows) {
      const row = el('div','detail-row');
      row.append(el('span','',label),el('strong','',value));
      facts.append(row);
    }
    if (invoice.overpaid_kopeks) facts.append(el('p','warning','Переплата по документу: ' + rubles(invoice.overpaid_kopeks) + '. Уменьшение стоимости само по себе не возвращает деньги.'));
    content.append(el('p','invoice-caption',invoice.title + ' · ' + invoice.kind),facts);
    for (const file of invoice.documents) {
      const button = el('button','invoice-file'), caption = el('span');
      button.type = 'button';
      button.dataset.document = file.id;
      caption.append(el('strong','',file.name),el('small','','Открыть на весь экран'));
      button.append(makeInvoiceTile(file),caption);
      content.append(button);
    }
    if (!invoice.documents.length) content.append(el('p','item-meta','Файл накладной пока не опубликован.'));
    if (accountMode && root.ARHITTEKCustomerDiscussion) {
      const question = el('button','button invoice-question',questionDrafts.get(invoice.id)?.text ? 'Продолжить вопрос' : 'Задать вопрос');
      question.type = 'button';
      question.id = 'invoice-question';
      content.append(question);
    }
  }
  function renderDocuments(s) {
    const section = $('documents-content');
    const invoices = s.invoices.filter(invoice => isListedInvoice(s,invoice));
    const list = listPanel(invoices,renderInvoiceRow,'Накладных по объекту пока нет.');
    if (invoices.length) list.className = 'invoice-list';
    section.append(list);
    if (s.other_costs.length) { section.append(el('h3','panel-title','Другие оплаченные затраты')); section.append(listPanel(s.other_costs,cost => { const item = el('div','item'), header = el('div','item-heading'); header.append(el('div','item-title',cost.title),el('div','item-amount',rubles(cost.amount_kopeks))); item.append(header,el('div','item-meta',dayFormat(cost.date))); return item; },'')); }
  }
  function renderReceipts(s) { $('receipts-content').append(listPanel(s.receipts,receipt => { const item = el('div','item'), header = el('div','item-heading'); header.append(el('div','item-title',receipt.title),el('div','item-amount','+ ' + rubles(receipt.amount_kopeks))); item.append(header,el('div','item-meta',dayFormat(receipt.date))); return item; },'Переводов компании пока нет.')); }
  function renderRefunds(s) { $('refunds-section').hidden = !s.refunds.length; if (s.refunds.length) $('refunds-content').append(listPanel(s.refunds,refund => { const item = el('div','item'), header = el('div','item-heading'); header.append(el('div','item-title',refund.title),el('div','item-amount',rubles(refund.amount_kopeks))); item.append(header,el('div','item-meta',dayFormat(refund.date))); return item; },'')); }
  let access = null, boundScope = null, snapshot = null, epoch = 0, request = null, refreshTimer = null, expiryTimer = null;
  let accountMode = false, ownerSession = null, loginAttempt = null, reportPending = false, activeSection = 'summary';
  let savedOnDevice = false;
  let documentPreview = null, documentRequest = null, discussion = null, invoiceDiscussion = null;
  // Keep unsent text only in this page's authenticated session, never in storage.
  const questionDrafts = new Map();
  let questionSubject = null;
  let selectedInvoiceId = null, invoiceListScroll = 0;
  let thumbnailObserver = null, thumbnailRequests = 0, largeThumbnailPending = false;
  const invoiceThumbnails = new Map(), waitingThumbnails = new Set();
  const controllers = new Set(), blobURLs = new Set();
  const deviceSessionKey = 'arhittek.customer.session.v2:' + root.location.pathname;
  const topLevel = root.parent === root;
  const standalone = root.navigator.standalone === true || root.matchMedia?.('(display-mode: standalone)').matches === true;
  const enabled = doc.querySelector('meta[name="arhittek-client-portal-enabled"]')?.content === 'true';
  const API_ORIGIN = 'https://chbkkoxwzpaghanofvqk.supabase.co', API_PATH = '/functions/v1/construction-client-portal/';
  const apiBase = new URL(doc.querySelector('meta[name="arhittek-client-portal-api"]')?.content || API_ORIGIN + API_PATH);
  const apiAllowed = apiBase.origin === API_ORIGIN && apiBase.pathname === API_PATH && !apiBase.search && !apiBase.hash;
  function resetView(title,message,retry = false,rechecking = false) {
    snapshot = null; $('portal-content').hidden = true; $('portal-state').hidden = false;
    if ($('login-panel')) $('login-panel').hidden = true;
    if ($('install-panel')) $('install-panel').hidden = true;
    $('state-title').textContent = title; $('state-message').textContent = message;
    $('state-retry').hidden = !(retry && access && enabled); $('document-status').textContent = '';
    for (const key of ['money-content','stages-content','works-content','documents-content','receipts-content','refunds-content']) $(key).replaceChildren();
    clearInvoiceThumbnails();
    $('invoice-detail-content').replaceChildren();
    $('invoice-heading').textContent = '';
    if (!access) selectedInvoiceId = null;
    $('invoice-question-dialog').hidden = rechecking;
    $('refunds-section').hidden = true;
    $('project-name').textContent = ''; $('project-address').textContent = ''; $('project-status').textContent = ''; $('updated-at').textContent = '';
    root.document.title = 'Объект · ARHITTEK';
    root.clearTimeout(refreshTimer); root.clearTimeout(expiryTimer); refreshTimer = expiryTimer = null;
    if (!rechecking) { closeDocumentViewer(); clearDiscussion(); closeInvoiceQuestion(); }
    for (const url of blobURLs) { root.URL.revokeObjectURL(url); blobURLs.delete(url); }
  }
  function cancelRequests() {
    epoch++; request = null;
    for (const controller of controllers) controller.abort();
    controllers.clear(); documentRequest = null;
  }
  function stop(title,message) {
    questionDrafts.clear();
    questionSubject = null;
    access = null; boundScope = null; ownerSession = null; savedOnDevice = false;
    cancelRequests();
    resetView(title,message);
  }
  function readDeviceSession() {
    if (!accountMode || !topLevel) return null;
    try {
      const stored = root.localStorage.getItem(deviceSessionKey);
      if (stored === null) return null;
      const saved = object(JSON.parse(stored),['access','scope_ref']);
      if (typeof saved.access === 'string' && TOKEN_PATTERN.test(saved.access) &&
          typeof saved.scope_ref === 'string' && SCOPE_PATTERN.test(saved.scope_ref)) return saved;
    } catch { /* A private window may disallow storage. */ }
    return null;
  }
  function saveDeviceSession() {
    if (!accountMode || !topLevel) return;
    try {
      root.localStorage.setItem(deviceSessionKey,JSON.stringify({access,scope_ref:boundScope}));
      savedOnDevice = true;
    } catch { /* The current window can still use the active session. */ }
  }
  function clearDeviceSession() {
    if (!access || readDeviceSession()?.access !== access) return;
    try { root.localStorage.removeItem(deviceSessionKey); } catch { /* Server revocation still applies. */ }
  }
  function checkDeviceSession() {
    if (!savedOnDevice) return true;
    const saved = readDeviceSession();
    if (saved?.access === access && saved.scope_ref === boundScope) return true;
    stop('Вход в кабинет','');
    showLogin();
    return false;
  }
  function openAccount(resume = true) {
    const saved = resume ? readDeviceSession() : null;
    if (!saved) { showLogin(); return; }
    access = saved.access; boundScope = saved.scope_ref; savedOnDevice = true;
    refresh();
  }
  function setPasswordVisible(visible) {
    const input = $('client-password-input'), eye = $('client-password-eye');
    if (!input || !eye) return;
    const focused = doc.activeElement === input;
    const start = input.selectionStart, end = input.selectionEnd;
    input.type = visible ? 'text' : 'password';
    if (focused && start !== null && end !== null) input.setSelectionRange(start,end);
    eye.setAttribute('aria-label',visible ? 'Скрыть пароль' : 'Показать пароль');
    $('client-password-eye-slash')?.toggleAttribute('hidden',!visible);
  }
  function showLogin(message = '') {
    setPasswordVisible(false);
    resetView('Вход в кабинет','Введите логин и пароль, которые вы получили от ARHITTEK.');
    if (!$('login-panel')) return;
    $('portal-state').hidden = true; $('login-panel').hidden = false;
    $('client-login-status').textContent = message;
  }
  function expire() {
    const message = 'За уточнением доступа к объекту обратитесь в ARHITTEK.';
    clearDeviceSession();
    stop(accountMode ? 'Доступ закрыт' : 'Предпросмотр закрыт',message);
    if (accountMode) showLogin('Доступ закрыт. ' + message);
  }
  function expired(s) { return s.access_expires_at !== null && Date.parse(s.access_expires_at) <= Date.now(); }
  function scheduleExpiry(s) {
    const remaining = Date.parse(s.access_expires_at) - Date.now();
    expiryTimer = root.setTimeout(() => expired(s) ? expire() : scheduleExpiry(s),Math.min(remaining,2147480000));
  }
  function schedule(s) {
    if (s.access_expires_at !== null) scheduleExpiry(s);
    refreshTimer = root.setTimeout(() => { if (!doc.hidden) refresh(); },60000);
  }
  function showSection(section) {
    if (section !== 'questions') clearDiscussion();
    activeSection = section;
    for (const panel of doc.querySelectorAll('[data-portal-section]')) panel.hidden = panel.dataset.portalSection !== section;
    for (const tab of doc.querySelectorAll('[data-portal-view]')) {
      if (tab.dataset.portalView === section) tab.setAttribute('aria-current','page');
      else tab.removeAttribute('aria-current');
    }
    if (section === 'questions') mountDiscussion();
  }
  function clearDiscussion() {
    discussion?.dispose?.(); discussion = null;
    $('discussion-content')?.replaceChildren();
  }
  function createDiscussion(container,contextIsActive,invoiceId = null) {
    const module = root.ARHITTEKCustomerDiscussion;
    if (!accountMode || !container || !module || !access || !snapshot) return null;
    const token = access, scope = boundScope;
    const active = () => token === access && scope === boundScope && contextIsActive();
    return module.mount({container,snapshot,drafts:questionDrafts,initialSubject:invoiceId ?? questionSubject,
      onSubjectChange:id => { if (invoiceId === null) questionSubject = id; },
      onDenied:() => { if (active()) expire(); },call:async (endpoint,body) => {
      if (!active() || !['discussion','message'].includes(endpoint)) invalid();
      if (invoiceId !== null && endpoint === 'message' && body.invoice_id !== invoiceId) invalid();
      const controller = new AbortController(); controllers.add(controller);
      const timeout = root.setTimeout(() => controller.abort(),12000);
      try {
        const response = await call(endpoint,body,controller,token);
        const result = await response.json();
        if (!active() || controller.signal.aborted) invalid();
        return result;
      } finally { root.clearTimeout(timeout); controllers.delete(controller); }
    }});
  }
  function mountDiscussion() {
    if (!discussion) discussion = createDiscussion($('discussion-content'),() => activeSection === 'questions');
  }
  function clearInvoiceQuestion() {
    invoiceDiscussion?.dispose?.();
    invoiceDiscussion = null;
    $('invoice-discussion-content').replaceChildren();
    $('invoice-question-title').textContent = '';
    const button = $('invoice-question');
    if (button) button.textContent = questionDrafts.get(selectedInvoiceId)?.text ? 'Продолжить вопрос' : 'Задать вопрос';
  }
  function closeInvoiceQuestion() {
    const dialog = $('invoice-question-dialog');
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    dialog.hidden = false;
    clearInvoiceQuestion();
  }
  function openInvoiceQuestion() {
    const invoice = invoiceAt(selectedInvoiceId), dialog = $('invoice-question-dialog');
    if (!invoice || !accountMode || dialog.hasAttribute('open')) return;
    $('invoice-question-title').textContent = 'Вопрос по накладной' + (invoice.number.trim() ? ' № ' + invoice.number.trim() : '');
    dialog.hidden = false;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open','');
    invoiceDiscussion = createDiscussion($('invoice-discussion-content'),() =>
      dialog.hasAttribute('open') && !dialog.hidden && selectedInvoiceId === invoice.id,invoice.id);
    if (!invoiceDiscussion?.openInvoice(invoice.id)) closeInvoiceQuestion();
  }
  function showSelectedInvoice() {
    const content = $('invoice-detail-content'), page = $('invoice-page'), overview = $('portal-overview');
    clearInvoiceThumbnails(content);
    content.replaceChildren();
    const invoice = activeSection === 'documents' ? invoiceAt(selectedInvoiceId) : null;
    if (!invoice) {
      selectedInvoiceId = null;
      page.hidden = true; overview.hidden = false;
      $('invoice-heading').textContent = '';
      closeInvoiceQuestion();
      return;
    }
    $('invoice-heading').textContent = invoiceLabel(invoice);
    renderInvoiceDetails(invoice);
    overview.hidden = true; page.hidden = false;
    if (invoiceDiscussion) {
      $('invoice-question-dialog').hidden = false;
      invoiceDiscussion.update(snapshot);
    }
  }
  function openInvoice(invoiceId) {
    if (!invoiceAt(invoiceId) || activeSection !== 'documents') return;
    selectedInvoiceId = invoiceId;
    invoiceListScroll = root.scrollY;
    showSelectedInvoice();
    $('invoice-heading').focus({preventScroll:true});
    root.scrollTo({top:0,left:0,behavior:'instant'});
  }
  function closeInvoice() {
    const invoiceId = selectedInvoiceId;
    selectedInvoiceId = null;
    showSelectedInvoice();
    $('documents-content').querySelector(`[data-invoice-open="${invoiceId}"]`)?.focus({preventScroll:true});
    root.scrollTo({top:invoiceListScroll,left:0,behavior:'instant'});
  }
  function render(s) {
    const invoiceIds = new Set(s.invoices.map(invoice => invoice.id));
    for (const id of questionDrafts.keys()) if (id !== null && !invoiceIds.has(id)) questionDrafts.delete(id);
    if (!invoiceIds.has(questionSubject)) questionSubject = null;
    $('project-name').textContent = s.project.name; $('project-address').textContent = s.project.address; $('project-status').textContent = s.project.status;
    $('updated-at').textContent = 'Обновлено ' + timeFormat(s.generated_at) + ' · МСК';
    renderMoney(s); renderStages(s); renderWorks(s); renderDocuments(s); renderReceipts(s); renderRefunds(s);
    if (accountMode) {
      const questionsTab = doc.querySelector('[data-portal-view="questions"]');
      if (questionsTab && root.ARHITTEKCustomerDiscussion) questionsTab.hidden = false;
      discussion?.update?.(s);
      $('close-portal').textContent = 'Выйти';
    }
    $('close-portal').hidden = !accountMode;
    showSection(activeSection);
    showSelectedInvoice();
    if (documentPreview && !s.invoices.some(invoice => invoice.documents.some(file => file.id === documentPreview.id))) closeDocumentViewer();
    $('portal-state').hidden = true; $('portal-content').hidden = false;
    doc.title = s.project.name + ' · ARHITTEK'; schedule(s);
  }
  async function responseBytes(response,max) {
    const declared = response.headers.get('content-length');
    if (declared && (!/^\d+$/.test(declared) || Number(declared) > max)) invalid();
    if (!response.body?.getReader) { const bytes = new Uint8Array(await response.arrayBuffer()); if (bytes.length > max) invalid(); return bytes; }
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try { for (;;) { const {value,done} = await reader.read(); if (done) break; size += value.length; if (size > max) { await reader.cancel(); invalid(); } chunks.push(value); } }
    finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; } return bytes;
  }
  async function call(endpoint,body,controller,token = access) {
    if (!enabled || (endpoint !== 'login' && !token) || root.location.protocol !== 'https:' || !apiAllowed) invalid();
    const accept = endpoint === 'snapshot' ? SNAPSHOT_ACCEPT :
      endpoint === 'document' ? 'application/pdf,image/jpeg,image/png,image/webp' : 'application/json';
    const headers = {'Content-Type':'application/json',Accept:accept};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (ownerSession && (endpoint === 'snapshot' || endpoint === 'document')) headers['X-Owner-Preview-Session'] = ownerSession;
    const response = await root.fetch(new URL(endpoint,apiBase),{method:'POST',headers,body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
    if (!response.ok) {
      const error = new Error('Portal request unsuccessful');
      error.denied = [401,403,404].includes(response.status);
      error.status = response.status;
      throw error;
    }
    return response;
  }
  async function responseJson(response,max) {
    if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) invalid();
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await responseBytes(response,max)));
  }
  function fileSignature(bytes,type) {
    const prefix = values => values.every((value,index) => bytes[index] === value);
    if (type === 'application/pdf') return prefix([37,80,68,70,45]);
    if (type === 'image/jpeg') return prefix([255,216,255]);
    if (type === 'image/png') return prefix([137,80,78,71,13,10,26,10]);
    if (type === 'image/webp') return prefix([82,73,70,70]) && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80;
    return false;
  }
  async function fetchDocument(file,controller) {
    const response = await call('document',{document_id:file.id},controller);
    const mediaType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (mediaType !== file.media_type || !MIME_TYPES.has(mediaType)) invalid();
    const bytes = await responseBytes(response,Math.min(file.size_bytes,MAX_DOCUMENT_BYTES));
    if (bytes.length !== file.size_bytes || !fileSignature(bytes,mediaType)) invalid();
    return new Blob([bytes],{type:mediaType});
  }
  function watchThumbnail(tile,symbol,file) {
    if (typeof root.IntersectionObserver !== 'function') return;
    const image = el('img');
    image.alt = '';
    image.hidden = true;
    tile.append(image);
    if (!thumbnailObserver) thumbnailObserver = new root.IntersectionObserver(entries => {
      for (const entry of entries) {
        const thumbnail = invoiceThumbnails.get(entry.target);
        if (!thumbnail) continue;
        thumbnail.visible = entry.isIntersecting;
        if (thumbnail.visible) waitingThumbnails.add(thumbnail);
        else releaseThumbnail(thumbnail);
      }
      loadWaitingThumbnails();
    },{rootMargin:'48px 0px'});
    invoiceThumbnails.set(tile,{tile,symbol,image,file,visible:false,failed:false,controller:null,url:null});
    thumbnailObserver.observe(tile);
  }
  function releaseThumbnail(thumbnail) {
    waitingThumbnails.delete(thumbnail);
    thumbnail.controller?.abort();
    if (!thumbnail.url) return;
    root.URL.revokeObjectURL(thumbnail.url);
    thumbnail.url = null;
    thumbnail.image.removeAttribute('src');
    thumbnail.image.hidden = true;
    thumbnail.symbol.hidden = false;
  }
  function clearInvoiceThumbnails(container = null) {
    for (const [tile,thumbnail] of invoiceThumbnails) {
      if (container && !container.contains(tile)) continue;
      releaseThumbnail(thumbnail);
      thumbnailObserver?.unobserve(tile);
      invoiceThumbnails.delete(tile);
    }
    if (!container) {
      thumbnailObserver?.disconnect();
      thumbnailObserver = null;
    }
  }
  async function thumbnailBlob(source,signal) {
    if (signal.aborted) return null;
    const url = root.URL.createObjectURL(source), image = el('img');
    const interrupt = () => { image.src = ''; };
    signal.addEventListener('abort',interrupt,{once:true});
    try {
      image.src = url;
      await image.decode();
      if (signal.aborted || !image.naturalWidth || !image.naturalHeight) return null;
      const scale = Math.min(1,THUMBNAIL_SIZE / Math.max(image.naturalWidth,image.naturalHeight));
      const canvas = el('canvas');
      canvas.width = Math.max(1,Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1,Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      return await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
    } finally {
      signal.removeEventListener('abort',interrupt);
      root.URL.revokeObjectURL(url);
    }
  }
  function loadWaitingThumbnails() {
    if (!access || !snapshot || doc.hidden) return;
    for (const thumbnail of waitingThumbnails) {
      if (!thumbnail.visible || thumbnail.failed || thumbnail.url || thumbnail.controller) {
        waitingThumbnails.delete(thumbnail);
        continue;
      }
      const large = thumbnail.file.size_bytes > LARGE_THUMBNAIL_BYTES;
      if (largeThumbnailPending || thumbnailRequests >= THUMBNAIL_CONCURRENCY || (large && thumbnailRequests)) break;
      waitingThumbnails.delete(thumbnail);
      loadThumbnail(thumbnail,large);
    }
  }
  async function loadThumbnail(thumbnail,large) {
    const controller = new AbortController(), currentEpoch = epoch;
    const stillVisible = () => thumbnail.visible && thumbnail.tile.isConnected && !thumbnail.tile.closest('[hidden]') &&
      invoiceThumbnails.get(thumbnail.tile) === thumbnail && currentEpoch === epoch && !controller.signal.aborted && snapshot && access && !expired(snapshot);
    thumbnail.controller = controller;
    thumbnailRequests++;
    if (large) largeThumbnailPending = true;
    controllers.add(controller);
    const timeout = root.setTimeout(() => { thumbnail.failed = true; controller.abort(); },10000);
    try {
      if (!stillVisible()) return;
      const source = await fetchDocument(thumbnail.file,controller);
      if (!stillVisible()) return;
      const preview = await thumbnailBlob(source,controller.signal);
      if (!stillVisible()) return;
      if (!preview) invalid();
      thumbnail.url = root.URL.createObjectURL(preview);
      thumbnail.image.src = thumbnail.url;
      thumbnail.symbol.hidden = true;
      thumbnail.image.hidden = false;
    } catch {
      if (!controller.signal.aborted) thumbnail.failed = true;
    } finally {
      root.clearTimeout(timeout);
      controllers.delete(controller);
      thumbnail.controller = null;
      thumbnailRequests--;
      if (large) largeThumbnailPending = false;
      if (controller.signal.aborted && !thumbnail.failed && thumbnail.visible && invoiceThumbnails.has(thumbnail.tile)) waitingThumbnails.add(thumbnail);
      loadWaitingThumbnails();
    }
  }
  function refresh() {
    if (request) return request;
    if (!enabled || !access || doc.hidden) return Promise.resolve();
    const currentEpoch = ++epoch, controller = new AbortController(); controllers.add(controller);
    const responseTimeout = root.setTimeout(() => controller.abort(),12000);
    resetView('Обновляем данные','Проверяем доступ и актуальное состояние вашего объекта.',false,true);
    const pending = (async () => {
      try {
        const response = await call('snapshot',{},controller);
        const valid = validateSnapshot(await responseJson(response,MAX_JSON_BYTES));
        if (currentEpoch !== epoch || !access) return;
        if(valid.project.reference !== boundScope){
          expire();
          return;
        }
        snapshot = valid; render(valid);
        return valid;
      } catch (error) {
        if (currentEpoch !== epoch || !access) return;
        if (error.denied) expire();
        else if (error.clockMismatch) resetView('Данные недоступны','Время на устройстве расходится со временем обновления. Проверьте автоматическую настройку даты и времени и повторите проверку.',true);
        else resetView('Данные недоступны','Не удалось проверить актуальные данные. Попробуйте обновить кабинет. Если ошибка повторится, свяжитесь с ARHITTEK.',true);
      } finally { root.clearTimeout(responseTimeout); controllers.delete(controller); if (request === pending) request = null; }
    })();
    request = pending; return pending;
  }
  async function signIn(event) {
    event.preventDefault();
    if (!accountMode || access || loginAttempt) return;
    const form = event.currentTarget, status = $('client-login-status');
    const login = $('client-login-input').value.trim(), password = $('client-password-input').value;
    setPasswordVisible(false);
    if (!/^[a-zA-Z0-9._-]{3,48}$/.test(login) || Array.from(password).length < 8 || new TextEncoder().encode(password).length > 72) {
      status.textContent = 'Проверьте логин и пароль.';
      return;
    }
    const controller = new AbortController(), currentEpoch = epoch;
    loginAttempt = controller; controllers.add(controller);
    const timeout = root.setTimeout(() => controller.abort(),12000);
    const controls = Array.from(form.elements);
    for (const field of controls) field.disabled = true;
    $('client-password-input').value = '';
    status.textContent = 'Входим в кабинет…';
    try {
      const response = await call('login',{login,password},controller,null);
      const result = object(await responseJson(response,1024),['access','expires_at','scope_ref']);
      const expiry = instant(result.expires_at,true);
      if (typeof result.access !== 'string' || !TOKEN_PATTERN.test(result.access) || typeof result.scope_ref !== 'string' || !SCOPE_PATTERN.test(result.scope_ref) || (expiry !== null && expiry <= Date.now())) invalid();
      if (currentEpoch !== epoch || controller.signal.aborted) return;
      form.reset(); access = result.access; boundScope = result.scope_ref; activeSection = 'summary';
      saveDeviceSession();
      refresh();
    } catch (error) {
      if (currentEpoch !== epoch) return;
      status.textContent = error.status === 429 ? 'Слишком много попыток. Попробуйте позже.' :
        error.denied || error.status === 400 ? 'Проверьте логин и пароль.' : 'Вход сейчас недоступен. Попробуйте ещё раз.';
    } finally {
      root.clearTimeout(timeout); controllers.delete(controller); if (loginAttempt === controller) loginAttempt = null;
      for (const field of controls) field.disabled = false;
    }
  }
  async function signOut() {
    if (!accountMode) return;
    const token = access;
    clearDeviceSession();
    stop('Вход в кабинет',''); showLogin();
    if (!token) return;
    try { await call('logout',{},new AbortController(),token); } catch { /* The local session has already been cleared. */ }
  }
  async function downloadReport() {
    const button = $('download-report'), report = root.ARHITTEKCustomerReport;
    if (!snapshot || !access || reportPending) return;
    if (!report || typeof report.download !== 'function') { $('document-status').textContent = 'Отчёт сейчас недоступен.'; return; }
    if (expired(snapshot)) { expire(); return; }
    const token = access;
    reportPending = true; button.disabled = true;
    try {
      const verified = await refresh();
      const stillAuthorized = () => !!verified && snapshot === verified && access === token && !expired(verified);
      if (!stillAuthorized()) return;
      $('document-status').textContent = 'Готовим отчёт…';
      if (await report.download(verified,stillAuthorized) !== false && stillAuthorized()) $('document-status').textContent = 'Отчёт передан в загрузки.';
    } catch {
      if (access === token && snapshot) $('document-status').textContent = 'Не удалось скачать отчёт. Попробуйте ещё раз.';
    } finally { reportPending = false; button.disabled = false; }
  }
  function clearDocumentPreview() {
    if (!$('document-viewer')) return;
    if (documentPreview) root.URL.revokeObjectURL(documentPreview.url);
    documentPreview = null;
    $('document-viewer-content').replaceChildren();
    $('document-viewer-title').textContent = '';
    $('document-viewer-download').removeAttribute('href');
    $('document-viewer-download').removeAttribute('download');
    $('document-viewer-download').hidden = true;
  }
  function closeDocumentViewer() {
    const dialog = $('document-viewer');
    if (dialog?.open) dialog.close();
    clearDocumentPreview();
  }
  function showDocumentViewer(url,file,name) {
    const dialog = $('document-viewer');
    documentPreview = {id:file.id,url};
    const view = el(file.media_type === 'application/pdf' ? 'iframe' : 'img');
    view.src = url;
    if (view.tagName === 'IMG') view.alt = file.name;
    else { view.title = file.name; view.referrerPolicy = 'no-referrer'; }
    $('document-viewer-title').textContent = file.name;
    $('document-viewer-content').replaceChildren(view);
    const download = $('document-viewer-download');
    download.href = url; download.download = name; download.hidden = false;
    dialog.showModal();
  }
  async function downloadDocument(documentId,button) {
    if (!snapshot || !access || documentRequest?.id === documentId) return;
    if (expired(snapshot)) { expire(); return; }
    const file = snapshot.invoices.flatMap(invoice => invoice.documents).find(candidate => candidate.id === documentId);
    if (!file) return;
    const useViewer = typeof $('document-viewer')?.showModal === 'function';
    if (useViewer && documentPreview) closeDocumentViewer();
    documentRequest?.controller.abort();
    const currentEpoch = epoch, controller = new AbortController();
    documentRequest = {id:documentId,controller};
    controllers.add(controller); button.disabled = true;
    const timeout = root.setTimeout(() => controller.abort(),60000);
    $('document-status').textContent = 'Проверяем документ…';
    try {
      const blob = await fetchDocument(file,controller);
      if (currentEpoch !== epoch || controller.signal.aborted || !access || !snapshot) return;
      if (expired(snapshot)) { expire(); return; }
      if (!button.isConnected || button.closest('[hidden]')) { $('document-status').textContent = ''; return; }
      const url = root.URL.createObjectURL(blob);
      const name = file.name.replace(/[\\/\u0000-\u001f\u007f]/g,'_');
      if (useViewer) {
        try { showDocumentViewer(url,file,name); } catch (error) { clearDocumentPreview(); throw error; }
        $('document-status').textContent = '';
        return;
      }
      blobURLs.add(url);
      const link = el('a'); link.href = url; link.download = name; link.rel = 'noreferrer noopener'; doc.body.append(link); link.click(); link.remove();
      root.setTimeout(() => { root.URL.revokeObjectURL(url); blobURLs.delete(url); },1000);
      $('document-status').textContent = 'Документ передан в загрузки.';
    } catch (error) {
      if (currentEpoch !== epoch || documentRequest?.controller !== controller || !access) return;
      if (error.denied) expire();
      else $('document-status').textContent = 'Документ не загружен. Повторите попытку или обратитесь в ARHITTEK.';
    } finally {
      if (documentRequest?.controller === controller) documentRequest = null;
      root.clearTimeout(timeout); controllers.delete(controller); button.disabled = false;
    }
  }
  function init() {
    const initial = new URL(root.location.href);
    const preview = !topLevel && !initial.hash && initial.search === '?preview=1';
    const installer = initial.search === '?install=1' && !initial.hash;
    // An old URL fragment never serves as a session credential.
    const entry = preview ? '?preview=1' : installer ? '?install=1' : initial.search === '?app=1' ? '?app=1' : '';
    root.history.replaceState(null,'',initial.pathname + entry);
    if (!enabled || !apiAllowed) { resetView('Кабинет ещё не подключён','ARHITTEK подготовит защищённый доступ к вашему объекту и передаст вам ссылку.'); return; }
    if (root.location.protocol !== 'https:') { resetView('Кабинет недоступен','Откройте защищённую ссылку ARHITTEK.'); return; }
    if (preview) {
      resetView('Открываем предпросмотр','Проверяем доступ владельца.');
      const receivePreview = event => {
        if (event.source !== root.parent || event.origin !== root.location.origin) return;
        const grant = event.data;
        if (grant?.type !== 'arhittek-owner-preview' || typeof grant.access !== 'string' ||
            !TOKEN_PATTERN.test(grant.access) || typeof grant.scopeRef !== 'string' ||
            !SCOPE_PATTERN.test(grant.scopeRef) || typeof grant.ownerSession !== 'string' ||
            grant.ownerSession.length < 32 || grant.ownerSession.length > 512) return;
        root.removeEventListener('message',receivePreview);
        access = grant.access; boundScope = grant.scopeRef; ownerSession = grant.ownerSession;
        refresh();
      };
      root.addEventListener('message',receivePreview);
      return;
    }
    accountMode = true;
    if (installer && !standalone && $('install-panel')) {
      $('portal-state').hidden = true; $('install-panel').hidden = false;
    } else openAccount(!initial.hash && (!initial.search || installer || initial.search === '?app=1'));
  }
  $('refresh-portal').addEventListener('click',refresh); $('state-retry').addEventListener('click',refresh);
  $('close-portal').addEventListener('click',signOut);
  $('client-login-form')?.addEventListener('submit',signIn);
  $('client-password-eye')?.addEventListener('pointerdown',event => {
    if (doc.activeElement === $('client-password-input')) event.preventDefault();
  });
  $('client-password-eye')?.addEventListener('click',() => {
    setPasswordVisible($('client-password-input').type === 'password');
  });
  $('installer-login')?.addEventListener('click',event => {
    event.preventDefault();
    if (!accountMode) return;
    root.history.replaceState(null,'',root.location.pathname + '?app=1'); openAccount();
  });
  $('download-report')?.addEventListener('click',downloadReport);
  $('invoice-back')?.addEventListener('click',closeInvoice);
  $('invoice-question-close')?.addEventListener('click',closeInvoiceQuestion);
  $('invoice-question-dialog')?.addEventListener('close',event => {
    if (!event.currentTarget.hasAttribute('open')) clearInvoiceQuestion();
  });
  $('document-viewer-close')?.addEventListener('click',closeDocumentViewer);
  $('document-viewer')?.addEventListener('close',event => { if (!event.currentTarget.open) clearDocumentPreview(); });
  $('document-viewer-download')?.addEventListener('click',event => {
    if (!snapshot || !access || expired(snapshot)) {
      event.preventDefault();
      if (snapshot && expired(snapshot)) expire();
    }
  });
  for (const tab of doc.querySelectorAll('[data-portal-view]')) tab.addEventListener('click',event => {
    if (!snapshot) return;
    event.preventDefault(); showSection(tab.dataset.portalView);
    tab.closest('nav')?.scrollIntoView?.({block:'start'});
  });
  $('documents-content').addEventListener('click',event => {
    const open = event.target.closest('button[data-invoice-open]');
    if (open) openInvoice(open.dataset.invoiceOpen);
  });
  $('invoice-detail-content').addEventListener('click',event => {
    if (event.target.closest('#invoice-question')) openInvoiceQuestion();
  });
  for (const section of ['documents-content','works-content','invoice-detail-content']) $(section).addEventListener('click',event => {
    const button = event.target.closest('button[data-document]');
    if (button && $(section).contains(button)) downloadDocument(button.dataset.document,button);
    const question = event.target.closest('button[data-invoice-question]');
    if (question && accountMode && snapshot?.invoices.some(invoice => invoice.id === question.dataset.invoiceQuestion)) {
      showSection('questions'); discussion?.openInvoice?.(question.dataset.invoiceQuestion);
      $('discussion-content')?.scrollIntoView?.({block:'start'});
    }
  });
  doc.addEventListener('visibilitychange',() => {
    if (doc.hidden) {
      setPasswordVisible(false);
      if (access) { cancelRequests(); resetView('Информация скрыта','Обновим кабинет после возвращения на страницу.'); }
    } else if (access && checkDeviceSession()) refresh();
  });
  root.addEventListener('pagehide',() => {
    setPasswordVisible(false);
    if (!access && !loginAttempt) return;
    if (!accountMode) { stop('Предпросмотр закрыт',''); return; }
    cancelRequests();
    if (access) resetView('Информация скрыта','Обновим кабинет после возвращения на страницу.');
    else showLogin();
  });
  root.addEventListener('pageshow',event => {
    if (event.persisted && access && checkDeviceSession()) refresh();
  });
  root.addEventListener('storage',event => {
    if (event.key === deviceSessionKey || event.key === null) checkDeviceSession();
  });
  init();
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : null);
