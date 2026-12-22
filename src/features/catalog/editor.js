// ============================================================
// КАРТОЧКИ ПРОЕКТОВ
// ============================================================

// Catalogue administration belongs only to the verified owner.
function canEditCards(){return isOwner();}

// State карточек
let cardsData = [];
let currentCardFloorFilter = 'all';
let currentCardStyleFilter = 'all';
let currentFeatureFilter = 'all';
let ceStyleSelected = '';
let ceFeatureSelected = [];
let ceCurrentId = null;
let cePdfImportMeta = null;
let ceAlbumContents = [];
let ceContentsChanged = false;
let ceScreenshotPlans = {};
let cardEditorGeneration = 0;
const cardSavesInFlight = new Set();
const cardImageSelections = new Map();
let ceImages = CatalogFloors.slots(); // facade1, facade2, floor1, floor2, floor3, basement
let ceThumbs = CatalogFloors.slots();
let ceFloorsSelected = 2;
// Preserve the exact plan inputs shown when an existing card was opened.
// Safe descriptive edits must not re-upload or rewrite old plans.
let cePlanSaveBaseline = null;
let ceOpenedCard=null,ceOpenedFields=null;
function captureCardPlanState(){
  const value=id=>document.getElementById(id)?.value?.trim()||'';
  return {
    fields:[value('ce-num'),ceFloorsSelected,ceFeatureSelected.includes('basement'),ceFeatureSelected.includes('mansard'),value('ce-area'),value('ce-footprint'),value('ce-beds'),value('ce-baths'),
      ...CatalogFloors.definitions.flatMap(f=>[value('ce-area'+f.suffix),value('ce-expl'+f.suffix)])],
    images:ceImages.slice(),thumbnails:ceThumbs.slice()
  };
}
function cardPlanUnchanged(){
  if(!cePlanSaveBaseline)return false;
  const now=captureCardPlanState(),before=cePlanSaveBaseline;
  return JSON.stringify(now.fields)===JSON.stringify(before.fields)
    && now.images.length===before.images.length && now.images.every((image,i)=>image===before.images[i])
    && now.thumbnails.length===before.thumbnails.length && now.thumbnails.every((image,i)=>image===before.thumbnails[i]);
}

// Показ/скрытие adminbar при смене view
function applyCardsRole(){
  const bar = document.getElementById('cards-admin-bar');
  const linksSection = document.getElementById('cards-links-section');
  if(canEditCards()){
    if(bar){ bar.style.display = 'block'; }
    if(linksSection){ linksSection.style.display = 'block'; }
  } else {
    if(bar){ bar.style.display = 'none'; }
    if(linksSection){ linksSection.style.display = 'none'; }
  }
}

