// Synthetic albums and isolated databases only. No real catalogue writes.
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite'),{chromium,webkit}=require(process.env.CATALOG_PLAYWRIGHT_MODULE||'playwright'),{jsPDF}=require('jspdf');
const core=require('../catalog-pdf-core'),root=path.resolve(__dirname,'..');
let passed=0;const eq=(a,b,label)=>{assert.deepEqual(a,b,label);passed++};
function fixture({retryPlan=false,number='00157-A',floors=3,basement=true,padding=0,embeddedFacade=false,coverOnly=false,duplicateIds=false,mismatchArea=false,compound=false,noRoomNames=false,noDimensions=false,noVisual=false}={}){
 const pdf=new jsPDF({unit:'pt',format:[900,640],orientation:'landscape'});
 if(padding)pdf.internal.write('%'+'x'.repeat(padding));
 const legacy=s=>s.replace(/[А-Яа-яЁё№]/g,c=>c==='№'?'¹':c==='Ё'?'¨':c==='ё'?'¸':String.fromCharCode(c.charCodeAt(0)-0x410+0xc0));
 const text=(s,x,y,size=12)=>{pdf.setTextColor(0);pdf.setFontSize(size);pdf.text(legacy(s),x,y)};
 text('Проект №'+number,60,70,24);text(floors+'-х этажный жилой дом',60,110,18);
 if(coverOnly){text('Визуализация фасада',60,185);pdf.setFillColor(50,110,170);pdf.rect(60,210,780,350,'F');}
 text('Архитектурные решения. Газоблок. Ленточный фундамент. Общие сведения и состав проекта.',60,150);
 if(retryPlan){pdf.addPage();text('План 1-й этаж',60,50,18);text('Экспликация 1-й этаж',570,75);text('№',550,100);text('Наименование',580,100);text('Площадь',760,100);[['Спальня','20,00'],['С/У','5,00'],['Кухня гостиная','75,00']].forEach(([n,a],i)=>{const y=125+i*22;text(String(i+1),550,y);text(n,580,y);text(a,765,y)});text('Итого',580,191);text('100,00',765,191);}
 for(const label of [...Array.from({length:floors},(_,i)=>(i+1)+'-й этаж'),...(basement?['цокольный этаж']:[])]){
  pdf.addPage();text('План '+label,60,50,18);pdf.setDrawColor(30);pdf.setLineWidth(3);pdf.rect(70,100,420,420);pdf.line(280,100,280,520);pdf.line(70,310,490,310);
  if(compound){pdf.setFillColor(191);pdf.moveTo(70,100).lineTo(490,100).lineTo(490,520).lineTo(70,520).close().moveTo(85,115).lineTo(475,115).lineTo(475,505).lineTo(85,505).close().fillEvenOdd();pdf.rect(274,115,12,390,'F');pdf.rect(85,304,390,12,'F');}
  if(!noRoomNames){text('Спальня',135,200,12);text('С/У',350,200,12);text('Кухня гостиная',130,420,12);}if(!noDimensions){text('12 000',240,83,10);pdf.setLineWidth(.5);pdf.line(70,90,490,90);}
  text('Экспликация '+label,570,75);text('№',550,100);text('Наименование',580,100);text('Площадь',760,100);
  [['Спальня','20,00'],['С/У','5,00'],['Кухня гостиная','75,00']].forEach(([n,a],i)=>{const y=125+i*22;text(String(duplicateIds&&i===1?1:i+1),550,y);text(n,580,y);text(mismatchArea&&i===2?'70,00':a,765,y)});
  text('Итого',580,191);text('100,00',765,191);text('Стены подвала — условное обозначение',550,250);
  text('Проект №'+number,590,590);text('План '+label,590,610);
 }
 // Bright facade illustrations exercise rendering and image selection.
 for(const color of (coverOnly||noVisual?[]:[[60,120,170],[90,150,100]])){pdf.addPage();pdf.setFillColor(...color);pdf.rect(60,40,780,560,'F');pdf.setFillColor(230,220,200);pdf.rect(220,210,460,300,'F');if(embeddedFacade){pdf.setFillColor(255);pdf.rect(0,0,900,640,'F');pdf.addImage('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAALUlEQVR4nO3NsQ0AIAzAsCAx9HiO5gnYHGX3qjP17930NQAAAAAAAAAAAPCqCxaJAvodmQr4AAAAAElFTkSuQmCC','PNG',240,150,400,300);text('Дополнительные сведения и пояснения к проекту. Архитектурные материалы, отделка и комплектация здания.',60,80);}}
 return Buffer.from(pdf.output('arraybuffer'));
}
async function sqlTests(){
 const db=new PGlite();await db.waitReady;
 try{
 await db.exec(`create role anon;create role authenticated;create table public.project_cards(
 id uuid primary key default gen_random_uuid(),project_number text,title text,floors integer,total_area text,footprint text,beds integer,baths integer,price text,tags jsonb,
 floor1_area text,floor2_area text,floor3_area text,basement_area text,expl1 jsonb,expl2 jsonb,expl3 jsonb,expl_basement jsonb,images jsonb,thumbnails jsonb,
 created_at timestamptz default now(),updated_at timestamptz default now(),deleted_at timestamptz);
 create function public.has_admin_session() returns boolean language sql as $$ select current_setting('test.owner',true)='yes' $$;
 alter table public.project_cards enable row level security;
 create policy read_cards on public.project_cards for select using(true);
 create policy owner_insert on public.project_cards for insert with check(public.has_admin_session());
 create policy owner_update on public.project_cards for update using(public.has_admin_session()) with check(public.has_admin_session());
 grant select,insert,update on public.project_cards to anon,authenticated;
 insert into public.project_cards(project_number,title)values('OLD','Original');`);
 const old=(await db.query('select to_jsonb(c) as row from public.project_cards c')).rows[0].row;
 const migration=fs.readFileSync(path.join(root,'supabase/catalog-pdf-import.sql'),'utf8');await db.exec(migration);await db.exec(migration);
 eq((await db.query("select to_jsonb(c)-'pdf_import_meta'-'album_contents' as row from public.project_cards c")).rows[0].row,old,'Migration preserves catalogue');
 const card={project_number:'00157-A',title:'Test',floors:3,total_area:'400',tags:['Цокольный этаж'],images:Array(6).fill('https://images.test/image.jpg'),thumbnails:[],expl1:[],expl2:[],expl3:[],expl_basement:[],pdf_import_meta:{sha256:'a'.repeat(64),pages:7,sources:{},warnings:[],filename:'MUST NOT BE STORED'},id:'11111111-1111-1111-1111-111111111111',deleted_at:'2020-01-01'};
 const call=c=>db.query('select public.import_catalog_pdf($1::jsonb) as result',[JSON.stringify(c)]).then(r=>r.rows[0].result);
 await db.exec("set role anon;select set_config('test.owner','no',false)");
 await assert.rejects(call(card),/Нет доступа/);passed++;
 await db.exec("select set_config('test.owner','yes',false)");
 const created=await call(card);eq(created.created,true,'Owner creates import');assert.notEqual(created.id,card.id);passed++;
 const row=(await db.query('select * from public.project_cards where id=$1',[created.id])).rows[0];
 eq([row.project_number,row.deleted_at,row.pdf_import_meta.filename],['00157-A',null,undefined],'Number preserved; unapproved fields discarded');
 eq(await call(card),{id:created.id,created:false},'Retry returns existing card');
 eq(await call({...card,project_number:'00157-a',title:'Overwrite?',pdf_import_meta:{...card.pdf_import_meta,sha256:'b'.repeat(64)}}),{id:created.id,created:false},'Same number in another PDF cannot overwrite');
 eq(await call({...card,project_number:'different'}),{id:created.id,created:false},'Same PDF cannot create another number');
 eq((await db.query('select title from public.project_cards where id=$1',[created.id])).rows[0].title,'Test','Duplicate preserves old card');
 await assert.rejects(call({...card,project_number:''}),/Нужен номер/);passed++;
 await assert.rejects(call({...card,floors:4}),/этажность/);passed++;
 await assert.rejects(call({...card,pdf_import_meta:{sha256:'invalid'}}),/идентификатор/);passed++;
 const album=[{name:'Фасады',count:4},{name:'Визуализации',count:6}];
 eq((await call({...card,album_contents:album})).contents_updated,true,'Same PDF adds the document inventory to its existing card');
 eq((await db.query('select album_contents from public.project_cards where id=$1',[created.id])).rows[0].album_contents,album,'Counts persist');
 eq((await call({...card,album_contents:album})).contents_updated,undefined,'Same inventory is idempotent');
 await call({...card,pdf_import_meta:{sha256:'e'.repeat(64)},album_contents:[{name:'Разрезы',count:3}]});
 eq((await db.query('select album_contents from public.project_cards where id=$1',[created.id])).rows[0].album_contents,album,'Different source cannot replace counts on a number collision');
 await assert.rejects(call({...card,album_contents:[{name:'Фасады',count:-1}]}),/количество/);passed++;
 const newAlbum=await call({...card,project_number:'002',pdf_import_meta:{sha256:'d'.repeat(64)},album_contents:album});
 eq((await db.query('select album_contents from public.project_cards where id=$1',[newAlbum.id])).rows[0].album_contents,album,'New imports save counts with the card');
 await db.exec("reset role;update public.project_cards set deleted_at=now() where project_number='00157-A';set role anon;");
 eq((await call(card)).created,true,'Archived card does not block a new import');
 await db.exec('reset role;drop policy owner_insert on public.project_cards;set role anon;');
 await assert.rejects(call({...card,project_number:'new',pdf_import_meta:{sha256:'c'.repeat(64)}}),/row-level security/);passed++;
 }finally{await db.close()}
}
function coreTests(){
 const word=(text,x,y,w=text.length*6)=>({text,x0:x,x1:x+w,y0:y,y1:y+10});
 const p=()=>core.pageFromItems([
  word('Проект',30,20),word('№0008',80,20),word('Одноэтажный жилой дом',30,40),
  word('План',30,70),word('1-го',62,70),word('этажа',90,70),
  word('Экспликация',550,70),word('1-го',625,70),word('этажа',655,70),
  word('№',540,100),word('Наименование',570,100),word('Площадь',750,100),
  word('1',540,125),word('Спальня',570,125),word('20,00',750,125),
  word('2',540,150),word('С/У',570,150),word('5,00',750,150),
  word('Итого',570,175),word('25,00',750,175),word('Стены подвала',30,210),
  word('3-й этаж',30,400),word('4-й этаж',30,420)
 ],900,640,1,true);
 const good=core.analyze([p()]);eq([good.data.project_number,good.data.floors,good.data.total_area,good.data.beds,good.data.baths],['0008',1,'25,00',1,1],'OCR words combine into heading and table');
 eq(good.data.tags.includes('Цокольный этаж'),false,'Section labels and legends cannot fabricate levels');
 const mismatch=p();mismatch.items.find(w=>w.text==='25,00').text='30,00';assert(core.analyze([mismatch]).blocking.some(s=>s.includes('Не сходится')));passed++;
 const other=core.pageFromItems([word('Проект №0009',20,20)],900,640,2);assert(core.analyze([p(),other]).blocking.some(s=>s.includes('Номер проекта')));passed++;
 const upper=core.pageFromItems([word('План 2-го этажа',20,30)],900,640,2);assert(core.analyze([p(),upper]).blocking.some(s=>s.includes('не совпадает')));passed++;
 const missing=core.pageFromItems([word('Жилой дом',20,20)],900,640,1);assert(core.analyze([missing]).blocking.some(s=>s.includes('номер проекта')));passed++;
}
(async()=>{
 eq(core.repairText('Ïðîåêò ¹00157-A'),'Проект №00157-A','Archicad encoding repaired');
 coreTests();
 await sqlTests();
 const safari=process.env.CATALOG_BROWSER==='webkit';
 const browser=await (safari?webkit:chromium).launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,headless:true,...(!safari?{args:['--no-sandbox','--disable-dev-shm-usage']}: {})});
 try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',hasTouch:true});
 await context.addInitScript({content:fs.readFileSync(path.join(__dirname,'mock.js'),'utf8')});
 // Shipping Safari can lack this API even when Playwright's newer WebKit supports it.
 if(process.env.CATALOG_NO_STREAM_ITERATOR==='1')await context.addInitScript(()=>{
  Object.defineProperty(ReadableStream.prototype,Symbol.asyncIterator,{value:undefined,configurable:true});
 });
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());let file;
  let legacy=u.searchParams.get('legacy-catalog')==='1';try{legacy=legacy||route.request().frame().url().includes('legacy-catalog=1')}catch(_){}
  // WebKit exposes PDF.js's generated module-worker blob to routing.
  // Let it load its actual script instead of fulfilling it as an empty stub.
  if(u.protocol==='blob:')return route.continue();
  if(u.hostname==='app.test')file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));
  if(u.href.includes('/js-sha256@0.11.1/'))file=path.join(root,'node_modules/js-sha256',u.pathname.split('/js-sha256@0.11.1/')[1]);
  if(u.href.includes('/@neslinesli93/qpdf-wasm@0.3.0/'))file=path.join(root,'node_modules/@neslinesli93/qpdf-wasm',u.pathname.split('/@neslinesli93/qpdf-wasm@0.3.0/')[1]);
  if(u.href.includes('/pdfjs-dist@6.4.299/'))file=path.join(root,'node_modules/pdfjs-dist',u.pathname.split('/pdfjs-dist@6.4.299/')[1]);
  for(const [key,p]of[['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']])if(u.href.includes(key))file=path.join(root,'node_modules',p);
  if(file&&legacy&&file.endsWith('index.html')){
   let html=fs.readFileSync(file,'utf8').replace('<script src="catalog-quality.js"></script>','').replace(/<button[^>]*onclick="CatalogQuality\.checkEditor\(\)"[^>]*>[^<]*<\/button>/g,'').replace(/<p id="ce-quality-status"[^>]*><\/p>/g,'');
   const start=html.indexOf('    let qualityMeta=importMeta'),uploadGuard=html.indexOf('    if(!metadataOnly){',start);
   assert(start>0&&uploadGuard>start,'The legacy fixture excludes the inline publication review but preserves the upload block');
   html=(html.slice(0,start)+html.slice(uploadGuard)).replace(/^ +if\(qualityMeta\)\{qualityMeta\.publication_quality=.*\n/m,'');
   return route.fulfill({body:html,contentType:'text/html'});
  }
  if(file&&legacy&&file.endsWith('catalog-pdf.js')){
   let code=fs.readFileSync(path.join(root,'src/features/catalog/catalog-pdf.js'),'utf8').replace('draftOnly:true,','').replace('    CatalogQuality.protectSave();\n','');
   const start=code.indexOf('      const note=result.blocking.length?'),end=code.indexOf('    }catch(e){if(generation===cardEditorGeneration)',start);assert(start>0&&end>start);
   code=code.slice(0,start)+"      job.saving=true;await saveCard();status('Черновик не сохранён. Проверьте карточку и нажмите «Сохранить проект».',null);\n"+code.slice(end);
   return route.fulfill({body:code,contentType:'text/javascript'});
  }
  if(file?.endsWith('pdf.worker.min.mjs')&&process.env.CATALOG_NO_STREAM_ITERATOR==='1')return route.fulfill({body:'Object.defineProperty(ReadableStream.prototype,Symbol.asyncIterator,{value:undefined,configurable:true});\n'+fs.readFileSync(file,'utf8'),contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'}});
  if(file&&fs.existsSync(file))return route.fulfill({path:file,contentType:/\.m?js$/.test(file)?'text/javascript':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':file.endsWith('.wasm')?'application/wasm':'application/octet-stream',headers:{'Access-Control-Allow-Origin':'*'}});
  if(route.request().resourceType()==='image')return route.fulfill({body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>',contentType:'image/svg+xml'});
  return route.fulfill({body:'',contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'}});
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 if(safari){page.on('console',m=>{if(m.text().startsWith('PDF_TEST'))console.log(m.text())});page.on('requestfailed',r=>console.log('PDF_TEST request failed',r.url(),r.failure()?.errorText));}
 await page.goto('https://app.test/');await page.waitForFunction(()=>typeof isOwner==='function'&&isOwner()&&state.financialDataReady);
 if(process.env.CATALOG_NO_STREAM_ITERATOR==='1')eq(await page.evaluate(()=>typeof ReadableStream.prototype[Symbol.asyncIterator]),'undefined','Safari missing stream iterator reproduced');
 const streamChecks=await page.evaluate(async()=>{
  const read=CatalogPdfImport.readTextContent;
  const success=new ReadableStream({start(c){c.enqueue({items:[{str:'First'}],styles:{first:{fontFamily:'serif'}},lang:'ru'});c.enqueue({items:[{str:'Second'}],styles:{second:{fontFamily:'sans-serif'}},lang:null});c.close();}});
  const job={cancelled:false},content=await read({streamTextContent:()=>success},job);
  const failure=new ReadableStream({start(c){c.error(new Error('Text stream failed'));}});
  let message;try{await read({streamTextContent:()=>failure},{cancelled:false})}catch(e){message=e.message}
  const waiting=new ReadableStream(),cancelJob={cancelled:false};
  const cancelled=read({streamTextContent:()=>waiting},cancelJob).then(()=>null,e=>e.name);
  cancelJob.cancelled=true;await cancelJob.textReader.cancel();const cancelledName=await cancelled;
  return {text:content.items.map(i=>i.str),fonts:Object.keys(content.styles),lang:content.lang,successUnlocked:!success.locked&&job.textReader===null,error:message,errorUnlocked:!failure.locked,cancelledName,cancelUnlocked:!waiting.locked&&cancelJob.textReader===null};
 });
 eq(streamChecks,{text:['First','Second'],fonts:['first','second'],lang:'ru',successUnlocked:true,error:'Text stream failed',errorUnlocked:true,cancelledName:'AbortError',cancelUnlocked:true},'Chunked text, failed streams and cancellation release their readers');
 await page.evaluate(()=>{
  window.__imports=[];window.__syncs=0;
  window.__imageUploads=[];const storage=sb.storage.from.bind(sb.storage);sb.storage.from=name=>{const bucket=storage(name),upload=bucket.upload.bind(bucket);bucket.upload=(file,blob,options)=>{__imageUploads.push({file,mime:blob.type,contentType:options.contentType});return upload(file,blob,options)};return bucket;};
  const original=sb.rpc.bind(sb);sb.rpc=async(n,a)=>{
   if(n!=='import_catalog_pdf')return original(n,a);
   __imports.push(JSON.parse(JSON.stringify(a.p_card)));
   if(window.__importFailure)return {data:null,error:{message:'Simulated import failure'}};
   const rows=__db.project_cards||=[];const c=rows.find(c=>c.project_number===a.p_card.project_number||c.pdf_import_meta?.sha256===a.p_card.pdf_import_meta.sha256);
   if(c)return {data:{id:c.id,created:false},error:null};
   const row={...a.p_card,id:crypto.randomUUID()};rows.push(row);return {data:{id:row.id,created:true},error:null};
  };sb.functions={invoke:async()=>{__syncs++;return {data:{ok:true},error:null}}};
 });
 async function read(buffer,name='album.pdf'){
  await page.evaluate(()=>{let e=document.getElementById('test-pdf');if(!e){e=document.createElement('input');e.type='file';e.id='test-pdf';document.body.append(e)}});
  await page.locator('#test-pdf').setInputFiles(typeof buffer==='string'?buffer:{name,mimeType:'application/pdf',buffer});
  return page.evaluate(async()=>{
   let stage='starting',timer;
   const operation=CatalogPdfImport.read(document.getElementById('test-pdf').files[0],{onProgress:text=>{stage=text;console.log('PDF_TEST '+text)}});
   let r;try{r=await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('PDF stalled: '+stage)),60000)})]);}finally{clearTimeout(timer)}window.__parsed=r;
   return {...r,images:r.images.map(x=>x?x.slice(0,23):null),thumbnails:[]};
  });
 }
 const legacy=await context.newPage(),legacyErrors=[];legacy.on('pageerror',e=>legacyErrors.push(e.message));
 await legacy.goto('https://app.test/?legacy-catalog=1');await legacy.waitForFunction(()=>typeof isOwner==='function'&&isOwner()&&state.financialDataReady);
 eq(await legacy.evaluate(()=>[typeof CatalogQuality,!!document.querySelector('[onclick="CatalogQuality.checkEditor()"]')]),['undefined',false],'Already-open legacy shell has no quality module or quality UI');
 await legacy.evaluate(()=>{window.__legacyUploads=0;window.__legacySaves=0;window.__legacySync=0;const storage=sb.storage.from.bind(sb.storage);sb.storage.from=name=>{const bucket=storage(name),upload=bucket.upload.bind(bucket);bucket.upload=(...a)=>{__legacyUploads++;return upload(...a)};return bucket};const rpc=sb.rpc.bind(sb);sb.rpc=async(n,a)=>{if(n!=='import_catalog_pdf')return rpc(n,a);__legacySaves++;const row={...a.p_card,id:crypto.randomUUID()};(__db.project_cards||=[]).push(row);return {data:{id:row.id,created:true},error:null}};sb.functions={invoke:async()=>{__legacySync++;return {data:{ok:true},error:null}}};});
 await legacy.locator('#catalog-pdf-file').setInputFiles({name:'legacy-import.pdf',mimeType:'application/pdf',buffer:fixture({floors:1,basement:false})});
 await legacy.waitForFunction(()=>document.getElementById('ce-pdf-status').textContent.includes('Черновик не сохранён')&&!CatalogPdfImport.busyReading(),null,{timeout:60000});
 eq(await legacy.evaluate(()=>[typeof CatalogQuality,!!ceImages[2],!!cePdfImportMeta.sources.plans.floor1.quality.passed,__legacyUploads,__legacySaves,__legacySync]),['object',true,true,0,0,0],'Standalone new plan bundle repairs a legacy shell without CatalogQuality; old importer autosave is blocked');
 await legacy.evaluate(()=>setVal('ce-area','999999'));await legacy.locator('#ce-save-btn').click();
 eq(await legacy.evaluate(()=>[__legacyUploads,__legacySaves,__legacySync]),[0,0,0],'Legacy inline Save cannot bypass the recovered publication quality gate');
 await legacy.evaluate(()=>setVal('ce-area','100,00'));await legacy.locator('#ce-save-btn').click();await legacy.waitForFunction(()=>document.getElementById('cardEditorOverlay').style.display==='none');
 eq(await legacy.evaluate(()=>[__legacyUploads>0,__legacySaves,__legacySync]),[true,1,1],'A trusted explicit Save publishes once after recovery on the old shell');
 eq(legacyErrors,[],'Legacy shell and new renderer produce no JavaScript ReferenceError');await legacy.close();
 const album=fixture();
 await page.evaluate(()=>{const e=document.createElement('input');e.type='file';e.id='io-pdf';document.body.append(e)});
 await page.locator('#io-pdf').setInputFiles({name:'io.pdf',mimeType:'application/pdf',buffer:album});
 const io=await page.evaluate(async()=>{
  const file=document.getElementById('io-pdf').files[0],smallJob={},small=await CatalogPdfIO.prepare(file,smallJob);
  const job={onProgress:t=>console.log('PDF_TEST '+t)},large=await CatalogPdfIO.prepare(file,job,{limitBytes:1});
  if(!navigator.storage?.getDirectory){
   return {unsupportedFallback:large.file===file&&!large.optimized&&!job.optimizeWorker&&!job.optimizedFileName,untouched:small.file===file&&!small.optimized};
  }
  const optimizedName=job.optimizedFileName;
  const pdfjs=await import('https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/legacy/build/pdf.min.mjs');pdfjs.GlobalWorkerOptions.workerSrc='https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/legacy/build/pdf.worker.min.mjs';
  const visual=async file=>{
   const task=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),standardFontDataUrl:'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/standard_fonts/'}),doc=await task.promise,out=[];
   try{for(let i=1;i<=doc.numPages;i++){
    const p=await doc.getPage(i),v=p.getViewport({scale:.4}),c=document.createElement('canvas');c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);
    await p.render({canvasContext:c.getContext('2d'),viewport:v}).promise;
    const reader=p.streamTextContent().getReader(),texts=[];for(;;){const {done,value}=await reader.read();if(done)break;texts.push(...value.items.map(i=>i.str))}reader.releaseLock();
    out.push({text:texts,pixels:c.toDataURL('image/png')});c.width=c.height=0;
   }return JSON.stringify(out)}finally{await task.destroy()}
  };
  const samePixelsAndText=await visual(file)===await visual(large.file),digest=await CatalogPdfIO.hash(file,{});
  const NativeWorker=window.Worker;let fallback,cancelled;
  try{
   window.Worker=class{postMessage(){queueMicrotask(()=>this.onerror())}terminate(){}};
   const fjob={},f=await CatalogPdfIO.prepare(file,fjob,{limitBytes:1});fallback=f.file===file&&!f.optimized&&!fjob.optimizedFileName;
   window.Worker=class{postMessage(){}terminate(){}};
   const cjob={},pending=CatalogPdfIO.prepare(file,cjob,{limitBytes:1});cjob.cancelled=true;cjob.optimizeReject(new DOMException('Cancelled','AbortError'));
   cancelled=await pending.then(()=>false,e=>e.name==='AbortError'&&!cjob.optimizeWorker&&!cjob.optimizedFileName);
  }finally{window.Worker=NativeWorker;}
  const d=await navigator.storage.getDirectory();await CatalogPdfIO.cleanup(job);
  let removed=false;try{await d.getFileHandle(optimizedName)}catch(e){removed=e.name==='NotFoundError'}
  return {untouched:small.file===file&&!small.optimized&&!smallJob.optimizeWorker&&!smallJob.optimizedFileName,optimized:large.optimized,smaller:large.file.size<file.size,removed,samePixelsAndText,digest,fallback,cancelled};
 });
 eq(io,io.unsupportedFallback!==undefined?{unsupportedFallback:true,untouched:true}:{untouched:true,optimized:true,smaller:true,removed:true,samePixelsAndText:true,digest:require('node:crypto').createHash('sha256').update(album).digest('hex'),fallback:true,cancelled:true},'Small files stay identical; forced lossless QPDF optimisation succeeds and removes temporary file');
 const r=await read(album);
 if(process.env.CATALOG_NO_STREAM_ITERATOR==='1')eq(await page.evaluate(()=>typeof ReadableStream.prototype[Symbol.asyncIterator]),'undefined','Import succeeds without patching browser prototypes');
 eq([r.data.project_number,r.data.floors,r.data.total_area,r.data.beds,r.data.baths],['00157-A',3,'400,00',4,4],'Real PDF.js extracts number, 3 floors, basement and room counts');
 eq(r.blocking,[],'Complete album has no blockers');eq(r.images.every(Boolean),true,'Facade and all four floor image slots populated');
 eq(r.data.tags.includes('Цокольный этаж'),true,'Basement comes from its actual plan');
 eq(await page.evaluate(()=>{openCardEditor();CatalogPdfImport.apply(__parsed);return [ceFloorsSelected,ceFeatureSelected,document.getElementById('ce-area3').value,document.getElementById('ce-areab').value,document.getElementById('ce-price').value]}),[3,['basement'],'100,00','100,00','40000'],'Card apply uses whole-house area tariff');
 const scan=await page.evaluate(async()=>{
  const saved=window.Tesseract,calls=[];let attempts=0,terminated=false;
  const word=(text,x,y,confidence=90)=>({text,confidence,bbox:{x0:x,x1:x+text.length*10,y0:y,y1:y+18}});
  const full=[word('№',10,30),word('Наименование',60,30),word('Площадь',400,30),word('1',10,70),word('Спальня',60,70),word('20,00',400,70,4),word('7',10,110),word('С/У',60,110),word('5,00',400,110,4),word('Итого',60,150),word('25,00',400,150,4)];
  window.Tesseract={OEM:{LSTM_ONLY:1},createWorker:async()=>({setParameters:async p=>calls.push(p.tessedit_pageseg_mode),recognize:async()=>({data:{confidence:90,words:++attempts===1?full.slice(1,2):full}}),terminate:async()=>{terminated=true}})};
  try{const c=document.createElement('canvas');c.width=600;c.height=300;const blob=await new Promise(resolve=>c.toBlob(resolve));setVal('ce-expl2','');
   await scanExplication({files:[new File([blob],'table.png',{type:'image/png'})],value:''},'ce-expl2');
   const count=ceScanPending['ce-expl2']?.length;applyScannedExplication('ce-expl2');return {calls,count,area:document.getElementById('ce-area2').value,terminated};
  }finally{window.Tesseract=saved;}
 });
 eq(scan,{calls:[3,11],count:2,area:'25,00',terminated:true},'Scanner retries sparse layout, preserves weak numeric OCR and fills floor area after confirmation');
 const screenshots=await page.evaluate(async()=>{
  openCardEditor();CatalogScreenshot.open();const saved=window.Tesseract;let terminated=0;
  window.Tesseract={OEM:{LSTM_ONLY:1},createWorker:async()=>({setParameters:async()=>{},recognize:async()=>({data:{text:'Кухня 20,00\nСпальня 15,00',words:[]}}),terminate:async()=>{terminated++}})};
  try{
   const c=document.createElement('canvas');c.width=400;c.height=300;c.getContext('2d').fillRect(0,0,400,300);const blob=await new Promise(resolve=>c.toBlob(resolve)),file=new File([blob],'screenshot.png',{type:'image/png'});
   await CatalogScreenshot.file(file);setVal('ce-num','MANUAL');setVal('ce-price','99000');setVal('ce-area','300,00');setVal('ce-expl2','Кухня: 20,00');
   const level=document.getElementById('ce-shot-level');level.value='floor2';level.dispatchEvent(new Event('change'));await CatalogScreenshot.scan();const before=document.getElementById('ce-expl2').value;
   document.getElementById('ce-shot-totals').checked=false;CatalogScreenshot.apply();const applied=[parseExpl(document.getElementById('ce-expl2').value).length,document.getElementById('ce-area2').value,ceFloorsSelected,document.getElementById('ce-expl1').value,document.getElementById('ce-num').value,document.getElementById('ce-price').value,document.getElementById('ce-area').value];
   await CatalogScreenshot.scan();CatalogScreenshot.apply();const repeated=parseExpl(document.getElementById('ce-expl2').value).length;
   await CatalogScreenshot.scan();setVal('ce-expl2','Ручная правка: 10,00');CatalogScreenshot.apply();const protectedEdit=document.getElementById('ce-expl2').value;
   const mode=document.getElementById('ce-shot-mode');mode.value='plan';mode.dispatchEvent(new Event('change'));level.value='basement';level.dispatchEvent(new Event('change'));await CatalogScreenshot.scan();const beforePlan=ceImages[5];CatalogScreenshot.apply();const plan=[!!ceImages[5],!ceImages[2],ceFeatureSelected.includes('basement'),ceScreenshotPlans.basement.style,beforePlan==null];
   await CatalogScreenshot.scan();closeCardEditor();openCardEditor();CatalogScreenshot.apply();const staleIgnored=ceImages.every(x=>!x);
   CatalogScreenshot.open();const paste=new Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(paste,'clipboardData',{value:{files:[file]}});document.getElementById('ce-shot-drop').dispatchEvent(paste);for(let i=0;i<100&&document.getElementById('ce-shot-preview').hidden;i++)await new Promise(resolve=>setTimeout(resolve,10));const pasted=paste.defaultPrevented&&!document.getElementById('ce-shot-preview').hidden;
   return {before,applied,repeated,protectedEdit,plan,staleIgnored,pasted,terminated};
  }finally{window.Tesseract=saved;CatalogScreenshot.reset();}
 });
 eq(screenshots.before,'Кухня: 20,00','Screenshot OCR waits for insertion and does not overwrite the draft');
 eq(screenshots.applied,[2,'35,00',2,'','MANUAL','99000','300,00'],'Screenshot inserts into the selected floor, merges rooms and preserves manual project data');
 eq([screenshots.repeated,screenshots.protectedEdit],[2,'Ручная правка: 10,00'],'Repeated scans do not duplicate rooms or overwrite intervening edits');
 eq(screenshots.plan,[true,true,true,'manual-screenshot',true],'A manually cropped screenshot plan uses the basement image slot and explicit manual source');
 eq([screenshots.staleIgnored,screenshots.pasted,screenshots.terminated>=3],[true,true,true],'Editor changes invalidate pending inserts; clipboard images load and OCR workers terminate');
 await page.evaluate(()=>closeCardEditor());await page.locator('#nav-cards').click();
 const invalidDrop=await page.evaluate(()=>{
  const zone=document.getElementById('view-cards'),generation=cardEditorGeneration,dataTransfer=new DataTransfer();dataTransfer.items.add(new File(['not a PDF'],'project.pln'));
  const over=new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer});zone.dispatchEvent(over);
  const highlighted=zone.classList.contains('catalog-pdf-drop-active'),drop=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer});zone.dispatchEvent(drop);
  return [over.defaultPrevented,highlighted,drop.defaultPrevented,cardEditorGeneration===generation,document.getElementById('toast').textContent.includes('PDF'),zone.classList.contains('catalog-pdf-drop-active')];
 });
 eq(invalidDrop,[true,true,true,true,true,false],'File drop highlights the catalogue, prevents browser navigation and rejects a non-PDF without clearing a draft');
 async function dropAlbum(selector,name){return page.evaluate(({selector,name,bytes})=>{
  const dataTransfer=new DataTransfer();dataTransfer.items.add(new File([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],name));
  document.querySelector(selector).dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
 },{selector,name,bytes:album.toString('base64')});}
 async function draftReady(){await page.waitForFunction(()=>!CatalogPdfImport.busyReading()&&document.getElementById('ce-pdf-status').textContent.includes('Черновик не сохранён'),null,{timeout:60000});}
 await dropAlbum('#view-cards','album.pdf');await draftReady();
 eq(await page.evaluate(()=>[__imports.length,__db.project_cards.length,__syncs,__imageUploads.length,document.getElementById('cardEditorOverlay').style.display!=='none']),[0,0,0,0,true],'PDF drop fills only a draft: no database writes, uploads or sync until Save is clicked');
 const blocked=await page.evaluate(async()=>{const before=[__imports.length,__syncs,__imageUploads.length],value=document.getElementById('ce-area').value;setVal('ce-area','999999');const result=await saveCard();setVal('ce-area',value);return [result.qualityBlocked,JSON.stringify(before)===JSON.stringify([__imports.length,__syncs,__imageUploads.length]),document.getElementById('cardEditorOverlay').style.display!=='none'];});
 eq(blocked,[true,true,true],'Publication quality gate blocks inconsistent areas before uploads, database writes and site sync');
 await page.locator('#ce-save-btn').click();await page.waitForFunction(()=>__db.project_cards.length===1&&document.getElementById('cardEditorOverlay').style.display==='none');
 eq(await page.evaluate(()=>[__imports.length,__db.project_cards.length,__syncs,__db.project_cards[0].project_number]),[1,1,1,'00157-A'],'Explicit Save creates and syncs one imported card');
 eq(await page.evaluate(()=>JSON.stringify(__imports).includes('data:image')),false,'Only hosted card images, not PDF bytes, reach the database');
 eq(await page.evaluate(()=>__imageUploads.some(x=>x.mime==='image/png')&&__imageUploads.every(x=>x.mime===x.contentType&&(x.mime!=='image/png'||x.file.endsWith('.png')))),true,'Lossless plan PNGs keep their actual MIME type and extension in storage');
 await page.evaluate(()=>openCardEditor(null));await dropAlbum('#ce-pdf-import','renamed.pdf');await draftReady();
 eq(await page.evaluate(()=>[__imports.length,__db.project_cards.length,__syncs]),[1,1,1],'Repeated PDF still waits for an explicit Save');
 eq((await page.evaluate(()=>saveCard())).duplicate,true,'Explicit Save checks existing project');
 eq(await page.evaluate(()=>[__db.project_cards.length,__syncs]),[1,1],'Saving the same PDF does not create or sync a duplicate');
 await page.evaluate(()=>{const card=__db.project_cards[0];card.pdf_import_meta.sources.plans={};card.images[2]='https://example.invalid/legacy-plan.jpg';card.images[0]='https://example.invalid/owner-facade.jpg';card.title='Ручное название';card.price='99999';});
 await dropAlbum('#view-cards','same-album-clean-plans.pdf');await draftReady();
 eq(await page.evaluate(()=>__db.project_cards[0].images[2]),'https://example.invalid/legacy-plan.jpg','Reimport cannot update a stored plan before explicit Save');
 eq((await page.evaluate(()=>saveCard())).updatedPlans,true,'Explicit Save refreshes the matching older plan');
 eq(await page.evaluate(()=>{const c=__db.project_cards[0];return [__db.project_cards.length,c.title,c.price,c.images[0],c.images[2]!=='https://example.invalid/legacy-plan.jpg',c.pdf_import_meta.sources.plans.floor1.style,__syncs]}),[1,'Ручное название','99999','https://example.invalid/owner-facade.jpg',true,'arhittek-plan-12',2],'Confirmed reimport preserves manual price, title and facades');
 const foreign=fixture({number:'00157-A',floors:1,basement:false});await page.locator('#catalog-pdf-file').setInputFiles({name:'different-revision.pdf',mimeType:'application/pdf',buffer:foreign});await draftReady();await page.evaluate(()=>saveCard());
 eq(await page.evaluate(()=>[__db.project_cards[0].title,Object.keys(__db.project_cards[0].pdf_import_meta.sources.plans).length,__syncs]),['Ручное название',4,2],'A different PDF with the same project number cannot overwrite existing plans');
 const repaired=await read(fixture({retryPlan:true,number:'00011',floors:1,basement:false}));eq([!!repaired.images[2],repaired.sources.plan_review.floor1.attempts.map(a=>a.passed),repaired.sources.plans.floor1.quality.passed],[true,[false,true],true],'A failed plan is retried on the next actual source sheet and accepted only after quality review');
 const ranged=await read(fixture({number:'00003',floors:1,basement:false,padding:2*1024*1024}));eq([ranged.data.project_number,ranged.data.total_area,ranged.blocking],['00003','100,00',[]],'Multi-chunk PDF.js range is delivered in one complete callback');
 const labelled=await read(fixture({number:'00004',floors:1,basement:false,embeddedFacade:true}));eq([labelled.images[0]!==null,labelled.images[1]!==null,labelled.blocking], [true,true,[]],'Raster facades on textual pages are detected and cropped');
 const covered=await read(fixture({number:'00005',floors:1,basement:false,coverOnly:true}));eq([covered.sources.facades,covered.images[0]!==null,covered.blocking],[[1],true,[]],'Facade on the cover is not excluded by page number');
 await page.evaluate(()=>{window.__ocrSaved={ocr:CatalogOcr,tess:window.Tesseract};window.__recoveries=0;
  window.Tesseract={OEM:{LSTM_ONLY:1},createWorker:async()=>({terminate:async()=>{}})};
  window.CatalogOcr={...CatalogOcr,recognize:async(worker,canvas)=>{__recoveries++;const w=(text,x,y)=>({text,x0:x,x1:x+text.length*10,y0:y,y1:y+18});return {confidence:99,words:[w('№',100,50),w('Наименование',200,50),w('Площадь',canvas.width-180,50),...[['Спальня','20,00'],['С/У','5,00'],['Кухня гостиная','75,00']].flatMap(([n,a],i)=>[w(String(i+1),100,90+i*40),w(n,200,90+i*40),w(a,canvas.width-180,90+i*40)]),w('Итого',200,230),w('100,00',canvas.width-180,230)]}}};
 });
 const recovered=await read(fixture({number:'00006',floors:1,basement:false,mismatchArea:true}));
 eq([recovered.blocking,recovered.data.total_area,await page.evaluate(()=>__recoveries)],[[],'100,00',1],'Incomplete native table is recovered by targeted OCR instead of silently accepted');
 await page.evaluate(()=>{window.CatalogOcr=__ocrSaved.ocr;window.Tesseract={OEM:{LSTM_ONLY:1},createWorker:async()=>{throw Error('Isolated unavailable OCR')}};});
 const unavailable=await read(fixture({number:'00007',floors:1,basement:false,mismatchArea:true}));
 eq([unavailable.blocking.some(s=>s.includes('Не сходится')),unavailable.warnings.some(s=>s.includes('Не удалось повторно')),unavailable.images[2]!==null],[true,true,true],'Unavailable retry OCR preserves extracted draft and its real blockers');
 await page.evaluate(()=>{window.Tesseract=__ocrSaved.tess;});
 const compound=await read(fixture({number:'00008',floors:1,basement:false,compound:true}));
 eq([compound.sources.plans.floor1.style,compound.sources.plans.floor1.widthMm,compound.sources.plans.floor1.heightMm,compound.sources.plans.floor1.rooms],['arhittek-plan-12',12000,12000,3],'Styled plans retain source dimensions and room metadata');
 const geometry=await page.evaluate(async()=>{const image=new Image();image.src=__parsed.images[2];await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);const p=__parsed.sources.plans.floor1,b=p.sourceCrop,scale=p.layout.scale/2,left=p.layout.left/2,top=p.layout.top/2;const pixel=(x,y)=>Array.from(ctx.getImageData(Math.round((left+(x-b.x0)*scale)*2),Math.round((top+(y-b.y0)*scale)*2),1,1).data).slice(0,3);return {wall:pixel(75,200),room:pixel(150,150)}});
 eq(geometry.wall.every(n=>n<90)&&geometry.room.every(n=>n>220),true,'A filled PDF wall contour retains its interior hole instead of blacking out rooms');
 const unnamed=await read(fixture({number:'00009',floors:1,basement:false,noRoomNames:true}));eq([!!unnamed.images[2],unnamed.blocking.some(s=>s.includes('подписать'))],[false,true],'A plan with unverified room positions is blocked instead of publishing missing names');
 const undimensioned=await read(fixture({number:'00010',floors:1,basement:false,noDimensions:true}));eq([!!undimensioned.images[2],undimensioned.sources.plans.floor1.widthMm,undimensioned.warnings.some(s=>s.includes('без размеров'))],[true,null,true],'Unknown overall dimensions are not invented');
 const noVector=await page.evaluate(()=>CatalogPlan.prepare({pdfjs:{OPS:{}},page:{getOperatorList:async()=>({fnArray:[],argsArray:[]}),getViewport:()=>({transform:[1,0,0,1,0,0]})},info:{width:900,height:640,items:[],phrases:[],text:'',tables:[]},table:{rows:[]},key:'floor1'}));eq([noVector.ok,noVector.image],[false,undefined],'An unsupported scan cannot silently bypass clean-plan preparation');
 const skipped=await read(fixture({number:'00011',floors:1,basement:false,noVisual:true}));eq([skipped.excluded,skipped.exclusionReason,skipped.images.some(Boolean),skipped.blocking],[true,'no-visualization',false,[]],'Albums without facade visualizations are excluded before plan processing');
 const one=await read(fixture({number:'00002',floors:1,basement:false}));eq([one.data.floors,one.data.tags.includes('Цокольный этаж')],[1,false],'Legend alone cannot enable basement');
 await page.evaluate(()=>{openCardEditor();CatalogPdfImport.apply(__parsed);window.__importFailure=true;});
 const failed=await page.evaluate(()=>saveCard());eq(failed.ok,false,'Failed import reports failure');
 eq(await page.locator('#ce-num').inputValue(),'00002','Failed save preserves extracted draft');
 await page.evaluate(()=>{window.__importFailure=false;});eq((await page.evaluate(()=>saveCard())).ok,true,'Draft can retry saving');
 // A legacy card can privately read its existing album without changing plans or price.
 await page.evaluate(async()=>{
   const card=__db.project_cards[0];
   card.album_contents=null;
   await loadCards();
   openCardEditor(card.id);
 });
 const contentsInput=page.locator('#ce-contents-file');
 await contentsInput.setInputFiles({name:'other-revision.pdf',mimeType:'application/pdf',buffer:foreign});
 await page.waitForFunction(()=>document.getElementById('ce-contents-status').textContent.includes('не совпадает'));
 eq(await page.evaluate(()=>[ceContentsChanged,__db.project_cards[0].album_contents]),[false,null],'Another revision cannot fill a legacy card');
 await contentsInput.setInputFiles({name:'original.pdf',mimeType:'application/pdf',buffer:album});
 await page.waitForFunction(()=>ceContentsChanged);
 eq(await page.locator('#prev-album-contents dd').allTextContents(),r.data.album_contents.map(item=>item.count+' шт.'),'Composition-only reading shows the same sheet counts as a new import');
 eq(await page.evaluate(()=>__db.project_cards[0].album_contents),null,'The owner can review the composition before saving');
 eq((await page.evaluate(()=>saveCard())).ok,true,'A composition-only change saves');
 eq(await page.evaluate(()=>[__db.project_cards[0].album_contents,__db.project_cards[0].title,__db.project_cards[0].price]),[r.data.album_contents,'Ручное название','99999'],'Saving sheet counts keeps manual card fields');
 for(const width of [320,390]){
  await page.setViewportSize({width,height:844});await page.evaluate(()=>openCardEditor());
  eq(await page.locator('#cardEditorOverlay').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,'No editor overflow at '+width);
  eq(await page.locator('#cardEditorOverlay>div').evaluate(e=>getComputedStyle(e).overflowY),'auto','Editor enables native vertical scrolling at '+width);
  if(safari){await page.mouse.move(width/2,600);await page.mouse.wheel(0,650)}
  else{
   const cdp=await context.newCDPSession(page);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:width/2,y:700}]});
   for(let y=650;y>=200;y-=50)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:width/2,y}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await cdp.detach();
  }
  await page.waitForFunction(()=>document.querySelector('#cardEditorOverlay>div').scrollTop>100);
  passed++;
 }
 // Cancellation while PDF.js is reading must not modify a subsequent draft.
 await page.locator('#catalog-pdf-file').setInputFiles({name:'cancel.pdf',mimeType:'application/pdf',buffer:album});
 await page.evaluate(()=>{CatalogPdfImport.cancel();openCardEditor();setVal('ce-num','KEEP');});
 await page.waitForFunction(()=>!CatalogPdfImport.busyReading());
 eq(await page.locator('#ce-num').inputValue(),'KEEP','Cancelled import cannot fill another editor');
 const invalid=await page.evaluate(async()=>{try{await CatalogPdfImport.read(new File(['not PDF'],'bad.pdf'));return ''}catch(e){return e.message}});assert.match(invalid,/Выберите PDF/);passed++;
 if(process.env.CATALOG_REAL_PDF_DIR){
  const out=process.env.CATALOG_SCREENSHOTS||path.resolve(root,'../pdf-import-validation');fs.mkdirSync(out,{recursive:true});
  for(const file of fs.readdirSync(process.env.CATALOG_REAL_PDF_DIR).filter(x=>x.endsWith('.pdf'))){
   const actual=await read(path.join(process.env.CATALOG_REAL_PDF_DIR,file));const id=actual.data.project_number;
   assert(['13225','15226'].includes(id));eq(actual.blocking,[],'Real album '+id+' imports');
   const expected=id==='13225'?[2,'490,14',5,3]:[1,'185,23',3,2];eq([actual.data.floors,actual.data.total_area,actual.data.beds,actual.data.baths],expected,'Real album '+id+' matches checked room tables');
   const images=await page.evaluate(()=>__parsed.images);
   images.forEach((s,i)=>{if(s)fs.writeFileSync(path.join(out,id+'-'+i+'.jpg'),Buffer.from(s.split(',')[1],'base64'))});
   fs.writeFileSync(path.join(out,id+'-summary.json'),JSON.stringify(actual,null,2));
   console.log('REAL_ALBUM',id,JSON.stringify({data:actual.data,sources:actual.sources,warnings:actual.warnings}));
  }
 }
 eq(errors,[],'No browser JavaScript errors');console.log(JSON.stringify({passed,failed:[]}));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
