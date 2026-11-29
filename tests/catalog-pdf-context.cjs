const assert=require('node:assert/strict'),core=require('../catalog-pdf-core');
let passed=0;const eq=(a,b,label)=>{assert.deepEqual(a,b,label);passed++};
const w=(text,x,y)=>({text,x0:x,x1:x+text.length*6,y0:y,y1:y+10});
const page=(n,items)=>core.pageFromItems(items,1000,700,n);
const title=()=>page(1,[w('Проект №11525',20,20),w('Двухэтажный дом',20,50)]);
const plan=(floor,x=20)=>[w('План',x,30),w(String(floor)+'-го',x+32,30),w('этажа',x+65,30)];
function table({x=500,prefix='',caption='',values=[20,5]}={}){
 return [...(caption?[w(caption,x,70)]:[]),w('№',x,100),w('Наименование',x+30,100),w('Площадь',x+220,100),...values.flatMap((a,i)=>[w(prefix+(i+1),x,125+i*22),w(i?'С/У':'Спальня',x+30,125+i*22),w(a.toFixed(2),x+220,125+i*22)]),w('Итого',x+30,180),w(values.reduce((a,b)=>a+b,0).toFixed(2),x+220,180)];
}
const p1=()=>page(2,[...plan(1),...table({caption:'Экспликация 1-го этажа'})]);
let result=core.analyze([title(),p1(),page(3,[...plan(2),...table()])]);
eq([result.data.total_area,result.sources.floor2.association,result.blocking],['50,00','same_plan',[]],'Unlabelled second-floor table follows fragmented native plan heading');
result=core.analyze([title(),p1(),page(3,plan(2)),page(4,table())]);
eq([result.data.total_area,result.sources.floor2.association,result.blocking],['50,00','adjacent_plan',[]],'Standalone explication follows adjacent second-floor plan');
result=core.analyze([title(),page(2,[...plan(1),...table({x:20}),...plan(2,550),...table({x:550})])]);
eq([result.data.total_area,result.sources.floor1.association,result.sources.floor2.association],['50,00','spatial_plan','spatial_plan'],'Identical legitimate floors counted separately on shared sheet');
for(const prefix of ['2.','20']){
 result=core.analyze([title(),p1(),page(3,plan(2)),page(5,table({prefix}))]);
 eq([result.data.total_area,result.sources.floor2.association,result.blocking],['50,00','room_numbers',[]],'Room prefix '+prefix+' infers floor');
}
result=core.analyze([title(),p1(),page(3,[...plan(2),...table()]),page(4,[...plan(2),...table()])]);
eq(result.data.total_area,'50,00','Repeated plan and table do not double area');
result=core.analyze([title(),p1(),page(3,table({values:[40,10]})),page(4,plan(2))]);
eq(result.data.total_area,undefined,'Conflicting neighbouring floors leave unlabelled table ambiguous');
assert(result.blocking.some(s=>s.includes('2-й этаж')));passed++;
result=core.analyze([title(),p1(),page(3,[...plan(2),...table()]),page(4,[w('Общая площадь дома: 45,00 м²',20,20)])]);
eq(result.data.total_area,'50,00','Catalogue area sums floor schedules even when the printed house total differs');
eq(core.floorIn('План II этажа'),'floor2','Roman floor heading');

