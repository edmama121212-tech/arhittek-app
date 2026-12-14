'use strict';
const fs=require('fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const U=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
(async()=>{
const db=new PGlite();await db.waitReady;let checks=0;
try{
await db.exec(fs.readFileSync('tests/fixtures/session-security-baseline.sql','utf8'));
// Owner installer verifies this literal first name. All accounts and amounts are fixtures.
await db.query("insert into public.employees(id,name,role,is_admin) values($1,'Мансур','Генеральный директор',true),($2,'Employee','Архитектор',false)",[U(1),U(2)]);
const token=n=>'isolated-finance-token-'+String(n).repeat(48);
await db.query("insert into public.employee_sessions(employee_id,token,expires_at) values($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')",[U(1),token(1),U(2),token(2)]);
await db.query("insert into public.categories(id,name) values($1,'Архитектура'),($2,'Строительство')",[U(3),U(4)]);
await db.query("insert into public.statuses(id,name) values($1,'Завершён'),($2,'В работе')",[U(5),U(6)]);
await db.query("insert into public.projects(id,name,category_id,status_id,employee_id,price) values($1,'Design',$2,$3,$4,100000),($5,'Build',$6,$7,$4,500000)",[U(10),U(3),U(5),U(2),U(11),U(4),U(6)]);
await db.exec(fs.readFileSync('supabase/install-owner-access.sql','utf8'));
await db.exec(fs.readFileSync('supabase/financial-journal.sql','utf8'));
async function role(n,header=true){await db.exec('reset role;set role anon');await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-session-token':token(n),...(header?{'x-finance-client':'1'}:{})})]);}
async function denied(fn,codes=['42501','22023','23514','40001']){let e;try{await fn()}catch(x){e=x}assert.ok(e,'must reject');assert.ok(codes.includes(e.code),e.code+': '+e.message);checks++}
const snapshot=async()=>(await db.query('select public.get_financial_journal() j')).rows[0].j;
const cmd=(c,p,id,rev)=>db.query('select public.confirm_financial_operation($1,$2,$3,$4) j',[c,p,U(id),rev]);
const eq=(a,b)=>{assert.deepEqual(a,b);checks++};

for(const migration of [
  '20261030192422_finance_workspace.sql',
  '20261031103834_finance_zero_start.sql',
])await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
await db.exec("update arhittek_finance.settings set opening_mode='reconciled',zero_start_date=null where singleton");
await db.exec(fs.readFileSync('supabase/migrations/20261107145246_finance_payment_integrity.sql','utf8'));
await db.exec(fs.readFileSync('supabase/receipt-timing.sql','utf8'));
for(const migration of [
  '20261120020000_finance_spending_limits.sql',
  '20261129124055_company_and_construction_cash.sql',
  '20261129125808_client_receipt_ceiling.sql',
  '20261129145700_monthly_construction_income.sql',
  '20261129145701_separate_department_funds.sql',
  '20261129145702_calendar_month_finance.sql',
  '20261129145704_monthly_revenue_receipt_lines.sql',
  '20261101144040_project_completion_accrual.sql',
  '20261107145128_employee_salary_history.sql',
  '20261129210000_project_payroll_history.sql',
  '20261129211000_payroll_balance_timing.sql',
  '20261130210000_owner_finance_chat.sql',
  '20261130210500_finance_month_archive.sql',
  '20261130213000_payment_dates.sql',
  '20261202090000_construction_fee_sources.sql',
  '20261202100000_verified_construction_fee_sources.sql',
  '20261202102036_construction_fee_agreements.sql',
  '20261202110510_construction_budget_payments.sql',
  '20261202111300_invoice_payment_integrity.sql',
  '20261202111325_paid_construction_invoices.sql',
  '20261203121500_correct_construction_fee_receipt_dates.sql',
])await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
await db.exec(`create schema arhittek_client_private;
 create table arhittek_client_private.project_settings(
  project_id uuid primary key, published boolean, revision bigint, source_fingerprint text, updated_by uuid
 );`);
const feeTermsMigration=fs.readdirSync('supabase/migrations').find(name=>name.endsWith('_construction_fee_terms.sql'));
assert.ok(feeTermsMigration,'fee terms migration exists');
await db.exec(fs.readFileSync(`supabase/migrations/${feeTermsMigration}`,'utf8'));
for(const migration of [
  '20261205094937_construction_invoice_payment_dates.sql',
  '20261205101515_construction_invoice_overdraft.sql',
])await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));

for(const migration of [
  '20261212163607_company_cash_pooled_wallet_guard.sql',
  '20261214091000_atomic_project_payments.sql',
])await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
await role(1);
const start=await snapshot(),day=start.workspace.as_of;
await cmd('activate',{reason:'Fixture funds',confirmed:true,fingerprint:start.fingerprint,cash:26000,amortization:0,projects:[]},201,0);
const payment=(amount,project_id=U(10),type='advance')=>({type,project_id,description:'Test receipt',amount,entry_date:day});
const save=async(id,p)=> (await db.query('select public.save_project_payment($1,$2) j',[id,p])).rows[0].j;
const reverse=async(id,n)=>{
 const journal=await snapshot(),operation=journal.operations.find(o=>o.source_id===id);
 return cmd('reverse',{operation:operation.id,reason:'Test reversal'},n,journal.revision);
};
const totals=async(id=10)=>(await db.query(`select advance::float8,balance::float8,
  (select coalesce(sum(case when type='client_refund' then -amount else amount end),0)::float8
   from public.ledger_entries where project_id=p.id and deleted_at is null) net
  from public.projects p where id=$1`,[U(id)])).rows[0];
const refund=(id,amount,project=10)=>db.query(`insert into public.ledger_entries(id,project_id,type,entry_date,amount,description,received_by)
  values($1,$2,'client_refund',$3,$4,'Test refund',$5)`,[U(id),U(project),day,amount,U(1)]);
await role(2);
await denied(()=>save(U(210),payment(10)),['42501']);
await role(1);
await db.query('update public.projects set balance=price where id=$1',[U(10)]);
eq((await save(U(210),null)).state,'unknown');
await denied(()=>save(U(210),payment(0.001)));
await denied(()=>save(U(210),payment(0)));
await denied(()=>save(U(210),payment(1,U(42))));
const before=(await snapshot()).revision;
await save(U(210),payment(100.05)); // Deliberately discard the response.
eq((await save(U(210),null)).state,'posted');
eq((await save(U(210),payment(100.05))).repeated,true);
eq((await snapshot()).revision,before+1);
await denied(()=>save(U(210),payment(100.06)));
eq(await totals(),{advance:100.05,balance:99899.95,net:100.05});
await reverse(U(210),211);
eq((await save(U(210),payment(100.05))).state,'reversed');
eq(await totals(),{advance:0,balance:100000,net:0});
await save(U(212),payment(1000.11));
await save(U(213),payment(500.01));
eq(await totals(),{advance:1500.12,balance:98499.88,net:1500.12});
await reverse(U(213),214);
eq(await totals(),{advance:1000.11,balance:98999.89,net:1000.11});
await refund(215,10.05);
eq(await totals(),{advance:990.06,balance:99009.94,net:990.06});
await denied(()=>refund(216,990.07));
await denied(()=>reverse(U(212),217));
await reverse(U(215),218);
await denied(()=>refund(219,1000.12));
eq(await totals(),{advance:1000.11,balance:98999.89,net:1000.11});
await reverse(U(212),220);
await db.query('update public.projects set price=100000.04,balance=100000.04,client_payment_limit=100000.04 where id=$1',[U(10)]);
await save(U(221),payment(50000.01));
await save(U(222),payment(50000.03,U(10),'final_payment'));
eq(await totals(),{advance:100000.04,balance:0,net:100000.04});
await denied(()=>save(U(223),payment(0.01)));
await reverse(U(222),224);
await reverse(U(221),225);
await db.query('update public.projects set advance=300,balance=99700.04 where id=$1',[U(10)]);
await save(U(226),payment(0.1));
await save(U(227),payment(0.2));
eq(await totals(),{advance:300.3,balance:99699.74,net:0.3});
await reverse(U(227),228);
eq(await totals(),{advance:300.1,balance:99699.94,net:0.1});
// Simulate a pre-migration partial receipt. Reversing this extra line
// must leave the entire confirmed first payment on the card.
await db.query('update public.projects set advance=0.1 where id=$1',[U(10)]);
await db.query("insert into public.ledger_entries(project_id,id,type,entry_date,amount,description,received_by) values ($1,$2,'advance',$3,120,'Old receipt',$4)",[U(10),U(229),day,U(1)]);
await reverse(U(229),230);
eq(await totals(),{advance:0.1,balance:99999.94,net:0.1});
await save(U(231),payment(321.05,U(11)));
eq(await totals(11),{advance:321.05,balance:321.05,net:321.05});
const companyBeforeRefund=(await snapshot()).workspace.company_cash;
await refund(241,21.04,11);
eq(await totals(11),{advance:300.01,balance:300.01,net:300.01});
eq((await snapshot()).workspace.construction_cash_by_project[U(11)],300.01);
eq((await snapshot()).workspace.company_cash,companyBeforeRefund);
await denied(()=>refund(242,300.02,11));
await reverse(U(241),243);
eq(await totals(11),{advance:321.05,balance:321.05,net:321.05});
eq((await snapshot()).workspace.construction_cash_by_project[U(11)],321.05);
eq((await snapshot()).workspace.company_cash,companyBeforeRefund);
await denied(()=>save(U(244),payment(321.06,U(11),'withdrawal')));
await save(U(245),payment(321.05,U(11),'withdrawal'));
eq((await totals(11)).balance,0);
await reverse(U(245),246);
eq((await totals(11)).balance,321.05);
await reverse(U(231),232);
eq(await totals(11),{advance:0,balance:0,net:0});
// Simulate a card write failure AFTER insert and journal capture.
await db.exec("reset role;alter table public.projects add constraint isolated_write_error check(advance<>567.89)");
await role(1);
const prior=(await snapshot()).revision;
await denied(()=>save(U(233),payment(567.89,U(11))));
eq(await totals(11),{advance:0,balance:0,net:0});
eq((await snapshot()).revision,prior);
eq((await save(U(233),null)).state,'unknown');
// Browser transport uses the same in-memory server. Two independent contexts
// hold stale project snapshots; network faults happen only after SQL commits.
const path=require('node:path'),{chromium,webkit}=require('playwright');
const useWebKit=process.env.CATALOG_BROWSER==='webkit';
const browser=await (useWebKit?webkit:chromium).launch({headless:true,
  executablePath:process.env.BROWSER_EXECUTABLE||undefined,
  args:useWebKit?[]:['--no-sandbox','--disable-dev-shm-usage']});
try{
  await db.query("insert into public.projects(id,name,category_id,status_id,employee_id,price,client_payment_limit,balance) values($1,'UI payment',$2,$3,$4,100000.04,100000.04,100000.04)",[U(12),U(3),U(6),U(2)]);
  const errors=[];
  const open=async(existingContext)=>{
    const context=existingContext||await browser.newContext({locale:'ru-RU',viewport:{width:390,height:844},serviceWorkers:'block'});
    if(!existingContext)await context.addInitScript({path:path.join(__dirname,'mock.js')});
    if(!existingContext)await context.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.hostname==='app.test'){
        const file=path.join(__dirname,'..',u.pathname==='/'?'index.html':u.pathname.slice(1));
        if(fs.existsSync(file))return route.fulfill({path:file});
      }
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.exposeFunction('fixtureRows',async()=>({
      projects:(await db.query("select id, name, advance::float8, balance::float8, price::float8, client_payment_limit::float8 from public.projects where id=$1",[U(12)])).rows.map(p=>({...p,employee_id:'architect',category_id:'arch',status_id:'active'})),
      ledger_entries:(await db.query('select *,amount::float8 amount from public.ledger_entries where project_id=$1',[U(12)])).rows,
    }));
    await page.exposeFunction('fixtureRPC',async(name,a={})=>{
      try{return {data:name==='get_financial_journal'?await snapshot():await save(a.p_operation,a.p_payload),error:null};}
      catch(e){return {data:null,error:{code:e.code,message:e.message}};}
    });
    await page.goto('https://app.test/');
    await page.waitForFunction(()=>state.financialDataReady&&!loadAllInFlight);
    await page.evaluate(async()=>{
      const old=sb.rpc.bind(sb);
      window.requests=[];
      const syncRows=async()=>Object.assign(__db,await fixtureRows());
      sb.rpc=async(n,a)=>{
        if(n==='get_financial_journal')return fixtureRPC(n);
        if(n!=='save_project_payment')return old(n,a);
        window.requests.push({id:a.p_operation,probe:a.p_payload===null});
        const result=await fixtureRPC(n,a);
        if(window.failResponses>0){window.failResponses--;throw new Error('Response lost');}
        await syncRows();return result;
      };
      await syncRows();await loadAll();
      openPaymentSheet(__db.projects[0].id);
    });
    return page;
  };
  const submit=(page,amount,failResponses=0)=>page.evaluate(async({amount,failResponses})=>{
    if(!document.getElementById('paymentSheetOverlay').classList.contains('active'))openPaymentSheet(__db.projects[0].id);
    const field=document.getElementById('payment-amount');
    field.value=String(amount);field.dispatchEvent(new Event('input',{bubbles:true}));
    window.failResponses=failResponses;
    await Promise.all([savePayment(),savePayment()]);
    return [document.getElementById('paymentSheetOverlay').classList.contains('active'),state.projects[0].advance];
  },{amount,failResponses});
  const first=await open(),second=await open();
  eq(await submit(first,0.001),[true,0]);
  eq(await submit(first,1000.11,1),[false,1000.11]);
  eq(await first.evaluate(()=>requests.length===2&&!requests[0].probe&&requests[1].probe&&requests[0].id===requests[1].id),true);
  eq(await submit(second,500.01),[false,1500.12]);
  eq(await totals(12),{advance:1500.12,balance:98499.92,net:1500.12});
  eq(await submit(first,100.05,2),[true,1000.11]);
  eq(await submit(first,100.05),[false,1600.17]);
  eq(await totals(12),{advance:1600.17,balance:98399.87,net:1600.17});
  // Two forms in different tabs share localStorage. They must allocate
  // different operation IDs even if the first response cannot be checked.
  const otherTab=await open(first.context());
  await first.evaluate(()=>openPaymentSheet(__db.projects[0].id));
  eq(await submit(first,21.03,2),[true,1600.17]);
  eq(await submit(otherTab,15.77),[false,1636.97]);
  eq(await first.evaluate(()=>requests.at(-1).id)===await otherTab.evaluate(()=>requests.at(-1).id),false);
  eq(await submit(first,9.15),[true,1636.97]);
  eq(await first.locator('#payment-amount').inputValue(),'9.15');
  eq((await first.locator('#payment-hint').textContent()).includes('Новый платёж не отправлен'),true);
  eq(await totals(12),{advance:1636.97,balance:98363.07,net:1636.97});
  eq(await submit(first,9.15),[false,1646.12]);
  eq(await submit(first,98353.92),[false,100000.04]);
  eq(await first.evaluate(()=>[projectClientPayment(state.projects[0]).remaining,projectClientPaymentCap(state.projects[0]).remaining]),[0,0]);
  eq(await totals(12),{advance:100000.04,balance:0,net:100000.04});
  eq(errors,[]);
}finally{await browser.close();}
console.log(JSON.stringify({passed:checks,failed:[]}));
}finally{await db.close();}
})().catch(e=>{console.error(e.message,e.code,e.where,e.stack?.slice(0,600));process.exitCode=1;});
