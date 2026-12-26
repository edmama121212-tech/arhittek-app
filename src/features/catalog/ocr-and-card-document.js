// ============================================================
// СКАНИРОВАНИЕ ЭКСПЛИКАЦИИ (OCR) — фото/камера → список комнат с площадями
// ============================================================
let ceScanPending = {};
let ceScanTokens = {}; // fieldId -> распознанные строки, ждут подтверждения

// Библиотека распознавания грузится только когда реально нужна — не тормозит
// обычную загрузку приложения (Tesseract.js — это ~500КБ+ данные языка).
function loadTesseractScript(){
  return new Promise((resolve, reject)=>{
    if(window.Tesseract){ resolve(); return; }
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Не удалось загрузить библиотеку распознавания'));
    document.head.appendChild(s);
  });
}

// Готовит фото для OCR: увеличивает мелкий текст и повышает контраст —
// сильно улучшает распознавание таблиц (тонкие линии сетки, неровный свет
// на фото с телефона) по сравнению с сырым фото без обработки.
async function preprocessForOcr(file){
  const {source, width, height} = await loadOrientedImage(file);
  const TARGET_SIDE = 3200;
  const scale = TARGET_SIDE / Math.max(width, height);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  if(source.close) source.close();
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for(let i=0;i<d.length;i+=4){
    const gray = 0.299*d[i] + 0.587*d[i+1] + 0.114*d[i+2];
    const contrasted = Math.min(255, Math.max(0, (gray-128)*1.2 + 128));
    d[i] = d[i+1] = d[i+2] = contrasted;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

// Tesseract сам решает, в каком порядке склеивать распознанные слова в
// строки текста — и на многоколоночных таблицах (№ / Наименование / Площадь)
// он регулярно перемешивает соседние колонки в одну «кашу» из букв и цифр.
// Поэтому строку с raw text не используем вообще: берём слова с их
// координатами (bbox) и сами группируем их в строки по вертикали, а внутри
// строки сортируем по горизонтали — это даёт правильный порядок «слева направо».
function extractOcrWords(data){ return CatalogOcr.words(data); }

function wordsToRowLines(words, minConfidence){
  const kept = words.filter(w => w.confidence == null || w.confidence >= minConfidence);
  if(!kept.length) return [];
  const heights = kept.map(w => w.y1 - w.y0).sort((a,b) => a-b);
  const medianH = heights[Math.floor(heights.length/2)] || 20;
  const yTol = Math.max(medianH * 0.6, 8);
  const sorted = kept.slice().sort((a,b) => (a.y0+a.y1) - (b.y0+b.y1));
  const rows = [];
  for(const w of sorted){
    const cy = (w.y0 + w.y1) / 2;
    let row = rows.find(r => Math.abs(r.cy - cy) <= yTol);
    if(!row){ row = { cy, words: [] }; rows.push(row); }
    row.words.push(w);
    row.cy = row.words.reduce((s,x) => s + (x.y0+x.y1)/2, 0) / row.words.length;
  }
  rows.sort((a,b) => a.cy - b.cy);
  return rows.map(r => r.words.slice().sort((a,b) => a.x0-b.x0).map(w => w.text).join(' '));
}

// Разбирает строки (уже собранные из слов по координатам, см. выше) на пары
// «название комнаты — площадь». Рассчитано на строки вида «1 Кухня 12,5»,
// «Спальня: 14.0 м²» и т.п. — реальный OCR по table-фото шумный, поэтому
// результат всегда показывается на подтверждение, а не вставляется молча.
function parseOcrExplicationText(text){ return CatalogOcr.parse(text); }

async function scanExplication(input, fieldId){
  const file = input.files[0];
  if(!file) return;
  const statusEl = document.getElementById(fieldId+'-scan-status');
  statusEl.className = 'ce-scan-status';
  statusEl.innerHTML = '⏳ Загружаем распознавание…';

  let worker = null,prepared=null;const generation=cardEditorGeneration,scanToken=(ceScanTokens[fieldId]||0)+1;ceScanTokens[fieldId]=scanToken;ceScanPending[fieldId]=null;
  const check=()=>{if(generation!==cardEditorGeneration||ceScanTokens[fieldId]!==scanToken||!statusEl.isConnected)throw new DOMException('Отменено','AbortError');};
  try{
    await loadTesseractScript();check();
    statusEl.innerHTML = '⏳ Готовим фото…';
    prepared = await preprocessForOcr(file);check();

    statusEl.innerHTML = '⏳ Распознаём текст на фото…';
    // Важно: НЕ используем Tesseract.recognize() напрямую — у него нет доступа
    // к setParameters. PSM.AUTO (движок сам ищет разметку страницы) точнее
    // находит отдельные слова на таблице, чем SINGLE_BLOCK — но сам порядок
    // склейки слов в строки от Tesseract всё равно ненадёжен на колонках,
    // поэтому строки мы собираем сами из координат слов (см. wordsToRowLines).
    worker = await Tesseract.createWorker('rus', Tesseract.OEM.LSTM_ONLY, {
      logger: m => {
        if(generation===cardEditorGeneration&&ceScanTokens[fieldId]===scanToken&&m.status === 'recognizing text' && m.progress != null){
          statusEl.innerHTML = `⏳ Распознаём… ${Math.round(m.progress*100)}%`;
        }
      }
    });
    const recognized=await CatalogOcr.recognize(worker,prepared,{check,onProgress:pass=>{statusEl.textContent='⏳ Распознаём таблицу: проход '+pass+' из 3…';}});
    check();const rows=recognized.rows,rebuiltText=recognized.text;
    if(!rows.length){
      ceScanPending[fieldId] = null;
      const fallbackText = rebuiltText || '';
      statusEl.innerHTML = `
        <div class="ce-scan-preview">
          Не найдены пары «комната — площадь». Нужна вся таблица, включая правый столбец с числами; снимите её крупнее. Распознанный текст:<br>
          <div style="margin-top:4px;color:#9ca3af;white-space:pre-wrap;">${escapeHtml(fallbackText.trim().slice(0,400)) || '(пусто)'}</div>
        </div>`;
    } else {
      ceScanPending[fieldId] = rows;
      statusEl.innerHTML = `
        <div class="ce-scan-preview">
          Распознано комнат: ${rows.length}${recognized.table&&!recognized.table.verified?'<div>⚠ Сумма комнат не совпала с итогом таблицы. Проверьте числа перед добавлением.</div>':''}
          ${rows.map(r=>`<div class="row"><span>${escapeHtml(r.name)}</span><span>${escapeHtml(r.area)}</span></div>`).join('')}
          <div class="ce-scan-actions">
            <button type="button" class="ce-scan-add" onclick="applyScannedExplication('${fieldId}')">Добавить в список</button>
            <button type="button" class="ce-scan-cancel" onclick="cancelScannedExplication('${fieldId}')">Отмена</button>
          </div>
        </div>`;
    }
  }catch(e){
    if(e.name==='AbortError')return;
    console.error('OCR error', e);
    statusEl.innerHTML = '⚠ Не удалось распознать фото — попробуйте другое фото или впишите вручную';
  }finally{
    if(worker) await worker.terminate().catch(()=>{});
    if(prepared)prepared.width=prepared.height=0;
    input.value = '';
  }
}

function applyScannedExplication(fieldId){
  const rows = ceScanPending[fieldId];
  if(!rows || !rows.length) return;
  const ta = document.getElementById(fieldId);
  const newLines = rows.map(r=>`${r.name}: ${r.area}`).join('\n');
  ta.value = ta.value.trim() ? ta.value.trim()+'\n'+newLines : newLines;
  const areaId=fieldId.replace('ce-expl','ce-area'),sum=parseExpl(ta.value).reduce((s,r)=>s+CatalogPdfCore.number(r.area),0);
  if(sum>0)setVal(areaId,CatalogPdfCore.area(sum));
  cancelScannedExplication(fieldId);markCardEditorDirty();
  cePreview();
}

function cancelScannedExplication(fieldId){
  ceScanPending[fieldId] = null;
  const statusEl = document.getElementById(fieldId+'-scan-status');
  if(statusEl) statusEl.innerHTML = '';
}

function initCardFloorEditor(){
  const container=document.getElementById('ce-floor-sections');
  if(!container||container.dataset.ready)return;
  container.innerHTML=CatalogFloors.editor();
  document.getElementById('prev-tabs').insertAdjacentHTML('beforeend',CatalogFloors.previewTabs());
  document.getElementById('prev-floor-panels').innerHTML=CatalogFloors.previewPanels();
  container.dataset.ready='1';
}
function markCardEditorDirty(){
  const overlay=document.getElementById('cardEditorOverlay');
  if(overlay&&overlay.style.display!=='none')overlay.dataset.dirty='1';
}
function catalogIndividualDesignRate(){
  const id = state.catalogPricing?.individual_tariff_id;
  const tariff = id && state.kpCatalog?.find(item => item.id === id);
  return tariff && !tariff.deleted_at && ['м²','м2','m²','m2'].includes(tariff.unit) ? tariff.rate : null;
}
function cePreview(){
  initCardFloorEditor();
  const v=id=>document.getElementById(id)?.value||'';
  const set=(id,val)=>{const el=document.getElementById(id);if(el)el.textContent=val;};
  const calculationCard={floors:ceFloorsSelected,tags:ceFeatureSelected.includes('basement')?['Цокольный этаж']:[],...Object.fromEntries(CatalogFloors.definitions.flatMap(f=>[[f.area,v('ce-area'+f.suffix)],[f.rooms,parseExpl(v('ce-expl'+f.suffix),v('ce-area'+f.suffix))]]))};
  const calculated=CatalogFloors.calculateAreas(calculationCard);
  for(const [field,value]of Object.entries(calculated.patch)){const f=CatalogFloors.definitions.find(f=>f.area===field);if(f){const el=document.getElementById('ce-area'+f.suffix);if(el)el.value=value;}}
  if(calculated.complete)document.getElementById('ce-area').value=calculated.patch.total_area;
  const titleInput=document.getElementById('ce-title');
  if(titleInput&&(!titleInput.value.trim()||titleInput.dataset?.autoTitle===titleInput.value)){titleInput.value=CatalogFloors.defaultTitle(calculationCard);if(titleInput.dataset)titleInput.dataset.autoTitle=titleInput.value;}
  const num=v('ce-num'),title=v('ce-title');
  const card={floors:ceFloorsSelected,tags:ceFeatureSelected.includes('basement')?['Цокольный этаж']:[]};
  set('prev-title',num?`Проект №${num}${title?' — '+title:''}`:'Проект №—');
  set('prev-num',num?'№ '+num:'№ —');
  set('prev-area',v('ce-area')||'—');set('prev-beds',v('ce-beds')||'—');set('prev-footprint',v('ce-footprint')||'—');
  set('prev-floors-stat',ceFloorsSelected);
  document.getElementById('prev-album-contents').innerHTML=CatalogFloors.albumContentsHTML({album_contents:ceAlbumContents});
  const prices = document.getElementById('prev-prices');
  if(prices) prices.innerHTML = CatalogFloors.pricesHTML({total_area:v('ce-area'),price:v('ce-price')}, catalogIndividualDesignRate(), {rounded:false});
  const systemTags=['Классический','Современный','Цокольный этаж','Мансарда','Плоская кровля'];
  const tags=v('ce-tags').split(',').map(t=>t.trim()).filter(t=>t&&!systemTags.includes(t));
  if(ceStyleSelected==='classic')tags.push('Классический');
  if(ceStyleSelected==='modern')tags.push('Современный');
  if(ceFeatureSelected.includes('basement'))tags.push('Цокольный этаж');
  if(ceFeatureSelected.includes('mansard'))tags.push('Мансарда');
  if(ceFeatureSelected.includes('flat'))tags.push('Плоская кровля');
  document.getElementById('prev-tags').innerHTML=tags.map(t=>`<div class="tag" style="color:#2a72c0">${escapeHtml(t)}</div>`).join('');
  CatalogFloors.definitions.forEach(f=>{
    const visible=CatalogFloors.enabled(f,card);
    document.getElementById('ce-section-'+f.key).style.display=visible?'':'none';
    document.getElementById('prev-tab-'+f.key).style.display=visible?'':'none';
    const panel=document.getElementById('prev-'+f.key);
    if(!visible&&panel.style.display==='block')cePrevTab('prev-facade',document.querySelector('#prev-tabs > div'));
    const area=v('ce-area'+f.suffix)||'—';
    set('prev-a'+f.suffix+'-badge',area+' м²');set('prev-total'+f.suffix,area+' м²');
    document.getElementById('prev-expl'+f.suffix+'-rows').innerHTML=CatalogFloors.rows(parseExpl(v('ce-expl'+f.suffix),v('ce-area'+f.suffix)));
    const img=document.getElementById('prev-plan'+f.suffix+'-img'),src=ceImages[f.image];
    if(src)img.src=src;else img.removeAttribute('src');
    img.style.display=src?'block':'none';
    document.getElementById('prev-plan'+f.suffix+'-ph').style.display=src?'none':'block';
  });
  const facade=document.getElementById('prev-facade-img');
  if(ceImages[0])facade.src=ceImages[0];else facade.removeAttribute('src');
  facade.style.display=ceImages[0]?'block':'none';
  document.getElementById('prev-facade-ph').style.display=ceImages[0]?'none':'flex';
  ['basement','mansard','flat'].forEach(id=>{
    const field=document.getElementById('feature-btn-'+id);
    if(field)field.checked=ceFeatureSelected.includes(id);
  });
}

function parseExpl(text,expectedArea){return CatalogFloors.normalizeRooms(text,{expectedArea});}

// dataURL → Blob (для выгрузки base64-картинок в Storage)
function dataURLtoBlob(dataurl){
  const arr = dataurl.split(',');
  const mime = (arr[0].match(/:(.*?);/)||[])[1] || 'image/jpeg';
  const bstr = atob(arr[1]);
  let n = bstr.length; const u8 = new Uint8Array(n);
  while(n--) u8[n] = bstr.charCodeAt(n);
  return new Blob([u8], {type:mime});
}

// Выгружаем изображения карточки в Storage и возвращаем массив URL.
// Уже загруженные (http…) остаются как есть; base64 — грузятся; при ошибке фоллбэк на base64.
async function uploadCardImages(images,targetId=ceCurrentId,active=()=>true){
  const out = [];
  for(let i=0;i<images.length;i++){
    if(!active())throw new Error('Сеанс изменился');
    const img = images[i];
    if(!img){ out.push(null); continue; }
    if(typeof img === 'string' && (img.startsWith('http://') || img.startsWith('https://'))){ out.push(img); continue; }
    if(typeof img === 'string' && img.startsWith('data:')){
      try{
        const blob = dataURLtoBlob(img),contentType=blob.type==='image/png'?'image/png':'image/jpeg',extension=contentType==='image/png'?'png':'jpg';
        const fileName = `cards/${targetId||'new'}_${Date.now()}_${i}_${Math.random().toString(36).slice(2,7)}.${extension}`;
        const {error: upErr} = await sb.storage.from('expense-photos').upload(fileName, blob, {contentType, upsert:true});
        if(upErr) throw upErr;
        const {data: urlData} = sb.storage.from('expense-photos').getPublicUrl(fileName);
        out.push(urlData.publicUrl || img);
      }catch(e){
        console.warn('Не удалось выгрузить фото карточки в Storage, оставляю base64', e);
        out.push(img); // безопасный фоллбэк — карточка не теряет фото
      }
    } else {
      out.push(img);
    }
  }
  return out;
}

function readCatalogFields(){
  return {
      project_number: document.getElementById('ce-num').value.trim(),
      title: 'Проект №'+(document.getElementById('ce-num').value.trim())+' — '+(document.getElementById('ce-title').value.trim()),
      floors: ceFloorsSelected,
      total_area: document.getElementById('ce-area').value.trim(),
      footprint: document.getElementById('ce-footprint').value.trim(),
      beds: document.getElementById('ce-beds').value === '' ? null : parseInt(document.getElementById('ce-beds').value,10),
      baths: document.getElementById('ce-baths').value === '' ? null : parseInt(document.getElementById('ce-baths').value,10),
      price: document.getElementById('ce-price').value.trim(),
      tags: (()=>{
        const systemTags = ['Классический','Современный','Цокольный этаж','Мансарда','Плоская кровля'];
        const userTags = document.getElementById('ce-tags').value.split(',').map(t=>t.trim()).filter(Boolean).filter(t=>!systemTags.includes(t));
        if(ceStyleSelected==='classic') userTags.push('Классический');
        if(ceStyleSelected==='modern') userTags.push('Современный');
        if(ceFeatureSelected.includes('basement')) userTags.push('Цокольный этаж');
        if(ceFeatureSelected.includes('mansard')) userTags.push('Мансарда');
        if(ceFeatureSelected.includes('flat')) userTags.push('Плоская кровля');
        return userTags;
      })(),
      ...Object.fromEntries(CatalogFloors.definitions.flatMap(f=>[
        [f.area,document.getElementById('ce-area'+f.suffix).value.trim()],
        [f.rooms,parseExpl(document.getElementById('ce-expl'+f.suffix).value,document.getElementById('ce-area'+f.suffix).value)]
      ])),
    };
}

function guardCatalogVersion(query,card){
  query=query.eq('id',card.id).is('deleted_at',null);
  return card.updated_at==null?query.is('updated_at',null):query.eq('updated_at',card.updated_at);
}
function sameCatalogValue(a,b){
  return a===b || (a==null && b==null) || JSON.stringify(a)===JSON.stringify(b);
}

// The opened snapshot is stable across background refreshes. Retry the
// compare-and-set race only if the concurrent changes are independent.
async function updateCatalogCard(opened,payload,editedFields,metadataOnly,active){
  for(let attempt=0;attempt<2;attempt++){
    const {data:current,error}=await sb.from('project_cards').select('*').eq('id',opened.id).is('deleted_at',null).maybeSingle();
    if(error)throw error;
    if(!current)throw new Error('Карточка удалена или недоступна');
    if(!active())throw new Error('Сеанс изменился');
    const changed=key=>!sameCatalogValue(current[key],opened[key]);
    const conflict=key=>changed(key)&&!sameCatalogValue(current[key],payload[key]);
    const planFields=['floors','total_area','footprint','images','thumbnails','pdf_import_meta',
      ...CatalogFloors.definitions.flatMap(f=>[f.area,f.rooms])];
    const planTags=row=>CatalogFloors.tags(row).filter(t=>t==='Мансарда'||t==='Цокольный этаж').sort();
    if([...editedFields].some(conflict) || (!metadataOnly && (planFields.some(conflict) || !sameCatalogValue(planTags(current),planTags(opened))))
      || (editedFields.has('title')&&changed('project_number'))){
      throw new Error('Эти данные уже изменили. Скопируйте свои правки и откройте карточку заново.');
    }
    const patch={};
    for(const key of editedFields)if(!sameCatalogValue(current[key],payload[key]))patch[key]=payload[key];
    if(!Object.keys(patch).length)return {data:current};
    patch.updated_at=new Date(Math.max(Date.now(),(Date.parse(current.updated_at)||0)+1)).toISOString();
    const result=await guardCatalogVersion(sb.from('project_cards').update(patch),current).select('*').maybeSingle();
    if(result.error||result.data?.id)return result;
  }
  throw new Error('Карточка изменилась во время сохранения. Откройте её заново.');
}

async function saveCard(){
  if(!canEditCards()){showToast('Нет доступа к редактированию каталога');return;}
  if(CatalogPdfImport.busyReading()){showToast('Дождитесь завершения чтения PDF');return;}
  const cardId=ceCurrentId,generation=cardEditorGeneration,saveKey=cardId || 'new:'+generation;
  const importMeta=cePdfImportMeta?JSON.parse(JSON.stringify(cePdfImportMeta)):null;
  const screenshotPlans=JSON.parse(JSON.stringify(ceScreenshotPlans));
  const saveActor=session?.token,opened=ceOpenedCard,before=ceOpenedFields,access=catalogAccessGeneration;
  const active=()=>canEditCards()&&saveActor===session?.token&&access===catalogAccessGeneration;
  if(cardSavesInFlight.has(saveKey))return;
  const images=ceImages.slice(),thumbs=ceThumbs.slice();
  // A legacy PDF quality report must not block a tag/description-only edit.
  // Only the metadata columns may be written in this path: existing plans,
  // images, schedules and their verification history stay untouched.
  const metadataOnly=!!cardId&&cardsData.some(card=>card.id===cardId)
    && !importMeta&&!Object.keys(screenshotPlans).length
    && typeof cardPlanUnchanged==='function'&&cardPlanUnchanged();
  const btn = document.getElementById('ce-save-btn');
  cardSavesInFlight.add(saveKey);
  btn.disabled = true;
  btn.textContent = 'Сохранение…';
  let persisted=false;

  try{
    // Snapshot all fields before the first await. Another editor may open
    // while photos upload, and it must never become the target of this save.
    const payload={...readCatalogFields(),images,thumbnails:thumbs};
    const editedFields=new Set();
    if(cardId){
      if(!opened || opened.id!==cardId || !before)throw new Error('Откройте актуальную карточку заново');
      for(const field of Object.keys(payload)){
        if(!sameCatalogValue(payload[field],before[field]))editedFields.add(field);
      }
    }
    if(importMeta||ceContentsChanged)payload.album_contents=ceAlbumContents.slice();
    // Check the entered price before any automatic calculation can mask
    // an invalid negative or malformed amount on a metadata-only edit.
    const metadataReview=metadataOnly?CatalogQuality.reviewMetadata(payload):null;
    if(metadataReview&&!metadataReview.passed){
      CatalogQuality.show(metadataReview);
      showToast('Сохранение заблокировано: '+metadataReview.issues[0]);
      return {ok:false,qualityBlocked:true,error:metadataReview.issues.join('. ')};
    }
    const resolvedPrice=CatalogFloors.price(payload);
    if(resolvedPrice!==null)payload.price=String(resolvedPrice);
    let qualityMeta=importMeta||JSON.parse(JSON.stringify(opened?.pdf_import_meta||null));
    if(Object.keys(screenshotPlans).length)qualityMeta={...qualityMeta,sources:{...qualityMeta?.sources,plans:{...qualityMeta?.sources?.plans,...screenshotPlans}}};
    const publicationReview=metadataOnly?CatalogQuality.reviewMetadata(payload):CatalogQuality.reviewCard(payload,qualityMeta);CatalogQuality.show(publicationReview);
    if(!publicationReview.passed){showToast('Сохранение заблокировано: '+publicationReview.issues[0]);return {ok:false,qualityBlocked:true,error:publicationReview.issues.join('. ')};}
    if(!metadataOnly){
      if(qualityMeta){qualityMeta.publication_quality={...publicationReview,checked_at:new Date().toISOString()};payload.pdf_import_meta=qualityMeta;if(importMeta)Object.assign(importMeta,qualityMeta);}
      payload.images=await uploadCardImages(images,cardId,active);
      payload.thumbnails=await uploadCardImages(thumbs,cardId,active);
    }
    if(cardEditorGeneration===generation){
      if(images.length===ceImages.length&&images.every((image,index)=>image===ceImages[index]))ceImages=payload.images.slice();
      if(thumbs.length===ceThumbs.length&&thumbs.every((image,index)=>image===ceThumbs[index]))ceThumbs=payload.thumbnails.slice();
    }

    if(Object.keys(screenshotPlans).length){
      const meta=importMeta||JSON.parse(JSON.stringify(opened?.pdf_import_meta||{}));
      meta.sources={...meta.sources,plans:{...meta.sources?.plans,...screenshotPlans}};
      payload.pdf_import_meta=meta;
    }
    let result,duplicate=false,contentsUpdated=false,planRefresh=null;
    if(!active())return {ok:false};
    let savedId = cardId;
    if(cardId){
      if(payload.album_contents)editedFields.add('album_contents');
      if(!metadataOnly && payload.pdf_import_meta)editedFields.add('pdf_import_meta');
      result=await updateCatalogCard(opened,payload,editedFields,metadataOnly,active);
    } else if(importMeta){
      payload.pdf_import_meta=importMeta;
      result=await sb.rpc('import_catalog_pdf',{p_card:payload});
      if(result.data){savedId=result.data.id;duplicate=result.data.created===false;contentsUpdated=result.data.contents_updated===true;}
    } else {
      payload.created_at = payload.updated_at = new Date().toISOString();
      result = await sb.from('project_cards').insert(payload).select('id').single();
      if(result.data) savedId = result.data.id;
    }

    if(!active())return {ok:false};
    if(result.error) throw result.error;
    if(!result.data?.id)throw new Error('Не получено подтверждение сохранения карточки');
    persisted=true;
    if(duplicate&&window.CatalogPlan)planRefresh=await CatalogPlan.refreshExisting({id:savedId,incoming:payload,client:sb,allowed:canEditCards,actor:saveActor});
    if(!active())return {ok:false};
    if(cardEditorGeneration===generation)ceCurrentId=savedId;

    // Синхронизация с WordPress
    let siteSyncFailed=false;
    try {
      if(duplicate && contentsUpdated && !planRefresh?.updated){
        const stored=await sb.from('project_cards').select('*').eq('id',savedId).single();
        if(stored.error||!stored.data)throw stored.error||new Error('Не удалось загрузить сохранённую карточку');
        if(!active())return {ok:false};
        await syncCardToWordPress(stored.data,savedId);
      }else if(!duplicate||planRefresh?.updated){
        await syncCardToWordPress(planRefresh?.card||(cardId?result.data:payload),savedId);
      }
    } catch(wpErr) {
      siteSyncFailed=true;
      console.warn('WordPress sync error:', wpErr.message);
    }

    if(!active())return {ok:false};
    if(cardEditorGeneration===generation){
      document.getElementById('cardEditorOverlay').dataset.dirty='0';
      closeCardEditor();
    }
    await loadCards();
    showToast(siteSyncFailed?'Карточка сохранена. Не удалось обновить сайт':contentsUpdated?'Состав проекта обновлён':planRefresh?.updated?'Планы обновлены по шаблону. Повторная карточка не создана':duplicate?'Проект уже есть в каталоге. Повторная карточка не создана':cardId?'Проект обновлён':'Проект создан');
    return {ok:true,id:savedId,duplicate,contentsUpdated,updatedPlans:!!planRefresh?.updated};
  } catch(e){
    if(!active())return {ok:false};
    console.error('saveCard error', e);
    showToast(persisted?'Карточка сохранена. Не удалось обновить список — повторите обновление':'Ошибка сохранения: '+(e.message||e));
    return {ok:false,error:e.message||String(e)};
  } finally{
    cardSavesInFlight.delete(saveKey);
    const saving=cardSavesInFlight.has(ceCurrentId || 'new:'+cardEditorGeneration);
    btn.disabled=saving;
    btn.textContent=saving?'Сохранение…':'Сохранить проект';
  }
}

// Синхронизация карточки с WordPress через приёмник.
// Секрет интеграции больше не хранится в клиентском коде — он живёт только
// в Supabase Edge Function 'sync-card', недоступной для чтения из браузера.
async function syncCardToWordPress(card, supabaseId){
  const payload = Object.assign({}, card, { supabase_id: supabaseId || '' });
  const { data, error } = await sb.functions.invoke('sync-card', { body: payload });
  if(error){
    throw new Error('Receiver error: ' + (error.message || error));
  }
  return data;
}

async function deleteCard(){
  if(!canEditCards())return;
  if(!ceCurrentId) return;
  if(!confirm('Удалить эту карточку?')) return;
  const opened=ceOpenedCard,generation=cardEditorGeneration,access=catalogAccessGeneration;
  if(!opened || opened.id!==ceCurrentId || cardSavesInFlight.has(ceCurrentId))return;
  try{
    const {data,error}=await guardCatalogVersion(sb.from('project_cards').update({ deleted_at: new Date().toISOString() }),opened).select('id').maybeSingle();
    if(access!==catalogAccessGeneration||!canEditCards())return;
    if(error)throw error;
    if(!data){showToast('Карточка изменилась или уже удалена. Обновите список.');await loadCards();return;}
    showToast('Проект удалён');
    if(cardEditorGeneration===generation)closeCardEditor();
    await loadCards();
  } catch(e){
    showToast('Ошибка удаления');
  }
}

// ── Просмотр карточки внутри приложения (для всех) ──
let cardViewerList = [];   // список карточек для листания (с учётом фильтров)
let cardViewerIndex = 0;

function viewCard(id){
  // Определяем список для листания — текущий отфильтрованный (или все)
  let list = (cardViewerList && cardViewerList.length) ? cardViewerList : cardsData;
  let idx = list.findIndex(c=>c.id===id);
  if(idx < 0){ list = cardsData; idx = list.findIndex(c=>c.id===id); }
  if(idx < 0) return;
  cardViewerList = list;
  openCardViewerAt(idx);
}

function openCardViewerAt(index){
  if(!cardViewerList.length) return;
  cardViewerIndex = Math.max(0, Math.min(cardViewerList.length-1, index));
  const card = cardViewerList[cardViewerIndex];
  if(!card) return;
  const frame = document.getElementById('cardViewerFrame');
  if(frame){
    frame.removeAttribute?.('data-tour-open');
    frame.removeAttribute?.('data-image-open');
    frame.srcdoc = buildCardHTML(card);
  }
  updateCardViewerCounter();
  // Кнопки листания — прячем на краях
  const prev = document.getElementById('cardViewerPrev');
  const next = document.getElementById('cardViewerNext');
  if(prev) prev.style.visibility = cardViewerIndex > 0 ? 'visible' : 'hidden';
  if(next) next.style.visibility = cardViewerIndex < cardViewerList.length-1 ? 'visible' : 'hidden';
  // Кнопка редактировать — только редакторам
  const editBtn = document.getElementById('cardViewerEditBtn');
  if(editBtn) editBtn.style.display = canEditCards() ? '' : 'none';
  const pdfBtn = document.getElementById('cardViewerPdfBtn');
  if(pdfBtn) pdfBtn.style.display = canExportCatalogPdf() ? '' : 'none';
  const overlay = document.getElementById('cardViewerOverlay');
  if(overlay) overlay.style.display = 'flex';
}

function updateCardViewerCounter(){
  const counter=document.getElementById('cardViewerCounter'),card=cardViewerList[cardViewerIndex];
  if(!counter||!card)return;
  counter.textContent=`${cardViewerIndex+1} / ${cardViewerList.length}`;
  const sale=catalogSales().get(card.id);
  if(!sale)return;
  const count=document.createElement('span');
  count.className='catalog-sales';count.textContent=catalogSalesText(sale);
  count.title='С корректировкой — '+sale.revised+' из '+sale.total;
  counter.append(count);
}

function cardViewerNav(dir){
  openCardViewerAt(cardViewerIndex + dir);
}

function closeCardViewer(){
  const overlay = document.getElementById('cardViewerOverlay');
  if(overlay) overlay.style.display = 'none';
  const frame = document.getElementById('cardViewerFrame');
  if(frame){
    frame.removeAttribute?.('data-tour-open');
    frame.removeAttribute?.('data-image-open');
    frame.srcdoc = '';
  }
}

function editCurrentCard(){
  const card = cardViewerList[cardViewerIndex];
  if(!card) return;
  if(!canEditCards()){ showToast('Нет доступа'); return; }
  closeCardViewer();
  openCardEditor(card.id);
}

// Закрытие по Esc и листание стрелками клавиатуры
document.addEventListener('keydown', (e)=>{
  const overlay = document.getElementById('cardViewerOverlay');
  if(!overlay || overlay.style.display === 'none') return;
  const frame=document.getElementById('cardViewerFrame');
  if(frame?.hasAttribute('data-image-open')){
    if(e.key==='Escape')frame.contentDocument?.querySelector('.catalog-zoom[open]')?.close();
    return;
  }
  if(e.key === 'Escape') closeCardViewer();
  else if(e.key === 'ArrowLeft') cardViewerNav(-1);
  else if(e.key === 'ArrowRight') cardViewerNav(1);
});

// ── Ссылки для клиентов ──
let shareLinkProjectId=null,shareLinkGeneration=0,shareListGeneration=0;
let shareResult=null;
const pendingCatalogLinks=new Map();

function catalogShareUrl(link){
  return location.origin+location.pathname.replace(/index\.html$/,'')+'catalog.html?t='+encodeURIComponent(link.token);
}
function catalogLinkExpired(link){
  return link.expires_at!=null && !(Date.parse(link.expires_at)>Date.now());
}
function catalogShareScope(link){
  if(link.project_id){
    const card=cardsData.find(card=>card.id===link.project_id);
    return card ? catalogListTitle(card) : 'Один проект';
  }
  return ({all:'Все карточки',1:'Только 1-этажные',2:'Только 2-этажные',3:'3+ этажа'})[link.floors_filter||'all'];
}
function catalogShareSummary(link){
  const expires=link.expires_at ? (catalogLinkExpired(link)?'Истекла ':'До ')+new Date(link.expires_at).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}) : 'Бессрочно';
  return catalogShareScope(link)+' · '+expires;
}
async function renderShareLinks(){
  const container=document.getElementById('cards-links-list');
  if(!container||!canEditCards())return;
  const generation=++shareListGeneration,actor=session?.token;
  const active=()=>generation===shareListGeneration&&actor===session?.token&&canEditCards();
  try{
    const {data,error}=await fetchAllRows(()=>sb.from('share_links')
      .select('*',{count:'exact'}).is('deleted_at',null).order('created_at',{ascending:false}));
    if(error)throw error;
    if(!active())return;
    if(!data?.length){
      container.innerHTML='<div class="note">Нет активных ссылок</div>';
      return;
    }
    container.innerHTML=data.map(link=>`
      <div class="catalog-link-row">
        <div>
          <strong>${escapeHtml(link.label||'Ссылка')}</strong>
          <p>${escapeHtml(catalogShareSummary(link))}</p>
          <p>Создана ${new Date(link.created_at).toLocaleDateString('ru-RU')}</p>
        </div>
        <div class="catalog-link-actions">
          ${catalogLinkExpired(link)?'':'<button type="button" class="btn btn-secondary">Копировать</button>'}
          <button type="button" class="btn catalog-revoke" aria-label="Деактивировать ссылку «${escapeHtml(link.label||'Ссылка')}»">×</button>
        </div>
        <input hidden class="form-input" readonly aria-label="Ссылка для ручного копирования">
        <p role="status"></p>
      </div>`).join('');
    for(const [i,row] of [...container.children].entries()){
      const link=data[i];
      row.querySelector('.btn-secondary')?.addEventListener('click',()=>{
        if(active())copyCatalogLink(link,row.querySelector('input'),row.querySelector('[role=status]'),active);
      });
      row.querySelector('.catalog-revoke').onclick=()=>{if(active())deactivateLink(link.id);};
    }
  }catch(error){
    if(active())container.innerHTML='<div role="alert">Не удалось загрузить ссылки.</div><button class="btn btn-secondary" onclick="renderShareLinks()">Повторить</button>';
  }
}

