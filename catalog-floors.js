(function(root){
  'use strict';
  // Existing image slots 0–3 retain their meaning. New plans use 4 and 5.
  const definitions = Object.freeze([
    {key:'basement', suffix:'b', label:'Цоколь', title:'Цокольный этаж', area:'basement_area', rooms:'expl_basement', image:5},
    {key:'floor1', suffix:'1', label:'1-й этаж', title:'1-й этаж', area:'floor1_area', rooms:'expl1', image:2, number:1},
    {key:'floor2', suffix:'2', label:'2-й этаж', title:'2-й этаж', area:'floor2_area', rooms:'expl2', image:3, number:2},
    {key:'floor3', suffix:'3', label:'3-й этаж', title:'3-й этаж', area:'floor3_area', rooms:'expl3', image:4, number:3}
  ].map(Object.freeze));
  const esc = value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  function albumContents(card){
    if(!Array.isArray(card?.album_contents))return [];
    return card.album_contents.filter(row=>typeof row?.name==='string' && row.name.trim() && Number.isSafeInteger(row.count) && row.count>0);
  }
  function albumContentsHTML(card){
    const entries=albumContents(card);
    if(!entries.length)return '';
    return '<section class="album-contents"><h3>Состав проекта</h3><dl>'+entries.map(row=>
      '<div><dt>'+esc(row.name)+'</dt><dd>'+row.count+' шт.</dd></div>'
    ).join('')+'</dl></section>';
  }
  const tags = card=>Array.isArray(card.tags)?card.tags:String(card.tags||'').split(',').map(t=>t.trim());
  const enabled = (floor,card)=>floor.key==='basement'?tags(card).includes('Цокольный этаж'):Number(card.floors||1)>=floor.number;
  const active = card=>definitions.filter(floor=>enabled(floor,card));
  const slots = values=>Array.from({length:Math.max(6,Array.isArray(values)?values.length:0)},(_,i)=>values?.[i]||null);
  const label = card=>`${Number(card.floors)||1} ${Number(card.floors)===1?'этаж':'этажа'}${tags(card).includes('Цокольный этаж')?' + цоколь':''}`;
  const rows = values=>normalizeRooms(values).map((r,i)=>`<div class="expl-row"><div class="expl-num">${i+1}</div><div class="expl-name">${esc(r.name)}</div><div class="expl-area">${esc(r.area)} <sup>м²</sup></div></div>`).join('');
  const areaNumber=value=>{const text=String(value??'').trim().replace(/\s/g,'').replace(/м[²2]$/iu,'').replace(',','.');return /^\d+(?:\.\d{1,2})?$/.test(text)&&Number(text)>0?Number(text):null;};
  const areaText=value=>(Math.round(value*100)/100).toFixed(2).replace('.',',');
  function normalizeRooms(values,{expectedArea}={}){
    const rows=typeof values==='string'?values.split(/\r?\n/).filter(v=>v.trim()):Array.isArray(values)?values:[];
    const normalized=rows.map(row=>{
      let name=typeof row==='string'?'':String(row?.name||'').trim(),area=(typeof row==='string'?row:String(row?.area??'')).trim().replace(/(\d[.,]\d{1,2})[.,;]+$/,'$1');
      if(areaNumber(area)===null){
        const m=/\d[-ю]\d{2}\s*(?:м[²2])?$/iu.test(area)?null:area.replace(/^:\s*/,'').match(/^(.*\S)\s*(?::|[–—-]|\s)\s*(\d+(?:[.,]\d{1,2})?)\s*(?:м[²2])?\s*$/iu);
        if(m&&(!name||name===m[1].trim())){name=m[1].trim().replace(/[:–—-]\s*$/,'').trim();area=m[2];}
      }
      return {name,area:areaNumber(area)!==null?String(area).replace(/\s|м[²2]/giu,'').replace('.',','):area};
    });
    const expected=areaNumber(expectedArea);
    if(expected!==null&&normalized.some(r=>!r.name||areaNumber(r.area)===null)){
      const repaired=rows.map(row=>{const name=typeof row==='string'?'':String(row?.name||''),raw=typeof row==='string'?row:String(row?.area??'');return {name,area:raw.replace(/(\d+)[ю-](\d{2})(\s*(?:м[²2])?)$/iu,'$1,$2$3')};});
      const trial=normalizeRooms(repaired);
      if(trial.every(r=>r.name&&areaNumber(r.area)!==null)&&Math.abs(trial.reduce((sum,r)=>sum+areaNumber(r.area),0)-expected)<.021)return trial;
    }
    return normalized;
  }
  function calculateAreas(card){
    const patch={},missing=[];let sum=0;
    for(const f of active(card)){
      const rooms=normalizeRooms(card[f.rooms],{expectedArea:card[f.area]});patch[f.rooms]=rooms;
      const complete=rooms.length&&rooms.every(r=>r.name&&areaNumber(r.area)!==null);
      const value=complete?rooms.reduce((s,r)=>s+Math.round(areaNumber(r.area)*100),0)/100:areaNumber(card[f.area]);
      if(value===null){missing.push(f.key);continue;}patch[f.area]=areaText(value);sum+=Math.round(value*100);
    }
    if(!missing.length&&sum>0)patch.total_area=areaText(sum/100);
    return {patch,complete:!missing.length&&sum>0,missing};
  }
  // Whole-house tariff, not progressive bands. Exactly 100 and 400 are middle tier.
  // Shared, validated rates: owner edits them in settings; public catalog reads the same public rates.
  const defaultRates=Object.freeze({rate_under_100:150,rate_100_to_400:100,rate_over_400:80,minimum_project_price:0});
  let pricingRates={...defaultRates};
  function setRates(values){
    const keys=['rate_under_100','rate_100_to_400','rate_over_400'];
    if(!values||keys.some(key=>!Number.isInteger(Number(values[key]))||Number(values[key])<1||Number(values[key])>100000))return false;
    const minimum=Number(values.minimum_project_price??0);
    if(!Number.isInteger(minimum)||minimum<0||minimum>100000000)return false;
    pricingRates={...Object.fromEntries(keys.map(key=>[key,Number(values[key])])),minimum_project_price:minimum};
    return true;
  }
  function getRates(){return {...pricingRates};}
  function rate(value){
    const area=areaNumber(value);
    return area===null?null:area<100?pricingRates.rate_under_100:area>400?pricingRates.rate_over_400:pricingRates.rate_100_to_400;
  }
  function autoPrice(value){const area=areaNumber(value),unit=rate(value);return area===null?null:Math.round(Math.round(area*100)*unit/100);}
  function price(card){
    const saved=areaNumber(String(card.price??'').replace(/руб\.?|₽/giu,''));
    const base=saved??autoPrice(card.total_area);
    return base===null?null:Math.max(base,pricingRates.minimum_project_price);
  }
  function catalogAreaText(value){
    const area=areaNumber(value);
    return area===null?'—':Math.round(area).toLocaleString('ru-RU');
  }
  function catalogFootprintText(value){
    const match=String(value??'').trim().match(/^(\d+(?:[.,]\d+)?)\s*(?:[мm]\s*)?[×xх]\s*(\d+(?:[.,]\d+)?)\s*[мm]?$/iu);
    if(!match)return '—';
    const dimensions=match.slice(1).map(part=>Number(part.replace(',','.')));
    return dimensions.every(length=>Number.isFinite(length)&&length>0)
      ?dimensions.map(length=>Math.round(length)).join(' × ')+' м':'—';
  }
  function formatCatalogPrice(amount, minimum=0){
    const step = amount >= 1000 ? 1000 : 1;
    const rounded = Math.max(1, Math.ceil(minimum / step) * step, Math.round(amount / step) * step);
    return rounded.toLocaleString('ru-RU') + ' ₽';
  }
  function priceText(card, {rounded = false} = {}){
    const value = price(card);
    if (value === null) return 'Цена по запросу';
    return rounded ? formatCatalogPrice(value, pricingRates.minimum_project_price) : value.toLocaleString('ru-RU') + ' ₽';
  }
  function individualPriceText(value, tariff, {rounded = true} = {}){
    const area = areaNumber(value);
    const unit = areaNumber(tariff);
    if (area === null || unit === null) return '';
    // Area in hundredths of a square metre, rate in kopecks per square metre.
    const product = Math.round(area * 100) * Math.round(unit * 100);
    if (!Number.isSafeInteger(product)) return '';
    const amount=product/10000;
    return rounded ? formatCatalogPrice(amount) : amount.toLocaleString('ru-RU')+' ₽';
  }
  function pricesHTML(card, tariff, {rounded = true} = {}){
    const comparison = individualPriceText(card.total_area, tariff, {rounded});
    return `<div class="catalog-price-comparison${comparison?' catalog-price-comparison--paired':''}">
      <div class="catalog-price-option">
        <div class="catalog-price-label">Готовый проект</div>
        <div class="catalog-price-value">${priceText(card, {rounded})}</div>
      </div>
      ${comparison ? `<div class="catalog-price-option catalog-price-option--individual">
        <div class="catalog-price-label">Индивидуальный проект той же площади</div>
        <div class="catalog-price-value">${comparison}</div>
      </div>` : ''}
    </div>`;
  }
  const defaultTitle=card=>(Number(card.floors)===1?'Одноэтажный':Number(card.floors)===3?'Трёхэтажный':'Двухэтажный')+' дом';
  // Each facade uses the same full-screen viewer as the architectural plans.
  function facadeImage(src,alt){
    return `<button type="button" class="catalog-facade-open" aria-label="Увеличить фото · ${esc(alt)}" onclick="CatalogFloors.openImage(this)">
      <img alt="${esc(alt)}" src="${esc(src)}" draggable="false"/><span class="catalog-facade-hint" aria-hidden="true">⌕ Увеличить</span></button>`;
  }
  function selectFacade(slides,index){
    slides.forEach((slide,n)=>{
      const active=n===index;
      slide.setAttribute('aria-hidden',String(!active));
      const button=slide.querySelector('.catalog-facade-open');
      if(button)button.tabIndex=active?0:-1;
    });
  }
  function bindFacadeSwipe(wrap,getIndex,goTo){
    let start=null,blockClick=false;
    wrap.addEventListener('pointerdown',event=>{
      if(!event.isPrimary&&event.pointerType!=='mouse'){start=null;blockClick=true;return;}
      if(event.button!==0)return;
      blockClick=false;
      if(event.target.closest('.swiper-arrow')){start=null;return;}
      start={id:event.pointerId,x:event.clientX,y:event.clientY};
      // Keep tracking horizontal drags even when the finger leaves the image.
      const target=event.target.closest('.catalog-facade-open')||wrap;
      try{target.setPointerCapture(event.pointerId);}catch(_){}
    });
    wrap.addEventListener('pointermove',event=>{
      if(start?.id!==event.pointerId)return;
      if(Math.hypot(event.clientX-start.x,event.clientY-start.y)>10)blockClick=true;
    });
    wrap.addEventListener('pointerup',event=>{
      if(start?.id!==event.pointerId)return;
      const dx=event.clientX-start.x,dy=event.clientY-start.y;
      start=null;
      if(Math.hypot(dx,dy)>10)blockClick=true;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy))goTo(getIndex()+(dx<0?1:-1));
    });
    wrap.addEventListener('pointercancel',()=>{start=null;blockClick=true;});
    wrap.addEventListener('click',event=>{
      if(blockClick&&event.detail!==0&&event.target.closest('.catalog-facade-open')){
        event.preventDefault();event.stopImmediatePropagation();
      }
    },true);
  }
  // The page scale stays unchanged. Zoom is confined to this dialog.
  function openPlan(trigger){return openImage(trigger);}
  function openImage(trigger){
    const original=trigger.querySelector('img');
    if(!original||!original.getAttribute('src')||document.querySelector('.catalog-zoom[open]'))return;
    const plan=trigger.classList.contains('catalog-plan-open');
    const closeLabel=plan?'Закрыть план':'Закрыть фото';
    const scroll={x:root.scrollX,y:root.scrollY};
    let frame=null;
    try{if(root.frameElement?.id==='cardViewerFrame')frame=root.frameElement;}catch(_){}
    const dialog=document.createElement('dialog');
    dialog.className='catalog-zoom';
    dialog.setAttribute('aria-label',original.alt);
    dialog.innerHTML=`
      <div class="catalog-zoom-controls">
        <button type="button" aria-label="Уменьшить">−</button>
        <button type="button" aria-label="Исходный размер">100%</button>
        <button type="button" aria-label="Увеличить">+</button>
        <button type="button" aria-label="${closeLabel}" autofocus>×</button>
      </div>
      <div class="catalog-zoom-stage" tabindex="0" aria-label="Увеличивайте двумя пальцами или кнопками. Перемещайте изображение пальцем или стрелками.">
        <img draggable="false">
      </div>`;
    const stage=dialog.querySelector('.catalog-zoom-stage'),img=stage.querySelector('img');
    const [less,reset,more,close]=dialog.querySelectorAll('button');
    let scale=1,x=0,y=0;
    const clamp=(v,bound)=>Math.max(-bound,Math.min(v,bound));
    function paint(){
      const w=stage.clientWidth,h=stage.clientHeight;
      if(!w||!h)return;
      const fit=Math.min(w/(img.naturalWidth||w),h/(img.naturalHeight||h));
      x=clamp(x,Math.max(0,((img.naturalWidth||w)*fit*scale-w)/2));
      y=clamp(y,Math.max(0,((img.naturalHeight||h)*fit*scale-h)/2));
      img.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
      reset.textContent=Math.round(100*scale)+'%';
      less.disabled=scale<=1;
      more.disabled=scale>=8;
    }
    const pointers=new Map();
    function gesture(){
      const [a,b=a]=[...pointers.values()];
      const box=stage.getBoundingClientRect();
      return {x:(a.clientX+b.clientX-box.width)/2-box.left,y:(a.clientY+b.clientY-box.height)/2-box.top,
        distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
    }
    function zoom(next,from={x:0,y:0},to=from){
      const adjusted=Math.max(1,Math.min(8,next));
      x=to.x+(x-from.x)*adjusted/scale;
      y=to.y+(y-from.y)*adjusted/scale;
      scale=adjusted;
      paint();
    }
    let tap=null,lastTap=null;
    const point=e=>{
      const rect=stage.getBoundingClientRect();
      return {x:e.clientX-rect.left-rect.width/2,y:e.clientY-rect.top-rect.height/2};
    };
    const toggleAt=e=>zoom(scale>1?1:2.5,point(e));
    stage.onpointerdown=e=>{
      if(e.button!==0||pointers.size>=2)return;
      stage.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId,e);
      if(pointers.size===1&&e.pointerType==='touch')tap={id:e.pointerId,x:e.clientX,y:e.clientY};
      else {tap=null;lastTap=null;}
    };
    stage.onpointermove=e=>{
      if(!pointers.has(e.pointerId))return;
      const start=gesture();
      if(tap&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>10){tap=null;lastTap=null;}
      pointers.set(e.pointerId,e);
      const end=gesture();
      zoom(start.distance?scale*end.distance/start.distance:scale,start,end);
    };
    stage.onpointerup=e=>{
      if(tap?.id===e.pointerId){
        const now=Date.now();
        if(lastTap&&now-lastTap.time<320&&Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y)<32){
          toggleAt(e);lastTap=null;
        }else lastTap={time:now,x:e.clientX,y:e.clientY};
      }
      tap=null;pointers.delete(e.pointerId);
    };
    stage.onpointercancel=e=>{pointers.delete(e.pointerId);tap=null;lastTap=null;};
    stage.onlostpointercapture=e=>{
      if(pointers.delete(e.pointerId)){tap=null;lastTap=null;}
    };
    stage.ondblclick=e=>{if(!root.matchMedia('(pointer:coarse)').matches)toggleAt(e);};
    stage.addEventListener('wheel',e=>{
      e.preventDefault();
      zoom(scale*Math.exp(-Math.max(-120,Math.min(120,e.deltaY))*.003),point(e));
    },{passive:false});
    more.onclick=()=>zoom(scale*1.5);
    less.onclick=()=>zoom(scale/1.5);
    reset.onclick=()=>zoom(1);
    close.onclick=()=>dialog.close();
    dialog.onkeydown=e=>{
      switch(e.key){
        case '+':case '=': more.click();break;
        case '-': less.click();break;
        case '0':reset.click();break;
        case 'ArrowLeft':x+=45;break;
        case 'ArrowRight':x-=45;break;
        case 'ArrowUp':y+=45;break;
        case 'ArrowDown':y-=45;break;
        default:return;
      }
      e.preventDefault();
      paint();
    };
    document.body.appendChild(dialog);
    if(frame)frame.setAttribute('data-image-open','');
    try{dialog.showModal();}catch(error){
      frame?.removeAttribute('data-image-open');dialog.remove();throw error;
    }
    img.onload=paint;
    img.onerror=()=>{img.alt='Изображение недоступно. Попробуйте открыть его позже.';};
    img.alt=original.alt;
    img.src=original.currentSrc||original.src;
    const observer=new ResizeObserver(paint);
    observer.observe(stage);
    dialog.onclose=()=>{
      observer.disconnect();
      dialog.remove();
      frame?.removeAttribute('data-image-open');
      if(trigger.isConnected && (!document.activeElement || document.activeElement===document.body || document.activeElement===trigger)){
        root.scrollTo(scroll.x,scroll.y);
        trigger.focus({preventScroll:true});
      }
    };
    paint();
  }
  function tabs(card,suffix='',handler='showTab'){
    return active(card).map(f=>`<button type="button" class="tab" aria-pressed="false" aria-controls="${f.key}${suffix}" onclick="${handler}('${f.key}${suffix}',this)">${f.label}</button>`).join('');
  }
  function panels(card,suffix='',{compact=false}={}){
    return active(card).map(f=>{
      const area=suffix?catalogAreaText(card[f.area]):card[f.area]||'—';
      const plan=card.images?.[f.image];
      const image=plan?`<button type="button" class="catalog-plan-open" aria-label="Увеличить план · ${f.title}" onclick="CatalogFloors.openPlan(this)">
        <img class="plan-img" src="${esc(plan)}" alt="${f.title}: план" loading="lazy"/><span>Увеличить план</span></button>`:
        '<div class="catalog-plan-empty">План не добавлен</div>';
      return `<div class="panel" id="${f.key}${suffix}">
        <div class="plan-wrap"><div class="plan-label">${f.title} <span>${esc(area)} м²</span></div><div class="plan-img-container">${image}</div></div>
        ${compact?`<details class="explication catalog-compact"><summary class="catalog-compact-summary"><span class="expl-header-title">Помещения</span><span class="expl-header-total">${esc(area)} м²</span></summary>${rows(card[f.rooms])}</details>`:`<div class="explication"><div class="expl-header"><span class="expl-header-title">Экспликация</span><span class="expl-header-total">${esc(area)} м²</span></div>${rows(card[f.rooms])}</div>`}<div style="height:8px"></div>
      </div>`;
    }).join('');
  }
  function editor(){
    return definitions.map(f=>`<section class="ce-floor-section" id="ce-section-${f.key}">
      <h3>${f.title}</h3>
      <label class="ce-floor-label" for="ce-area${f.suffix}">Площадь, м²</label>
      <input class="ce-inp" id="ce-area${f.suffix}" inputmode="decimal" oninput="cePreview()"/>
      <label class="ce-floor-upload">📐 <span id="ce-p${f.suffix}-name">Загрузить план</span><input type="file" accept="image/*" onchange="ceLoadImg(this,'ce-plan${f.suffix}-preview',${f.image},'ce-p${f.suffix}-name')"/></label>
      <img id="ce-plan${f.suffix}-preview" class="ce-floor-image" alt="${f.title}: план" style="display:none"/>
      <label class="ce-floor-label" for="ce-expl${f.suffix}">Экспликация</label>
      <div class="ce-floor-hint">Каждая строка: Название: площадь</div>
      <textarea class="ce-inp" id="ce-expl${f.suffix}" rows="5" placeholder="Помещение: 20,40" oninput="cePreview()"></textarea>
      <div class="ce-floor-scan"><label class="ce-scan-btn" for="ce-expl${f.suffix}-scan-photo">🖼 Фото таблицы</label><label class="ce-scan-btn" for="ce-expl${f.suffix}-scan-camera">📷 Сканировать</label></div>
      <input type="file" id="ce-expl${f.suffix}-scan-photo" accept="image/*" style="display:none" onchange="scanExplication(this,'ce-expl${f.suffix}')"/>
      <input type="file" id="ce-expl${f.suffix}-scan-camera" accept="image/*" capture="environment" style="display:none" onchange="scanExplication(this,'ce-expl${f.suffix}')"/>
      <div id="ce-expl${f.suffix}-scan-status"></div>
    </section>`).join('');
  }
  function previewTabs(){
    return definitions.map(f=>`<div id="prev-tab-${f.key}" role="button" tabindex="0" onclick="cePrevTab('prev-${f.key}',this)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}">${f.label}</div>`).join('');
  }
  function previewPanels(){
    return definitions.map(f=>`<div id="prev-${f.key}" class="catalog-floor-preview" style="display:none"><div class="plan-wrap"><div class="plan-label">${f.title}<span id="prev-a${f.suffix}-badge">— м²</span></div><div class="plan-img-container"><img id="prev-plan${f.suffix}-img" class="plan-img" alt="${f.title}: план" style="display:none"/><span id="prev-plan${f.suffix}-ph" class="catalog-plan-empty">Загрузите план</span></div></div><div class="explication"><div class="expl-header"><span class="expl-header-title">Экспликация</span><span id="prev-total${f.suffix}" class="expl-header-total">— м²</span></div><div id="prev-expl${f.suffix}-rows"></div></div><div style="height:12px"></div></div>`).join('');
  }
  function compareCards(order){
    const parts = card => {
      const match=(String(card.project_number||'').trim().replace(/^№\s*/,'') ||
        (String(card.title||'').match(/№\s*(\d+(?:\.\d+)?)/)||[])[1] || '').match(/^(\d+)(?:\.(\d+))?$/);
      return {base:match?.[1]||'',suffix:Number(match?.[2]||0)};
    };
    return (a,b)=>{
      if(order === 'area'){
        const left=areaNumber(a.total_area), right=areaNumber(b.total_area);
        const delta=(left || Infinity)-(right || Infinity);
        if(delta) return delta;
      }
      if(order === 'name'){
        const delta=String(a.title||'').localeCompare(b.title||'','ru',{numeric:true});
        if(delta) return delta;
      }
      const left=parts(a), right=parts(b);
      return Number(right.base.slice(-2))-Number(left.base.slice(-2)) ||
        Number(right.base.slice(0,-2))-Number(left.base.slice(0,-2)) || right.suffix-left.suffix || String(a.id).localeCompare(String(b.id));
    };
  }
  root.CatalogFloors = Object.freeze({albumContents,albumContentsHTML,compareCards,definitions,tags,enabled,active,slots,label,rate,setRates,getRates,autoPrice,price,priceText,catalogAreaText,catalogFootprintText,individualPriceText,pricesHTML,rows,normalizeRooms,calculateAreas,defaultTitle,areaNumber,tabs,panels,openPlan,openImage,facadeImage,selectFacade,bindFacadeSwipe,editor,previewTabs,previewPanels});
})(typeof window!=='undefined'?window:globalThis);
