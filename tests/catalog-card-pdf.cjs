const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{chromium,webkit}=require('playwright');
(async()=>{const engine=process.env.CATALOG_BROWSER==='webkit'?webkit:chromium;const browser=await engine.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,headless:true,args:engine===chromium?['--no-sandbox']:[]});try{
const page=await browser.newPage();await page.goto('about:blank');
await page.addScriptTag({path:require.resolve('jspdf/dist/jspdf.umd.min.js')});await page.addScriptTag({path:path.join(path.dirname(require.resolve('jspdf-autotable')),'jspdf.plugin.autotable.min.js')});
for(const file of ['catalog-floors.js','src/features/catalog/card-pdf-export.js'])await page.addScriptTag({path:path.resolve(file)});
const fonts=fs.readFileSync('index.html','utf8'),regular=fonts.match(/const ROBOTO_REGULAR_B64\s*=\s*"([^"]+)"/),bold=fonts.match(/const ROBOTO_BOLD_B64\s*=\s*"([^"]+)"/);
assert(regular&&bold,'Production Cyrillic font data exists');
await page.evaluate(({regular,bold})=>{window.registerPdfFonts=doc=>{for(const [style,data]of [['normal',regular],['bold',bold]]){doc.addFileToVFS(style+'.ttf',data);doc.addFont(style+'.ttf','Roboto',style);}doc.setFont('Roboto');};},{regular:regular[1],bold:bold[1]});
await page.evaluate(()=>{window.isOwner=()=>true;});
const result=await page.evaluate(async()=>{
const c=document.createElement('canvas');c.width=600;c.height=400;c.getContext('2d').fillRect(20,20,500,300);const img=c.toDataURL();
const card={id:'unchanged',project_number:'0017',title:'Семейный дом',album_contents:[{name:'Фасады',count:4},{name:'Визуализации',count:6}],floors:3,total_area:'200,25',price:'24030',tags:['Цокольный этаж'],images:[img,img,img,img,img,img],expl1:Array.from({length:45},(_,i)=>({name:'Комната '+i,area:'5,00'})),expl2:[{name:'Спальня',area:'20'}],expl3:[],expl_basement:[]};const before=JSON.stringify(card),{doc}=await createCatalogCardPdf(card);return {before,after:JSON.stringify(card),pages:doc.internal.getNumberOfPages(),bytes:Array.from(new Uint8Array(doc.output('arraybuffer'))),prices:[CatalogFloors.price({total_area:'1 234,56',price:'0'},120),CatalogFloors.price({total_area:'200',price:'89 000'},120),CatalogFloors.price({total_area:'?',price:''},120),CatalogFloors.priceText({price:0})]};});
assert.equal(result.before,result.after);assert(result.pages>=4,'All four levels and overflow schedule exported');assert.deepEqual(result.prices,[98765,89000,null,'Цена по запросу']);assert.equal(Buffer.from(result.bytes).subarray(0,4).toString(),'%PDF');
const layouts=await page.evaluate(async()=>{const results=[];for(const [floors,basement]of [[1,false],[1,true],[2,false],[2,true],[3,false],[3,true]]){const card={floors,tags:basement?['Цокольный этаж']:[],images:[],price:'10000'},before=JSON.stringify(card),{doc}=await createCatalogCardPdf(card);results.push({floors,basement,pages:doc.internal.getNumberOfPages(),width:doc.internal.pageSize.getWidth(),height:doc.internal.pageSize.getHeight(),unchanged:before===JSON.stringify(card)});}return results;});
for(const layout of layouts){assert.equal(layout.pages,1+Math.ceil((layout.floors+Number(layout.basement))/2));assert(Math.abs(layout.width-420)<.01&&Math.abs(layout.height-297)<.01,'Every sheet is A3 landscape');assert(layout.unchanged);}
// Parse the produced PDF independently to verify Cyrillic text and floor inclusion.
const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs'),pdf=await pdfjs.getDocument({data:Uint8Array.from(result.bytes),useSystemFonts:true}).promise;let text='';for(let i=1;i<=pdf.numPages;i++)text+=(await (await pdf.getPage(i)).getTextContent()).items.map(x=>x.str).join(' ');
for(const label of ['Семейный дом','Спальня','Цокольный этаж','3-й этаж','Комната 44','24 030','Состав проекта','Фасады','4 шт.','Визуализации','6 шт.'])assert(text.replace(/\s+/g,' ').includes(label),label);
await page.evaluate(()=>{window.fetch=async()=>{throw Error('offline');};});await assert.rejects(()=>page.evaluate(()=>createCatalogCardPdf({floors:1,images:['https://broken.test/image.png']})),/PDF не сохранён/);
await page.setViewportSize({width:320,height:700});await page.setContent(fs.readFileSync('src/features/catalog/viewer.html','utf8'));await page.evaluate(()=>{document.getElementById('cardViewerOverlay').style.display='flex';document.getElementById('cardViewerEditBtn').style.display='';document.getElementById('cardViewerPdfBtn').style.display='';document.getElementById('cardViewerCounter').textContent='53 / 53';});assert(await page.locator('#cardViewerPdfBtn').isVisible());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=320),true,'Download button fits mobile header');
await page.evaluate(()=>{
  window.cardViewerList=[{id:'test',project_number:'0101',floors:1,images:[]}];window.cardViewerIndex=0;
  window.showToast=()=>{};window.shareCalls=0;
  Object.defineProperties(navigator,{canShare:{value:()=>true},share:{value:()=>{window.shareCalls++;}}});
});
const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#cardViewerPdfBtn').click()]);
assert.equal(download.suggestedFilename(),'ARHITTEK-0101.pdf');
assert.equal(fs.readFileSync(await download.path()).subarray(0,4).toString(),'%PDF');
assert.equal(await page.evaluate(()=>window.shareCalls),0);
console.log('Card PDF: Cyrillic, all floors, multi-page schedules, price parsing, immutable data and failed image handling passed');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1)});
