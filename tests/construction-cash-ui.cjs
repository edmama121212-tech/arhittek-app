const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(process.env.TEST_APP_ROOT||path.join(__dirname,'..'));
// Every read/write and file request stays in the isolated fixture transport.
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'],headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 await context.addInitScript({path:path.join(__dirname,'mock.js')});
 await context.route('**/*',route=>{
  const u=new URL(route.request().url());
  if(u.hostname==='app.test'){
   const file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));
   if(fs.existsSync(file))return route.fulfill({path:file,contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':undefined});
  }
  for(const [key,file]of[['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']])if(u.href.includes(key))return route.fulfill({path:path.join(root,'node_modules',file),contentType:'text/javascript'});
  return route.fulfill({body:'',contentType:'text/javascript'});
 });
 const page=await context.newPage(),results=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 async function fresh(){
  await page.goto('https://app.test/');await page.waitForFunction(()=>typeof loadAll==='function'&&state.financialDataReady);
  await page.evaluate(async()=>{
   __db.projects=[{id:'build-a',name:'Тестовый ремонт',category_id:'build',status_id:'active',price:1000000,advance:999999,balance:999999,employee_id:'architect',fee_percent:15,fee_base:'expenses',created_at:'2026-10-10T10:00:00Z',updated_at:'2026-10-10T10:00:00Z'}];
   __db.ledger_entries=[{id:'receipt-a',project_id:'build-a',type:'construction_budget',amount:100000,entry_date:'2026-10-10',created_at:'2026-10-10T10:00:00Z'}];
   __db.invoices=[];__db.expense_photos=[];await loadAll();__writes=[];
  });
 }
 async function fundedSite(){
  await fresh();
  await page.evaluate(async()=>{
   __journal={version:1,active:true,revision:12,operations:[],balances:{
    'project:build-a':100.25,'costs:build-a':20.5,'team:build-a:architect':7000,
    'project:build-b':50000,'costs:build-b':6000,reserve:900000
   }};
   await loadAll();__writes=[];
  });
 }
 async function check(name,fn,expected,args){try{const actual=await page.evaluate(fn,args);assert.deepEqual(actual,expected);results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:e.message});}}
 await fresh();
 await check('The project card shows available site money, separately from its contract price',()=>{
  state.ledger.push({id:'cash-cost',project_id:'build-a',type:'expense',amount:30000,entry_date:'2026-10-11'});
  openProjectSheet('build-a');
  const values=[document.querySelector('label[for="pf-balance"]').textContent,document.getElementById('pf-advance').value,document.getElementById('pf-balance').value,
    ...Array.from(document.querySelectorAll('#project-glance .project-metric span'),el=>el.textContent)];
  closeProjectSheet();return values;
 },['Деньги на объекте, ₽','100000','70000','Получено от клиента','Деньги на объекте']);
 await fresh();
 await check('A customer refund reduces site cash without becoming a markup expense',()=>{
  state.ledger.push({id:'customer-refund',project_id:'build-a',type:'client_refund',amount:5000,entry_date:'2026-10-11'});
  const f=getConstructionFinancials(state.projects[0]);return[f.balance,f.cashOutgoing,f.directCosts,f.companyMarkupAmount];
 },[95000,5000,0,0]);
 await fresh();
 await check('Transfers, refunds and company-fee spending do not create a second markup',()=>{
  for(const [index,purpose]of ['client_refund','cash_handover','company_fee_expense'].entries())state.ledger.push({id:'non-cost-'+index,project_id:'build-a',type:'expense',purpose,amount:1000,entry_date:'2026-10-11'});
  state.ledger.push({id:'fee-funded',project_id:'build-a',type:'expense',funding_source:'company_fee',amount:1000,entry_date:'2026-10-11'});
  const f=getConstructionFinancials(state.projects[0]);return[f.balance,f.cashOutgoing,f.directCosts,f.companyMarkupAmount];
 },[96000,4000,0,0]);
 await fresh();
 await check('An unpaid invoice is a commitment, not a cash payment',()=>{
  state.invoices=[{id:'bill-a',project_id:'build-a',item_type:'Материал',amount:40000,invoice_date:'2026-10-10'}];const f=getConstructionFinancials(state.projects[0]);return[f.received,f.cashOutgoing,f.balance,f.unpaidInvoices,f.directCosts];
 },[100000,0,100000,40000,40000]);
 await check('A partial invoice payment spends cash once and leaves the unpaid remainder',()=>{
  state.ledger.push({id:'pay-a',project_id:'build-a',type:'project_expense',amount:10000,entry_date:'2026-10-11',description:'[invoice-payment:bill-a]'});const f=getConstructionFinancials(state.projects[0]);return[f.cashOutgoing,f.balance,f.unpaidInvoices,f.directCosts];
 },[10000,90000,30000,40000]);
 await fresh();
 await check('Paid invoices preserve the precise cash shortage in accounting',()=>{
  const project=state.projects[0];project.fee_percent=0;
  const items=[600.08,400].map((amount,i)=>({id:'sample-'+i,project_id:project.id,amount,item_type:'Материал',invoice_date:'2026-10-10'}));
  state.invoices=items;
  state.ledger=[{type:'advance',amount:1000,project_id:project.id,entry_date:'2026-10-10'}];
  const unpaid=getConstructionFinancials(project);
  state.ledger.push(...items.map(item=>({id:'pay-'+item.id,type:'project_expense',amount:item.amount,project_id:project.id,entry_date:'2026-10-10',description:'[invoice-payment:'+item.id+']'})));
  const paid=getConstructionFinancials(project);openObjectView(project.id);
  const labels=[...document.querySelectorAll('#objSummary .fee-row .fl')].map(e=>e.textContent);
  const displayedBalance=document.querySelectorAll('#objSummary .fee-row .fv')[labels.indexOf('Остаток бюджета объекта')].textContent;
  const row=buildExportRows()['Проекты'][0];
  return [unpaid.cashRemaining,unpaid.cashOverspend,unpaid.advanceShortfall,paid.cashRemaining,paid.cashOverspend,paid.unpaidInvoices,
    labels,paid.budgetRemaining,displayedBalance,row['Остаток'],row['Перерасход по объекту']];
 },[1000,0,0.08,0,0.08,0,['Поступления в бюджет','Потрачено из бюджета','Сумма накладных','Сумма работ','Остаток бюджета объекта','Начислено гонорара','Полученный гонорар','Осталось выплатить'],-0.08,'-0,08 ₽',-0.08,0.08]);
 await fresh();
 await check('A one-kopeck mismatch is caught and arithmetic noise is ignored',()=>{
  const p=state.projects[0];state.ledger=[];state.invoices=[{project_id:p.id,item_type:'Материал',amount:0.1},{project_id:p.id,item_type:'Работа',amount:0.2}];
  p.expenses=0.1+0.2;
  const clean=!buildObjectAuditHtml(p.id).includes('(не совпадает)');
  p.expenses=0.29;
  return [clean,buildObjectAuditHtml(p.id).includes('(не совпадает)'),auditFinancialIntegrity().some(issue=>issue.includes('прямыми расходами'))];
 },[true,true,true]);
 await fresh();
 await check('An ordinary expense without an invoice reduces cash and direct project costs',()=>{
  state.ledger.push({id:'ordinary-cost',project_id:'build-a',type:'expense',amount:8000,entry_date:'2026-10-11'});const p=state.projects[0],f=getConstructionFinancials(p);return[f.balance,f.directCosts,getProjectExpenses(p)];
 },[92000,8000,8000]);
 await check('A supplier payment without a payee is a direct cost; payroll is separate',()=>{
  state.ledger.push({id:'supplier-payment',project_id:'build-a',type:'payment',amount:2000,entry_date:'2026-10-11'},{id:'team-payment',project_id:'build-a',type:'payment',payee_employee_id:'architect',amount:3000,entry_date:'2026-10-11'});const f=getConstructionFinancials(state.projects[0]);return[f.balance,f.directCosts];
 },[87000,10000]);
 await fresh();
 await check('Accrued work does not debit cash; each actual outgoing type does',()=>{
  state.ledger.push({id:'accrual',project_id:'build-a',type:'role_payout',amount:20000,payee_employee_id:'architect',entry_date:'2026-10-11'});
  const before=getConstructionFinancials(state.projects[0]).balance;
  for(const type of ['expense','project_expense','payment','withdrawal','fee_payment','salary_payment'])state.ledger.push({id:'out-'+type,project_id:'build-a',type,amount:1000,entry_date:'2026-10-11'});
  state.ledger.push({id:'imported',project_id:'build-a',type:'project_expense',amount:50000,entry_date:'2026-10-11',description:'Ранее внесённые расходы'});const f=getConstructionFinancials(state.projects[0]);return[before,f.balance,f.cashOutgoing,f.rolePayouts];
 },[100000,94000,6000,20000]);
 await fresh();
 await check('Direct client payment with an unusual invoice type never adds company cash',()=>{
  state.invoices=[{id:'client-bill',project_id:'build-a',item_type:'Прочее',amount:30000,invoice_date:'2026-10-10',paid_by_client:true}];const p=state.projects[0],f=getConstructionFinancials(p);return[f.received,f.directPaid,f.balance,f.otherTotal,getProjectExpenses(p),f.unpaidInvoices];
 },[100000,30000,100000,30000,30000,0]);
 await check('Deleted and future cash operations do not change today cash',()=>{
  state.ledger.push({id:'deleted',project_id:'build-a',type:'expense',amount:7000,entry_date:'2026-10-11',deleted_at:'2026-10-12'},{id:'future-out',project_id:'build-a',type:'withdrawal',amount:9000,entry_date:'2099-01-01'},{id:'future-in',project_id:'build-a',type:'advance',amount:11000,entry_date:'2099-01-01'});return getConstructionFinancials(state.projects[0]).balance;
 },100000);
 await check('A pending insert or cancellation uses its provided ledger snapshot',()=>{
  const p=state.projects[0],override=[{id:'override-in',project_id:p.id,type:'advance',amount:50000,entry_date:'2026-10-10'},{id:'override-out',project_id:p.id,type:'withdrawal',amount:7000,entry_date:'2026-10-11'}];return[getConstructionFinancials(p,override).balance,getConstructionFinancials(p,override.slice(0,1)).balance];
 },[43000,50000]);
 await check('Invoice payment in another project cannot settle this invoice',()=>{
  const invoice={id:'same-marker',project_id:'build-a',amount:20000};return ARHITTEKCash.invoicePaymentState({ledger:[{id:'foreign',project_id:'build-b',type:'project_expense',amount:20000,entry_date:'2026-10-11',description:'[invoice-payment:same-marker]'}]},invoice).remaining;
 },20000);
 await check('Export and expected funding derive from cash history, not stale stored counters',()=>{
  const p=state.projects[0],row=buildExportRows()['Проекты'][0];return[row['Аванс'],row['Остаток'],ARHITTEKCash.expected(p)];
 },[100000,100000,900000]);
 await fresh();
 await check('Company 15% uses documented costs, independently of employee accruals and planned budget',()=>{
  state.invoices=[{id:'cost-bill',project_id:'build-a',item_type:'Материал',amount:40000,invoice_date:'2026-10-10'}];state.ledger.push({id:'work-accrual',project_id:'build-a',type:'role_payout',amount:50000,payee_employee_id:'visual',entry_date:'2026-10-11'});
  openObjectView('build-a');const p=state.projects[0],fin=getConstructionFinancials(p);
  return[getProjectFee(p).feeAmount,fin.companyMarkupAmount,fin.totalWithMarkup,fin.directCosts,__writes.length];
 },[0,6000,46000,40000,0]);
 await check('The object and exports show both document totals while the construction list shows cash figures',async()=>{
  state.financialJournal={active:true,workspace:{construction_cash_by_project:{'build-a':-3210.54},construction_fees_received:{'build-a':827},construction_fee_agreements:{'build-a':1200}}};
  state.invoices.push({id:'work-bill',project_id:'build-a',item_type:'Работа',amount:1750.25,invoice_date:'2026-10-10'});
  openObjectView('build-a');
  const Original=window.jspdf.jsPDF;window.__pdfText=[];window.jspdf.jsPDF=function(...args){const doc=new Original(...args),text=doc.text;doc.text=function(value,...rest){__pdfText.push(String(value));return text.call(this,value,...rest);};doc.save=()=>{};return doc;};try{await exportConstrPdf('build-a');}finally{window.jspdf.jsPDF=Original;}
  renderConstruction();
  const labels=selector=>Array.from(document.querySelectorAll(selector),node=>node.textContent);
  const detail=labels('#objSummary .fee-row .fl'),list=labels('#constructionList .obj-card:first-child .fee-row .fl');
  const amounts=labels('#objSummary .fee-row .fv');
  const expectedBalance=fmtMoney(-3210.54);
  const exportRow=buildExportRows()['Проекты'][0];
  return [
    detail,list,detail.every(text=>__pdfText.includes(text)),__pdfText.some(text=>text.includes('по журналу')),
    amounts[detail.indexOf('Остаток бюджета объекта')]===expectedBalance,
    amounts.at(-1)===fmtMoney(373)&&document.querySelector('[data-edit-site-fee-terms]')?.textContent==='Условия гонорара',
    labels('#constructionList .obj-card:first-child .fee-row .fv').at(-1)===expectedBalance,
    __pdfText[__pdfText.indexOf('Остаток бюджета объекта')+1]===fmt(-3210.54)+' руб.',
    amounts.slice(2,4).join('|')===[fmtMoney(40000),fmtMoney(1750.25)].join('|'),
    [exportRow['Сумма накладных'],exportRow['Сумма работ']],
  ];
 },[['Поступления в бюджет','Потрачено из бюджета','Сумма накладных','Сумма работ','Остаток бюджета объекта','Начислено гонорара','Полученный гонорар','Осталось выплатить'],['Поступления в бюджет','Потрачено из бюджета','Полученный гонорар','Остаток бюджета объекта'],true,false,true,true,true,true,true,[40000,1750.25]]);
 await fresh();
 await check('Completed objects retain their archived figures in the list and detail',()=>{
  const project=state.projects[0],status=state.statuses.find(item=>item.name==='Завершён');
  Object.assign(project,{status_id:status.id,completed_at:'2026-10-30',expenses:91500,balance:8500,fee_paid:12300});
  state.financialJournal={active:true,activated_at:'2026-11-14',balances:{},workspace:{
    construction_cash_by_project:{},construction_budget_activity:{},construction_fees_received:{},
  }};
  activeConstrStatusFilter=status.id;
  renderConstruction();
  openObjectView(project.id);
  const rows=selector=>Array.from(document.querySelectorAll(selector),node=>node.textContent.replace(/\s+/g,' '));
  const result=[
    rows('#constructionList .obj-card .fee-row .fv'),
    rows('#objSummary .fee-row .fl').includes('Остаток при закрытии'),
    ARHITTEKCash.constructionSpending(project.id).available,
  ];
  activeConstrStatusFilter='all';
  return result;
 },[['100 000 ₽','91 500 ₽','12 300 ₽','8 500 ₽'],true,0]);
 await fresh();
 await check('Invoice photos appear in the object gallery without duplicating shared URLs',()=>{
  state.invoices=[{id:'image-bill',project_id:'build-a',item_type:'Материал',description:'Фото накладной',amount:5000,invoice_date:'2026-10-10',photo_url:'https://example.invalid/invoice.jpg'}];state.photos=[{id:'same-image',project_id:'build-a',photo_url:'https://example.invalid/invoice.jpg'},{id:'site-image',project_id:'build-a',photo_url:'https://example.invalid/site.jpg'},{id:'foreign-image',project_id:'build-b',photo_url:'https://example.invalid/foreign.jpg'}];openObjectView('build-a');switchObjTab('photos');return[document.querySelectorAll('#objTabContent .photo-thumb').length,document.querySelectorAll('#objTabContent [data-photo-invoice="image-bill"]').length];
 },[2,1]);
 await check('The invoice gallery button opens its own document',()=>{
  document.querySelector('#objTabContent [data-photo-invoice="image-bill"]').click();return invSheetCurrentId;
 },'image-bill');
 await fresh();
 for(const width of [360,390]){
  await page.setViewportSize({width,height:844});
  await check('Object cash, long title and both header actions fit '+width+'px',async()=>{
   state.projects[0].name='Ремонт квартиры с очень длинным названием и адресом';openObjectView('build-a');await new Promise(r=>requestAnimationFrame(r));
   const width=document.documentElement.clientWidth,buttons=['objBack','objPdfBtn','objEditBtn'].map(id=>document.getElementById(id).getBoundingClientRect());
   return[document.documentElement.scrollWidth<=width+1,buttons.every(r=>r.left>=0&&r.right<=width+1),getComputedStyle(document.getElementById('objSummary').querySelector('.fee-card')).opacity];
  },[true,true,'1']);
 }
 await check('Construction summaries do not change balances, employee terms or payments',()=>{
  const before=[ARHITTEKCash.balance(state),ARHITTEKCash.available(state),JSON.stringify(state.projects[0]),JSON.stringify(state.ledger)],p=state.projects[0];renderObjectSummary(p);renderConstruction();return JSON.stringify(before)===JSON.stringify([ARHITTEKCash.balance(state),ARHITTEKCash.available(state),JSON.stringify(p),JSON.stringify(state.ledger)]);
 },true);
 await fundedSite();
 await check('Quick expense and withdrawal reject an extra kopeck even with company and other site money',async()=>{
  openPaymentSheet('build-a');
  const field=document.getElementById('payment-amount'),note=document.getElementById('payment-note');
  const limits=[];
  for(const [type,excess] of [['expense','120.76'],['withdrawal','100.26']]){
   document.querySelector('#payment-type [data-value="'+type+'"]').click();
   field.value=excess;field.dispatchEvent(new Event('input',{bubbles:true}));note.value='Оплата со стройки';
   limits.push([field.max,document.getElementById('payment-save').disabled,
    document.getElementById('payment-hint').textContent.includes('Тестовый ремонт')]);
   await savePayment();
  }
  return [limits,__db.ledger_entries.length,__db.company_expenses.length];
 },[[['120.75',true,true],['100.25',true,true]],1,0]);
 await check('Submit rechecks the site budget after the form was opened',async()=>{
  document.querySelector('#payment-type [data-value="expense"]').click();
  const field=document.getElementById('payment-amount');field.value='120.75';field.dispatchEvent(new Event('input',{bubbles:true}));
  const wasEnabled=!document.getElementById('payment-save').disabled;
  state.financialJournal.balances['costs:build-a']=0;
  await savePayment();
  return [wasEnabled,field.max,document.getElementById('payment-save').disabled,__db.ledger_entries.length];
 },[true,'100.25',true,1]);
 await fundedSite();
 await check('An exact site expense is recorded once and preserves customer receipts',async()=>{
  openPaymentSheet('build-a');document.querySelector('#payment-type [data-value="expense"]').click();
  const amount=document.getElementById('payment-amount');amount.value='120.75';amount.dispatchEvent(new Event('input',{bubbles:true}));
  document.getElementById('payment-note').value='Доставка на стройку';
  const before=__db.projects[0].advance,enabled=!document.getElementById('payment-save').disabled;
  await Promise.all([savePayment(),savePayment()]);
  const expenses=__db.ledger_entries.filter(r=>r.type==='expense');
  return [enabled,expenses.map(r=>[r.project_id,r.amount,r.description]),__db.projects[0].advance===before,
   getConstructionFinancials(state.projects[0]).cashOutgoing,__db.company_expenses.length];
 },[true,[['build-a',120.75,'Доставка на стройку']],true,120.75,0]);
 await fundedSite();
 await check('Saving an unpaid or customer-paid document never debits the site budget',async()=>{
  openObjectView('build-a');
  const docs=[];
  for(const [direct,amount] of [[false,1600],[true,1900]]){
   switchObjTab('add');
   document.getElementById('inv-num-obj').value=direct?'ПР-1':'ОЖ-1';
   document.getElementById('inv-desc-obj').value='Материалы по накладной';
   document.getElementById('inv-amount-obj').value=String(amount);
   document.getElementById('inv-date-obj').value='2026-10-11';
   document.getElementById('inv-paid-client-obj').checked=direct;
   document.getElementById('inv-budget-expense-obj').checked=false;
   await addInvoice('build-a');
   const invoice=state.invoices.find(row=>row.number===(direct?'ПР-1':'ОЖ-1'));
   docs.push([invoice.amount,invoice.paid_by_client]);
   if(direct)openInvoicePayment(invoice.id);
  }
  const cash=getConstructionFinancials(state.projects[0]);
  return [docs,cash.directPaid,cash.unpaidInvoices,cash.cashOutgoing,__db.ledger_entries.length,
   !!document.querySelector('#cashInvoiceOverlay.active'),ARHITTEKCash.constructionSpending('build-a').available];
 },[[[1600,false],[1900,true]],1900,1600,0,1,false,120.75]);
 await fresh();
 await check('Construction withdrawal save and cancellation synchronize stored and derived cash',async()=>{
  openPaymentSheet('build-a');paymentType='withdrawal';document.getElementById('payment-amount').value='10000';document.getElementById('payment-date').value='2026-10-11';document.getElementById('payment-note').value='Тестовая выплата';await savePayment();
  const saved=[__db.projects[0].balance,getConstructionFinancials(state.projects[0]).balance],row=__db.ledger_entries.find(r=>r.type==='withdrawal');await cancelPayment(row.id);return[saved,__db.projects[0].balance,getConstructionFinancials(state.projects[0]).balance];
 },[[90000,90000],100000,100000]);
 await fresh();
 await check('Construction receipt cancellation and restore keep advance equal to recorded receipts',async()=>{
  openPaymentSheet('build-a');document.getElementById('payment-amount').value='20000';document.getElementById('payment-date').value='2026-10-11';document.getElementById('payment-note').value='Дополнительный аванс';await savePayment();
  const row=__db.ledger_entries.find(r=>r.type==='advance'),saved=[__db.projects[0].advance,__db.projects[0].balance];await cancelPayment(row.id);const cancelled=[__db.projects[0].advance,__db.projects[0].balance];await restoreItem('ledger_entries',row.id,'Тестовый аванс');await restoreItem('ledger_entries',row.id,'Тестовый аванс');return[saved,cancelled,[__db.projects[0].advance,__db.projects[0].balance],__db.ledger_entries.filter(r=>r.type==='advance'&&!r.deleted_at).length];
 },[[120000,120000],[100000,100000],[120000,120000],1]);
 await fresh();
 await check('Construction employee fee save, cancel and restore move cash and counter together',async()=>{
  openPaymentSheet('build-a');paymentType='fee_payment';document.getElementById('payment-payee').value='architect';document.getElementById('payment-amount').value='2000';document.getElementById('payment-date').value='2026-10-11';document.getElementById('payment-note').value='Тестовая выплата исполнителю';await savePayment();
  const row=__db.ledger_entries.find(r=>r.type==='fee_payment'),saved=[__db.projects[0].balance,__db.projects[0].fee_paid];await cancelPayment(row.id);const cancelled=[__db.projects[0].balance,__db.projects[0].fee_paid];await restoreItem('ledger_entries',row.id,'Тестовая выплата');return[saved,cancelled,[__db.projects[0].balance,__db.projects[0].fee_paid]];
 },[[98000,2000],[100000,0],[98000,2000]]);
 await fresh();
 await check('An unconfirmed data reload does not display stale construction totals',()=>{
  openObjectView('build-a');state.financialDataReady=false;renderObjectSummary(state.projects[0]);return[document.getElementById('objSummary').textContent.includes('не подтверждены'),!!document.querySelector('#objSummary .fee-card')];
 },[true,false]);
 await page.evaluate(()=>{state.financialDataReady=true;renderObjectSummary(state.projects[0]);});
 if(process.env.TEST_SCREENSHOT_DIR){fs.mkdirSync(process.env.TEST_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.TEST_SCREENSHOT_DIR,'construction-cash-mobile.png'),fullPage:true});}
 await browser.close();console.log(JSON.stringify({passed:results.filter(r=>r.pass).length,total:results.length,failed:results.filter(r=>!r.pass),errors},null,2));if(results.some(r=>!r.pass)||errors.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exit(1);});
