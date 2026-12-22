const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const script=fs.readFileSync('src/features/catalog/ocr-and-card-document.js','utf8'),markup=fs.readFileSync('src/features/catalog/share-sheet.html','utf8'),viewer=fs.readFileSync('src/features/catalog/viewer.html','utf8');
assert(viewer.match(/id="cardViewerPdfBtn"[^>]*style="display:none;/),'PDF is hidden before verified owner access');
assert(!/downloadCurrentCardPdf|createCatalogCardPdf|cardViewerPdfBtn|card-pdf-export/.test(fs.readFileSync('catalog.html','utf8')),'Shared catalogue has no PDF export');
const choices=[...markup.matchAll(/<option value="(\d+)"[^>]*>[^<]+<\/option>/g)].map(m=>Number(m[1]));for(const day of [0,2,3,4,5,6,7,14,30,90])assert(choices.includes(day));assert(/value="14" selected/.test(markup),'Existing default retained');
const elements=new Map(),el=id=>{if(!elements.has(id))elements.set(id,{style:{},value:'',dataset:{},classList:{add(){},contains(){return true}}});return elements.get(id);};
let owner=false,inserted=[],messages=[];const ctx={catalogAccessGeneration:0,Date,console,crypto:require('node:crypto'),session:{token:'test'},document:{getElementById:el},location:{origin:'https://example.test',pathname:'/index.html'},canEditCards:()=>owner,canExportCatalogPdf:()=>owner,showToast:s=>messages.push(s),shareLinkProjectId:null,renderShareLinks:async()=>{},sb:{from:()=>({insert:async payload=>{inserted.push(payload);return {error:null};}})},cardViewerList:[{id:'1'}],cardViewerIndex:0,buildCardHTML:()=>'<p>Card</p>'};vm.createContext(ctx);
// Use the same owner check and count logic as the app, even with cached orders.
const sales=fs.readFileSync('src/features/projects/catalog-sales.js','utf8');
ctx.isOwner=()=>owner;
ctx.state={projects:[{id:'a',catalog_card_id:'1',catalog_with_revision:true},
  {id:'b',catalog_card_id:'1'},{id:'deleted',catalog_card_id:'1',deleted_at:'2026-12-10'}]};
ctx.document.createElement=()=>({});
const counter=el('cardViewerCounter');
counter.append=span=>{counter.textContent+=' '+span.textContent;};
vm.runInContext(sales.slice(0,sales.indexOf('const projectSale=')),ctx);
vm.runInContext(script.slice(script.indexOf('function openCardViewerAt('),script.indexOf('function cardViewerNav(')),ctx);
for(const verified of [false,true,false]){
  owner=verified;
  ctx.openCardViewerAt(0);
  assert.equal(el('cardViewerPdfBtn').style.display,owner?'':'none');
  assert.equal(counter.textContent,owner?'1 / 1 2 продажи':'1 / 1');
  assert.doesNotMatch(el('cardViewerFrame').srcdoc,/продаж/);
}
vm.runInContext(script.slice(script.indexOf('let shareLinkProjectId='),script.indexOf('function copyShareUrl(')),ctx);
(async()=>{owner=true;el('sl-filter').value='2';el('sl-name').value='Client';for(const day of [0,2,3,4,5,6,7,14,30,90]){ctx.invalidateShareLink();el('sl-expires').value=String(day);const before=Date.now();await ctx.generateShareLink();const row=inserted.at(-1);assert.equal(row.floors_filter,'2');if(!day)assert.equal(row.expires_at,null);else assert(Math.abs(Date.parse(row.expires_at)-before-day*86400000)<1000,'Exact expiry '+day);}
const count=inserted.length;for(const invalid of ['1','-1','NaN','2.5','']){ctx.invalidateShareLink();el('sl-expires').value=invalid;await ctx.generateShareLink();}assert.equal(inserted.length,count,'Invalid expiry never creates an unintentional indefinite link');owner=false;el('sl-expires').value='2';const n=inserted.length;await ctx.generateShareLink();assert.equal(inserted.length,n,'Staff cannot create links');console.log('Catalogue: owner-only PDF UI and public exclusion, short share expiry and existing options passed');})().catch(e=>{console.error(e);process.exitCode=1;});
