const fs=require('fs'),path=require('path'),vm=require('vm'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),outDir=path.resolve(process.env.TEST_OUTPUT||'/tmp/arhittek-tests');fs.mkdirSync(outDir,{recursive:true});
(async()=>{const b=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'],headless:true});const ctx=await b.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});await ctx.addInitScript({path:path.join(__dirname,'mock.js')});
await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname==='app.test'){const f=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));if(fs.existsSync(f))return r.fulfill({path:f,contentType:f.endsWith('.html')?'text/html':f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':undefined});}for(const [key,file] of [['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']]){if(u.href.includes(key))return r.fulfill({path:path.join(process.env.TEST_DEPS||path.join(root,"node_modules"),file),contentType:'text/javascript'});}return r.fulfill({body:'',contentType:'text/javascript'});});
const p=await ctx.newPage(),errors=[],tests=[];p.on('pageerror',e=>errors.push(e.message));await p.goto('https://app.test/');await p.waitForTimeout(150);
async function test(name,fn,expected){try{const actual=await p.evaluate(fn);tests.push({name,pass:JSON.stringify(actual)===JSON.stringify(expected),actual,expected})}catch(e){tests.push({name,pass:false,error:e.message})}}
await test('architecture 40% after costs',()=>getProjectFee({id:'a',category_id:'arch',employee_id:'architect',price:100000,expenses:10000,fee_percent:40,fee_base:'profit'}).mainFeeAmount,36000);
await test('legacy percentage of revenue for assigned executor',()=>getProjectFee({id:'a',category_id:'arch',employee_id:'visual',price:100000,expenses:10000,fee_percent:40,fee_base:'price'}).mainFeeAmount,40000);
await test('no fee without an assigned executor',()=>getProjectFee({id:'a',category_id:'arch',price:100000,expenses:10000,fee_percent:40,fee_base:'profit'}).mainFeeAmount,0);
await test('monthly salary',()=>computeFinancePeriod('2026-09-01','2026-09-30').payrollPaidOut,100000);
await test('quarter salary',()=>computeFinancePeriod('2026-07-01','2026-09-30').payrollPaidOut,300000);
await test('year salary',()=>computeFinancePeriod('2026-01-01','2026-12-31').payrollPaidOut,1200000);
await test('partial month salary',()=>salaryForRange({id:'admin'},'2026-09-16','2026-09-30'),25000);
await test('leap month',()=>timesheetMonthRange('2024-02'),{from:'2024-02-01',to:'2024-02-29'});
await test('Actual completion moves the architect fee into November payroll and its visible card',()=>{
 const previous={projects:state.projects,employees:state.employees,ledger:state.ledger,financialStatusHistory:state.financialStatusHistory},month=document.getElementById('ts-month').value;
 try{
  state.employees=[...state.employees.map(e=>e.id==='architect'?{...e,name:'Ризван'}:e),{id:'manager',name:'Менеджер',role:'Менеджер',active:true}];
  state.projects=[{id:'completion-case',name:'Иса Дагестан',category_id:'arch',status_id:'done',employee_id:'architect',co_employee_id:'manager',price:65000,fee_percent:50,co_fee_percent:25,fee_base:'profit',end_date:'2026-10-23',completed_at:'2026-11-01T14:00:24Z'}];state.ledger=[];state.financialStatusHistory=[];
  const november=completedProjectEarningsForRange('2026-11-01','2026-11-30').employees.architect?.earned||0,october=completedProjectEarningsForRange('2026-10-01','2026-10-31').employees.architect?.earned||0;
  document.getElementById('ts-month').value='2026-11';renderTimesheet();
  return [november,october,document.getElementById('timesheetCard').textContent.includes('Ризван')];
 }finally{Object.assign(state,previous);document.getElementById('ts-month').value=month;renderTimesheet();}
},[24375,0,true]);
await test('m2 only after completion',()=>{state.projects=[{id:'d',name:'Design',category_id:'design',price:200000,status_id:'active',fee_base:'m2',end_date:'2026-09-18'}];state.ledger=[{project_id:'d',type:'role_payout',payee_employee_id:'visual',amount:40000}];return completedProjectEarningsForRange('2026-09-01','2026-09-30').employees.visual?.earned||0},0);
await test('m2 completed',()=>{state.projects[0].status_id='done';return completedProjectEarningsForRange('2026-09-01','2026-09-30').employees.visual.earned},40000);
await test('bonus enters payroll month',()=>{state.ledger.push({id:'bonus1',type:'bonus',payee_employee_id:'visual',amount:5000,entry_date:'2026-09-20'});return completedProjectEarningsForRange('2026-09-01','2026-09-30').employees.visual.earned},45000);
await test('direct costs exclude payroll',()=>{state.ledger.push({project_id:'d',type:'project_expense',amount:10000});return getProjectExpenses(state.projects[0])},10000);
await test('construction advances are client money while an explicit employee accrual remains payable',()=>{state.projects=[{id:'b',name:'Build',category_id:'build',status_id:'done',fee_base:'m2',end_date:'2026-09-18'}];state.employees=state.employees.filter(e=>!e.is_salaried);state.salaryHistory={...state.salaryHistory,employees:state.salaryHistory.employees.filter(e=>!e.is_salaried)};state.invoices=[{project_id:'b',item_type:'Работа',amount:30000}];state.ledger=[{project_id:'b',type:'advance',amount:100000},{project_id:'b',type:'role_payout',payee_employee_id:'visual',amount:20000}];return computeFinancePeriod('2026-09-01','2026-09-30').netProfit},-20000);
await test('direct client construction costs and advances create no company profit',()=>{state.ledger=state.ledger.filter(e=>e.type!=='role_payout');state.invoices=[{project_id:'b',item_type:'Материал',amount:30000,paid_by_client:true}];return computeFinancePeriod('2026-09-01','2026-09-30').netProfit},0);
await test('completed construction hidden',()=>{renderConstrSummary();return !document.getElementById('constrSummaryBlock').textContent.includes('Build')},true);
await test('render all',()=>{renderAll();return true},true);
await test('reset filters clears project search',()=>{projectSearchQuery='abc';document.getElementById('projectSearch').value='abc';activeEmployeeFilter='visual';resetAllFilters();return [projectSearchQuery,document.getElementById('projectSearch').value,activeEmployeeFilter]},['','','all']);
for(const expr of ['openKpView()','openContractsView()','openCompanyView()','renderTimesheet()','openEmployeeSheet("visual")','closeEmployeeSheet()','openCategorySheet("arch")','closeCategorySheet()','openTariffSheet(null)','closeTariffSheet()','openCardEditor(null)','closeCardEditor()','openObjectView("b")','switchObjTab("add")','switchObjTab("materials")','switchObjTab("works")','switchObjTab("photos")'])await test(expr,`(()=>{${expr};return true})()`,true);
await test('backdrop click keeps project sheet open',()=>{openProjectSheet(null);document.getElementById('pf-category').value='design';document.getElementById('pf-category').dispatchEvent(new Event('change',{bubbles:true}));const o=document.getElementById('projectSheetOverlay');o.dispatchEvent(new MouseEvent('click',{bubbles:true}));const open=o.classList.contains('active');closeProjectSheet();return open},true);
await p.reload();await p.waitForTimeout(150);
await test('new project saves',async()=>{openProjectSheet(null);document.getElementById('pf-category').value='design';document.getElementById('pf-category').dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('pf-name').value='Тестовый интерьер';document.getElementById('pf-price').value='200000';await saveProject();return __db.projects.length},1);
await test('default method',()=>__db.projects[0].fee_base,'m2');
await test('negative price rejected',async()=>{openProjectSheet(null);document.getElementById('pf-category').value='design';document.getElementById('pf-category').dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('pf-name').value='Invalid';document.getElementById('pf-price').value='-10';await saveProject();closeProjectSheet();return __db.projects.length},1);
await test('edit project',async()=>{openProjectSheet(__db.projects[0].id);document.getElementById('pf-name').value='Обновлённый интерьер';await saveProject();return __db.projects[0].name},'Обновлённый интерьер');
await test('m2 100 x 400',async()=>{openProjectSheet(__db.projects[0].id);document.getElementById('pf-area').value='100';await saveProject();openProjectSheet(__db.projects[0].id);document.getElementById('pf-rp-employee').value='visual';document.getElementById('pf-rp-rate').value='400';await addProjectRolePayout();return __db.ledger_entries.find(e=>e.type==='role_payout')?.amount},40000);
await test('workspace starts with overview',()=>document.getElementById('project-tab-overview').getAttribute('aria-selected'),'true');
await p.locator('#project-tab-team').click();
await test('team tab isolates controls',()=>!document.getElementById('project-panel-team').hidden&&document.getElementById('project-panel-overview').hidden,true);
await test('single visible employee selector for percent',()=>getComputedStyle(document.getElementById('pf-employee-field')).display,'none');
await test('m2 plan is transparent',()=>document.getElementById('pf-compensation-summary').textContent.replace(/\s/g,'').includes('40000'),true);
await test('duplicate role blocked',async()=>{document.getElementById('pf-rp-employee').value='visual';const n=__db.ledger_entries.length;document.getElementById('pf-rp-rate').value='400';await addProjectRolePayout();return __db.ledger_entries.length===n},true);
await test('salary employee has no automatic m2 bonus',async()=>{const n=__db.ledger_entries.length;document.getElementById('pf-rp-employee').value='designer';await addProjectRolePayout();return __db.ledger_entries.length===n&&currentProjectMembers.some(m=>m.employee_id==='designer')},true);
await test('unsaved area blocked',async()=>{const n=__db.ledger_entries.length;document.getElementById('pf-rp-employee').value='architect';document.getElementById('pf-area').value='120';await addProjectRolePayout();document.getElementById('pf-area').value='100';return __db.ledger_entries.length===n},true);
await test('method change cannot hide existing earnings',async()=>{document.getElementById('pf-compensation-method').value='percent_profit';await saveProject();const result=__db.projects[0].fee_base;document.getElementById('pf-compensation-method').value='m2';renderCompensationMethodUI();return result},'m2');
await p.locator('#project-tab-money').click();
await test('economy separates common costs',()=>{const t=document.getElementById('project-economy').textContent;return t.includes('Компании при полной оплате')&&t.includes('общие расходы учитываются за месяц отдельно')},true);
await p.locator('#project-tab-files').click();
await test('documents accessible',()=>!document.getElementById('project-panel-files').hidden&&document.getElementById('project-panel-files').contains(document.getElementById('pf-tz-list')),true);
await test('interior only m2 choice',()=>document.querySelector('[data-method="percent"]').hidden&&!document.querySelector('[data-method="m2"]').hidden,true);
await test('all active staff visible in m2 selector',()=>['admin','designer','visual','architect'].every(id=>[...document.getElementById('pf-rp-employee').options].some(o=>o.value===id)),true);
await test('architecture template',()=>{openProjectSheet(null);document.getElementById('pf-category').value='design';document.getElementById('pf-category').dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('pf-category').value='arch';document.getElementById('pf-category').dispatchEvent(new Event('change',{bubbles:true}));return [document.getElementById('pf-compensation-method').value,document.getElementById('pf-feepercent').value]},['percent_profit','40']);
await p.locator('#project-tab-team').click();
await test('architecture only percentage after costs',()=>document.querySelector('[data-method="m2"]').hidden&&document.getElementById('team-deduct-costs').checked,true);
await test('architecture formula displayed',()=>document.getElementById('project-team-summary').textContent.includes('стоимость − прямые расходы'),true);
await p.locator('#team-add-second').click();
await test('second employee expands without nesting',()=>!document.querySelector('.team-second').hidden,true);
await p.locator('.team-remove-link').click();
await test('remove second employee clears both selections',()=>[document.getElementById('pf-co-employee-fee').value,document.getElementById('pf-co-employee').value,document.getElementById('pf-co-feepercent').value],['','','']);
await test('no method selection for standard architecture',()=>document.querySelector('.team-methods').hidden,true);
await test('architecture revenue percentage rejected',async()=>{const n=__db.projects.length;document.getElementById('pf-name').value='Invalid revenue';document.getElementById('pf-compensation-method').value='percent_price';document.getElementById('pf-employee-fee').value='architect';await saveProject();document.getElementById('pf-compensation-method').value='percent_profit';return __db.projects.length===n},true);
await test('duplicate percent employee rejected',async()=>{const n=__db.projects.length;document.getElementById('pf-name').value='Duplicate';document.getElementById('pf-employee-fee').value='architect';document.getElementById('pf-co-employee-fee').value='architect';await saveProject();return __db.projects.length===n},true);
await p.evaluate(()=>openProjectSheet(__db.projects[0].id));
await test('payment saves',async()=>{openPaymentSheet(__db.projects[0].id);document.getElementById('payment-amount').value='50000';await savePayment();return [__db.projects[0].advance,__db.projects[0].balance]},[50000,150000]);
await test('received advance and unpaid part stay separate after completion',()=>{
  const project=state.projects.find(p=>p.id===editingProjectId);
  const node=document.createElement('div');
  node.innerHTML=renderProjectRow({...project,status_id:'done',balance:0,payment_status:'Оплачен'});
  return [node.querySelector('.proj-sum').textContent,node.querySelector('.proj-rest').textContent,
    node.textContent.includes('Частично оплачен'),[...document.querySelectorAll('#project-glance .project-metric')].map(el=>el.textContent)].map(value=>typeof value==='string'?value.replace(/\s/g,''):value===true?true:value.map(v=>v.replace(/\s/g,'')));
},['Получено50000₽','Осталосьполучить150000₽',true,['Полученоотклиента50000₽','Осталосьполучить150000₽']]);
await test('final payment uses the unpaid part and only a confirmed receipt changes income',async()=>{
  const month=financeToday(),ws={as_of:month,items:[]};
  const totals=()=>ARHITTEKFinanceWorkspace.managementSummary(state,ws).revenue;
  const initial=totals();
  const price=document.getElementById('pf-price');
  price.value='250000';price.dispatchEvent(new Event('input',{bubbles:true}));
  const shown=document.getElementById('pf-balance').value;
  const planned=totals();
  price.value='200000';price.dispatchEvent(new Event('input',{bubbles:true}));
  openPaymentSheet(editingProjectId);document.querySelector('#payment-type [data-value="final_payment"]').click();
  const amount=document.getElementById('payment-amount'),suggested=amount.value;
  amount.value='200000';amount.dispatchEvent(new Event('input',{bubbles:true}));
  const excess=document.getElementById('payment-hint').textContent.replace(/\s/g,'').includes('на50000₽больше');
  amount.value='150000';document.getElementById('payment-date').value='2099-12-01';await savePayment();
  const future=totals();
  document.getElementById('payment-date').value=month;await savePayment();
  const confirmed=totals(),paid=document.getElementById('pf-balance').value;
  await cancelPayment(state.ledger.find(e=>e.type==='final_payment'&&e.project_id===editingProjectId&&e.amount===150000).id);
  const afterCancel=totals(),remaining=document.getElementById('pf-balance').value;
  openPaymentSheet(editingProjectId);
  return [shown,planned-initial,suggested,excess,future-initial,confirmed-initial,paid,afterCancel-initial,remaining];
},['200000',0,'150000',true,0,150000,'0',0,'150000']);
await test('an explicit contract limit caps every receipt type and leaves other contracts unrestricted',async()=>{
  const original=editingProjectId,id='limited-project';
  const fields=name=>document.getElementById(name);
  const amount=fields('payment-amount'),submit=fields('payment-save');
  const type=value=>document.querySelector('#payment-type [data-value="'+value+'"]').click();
  const enter=value=>{amount.value=value;amount.dispatchEvent(new Event('input',{bubbles:true}));};
  __db.projects.push({id,name:'Договор с лимитом',category_id:'design',status_id:'done',price:108000,advance:54000,balance:54000,client_payment_limit:108000,fee_base:'m2'});
  __db.ledger_entries.push({id:'first-advance',project_id:id,type:'advance',amount:54000,entry_date:financeToday()});
  try{
    await loadAll();openProjectSheet(id);openPaymentSheet(id);type('final_payment');
    const initial=[amount.max,amount.value,submit.disabled];
    enter('54000.01');
    const over=submit.disabled;
    await savePayment();
    enter('54000');
    state.ledger.push({id:'remote-payment',project_id:id,type:'final_payment',amount:54000});
    await savePayment();
    const concurrent=submit.disabled&&__db.ledger_entries.filter(row=>row.project_id===id&&row.type==='final_payment').length===0;
    state.ledger=state.ledger.filter(row=>row.id!=='remote-payment');
    const before=__db.ledger_entries.filter(row=>row.project_id===id&&!row.deleted_at).length;
    enter('54000');await savePayment();openPaymentSheet(id);
    const closed=['advance','final_payment','materials_budget'].every(value=>{
      type(value);return submit.disabled&&amount.max==='0'&&fields('payment-hint').textContent.includes('Новые платежи от клиента недоступны');
    });
    fields('payment-before-start').checked=true;enter('1');await savePayment();
    const cached=__db.projects.find(row=>row.id===id),recorded=__db.ledger_entries.filter(row=>row.project_id===id&&!row.deleted_at);
    type('fee_payment');const expenseEnabled=!submit.disabled&&!amount.hasAttribute('max');
    const staleLedger=projectClientPaymentCap({...cached,advance:1}).remaining;
    const staleCard=projectClientPaymentCap({...cached,id:'legacy-only'}).remaining;
    __db.ledger_entries.push({id:'cancelled-extra-payment',project_id:id,type:'final_payment',amount:1,entry_date:financeToday(),deleted_at:financeToday()});
    await restoreItem('ledger_entries','cancelled-extra-payment','Прежний платёж');
    const stayedCancelled=!!__db.ledger_entries.find(row=>row.id==='cancelled-extra-payment').deleted_at;
    openPaymentSheet(original);const unrestricted=!submit.disabled&&!amount.hasAttribute('max');
    return [initial,over,concurrent,before,closed,cached.advance,cached.balance,recorded.length,expenseEnabled,staleLedger,staleCard,stayedCancelled,unrestricted];
  }finally{
    __db.projects=__db.projects.filter(row=>row.id!==id);
    __db.ledger_entries=__db.ledger_entries.filter(row=>row.project_id!==id);
    await loadAll();openProjectSheet(original);openPaymentSheet(original);
  }
},[['54000','54000',false],true,true,1,true,108000,0,2,true,0,0,true,true]);
await test('double click guard',async()=>{document.getElementById('payment-amount').value='10000';await Promise.all([savePayment(),savePayment()]);return __db.projects[0].advance},60000);
await test('payment cancellation',async()=>{await cancelPayment(state.ledger.find(e=>e.type==='advance'&&e.amount===10000).id);return __db.projects[0].advance},50000);
await test('restore cancelled payment recalculates project',async()=>{await loadDeferredData();const row=state.trash.ledger.find(e=>e.type==='advance'&&e.amount===10000);await restoreItem('ledger_entries',row.id,'Тестовый платёж');return [__db.projects[0].advance,__db.projects[0].balance]},[60000,140000]);
await test('cancel restored payment again',async()=>{const row=state.ledger.find(e=>e.type==='advance'&&e.amount===10000);await cancelPayment(row.id);return __db.projects[0].advance},50000);
await test('optimistic lock',async()=>{closeProjectSheet();await loadAll();openProjectSheet(__db.projects[0].id);__db.projects[0].updated_at='2099-01-01T00:00:00Z';document.getElementById('pf-name').value='Overwrite';await saveProject();closeProjectSheet();return __db.projects[0].name},'Обновлённый интерьер');
await test('payroll payment action opens payment sheet',async()=>{document.getElementById('ts-month').value='2026-09';renderTimesheet();await toggleTimesheetPaid('admin','2026-09',true);return document.getElementById('salaryPaymentSheetOverlay')?.classList.contains('active')||false},true);
await test('payroll payment sheet shows current balance',()=>{const t=document.getElementById('salaryPaymentSummary')?.textContent||document.getElementById('salaryPaymentBody')?.textContent||'';return t.includes('Осталось')||t.includes('осталось')},true);
await test('partial salary payment',async()=>{localStorage.setItem('finance_salary_due_day','1');openSalaryPaymentSheet('admin','2026-09');document.getElementById('salaryPaymentAmount').value='20000';document.getElementById('salaryPaymentDate').value='2026-10-03';document.getElementById('salaryPaymentSave').click();await new Promise(r=>setTimeout(r,120));return [salaryPaidForMonth('admin','2026-09',50000),salaryBalanceForMonth('admin','2026-09',50000)]},[20000,30000]);
await test('partial salary visible in timesheet',()=>{document.getElementById('ts-month').value='2026-09';renderTimesheet();return document.getElementById('timesheetCard').textContent.replace(/\s/g,'').includes('30000')},true);
await test('second salary payment closes balance',async()=>{openSalaryPaymentSheet('admin','2026-09');document.getElementById('salaryPaymentAmount').value='30000';document.getElementById('salaryPaymentDate').value='2026-10-04';document.getElementById('salaryPaymentSave').click();await new Promise(r=>setTimeout(r,120));return salaryBalanceForMonth('admin','2026-09',50000)},0);
await test('partial salary payment state',()=>{
  state.ledger=(state.ledger||[]).filter(x=>x.type!=='salary_payment');
  state.ledger.push({id:'salary-part',type:'salary_payment',payee_employee_id:'admin',amount:20000,entry_date:'2026-10-05',description:'[salary:2026-09] первая часть'});
  const s=salaryPaymentState('admin','2026-09',50000);
  return [s.due,s.paid,s.remaining,s.full];
},[50000,20000,30000,false]);
await test('full salary payment state',()=>{
  state.ledger.push({id:'salary-rest',type:'salary_payment',payee_employee_id:'admin',amount:30000,entry_date:'2026-10-06',description:'[salary:2026-09] остаток'});
  const s=salaryPaymentState('admin','2026-09',50000);
  return [s.paid,s.remaining,s.full];
},[50000,0,true]);
await test('finance obligations render',()=>{
  localStorage.setItem('finance_obligations_tracking_start',new Date().toISOString().slice(0,7));
  renderFinancialObligations();
  const t=document.getElementById('financeObligationsWrap')?.textContent||'';
  return t.includes('Обязательства и оплаты')&&t.includes('Аренда офиса')&&t.includes('Интернет / связь');
},true);
await test('company expense',async()=>{openCompanyExpenseSheet(null);document.getElementById('cex-amount').value='110000';await saveCompanyExpense();return __db.company_expenses[0].amount},110000);
await test('company income',async()=>{openCompanyIncomeSheet(null);document.getElementById('cin-amount').value='20000';await saveCompanyIncome();return __db.company_income[0].amount},20000);
await test('company expense goes to trash and restores',async()=>{openCompanyExpenseSheet(__db.company_expenses[0].id);await deleteCompanyExpense();await loadDeferredData();const deleted=state.trash.companyExpenses[0];await restoreItem('company_expenses',deleted.id,'Расход');return !__db.company_expenses[0].deleted_at},true);
await test('company income goes to trash and restores',async()=>{openCompanyIncomeSheet(__db.company_income[0].id);await deleteCompanyIncome();await loadDeferredData();const deleted=state.trash.companyIncome[0];await restoreItem('company_income',deleted.id,'Доход');return !__db.company_income[0].deleted_at},true);
await test('negative tariff',async()=>{openTariffSheet(null,'Архитектура','Тест',-10,'м²','');await saveTariff();return (__db.kp_catalog||[]).length},0);
await test('tariff saves',async()=>{document.getElementById('tf-rate').value='1500';await saveTariff();return __db.kp_catalog[0].rate},1500);
await test('tariff feeds proposal',()=>kpFlatCatalog().some(x=>x.name==='Тест'&&x.rate===1500),true);
await test('tariff goes to trash and restores',async()=>{openTariffSheet(__db.kp_catalog[0].id);await deleteTariff();await loadDeferredData();const row=state.trash.tariffs[0];await restoreItem('kp_catalog',row.id,'Тест');return !__db.kp_catalog[0].deleted_at&&kpFlatCatalog().some(x=>x.name==='Тест')},true);
await test('soft delete',async()=>{openProjectSheet(__db.projects[0].id);await deleteProject();return !!__db.projects[0].deleted_at},true);
await test('restore project',async()=>{await restoreItem('projects',__db.projects[0].id,'Тест');return !__db.projects[0].deleted_at},true);
await test('financial load failure visible',async()=>{__fail={table:'company_expenses',op:'select'};await loadAll();const off=document.getElementById('syncDot').classList.contains('off');__fail=null;await loadAll();return off},true);
await test('staff cannot open payroll or retain payroll registers',async()=>{setSession({employeeId:'visual',name:'Ислам',isAdmin:false,token:'isolated-staff'});await loadAll();document.getElementById('openTimesheetBtn').click();renderTimesheet();return !isOwner()&&getComputedStyle(document.getElementById('view-timesheet')).display==='none'&&state.timesheetPayments.length===0&&state.ledger.length===0},true);
await test('staff project financial tabs hidden',()=>{openProjectSheet(null);document.getElementById('pf-category').value='design';document.getElementById('pf-category').dispatchEvent(new Event('change',{bubbles:true}));return document.getElementById('project-tab-team').hidden&&document.getElementById('project-tab-money').hidden},true);
await test('staff cannot add compensation',async()=>{const n=__writes.length;await addProjectRolePayout();return __writes.length===n},true);
await test('staff settings hidden',()=>document.getElementById('settingsBtn').style.display,'none');
await test('staff cannot mark payroll',async()=>{const n=__writes.length;await toggleTimesheetPaid('admin','2026-09',true);return __writes.length===n},true);
await test('staff cannot edit tariffs',async()=>{const n=__writes.length;await saveTariff();return __writes.length===n},true);
await p.reload();await p.waitForTimeout(150);
for(const view of ['overview','projects','construction','cards','finance','more']){await p.locator(`.nav-btn[data-view="view-${view}"]`).click();await test('navigate '+view,()=>document.querySelector('.view.active').id,'view-'+view);}
await p.locator('.nav-btn[data-view="view-more"]').click();await p.locator('#openPriceListBtn').click();await test('client price list opens',()=>document.getElementById('priceListSheetOverlay')?.classList.contains('active')||false,true);await p.locator('#priceListClose').click();
await p.locator('.nav-btn[data-view="view-finance"]').click();await p.waitForTimeout(220);await p.reload();await p.waitForTimeout(700);await test('refresh keeps current section',()=>document.querySelector('.view.active')?.id,'view-finance');
for(const [btn,view] of [['openKpBtn','view-kp'],['openContractsBtn','view-contracts'],['openCompanyBtn','view-company'],['openTimesheetBtn','view-timesheet']]){await p.locator('.nav-btn[data-view="view-more"]').click();await p.locator('#'+btn).click();await test('navigate '+view,()=>document.querySelector('.view.active').id,view);}
await p.locator('#settingsBtn').click();await test('settings',()=>document.querySelector('.view.active').id,'view-settings');
await test('PDF export',()=>{let n=0;const orig=jspdf.jsPDF.API.save;jspdf.jsPDF.API.save=function(){n++;return this};exportTimesheetToPdf('admin','2026-09');jspdf.jsPDF.API.save=orig;return n},1);
await test('PDF download bypasses native sharing and saves the named file',async()=>{
 const originalCanShare=Object.getOwnPropertyDescriptor(navigator,'canShare');
 const originalShare=Object.getOwnPropertyDescriptor(navigator,'share');
 const saved=[],shared=[];
 try{
  Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
  Object.defineProperty(navigator,'share',{configurable:true,value:async payload=>shared.push(payload)});
  const doc=new jspdf.jsPDF();
  doc.save=name=>saved.push(name);
  await deliverDocumentPdf(doc,'Табель.pdf');
  return [saved,shared.length];
 }finally{
  for(const [key,descriptor] of [['share',originalShare],['canShare',originalCanShare]]){
   if(descriptor)Object.defineProperty(navigator,key,descriptor);
   else delete navigator[key];
  }
 }
},[['Табель.pdf'],0]);
await test('Excel export',()=>{let n=0;const orig=XLSX.writeFile;XLSX.writeFile=()=>n++;exportToXlsx();XLSX.writeFile=orig;return n},1);
for(const width of [1440,1024,900,768,390,360]){await p.setViewportSize({width,height:900});await p.locator('.nav-btn[data-view="view-projects"]').click();await test('layout '+width,()=>document.documentElement.scrollWidth<=innerWidth,true);await p.evaluate(()=>openProjectSheet(null));await p.waitForTimeout(80);await test('sheet '+width,()=>{const r=document.querySelector('#projectSheetOverlay .sheet').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1},true);await p.evaluate(()=>closeProjectSheet());}
const publicChecks=[];await p.goto('https://app.test/catalog.html?t=test');await p.waitForTimeout(80);await test('catalog invalid link',()=>document.getElementById('catFeed').textContent.includes('недействительна'),true);
await test('catalog valid link',async()=>{__db.share_links=[{token:'test',expires_at:'2099-01-01'}];__db.project_cards=[{id:'card',title:'Тестовый дом',floors:1,area:160,price:24000,pdf_import_meta:{private_file:'private.pdf'}}];await init();return document.querySelectorAll('.card').length},1);
await test('catalog excludes private PDF metadata',()=>allCards.every(c=>!Object.prototype.hasOwnProperty.call(c,'pdf_import_meta')),true);
await test('catalog expired link denied by server',async()=>{__db.share_links=[{token:'test',expires_at:'2020-01-01'}];await init();return [document.querySelectorAll('.card').length,document.getElementById('catFeed').textContent.includes('истёк')]},[0,true]);
await p.goto('https://app.test/tz.html');await test('TZ invalid link',()=>document.getElementById('app').textContent.includes('Ссылка недействительна'),true);
await p.goto('https://app.test/tz.html?token=test');await test('TZ valid link',async()=>{__tz={id:'t',answers:{full_name:'Клиент'}};await init();return document.querySelectorAll('.section').length>0},true);
await test('TZ autosave',async()=>{answers.full_name='Новое имя';await autoSave();return __writes.some(w=>w.rpc==='submit_tz_form'&&w.args.p_answers.full_name==='Новое имя')},true);
await p.goto('https://app.test/');await p.setViewportSize({width:1440,height:1000});await p.waitForTimeout(200);await p.evaluate(async()=>{const base={status_id:'active',employee_id:'architect',fee_base:'profit',fee_percent:40,created_at:'2026-09-01',end_date:'2026-10-01',price:300000,advance:150000,balance:150000,expenses:10000};__db.projects=[{...base,id:'p1',name:'Квартира · 124 м²',category_id:'design',address:'Демонстрационный проект'},{...base,id:'p2',name:'Загородный дом · 280 м²',category_id:'arch',address:'Демонстрационный проект'},{...base,id:'p3',name:'Сад частной резиденции',category_id:'land'},{...base,id:'b1',name:'Дом на холме',category_id:'build',price:0,advance:0,balance:0}];__db.ledger_entries=[{id:'l1',project_id:'b1',type:'construction_budget',amount:2450000}];__db.invoices=[{project_id:'b1',item_type:'Материал',amount:1770000}];await loadAll()});await p.waitForTimeout(500);await p.screenshot({path:path.join(outDir,'premium-desktop.png'),fullPage:true});await p.setViewportSize({width:390,height:844});await p.waitForTimeout(200);await p.screenshot({path:path.join(outDir,'premium-mobile.png'),fullPage:true});
await p.setViewportSize({width:1440,height:1000});await p.evaluate(()=>openProjectSheet('p2'));await p.screenshot({path:path.join(outDir,'project-overview.png')});await p.locator('#project-tab-team').click();await p.screenshot({path:path.join(outDir,'project-team.png')});
for(const width of [390,360]){await p.setViewportSize({width,height:844});for(const tab of ['overview','team','money','files']){await p.locator('#project-tab-'+tab).click();await test('workspace '+tab+' '+width,()=>{const s=document.querySelector('#projectSheetOverlay .sheet');return s.scrollWidth<=s.clientWidth+1},true);}await p.locator('#project-tab-team').click();await p.screenshot({path:path.join(outDir,'project-team-'+width+'.png')});}
await p.evaluate(async()=>{__db.projects=[{id:'split',name:'Частичные площади',category_id:'design',fee_base:'m2',area:100,price:200000,status_id:'active',end_date:'2026-09-20'}];__db.ledger_entries=[];await loadAll();openProjectSheet('split');});
await test('employee area defaults to whole project',()=>document.getElementById('pf-rp-area').value,'100');
await test('first visualizer 60 square meters',async()=>{document.getElementById('pf-rp-employee').value='visual';document.getElementById('pf-rp-area').value='60';document.getElementById('pf-rp-rate').value='400';await addProjectRolePayout();return [__db.ledger_entries[0].amount,__db.projects[0].area,__db.ledger_entries[0].description.includes('60 м²')]},[24000,100,true]);
await test('second visualizer 40 square meters',async()=>{document.getElementById('pf-rp-employee').value='architect';document.getElementById('pf-rp-area').value='40';await addProjectRolePayout();return [__db.ledger_entries[1].amount,__db.ledger_entries.reduce((s,x)=>s+x.amount,0),__db.projects[0].area]},[16000,40000,100]);
await test('partial area persists after reopen',()=>{openProjectSheet('split');return document.getElementById('pf-compensation-summary').textContent.includes('60 м²')&&document.getElementById('pf-compensation-summary').textContent.includes('40 м²')},true);
await test('invalid employee area rejected',async()=>{document.getElementById('pf-rp-role').value='Чертёжник';document.getElementById('pf-rp-employee').value='visual';const n=__db.ledger_entries.length;for(const v of ['0','-1','101','']){document.getElementById('pf-rp-area').value=v;await addProjectRolePayout();}return __db.ledger_entries.length===n},true);
await test('fractional employee area and rate',async()=>{document.getElementById('pf-rp-area').value='12.5';document.getElementById('pf-rp-rate').value='400.5';await addProjectRolePayout();return __db.ledger_entries[2].amount},5006.25);
await test('partial earnings only after completion',()=>{const before=completedProjectEarningsForRange('2026-09-01','2026-09-30').employees.visual?.earned||0;state.projects[0].status_id='done';const after=completedProjectEarningsForRange('2026-09-01','2026-09-30').employees;return [before,after.visual.earned,after.architect.earned]},[0,29006.25,16000]);
await p.locator('#project-tab-team').click();await p.evaluate(()=>document.getElementById('toast').classList.remove('show'));await p.screenshot({path:path.join(outDir,'partial-area-mobile.png')});
const result={date:new Date().toISOString(),tests,errors,passed:tests.filter(t=>t.pass).length,total:tests.length};fs.writeFileSync(path.join(outDir,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({passed:result.passed,total:result.total,failed:tests.filter(t=>!t.pass),errors}));await b.close();if(result.passed!==result.total||errors.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
