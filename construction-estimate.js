// Read saved Excel values. Only the explicitly budgeted contingency is added outside the stage table.
(function (root) {
  'use strict';
  const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const lower = value => clean(value).toLowerCase();
  const label = value => lower(value).replace(/[, (]*(?:₽|руб\.?)\)?$/u, '').trim();
  const total = value => /^итого(?:$|[ :])/iu.test(clean(value));
  const isBlank = value => clean(value) === '';
  const reserveName = 'Непредвиденные расходы';
  const reserveLabel = value => lower(value) === lower(reserveName);
  const invalid = (row, reason) => { throw new Error('Строка ' + row + '. ' + reason); };

  function amount(cell, row) {
    if (cell?.t === 'e' || (cell?.f && (cell.t === 'z' || isBlank(cell.v)))) {
      invalid(row, 'Пересчитайте формулы в Excel и сохраните файл.');
    }
    if (cell?.t === 'z' || isBlank(cell?.v)) return null;
    const text = clean(cell.v).replace(/\s*(?:₽|руб\.?)$/iu, '');
    const n = typeof cell.v === 'number' ? cell.v :
      /^(?:\d+|\d{1,3}(?: \d{3})+)(?:[,.]\d{1,2})?$/.test(text)
        ? Number(text.replace(/ /g, '').replace(',', '.')) : NaN;
    const cents = Math.round(n * 100);
    if (n < 0 || !Number.isSafeInteger(cents) || Math.abs(cents - n * 100) > 0.0001) {
      invalid(row, 'Укажите неотрицательную сумму с точностью до копейки.');
    }
    return cents;
  }

  function addKeywords(rows, items) {
    const byId = new Map(items.map(item => [item.id, item]));
    let active;
    for (const row of rows) {
      const marker = clean(row[0]);
      const sub = marker.match(/^(\d+\.\d+)(?: |$)/);
      if (sub) active = byId.get(sub[1]);
      else if (total(marker) || /^\d+\. /.test(marker)) active = null;
      else if (active) {
        for (const index of [1, 8]) {
          const word = clean(row[index]);
          if (word && /^\d+$/.test(clean(row[index-1])) && !active.keywords.includes(word)) {
            active.keywords.push(word);
          }
        }
      }
    }
  }

  function parse(XLSX, buffer) {
    if (!XLSX?.read) throw new Error('Модуль Excel не загрузился. Проверьте подключение и повторите.');
    if (!buffer?.byteLength || buffer.byteLength > 10 * 1024 * 1024) {
      throw new Error('Выберите непустой файл Excel размером до 10 МБ.');
    }
    let book;
    try {
      book = XLSX.read(buffer, {type:'array', cellHTML:false, cellStyles:false, cellDates:true, sheetStubs:true, sheetRows:5001});
    } catch {
      throw new Error('Не удалось прочитать файл. Выберите книгу Excel без пароля.');
    }
    const sheet = name => book.Sheets[book.SheetNames.find(key => lower(key) === name)];
    const main = sheet('сводная смета') || book.Sheets[book.SheetNames[0]];
    const rowsOf = ws => {
      if (!ws?.['!ref']) return [];
      const {e} = XLSX.utils.decode_range(ws['!fullref'] || ws['!ref']);
      if (e.r >= 5000 || e.c >= 64) throw new Error('В таблице должно быть до 5 000 строк и 64 столбцов.');
      return XLSX.utils.sheet_to_json(ws, {header:1, raw:true, range:{s:{r:0,c:0},e}, blankrows:true});
    };
    const rows = rowsOf(main);
    const header = rows.findIndex(row => {
      const labels = row.map(label);
      return ['этап', 'материалы', 'работы'].every(key => labels.includes(key));
    });
    if (header < 0) throw new Error('В таблице нужны столбцы «Этап», «Материалы» и «Работы».');
    const labels = rows[header].map(label);
    const title = labels.indexOf('этап'), number = labels.indexOf('№');
    const money = (r, key) => {
      const c = labels.indexOf(key);
      return c < 0 ? null : amount(main[XLSX.utils.encode_cell({r, c})], r+1);
    };
    const items = [], ids = new Set();
    let parent, materialsTotal = 0, worksTotal = 0, end = rows.length;
    const verify = (row, materials, works) => {
      for (const [key, expected] of [['материалы', materials], ['работы', works], ['итого', materials+works]]) {
        const saved = money(row, key);
        if (saved !== null && saved !== expected) invalid(row+1, 'Итог не совпадает с суммой позиций. Проверьте смету.');
      }
    };
    const finishGroup = () => {
      if (parent) verify(parent.row, parent.materials, parent.works);
    };
    const nextCode = r => {
      if (number < 0) return '';
      for (let i=r+1; i<rows.length; i++) {
        if (!isBlank(rows[i][number]) || !isBlank(rows[i][title])) return clean(rows[i][number]).replace(',', '.');
      }
      return '';
    };
    for (let r=header+1; r<rows.length; r++) {
      const row = rows[r], name = clean(row[title]), code = clean(row[number]);
      if (total(code) || total(name)) {
        verify(r, materialsTotal, worksTotal);
        end = r;
        break;
      }
      if (!name && !code && [money(r,'материалы'), money(r,'работы')].every(x => x === null)) continue;
      if (!name || name.length > 200) invalid(r+1, 'Укажите название этапа длиной до 200 символов.');
      const id = number < 0 ? String(items.length+1) : code.replace(',', '.');
      if (!/^\d{1,5}(?:\.\d{1,5})?$/.test(id) || ids.has(id)) invalid(r+1, 'Проверьте номер этапа и отсутствие повторов.');
      ids.add(id);
      if (!id.includes('.')) {
        finishGroup();
        // A numbered parent followed by child rows supplies a subtotal, never another expense.
        parent = nextCode(r).startsWith(id + '.')
          ? {id, name, row:r, materials:0, works:0} : null;
        if (parent) continue;
      } else if (!parent || !id.startsWith(parent.id+'.')) {
        invalid(r+1, 'Для подэтапа не найден соответствующий раздел.');
      }
      const m = money(r,'материалы'), w = money(r,'работы');
      if (m === null && w === null) invalid(r+1, 'Нет суммы материалов и работ. Укажите ноль или пересчитайте формулы в Excel.');
      const materials = m ?? 0, works = w ?? 0;
      verify(r, materials, works);
      materialsTotal += materials;
      worksTotal += works;
      if (!Number.isSafeInteger(materialsTotal+worksTotal)) invalid(r+1, 'Слишком большая сумма сметы.');
      if (parent) { parent.materials += materials; parent.works += works; }
      items.push({id, name, group:parent?.name || name, materials:materials/100, works:works/100, keywords:[]});
    }
    finishGroup();
    if (!items.length) throw new Error('В смете нет этапов.');
    // The usual workbook has the same reserve in the budget summary above
    // the stage table and in the footer after its subtotal. Read only the
    // explicitly headed amount columns, reconcile both copies, never sum them.
    const reserves = [];
    const readReserve = (r,c) => {
      const value=amount(main[XLSX.utils.encode_cell({r,c})],r+1);
      if(value===null)invalid(r+1,'Укажите сумму непредвиденных расходов.');
      reserves.push({value,row:r+1});
    };
    for(let i=0;i<header;i++){
      const columns=rows[i].map(label),section=columns.indexOf('раздел'),sum=columns.indexOf('сумма');
      if(section<0||sum<0)continue;
      for(let r=i+1;r<header;r++){
        if(total(rows[r][0])||total(rows[r][section]))break;
        if(reserveLabel(rows[r][section]))readReserve(r,sum);
      }
    }
    const totalColumn=labels.indexOf('итого');
    if(totalColumn>=0)for(let r=end+1;r<rows.length;r++){
      if(/^общий итог|^итого бюджет/iu.test(clean(rows[r][0])))break;
      if(rows[r].slice(0,Math.min(2,totalColumn)).some(reserveLabel))readReserve(r,totalColumn);
    }
    const existing=items.filter(item=>reserveLabel(item.name));
    if(existing.length>1)throw new Error('В смете повторяются непредвиденные расходы.');
    if(existing.length)reserves.push({value:Math.round((existing[0].materials+existing[0].works)*100),row:header+1});
    if(reserves.some(r=>r.value!==reserves[0].value))invalid(reserves.find(r=>r.value!==reserves[0].value).row,'Суммы непредвиденных расходов не совпадают.');
    if(reserves.length&&!existing.length){
      if(!Number.isSafeInteger(materialsTotal+worksTotal+reserves[0].value))throw new Error('Слишком большая сумма сметы.');
      // The persisted schema has two numeric money fields. For the special
      // reserve ID, materials stores the pooled amount; the model reports it
      // separately from both materials and works and never divides the limit.
      items.push({id:'reserve',name:reserveName,group:reserveName,materials:reserves[0].value/100,works:0,keywords:[]});
    }
    addKeywords(rowsOf(sheet('материалы и работы')), items);
    return items;
  }

  const api = {parse};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ArhittekEstimateImport = api;
})(typeof window !== 'undefined' ? window : null);
// Amounts in an imported row are rubles. All comparison and distribution uses integer kopeks.
;(function(root){
  'use strict';
  const cents = n => Math.round(Number(n)*100);
  const sum = (list,fn) => list.reduce((s,x)=>s+fn(x),0);
  const isReserve = row => row.id==='reserve'||[row.name,row.group].every(v=>String(v||'').trim().toLowerCase()==='непредвиденные расходы');
  const metrics = () => ({plan:0,actual:0,paid:0,materials:0,works:0,mPlan:0,wPlan:0,reservePlan:0});
  function add(t,b){
    for(const k of Object.keys(metrics())) t[k]+=b[k];
  }
  function calculate(doc,sources,tasks=[]){
    const stages=new Map(),groups=new Map(),pending=[],total=metrics(),byTask=new Map(tasks.map(t=>[t.id,t]));
    for(const row of doc.rows){
      const m=cents(row.materials),w=cents(row.works);
      const pooled=isReserve(row);
      const stage={...metrics(),row,lines:[],isReserve:pooled,plan:m+w,mPlan:pooled?0:m,wPlan:pooled?0:w,reservePlan:pooled?m+w:0};
      stages.set(row.id,stage);
      if(!groups.has(row.group))groups.set(row.group,{...metrics(),name:row.group,stages:[]});
      groups.get(row.group).stages.push(stage);
    }
    for(const source of sources){
      const links=doc.allocations[source.key]||[];
      const amount=sum(links,l=>l.amount);
      const valid=amount<=source.amount&&links.every(l=>stages.has(l.id)&&l.amount>0&&Number.isSafeInteger(l.amount)&&['works','materials'].includes(l.kind));
      // A smaller corrected invoice must not keep an overallocated amount in any stage.
      let used=0,paid=0;
      if(valid)for(const l of links){
        const s=stages.get(l.id);
        used+=l.amount;
        // Cumulative pro-rata rounding keeps the last kopek on a single line.
        const upto=Number((BigInt(source.paid)*BigInt(used)+BigInt(Math.floor(source.amount/2)))/BigInt(source.amount));
        const share=upto-paid;
        s.lines.push({source,amount:l.amount,kind:l.kind,paid:share});
        s[l.kind]+=l.amount;s.actual+=l.amount;s.paid+=share;paid=upto;
      }
      if(used!==source.amount)pending.push({source,amount:source.amount-used,paid:source.paid-paid,kind:source.kind,invalid:!valid});
    }
    let over=0,saved=0;
    for(const g of groups.values()){
      for(const stage of g.stages)add(g,stage);
      add(total,g);
      const status=Object.hasOwn(doc.progress,g.name)?doc.progress[g.name]:{};
      const ids=status.taskIds||[],linked=ids.map(id=>byTask.get(id)).filter(Boolean);
      g.isReserve=g.stages.every(s=>s.isReserve);
      g.missing=linked.length!==ids.length;
      g.tasks=linked;g.closed=!!status.closed;
      g.pct=g.closed?100:ids.length?(g.missing?null:Math.round(sum(linked,t=>t.pct)/ids.length)):status.pct??null;
      g.risk=!g.isReserve&&!g.closed&&g.pct!==null&&g.pct<100&&g.actual>0&&g.actual<=g.plan&&
        g.actual/g.plan*100>=g.pct+20;
      g.subOver=g.stages.some(s=>s.actual>s.plan||(!s.isReserve&&(s.works>s.wPlan||s.materials>s.mPlan)));
      g.near=!g.closed&&g.plan>0&&g.actual>=g.plan*.9;
      over+=Math.max(0,g.actual-g.plan);
      if(g.closed)saved+=Math.max(0,g.plan-g.actual);
    }
    const unassigned=sum(pending,l=>l.amount),unpaid=sum(sources,s=>s.amount-s.paid);
    if(total.actual+unassigned!==sum(sources,s=>s.amount))throw new Error('Проверьте суммы документов');
    return {groups:[...groups.values()],stages,pending,total,unassigned,unpaid,over,saved};
  }
  // A hint must never silently select a stage. Ambiguous matches are left blank.
  const words=s=>new Set((String(s).toLowerCase().replace(/ё/g,'е').match(/[а-яa-z]{4,}/g)||[]).map(w=>w.slice(0,6)));
  function suggest(rows,text){
    const q=words(text);
    if(!q.size)return null;
    const matches=rows.map(r=>{
      const terms=words([r.name,...(r.keywords||[])].join(' '));
      return {row:r,score:[...q].filter(x=>terms.has(x)).length};
    }).sort((a,b)=>b.score-a.score);
    return matches[0]?.score&&matches[0].score>(matches[1]?.score||0)?matches[0].row:null;
  }
  const api={calculate,suggest,cents,isReserve};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.ARHITTEKEstimateModel=api;
})(typeof window==='undefined'?null:window);
// Estimates are object-specific. Shared labels never create estimates or budget entries.
;(()=>{
  'use strict';
  if(typeof document==='undefined')return;
  const {calculate,cents,suggest}=window.ARHITTEKEstimateModel;
  const stageLabel=r=>r.id==='reserve'?r.name:r.id+' · '+r.name;
  const $=id=>document.getElementById(id);
  const esc=v=>escapeHtml(String(v??'')).replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const money=n=>(n/100).toLocaleString('ru-RU',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2})+' ₽';
  const empty=()=>({rows:[],allocations:{},progress:{}});
  const words={materials:'Материалы',works:'Работы'};
  const actor=()=>({employeeId:session.employeeId,token:session.token,isAdmin:!!session.isAdmin});
  let active=null,modal=null;
  const access=c=>!!c&&c===active&&c.id===currentObjectId&&canAccessConstructionProject(c.id,c.actor)&&
    (!c.owner||isOwner())&&(!session.createdAt||Date.now()<Number(session.createdAt)+30*86400000);
  const visible=c=>access(c)&&$('view-object')?.classList.contains('active');
  const writable=c=>access(c)&&findStatus(state.projects.find(p=>p.id===c.id)?.status_id)?.name!=='Завершён';
  const owner=c=>visible(c)&&c.owner&&state.financialDataReady!==false&&!state.financialDataError;
  const canonical=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  function close(){
    if(!modal)return;
    const d=modal;modal=null;
    d.close();d.remove();
  }
  function clear(){
    active=null;close();
    $('cs-edit')?.remove();
    for(const id of ['estimateControl','ecNewInvoice','ecEditInvoice'])$(id)?.replaceChildren();
  }
  async function read(c){
    const res=await sb.from('construction_estimates').select('project_id,revision,document').eq('project_id',c.id).maybeSingle();
    if(res.error||res.data&&res.data.project_id!==c.id)throw Error('Не удалось получить смету');
    return res.data||{document:empty(),revision:0};
  }
  async function load(c){
    if(c.saving||!access(c))return;
    const serial=++c.serial;
    try{
      let record,tasks=[];
      if(c.owner){
        record=await read(c);
        if(!access(c)||serial!==c.serial)return;
        if(record.document.rows.length){
          const sched=await sb.from('construction_schedules').select('project_id,tasks').eq('project_id',c.id).maybeSingle().then(r=>r,()=>null);
          if(sched&&!sched.error&&sched.data?.project_id===c.id)tasks=sched.data.tasks||[];
          c.taskError=!sched||!!sched.error;
        }
      }else{
        const res=await sb.rpc('construction_estimate_stages',{p_project_id:c.id});
        if(res.error||!Array.isArray(res.data))throw Error();
        record={document:{...empty(),rows:res.data},revision:0};
      }
      if(!access(c)||serial!==c.serial)return;
      if(c.dialog&&!c.failed&&record.revision!==c.rev){c.stale=true;return;}
      c.doc=record.document;c.rev=record.revision;c.tasks=tasks;c.failed=false;
    }catch(_){
      if(!access(c)||serial!==c.serial)return;
      c.failed=true;
    }
    if(!access(c)||serial!==c.serial)return;
    if(c.owner){paint(c);refreshList();}
    field();
    if(typeof invSheetCurrentId!=='undefined'&&invSheetCurrentId)field(state.invoices.find(i=>i.id===invSheetCurrentId));
  }
  function mount(project){
    if(!project||currentObjectId!==project.id||!canAccessConstructionProject(project.id))return;
    if(!access(active)||active.id!==project.id||active.owner!==isOwner()){
      clear();
      active={id:project.id,owner:isOwner(),actor:actor(),serial:0,expanded:false,pending:false,open:new Set(),tasks:[]};
    }
    const c=active;
    if(c.owner)paint(c);
    load(c);
  }
  async function save(c,doc){
    if(!owner(c)||!writable(c)||c.failed||c.saving)throw Error('Сохранение недоступно. Обновите карточку.');
    if(c.stale)throw Error('Смета изменилась. Закройте окно и проверьте данные.');
    const revision=c.rev;
    ++c.serial;c.saving=true;
    try{
      const r=await sb.rpc('save_construction_estimate',{p_project_id:c.id,p_revision:revision,p_document:doc}).then(x=>x,()=>null);
      if(!owner(c))throw Error('Нет доступа к объекту.');
      if(r?.error||r?.data!==revision+1){
        if(r?.error?.code==='22023')throw Error('Проверьте этапы и суммы. Расход мог измениться.');
        if(r?.error?.code==='42501'){clear();throw Error('Изменились права доступа.');}
        let server;
        try{server=await read(c);}catch(_){throw Error('Нет подтверждения. Повторите после восстановления связи.');}
        if(!owner(c))return;
        if(server.revision!==revision+1||canonical(server.document)!==canonical(doc)){
          if(server.revision!==revision){c.stale=true;throw Error('Смета изменилась. Закройте окно и проверьте данные.');}
          throw Error('Запись не подтверждена. Повторите сохранение.');
        }
      }
      c.doc=doc;c.rev=revision+1;
      paint(c);refreshList();field();
    }finally{c.saving=false;}
  }
  function refreshList(){
    if(['materials','works'].includes(activeObjTab)&&$('objInvList'))renderObjInvoiceList(activeObjTab);
  }
  function badge(invoice){
    const c=active;
    if(!access(c)||!c.owner||c.failed||c.id!==invoice.project_id||!c.doc?.rows.length)return '';
    const links=c.doc.allocations['i:'+invoice.id]||[];
    const labels=links.map(l=>c.doc.rows.find(r=>r.id===l.id)?.name).filter(Boolean);
    if(links.reduce((n,l)=>n+l.amount,0)!==cents(invoice.amount))labels.push('Не распределено');
    return '<span class="inv-type-badge ec-badge">'+esc([...new Set(labels)].join(' · '))+'</span>';
  }
  function sources(c){
    const p=state.projects.find(x=>x.id===c.id);
    const {projInvoices,manualEntries}=getConstructionExpenses(p);
    const list=projInvoices.map(i=>({
      key:'i:'+i.id,label:i.number||i.description||i.category||'Накладная',
      note:[i.description!==i.number&&i.number?i.description:'',i.category].filter(Boolean).join(' · '),
      kind:i.item_type==='Работа'?'works':'materials',date:i.invoice_date,amount:cents(i.amount),
      paid:cents(i.paid_by_client?i.amount:window.ARHITTEKCash?.invoicePaymentState(state,i,financeToday()).paid||0),direct:!!i.paid_by_client
    }));
    for(const e of manualEntries)list.push({key:'l:'+e.id,label:e.description||'Расход из журнала',note:'Журнал',
      kind:'works',date:e.entry_date,amount:cents(e.amount),paid:cents(e.amount)});
    return list.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  }
  function options(rows,selected){
    const groups=new Map();
    for(const r of rows){
      if(!groups.has(r.group))groups.set(r.group,[]);
      groups.get(r.group).push(r);
    }
    return [...groups].map(([name,items])=>'<optgroup label="'+esc(name)+'">'+items.map(r=>
      '<option value="'+esc(r.id)+'" '+(r.id===selected?'selected':'')+'>'+esc(stageLabel(r))+'</option>').join('')+'</optgroup>').join('');
  }
  // Without an estimate, keep the full printable label in the existing category.
  // The invoice, payment, draft and PDF paths then carry it without a second write.
  function defaultField(c,host,cat,editing){
    const groups=constructionStageGroups();
    host.replaceChildren();host.hidden=true;host._updateHint=null;
    if(!cat||!groups.length)return;
    const selected=cat.value;
    const select=editing?document.createElement('select'):cat;
    select.replaceChildren(new Option('Выберите этап',''));
    const labels=new Set();
    groups.forEach(({name,items},index)=>{
      const section=document.createElement('optgroup');
      section.label=name;
      const add=label=>{labels.add(label);section.append(new Option(label,label));};
      if(items.length)items.forEach((text,i)=>add((index+1)+'.'+(i+1)+' · '+text));
      else add((index+1)+' · '+name);
      select.append(section);
    });
    const previous=document.createElement('optgroup');
    previous.label='Категории объекта';
    const legacy=new Set(state.invoices.filter(i=>i.project_id===c.id&&!i.deleted_at).map(i=>i.category));
    if(!editing)legacy.add(selected);
    for(const text of legacy){
      if(text&&text!=='__other__'&&!labels.has(text))previous.append(new Option(text,text));
    }
    if(previous.childElementCount)select.append(previous);
    select.append(new Option('Другое…','__other__'));
    select.value=selected;
    const selection=document.createElement('small');
    selection.className='cs-selection';
    const showLabel=()=>{
      const label=select.value;
      select.title=label==='__other__'?'':label;
      selection.textContent=label.length>23?label:'';
    };
    select.oninput=showLabel;
    showLabel();
    if(!editing){
      $('cs-invoice-selection')?.remove();
      selection.id='cs-invoice-selection';
      cat.after(selection);
      const label=document.querySelector('label[for="inv-cat-obj"]');
      if(label)label.textContent='Этап';
      return;
    }
    const label=document.createElement('label');
    label.htmlFor=select.id='invSheet-default-stage';
    label.textContent='Этап';
    // Keep optional labels outside the required estimate field.
    const picker=document.createElement('div');
    picker.id='cs-edit';picker.className='field';
    picker.append(label,select,selection);
    host.after(picker);
    const manual=cat.closest('.field');
    if(selected&&!select.value)select.value='__other__';
    let customValue=labels.has(selected)?'':selected;
    manual.hidden=select.value!=='__other__';
    label.setAttribute('data-optional','');
    const mark=()=>{label.dataset.filled=cat.value.trim()?'yes':'no';};
    mark();
    cat.oninput=mark;
    select.onchange=()=>{
      const custom=select.value==='__other__';
      if(!manual.hidden)customValue=cat.value;
      manual.hidden=!custom;
      cat.value=custom?customValue:select.value;
      cat.dispatchEvent(new Event('input',{bubbles:true}));
      if(custom)cat.focus();
    };
  }
  function refreshDefaults(){
    const c=active;
    if(!access(c)||c.failed||c.doc?.rows.length!==0)return;
    field();
    if(typeof invSheetCurrentId!=='undefined'&&invSheetCurrentId)field(state.invoices.find(i=>i.id===invSheetCurrentId));
  }
  // An invoice with an estimate can only be assigned to an existing leaf. The server verifies the
  // same selection in the transaction that creates the document and its payment.
  async function field(invoice){
    const editing=!!invoice,host=$(editing?'ecEditInvoice':'ecNewInvoice'),c=active;
    if(!host||!access(c)||editing&&invoice.project_id!==c.id)return;
    const ident=editing?invoice.id:'new',selId=editing?'invSheet-estimate':'inv-estimate-obj';
    const old=$(selId),same=host.dataset.invoice===ident&&host.dataset.project===c.id;
    const before=same?old?.value:'',changed=same&&old?.dataset.changed==='1';
    const add=!editing&&host.closest('.add-invoice-form')?.querySelector('button[onclick="addInvoiceFromView()"]');
    if(add)add.disabled=!c.doc||c.failed;
    host.dataset.invoice=ident;host.dataset.project=c.id;host.hidden=false;
    const seq=host.dataset.serial=String(Number(host.dataset.serial||0)+1);
    const cat=$(editing?'invSheet-category':'inv-cat-obj');
    if(editing){
      $('cs-edit')?.remove();
      if(cat)cat.oninput=null;
    }
    if(cat)cat.disabled=!c.doc||c.failed;
    if(!c.doc||c.failed){
      host.innerHTML=c.failed?'<button type="button" class="ec-link">Повторить загрузку этапов</button>':'Загрузка этапов…';
      if(c.failed)host.querySelector('button').onclick=()=>load(c);
      return;
    }
    const rows=c.doc.rows;
    if(cat){
      if(editing){
        cat.readOnly=!!rows.length;
        cat.closest('.field').hidden=!!rows.length&&!cat.value;
      }else{
        cat.hidden=!!rows.length;
        cat.style.display=rows.length?'none':'';
        const label=document.querySelector('label[for="inv-cat-obj"]');
        if(label)label.hidden=!!rows.length;
        if(rows.length){
          cat.value='';$('inv-cat-obj-custom').style.display='none';
          $('cs-invoice-selection')?.remove();
        }
      }
    }
    if(!rows.length){defaultField(c,host,cat,editing);return;}
    let current={};
    if(editing){
      if(c.owner){
        const links=c.doc.allocations['i:'+invoice.id]||[];
        if(links.length&&links.reduce((n,l)=>n+l.amount,0)===cents(invoice.amount)){
          current=links.length===1?{id:links[0].id}:{split:true};
        }
      }else{
        host.textContent='Загрузка этапа…';
        try{
          const r=await sb.rpc('construction_invoice_stage',{p_project_id:c.id,p_id:invoice.id});
          if(!access(c)||host.dataset.serial!==seq||invSheetCurrentId!==invoice.id)return;
          if(r.error)throw Error();
          current=r.data||{};
        }catch(_){if(access(c)&&host.dataset.serial===seq)host.textContent='Не удалось проверить этап. Откройте запись заново.';return;}
      }
    }
    const value=(changed||!editing)&&before&&rows.some(r=>r.id===before)?before:current.id;
    host.innerHTML='<label for="'+selId+'">Этап сметы *</label><select required id="'+selId+'">'+
      '<option value="">Выберите этап</option>'+(current.split?'<option value="__split" selected>Сохранить распределение по этапам</option>':'')+
      options(rows,value)+'</select><div class="ec-hint"></div>';
    const sel=$(selId),hint=host.querySelector('.ec-hint');
    if(changed)sel.dataset.changed='1';
    const update=()=>{
      hint.replaceChildren();
      if(sel.value||!access(c))return;
      const title=$(editing?'invSheet-number':'inv-num-obj'),desc=$(editing?'invSheet-desc':'inv-desc-obj');
      const match=suggest(rows,[title?.value,desc?.value,cat?.value].join(' '));
      if(!match)return;
      const b=document.createElement('button');b.type='button';b.className='ec-link';
      b.textContent='Подходит '+stageLabel(match);
      b.onclick=()=>{sel.value=match.id;sel.dispatchEvent(new Event('change',{bubbles:true}));};
      hint.append(b);
    };
    sel.onchange=()=>{sel.dataset.changed='1';update();};
    host._updateHint=update;update();
    if(!editing&&!sel.value&&!changed)window.ARHITTEKConstructionOperations?.restoreInvoiceDraft?.();
  }
  document.addEventListener('input',e=>{
    if(['inv-num-obj','inv-desc-obj'].includes(e.target.id))$('ecNewInvoice')?._updateHint?.();
    if(['invSheet-number','invSheet-desc'].includes(e.target.id))$('ecEditInvoice')?._updateHint?.();
  });
  function choice(projectId,invoiceId){
    const c=active;
    // Older entry points may open a document outside the active object view.
    // They cannot assign a stage. The database blocks new unassigned invoices
    // for any project with a plan, including during initial loading.
    if(!c||projectId!==c.id||(!c.doc&&!c.failed))return null;
    if(!access(c)||c.failed){
      if(c&&c.id===projectId)load(c);
      showToast('Проверяем этапы сметы. Повторите сохранение.');return false;
    }
    if(!c.doc.rows.length)return null;
    const sel=$(invoiceId?'invSheet-estimate':'inv-estimate-obj');
    if(sel?.value==='__split'&&invoiceId)return {id:null};
    const row=c.doc.rows.find(r=>r.id===sel?.value);
    if(!row||sel.closest('[data-project]')?.dataset.project!==projectId){
      showToast('Выберите этап из сметы объекта');sel?.focus();return false;
    }
    return {id:row.id};
  }
  function ledgerLine(line,editable){
    const s=line.source;
    return `<div class="ec-entry"><div><strong>${esc(s.label)}</strong>
      <small>${esc([s.date?fmtDate(s.date):'',words[line.kind],s.note,s.direct?'Заказчик оплатил напрямую':''].filter(Boolean).join(' · '))}</small>
      ${line.invalid?'<small class="ec-red">Сумма изменилась. Уточните распределение</small>':''}
      ${line.paid!==line.amount?'<small>Оплачено '+money(line.paid)+'</small>':''}</div>
      <div><b>${money(line.amount)}</b><div class="ec-actions">
      ${s.key.startsWith('i:')?'<button type="button" data-ec-show="'+esc(s.key.slice(2))+'">Открыть</button>':''}
      ${editable?'<button type="button" data-ec-edit="'+esc(s.key)+'">Распределить</button>':''}
      </div></div></div>`;
  }
  function balance(plan,actual,closed=false){
    return actual>plan?'<b class="ec-red">Перерасход '+money(actual-plan)+'</b>':
      '<span>'+(closed?'Экономия ':'Остаток ')+money(plan-actual)+'</span>';
  }
  function numbers(plan,actual,label,closed){
    return `<div class="ec-row"><span>${esc(label)}</span><span>${money(plan)}</span><strong>${money(actual)}</strong>${balance(plan,actual,closed)}</div>`;
  }
  function budgetBreakdown(value,closed){
    if(value.isReserve)return '<div class="ec-note">Общий лимит · Материалы '+money(value.materials)+' · Работы '+money(value.works)+'</div>';
    return numbers(value.mPlan,value.materials,'Материалы',closed)+numbers(value.wPlan,value.works,'Работы',closed)
      +(value.reservePlan?'<div class="ec-note">Общий резерв '+money(value.reservePlan)+'</div>':'');
  }
  function groupHtml(g,index,c){
    const rate=g.plan?Math.round(g.actual*100/g.plan):g.actual?null:0;
    const red=g.actual>g.plan,critical=g.subOver||g.near||g.risk;
    const tone=red?'red':critical&&!g.closed?'amber':g.actual||g.closed?'green':'idle';
    const note=g.missing?'Проверьте связь с графиком':g.risk?'Расходы опережают готовность':g.subOver&&!red?'Превышение внутри этапа':'';
    return `<details class="ec-group" data-index="${index}" ${c.open.has(g.name)?'open':''}>
      <summary data-ec-group class="ec-tone-${tone}">
       <div class="ec-row"><span class="ec-title">${esc(g.name)}</span><span>${money(g.plan)}</span><strong>${money(g.actual)}</strong>${balance(g.plan,g.actual,g.closed)}</div>
       <div class="ec-track"><i style="width:${Math.min(100,Math.max(0,rate??100))}%"></i></div>
       <div class="ec-legend">${rate===null?'Без лимита':rate+'% сметы'}${g.actual?' · Оплачено '+money(g.paid):''}${g.closed?' · Закрыт':g.pct!==null?' · Готово '+g.pct+'%':''}${note?' · <b class="ec-amber">'+note+'</b>':''}</div>
      </summary>
      <div class="ec-body">
      ${budgetBreakdown(g,g.closed)}
      <div class="ec-note">Оплачено ${money(g.paid)}${g.tasks.length?' · По графику '+g.tasks.map(t=>esc(t.title)+' ('+t.pct+'%)').join(', '):''}</div>
      ${writable(c)&&!g.isReserve?'<button type="button" data-ec-progress="'+index+'">Готовность и график</button>':''}
      ${g.stages.map(s=>`<details class="ec-leaf" data-row="${esc(s.row.id)}" ${c.open.has('row:'+s.row.id)?'open':''}>
        <summary>${numbers(s.plan,s.actual,stageLabel(s.row),g.closed)}</summary>
        ${budgetBreakdown(s,g.closed)}
        ${s.lines.map(l=>ledgerLine(l,writable(c))).join('')||'<small>Пока нет расходов</small>'}</details>`).join('')}
      </div></details>`;
  }
  function paint(c){
    const el=$('estimateControl');
    if(!access(c)||!c.owner||!el)return;
    const retry='<button type="button" data-ec-retry>Повторить</button>';
    const populated=!!c.doc?.rows.length;
    const header=`<div class="ec-head"><strong>Контроль сметы</strong>
      ${c.doc&&!c.failed&&writable(c)?'<button type="button" data-ec-import>'+(populated?'Обновить из Excel':'Загрузить Excel')+'</button>':''}</div>`;
    el.onclick=e=>{
      if(!owner(c))return;
      const btn=e.target.closest('button');
      if(!btn)return;
      const d=btn.dataset;
      if('ecRetry'in d)load(c);
      if('ecToggle'in d){c.expanded=!c.expanded;paint(c);}
      if('ecPending'in d){c.pending=!c.pending;paint(c);}
      if('ecShow'in d)openInvoiceSheet(d.ecShow);
      if(!writable(c))return;
      if('ecImport'in d)importDialog(c);
      if('ecEdit'in d)allocationDialog(c,c.list.find(s=>s.key===d.ecEdit));
      if('ecProgress'in d)progressDialog(c,c.groups[+d.ecProgress]);
      if('ecOrder'in d)orderDialog(c);
    };
    if(c.failed||!populated){
      el.innerHTML=header+'<div class="ec-note">'+(c.failed?'Не удалось получить смету. '+retry:!c.doc?'Загрузка…':'Смета пока не загружена.')+'</div>';
      return;
    }
    const list=c.list=sources(c);
    const m=calculate(c.doc,list,c.tasks);
    c.groups=m.groups;
    const metric=(label,n,cl='')=>'<div><small>'+label+'</small><b class="'+cl+'">'+(n===null?'—':money(n))+'</b></div>';
    const pendingOnly=m.unassigned&&!m.total.actual;
    const documented=m.total.actual+m.unassigned;
    const estimateDifference=m.total.plan-documented;
    const scroll=el.querySelector('.ec-list')?.scrollTop||0;
    el.innerHTML=header+`<div class="ec-metrics">${metric('По смете',m.total.plan)}${metric('По документам',documented)}${metric(estimateDifference<0?'Перерасход по всей смете':'Остаток по всей смете',Math.abs(estimateDifference),estimateDifference<0?'ec-red':'')}${metric('Превышение отдельных этапов',pendingOnly?null:m.over,m.over?'ec-red':'')}</div>
      <div class="ec-note">Оплачено ${money(documented-m.unpaid)}${m.unpaid>0?' · К оплате '+money(m.unpaid):m.unpaid<0?' · Переплата '+money(-m.unpaid):''}${m.saved>0?' · Экономия закрытых этапов '+money(m.saved):''}</div>
      ${m.pending.length?`<button type="button" class="ec-pending" data-ec-pending aria-expanded="${c.pending}"><span>Не распределено · ${m.pending.length}</span><b>${money(m.unassigned)}</b></button>
        <div class="ec-note">Итоги этапов предварительные, пока не распределены все расходы.</div>
        ${c.pending?'<div class="ec-list">'+m.pending.map(l=>ledgerLine(l,writable(c))).join('')+'</div>':''}`:''}
      <button type="button" data-ec-toggle aria-expanded="${c.expanded}">${c.expanded?'Свернуть этапы':'Расходы по этапам · '+m.groups.length} <span>${c.expanded?'⌃':'⌄'}</span></button>
      ${c.expanded?`<div class="ec-table">${writable(c)&&m.groups.length>1?'<div class="ec-order-toolbar"><button type="button" data-ec-order>Изменить порядок</button></div>':''}<div class="ec-row ec-cols"><span>Этап</span><span>Смета</span><span>Факт</span><span>Разница</span></div>
      ${c.groups.map((g,i)=>groupHtml(g,i,c)).join('')}</div>
      <div class="ec-note">Факт включает документы, в том числе неоплаченные, прямые покупки заказчика и отдельные расходы. Оплаты накладных повторно не учитываются. Гонорар в смету этапов не входит. Непредвиденные расходы — общий лимит, если указан в смете.</div>`:''}`;
    if(scroll&&el.querySelector('.ec-list'))el.querySelector('.ec-list').scrollTop=scroll;
    for(const d of el.querySelectorAll('details')){
      const key=d.dataset.row?'row:'+d.dataset.row:c.groups[+d.dataset.index].name;
      d.ontoggle=()=>{if(d.isConnected)d.open?c.open.add(key):c.open.delete(key);};
    }
  }
  function dialog(c,title,body,onSave,label='Сохранить'){
    if(modal||!owner(c)||!writable(c))return;
    const d=modal=document.createElement('dialog');
    c.dialog=true;d.id='estimateDialog';d.setAttribute('aria-labelledby','ecHeading');
    d.innerHTML=`<form><div class="ec-head"><strong id="ecHeading">${esc(title)}</strong>
      <button type="button" aria-label="Закрыть" data-close>✕</button></div>
      <div class="ec-content">${body}</div>
      <div class="ec-bottom"><div role="alert"></div><button type="submit" data-ec-save>${label}</button></div></form>`;
    document.body.append(d);
    const form=d.querySelector('form'),submit=d.querySelector('[data-ec-save]'),error=d.querySelector('[role=alert]');
    d.querySelector('[data-close]').onclick=()=>{if(!c.saving)close();};
    d.oncancel=e=>{if(c.saving)e.preventDefault();};
    d.onclose=()=>{
      if(d===modal)modal=null;
      d.remove();c.dialog=false;
      if(c.stale&&access(c)){c.stale=false;load(c);}
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(submit.disabled||!owner(c)||!writable(c))return;
      submit.disabled=true;error.textContent='';
      try{
        const next=onSave(d);
        if(next){await save(c,next);if(modal===d)close();}
      }catch(err){error.textContent=err.message||'Не удалось сохранить';}
      finally{submit.disabled=false;}
    };
    d.showModal();
    return d;
  }
  function allocationDialog(c,s){
    if(!s)return;
    const links=c.doc.allocations[s.key]||[];
    const d=dialog(c,'Распределить расход',`<b>${esc(s.label)} · ${money(s.amount)}</b>
      <p class="ec-note">${esc(s.note)} ${s.date?fmtDate(s.date):''}</p>
      <div data-lines></div><button type="button" data-ec-add>+ Разделить по этапам</button>
      <div role="status"></div>`,()=>{
      const rows=readRows();
      if(!rows.length||rows.some(l=>!c.doc.rows.some(r=>r.id===l.id)||!Number.isSafeInteger(l.amount)||l.amount<=0))throw Error('Выберите этап и укажите сумму каждой части.');
      if(remaining()!==0)throw Error('Распределите ровно '+money(s.amount)+'.');
      return {...c.doc,allocations:{...c.doc.allocations,[s.key]:rows}};
    });
    if(!d)return;
    const box=d.querySelector('[data-lines]');
    const readRows=()=>[...box.children].map(el=>{
      const value=el.querySelector('[data-ec-amount]').value.trim().replace(',','.');
      return {id:el.querySelector('[data-ec-stage]').value,kind:el.querySelector('[data-kind]').value,
        amount:/^\d+(?:\.\d{1,2})?$/.test(value)?cents(value):NaN};
    });
    const remaining=()=>s.amount-readRows().reduce((n,l)=>n+(l.amount||0),0);
    const update=()=>{
      const rest=remaining();
      d.querySelector('[role=status]').textContent=rest<0?'Превышение на '+money(-rest):rest?'Осталось распределить '+money(rest):'Сумма совпадает';
      box.querySelectorAll('button').forEach(b=>b.hidden=box.children.length===1);
    };
    function add(l){
      const line=document.createElement('fieldset');
      line.innerHTML=`<label>Этап сметы<select required data-ec-stage><option value="">Выберите этап</option>${options(c.doc.rows,l.id)}</select></label>
        <div class="ec-pair"><label>Статья<select data-kind><option value="materials">Материалы</option><option value="works">Работы</option></select></label>
        <label>Сумма, ₽<input data-ec-amount inputmode="decimal" required value="${l.amount>0?l.amount/100:''}"></label></div>
        <button type="button" class="ec-red">Убрать часть</button>`;
      line.querySelector('[data-kind]').value=l.kind;
      line.querySelector('button').onclick=()=>{line.remove();update();};
      box.append(line);update();
    }
    if(links.length)links.forEach(add);else add({amount:s.amount,kind:s.kind});
    box.oninput=update;d.querySelector('[data-ec-add]').onclick=()=>{add({amount:remaining(),kind:s.kind});box.lastChild.querySelector('select').focus();};
  }
  function progressDialog(c,g){
    const status=Object.hasOwn(c.doc.progress,g.name)?c.doc.progress[g.name]:{};
    const ids=status.taskIds||[];
    const d=dialog(c,'Готовность этапа',`<b>${esc(g.name)}</b>
      <label class="ec-check"><input type="checkbox" data-closed ${g.closed?'checked':''}>Закрыть этап и учесть экономию</label>
      <label>Готовность вручную, %<input data-pct type="number" min="0" max="100" step="1" value="${status.pct??''}" placeholder="Нет данных"></label>
      <p class="ec-note">Выберите работы из графика, чтобы брать среднюю готовность автоматически. Предупреждение появится, если доля расходов обгонит готовность на 20 процентных пунктов.</p>
      ${c.taskError?'<small>График недоступен. Обновите карточку.</small>':c.tasks.map(t=>`<label class="ec-check"><input type="checkbox" data-task="${t.id}" ${ids.includes(t.id)?'checked':''}>${esc(t.title)} · ${t.pct}%</label>`).join('')||'<small>В графике нет работ</small>'}`,()=>{
        const pct=d.querySelector('[data-pct]').value;
        const taskIds=c.taskError?ids:[...d.querySelectorAll('[data-task]:checked')].map(e=>Number(e.dataset.task));
        const status={taskIds,pct:pct===''?null:Number(pct),closed:d.querySelector('[data-closed]').checked};
        return {...c.doc,progress:{...c.doc.progress,[g.name]:status}};
      });
    if(!d)return;
    d.onchange=()=>{d.querySelector('[data-pct]').disabled=!!d.querySelector('[data-task]:checked,[data-closed]:checked');};
    d.onchange();
  }
  function orderDialog(c){
    const initial=[...new Set(c.doc.rows.map(row=>row.group))],order=initial.slice();
    const d=dialog(c,'Порядок этапов','<p class="ec-note">Выберите место каждого этапа. Суммы и оплаты не изменятся.</p><div data-ec-order-list></div>',()=>({
      ...c.doc,rows:order.flatMap(name=>c.doc.rows.filter(row=>row.group===name))
    }),'Сохранить порядок');
    if(!d)return;
    const list=d.querySelector('[data-ec-order-list]'),submit=d.querySelector('[data-ec-save]');
    const renderOrder=()=>{
      list.innerHTML=order.map((name,index)=>`<div class="ec-order-item"><span>${index+1}. ${esc(name)}</span><label>Место<select data-ec-position="${index}" aria-label="Место этапа ${esc(name)}">${order.map((_,position)=>`<option value="${position}" ${position===index?'selected':''}>${position+1}</option>`).join('')}</select></label></div>`).join('');
      submit.disabled=order.every((name,index)=>name===initial[index]);
    };
    list.onchange=e=>{
      const select=e.target.closest('select[data-ec-position]');
      if(!select)return;
      const from=Number(select.dataset.ecPosition),to=Number(select.value);
      if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=order.length||to>=order.length)return;
      const [name]=order.splice(from,1);order.splice(to,0,name);
      renderOrder();
      list.querySelector(`[data-ec-position="${to}"]`)?.focus();
    };
    renderOrder();
  }
  function importDialog(c){
    let next=null;
    const d=dialog(c,'Смета объекта',`<label>Файл Excel<input type="file" accept=".xlsx,.xls"></label>
      <p class="ec-note">Лист «Сводная смета» или таблица с колонками «Этап», «Материалы», «Работы». Суммы в рублях. До 10 МБ.</p>
      <div data-preview></div>`,()=>next,'Применить смету');
    if(!d)return;
    const input=d.querySelector('input'),preview=d.querySelector('[data-preview]'),submit=d.querySelector('[data-ec-save]');
    submit.disabled=true;
    input.onchange=async()=>{
      const file=input.files[0];submit.disabled=true;next=null;
      const err=d.querySelector('[role=alert]');err.textContent='';preview.textContent='';
      if(!file)return;
      try{
        if(file.size>10485760)throw Error('Размер файла превышает 10 МБ.');
        const bytes=await file.arrayBuffer();
        if(modal!==d||!owner(c)||file!==input.files[0])return;
        const rows=window.ArhittekEstimateImport.parse(window.XLSX,bytes);
        const same=new Set(rows.filter(r=>c.doc.rows.some(s=>s.id===r.id&&s.name===r.name&&s.group===r.group)).map(r=>r.id));
        const allocations=Object.fromEntries(Object.entries(c.doc.allocations).filter(([,links])=>links.every(l=>same.has(l.id))));
        const removed=Object.keys(c.doc.allocations).length-Object.keys(allocations).length;
        const progress=Object.fromEntries(Object.entries(c.doc.progress).filter(([g])=>rows.some(r=>r.group===g)));
        const parsed={rows,allocations,progress};
        const {groups,total}=calculate(parsed,[]);
        preview.innerHTML=`<b>${groups.length} этапов · ${money(total.plan)}</b>
          <div class="ec-note">Материалы ${money(total.mPlan)} · Работы ${money(total.wPlan)}${total.reservePlan?' · Непредвиденные расходы '+money(total.reservePlan):''}</div>
          ${c.rev?'<p>Смета заменит текущий план. Привязки сохранятся при совпадении номера и названия подэтапа и раздела.</p>':''}
          ${removed?'<p class="ec-red">Вернутся в «Не распределено» · '+removed+'</p>':''}
          ${groups.map(g=>'<div class="ec-head"><span>'+esc(g.name)+'</span><b>'+money(g.plan)+'</b></div>').join('')}`;
        next=parsed;submit.disabled=false;
      }catch(e){err.textContent=e.message||'Не удалось прочитать смету.';}
    };
  }
  function schedule(id,tasks){
    if(access(active)&&active.id===id&&active.owner&&active.doc){
      active.tasks=tasks;active.taskError=false;paint(active);
    }
  }
  window.addEventListener('arhittek-data-ready',()=>{if(active&&!access(active))clear();});
  window.ARHITTEKEstimate={mount,clear,field,choice,schedule,badge,refreshDefaults};
})();
