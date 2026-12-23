const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(process.env.TEST_APP_ROOT||path.join(__dirname,'..'));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'],headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.addInitScript({path:path.join(__dirname,'mock.js')});
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.hostname==='app.test'){
   const f=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));
   if(fs.existsSync(f))return route.fulfill({path:f,contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':undefined});
  }
  for(const [key,file] of [['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']])if(u.href.includes(key))return route.fulfill({path:path.join(root,'node_modules',file),contentType:'text/javascript'});
  return route.fulfill({body:'',contentType:'text/javascript'});
 });
 try{
  const page=await context.newPage();
  await page.goto('https://app.test/');
  await page.waitForFunction(()=>typeof loadAll==='function' && state.financialDataReady);
  await page.evaluate(()=>{state.kpCatalog=[{id:'sample',name:'Проект',unit:'м²',rate:450}];openKpView();resetKpForm();});
  const nums=page.locator('#kpServicesList input[type=number]');
  await nums.nth(0).fill('288');await nums.nth(0).press('Tab');
  await nums.nth(1).fill('300');
  assert.match(await page.locator('.kp-saving strong').innerText(),/43\s200/);
  assert.equal(await page.locator('#kp-tariff-saving-row').isVisible(),true);
  assert.equal(await page.locator('#kp-extra-discount-row').isVisible(),false);
  await page.locator('#kp-advance-percent').selectOption('100');
  await page.locator('#kp-comment').fill('Два варианта планировки.\nВключён выезд.');
  assert.match(await page.locator('.kp-saving span').innerText(),/150 ₽\/м² · 33,33%/);
  await page.locator('#kpSaveBtn').click();
  await page.waitForFunction(()=>__db.kp_forms?.length && !kpSaveInFlight);
  await page.evaluate(()=>{const saved=__db.kp_forms[0];resetKpForm();loadKpForm(saved);});
  const info=await page.evaluate(()=>{const d=getKpData();return [d.services[0].listRate,d.services[0].rate,d.services[0].qty,d.subtotal,d.advance,d.remainder,kpRowSummary(__db.kp_forms[0]),d.comment];});
  assert.deepEqual(info,[450,300,288,86400,86400,0,86400,'Два варианта планировки.\nВключён выезд.']);
  await page.evaluate(()=>{state.companyInfo={legal_address:"Юридическая улица, 1",office_address:"Офисная улица, 14"};});
  const pdf=await page.evaluate(()=>{let pdf;window.jspdf.jsPDF.API.save=function(){pdf=Array.from(new Uint8Array(this.output('arraybuffer')));};exportKpToPdf();return pdf;});
  const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=pdfjs.getDocument({data:Uint8Array.from(pdf),useSystemFonts:true});
  const doc=await task.promise;
  const parts=[];for(let i=1;i<=doc.numPages;i++)parts.push(...(await (await doc.getPage(i)).getTextContent()).items.map(x=>x.str));
  const content=parts.join(' ').replace(/\s+/g,' ');
  for(const str of ['450 руб./м²','300 руб./м²','129 600 руб.','Скидка на тарифы:','43 200 руб.','86 400 руб.','Оплата (100%):','Остаток:','Два варианта планировки.','Включён выезд.'])assert.ok(content.includes(str),str+' missing from PDF: '+content);
  assert.ok(content.includes('Фактический адрес: Офисная улица, 14'));
  assert.match(content,/Срок действия:\s+7 дней с даты КП\s+№/);
  assert.ok(!content.includes('Юридическая улица'));
  assert.equal(await page.evaluate(()=>companyDocumentAddress()),'Юридическая улица, 1');
  await task.destroy();
  const rows=await page.evaluate(()=>{let rows;XLSX.writeFile=book=>rows=XLSX.utils.sheet_to_json(book.Sheets['КП'],{header:1});exportKpToXlsx();return rows;});
  assert.deepEqual(rows.find(r=>r[0]===1),[1,'Проект',288,'м²',450,300,86400]);
  assert.deepEqual(rows.find(r=>r[0]==='Комментарий'),['Комментарий',info.at(-1)]);
  assert.ok(rows.some(r=>r[0]==='Фактический адрес'&&r[1]==='Офисная улица, 14'));
  assert.deepEqual(rows.filter(r=>r[0]==='Срок действия'),[['Срок действия','7 дней с даты КП']]);
  assert.ok(!JSON.stringify(rows).includes('Юридическая улица'));
  assert.ok(rows.some(r=>r[5]==='Скидка на тарифы:'&&r[6]===-43200));
  assert.ok(rows.some(r=>r[5]==='Стоимость до скидок:'&&r[6]===129600));
  assert.ok(rows.some(r=>r[5]==='Оплата (100%):'&&r[6]===86400));
  assert.ok(rows.some(r=>r[5]==='Остаток:'&&r[6]===0));
  // With optional schedule fields filled, the validity row stays directly
  // after Начало работ and before the table. It must not be duplicated.
  await page.locator('#kp-deadline').fill('14 дней');
  await page.locator('#kp-start').fill('С момента внесения аванса');
  const scheduledPdf=await page.evaluate(()=>{let pdf;window.jspdf.jsPDF.API.save=function(){pdf=Array.from(new Uint8Array(this.output('arraybuffer')));};exportKpToPdf();return pdf;});
  const scheduledTask=pdfjs.getDocument({data:Uint8Array.from(scheduledPdf),useSystemFonts:true});
  const scheduledDoc=await scheduledTask.promise;
  const firstPage=await scheduledDoc.getPage(1);
  const items=(await firstPage.getTextContent()).items;
  const headerText=items.map(x=>x.str).join(' ').replace(/\s+/g,' ');
  assert.match(headerText,/Начало работ:\s+С момента внесения аванса\s+Срок действия:\s+7 дней с даты КП\s+№/);
  const label=items.find(i=>i.str==='Срок действия:');
  const value=items.find(i=>i.str==='7 дней с даты КП');
  const heading=items.find(i=>i.str==='№');
  assert.ok(label&&value&&heading);
  assert.ok(label.transform[4]+label.width<value.transform[4],'validity label overlaps value');
  assert.ok(Math.abs(label.transform[5]-value.transform[5])<1,'validity row must align');
  assert.ok(label.transform[5]-heading.transform[5]>12,'validity row must not overlap table');
  if(process.env.KP_TEST_PDF)fs.writeFileSync(process.env.KP_TEST_PDF,Buffer.from(scheduledPdf));
  await scheduledTask.destroy();
  await page.locator('#kp-discount-value').fill('10');
  assert.equal(await page.locator('#kp-extra-discount-row').isVisible(),true);
  assert.deepEqual(await page.evaluate(()=>{const d=getKpData();return [d.total,d.advance,d.remainder]}),[77760,77760,0]);
  assert.deepEqual(await page.evaluate(()=>{loadKpForm({id:'old',services:[{qty:1,customRate:99.99,snapshot:{name:'Тест',rate:450,unit:'м²'}}]});const d=getKpData();return [d.comment,d.advancePercent,d.advance,d.remainder]}),['',50,50,49.99]);
  console.log('КП: скидка за м², сохранение, старые КП, 50/100%, PDF и Excel — пройдено');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