eq(core.floorIn('План 2-го этажа. Стены подвала'),'floor2','Basement note cannot override named second floor');
eq(core.floorIn('Кладочный план. Стены подвала'),null,'Basement wall legend cannot fabricate a level');
eq(core.floorIn('Экспликация подвала'),'basement','Explicit basement explication remains supported');
let skipped=table({caption:'Экспликация 1-го этажа'});skipped.find(w=>w.text==='2').text='7';
result=core.analyze([page(1,[w('Проект №11525',20,20),w('Одноэтажный дом',20,50)]),page(2,[...plan(1),...skipped])]);
eq(result.blocking,[],'Non-contiguous identifiers pass when printed total matches');
let broken=table({caption:'Экспликация 1-го этажа'});broken.find(w=>w.text==='25.00').text='30.00';
result=core.analyze([page(1,[w('Проект №11525',20,20),w('Одноэтажный дом',20,50)]),page(2,[...plan(1),...broken])]);
eq([result.data.total_area,result.data.beds],[undefined,undefined],'Mismatched table cannot fabricate validated totals or room counts');
let split=table({caption:'Экспликация 1-го этажа'});split=split.flatMap(item=>item.text==='20.00'?[w('20,',720,item.y0),w('00',740,item.y0)]:[item]);
result=core.analyze([page(1,[w('Проект №11525',20,20),w('Одноэтажный дом',20,50)]),page(2,[...plan(1),...split])]);
eq([result.data.total_area,result.blocking],['25,00',[]],'Split decimal PDF cells join before arithmetic validation');
console.log(JSON.stringify({passed,failed:[]}));
// Regression cases from heterogeneous Archicad albums (no private files).
eq(core.floorIn('План -1-й этаж'),'basement','Negative first level is basement');
eq(core.floorIn('План 2-этаж'),'floor2','Abbreviated hyphenated floor');
for(const prefix of ['2/','2\\']){
 const r=core.analyze([title(),p1(),page(3,plan(2)),page(5,table({prefix}))]);
 eq(r.sources.floor2.association,'room_numbers','Slash/backslash floor prefix');
}
let duplicate=table();duplicate.find(v=>v.text==='2').text='1';
let r=core.analyze([page(1,[w('Одноэтажный дом',20,20)]),page(2,[...plan(1),...duplicate])]);
eq([r.data.total_area,r.data.project_number,r.warnings.some(v=>v.includes('повторяются'))],['25,00',null,true],'Arithmetic total independent of duplicated identifiers; absent number stays manual');
let aggregate=table({values:[20,5,100,500]});aggregate=aggregate.filter(v=>v.y0!==180);aggregate.push(w('Итого',530,235),w('625.00',720,235));
aggregate.filter(v=>v.text==='С/У').forEach((v,i)=>{if(i===1)v.text='Дом';if(i===2)v.text='Участок';});
r=core.analyze([page(1,[w('Одноэтажный дом',20,20)]),page(2,[...plan(1),...aggregate])]);
eq([r.data.total_area,r.levels.floor1.table.verified,r.levels.floor1.table.rows.length],['25,00',true,2],'Site and building aggregate rows excluded after raw arithmetic validation');
let bedrooms=table();bedrooms.find(v=>v.text==='Спальня').text='СП-1';
r=core.analyze([page(1,[w('Одноэтажный дом',20,20)]),page(2,[...plan(1),...bedrooms])]);eq(r.data.beds,1,'Numbered bedroom abbreviation');
const identity=Array.from({length:4},(_,i)=>page(i+1,[w('Проект №17/ 2022-АР',20,20)]));identity.push(page(5,[w('Проект №99/2022',20,20)]));
eq(core.analyze(identity).data.project_number,'17/2022','Split identifier, discipline suffix and minority typo');
const note=page(2,[w('Пояснительная записка',20,20),...table({caption:'Экспликация 1-го этажа'})]);eq(core.planInfos(note,1),[],'Description table is not a plan');
console.log(JSON.stringify({contextTotal:passed,failed:[]}));
const vm=require('node:vm'),fs=require('node:fs'),ctx={window:{},CatalogPdfCore:core};
vm.runInNewContext(fs.readFileSync(require.resolve('../catalog-plan.js'),'utf8'),ctx);const renderer=ctx.window.CatalogPlan;
const structure={bounds:{x0:0,y0:0,x1:100,y1:200},local:[],walls:[],floors:[],thickness:2};
const numbered=[w('1',50,90),w('2',50,10),w('3',15,90),w('4',50,180),...Array.from({length:12},(_,i)=>({...w(String(i+1),65+i*1.2,110),y1:113}))];
const info=page(1,numbered),roomTable={rows:['Холл','СП 1','СП 2','Балкон'].map((name,i)=>({name,area:String(i+5)})),roomIds:['1','2','3','4']};
let labels=renderer.labels(info,structure,roomTable);
eq([labels.complete,labels.items.length,labels.items.find(r=>r.raw==='СП 1').y],[true,4,15],'Number-only room layout overrides a compact staircase sequence');
labels=renderer.labels(page(1,numbered.filter(v=>v.text!=='4')),structure,roomTable);eq(labels.complete,false,'Incomplete numbering cannot fabricate a missing room position');
eq(renderer.dimensions(page(1,[w('5000',20,205)]),structure,{items:[]}),null,'Nearby dimension text without a spanning line is insufficient');
const line={stroked:true,dash:false,curved:false,lineWidth:.5,commands:[[0,0,220],[1,100,220]]};
const supported=renderer.dimensions(page(1,[w('10000',20,224)]),{...structure,context:[line]},{items:[]});
eq([supported.widthMm,supported.heightMm],[10000,20000],'Spanning source dimension supports proportionate overall dimensions');
eq(renderer.dimensions(page(1,[w('2000',20,224)]),{...structure,context:[line]},{items:[{area:250}]}),null,'Physically impossible bounding area rejects an unrelated small dimension');
const dup=renderer.labels(page(1,[w('1',50,50)]),structure,{rows:[{name:'Спальня',area:'10'},{name:'СУ',area:'5'}],roomIds:['1','1']});eq(dup.complete,false,'Duplicate room IDs never establish automatic label placement');
console.log(JSON.stringify({recognitionTotal:passed,failed:[]}));

