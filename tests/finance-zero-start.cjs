const fs=require('fs'),assert=require('node:assert/strict'),{PGlite}=require('@electric-sql/pglite');
const U=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
(async()=>{const db=new PGlite();await db.waitReady;let passed=0;const eq=(a,b,label)=>{assert.deepEqual(a,b,label);passed++};
const sql=file=>fs.readFileSync(file,'utf8').replaceAll("(clock_timestamp() at time zone 'Europe/Moscow')::date","current_setting('test.finance_day')::date");
try{
 await db.exec(sql('tests/fixtures/session-security-baseline.sql'));
 await db.exec("select set_config('test.finance_day','2026-10-31',false)");
 await db.query("insert into public.employees(id,name,is_admin) values($1,'Мансур',true),($2,'Employee',false)",[U(1),U(2)]);
 await db.query("insert into public.employee_sessions(employee_id,token,expires_at) values($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')",[U(1),'z'.repeat(64),U(2),'x'.repeat(64)]);
 await db.query("insert into public.projects(id,name,price,advance,created_at) values($1,'Historical project',100000,10000,'2026-10-01')",[U(3)]);
 await db.query("insert into public.company_income(id,category,amount,income_date,description) values($1,'Old receipt',50000,'2026-10-01','Archived receipt')",[U(4)]);
 await db.exec(sql('supabase/install-owner-access.sql'));await db.exec(sql('supabase/financial-journal.sql'));await db.exec(sql('supabase/migrations/20261030192422_finance_workspace.sql'));
 const initialAccountName=sql('supabase/migrations/20261119213000_default_account_name.sql');
 const currentAccountName=sql('supabase/migrations/20261203121600_primary_payment_account.sql');
 const legacyName='Общая касса · не распределено по счетам';
 const walletRows=async()=>(await db.query('select * from arhittek_finance.wallets order by id')).rows;
 const fresh=await walletRows();
 eq(fresh.length,1,'Fresh installation creates one system wallet');
 eq([fresh[0].name,fresh[0].is_default,fresh[0].kind],[legacyName,true,'unallocated'],'Original system wallet is identifiable without a fixed UUID');
 await db.exec('begin');
 await db.exec(initialAccountName);
 eq(await walletRows(),[{...fresh[0],name:'Основной счёт'}],'Fresh installation retains the wallet UUID and metadata');
 await db.exec('rollback');
 const roles=async owner=>{await db.exec('reset role;set role anon');await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-session-token':(owner?'z':'x').repeat(64),'x-finance-client':'1'})]);};
 const read=async()=>(await db.query('select public.get_financial_journal() j')).rows[0].j;
 const denied=async fn=>{await assert.rejects(fn);passed++};
 const migration='supabase/migrations/'+fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_finance_zero_start.sql'));
 await roles(true);await read();await db.exec('reset role');
 await db.exec(sql(migration));await db.exec(sql(migration));await roles(true);
 let j=await read();eq([j.active,j.revision,j.start_date,j.opening_mode],[false,0,'2026-11-01','zero'],'Scheduled start requires no reconciliation');
 eq(j.workspace.unscheduled_projects,[],'Old contracts are not imported as new-period forecast promises');
 await db.query("insert into public.company_income(id,category,amount,income_date,description) values($1,'Last old receipt',1000,'2026-10-31','Still historical')",[U(5)]);
 eq((await read()).revision,0,'Pre-start money stays outside the new journal');
 await roles(false);await denied(read);await denied(()=>db.exec('select arhittek_finance.ensure_zero_start()'));await roles(true);
 await db.exec("select set_config('test.finance_day','2026-11-01',false)");
 await db.query("insert into public.ledger_entries(id,project_id,type,amount,entry_date,description) values($1,$2,'fee_accrual',1,'2026-11-01','Non-cash source first')",[U(6),U(3)]);
 j=await read();eq([j.active,j.revision,j.balances,j.workspace.cash,j.workspace.reserve],[true,1,{reserve:0,amortization:0},0,0],'First November read starts all money accounts at zero');
 eq(new Date(j.activated_at).toISOString(),'2026-10-31T21:00:00.000Z','Cutoff is Moscow midnight');
 eq(j.operations[0].kind,'activate','Start is protected as an activation record');
 eq((await read()).revision,1,'Repeated reads never reset or duplicate opening');
 eq((await db.query('select count(*)::int n from public.company_income')).rows[0].n,2,'Historical source rows remain intact');
 const wallet=j.workspace.wallets[0].id;
 const command=async(c,p,id,revision=j.revision)=>(await db.query('select public.confirm_finance_workspace($1,$2,$3,$4) j',[c,p,U(id),revision])).rows[0].j;
 await denied(()=>command('record',{label:'Unfunded spend',direction:'expense',amount:1,date:'2026-11-01',wallet_id:wallet,funding:'reserve',reason:'No borrowing from archive'},20));
 j=await command('record',{label:'New receipt',direction:'income',amount:1000,date:'2026-11-01',wallet_id:wallet,funding:'reserve',reason:'November company income'},21);
 eq([j.workspace.cash,j.workspace.reserve,j.balances.amortization],[1000,950,50],'Only new receipts fund reserve and amortization');
 const rev=j.revision;j=await command('record',{label:'New receipt',direction:'income',amount:1000,date:'2026-11-01',wallet_id:wallet,funding:'reserve',reason:'November company income'},21,1);eq(j.revision,rev,'Payment retries remain idempotent');
 await denied(()=>command('record',{label:'Old backdate',direction:'income',amount:1000,date:'2026-10-31',wallet_id:wallet,funding:'reserve',reason:'Must not enter new period'},22));
 j=await command('record',{label:'New expense',direction:'expense',amount:100,date:'2026-11-01',wallet_id:wallet,funding:'reserve',reason:'November office expense'},23);
 eq([j.workspace.cash,j.workspace.reserve,j.balances.amortization],[900,850,50],'New expense reduces reserve without touching archived income');
 await denied(()=>command('plan',{label:'Old obligation',direction:'expense',amount:10,due_date:'2026-10-31',funding:'reserve',certainty:'confirmed',reason:'No silent historic obligations'},24));
 const beforeReapply=j.revision;await db.exec('reset role');await db.exec(sql(migration));await roles(true);j=await read();eq([j.revision,j.workspace.cash],[beforeReapply,900],'Reapplying migration cannot wipe live November balances');
 await roles(false);await denied(read);await denied(()=>db.query('select * from arhittek_finance.settings'));await roles(true);
 eq((await db.query('select sum(amount)::numeric n from public.company_income where income_date<\'2026-11-01\'')).rows[0].n,'51000','Archive values are preserved');
 await db.exec('reset role');
 await db.query('insert into arhittek_finance.wallets(id,name,kind) values($1,$2,$3),($4,$5,$6)',[U(80),legacyName,'cash',U(81),'Основной счёт','bank']);
 const oldWallets=await walletRows();
 const ledgerState=async()=>(await db.query(`
  select (select jsonb_agg(e order by e.id) from arhittek_finance.wallet_entries e) entries,
         (select jsonb_agg(o order by o.id) from arhittek_finance.operations o) operations,
         (select jsonb_agg(s order by s.source_id) from arhittek_finance.settlements s) settlements,
         (select jsonb_agg(r order by r.id) from arhittek_finance.workspace_requests r) requests`)).rows[0];
 const beforeRename=await ledgerState();
 assert(beforeRename.entries.length>0&&beforeRename.operations.length>0);
 await db.exec(currentAccountName);
 await db.exec(currentAccountName);
 eq(await walletRows(),oldWallets.map(w=>w.is_default?{...w,name:'Основной счёт'}:w),'Reapplying changes only the unique default wallet, regardless of other wallets’ names');
 eq(await ledgerState(),beforeRename,'All journal entries, wallet links and stored requests retain their identity and contents');
 await roles(true);
 const renamed=await read();
 eq([renamed.revision,renamed.balances,renamed.workspace.cash],[j.revision,j.balances,j.workspace.cash],'Renaming does not create a financial transaction');
 const primary=renamed.workspace.wallets.find(w=>w.is_default);
 eq([primary.id,primary.name,primary.balance],[wallet,'Основной счёт',900],'The owner snapshot exposes the same funded wallet under the new name');
 await db.exec('reset role');
 await db.exec(sql('supabase/migrations/20261129145700_monthly_construction_income.sql'));
 await db.query('insert into public.categories(id,name) values($1,$2)',[U(91),'Строительство']);
 await db.query('insert into public.projects(id,name,category_id,created_at) values($1,$2,$3,$4)',[U(90),'Учебная стройка',U(91),'2026-11-01']);
 await roles(true);
 await db.exec("select set_config('test.finance_day','2026-12-01',false)");
 await db.query("insert into public.ledger_entries(id,project_id,type,amount,entry_date) values($1,$2,'construction_budget',10000,'2026-11-29')",[U(92),U(90)]);
 const record=async(cmd,p,id)=>(await db.query('select public.confirm_finance_workspace($1,$2,$3,$4) j',[cmd,p,U(id),(await read()).revision])).rows[0].j;
 const release={direction:'release',label:'Вознаграждение стройки',project_id:U(90),funding:'project:'+U(90),amount:151.21,certainty:'confirmed',reason:'Подтверждение услуги'};
 await record('plan',{...release,id:U(93)},93);
 await record('pay',{key:U(93),amount:151.21,date:'2026-11-29',wallet_id:wallet,reason:'Услуга оказана в ноябре'},94);
 eq((await read()).workspace.construction_month,{revenue:0,expense:0},'A backdated fee belongs to November');
 const actual=async(day)=>(await db.query('select arhittek_finance.monthly_construction_actuals($1) a',[day])).rows[0].a;
 eq(await actual('2026-11-30'),{revenue:151.21,expense:0},'Client construction budget is excluded from studio earnings');
 await record('record',{project_id:U(90),direction:'expense',label:'Собственные расходы',funding:'reserve',amount:25.13,date:'2026-12-01',wallet_id:wallet,reason:'Расход студии на объект'},95);
 eq((await read()).workspace.construction_month,{revenue:0,expense:25.13},'Costs paid explicitly by the company are counted once');
 await db.query('select public.confirm_financial_operation($1,$2,$3,$4)', ['reverse',{operation:U(94),reason:'Отмена подтверждения'},U(96),(await read()).revision]);
 eq(await actual('2026-11-30'),{revenue:0,expense:0},'Reversed fee no longer contributes to earnings');
 await roles(false);await denied(()=>actual('2026-11-30'));
 await db.exec('reset role');
 await db.exec(sql('supabase/migrations/20261202111300_invoice_payment_integrity.sql')
  .replaceAll("timezone('Europe/Moscow',now())::date","current_setting('test.finance_day')::date"));
 await db.exec(sql('supabase/migrations/20261202111325_paid_construction_invoices.sql'));
 const invoiceDatesMigration=fs.readdirSync('supabase/migrations').find(name=>name.endsWith('_construction_invoice_payment_dates.sql'));
 await db.exec(sql('supabase/migrations/'+invoiceDatesMigration));
 await db.exec("update arhittek_finance.settings set activated_at='2026-11-14 00:00:00+03',opening_mode='reconciled',zero_start_date='2026-11-14' where singleton");
 await roles(true);
 await db.query("insert into public.ledger_entries(id,project_id,type,amount,entry_date) values($1,$2,'construction_budget',65000,'2026-11-29')",[U(97),U(90)]);
 const beforeInvoice=await read();
 const backdatedInvoice={project_id:U(90),number:'Учебный документ',invoice_date:'2026-11-02',
  category:'Материалы',item_type:'Материал',description:'Материалы для объекта',amount:65000,photo_url:'',paid_by_client:false};
 const savePaidInvoice=async (id,expense)=>
  (await db.query('select public.save_paid_construction_invoice($1,$2) invoice',[U(id),expense])).rows[0].invoice;
 const absent=async id=>(await db.query(`select (select count(*)::int from public.invoices where id=$1) invoice,
  (select count(*)::int from public.ledger_entries where id=$1) payment`,[U(id)])).rows[0];
 await assert.rejects(savePaidInvoice(98,{...backdatedInvoice,payment_date:'2026-11-02'}),
  /дату не раньше начала учёта/);
 eq(await absent(98),{invoice:0,payment:0},'Pre-opening payment fails without creating either source row');
 eq((await read()).balances,beforeInvoice.balances,'Refusing a pre-opening payment leaves the verified opening and current budget intact');
 const withPaymentDate={...backdatedInvoice,payment_date:'2026-11-29'};
 const savedInvoice=await savePaidInvoice(98,withPaymentDate);
 eq(savedInvoice.invoice_date,'2026-11-02','A document predating the journal keeps its actual date');
 const payment=(await db.query('select entry_date::text date,amount::int amount from public.ledger_entries where id=$1',[U(98)])).rows[0];
 eq(payment,{date:'2026-11-29',amount:65000},'The linked cash operation uses the independent later payment date');
 const afterInvoice=await read();
 eq(afterInvoice.balances['project:'+U(90)],beforeInvoice.balances['project:'+U(90)]-65000,
  'The actual payment is deducted only from its construction budget');
 eq(await savePaidInvoice(98,withPaymentDate),savedInvoice,'A replay with the same two dates returns the same saved invoice');
 await assert.rejects(savePaidInvoice(98,{...withPaymentDate,payment_date:'2026-11-30'}),/conflicts with an existing payment/);
 eq((await read()).revision,afterInvoice.revision,'Replays and conflicting payment dates do not post a second debit');
 for(const payment_date of [null,'2026-02-31','2026-12-02']){
  await assert.rejects(savePaidInvoice(99,{...backdatedInvoice,amount:1,payment_date}),/дату оплаты/);
 }
 eq(await absent(99),{invoice:0,payment:0},'Explicit missing, impossible and future payment dates do not leave partial rows');
 const cachedInvoice={...backdatedInvoice,number:'Старый интерфейс',invoice_date:'2026-11-29',amount:1};
 await savePaidInvoice(99,cachedInvoice);
 eq((await db.query('select entry_date::text date from public.ledger_entries where id=$1',[U(99)])).rows[0].date,
  cachedInvoice.invoice_date,'Older callers that omit payment_date continue to use the document date');
 await db.exec('reset role');
 await db.exec(sql('supabase/migrations/20261120020000_finance_spending_limits.sql'));
 await db.exec(sql('supabase/migrations/20261129124055_company_and_construction_cash.sql'));
 await db.exec(sql('supabase/migrations/20261129145701_separate_department_funds.sql'));
 const overdraftMigration=fs.readdirSync('supabase/migrations').find(name=>name.endsWith('_construction_invoice_overdraft.sql'));
 await db.exec(sql('supabase/migrations/'+overdraftMigration));
 await db.query("insert into public.projects(id,name,category_id,created_at) values($1,'Другой объект',$2,'2026-11-01')",[U(100),U(91)]);
 await roles(true);
 const deposit=async (id,project,amount)=>db.query(`insert into public.ledger_entries(id,project_id,type,amount,entry_date)
  values($1,$2,'construction_budget',$3,'2026-12-01')`,[U(id),project,amount]);
 await deposit(101,U(100),500);
 const beforeOverdraft=await read();
 const objectA='project:'+U(90),objectB='project:'+U(100);
 const overdrawnInvoice={...backdatedInvoice,number:'Оплата сверх бюджета',amount:12000,payment_date:'2026-12-01'};
 const overdraft=await savePaidInvoice(102,overdrawnInvoice);
 const withOverdraft=await read();
 eq(withOverdraft.balances[objectA],beforeOverdraft.balances[objectA]-12000,
  'A linked invoice debits the selected object even when its budget becomes negative');
 assert.ok(withOverdraft.balances[objectA]<0&&withOverdraft.workspace.cash<0,'Both signed balances can show the actual shortfall');
 eq(withOverdraft.balances[objectB],beforeOverdraft.balances[objectB],'The invoice does not use another construction budget');
 eq(withOverdraft.workspace.company_cash,beforeOverdraft.workspace.company_cash,'The organization’s own funds remain unchanged');
 const cents=amount=>Math.round(Number(amount)*100);
 const walletTotal=workspace=>workspace.wallets.reduce((sum,row)=>sum+cents(row.balance),0);
 eq(walletTotal(withOverdraft.workspace),cents(withOverdraft.workspace.cash),'Negative venue wallet still reconciles with the cash journal');
 eq(await savePaidInvoice(102,overdrawnInvoice),overdraft,'A negative-balance invoice still replays identically');
 eq((await read()).revision,withOverdraft.revision,'Replay never charges the wallet or object twice');

 const spendUnlinked=type=>db.query(`insert into public.ledger_entries(id,project_id,type,amount,entry_date,description)
  values($1,$2,$3,1,'2026-12-01','Непривязанная операция')`,[U(103),U(90),type]);
 await assert.rejects(spendUnlinked('expense'),/Недостаточно денег на объекте/);
 await assert.rejects(spendUnlinked('withdrawal'),/Недостаточно денег на объекте/);
 await assert.rejects(db.query(`insert into public.ledger_entries(id,project_id,type,amount,entry_date,description)
  values($1,$2,'expense',1,'2026-12-01',$3)`,[U(103),U(100),'[invoice-payment:'+U(102)+'] Чужая накладная']),/Invalid invoice payment/);
 eq((await read()).balances,withOverdraft.balances,'Unlinked spending, withdrawals and mismatched invoices cannot use the exception');
 await deposit(103,U(90),500);
 const afterDeposit=await read();
 eq(afterDeposit.balances[objectA],withOverdraft.balances[objectA]+500,'Incoming customer funds first reduce the same object’s deficit');
 eq(afterDeposit.workspace.company_cash,withOverdraft.workspace.company_cash,'An incoming object payment does not change company funds');
 const original=afterDeposit.operations.find(entry=>entry.source_id===U(102));
 await db.query('select public.confirm_financial_operation($1,$2,$3,$4)',
  ['reverse',{operation:original.id,reason:'Отмена ошибочной оплаты по документу'},U(104),afterDeposit.revision]);
 const reversedOverdraft=await read();
 eq(reversedOverdraft.balances[objectA],beforeOverdraft.balances[objectA]+500,'The original reversal restores only the amount charged to the object');
 eq(reversedOverdraft.balances[objectB],beforeOverdraft.balances[objectB],'An invoice reversal still leaves the other object intact');
 eq(reversedOverdraft.workspace.company_cash,beforeOverdraft.workspace.company_cash,'The reversal leaves company funds as they were');
 eq(walletTotal(reversedOverdraft.workspace),cents(reversedOverdraft.workspace.cash),'The reversal repairs the corresponding wallet and journal together');
 eq((await db.query('select deleted_at is not null canceled from public.ledger_entries where id=$1',[U(102)])).rows[0].canceled,
  true,'The normal journal reversal marks the expense source canceled');
 console.log(JSON.stringify({passed,failed:[]}));
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});