function invalidateShareLink(){
  shareLinkGeneration++;
  shareResult=null;
  document.getElementById('sl-result').style.display='none';
  document.getElementById('sl-url').value='';
  document.getElementById('sl-summary').textContent='';
  document.getElementById('sl-status').textContent='';
  const create=document.getElementById('sl-create');
  create.disabled=false;
  create.textContent='Создать ссылку';
}
function createShareLink(){
  createShareLinkForProject(null,'');
}
function createShareLinkForProject(cardId,cardTitle){
  if(!canEditCards())return;
  invalidateShareLink();
  shareLinkProjectId=cardId||null;
  document.getElementById('sl-name').value=cardId?(cardTitle||'Проект'):'';
  document.getElementById('sl-filter').value='all';
  document.getElementById('sl-filter-row').style.display=cardId?'none':'';
  document.getElementById('sl-single-note').style.display=cardId?'':'none';
  document.getElementById('sl-expires').value=studioPrefs.shareDays;
  document.getElementById('shareLinkOverlay').classList.add('active');
}
function catalogShareIntent(){
  return {
    project_id:shareLinkProjectId,
    floors_filter:shareLinkProjectId?'all':document.getElementById('sl-filter').value,
    label:document.getElementById('sl-name').value.trim()||'Ссылка',
    days:document.getElementById('sl-expires').value
  };
}
function activeCatalogShare(attempt){
  return attempt&&attempt.generation===shareLinkGeneration&&attempt.actor===session?.token&&canEditCards()
    &&document.getElementById('shareLinkOverlay').classList.contains('active')
    &&attempt.key===JSON.stringify(catalogShareIntent());
}

