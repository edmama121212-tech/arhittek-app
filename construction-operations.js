// Read the selected attachment locally. Only reviewed description text goes into the invoice.
;(()=>{
  'use strict';
  // One line per row. Keep prices only when the printed columns agree or explicitly identify the unit price.
  function parseInvoiceItems(text) {
    const items = new Set();
    const unit = /^(?:шт(?:ук[аи]?)?|ед|кг|г|т|л|мл|мм|см|м[²³23]?|пог\.?м|м\.?п|кв\.?м|куб\.?м|уп(?:ак)?|пач|меш(?:ок)?|лист(?:а|ов)?|компл(?:ект)?|к-т|рул(?:он)?|пар[аы]?|кор|набор|час|ч|усл)\.?$/iu;
    const number = /^\d{1,9}(?:[.,]\d{1,4})?$/;
    const value = s => Number(s.replace(',', '.'));
    const money = tokens => {
      const raw = tokens.join(' ');
      if (!/^(?:\d{1,9}|\d{1,3}(?: \d{3}){1,2})(?:[.,]\d{1,2})?$/.test(raw)) return 0;
      return Math.round(value(raw.replace(/ /g, '')) * 100);
    };
    let table = false, priceOnly = false, unitFirst = false;
    function readPrice(qty, tokens, allowSingle) {
      if (!number.test(qty) || value(qty) <= 0 || tokens.length > 8) return 0;
      const explicit = tokens[0] === '×';
      if (explicit) tokens = tokens.slice(1);
      for (let split = 1; split < tokens.length; split++) {
        const price = money(tokens.slice(0, split));
        const total = money(tokens.slice(split + (tokens[split] === '=' ? 1 : 0)));
        if (price && total && Math.round(value(qty) * price) === total) return price;
      }
      return (explicit && allowSingle) || priceOnly ? money(tokens) : 0;
    }
    for (let row of String(text || '').split(/[\r\n]+/)) {
      row = row.replace(/[|¦]+/g, ' ').replace(/\s+/gu, ' ').trim();
      if (!row || row.length > 360) continue;
      if (/^(?:итого|всего|к оплате|подпись|отпустил|получил|груз получил|сумма прописью|общая сумма|общая стоимость|сумма к оплате)/i.test(row)) {
        table = priceOnly = unitFirst = false;
        continue;
      }
      if (/наименован|(?:товар|материал).*кол-?во|кол(?:-?во|ичество).*цена/i.test(row)) {
        table = true;
        priceOnly = /кол.*цена/i.test(row) && !/сумм|стоимость|всего|итог/i.test(row);
        unitFirst = /ед\S*.*кол/i.test(row);
        continue;
      }
      if (/[@%]|\d{10}|\+7\s*\(|\d\d[./-]\d\d[./-]\d{2}/.test(row)) continue;
      const numbered = /^№?\d{1,4}[.)]?\s+/.test(row);
      row = row.replace(/^№?\d{1,4}[.)]?\s+/, '').replace(/^\d{5,9} +(?=[а-яёa-z])/i, '');
      if (/^(?:ооо|ип|ао|инн|кпп|бик|банк|сч[её]т|накладная|поставщик|продавец|покупатель|заказчик|грузоотправитель|грузополучатель|адрес|тел(?:ефон)?|кассир|менеджер|ндс|без ндс|скидка|сумма|оплата|наличными|сдача|в т\.ч\.|в том числе|дата|код|артикул|цена|количество|товары|номер|подытог|итог|итого|всего)(?=$|[\s:.,№])/i.test(row)) continue;
      const parts = row.replace(/(?:₽|руб(?:лей)?\.?)(?=\s|$)/gi, ' ')
        .replace(/(\d)\s*[xх×*]\s*(?=\d)|(?:^| )(?:[xх×*]|по)(?= |\d)|[×*](?=\d)/gi, '$1 × ')
        .replace(/=/g, ' = ')
        .replace(/(кв|куб|пог)\.? м(?=\s)/gi, '$1.м')
        .replace(/(?:^| )(\d+(?:[.,]\d+)?)(шт|кг|м[²³23]?|л|уп|меш)\.?(?= |$)/gi, ' $1 $2')
        .trim().split(/\s+/);
      let tail = parts.length;
      while (tail && (number.test(parts[tail-1]) || ['×', '='].includes(parts[tail-1]))) tail--;
      const hasUnit = tail > 1 && unit.test(parts[tail-1]);
      let end = hasUnit ? tail-1 : tail;
      let detail = '';
      const options = [];
      const beforeUnit = hasUnit && number.test(parts[tail-2]);
      if (beforeUnit) {
        end = tail-2;
        options.push([end, parts[end], tail, parts[tail-1]]);
        if (/^\d{3}$/.test(parts[end]) && /^\d{1,3}$/.test(parts[end-1])) {
          options.push([end-1, parts[end-1]+parts[end], tail, parts[tail-1]]);
        }
      }
      if (hasUnit && (!beforeUnit || unitFirst)) options.unshift([tail-1, parts[tail], tail+1, parts[tail-1]]);
      // A package size such as «25 кг» can be part of the name before a unitless quantity.
      if (!hasUnit || beforeUnit) for (let i = tail; i < Math.min(tail+5, parts.length-1); i++) {
        if (number.test(parts[i]) && parts[i-1] !== '×' && (table || parts.length-i >= 3)) options.push([i, parts[i], i+1, '']);
      }
      for (const [nameEnd, qty, firstPrice, rawUnit] of options) {
        const price = readPrice(qty, parts.slice(firstPrice), rawUnit || /₽|руб/i.test(row));
        if (!price) continue;
        const label = rawUnit.toLowerCase().replace(/\.$/, '').replace(/^м2$/, 'м²').replace(/^м3$/, 'м³')
          .replace(/^штук[аи]?$/, 'шт');
        const u = label.replace(/^лист(а|ов)$/, 'лист');
        detail = ' — ' + qty.replace('.', ',') + (label ? ' '+label : '') + ' × ' +
          (price / 100).toFixed(2).replace('.', ',') + ' ₽' + (u ? '/'+u : '');
        end = nameEnd;
        break;
      }
      if (!detail && !(hasUnit && tail < parts.length) && !(table && numbered)) continue;
      if (!detail && tail === parts.length) end = tail;
      const name = parts.slice(0, end).join(' ').replace(/[,:;–—-]+$/, '').trim();
      if (/[а-яёa-z]{2}/i.test(name) && name.length <= 160 && !/[=×]$/.test(name)) items.add(name + detail);
    }
    return [...items];
  }

  const base='https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/';
  async function read(file,signal){
    const job={shouldStop:()=>signal.aborted};
    let worker,loading,render;
    const items=new Set();
    let partial=false;
    const check=()=>{if(signal.aborted)throw new DOMException('Отменено','AbortError');};
    const release=()=>{
      render?.cancel();
      worker?.terminate().catch(()=>{});
      loading?.destroy().catch(()=>{});
      worker=loading=render=null;
    };
    signal.addEventListener('abort',release,{once:true});
    function collect(text){
      const rows=parseInvoiceItems(text);
      rows.forEach(row=>items.add(row));
      return rows.length;
    }
    async function recognize(canvas){
      try{
        check();
        if(!worker){
          await loadTesseractScript();
          check();
          worker=await window.Tesseract.createWorker('rus',window.Tesseract.OEM.LSTM_ONLY,{errorHandler:()=>{}});
          check();
          await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
        }
        check();
        async function rowsFrom(image){
          const {data}=await worker.recognize(image,{}, {text:true,blocks:true});
          check();
          const lines=CatalogOcr.lines(CatalogOcr.words(data));
          return parseInvoiceItems(lines.length?lines.join('\n'):data.text);
        }
        let rows=await rowsFrom(canvas);
        // A single misread digit can invalidate a line. Retry at another resolution.
        // Never infer a price from a total or replace a validated price.
        if(!rows.length||rows.some(row=>!row.includes(' ₽'))){
          const small=document.createElement('canvas');
          small.width=Math.max(1,Math.round(canvas.width*.72));
          small.height=Math.max(1,Math.round(canvas.height*.72));
          try{
            small.getContext('2d').drawImage(canvas,0,0,small.width,small.height);
            const retry=await rowsFrom(small);
            rows=rows.length?rows.map(row=>{
              if(row.includes(' ₽'))return row;
              const matches=retry.filter(item=>item.startsWith(row+' — ')&&item.includes(' ₽'));
              return matches.length===1?matches[0]:row;
            }):retry;
          }finally{small.width=small.height=0;}
        }
        rows.forEach(row=>items.add(row));
      }finally{canvas.width=canvas.height=0;}
    }
    async function pageItems(page,pdfjs){
      const content=await CatalogPdfImport.readTextContent(page,job);
      check();
      const tokens=CatalogPdfImport.pdfItems(pdfjs,page,content);
      if(collect(CatalogOcr.lines(tokens).join('\n')))return;
      // Scans can have a text header but no searchable rows.
      const size=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(4,2600/Math.max(size.width,size.height))});
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);
      canvas.height=Math.ceil(viewport.height);
      render=page.render({canvasContext:canvas.getContext('2d'),viewport});
      await render.promise;
      render=null;
      await recognize(canvas);
    }
    try{
      check();
      if(invoiceDocumentType(file.name)==='application/pdf'){
        const pdfjs=await import(base+'legacy/build/pdf.min.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc=base+'legacy/build/pdf.worker.min.mjs';
        const data=new Uint8Array(await file.arrayBuffer());
        check();
        loading=pdfjs.getDocument({data,isEvalSupported:false,enableXfa:false,standardFontDataUrl:base+'standard_fonts/',cMapUrl:base+'cmaps/',cMapPacked:true});
        loading.onPassword=()=>{loading?.destroy().catch(()=>{});};
        const pdf=await loading.promise;
        for(let i=1;i<=pdf.numPages;i++){
          check();
          const page=await pdf.getPage(i);
          const before=items.size;
          try{await pageItems(page,pdfjs);}catch(_){check();partial=true;}
          finally{page.cleanup();}
          if(items.size===before)partial=true;
        }
      }else{
        await recognize(await preprocessForOcr(file));
      }
      check();
      return {items:[...items],partial};
    }finally{
      signal.removeEventListener('abort',release);
      release();
    }
  }
  window.InvoiceScan={read,parseInvoiceItems};
})();
// Track only the two live forms. Do not retain a detached draft or write to another object.
;(()=>{
  'use strict';
  const forms=new Map();
  const byId=id=>document.getElementById(id);
  function refresh(editing=false){
    const c=forms.get(editing);
    if(!c||!c.form.isConnected)return;
    const {form,number,description,amount,date,category,type,file,stageHost,summary}=c;
    function mark(field,ok,optional=false){
      if(!field)return;
      const label=form.querySelector('label[for="'+field.id+'"]:not(.photo-upload-label)');
      if(!label)return;
      label.dataset.filled=ok?'yes':'no';
      label.toggleAttribute('data-optional',optional);
      const status=ok?'Заполнено':optional?'Необязательно':'Нужно заполнить';
      label.title=status;
      label.setAttribute('aria-label',label.textContent.trim()+'. '+status);
    }
    const missing=[];
    let total=0;
    function need(ok,name){
      total++;
      if(!ok)missing.push(name);
    }
    const num=!!number.value.trim(),desc=!!description.value.trim();
    mark(number,num,editing||desc);
    mark(description,desc,editing||num);
    if(!editing)need(num||desc,'номер или описание');
    const day=!!date.value&&date.validity.valid;
    mark(date,day);need(day,'дату');
    mark(type,!!type.value);need(type.value,'тип');
    const price=Number(amount.value),cents=Math.round(price*100);
    const valid=price>0&&Number.isSafeInteger(cents)&&price===cents/100;
    mark(amount,valid);need(valid,'сумму');
    const custom=category.value==='__other__'&&!editing;
    mark(category,!!(custom?byId('inv-cat-obj-custom').value:category.value).trim(),true);
    if(editing)mark(byId('invSheet-default-stage'),!!category.value.trim(),true);
    const stage=stageHost?.querySelector('select');
    if(stage){
      mark(stage,!!stage.value);
      need(stage.value,'этап сметы');
    }else if(stageHost&&!stageHost.hidden&&stageHost.textContent.trim()){
      need(false,'этап сметы');
    }
    const payment=!editing&&byId('inv-payment-date-obj');
    if(payment&&!payment.disabled){
      const paid=!!payment.value&&payment.validity.valid;
      mark(payment,paid);need(paid,'дату оплаты');
    }
    const saved=editing?byId('invSheet-photo-wrap').style.display!=='none':
      file.dataset.restored==='saved'&&file.dataset.discardAttachment!=='1';
    const retry=!editing&&file.dataset.restored==='missing'&&!file.files.length&&file.dataset.discardAttachment!=='1';
    mark(file,!!file.files.length||saved,!retry);
    if(retry)need(false,'файл повторно или уберите его');
    const done=total-missing.length;
    const text='Обязательные поля · '+done+' из '+total;
    const note=missing.length?'Укажите '+missing.join(', '):'Все обязательные поля заполнены';
    if(summary.dataset.note===note&&summary.firstChild?.textContent===text)return;
    summary.dataset.complete=missing.length?'no':'yes';
    summary.dataset.note=note;
    const title=document.createElement('strong'),track=document.createElement('span');
    title.textContent=text;
    track.className='invoice-track';
    track.style.setProperty('--filled',Math.round(100*done/total)+'%');
    summary.replaceChildren(title,track,document.createTextNode(note));
  }

  function stop(c){
    c.scan?.abort();
    c.scan=null;
    c.notice.textContent='';
  }
  function skipScan(editing){
    const c=forms.get(editing);
    if(!c?.scan)return true;
    if(!confirm('Распознавание ещё идёт. Сохранить запись без новых позиций из файла?'))return false;
    stop(c);
    return true;
  }
  function unmount(editing){
    const c=forms.get(editing);
    if(!c)return;
    stop(c);
    c.events.abort();
    c.observer.disconnect();
    forms.delete(editing);
  }
  async function scan(c){
    stop(c);
    const {file,description,notice,projectId,actor,editing}=c;
    // Remove only untouched lines from a previous selection in this session.
    if(c.added){
      const lines=description.value.split('\n');
      for(const row of c.added){
        const index=lines.lastIndexOf(row);
        if(index!==-1)lines.splice(index,1);
      }
      description.value=lines.join('\n');
      c.added=null;
      description.dispatchEvent(new Event('input',{bubbles:true}));
    }
    const picked=file.files[0];
    if(!picked||!validInvoiceDocument(picked))return;
    const task=c.scan=new AbortController();
    const current=()=>c.scan===task&&file.isConnected&&file.files[0]===picked&&
      (editing?invSheetCurrentId===c.invoice.id:currentObjectId===projectId)&&
      canAccessConstructionProject(projectId,actor);
    notice.textContent='Распознаём позиции…';
    const timeout=setTimeout(()=>{
      if(current()){stop(c);notice.textContent='Распознавание заняло слишком много времени. Заполните описание вручную.';}
    },90000);
    try{
      const {items,partial}=await window.InvoiceScan.read(picked,task.signal);
      if(!current())return;
      const known=new Set(description.value.split('\n').map(s=>s.trim().toLowerCase()));
      const added=items.filter(s=>!known.has(s.toLowerCase()));
      if(added.length){
        c.added=added;
        const value=description.value;
        description.value=value+(value&&!value.endsWith('\n')?'\n':'')+added.join('\n');
        description.dispatchEvent(new Event('input',{bubbles:true}));
      }
      const missingPrices=items.some(row=>!row.includes(' ₽'));
      notice.textContent=items.length?(partial?'Распознана часть документа. ':'')+
        (missingPrices?'Часть цен не удалось подтвердить. Проверьте описание.':'Проверьте позиции и цены в описании.'):
        'Позиции не распознаны. Проверьте описание.';
    }catch(_){
      if(current())notice.textContent='Не удалось прочитать документ. Описание можно заполнить вручную.';
    }finally{
      clearTimeout(timeout);
      if(c.scan===task)c.scan=null;
    }
  }

  function mount(form,projectId,invoice){
    const editing=!!invoice;
    unmount(editing);
    const field=(key,alt=key)=>byId(editing?'invSheet-'+alt:'inv-'+key+'-obj');
    const c={form,editing,invoice,projectId,actor:{employeeId:session.employeeId,token:session.token,isAdmin:!!session.isAdmin},
      number:field('num','number'),date:field('date'),type:field('type'),amount:field('amount'),
      category:field('cat','category'),description:field('desc'),file:field('photo','photo-input'),
      summary:form.querySelector('[data-invoice-progress]'),notice:form.querySelector('.invoice-scan-note'),
      stageHost:byId(editing?'ecEditInvoice':'ecNewInvoice'),events:new AbortController()};
    forms.set(editing,c);
    const update=()=>refresh(editing);
    const changed=e=>{
      if(!editing)form.dataset.dirty='1';
      if(e.type==='change'&&e.target===c.file)scan(c);
      update();
    };
    for(const event of ['input','change'])form.addEventListener(event,changed,{signal:c.events.signal});
    c.observer=new MutationObserver(update);
    if(c.stageHost)c.observer.observe(c.stageHost,{childList:true,attributes:true,attributeFilter:['hidden']});
    update();
  }
  window.InvoiceEntry={mount,unmount,refresh,skipScan};
})();
/* Owner-only counters for questions in construction objects. */
(() => {
  'use strict';

  const destinationParameter = 'customer-comments';
  const refreshInterval = 30_000;
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  let scope = null;
  let landing = new URL(location.href).searchParams.get(destinationParameter);
  let discussion = null;

  function sessionScope() {
    const owner = isOwner() && session?.token ? session : null;
    if (scope?.token === owner?.token && scope?.employeeId === owner?.employeeId) return scope;
    if (scope) clearTimeout(scope.readTimer);
    discussion = null;
    scope = owner ? { token: owner.token, employeeId: owner.employeeId, counts: new Map(), acknowledged: new Map(),
      pending: new Map(), writing: false, readRetryAt: 0, revision: 0, aggregates: 0, lastRefresh: -Infinity } : null;
    draw(scope?.counts);
    return scope;
  }

  function paintNumber(element, count) {
    const value = count > 99 ? '99+' : String(count);
    element.hidden = count === 0;
    element.textContent = count ? value : '';
    if (count) element.setAttribute('aria-label', `Непрочитанные сообщения заказчиков — ${count}`);
    else element.removeAttribute('aria-label');
  }

  function draw(counts) {
    const total = counts ? [...counts.values()].reduce((sum, count) => sum + count, 0) : 0;
    const badge = document.querySelector('[data-customer-unread-total]');
    if (badge) paintNumber(badge, total);
    for (const element of document.querySelectorAll('[data-customer-unread-project]')) {
      paintNumber(element, counts?.get(element.dataset.customerUnreadProject) || 0);
    }
  }

  function available() {
    return !document.hidden && navigator.onLine !== false;
  }

  function parseCount(row) {
    if (row?.unread_count === null || row?.unread_count === undefined) return null;
    const count = Number(row?.unread_count);
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  }

  async function refresh(force = true) {
    const owner = sessionScope();
    if (!owner || !available() || !state.financialDataReady) return;
    if (owner.refreshing) {
      if (force) owner.refreshAgain = true;
      return owner.refreshing;
    }
    if (!force && Date.now() - owner.lastRefresh < refreshInterval) return;
    owner.lastRefresh = Date.now();
    const revision = owner.revision;
    owner.refreshing = (async () => {
      try {
        const result = await sb.rpc('list_construction_client_unread');
        if (sessionScope() !== owner || result.error || !Array.isArray(result.data)) return;
        if (owner.revision !== revision) {
          owner.refreshAgain = true;
          return;
        }
        const next = new Map();
        for (const row of result.data) {
          const count = parseCount(row);
          if (count && canAccessConstructionProject(row.project_id)) next.set(row.project_id, count);
        }
        const opened = discussion;
        owner.counts = next;
        owner.aggregates++;
        draw(next);
        if (opened?.isCurrent() && (next.get(opened.projectId) || 0) > 0) opened.reload();
      } catch (_) {
        // The last confirmed counts stay visible through a connection loss.
      }
    })();
    try { await owner.refreshing; }
    finally {
      owner.refreshing = null;
      if (sessionScope() === owner && owner.refreshAgain) {
        owner.refreshAgain = false;
        void refresh();
      }
    }
  }

  function scheduleRead(owner, delay = 250) {
    if (!owner.pending.size || owner.readTimer || owner.writing || !available()) return;
    owner.readTimer = setTimeout(() => {
      owner.readTimer = null;
      void writeRead(owner);
    }, Math.max(delay, owner.readRetryAt - Date.now()));
  }

  async function writeRead(owner) {
    if (sessionScope() !== owner || !available() || owner.writing) return;
    owner.writing = true;
    try {
      for (const [projectId, seen] of owner.pending) {
        if (!available() || sessionScope() !== owner) return;
        if (!canAccessConstructionProject(projectId)) {
          owner.pending.delete(projectId);
          continue;
        }
        const group = [...seen].slice(0, 1000);
        if (!group.length) continue;
        const aggregates = owner.aggregates;
        const result = await sb.rpc('mark_construction_client_comments_read', {
          p_project_id: projectId, p_message_ids: group,
        });
        if (sessionScope() !== owner) return;
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        const count = parseCount(row);
        if (result.error || row?.project_id !== projectId || count === null) throw new Error('Unconfirmed read receipt');
        const acknowledged = owner.acknowledged.get(projectId) || new Set();
        for (const id of group) { seen.delete(id); acknowledged.add(id); }
        owner.acknowledged.set(projectId, acknowledged);
        if (!seen.size) owner.pending.delete(projectId);
        if (count) owner.counts.set(projectId, count);
        else owner.counts.delete(projectId);
        owner.revision++;
        draw(owner.counts);
        if (owner.aggregates !== aggregates) void refresh();
      }
    } catch (_) {
      // Exact message IDs can be retried safely after reconnecting.
      owner.readRetryAt = Date.now() + refreshInterval;
    } finally {
      owner.writing = false;
    }
    scheduleRead(owner);
  }

  function seen(projectId, ids) {
    const owner = sessionScope();
    if (!owner || !available() || !canAccessConstructionProject(projectId)) return;
    const pending = owner.pending.get(projectId) || new Set();
    const acknowledged = owner.acknowledged.get(projectId);
    for (const id of ids) {
      if (typeof id === 'string' && uuid.test(id) && !acknowledged?.has(id)) pending.add(id);
    }
    if (!pending.size) return;
    owner.pending.set(projectId, pending);
    scheduleRead(owner);
  }

  function openLanding() {
    if (landing === null || document.readyState === 'loading' || !hasVerifiedAccess()) return;
    const projectId = landing;
    landing = null;
    const url = new URL(location.href);
    url.searchParams.delete(destinationParameter);
    history.replaceState(history.state, '', url);
    const owner = sessionScope();
    if (!owner || !uuid.test(projectId) || !canAccessConstructionProject(projectId)) return;
    owner.destination = projectId;
    openObjectView(projectId);
  }

  function bindDiscussion(projectId, details, isCurrent, reload) {
    const owner = sessionScope();
    if (!owner || !isCurrent()) return;
    discussion = { projectId, isCurrent: () => details.open && isCurrent(), reload };
    draw(owner.counts);
    if (owner.destination !== projectId) return;
    owner.destination = null;
    details.open = true;
    const summary = details.querySelector('summary');
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function update(force = false) {
    const owner = sessionScope();
    if (!owner) return;
    scheduleRead(owner);
    void refresh(force);
  }

  new MutationObserver(() => { sessionScope(); }).observe(document.documentElement,
    { attributes: true, attributeFilter: ['data-access'] });
  window.addEventListener('arhittek-data-ready', () => {
    update();
    queueMicrotask(openLanding);
  });
  document.addEventListener('DOMContentLoaded', () => {
    if (!state.financialDataReady) return;
    update();
    queueMicrotask(openLanding);
  }, { once: true });
  document.addEventListener('visibilitychange', () => { if (available()) update(true); });
  window.addEventListener('focus', () => update());
  window.addEventListener('online', () => update(true));
  setInterval(update, refreshInterval);
  window.ARHITTEKCustomerUnread = { refresh, seen, bindDiscussion, paint: () => draw(sessionScope()?.counts),
    hasLanding: () => isOwner() && uuid.test(landing || '') && canAccessConstructionProject(landing) };
})();
/* Recover one invoice draft by its server ID after a lost response. */
(() => {
  'use strict';
  const pending = new Map();
  const saving = new Set();
  const fields = ['project_id','number','invoice_date','category','item_type','description','amount','photo_url','paid_by_client'];
  const keyFor = projectId => 'arhittek_invoice_pending_v1:'+session.employeeId+':'+projectId;
  const savedPaymentDate = draft => draft.paymentDate || draft.payload.invoice_date;
  function validInvoiceDay(day){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day||''))return false;
    const date=new Date(day+'T00:00:00Z');
    return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===day;
  }
  function remember(key, draft) {
    pending.set(key, draft);
    try { sessionStorage.setItem(key,JSON.stringify(draft)); } catch (_) {}
  }
  function readPending(key) {
    let draft=pending.get(key);
    if (!draft) { try { draft=JSON.parse(sessionStorage.getItem(key)||'null'); } catch (_) {} }
    return draft?.version===1 && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(draft.id) && draft.payload?.project_id ? draft : null;
  }
  function forget(key) { pending.delete(key);try { sessionStorage.removeItem(key); } catch (_) {} }
  function matches(row,payload) {
    return !!row && fields.every(field=>field==='amount'?Number(row[field])===Number(payload[field]):field==='paid_by_client'?!!row[field]===!!payload[field]:String(row[field]||'')===String(payload[field]||''));
  }
  async function existing(draft) {
    const result=await sb.from('invoices').select('id,'+fields.join(',')).eq('id',draft.id).eq('project_id',draft.payload.project_id).maybeSingle();
    if(result.error)throw new Error('Не удалось проверить сохранение накладной. Повторите после восстановления связи.');
    return result.data;
  }
  async function cancelInvoice(button){
    const form=button.closest('.add-invoice-form'),projectId=currentObjectId;
    if(!form?.isConnected||saving.has(projectId)||!canAccessConstructionProject(projectId))return;
    const key=keyFor(projectId),draft=readPending(key);
    if((draft||form.dataset.dirty==='1')&&!confirm('Отменить заполнение? Несохранённые изменения будут потеряны.'))return;
    const actor={employeeId:session.employeeId,token:session.token,isAdmin:!!session.isAdmin};
    const current=()=>form.isConnected&&currentObjectId===projectId&&canAccessConstructionProject(projectId,actor);
    const kind=document.getElementById('inv-type-obj').value;
    saving.add(projectId);
    button.disabled=true;
    try{
      // A lost response is not a failed insert. Never delete or reverse a confirmed row.
      if(draft){
        const row=await existing(draft);
        if(!current())return;
        if(row){
          await loadAll();
          if(!current())return;
          showToast('Запись уже была сохранена. Отменены только несохранённые изменения.');
        }
        forget(key);
      }
      switchObjTab(kind==='Работа'?'works':'materials');
      document.querySelector('#objTabs [aria-pressed="true"]')?.focus();
    }catch(_){
      if(current())showToast('Не удалось проверить сохранение. Черновик оставлен до восстановления связи.');
    }finally{
      saving.delete(projectId);
      button.disabled=false;
    }
  }
  async function addInvoice(projectId) {
    if(saving.has(projectId))return;
    if(!canAccessConstructionProject(projectId)){showToast('Нет доступа к этому объекту');return;}
    const actor={employeeId:session.employeeId,token:session.token,isAdmin:!!session.isAdmin};
    const suffix=document.getElementById('inv-num-obj')?'obj':projectId;
    const value=name=>document.getElementById('inv-'+name+'-'+suffix)?.value||'';
    const category=value('cat');
    const rawAmount=Number(value('amount'));
    let payload={project_id:projectId,number:value('num').trim(),invoice_date:value('date')||null,
      category:category==='__other__'?(document.getElementById('inv-cat-'+suffix+'-custom')?.value||'').trim():category.trim(),
      item_type:value('type'),description:value('desc').trim(),amount:rawAmount,
      photo_url:'',paid_by_client:!!document.getElementById('inv-paid-client-'+suffix)?.checked};
    const attachment=document.getElementById('inv-photo-'+suffix);
    const file=attachment?.files?.[0];
    if(file&&!validInvoiceDocument(file)){showToast(invoiceDocumentMessage);return;}
    const key=keyFor(projectId);
    let draft=readPending(key);
    let budgetExpense=actor.isAdmin&&!payload.paid_by_client&&(document.getElementById('inv-budget-expense-'+suffix)?.checked??true);
    const paymentField=suffix==='obj'?window.syncConstructionInvoicePaymentDate?.():null;
    let paymentDate=budgetExpense?(paymentField?paymentField.value:payload.invoice_date):null;
    if(draft&&!payload.number&&!payload.description&&!value('amount')){
      payload={...draft.payload};
      budgetExpense=actor.isAdmin&&draft.budgetExpense===true;
      paymentDate=budgetExpense?savedPaymentDate(draft):null;
    }
    if(!payload.description&&!payload.number){showToast('Введите описание или номер накладной');return;}
    if(!Number.isFinite(payload.amount)||payload.amount<=0){showToast('Укажите положительную сумму');return;}
    if(!Number.isSafeInteger(Math.round(payload.amount*100))||payload.amount!==Math.round(payload.amount*100)/100){showToast('Введите сумму с точностью до копейки');return;}
    if(!validInvoiceDay(payload.invoice_date)){showToast('Укажите дату накладной');return;}
    const estimate=window.ARHITTEKEstimate?.choice(projectId);
    if(estimate===false)return;
    const firstPaymentDay=paymentField?.start;
    if(budgetExpense&&(!validInvoiceDay(paymentDate)||paymentDate>financeToday()||(firstPaymentDay&&paymentDate<firstPaymentDay))){
      showToast(firstPaymentDay?'Укажите фактическую дату оплаты с '+fmtDate(firstPaymentDay)+' по сегодня или отключите списание из бюджета.':'Укажите фактическую дату оплаты не позднее сегодняшнего дня.');
      document.getElementById('inv-payment-date-'+suffix)?.focus();
      return;
    }
    if(window.InvoiceEntry?.skipScan(false)===false)return;
    const cancel=document.querySelector('.add-invoice-form [data-invoice-cancel]');
    if(cancel)cancel.disabled=true;
    let persisted=false;
    let restoredOriginal=false;
    let paymentChanged=false;
    saving.add(projectId);
    showToast('Сохранение…');
    try {
      let row=draft?await existing(draft):null;
      if(row){
        if(!matches(row,draft.payload))throw new Error('Запись с этим номером изменилась. Проверьте накладную в истории.');
        restoredOriginal=!matches(row,{...payload,photo_url:row.photo_url});
        paymentChanged=!!draft.budgetExpense!==budgetExpense||(budgetExpense&&savedPaymentDate(draft)!==paymentDate);
      }else{
        const retainPrevious=!file && draft?.fileName && attachment?.dataset.discardAttachment!=='1';
        if(retainPrevious && !draft.payload.photo_url)throw new Error('Повторно выберите документ '+draft.fileName+' или уберите его из накладной');
        const sameFile=retainPrevious || (file && draft?.fileName===file.name && draft.fileSize===file.size && draft.fileModified===file.lastModified);
        draft={version:1,id:draft?.id||crypto.randomUUID(),budgetExpense,paymentDate,estimate,payload:{...payload,photo_url:sameFile?draft?.payload.photo_url||'':''},
          fileName:retainPrevious?draft.fileName:file?.name||'',fileSize:retainPrevious?draft.fileSize:file?.size||0,fileModified:retainPrevious?draft.fileModified:file?.lastModified||0};
        remember(key,draft);
        if(file&&!draft.payload.photo_url){
          draft.payload.photo_url=await uploadInvoiceDocument(file,projectId+'/'+draft.id+'.jpg',()=>canAccessConstructionProject(projectId,actor));
          remember(key,draft);
        }
        if(!canAccessConstructionProject(projectId,actor))throw new Error('Сеанс или доступ к объекту изменился');
        let result;
        try {
          result=draft.estimate?await sb.rpc('save_estimated_invoice',{
            p_id:draft.id,p_row_id:draft.estimate.id,p_mode:draft.budgetExpense?'paid':'insert',
            p_invoice:draft.budgetExpense?{...draft.payload,payment_date:draft.paymentDate}:draft.payload
          }):draft.budgetExpense?
            await sb.rpc('save_paid_construction_invoice',{p_id:draft.id,p_invoice:{...draft.payload,payment_date:draft.paymentDate}}):
            await sb.from('invoices').insert({id:draft.id,...draft.payload}).select('id,'+fields.join(',')).single();
        } catch (error) { result={error}; }
        if((draft.budgetExpense||draft.estimate)&&/^(22|23|40|42)/.test(result.error?.code||'')){
          throw new Error(result.error.message||'Проверьте сумму и остаток бюджета объекта.');
        }
        row=!result.error&&result.data?.id===draft.id?result.data:await existing(draft);
        if(!row)throw new Error('Сохранение пока не подтверждено. Повтор сохранит тот же номер накладной.');
        if(!matches(row,draft.payload))throw new Error('Сервер сохранил первоначальную версию. Проверьте её в истории перед изменением.');
      }
      persisted=true;
      forget(key);
      if(!canAccessConstructionProject(projectId,actor))throw new Error('Накладная сохранена. Сеанс или доступ изменился');
      if(!(state.invoices||[]).some(invoice=>invoice.id===row.id))state.invoices.push(row);
      const project=state.projects.find(item=>item.id===projectId);
      await logAudit('project',projectId,project?.name||'','update',{invoice_added:{old:null,new:row.number+' — '+row.description+' — '+fmtMoney(row.amount)}});
      await loadAll();
      if(currentObjectId===projectId){
        const current=state.projects.find(item=>item.id===projectId);
        if(current)renderObjectSummary(current);
        renderObjTabContent();
        if(restoredOriginal){
          openInvoiceSheet(row.id);
          const edited={number:payload.number,date:payload.invoice_date,type:payload.item_type,amount:payload.amount,category:payload.category,desc:payload.description};
          Object.entries(edited).forEach(([field,value])=>{const input=document.getElementById('invSheet-'+field);if(input)input.value=value||'';});
          window.ARHITTEKEstimate?.refreshDefaults?.();
          const paid=document.getElementById('invSheet-paid-client');if(paid)paid.checked=payload.paid_by_client;
          window.InvoiceEntry?.refresh(true);
        }
      }
      if(paymentChanged){
        showToast('Ранее сохранён первоначальный вариант. Проверьте фактическую дату в истории оплаты.');
      }else if(restoredOriginal){
        showToast('Ранее сохранена первоначальная накладная на '+fmtMoney(row.amount)+'. Ваши изменения открыты для редактирования и ещё не сохранены.');
      }else{
        showToast(draft.budgetExpense?'Накладная сохранена. Из бюджета списано '+fmtMoney(row.amount):'Накладная сохранена');
      }
    }catch(error){
      console.error(error);
      showToast(persisted?'Накладная сохранена. Не удалось обновить объект — обновите страницу':error.message||'Ошибка сохранения');
    }finally{saving.delete(projectId);if(cancel)cancel.disabled=false;}
  }

  function restoreInvoiceDraft(){
    if(!session?.employeeId||!currentObjectId)return;
    const draft=readPending(keyFor(currentObjectId));if(!draft)return;
    const suffix=document.getElementById('inv-num-obj')?'obj':currentObjectId;
    const map={num:'number',date:'invoice_date',cat:'category',type:'item_type',desc:'description',amount:'amount'};
    for(const [field,key]of Object.entries(map)){
      const input=document.getElementById('inv-'+field+'-'+suffix);
      if(input&&!input.dataset.invoiceDraftRestored){
        const value=draft.payload[key]??'';
        // The estimate lookup may finish after restoration. Keep the saved label
        // selectable until the complete list arrives, including manual categories.
        if(field==='cat'&&value&&input.tagName==='SELECT'&&!input.hidden&&
           !Array.from(input.options).some(option=>option.value===value)){
          input.add(new Option(value,value));
        }
        input.value=value;input.dataset.invoiceDraftRestored='1';
      }
    }
    const paid=document.getElementById('inv-paid-client-'+suffix);if(paid)paid.checked=!!draft.payload.paid_by_client;
    const stage=document.getElementById('inv-estimate-'+suffix);
    if(stage&&draft.estimate?.id&&!stage.value&&!stage.dataset.changed){
      stage.value=draft.estimate.id;
      if(stage.value)stage.dispatchEvent(new Event('change',{bubbles:true}));
    }
    const expense=document.getElementById('inv-budget-expense-'+suffix);if(expense)expense.checked=draft.budgetExpense===true;
    document.getElementById('inv-budget-expense-wrap-'+suffix)?.toggleAttribute('hidden',!!draft.payload.paid_by_client);
    const paymentDate=document.getElementById('inv-payment-date-'+suffix);
    if(paymentDate&&draft.paymentDate&&!paymentDate.dataset.invoiceDraftRestored){
      paymentDate.dataset.invoiceDraftRestored='1';
      paymentDate.dataset.manual='1';
      paymentDate.value=draft.paymentDate;
    }
    if(suffix==='obj')window.syncConstructionInvoicePaymentDate?.();
    const attachment=document.getElementById('inv-photo-'+suffix);
    const status=document.getElementById('inv-photo-status-'+suffix);
    if(draft.fileName && status && attachment && !attachment.files.length && attachment.dataset.discardAttachment!=='1' && !status.childNodes.length){
      const remove=document.createElement('button');
      remove.type='button';remove.textContent='Убрать';
      attachment.dataset.restored=draft.payload.photo_url?'saved':'missing';
      remove.onclick=()=>{
        attachment.dataset.discardAttachment='1';
        delete attachment.dataset.restored;
        status.replaceChildren();
        window.InvoiceEntry?.refresh();
      };
      status.append(document.createTextNode(draft.fileName+(draft.payload.photo_url?' · ':' · Выберите файл повторно · ')),remove);
    }
    window.InvoiceEntry?.refresh();
    const anchor=document.getElementById('inv-num-'+suffix);
    if(anchor&&!document.getElementById('invoice-pending-notice')){
      const note=document.createElement('p');note.id='invoice-pending-notice';note.className='note';note.setAttribute('role','status');note.textContent='Предыдущая попытка сохранения не подтверждена. Нажмите «Добавить», чтобы проверить её; повторная накладная не создастся.';anchor.before(note);
    }
  }
  const renderTabs=window.renderObjTabContent;
  window.renderObjTabContent=function(){
    window.InvoiceEntry?.unmount(false);
    const result=renderTabs.apply(this,arguments);
    restoreInvoiceDraft();
    return result;
  };

  // The owner publishes the existing card for the customer's account.
  let portalGeneration=0;
  let maskPortalAccount=null;
  let portalPreview=null;
  let mountedPortal=null;
  const objectView=document.getElementById('view-object');
  const maskPortalSecrets=()=>maskPortalAccount?.();
  document.addEventListener('visibilitychange',()=>{if(document.hidden)maskPortalSecrets();});
  window.addEventListener('pagehide',()=>{maskPortalSecrets();closePortalPreview(false);});
  const portalPrivacyObserver=new MutationObserver(()=>{
    if(!isOwner()||(objectView&&!objectView.classList.contains('active')))maskPortalSecrets();
    if(portalPreview&&!portalPreview.isCurrent())closePortalPreview(false);
  });
  portalPrivacyObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-access']});
  if(objectView)portalPrivacyObserver.observe(objectView,{attributes:true,attributeFilter:['class']});

  async function revokePreviewGrant(client,grantId){
    try{await client.rpc('revoke_construction_client_grant',{p_grant_id:grantId});}catch(_){/* The preview grant expires shortly. */}
  }

  function closePortalPreview(restoreFocus=true){
    const preview=portalPreview;
    if(!preview)return;
    portalPreview=null;
    preview.dialog.querySelector('iframe')?.remove();
    if(preview.dialog.open&&typeof preview.dialog.close==='function')preview.dialog.close();
    preview.dialog.remove();
    if(preview.grantId)void revokePreviewGrant(preview.client,preview.grantId);
    if(!restoreFocus||!preview.isCurrent())return;
    const trigger=document.querySelector('#obj-client-access [data-preview]');
    trigger?.focus({preventScroll:true});
    if(window.scrollX!==preview.scrollX||window.scrollY!==preview.scrollY){
      window.scrollTo({left:preview.scrollX,top:preview.scrollY,behavior:'instant'});
    }
  }

  async function openPortalPreview(projectId,token){
    if(portalPreview)return;
    maskPortalSecrets();
    const dialog=document.createElement('dialog');
    dialog.id='owner-customer-preview';
    dialog.setAttribute('aria-labelledby','owner-customer-preview-title');
    dialog.setAttribute('aria-modal','true');
    dialog.innerHTML='<div class="owner-preview-bar"><button type="button" class="btn btn-secondary" data-preview-back autofocus>'+
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
      '<path d="M19 12H5m7-7-7 7 7 7"/></svg>Назад</button><h2 id="owner-customer-preview-title">Просмотр как заказчик</h2></div>'+
      '<div class="owner-preview-content"><p role="status">Открываем кабинет заказчика…</p></div>';
    const preview={dialog,client:sb,projectId,grantId:null,scrollX:window.scrollX,scrollY:window.scrollY,
      isCurrent:()=>session?.token===token&&isOwner()&&currentObjectId===projectId&&
        (!objectView||objectView.classList.contains('active'))&&canAccessConstructionProject(projectId)};
    portalPreview=preview;
    const back=dialog.querySelector('[data-preview-back]');
    const content=dialog.querySelector('.owner-preview-content');
    const feedback=content.querySelector('p');
    const close=()=>{if(portalPreview===preview)closePortalPreview();};
    const escape=event=>{
      if(event.key!=='Escape'||event.defaultPrevented||event.currentTarget.querySelector?.('dialog[open]'))return;
      event.preventDefault();close();
    };
    back.addEventListener('click',close);
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    dialog.addEventListener('close',close);
    dialog.addEventListener('keydown',escape);
    document.body.append(dialog);
    if(typeof dialog.showModal==='function')dialog.showModal();
    else dialog.setAttribute('open','');
    back.focus({preventScroll:true});
    try{
      const grant=await portalRpc('issue_construction_client_preview',{p_project_id:projectId});
      if(portalPreview!==preview||!preview.isCurrent()){
        if(portalPreview===preview)closePortalPreview(false);
        if(grant.grant_id)void revokePreviewGrant(preview.client,grant.grant_id);
        return;
      }
      preview.grantId=grant.grant_id;
      if(!preview.grantId||typeof grant.access!=='string'||!/^[a-f0-9]{64}$/.test(grant.access)
        ||typeof grant.scope_ref!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(grant.scope_ref)){
        throw new Error('Invalid customer preview grant');
      }
      const url=new URL('client-portal.html?preview=1',location.href);
      const frame=document.createElement('iframe');
      frame.title='Кабинет заказчика';
      frame.referrerPolicy='no-referrer';
      frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-downloads');
      frame.addEventListener('load',()=>{
        const frameDocument=frame.contentDocument;
        if(portalPreview!==preview||!preview.isCurrent()||frameDocument?.URL!==url.href)return;
        frameDocument.addEventListener('keydown',escape);
        frame.contentWindow.postMessage({
          type:'arhittek-owner-preview',access:grant.access,ownerSession:token,scopeRef:grant.scope_ref
        },url.origin);
      },{once:true});
      frame.src=url.href;
      content.replaceChildren(frame);
    }catch(_){
      if(portalPreview===preview){
        feedback.textContent='Не удалось открыть предпросмотр. Закройте его и попробуйте снова.';
        content.replaceChildren(feedback);
      }
    }
  }

  function accountPasswordField(editable,hasAccount){
    const label=editable&&hasAccount?'Новый пароль заказчика':'Пароль заказчика';
    const attributes=editable?'name="password" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="done" maxlength="72"'+
      (hasAccount?' placeholder="Оставить текущий"':' required minlength="8"'):'readonly aria-readonly="true" placeholder="••••••••" autocomplete="off"';
    return '<div class="field"><label for="client-account-password">'+label+'</label><div style="position:relative">'+
      '<input id="client-account-password" type="password" style="padding-inline-end:52px;min-height:44px;font-size:16px" '+attributes+'>'+
      '<button type="button" data-account-password-eye aria-controls="client-account-password" aria-label="Показать пароль" title="Показать пароль" aria-pressed="false" '+
      'style="position:absolute;inset-inline-end:0;top:50%;transform:translateY(-50%);display:grid;place-items:center;width:46px;height:44px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--text)">'+
      '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
      '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.6"/><path data-eye-slash d="m4 4 16 16" style="display:none"/></svg></button></div></div>';
  }

  function setAccountPasswordVisibility(input,button,visible){
    const label=visible?'Скрыть пароль':'Показать пароль';
    const restoreCursor=document.activeElement===input;
    const start=input.selectionStart,end=input.selectionEnd;
    input.type=visible?'text':'password';
    if(restoreCursor&&start!==null)input.setSelectionRange(start,end);
    button.setAttribute('aria-label',label);button.title=label;
    button.setAttribute('aria-pressed',String(visible));
    button.querySelector('[data-eye-slash]').style.display=visible?'':'none';
  }

  const expiryLabel=value=>new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'});
  async function portalRpc(name,args,collection=false){
    const result=await sb.rpc(name,args);
    if(result.error)throw new Error(result.error.message||'Не удалось изменить доступ заказчика');
    if(collection){
      if(!Array.isArray(result.data))throw new Error('Не удалось получить сообщения.');
      return result.data;
    }
    const data=Array.isArray(result.data)?result.data[0]:result.data;
    if(data===null||data===undefined)throw new Error('Не удалось проверить ответ. Обновите доступ перед повтором.');
    return data;
  }
  function mountPortal(project){
    if(!session?.isAdmin||!project?.id||!canAccessConstructionProject(project.id))return;
    const generation=++portalGeneration,token=session.token;
    const panel=document.createElement('section');panel.id='obj-client-access';panel.className='card';
    panel.innerHTML='<h3>Доступ заказчика</h3><p class="note" role="status">Загрузка настроек доступа…</p>';
    document.getElementById('objSummary')?.append(panel);
    const active=()=>generation===portalGeneration&&session?.token===token&&session?.isAdmin&&currentObjectId===project.id&&panel.isConnected;
    const ownerActive=()=>active()&&isOwner()&&!document.hidden&&(!objectView||objectView.classList.contains('active'));
    let settings=null,busy=false,settingsRead=0;
    let linkTerm=null,linkDate='',messagesPanel=null,editingAccount=false,maskAccount=null;
    maskPortalAccount=()=>maskAccount?.();
    const completed=()=>settings?.completed??(findStatus(project.status_id)?.name==='Завершён');
    const accountAvailable=account=>!!account?.login&&(account.expires_at===null||Date.parse(account.expires_at)>Date.now());
    function notice(message){if(!active())return;let node=panel.querySelector('[data-access-status]');if(!node){node=document.createElement('p');node.className='note';node.dataset.accessStatus='';node.setAttribute('role','status');panel.append(node);}node.textContent=message;}
    async function copyPortalLink(input,message){
      try{await navigator.clipboard.writeText(input.value);notice(message);}
      catch(_){input.hidden=false;input.focus();input.select();notice('Ссылка выделена для копирования');}
    }
    function syncButtons(){
      panel.querySelectorAll('button,[data-link-term],[data-link-date],[data-client-account] input').forEach(control=>{
        if(control.closest('[data-client-messages]'))return;
        const requiresPortal=control.matches('[data-preview],[data-link-term],[data-link-date]')||(control.closest('[data-client-account]')&&!control.matches('[data-revoke-account]'));
        control.disabled=busy||!!(requiresPortal&&!settings?.portal_enabled);
      });
    }
    function selectedDeadline(term,date){
      if(term.value==='completion')return null;
      if(term.value==='current'&&accountAvailable(settings.account))return settings.account.expires_at;
      if(term.value==='date'){
        const end=Date.parse(date.value+'T23:59:59.999+03:00');
        if(date.checkValidity()&&end>Date.now())return new Date(end).toISOString();
        notice('Укажите сегодняшний или более поздний день.');date.focus();return undefined;
      }
      if(['7','30','90'].includes(term.value))return new Date(Date.now()+Number(term.value)*86400000).toISOString();
      notice('Выберите срок доступа.');term.focus();return undefined;
    }
    async function noticeAfterRefresh(message){
      try{await refresh();}catch(_){message+=' Настройки доступа пока не обновились.';}
      if(!completed())notice(message);
    }
    function bindAccount(form,term,date){
      if(!form)return;
      const login=form.querySelector('#client-account-login'),password=form.querySelector('#client-account-password');
      const account=settings.account,available=accountAvailable(account),editable=!account||editingAccount;
      const eye=form.querySelector('[data-account-password-eye]');
      let revealGeneration=0;
      const mask=()=>{
        revealGeneration++;
        if(!editable||!active()||!isOwner())password.value='';
        setAccountPasswordVisibility(password,eye,false);
      };
      maskAccount=mask;
      login.value=account?.login||'';
      eye.addEventListener('pointerdown',event=>{if(editable&&document.activeElement===password)event.preventDefault();});
      eye.onclick=()=>{
        if(!ownerActive()||busy||!settings.portal_enabled)return;
        if(password.type==='text'){mask();return;}
        if(editable){setAccountPasswordVisibility(password,eye,true);return;}
        const requestGeneration=++revealGeneration;
        perform(async()=>{
          let credentials;
          try{credentials=await portalRpc('get_construction_client_credentials',{p_project_id:project.id});}
          catch(_){if(ownerActive()&&requestGeneration===revealGeneration)notice('Не удалось показать сохранённый пароль. Попробуйте ещё раз.');return;}
          if(!ownerActive()||!form.isConnected||requestGeneration!==revealGeneration)return;
          if(credentials.login!==account.login){notice('Данные входа изменились. Обновите карточку объекта.');return;}
          if(credentials.password===null){notice('Старый пароль можно заменить. Новый пароль будет доступен для просмотра.');return;}
          if(typeof credentials.password!=='string'||!credentials.password){notice('Не удалось показать сохранённый пароль.');return;}
          password.value=credentials.password;
          setAccountPasswordVisibility(password,eye,true);notice('');
        });
      };
      form.querySelector('[data-edit-account]')?.addEventListener('click',()=>{
        if(!ownerActive()||busy||!settings.portal_enabled)return;
        editingAccount=true;draw();panel.querySelector('#client-account-login')?.focus();
      });
      form.querySelector('[data-cancel-account]')?.addEventListener('click',()=>{
        if(!ownerActive()||busy)return;
        password.value='';editingAccount=false;draw();panel.querySelector('[data-edit-account]')?.focus();
      });
      if(account){
        form.querySelector('[data-account-state]').textContent=available?
          (account.expires_at===null?'Вход доступен до завершения объекта.':'Вход доступен до '+expiryLabel(account.expires_at)+' (МСК).'):
          'Срок входа истёк.';
      }
      if(available){
        const link=form.querySelector('[data-install-url]');
        link.value=new URL('client-portal.html?install=1',location.href).href;
        form.querySelector('[data-copy-installer]').onclick=()=>copyPortalLink(link,'Ссылка для установки скопирована. Передайте заказчику логин и пароль для входа.');
      }
      form.querySelector('[data-revoke-account]')?.addEventListener('click',()=>{
        if(!ownerActive()||busy)return;
        mask();
        perform(async()=>{
          await portalRpc('revoke_construction_client_account',{p_project_id:project.id});
          if(!active()||!isOwner())return;
          settings={...settings,account:null};linkTerm='completion';editingAccount=false;draw();
          await noticeAfterRefresh('Вход по логину и паролю закрыт.');
        });
      });
      form.onsubmit=event=>{
        event.preventDefault();
        if(!editable||busy||!ownerActive()||!settings.portal_enabled)return;
        const chosenLogin=login.value.trim(),chosenPassword=password.value;
        if(!/^[a-z0-9._-]{3,48}$/i.test(chosenLogin)){
          notice('Логин должен содержать от 3 до 48 знаков. Подойдут латинские буквы, цифры, точка, дефис и подчёркивание.');login.focus();return;
        }
        if((!account||chosenPassword)&&([...chosenPassword].length<8||new TextEncoder().encode(chosenPassword).length>72)){
          notice('Пароль должен содержать не менее 8 символов. Слишком длинный пароль сократите.');password.focus();return;
        }
        const expiresAt=selectedDeadline(term,date);
        if(expiresAt===undefined)return;
        mask();
        perform(async()=>{
          const saved=await portalRpc('configure_construction_client_account',{
            p_project_id:project.id,p_login:chosenLogin,p_password:chosenPassword||null,p_expires_at:expiresAt
          });
          password.value='';
          if(!active()||!isOwner())return;
          settings={...settings,account:saved};linkTerm=saved.expires_at===null?'completion':'current';editingAccount=false;draw();
          await noticeAfterRefresh('Данные входа сохранены.');
        });
      };
    }
    function createMessagesPanel(){
      const details=document.createElement('details');
      details.dataset.clientMessages='';
      details.style.marginTop='16px';
      details.innerHTML='<summary>Вопросы заказчика <span class="customer-unread" role="img" hidden></span></summary><div data-message-list role="list"></div>'+
        '<p class="note" data-message-status role="status"></p>'+
        '<form data-reply-form><div class="field"><label for="client-reply-body">Ответ заказчику</label>'+
        '<p class="note" data-reply-target hidden></p><textarea id="client-reply-body" rows="3" required></textarea></div>'+
        '<button type="submit" class="client-access-action" data-send-reply>Отправить ответ</button>'+
        '<button type="button" class="client-access-action" data-clear-reply hidden>Ответить без привязки</button></form>'+
        '<button type="button" class="client-access-action" data-refresh-messages>Обновить сообщения</button>';
      const list=details.querySelector('[data-message-list]');
      details.querySelector('.customer-unread').dataset.customerUnreadProject=project.id;
      const status=details.querySelector('[data-message-status]');
      const form=details.querySelector('form'),body=form.querySelector('textarea');
      const replyTarget=form.querySelector('[data-reply-target]'),clearTarget=form.querySelector('[data-clear-reply]');
      const send=form.querySelector('[data-send-reply]'),reload=details.querySelector('[data-refresh-messages]');
      const canReply=()=>active()&&!completed()&&settings.published&&settings.portal_enabled;
      let messages=[],target=null,pending=false,replyDraft=null,scanFrame=0;
      const unread=window.ARHITTEKCustomerUnread;
      const reading=()=>ownerActive()&&details.open;
      const intersecting=new Set();
      function reportVisible(){
        scanFrame=0;
        if(!unread||!reading()||document.querySelector('dialog[open],.sheet-overlay.active')||
          document.getElementById('invoiceSheetOverlay')?.style.display==='flex')return;
        const viewport=window.visualViewport;
        const top=viewport?.offsetTop||0,bottom=top+(viewport?.height||innerHeight);
        const header=document.querySelector('header')?.getBoundingClientRect();
        const visibleTop=header?.top<=top+1?Math.max(header.bottom,top):top;
        const nav=document.querySelector('.bottom-nav')?.getBoundingClientRect();
        const visibleBottom=nav?.width>(viewport?.width||innerWidth)/2&&nav.bottom>=bottom-40&&nav.top>top?Math.min(nav.top,bottom):bottom;
        const ids=[];
        const rows=observer?intersecting:list.querySelectorAll('[data-customer-message-id]');
        for(const row of rows){
          const rect=row.getBoundingClientRect();
          const visible=Math.min(rect.bottom,visibleBottom)-Math.max(rect.top,visibleTop);
          if(rect.width>0&&rect.height>0&&visible>=Math.min(24,rect.height))ids.push(row.dataset.customerMessageId);
        }
        if(ids.length)unread.seen(project.id,ids);
      }
      function scheduleScan(){if(!scanFrame&&reading())scanFrame=requestAnimationFrame(reportVisible);}
      const observer='IntersectionObserver' in window?new IntersectionObserver(entries=>{
        for(const entry of entries){
          if(entry.isIntersecting&&list.contains(entry.target))intersecting.add(entry.target);
          else intersecting.delete(entry.target);
        }
        scheduleScan();
      }):null;
      window.addEventListener('scroll',scheduleScan,{passive:true});
      window.visualViewport?.addEventListener('resize',scheduleScan);
      document.addEventListener('visibilitychange',scheduleScan);
      function dispose(){
        observer?.disconnect();
        cancelAnimationFrame(scanFrame);
        window.removeEventListener('scroll',scheduleScan);
        window.visualViewport?.removeEventListener('resize',scheduleScan);
        document.removeEventListener('visibilitychange',scheduleScan);
      }
      function invoiceLabel(invoiceId){
        const invoice=state.invoices?.find(row=>row.id===invoiceId&&row.project_id===project.id);
        return invoice?.number?'Накладная № '+invoice.number:'Накладная';
      }
      function selectTarget(message){
        target=message;replyTarget.hidden=clearTarget.hidden=!target;
        replyTarget.textContent=target?(target.invoice_id?'Ответ · '+invoiceLabel(target.invoice_id):'Ответ на вопрос заказчика'):'';
      }
      function sync(){
        form.hidden=!canReply();
        reload.disabled=pending;
        for(const control of [send,clearTarget,body,...list.querySelectorAll('button')])control.disabled=pending||!canReply();
      }
      function render(){
        observer?.disconnect();
        intersecting.clear();
        list.replaceChildren();
        for(const message of messages){
          const row=document.createElement('article');row.className='client-access-entry';row.setAttribute('role','listitem');
          const copy=document.createElement('div');copy.style.minWidth='0';
          const author=document.createElement('strong');author.textContent=message.role==='company'?'ARHITTEK':'Заказчик';
          const date=document.createElement('div');date.className='note';date.textContent=expiryLabel(message.created_at)+(message.invoice_id?' · '+invoiceLabel(message.invoice_id):'');
          const line=document.createElement('p');line.style.whiteSpace='pre-wrap';line.style.overflowWrap='anywhere';line.textContent=message.body;
          copy.append(author,date,line);row.append(copy);
          if(message.role==='customer'&&canReply()){
            const reply=document.createElement('button');reply.type='button';reply.className='client-access-action';reply.textContent='Ответить';
            reply.addEventListener('click',()=>{selectTarget(message);body.focus();});row.append(reply);
          }
          list.append(row);
          if(message.role==='customer'&&typeof message.id==='string'){
            row.dataset.customerMessageId=message.id;
            observer?.observe(row);
          }
        }
        sync();
        scheduleScan();
      }
      async function loadMessages(){
        if(pending||!active())return;
        pending=true;status.textContent='Загрузка сообщений…';sync();
        try{
          const result=await portalRpc('get_construction_client_messages',{p_project_id:project.id},true);
          if(!active())return;
          messages=result;render();status.textContent=messages.length?'':'Вопросов пока нет.';
        }catch(error){if(active())status.textContent=error.message;}
        finally{pending=false;if(active())sync();}
      }
      clearTarget.onclick=()=>{selectTarget(null);body.focus();};
      reload.onclick=loadMessages;
      details.addEventListener('toggle',()=>{
        if(!details.open)return;
        void loadMessages();
        scheduleScan();
      });
      form.onsubmit=async event=>{
        event.preventDefault();
        if(pending||!canReply())return;
        const message=body.value.trim();
        if(!message||[...message].length>2000){status.textContent='Введите ответ до 2 000 символов.';body.focus();return;}
        const targetId=target?.id??null,invoiceId=target?.invoice_id??null;
        if(replyDraft?.message!==message||replyDraft?.targetId!==targetId){
          replyDraft={message,targetId,id:crypto.randomUUID()};
        }
        pending=true;status.textContent='Отправляем ответ…';sync();
        try{
          const reply=await portalRpc('post_construction_client_reply',{
            p_project_id:project.id,p_message_id:replyDraft.id,p_body:message,p_invoice_id:invoiceId
          });
          if(!active())return;
          replyDraft=null;messages.push(reply);body.value='';selectTarget(null);render();status.textContent='Ответ сохранён в кабинете заказчика.';
        }catch(error){if(active())status.textContent=error.message;}
        finally{pending=false;if(active())sync();}
      };
      const reloadOpen=()=>{if(reading()&&!form.contains(document.activeElement)&&!body.value)void loadMessages();};
      return {element:details,render,dispose,reloadOpen};
    }
    function showMessages(){
      if(!Object.hasOwn(settings,'account'))return;
      if(!messagesPanel)messagesPanel=createMessagesPanel();
      panel.append(messagesPanel.element);messagesPanel.render();
      window.ARHITTEKCustomerUnread?.bindDiscussion(project.id,messagesPanel.element,ownerActive,messagesPanel.reloadOpen);
    }
    function draw(){
      if(!active())return;
      maskAccount?.();maskAccount=null;
      if(portalPreview?.projectId===project.id&&(!settings.published||!settings.portal_enabled||completed()))closePortalPreview(false);
      if(completed()){
        panel.innerHTML='<h3>Доступ заказчика</h3><p class="note" role="status">Объект завершён. Доступ заказчика закрыт.</p>';
        showMessages();
        return;
      }
      const account=settings.account,customTerm=accountAvailable(account)&&account.expires_at!==null;
      const showAccount=isOwner()&&settings.published&&Object.hasOwn(settings,'account');
      const editAccount=!account||editingAccount;
      if(linkTerm===null||(linkTerm==='current'&&!customTerm))linkTerm=customTerm?'current':'completion';
      panel.innerHTML='<h3>Доступ заказчика</h3><p class="note">Заказчик увидит этот объект в режиме просмотра. В кабинете доступны поступления, расходы по накладным и работам, остаток бюджета, начисленный, выплаченный и оставшийся гонорар, этапы и опубликованные документы. Данные команды и общий баланс компании скрыты.</p>'+
        (!settings.portal_enabled?'<p class="note">Кабинет заказчика ещё не включён.</p>':'')+
        (showAccount?'<div class="field" style="margin:12px 0"><label for="client-link-term">Срок доступа</label><select id="client-link-term" data-link-term>'+
          (customTerm?'<option value="current">Текущий срок</option>':'')+'<option value="completion">До завершения объекта</option><option value="7">7 дней</option><option value="30">30 дней</option><option value="90">90 дней</option><option value="date">До даты</option></select></div>'+
          '<div class="field" style="margin:12px 0" data-link-date-field hidden><label for="client-link-date">Последний день доступа (МСК)</label><input id="client-link-date" data-link-date type="date" required></div>'+
          '<p class="note">Доступ закрывается при завершении объекта.</p>':'')+
        (showAccount?'<form data-client-account autocomplete="off" novalidate><h4>Приложение заказчика</h4>'+
          '<p class="note" data-account-state></p><div class="field-row">'+
          '<div class="field"><label for="client-account-login">Логин заказчика</label><input id="client-account-login" name="login" type="text" style="min-height:44px;font-size:16px" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="48" '+(editAccount?'required enterkeyhint="next"':'readonly')+'></div>'+
          accountPasswordField(editAccount,!!account)+'</div>'+
          (editAccount?'<p class="note">'+(account?'Оставьте поле пароля пустым, чтобы сохранить текущий пароль. После смены данных заказчик войдёт заново.':'Пароль от 8 символов.')+'</p>':'')+
          '<div class="client-access-actions">'+(editAccount?'<button type="submit" class="client-access-action">'+(account?'Сохранить изменения':'Сохранить данные входа')+'</button>':
            '<button type="button" class="client-access-action" data-edit-account>Изменить данные входа</button>')+
          (account&&editAccount?'<button type="button" class="client-access-action" data-cancel-account>Отмена</button>':'')+
          (account?'<button type="button" class="client-access-action client-access-danger" data-revoke-account>Закрыть вход по паролю</button>':'')+'</div>'+
          (accountAvailable(account)?'<div class="field client-access-install"><input type="text" readonly hidden data-install-url aria-label="Ссылка для установки приложения заказчика">'+
            '<button type="button" class="client-access-action client-access-primary" data-copy-installer>Копировать ссылку для установки</button></div>':'')+'</form>':'')+
        '<div class="client-access-actions client-access-publication">'+
        (settings.published?(isOwner()?'<button type="button" class="client-access-action" data-preview>Вид заказчика</button>':'')+
          '<button type="button" class="client-access-action" data-publish>Обновить данные</button>'+
          '<button type="button" class="client-access-action client-access-danger" data-unpublish>Закрыть доступ</button>':
          '<button type="button" class="client-access-action client-access-primary" data-publish>Подготовить доступ</button>')+'</div>'+
        '<p class="note" data-access-status role="status"></p>';
      const term=panel.querySelector('[data-link-term]'),date=panel.querySelector('[data-link-date]');
      if(term){
        const dateField=panel.querySelector('[data-link-date-field]');
        term.value=linkTerm;date.value=linkDate;date.min=financeToday();
        dateField.hidden=linkTerm!=='date';
        term.onchange=()=>{linkTerm=term.value;dateField.hidden=linkTerm!=='date';};
        date.oninput=()=>{linkDate=date.value;};
      }
      bindAccount(panel.querySelector('[data-client-account]'),term,date);
      panel.querySelector('[data-publish]').onclick=()=>{
        perform(async()=>{
          settings=await portalRpc('configure_construction_client_project',{p_project_id:project.id,p_published:true,p_confirm_history:settings.cash_history_complete===true,p_confirm_markup:true,p_expected_revision:settings.revision});
          draw();notice('Данные объекта подготовлены для заказчика');
        });
      };
      panel.querySelector('[data-preview]')?.addEventListener('click',()=>{
        if(busy||!ownerActive()||!settings.portal_enabled)return;
        void openPortalPreview(project.id,token);
      });
      panel.querySelector('[data-unpublish]')?.addEventListener('click',()=>perform(async()=>{
        settings=await portalRpc('configure_construction_client_project',{p_project_id:project.id,p_published:false,p_confirm_history:false,p_confirm_markup:false,p_expected_revision:settings.revision});draw();notice('Доступ к объекту закрыт');
      }));
      showMessages();syncButtons();
    }
    async function refresh(onlyChanges=false){
      if(onlyChanges&&busy)return;
      const read=++settingsRead;
      const result=await portalRpc('get_construction_client_settings',{p_project_id:project.id});
      if(!active()||read!==settingsRead||(onlyChanges&&JSON.stringify(result)===JSON.stringify(settings)))return;
      settings=result;draw();
    }
    async function perform(operation){if(busy||!active())return;settingsRead++;busy=true;syncButtons();try{await operation();}catch(error){notice(error.message);}finally{busy=false;if(active())syncButtons();}}
    mountedPortal={panel,projectId:project.id,statusId:project.status_id,ownerActive,
      dispose:()=>messagesPanel?.dispose(),refresh:()=>refresh(true).catch(error=>notice(error.message))};
    refresh().catch(error=>notice(error.message));
  }
  const renderSummary=window.renderObjectSummary;
  window.renderObjectSummary=function(project){
    maskPortalSecrets();
    const keepDiscussion=mountedPortal&&mountedPortal.projectId===project?.id&&mountedPortal.statusId===project.status_id&&
      mountedPortal.ownerActive()&&state.financialDataReady!==false&&!state.financialDataError&&
      mountedPortal.panel.querySelector('[data-client-messages][open]');
    if(!keepDiscussion){mountedPortal?.dispose();mountedPortal=null;maskPortalAccount=null;}
    if(portalPreview&&(portalPreview.projectId!==project?.id||!portalPreview.isCurrent()))closePortalPreview(false);
    const result=renderSummary.apply(this,arguments);
    if(keepDiscussion){
      document.getElementById('objSummary')?.append(mountedPortal.panel);
      void mountedPortal.refresh();
    }else mountPortal(project);
    return result;
  };

  // Canonical private paths stay in records; short-lived URLs only reach images.
  const signed=new Map(), signing=new Map();
  let documentGeneration=0;
  function clear(){
    window.InvoiceEntry?.unmount(false);
    window.InvoiceEntry?.unmount(true);
    documentGeneration++;
    signed.clear();
    signing.clear();
    portalGeneration++;
    maskPortalSecrets();
    closePortalPreview(false);
    mountedPortal?.dispose();
    mountedPortal?.panel.remove();
    mountedPortal=null;
    maskPortalAccount=null;
  }

  function privatePath(value){
    try {
      const url=new URL(value),origin=new URL(SUPABASE_URL).origin;
      if(url.origin!==origin)return null;
      const match=url.pathname.match(/^\/storage\/v1\/object\/(?:public|authenticated)\/construction-documents\/(.+)$/);
      if(!match)return null;
      const path=decodeURIComponent(match[1]);
      return path&&!path.split('/').some(part=>part==='.'||part==='..')?path:null;
    }catch(_){return null;}
  }
  async function imageUrl(value){
    const path=privatePath(value);if(!path)return value;
    if(!session?.token)throw new Error('Для документа нужен вход');
    const token=session.token,generation=documentGeneration,key=token+':'+path,cached=signed.get(key);
    if(cached&&cached.until>Date.now())return cached.url;
    if(signing.has(key))return signing.get(key);
    const request=(async()=>{
      const result=await sb.storage.from('construction-documents').createSignedUrl(path,300);
      if(result.error||!result.data?.signedUrl)throw new Error('Нет доступа к документу');
      if(generation!==documentGeneration||session?.token!==token)throw new Error('Сеанс изменился');
      signed.set(key,{url:result.data.signedUrl,until:Date.now()+240000});return result.data.signedUrl;
    })().finally(()=>{if(generation===documentGeneration)signing.delete(key);});
    signing.set(key,request);return request;
  }
  function secureImage(img){
    const src=img.getAttribute('src');if(!privatePath(src))return;
    if(img.dataset.privateSigning===src)return;
    img.dataset.privateSigning=src;
    img.removeAttribute('src');
    imageUrl(src).then(url=>{
      if(img.isConnected&&img.dataset.privateSigning===src){delete img.dataset.privateSigning;img.src=url;}
    }).catch(()=>{if(img.isConnected&&img.dataset.privateSigning===src){delete img.dataset.privateSigning;img.alt='Документ недоступен. Обновите объект после входа.';img.removeAttribute('src');}});
  }
  function scan(node){if(node.nodeType!==1)return;if(node.tagName==='IMG')secureImage(node);node.querySelectorAll?.('img[src]').forEach(secureImage);}
  new MutationObserver(records=>records.forEach(record=>{
    if(record.type==='attributes')secureImage(record.target);else record.addedNodes.forEach(scan);
  })).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
  document.querySelectorAll('img[src]').forEach(secureImage);
  window.ARHITTEKConstructionOperations={addInvoice,cancelInvoice,imageUrl,privatePath,restoreInvoiceDraft,clear};
})();
/* Owner export of the original files attached to one construction object. */
(() => {
  'use strict';

  const zipLimit = 0xfffffffe;
  const entryLimit = 0xfffe;
  const archiveSizeError = 'Файлы превышают предел одного ZIP-архива (4 ГБ). Скачайте вложения по отдельности.';
  const prepared = new WeakMap();
  const encoder = new TextEncoder();
  const zipUtf8 = 0x0800;
  const extensions = {
    'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif', 'image/avif': 'avif',
    'image/bmp': 'bmp', 'image/tiff': 'tiff'
  };
  const allowedExtensions = new Set([...Object.values(extensions), 'jpeg', 'tif']);
  const crcTable = Uint32Array.from({length: 256}, (_, index) => {
    let crc = index;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    return crc;
  });

  function assertScope(projectId, actor) {
    if (!isOwner() || !actor?.token || currentObjectId !== projectId ||
        !document.getElementById('view-object')?.classList.contains('active') ||
        !canAccessConstructionProject(projectId, actor)) {
      throw new Error('Откройте карточку объекта под учётной записью владельца.');
    }
  }

  function readableName(value) {
    return [...String(value ?? '').normalize('NFKC').replace(/[<>:"/\\|?*\p{C}]/gu, ' ')
      .replace(/\s+/g, ' ').trim()].slice(0, 72).join('').replace(/^[. ]+|[. ]+$/g, '');
  }

  function checkedSource(value, projectId) {
    const origin = new URL(SUPABASE_URL).origin;
    const match = value.startsWith(origin + '/') && value.slice(origin.length).match(
      /^\/storage\/v1\/object\/(public|authenticated)\/(construction-documents|expense-photos)\/([^?#]+)$/
    );
    if (!match || /%2f|%5c/i.test(match[3]) || (match[2] === 'expense-photos' && match[1] !== 'public')) {
      throw new Error('Адрес файла не относится к хранилищу объекта.');
    }
    const path = decodeURIComponent(match[3]);
    const segments = path.split('/');
    if (segments.length < 2 || segments[0] !== projectId ||
        segments.some(segment => !segment || segment === '.' || segment === '..' || /[%\\\p{Cc}]/u.test(segment))) {
      throw new Error('Файл находится за пределами хранилища объекта.');
    }
    return {origin, bucket: match[2], path, url: value};
  }

  async function attachmentRows(table, projectId, assertCurrent) {
    const result = await fetchAllRows(() => {
      assertCurrent();
      return sb.from(table).select('*', {count: 'exact'}).eq('project_id', projectId).not('photo_url', 'is', null);
    });
    assertCurrent();
    if (result.error || result.truncated || result.count !== result.data?.length) {
      throw new Error('Не удалось загрузить полный список файлов объекта. Повторите попытку.');
    }
    return result.data.filter(row => row.project_id === projectId && !row.deleted_at &&
      typeof row.photo_url === 'string' && row.photo_url.trim());
  }

  async function readFile(source, remainingBytes, assertCurrent) {
    let url = source.url;
    if (source.bucket === 'construction-documents') {
      url = await ARHITTEKConstructionOperations.imageUrl(url);
      assertCurrent();
      const signed = new URL(url);
      const signedPath = '/storage/v1/object/sign/construction-documents/' + source.path;
      if (signed.origin !== source.origin || decodeURIComponent(signed.pathname) !== signedPath || !signed.searchParams.get('token')) {
        throw new Error('Хранилище вернуло некорректный адрес файла.');
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    let reader;
    try {
      const response = await fetch(url, {signal: controller.signal, cache: 'no-store', credentials: 'omit',
        redirect: 'error', referrerPolicy: 'no-referrer'});
      assertCurrent();
      const mediaType = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      if (!response.ok || ['text/html', 'application/json'].includes(mediaType)) {
        throw new Error('Не удалось получить оригинал файла.');
      }
      if (Number(response.headers.get('Content-Length')) > remainingBytes) throw new Error(archiveSizeError);
      const blob = await response.blob();
      assertCurrent();
      if (!blob.size) throw new Error('Оригинал файла пуст.');
      if (blob.size > remainingBytes) throw new Error(archiveSizeError);
      reader = blob.stream().getReader();
      let crc = 0xffffffff;
      while (true) {
        const {value, done} = await reader.read();
        assertCurrent();
        if (done) break;
        for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]) & 0xff] ^ (crc >>> 8);
      }
      const pathExtension = source.path.split('.').pop().toLowerCase();
      const extension = Object.hasOwn(extensions, mediaType)
        ? extensions[mediaType] : allowedExtensions.has(pathExtension) ? pathExtension : 'bin';
      return {blob, crc: (crc ^ 0xffffffff) >>> 0, extension};
    } finally {
      clearTimeout(timeout);
      controller.abort();
      reader?.releaseLock();
    }
  }

  // ZIP32 with stored entries preserves PDF and image bytes and avoids copies
  // of the entire archive in the JavaScript heap.
  function zipHeader(length, signature) {
    const buffer = new ArrayBuffer(length);
    const view = new DataView(buffer);
    view.setUint32(0, signature, true);
    return view;
  }

  function zipEntry(name, file, offset) {
    const filename = encoder.encode(name);
    const local = zipHeader(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(6, zipUtf8, true);
    local.setUint16(12, 33, true); // MS-DOS date 1980-01-01.
    local.setUint32(14, file.crc, true);
    local.setUint32(18, file.blob.size, true);
    local.setUint32(22, file.blob.size, true);
    local.setUint16(26, filename.length, true);

    const directory = zipHeader(46, 0x02014b50);
    directory.setUint16(4, 20, true);
    new Uint8Array(directory.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
    directory.setUint32(42, offset, true);
    return {filename, local: local.buffer, directory: directory.buffer};
  }

  async function prepareArchive(projectId) {
    const actor = {employeeId: session?.employeeId, token: session?.token, isAdmin: !!session?.isAdmin};
    const assertCurrent = () => assertScope(projectId, actor);
    assertCurrent();
    const [invoices, photos] = await Promise.all([
      attachmentRows('invoices', projectId, assertCurrent),
      attachmentRows('expense_photos', projectId, assertCurrent)
    ]);
    assertCurrent();
    const attachments = [...invoices.map(row => ({
      row, folder: row.item_type === 'Работа' ? 'Работы' : 'Накладные',
      label: readableName(row.number), date: row.invoice_date
    })), ...photos.map(row => ({row, folder: 'Фото объекта', label: '', date: row.entry_date}))];
    if (!attachments.length) throw new Error('На этом объекте пока нет загруженных файлов.');
    if (attachments.length > entryLimit) throw new Error('Слишком много файлов для одного архива.');

    const archiveName = 'Файлы — ' + (readableName(state.projects.find(row => row.id === projectId)?.name) || 'объект') + '.zip';
    const parts = [], directory = [], seen = new Set();
    let offset = 0;
    let directorySize = 0;
    for (const attachment of attachments) {
      const index = seen.size + 1;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(attachment.date) ? attachment.date : '';
      const label = [String(index).padStart(3, '0'), day, attachment.label].filter(Boolean).join(' — ');
      let file;
      try {
        const source = checkedSource(attachment.row.photo_url, projectId);
        const key = source.bucket + '/' + source.path;
        if (seen.has(key)) continue;
        assertCurrent();
        file = await readFile(source, zipLimit - offset - directorySize - 22, assertCurrent);
        assertCurrent();
        seen.add(key);
      } catch (error) {
        assertCurrent();
        if (error?.message === archiveSizeError) throw error;
        throw new Error('Не удалось загрузить файл №' + index + ' из раздела «' + attachment.folder +
          '». Архив не создан. Проверьте, открывается ли вложение в карточке объекта.');
      }
      const name = attachment.folder + '/' + label + '.' + file.extension;
      const entry = zipEntry(name, file, offset);
      parts.push(entry.local, entry.filename, file.blob);
      directory.push(entry.directory, entry.filename);
      offset += entry.local.byteLength + entry.filename.length + file.blob.size;
      directorySize += entry.directory.byteLength + entry.filename.length;
      if (offset + directorySize + 22 > zipLimit) throw new Error(archiveSizeError);
    }
    const end = zipHeader(22, 0x06054b50);
    end.setUint16(8, seen.size, true);
    end.setUint16(10, seen.size, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    assertCurrent();
    const archive = new File([...parts, ...directory, end.buffer], archiveName, {type: 'application/zip'});
    prepared.set(archive, {projectId, actor});
    return archive;
  }

  function checkArchive(projectId, file) {
    const scope = prepared.get(file);
    if (!scope || scope.projectId !== projectId) throw new Error('Подготовьте архив этого объекта.');
    assertScope(projectId, scope.actor);
  }

  function downloadArchive(projectId, file) {
    checkArchive(projectId, file);
    const href = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.download = file.name;
    anchor.href = href;
    document.body.append(anchor);
    try { anchor.click(); }
    finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    }
  }

  async function shareArchive(projectId, file) {
    checkArchive(projectId, file);
    const data = {files: [file]};
    if (!navigator.share || !navigator.canShare?.(data)) return false;
    await navigator.share(data);
    return true;
  }

  window.ARHITTEKConstructionAttachments = {prepareArchive, downloadArchive, shareArchive};
})();
/* The planner is a same-origin view. Keep the employee token, database connection
   and access checks here, never in the frame URL or the saved schedule. */
;(() => {
  'use strict';
  if (typeof document === 'undefined' || window.ARHITTEKSchedule) return;
  const entry = document.getElementById('objScheduleBtn');
  if (!entry) return;
  let active = null;
  const expired = () => session?.createdAt && Date.now() >= Number(session.createdAt) + 30 * 86400000;
  const complete = p => findStatus(p.status_id)?.name === 'Завершён';
  const permissionError = () => Object.assign(new Error('Доступ к графику изменился.'), {code:'42501'});
  const invalid = () => Object.assign(new Error('Не удалось подтвердить данные графика.'), {code:'SCHEDULE_DATA'});
  const forbidden = e => ['42501','28000','PGRST301','PGRST302','PGRST303'].includes(e?.code) ||
    [401,403].includes(e?.status);

  function projectInfo(p) {
    const own = (state.projectStages || []).filter(s => s.project_id === p.id && !s.deleted_at)
      .sort((a,b) => a.sort_order - b.sort_order || String(a.created_at).localeCompare(String(b.created_at)));
    const phases = [], seen = new Set();
    for (const raw of [...own.map(s => s.name), ...window.ARHITTEKConstructionWorkflow.names]) {
      const name = String(raw || '').trim().replace(/\s+/g,' ');
      const key = name.toLowerCase().replace(/ё/g,'е');
      if (key && !seen.has(key)) { seen.add(key); phases.push(name); }
    }
    return Object.freeze({id:p.id, name:p.name || 'Объект без названия', phases:Object.freeze(phases), completed:complete(p)});
  }

  function current(ctx) {
    if (active !== ctx || !ctx.dialog.open || !ctx.view.classList.contains('active') ||
        !hasVerifiedAccess() || expired() || !canSeeConstruction() ||
        currentObjectId !== ctx.projectId) return false;
    return ctx.projects.every(p => canAccessConstructionProject(p.id, ctx.actor));
  }

  const routeChanged = () => window.dispatchEvent(new Event('arhittek-schedule-route'));
  function routeState() {
    if (!active || !current(active)) return null;
    // Keep the intended route while the frame is loading or retrying.
    const ctx = active;
    try {
      const view = ctx.ready && ctx.frame.contentWindow?.scheduleRouteState?.();
      if (view) ctx.route = view;
    } catch (_) {}
    return {projectId:ctx.projectId,view:ctx.route || null};
  }

  function dispose(ctx, restore = true, notify = true) {
    if (!ctx || active !== ctx) return;
    const focusBack = restore && ctx.view.classList.contains('active') && hasVerifiedAccess() &&
      currentObjectId === ctx.projectId;
    active = null;
    clearTimeout(ctx.timeout);
    clearInterval(ctx.timer);
    ctx.observer.disconnect();
    window.visualViewport?.removeEventListener('resize', ctx.size);
    ctx.frame.remove();
    if (ctx.dialog.open) ctx.dialog.close();
    ctx.dialog.remove();
    if (focusBack) entry.focus({preventScroll:true});
    if (notify) routeChanged();
  }

  function guard(ctx) {
    if (current(ctx)) return;
    dispose(ctx, false);
    throw permissionError();
  }

  async function request(ctx, query) {
    guard(ctx);
    try {
      const result = await query();
      guard(ctx);
      if (forbidden(result)) throw permissionError();
      if (result?.error) throw result.error;
      return result;
    } catch (error) {
      if (!current(ctx) || forbidden(error)) {
        dispose(ctx, false);
        throw permissionError();
      }
      // Preserve conflict and network codes, not the database error details.
      throw Object.assign(new Error('Не удалось обновить график.'), {code:error?.code || 'NETWORK'});
    }
  }

  // A native dialog suspends the main window's background poll. Check the
  // employee session here as well, including while a task editor is open.
  async function verify(ctx) {
    const {data} = await request(ctx, () => sb.rpc('get_employee_access', {}));
    guard(ctx);
    const access = Array.isArray(data) ? data[0] : data;
    if (!access || access.employee_id !== ctx.actor.employeeId || access.is_owner !== ctx.actor.isAdmin ||
        access.access_policy !== 'owner-only-v1') {
      dispose(ctx, false);
      throw permissionError();
    }
  }

  async function checkMembership(ctx) {
    if (ctx.actor.isAdmin) return;
    // Other accessible sites are consulted only to warn about crew conflicts. An
    // empty schedule alone cannot distinguish that from an unscheduled job.
    for (const ids of ctx.batches) {
      const {data} = await request(ctx, () => sb.from('projects').select('id,deleted_at').in('id',ids));
      guard(ctx);
      if (!Array.isArray(data) || ids.some(id => !data.some(p => p.id === id && !p.deleted_at))) {
        dispose(ctx, false);
        throw permissionError();
      }
    }
  }

  async function load(ctx) {
    const rows = [], seen = new Set();
    // At most one row per object. Bounded IN batches keep query URLs short
    // and avoid fetchAllRows, whose implicit order by id does not apply here.
    for (const ids of ctx.batches) {
      const {data,count} = await request(ctx, () => sb.from('construction_schedules')
        .select('project_id,revision,tasks',{count:'exact'}).in('project_id',ids));
      guard(ctx);
      if (!Array.isArray(data) || (Number.isInteger(count) && count !== data.length)) throw invalid();
      for (const row of data) {
        if (!ids.includes(row?.project_id) || seen.has(row.project_id) || !Array.isArray(row.tasks) ||
            !Number.isSafeInteger(row.revision) || row.revision < 0) throw invalid();
        seen.add(row.project_id);
        rows.push({project_id:row.project_id, revision:row.revision, tasks:row.tasks});
      }
    }
    // A denied SELECT can look like an empty plan under RLS.
    await verify(ctx);
    await checkMembership(ctx);
    guard(ctx);
    return rows;
  }

  async function save(ctx, id, revision, tasks) {
    guard(ctx);
    const project = state.projects.find(p => p.id === id);
    if (id !== ctx.projectId || !project || complete(project) || !ctx.projects.some(p => p.id === id && !p.completed) ||
        !canAccessConstructionProject(id,ctx.actor)) throw permissionError();
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(tasks)) throw invalid();
    const {data} = await request(ctx, () => sb.rpc('save_construction_schedule', {
      p_project_id:id, p_revision:revision, p_tasks:tasks
    }));
    guard(ctx);
    if (!Number.isSafeInteger(data) || data !== revision + 1) throw invalid();
    window.ARHITTEKEstimate?.schedule(id,tasks);
    return data;
  }

  function open(projectId, savedView = null) {
    if (active || document.querySelector('dialog[open],.sheet-overlay.active')) return;
    if (!window.ARHITTEKConstructionWorkflow?.names) {
      showToast('Не удалось загрузить этапы. Обновите приложение.');
      return;
    }
    const view = document.getElementById('view-object');
    if (!view?.classList.contains('active') || !hasVerifiedAccess() || expired() || !canSeeConstruction() ||
        !projectId || projectId !== currentObjectId || !canAccessConstructionProject(projectId)) {
      showToast('Нет доступа к графику. Обновите приложение.');
      return;
    }
    const actor = {employeeId:session.employeeId, token:session.token, isAdmin:!!session.isAdmin};
    const projects = Object.freeze(getConstrProjects().filter(p => (p.id === projectId || !complete(p)) && canAccessConstructionProject(p.id,actor)).map(projectInfo));
    if (!projects.some(p => p.id === projectId)) { showToast('Нет доступных объектов строительства.'); return; }
    const batches = [];
    for (let i=0; i<projects.length; i+=40) batches.push(projects.slice(i,i+40).map(p=>p.id));
    const dialog = document.createElement('dialog'), frame = document.createElement('iframe');
    const title = 'График работ';
    dialog.id = 'constructionScheduleDialog';
    dialog.setAttribute('aria-label', title);
    dialog.setAttribute('aria-modal','true');
    dialog.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;'+
      'margin:0;padding:0;border:0;color:var(--text);background:var(--bg);overflow:hidden;overscroll-behavior:contain';
    dialog.innerHTML = '<div style="padding:20px;max-width:480px;margin:auto">'+
      '<button class="btn btn-secondary" type="button" aria-label="Закрыть график" autofocus>Назад</button>'+
      '<p role="status" style="padding-top:16px">Открываем график работ…</p></div>';
    const waiting = dialog.firstElementChild;
    const ctx = active = {projectId, projects, actor, view, dialog, frame, batches, route:savedView};
    const close = () => dispose(ctx);
    const requestClose = () => {
      if (active !== ctx) return;
      const child = frame.contentWindow;
      if (ctx.ready && typeof child?.requestScheduleClose === 'function') child.requestScheduleClose();
      else close();
    };
    const escape = e => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat ||
          e.currentTarget === frame.contentDocument && frame.contentDocument.querySelector('dialog[open]')) return;
      e.preventDefault();
      requestClose();
    };
    const failed = () => {
      if (active !== ctx) return;
      clearTimeout(ctx.timeout);
      frame.remove();
      ctx.ready = false;
      waiting.hidden = false;
      waiting.querySelector('p').textContent = 'Не удалось открыть график. Проверьте соединение и откройте график ещё раз.';
      waiting.querySelector('button').focus({preventScroll:true});
    };
    const check = () => { if (!current(ctx)) dispose(ctx,false); };
    ctx.observer = new MutationObserver(check);
    ctx.observer.observe(view,{attributes:true,attributeFilter:['class']});
    ctx.observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-access']});
    ctx.size = () => {
      if (window.visualViewport) dialog.style.height = window.visualViewport.height + 'px';
    };
    ctx.size();
    window.visualViewport?.addEventListener('resize',ctx.size);
    waiting.querySelector('button').onclick = close;
    dialog.addEventListener('cancel',e => {e.preventDefault();requestClose();});
    dialog.addEventListener('keydown',escape);
    dialog.addEventListener('close',close);
    document.body.append(dialog);
    dialog.showModal();
    routeChanged();
    frame.id = 'constructionScheduleFrame';
    frame.title = title;
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'visibility:hidden;display:block;width:100%;height:100%;border:0';
    frame.onerror = failed;
    frame.onload = async () => {
      try {
        guard(ctx);
        const child = frame.contentWindow;
        if (typeof child?.mountSchedule !== 'function') { failed(); return; }
        await verify(ctx);
        guard(ctx);
        if (!frame.isConnected) return;
        clearTimeout(ctx.timeout);
        waiting.hidden = true;
        frame.style.visibility = 'visible';
        ctx.ready = true;
        frame.contentDocument.addEventListener('keydown',escape);
        frame.focus({preventScroll:true});
        await child.mountSchedule(Object.freeze({
          projectId, projects, today:() => financeToday(), close,
          initialRoute:ctx.route, routeChanged:() => {if (current(ctx)) {routeState();routeChanged();}},
          load:() => load(ctx), save:(id,revision,tasks) => save(ctx,id,revision,tasks)
        }));
        guard(ctx);
      } catch (_) { failed(); }
    };
    ctx.timeout = setTimeout(failed, 20000);
    ctx.timer = setInterval(() => {
      check();
      if (active === ctx && ctx.ready && document.visibilityState === 'visible') {
        if (ctx.checking) return;
        // A temporary connection failure must not discard an unsaved task.
        // Explicit revocation and expiry always dispose the frame.
        ctx.checking = verify(ctx).then(() => checkMembership(ctx))
          .catch(() => {}).finally(() => { ctx.checking = null; });
      }
    }, 30000);
    frame.src = 'construction-schedule.html?v=3149';
    dialog.append(frame);
  }

  entry.addEventListener('click',() => open(currentObjectId));
  window.addEventListener('arhittek-data-ready',() => { if (active && !current(active)) dispose(active,false); });
  // The main application's pagehide listener records the route before removing
  // the dialog. Do not emit a close event for the unload itself.
  window.addEventListener('pagehide',() => dispose(active,false,false));
  window.ARHITTEKSchedule = {
    clear:() => dispose(active,false),
    routeState,
    restoreRouteState:route => {if (route?.projectId === currentObjectId) open(route.projectId,route.view);}
  };
})();
