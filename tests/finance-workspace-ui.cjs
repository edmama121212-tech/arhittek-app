const fs=require('fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const U=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
(async()=>{
const db=new PGlite();await db.waitReady;let checks=0;
await db.exec(fs.readFileSync('tests/fixtures/session-security-baseline.sql','utf8'));
await db.query("insert into public.employees(id,name,role,is_admin) values($1,'Мансур','Генеральный директор',true),($2,'Employee','Архитектор',false)",[U(1),U(2)]);
const token=n=>'isolated-finance-token-'+String(n).repeat(48);
await db.query("insert into public.employee_sessions(employee_id,token,expires_at) values($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')",[U(1),token(1),U(2),token(2)]);
await db.query("insert into public.categories(id,name) values($1,'Архитектура'),($2,'Строительство')",[U(3),U(4)]);
await db.query("insert into public.statuses(id,name) values($1,'Завершён'),($2,'В работе')",[U(5),U(6)]);
await db.query("insert into public.projects(id,name,category_id,status_id,employee_id,price) values($1,'Design',$2,$3,$4,100000),($5,'Build',$6,$7,$4,500000)",[U(10),U(3),U(5),U(2),U(11),U(4),U(6)]);
await db.exec(fs.readFileSync('supabase/install-owner-access.sql','utf8'));
await db.exec(fs.readFileSync('supabase/financial-journal.sql','utf8'));
await db.exec(fs.readFileSync('supabase/financial-journal.sql','utf8'));
async function role(n,header=true){await db.exec('reset role;set role anon');await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-session-token':token(n),...(header?{'x-finance-client':'1'}:{})})]);}
async function denied(fn,codes=['42501','22023','23514','40001']){let e;try{await fn()}catch(x){e=x}assert.ok(e,'must reject');assert.ok(codes.includes(e.code),e.code+': '+e.message);checks++}
const snapshot=async()=>(await db.query('select public.get_financial_journal() j')).rows[0].j;
const cmd=(c,p,id,rev)=>db.query('select public.confirm_financial_operation($1,$2,$3,$4) j',[c,p,U(id),rev]);
const chat=async(p,id,rev)=>(await db.query('select public.confirm_finance_chat_operation($1,$2,$3) j',[p,id,rev])).rows[0].j;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++};

await db.exec(fs.readFileSync('supabase/migrations/20261030192422_finance_workspace.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261031103834_finance_zero_start.sql','utf8'));
await db.exec("update arhittek_finance.settings set opening_mode='reconciled',zero_start_date=null where singleton");
await db.exec(fs.readFileSync('supabase/receipt-timing.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261120020000_finance_spending_limits.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129124055_company_and_construction_cash.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129125808_client_receipt_ceiling.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129145700_monthly_construction_income.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129145701_separate_department_funds.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129145702_calendar_month_finance.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129145704_monthly_revenue_receipt_lines.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261101144040_project_completion_accrual.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261107145128_employee_salary_history.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129210000_project_payroll_history.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261129211000_payroll_balance_timing.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261130210000_owner_finance_chat.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261130210500_finance_month_archive.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261130213000_payment_dates.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261202090000_construction_fee_sources.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261202100000_verified_construction_fee_sources.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261202102036_construction_fee_agreements.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261202110510_construction_budget_payments.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261202111300_invoice_payment_integrity.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261202111325_paid_construction_invoices.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261203121500_correct_construction_fee_receipt_dates.sql','utf8'));
await db.exec(`create schema arhittek_client_private;
 create table arhittek_client_private.project_settings(
  project_id uuid primary key, published boolean, revision bigint, source_fingerprint text, updated_by uuid
 );`);
const feeTermsMigration=fs.readdirSync('supabase/migrations').find(name=>name.endsWith('_construction_fee_terms.sql'));
assert.ok(feeTermsMigration,'fee terms migration exists');
await db.exec(fs.readFileSync(`supabase/migrations/${feeTermsMigration}`,'utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261205094937_construction_invoice_payment_dates.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261205101515_construction_invoice_overdraft.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20270101174000_company_amortization.sql','utf8'));
await role(1);
let j=await snapshot();const activatePayload={reason:'Isolated verified cash',confirmed:true,fingerprint:j.fingerprint,cash:100000,amortization:0,projects:[]};
const path=require('path'),{chromium,webkit}=require('playwright'),root=path.resolve(__dirname,'..');
const browser=await(process.env.CATALOG_BROWSER==='webkit'?webkit:chromium).launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,headless:true,args:process.env.CATALOG_BROWSER==='webkit'?[]:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await context.addInitScript({path:path.join(__dirname,'mock.js')});
 await context.route('**/*',route=>{const u=new URL(route.request().url());if(u.protocol==='blob:')return route.continue();let file;
 if(u.origin==='http://127.0.0.1:41731')file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));
 for(const [key,p]of[['xlsx@','xlsx/dist/xlsx.full.min.js'],['jspdf@','jspdf/dist/jspdf.umd.min.js'],['jspdf-autotable@','jspdf-autotable/dist/jspdf.plugin.autotable.min.js']])if(u.href.includes(key))file=path.join(root,'node_modules',p);
 if(file&&fs.existsSync(file))return route.fulfill({path:file,contentType:/\.js$/.test(file)?'text/javascript':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':undefined});return route.fulfill({body:'',contentType:'text/javascript'});});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.exposeFunction('__receiptRows',async()=>(await db.query('select * from public.ledger_entries')).rows);
 await page.exposeFunction('__companyExpenseRows',async()=>(await db.query('select * from public.company_expenses')).rows);
 await page.exposeFunction('__financeRPC',async({name,args={}})=>{try{let data;
 if(name==='get_financial_journal')data=await snapshot();
 else if(name==='confirm_financial_operation')data=(await db.query('select public.confirm_financial_operation($1,$2,$3,$4) j',[args.p_command,args.p_payload,args.p_operation,args.p_revision])).rows[0].j;
 else if(name==='confirm_finance_workspace')data=(await db.query('select public.confirm_finance_workspace($1,$2,$3,$4) j',[args.p_command,args.p_payload,args.p_operation,args.p_revision])).rows[0].j;
 else if(name==='get_financial_journal_history')data=(await db.query('select public.get_financial_journal_history($1) j',[args.p_before])).rows[0].j;
 else if(name==='get_finance_request')data=(await db.query('select public.get_finance_request($1) j',[args.p_operation])).rows[0].j;
 else if(name==='confirm_finance_chat_operation')data=await chat(args.p_proposal,args.p_operation,args.p_revision);
 else if(name==='save_paid_construction_invoice')data=(await db.query('select public.save_paid_construction_invoice($1,$2) j',[args.p_id,args.p_invoice])).rows[0].j;
 else throw new Error('Unexpected isolated RPC '+name);
 return {data,error:null};}catch(e){return {data:null,error:{message:e.message,code:e.code}}}});
 await page.goto('http://127.0.0.1:41731/');await page.waitForFunction(()=>state.financialDataReady);
 await page.evaluate(async()=>{
   const old=sb.rpc.bind(sb);
   sb.rpc=async(n,a)=>{
     if(!['get_financial_journal','confirm_financial_operation','confirm_finance_workspace','get_financial_journal_history','get_finance_request','confirm_finance_chat_operation','save_paid_construction_invoice'].includes(n))return old(n,a);
     const result=await __financeRPC({name:n,args:a});
     if(n==='save_paid_construction_invoice'&&!result.error){
       if(!__db.invoices.some(i=>i.id===result.data.id))__db.invoices.push(result.data);
       __db.ledger_entries=await __receiptRows();
       if(window.__loseInvoiceResponse){
         window.__loseInvoiceResponse=false;
         return {data:null,error:{message:'Simulated lost invoice response'}};
       }
     }
     // Keep background reads consistent with the legacy snapshot under test.
     if(n==='get_financial_journal'&&window.__fixtureJournalActive&&!result.error)return {...result,data:state.financialJournal};
     if(window.__loseOnce&&n==='confirm_finance_workspace'&&!result.error){
       window.__loseOnce=false;return {data:null,error:{message:'Simulated lost response'}};
     }
     return result;
   };
   await loadAll();
 });
 await page.locator('.nav-btn[data-view="view-finance"]').click();await page.waitForSelector('#financeWorkspace');
 eq(await page.locator('#financeWorkspace').getByText('Укажите начальный остаток в настройках денег.',{exact:true}).isVisible(),true);
 await page.evaluate(()=>{window.__beforeZero=state.financialJournal;window.__fixtureJournalActive=true;const j=state.financialJournal;state.financialJournal={...j,opening_mode:'zero',start_date:'2026-11-01',workspace:{...j.workspace,opening_mode:'zero',start_date:'2026-11-01'}};ARHITTEKFinanceWorkspace.render();});
 eq(await page.locator('#financeWorkspace').getByText(/Учёт остатка начнётся/).isVisible(),true);
 eq(await page.locator('#financeWorkspace [data-journal="activate"]').count(),0);
 await page.evaluate(()=>ARHITTEKFinanceWorkspace.openTools('more'));
 await page.locator('#financeWorkspace [data-fw-tab="archive"]').click();eq(await page.locator('#financeWorkspace').getByText(await page.evaluate(()=> 'Операции до '+fmtDate('2026-11-01')),{exact:true}).isVisible(),true);
 await page.evaluate(()=>{window.__fixtureJournalActive=false;state.financialJournal=__beforeZero;ARHITTEKFinanceWorkspace.render();});
 await page.locator('#financeWorkspace [data-fw-tab="overview"]').click();
 await cmd('activate',activatePayload,201,0);await page.evaluate(()=>loadAll());
 eq(await page.locator('#financeWorkspace h1').textContent(),'Финансы');eq(await page.evaluate(()=>ARHITTEKFinanceWorkspace.enabled()),true);
 eq(await page.evaluate(()=>{
  const calculate=ARHITTEKBudget.calculate;
  let calls=0;
  try{
   ARHITTEKBudget.calculate=(...args)=>{calls++;return calculate(...args)};
   ARHITTEKFinanceWorkspace.render();
   return calls;
  }finally{ARHITTEKBudget.calculate=calculate;}
 }),0);
 const homeLabels=['Поступления','Расходы','Выплаты сотрудникам','Выведено'];
 const homeCash=page.locator('#financeWorkspace .fw-overview-title .fw-company-balance strong');
 eq(await page.locator('.studio-money-grid article span').allTextContents(),homeLabels);
 eq(await page.locator('#financeWorkspace button').count(),2);
 await page.locator('#settingsBtn').click();
 await page.locator('#studio-finance summary').click();
 const balanceOpener=page.locator('[data-finance-tool="balance"]');
 await balanceOpener.click();
 eq(await page.locator('#financeWorkspaceModal h2').textContent(),'Изменить остаток компании');
 eq(await page.locator('#financeWorkspaceModal [name="target"]').count(),1);
 await page.locator('#financeWorkspaceModal [data-close]').click();
 eq(await balanceOpener.evaluate(b=>document.activeElement===b),true);
 await page.locator('[data-finance-tool="record-income"]').click();
 eq(await page.locator('#financeWorkspaceModal h2').textContent(),'Записать поступление');
 await page.keyboard.press('Escape');
 await page.locator('[data-finance-tool="record-withdrawal"]').click();
 eq(await page.locator('#companyExpenseSheetTitle').textContent(),'Вывод денег');
 eq(await page.locator('#cex-category').inputValue(),'Вывод средств');
 eq(await page.locator('#companyExpenseSheetOverlay').evaluate(el=>el.classList.contains('active')),true);
 await page.locator('#cex-cancel').click();
 await page.locator('[data-finance-tool="history"]').click();
 eq(await page.locator('#financeWorkspace h1').textContent(),'История операций');
 await page.locator('[data-fw="back-settings"]').click();
 eq(await page.locator('[data-finance-tool="history"]').evaluate(b=>document.activeElement===b),true);
 await page.locator('#nav-finance').click();
 await page.evaluate(()=>ARHITTEKFinanceWorkspace.refresh());
 const priorJournal=await page.evaluate(()=>state.financialJournal);
 await page.evaluate(()=>{
   window.__fixtureJournalActive=true;
   const j=state.financialJournal,balances={reserve:315800,'project:construction':472000};
   state.financialJournal={...j,balances,workspace:{...j.workspace,balances,reserve:315800,cash:787800,company_cash:315800,object_cash:472000,
     wallets:[{...j.workspace.wallets.find(w=>w.is_default),balance:787800}]}};
   ARHITTEKFinanceWorkspace.render();
 });
 eq((await homeCash.innerText()).replace(/[^0-9]/g,''),'315800');
 await page.evaluate(()=>ARHITTEKFinanceWorkspace.openTools('accounts'));
 const accountView=page.locator('#financeWorkspace');
 eq(await accountView.locator('h1').textContent(),'Счета и сверка');
 eq((await accountView.locator('.fw-row strong').innerText()).split(',')[0].replace(/[^0-9]/g,''),'315800');
 eq(await accountView.getByRole('button',{name:'Сверить отдельный счёт'}).count(),0);
 await accountView.getByRole('button',{name:'Изменить баланс компании',exact:true}).click();
 const countModal=page.locator('#financeWorkspaceModal');
 eq((await countModal.locator('.fw-row strong').innerText()).split(',')[0].replace(/[^0-9]/g,''),'315800');
 await countModal.locator('[name=target]').fill('315800');
 eq(await countModal.locator('[data-fw-count-preview]').innerText(),'Пересчёт совпадает с учётом.');
 await countModal.locator('[name=reason]').fill('Сверка собственных денег');
 await countModal.getByRole('switch').check();
 await countModal.locator('[type=submit]').click();
 await countModal.getByText('Указанная сумма уже совпадает с остатком').waitFor();
 await countModal.locator('[data-close]').click();
 await page.evaluate(()=>{
   const wallets=state.financialJournal.workspace.wallets;
   wallets[0].balance-=10000;
   wallets.push({id:'test-bank',name:'Банк',active:true,balance:10000});
   ARHITTEKFinanceWorkspace.render();
 });
 eq((await accountView.locator('.fw-row strong').innerText()).split(',')[0].replace(/[^0-9]/g,''),'315800');
 await accountView.getByText('Платёжные счета',{exact:true}).click();
 eq(await accountView.locator('[data-fw-section="payment-accounts"] li').allTextContents(),['Основной счёт','Банк']);
 await accountView.getByRole('button',{name:'Сверить отдельный счёт',exact:true}).click();
 eq(await countModal.locator('select[name="wallet_id"] option').allTextContents(),['Основной счёт','Банк']);
 await countModal.locator('[data-close]').click();
 await page.locator('#nav-finance').click();
 for(const [cash,reserve] of [[105000,-2037600],[400,-2400],[-50,-200],[400,100],[0,0]]){
  await page.evaluate(({journal,cash,reserve})=>{
   const balances={reserve,amortization:cash-reserve};
   state.financialJournal={...journal,balances,workspace:{...journal.workspace,balances,cash,company_cash:cash,object_cash:0,reserve,wallets:[
    {...journal.workspace.wallets.find(w=>w.is_default),balance:cash-10},{id:'other-wallet',name:'Банк',active:true,balance:10}]}};
   ARHITTEKFinanceWorkspace.render();
  },{journal:priorJournal,cash,reserve});
  eq(await page.evaluate(()=>{
   const form={kind:'expense'},allowed=amount=>{
    try{checkCompanyMoneyWithdrawal(form,{category:COMPANY_WITHDRAWAL_CATEGORY,amount});return true;}
    catch(e){if(!e.message.includes('превышает баланс'))throw e;return false;}
   };
   return [companyWithdrawalLimit(form),allowed(100000),allowed(105000),allowed(105000.01)];
  }),[Math.max(0,cash),cash>=100000,cash>=105000,false]);
  const view=page.locator('#financeWorkspace');
  eq(await view.locator('.fw-overview-grid article > span').allTextContents(),homeLabels);
  eq((await homeCash.innerText()).replace(/[\s₽]/g,''),String(cash));
  eq(/сейф|резерв|ожидаем/i.test(await view.innerText()),false);
 }
 await page.evaluate(journal=>{window.__fixtureJournalActive=false;state.financialJournal=journal;ARHITTEKFinanceWorkspace.openTools('more');},priorJournal);
 const workspace=page.locator('#financeWorkspace');
 eq(await page.evaluate(()=>{ARHITTEKFinanceWorkspace.render();return document.activeElement===document.querySelector('#financeWorkspace h1');}),true);
 eq(await workspace.locator('.fw-group h2').allTextContents(),['Поступления','Найти операцию','Запланировать','Настроить']);
 eq(await workspace.locator('.fw-grid').isVisible(),false);
 for(const width of [320,390,768,1280]){
  await page.setViewportSize({width,height:844});
  eq(await workspace.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 }
 await workspace.locator('[data-fw-section="month-report"] summary').click();
 eq(await workspace.locator('.fw-grid').isVisible(),true);
 for(const screen of ['accounts','settings','history']){
  await workspace.locator('[data-fw-tab="'+screen+'"]').click();
  if(screen==='history'){
   const search=workspace.locator('[data-fw-search]');
   const sample=await page.evaluate(()=>{
    const original=state.financialJournal;
    try{
     const deltas=[10000,-10000,0];
     const reserves=[500,-3500,0];
     const reasons=['Аванс [этап 3]','Выплата [salary:2026-11] [funded:0] [plan:bbbbbbbb-cccc-dddd-eeee-ffffffffffff]','Распределение'];
     state.financialJournal={...original,history:[],operations:deltas.map((cash_delta,i)=>({id:'movement-'+i,kind:'activate',reason:reasons[i],cash_delta,revision:i+1,created_at:'2026-11-19T12:00:00Z',balances_after:{reserve:reserves[i]}}))};
     ARHITTEKFinanceWorkspace.render();
     const entries=Array.from(document.querySelectorAll('[data-fw-operation]'));
     const values=entries.map(entry=>[entry.querySelector('.fw-row span').textContent,entry.querySelector('.fw-row strong').textContent.replace(/\s/g,''),entry.querySelectorAll('.fw-row span').length]);
     const field=document.querySelector('[data-fw-search]');
     const filter=q=>{field.value=q;field.dispatchEvent(new Event('input'));return entries.filter(e=>!e.hidden).length;};
     const deficits=entries.map(entry=>{
      const deficit=[...entry.querySelectorAll('.fw-row')].find(r=>r.querySelector('span').textContent==='Не покрыто деньгами');
      return deficit?.querySelector('strong').textContent.replace(/\s/g,'')||null;
     });
     const reserveValues=entries.map(entry=>entry.querySelectorAll('.fw-row strong').length);
     return [values,deficits,reserveValues,filter('10 000'),filter('-10000'),filter('Расход'),
      entries.map(entry=>entry.querySelector('h3').textContent),filter('[salary:2026-11]'),filter('[funded:0]'),filter('[plan:bbbbbbbb-cccc-dddd-eeee-ffffffffffff]'),filter('ноябрь')];
    }finally{state.financialJournal=original;ARHITTEKFinanceWorkspace.render();}
   });
   eq(sample,[[['Поступление','10000,00₽',1],['Расход','10000,00₽',1],['Движение денег','0,00₽',1]],[null,null,null],[1,1,1],2,1,1,['Аванс [этап 3]','Выплата · ноябрь 2026 г.','Распределение'],1,1,1,1]);
   await search.fill('операция-которой-нет');
   eq(await workspace.locator('[data-fw-no-match]').isVisible(),true);
   await page.evaluate(()=>ARHITTEKFinanceWorkspace.render());
   eq(await search.inputValue(),'операция-которой-нет');
   await search.fill('');
   eq(await workspace.locator('[data-fw-no-match]').isVisible(),false);
  }
  await workspace.locator('[data-fw-tab="more"]').click();
 }
 for(const [screen,message] of [['history','В истории пока нет подтверждённых операций.'],['calendar','В календаре пока нет платежей.']]){
  await workspace.locator('[data-fw-tab="'+screen+'"]').click();
  const emptyResult=await page.evaluate(()=>{
   const original=state.financialJournal;
   try{
    state.financialJournal={...original,operations:[],history:[],workspace:{...original.workspace,items:[],unmatched:[],unscheduled_projects:[],changes:[],links:[]}};
    ARHITTEKFinanceWorkspace.render();
    const section=document.getElementById('financeWorkspace');
    return [section.textContent,section.querySelectorAll('[data-fw-section="unmatched"],[data-fw-section="payment-links"],[data-fw-section="plan-history"]').length];
   }finally{state.financialJournal=original;ARHITTEKFinanceWorkspace.render();}
  });
  eq(emptyResult[0].includes(message),true);
  eq(emptyResult[1],0);
  await workspace.locator('[data-fw-tab="more"]').click();
 }
 eq(await page.locator('#financeWorkspace .fw-grid small').allTextContents(),['Поступления','Расходы','Выплаты сотрудникам','Выведено']);
 const cashCases=await page.evaluate(()=>{
  const original={...state},day=financeToday();
  const project={id:'design',name:'Договор',price:50000,advance:0,fee_percent:20,fee_base:'price',employee_id:'worker'};
  const ledger=[],workspace={as_of:day,items:[]};
  try{
   Object.assign(state,{projects:[project],financialProjects:[project],invoices:[],ledger,employees:[{id:'worker',role:'Исполнитель'}],companyIncome:[],companyExpenses:[],financialStatusHistory:[],statuses:[]});
   const totals=()=>{const {revenue,expense,staff,withdrawn,forecast}=ARHITTEKFinanceWorkspace.managementSummary(state,workspace);return [revenue,expense,staff,withdrawn,forecast]};
   const results=[totals()];
   project.advance=40000;
   ledger.push({id:'receipt',type:'advance',project_id:project.id,amount:40000,entry_date:day});
   results.push(totals());
   workspace.items.push({direction:'expense',origin:'plan',project_id:project.id,remaining:2000.35});
   results.push(totals());
   workspace.items[0].remaining=0;
   ledger.push({type:'project_expense',project_id:project.id,amount:2000.35,entry_date:day});
   project.fee_paid=2500;
   ledger.push({type:'fee_payment',project_id:project.id,payee_employee_id:'worker',amount:2500,entry_date:day});
   results.push(totals());
   project.advance=50000;
   ledger.push({type:'final_payment',project_id:project.id,amount:10000,entry_date:day});
   results.push(totals());
   return results;
  }finally{Object.assign(state,original);}
 });
 eq(cashCases,[[0,0,0,0,40000],[40000,0,0,0,0],[40000,0,0,0,-2000.35],[40000,2000.35,2500,0,2500],[50000,2000.35,2500,0,-7500]]);
 await page.locator('#financeWorkspace [data-fw="record-income"]').click();
 const modal=page.locator('#financeWorkspaceModal');
 const amount=modal.locator('[name="amount"]'),paidOn=modal.locator('[name="date"]');
 eq(await amount.evaluate(input=>input.validity.valueMissing),true);
 eq(await modal.locator('[name="label"]').evaluate(input=>input.validity.valueMissing),true);
 const today=await paidOn.inputValue();
 await paidOn.fill('2099-12-31');
 eq(await paidOn.evaluate(input=>!input.checkValidity()&&(input.validity.rangeOverflow||input.validity.customError)),true);
 await paidOn.fill(today);
 eq(await paidOn.evaluate(input=>input.checkValidity()),true);
 await modal.locator('[name="label"]').fill('Actual company income');await modal.locator('[name="amount"]').fill('1000');eq(await modal.locator('[name="employee_id"]').isVisible(),false);await modal.locator('[type="submit"]').click();
 await page.waitForFunction(()=>!document.getElementById('financeWorkspaceModal')&&state.financialJournal.workspace.cash===101000);eq((await snapshot()).workspace.reserve,100950);
 eq(await workspace.locator('[data-fw="record-expense"]').count(),0);
 await workspace.locator('[data-fw="record-income"]').click();await modal.locator('[name="label"]').fill('Lost response receipt');await modal.locator('[name="amount"]').fill('200');await modal.locator('summary').click();await modal.locator('[name="reason"]').fill('Lost response scenario');await page.evaluate(()=>window.__loseOnce=true);await modal.locator('[type="submit"]').click();
 await modal.locator('[role="alert"]').filter({hasText:'Simulated lost response'}).waitFor();eq((await snapshot()).workspace.cash,101200);
 await modal.locator('[data-close]').click();await page.locator('#financeWorkspace [data-fw="retry"]').click();await page.waitForFunction(()=>state.financialJournal.workspace.cash===101200&&!document.querySelector('[data-fw="retry"]'));
 eq((await db.query('select count(*)::int n from public.company_income where amount=200')).rows[0].n,1);
 await page.locator('#financeWorkspace [data-fw-tab="calendar"]').click();await page.locator('#financeWorkspace [data-fw="expense"]').click();await modal.locator('[name="label"]').fill('Known future obligation');await modal.locator('[name="amount"]').fill('3000');await modal.locator('summary').click();await modal.locator('[name="reason"]').fill('Confirmed service agreement');await modal.locator('[type="submit"]').click();await page.waitForSelector('#financeWorkspaceModal',{state:'detached'});
 eq((await snapshot()).workspace.items.some(x=>x.label==='Known future obligation'),true);
 await page.evaluate(()=>ARHITTEKFinanceWorkspace.openTools('more'));
 await page.locator('#financeWorkspace [data-fw-tab="forecast"]').click();eq(await page.locator('#financeWorkspace').getByText('Прогноз по проектам',{exact:true}).isVisible(),true);
 for(const width of [320,390,1024]){await page.setViewportSize({width,height:844});eq(await page.locator('#financeWorkspace').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);}
 await page.setViewportSize({width:390,height:844});await page.locator('#financeWorkspace [data-fw-tab="overview"]').click();
 if(process.env.FINANCE_SCREENSHOT)await page.screenshot({path:process.env.FINANCE_SCREENSHOT,fullPage:true});
 const before=(await snapshot()).workspace.cash;eq(await page.evaluate(()=>{const old=state.financialJournal;return ARHITTEKFinanceWorkspace.accepted({...old,revision:old.revision-1,workspace:{...old.workspace,revision:old.revision-1}},{token:session.token,id:session.employeeId})}),false);eq((await snapshot()).workspace.cash,before);

 // Correct a current receipt as previously received; real DB backs the form.
 const receiptDay=(await snapshot()).workspace.as_of;
 await db.query("insert into public.ledger_entries(id,project_id,type,amount,entry_date,description) values($1,$2,'advance',50000,$3,'Forgotten customer payment')",[U(901),U(10),receiptDay]);
 await page.evaluate(async()=>{__db.ledger_entries=await __receiptRows();await loadAll();});
 const receiptCash=(await snapshot()).workspace.cash;
 await page.evaluate(()=>ARHITTEKFinanceWorkspace.openTools('more'));
 await page.locator('#financeWorkspace [data-fw-tab="history"]').click();
 await page.locator('#financeWorkspace summary').filter({hasText:'Исправить дату или учёт оплаты клиента'}).click();
 await page.locator('[data-fw="correct-receipt"][data-id="'+U(901)+'"]').click();
 await modal.locator('[name="mode"]').selectOption('before');
 eq(await modal.locator('[name="date"]').isDisabled(),true);
 await modal.locator('[name="reason"]').fill('Was received before opening cash was confirmed');
 await modal.locator('[type="submit"]').click();
 await page.waitForSelector('#financeWorkspaceModal',{state:'detached'});
 eq((await snapshot()).workspace.cash,receiptCash-50000);
 await page.evaluate(async()=>{__db.ledger_entries=await __receiptRows();await loadAll();});
 const receipt=(await db.query('select * from public.ledger_entries where id=$1',[U(901)])).rows[0];
 eq(receipt.received_before_start,true);eq(Number(receipt.amount),50000);
 const excluded=await page.evaluate(()=>!ARHITTEKCash.cashEvents(state).some(x=>x.row.id==='20000000-0000-4000-8000-000000000901'));
 eq(excluded,true);
 const validReceipt=U(902),designId=U(10);
 await db.query("insert into public.ledger_entries(id,project_id,type,amount,entry_date,description) values($1,$2,'final_payment',10000,$3,'Partial final payment')",[validReceipt,designId,receiptDay]);
 await db.query('update public.projects set advance=60000,balance=40000 where id=$1',[designId]);
 await page.evaluate(async({designId})=>{
   __db.projects=[{id:designId,name:'Договор',category_id:'design',fee_base:'m2',status_id:'active',price:100000,advance:60000,balance:40000}];
   __db.ledger_entries=await __receiptRows();await loadAll();openProjectSheet(designId);
 },{designId});
 await page.locator('#project-tab-money').click();
 const cancelReceipt=page.locator('#pf-payment-history .list-item').filter({hasText:'Partial final payment'}).getByTitle('Отменить платёж');
 await cancelReceipt.click();await page.locator('#journalReason').fill('Неверная сумма второго перевода');
 await page.locator('#journalConfirm').click();await page.waitForSelector('#financialJournalSheet',{state:'detached'});
 const reversed=await db.query('select advance,balance,(select deleted_at is not null from public.ledger_entries where id=$2) cancelled from public.projects where id=$1',[designId,validReceipt]);
 eq([Number(reversed.rows[0].advance),Number(reversed.rows[0].balance),reversed.rows[0].cancelled],[50000,50000,true]);
 await db.query('update public.projects set client_payment_limit=50090.25 where id=$1',[designId]);
 await page.evaluate(async id=>{
   closeProjectSheet();
   Object.assign(__db.projects.find(p=>p.id===id),{client_payment_limit:50090.25,advance:50000});
   __db.ledger_entries=await __receiptRows();
   await loadAll();
   const rpc=sb.rpc.bind(sb);window.__workspaceSends=0;
   sb.rpc=(name,args)=>{if(name==='confirm_finance_workspace')++window.__workspaceSends;return rpc(name,args);};
   ARHITTEKFinanceWorkspace.openTools('more');
 },designId);
 await workspace.locator('[data-fw="record-income"]').click();
 await modal.locator('[name="label"]').fill('Часть оплаты по договору');
 const projectField=modal.locator('[name="project_id"]'),submit=modal.locator('button[type="submit"]');
 const limitHint=modal.locator('#fw-receipt-limit');
 await projectField.selectOption(designId);
 eq(await amount.getAttribute('max'),'90.25');
 eq(await amount.getAttribute('aria-describedby'),'fw-receipt-limit');
 eq(await limitHint.isVisible(),true);
 await amount.fill('90.26');eq(await submit.isDisabled(),true);
 await amount.fill('90.25');eq(await submit.isEnabled(),true);
 await page.evaluate(id=>{state.projects.find(p=>p.id===id).advance=50090.25;
   document.querySelector('#financeWorkspaceModal form').requestSubmit();},designId);
 eq(await page.evaluate(()=>__workspaceSends),0);eq(await submit.isDisabled(),true);eq(await amount.getAttribute('max'),'0');
 eq((await limitHint.textContent()).length>0,true);
 await projectField.selectOption('');
 eq(await amount.getAttribute('max'),null);eq(await submit.isEnabled(),true);eq(await limitHint.isVisible(),false);
 await modal.locator('[data-close]').click();

 const plan=await db.query('select public.confirm_finance_workspace($1,$2,$3,$4) j',['plan',{
   label:'Оплата частями',reason:'Согласована оплата частями',amount:150,direction:'income',project_id:designId,
   funding:'project:'+designId,certainty:'confirmed',due_date:receiptDay
 },U(905),(await snapshot()).revision]);
 const key=plan.rows[0].j.workspace.items.find(item=>item.label==='Оплата частями').key;
 await page.evaluate(async()=>{await loadAll();ARHITTEKFinanceWorkspace.openTools('calendar');});
 await workspace.locator('[data-fw="pay"][data-id="'+key+'"]').click();
 eq(await amount.inputValue(),'90.25');eq(await amount.getAttribute('max'),'90.25');eq(await submit.isEnabled(),true);
 await amount.fill('91');eq(await submit.isDisabled(),true);
 await amount.fill('90.25');await modal.locator('[name="reason"]').fill('Поступили деньги по договору');await submit.click();
 await modal.waitFor({state:'detached'});
 eq(await page.evaluate(()=>__workspaceSends),1);
 eq(Number((await snapshot()).workspace.items.find(item=>item.key===key).remaining),59.75);
 const paidProject=(await db.query('select advance,client_payment_limit from public.projects where id=$1',[designId])).rows[0];
 eq([Number(paidProject.advance),Number(paidProject.client_payment_limit)],[50090.25,50090.25]);
 const buildId=U(11),buildAccount='project:'+buildId,buildName='Стройка заказчика';
 await page.evaluate(async({id,name})=>{
   __db.projects.push({id,name,category_id:'build',status_id:'active',price:500000,advance:0});
   await loadAll();ARHITTEKFinanceWorkspace.openTools('more');
 },{id:buildId,name:buildName});
 const beforeSite=await snapshot();
 if(beforeSite.workspace.as_of>='2027-01-01'){
  const limit=Math.round(beforeSite.workspace.company_cash*100)-Math.round(beforeSite.workspace.company_amortization.total*100);
  assert.ok(limit>0&&beforeSite.workspace.company_amortization.total>0);
  const take=(id,cents)=>db.query("insert into public.company_expenses(id,amount,expense_date,category,description) values($1,$2,$3,'Вывод средств','Check savings')",[U(id),cents/100,beforeSite.workspace.as_of]);
  await denied(()=>take(99001,limit+1),['23514']);
  await db.exec('begin');
  try{
   await take(99002,limit);
   const full=(await snapshot()).workspace;
   eq(full.company_cash,beforeSite.workspace.company_amortization.total);
   eq(full.object_cash,beforeSite.workspace.object_cash);
  }finally{await db.exec('rollback');}
 }
 await workspace.locator('[data-fw="record-income"]').click();
 await projectField.selectOption(buildId);
 eq(await modal.getByText('Деньги поступят на объект «'+buildName+'».',{exact:true}).isVisible(),true);
 await modal.locator('[name="label"]').fill('Аванс на закупки');await amount.fill('600');await submit.click();
 await modal.waitFor({state:'detached'});
 const fundedSite=await snapshot(),openingSiteFunds=Number(beforeSite.balances[buildAccount]||0);
 eq(Number(fundedSite.balances[buildAccount]),openingSiteFunds+600);
 eq(fundedSite.balances.reserve,beforeSite.balances.reserve);
 eq(fundedSite.workspace.company_amortization,beforeSite.workspace.company_amortization);
 await page.evaluate(()=>ARHITTEKFinanceWorkspace.openTools('calendar'));
 const makeSitePlan=async(label,value,obligation=false)=>{
   await workspace.locator('[data-fw="expense"]').click();
   await projectField.selectOption(buildId);
   const funding=modal.locator('[name="funding"]');
   eq(await funding.locator('option').evaluateAll(options=>options.map(o=>o.value)),[buildAccount]);
   await projectField.selectOption(designId);
   eq(await funding.locator('option[value="reserve"]').count(),1);
   eq(await funding.locator('option[value="'+buildAccount+'"]').count(),0);
   await projectField.selectOption(buildId);
   await modal.locator('[name="label"]').fill(label);await amount.fill(value);
   if(obligation)await modal.locator('[name="obligation"]').selectOption('true');
   await submit.click();await modal.waitFor({state:'detached'});
   return (await snapshot()).workspace.items.find(item=>item.label===label);
 };
 const materialsPlan=await makeSitePlan('Окончательная закупка материалов','1000');
 eq(materialsPlan.funding,buildAccount);
 const siteBalance=Number(fundedSite.balances[buildAccount]);
 await workspace.locator('[data-fw="pay"][data-id="'+materialsPlan.key+'"]').click();
 eq(await amount.getAttribute('max'),String(Math.min(1000,siteBalance)));
 await amount.fill('230');await modal.locator('[name="reason"]').fill('Материалы для этого объекта');
 await submit.click();await modal.waitFor({state:'detached'});
 const afterMaterials=await snapshot();
 eq(Number(afterMaterials.balances[buildAccount]),siteBalance-230);
 eq(afterMaterials.balances.reserve,beforeSite.balances.reserve);
 const hold=await makeSitePlan('Оплата подрядчику','70',true);
 eq(hold.terms.original_funding,buildAccount);eq(hold.funding,'obligation:'+hold.id);
 await workspace.locator('[data-fw="pay"][data-id="'+hold.key+'"]').click();
 eq(await amount.getAttribute('max'),'70');
 await modal.locator('[name="reason"]').fill('Расчёт с подрядчиком');await submit.click();await modal.waitFor({state:'detached'});
 const afterHold=await snapshot();
 eq(afterHold.balances.reserve,beforeSite.balances.reserve);eq(Number(afterHold.balances[buildAccount]),siteBalance-300);
 eq(Number(afterHold.balances[hold.funding]||0),0);
 const sends=await page.evaluate(()=>__workspaceSends);
 await page.evaluate(({source,id})=>{
   window.__fixtureJournalActive=true;
   const items=state.financialJournal.workspace.items;
   const base=items.find(i=>i.key===id);
   items.push({...base,key:'old-company-source',funding:'reserve'},{...base,key:'other-project',project_id:null,funding:source});
   ARHITTEKFinanceWorkspace.render();
 },{source:buildAccount,id:materialsPlan.key});
 for(const id of ['old-company-source','other-project']){
   await workspace.locator('[data-fw="pay"][data-id="'+id+'"]').click();
   eq(await modal.count(),0);
   eq(await page.locator('#toast').textContent(),'Источник оплаты не соответствует объекту. Отмените неоплаченный остаток плана и создайте план из бюджета нужного объекта.');
 }
 eq(await page.evaluate(()=>__workspaceSends),sends);
 await page.evaluate(({site,worker,baseKey})=>{
   const journal=state.financialJournal,ws=journal.workspace,base=ws.items.find(i=>i.key===baseKey);
   for(const [key,funding,employee_id,value] of [
    ['own-costs','costs:'+site,null,40],['own-team','team:'+site+':'+worker+':2026-11',worker,20]
   ]){
    ws.items.push({...base,key,funding,employee_id,origin:'funded',remaining:value});
    for(const balances of new Set([ws.balances,journal.balances])){
     balances['project:'+site]-=value;balances[funding]=value;
    }
   }
   ws.items.push({...base,id:'foreign-hold',key:'foreign-hold',funding:'obligation:foreign-hold',terms:{original_funding:'reserve'}});
   ARHITTEKFinanceWorkspace.render();
 },{site:buildId,worker:U(2),baseKey:materialsPlan.key});
 for(const [key,max] of [['own-costs','40'],['own-team','20']]){
   await workspace.locator('[data-fw="pay"][data-id="'+key+'"]').click();eq(await amount.getAttribute('max'),max);
   await modal.locator('[data-close]').click();
 }
 await workspace.locator('[data-fw="pay"][data-id="foreign-hold"]').click();eq(await modal.count(),0);
 await workspace.locator('[data-fw="pay"][data-id="'+materialsPlan.key+'"]').click();
 await amount.fill('50');await modal.locator('[name="reason"]').fill('Проверка доступных денег');
 await page.evaluate(account=>{
   const journal=state.financialJournal;
   for(const balances of new Set([journal.balances,journal.workspace.balances])){
    balances.reserve+=balances[account]-10;balances[account]=10;
   }
 },buildAccount);
 await submit.click();
 eq(await modal.getByRole('alert').textContent(),await page.evaluate(()=> 'На эту оплату из денег объекта «Стройка заказчика» доступно '+new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(10)+'.'));
 eq(await page.evaluate(()=>__workspaceSends),sends);
 await modal.locator('[data-close]').click();await page.evaluate(async()=>{window.__fixtureJournalActive=false;await loadAll();});
 const beforeFee=await snapshot(),free=Number(beforeFee.balances[buildAccount]);
 await page.evaluate(async id=>{
   __db.ledger_entries=await __receiptRows();await loadAll();openObjectView(id);
   const rpc=sb.rpc.bind(sb);
   window.__feeCommands=[];
   sb.rpc=async(name,args)=>{
     const result=await rpc(name,args);
     if(name==='confirm_financial_operation'&&args.p_command==='transfer'){
       __feeCommands.push(args.p_operation);
       if(__feeCommands.length===1&&!result.error)return {data:null,error:{message:'Ответ не получен'}};
     }
     return result;
   };
 },buildId);
 const feeButton=page.locator('#objSummary [data-record-site-fee]'),feeDialog=page.locator('#financialJournalSheet');
 await feeButton.click();
 await feeDialog.getByLabel('Как получен гонорар').selectOption('budget');
 const feeAmount=feeDialog.getByLabel('Сумма, полученная компанией, ₽');
 eq(await feeAmount.inputValue(),'');eq(Number(await feeAmount.getAttribute('max')),free);
 await feeAmount.fill(String(free+0.01));await feeDialog.getByLabel('Основание выплаты').fill('Гонорар по акту работ');
 await feeDialog.locator('#journalConfirm').click();
 eq((await feeDialog.getByRole('alert').textContent()).includes('Укажите сумму'),true);
 await feeAmount.fill('45.25');await feeDialog.locator('#journalConfirm').click();
 await page.waitForFunction(()=>document.querySelector('#journalFormError')?.textContent.includes('Ответ не получен'));
 await feeDialog.locator('#journalCancel').click();await page.evaluate(async()=>{await loadAll();});
 eq(await feeButton.innerText(),'Проверить запись гонорара');
 await feeButton.click();eq(await feeDialog.locator('input').count(),0);await feeDialog.locator('#journalConfirm').click();
 await feeDialog.waitFor({state:'detached'});await page.waitForFunction(()=>!loadAllInFlight);
 const afterFee=await snapshot(),fees=w=>Number(w.construction_fees_received[buildId]||0);
 const held=w=>Number(w.construction_cash_by_project[buildId]||0);
 eq(fees(afterFee.workspace)-fees(beforeFee.workspace),45.25);
 eq(held(beforeFee.workspace)-held(afterFee.workspace),45.25);
 if(afterFee.workspace.as_of>='2027-01-01')eq(Math.round((afterFee.workspace.company_amortization.total-beforeFee.workspace.company_amortization.total)*100),226);
 eq(Number(afterFee.workspace.company_cash)-Number(beforeFee.workspace.company_cash),45.25);
 eq(Number(afterFee.workspace.construction_month.revenue)-Number(beforeFee.workspace.construction_month.revenue),45.25);
 eq(afterFee.workspace.cash,beforeFee.workspace.cash);
 eq(afterFee.workspace.wallets,beforeFee.workspace.wallets);
 eq(await page.evaluate(()=>__feeCommands.length===2&&__feeCommands[0]===__feeCommands[1]),true);
 eq(await page.evaluate(id=>getConstructionFinancials(state.projects.find(p=>p.id===id)).balance,buildId),held(afterFee.workspace));
 const feeOp=afterFee.operations.find(o=>o.reason==='Гонорар по акту работ');
 eq([feeOp.kind,feeOp.cash_delta,feeOp.changes[buildAccount],feeOp.changes.reserve],['transfer',0,-45.25,45.25]);
 await cmd('reverse',{operation:feeOp.id,reason:'Отмена проверочного получения'},985,afterFee.revision);
 const afterUndo=await snapshot();
 eq(fees(afterUndo.workspace),fees(beforeFee.workspace));eq(held(afterUndo.workspace),held(beforeFee.workspace));
 eq(afterUndo.workspace.company_cash,beforeFee.workspace.company_cash);
 eq(afterUndo.workspace.company_amortization,beforeFee.workspace.company_amortization);
 eq(afterUndo.workspace.construction_month.revenue,beforeFee.workspace.construction_month.revenue);
 const feeLines=afterUndo.workspace.construction_month.fee_lines;
 eq(feeLines.filter(line=>line.project_id===buildId&&Math.abs(line.amount)===45.25).map(line=>line.amount),[45.25,-45.25]);
 eq(Math.round(feeLines.reduce((sum,line)=>sum+line.amount,0)*100),Math.round(afterUndo.workspace.construction_month.revenue*100));
 // Historical settlements retain their payment month after a later mid-month cash opening.
 await db.exec('begin');
 try{
   await db.exec("reset role; update arhittek_finance.settings set activated_at='2020-10-01 00:00:00+03' where singleton");
   await role(1);
   const payHistoricalFee=async(id,amount,date)=>cmd('transfer',{
     from:buildAccount,to:'reserve',amount,date,reason:'Гонорар по акту'
   },id,(await snapshot()).revision);
   await payHistoricalFee(2901,5,'2020-10-31');
   await payHistoricalFee(2902,12.25,'2020-11-06');
   await db.exec("reset role; update arhittek_finance.settings set opening_mode='zero',zero_start_date='2020-11-14' where singleton");
   await role(1);
   const actuals=async date=>(await db.query('select arhittek_finance.monthly_construction_actuals($1) actuals',[date])).rows[0].actuals;
   const month=(revenue,paidDate)=>({revenue,expense:0,fee_lines:paidDate?[{project_id:buildId,date:paidDate,amount:revenue}]:[]});
   eq(await actuals('2020-10-31'),month(5,'2020-10-31'));
   eq(await actuals('2020-11-05'),month(0));
   eq(await actuals('2020-11-06'),month(12.25,'2020-11-06'));
   eq(await actuals('2020-11-30'),month(12.25,'2020-11-06'));
   eq(await actuals('2020-12-01'),month(0));
   const archive=(await snapshot()).workspace.construction_history;
   eq(archive['2020-10'],month(5,'2020-10-31'));
   eq(archive['2020-11'],month(12.25,'2020-11-06'));
   await role(2);
   await denied(()=>actuals('2020-11-06'),['42501']);
 }finally{await db.exec('rollback');}
 const scheduledFee=await db.query('select public.confirm_finance_workspace($1,$2,$3,$4) j',['plan',{
   label:'Гонорар по этапу',reason:'По договору с заказчиком',amount:12.55,direction:'release',
   funding:buildAccount,project_id:buildId,certainty:'confirmed',due_date:receiptDay
 },U(986),afterUndo.revision]);
 const feeKey=scheduledFee.rows[0].j.workspace.items.find(item=>item.label==='Гонорар по этапу').key;
 await page.evaluate(async()=>{await loadAll();});
 eq(await feeButton.innerText(),'Записать гонорар вне плана');
 const plannedFeeButton=page.locator('#objSummary [data-site-fee-plan]').filter({hasText:'Гонорар по этапу'});
 await plannedFeeButton.click();eq(await modal.locator('h2').innerText(),'Получить гонорар по плану');
 eq(Number(await modal.locator('[name="amount"]').inputValue()),12.55);
 await modal.locator('[name="reason"]').fill('Оплата по этапу подтверждена заказчиком');
 await modal.locator('[type="submit"]').click();await modal.waitFor({state:'detached'});
 const settledFee=await snapshot();
 eq(settledFee.workspace.items.some(item=>item.key===feeKey),false);
 eq(Math.round((fees(settledFee.workspace)-fees(afterUndo.workspace))*100),1255);
 eq(Math.round((held(afterUndo.workspace)-held(settledFee.workspace))*100),1255);
 eq(await plannedFeeButton.count(),0);
 // Raw inserts exercise the same boundary as old mobile clients and invoice uploads.
 const writeSite=(id,type,amount)=>db.query("insert into public.ledger_entries(id,project_id,type,amount,entry_date,description) values($1,$2,$3,$4,$5,'Site boundary')",[U(id),buildId,type,amount,receiptDay]);
 await denied(()=>writeSite(1001,'project_expense',held(settledFee.workspace)+1));
 const totalBefore=settledFee.workspace.cash,ownBefore=settledFee.workspace.company_cash;
 await writeSite(1002,'withdrawal',1.25);
 const afterWithdrawal=await snapshot();
 eq(afterWithdrawal.workspace.company_cash,ownBefore);
 eq(Math.round((totalBefore-afterWithdrawal.workspace.cash)*100),125);
 eq(Math.round((held(settledFee.workspace)-held(afterWithdrawal.workspace))*100),125);
 await denied(()=>cmd('transfer',{from:'reserve',to:buildAccount,amount:1,reason:'Use company funds on a site'},1003,afterWithdrawal.revision));
 // Make the company hold money in a design project while its general reserve is zero.
 const design=U(10),reserveBalance=afterWithdrawal.workspace.reserve;
 if(reserveBalance>0)await cmd('transfer',{from:'reserve',to:'project:'+design,amount:reserveBalance,reason:'Design funds held'},1004,afterWithdrawal.revision);
 const beforeOffice=await snapshot();
 if(beforeOffice.workspace.reserve<=0&&beforeOffice.workspace.company_cash>=1){
   await db.query("insert into public.company_expenses(id,amount,expense_date,category,description) values($1,1,$2,'Вывод средств','Withdrawal from company balance')",[U(1005),receiptDay]);
   const afterOffice=await snapshot();eq(afterOffice.workspace.company_cash,beforeOffice.workspace.company_cash-1);
   eq(held(afterOffice.workspace),held(beforeOffice.workspace));
   await denied(()=>db.query("insert into public.company_expenses(id,amount,expense_date,category) values($1,$2,$3,'Вывод средств')",[U(1006),afterOffice.workspace.company_cash+0.01,receiptDay]));
 }
 // The Finance shortcut posts only a company expense, using the same live reporting sources.
 await page.evaluate(async()=>{
   const previous=sb.rpc.bind(sb);
   sb.rpc=async(name,args)=>{
     const result=await previous(name,args);
     if(name==='confirm_finance_workspace'&&!result.error)__db.company_expenses=await __companyExpenseRows();
     return result;
   };
   __db.company_expenses=await __companyExpenseRows();
   await loadAll();
 });
 await page.locator('#nav-finance').click();
 const expense=workspace.getByRole('button',{name:'Добавить общий расход',exact:true});
 const beforeExpense=await snapshot();
 const expenseTotal=workspace.locator('[data-metric="expense"] strong');
 const displayedMinor=async locator=>Math.round(Number((await locator.textContent()).replace(/[^\d,.-]/g,'').replace(',','.'))*100);
 const beforeTotal=await displayedMinor(expenseTotal);
 await expense.click();
 eq(await modal.getByRole('heading').textContent(),'Общий расход компании');
 eq(await modal.locator('[name="project_id"],[name="employee_id"],[name="funding"]').count(),0);
 await modal.getByLabel('На что потратили').fill('Подписка на программу');
 await modal.getByLabel('Сумма, ₽').fill('13.27');
 const account=modal.locator('select[name="wallet_id"]');
 if(await account.count())await account.selectOption(beforeExpense.workspace.wallets.find(w=>w.active&&w.is_default).id);
 await modal.getByRole('button',{name:'Сохранить расход'}).evaluate(button=>{button.click();button.click();});
 await modal.waitFor({state:'detached'});
 const afterExpense=await snapshot();
 eq(Math.round((beforeExpense.workspace.company_cash-afterExpense.workspace.company_cash)*100),1327);
 eq(afterExpense.workspace.object_cash,beforeExpense.workspace.object_cash);
 eq(await displayedMinor(expenseTotal),beforeTotal+1327);
 eq((await db.query("select count(*)::int n from public.company_expenses where description like 'Подписка на программу%'")).rows[0].n,1);
 eq(await expense.evaluate(el=>document.activeElement===el),true);
 // From a checked company balance, recorded advances debit design funds only.
 // The same payment already reflected in a real cash check posts no second debit.
 const payrollProject=U(12);
 await db.exec('reset role');
 await db.query("insert into public.projects(id,name,category_id,status_id,employee_id,price,fee_paid) values($1,'Payroll advance',$2,$3,$4,100000,25)",[payrollProject,U(3),U(6),U(2)]);
 await role(1);
 const checked=await snapshot(),balanceCheck=checked.workspace.last_balance_check;
 eq(checked.workspace.project_payroll_advances,true);
 eq(balanceCheck.date,receiptDay);
 const pay=(id,{project=payrollProject,employee=U(2),amount=3.28,date=receiptDay,check=null,advance=true,type='fee_payment'}={})=>db.query(
  "insert into public.ledger_entries(id,project_id,type,amount,entry_date,payee_employee_id,description,payroll_advance,paid_in_balance_check) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
  [U(id),project,type,amount,date,employee,type==='salary_payment'?'[salary:'+date.slice(0,7)+']':'Проверочный аванс',advance,check]);
 await denied(()=>pay(4001,{project:buildId}));
 await denied(()=>pay(4002,{employee:U(1)}));
 await denied(()=>pay(4003,{check:U(6000)}));
 await denied(()=>pay(4004,{amount:checked.workspace.company_cash+0.01}));
 await pay(4005);
 const advanceSaved=await snapshot();
 eq(Math.round((checked.workspace.company_cash-advanceSaved.workspace.company_cash)*100),328);
 eq(advanceSaved.workspace.construction_cash_by_project,checked.workspace.construction_cash_by_project);
 await pay(4006,{check:balanceCheck.id});
 await pay(4007,{project:null,advance:false,type:'salary_payment',check:balanceCheck.id});
 const entered=await snapshot();
 eq(entered.workspace.cash,advanceSaved.workspace.cash);
 eq(entered.workspace.company_cash,advanceSaved.workspace.company_cash);
 eq(entered.workspace.object_cash,advanceSaved.workspace.object_cash);
 eq((await db.query('select count(*)::int n from public.ledger_entries where id=any($1::uuid[]) and deleted_at is null',[[U(4005),U(4006),U(4007)]])).rows[0].n,3);
 const historical=entered.operations.find(op=>op.source_id===U(4006));
 eq([historical.kind,historical.cash_delta],['salary_paid_before_check',0]);
 await cmd('reverse',{operation:historical.id,reason:'Проверка отмены учтённого аванса'},4008,entered.revision);
 const undoChecked=await snapshot();
 eq(undoChecked.workspace.cash,entered.workspace.cash);
 eq((await db.query('select fee_paid::numeric n from public.projects where id=$1',[payrollProject])).rows[0].n,'25');
 await cmd('reverse',{operation:advanceSaved.operations.find(op=>op.source_id===U(4005)).id,reason:'Проверка отмены выплаты'},4009,undoChecked.revision);
 const bothReversed=await snapshot();
 eq(bothReversed.workspace.cash,checked.workspace.cash);
 eq(bothReversed.workspace.construction_cash_by_project,checked.workspace.construction_cash_by_project);
 await role(2);
 await denied(()=>pay(4010,{check:balanceCheck.id}),['42501']);
 await role(1);
 const walletId=bothReversed.workspace.wallets.find(w=>w.is_default).id;
 const rent={kind:'company_income',amount:10.01,purpose:'Субаренда',date:receiptDay,income_category:'rent',wallet_id:walletId};
 const booked=await chat(rent,U(4020),bothReversed.revision);
 eq(booked.status,'saved');
 eq(await chat(rent,U(4020),bothReversed.revision),booked);
 eq((await db.query('select category from public.company_income where id=$1',[U(4020)])).rows[0].category,'Аренда помещений');
 const afterRent=await snapshot();
 eq(Math.round((afterRent.workspace.company_cash-bothReversed.workspace.company_cash)*100),1001);
 eq(afterRent.workspace.object_cash,bothReversed.workspace.object_cash);
 const heldCents=j=>Math.round(j.workspace.company_amortization.total*100);
 if(receiptDay>='2027-01-01')eq(heldCents(afterRent)-heldCents(bothReversed),50);
 eq((await chat(rent,U(4021),afterRent.revision)).existing.id,U(4020));
 await denied(()=>chat({...rent,amount:50},U(4020),afterRent.revision));
 await denied(()=>chat({...rent,purpose:'Новые данные'},U(4022),bothReversed.revision),['40001']);
 const proposal={kind:'project_fee',amount:6.42,purpose:'Гонорар за проект',date:receiptDay,wallet_id:walletId,
   project_id:payrollProject,employee_id:U(2),balance_treatment:'debit'};
 await denied(()=>chat({...proposal,employee_id:U(1)},U(4023),afterRent.revision));
 await denied(()=>chat({...proposal,project_id:buildId},U(4024),afterRent.revision));
 await denied(()=>chat({...proposal,balance_treatment:''},U(4025),afterRent.revision));
 const feeSaved=await chat({...proposal,balance_treatment:'included',balance_check:balanceCheck.id},U(4026),afterRent.revision);
 eq(feeSaved.status,'saved');
 const feeRow=(await db.query('select * from public.ledger_entries where id=$1',[U(4026)])).rows[0];
 eq([feeRow.project_id,feeRow.payee_employee_id,feeRow.type,feeRow.payroll_advance],[payrollProject,U(2),'fee_payment',true]);
 eq((await snapshot()).workspace.company_cash,afterRent.workspace.company_cash);
 const objectPay={kind:'site_expense',amount:7.32,purpose:'Материалы объекта',date:receiptDay,wallet_id:walletId,project_id:buildId};
 eq((await chat(objectPay,U(4027),feeSaved.revision)).status,'saved');
 const afterObject=await snapshot();
 eq(afterObject.workspace.company_cash,afterRent.workspace.company_cash);
 eq(Math.round((afterRent.workspace.object_cash-afterObject.workspace.object_cash)*100),732);
 await role(2);
 await denied(()=>chat(rent,U(4028),afterObject.revision),['42501']);
 await role(1);

 // A transcribed payment previews both IDs and commits only after confirmation.
 await page.evaluate(async({projectId,employeeId})=>{
  __db.employees.push({id:employeeId,name:'Тимур',role:'Архитектор',active:true});
  __db.projects.push({id:projectId,name:'Проект №41852 Лира',category_id:'arch',status_id:'active',employee_id:employeeId,price:100000});
  window.SpeechRecognition=class{start(){setTimeout(()=>{
   this.onresult({results:[[{transcript:'Выплатил Тимуру гонорар за проект 41852 12 рублей'}]]});this.onend();
  },0);}abort(){}};
  await loadAll();
 },{projectId:payrollProject,employeeId:U(2)});
 await page.getByRole('button',{name:'Финансовый чат'}).click();
 const chatbox=page.getByRole('dialog',{name:'Финансовый чат'});
 await chatbox.getByRole('button',{name:'Микрофон'}).click();
 await chatbox.locator('#fc-preview').waitFor();
 eq(await chatbox.locator('#fc-kind').inputValue(),'project_fee');
 eq(await chatbox.locator('#fc-project').inputValue(),payrollProject);
 eq(await chatbox.locator('#fc-employee').inputValue(),U(2));
 eq(await chatbox.locator('#fc-amount').inputValue(),'12');
 eq((await snapshot()).revision,afterObject.revision);
 await chatbox.locator('#fc-balance-treatment').selectOption('debit');
 if(await chatbox.locator('#fc-wallet').isVisible())await chatbox.locator('#fc-wallet').selectOption(walletId);
 await chatbox.getByRole('button',{name:'Подтвердить и записать'}).evaluate(b=>{b.click();b.click();});
 await chatbox.getByText('Записано в журнал',{exact:false}).waitFor();
 await page.waitForFunction(()=>!loadAllInFlight);
 eq(Math.round((afterObject.workspace.company_cash-(await snapshot()).workspace.company_cash)*100),1200);
 await chatbox.getByRole('button',{name:'Закрыть чат'}).click();

 // Edit a payment from its own history card. Moving it to the previous
 // month preserves the original debit, account and company balance.
 const [year,month]=receiptDay.split('-').map(Number);
 const earlier=new Date(Date.UTC(year,month-1,0)).toISOString().slice(0,10);
 await db.exec('reset role');
 await db.query("update arhittek_finance.settings set activated_at=$1::date::timestamp at time zone 'Europe/Moscow' where singleton",[earlier]);
 await role(1);
 const beforeDate=await snapshot(),tracked=beforeDate.operations.find(o=>o.reason.includes('Подписка на программу'));
 await denied(()=>db.query('update public.company_expenses set expense_date=$1 where id=$2',[earlier,tracked.source_id]));
 await page.evaluate(async()=>{await loadAll();ARHITTEKFinanceWorkspace.openTools('history');});
 const trackedCard=workspace.locator('[data-fw-operation]').filter({has:page.getByRole('heading',{name:'Подписка на программу',exact:true})});
 const actions=trackedCard.locator('.fw-operation-actions button');
 eq(await actions.allTextContents(),['Отменить с причиной','Редактировать']);
 await trackedCard.getByRole('button',{name:'Редактировать',exact:true}).click();
 eq(await modal.getByRole('heading').innerText(),'Изменить дату оплаты');
 eq(await modal.getByLabel('Фактическая дата оплаты').inputValue(),receiptDay);
 await modal.getByLabel('Фактическая дата оплаты').fill(earlier);
 await modal.getByRole('button',{name:'Сохранить дату'}).evaluate(b=>{b.click();b.click();});
 await modal.waitFor({state:'detached'});
 const afterDate=await snapshot();
 eq(afterDate.revision,beforeDate.revision+1);
 eq(afterDate.workspace.balances,beforeDate.workspace.balances);
 eq(afterDate.workspace.wallets,beforeDate.workspace.wallets);
 eq((await db.query('select expense_date::text d from public.company_expenses where id=$1',[tracked.source_id])).rows[0].d,earlier);
 eq((await trackedCard.locator('p').first().innerText()).includes(await page.evaluate(d=>fmtDate(d),earlier)),true);
 const correctedDate=afterDate.operations.find(o=>o.kind==='payment_date_correction');
 eq([correctedDate.cash_delta,correctedDate.date_details.source_operation],[0,tracked.id]);
 await denied(()=>cmd('reverse',{operation:correctedDate.id,reason:'Проверка отмены'},5010,afterDate.revision),['22023']);
 const dateCommand=async(operation,from,to,request,revision)=>(await db.query('select public.confirm_finance_workspace($1,$2,$3,$4) j',
   ['correct_payment_date',{operation,previous_date:from,date:to,reason:'Проверка даты оплаты'},U(request),revision])).rows[0].j;
 const rentOperation=afterDate.operations.find(o=>o.source_id===U(4020));
 await role(2);
 await denied(()=>dateCommand(rentOperation.id,receiptDay,earlier,5011,afterDate.revision),['42501']);
 await role(1);
 const movedIncome=await dateCommand(rentOperation.id,receiptDay,earlier,5012,afterDate.revision);
 eq((await dateCommand(rentOperation.id,receiptDay,earlier,5012,afterDate.revision)).revision,movedIncome.revision);
 eq((await db.query('select income_date::text d from public.company_income where id=$1',[U(4020)])).rows[0].d,earlier);
 const movedLedger=await dateCommand(afterDate.operations.find(o=>o.source_id===U(4026)).id,receiptDay,earlier,5013,movedIncome.revision);
 eq((await db.query('select entry_date::text d from public.ledger_entries where id=$1',[U(4026)])).rows[0].d,earlier);
 const siteFee=movedLedger.operations.find(o=>o.kind==='transfer'&&o.reason==='Оплата по этапу подтверждена заказчиком');
 const movedFee=await dateCommand(siteFee.id,receiptDay,earlier,5014,movedLedger.revision);
 eq(movedFee.workspace.construction_history[earlier.slice(0,7)].fee_lines.some(line=>line.date===earlier&&line.amount===12.55),true);
 eq(movedFee.workspace.balances,beforeDate.workspace.balances);
 eq(movedFee.workspace.wallets,beforeDate.workspace.wallets);
 const directPayload={project_id:buildId,date:receiptDay,amount:12.34,purpose:'Отдельная оплата гонорара',wallet_id:walletId};
 const directFee=(await cmd('receive_site_fee_direct',directPayload,5100,movedFee.revision)).rows[0].j;
 eq(directFee.workspace.construction_cash_by_project,movedFee.workspace.construction_cash_by_project);
 eq(Math.round((directFee.workspace.company_cash-movedFee.workspace.company_cash)*100),1234);
 eq(Math.round((directFee.workspace.construction_month.revenue-movedFee.workspace.construction_month.revenue)*100),1234);
 eq(Math.round((directFee.workspace.construction_fees_received[buildId]-movedFee.workspace.construction_fees_received[buildId])*100),1234);
 eq(directFee.workspace.construction_fees_from_budget,movedFee.workspace.construction_fees_from_budget);
 eq(directFee.workspace.construction_direct_fee_ids.includes(U(5100)),true);
 if(receiptDay>='2027-01-01')eq(heldCents(directFee)-heldCents(movedFee),62);
 eq((await cmd('receive_site_fee_direct',directPayload,5100,movedFee.revision)).rows[0].j.revision,directFee.revision);
 await denied(()=>chat({kind:'site_fee',project_id:buildId,date:receiptDay,amount:1,purpose:'Не выбран источник гонорара'},U(5101),directFee.revision));
 const agreement={project_id:buildId,amount:200};
 await role(2);
 await denied(()=>cmd('set_site_fee_agreement',agreement,5110,directFee.revision),['42501']);
 await role(1);
 await denied(()=>db.query('select * from arhittek_finance.construction_fee_agreements'),['42501']);
 await denied(()=>cmd('set_site_fee_agreement',{...agreement,project_id:U(10)},5111,directFee.revision),['22023']);
 await page.evaluate(async id=>{await loadAll();openObjectView(id);},buildId);
 const agreementButton=page.locator('#objSummary [data-edit-site-fee-terms]');
 eq(await agreementButton.innerText(),'Условия гонорара');
 eq(await page.locator('#objSummary .fee-row').last().getByText('—',{exact:true}).isVisible(),true);
 await agreementButton.click();
 await feeDialog.getByLabel('Способ расчёта').selectOption('fixed');
 await feeDialog.getByLabel('Весь гонорар за услуги по объекту, ₽').fill(String(agreement.amount));
 await feeDialog.getByRole('button',{name:'Сохранить условия'}).click();
 await feeDialog.waitFor({state:'detached'});
 await page.waitForFunction(()=>!loadAllInFlight);
 const withAgreement=await snapshot(),remaining=async()=>page.evaluate(id=>getConstructionFinancials(state.projects.find(p=>p.id===id)).remainingFee,buildId);
 eq(withAgreement.workspace.construction_fee_agreements[buildId],200);
 eq(withAgreement.workspace.balances,directFee.workspace.balances);
 eq(withAgreement.workspace.construction_month,directFee.workspace.construction_month);
 await denied(()=>cmd('set_site_fee_agreement',{...agreement,amount:100},5112,directFee.revision),['40001']);
 eq(await agreementButton.innerText(),'Условия гонорара');
 const beforeInstallment=await remaining();
 await feeButton.click();
 await feeDialog.getByLabel('Как получен гонорар').selectOption('direct');
 const feeAccount=feeDialog.getByLabel('Куда поступили деньги');
 eq(await feeAccount.isVisible(),false);
 eq(await feeAccount.inputValue(),walletId);
 eq(await feeAmount.getAttribute('max'),null);
 await feeAmount.fill('11.11');
 await feeDialog.getByLabel('Основание выплаты').fill('Отдельная оплата услуг');
 await feeDialog.locator('#journalConfirm').click();
 await feeDialog.waitFor({state:'detached'});
 await page.waitForFunction(()=>!loadAllInFlight);
 const directFromCard=await snapshot();
 eq(directFromCard.workspace.construction_cash_by_project,directFee.workspace.construction_cash_by_project);
 eq(Math.round((directFromCard.workspace.company_cash-directFee.workspace.company_cash)*100),1111);
 eq(Math.round((directFromCard.workspace.construction_month.revenue-directFee.workspace.construction_month.revenue)*100),1111);
 eq(Math.round((beforeInstallment-await remaining())*100),1111);
 const cleared={...agreement,amount:null};
 const clearedFee=(await cmd('set_site_fee_agreement',cleared,5113,directFromCard.revision)).rows[0].j;
 eq(clearedFee.workspace.construction_fee_agreements,{});
 eq(clearedFee.workspace.balances,directFromCard.workspace.balances);
 eq((await cmd('set_site_fee_agreement',cleared,5113,directFromCard.revision)).rows[0].j.revision,clearedFee.revision);
 const reconciledPaymentId=U(5120);
 await db.exec('reset role');
 await db.query("select arhittek_finance.post($1,'payment','Подтверждённый расход по сверке',-1.28,jsonb_build_object($2::text,-1.28))",
   [reconciledPaymentId,'project:'+buildId]);
 await role(1);
 const reconciledPayment=await snapshot();
 eq(Math.round((reconciledPayment.workspace.construction_budget_activity[buildId].spent-clearedFee.workspace.construction_budget_activity[buildId].spent)*100),128);
 eq(Math.round((clearedFee.workspace.construction_cash_by_project[buildId]-reconciledPayment.workspace.construction_cash_by_project[buildId])*100),128);
 eq(reconciledPayment.workspace.company_cash,clearedFee.workspace.company_cash);
 await cmd('reverse',{operation:reconciledPaymentId,reason:'Отмена проверочной сверки'},5121,reconciledPayment.revision);
 const revertedPayment=await snapshot();
 eq(revertedPayment.workspace.construction_budget_activity,clearedFee.workspace.construction_budget_activity);
 eq(revertedPayment.workspace.balances,clearedFee.workspace.balances);

 // Both material and work documents post through the same save button.
 const paidDocuments=await page.evaluate(async({projectId,date})=>{
  await loadAll();openObjectView(projectId);
  const saved=[];
  for(const [index,type,amount] of [[0,'Материал',21.29],[1,'Работа',12.07]]){
    switchObjTab('add');
    const defaultExpense=document.getElementById('inv-budget-expense-obj').checked;
    document.getElementById('inv-num-obj').value='Расход '+index;
    document.getElementById('inv-type-obj').value=type;
    document.getElementById('inv-amount-obj').value=String(amount);
    document.getElementById('inv-date-obj').value=date;
    window.__loseInvoiceResponse=index===0;
    await Promise.all([addInvoice(projectId),addInvoice(projectId)]);
    const invoice=state.invoices.find(i=>i.project_id===projectId&&i.number==='Расход '+index);
    saved.push({defaultExpense,invoice});
  }
  return saved;
 },{projectId:buildId,date:receiptDay});
 eq(paidDocuments.map(x=>[x.defaultExpense,x.invoice?.item_type]),[[true,'Материал'],[true,'Работа']]);
 const withDocuments=await snapshot(),activity=withDocuments.workspace.construction_budget_activity[buildId];
 eq(Math.round((activity.spent-revertedPayment.workspace.construction_budget_activity[buildId].spent)*100),3336);
 eq(Math.round((activity.received-activity.spent)*100),Math.round(withDocuments.workspace.construction_cash_by_project[buildId]*100));
 eq(withDocuments.workspace.company_cash,revertedPayment.workspace.company_cash);
 for(const {invoice} of paidDocuments){
  const paid=(await db.query('select amount::float8 amount,description from public.ledger_entries where id=$1 and deleted_at is null',[invoice.id])).rows;
  eq(paid.map(r=>r.amount),[invoice.amount]);
  eq(paid[0].description.includes('[invoice-payment:'+invoice.id+']'),true);
  await db.query('select public.save_paid_construction_invoice($1,$2)',[invoice.id,invoice]);
 }
 eq((await snapshot()).revision,withDocuments.revision);
 const excessId=U(5122),excess={...paidDocuments[0].invoice,number:'Расход выше остатка',
   amount:withDocuments.workspace.construction_cash_by_project[buildId]+1,payment_date:receiptDay};
 const savePaid=()=>db.query('select public.save_paid_construction_invoice($1,$2)',[excessId,excess]);
 await role(2);await denied(savePaid,['42501']);await role(1);
 await db.exec('begin');
 try{
  await savePaid();
  const overdrawn=await snapshot();
  eq(overdrawn.workspace.construction_cash_by_project,{...withDocuments.workspace.construction_cash_by_project,[buildId]:-1});
  eq(overdrawn.workspace.company_cash,withDocuments.workspace.company_cash);
  eq(Math.round((overdrawn.workspace.construction_budget_activity[buildId].spent-activity.spent)*100),Math.round(excess.amount*100));
  eq(overdrawn.revision,withDocuments.revision+1);
  await savePaid();
  eq((await snapshot()).revision,overdrawn.revision);
  const linked=(await db.query('select amount::float8 amount,entry_date::text date from public.ledger_entries where id=$1 and deleted_at is null',
    [excessId])).rows;
  eq(linked,[{amount:excess.amount,date:receiptDay}]);
 }finally{await db.exec('rollback');}
 eq((await snapshot()).revision,withDocuments.revision);

 // Older source corrections replaced a budget transfer with an independent fee
 // receipt. Its reporting date is editable using the same history action.
 const originalFee=U(5130),feeReceipt=U(5131),feeAmountFromCustomer=7.25;
 const fromSite='project:'+buildId;
 const legacyTransfer=await cmd('transfer',{from:fromSite,to:'reserve',amount:feeAmountFromCustomer,
   date:receiptDay,reason:'Гонорар первоначально отнесён на бюджет объекта'},5130,withDocuments.revision);
 eq(legacyTransfer.rows[0].j.revision,withDocuments.revision+1);
 await db.exec('reset role');
 await db.query("select arhittek_finance.post($1,'receipt','Отдельный гонорар по объекту',\n"+
   "$2,jsonb_build_object('reserve',$2::numeric),$3::jsonb)",[feeReceipt,feeAmountFromCustomer,
   {command:'correct_construction_fee_source',project_id:buildId,supersedes:originalFee,paid_date:receiptDay}]);
 await db.query("select arhittek_finance.post($1,'reverse','Исправлен источник гонорара',0,\n"+
   "jsonb_build_object('reserve',-$2::numeric,$3::text,$2::numeric),$4::jsonb,null,null,$5::uuid)",
   [U(5132),feeAmountFromCustomer,fromSite,{command:'correct_construction_fee_source',replacement:feeReceipt},originalFee]);
 await role(1);
 const oldFeeDate=await snapshot();
 eq(oldFeeDate.workspace.construction_cash_by_project,withDocuments.workspace.construction_cash_by_project);
 eq(Math.round((oldFeeDate.workspace.company_cash-withDocuments.workspace.company_cash)*100),725);
 eq(oldFeeDate.operations.find(o=>o.id===feeReceipt).date_details,{date:receiptDay,construction_fee_receipt:true});
 await role(2);
 await denied(()=>dateCommand(feeReceipt,receiptDay,earlier,5133,oldFeeDate.revision),['42501']);
 await role(1);
 await page.evaluate(async()=>{await loadAll();ARHITTEKFinanceWorkspace.openTools('history');});
 const correctedFeeCard=workspace.locator('[data-fw-operation]').filter({has:page.getByRole('heading',{name:'Отдельный гонорар по объекту',exact:true})});
 await correctedFeeCard.getByRole('button',{name:'Редактировать',exact:true}).click();
 eq(await modal.getByLabel('Фактическая дата оплаты').inputValue(),receiptDay);
 await modal.getByLabel('Фактическая дата оплаты').fill(earlier);
 await modal.getByRole('button',{name:'Сохранить дату'}).evaluate(button=>{button.click();button.click();});
 await modal.waitFor({state:'detached'});
 const newFeeDate=await snapshot(),previousMonthKey=earlier.slice(0,7);
 eq(newFeeDate.revision,oldFeeDate.revision+1);
 eq(newFeeDate.operations.find(o=>o.id===feeReceipt).date_details,{date:earlier,construction_fee_receipt:true});
 eq(Math.round((oldFeeDate.workspace.construction_month.revenue-newFeeDate.workspace.construction_month.revenue)*100),725);
 eq(Math.round((newFeeDate.workspace.construction_history[previousMonthKey].revenue-oldFeeDate.workspace.construction_history[previousMonthKey].revenue)*100),725);
 eq(newFeeDate.workspace.construction_fees_received,oldFeeDate.workspace.construction_fees_received);
 eq(newFeeDate.workspace.construction_cash_by_project,oldFeeDate.workspace.construction_cash_by_project);
 eq(newFeeDate.workspace.company_cash,oldFeeDate.workspace.company_cash);
 eq(newFeeDate.workspace.wallets,oldFeeDate.workspace.wallets);
 if(receiptDay>='2027-01-01'){
  eq(heldCents(oldFeeDate)-heldCents(newFeeDate),earlier<'2027-01-01'?36:0);
  const thisMonth=j=>Math.round((j.workspace.company_amortization.months[receiptDay.slice(0,7)]||0)*100);
  eq(thisMonth(oldFeeDate)-thisMonth(newFeeDate),36);
 }
 await denied(()=>dateCommand(feeReceipt,receiptDay,earlier,5134,newFeeDate.revision),['40001']);

 await page.evaluate(async()=>{await loadAll();document.getElementById('nav-finance').click();});

 // The December dashboard keeps November and earlier periods collapsed until opened.
 await page.evaluate(()=>{
   window.__fixtureJournalActive=true;
   const j=state.financialJournal;
   const archive={'2026-10':{revenue:100,fee_lines:[{project_id:'build-archive',date:'2026-10-26',amount:100}]}};
   state.companyIncome=[{id:'prev-rent',category:'Аренда помещений',income_date:'2026-11-30',amount:10000}];
   state.companyExpenses=[{id:'prev-gas',expense_date:'2026-11-30',amount:20000,description:'Газ'}];
   state.employees.push({id:'alpha',name:'Тест А'},{id:'beta',name:'Тест Б'});
   state.ledger=[{type:'salary_payment',payee_employee_id:'alpha',amount:10000,entry_date:'2026-11-18'},
     {type:'salary_payment',payee_employee_id:'beta',amount:2000,entry_date:'2026-11-19'},
     {type:'fee_payment',payee_employee_id:'alpha',amount:5000.25,entry_date:'2026-11-20'}];
   state.companyExpenses.push({category:'Вывод средств',amount:3400,expense_date:'2026-11-28'});
   state.financialJournal={...j,workspace:{...j.workspace,as_of:'2026-12-01',construction_month:{revenue:0,fee_lines:[]},construction_history:archive}};
   ARHITTEKFinanceWorkspace.render();
 });
 const previousMonth=workspace.locator('[data-archive-month="2026-11"]'),october=workspace.locator('[data-archive-month="2026-10"]');
 eq(await previousMonth.evaluate(details=>details.open),false);
 eq(await october.evaluate(details=>details.open),false);
 const balanceAfter=await homeCash.textContent();
 await previousMonth.locator(':scope > summary').click();
 eq(await displayedMinor(previousMonth.locator('[data-archive-metric="revenue"] strong')),1000000);
 eq(await workspace.locator('[data-archive-month="2026-12"]').count(),0);
 const pdf=page.waitForEvent('download',{timeout:10000});
 await previousMonth.locator('[data-month-pdf]').click();
 const file=await pdf;eq(file.suggestedFilename(),'ARHITTEK-Finance-2026-11.pdf');
 eq(fs.readFileSync(await file.path()).subarray(0,5).toString(),'%PDF-');
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const report=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(await file.path()))}).promise;
 const pdfText=async i=>(await(await report.getPage(i)).getTextContent()).items.map(x=>x.str).join(' ').replace(/\s+/g,' ');
 const summaryPage=await pdfText(1),paymentsPage=await pdfText(2);
 eq(summaryPage.includes('Тест А 2 10 000,00 5 000,25 15 000,25'),true);
 eq(summaryPage.includes('Тест Б 1 2 000,00 0,00 2 000,00'),true);
 eq(summaryPage.includes('Итого 3 12 000,00 5 000,25 17 000,25'),true);
 eq(summaryPage.includes('Директор Подпись Фамилия и инициалы Дата'),true);
 eq(paymentsPage.split('Тест А').length,3);
 eq(paymentsPage.includes('Зарплата · Тест Б'),true);
 eq(await displayedMinor(previousMonth.locator('[data-archive-metric="expense"] strong')),2000000);
 eq(await previousMonth.locator('[data-archive-metric]').count(),4);
 eq(await displayedMinor(previousMonth.locator('[data-archive-metric="staff"] strong')),1700025);
 eq(await displayedMinor(previousMonth.locator('[data-archive-metric="withdrawn"] strong')),340000);
 eq(await homeCash.textContent(),balanceAfter);
 await october.locator(':scope > summary').click();
 eq(await displayedMinor(october.locator('[data-archive-metric="revenue"] strong')),10000);
 await page.evaluate(()=>revokeVerifiedAccess());
 eq(await page.getByRole('button',{name:'Финансовый чат'}).count(),0);
 eq(await page.locator('#financeChatDialog').count(),0);
 eq(errors,[]);console.log(JSON.stringify({passed:checks,failed:[]}));
}finally{await browser.close();await db.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
