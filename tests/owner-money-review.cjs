'use strict';
// Synthetic owners, amounts and projects. No calls to the deployment.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const {chromium,webkit}=require('playwright');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const env=process.env;
const OWNER=randomUUID(),EMPLOYEE=randomUUID(),PROJECT=randomUUID(),SITE=randomUUID();
const tokens=[randomUUID(),randomUUID()];
async function start(db){
 const apply=name=>db.exec(read(name));
 const migrations=fs.readdirSync(path.join(root,'supabase/migrations'));
 const byTime=async times=>{
  for(const time of times)await apply('supabase/migrations/'+migrations.find(s=>s.startsWith(time+'_')));
 };
 await apply('tests/fixtures/session-security-baseline.sql');
 // Use the reviewed fixture's owner precondition without copying any business records.
 const ownerName=read('tests/mock.js').match(/employees:\[\{id:'admin',name:'([^']+)'/)[1];
 // An old admin flag must not grant ownership.
 await db.query("insert into public.employees(id,name,is_admin) values($1,$2,true),($3,'Тестовый сотрудник',true)",[OWNER,ownerName,EMPLOYEE]);
 await db.query("insert into public.employee_sessions(employee_id,token,expires_at) values($1,$2,now()+interval '2 hours'),($3,$4,now()+interval '2 hours')",[OWNER,tokens[0],EMPLOYEE,tokens[1]]);
 const expired=randomUUID();
 await db.query("insert into public.employee_sessions(employee_id,token,expires_at) values($1,$2,now()-interval '2 hours')",[OWNER,expired]);
 const design=randomUUID(),build=randomUUID();
 await db.query("insert into public.categories(id,name) values($1,'Архитектура'),($2,'Строительство')",[design,build]);
 await db.query("insert into public.projects(id,name,category_id,price,balance) values($1,'Проект стенда',$2,1234,100.00999999999999),($3,'Объект стенда',$4,2000,0)",[PROJECT,design,SITE,build]);
 await apply('supabase/install-owner-access.sql');
 await apply('supabase/financial-journal.sql');
 await byTime(['20261030192422','20261031103834']);
 await db.exec("update arhittek_finance.settings set opening_mode='reconciled',zero_start_date=null where singleton");
 await apply('supabase/receipt-timing.sql');
 await byTime(['20261120020000','20261129124055','20261129125808','20261129145700','20261129145701','20261129145702',
  '20261129145704','20261101144040','20261107145128','20261129210000','20261129211000','20261130210000',
  '20261130210500','20261130213000','20261202090000','20261202100000','20261202102036','20261202110510',
  '20261202111300','20261202111325','20261203121500']);
 await db.exec('create schema arhittek_client_private;create table arhittek_client_private.project_settings(project_id uuid primary key,published boolean,revision bigint,source_fingerprint text,updated_by uuid);');
 await byTime(['20261204183422','20261205094937','20261205101515','20261212163607','20261214094000','20261214094000']);
 const role=async token=>{
  await db.exec('reset role;set role anon');
  await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-session-token':token,'x-finance-client':'1'})]);
 };
 const value=async(sql,params=[])=>(await db.query('select '+sql+' as v',params)).rows[0].v;
 const readReview=()=>value('public.get_owner_money_review()');
 for(const token of [null,tokens[1],expired]){
  await role(token);
  await assert.rejects(readReview,e=>e.code==='42501');
 }
 await role(tokens[0]);
 const snapshot=()=>value('public.get_financial_journal()');
 const j=await snapshot(),day=j.workspace.as_of;
 await value("public.confirm_financial_operation('activate',$1,$2,$3)",[{cash:980,amortization:91,projects:[{id:PROJECT,funds:1210,costs:0,team:[]}],reason:'Учебный остаток',confirmed:true,fingerprint:j.fingerprint},randomUUID(),j.revision]);
 await value('public.save_paid_construction_invoice($1,$2)',[randomUUID(),{project_id:SITE,number:'A-1',item_type:'Материал',invoice_date:day,payment_date:day,category:'Материалы',description:'Материал на стенде',amount:66.25,photo_url:'',paid_by_client:false}]);
 const before=await snapshot();
 const extra=await readReview();
 assert.equal(extra.revision,before.revision);assert.equal(extra.as_of,day);
 assert.equal(extra.precision_rows.length,1);assert.equal(extra.precision_rows[0].original,'100.00999999999999');
 assert.equal(extra.precision_rows[0].difference,'-0.00000000000001');
 assert.equal(extra.precision_rows[0].rounded,'100.01');
 assert.deepEqual(extra.unlinked,[]);
 assert.equal((await snapshot()).revision,before.revision);
 assert.equal(before.workspace.company_cash,980);
 assert.equal(before.workspace.cash,913.75);
 assert.equal(before.workspace.reserve,-321);
 const rule={employee_id:EMPLOYEE,direction:'expense',amount:73.15,due_day:9,
  start_month:day.slice(0,7)+'-01',label:'Оклад на стенде',certainty:'confirmed',reason:'Учебный план'};
 const addRule=rev=>value("public.confirm_finance_workspace('rule',$1,$2,$3)",[rule,randomUUID(),rev]);
 // Verify the server-side guard independently of disabled or hidden buttons.
 await db.exec('begin');
 try{
  const first=await addRule(before.revision);
  assert.equal(first.workspace.rules.length,1);
  await assert.rejects(()=>addRule(first.revision),e=>e.code==='23514');
 }finally{await db.exec('rollback');}
 return {before,day,snapshot,extra,value};
}
async function run(engine,source){
 const {before,day,snapshot,extra,value}=source;
 const browser=await (engine==='webkit'?webkit:chromium).launch(engine==='webkit'?{}:{executablePath:env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const c=await browser.newContext({locale:'ru-RU',timezoneId:'Europe/Moscow',viewport:{width:390,height:844},serviceWorkers:'block'});
  await c.addInitScript({path:path.join(__dirname,'mock.js')});
  const origin='http://127.0.0.1:41731';
  // Loopback only. Intercept every request, including assets, without a network fallback.
  await c.route('**/*',route=>{
   const url=new URL(route.request().url()),file=path.join(root,url.pathname==='/'?'index.html':url.pathname);
   if(url.origin===origin&&file.startsWith(root+path.sep)&&fs.existsSync(file))return route.fulfill({path:file});
   return route.fulfill({body:'',contentType:'text/javascript'});
  });
  const p=await c.newPage(),errors=[],writes=[];
  await p.addLocatorHandler(p.locator('[data-notif-toast]'),prompt=>prompt.getByRole('button').last().click());
  p.setDefaultTimeout(7500);p.on('pageerror',e=>errors.push(e.message));
  await p.exposeFunction('reviewCommand',async a=>{
   writes.push(a);
   return value('public.confirm_finance_workspace($1,$2,$3,$4)',[a.p_command,a.p_payload,a.p_operation,a.p_revision]);
  });
  await p.goto(origin+'/');
  await p.waitForFunction(()=>state.financialDataReady&&!loadAllInFlight);
  await p.evaluate(async ({PROJECT,SITE,day,before,extra})=>{
   const db=window.__db;
   window.__journal=before;
   const dayStart=day+'T00:00:00Z';
   db.projects=[{id:PROJECT,name:'Учебный проект',category_id:'arch',price:1200,advance:1250,balance:0,status_id:'active',created_at:dayStart},
    {id:SITE,name:'Объект на стенде',category_id:'build',balance:22,status_id:'active',created_at:dayStart}];
   db.invoices=[{id:'i',project_id:SITE,invoice_date:day,amount:30,number:'Проверяемая накладная'},
    {id:'u',project_id:SITE,invoice_date:null,amount:6,number:'Старая накладная'}];
   db.company_expenses=[{id:'cash',description:'Учебные расходники',amount:41.07,expense_date:day,created_at:dayStart}];
   const orig=sb.rpc.bind(sb);
   sb.rpc=async(n,a)=>{
    if(n==='get_owner_money_review'&&window.denyReview)return {data:null,error:{code:'42501'}};
    if(n==='get_owner_money_review')return window.noReview?{data:null,error:{message:'Offline'}}:
     {data:{...extra,unlinked:[26.41,9.12].map(allocated=>({project_id:SITE,posted:day,allocated,amount:35.53,revision:1,reason:'Сверка с поставщиком'}))},error:null};
    if(n==='confirm_finance_workspace'){window.__journal=await reviewCommand(a);return {data:window.__journal,error:null};}
    return orig(n,a);
   };
   await loadAll();
  },{PROJECT,SITE,day,before,extra});
  await p.locator('#nav-finance').click();
  const fw=p.locator('#financeWorkspace'),expense=fw.locator('[data-fw=record-company-expense]'),m=p.locator('#financeWorkspaceModal');
  await expense.waitFor();
  await p.evaluate(()=>{
   state.financialJournal=structuredClone(state.financialJournal);
   delete state.financialJournal.workspace.company_cash;
   ARHITTEKFinanceWorkspace.render();
  });
  assert.equal(await expense.isDisabled(),true);
  assert.ok(await fw.locator('.fw-company-balance [data-fw=refresh]').isVisible());
  await fw.locator('.fw-company-balance [data-fw=refresh]').click();
  await p.waitForFunction(()=>document.querySelector('[data-balance-state="verified"]'));
  await expense.click();await m.locator('[name=amount]').fill('2');
  assert.match((await m.locator('[data-fw-expense-preview]').innerText()).replace(/\s/g,''),/980,00₽→978,00₽/);
  await m.locator('[name=label]').fill('Учебный расход');
  await m.locator('[name=amount]').fill('980.01');
  await m.locator('[type=submit]').click();
  assert.match(await m.locator('[role=alert]').innerText(),/превышает баланс/);
  await m.locator('[data-close]').click();
  await p.evaluate(()=>{
   const w=state.financialJournal.workspace;
   w.rules.push({id:'demo',label:'Проверяемый оклад',employee_id:'designer',amount:73.15,start_month:w.as_of.slice(0,7)+'-01',direction:'expense',due_day:9});
   const employee=state.salaryHistory.employees.find(e=>e.id==='designer');
   employee.versions=[{effective_from:'2001-01-01',fixed_salary:49.01,is_salaried:true,active:true}];
   w.items.push({direction:'expense',amount:30,remaining:12,due_date:'2001-03-01',label:'Просроченный остаток',origin:'plan',funding:'reserve'});
   ARHITTEKFinanceWorkspace.render();
  });
  await fw.locator('[data-fw=review]').click();
  const report=fw.locator('[data-fw-review]');
  await report.locator('[data-review=precision]').waitFor();
  const exported=await p.evaluate(siteId=>{
   const a=ARHITTEKCash.auditData(state).projects.find(x=>x.id===siteId);
   const row=buildExportRows()['Проекты'].find(x=>x['Название']==='Объект на стенде');
   return [a.balance,a.stored_balance,a.budget_source,row['Остаток']];
  },SITE);
  assert.deepEqual(exported,[-66.25,22,'journal',-66.25]);
  for(const [key,text] of [['invoices','Проверяемая накладная'],['unlinked','Сверка с поставщиком'],['due','Просроченный остаток'],['advances','Учебный проект'],['excess','Учебный проект'],['sites','Объект на стенде'],['archive','Старая накладная'],['precision','100,00999999999999'],['payroll','Нет персонального правила']]){
   const section=report.locator('[data-review="'+key+'"]');
   await section.locator('summary').click();assert.ok((await section.innerText()).includes(text),key);
  }
  const input=report.getByLabel('Сумма, ₽');
  assert.match((await report.locator('[data-review=payroll]').innerText()).replace(/\s/g,''),/49,01₽/);
  await input.fill('35.53');assert.equal(await report.locator('[data-review=payments] li').count(),1);
  await input.fill('41.07');assert.equal(await report.locator('[data-review=payments] li').count(),1);
  await input.fill('52.84');assert.equal(await report.locator('[data-review=payments] li').count(),0);
  assert.match(await report.locator('[data-review=payments] [role=status]').innerText(),/совпадений нет/);
  for(const [width,height] of [[320,568],[390,844],[430,932],[844,390],[1280,920]]){
   await p.setViewportSize({width,height});
   await input.focus();
   assert.ok(await fw.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll('input,button')].every(x=>x.getBoundingClientRect().right<=innerWidth+1)),engine+' at '+width);
  }
  await p.setViewportSize({width:390,height:844});
  assert.equal(writes.length,0);
  await report.locator('[data-review=payroll] button').click();
  assert.equal(await fw.locator('[data-fw=salary-rule][data-id=designer]').count(),0);
  await fw.locator('[data-fw=salary-rule][data-id=admin]').click();
  assert.equal(await m.locator('[name=direction]').inputValue(),'expense');
  assert.equal(await m.locator('select[name=direction]').count(),0);
  await m.locator('[data-close]').click();
  await p.evaluate(()=>{window.noReview=true;ARHITTEKFinanceWorkspace.openTools('history');ARHITTEKFinanceWorkspace.openTools('review');});
  await report.getByRole('alert').waitFor();
  assert.equal(await report.locator('[data-review=precision]').count(),0);
  assert.equal(await report.locator('[data-review=payments]').count(),1);
  await p.evaluate(()=>{window.denyReview=true;ARHITTEKFinanceWorkspace.openTools('history');ARHITTEKFinanceWorkspace.openTools('review');});
  await report.getByRole('alert').waitFor();
  assert.equal(await report.locator('[data-review]').count(),0);
  await p.evaluate(()=>ARHITTEKFinanceWorkspace.openTools('history'));
  assert.equal(await fw.locator('[data-fw=reserve-adjust]').count(),0);
  await fw.locator('[data-journal=transfer]').click();
  await p.locator('#journalTransferAmount').fill('12.10');
  assert.match(await p.locator('#journalTransferPreview').innerText(),/Изменение денег компании 0 ₽/);
  await p.locator('#journalCancel').click();
  await p.evaluate(()=>{
   window.originalWorkspace=state.financialJournal;
   state.financialJournal=structuredClone(state.financialJournal);
   const wallets=state.financialJournal.workspace.wallets;
   wallets[0].balance-=10;
   wallets.push({id:'extra',active:true,name:'Тестовая касса',balance:10,kind:'cash'});
   window.__journal=state.financialJournal;
   ARHITTEKFinanceWorkspace.openTools('accounts');
  });
  await fw.locator('[data-fw=company-balance]').click();
  const account=m.locator('[name=wallet_id]');
  assert.equal(await account.inputValue(),'');
  await m.locator('[name=target]').fill('950');
  await m.locator('[name=reason]').fill('Учебный пересчёт');
  await m.locator('[name=confirmed]').check();
  await account.selectOption('extra');
  assert.equal(await m.locator('[name=confirmed]').isChecked(),false);
  await m.locator('[name=confirmed]').check();
  await m.locator('[type=submit]').click();
  assert.match(await m.locator('[role=alert]').innerText(),/Сверить отдельный счёт/);
  assert.equal(writes.length,0);
  await m.locator('[data-close]').click();
  await p.evaluate(()=>{window.__journal=state.financialJournal=window.originalWorkspace;ARHITTEKFinanceWorkspace.render();});
  await fw.locator('[data-fw=company-balance]').click();
  await m.locator('[name=target]').fill('0');
  await m.locator('[name=reason]').fill('Учебный пересчёт');
  await m.locator('[name=confirmed]').check();
  const impact=(await m.locator('[data-fw-count-impact]').innerText()).replace(/\s/g,'');
  assert.match(impact,/Компания980,00₽→0,00₽/);
  assert.match(impact,/резерв-321,00₽→-1301,00₽/);
  assert.equal(writes.length,0);
  await m.locator('[type=submit]').click();await m.waitFor({state:'hidden'});
  assert.equal(writes.length,1);assert.equal(writes[0].p_command,'wallet_reconcile');
  assert.equal(writes[0].p_payload.target,-66.25);
  const updated=await snapshot();
  assert.equal(updated.workspace.company_cash,0);
  assert.equal(updated.workspace.object_cash,before.workspace.object_cash);
  assert.equal(updated.workspace.reserve,-1301);
  assert.deepEqual(errors,[]);
  console.log(engine,'owner review, layout, missing balance, allocation preview and pooled wallet passed');
 }finally{await browser.close();}
}
(async()=>{
 const db=new PGlite();
 try{
  await db.waitReady;const source=await start(db);
  for(const engine of (env.REVIEW_ENGINES||'chromium').split(',')){
   await db.exec('begin');
   try{await run(engine,source);}finally{await db.exec('rollback');}
  }
 }finally{await db.close();}
})().catch(e=>{console.error(e.message,e.stack?.slice(0,1000));process.exitCode=1;});
