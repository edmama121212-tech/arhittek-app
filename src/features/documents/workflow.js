// ARHITTEK document workflow v1
(()=>{
'use strict';
const $=id=>document.getElementById(id);
let editingContractId=null;
let editingContractRevision=null;
let contractSaveInProgress=false;
let contractHistoryRows=[];
let contractHistoryRequest=0,projectContractRequest=0,objectDocumentRequest=0,historyListRequest=0;
let contractDraftVersion=0,contractDefaultsRetry=null;

function setContractDefaultsRetry(retry){
  contractDefaultsRetry=retry;
  const message=$('ct-project-sync-status');
  if(message){
    message.hidden=!retry;
    message.textContent=retry?.conflict?'Договор сохранён. Другой сотрудник изменил реквизиты проекта. Обновите карточку и сверьте их с договором.':
      retry?'Договор сохранён. Реквизиты проекта не обновлены. Повторите сохранение без правок, чтобы обновить только проект.':'';
  }
}
let contractSearchQuery='';
let documentReturnContext=null;
let linkedDocumentProjectId=null;

function currentDocumentOrigin(projectId){
  const objectOpen = $('view-object')?.classList.contains('active') && typeof currentObjectId!=='undefined' && currentObjectId===projectId;
  return {kind:objectOpen?'object':'project', projectId, scrollY:window.scrollY||0};
}
function showWorkspaceView(viewId){
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  $(viewId)?.classList.add('active');
  const nav=document.querySelector('.nav-btn[data-view="'+viewId+'"]');
  if(nav) nav.classList.add('active');
}
function returnFromDocumentView(){
  const ctx=documentReturnContext;
  documentReturnContext=null;
  linkedDocumentProjectId=null;
  if(!ctx){
    showWorkspaceView('view-more');
    document.querySelector('.nav-btn[data-view="view-more"]')?.classList.add('active');
    window.scrollTo(0,0);
    return;
  }
  if(ctx.kind==='object'){
    if(typeof openObjectView==='function') openObjectView(ctx.projectId);
  }else{
    showWorkspaceView('view-projects');
    if(typeof openProjectSheet==='function') openProjectSheet(ctx.projectId);
  }
  setTimeout(()=>window.scrollTo(0,ctx.scrollY||0),0);
}

function escDoc(v){
  return String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}
function contractSnapshotFromForm(){
  return {
    project_id: $('ct-project')?.value || null,
    ...contractFormDetails(),
    ...contractCustomerSnapshot(),
  };
}
function contractLabel(type){
  return (typeof CONTRACT_TYPES!=='undefined' && CONTRACT_TYPES[type]?.label) || ({ar:'Архитектурный проект',di:'Дизайн интерьера',st:'Строительство'})[type] || 'Договор';
}
function contractProjectName(projectId){
  const p=(typeof state!=='undefined' && state.projects||[]).find(x=>x.id===projectId);
  return p?.name || '';
}
function applyContractSnapshot(s){
  if(!s) return;
  contractType=s.contract_type||'ar';
  document.querySelectorAll('#contract-type .yn-btn').forEach(b=>b.classList.toggle('selected',b.dataset.value===contractType));
  const map={
    'ct-project':s.project_id||'','ct-client-name':s.client_name||'','ct-passport':s.passport||'',
    'ct-birthdate':s.birthdate||'','ct-passport-issuer':s.passport_issuer||'','ct-passport-date':s.passport_date||'',
    'ct-address':s.address||'','ct-phone':s.phone||'','ct-number':s.number||'','ct-date':s.date||'',
    'ct-object':s.object||'','ct-scope':s.scope||'','ct-price':s.price??'','ct-advance-pct':s.advance_pct??50,
    'ct-start':s.start_date||'','ct-end':s.end_date||''
  };
  Object.entries(map).forEach(([id,v])=>{const el=$(id); if(el) el.value=v;});
  applyContractCustomer(s);
  applyContractTerms(s);
  applyContractPricing(s.pricing);
  syncContractProjectPicker();
}
function contractRowSnapshot(row){ return row?.changes?.snapshot?.new || row?.changes?.snapshot || null; }

async function queryContractHistory(strict=false){
  const request=++contractHistoryRequest,token=session?.token;
  try{
    const {data,error}=await fetchAllRows(()=>sb.from('audit_log').select('*',{count:'exact'}).eq('entity_type','contract').order('created_at',{ascending:false}));
    if(error) throw error;
    if(token!==session?.token)return [];
    if(request===contractHistoryRequest)contractHistoryRows=data||[];
    return data||[];
  }catch(e){
    if(strict) throw e;
    console.error('contract history load error',e);
    if(request===contractHistoryRequest && token===session?.token)contractHistoryRows=[];
    return null;
  }
}
function latestContractRowsForProject(projectId,rows){
  return latestUniqueContracts(rows).filter(r=>{
    const s=contractRowSnapshot(r);
    return s && s.project_id===projectId;
  });
}
function contractIdentity(s){
  const number=String(s?.number||'').trim().toLowerCase();
  return number ? JSON.stringify([s.project_id||'',number,String(s.object||'').trim().toLowerCase()]) : '';
}
function latestUniqueContracts(rows){
  const seenContracts=new Set(), seenNumbers=new Set(), out=[];
  for(const r of rows){
    const id=r.entity_id||r.id;
    if(seenContracts.has(id)) continue;
    seenContracts.add(id);
    const identity=contractIdentity(contractRowSnapshot(r));
    if(identity && seenNumbers.has(identity)) continue;
    if(identity) seenNumbers.add(identity);
    out.push(r);
  }
  return out;
}
async function renderContractHistory(){
  const list=$('ct-history-list'); if(!list) return;
  const request=++historyListRequest,token=session?.token;
  const history=await queryContractHistory();
  if(request!==historyListRequest||token!==session?.token)return;
  if(!history){list.textContent='Не удалось загрузить договоры. Повторите поиск.';return;}
  if(!history.length){
    list.innerHTML='<div class="empty-state">Сохранённых договоров пока нет</div>'; return;
  }
  let rows=latestUniqueContracts(history);
  if(contractSearchQuery.trim()){
    const q=contractSearchQuery.trim().toLowerCase();
    rows=rows.filter(r=>{
      const s=contractRowSnapshot(r)||{};
      return [s.number,s.client_name,s.object,contractProjectName(s.project_id),contractLabel(s.contract_type)]
        .some(v=>String(v||'').toLowerCase().includes(q));
    });
  }
  if(!rows.length){
    list.innerHTML='<div class="empty-state">По вашему поиску договоры не найдены</div>';
    return;
  }
  list.innerHTML=rows.map(r=>{
    const s=contractRowSnapshot(r)||{}, p=contractProjectName(s.project_id);
    return `<div class="list-item">
      <div style="cursor:pointer;flex:1" data-contract-history-id="${escDoc(r.id)}">
        <div class="li-name">Договор № ${escDoc(s.number||'без номера')} · ${escDoc(contractLabel(s.contract_type))}</div>
        <div class="li-meta">${p?escDoc(p)+' · ':''}${escDoc(s.client_name||'Без заказчика')} · ${escDoc(typeof fmtDateTime==='function'?fmtDateTime(r.created_at):r.created_at||'')}</div>
      </div>
      <div class="li-actions">
        <button class="icon-btn" type="button" data-contract-history-id="${escDoc(r.id)}" title="Редактировать договор">✏️</button>
        <button class="icon-btn danger" type="button" data-delete-contract-row="${escDoc(r.id)}" title="Удалить договор">🗑</button>
      </div>
    </div>`;
  }).join('');
}
async function loadContractVersion(rowId){
  if(contractSaveInProgress) return;
  const draft=++contractDraftVersion,token=session?.token;
  let row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  if(!row){
    const {data}=await sb.from('audit_log').select('*').eq('id',rowId).maybeSingle();
    row=data;
  }
  if(draft!==contractDraftVersion||token!==session?.token)return;
  const s=contractRowSnapshot(row); if(!s) return;
  setContractDefaultsRetry(null);
  editingContractId=row.entity_id;
  editingContractRevision=row.created_at;
  contractEditingSaved=true;
  applyContractSnapshot(s);
  if(contractView) contractView.dataset.dirty='0';
  showToast('Договор открыт для редактирования');
  window.scrollTo({top:0,behavior:'smooth'});
}

async function deleteSavedContract(rowId){
  let row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  if(!row){
    const {data}=await sb.from('audit_log').select('*').eq('id',rowId).maybeSingle();
    row=data;
  }
  if(!row) return;
  const s=contractRowSnapshot(row)||{};
  const label='Договор № '+(s.number||'без номера');
  if(!confirm('Удалить '+label+'? Восстановить его из приложения будет нельзя.')) return;

  try{
    // Удаляем все записи этого договора, чтобы не осталось старых дублей.
    const entityId=row.entity_id;
    if(entityId){
      const {error}=await sb.from('audit_log').delete().eq('entity_type','contract').eq('entity_id',entityId);
      if(error) throw error;
    }else{
      const {error}=await sb.from('audit_log').delete().eq('id',row.id);
      if(error) throw error;
    }

    if(editingContractId===entityId)newContractDraft(false);
    await renderContractHistory();

    if(s.project_id){
      await renderProjectContractList(s.project_id);
      if(typeof currentObjectId!=='undefined' && currentObjectId===s.project_id){
        await renderObjectDocuments(s.project_id);
      }
    }

    showToast('Договор удалён');
  }catch(e){
    console.error(e);
    showToast('Не удалось удалить договор');
  }
}
async function saveContractVersion(){
  if(contractSaveInProgress || !canUseDocuments() || !validateContractPricing()) return;
  const s=contractSnapshotFromForm();
  if(!s.client_name && !s.object && !s.number){showToast('Заполните хотя бы заказчика, объект или номер договора');return;}
  if(!editingContractId) editingContractId=(crypto?.randomUUID?.() || ('contract-'+Date.now()+'-'+Math.random().toString(16).slice(2)));
  const contractId=editingContractId;
  const revision=editingContractRevision,token=session?.token,draft=contractDraftVersion;
  const sameDraft=()=>draft===contractDraftVersion && token===session?.token && editingContractId===contractId;
  const retry=contractDefaultsRetry;
  const retryOnly=retry?.id===contractId && revision===retry.revision && JSON.stringify(retry.snapshot)===JSON.stringify(s);
  const expectedProject=retryOnly?retry.project:state.projects.find(p=>p.id===s.project_id);
  const saveButton=$('ct-save-history');
  contractSaveInProgress=true;
  saveButton.disabled=true;

  const projectName=contractProjectName(s.project_id);
  const actor=(typeof session!=='undefined'&&session?.name)?session.name:'';
  const payloadChanges={
    snapshot:{old:null,new:s},
    project_id:{old:null,new:s.project_id||null}
  };
  if(actor) payloadChanges._actor=actor;

  try{
    const rows=await queryContractHistory(true);
    if(!sameDraft())return;
    const identity=contractIdentity(s);
    const existing=rows.find(r=>r.entity_id===contractId);
    const changedIdentity=identity!==contractIdentity(contractRowSnapshot(existing));
    if(identity && changedIdentity && rows.some(r=>r.entity_id!==contractId && contractIdentity(contractRowSnapshot(r))===identity)){
      showToast('Договор с этим номером уже есть. Откройте его из списка или укажите другой номер.');
      return;
    }
    if(revision && existing?.created_at!==revision){
      showToast('Договор изменился. Откройте свежую версию из списка.');
      await renderContractHistory();
      return;
    }
    let updatedRevision=revision;
    if(!retryOnly && existing){
      updatedRevision=new Date(Math.max(Date.now(),(Date.parse(existing.created_at)||0)+1)).toISOString();
      const {data,error}=await sb.from('audit_log').update({
        entity_name:`Договор № ${s.number||'без номера'}${projectName?' · '+projectName:''}`,
        action:'update',
        changes:payloadChanges,
        created_at:updatedRevision
      }).eq('id',existing.id).eq('created_at',existing.created_at).select('created_at').maybeSingle();
      if(error) throw error;
      if(!data){
        showToast('Договор изменился. Откройте свежую версию из списка.');
        await renderContractHistory();
        return;
      }
      updatedRevision=data.created_at;
    }else if(!retryOnly){
      const {data,error}=await sb.from('audit_log').insert({
        entity_type:'contract', entity_id:contractId,
        entity_name:`Договор № ${s.number||'без номера'}${projectName?' · '+projectName:''}`,
        action:'create', changes:payloadChanges
      }).select('created_at').maybeSingle();
      if(error) throw error;
      if(!data?.created_at)throw new Error('Нет подтверждения записи договора');
      updatedRevision=data.created_at;
    }
    if(token!==session?.token)return;
    let defaultsSaved=false,conflict=false;
    try{
      await saveContractFields(s,expectedProject);
      defaultsSaved=true;
    }catch(error){
      conflict=error.code==='CONTRACT_DEFAULTS_CHANGED';
      console.warn('contract project fields',error);
    }
    if(token!==session?.token)return;
    showToast(defaultsSaved?(retryOnly?'Реквизиты проекта обновлены':'Договор сохранён'):'Договор сохранён. Реквизиты проекта не обновлены.');
    if(sameDraft()){
      setContractDefaultsRetry(defaultsSaved?null:{id:contractId,revision:updatedRevision,snapshot:s,project:expectedProject,conflict});
      contractEditingSaved=true;
      editingContractRevision=updatedRevision;
      if(JSON.stringify(contractSnapshotFromForm())===JSON.stringify(s)) contractView.dataset.dirty='0';
    }
    await renderContractHistory();
    if(s.project_id) await renderProjectContractList(s.project_id);
    if(typeof currentObjectId!=='undefined' && currentObjectId===s.project_id) await renderObjectDocuments(s.project_id);
  }catch(e){ console.error(e); if(sameDraft())showToast(retryOnly?'Договор сохранён. Не удалось повторить обновление проекта.':'Не удалось сохранить договор'); }
  finally{
    contractSaveInProgress=false;
    saveButton.disabled=false;
  }
}
function newContractDraft(notify=true){
  contractDraftVersion++;
  setContractDefaultsRetry(null);
  editingContractId=null;
  editingContractRevision=null;
  contractEditingSaved=false;
  const keepProjectId=linkedDocumentProjectId||null;
  const ids=['ct-client-name','ct-passport','ct-birthdate','ct-passport-issuer','ct-passport-date','ct-address','ct-phone','ct-number','ct-object','ct-price','ct-start','ct-end'];
  ids.forEach(id=>{if($(id))$(id).value='';});
  if($('ct-project')) $('ct-project').value='';
  if($('ct-date')) $('ct-date').value=financeToday();
  if($('ct-advance-pct')) $('ct-advance-pct').value=50;
  resetContractPricing();
  resetContractCustomer();
  syncContractProjectPicker();
  contractType='ar';
  document.querySelectorAll('#contract-type .yn-btn').forEach(b=>b.classList.toggle('selected',b.dataset.value==='ar'));
  if(typeof fillContractDefaults==='function') fillContractDefaults();
  resetContractTerms();
  if(keepProjectId && $('ct-project')){
    $('ct-project').value=keepProjectId;
    $('ct-project').dispatchEvent(new Event('change',{bubbles:true}));
  }
  if(contractView) contractView.dataset.dirty='0';
  if(notify) showToast('Новый договор');
}

function wordContractHtml(s){
  const c=(typeof state!=='undefined'&&state.companyInfo)||{};
  const construction=isConstructionContract(s);
  const executor=construction?'Подрядчик':'Исполнитель';
  const sections=contractSections(s);
  const dateFmt=v=>(typeof fmtDate==='function'?fmtDate(v):v)||'';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Договор</title>
  <style>body{font-family:Arial,sans-serif;font-size:11pt;line-height:1.45;color:#111;margin:32px}h1{text-align:center;font-size:16pt}h2{font-size:12pt;margin-top:22px}table{width:100%;border-collapse:collapse;margin:10px 0}td{vertical-align:top;padding:5px;border:1px solid #bbb}.muted{color:#555}</style></head><body>
  <h1>${construction?'ДОГОВОР ПОДРЯДА':'ДОГОВОР'} № ${escDoc(s.number||'____')}</h1>
  <p style="text-align:center">${escDoc(contractLabel(s.contract_type))}<br>${construction?'г. Грозный, ':''}${escDoc(dateFmt(s.date))}</p>
  <p><b>${executor}:</b> ${escDoc(construction ? contractContractorIntro(s,c) : (c.full_name||c.short_name||'ARHITTEK')+', в лице '+(c.director||'руководителя'))}.</p>
  <p><b>Заказчик:</b> ${escDoc(contractCustomerIntro(s))}.</p>
  ${sections.map(({title,lines},i)=>`<h2>${i+1}. ${escDoc(title)}</h2>${lines.map(line=>`<p>${escDoc(typeof line==='string'?line:line.text)||'&nbsp;'}</p>`).join('')}`).join('')}
  <h2>${sections.length+1}. Реквизиты и подписи</h2>
  <table><tr><td><b>${executor}</b><br>${contractContractorLines(c,construction).map(escDoc).join('<br>')}</td>
  <td><b>Заказчик</b><br>${contractCustomerLines(s).map(escDoc).join('<br>')}</td></tr></table>
  <p style="margin-top:40px">${executor} ____________________ &nbsp;&nbsp;&nbsp; Заказчик ____________________</p>
  </body></html>`;
}
function exportContractToWord(){
  if(!validateContractPricing()) return;
  const s=contractSnapshotFromForm();
  if(!validateContractExport(s)) return;
  const blob=new Blob(['\ufeff',wordContractHtml(s)],{type:'application/msword;charset=utf-8'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
  const safe=(s.number||'bez-nomera').replace(/[^a-zA-Zа-яА-Я0-9_-]/g,'_');
  a.download=`Dogovor-${safe}-${s.date||financeToday()}.doc`;
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  showToast('Word-файл скачивается...');
}

async function detachContractFromProject(rowId,projectId){
  let row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  if(!row){await queryContractHistory();row=contractHistoryRows.find(r=>String(r.id)===String(rowId));}
  if(!row)return;
  const s=contractRowSnapshot(row)||{};
  if(!projectId||s.project_id!==projectId){showToast('Связь договора с проектом изменилась. Обновите список.');return;}
  if(!confirm('Открепить договор № '+(s.number||'без номера')+' от проекта? Сам договор останется сохранённым.'))return;
  try{
    const next={...s,project_id:null};
    const changesObj={...(row.changes||{}),snapshot:{old:s,new:next},project_id:{old:projectId||s.project_id||null,new:null}};
    const actor=(typeof session!=='undefined'&&session?.name)?session.name:'';
    if(actor)changesObj._actor=actor;
    const {data,error}=await sb.from('audit_log').update({
      entity_name:'Договор № '+(s.number||'без номера'),
      action:'update',
      changes:changesObj,
      created_at:new Date(Math.max(Date.now(),(Date.parse(row.created_at)||0)+1)).toISOString()
    }).eq('id',row.id).eq('entity_type','contract').eq('created_at',row.created_at).select('id').maybeSingle();
    if(error)throw error;
    showToast(data?'Договор откреплён. Он остался в сохранённых договорах.':'Договор уже изменён или удалён. Проверьте обновлённый список.');
    await queryContractHistory();
    if(projectId)await renderProjectContractList(projectId);
    if(typeof currentObjectId!=='undefined'&&currentObjectId===projectId)await renderObjectDocuments(projectId);
  }catch(e){console.error(e);showToast('Не удалось открепить договор');}
}
async function detachKpFromProject(kpId,projectId){
  const kp=(state?.kpForms||[]).find(k=>k.id===kpId);
  if(!kp||!projectId||kp.project_id!==projectId)return;
  if(!confirm('Открепить это КП от проекта? Само КП останется в сохранённых.'))return;
  try{
    const query=sb.from('kp_forms').update({project_id:null,updated_at:new Date().toISOString()}).eq('project_id',projectId);
    const {data,error}=await kpVersionQuery(query,kp).select('id').maybeSingle();
    if(error)throw error;
    showToast(data?'КП откреплено. Оно осталось в сохранённых КП.':'КП изменено или удалено. Проверьте обновлённый список.');
    await loadAll();
    if(editingProjectId===projectId){
      renderKpListForProject(projectId);
      refreshProjectKpAttachSelect(projectId);
    }
    if(typeof currentObjectId!=='undefined'&&currentObjectId===projectId)await renderObjectDocuments(projectId);
  }catch(e){console.error(e);showToast('Не удалось открепить КП');}
}
window.detachKpFromProject=detachKpFromProject;
window.detachContractFromProject=detachContractFromProject;

async function renderProjectContractList(projectId){
  const list=$('pf-contract-list'); if(!list||editingProjectId!==projectId)return;
  const request=++projectContractRequest,token=session?.token,draft=projectNumberDraftVersion;
  list.textContent='Загрузка договоров…';
  const history=await queryContractHistory();
  if(request!==projectContractRequest||token!==session?.token||draft!==projectNumberDraftVersion||editingProjectId!==projectId)return;
  if(!history){list.textContent='Не удалось загрузить договоры. Откройте карточку повторно.';return;}
  const rows=latestContractRowsForProject(projectId,history);
  if(!rows.length){list.innerHTML='<div class="empty-state">Договор пока не прикреплён</div>';return;}
  list.innerHTML=rows.map(r=>{const s=contractRowSnapshot(r)||{};return `<div class="list-item"><div style="flex:1"><div class="li-name">Договор № ${escDoc(s.number||'без номера')}</div><div class="li-meta">${escDoc(contractLabel(s.contract_type))} · ${escDoc(s.client_name||'Без заказчика')}</div></div><div class="li-actions"><button type="button" class="icon-btn" data-open-contract-id="${escDoc(r.id)}" title="Открыть">✏️</button><button type="button" class="icon-btn" data-detach-project-contract-id="${escDoc(r.id)}" title="Открепить от проекта">🔗</button></div></div>`;}).join('');
}
function openContractsForProject(projectId){
  documentReturnContext=currentDocumentOrigin(projectId);
  linkedDocumentProjectId=projectId;
  if($('projectSheetOverlay')?.classList.contains('active') && typeof closeProjectSheet==='function') closeProjectSheet();
  openContractsView();
  newContractDraft(false);
}
function openContractHistoryFromAnywhere(rowId){
  const row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  const snap=contractRowSnapshot(row)||{};
  const sourceProject=(typeof editingProjectId!=='undefined'&&editingProjectId) || (typeof currentObjectId!=='undefined'&&currentObjectId) || snap.project_id || null;
  if(sourceProject){
    documentReturnContext=currentDocumentOrigin(sourceProject);
    linkedDocumentProjectId=sourceProject;
  }
  if($('projectSheetOverlay')?.classList.contains('active') && typeof closeProjectSheet==='function') closeProjectSheet();
  openContractsView();
  loadContractVersion(rowId);
}

function refreshKpProjectPicker(){
  const project=(state.projects||[]).find(p=>p.id===editingKpProjectId && !p.deleted_at);
  const label=project?.name|| (editingKpProjectId?'Карточка недоступна':'Выбрать карточку');
  $('kp-project-link').firstElementChild.textContent=label;
}
function renderKpProjectResults(){
  const list=$('kp-project-results');
  const query=$('kp-project-search').value;
  const projects=(state.projects||[]).filter(p=>!p.deleted_at &&
    kpSearchMatches(query,[p.name,p.client_name,p.address,projectNumberPrefix(p)]));
  list.innerHTML=projects.length?projects.map(p=>{
    const details=[p.client_name,p.address].filter(Boolean).join(' · ');
    return `<button type="button" data-kp-project-id="${escDoc(p.id)}"${p.id===editingKpProjectId?' aria-current="true"':''}>
      <strong>${escDoc(p.name||'Карточка без названия')}</strong>
      ${details?`<small>${escDoc(details)}</small>`:''}
    </button>`;
  }).join(''):'<p class="hint" role="status">Карточки не найдены</p>';
  list.scrollTop=0;
}
async function attachKpToCurrentProject(){
  const select=$('pf-kp-attach-select'); if(!select||!editingProjectId||!select.value) return;
  try{
    const projectId=editingProjectId,kp=state.kpForms.find(k=>k.id===select.value);
    if(!kp||kp.project_id){showToast('КП уже прикреплено или недоступно');refreshProjectKpAttachSelect(projectId);return;}
    const query=sb.from('kp_forms').update({project_id:projectId,updated_at:new Date().toISOString()}).is('project_id',null);
    const {data,error}=await kpVersionQuery(query,kp).select('id').maybeSingle();
    if(error)throw error;
    showToast(data?'КП прикреплено к проекту':'КП изменено или удалено. Проверьте обновлённый список.');
    await loadAll();
    if(editingProjectId!==projectId)return;
    renderKpListForProject(projectId);
    refreshProjectKpAttachSelect(projectId);
  }catch(e){console.error(e);showToast('Не удалось прикрепить КП');}
}
function refreshProjectKpAttachSelect(projectId){
  const sel=$('pf-kp-attach-select');if(!sel)return;
  const free=(state?.kpForms||[]).filter(k=>!k.project_id);
  sel.innerHTML='<option value="">— выбрать сохранённое КП —</option>'+free.map(k=>`<option value="${escDoc(k.id)}">${escDoc(k.client_name||k.object||'КП')} · ${escDoc(typeof fmtDate==='function'?fmtDate(k.kp_date):k.kp_date||'')}</option>`).join('');
}
async function renderObjectDocuments(projectId){
  const box=$('objDocumentsContent'); if(!box||currentObjectId!==projectId)return;
  const request=++objectDocumentRequest,token=session?.token;
  box.textContent='Загрузка документов…';
  const history=await queryContractHistory();
  if(request!==objectDocumentRequest||token!==session?.token||currentObjectId!==projectId)return;
  if(!history){box.textContent='Не удалось загрузить договоры. Откройте объект повторно.';return;}
  const contracts=latestContractRowsForProject(projectId,history);
  const kps=(state?.kpForms||[]).filter(k=>k.project_id===projectId);
  const cHtml=contracts.length?contracts.map(r=>{const s=contractRowSnapshot(r)||{};return `<div class="list-item"><div style="flex:1"><div class="li-name">Договор № ${escDoc(s.number||'без номера')}</div><div class="li-meta">${escDoc(s.client_name||'Без заказчика')}</div></div><div class="li-actions"><button class="icon-btn" type="button" data-object-contract-id="${escDoc(r.id)}" title="Открыть">✏️</button><button class="icon-btn" type="button" data-object-detach-contract-id="${escDoc(r.id)}" title="Открепить">🔗</button></div></div>`;}).join(''):'<div class="empty-state">Договоров нет</div>';
  const kHtml=kps.length?kps.map(k=>`<div class="list-item"><div style="flex:1"><div class="li-name">КП · ${escDoc(k.client_name||'Без имени')}</div><div class="li-meta">${escDoc(typeof fmtDate==='function'?fmtDate(k.kp_date):k.kp_date||'')} · ${escDoc(kpMoney(kpRowSummary(k)))}</div></div><div class="li-actions"><button class="icon-btn" type="button" data-object-kp-id="${escDoc(k.id)}" title="Открыть">✏️</button><button class="icon-btn" type="button" data-object-detach-kp-id="${escDoc(k.id)}" title="Открепить">🔗</button></div></div>`).join(''):'<div class="empty-state">КП нет</div>';
  box.innerHTML=`<div class="project-eyebrow">Договоры</div>${cHtml}<div class="project-eyebrow" style="margin-top:12px">Коммерческие предложения</div>${kHtml}<div class="btn-row" style="margin-top:10px"><button class="btn btn-secondary" type="button" id="objNewContractBtn">+ Договор</button><button class="btn btn-secondary" type="button" id="objNewKpBtn">+ КП</button></div><button class="btn btn-secondary" type="button" id="objDownloadPriceBtn" style="margin-top:8px">Скачать прайс по направлению</button>`;
  $('objNewContractBtn')?.addEventListener('click',()=>openContractsForProject(projectId));
  $('objNewKpBtn')?.addEventListener('click',()=>openKpViewForProject(projectId));
  $('objDownloadPriceBtn')?.addEventListener('click',()=>window.openPriceListSheet?.(projectId));
}

// Inject contract history/actions.
const contractView=$('view-contracts');
if(contractView){
  const typeLabel=contractView.querySelector('.section-label');
  if(typeLabel){
    const historyLabel=document.createElement('div');historyLabel.className='section-label';historyLabel.innerHTML='<span class="lbl-text">Сохранённые договоры</span><span class="section-label-line"></span>';
    const search=document.createElement('div');search.className='search-box';search.innerHTML='<input type="text" id="ct-history-search" placeholder="Поиск по номеру, клиенту, объекту или проекту"><button class="search-clear" id="ct-history-searchClear" type="button">✕</button>';
    const historyCard=document.createElement('div');historyCard.id='ct-history-list';historyCard.className='card';historyCard.style.marginBottom='8px';
    const newBtn=document.createElement('button');newBtn.type='button';newBtn.id='ct-new';newBtn.className='btn btn-secondary';newBtn.style.marginBottom='12px';newBtn.textContent='+ Новый договор';
    contractView.insertBefore(historyLabel,typeLabel);contractView.insertBefore(search,typeLabel);contractView.insertBefore(historyCard,typeLabel);contractView.insertBefore(newBtn,typeLabel);
    const searchInput=$('ct-history-search'), searchClear=$('ct-history-searchClear');
    const syncSearch=()=>{contractSearchQuery=searchInput?.value||'';search?.classList.toggle('has-value',!!contractSearchQuery);renderContractHistory();};
    searchInput?.addEventListener('input',syncSearch);
    searchClear?.addEventListener('click',()=>{searchInput.value='';syncSearch();searchInput.focus();});
  }
  const pdf=$('ct-export-pdf');
  if(pdf){
    pdf.textContent='Скачать PDF';
    const save=document.createElement('button');save.type='button';save.id='ct-save-history';save.className='btn btn-primary';save.style.marginBottom='8px';save.textContent='Сохранить договор';
    const word=document.createElement('button');word.type='button';word.id='ct-export-word';word.className='btn btn-secondary';word.style.marginBottom='8px';word.textContent='Скачать Word';
    const del=document.createElement('button');del.type='button';del.id='ct-delete-contract';del.className='btn btn-danger';del.style.marginTop='8px';del.textContent='Удалить договор';
    pdf.parentNode.insertBefore(save,pdf);pdf.parentNode.insertBefore(word,pdf);pdf.parentNode.insertBefore(del,pdf.nextSibling);
    const status=document.createElement('p');status.id='ct-project-sync-status';status.setAttribute('role','status');status.hidden=true;
    save.before(status);
    del.addEventListener('click',async()=>{
      if(!editingContractId){showToast('Сначала откройте сохранённый договор');return;}
      await queryContractHistory();
      const row=contractHistoryRows.find(r=>r.entity_id===editingContractId);
      if(!row){showToast('Сохранённый договор не найден');return;}
      deleteSavedContract(row.id);
    });
  }
  $('ct-history-list')?.addEventListener('click',e=>{
    const del=e.target.closest('[data-delete-contract-row]');
    if(del){ e.stopPropagation(); deleteSavedContract(del.dataset.deleteContractRow); return; }
    const b=e.target.closest('[data-contract-history-id]');
    if(b && (contractView.dataset.dirty!=='1' || confirm('Открыть другой договор без сохранения текущих правок?'))) loadContractVersion(b.dataset.contractHistoryId);
  });
  $('ct-new')?.addEventListener('click',()=>{
    if(contractSaveInProgress) return;
    if(contractView.dataset.dirty==='1' && !confirm('Создать новый договор без сохранения текущих правок?')) return;
    newContractDraft();
  });
  $('ct-save-history')?.addEventListener('click',saveContractVersion);
  $('ct-export-word')?.addEventListener('click',exportContractToWord);
}

// Inject contracts + existing-KP attachment into the project Documents tab.
const kpList=$('pf-kp-list');
if(kpList && !$('pf-contract-list')){
  const kpBtn=$('pf-create-kp');
  const attach=document.createElement('div');attach.className='card';attach.style.margin='8px 0 0';
  attach.innerHTML='<div class="field" style="margin-bottom:8px"><label>Прикрепить сохранённое КП</label><select id="pf-kp-attach-select"><option value="">— выбрать сохранённое КП —</option></select></div><button type="button" class="btn btn-secondary" id="pf-kp-attach-btn">Прикрепить КП</button>';
  kpBtn?.after(attach);
  const label=document.createElement('div');label.className='section-label';label.style.margin='18px 0 10px';label.innerHTML='<span class="lbl-text">Договоры</span><span class="section-label-line"></span>';
  const list=document.createElement('div');list.id='pf-contract-list';list.className='card';list.style.marginBottom='8px';
  const btn=document.createElement('button');btn.type='button';btn.id='pf-create-contract';btn.className='btn btn-secondary';btn.textContent='+ Создать / прикрепить договор';
  attach.after(label,list,btn);
  $('pf-kp-attach-btn')?.addEventListener('click',attachKpToCurrentProject);
  list.addEventListener('click',e=>{
    const detach=e.target.closest('[data-detach-project-contract-id]');
    if(detach){detachContractFromProject(detach.dataset.detachProjectContractId,editingProjectId);return;}
    const b=e.target.closest('[data-open-contract-id]');
    if(b)openContractHistoryFromAnywhere(b.dataset.openContractId);
  });
  btn.addEventListener('click',()=>{if(editingProjectId)openContractsForProject(editingProjectId);});
}

// Keep the editor's project ID as the source for saving and reopening proposals.
const kpProjectDialog=$('kp-project-dialog');
$('kp-saved-search').addEventListener('input',renderKpSavedList);
$('kp-project-link').addEventListener('click',()=>{
  $('kp-project-search').value='';
  renderKpProjectResults();
  kpProjectDialog.showModal();
  $('kp-project-search').focus();
});
$('kp-project-search').addEventListener('input',renderKpProjectResults);
$('kp-project-close').addEventListener('click',()=>kpProjectDialog.close());
kpProjectDialog.addEventListener('cancel',e=>{
  e.preventDefault();
  kpProjectDialog.close();
});
kpProjectDialog.addEventListener('close',()=>$('kp-project-link').focus());
kpProjectDialog.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
function chooseKpProject(projectId){
  if(editingKpProjectId!==projectId){
    editingKpProjectId=projectId;
    $('view-kp').dataset.dirty='1';
    refreshKpProjectPicker();
  }
  kpProjectDialog.close();
}
$('kp-project-results').addEventListener('click',e=>{
  const button=e.target.closest('[data-kp-project-id]');
  if(button){
    const project=state.projects.find(p=>String(p.id)===button.dataset.kpProjectId && !p.deleted_at);
    if(project)chooseKpProject(project.id);
  }
});
$('kp-project-unlink').addEventListener('click',()=>chooseKpProject(null));

// Inject documents into construction object card.
const objSummary=$('objSummary');
if(objSummary && !$('objDocumentsContent')){
  const label=document.createElement('div');label.className='section-label';label.style.marginTop='14px';label.innerHTML='<span class="lbl-text">Документы</span><span class="section-label-line"></span>';
  const box=document.createElement('div');box.id='objDocumentsContent';box.className='card';
  objSummary.after(label,box);
  box.addEventListener('click',e=>{
    const dc=e.target.closest('[data-object-detach-contract-id]');
    if(dc){detachContractFromProject(dc.dataset.objectDetachContractId,typeof currentObjectId!=='undefined'?currentObjectId:null);return;}
    const dk=e.target.closest('[data-object-detach-kp-id]');
    if(dk){detachKpFromProject(dk.dataset.objectDetachKpId,typeof currentObjectId!=='undefined'?currentObjectId:null);return;}
    const c=e.target.closest('[data-object-contract-id]');if(c){openContractHistoryFromAnywhere(c.dataset.objectContractId);return;}
    const k=e.target.closest('[data-object-kp-id]');if(k){loadKpFormById(k.dataset.objectKpId);}
  });
}

// Wrap existing flows so the new document UI stays in sync.
if(typeof openContractsView==='function'){
  const old=openContractsView;
  openContractsView=function(){
    const r=old.apply(this,arguments);
    contractDraftVersion++;
    editingContractId=null;
    editingContractRevision=null;
    setContractDefaultsRetry(null);
    if(!linkedDocumentProjectId) newContractDraft(false);
    renderContractHistory();
    if(contractView) contractView.dataset.dirty='0';
    return r;
  };
}
if(typeof openProjectSheet==='function'){
  const old=openProjectSheet;
  openProjectSheet=function(id){old.apply(this,arguments);if(id){renderProjectContractList(id);refreshProjectKpAttachSelect(id);}else{if($('pf-contract-list'))$('pf-contract-list').innerHTML='<div class="empty-state">Сохраните проект, чтобы прикреплять договоры</div>';refreshProjectKpAttachSelect('');}};
}
if(typeof openObjectView==='function'){
  const old=openObjectView;
  openObjectView=function(id){const r=old.apply(this,arguments);setTimeout(()=>renderObjectDocuments(id),0);return r;};
}
if(typeof openKpView==='function'){
  const old=openKpView;
  openKpView=function(){const r=old.apply(this,arguments);refreshKpProjectPicker();return r;};
}
if(typeof loadKpForm==='function'){
  const old=loadKpForm;
  loadKpForm=function(kp){const r=old.apply(this,arguments);refreshKpProjectPicker();return r;};
}
if(typeof resetKpForm==='function'){
  const old=resetKpForm;
  resetKpForm=function(){
    const keep=linkedDocumentProjectId||null;
    const r=old.apply(this,arguments);
    if(keep) editingKpProjectId=keep;
    refreshKpProjectPicker();
    if(keep){
      const p=(state?.projects||[]).find(x=>x.id===keep);
      if(p){
        if($('kp-client-name'))$('kp-client-name').value=p.client_name||'';
        if($('kp-client-phone'))$('kp-client-phone').value=p.phone||'';
        if($('kp-object'))$('kp-object').value=p.address||p.name||'';
      }
    }
    if($('view-kp'))$('view-kp').dataset.dirty='0';
    return r;
  };
}
if(typeof saveKpForm==='function'){
  const old=saveKpForm;
  saveKpForm=async function(){
    const projectId=editingKpProjectId;
    const r=await old.apply(this,arguments);
    if(r===true && projectId && currentObjectId===projectId)renderObjectDocuments(projectId);
    return r;
  };
}

// Existing addEventListener bindings in index.html keep the original function reference,
 // so refresh the enhanced UI explicitly after those legacy handlers run.
 $('openContractsBtn')?.addEventListener('click',()=>{documentReturnContext=null;linkedDocumentProjectId=null;setTimeout(()=>{newContractDraft(false);renderContractHistory();},0);});
 $('openKpBtn')?.addEventListener('click',()=>{documentReturnContext=null;linkedDocumentProjectId=null;resetKpForm();});

 // Existing index.html back handlers always go to «Ещё». Capture the click first
 // so documents opened from a project/object return to the same place.
 ['contractsBack','kpBack'].forEach(id=>{
   $(id)?.addEventListener('click',e=>{
     if(documentReturnContext){
       e.preventDefault();e.stopImmediatePropagation();
       returnFromDocumentView();
     }
   },true);
 });

 // Remember where KP was opened from, including the construction object view.
 if(typeof openKpViewForProject==='function'){
   const originalOpenKpForProject=openKpViewForProject;
   openKpViewForProject=function(projectId){
     documentReturnContext=currentDocumentOrigin(projectId);
     linkedDocumentProjectId=projectId;
     return originalOpenKpForProject.apply(this,arguments);
   };
 }
 if(typeof loadKpFormById==='function'){
   const originalLoadKpById=loadKpFormById;
   loadKpFormById=function(id){
     const sourceProject=$('projectSheetOverlay')?.classList.contains('active')?editingProjectId:
       $('view-object')?.classList.contains('active')?currentObjectId:null;
     if(sourceProject){
       documentReturnContext=currentDocumentOrigin(sourceProject);
       linkedDocumentProjectId=sourceProject;
     }else if(!$('view-kp')?.classList.contains('active')){
       documentReturnContext=null;
       linkedDocumentProjectId=null;
     }
     return originalLoadKpById.apply(this,arguments);
   };
 }

 window.openContractsForProject=openContractsForProject;
 window.renderProjectContractList=renderProjectContractList;
 window.exportContractToWord=exportContractToWord;
})();