for(const heading of ['План подвала','План помещений цоколя','−1-й этаж','Подвальный этаж','Планировочное решение Цоколь']){
 const info=page(1,[w(heading,20,20)]);eq(core.planInfos(info,2).map(p=>p.floor),['basement'],'Basement drawing heading '+heading);
}
const inferred=page(1,[]);inferred.tables=[{verified:true,floor:'basement',label:'',cx:500,top:80}];eq(core.planInfos(inferred,2)[0].inferredFromTable,true,'Inferred table candidate keeps its evidence type');
console.log(JSON.stringify({recognitionTotal:passed,failed:[]}));
eq(core.planInfos(page(1,[w('Кладочный 2 этаж',20,20)]),1).map(p=>p.floor),['floor2'],'A numbered masonry drawing reveals an additional level instead of silently losing it');
const site=page(2,[w('План 1-го этажа',20,20),...table({caption:'Экспликация ГП (1)'})]);
eq(core.analyze([page(1,[w('Одноэтажный дом',20,20)]),site]).data.total_area,undefined,'A site schedule cannot become a house room schedule');
const attic=core.analyze([page(1,[w('1-этажный дом с мансардой',20,20)]),p1(),page(3,[w('Кладочный 2 этаж',20,20)])]);
eq([attic.data.floors,attic.data.total_area],[2,undefined],'A drawn mansard requires its own schedule; first-floor area is never advertised as the complete house');

// Only the sheet titles and column geometry from the source schedules are needed.
const sheetHeader=[w('Лист',25,60),w('Наименование',130,60),w('Примечание',720,60)];
function schedule(n,heading,entries,columns=true){
  return page(n,[...(heading?[w(heading,20,20)]:[]),...(columns?sheetHeader:[]),
    ...entries.flatMap(([id,name,note],i)=>[w(id,25,90+i*20),w(name,130,90+i*20),...(note?[w(note,720,90+i*20)]:[])])]);
}
const asCounts=pages=>Object.fromEntries(core.albumContents(pages).map(item=>[item.name,item.count]));
const contents='Ведомость рабочих чертежей основного комплекта - АР';
const originalTitles=[contents,'Планировка','План мебели','Маркеровочный план','Спецификация заполнения оконных/дверных проемов',
  'Кладочный План','Фундамент с осьями','Южный Фасад','Северный Фасад','Западный Фасад','Восточный Фасад','Разрез 1','Разрез 2',
  'Схема укладки цокольного монолитного перекрытия','3D Вид планировки в горизонтальном разрезе','План кровли',
  ...Array.from({length:7},(_,i)=>'Визуализация '+(i+1))];