// ── Загрузка карточек из Supabase ──
let cardsLoadPromise=null,catalogAccessGeneration=0;
function clearPrivateCatalog(){
  projectSale.reset();
  catalogAccessGeneration++;
  cardEditorGeneration++;
  shareListGeneration++;
  cardsLoadPromise=null;
  closeCardEditor();
  closeCardViewer();
  cardsData=[];
  cardViewerList=[];
  cardViewerIndex=0;
  ceOpenedCard=ceOpenedFields=ceCurrentId=cePdfImportMeta=cePlanSaveBaseline=null;
  ceImages=window.CatalogFloors?.slots?.()||[];
  ceThumbs=window.CatalogFloors?.slots?.()||[];
  ceScreenshotPlans={};
  ceAlbumContents=[];
  ceScanPending={};
  ceContentsChanged=false;
  ceStyleSelected='';
  ceFeatureSelected=[];
  ceFloorsSelected=2;
  cardImageSelections.clear();
  pendingCatalogLinks.clear();
  shareLinkProjectId=null;
  invalidateShareLink();
  const sheet=document.getElementById('shareLinkOverlay');
  sheet.classList.remove('active');
  sheet.dataset.dirty='0';
  document.getElementById('cardEditorOverlay').dataset.dirty='0';
  for(const id of ['cards-search','catalog-pdf-file','sl-name'])document.getElementById(id).value='';
  for(const id of ['cards-list','cards-links-list','cards-stats','cards-search-count','catalog-conditions','cards-pdf-result',
    'ce-quality-status','ce-contents-status','cardViewerCounter','prev-title','prev-tags','prev-num','prev-area','prev-beds',
    'prev-footprint','prev-prices','prev-album-contents'])document.getElementById(id)?.replaceChildren();
  document.querySelectorAll('#cardEditorOverlay input,#cardEditorOverlay textarea').forEach(field=>{
    if(field.type==='checkbox')field.checked=false;
    else if(field.type!=='radio')field.value='';
  });
  document.querySelectorAll('#cardEditorOverlay img[id]').forEach(img=>img.removeAttribute('src'));
  document.querySelectorAll('#cardEditorOverlay .ce-scan-status,#cardEditorOverlay [id$="-rows"],#cardEditorOverlay [id$="-badge"],#cardEditorOverlay [id^="prev-total"]').forEach(el=>el.replaceChildren());
  document.querySelectorAll('#cardEditorOverlay canvas').forEach(canvas=>{canvas.width=0;});
  document.getElementById('catalog-extra').open=false;
  currentCardFloorFilter=currentCardStyleFilter=currentFeatureFilter='all';
  for(const id of ['cards-filters','feature-filters','style-filters']){
    setCatalogFilterButton('#'+id+' .filter-chip',document.querySelector('#'+id+' .filter-chip'));
  }
  for(const id of ['cards-links-section','cards-admin-bar','cardViewerEditBtn','cardViewerPdfBtn'])document.getElementById(id).style.display='none';
}
function loadCards(){
  if(cardsLoadPromise)return cardsLoadPromise;
  const actor=session?.token,access=catalogAccessGeneration;
  cardsLoadPromise=(async()=>{
  try{
    const { data, error } = await fetchAllRows(()=>sb.from('project_cards')
      .select('*',{count:'exact'})
      .is('deleted_at', null)
      .order('created_at', { ascending: false }));
    if(error) throw error;
    if(actor!==session?.token||access!==catalogAccessGeneration)return;
    cardsData = data || [];
    applyCardsRole();
    renderCardsStats();
    renderCardsList();
    renderShareLinks();
    backfillCardThumbnails(); // фоново, не блокирует отрисовку
  } catch(e){
    console.error('loadCards error', e);
  }
  })().finally(()=>{if(access===catalogAccessGeneration)cardsLoadPromise=null;});
  return cardsLoadPromise;
}

