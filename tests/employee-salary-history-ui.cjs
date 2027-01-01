const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');const root=path.resolve(__dirname,'..');
(async()=>{
 const engine=process.env.TEST_BROWSER==='webkit'?webkit:chromium;
 const browser=await engine.launch({executablePath:process.env.TEST_BROWSER==='webkit'?undefined:process.env.BROWSER_EXECUTABLE||undefined,headless:true,args:process.env.TEST_BROWSER==='webkit'?[]:['--no-sandbox','--disable-dev-shm-usage']});
 try{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Europe/Moscow',serviceWorkers:'block'});
 await context.addInitScript({path:path.join(__dirname,'mock.js')});
 await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname==='app.test'){const file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));if(fs.existsSync(file))return route.fulfill({path:file,contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':undefined});}for(const [key,file]of [['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']])if(u.href.includes(key))return route.fulfill({path:path.join(root,'node_modules',file),contentType:'text/javascript'});return route.fulfill({body:'',contentType:'text/javascript'});});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('https://app.test');await page.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
 let checks=0;const eq=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
 await page.evaluate(async()=>{
  __salaryHistory=JSON.parse(JSON.stringify(state.salaryHistory));
  const employee=__db.employees.find(e=>e.id==='designer');employee.fixed_salary=65000;
  const h=__salaryHistory.employees.find(e=>e.id===employee.id);h.fixed_salary=65000;
  h.versions=[{id:'100',effective_from:'2026-01-01',changed_at:'2026-01-01T00:00:00Z',fixed_salary:50000,is_salaried:true,active:true,deleted:false,source:'legacy_baseline',uncertain:true},
   {id:'101',effective_from:'2026-11-15',changed_at:'2026-11-15T08:00:00Z',fixed_salary:65000,is_salaried:true,active:true,deleted:false,source:'server',uncertain:false}];
  await loadAll();
 });
 const amount=month=>page.evaluate(m=>payrollDueForEmployee('designer',m),month);
 eq(await amount('2026-10'),50000,'A later 65k salary does not rewrite October 50k');
 eq(await amount('2026-11'),58000,'Midmonth salary is prorated by calendar days');
 await page.evaluate(async()=>{const h=__salaryHistory.employees.find(e=>e.id==='designer');h.versions.push({...h.versions.at(-1),id:'102',changed_at:'2026-11-15T09:00:00Z',fixed_salary:70000},{...h.versions.at(-1),id:'103',changed_at:'2026-11-15T09:00:00Z',fixed_salary:75000});await loadAll();});
 eq(await amount('2026-11'),63333.33,'Same-day last version wins, including equal timestamps');
 eq(await amount('2026-10'),50000,'Same-day changes keep old month immutable');
 await page.evaluate(async()=>{const h=__salaryHistory.employees.find(e=>e.id==='designer');h.active=false;__db.employees.find(e=>e.id==='designer').active=false;h.versions.push({...h.versions.at(-1),id:'104',effective_from:'2026-11-20',changed_at:'2026-11-20T09:00:00Z',active:false});await loadAll();});
 eq(await amount('2026-11'),35833.33,'Archive stops accrual only from its effective day');
 eq(await amount('2026-10'),50000,'Archive keeps old salary');
 await page.evaluate(async()=>{const h=__salaryHistory.employees.find(e=>e.id==='designer');h.active=true;h.versions.push({...h.versions.at(-1),id:'105',effective_from:'2026-11-25',changed_at:'2026-11-25T09:00:00Z',active:true});await loadAll();});
 eq(await amount('2026-11'),50833.33,'Reactivation resumes salary on its effective day');
 await page.evaluate(async()=>{const h=__salaryHistory.employees.find(e=>e.id==='designer');h.deleted_at='2026-11-28T09:00:00Z';h.versions.push({...h.versions.at(-1),id:'106',effective_from:'2026-11-28',changed_at:'2026-11-28T09:00:00Z',deleted:true});__db.employees=__db.employees.filter(e=>e.id!=='designer');await loadAll();document.getElementById('ts-month').value='2026-10';renderTimesheet();});
 eq(await amount('2026-11'),43333.33,'Deletion uses effective status rather than erasing payroll');
 eq(await amount('2026-10'),50000,'Physical card removal preserves old salary');
 eq(await page.locator('#timesheetCard [data-payroll-toggle="designer"]').count(),1,'Deleted employee remains visible in historical timesheet');
 eq(await page.locator('[data-salary-history-note]').count(),1,'Uncertain legacy coverage is disclosed');
 const reassignment=await page.evaluate(()=>{
  const saved={...state};
  const terms=(executor,manager,fee)=>({employee_id:executor,co_employee_id:manager,employee_role:'Архитектор',
    co_employee_role:'Менеджер',fee_percent:fee,co_fee_percent:20,fee_base:'profit',category_id:'arch',price:100000});
  try{
   const status=state.statuses.find(s=>s.name==='Завершён');
   const old=terms('architect','manager-old',50),next=terms('admin','manager-new',60);
   state.projects=[{...next,id:'payroll-test',name:'Гонорар по договору',status_id:status.id,completed_at:'2026-11-14T10:00:00Z'}];
   state.financialProjects=state.projects;
   const manager={role:'Менеджер',active:true,versions:[{effective_from:'2026-01-01',active:true,uncertain:false}]};
   state.salaryHistory={...state.salaryHistory,employees:[...state.salaryHistory.employees,
    {...manager,id:'manager-old',name:'Первый менеджер'},{...manager,id:'manager-new',name:'Новый менеджер'}],
    project_versions:[{project_id:'payroll-test',at:'2026-11-01T10:00:00Z',terms:old},
      {project_id:'payroll-test',at:'2026-11-14T10:00:00Z',terms:old},
      {project_id:'payroll-test',at:'2026-11-20T12:00:00Z',terms:next}]};
   state.ledger=[
    {project_id:'payroll-test',type:'advance',entry_date:'2026-11-20',created_at:'2026-11-20T11:00:00Z',amount:36000},
    {project_id:'payroll-test',type:'advance',entry_date:'2026-11-20',created_at:'2026-11-20T13:00:00Z',amount:20000},
    {project_id:'payroll-test',type:'fee_payment',payee_employee_id:'architect',entry_date:'2026-11-20',amount:7500},
    {project_id:'payroll-test',type:'fee_payment',entry_date:'2026-11-20',amount:1000},
    {type:'salary_payment',payee_employee_id:'architect',entry_date:'2026-11-21',amount:10000,description:'[salary:2026-11] Частичная оплата [funded:0]'},
    {type:'salary_payment',payee_employee_id:'architect',entry_date:'2099-11-20',amount:12500,description:'[salary:2026-11]'}
   ];
   document.getElementById('ts-month').value='2026-11';
   timesheetExpanded.architect=true;
   renderTimesheet();
   const earned=completedProjectEarningsForRange('2026-11-01','2026-11-30').employees;
   const row=document.querySelector('[data-payroll-toggle="architect"]').closest('article');
   const metrics=salaryPaymentState('architect','2026-11',earned.architect.earned);
   return [earned.architect.earned,!!earned.admin?.earned,earned['manager-old'].earned,earned['manager-new'].earned,
    metrics.actualPaid,metrics.remaining,row.textContent.includes('Начислено'),row.textContent.includes('Выплачено'),
    row.textContent.includes('Частичная оплата'),row.textContent.includes('[funded')];
  }finally{Object.assign(state,saved);delete timesheetExpanded.architect;}
 });
 eq(reassignment,[40000,false,7200,4000,17500,22500,true,true,true,false],
  'Closed fees and same-day manager receipts keep the recipient, actual payments are separate and exclude future or ownerless rows');
 await page.evaluate(async()=>{
  __db.projects.push({id:'fee-advance-p',name:'Проект с авансом',category_id:'arch',status_id:'active',
   employee_id:'architect',price:100000,fee_base:'price',fee_percent:50,fee_paid:0});
  __db.projects.push({id:'build-advance-p',name:'Стройка для проверки',category_id:'build',status_id:'active',employee_id:'architect'});
  __journal={version:1,active:true,revision:2,balances:{reserve:90000},operations:[],fingerprint:'mock',
   workspace:{project_payroll_advances:true,last_balance_check:{id:'check-1',date:'2026-11-01'}}};
  await loadAll();document.getElementById('view-timesheet').classList.add('active');
  document.getElementById('ts-month').value='2026-10';timesheetExpanded.architect=true;renderTimesheet();
 });
 await page.getByText('Записать аванс за проект',{exact:true}).click();
 eq(await page.locator('#payrollAdvanceProject option[value="build-advance-p"]').count(),0,'Building cash cannot fund a design payroll advance');
 await page.locator('#payrollAdvanceProject').selectOption('fee-advance-p');
 await page.evaluate(()=>renderTimesheet());
 eq(await page.locator('#payrollAdvanceProject').inputValue(),'fee-advance-p','Refreshing data keeps the selected project');
 await page.locator('#payrollAdvanceContinue').click();
 eq(await page.locator('#payment-sheet-title').textContent(),'Аванс за проект','Separate advance entry opens the real payment form');
 eq(await page.locator('#payment-payee').inputValue(),'architect','The chosen project identifies the payee');
 await page.locator('#payment-amount').fill('30000');await page.locator('#payment-date').fill('2026-10-28');
 eq(await page.locator('#projectPaymentBalance').isVisible(),true,'Earlier paydays offer the balance check choice');
 await page.locator('#payment-save').click();
 eq(await page.evaluate(()=>__db.ledger_entries.some(r=>r.project_id==='fee-advance-p')),false,'The form requires an explicit answer');
 await page.locator('#projectPaymentBalance-choice').selectOption('included');
 await page.locator('#payment-save').evaluate(b=>{b.click();b.click();});
 await page.waitForFunction(()=>!loadAllInFlight&&state.ledger.some(l=>l.project_id==='fee-advance-p'));
 const futurePayroll=await page.evaluate(async()=>{
  const saved=__db.ledger_entries.filter(l=>l.project_id==='fee-advance-p');
  const project=__db.projects.find(p=>p.id==='fee-advance-p');
  const before=salaryPaymentState('architect','2026-10');
  const advanceShown=document.getElementById('timesheetCard').textContent.includes('Выдано авансом');
  project.status_id='done';project.completed_at='2026-11-15T11:00:00Z';await loadAll();
  const after=salaryPaymentState('architect','2026-11');
  const cardFee=getProjectFee(state.projects.find(p=>p.id===project.id));
  project.employee_id='visual';await loadAll();
  const replaced=salaryPaymentState('visual','2026-11'),original=salaryPaymentState('architect','2026-11');
  delete window.__journal;__db.projects=__db.projects.filter(p=>![project.id,'build-advance-p'].includes(p.id));
  __db.ledger_entries=__db.ledger_entries.filter(l=>l.project_id!==project.id);await loadAll();
  return [saved.length,saved[0].payroll_advance,saved[0].paid_in_balance_check,before.due,before.actualPaid,before.openAdvances,
   before.overpaid,advanceShown,after.due,after.remaining,after.actualPaid,after.credited,cardFee.remaining,replaced.remaining,original.advanceReview.has(project.id)];
 });
 eq(futurePayroll,[1,true,'check-1',0,30000,30000,0,true,50000,20000,0,30000,20000,50000,true],
   'Cross-month advances stay with the recipient, apply exactly once at completion and surface a pre-completion reassignment');
 await page.evaluate(async()=>{__fail={rpc:'get_employee_salary_history'};await loadAll();renderTimesheet();});
 eq(await page.evaluate(()=>[state.salaryHistory,state.financialDataReady]),[null,false],'Unavailable migration RPC clears history and blocks finance');
 assert.match(await page.locator('#timesheetCard').innerText(),/История окладов недоступна/);checks++;
 eq(await page.locator('#timesheetCard [data-payroll-pay]').count(),0,'No payment actions survive a failed salary read');
 await page.evaluate(async()=>{__fail=null;await loadAll();});eq(await amount('2026-10'),50000,'Retry restores verified history');
 await page.evaluate(async()=>{__salaryHistory.employees[0].versions=[];await loadAll();});eq(await page.evaluate(()=>[state.salaryHistory,state.financialDataReady]),[null,false],'Malformed history fails closed');
 await page.evaluate(async()=>{__salaryHistory=undefined;await loadAll();__salaryHistory=JSON.parse(JSON.stringify(state.salaryHistory));__salaryHistory.employees[0].versions[0].effective_from='2026-02-31';await loadAll();});
 eq(await page.evaluate(()=>[state.salaryHistory,state.financialDataReady]),[null,false],'Invalid date-only value fails closed');
 await page.evaluate(async()=>{__salaryHistory=undefined;await loadAll();revokeVerifiedAccess();session=null;window.session=null;});eq(await page.evaluate(()=>state.salaryHistory),null,'Logout session revocation removes private salary history');
 eq(await page.locator('#timesheetCard').innerText(),'','Session revocation removes historical payroll from DOM');
 const staff=await context.newPage();
 await staff.goto('https://app.test');
 await staff.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
 const forbidden=await staff.evaluate(async()=>{
   revokeVerifiedAccess();
   session={employeeId:'architect',token:'staff-token'};window.session=session;
   const result=await loadSalaryHistorySafe();
   return [result.error?.code,result.data,state.salaryHistory];
 });
 eq(forbidden,['42501',null,null],'Staff RPC denied and no salary data retained');
 await staff.close();
 eq(errors,[],'No uncaught browser failures');
 console.log(checks+' salary-history mobile browser checks passed');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