// Reuse the primary key and token after a lost response. Verify that a
// previously accepted row still represents exactly this request before use.
async function writeCatalogLink(operation){
  const {link}=operation;
  if(operation.sent){
    const {data,error}=await sb.from('share_links').select('*').eq('id',link.id).maybeSingle();
    if(error)throw error;
    if(data){
      if(data.deleted_at||data.token!==link.token||data.project_id!==link.project_id||data.floors_filter!==link.floors_filter
        ||data.label!==link.label||(data.expires_at?Date.parse(data.expires_at):null)!==(link.expires_at?Date.parse(link.expires_at):null)){
        throw new Error('Ссылка изменилась');
      }
      return data;
    }
  }
  if(operation.access!==catalogAccessGeneration||operation.actor!==session?.token||!canEditCards())throw new Error('Сеанс изменился');
  operation.sent=true;
  const {error}=await sb.from('share_links').insert(link);
  if(error)throw error;
  return link;
}
async function generateShareLink(){
  const create=document.getElementById('sl-create');
  if(!canEditCards()||create.disabled)return;
  const intent=catalogShareIntent(),{days,...fields}=intent;
  if(!['0','2','3','4','5','6','7','14','30','90'].includes(days)){showToast('Выберите срок действия ссылки');return;}
  if(!['all','1','2','3'].includes(intent.floors_filter)){showToast('Выберите фильтр карточек');return;}
  const key=JSON.stringify(intent),actor=session?.token,access=catalogAccessGeneration;
  const attempt={key,actor,generation:shareLinkGeneration};
  const status=document.getElementById('sl-status');
  create.disabled=true;
  create.textContent='Создаём…';
  status.textContent='';
  try{
    let operation=pendingCatalogLinks.get(key);
    if(!operation||operation.actor!==actor||catalogLinkExpired(operation.link)){
      const now=Date.now();
      operation={actor,access,link:{...fields,id:crypto.randomUUID(),token:crypto.randomUUID().replace(/-/g,''),
        created_at:new Date(now).toISOString(),expires_at:Number(days)?new Date(now+Number(days)*86400000).toISOString():null}};
      pendingCatalogLinks.set(key,operation);
    }
    operation.pending??=writeCatalogLink(operation).finally(()=>{operation.pending=null;});
    const link=await operation.pending;
    if(pendingCatalogLinks.get(key)===operation)pendingCatalogLinks.delete(key);
    if(actor===session?.token&&access===catalogAccessGeneration)renderShareLinks();
    if(!activeCatalogShare(attempt))return;
    shareResult={...attempt,link};
    document.getElementById('sl-url').value=catalogShareUrl(link);
    document.getElementById('sl-summary').textContent=catalogShareSummary(link);
    document.getElementById('sl-result').style.display='block';
    document.getElementById('shareLinkOverlay').dataset.dirty='0';
    create.textContent='Ссылка создана';
    status.textContent='Ссылка готова для копирования';
  }catch(error){
    if(!activeCatalogShare(attempt))return;
    status.textContent='Создание не подтверждено. Повторите попытку, чтобы проверить ссылку.';
    create.textContent='Повторить';
    create.disabled=false;
  }
}
function copyShareUrl(){
  const result=shareResult;
  if(!activeCatalogShare(result))return invalidateShareLink();
  return copyCatalogLink(result.link,document.getElementById('sl-url'),document.getElementById('sl-status'),()=>activeCatalogShare(result));
}
async function copyCatalogLink(link,input,status,active){
  if(catalogLinkExpired(link)){
    input.value='';
    status.textContent='Срок действия ссылки истёк. Создайте новую.';
    return;
  }
  const url=catalogShareUrl(link);
  try{
    await navigator.clipboard.writeText(url);
    if(active())status.textContent='Ссылка скопирована';
  }catch(error){
    if(!active())return;
    input.hidden=false;
    input.value=url;
    input.focus();
    input.select();
    status.textContent='Браузер запретил копирование. Скопируйте выделенную ссылку вручную.';
  }
}
async function deactivateLink(id){
  const access=catalogAccessGeneration;
  if(!canEditCards()||!confirm('Деактивировать эту ссылку? Клиент больше не сможет открыть каталог по ней.'))return;
  try{
    const {data,error}=await sb.from('share_links').update({deleted_at:new Date().toISOString()})
      .eq('id',id).is('deleted_at',null).select('id').maybeSingle();
    if(access!==catalogAccessGeneration||!canEditCards())return;
    if(error)throw error;
    if(shareResult?.link.id===id)invalidateShareLink();
    showToast(data?'Ссылка деактивирована':'Ссылка недоступна или её уже отключили');
    await renderShareLinks();
  }catch(error){showToast('Не удалось деактивировать ссылку');}
}