// Декодирует картинку (data: или https:) в маленький JPEG-превью через canvas.
function makeThumbFromUrl(url){
  return new Promise((resolve, reject)=>{
    const img = new Image();
    if(!url.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = ()=>{
      let w = img.naturalWidth, h = img.naturalHeight;
      if(w > THUMB_MAX_SIDE || h > THUMB_MAX_SIDE){
        if(w >= h){ h = Math.round(h*THUMB_MAX_SIDE/w); w = THUMB_MAX_SIDE; }
        else      { w = Math.round(w*THUMB_MAX_SIDE/h); h = THUMB_MAX_SIDE; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      try{ resolve(canvas.toDataURL('image/jpeg', THUMB_QUALITY)); }
      catch(e){ reject(e); }
    };
    img.onerror = reject;
    img.src = url;
  });
}

// Разовая фоновая починка старых карточек каталога:
//  1) картинки, всё ещё хранящиеся как base64 прямо в строке БД (раздувают project_cards),
//     выгружаются в Storage и заменяются на URL;
//  2) для всех фото генерируется маленькое превью (thumbnails) — чтобы список каталога
//     не грузил полноразмерные фото ради иконки 56×56.
// Идемпотентно — карточки, у которых всё уже в порядке, пропускаются.
async function backfillCardThumbnails(){
  if(!canEditCards()) return;
  const actor=session?.token,access=catalogAccessGeneration;
  const active=()=>canEditCards()&&access===catalogAccessGeneration&&actor===session?.token;
  const needsWork = cardsData.filter(c =>
    Array.isArray(c.images) && c.images.some(Boolean) &&
    (!Array.isArray(c.thumbnails) || c.thumbnails.length < c.images.filter(Boolean).length || c.images.some(im=>im && im.startsWith('data:')))
  );
  if(!needsWork.length) return;
  for(const card of needsWork){
    try{
      const newImages = [];
      const newThumbs = [];
      for(let i=0;i<card.images.length;i++){
        if(!active())return;
        const src = card.images[i];
        if(!src){ newImages.push(null); newThumbs.push(null); continue; }
        let fullUrl = src;
        if(src.startsWith('data:')){
          const blob = dataURLtoBlob(src);
          const fileName = `cards/backfill_${card.id}_${Date.now()}_${i}_${Math.random().toString(36).slice(2,7)}.jpg`;
          const {error: upErr} = await sb.storage.from('expense-photos').upload(fileName, blob, {contentType:'image/jpeg', upsert:true});
          if(upErr) throw upErr;
          fullUrl = sb.storage.from('expense-photos').getPublicUrl(fileName).data.publicUrl;
        }
        newImages.push(fullUrl);
        const thumbDataUrl = await makeThumbFromUrl(fullUrl);
        if(!active())return;
        const thumbBlob = dataURLtoBlob(thumbDataUrl);
        const thumbName = `cards/thumb_${card.id}_${Date.now()}_${i}_${Math.random().toString(36).slice(2,7)}.jpg`;
        const {error: thErr} = await sb.storage.from('expense-photos').upload(thumbName, thumbBlob, {contentType:'image/jpeg', upsert:true});
        if(thErr) throw thErr;
        newThumbs.push(sb.storage.from('expense-photos').getPublicUrl(thumbName).data.publicUrl);
      }
      if(!active())return;
      const stamp=new Date().toISOString();
      const {error:updErr,data:updated}=await guardCatalogVersion(sb.from('project_cards')
        .update({images:newImages,thumbnails:newThumbs,updated_at:stamp}),card).select('id').maybeSingle();
      if(updErr)throw updErr;
      if(!active())return;
      if(!updated)continue;
      const current=cardsData.indexOf(card);
      if(current>=0)cardsData[current]={...card,images:newImages,thumbnails:newThumbs,updated_at:stamp};
    }catch(e){ console.warn('Не удалось обновить превью карточки каталога', card.id, e); }
  }
  if(active())renderCardsList();
}

// ── Рендер списка карточек ──
function setCatalogFilterButton(selector,selected){
  document.querySelectorAll(selector).forEach(button=>{
    button.classList.toggle('active',button===selected);
    button.setAttribute('aria-pressed',String(button===selected));
  });
}
function resetCatalogFilters(){
  currentCardFloorFilter=currentFeatureFilter=currentCardStyleFilter='all';
  document.getElementById('cards-search').value='';
  for(const id of ['cards-filters','feature-filters','style-filters']){
    setCatalogFilterButton('#'+id+' .filter-chip',document.querySelector('#'+id+' .filter-chip'));
  }
  document.getElementById('catalog-extra').open=false;
  renderCardsList();
}

function filterCards(val, el){
  currentCardFloorFilter = val;
  setCatalogFilterButton('#cards-filters .filter-chip',el);
  renderCardsList();
}

function filterStyle(val, el){
  currentCardStyleFilter = val;
  setCatalogFilterButton('#style-filters .filter-chip',el);
  renderCardsList();
}

function filterFeature(val, el){
  currentFeatureFilter = val;
  setCatalogFilterButton('#feature-filters .filter-chip',el);
  renderCardsList();
}

// Счётчик каталога: общее число проектов + разбивка по этажам и стилю.
// Всегда по ПОЛНОМУ каталогу (не зависит от текущего фильтра) — это обзор
// состава каталога, а не счётчик отфильтрованных результатов.
function renderCardsStats(){
  const el = document.getElementById('cards-stats');
  if(!el) return;
  if(!cardsData.length){ el.innerHTML = ''; return; }

  const total = cardsData.length;
  const byFloors = {1:0, 2:0, '3plus':0};
  let classic = 0, modern = 0;
  cardsData.forEach(c=>{
    const f = Number(c.floors) || 1;
    if(f >= 3) byFloors['3plus']++;
    else byFloors[f] = (byFloors[f]||0) + 1;
    const tags = Array.isArray(c.tags) ? c.tags : (c.tags||'').split(',').map(t=>t.trim());
    if(tags.includes('Классический')) classic++;
    if(tags.includes('Современный')) modern++;
  });

  const maxFloorCount = Math.max(byFloors[1], byFloors[2], byFloors['3plus'], 1);
  const barPct = n => Math.max(n>0?6:0, Math.round((n/maxFloorCount)*100));

  el.innerHTML = `
    <div class="cat-statbar">
      <div class="cat-stat-total"><div class="v">${total}</div><div class="l">всего</div></div>
      <div class="cat-stat-breakdown">
        <div class="cat-sb-row"><span class="cat-sb-label">1 этаж</span><div class="cat-sb-bars"><div class="cat-sb-seg" style="width:${barPct(byFloors[1])}%; opacity:${byFloors[1]?1:0.25};"></div></div><span class="cat-sb-val">${byFloors[1]}</span></div>
        <div class="cat-sb-row"><span class="cat-sb-label">2 этажа</span><div class="cat-sb-bars"><div class="cat-sb-seg" style="width:${barPct(byFloors[2])}%; opacity:${byFloors[2]?1:0.25};"></div></div><span class="cat-sb-val">${byFloors[2]}</span></div>
        <div class="cat-sb-row"><span class="cat-sb-label">3+ этажей</span><div class="cat-sb-bars"><div class="cat-sb-seg" style="width:${barPct(byFloors['3plus'])}%; opacity:${byFloors['3plus']?1:0.25};"></div></div><span class="cat-sb-val">${byFloors['3plus']}</span></div>
      </div>
    </div>
    <div class="cat-stat-grid">
      <div class="cat-stat-tile"><div class="v">${classic}</div><div class="l">Классический стиль</div></div>
      <div class="cat-stat-tile"><div class="v">${modern}</div><div class="l">Современный стиль</div></div>
    </div>
  `;
}

function catalogProjectNumber(card){
  return String(card.project_number || '').trim().replace(/^№\s*/, '')
    || String(card.title || '').match(/№\s*(\d+(?:-[\p{L}\d]+)*)/u)?.[1] || '';
}

function catalogListTitle(card){
  const title = card.title || '';
  const number = catalogProjectNumber(card);
  if (!number || title.match(/№\s*(\d+(?:-[\p{L}\d]+)*)/u)?.[1] === number) return title || 'Без названия';
  return title ? `№${number} — ${title}` : `№${number}`;
}

function renderCardsList(){
  const container = document.getElementById('cards-list');
  if(!container) return;

  const normalize = value => String(value || '').toLowerCase().replace(/ё/g,'е').replace(/№\s*/g,'').trim();
  const terms = normalize(document.getElementById('cards-search')?.value).split(/\s+/).filter(Boolean);
  let filtered = cardsData.filter(card => {
    const label = normalize(catalogListTitle(card));
    return terms.every(term => label.includes(term));
  }).sort(CatalogFloors.compareCards(studioPrefs.catalogOrder));
  if(currentCardFloorFilter !== 'all'){
    const floorCount = Number(currentCardFloorFilter);
    filtered = filtered.filter(card => floorCount === 3 ? Number(card.floors) >= 3 : Number(card.floors) === floorCount);
  }
  if(currentFeatureFilter !== 'all'){
    const featureTagMap = {basement:'Цокольный этаж',mansard:'Мансарда',flat:'Плоская кровля'};
    const featureTag = featureTagMap[currentFeatureFilter];
    if(featureTag){
      filtered = filtered.filter(c => {
        const tags = Array.isArray(c.tags) ? c.tags : (c.tags||'').split(',').map(t=>t.trim());
        return tags.includes(featureTag);
      });
    }
  }
  if(currentCardStyleFilter !== 'all'){
    const styleKey = currentCardStyleFilter === 'classic' ? 'Классический' : 'Современный';
    filtered = filtered.filter(c => {
      const tags = Array.isArray(c.tags) ? c.tags : (c.tags||'').split(',').map(t=>t.trim());
      return tags.includes(styleKey);
    });
  }

  const stats = document.getElementById('cards-stats');
  if (stats) stats.hidden = !studioPrefs.catalogStats || terms.length > 0;
  const count = document.getElementById('cards-search-count');
  if (count) count.textContent = 'Найдено проектов: ' + filtered.length;
  const conditions = document.getElementById('catalog-conditions');
  if(conditions)conditions.textContent=[...document.querySelectorAll('#catalog-extra .filter-chip.active:not(:first-child)')].map(el=>el.textContent).join(' · ');
  const reset = document.querySelector('#view-cards .catalog-reset');
  if(reset)reset.disabled=!terms.length && [currentCardFloorFilter,currentFeatureFilter,currentCardStyleFilter].every(v=>v==='all');
  cardViewerList=filtered;


  if(!filtered.length){
    container.innerHTML = `<div class="note" style="text-align:center;padding:40px 0;opacity:0.5;">
      ${cardsData.length ? 'Проекты не найдены' : 'Проектов ещё нет'}
    </div>`;
    return;
  }


  const sales=catalogSales();
  container.innerHTML = filtered.map(card => {
    const sale=sales.get(card.id);
    const title = catalogListTitle(card);
    const preview = card.thumbnails?.[0] || card.images?.[0];
    return `
    <div class="card catalog-list-card" onclick="if (!event.target.closest('button')) viewCard('${card.id}')">
      ${canEditCards() ? `<button class="icon-btn" aria-label="Получить ссылку на ${escapeHtml(title)}" title="Получить ссылку на этот проект" onclick="event.stopPropagation(); createShareLinkForProject('${card.id}',${htmlJsArg(title)})" style="position:absolute;top:8px;right:8px;font-size:15px;background:var(--card-solid);border:1px solid var(--line-strong);border-radius:8px;width:44px;height:44px;display:flex;align-items:center;justify-content:center;z-index:2;"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-3 3M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l3-3"/></svg></button>` : ''}
      <div class="catalog-list-info">
        <button type="button" class="catalog-list-title" aria-label="Открыть ${escapeHtml(title)}" onclick="viewCard('${card.id}')">${escapeHtml(title)}</button>
        <div style="font-size:11px;color:var(--text-dim);">
          ${card.floors} эт. · ${CatalogFloors.catalogAreaText(card.total_area)} м² · ${CatalogFloors.catalogFootprintText(card.footprint)}
        </div>
        <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;">
          <span style="font-size:10px;background:rgba(0,113,235,0.15);color:var(--blue);padding:2px 8px;border-radius:20px;font-weight:600;">${CatalogFloors.label(card)}</span>
          ${card.beds ? `<span style="font-size:10px;background:rgba(22,35,58,0.08);color:var(--text-dim);padding:2px 8px;border-radius:20px;">${card.beds} спал.</span>` : ''}
          ${sale?'<span class="catalog-sales" title="С корректировкой — '+sale.revised+' из '+sale.total+'">'+catalogSalesText(sale)+'</span>':''}
        </div>
        <div class="catalog-list-price">${escapeHtml(CatalogFloors.priceText(card,{rounded:true}))}</div>
      </div>
      <div class="catalog-list-preview">
        ${preview?`<img src="${escapeHtml(preview)}" alt="Фасад ${escapeHtml(title)}" loading="lazy" decoding="async" onerror="this.nextElementSibling.hidden=false;this.remove()">`:''}
        <span ${preview?'hidden':''} role="img" aria-label="Фото не загружено"><svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 11 12 3 21 11V21H3ZM10 21V14H14V21"/></svg></span>
      </div>
    </div>`;
  }).join('');
}

// ── Открыть редактор карточки ──
function openCardEditor(id){
  if(!canEditCards()){ showToast('Нет доступа'); return; }
  CatalogPdfImport.cancel();
  CatalogScreenshot.reset();
  cardEditorGeneration++;
  ceCurrentId = id || null;
  ceOpenedCard = cardsData.find(card=>card.id===id) || null;
  cePdfImportMeta = null;
  ceAlbumContents = CatalogFloors.albumContents(cardsData.find(card=>card.id===id));
  ceContentsChanged=false;
  document.getElementById('ce-contents-import').hidden=!id;
  document.getElementById('ce-contents-status').textContent='';
  ceScreenshotPlans = {};
  cePlanSaveBaseline = null;
  const qualityStatus=document.getElementById('ce-quality-status');if(qualityStatus){qualityStatus.hidden=true;qualityStatus.textContent='';}
  CatalogPdfImport.reset();
  initCardFloorEditor();
  CatalogScreenshot.init();
  ceImages = CatalogFloors.slots();
  ceThumbs = CatalogFloors.slots();
  ceScanPending = {};
  CatalogFloors.definitions.map(f=>'ce-expl'+f.suffix+'-scan-status').forEach(id2=>{ const el=document.getElementById(id2); if(el) el.innerHTML=''; });

  // Reset form
  ['ce-num','ce-title','ce-area','ce-footprint','ce-beds','ce-baths','ce-price','ce-tags',...CatalogFloors.definitions.flatMap(f=>['ce-area'+f.suffix,'ce-expl'+f.suffix])].forEach(f=>{
    const el = document.getElementById(f);
    if(el) el.value = '';
  });
  ['ce-facade-preview','ce-facade2-preview',...CatalogFloors.definitions.map(f=>'ce-plan'+f.suffix+'-preview')].forEach(id=>{
    const el = document.getElementById(id);
    if(el){ el.src=''; el.style.display='none'; }
  });

  ceStyleSelected = '';
  ceFeatureSelected = [];
  selectStyle('');
  selectFloors(2);

  if(id){
    // Edit mode
    document.getElementById('cardEditorTitle').textContent = 'Редактировать проект';
    document.getElementById('ce-delete-row').style.display = 'block';
    const card = cardsData.find(c=>c.id===id);
    if(card){
      setVal('ce-num', card.project_number||'');
      // Убрать префикс "Проект №XXXX — " из title при загрузке в редактор
      let titleForEdit = card.title || '';
      const titlePrefix = 'Проект №' + (card.project_number||'') + ' — ';
      if(titleForEdit.startsWith(titlePrefix)){
        titleForEdit = titleForEdit.slice(titlePrefix.length);
      } else if(titleForEdit.startsWith('Проект №')){
        titleForEdit = titleForEdit.replace(/^Проект №[\d\w]+ — /, '');
      }
      setVal('ce-title', titleForEdit);
      setVal('ce-area', card.total_area||'');
      setVal('ce-footprint', card.footprint||'');
      setVal('ce-beds', card.beds??'');
      setVal('ce-baths', card.baths??'');
      setVal('ce-price', card.price||'');
      // Feature and style switches own their system labels, not the free-tag input.
      const systemTags=['Классический','Современный','Цокольный этаж','Мансарда','Плоская кровля'];
      setVal('ce-tags', (card.tags||[]).filter(t=>!systemTags.includes(t)).join(', '));
      CatalogFloors.definitions.forEach(f=>{
        setVal('ce-area'+f.suffix,card[f.area]||'');
        setVal('ce-expl'+f.suffix,CatalogFloors.normalizeRooms(card[f.rooms],{expectedArea:card[f.area]}).map(r=>`${r.name}: ${r.area}`).join('\n'));
      });
      selectFloors(card.floors||2);
      // Load style and features from tags
      const cardTags = Array.isArray(card.tags) ? card.tags : (card.tags||'').split(',').map(t=>t.trim());
      if(cardTags.includes('Классический')) selectStyle('classic');
      else if(cardTags.includes('Современный')) selectStyle('modern');
      ceFeatureSelected=[];
      if(cardTags.includes('Цокольный этаж'))ceFeatureSelected.push('basement');
      if(cardTags.includes('Мансарда'))ceFeatureSelected.push('mansard');
      if(cardTags.includes('Плоская кровля'))ceFeatureSelected.push('flat');
      // Show stored images as previews
      if(card.images){
        const previews = ['ce-facade-preview','ce-facade2-preview','ce-plan1-preview','ce-plan2-preview','ce-plan3-preview','ce-planb-preview'];
        card.images.forEach((src,i)=>{
          if(src && previews[i]){
            const el = document.getElementById(previews[i]);
            if(el){ el.src=src; el.style.display='block'; }
          }
        });
        ceImages = CatalogFloors.slots(card.images);
        ceThumbs = CatalogFloors.slots(card.thumbnails);
      }
    }
  } else {
    document.getElementById('cardEditorTitle').textContent = 'Новый проект';
    document.getElementById('ce-delete-row').style.display = 'none';
  }

  const overlay=document.getElementById('cardEditorOverlay');
  if(!overlay.dataset.draftGuardInstalled){
    overlay.dataset.draftGuardInstalled='1';
    const markDirty=()=>{if(overlay.style.display!=='none')overlay.dataset.dirty='1';};
    overlay.addEventListener('input',markDirty,true);
    overlay.addEventListener('change',markDirty,true);
    overlay.addEventListener('click',event=>{
      if(event.target.closest('button[onclick="closeCardEditor()"]')&&overlay.dataset.dirty==='1'&&!confirm('Есть несохранённые изменения. Закрыть окно и потерять их?')){
        event.preventDefault();event.stopImmediatePropagation();
      }
    },true);
    window.addEventListener('beforeunload',event=>{if(overlay.style.display!=='none'&&overlay.dataset.dirty==='1'){event.preventDefault();event.returnValue='';}});
  }
  overlay.dataset.dirty='0';
  const saving=cardSavesInFlight.has(ceCurrentId || 'new:'+cardEditorGeneration);
  document.getElementById('ce-save-btn').disabled=saving;
  document.getElementById('ce-save-btn').textContent=saving?'Сохранение…':'Сохранить проект';
  cePrevTab('prev-facade',document.querySelector('#prev-tabs > div'));
  cePreview();
  cePlanSaveBaseline = id && cardsData.some(card=>card.id===id) ? captureCardPlanState() : null;
  ceOpenedFields=ceOpenedCard?{...readCatalogFields(),images:ceImages.slice(),thumbnails:ceThumbs.slice()}:null;
  overlay.style.display = 'flex';
}

function closeCardEditor(){
  window.CatalogPdfImport?.cancel?.();
  window.CatalogScreenshot?.reset?.();
  document.getElementById('cardEditorOverlay').style.display = 'none';
}

function setVal(id, val){ const el=document.getElementById(id); if(el) el.value=val; }

function selectFloors(n){
  n = Math.max(1,Math.min(3,parseInt(n)||1));
  ceFloorsSelected = n;
  markCardEditorDirty();
  [1,2,3].forEach(i=>{
    const btn = document.getElementById('floors-btn-'+i);
    if(!btn) return;
    btn.setAttribute('aria-pressed',String(i===n));
  });
  const fs = document.getElementById('prev-floors-stat'); if(fs) fs.textContent=n;
  cePreview();
}

function selectStyle(s){
  if(ceStyleSelected!==(s||''))markCardEditorDirty();
  ceStyleSelected = s || '';
  ['classic','modern'].forEach(id=>{
    const btn=document.getElementById('style-btn-'+id);
    if(!btn) return;
    btn.setAttribute('aria-pressed',String(s===id));
  });
  cePreview();
}

function toggleFeature(f){
  const idx = ceFeatureSelected.indexOf(f);
  if(idx === -1){ ceFeatureSelected.push(f); }
  else { ceFeatureSelected.splice(idx,1); }
  markCardEditorDirty();
  cePreview();
}

