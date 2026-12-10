const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');const root=path.resolve(__dirname,'..');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await context.addInitScript({path:path.join(__dirname,'mock.js')});
  await context.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.hostname==='app.test'){
    const file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));
    if(fs.existsSync(file))return route.fulfill({path:file,contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':undefined});
   }
   for(const [key,file]of [['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']])if(u.href.includes(key))return route.fulfill({path:path.join(root,'node_modules',file),contentType:'text/javascript'});
   return route.fulfill({body:'',contentType:'text/javascript'});
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://app.test');await page.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
  await page.evaluate(()=>{
   state.kpCatalog=[{id:'tariff',group_name:'Дизайн интерьера',name:'Стандарт',unit:'м²',rate:1600}];
   state.projects.push({id:'contract-project',name:'Квартира',area:100,price:200000,category_id:'design'});
   openContractsView();
  });
  await page.click('#ct-project-picker');await page.fill('#ct-project-search','Квартира');await page.locator('#ct-project-results button').filter({hasText:'Квартира'}).click();assert.equal(await page.inputValue('#ct-area'),'100');
  await page.selectOption('#ct-tariff','catalog:0');assert.equal(await page.inputValue('#ct-price'),'160000');
  await page.check('#ct-discount-mode');await page.fill('#ct-discount-pct','10');
  assert.equal(await page.inputValue('#ct-price'),'144000');
  assert.match(await page.locator('#ct-price-preview').innerText(),/100 м² × 1\s*440 ₽\/м² = 144\s*000 ₽/);
  await page.fill('#ct-number','TARIFF-1');await page.fill('#ct-client-name','Тестовый заказчик');
  await page.click('#ct-save-history');
  await page.waitForFunction(()=>__db.audit_log.some(r=>r.entity_type==='contract'&&r.changes.snapshot.new.number==='TARIFF-1'));
  const stored=await page.evaluate(()=>__db.audit_log.find(r=>r.entity_type==='contract').changes.snapshot.new);
  assert.equal(stored.price,144000);assert.equal(stored.pricing.area,100);assert.equal(stored.pricing.base_rate,1600);assert.equal(stored.pricing.discount_pct,10);
  assert.equal(await page.evaluate(()=>state.projects.find(p=>p.id==='contract-project').price),200000);
  await page.waitForFunction(()=>document.querySelector('[data-contract-history-id]'));
  await page.evaluate(()=>{state.kpCatalog[0].rate=9999;state.kpCatalog[0].name='Другой тариф';document.querySelector('#ct-new').click();document.querySelector('[data-contract-history-id]').click();});
  assert.equal(await page.inputValue('#ct-price'),'144000');assert.equal(await page.inputValue('#ct-rate'),'1600');
  // Capture the actual PDF renderer's text and the actual Word export Blob.
  await page.evaluate(()=>{
   const Original=window.jspdf.jsPDF;window.__pdfText=[];
   window.jspdf.jsPDF=function(...args){const doc=new Original(...args),text=doc.text.bind(doc);doc.text=function(value,...rest){window.__pdfText.push(String(value));return text(value,...rest);};doc.save=()=>{};return doc;};
   const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{window.__contractBlob=blob;return create(blob);};
   exportContractToPdf();exportContractToWord();
  });
  const exported=await page.evaluate(async()=>({pdf:__pdfText.join('\n'),word:await __contractBlob.text()}));
  for(const text of Object.values(exported)){
   assert.match(text,/Площадь объекта: 100 м²/);assert.match(text,/Стандарт/);assert.match(text,/Скидка: 10%/);assert.match(text,/1\s*440/);assert.match(text,/144\s*000/);
  }
  await page.uncheck('#ct-discount-mode');assert.equal(await page.inputValue('#ct-price'),'160000');
  await page.fill('#ct-area','80.25');await page.fill('#ct-rate','1234.56');await page.check('#ct-discount-mode');await page.fill('#ct-discount-pct','12.5');
  assert.equal(await page.inputValue('#ct-price'),'86689.26');
  await page.evaluate(()=>{__pdfText=[];exportContractToPdf();exportContractToWord();});
  const decimals=await page.evaluate(async()=>[__pdfText.join('\n'),await __contractBlob.text()]);
  decimals.forEach(text=>assert.match(text,/86\s*689,26/));
  await page.fill('#ct-discount-pct','101');
  const before=await page.evaluate(()=>__writes.length);await page.click('#ct-save-history');
  assert.equal(await page.evaluate(()=>__writes.length),before);assert.equal(await page.inputValue('#ct-price'),'');
  // Legacy saved documents keep their total and never inherit a new draft's tariff.
  await page.evaluate(()=>{
   const old=__db.audit_log.find(r=>r.entity_type==='contract');delete old.changes.snapshot.new.pricing;old.changes.snapshot.new.price=87654;
   openContractsView();
  });
  await page.waitForFunction(()=>document.querySelector('[data-contract-history-id]'));
  await page.locator('[data-contract-history-id]').first().click();
  assert.equal(await page.inputValue('#ct-price'),'87654');assert.equal(await page.inputValue('#ct-tariff'),'manual');assert.equal(await page.inputValue('#ct-area'),'');
  for(const width of [360,390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);}

  // Two clients keep separate terms after reopening and in both exports.
  await page.evaluate(()=>{
   state.companyInfo={full_name:'ООО «Тест ARHITTEK»',inn:'2014000000',legal_address:'г. Грозный, ул. Юридическая, 1',office_address:'г. Грозный, ул. Офисная, 2'};
  });
  await page.click('#ct-new');
  await page.click('#contract-type [data-value="st"]');
  await page.fill('#ct-number','BUILD-A');
  await page.fill('#ct-client-name','Тестовый заказчик А');
  await page.fill('#ct-object','Ремонт тестовой квартиры');
  await page.fill('#ct-price','125000');
  await page.fill('#ct-advance-pct','0');
  await page.fill('#ct-start','2026-12-10');
  await page.fill('#ct-end','2027-01-20');
  await page.click('#ct-terms-editor summary');
  await page.selectOption('#ct-term-section','payment');
  assert.match(await page.inputValue('#ct-term-text'),/Оплата производится без аванса/);
  assert.match(await page.inputValue('#ct-term-text'),/учитываются отдельно/);
  await page.selectOption('#ct-term-section','acceptance');
  const custom='5.1. Приёмка в субботу. Проверка <отделки> по акту.';
  await page.fill('#ct-term-text',custom);
  await page.click('#ct-save-history');
  await page.waitForFunction(()=>!document.querySelector('#ct-save-history').disabled && document.querySelector('#ct-history-list').textContent.includes('BUILD-A'));
  const drafts=()=>page.evaluate(()=>__db.audit_log.filter(row=>row.entity_type==='contract').map(row=>row.changes.snapshot.new));
  assert.equal((await drafts()).find(s=>s.number==='BUILD-A').terms.acceptance,custom);
  assert.equal((await drafts()).find(s=>s.number==='BUILD-A').advance_pct,0);

  await page.click('#ct-new');
  await page.click('#contract-type [data-value="st"]');
  await page.fill('#ct-number','BUILD-B');
  await page.fill('#ct-client-name','Тестовый заказчик Б');
  await page.fill('#ct-object','Ремонт тестовой квартиры');
  await page.click('#ct-terms-editor summary');
  await page.selectOption('#ct-term-section','acceptance');
  assert.doesNotMatch(await page.inputValue('#ct-term-text'),/Приёмка в субботу/);
  await page.click('#ct-save-history');
  await page.waitForFunction(()=>!document.querySelector('#ct-save-history').disabled && document.querySelector('#ct-history-list').textContent.includes('BUILD-B'));

  async function openSaved(number) {
   await page.locator('#ct-history-list [data-contract-history-id]').filter({hasText:number}).click();
   await page.click('#ct-terms-editor summary');
   await page.selectOption('#ct-term-section','acceptance');
  }
  await openSaved('BUILD-A');
  assert.equal(await page.inputValue('#ct-term-text'),custom);
  await page.evaluate(()=>{__pdfText=[];exportContractToPdf();exportContractToWord();});
  const constructionExport=await page.evaluate(async()=>({pdf:__pdfText.join('\n'),word:await __contractBlob.text()}));
  assert.match(constructionExport.pdf,/Приёмка в субботу.*<отделки>/);
  assert.match(constructionExport.word,/Приёмка в субботу.*&lt;отделки&gt;/);
  for(const output of Object.values(constructionExport)){
   assert.match(output,/Юридическая, 1/);
   assert.doesNotMatch(output,/Офисная, 2/);
  }
  await page.click('#ct-term-reset');
  assert.match(await page.inputValue('#ct-term-text'),/мотивированные замечания/);
  await page.click('#ct-save-history');
  await page.waitForFunction(()=>!document.querySelector('#ct-save-history').disabled);
  assert.deepEqual((await drafts()).find(s=>s.number==='BUILD-A').terms,{});
  assert.equal((await drafts()).filter(s=>/^BUILD-[AB]$/.test(s.number)).length,2);
  await page.evaluate(()=>{
   const row=__db.audit_log.find(r=>r.changes?.snapshot?.new?.number==='BUILD-A');
   row.created_at='2026-12-09T15:00:00Z';
   row.changes.snapshot.new.terms={acceptance:'Условия сохранены на другом устройстве.'};
  });
  await page.fill('#ct-term-text','Локальная правка прежней версии.');
  await page.click('#ct-save-history');
  await page.waitForFunction(()=>!document.querySelector('#ct-save-history').disabled);
  assert.equal((await drafts()).find(s=>s.number==='BUILD-A').terms.acceptance,'Условия сохранены на другом устройстве.');
  for(const [width,height] of [[320,740],[390,844],[430,932],[844,390],[1440,900]]){
   await page.setViewportSize({width,height});
   assert.ok(await page.locator('#ct-terms-editor').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   assert.ok(await page.locator('#ct-term-text').isVisible());
  }

  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{
   state.projects.push({
    id:'markup-site',name:'Ремонт по открытой наценке',category_id:'build',price:125000,
    client_name:'Тестовый заказчик В',start_date:'2026-12-10',end_date:'2027-01-20'
   });
   state.financialJournal = {...state.financialJournal, workspace:{
    ...state.financialJournal?.workspace, construction_fee_percentage_terms:{'markup-site':12.5}
   }};
   openContractsView();
  });
  assert.equal(await page.locator('#ct-tariff option[value="markup"]').count(),0);
  await page.click('#ct-project-picker');
  await page.fill('#ct-project-search','Ремонт по открытой наценке');
  await page.locator('#ct-project-results button').filter({hasText:'Ремонт по открытой наценке'}).click();
  await page.selectOption('#ct-tariff','markup');
  assert.equal(await page.inputValue('#ct-markup-pct'),'12.5');
  assert.equal(await page.inputValue('#ct-price'),'125000');
  await page.fill('#ct-number','BUILD-MARKUP');
  await page.fill('#ct-advance-pct','100');
  for (const invalidRate of ['', '101', '12.345']) {
   await page.fill('#ct-markup-pct',invalidRate);
   assert.equal(await page.evaluate(()=>validateContractPricing()),false);
  }
  await page.fill('#ct-markup-pct','0');
  assert.equal(await page.evaluate(()=>validateContractPricing()),true);
  await page.fill('#ct-markup-pct','12.5');
  await page.click('#ct-save-history');
  await page.waitForFunction(()=>!document.querySelector('#ct-save-history').disabled && document.querySelector('#ct-history-list').textContent.includes('BUILD-MARKUP'));
  const markupDraft = (await drafts()).find(s=>s.number==='BUILD-MARKUP');
  assert.deepEqual(markupDraft.pricing,{mode:'markup',area:null,markup_pct:12.5});
  assert.equal(markupDraft.price,125000);
  await page.evaluate(()=>{
   state.financialJournal.workspace.construction_fee_percentage_terms['markup-site']=20;
   document.querySelector('#ct-new').click();
  });
  await openSaved('BUILD-MARKUP');
  await page.selectOption('#ct-term-section','payment');
  assert.equal(await page.inputValue('#ct-markup-pct'),'12.5');
  assert.match(await page.inputValue('#ct-term-text'),/12,5% сверх подтверждённых фактических расходов/);
  await page.evaluate(()=>{__pdfText=[];exportContractToPdf();exportContractToWord();});
  const markupExport=await page.evaluate(async()=>[__pdfText.join('\n'),await __contractBlob.text()]);
  for(const exportedText of markupExport){
   const output = exportedText.replace(/\s+/g,' ');
   assert.match(output,/12,5% сверх подтверждённых фактических расходов/);
   assert.match(output,/ориентировочной сметы/i);
   assert.doesNotMatch(output,/руб\.\./);
   assert.match(output,/возвраты и зачёты поставщиков/);
   assert.match(output,/7 календарных дней после подписания итогового акта/);
   assert.doesNotMatch(output,/Остаток по договору составляет/);
  }
  const customerPayment = 'Индивидуальные условия оплаты заказчика.';
  await page.fill('#ct-term-text',customerPayment);
  await page.evaluate(()=>{window.confirm=()=>false;});
  await page.selectOption('#ct-tariff','manual');
  assert.equal(await page.inputValue('#ct-tariff'),'markup');
  assert.equal(await page.inputValue('#ct-term-text'),customerPayment);
  await page.evaluate(()=>{window.confirm=()=>true;});
  await page.selectOption('#ct-tariff','manual');
  assert.equal(await page.inputValue('#ct-tariff'),'manual');
  assert.match(await page.inputValue('#ct-term-text'),/Согласованная цена работ/);
  assert.deepEqual(errors,[]);
  console.log('Contract pricing, open markup, legacy documents, both exports and responsive editor passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
