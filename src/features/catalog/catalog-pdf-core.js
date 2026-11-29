(function(root){
  'use strict';
  const cp1251=new TextDecoder('windows-1251');
  const number=s=>Number(String(s||'').replace(/\s/g,'').replace(',','.'));
  const area=n=>Number(n).toFixed(2).replace('.',',');
  const clean=s=>String(s||'').replace(/[\u00a0\u202f]/g,' ').replace(/\s+/g,' ').trim();
  // Older Archicad exports map Windows-1251 glyphs to Latin-1 code points.
  function repairText(text){
    return clean(String(text||'').replace(/[\u00c0-\u00ff\u00a8\u00b8]/g,c=>cp1251.decode(new Uint8Array([c.charCodeAt(0)]))).replace(/¹/g,'№'));
  }
  function folderNumber(path){
    const parts=String(path||'').split(/[\\/]/).filter(Boolean),name=/\.pdf$/i.test(parts.at(-1)||'')?parts.at(-2):parts.at(-1);
    return name?.match(/(?:проект\s*№?\s*|№\s*)(\d{4,5})(?!\d)/iu)?.[1]||null;
  }
  function rows(items){
    const out=[];
    for(const w of items.filter(w=>!w.vertical&&w.text).slice().sort((a,b)=>a.cy-b.cy||a.x0-b.x0)){
      let row=out.find(r=>Math.abs(r.cy-w.cy)<Math.max(1.6,Math.min(r.h,w.h)*.48));
      if(!row){row={cy:w.cy,h:w.h,items:[]};out.push(row);}
      row.items.push(w);
    }
    return out.sort((a,b)=>a.cy-b.cy).map(r=>({...r,items:r.items.sort((a,b)=>a.x0-b.x0),text:r.items.sort((a,b)=>a.x0-b.x0).map(w=>w.text).join(' ')}));
  }
  function pageFromItems(items,width,height,page,ocr=false){
    const words=items.filter(w=>clean(w.text)).map(w=>({...w,text:repairText(w.text),cx:(w.x0+w.x1)/2,cy:(w.y0+w.y1)/2,h:Math.max(1,w.y1-w.y0)}));
    const lines=rows(words),phrases=[];
    for(const line of lines){
      let group=[];
      const flush=()=>{if(!group.length)return;const x0=group[0].x0,x1=group.at(-1).x1,y0=Math.min(...group.map(w=>w.y0)),y1=Math.max(...group.map(w=>w.y1));phrases.push({text:group.map(w=>w.text).join(' '),x0,x1,y0,y1,cx:(x0+x1)/2,cy:(y0+y1)/2,h:y1-y0});group=[];};
      for(const word of line.items){if(group.length&&word.x0-group.at(-1).x1>line.h*3)flush();group.push(word);}flush();
    }
    return {page,width,height,items:words,lines,phrases,text:words.map(w=>w.text).join('\n'),ocr};
  }
  function floorIn(text){
    if(/(?:^|[\s(])[−-]\s*1\s*[-–]?\s*(?:й|го)?\s*этаж/iu.test(text))return 'basement';
    const m=text.match(/(?:этаж[а-я]*\s*([1-9])|([1-9])\s*[-–]?\s*(?:(?:й|ый|ой|го)\s*)?этаж)/iu);
    if(m)return 'floor'+(m[1]||m[2]);
    const verbal=text.match(/(перв|втор|трет)[а-яё]*\s+этаж/iu);
    if(verbal)return 'floor'+({перв:1,втор:2,трет:3}[verbal[1].toLowerCase()]);
    const roman=text.match(/(?:^|[\s(])(IV|III|II|I)\s*[-–]?\s*(?:этаж[а-яё]*|эт\.?)(?:\s|$)/iu);if(roman)return 'floor'+({I:1,II:2,III:3,IV:4}[roman[1].toUpperCase()]);
    if(/цокольн[а-яё]*\s+этаж|подвальн[а-яё]*\s+этаж|(?:план(?:ировочн[а-яё]*\s+решени[а-яё]*)?|экспликация)(?:\s+помещений)?\s+(?:цоколь|цоколя|подвал|подвала)|^(?:цоколь|подвал)$/iu.test(clean(text)))return 'basement';
    return null;
  }
  function tables(page){
    const result=[],compact=s=>clean(s).replace(/\s/g,''),words=page.items;
    const headers=[...words,...(page.phrases||[])].filter(w=>/^наименовани|^названиепомещ/iu.test(compact(w.text)));
    for(const header of headers){
      if(result.some(t=>Math.abs(t.top-header.y0)<header.h&&Math.abs(t.nameX-header.x0)<header.h))continue;
      const a=[...words,...(page.phrases||[])].filter(w=>/^площадь/iu.test(compact(w.text))&&w.x0>header.x0&&Math.abs(w.cy-header.cy)<Math.max(header.h,w.h)*2).sort((x,y)=>x.x0-y.x0)[0];
      if(!a)continue;
      const id=words.filter(w=>/^(?:№|N|N°|поз\.?)$/iu.test(w.text)&&w.x0<header.x0&&Math.abs(w.cy-header.cy)<header.h*2).sort((x,y)=>y.x0-x.x0)[0];
      const left=id?id.x0-header.h*.5:header.x0-header.h*2,right=(()=>{const next=words.filter(w=>/^об[ъь]?[её]м/iu.test(w.text)&&w.x0>a.x1&&Math.abs(w.cy-a.cy)<a.h*2).sort((x,y)=>x.x0-y.x0)[0];return next?(a.x1+next.x0)/2:a.x1+a.h*2})();
      const areaLeft=Math.max((header.x0+a.x0)/2,a.x0-a.h*2);
      const numeric=words.filter(w=>!w.vertical&&w.cy>Math.max(header.cy,a.cy)+header.h*.5&&w.x0>=areaLeft&&w.x0<right&&/^[\d\s.,м²]+$/iu.test(w.text));
      const cells=rows(numeric).map(line=>{
        const text=line.items.map(w=>w.text).join('').replace(/\s|м[²2]?/giu,'');
        return /^\d+(?:[.,]\d{1,2})?$/.test(text)?{...line,value:number(text),y1:Math.max(...line.items.map(w=>w.y1))}:null;
      }).filter(c=>c&&c.value>0&&c.value<100000);
      const entries=[];let total=null,lastY=header.cy,bottom=header.y1,unread=0;
      for(let i=0;i<cells.length;i++){
        const cell=cells[i];if(cell.cy-lastY>Math.max(45,header.h*5)&&entries.length)break;
        const above=i?(cells[i-1].cy+cell.cy)/2:Math.max(header.y1,a.y1),below=Math.min(cells[i+1]?(cell.cy+cells[i+1].cy)/2:Infinity,cell.cy+header.h*2);
        const same=words.filter(w=>!w.vertical&&w.cy>above&&w.cy<below&&w.x0>=left&&w.x0<areaLeft);
        const index=id?same.filter(w=>Math.abs(w.cx-id.cx)<header.h*1.5&&/^\d{1,3}(?:[./:\\-]\d{1,3})?$/.test(w.text)).sort((x,y)=>Math.abs(x.cy-cell.cy)-Math.abs(y.cy-cell.cy))[0]:null;
        const name=clean(same.filter(w=>w!==index&&w.x0>(id?id.x1:left)&&!/^\d+$/.test(w.text)).sort((x,y)=>Math.abs(x.cy-y.cy)<header.h*.5?x.x0-y.x0:x.cy-y.cy).map(w=>w.text).join(' '));
        if(/^(итого|всего|общая\s+площадь|сумма)/iu.test(name)){if(entries.length){total=cell.value;bottom=cell.y1;break;}continue;}
        if(!name||!/[а-яёa-z]/iu.test(name)){
          const currentSum=entries.reduce((sum,r)=>sum+number(r.area),0);
          if(entries.length&&Math.abs(cell.value-currentSum)<.021&&cell.cy-lastY<Math.max(40,header.h*4)){total=cell.value;bottom=cell.y1;break;}
          unread++;continue;
        }
        if(/наименование|условные|стадия|экспликац/iu.test(name))break;
        const rawIndex=index?.text||null,parts=rawIndex?.split(/[./:\\-]/);
        entries.push({name,area:area(cell.value),index:parts?Number(parts.at(-1)):null,rawIndex});lastY=cell.cy;bottom=cell.y1;
      }
      if(!entries.length)continue;
      const rawSum=Math.round(entries.reduce((s,r)=>s+number(r.area),0)*100)/100;
      const labels=[...(page.phrases||[]),...words].filter(w=>/экспликац/iu.test(w.text)&&w.cy<header.cy&&header.cy-w.cy<page.height*.12&&w.cx>left-header.h*4&&w.cx<right+header.h*4).sort((x,y)=>y.cy-x.cy);
      const label=labels[0]?.text||'',sequential=entries.every((r,i)=>r.index!==null&&r.index===entries[0].index+i),prefixes=entries.map(r=>r.rawIndex?.match(/^([1-3])[./:\\-]/)?.[1]||(/^([1-3])\d{2}$/.exec(r.rawIndex||'')?.[1]));
      const floorHint=prefixes.every(x=>x&&x===prefixes[0])?'floor'+prefixes[0]:null;
      const ids=entries.map(r=>r.rawIndex).filter(Boolean),uniqueIds=new Set(ids).size===ids.length;
      // Room numbers are identifiers, not an arithmetic sequence. Printed totals
      // validate non-contiguous numbering; a genuine mismatch still blocks saving.
      const verified=!unread&&(total!==null?Math.abs(total-rawSum)<.021:(!id||sequential&&(entries[0].index===1||!!floorHint)));
      const excludedRows=entries.filter(r=>/^(?:дом|жилой\s+дом|здание|участок|территория|площадь\s+(?:участка|застройки))$/iu.test(r.name));
      const rooms=entries.filter(r=>!excludedRows.includes(r)),sum=Math.round(rooms.reduce((v,r)=>v+number(r.area),0)*100)/100;
      result.push({excludedRows,ambiguousRoomIds:!uniqueIds,rawTotal:total,rows:rooms.map(({name,area})=>({name,area})),roomIds:rooms.map(r=>r.rawIndex),total:excludedRows.length?sum:total??sum,sum,verified,hasTotal:total!==null&&!excludedRows.length,left,right,top:header.y0,bottom,cx:(left+right)/2,nameX:header.x0,label,floor:floorIn(label),floorHint,page:page.page,unread});
    }
    return result;
  }
  const summaryTable=t=>/общая|общий|генерал|генплан|строений|участк|(?:^|\s)гп(?:\s|\(|$)/iu.test(t.label)||(!t.rows?.length&&!!t.excludedRows?.length);
  const planPattern=/^(?:план(?:\s+помещений)?\s+(?:подвал|цокол)|обмерный\s+план|обмерный\s+[1-3]\s*[-–]?\s*этаж|план\s+обмерный|планировочн.{0,12}решен|план.{0,25}(?:этаж|мебел|помещ)|привязк[аи]\s+мебел|марк[еи]р[оа]вочн.{0,8}план|кладочн.{0,15}(?:план|[1-3]\s*[-–]?\s*этаж))/iu;
  function planInfos(page,declared){
    const headings=[...(page.phrases||[]),...page.items].filter(w=>planPattern.test(w.text)||/^(?:[−-]\s*1\s*[-–]?\s*(?:й|ый|го)?\s*этаж|подвальн[а-яё]*\s+этаж|[1-3]\s*[-–]?\s*(?:й|ый|ой)?\s*этаж|(?:перв|втор|трет)[а-яё]*\s+этаж|цокольный\s+этаж)(?:\s*\(\d+\))?$/iu.test(w.text.trim()));
    if(/содержание|ведомость\s+рабочих\s+чертеж/iu.test(page.text)&&headings.length>3)return [];
    const result=[],floorTables=(page.tables||tables(page)).filter(t=>t.floor&&!summaryTable(t));
    if(/пояснительная\s+записка|общие\s+данные/iu.test(page.text)&&!headings.some(h=>planPattern.test(h.text)&&floorIn(h.text)))return [];
    for(const h of headings){
      const floor=floorIn(h.text)||(new Set(floorTables.map(t=>t.floor)).size===1?floorTables[0].floor:null)||(declared===1?'floor1':null);
      if(!planPattern.test(h.text)&&/план\s+кровли|разрез|стропильн|перекрыти/iu.test(page.text)&&!floorTables.some(t=>t.floor===floor))continue;
      if(!floor)continue;
      const score=/планировочн/iu.test(h.text)?100:/мебел/iu.test(h.text)?90:/марк[еи]р/iu.test(h.text)?75:40;
      const existing=result.find(x=>x.floor===floor);
      const entry={floor,score,heading:h.text,page:page.page,cx:h.cx,cy:h.cy,h:h.h};
      if(!existing)result.push(entry);
      else if(score>existing.score||score===existing.score&&h.h>existing.h)Object.assign(existing,entry);
    }
    for(const t of floorTables.filter(t=>t.verified&&!result.some(p=>p.floor===t.floor)))result.push({floor:t.floor,score:15,inferredFromTable:true,heading:t.label,page:page.page,cx:t.cx,cy:t.top,h:10});
    return result;
  }
  function associateTables(pages,plans,declared){
    const all=pages.flatMap(p=>p.tables),distance=(table,plan,page)=>Math.abs(table.cx-plan.cx)/page.width+Math.abs(table.top-plan.cy)/page.height*.25;
    for(const page of pages){
      const local=plans.filter(p=>p.page===page.page),floors=[...new Set(local.map(p=>p.floor))],unknown=page.tables.filter(t=>!t.floor&&!summaryTable(t));
      const tableHeadings=[...new Set(page.phrases.filter(w=>/^экспликац/iu.test(w.text)).map(w=>floorIn(w.text)).filter(Boolean))];
      for(const table of unknown){
        if(tableHeadings.length===1&&unknown.length===1){table.floor=tableHeadings[0];table.association='explicit_page_heading';continue;}
        if(floors.length===1&&unknown.length===1){table.floor=floors[0];table.association='same_plan';continue;}
        if(floors.length>1){
          const ranked=local.map(plan=>({plan,score:distance(table,plan,page)})).sort((a,b)=>a.score-b.score);
          if(ranked[1].score-ranked[0].score>.12){table.floor=ranked[0].plan.floor;table.association='spatial_plan';continue;}
        }
        if(table.floorHint&&Number(table.floorHint.slice(5))<=declared){table.floor=table.floorHint;table.association='room_numbers';continue;}
        if(declared===1&&!floors.length){table.floor='floor1';table.association='single_floor';}
      }
    }
    // A standalone table may follow its drawing. Equal-distance contradictory
    // neighbours remain ambiguous rather than borrowing an arbitrary floor.
    for(const table of all.filter(t=>!t.floor&&!summaryTable(t))){
      const nearby=plans.filter(p=>Math.abs(p.page-table.page)===1),floors=[...new Set(nearby.map(p=>p.floor))];
      if(floors.length===1&&pages.find(p=>p.page===table.page)?.tables.filter(t=>!t.floor).length===1){table.floor=floors[0];table.association='adjacent_plan';}
    }
    // Exact copies inherit a level only when neighbouring plans do not conflict.
    for(const table of all.filter(t=>!t.floor&&!summaryTable(t))){
      const nearby=[...new Set(plans.filter(p=>Math.abs(p.page-table.page)<=1).map(p=>p.floor))];
      const matches=[...new Set(all.filter(t=>t!==table&&t.floor&&signature(t)===signature(table)).map(t=>t.floor))];
      if(matches.length===1&&nearby.length<=1&&(!nearby.length||nearby[0]===matches[0])){table.floor=matches[0];table.association='matching_table';}
    }
  }
  const signature=t=>t.rows.map(r=>clean(r.name).toLowerCase()+':'+r.area).join('|');
  // Catalogue composition counts printed sheets. A range or a repeated index
  // is a set of sheet identifiers, never a count of words or drawing views.
  const contentsHeading=/^(?:(?:продолжение|окончание)\s+)?(?:ведомость\s+(?:рабочих\s+чертежей|графических\s+(?:листов|материалов)|чертежей|листов(?:\s+проекта)?)|состав\s+(?:альбома|проекта|комплекта)|содержание(?:\s+(?:альбома|проекта|комплекта))?|оглавление|индекс\s+лист[а-яё]*)(?:\s|$|[.:(-])/iu;
  const sheetId='(?:(?:[А-ЯЁA-Z]{1,5})[- .]?)?\\d{1,3}(?:[.]\\d{1,3}){0,4}';
  const sheetSpan=sheetId+'(?:\\s*[-–—…]\\s*'+sheetId+')?';
  const singleSheet=new RegExp('^'+sheetId+'$','iu');
  const sheetList=sheetSpan+'(?:\\s*[,;]\\s*'+sheetSpan+')*';
  const indexFirst=new RegExp('^(?:лист(?:ы)?\\.?\\s+)?('+sheetList+')(?:[.)]?(?:\\s+|\\s*[|]\\s*)|[.]{2,})[.·\\s]*(.+)$','iu');
  const indexLast=new RegExp('^(.+?)(?:[.·…]{2,}\\s*|\\s+(?:[|]\\s*)?)('+sheetList+')$','iu');
  function sheetIds(text){
    const ids=[];
    for(const part of text.split(/[,;]/)){
      const match=part.trim().match(/^(?:([а-яёa-z]{1,5})[- .]?)?(\d{1,3}(?:\.\d{1,3}){0,4})(?:\s*[-–—…]\s*(?:([а-яёa-z]{1,5})[- .]?)?(\d{1,3}(?:\.\d{1,3}){0,4}))?$/iu);
      if(!match)return [];
      const [,prefix='',start,endPrefix,end]=match;
      if(!end){ids.push(prefix.toUpperCase()+start.split('.').map(n=>String(Number(n))).join('.'));continue;}
      if((endPrefix&&endPrefix.toUpperCase()!==prefix.toUpperCase())||start.includes('.')||end.includes('.')||Number(end)<Number(start))return [];
      for(let i=Number(start);i<=Number(end);i++)ids.push(prefix.toUpperCase()+i);
    }
    return ids;
  }
  const albumGroups=[
    [/^(?:3\s*[dд][- ]*(?:вид\s+)?(?:план|разрез)|(?:планировка|план)\s+(?:в\s+)?3\s*[dд])/iu,'3D-планы'],
    [/^(?:визуализац|перспектив|экстерьер|аксонометр|(?:3\s*[dд]|тр[её]хмерн[а-яё]*)[- ]*(?:вид|фасад|визуализац|изображен|модел|акс[ои]нометр)|(?:об[шщ]ий|видовой)\s+вид|вид\s+(?:дома|здания|с\s+(?:север|юг|юж|вост|запад)|в\s+перспективе)|(?:[а-яё-]+\s+)?фасад[^;]{0,80}(?:визуализац|перспектив|3\s*[dд]))/iu,'Визуализации'],
    [/^(?:(?:с[ае]верн|южн|западн|восточн|главн|дворов|боков|уличн|торцев|передн|задн)[а-яё-]*\s+)?фасад/iu,'Фасады'],
    [/^(?:архитектурн[а-яё]*\s+|поперечн[а-яё]*\s+|продольн[а-яё]*\s+)?разрез/iu,'Разрезы'],
    [/^(?:обмерн[а-яё]*\s+(?:план|[1-9]([ -]*(?:й|ый|го))?\s*этаж)|план\s+обмер)/iu,'Обмерные планы'],
    [/^(?:меблировк|(?:расстановк[а-яё]*|привязка)\s+мебел|план\s+[^;]{0,55}мебел)/iu,'Планы мебели'],
    [/^(?:марки?еровочн[а-яё]*\s+план|маркировочн[а-яё]*\s+план|план\s+марки?ров)/iu,'Маркировочные планы'],
    [/^(?:кладочн[а-яё]*\s+план|план\s+клад)/iu,'Кладочные планы'],
    [/^(?:план\s+(?:плоской\s+|скатной\s+)?(?:кровл[ия]|крыши)|(?:кровля|крыша)(?:\s*\(|$))/iu,'Планы кровли'],
    [/^(?:генплан|генеральный\s+план|схема\s+генерального\s+плана)/iu,'Генеральные планы'],
    [/^(?:план\s+(?:фундамент|расположения\s+фундамент)|фундамент(?:ы|а)?(?:\s+(?:с|без|разбивочн)|$)|схема\s+фундамента)/iu,'Планы фундаментов'],
    [/^(?:разбивочн[а-яё]*\s+план|план\s+разбивки)/iu,'Разбивочные планы'],
    [/^план\s+зонирования/iu,'Планы зонирования'],
    [/^(?:монтажн[а-яё]*\s+план|план\s+монтажа)/iu,'Монтажные планы'],
    [/^(?:демонтажн[а-яё]*\s+план|план\s+демонтажа)/iu,'Демонтажные планы'],
    [/^план\s+(?:напольных\s+покрытий|полов)/iu,'Планы полов'],
    [/^план\s+потолк/iu,'Планы потолков'],
    [/^план\s+(?:расположения\s+)?(?:светильник|освещени)/iu,'Планы освещения'],
    [/^план\s+(?:расположения\s+)?(?:розеток|электрооборудован)/iu,'Планы электрики'],
    [/^план\s+(?:перекрыти|раскладки\s+плит\s+перекрытия)/iu,'Планы перекрытий'],
    [/^(?:стропильн[а-яё]*\s+план|план\s+стропил)/iu,'Стропильные планы'],
    [/^(?:планировк|планировочн[а-яё]*\s+решени|планы?\s+(?:на\s+отм|[\dIVХ-]+|перв|втор|трет|помещен|этаж|мансард|цокол|подвал)|поэтажн[а-яё]*\s+план)/iu,'Поэтажные планы'],
  ];
  function albumName(text,allowOther){
    const title=clean(text).replace(/([а-яё])\/\s+(?=[а-яё])/giu,'$1/').replace(/[.·… ]+$/gu,'').replace(/\s+М\s*[1:]\s*[:\d]+\s*$/iu,'').trim();
    if(/^3\s*[dд]$/iu.test(title))return 'Визуализации';
    if(!/[а-яёa-z]{2}/iu.test(title)||title.length>150||/^(?:примечани|наименование|обозначение|лист(?:ов|ы)?$|стади[яи]|изм\.|подп\.|GSPublisher|формат\s+[АA]\d|смотри|см\.)/iu.test(title))return null;
    if(!allowOther&&/(?:\sсм\.|смотри|выполн(?:ить|ен)|следует|предусмотр|применить|рекомендуется)/iu.test(title))return null;
    if(contentsHeading.test(title))return 'Ведомость чертежей';
    for(const [pattern,name] of albumGroups)if(pattern.test(title))return name;
    if(!allowOther&&!/^(?:спецификаци[яи]|ведомость|экспликация|пояснительная записка|общие данные|схема|план|узлы|детали|титульный лист)(?:\s|$)/iu.test(title))return null;
    // These are named rows from the index, or independently identified sheet titles.
    return title.charAt(0).toLocaleUpperCase('ru')+title.slice(1);
  }
  function indexRows(page,previous){
    const lines=page.lines||[];
    const heading=lines.find(line=>line.cy<page.height*.65&&contentsHeading.test(line.text));
    const header=lines.find(line=>/(?:^|\s)(?:наименование|название|имя макета)(?:\s|$)/iu.test(line.text)&&
      (/(?:^|\s)(?:лист(?:а|ы|ов)?|страниц[а-яё]*|ID макета)(?:\s|$)/iu.test(line.text)||heading&&/№/u.test(line.text))&&
      !/площадь|стадия|подпись/iu.test(line.text));
    if(!heading&&!header&&!previous)return null;
    let grid=previous?.grid;
    if(header){
      const cells=[...header.items,...(page.phrases||[]).filter(p=>Math.abs(p.cy-header.cy)<header.h*.5)];
      const index=cells.find(w=>/^(?:лист(?:а|ы)?|№ листа|страница|ID(?: макета)?|№)$/iu.test(w.text));
      const name=cells.find(w=>/^(?:наименование|название|имя)(?:\s|$)/iu.test(w.text));
      const note=cells.find(w=>/^(?:примечание|опубликован|замечание)/iu.test(w.text));
      if(index&&name&&index!==name){
        const first=index.cx<name.cx;
        grid={x:index.cx,tolerance:Math.max(12,Math.min(header.h*2.8,Math.abs(index.cx-name.cx)*.44)),first,
          left:first?index.x0-header.h*3:Math.min(0,name.x0-header.h*3),right:note?.x0??(first?page.width:index.x1+header.h*3)};
      }
    }
    const entries=[],start=header?.cy??heading?.cy??-Infinity;
    const words=(page.items||[]).filter(w=>!w.vertical&&w.cy>start&&(!grid||w.cx>=grid.left&&w.cx<grid.right));
    // Rebuild just the schedule's lines: adjacent general notes often sit on
    // different baselines and must not determine what belongs in a sheet row.
    const body=grid?rows(words):lines.filter(l=>l.cy>start);
    for(const line of body){
      if(/изм\..*лист.*(?:док|подп)|стадия\s+лист\s+листов|наименование.*площадь/iu.test(line.text))break;
      const row=[];
      for(const w of line.items){
        const last=row.at(-1);
        if(last&&last.text===w.text&&Math.abs(w.x0-last.x0)<1&&Math.abs(w.cy-last.cy)<line.h*.45)continue;
        if(grid&&last&&Math.abs(last.cx-grid.x)<grid.tolerance&&/^\d+$/u.test(last.text)&&/^\d+$/u.test(w.text)&&
          w.x0>=last.x1-1&&w.x0-last.x1<line.h*.24){
          row[row.length-1]={...last,text:last.text+w.text,x1:w.x1,cx:(last.x0+w.x1)/2};
        }else row.push(w);
      }
      if(!row.length)continue;
      const text=clean(row.map(w=>w.text).join(' '));
      const left=text.match(indexFirst),right=text.match(indexLast);
      const atEnd=right&&(grid?!grid.first:/[.·…]{2,}\s*\d/iu.test(text)||!left);
      const ref=atEnd?right[2]:left?.[1];
      const title=(atEnd?right[1]:left?.[2])?.replace(/^\d{1,3}[.)]\s*(?=[а-яёa-z])/iu,'');
      if(!ref||!title){
        const prior=entries.at(-1);
        if(prior&&/^[а-яё]/u.test(text)&&line.cy-prior.cy<line.h*1.8&&Math.abs(row[0].x0-prior.titleX)<line.h*2){
          const extended=clean(prior.title+' '+text),name=albumName(extended,true);
          if(name){prior.title=extended;prior.name=name;prior.cy=line.cy;}
        }
        continue;
      }
      const idWord=atEnd?row.at(-1):row[0];
      if(grid&&(grid.x<idWord.x0-grid.tolerance||grid.x>idWord.x1+grid.tolerance))continue;
      const name=albumName(title,true),ids=sheetIds(ref);
      if(name&&ids.length){
        const titleWord=atEnd?row[0]:row.find(w=>title.startsWith(w.text));
        entries.push({ids,name,x:idWord.cx,title,titleX:titleWord?.x0,cy:line.cy});
      }
    }
    if(!entries.length)return heading||header?{entries:[],grid,lane:null}:null;
    const lane=entries[0].x;
    if(!header&&!heading){
      if(previous.lane==null||entries.some(row=>Math.abs(row.x-previous.lane)>Math.max(18,page.width*.04))||
         !entries.some(row=>albumName(row.title,false)))return null;
      const last=previous.entries.at(-1)?.ids.at(-1),first=entries[0].ids[0];
      const follows=last&&/^\d+$/u.test(last)&&Number(first)===Number(last)+1;
      const repeated=previous.entries.some(row=>row.name===entries[0].name&&row.ids.includes(first));
      if(!follows&&!repeated)return null;
    }
    return {entries,grid,lane};
  }
  function sheetCaption(page){
    const phrases=page.phrases||[],words=page.items||[];
    // The change log also has a «Лист» column. Only the sheet-number block
    // labelled «Лист / Листов» identifies an actual sheet.
    const totals=words.filter(w=>/^листов$/iu.test(w.text)&&w.cx>page.width*.55&&w.cy>page.height*.6);
    const header=words.filter(w=>/^лист$/iu.test(w.text)&&totals.some(t=>t.cx>w.cx&&t.cx-w.cx<page.width*.16&&Math.abs(t.cy-w.cy)<w.h))
      .sort((a,b)=>b.cx-a.cx)[0];
    const stampNumber=header&&words.filter(w=>w.cy>header.cy&&w.cy<header.cy+header.h*5&&
      Math.abs(w.cx-header.cx)<header.h*1.8&&singleSheet.test(w.text)).sort((a,b)=>a.cy-b.cy)[0];
    const inStamp=w=>header&&w.cy>header.cy&&w.cx>page.width*.48&&w.cx<header.cx;
    const candidates=phrases.filter(w=>inStamp(w)||w.cy<page.height*.32)
      .map(w=>({...w,name:albumName(w.text,false)})).filter(w=>w.name);
    candidates.sort((a,b)=>Number(!!inStamp(b))-Number(!!inStamp(a))||b.h-a.h||a.cy-b.cy);
    if(!candidates.length)return null;
    const best=candidates[0];
    let title=best.text,lastY=best.cy;
    for(const part of phrases.filter(p=>inStamp(best)&&inStamp(p)&&p.cy>best.cy).sort((a,b)=>a.cy-b.cy)){
      if(part.cy-lastY>best.h*1.8)break;
      if(Math.abs(part.cx-best.cx)<best.h*2&&Math.abs(part.h-best.h)<best.h*.2&&/^[а-яё]/u.test(part.text)){
        title+=' '+part.text;lastY=part.cy;
      }
    }
    return {name:albumName(title,false)||best.name,title,stamped:!!inStamp(best),id:stampNumber?sheetIds(stampNumber.text)[0]:null};
  }
  function indexFollowsPdfPages(pages,indexed,physical){
    if(indexed.size<=pages.length||pages.some((p,i)=>p.page!==i+1))return false;
    // Only a continuous, one-based inventory can use the PDF's last page
    // as its last sheet. Discipline IDs, independent numbering, and sets
    // starting after a cover cannot be trimmed by the number of PDF pages.
    for(let n=1;n<=indexed.size;n++)if(!indexed.has(String(n)))return false;
    const stamps=physical.filter(s=>s.stamped&&s.id);
    if(stamps.length<3||new Set(stamps.map(s=>s.name)).size<2)return false;
    if(stamps.some(s=>s.id!==String(s.page)||indexed.get(s.id)?.name!==s.name))return false;
    const last=stamps.at(-1).page,tail=pages.slice(last);
    if(!tail.length)return true;
    // A picture-only appendix can follow the last readable stamp. Require a
    // distinct, uniform landscape layout and a matching indexed run of views.
    // A scan of another drawing type is insufficient evidence for this bound.
    const photo=tail[0],prior=pages[last-1];
    const sameSize=(a,b)=>Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1;
    if(photo.width<=photo.height||sameSize(photo,prior)&&!tail.every(p=>p.photoHint))return false;
    return tail.every(p=>sameSize(p,photo)&&indexed.get(String(p.page))?.name==='Визуализации'&&
      (p.photoHint||!(p.items||[]).some(w=>!/^GSPublisherVersion\b/iu.test(w.text))));
  }
  function albumContents(pages){
    const indexed=new Map(),physical=[],seenSheets=new Set(),groups=new Map();
    function add(name){
      const key=name.toLocaleLowerCase('ru'),item=groups.get(key);
      if(item)item.count++;else groups.set(key,{name,count:1});
    }
    let previous=null,sawIndex=false;
    for(const page of pages){
      previous=indexRows(page,previous);
      if(previous){
        sawIndex=true;
        for(const row of previous.entries)for(const id of row.ids)if(!indexed.has(id))indexed.set(id,row);
        continue;
      }
      const sheet=sheetCaption(page);
      if(sheet)physical.push({...sheet,page:page.page});
    }
    const distinct=physical.filter(sheet=>{
      if(!sheet.id)return true;
      if(seenSheets.has(sheet.id))return false;
      seenSheets.add(sheet.id);return true;
    });
    if(!sawIndex){for(const sheet of distinct)add(sheet.name);return [...groups.values()];}
    const printed=new Map();
    for(const sheet of distinct){
      if(!sheet.stamped||!sheet.id)continue;
      const entry=indexed.get(sheet.id);
      if(entry&&/[.…]{2,}$/u.test(entry.title)&&sheet.title.toLocaleLowerCase('ru').startsWith(entry.name.toLocaleLowerCase('ru'))){
        indexed.set(sheet.id,{name:sheet.name,title:sheet.title});
      }
      const key=sheet.name.toLocaleLowerCase('ru');
      printed.set(key,(printed.get(key)||0)+1);
    }
    const bounded=indexFollowsPdfPages(pages,indexed,physical);
    for(const [id,row] of indexed)if(!bounded||Number(id)<=pages.length)add(row.name);
    // Some exports retain an old index after sheets are inserted. Only a
    // labelled and numbered sheet can increase an existing category's count.
    // Count the two independent inventories once, and never lose image-only sheets.
    for(const [key,group] of groups)group.count=Math.max(group.count,printed.get(key)||0);
    return [...groups.values()];
  }
  function analyze(pages){
    const warnings=[],blocking=[],sources={},data={tags:[],album_contents:albumContents(pages)},levels={},plans=[];
    const strong=[],weak=[],counts=[];
    for(const p of pages){
      for(const line of p.lines){
        for(const m of line.text.replace(/(\d)\s*([/._-])\s*(?=\d)/gu,'$1$2').matchAll(/№\s*([\p{L}\d][\p{L}\d._\/-]{0,39})/gu)){
          const val=m[1].replace(/-(?:АР|ЭП|РП|КР|ВК|ОВ|ЭОМ)$/iu,'').replace(/[.,;]+$/,'');if(/[/_-]$/.test(val))continue;if(!/\d/.test(val)||/док/iu.test(val))continue;
          if(/проект\s*(?:АР|ЭП|РП|КР)?\s*№/iu.test(line.text))strong.push({value:val,page:p.page});
          else if(val.replace(/\D/g,'').length>=3)weak.push({value:val,page:p.page});
        }
      }
      const n=p.text.match(/(?:([1-9])\s*(?:[-–]?\s*[хй])?|(?:^|[^а-яё])(одно|двух|тр[её]х))\s*[-–]?\s*этажн/iu);
      if(n)counts.push({value:n[1]?Number(n[1]):{одно:1,двух:2,трех:3,трёх:3}[n[2].toLowerCase()],page:p.page});
      p.tables=tables(p);
    }
    function vote(candidates,field){
      const grouped=new Map();for(const c of candidates){const v=grouped.get(c.value)||{...c,count:0};v.pages??=new Set();v.pages.add(c.page);v.count=v.pages.size;grouped.set(c.value,v);}
      const ranked=[...grouped.values()].sort((a,b)=>b.count-a.count);
      if(!ranked.length)return null;
      if(ranked.length>1&&!(field==='project_number'&&ranked[0].count>=3&&ranked[0].count-ranked[1].count>=2&&ranked[0].count/ranked.reduce((sum,v)=>sum+v.count,0)>=.75)){blocking.push((field==='floors'?'Этажность':'Номер проекта')+': в альбоме разные значения');return null;}
      if(ranked.length>1)warnings.push('Номер проекта выбран по большинству листов; отдельные подписи отличаются');sources[field]={page:ranked[0].page};return ranked[0].value;
    }
    data.project_number=vote(strong.length?strong:weak,'project_number');
    let declared=vote(counts,'floors');
    for(const p of pages)for(const info of planInfos(p,declared))plans.push({...info,source:p});
    const explicit=plans.map(p=>p.floor).filter(Boolean);
    if(!declared){const nums=explicit.filter(f=>/^floor/.test(f)).map(f=>Number(f.slice(5)));if(nums.length)declared=Math.max(...nums);}
    associateTables(pages,plans,declared);
    const scheduleKey=t=>JSON.stringify(t.rows.map(r=>[clean(r.name).toLowerCase(),number(r.area)]));
    const verified=pages.flatMap(p=>p.tables).filter(t=>t.verified&&!summaryTable(t));
    for(const t of verified.filter(t=>!t.floor)){
      const matches=[...new Set(verified.filter(q=>q!==t&&q.floor&&scheduleKey(q)===scheduleKey(t)).map(q=>q.floor))];
      if(matches.length===1){t.floor=matches[0];t.association='matching_schedule';}
    }
    const missingLevels=Array.from({length:Math.min(declared||0,3)},(_,i)=>'floor'+(i+1)).filter(k=>!verified.some(t=>t.floor===k)),unassigned=verified.filter(t=>!t.floor&&pages[t.page-1].phrases.some(w=>planPattern.test(w.text))&&!/баня|гостевой\s+дом|хозблок/iu.test(pages[t.page-1].text));
    if(missingLevels.length===1&&new Set(unassigned.map(scheduleKey)).size===1)for(const t of unassigned){t.floor=missingLevels[0];t.association='unique_missing_level_schedule';}
    for(const p of pages)for(const info of planInfos(p,declared)){const existing=plans.find(v=>v.page===info.page&&v.floor===info.floor);if(!existing)plans.push({...info,source:p});else if(info.score>existing.score)Object.assign(existing,info);}

    const mansard=pages.some(p=>/мансард/iu.test(p.text)),occupied=[...pages.flatMap(p=>p.tables).filter(t=>t.verified&&/^floor/.test(t.floor||'')&&!summaryTable(t)).map(t=>Number(t.floor.slice(5))),...explicit.filter(f=>/^floor/.test(f)).map(f=>Number(f.slice(5)))];
    if(mansard&&occupied.length&&Math.max(...occupied)>declared){declared=Math.max(...occupied);warnings.push('Этажность уточнена по планам и экспликациям мансарды');}
    if(mansard)data.tags.push('Мансарда');
    data.floors=declared;
    if(declared>3)blocking.push('В альбоме больше трёх надземных этажей');
    if(explicit.some(f=>/^floor/.test(f)&&Number(f.slice(5))>declared))blocking.push('Этажность в описании не совпадает с планами');
    for(const key of ['floor1','floor2','floor3','basement']){
      const candidates=plans.filter(p=>p.floor===key).sort((a,b)=>b.score-a.score);
      const assigned=pages.flatMap(p=>p.tables).filter(t=>t.floor===key&&!summaryTable(t));
      const rankTable=t=>(t.verified?1000:0)+(t.hasTotal?20:0)+(/экспликац/iu.test(t.label)?10:0)+t.rows.length*.01;
      let chosen=candidates.find(p=>p.source.tables.some(t=>t.floor===key))||candidates[0];
      let table=assigned.slice().sort((a,b)=>rankTable(b)-rankTable(a)+(b.page===chosen?.page?30:0)-(a.page===chosen?.page?30:0))[0];
      if(chosen||table)levels[key]={planCandidates:candidates.map(p=>({page:p.page,heading:p.heading,score:p.score})),plan:chosen?{page:chosen.page,table,heading:chosen.heading}:null,table};
    }
    if(levels.basement)data.tags.push('Цокольный этаж');
    const activeKeys=[...(levels.basement?['basement']:[]),...Array.from({length:Math.min(declared||0,3)},(_,i)=>'floor'+(i+1))];
    let total=0,complete=!!activeKeys.length;
    for(const key of activeKeys){
      const l=levels[key];
      const label=key==='basement'?'цоколь':key.slice(5)+'-й этаж';
      if(!l?.table){complete=false;blocking.push('Не найдена экспликация: '+label);continue;}
      if(l.table.excludedRows?.length)warnings.push('Из площади '+label+' исключены отдельные строки: '+l.table.excludedRows.map(r=>r.name).join(', '));
      if(l.table.ambiguousRoomIds)warnings.push('В экспликации '+label+' повторяются номера помещений');
      if(l.table.association==='adjacent_plan')warnings.push('Экспликация '+label+' сопоставлена с соседним планом');
      if(!l.table.verified){complete=false;blocking.push('Не сходится экспликация: '+label+' (комнаты '+area(l.table.sum)+' м²'+(l.table.hasTotal?', итог '+area(l.table.total)+' м²':'')+')');}
      if(!l.plan)blocking.push('Не найден план: '+label);
      total+=l.table.total;sources[key]={page:l.table.page,planPage:l.plan?.page,area:'table',association:l.table.association||'explicit'};
    }
    // Catalogue area is the sum of distinct confirmed floor schedules. The printed total is only a cross-check.
    let explicitArea=null;const areaCandidates=[];
    for(const p of pages)for(const l of p.lines){const m=l.text.match(/(?:общая\s+площадь\s+(?:дома|здания)|площадь\s+дома)\s*[:=—-]?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:м[²2])?/iu);if(m&&number(m[1])>0)areaCandidates.push({value:number(m[1]),page:p.page});}
    if(areaCandidates.length){
      explicitArea=areaCandidates[0].value;sources.total_area={page:areaCandidates[0].page,area:'explicit'};
      if(areaCandidates.some(a=>Math.abs(a.value-explicitArea)>.01))warnings.push('Общая площадь: напечатанные значения различаются; используется сумма этажей');
    }
    if(complete){data.total_area=area(total);sources.total_area={pages:activeKeys.map(k=>levels[k].table.page),area:'sum_of_floor_tables'};if(explicitArea&&Math.abs(explicitArea-total)>.05)warnings.push('Общая площадь рассчитана как сумма этажей; напечатанное значение отличается');}
    else if(explicitArea)warnings.push('Общая площадь будет рассчитана после распознавания всех этажей');
    const rooms=activeKeys.flatMap(k=>levels[k]?.table?.rows||[]);
    if(!explicitArea&&complete&&rooms.some(r=>/террас|навес|балкон|лоджи/iu.test(r.name)))warnings.push('Общая площадь взята из экспликаций, включая открытые помещения');
    if(complete){
      data.beds=rooms.filter(r=>/спальн|^м?\s*сп(?:\s|[-–—.]|\d|$)|детск/iu.test(r.name)).length;
      data.baths=rooms.filter(r=>/^(?:м?с\s*[\/.]?\s*у)(?:\s|[-–.]|\d|$)|сануз|ванн|душев|туалет/iu.test(r.name)).length;
    }
    const text=pages.map(p=>p.text).join('\n');
    if(/газ[оа]б{1,2}л{1,2}ок/iu.test(text))data.tags.push('Газоблок');
    if(/фундамент[;:\s\d.)-]{0,30}ленточн|ленточн[а-яё\s]{0,20}фундамент/iu.test(text))data.tags.push('Ленточный фундамент');
    if(/фальц/iu.test(text))data.tags.push('Фальцевая кровля');
    if(/плоск[а-яё]{0,3}\s+(?:кровл|крыш)/iu.test(text))data.tags.push('Плоская кровля');
    if(/классическ[а-яё]*\s+стил/iu.test(text))data.tags.push('Классический');
    else if(/современн[а-яё]*\s+стил/iu.test(text))data.tags.push('Современный');
    if(rooms.some(r=>/террас/iu.test(r.name)))data.tags.push('Терраса');
    data.title=declared?({1:'Одноэтажный дом',2:'Двухэтажный дом',3:'Трёхэтажный дом'}[declared]||'Жилой дом'):'Жилой дом';
    // Explicit building dimensions are safe textual evidence. Numeric chains
    // require a geometric witness, checked later by the plan renderer.
    for(const p of pages){const m=p.text.match(/(?:габариты|размеры\s+(?:дома|здания))\s*[:—-]?\s*(\d+(?:[.,]\d+)?)\s*[xх×]\s*(\d+(?:[.,]\d+)?)/iu);if(m){data.footprint=m[1]+' × '+m[2];sources.footprint={page:p.page};break;}}
    if(!data.project_number&&!blocking.some(s=>s.startsWith('Номер проекта')))blocking.push('Не указан номер проекта в PDF — впишите его вручную');
    if(!declared)blocking.push('Не определена этажность');
    if(!data.total_area)blocking.push('Не найдена общая площадь');
    if(!data.footprint)warnings.push('Габариты не найдены');
    if(pages.some(p=>p.ocr))warnings.push('Часть данных распознана со скана');
    return {data,levels,sources,warnings,blocking:[...new Set(blocking)],pages:pages.length};
  }
  root.CatalogPdfCore=Object.freeze({folderNumber,repairText,pageFromItems,tables,analyze,albumContents,floorIn,area,number,planInfos});
  if(typeof module!=='undefined')module.exports=root.CatalogPdfCore;
})(typeof window!=='undefined'?window:globalThis);