// ── Построить HTML карточки ──
function buildCardHTML(card){
  const phone = studioPrefs.catalogPhone || '79226593872';
  const images = card.images || [];
  const facade1 = images[0] || '';
  const facade2 = images[1] || '';
  const number = catalogProjectNumber(card);
  const tags = CatalogFloors.tags(card).filter(Boolean).map(t=>`<div class="tag">${escapeHtml(t)}</div>`).join('');
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no">
<base href="${escapeHtml(new URL('.',document.baseURI).href)}">
<base href="${escapeHtml(new URL('.',document.baseURI).href)}">
<link rel="stylesheet" href="mobile-viewport.css">
<script src="mobile-viewport.js"><\/script>
<link rel="stylesheet" href="catalog-floors.css">
<script src="catalog-floors.js"><\/script>
${["17326","17226","17126","16826","16626","15426","15526","15226","15326","15726","15626","14325","14625","15126","14125","12725","11825","11125","13325","13525","13225","12825","11025","9024","10624"].includes(number) ? `<link rel="stylesheet" href="tours/17326/tour-card.css?v=2">
<link rel="stylesheet" href="tours/17326/albums.css">
<script src="tours/17326/tour-card.js?v=29" defer><\/script>` : ''}
<title>Проект${number ? ' №'+escapeHtml(number) : ''} — ARHITTEK</title>
<style>
:root{--blue:#2458a6;--blue-dark:#234975;--blue-light:#E8F3FC;--black:#0A0A0A;--border:#D0D0D0;--border-soft:#DCDCDC;--text-primary:#1A1A1A;--text-sub:#47596e;--text-label:#47596e;}
*{margin:0;padding:0;box-sizing:border-box;}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f5f6f8;min-height:100vh;display:flex;justify-content:center;align-items:flex-start;padding:24px 16px;}
.card{background:#F2F2F2;border-radius:20px;width:390px;max-width:100%;box-shadow:0 12px 60px rgba(0,0,0,.18);overflow:hidden;}
.card-header{background:var(--black);padding:13px 16px 11px;display:flex;align-items:center;justify-content:space-between;}
.header-badge{font-size:10px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.4);}
.tabs{display:flex;flex-wrap:wrap;background:#F2F2F2;border-bottom:2px solid var(--border);}
.tab{flex:1 1 72px;min-height:44px;white-space:nowrap;padding:12px 8px;text-align:center;font-size:13px;font-weight:500;color:var(--text-sub);cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-2px;transition:all .2s;user-select:none;}
.tab.active{color:var(--blue);border-bottom-color:var(--blue);font-weight:600;}
.panel{display:none;}.panel.active{display:block;}
.swiper-wrap{position:relative;width:100%;overflow:hidden;background:#000;cursor:grab;aspect-ratio:var(--facade-ratio,1.5);transition:aspect-ratio .25s ease;}
@supports not (aspect-ratio:1){.swiper-wrap::before{content:'';display:block;padding-top:calc(100% / var(--facade-ratio,1.5));}}
.swiper-track{position:absolute;inset:0;display:flex;transition:transform .35s cubic-bezier(.4,0,.2,1);}
.swiper-slide{width:100%;min-width:100%;max-width:100%;height:100%;position:relative;flex-shrink:0;overflow:hidden;}
.swiper-slide img{width:100%;height:auto;display:block;opacity:.93;}
.swiper-overlay{position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.38) 0%,transparent 55%);pointer-events:none;}
.swiper-caption{position:absolute;bottom:12px;left:14px;font-size:11px;font-weight:600;letter-spacing:.04em;color:rgba(255,255,255,.9);text-shadow:0 1px 4px rgba(0,0,0,.4);pointer-events:none;}
.swiper-num{position:absolute;top:12px;right:14px;background:var(--blue);color:#fff;font-size:11px;font-weight:700;letter-spacing:.06em;padding:4px 10px;border-radius:20px;pointer-events:none;}
.swiper-dots{position:absolute;bottom:12px;right:14px;display:flex;gap:5px;pointer-events:none;}
.swiper-dot{width:6px;height:6px;border-radius:50%;background:rgba(255,255,255,.4);transition:all .2s;}
.swiper-dot.active{background:#fff;width:16px;border-radius:3px;}
.swiper-arrow{position:absolute;top:50%;transform:translateY(-50%);z-index:3;background:rgba(0,0,0,.4);color:#fff;border:none;border-radius:50%;width:36px;height:36px;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:background .15s;}
.swiper-arrow:hover{background:rgba(0,0,0,.65);}
.swiper-arrow.left{left:10px;}.swiper-arrow.right{right:10px;}
.plan-wrap{padding:14px 14px 10px;background:#E8E8E8;}
.plan-label{font-size:10px;font-weight:700;color:var(--text-label);letter-spacing:.12em;text-transform:uppercase;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;}
.plan-label span{background:var(--blue-light);color:var(--blue);font-size:10px;font-weight:700;padding:3px 9px;border-radius:20px;}
.plan-img-container{background:#E8EDF4;border:1px solid var(--border);border-radius:12px;padding:12px;}
.catalog-plan-empty{padding:22px 8px;text-align:center;color:#888;font-size:12px}.plan-img{width:100%;height:auto;display:block;border-radius:4px;}
.explication{margin:10px 14px 0;border:1px solid var(--border);border-radius:12px;overflow:hidden;}
.expl-header{background:var(--blue);padding:9px 14px;display:flex;justify-content:space-between;align-items:center;}
.expl-header-title{font-size:10px;font-weight:700;color:rgba(255,255,255,.8);letter-spacing:.08em;text-transform:uppercase;}
.expl-header-total{font-size:13px;font-weight:700;color:#fff;}
.expl-row{display:flex;align-items:center;padding:7px 14px;border-top:1px solid var(--border-soft);}
.expl-row:nth-child(even){background:#EBEBEB;}
.expl-num{width:20px;height:20px;background:var(--blue-light);color:var(--blue);border-radius:50%;font-size:9px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-right:10px;}
.expl-name{flex:1;font-size:13px;color:var(--text-primary);}
.expl-area{font-size:13px;font-weight:600;color:var(--text-primary);}
.expl-area sup{font-size:9px;font-weight:400;color:var(--text-sub);}
.info-block{padding:16px 14px 0;}
.project-title{font-size:17px;font-weight:700;color:var(--text-primary);margin-bottom:12px;line-height:1.3;}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:14px;}
.stat{background:#E2E2E2;border-radius:10px;padding:10px 6px;text-align:center;border:1px solid var(--border);}
.stat-val{font-size:16px;font-weight:700;color:var(--text-primary);line-height:1;}
.stat-sub{font-size:9px;color:var(--text-label);margin-top:3px;}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px;}
.tag{background:var(--blue-light);border:1px solid #C8DFF5;border-radius:20px;padding:5px 12px;font-size:12px;color:var(--blue-dark);font-weight:500;}
.divider{height:1px;background:var(--border);margin:0 0 14px;}
.section-label-sm{font-size:10px;font-weight:700;color:var(--text-label);letter-spacing:.12em;text-transform:uppercase;margin-bottom:10px;}
.includes-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:16px;}
.include-cell{background:#E2E2E2;border:1px solid var(--border);border-radius:12px;padding:10px;display:flex;align-items:flex-start;gap:8px;}
.include-icon{font-size:16px;flex-shrink:0;margin-top:1px;}
.include-text{font-size:12px;color:var(--text-primary);line-height:1.35;}
.price-block{margin:0 14px;padding:14px 0;border-top:1px solid var(--border);}
.btn-row{display:flex;gap:8px;}
.btn-row a{display:grid;place-items:center;min-height:44px;text-decoration:none;}
.btn-primary{flex:1;background:var(--blue);color:#fff;border:none;border-radius:12px;padding:14px 8px;font-size:14px;font-weight:700;cursor:pointer;white-space:nowrap;}
.btn-secondary{flex:1;background:#F2F2F2;color:var(--text-primary);border:1.5px solid var(--border);border-radius:12px;padding:13px 8px;font-size:14px;font-weight:500;cursor:pointer;white-space:nowrap;}
.card-footer{background:var(--black);padding:12px 16px;display:flex;align-items:center;justify-content:space-between;margin-top:16px;}
.footer-text{font-size:10px;color:rgba(255,255,255,.35);letter-spacing:.06em;}
.stat-sub,.plan-label,.plan-label span,.section-label-sm{font-size:12px}
.stats{grid-template-columns:repeat(auto-fit,minmax(min(100%,3.6rem),1fr))}
.stat-val,.project-title,.tag{overflow-wrap:anywhere}
.card-header,.card-footer,.expl-header,.plan-label{gap:6px;flex-wrap:wrap}
.header-badge,.footer-text{color:#d2dfef;font-size:.75rem}
</style></head><body>
<div class="card" data-preview-id="${escapeHtml(card.id||'')}">
<div class="card-header">
  <div style="font-weight:700;color:#fff;font-size:15px;letter-spacing:.05em;">ARHIT<span style="color:#3D8FE0;">TEK</span></div>
  <span class="header-badge">Проектный отдел</span>
</div>
<div class="tabs">
  <button type="button" class="tab active" aria-pressed="true" aria-controls="facade" onclick="showTab('facade',this)">Фасад</button>
  ${CatalogFloors.tabs(card)}
</div>
<div class="panel active" id="facade">
  <div class="swiper-wrap" id="swiperWrap">
    <div class="swiper-track" id="swiperTrack">
      <div class="swiper-slide">${facade1?CatalogFloors.facadeImage(facade1,'Фасад, первый ракурс'):'<div style="width:100%;height:100%;background:#222;"></div>'}<div class="swiper-overlay"></div></div>
      ${facade2?`<div class="swiper-slide">${CatalogFloors.facadeImage(facade2,'Фасад, второй ракурс')}<div class="swiper-overlay"></div></div>`:''}
    </div>
    <div class="swiper-caption">${escapeHtml(card.title||'')}</div>
    ${number ? `<div class="swiper-num">№ ${escapeHtml(number)}</div>` : ''}
    ${facade2?`<button class="swiper-arrow left" aria-label="Предыдущее фото" onclick="swGo(1-si)">‹</button><button class="swiper-arrow right" aria-label="Следующее фото" onclick="swGo(1-si)">›</button><div class="swiper-dots"><div class="swiper-dot active" id="dot-0"></div><div class="swiper-dot" id="dot-1"></div></div>`:''}
  </div>
</div>
${CatalogFloors.panels(card)}
<div class="info-block">
  <div class="project-title">${escapeHtml(card.title||'')}</div>
  <div class="stats">
    <div class="stat"><div class="stat-val">${escapeHtml(String(card.total_area||'—'))}</div><div class="stat-sub">м² общая</div></div>
    <div class="stat"><div class="stat-val">${escapeHtml(String(card.beds||'—'))}</div><div class="stat-sub">спальни</div></div>
    <div class="stat"><div class="stat-val">${escapeHtml(String(card.floors||'—'))}</div><div class="stat-sub">этажа</div></div>
    <div class="stat"><div class="stat-val" style="font-size:12px">${escapeHtml(card.footprint||'—')}</div><div class="stat-sub">габарит</div></div>
  </div>
  <div class="tags">${tags}</div>
  <div class="divider"></div>
  ${CatalogFloors.albumContentsHTML(card)}
  <div class="section-label-sm">Дополнительно</div>
  <div class="includes-grid">
    <div class="include-cell"><div class="include-icon">📍</div><div class="include-text">Адаптация под ваш участок</div></div>
    <div class="include-cell"><div class="include-icon">✏️</div><div class="include-text">Возможны правки</div></div>
  </div>
</div>
<div class="price-block">
  ${CatalogFloors.pricesHTML(card, catalogIndividualDesignRate(), {rounded:false})}
  <div class="btn-row">
    <a class="btn-primary" href="https://wa.me/${escapeHtml(phone)}?text=${encodeURIComponent('Здравствуйте! Меня заинтересовал проект ' + (card.title || number || '') + ' из каталога ARHITTEK.')}" target="_blank" rel="noopener">WhatsApp</a>
    <a class="btn-secondary" href="tel:+${escapeHtml(phone)}">Позвонить</a>
  </div>
</div>
<div class="card-footer">
  <div style="font-weight:700;color:#fff;font-size:13px;letter-spacing:.05em;">ARHIT<span style="color:#3D8FE0;">TEK</span></div>
  <span class="footer-text">arhittek.ru · Грозный</span>
</div>
</div>
<script>
function showTab(id,el){document.querySelectorAll('.panel').forEach(p=>p.classList.remove('active'));document.querySelectorAll('.tab').forEach(t=>{t.classList.remove('active');t.setAttribute('aria-pressed',String(t===el));});document.getElementById(id).classList.add('active');el.classList.add('active');}
let si=0;
let swGo=function(){};
(function(){
  const wrap=document.getElementById('swiperWrap');
  const track=document.getElementById('swiperTrack');
  if(!wrap||!track) return;
  const slides=track.querySelectorAll('.swiper-slide');
  if(!slides.length) return;

  // Соотношение сторон сохраняет изображение целиком при изменении ширины карточки.
  function sizeToSlide(i){
    const img = slides[i] ? slides[i].querySelector('img') : null;
    if(!img){ wrap.style.height = '200px'; return; }
    const applyH=()=>{
      if(i===si && img.naturalWidth && img.naturalHeight){
        wrap.style.height = '';
        wrap.style.setProperty('--facade-ratio', img.naturalWidth / img.naturalHeight);
      }
    };
    if(img.complete && img.naturalWidth) applyH();
    else img.addEventListener('load', applyH, {once:true});
  }
  function goTo(i){si=Math.max(0,Math.min(slides.length-1,i));track.style.transform='translateX('+(-si*100)+'%)';[0,1].forEach(j=>{const d=document.getElementById('dot-'+j);if(d)d.className='swiper-dot'+(j===si?' active':'');});CatalogFloors.selectFacade(slides,si);sizeToSlide(si);}
  swGo=goTo;
  goTo(0);
  CatalogFloors.bindFacadeSwipe(wrap,()=>si,goTo);
})();
<\/script></body></html>`;
}


loadAll();

