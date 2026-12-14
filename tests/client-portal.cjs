const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const {chromium, devices} = require('playwright');
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname,'..'));
const {validateSnapshot,exactFee,quantityAmount} = require(path.join(root,'client-portal.js'));
const TOKEN = 'a'.repeat(64), SCOPE = '10000000-0000-4000-8000-000000000001', FILE = Buffer.from('%PDF-1.4\nfixture\n');
const FOREIGN_SCOPE = '10000000-0000-4000-8000-000000000002';
const SESSION_KEY = 'arhittek.customer.session.v2:/arhittek-app/client-portal.html';
const results = [], errors = [];
const fixtureOrigin = 'https://127.0.0.1:8809';
const clone = value => JSON.parse(JSON.stringify(value));
function fixture() {
 return {
  schema_version:2,scope:'construction_client_readonly',complete:true,
  generated_at:new Date().toISOString(),access_expires_at:new Date(Date.now()+3600000).toISOString(),
  project:{reference:SCOPE,name:'Ремонт квартиры · тест',address:'Тестовый адрес, квартира 1',status:'В работе'},
  pricing:{terms_confirmed:true,fee_basis:'actual_cost_markup',fee_rate_bps:1500,fee_mode:'on_top',cost_facts_complete:true,confirmed_cost_base_kopeks:30000000,fee_total_kopeks:4500000,chargeable_cost_total_kopeks:34500000},
  cash:{classification_ok:true,received_kopeks:40000000,direct_paid_kopeks:5000000,company_spent_kopeks:15000000,fee_allocated_kopeks:3000000,refunded_kopeks:0,held_kopeks:22000000,accountable_outstanding_kopeks:0},
  stages:[{id:'stage-1',scope_ref:SCOPE,name:'Подготовка',status:'completed',due_date:'2026-10-19',completed_at:'2026-10-19T12:00:00Z'}],
  work_items:[{id:'work-1',scope_ref:SCOPE,stage_id:'stage-1',name:'Демонтаж покрытия',zone:'Кухня',quantity:'10',unit:'м²',unit_price_kopeks:100000,amount_kopeks:1000000,status:'completed',planned_date:'2026-10-19',completed_at:'2026-10-19T12:00:00Z',inspected_at:'2026-10-19T13:00:00Z',accepted_at:null}],
  invoices:[{id:'invoice-1',scope_ref:SCOPE,number:'Н-1',date:'2026-10-19',kind:'Материалы',title:'Смеси для подготовки',amount_kopeks:30000000,credit_kopeks:0,net_amount_kopeks:30000000,overpaid_kopeks:0,company_paid_kopeks:15000000,direct_paid_kopeks:5000000,documents:[{id:'document-1',scope_ref:SCOPE,invoice_id:'invoice-1',name:'Накладная.pdf',media_type:'application/pdf',size_bytes:FILE.length}]}],
  other_costs:[],refunds:[],receipts:[{id:'receipt-1',scope_ref:SCOPE,title:'Аванс на ремонт',date:'2026-10-19',amount_kopeks:40000000}],
  row_counts:{stages:1,work_items:1,invoices:1,documents:1,other_costs:0,receipts:1,refunds:0}
 };
}
function driveFixtureLogin(window,snapshot){
 window.fetch=async (url,options)=>{
  if(new URL(url).pathname.endsWith('/login')){
   assert.equal(options.headers.Authorization,undefined);
   assert.deepEqual(JSON.parse(options.body),{login:'client-fixture',password:'fixture-password'});
   return Response.json({access:TOKEN,expires_at:null,scope_ref:SCOPE});
  }
  assert.equal(options.headers.Authorization,'Bearer '+TOKEN);
  return Response.json(snapshot);
 };
 window.TextDecoder=TextDecoder;
 window.TextEncoder=TextEncoder;
}
function submitFixtureLogin(window){
 const form=window.document.getElementById('client-login-form');
 form.elements.username.value='client-fixture';
 form.elements.password.value='fixture-password';
 form.dispatchEvent(new window.Event('submit',{cancelable:true}));
}
async function check(name,fn) { try { await fn(); results.push({name,pass:true}); } catch (error) { results.push({name,pass:false,error:error.message}); } }
function rejected(mutate) { const s = fixture(); mutate(s); assert.throws(()=>validateSnapshot(s)); }
async function units() {
 await check('Drafts stay in memory across background, tabs and outage; confirmed retries do not duplicate or erase edits',async()=>{
  const {JSDOM}=require('jsdom');
  const read=name=>fs.readFileSync(path.join(root,name),'utf8');
  const dom=new JSDOM(read('client-portal.html'),{url:'https://localhost/client-portal.html',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,d=w.document,$=selector=>d.querySelector(selector);
  const rows=new Map(),posts=[];
  let mode='ok', unavailable=false, denied=false, lateFailure, object=SCOPE;
  const invoiceId='20000000-0000-4000-8000-000000000003';
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  async function click(selector){$(selector).click();await tick();}
  function input(text){const field=$('#client-question-body');field.value=text;field.dispatchEvent(new w.Event('input',{bubbles:true}));}
  const value=()=>$('#client-question-body').value;
  const submit=()=>click('.discussion-form button');
  const questions=()=>click('[data-portal-view=questions]');
  async function background(){
   for(const hidden of [true,false]){
    Object.defineProperty(d,'hidden',{value:hidden,configurable:true});
    d.dispatchEvent(new w.Event('visibilitychange'));await tick();
    if(hidden)assert.equal($('#portal-content').hidden,true);
   }
  }
  try{
   w.HTMLElement.prototype.scrollIntoView=()=>{};
   w.scrollTo=()=>{};
   w.TextDecoder=TextDecoder;w.TextEncoder=TextEncoder;
   w.fetch=async (url,options)=>{
    const endpoint=path.basename(url.pathname);
    if(endpoint==='login')return Response.json({access:TOKEN,expires_at:null,scope_ref:object});
    if(endpoint==='logout')return Response.json({ok:true});
    if(denied)return new Response(null,{status:403});
    if(endpoint==='discussion')return Response.json([...rows.values()]);
    if(endpoint==='message'){
     const {message_id:id,body,invoice_id}=JSON.parse(options.body);posts.push(id);
     const row={id,body,invoice_id,role:'customer',created_at:new Date().toISOString()};
     if(mode!=='offline')rows.set(id,row);
     if(mode==='delayed')return new Promise(resolve=>{lateFailure=()=>resolve(new Response(null,{status:503}));});
     return mode==='ok'?Response.json(row):new Response(null,{status:503});
    }
    assert.equal(endpoint,'snapshot');
    if(unavailable)return new Response(null,{status:503});
    const s=fixture();
    s.invoices[0].id=s.invoices[0].documents[0].invoice_id=invoiceId;
    s.project.reference=object;
    for(const row of [...s.stages,...s.work_items,...s.invoices,...s.invoices[0].documents,...s.receipts])row.scope_ref=object;
    s.accounting={received_kopeks:40000000,spent_kopeks:18000000,remaining_kopeks:22000000,fee_from_budget_kopeks:3000000,fee_agreed_kopeks:27000000,fee_paid_kopeks:27004000,fee_remaining_kopeks:0};
    return Response.json(s);
   };
   w.eval(read('client-portal-discussion.js'));w.eval(read('client-portal.js'));
   submitFixtureLogin(w);await tick();
   assert.match($('#money-content').textContent,/Выплачено сверх начисленного40\s*₽/);
   await questions();input('Общий черновик');
   await click('[data-portal-view=documents]');await click('[data-invoice-open]');await click('#invoice-question');
   assert.equal(value(),'');input('Черновик накладной');await background();
   await click('#invoice-question');assert.equal(value(),'Черновик накладной');
   await click('#invoice-question-close');await click('#invoice-back');await questions();
   assert.equal(value(),'Общий черновик');
   unavailable=true;await click('#refresh-portal');assert.equal($('#state-retry').hidden,false);
   unavailable=false;await click('#state-retry');assert.equal(value(),'Общий черновик');
   assert(!JSON.stringify(w.localStorage).includes('черновик'));
   assert(!JSON.stringify(w.sessionStorage).includes('черновик'));
   mode='offline';await submit();assert.match($('.discussion-status').textContent,/не подтверждена/);
   await background();assert.equal(value(),'Общий черновик');
   mode='ok';await submit();assert.equal(posts[0],posts[1]);assert.equal(rows.size,1);
   mode='lost';input('Полученный вопрос');await submit();await background();
   assert.equal(value(),'');assert.match($('.discussion-status').textContent,/Сообщение отправлено/);
   input('Полученный вопрос');await submit();assert.equal(posts.length,3);assert.equal(rows.size,2);
   mode='delayed';input('Первый текст');await submit();input('Второй текст');
   await click('#refresh-portal');assert.equal(value(),'Второй текст');
   lateFailure();await tick();assert.equal(value(),'Второй текст');
   assert.doesNotMatch($('.discussion-status').textContent,/Не удалось|не подтверждена/);
   mode='lost';await submit();await click('.discussion-bar button:last-child');
   assert.equal(value(),'');assert.match($('.discussion-status').textContent,/Сообщение отправлено/);
   input('До выхода');await click('#close-portal');rows.clear();object=FOREIGN_SCOPE;
   submitFixtureLogin(w);await tick();await questions();assert.equal(value(),'');
   input('До отзыва');denied=true;await background();assert.equal($('#login-panel').hidden,false);
   denied=false;submitFixtureLogin(w);await tick();await questions();assert.equal(value(),'');
  }finally{w.close();}
 });
 await check('A stalled sign-in, document or question times out and releases the action without losing the draft',async()=>{
  const {JSDOM}=require('jsdom');
  const read=name=>fs.readFileSync(path.join(root,name),'utf8');
  const dom=new JSDOM(read('client-portal.html'),{url:'https://localhost/client-portal.html',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window,$=selector=>w.document.querySelector(selector);
  const timers=new Map(),posts=[];
  let serial=0,stalled='login';
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const expire=async ms=>{
   const timer=[...timers.values()].findLast(entry=>entry.ms===ms);
   assert(timer);timers.delete(timer.id);timer.fn();await tick();
  };
  try{
   w.setTimeout=(fn,ms)=>{const id=++serial;timers.set(id,{fn,ms,id});return id;};
   w.clearTimeout=id=>timers.delete(id);
   w.HTMLElement.prototype.scrollIntoView=()=>{};
   w.scrollTo=()=>{};
   driveFixtureLogin(w,fixture());
   const base=w.fetch;
   w.fetch=async (url,options)=>{
    const endpoint=path.basename(url.pathname);
    if(endpoint==='message')posts.push(JSON.parse(options.body));
    if(endpoint===stalled)return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('timeout')),{once:true}));
    if(endpoint==='discussion')return Response.json([]);
    if(endpoint==='message'){
     const {message_id:id,body,invoice_id}=posts.at(-1);
     return Response.json({id,body,invoice_id,role:'customer',created_at:new Date().toISOString()});
    }
    return base(url,options);
   };
   w.eval(read('client-portal-discussion.js'));w.eval(read('client-portal.js'));
   submitFixtureLogin(w);await expire(12000);
   assert.match($('#client-login-status').textContent,/Вход сейчас недоступен/);
   assert.equal($('#client-password-input').disabled,false);
   stalled='document';submitFixtureLogin(w);await tick();
   $('[data-portal-view=documents]').click();$('[data-invoice-open]').click();
   const file=$('#invoice-detail-content [data-document]');
   file.click();assert.equal(file.disabled,true);await expire(60000);
   assert.equal(file.disabled,false);assert.match($('#document-status').textContent,/не загружен/);
   $('#invoice-back').click();$('[data-portal-view=questions]').click();await tick();
   stalled='message';
   const field=$('#client-question-body'),send=$('.discussion-form button');
   field.value='Сроки';send.click();assert.equal(send.disabled,true);await expire(12000);
   assert.equal(send.disabled,false);assert.equal(field.value,'Сроки');
   stalled=null;send.click();await tick();
   assert.equal(posts.length,2);assert.deepEqual(posts[0],posts[1]);assert.equal(field.value,'');
  }finally{w.close();}
 });
 await check('Incomplete or inconsistent budget totals are rejected independently of document detail',()=>{
  const s=fixture();
  s.accounting={received_kopeks:11500000,spent_kopeks:10000000,remaining_kopeks:99999900,fee_from_budget_kopeks:0,fee_paid_kopeks:0,fee_agreed_kopeks:null,fee_remaining_kopeks:null};
  assert.throws(()=>validateSnapshot(s));
  s.accounting.remaining_kopeks=null;assert.throws(()=>validateSnapshot(s));
  s.accounting.spent_kopeks=s.accounting.received_kopeks=null;validateSnapshot(s);
  Object.assign(s.accounting,{received_kopeks:11500000,spent_kopeks:10000000,remaining_kopeks:1500000});
  validateSnapshot(s);
  assert.throws(()=>validateSnapshot(s,Date.parse(s.generated_at)-121000),error=>error.clockMismatch===true);
  assert.throws(()=>validateSnapshot(s,Date.parse(s.generated_at)+301000),error=>error.clockMismatch===true);
 });
 await check('Payment badge and overpayment warning agree for mixed direct and company payments', async () => {
  const { JSDOM } = require('jsdom');
  const html = fs.readFileSync(path.join(root, 'client-portal.html'), 'utf8')
    .replace(/name="arhittek-client-portal-enabled" content="(?:true|false)"/, 'name="arhittek-client-portal-enabled" content="true"');
  const dom = new JSDOM(html, { url: 'https://localhost/client-portal.html?app=1', runScripts: 'outside-only', pretendToBeVisual: true });
  try {
   const s = fixture();
   const invoice = s.invoices[0];
   invoice.direct_paid_kopeks = invoice.net_amount_kopeks - invoice.company_paid_kopeks + 100;
   invoice.overpaid_kopeks = 100;
   s.cash.direct_paid_kopeks = invoice.direct_paid_kopeks;
   validateSnapshot(s);
   const w = dom.window;
   w.scrollTo = () => {};
   driveFixtureLogin(w,s);
   const rendered = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(w.document.getElementById('state-title').textContent)), 2000);
    const observer = new w.MutationObserver(() => {
     if (w.document.querySelector('#documents-content [data-invoice-open]')) {
      observer.disconnect(); clearTimeout(timeout); resolve();
     }
    });
    observer.observe(w.document.getElementById('documents-content'), { childList: true, subtree: true });
   });
   w.eval(fs.readFileSync(path.join(root, 'client-portal.js'), 'utf8'));
   submitFixtureLogin(w);
   await rendered;
   w.document.querySelector('[data-portal-view=documents]').click();
   w.document.querySelector('[data-invoice-open=invoice-1]').click();
   const badge = w.document.querySelector('#invoice-detail-content .badge');
   assert.equal(badge.textContent, 'Оплачена');
   assert(badge.classList.contains('completed'));
   assert.match(w.document.querySelector('#invoice-detail-content .warning').textContent, /Переплата по документу: 1/);
  } finally { dom.window.close(); }
 });
 await check('A complete read-only snapshot conserves client funds and validates',()=>assert.equal(validateSnapshot(fixture()).cash.held_kopeks,22000000));
 await check('Customer cash and fee figures render with work documents in their own section',async()=>{
  const {JSDOM}=require('jsdom');
  const s=fixture();
  s.accounting={received_kopeks:41000000,spent_kopeks:17500000,remaining_kopeks:23500000,fee_from_budget_kopeks:2500000,fee_paid_kopeks:3500000,fee_agreed_kopeks:5000000,fee_remaining_kopeks:1500000};
  Object.assign(s.invoices[0],{kind:'Работа',created_on:'2026-10-19',document_date_missing:true});
  assert.throws(()=>validateSnapshot({...s,accounting:{...s.accounting,fee_remaining_kopeks:0}}));
  assert.throws(()=>validateSnapshot({...s,accounting:{...s.accounting,other_balance_kopeks:100}}));
  const html=fs.readFileSync(path.join(root,'client-portal.html'),'utf8');
  const dom=new JSDOM(html,{url:'https://localhost/client-portal.html?app=1',runScripts:'outside-only',pretendToBeVisual:true});
  try{
   const w=dom.window;
   driveFixtureLogin(w,s);
   const rendered=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(w.document.getElementById('state-title').textContent)),2000);
    const observer=new w.MutationObserver(()=>{
     if(w.document.getElementById('portal-content').hidden)return;
     observer.disconnect();clearTimeout(timer);resolve();
    });
    observer.observe(w.document.getElementById('portal-content'),{attributes:true,attributeFilter:['hidden']});
   });
   w.eval(fs.readFileSync(path.join(root,'client-portal.js'),'utf8'));
   submitFixtureLogin(w);
   await rendered;
   const money=w.document.getElementById('money-content').textContent;
   assert.match(money,/Остаток бюджета235\s000/);
   assert.match(money,/Поступило в бюджет410\s000/);
   assert.match(money,/Потрачено из бюджета175\s000/);
   assert.match(money,/Начислено50\s000/);
   assert.match(money,/Выплачено35\s000/);
   assert.match(money,/Осталось выплатить15\s000/);
   assert.doesNotMatch(money,/15%/);
   const work=w.document.querySelector('#works-content .item');
   assert.match(work.textContent,/Смеси для подготовки/);
   assert.match(work.querySelector('.item-amount').textContent,/300\s000\s₽/);
   assert.match(work.textContent,/Оплачено компанией: 150\s000\s₽/);
   assert.match(work.textContent,/Дата документа —/);
   assert.match(work.textContent,/Добавлено в приложение 19\.10\.2026/);
   assert(w.document.querySelector('#works-content button[data-document="document-1"]'));
   assert.equal(w.document.querySelector('#documents-content button[data-document]'),null);
  }finally{dom.window.close();}
 });
 await check('Actual-cost markup and cash agree with the pure construction finance module v2',()=>{
  const calc=require(path.join(root,'construction-finance.js')),projectId='internal-object-a',confirmed_at='2026-10-19T10:00:00Z';
  const result=calc.evaluate({projectId,asOf:'2026-10-19',contract:{version:2,project_id:projectId,currency:'RUB',company_fee_rate:15,company_fee_basis:'actual_cost_markup',company_fee_mode:'on_top',confirmed_at,confirmed_by:'owner',revision:1},ledger:[{id:'in',project_id:projectId,type:'advance',entry_date:'2026-10-19',amount:'400000.00'},{id:'paid',project_id:projectId,type:'project_expense',entry_date:'2026-10-19',amount:'150000.00',funding_source:'client',invoice_id:'invoice-1'}],invoices:[{id:'invoice-1',project_id:projectId,invoice_date:'2026-10-19',item_type:'Материал',amount:'300000.00',paid_by_client:false}],allocations:[{id:'allocation-1',project_id:projectId,entry_date:'2026-10-19',amount:'30000.00',confirmed_at,confirmed_by:'owner'}],directPayments:[{id:'direct-1',project_id:projectId,invoice_id:'invoice-1',entry_date:'2026-10-19',amount:'50000.00',confirmed_at}],costFactsComplete:true,costFacts:[{id:'cost-fact-1',project_id:projectId,source_type:'invoice',source_id:'invoice-1',amount:'300000.00',entry_date:'2026-10-19',cost_scope:'project',confirmed_at,confirmed_by:'owner'}],costCredits:[]});
  const s=fixture();assert.equal(result.cash_ok,true);assert.equal(result.classification_ok,true);for(const [key,source]of Object.entries({received_kopeks:'received_by_company',direct_paid_kopeks:'direct_client_paid',company_spent_kopeks:'confirmed_client_cash_costs',fee_allocated_kopeks:'company_fee_allocated',refunded_kopeks:'client_refunds',held_kopeks:'client_resources_with_advances'}))assert.equal(s.cash[key],result.minor[source],key);assert.equal(result.minor.confirmed_project_costs,s.pricing.confirmed_cost_base_kopeks);assert.equal(result.minor.company_fee_total,s.pricing.fee_total_kopeks);assert.equal(result.minor.chargeable_cost_total,s.pricing.chargeable_cost_total_kopeks);validateSnapshot(s);
 });
 await check('Fifteen percent is rounded in integer kopeks',()=>{assert.equal(exactFee(100000000),15000000);assert.equal(exactFee(10),2);assert.equal(exactFee(3),0);assert.equal(exactFee(999999999999),150000000000);});
 await check('Historical approved-budget pricing is never silently used as actual-cost markup',()=>{rejected(s=>s.pricing.fee_basis='approved_budget');rejected(s=>s.pricing.fee_mode='included');rejected(s=>s.schema_version=1);});
 await check('Unconfirmed fee mode never invents contract or fee totals',()=>{const s=fixture();s.pricing.terms_confirmed=false;for(const k of ['fee_total_kopeks','chargeable_cost_total_kopeks'])s.pricing[k]=null;s.cash.fee_allocated_kopeks=0;s.cash.held_kopeks=25000000;validateSnapshot(s);});
 await check('An existing allocated fee is preserved even when current budget terms are unconfirmed',()=>{const s=fixture();s.pricing.terms_confirmed=false;for(const k of ['fee_total_kopeks','chargeable_cost_total_kopeks'])s.pricing[k]=null;validateSnapshot(s);assert.equal(s.cash.fee_allocated_kopeks,3000000);});
 await check('Existing zero, ten and twenty percent rates retain their own totals',()=>{for(const rate of [0,1000,2000]){const s=fixture();s.pricing.fee_rate_bps=rate;s.pricing.fee_total_kopeks=exactFee(s.pricing.confirmed_cost_base_kopeks,rate);s.pricing.chargeable_cost_total_kopeks=s.pricing.confirmed_cost_base_kopeks+s.pricing.fee_total_kopeks;s.cash.fee_allocated_kopeks=0;s.cash.held_kopeks=25000000;validateSnapshot(s);}});
 await check('Company staff fee fields are rejected instead of becoming company fee',()=>rejected(s=>s.pricing.fee_paid=30000));
 await check('Unknown top-level payroll information is rejected',()=>rejected(s=>s.payroll={salary:50000}));
 await check('Unknown fields are rejected at every nested DTO boundary',()=>{for(const get of [s=>s.project,s=>s.pricing,s=>s.cash,s=>s.stages[0],s=>s.work_items[0],s=>s.invoices[0],s=>s.invoices[0].documents[0],s=>s.receipts[0],s=>s.row_counts])rejected(s=>get(s).internal_note='PRIVATE');});
 await check('Mixed project scopes cannot enter the visible snapshot',()=>{for(const get of [s=>s.stages[0],s=>s.work_items[0],s=>s.invoices[0],s=>s.invoices[0].documents[0],s=>s.receipts[0]])rejected(s=>get(s).scope_ref='scope-project-b');});
 await check('A document bound to a different invoice is rejected',()=>rejected(s=>s.invoices[0].documents[0].invoice_id='invoice-b'));
 await check('An optional invoice entry date is historical and only substitutes for a missing document date',()=>{
  for(const created_on of [null,'2026-10-20']){
   const snapshot=fixture();
   snapshot.invoices[0].created_on=created_on;
   validateSnapshot(snapshot);
  }
  for(const created_on of ['2026-02-30','2099-01-01',undefined]){
   rejected(snapshot=>{snapshot.invoices[0].created_on=created_on;});
  }
  rejected(snapshot=>Object.assign(snapshot.invoices[0],{created_on:'2026-10-20',document_date_missing:true}));
  rejected(snapshot=>Object.assign(snapshot.invoices[0],{created_on:'2026-10-19',document_date_missing:false}));
 });
 await check('A work row bound to an unknown stage is rejected',()=>rejected(s=>s.work_items[0].stage_id='stage-b'));
 await check('Storage URLs, paths and buckets are forbidden fields',()=>{for(const key of ['url','photo_url','storage_path','bucket'])rejected(s=>s.invoices[0].documents[0][key]='private/other-project');});
 await check('A missing row count cannot masquerade as complete history',()=>rejected(s=>s.row_counts.invoices=2));
 await check('A truncated response is rejected',()=>rejected(s=>s.complete=false));
 await check('Duplicate rows cannot double-count receipts or documents',()=>{rejected(s=>s.receipts.push(clone(s.receipts[0])));rejected(s=>s.invoices[0].documents.push(clone(s.invoices[0].documents[0])));});
 await check('An overpayment without an explicit overpaid amount is rejected',()=>rejected(s=>s.invoices[0].company_paid_kopeks=29000000));
 await check('Uploaded unpaid invoices do not change physical client balance',()=>{const s=fixture();s.invoices.push({...clone(s.invoices[0]),id:'invoice-unpaid',amount_kopeks:20000000,net_amount_kopeks:20000000,company_paid_kopeks:0,direct_paid_kopeks:0,documents:[]});s.row_counts.invoices++;s.pricing.confirmed_cost_base_kopeks+=20000000;s.pricing.fee_total_kopeks=7500000;s.pricing.chargeable_cost_total_kopeks=57500000;validateSnapshot(s);assert.equal(s.cash.held_kopeks,22000000);});
 await check('Direct client payment is separate from funds held by company',()=>{const s=fixture();assert.equal(s.cash.held_kopeks,s.cash.received_kopeks-s.cash.company_spent_kopeks-s.cash.fee_allocated_kopeks);validateSnapshot(s);rejected(x=>x.cash.held_kopeks+=x.cash.direct_paid_kopeks);});
 await check('All company spending and receipts require matching public records',()=>{rejected(s=>s.cash.company_spent_kopeks++);rejected(s=>s.cash.received_kopeks++);rejected(s=>s.cash.direct_paid_kopeks++);});
 await check('Additional actual spending is represented once in a public cost row',()=>{const s=fixture();s.other_costs=[{id:'cost-1',scope_ref:SCOPE,title:'Доставка',date:'2026-10-19',amount_kopeks:100000,credit_kopeks:0,net_amount_kopeks:100000}];s.row_counts.other_costs=1;s.cash.company_spent_kopeks+=100000;s.cash.held_kopeks-=100000;s.pricing.confirmed_cost_base_kopeks+=100000;s.pricing.fee_total_kopeks+=15000;s.pricing.chargeable_cost_total_kopeks+=115000;validateSnapshot(s);});
 await check('Client refunds have a public record and reduce resources exactly once',()=>{const s=fixture();s.refunds=[{id:'refund-1',scope_ref:SCOPE,title:'Возврат остатка',date:'2026-10-19',amount_kopeks:1000000}];s.row_counts.refunds=1;s.cash.refunded_kopeks=1000000;s.cash.held_kopeks-=1000000;validateSnapshot(s);assert.equal(s.cash.held_kopeks,21000000);rejected(x=>x.cash.refunded_kopeks=1000000);});
 await check('Accountable outstanding money stays inside project resources until spent',()=>{const s=fixture();s.cash.accountable_outstanding_kopeks=2000000;validateSnapshot(s);assert.equal(s.cash.held_kopeks,22000000);assert.equal(s.cash.company_spent_kopeks,15000000);});
 await check('Unclassified funding never masquerades as a zero balance',()=>{const s=fixture();s.cash.classification_ok=false;s.cash.company_spent_kopeks=s.cash.held_kopeks=s.cash.accountable_outstanding_kopeks=null;validateSnapshot(s);assert.equal(s.cash.received_kopeks,40000000);assert.equal(s.cash.fee_allocated_kopeks,3000000);rejected(x=>{x.cash.classification_ok=false;x.cash.company_spent_kopeks=x.cash.held_kopeks=x.cash.accountable_outstanding_kopeks=0;});});
 await check('Signed negative physical balance remains an explicit deficit',()=>{const s=fixture();s.cash.received_kopeks=1000000;s.receipts[0].amount_kopeks=1000000;s.cash.held_kopeks=-17000000;validateSnapshot(s);});
 await check('Non-integer, negative, nonfinite and string money values are rejected',()=>{for(const value of [-1,0.5,NaN,Infinity,'40000000',1000000000001])rejected(s=>s.cash.received_kopeks=value);});
 await check('A fee above the agreed rate or agreement cannot be allocated',()=>{rejected(s=>s.pricing.fee_rate_bps=10001);rejected(s=>{s.cash.fee_allocated_kopeks=13000000;s.cash.held_kopeks=9000000;});});
 await check('False financial equations and wrong fee modes are rejected',()=>{rejected(s=>s.cash.held_kopeks++);rejected(s=>s.pricing.chargeable_cost_total_kopeks++);rejected(s=>s.pricing.fee_mode='expenses');});
 await check('Stale, future, expired and invalid-date responses are rejected',()=>{rejected(s=>s.generated_at=new Date(Date.now()-360000).toISOString());rejected(s=>s.generated_at=new Date(Date.now()+180000).toISOString());rejected(s=>s.access_expires_at=new Date(Date.now()-1000).toISOString());rejected(s=>s.invoices[0].date='2026-02-30');});
 await check('Future actual receipts, refunds, costs and invoices never enter current money facts',()=>{for(const change of [s=>s.receipts[0].date='2099-01-01',s=>s.invoices[0].date='2099-01-01',s=>{s.other_costs=[{id:'future-cost',scope_ref:SCOPE,title:'Не наступивший расход',date:'2099-01-01',amount_kopeks:1,credit_kopeks:0,net_amount_kopeks:1}];s.row_counts.other_costs=1;s.cash.company_spent_kopeks++;s.cash.held_kopeks--;},s=>{s.refunds=[{id:'future-refund',scope_ref:SCOPE,title:'Не наступивший возврат',date:'2099-01-01',amount_kopeks:1}];s.row_counts.refunds=1;s.cash.refunded_kopeks++;s.cash.held_kopeks--;}])rejected(change);});
 await check('Future completion, foreman inspection and acceptance are not actual work facts',()=>{for(const key of ['completed_at','inspected_at','accepted_at'])rejected(s=>{s.work_items[0][key]='2099-01-01T12:00:00Z';if(key==='accepted_at')s.work_items[0].status='accepted';});rejected(s=>s.stages[0].completed_at='2099-01-01T12:00:00Z');});
 await check('Future planned stages and work deadlines remain valid',()=>{const s=fixture();s.stages[0].due_date='2099-01-01';s.work_items[0].planned_date='2099-01-01';validateSnapshot(s);});
 await check('Actual date boundaries use the Moscow calendar day of the snapshot',()=>{const s=fixture(),now=Date.parse('2026-10-19T21:30:00Z');s.generated_at='2026-10-19T21:30:00Z';s.access_expires_at='2026-10-20T12:00:00Z';s.receipts[0].date='2026-10-20';validateSnapshot(s,now);s.receipts[0].date='2026-10-21';assert.throws(()=>validateSnapshot(s,now));});
 await check('Completed work and accepted work require distinct saved facts',()=>{rejected(s=>s.work_items[0].status='accepted');rejected(s=>s.work_items[0].completed_at=null);rejected(s=>s.stages[0].completed_at=null);const s=fixture();s.work_items[0].status='accepted';s.work_items[0].accepted_at='2026-10-19T14:00:00Z';validateSnapshot(s);});
 await check('Work amount is exact quantity times unit price, rounded once',()=>{assert.equal(quantityAmount('0.15',10),2);assert.equal(quantityAmount('0.125',10),1);assert.equal(quantityAmount('10',100000),1000000);rejected(s=>s.work_items[0].amount_kopeks++);});
 await check('HTML, SVG and oversized documents are rejected',()=>{rejected(s=>s.invoices[0].documents[0].media_type='text/html');rejected(s=>s.invoices[0].documents[0].media_type='image/svg+xml');rejected(s=>s.invoices[0].documents[0].size_bytes=26*1024*1024);});
 await check('Document extension, path separators and misleading direction overrides are rejected',()=>{for(const name of ['file.html','../file.pdf','file\\private.pdf','file\n.pdf','file\u202e.pdf'])rejected(s=>s.invoices[0].documents[0].name=name);});
 await check('An empty valid object does not imply hidden financial zeroes',()=>{const s=fixture();for(const key of ['stages','work_items','invoices','other_costs','receipts','refunds'])s[key]=[];for(const key of Object.keys(s.row_counts))s.row_counts[key]=0;for(const key of Object.keys(s.cash))if(key!=='classification_ok')s.cash[key]=0;s.pricing.confirmed_cost_base_kopeks=s.pricing.fee_total_kopeks=s.pricing.chargeable_cost_total_kopeks=0;validateSnapshot(s);});
}
// Service worker isolation is tested against an ephemeral local server, with
// no login, API traffic or shared storage. All other browser cases run offline.
async function checkLocalPortalWorker(browser) {
 const http=require('node:http');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'client-portal-manifest.json'),'utf8'));
 const files=new Map([
  ['client-portal.html','text/html'],['client-portal-sw.js','text/javascript'],['client-portal-install.js','text/javascript'],
  ['client-portal-manifest.json','application/manifest+json'],['client-portal.css','text/css'],
  ['mobile-viewport.css','text/css'],['mobile-viewport.js','text/javascript'],['client-portal.js','text/javascript'],
  ['client-portal-discussion.js','text/javascript'],['client-report.js','text/javascript'],
  ['icon-180.png','image/png'],['icon-192.png','image/png'],['icon-512.png','image/png']
 ]);
 const server=http.createServer((request,response)=>{
  const filename=request.url.split('?')[0].replace(/^\/arhittek-app\//,'');
  if(request.method!=='GET'||!files.has(filename)){response.writeHead(404);response.end();return;}
  response.writeHead(200,{'Content-Type':files.get(filename),'Cache-Control':'no-store'});
  response.end(fs.readFileSync(path.join(root,filename)));
 });
 const context=await browser.newContext({serviceWorkers:'allow'});
 try {
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const url=origin+'/arhittek-app/client-portal.html';
  const unexpected=[];
  await context.route('**/*',route=>{
   if(new URL(route.request().url()).origin===origin)return route.continue();
   unexpected.push(route.request().resourceType());return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(7500);
  await page.goto(url+'?install=1');
  await page.waitForFunction(()=>navigator.serviceWorker?.controller?.state==='activated');
  const registration=await page.evaluate(async()=>{
   const r=await navigator.serviceWorker.ready;
   return {scope:r.scope,worker:r.active.scriptURL};
  });
  assert.equal(registration.scope,url);
  assert.equal(registration.worker,origin+'/arhittek-app/client-portal-sw.js');
  assert.equal(new URL(manifest.start_url,url).href,url+'?app=1');
  assert.equal(new URL(manifest.scope,url).href,url);
  assert.equal(manifest.display,'standalone');
  const online=await page.goto(url+'?app=1');
  assert.equal(online.fromServiceWorker(),true);
  assert.equal(online.status(),200);
  assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);
  await new Promise(resolve=>server.close(resolve));
  const offline=await page.reload();
  assert.equal(offline.fromServiceWorker(),true);
  assert.equal(offline.status(),503);
  assert.equal(offline.headers()['cache-control'],'no-store');
  assert.equal(await page.locator('h1').innerText(),'Нет подключения');
  assert.equal(await page.locator('#portal-content,form').count(),0);
  assert.deepEqual(unexpected,[]);
 }finally{
  await context.close();
  if(server.listening)await new Promise(resolve=>server.close(resolve));
 }
}

async function browsers() {
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'],headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,timezoneId:'Europe/Moscow',offline:true,serviceWorkers:'block',acceptDownloads:true});
 context.setDefaultTimeout(7000);
 let page, calls=[], extraRequests=[], authenticated=false;
 async function open(options={}) {
  if(page&&!options.keepPrevious){
   if(!options.resume)await page.evaluate(()=>localStorage.clear());
   await page.close();
  }
  if(!options.resume)authenticated=false;
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));calls=[];extraRequests=[];
  if(options.standalone)await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
  if(options.userAgent)await page.addInitScript(userAgent=>Object.defineProperty(navigator,'userAgent',{value:userAgent}),options.userAgent);
  if(options.clock)await page.clock.install();
  const enabled=options.enabled!==false;
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   const api=url.origin==='https://chbkkoxwzpaghanofvqk.supabase.co'&&url.pathname.startsWith('/functions/v1/construction-client-portal/');
   const cors={'Access-Control-Allow-Origin':fixtureOrigin,'Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store'};
   const apiRoute={
    fulfill:options=>route.fulfill({...options,headers:{...options.headers,...cors}}),
    abort:()=>route.abort('internetdisconnected')
   };
   if(api&&request.method()==='OPTIONS')return apiRoute.fulfill({status:204,body:''});
   if(url.origin!==fixtureOrigin&&!api){extraRequests.push(url.href);return route.abort();}
   if(api&&!url.pathname.endsWith('/login')&&(!authenticated||request.headers().authorization!=='Bearer '+TOKEN)){
    calls.push({endpoint:path.basename(url.pathname),headers:request.headers()});
    return apiRoute.fulfill({status:403,body:''});
   }
   if(api&&['/login','/logout','/discussion'].some(endpoint=>url.pathname.endsWith(endpoint))){
    const endpoint=path.basename(url.pathname);
    calls.push({endpoint,url:url.href,method:request.method(),headers:request.headers(),body:request.postData()});
    if(endpoint==='login'){
     const {login,password}=request.postDataJSON();
     const valid=login==='client-fixture'&&password==='fixture-password'&&!request.headers().authorization;
     const status=valid?(options.loginStatus||200):403;
     authenticated=status===200;
     return apiRoute.fulfill(authenticated?{json:{access:TOKEN,expires_at:null,scope_ref:SCOPE}}:{status,body:''});
    }
    if(endpoint==='logout'){authenticated=false;return apiRoute.fulfill({json:{ok:true}});}
    return apiRoute.fulfill({json:[]});
   }
   if(api&&url.pathname.endsWith('/snapshot')){
    calls.push({endpoint:'snapshot',url:url.href,method:request.method(),headers:request.headers(),body:request.postData()});
    if(options.snapshotHandler)return options.snapshotHandler(apiRoute);
    const snapshot=options.snapshot||fixture();
    return apiRoute.fulfill({status:options.status||200,contentType:options.contentType||'application/json',body:options.rawBody===undefined?JSON.stringify(snapshot):options.rawBody,headers:{'Cache-Control':'no-store'}});
   }
   if(api&&url.pathname.endsWith('/document')){
    calls.push({endpoint:'document',url:url.href,method:request.method(),headers:request.headers(),body:request.postData()});
    if(options.documentHandler)return options.documentHandler(apiRoute);
    return apiRoute.fulfill({status:options.documentStatus||200,contentType:options.documentType||'application/pdf',body:options.documentBody||FILE,headers:{'Cache-Control':'no-store'}});
   }
   if(url.pathname.endsWith('/client-portal.html'))return route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(root,'client-portal.html'),'utf8').replace(/name="arhittek-client-portal-enabled" content="(?:false|true)"/,'name="arhittek-client-portal-enabled" content="'+enabled+'"')});
   const name=path.basename(url.pathname);
   if(/^((?:client-[a-z-]+|mobile-viewport)\.(js|css|json)|icon-\d+\.png)$/.test(name)&&fs.existsSync(path.join(root,name))){
    const type={'.js':'text/javascript','.css':'text/css','.json':'application/manifest+json','.png':'image/png'}[path.extname(name)];
    return route.fulfill({path:path.join(root,name),contentType:type});
   }
   extraRequests.push(url.href);return route.fulfill({status:404,body:''});
  });
  const fragment=options.access?'#access='+options.access:'';
  await page.goto(fixtureOrigin+'/arhittek-app/client-portal.html'+(options.query||'')+fragment,{waitUntil:'domcontentloaded'});
  if(enabled&&options.signIn!==false){
   await enterCredentials();
   if(options.wait!==false)await page.waitForFunction(()=>!document.getElementById('portal-content').hidden||
    ['Данные недоступны','Доступ закрыт'].includes(document.getElementById('state-title').textContent)||
    document.getElementById('client-login-status').textContent.startsWith('Доступ закрыт.'));
  }
 }
 async function savedSession(tab=page){
  return tab.evaluate(key=>JSON.parse(localStorage.getItem(key)),SESSION_KEY);
 }
 async function enterCredentials(){
  await page.locator('#client-login-input').fill('client-fixture');
  await page.locator('#client-password-input').fill('fixture-password');
  await page.locator('#client-login-form button[type=submit]').click();
 }
 async function offerInstallPrompt(outcome){
  return page.evaluate(outcome=>{
   window.installPromptCalls=0;
   const event=new Event('beforeinstallprompt',{cancelable:true});
   event.prompt=async()=>{
    window.installPromptCalls++;
    if(outcome==='blocked')throw new Error('Fixture installer blocked by system');
   };
   event.userChoice=Promise.resolve({outcome});
   dispatchEvent(event);
   return event.defaultPrevented;
  },outcome);
 }
 async function clickDocument(){
  await page.locator('[data-portal-view=documents]').click();
  await page.locator('[data-document=document-1]').click();
 }
 async function downloadOpenDocument(){
  await clickDocument();
  const link=page.locator('#document-viewer-download');
  await link.waitFor();
  assert.equal(await link.getAttribute('download'),'Накладная.pdf');
  const [download]=await Promise.all([
   page.waitForEvent('download',{predicate:event=>event.suggestedFilename()==='Накладная.pdf'}),
   link.click()
  ]);
  return download;
 }
 try {
  await check('Disabled portal makes no API request even with a legacy token',async()=>{await open({enabled:false,access:TOKEN});assert.equal(calls.length,0);assert.equal(await page.locator('#state-title').textContent(),'Кабинет ещё не подключён');assert.equal(new URL(page.url()).hash,'');});
  await check('Entry, query-string tokens and legacy links all require account sign-in',async()=>{
   for(const options of [{},{query:'?access='+TOKEN},{query:'?preview=1'},{access:TOKEN},{access:'short'},{access:TOKEN+'&access='+TOKEN}]){
    await open({...options,signIn:false});
    assert(await page.locator('#login-panel').isVisible());
    assert.equal(await page.locator('#portal-content').isVisible(),false);
    assert.equal(await page.locator('#project-name').textContent(),'');
    assert.deepEqual(calls,[]);
    assert(!page.url().includes('access='));
   }
  });
  await check('An approved fixture renders company cash and fee independently',async()=>{await open();assert.equal(await page.locator('#portal-content').isVisible(),true);const text=await page.locator('#money-content').textContent();for(const value of ['220','400','150','50'])assert(text.includes(value));assert(text.includes('15% услуг ARHITTEK'));assert(text.includes('сверху'));assert(text.includes('Поступление аванса само по себе не создаёт гонорар'));});
  await check('Accrued, paid and due fees refresh separately from the project budget',async()=>{
   const s=fixture();
   Object.assign(s.invoices[0],{amount_kopeks:6500000,net_amount_kopeks:6500000,company_paid_kopeks:6500000,direct_paid_kopeks:0});
   Object.assign(s.pricing,{confirmed_cost_base_kopeks:6500000,fee_total_kopeks:975000,chargeable_cost_total_kopeks:7475000});
   Object.assign(s.cash,{received_kopeks:10000000,direct_paid_kopeks:0,company_spent_kopeks:6500000,fee_allocated_kopeks:0,held_kopeks:3500000});
   s.receipts[0].amount_kopeks=10000000;
   s.accounting={received_kopeks:10000000,spent_kopeks:6500000,remaining_kopeks:3500000,fee_from_budget_kopeks:0,fee_paid_kopeks:0,fee_agreed_kopeks:975000,fee_remaining_kopeks:975000};
   await open({snapshot:s});
   const accounting=page.locator('#money-content');
   assert.match(await accounting.textContent(),/Начислено9\s750\s₽Выплачено0\s₽Осталось выплатить9\s750\s₽/);
   Object.assign(s.pricing,{cost_facts_complete:false,confirmed_cost_base_kopeks:null,fee_total_kopeks:null,chargeable_cost_total_kopeks:null});
   s.invoices.push({...s.invoices[0],id:'invoice-2',number:'Р-1',kind:'Работа',title:'Укладка плитки',amount_kopeks:3500000,net_amount_kopeks:3500000,company_paid_kopeks:0,documents:[]});
   s.row_counts.invoices=2;
   Object.assign(s.accounting,{fee_agreed_kopeks:1500000,fee_paid_kopeks:600000,fee_remaining_kopeks:900000});
   await page.locator('#refresh-portal').click();
   await page.locator('#money-content .detail-row').filter({hasText:/Начислено15\s000/}).waitFor();
   const text=await accounting.textContent();
   assert.match(text,/Начислено15\s000\s₽Выплачено6\s000\s₽Осталось выплатить9\s000\s₽/);
   assert.match(text,/Остаток бюджета35\s000\s₽/);
   assert.doesNotMatch(text,/На гонорар из бюджета/);
   await open();
  });
  await check('The saved twenty percent rate is visible in the portal without becoming fifteen',async()=>{const s=fixture();s.pricing.fee_rate_bps=2000;s.pricing.fee_total_kopeks=6000000;s.pricing.chargeable_cost_total_kopeks=36000000;await open({snapshot:s});const text=await page.locator('#money-content').textContent();assert(text.includes('20% услуг ARHITTEK'));assert(!text.includes('15% услуг ARHITTEK'));await open();});
  await check('Only the pinned read-only Supabase Edge API sees the secret in Authorization',async()=>{assert.deepEqual(calls.map(call=>call.endpoint),['login','snapshot']);const request=calls[1];assert.equal(request.method,'POST');assert.equal(request.body,'{}');assert.equal(request.headers.authorization,'Bearer '+TOKEN);assert(!request.url.includes(TOKEN));assert.equal(request.headers.referer,undefined);assert.equal(new URL(page.url()).hash,'');assert.equal(extraRequests.filter(x=>!x.endsWith('favicon.ico')).length,0);});
  await check('A client cannot edit staff, project money, work status or documents',async()=>{assert.equal(await page.locator('#portal-content input,#portal-content textarea,#portal-content select,#portal-content form').count(),0);assert.equal(await page.locator('#login-panel').isVisible(),false);assert.equal(await page.evaluate(()=>window.sb||window.supabase||null),null);});
  await check('Browser storage holds only the scoped opaque session after sign-in',async()=>{
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
   assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length]),[1,0]);
   const html=await page.content();
   assert(!html.includes(TOKEN)&&!html.includes('fixture-password'));
  });
  await check('An unconfirmed mode shows no made-up full contract price',async()=>{const s=fixture();s.pricing.terms_confirmed=false;for(const k of ['fee_total_kopeks','chargeable_cost_total_kopeks'])s.pricing[k]=null;s.cash.fee_allocated_kopeks=0;s.cash.held_kopeks=25000000;await open({snapshot:s});assert((await page.locator('#money-content').textContent()).includes('ещё не подтверждены'));assert(!(await page.locator('#money-content').textContent()).includes('Полная сумма по договорённости'));});
  await check('An old included-budget fee cannot be displayed as the new customer agreement',async()=>{const s=fixture();s.pricing.fee_mode='included';await open({snapshot:s});assert.equal(await page.locator('#portal-content').isVisible(),false);});
  await check('Unclassified payment sources show an unknown balance and preserve known facts',async()=>{const s=fixture();s.cash.classification_ok=false;s.cash.company_spent_kopeks=s.cash.held_kopeks=s.cash.accountable_outstanding_kopeks=null;await open({snapshot:s});assert.equal(await page.locator('#portal-content').isVisible(),true);assert.equal(await page.locator('.metric.featured .metric-value').textContent(),'—');assert((await page.locator('#money-content').textContent()).includes('требует сверки'));assert((await page.locator('#money-content').textContent()).includes('400'));});
  await check('An outstanding advance is visible without deducting project resources twice',async()=>{const s=fixture();s.cash.accountable_outstanding_kopeks=2000000;await open({snapshot:s});assert((await page.locator('#money-content').textContent()).includes('Непогашенный подотчёт'));assert((await page.locator('.metric.featured .metric-value').textContent()).includes('220'));});
  await check('An advance larger than net resources shows the signed cash deficit explicitly',async()=>{const s=fixture();s.cash.accountable_outstanding_kopeks=23000000;await open({snapshot:s});const text=await page.locator('#money-content').textContent();assert(text.includes('Расчётный остаток без подотчёта'));assert(text.includes('дефицит'));assert(!text.includes('В том числе'));assert((await page.locator('.metric.featured .metric-value').textContent()).includes('220'));});
  await check('An unknown advance is not converted into zero by derived arithmetic',async()=>{const s=fixture();s.cash.classification_ok=false;s.cash.company_spent_kopeks=s.cash.held_kopeks=s.cash.accountable_outstanding_kopeks=null;await open({snapshot:s});const text=await page.locator('#money-content').textContent();assert(!text.includes('Расчётный остаток без подотчёта'));assert(!text.includes('Непогашенный подотчёт'));assert.equal(await page.locator('.metric.featured .metric-value').textContent(),'—');});
  await check('A client refund is visible and reduces the same project remainder',async()=>{const s=fixture();s.refunds=[{id:'refund-1',scope_ref:SCOPE,title:'Возврат вам',date:'2026-10-19',amount_kopeks:1000000}];s.row_counts.refunds=1;s.cash.refunded_kopeks=1000000;s.cash.held_kopeks-=1000000;await open({snapshot:s});assert.equal(await page.locator('#refunds-section').isVisible(),true);assert((await page.locator('.metric.featured .metric-value').textContent()).includes('210'));assert((await page.locator('#refunds-content').textContent()).includes('Возврат вам'));});
  await check('A confirmed shortage keeps the signed balance and exact overspend',async()=>{
   const s=fixture();
   s.cash.received_kopeks=s.receipts[0].amount_kopeks=1000000;
   s.cash.held_kopeks=-17000000;
   await open({snapshot:s});
   assert.match(await page.locator('.metric.featured.negative .metric-value').textContent(),/^[-−]170\s000\s₽$/);
   assert.match(await page.locator('.warning').textContent(),/Перерасход по журналу — 170\s000\s₽/);
  });
  await check('A paid 12,000 invoice displays the negative object balance without hiding the payment',async()=>{
   const s=fixture();
   Object.assign(s.invoices[0],{amount_kopeks:1200000,net_amount_kopeks:1200000,company_paid_kopeks:1200000,direct_paid_kopeks:0});
   Object.assign(s.pricing,{confirmed_cost_base_kopeks:1200000,fee_total_kopeks:180000,chargeable_cost_total_kopeks:1380000});
   Object.assign(s.cash,{received_kopeks:800000,direct_paid_kopeks:0,company_spent_kopeks:1200000,fee_allocated_kopeks:0,held_kopeks:-400000});
   s.receipts[0].amount_kopeks=800000;
   s.accounting={received_kopeks:800000,spent_kopeks:1200000,remaining_kopeks:-400000,fee_from_budget_kopeks:0,fee_paid_kopeks:0,fee_agreed_kopeks:180000,fee_remaining_kopeks:180000};
   await open({snapshot:s});
   assert.match(await page.locator('.accounting-metrics .metric.featured.negative .metric-value').textContent(),/^[-−]4\s000\s₽$/);
   assert.match(await page.locator('.accounting-metrics').textContent(),/Потрачено из бюджета12\s000\s₽/);
   assert.match(await page.locator('#money-content').textContent(),/По накладным12\s000\s₽/);
  });

  await check('A fully valid foreign snapshot on refresh is blocked by the pinned object',async()=>{
   let count=0;
   await open({snapshotHandler:route=>{
    const s=fixture();
    if(++count>1){s.project.reference=FOREIGN_SCOPE;s.project.name='FOREIGN_CUSTOMER_SECRET';
     for(const rows of [s.stages,s.work_items,s.invoices,s.receipts,s.refunds,s.other_costs,...s.invoices.map(i=>i.documents)])
      for(const row of rows)row.scope_ref=FOREIGN_SCOPE;
    }
    return route.fulfill({contentType:'application/json',body:JSON.stringify(s)});
   }});
   await page.locator('#refresh-portal').click();
   await page.locator('#login-panel').waitFor();
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(await page.locator('#project-name').textContent(),'');
   assert(!(await page.content()).includes('FOREIGN_CUSTOMER_SECRET'));
   assert.equal(await savedSession(),null);
  });
  await check('Mixed project documents fail closed without showing any project data',async()=>{const s=fixture();s.invoices[0].documents[0].scope_ref='other-project';await open({snapshot:s});assert.equal(await page.locator('#portal-content').isVisible(),false);assert.equal(await page.locator('#project-name').textContent(),'');assert.equal(await page.locator('#state-title').textContent(),'Данные недоступны');});
  await check('Unknown internal response fields are rejected and never rendered',async()=>{const s=fixture();s.project.internal_note='DO NOT SHOW PRIVATE PAYROLL';await open({snapshot:s});assert.equal(await page.locator('#portal-content').isVisible(),false);assert(!(await page.locator('body').textContent()).includes('PRIVATE PAYROLL'));});
  await check('HTML, broken JSON and truncated snapshots never become financial zeroes',async()=>{for(const options of [{contentType:'text/html',rawBody:'<h1>Not API</h1>'},{rawBody:'{"broken"'},{snapshot:{...fixture(),complete:false}}]){await open(options);assert.equal(await page.locator('#portal-content').isVisible(),false);assert.equal(await page.locator('#money-content').textContent(),'');}});
  await check('Revoked and missing backend responses display a closed access screen',async()=>{for(const status of [401,403,404]){await open({status});assert(await page.locator('#login-panel').isVisible());assert.equal(await page.locator('#state-retry').isVisible(),false);}});
  await check('Project-duration access downloads documents and checks closure on the scheduled refresh',async()=>{
   let count=0;
   await open({clock:true,snapshotHandler:route=>++count===1
    ?route.fulfill({contentType:'application/json',body:JSON.stringify({...fixture(),access_expires_at:null})})
    :route.fulfill({status:403,body:''})});
   const download=await downloadOpenDocument();
   assert.equal(download.suggestedFilename(),'Накладная.pdf');
   await page.clock.fastForward(60000);
   await page.locator('#login-panel').waitFor();
   assert.equal(count,2);
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(await page.locator('#money-content').textContent(),'');
  });
  await check('A transient backend failure permits retry without exposing old totals',async()=>{await open({status:503});assert.equal(await page.locator('#state-retry').isVisible(),true);assert.equal(await page.locator('#money-content').textContent(),'');});
  await check('Stored HTML-like public titles are text, never executable markup',async()=>{const s=fixture();s.project.name='<img src=x onerror=alert(1)>';s.invoices[0].title='<script>window.bad=true</script>';await open({snapshot:s});assert.equal(await page.locator('#project-name img').count(),0);assert.equal(await page.locator('#documents-content script').count(),0);assert.equal(await page.evaluate(()=>window.bad||false),false);});
  await check('Work completed and inspected remains different from customer acceptance',async()=>{await open();const text=await page.locator('#works-content').textContent();assert(text.includes('Выполнено'));assert(text.includes('Проверено прорабом'));assert(!text.includes('Принято заказчиком'));});
  await check('An invoice row is compact and the detail shows company and direct payments separately',async()=>{
   await page.locator('[data-portal-view=documents]').click();
   const row=page.locator('#documents-content .invoice-row');
   assert.equal((await row.locator('.invoice-summary').innerText()).replace(/\s+/g,' ').trim(),'Накладная № Н-1 19.10.2026');
   assert.doesNotMatch(await row.innerText(),/Оплачено|Задать вопрос|300\s000/);
   await row.locator('.invoice-summary').click();
   const text=await page.locator('#invoice-detail-content').innerText();
   assert.match(text,/Оплачена частично/);
   assert.match(text,/Оплачено компанией/);
   assert.match(text,/Оплачено вами напрямую/);
   await page.locator('#invoice-back').click();
   assert(await row.isVisible());
  });
  await check('The invoice detail shows document and entry dates as independent facts',async()=>{
   for(const createdOn of ['2026-10-20','2026-10-19',null]){
    const snapshot=fixture();
    snapshot.invoices[0].created_on=createdOn;
    await open({snapshot});
    await page.locator('[data-portal-view=documents]').click();
    await page.locator('[data-invoice-open=invoice-1]').click();
    const invoice=page.locator('#invoice-detail-content');
    const text=await invoice.innerText();
    assert.match(text,/Дата документа\s+19\.10\.2026/);
    assert.match(await invoice.locator('.invoice-total-value').textContent(),/300\s000\s₽/);
    if(createdOn)assert.match(text,new RegExp('Добавлено в приложение\\s+'+createdOn.split('-').reverse().join('\\.')));
    else assert.doesNotMatch(text,/Добавлено в приложение/);
    assert.equal(calls.find(call=>call.endpoint==='snapshot').headers.accept,'application/json; profile=invoice-entry-date');
    await page.locator('#invoice-back').click();
   }
  });
  await check('No private file URL appears in a document link',async()=>{assert.equal(await page.locator('#documents-content a[href]').count(),0);assert.equal(await page.locator('button[data-document]').count(),1);});
  await check('A known document downloads only through the scoped gateway',async()=>{const download=await downloadOpenDocument();assert.equal(download.suggestedFilename(),'Накладная.pdf');const request=calls.find(call=>call.endpoint==='document');assert.equal(request.body,'{"document_id":"document-1"}');assert.equal(request.headers.authorization,'Bearer '+TOKEN);assert(!request.url.includes(TOKEN));});
  await check('A tampered document ID cannot trigger a network request',async()=>{const before=calls.length;await page.evaluate(()=>{const b=document.querySelector('button[data-document]');b.dataset.document='document-from-other-project';b.click();});await page.waitForTimeout(30);assert.equal(calls.length,before);});
  await check('HTML pretending to be a document is never downloaded',async()=>{await open({documentType:'text/html',documentBody:'<h1>PRIVATE</h1>'});let count=0;page.on('download',()=>count++);await clickDocument();await page.waitForFunction(()=>document.getElementById('document-status').textContent.includes('не загружен'));assert.equal(count,0);});
  await check('A truncated file is rejected even with a permitted media type',async()=>{await open({documentBody:Buffer.from('bad')});await clickDocument();await page.waitForFunction(()=>document.getElementById('document-status').textContent.includes('не загружен'));});
  await check('A falsely labelled binary file is rejected before downloading',async()=>{await open({documentBody:Buffer.alloc(FILE.length,65)});let count=0;page.on('download',()=>count++);await clickDocument();await page.waitForFunction(()=>document.getElementById('document-status').textContent.includes('не загружен'));assert.equal(count,0);});
  await check('Revocation during document access clears the entire snapshot',async()=>{await open({documentStatus:403});await clickDocument();await page.locator('#login-panel').waitFor();assert.equal(await page.locator('#money-content').textContent(),'');});
  await check('Closing device access clears all data and prevents a late snapshot from reopening it',async()=>{
   let release;await open({wait:false,snapshotHandler:async route=>{await new Promise(resolve=>release=resolve);try{await route.fulfill({contentType:'application/json',body:JSON.stringify(fixture())});}catch{}}});
   while(!release)await page.waitForTimeout(5);
   await page.evaluate(()=>document.getElementById('close-portal').click());release();await page.waitForTimeout(50);
   assert.equal(await page.locator('#portal-content').isVisible(),false);assert(await page.locator('#login-panel').isVisible());assert.equal(await page.locator('#money-content').textContent(),'');
  });
  await check('Refresh clears stale totals immediately and deduplicates simultaneous clicks',async()=>{
   let count=0,release;await open({snapshotHandler:async route=>{count++;if(count>1)await new Promise(resolve=>release=resolve);try{await route.fulfill({contentType:'application/json',body:JSON.stringify(fixture())});}catch{}}});
   await page.evaluate(()=>{document.getElementById('refresh-portal').click();document.getElementById('refresh-portal').click();});
   while(!release)await page.waitForTimeout(5);assert.equal(count,2);assert.equal(await page.locator('#money-content').textContent(),'');release();await page.waitForFunction(()=>!document.getElementById('portal-content').hidden);
  });
  await check('A failed recheck removes previously visible project details',async()=>{
   let count=0;await open({snapshotHandler:route=>++count===1?route.fulfill({contentType:'application/json',body:JSON.stringify(fixture())}):route.fulfill({status:503,body:''})});await page.locator('#refresh-portal').click();await page.waitForFunction(()=>document.getElementById('state-title').textContent==='Данные недоступны');assert.equal(await page.locator('#project-name').textContent(),'');assert.equal(await page.locator('#money-content').textContent(),'');
  });
  await check('The portal fits narrow mobile and desktop viewports without horizontal overflow',async()=>{await open();for(const width of [320,360,390,768,1280]){await page.setViewportSize({width,height:844});const sizes=await page.evaluate(()=>({inner:innerWidth,scroll:document.documentElement.scrollWidth}));assert(sizes.scroll<=sizes.inner,JSON.stringify(sizes));if(process.env.PORTAL_QA_DIR&&[390,1280].includes(width))await page.screenshot({path:path.join(process.env.PORTAL_QA_DIR,'client-portal-'+width+'.png'),fullPage:true});}await page.setViewportSize({width:390,height:844});});
  await check('The mobile portal suppresses zoom gestures and allows single-finger movement',async()=>{
   await open();
   const zoom=await page.evaluate(()=>{
    const target=document.querySelector('#portal-content');
    const touch=(identifier,clientX)=>new Touch({identifier,target,clientX,clientY:100});
    const canceled=(type,touches)=>{
     const options={bubbles:true,cancelable:true};
     const event=touches?new TouchEvent(type,{...options,touches}):new Event(type,options);
     target.dispatchEvent(event);
     return event.defaultPrevented;
    };
    return {
     viewport:document.querySelector('meta[name="viewport"]').content,
     pan:getComputedStyle(target).touchAction,
     gesture:canceled('gesturestart'),
     pinch:canceled('touchmove',[touch(1,100),touch(2,200)]),
     scroll:canceled('touchmove',[touch(1,100)])
    };
   });
   assert.match(zoom.viewport,/maximum-scale=1/);
   assert.match(zoom.viewport,/user-scalable=no/);
   assert.equal(zoom.pan,'pan-x pan-y');
   assert.equal(zoom.gesture,true);
   assert.equal(zoom.pinch,true);
   assert.equal(zoom.scroll,false);
  });
  await check('The portal has no external script or style dependency and restrictive CSP',async()=>{const csp=await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');assert(csp.includes("connect-src 'self'"));assert(csp.includes("object-src 'none'"));assert.equal(await page.locator('script[src^="http"],link[href^="http"]').count(),0);assert.equal(await page.locator('meta[name="referrer"]').getAttribute('content'),'no-referrer');});
  await check('The public installer contains no credential and offers account sign-in',async()=>{
   await open({query:'?install=1',signIn:false,wait:false,userAgent:devices['Desktop Chrome'].userAgent});
   await page.locator('#install-panel').waitFor();
   const help=page.locator('#install-help');
   assert(await help.isVisible());
   assert.match(await help.textContent(),/телефон/i);
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(await page.locator('#install-button').isVisible(),false);
   assert.equal(calls.length,0);
   await page.locator('#installer-login').click();
   await page.locator('#client-login-input').waitFor();
   assert.equal(new URL(page.url()).search,'?app=1');
   assert.equal(await help.isVisible(),false);
   assert.equal(calls.length,0);
  });
  await check('Android opens native installation only when the browser supplies the prompt',async()=>{
   await open({query:'?install=1',signIn:false,wait:false,userAgent:devices['Pixel 7'].userAgent});
   const install=page.locator('#install-button');
   const help=page.locator('#install-help');
   assert(await help.isVisible());
   assert.match(await help.textContent(),/Chrome.*Войти в кабинет.*Создать ярлык/i);
   assert.equal(await install.isVisible(),false);
   assert.equal(await offerInstallPrompt('accepted'),true);
   await install.waitFor();
   assert.match(await install.textContent(),/Добавить на экран/);
   assert.match(await help.textContent(),/Добавить на экран.*подтвердите/i);
   await install.click();
   await install.waitFor({state:'hidden'});
   await install.evaluate(button=>button.click());
   assert.equal(await page.evaluate(()=>window.installPromptCalls),1);
   assert.match(await help.textContent(),/когда появится.*иконк/i);
   assert.match(await help.textContent(),/Если иконка не появилась.*Войти в кабинет.*ярлык/i);
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(calls.length,0);
   await page.locator('#installer-login').click();
   await page.locator('#client-login-input').waitFor();
   assert.equal(new URL(page.url()).search,'?app=1');
   assert.equal(await help.isVisible(),false);
   assert.equal(calls.length,0);
  });
  await check('Declined or blocked Android installation returns to the Chrome shortcut guidance',async()=>{
   await open({query:'?install=1',signIn:false,wait:false,userAgent:devices['Pixel 7'].userAgent});
   const install=page.locator('#install-button'),help=page.locator('#install-help');
   for(const outcome of ['dismissed','blocked']){
    assert.equal(await offerInstallPrompt(outcome),true);
    await install.click();
    await install.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.installPromptCalls),1);
    assert(await help.isVisible());
    assert.match(await help.textContent(),/Chrome.*Войти в кабинет.*Создать ярлык/i);
    assert(await page.locator('#installer-login').isVisible());
    assert.equal(calls.length,0);
   }
  });
  await check('iPhone relies on Safari’s native home-screen action without a simulated install button',async()=>{
   await open({query:'?install=1',signIn:false,wait:false,userAgent:devices['iPhone 13'].userAgent});
   const help=page.locator('#install-help');
   assert(await help.isVisible());
   const guidance=await help.textContent();
   assert.match(guidance,/Safari.*Поделиться.*На экран.*Домой/i);
   assert.match(guidance,/Открыть как веб-приложение/i);
   assert.match(guidance,/Добавить/i);
   await offerInstallPrompt('accepted');
   assert.equal(await page.locator('#install-button').isVisible(),false);
   assert.equal(await page.evaluate(()=>window.installPromptCalls),0);
   assert.equal(await help.textContent(),guidance);
   assert(await page.locator('#installer-login').isVisible());
   assert.equal(calls.length,0);
  });
  await check('The password eye toggles masking without sending or changing the password',async()=>{
   await open({query:'?app=1',signIn:false});
   const password=page.locator('#client-password-input');
   const eye=page.locator('#client-password-eye');
   assert.equal(await password.getAttribute('type'),'password');
   assert.equal(await eye.getAttribute('aria-label'),'Показать пароль');
   await password.fill('fixture-password');
   await eye.click();
   assert.equal(await password.getAttribute('type'),'text');
   assert.equal(await eye.getAttribute('aria-label'),'Скрыть пароль');
   assert.equal(await password.inputValue(),'fixture-password');
   await eye.click();
   assert.equal(await password.getAttribute('type'),'password');
   assert.equal(await password.inputValue(),'fixture-password');
   assert.equal(calls.length,0);
   await eye.click();
   await enterCredentials();
   await page.locator('#portal-content').waitFor();
   assert.equal(await password.inputValue(),'');
   assert.equal(await password.getAttribute('type'),'password');
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
  });
  await check('An installed app restores its session after reload and a new window',async()=>{
   await open({query:'?app=1',signIn:false,standalone:true});
   assert.equal(await page.locator('#install-help').isVisible(),false);
   assert.equal(calls.length,0);
   await enterCredentials(); await page.locator('#portal-content').waitFor();
   assert.deepEqual(calls.map(call=>call.endpoint),['login','snapshot']);
   assert.equal(calls[0].headers.authorization,undefined);
   assert.equal(calls[1].headers.authorization,'Bearer '+TOKEN);
   assert.deepEqual(JSON.parse(calls[0].body),{login:'client-fixture',password:'fixture-password'});
   assert.equal(await page.locator('#client-password-input').inputValue(),'');
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
   assert(await page.locator('#project-money').isVisible());
   assert.equal(await page.locator('#project-documents').isVisible(),false);
   await page.reload(); await page.locator('#portal-content').waitFor();
   assert.equal(await page.locator('#login-panel').isVisible(),false);
   assert.deepEqual(calls.map(call=>call.endpoint),['login','snapshot','snapshot']);
   assert.equal(new URL(page.url()).hash,'');
   await open({query:'?app=1',signIn:false,standalone:true,resume:true});
   await page.locator('#portal-content').waitFor();
   assert.deepEqual(calls.map(call=>call.endpoint),['snapshot']);
   assert.equal(calls[0].headers.authorization,'Bearer '+TOKEN);
  });
  await check('Installed customer can open a scoped file at full size and close the preview',async()=>{
   await page.locator('[data-portal-view=documents]').click();
   assert(await page.locator('#project-documents').isVisible());
   assert.equal(await page.locator('#project-money').isVisible(),false);
   await page.locator('[data-document=document-1]').click();
   await page.locator('#document-viewer').waitFor();
   assert.match(await page.locator('#document-viewer-content iframe').getAttribute('src'),/^blob:/);
   assert.equal(await page.locator('#document-viewer-download').getAttribute('download'),'Накладная.pdf');
   await page.locator('#document-viewer-close').click();
   assert.equal(await page.locator('#document-viewer').isVisible(),false);
   assert.equal(await page.locator('#document-viewer-content iframe').count(),0);
  });
  await check('Installed customer report is based on a freshly authorized snapshot',async()=>{
   await page.evaluate(()=>{window.ARHITTEKCustomerReport={download:(snapshot,active)=>{window.reportFixture=[snapshot.project.reference,active()];return true;}};});
   await page.locator('[data-portal-view=summary]').click();
   const before=calls.length;
   await page.locator('#download-report').click();
   await page.waitForFunction(()=>window.reportFixture);
   assert.deepEqual(await page.evaluate(()=>window.reportFixture),[SCOPE,true]);
   assert.deepEqual(calls.slice(before).map(call=>call.endpoint),['snapshot']);
  });
  await check('Questions opened from an invoice are pinned to that invoice and account scope',async()=>{
   await page.evaluate(()=>{window.ARHITTEKCustomerDiscussion={mount:({snapshot,call})=>({openInvoice:async id=>{
    await call('discussion',{});window.questionFixture=[snapshot.project.reference,id];
   }})};});
   await page.locator('[data-portal-view=documents]').click();
   await page.locator('[data-invoice-open=invoice-1]').click();
   await page.locator('#invoice-question').click();
   await page.waitForFunction(()=>window.questionFixture);
   assert.deepEqual(await page.evaluate(()=>window.questionFixture),[SCOPE,'invoice-1']);
   assert(await page.locator('#invoice-question-dialog').isVisible());
   assert(await page.locator('#invoice-page').isVisible());
   await page.locator('#invoice-question-close').click();
   await page.locator('#invoice-back').click();
   assert.equal(calls.find(call=>call.endpoint==='discussion').headers.authorization,'Bearer '+TOKEN);
  });
  await check('Sign-out clears visible data and revokes the opaque session',async()=>{
   const firstWindow=page;
   await open({query:'?app=1',signIn:false,standalone:true,resume:true,keepPrevious:true});
   await page.locator('#portal-content').waitFor();
   const revoked=page.waitForRequest(request=>new URL(request.url()).pathname.endsWith('/logout'));
   await page.locator('#close-portal').click();
   assert.equal((await revoked).headers().authorization,'Bearer '+TOKEN);
   await page.locator('#client-login-input').waitFor();
   assert.equal(await page.evaluate(()=>localStorage.length),0);
   assert.equal(await page.locator('#project-name').textContent(),'');
   await firstWindow.locator('#login-panel').waitFor();
   assert.equal(await firstWindow.locator('#project-name').textContent(),'');
   await firstWindow.close();
   await page.reload();
   await page.locator('#login-panel').waitFor();
   assert.equal(await page.locator('#portal-content').isVisible(),false);
  });
  await check('Wrong credentials and rate limiting keep the login form ready for another attempt',async()=>{
   for(const [status,label] of [[403,'Проверьте логин и пароль.'],[429,'Слишком много попыток. Попробуйте позже.']]){
    await open({query:'?app=1',signIn:false,loginStatus:status});
    await enterCredentials();
    await page.waitForFunction(label=>document.getElementById('client-login-status').textContent===label,label);
    assert.equal(await page.locator('#client-password-input').inputValue(),'');
    assert.equal(await page.locator('#portal-content').isVisible(),false);
    assert.equal(await page.evaluate(()=>localStorage.length),0);
   }
  });
  await check('A crossed account snapshot cannot render another customer project',async()=>{
   const wrong=JSON.parse(JSON.stringify(fixture()).replaceAll(SCOPE,FOREIGN_SCOPE));wrong.project.name='FOREIGN_CUSTOMER_SECRET';
   await open({query:'?app=1',signIn:false,standalone:true,snapshot:wrong});
   await enterCredentials();
   await page.waitForFunction(()=>document.getElementById('client-login-status').textContent.startsWith('Доступ закрыт.'));
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(await page.evaluate(()=>localStorage.length),0);
   assert(!(await page.content()).includes('FOREIGN_CUSTOMER_SECRET'));
  });
  await check('The retired device token format cannot authorize a new launch',async()=>{
   await open({query:'?app=1',signIn:false,standalone:true});
   await page.evaluate(({token,scope})=>localStorage.setItem('arhittek.customer.session.v1:'+location.pathname,JSON.stringify({access:token,scope_ref:scope})),{token:TOKEN,scope:SCOPE});
   await page.reload(); await page.locator('#login-panel').waitFor();
   assert.deepEqual(calls,[]);
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(await savedSession(),null);
  });
  await check('A browser home-screen shortcut restores the account without standalone mode',async()=>{
   await open({query:'?app=1'});
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
   await open({query:'?install=1',signIn:false,resume:true});
   await page.locator('#installer-login').click();
   await page.locator('#portal-content').waitFor();
   assert.equal(new URL(page.url()).search,'?app=1');
   assert.deepEqual(calls.map(call=>call.endpoint),['snapshot']);
  });
  await check('A retired share link never resumes or replaces a saved account session',async()=>{
   await open({query:'?app=1'});
   await open({access:TOKEN,signIn:false,resume:true});
   await page.locator('#login-panel').waitFor();
   assert.deepEqual(calls,[]);
   assert.equal(await page.locator('#project-name').textContent(),'');
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
   await open({query:'?app=1',signIn:false,resume:true});
   await page.locator('#portal-content').waitFor();
   assert.deepEqual(calls.map(call=>call.endpoint),['snapshot']);
  });
  await check('Restoring a revoked session leads to sign-in and deletes that session',async()=>{
   await open({query:'?app=1',standalone:true});
   await open({query:'?app=1',signIn:false,standalone:true,resume:true,status:403});
   await page.locator('#login-panel').waitFor();
   assert.deepEqual(calls.map(call=>call.endpoint),['snapshot']);
   assert.equal(await savedSession(),null);
   assert.equal(await page.locator('#project-name').textContent(),'');
  });
  await check('An offline launch keeps the session and retries without credentials',async()=>{
   await open({query:'?app=1',standalone:true});
   let attempts=0;
   await open({query:'?app=1',signIn:false,standalone:true,resume:true,snapshotHandler:route=>++attempts===1
    ?route.abort()
    :route.fulfill({contentType:'application/json',body:JSON.stringify(fixture())})});
   await page.locator('#state-retry').waitFor();
   assert.equal(await page.locator('#login-panel').isVisible(),false);
   assert.equal(await page.locator('#project-name').textContent(),'');
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
   await page.locator('#state-retry').click();
   await page.locator('#portal-content').waitFor();
   assert.deepEqual(calls.map(call=>call.endpoint),['snapshot','snapshot']);
  });
  await check('A restored cached page revalidates before showing private data',async()=>{
   await open({query:'?app=1',standalone:true});
   await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
   assert.equal(await page.locator('#portal-content').isVisible(),false);
   assert.equal(await page.locator('#project-name').textContent(),'');
   assert.deepEqual(await savedSession(),{access:TOKEN,scope_ref:SCOPE});
   await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
   await page.locator('#portal-content').waitFor();
   assert.deepEqual(calls.map(call=>call.endpoint),['login','snapshot','snapshot']);
  });
  await check('Local PWA activates on its own scope and shows only a connection message offline',()=>checkLocalPortalWorker(browser));
  await check('All browser scenarios complete without uncaught script errors',()=>assert.deepEqual(errors,[]));
 } finally {await browser.close();}
}
(async()=>{await units();if(process.env.PORTAL_UNITS_ONLY!=='1')await browsers();const failed=results.filter(result=>!result.pass);console.log(JSON.stringify({passed:results.length-failed.length,total:results.length,failed},null,2));if(failed.length)process.exitCode=1;})().catch(error=>{console.error(error);process.exitCode=1;});