const originalIndex=schedule(1,contents,originalTitles.map((s,i)=>[String(i+1).padStart(2,'0'),s]));
eq(asCounts([originalIndex]),{
  'Ведомость чертежей':1,'Поэтажные планы':1,'Планы мебели':1,'Маркировочные планы':1,'Спецификация заполнения оконных/дверных проемов':1,
  'Кладочные планы':1,'Планы фундаментов':1,'Фасады':4,'Разрезы':2,'Схема укладки цокольного монолитного перекрытия':1,
  '3D-планы':1,'Планы кровли':1,'Визуализации':7
},'Architectural drawing schedule: actual numbered sheets, including single unusual titles');
const continuation=[
  schedule(1,'Содержание альбома',[['01–04','Фасады в осях А–Г'],['5, 6','План мебели','2 квартиры']]),
  schedule(2,null,[['04','Фасад в осях А–Г'],['7—9','Визуализация фасада'],['10','Фасад южный (визуализация)']],false),
  page(3,[w('Разрез 1-1',30,30)])];
eq(asCounts(continuation),{'Фасады':4,'Планы мебели':2,'Визуализации':4},'Ranges, overlap and continuation without a repeated heading; ignore separate drawings when an index is present');
eq(asCounts([page(1,[w('Содержание',30,15),w('Наименование',30,45),w('Лист',600,45),
  w('Обмерный план 1-го этажа',30,80),w('АР-1–АР-2',600,80),w('План кровли',30,110),w('АР-3',600,110)])]),
  {'Обмерные планы':2,'Планы кровли':1},'Index with numbered references in the right column');
eq(asCounts([page(1,[w('Оглавление',30,20),w('План кровли ........ 2',30,70),w('Продольный разрез .... 3–4',30,100)])]),
  {'Планы кровли':1,'Разрезы':2},'Dotted leaders and numbering ranges');
const stampItems=[w('Стадия',690,535),w('Лист',840,535),w('Листов',910,535)];
const drawing=(n,id,caption)=>page(n,[w(caption,40,50),...stampItems,w(id,844,554),w('99',915,554),w(caption,650,620)]);
eq(asCounts([drawing(1,'07','Западный фасад'),drawing(2,'07','Западный фасад'),drawing(3,'08','Перспектива 2')]),
  {'Фасады':1,'Визуализации':1},'Without an index use confident captions; duplicate stamped sheets and repeated captions count once');
eq(asCounts([page(1,[...stampItems,w('09',844,554),w('Схема укладки цокольного',645,616),w('монолитного перекрытия',650,630)])]),
  {'Схема укладки цокольного монолитного перекрытия':1},'A printed title can wrap in the title block');
eq(core.albumContents([page(1,[]),page(2,[w('№',25,180),w('Наименование',130,180),w('Площадь',680,180),w('1',25,210),w('Спальня',130,210),
  w('Примечания',20,45),w('Фасад выполнить по отдельному чертежу',20,80)])]),[],'Scans, room tables and notes do not invent a contents list');
eq(core.analyze([originalIndex]).data.album_contents,core.albumContents([originalIndex]),'Import analysis exposes the same contents as standalone extraction');
const rightIndex=page(1,[
  w('Общие указания',30,30),w('Лист',600,30),w('Наименование',660,30),w('Примечание',870,30),
  w('1. Проект разработан без привязки к местности',30,52),w('1',606,52),w('Обложка',660,52),
  w('2. Высоту пола уточнить на месте',30,70),w('2',606,70),w('2',606,70),w('Западный фасад',660,71),
  w('3',606,90),w('План 1-го этажа с расстановкой мебели',660,90),
  w('№',606,150),w('Наименование',660,150),w('Площадь',814,150),w('4',606,170),w('Спальня',660,170),w('16,17',814,170)
]);
eq(asCounts([rightIndex]),{'Обложка':1,'Фасады':1,'Планы мебели':1},'A schedule beside notes and above a room table keeps only its own rows');
const layouts=page(1,[w('Индекс листа',100,20),w('ID макета',100,45),w('Имя макета',220,45),w('Опубликован',500,45),
  w('AP1',114,65),w('3D',230,65),w('AP2',114,85),w('Спецификация элементов за...',220,85),
  w('32.7.8',108,105),w('План освещения',220,105),w('32.7.9',108,125),w('План зонирования 2 этажа',220,125)]);
eq(asCounts([layouts,drawing(2,'AP2','Спецификация элементов заполнения дверных проемов')]),{'Визуализации':1,
  'Спецификация элементов заполнения дверных проемов':1,'Планы освещения':1,'Планы зонирования':1},'Archicad layout IDs, truncated titles, 3D and deep sub-sheet numbers');
const olderIndex=schedule(1,'Содержание',[['01–04','Фасады'],['05–09','Общий вид'],['10–12','Разрезы']]);
const actualViews=Array.from({length:12},(_,i)=>drawing(i+2,String(i+14),'Общий вид'));
eq(asCounts([olderIndex,...actualViews,drawing(15,'18','Общий вид'),page(16,[])]),{'Фасады':4,'Визуализации':12,'Разрезы':3},
  'A five-view index with twelve distinct stamped views shows twelve; repeated stamps and unreadable pages do not change other categories');
eq(asCounts([page(1,[w('Содержание',20,20),w('1.Обший вид в 3D............3',25,50),w('3.Саверный Фасад...........5',25,70)])]),
  {'Визуализации':1,'Фасады':1},'An outline number before a dotted title is not a sheet identifier or part of its name');
const deliveredTitles=['Обложка',contents,'Генеральный план','План мебели','Маркировочный план','Спецификация заполнения оконных проемов',
  'Южный фасад','Северный фасад','Западный фасад','Восточный фасад','Фундамент с осями','Фундамент с размерами',
  'Кладочный план','Разрез 1','Разрез 2','Сечение','Схема укладки цокольного монолитного перекрытия','3D Вид планировки','План кровли'];
const obsolete=schedule(2,contents,[...deliveredTitles.map((s,i)=>[String(i+1).padStart(2,'0'),s]),
  ['20–29','Визуализация'],['30','Макет'],['31','Зоны']]);
const deliveredDrawings=[page(1,[]),obsolete,...deliveredTitles.slice(2).map((s,i)=>drawing(i+3,String(i+3),s))];
const pictures=Array.from({length:10},(_,i)=>core.pageFromItems([],1190,754,i+20));
const physicalAlbum=[...deliveredDrawings,...pictures];
const physicalCounts=asCounts(physicalAlbum);
eq([Object.values(physicalCounts).reduce((a,b)=>a+b,0),physicalCounts['Визуализации'],physicalCounts['Макет'],physicalCounts['Зоны']],
  [29,10,undefined,undefined],'A 29-page export has 17 numbered drawings and ten views; the two undelivered final sheets of a 31-sheet index are excluded');
const withConflict=[...physicalAlbum];withConflict[8]=drawing(9,'10','Западный фасад');
eq(asCounts(withConflict)['Зоны'],1,'A conflicting repeated stamp prevents using the PDF page positions as sheet numbers');
const reordered=[...physicalAlbum];reordered[13]=drawing(14,'14','План кровли');
eq(asCounts(reordered)['Макет'],1,'A stamp with the expected number but the wrong title prevents trimming');
const mixedTail=[...physicalAlbum];mixedTail[22]=core.pageFromItems([w('План помещений',30,90)],1190,754,23);
eq(asCounts(mixedTail)['Зоны'],1,'A different drawing in the alleged image appendix prevents trimming');
eq(asCounts([obsolete,...pictures])['Зоны'],1,'A partial run of PDF pages without matching stamps retains the index');
console.log(JSON.stringify({albumAndContextTotal:passed,failed:[]}));
