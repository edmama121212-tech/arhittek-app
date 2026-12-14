const assert=require('node:assert/strict'),{webcrypto}=require('node:crypto');
const finance=require('../construction-finance.js'),{validateSnapshot}=require('../client-portal.js'),{toSnapshot,createHandler}=require('../client-portal-gateway.js');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),pid=id(1),scope=id(2),today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),now=()=>new Date().toISOString();
const fixture=()=>({source_version:2,complete:true,generated_at:now(),access_expires_at:new Date(Date.now()+3600000).toISOString(),scope_ref:scope,project:{id:pid,company_markup_percent:15,name:'Объект',address:'Адрес',status:'В работе',notes:'NEVER_EXPOSE_INTERNAL_NOTE'},contract:{version:2,project_id:pid,currency:'RUB',company_fee_rate:15,company_fee_basis:'actual_cost_markup',company_fee_mode:'on_top',revision:1,confirmed_at:now(),confirmed_by:id(9)},costFactsComplete:true,cashHistoryComplete:true,ledger:[{id:id(3),project_id:pid,type:'advance',amount:'115000',entry_date:today()},{id:id(4),project_id:pid,type:'project_expense',amount:'100000',entry_date:today(),invoice_id:id(5),funding_source:'client'}],invoices:[{id:id(5),project_id:pid,number:'1',invoice_date:today(),item_type:'Материал',public_title:'Материалы',amount:'100000',paid_by_client:false,cost_scope:'project'}],costFacts:[{id:id(6),project_id:pid,source_type:'invoice',source_id:id(5),cost_scope:'project',amount:'100000',entry_date:today(),confirmed_at:now(),confirmed_by:id(9)}],costCredits:[],allocations:[],directPayments:[],stages:[],work_items:[],documents:[]});
const tests=[];async function check(name,fn){try{await fn();tests.push({name,pass:true});}catch(e){tests.push({name,pass:false,error:e.stack});}}
(async()=>{
await check('Scoped DTO: 100000 costs + 15000 markup; project advance is not revenue',()=>{const s=toSnapshot(fixture(),finance,validateSnapshot);assert.equal(s.pricing.fee_total_kopeks,1500000);assert.equal(s.cash.held_kopeks,1500000);assert.equal(s.project.reference,scope);assert(!JSON.stringify(s).includes('NEVER_EXPOSE_INTERNAL_NOTE'));assert(!JSON.stringify(s).includes('confirmed_by'));});
await check('Snapshot lifetime has no date, while invalid and expired deadlines fail closed',()=>{
 const lifetime=toSnapshot({...fixture(),access_expires_at:null},finance,validateSnapshot);
 assert.equal(lifetime.access_expires_at,null);
 const timestamp=new Date(Date.now()+3600000).toISOString();
 const postgres=timestamp.replace(/Z$/,'123+00:00');
 assert.equal(toSnapshot({...fixture(),access_expires_at:postgres},finance,validateSnapshot).access_expires_at,timestamp);
 for(const expiry of [undefined,'2099','infinity',new Date(Date.now()-1000).toISOString()]){
  assert.throws(()=>toSnapshot({...fixture(),access_expires_at:expiry},finance,validateSnapshot));
 }
});
await check('Saved rates0/10/20 project exactly without replacing by15',()=>{for(const rate of [0,10,20]){const f=fixture();f.project.company_markup_percent=rate;f.contract.company_fee_rate=rate;const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.pricing.fee_rate_bps,rate*100);assert.equal(s.pricing.fee_total_kopeks,100000*rate);}});
await check('Invoice itself is not a cash payment',()=>{const f=fixture();f.ledger=f.ledger.filter(r=>r.type==='advance');const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.cash.held_kopeks,11500000);assert.equal(s.pricing.fee_total_kopeks,1500000);assert.equal(s.invoices[0].company_paid_kopeks,0);});
await check('Legacy cash unconfirmed remains null',()=>{const f=fixture();f.cashHistoryComplete=false;const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.cash.classification_ok,false);assert.equal(s.cash.held_kopeks,null);assert.equal(s.cash.received_kopeks,11500000);});
await check('Client accounting uses scoped journal totals and the agreed fee',()=>{
 const f=fixture();
 f.accounting={received:'120000.50',spent:100000,remaining:'20000.50',fee_from_budget:10000,fee_paid:25000,fee_agreed:'40000.01',company_cash:'INTERNAL_BALANCE'};
 const s=toSnapshot(f,finance,validateSnapshot);
 assert.deepEqual(s.accounting,{received_kopeks:12000050,spent_kopeks:10000000,remaining_kopeks:2000050,fee_from_budget_kopeks:1000000,fee_paid_kopeks:2500000,fee_agreed_kopeks:4000001,fee_remaining_kopeks:1500001});
 assert(!JSON.stringify(s).includes('INTERNAL_BALANCE'));
 f.accounting.fee_agreed=null;
 f.contract=null;
 assert.equal(toSnapshot(f,finance,validateSnapshot).accounting.fee_remaining_kopeks,null);
 f.accounting.fee_agreed=20000;
 assert.equal(toSnapshot(f,finance,validateSnapshot).accounting.fee_remaining_kopeks,0);
 f.accounting.spent='120001.60';
 f.accounting.remaining='-1.10';
 assert.equal(toSnapshot(f,finance,validateSnapshot).accounting.remaining_kopeks,-110);
 f.accounting.spent='100.001';
 assert.throws(()=>toSnapshot(f,finance,validateSnapshot));
});
await check('Client summary reconciles signed movements and withholds all three inconsistent numbers',()=>{
 const f=fixture();
 f.accounting={received:115000,spent:100000,remaining:999999,fee_from_budget:10000,fee_paid:25000,fee_agreed:20000};
 for(const remaining of [999999,'15000.01',null]){
  f.accounting.remaining=remaining;
  const {accounting:a}=toSnapshot(f,finance,validateSnapshot);
  assert.deepEqual([a.received_kopeks,a.spent_kopeks,a.remaining_kopeks],[null,null,null]);
  assert.equal(a.fee_paid_kopeks,2500000);
 }
 f.accounting.remaining=15000;
 assert.equal(toSnapshot(f,finance,validateSnapshot).accounting.remaining_kopeks,1500000);
});
await check('A missing or fast device stage timestamp leaves the budget visible without a false completion date',()=>{
 const f=fixture();
 f.accounting={received:115000,spent:100000,remaining:15000,fee_from_budget:0,fee_paid:0,fee_agreed:15000};
 const time=Date.parse(f.generated_at);
 for(const shift of [null,1000,60000,0,-1000]){
  const stamp=shift===null?null:new Date(time+shift).toISOString();
  f.stages=[{id:id(17),project_id:pid,name:'Отделка',done:true,done_at:stamp,due_date:null}];
  const {stages:[stage],accounting}=toSnapshot(f,finance,validateSnapshot,time);
  assert.equal(accounting.remaining_kopeks,1500000);
  const verified=shift!==null&&shift<=0;
  assert.equal(stage.status,verified?'completed':'reported');
  assert.equal(stage.completed_at,verified?stamp:null);
 }
});
await check('Live material and work invoices accrue on top while fee receipts leave the object budget unchanged',()=>{
 const f=fixture(),accounting={received:100000,spent:65000,remaining:35000,fee_from_budget:0,fee_paid:0,fee_agreed:null};
 f.accounting=accounting;
 f.ledger[0].amount='100000';
 f.ledger[1].amount='65000';
 f.invoices[0].amount='65000';
 f.costFacts[0].amount='65000';
 f.costFactsComplete=false;
 f.cashHistoryComplete=false;
 const amounts=()=>toSnapshot(f,finance,validateSnapshot).accounting;
 const view=()=>{const a=amounts();return [a.fee_agreed_kopeks,a.fee_paid_kopeks,a.fee_remaining_kopeks,a.remaining_kopeks];};
 assert.deepEqual(view(),[975000,0,975000,3500000]);
 f.invoices.push({...f.invoices[0],id:id(16),number:'2',item_type:'Работа',amount:'35000'});
 assert.deepEqual(view(),[1500000,0,1500000,3500000]);
 accounting.fee_paid=6000;
 assert.deepEqual(view(),[1500000,600000,900000,3500000]);
 f.invoices.pop();
 assert.deepEqual(view(),[975000,600000,375000,3500000]);
 accounting.fee_agreed=0;
 assert.deepEqual(view(),[0,600000,0,3500000]);
});
await check('Accrual uses own project costs once and excludes future documents, work plans and internal fees',()=>{
 const f=fixture();
 f.accounting={received:115000,spent:100000,remaining:15000,fee_from_budget:0,fee_paid:0,fee_agreed:null};
 f.costFactsComplete=false;
 f.invoices.push({...f.invoices[0],id:id(16),invoice_date:'2099-01-01',amount:'20000'});
 f.invoices.push({...f.invoices[0],id:id(17),cost_scope:'company_fee',amount:'30000'});
 f.ledger.push({id:id(18),project_id:pid,type:'expense',amount:'2000',entry_date:today(),funding_source:'client',purpose:'project_expense'});
 f.ledger.push({id:id(19),project_id:pid,type:'expense',amount:'4000',entry_date:today(),funding_source:'company_fee',purpose:'company_fee_expense'});
 f.ledger.push({id:id(20),project_id:pid,type:'role_payout',amount:'5000',entry_date:today()});
 f.work_items.push({id:id(21),project_id:pid,stage_id:null,name:'Запланированная работа',zone:'',quantity:'1',unit:'шт.',unit_price:'10000',status:'planned',planned_date:today(),completed_at:null,inspected_at:null,accepted_at:null});
 const s=toSnapshot(f,finance,validateSnapshot);
 assert.equal(s.accounting.fee_agreed_kopeks,1530000);
 assert.equal(s.accounting.fee_remaining_kopeks,1530000);
 assert.equal(s.accounting.remaining_kopeks,1500000);
});
await check('A future source row cannot become current expenses',()=>{const f=fixture();f.invoices[0].invoice_date='2099-01-01';assert.throws(()=>toSnapshot(f,finance,validateSnapshot));});
await check('Owner source revision invalidation hides markup rather than inventing completeness',()=>{const f=fixture();f.costFactsComplete=false;const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.pricing.cost_facts_complete,false);assert.equal(s.pricing.fee_total_kopeks,null);});
await check('Mixed project and duplicate sources fail before DTO',()=>{for(const key of ['ledger','invoices','costFacts','stages']){const f=fixture();if(!f[key].length)f[key].push({id:id(7),project_id:id(8)});else f[key][0].project_id=id(8);assert.throws(()=>toSnapshot(f,finance,validateSnapshot),key);}const f=fixture();f.invoices.push({...f.invoices[0]});assert.throws(()=>toSnapshot(f,finance,validateSnapshot));});
await check('Internal fee funded costs never reach client expenses',()=>{const f=fixture();f.ledger.push({id:id(10),project_id:pid,type:'fee_payment',amount:'5000',entry_date:today(),funding_source:'company_fee',purpose:'company_fee_expense',payee_employee_id:'assigned'});const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.other_costs.length,0);assert.equal(s.cash.company_spent_kopeks,10000000);});
await check('Accountable handover has no fabricated outstanding settlement',()=>{const f=fixture();f.ledger.push({id:id(10),project_id:pid,type:'withdrawal',amount:'5000',entry_date:today(),funding_source:'client',purpose:'cash_handover'});const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.cash.classification_ok,false);assert.equal(s.cash.accountable_outstanding_kopeks,null);});
await check('Unclassified employee payout is withheld from client cost list',()=>{const f=fixture();f.ledger.push({id:id(10),project_id:pid,type:'fee_payment',amount:'5000',entry_date:today(),payee_employee_id:'assigned'});f.costFactsComplete=false;const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.other_costs.length,0);assert.equal(s.cash.held_kopeks,null);});
await check('Only strictly allowed document metadata is projected',()=>{const f=fixture();f.documents.push({id:id(11),project_id:pid,invoice_id:id(5),name:'Накладная.pdf',media_type:'application/pdf',size_bytes:20,bucket_id:'private',object_path:'PRIVATE_PATH'});const s=toSnapshot(f,finance,validateSnapshot);assert.equal(s.invoices[0].documents.length,1);assert(!JSON.stringify(s).includes('PRIVATE_PATH'));});
await check('Payments and documents stay attached to their own invoice after indexing',()=>{
 const f=fixture(),second=id(12);
 f.invoices.push({...f.invoices[0],id:second,amount:'1000'});
 f.costFacts.push({...f.costFacts[0],id:id(13),source_id:second,amount:'1000'});
 f.ledger.push({...f.ledger[1],id:id(14),invoice_id:second,amount:'500'});
 f.ledger.push({...f.ledger[1],id:id(15),invoice_id:second,amount:'250'});
 f.documents.push({id:id(16),project_id:pid,invoice_id:second,name:'Отчёт.pdf',media_type:'application/pdf',size_bytes:20});
 f.documents.push({...f.documents[0],id:id(17),invoice_id:id(5),name:'Документ.pdf'});
 const invoices=toSnapshot(f,finance,validateSnapshot).invoices;
 assert.deepEqual(invoices.map(row=>[row.id,row.company_paid_kopeks,row.documents.map(file=>file.id)]),[
  [id(5),10000000,[id(17)]],[second,75000,[id(16)]]
 ]);
});
const token='a'.repeat(64),origin='https://edmama121212-tech.github.io',base='https://chbkkoxwzpaghanofvqk.supabase.co';
const ownerSession='9b648882-8af2-4e32-b9da-21ede60b131d',ownerPreviewHeaders={'x-owner-preview-session':ownerSession};
let calls=[],revoked=false,wrongVersion=false,firstDocumentOverride=null,currentDocumentOverride=null;const PDF=new TextEncoder().encode('%PDF-1.4\nfixture\n');
const doc=()=>({id:id(11),name:'Накладная.pdf',media_type:'application/pdf',size_bytes:PDF.length,bucket_id:'construction-documents',object_path:pid+'/invoices/'+id(11)+'.pdf',object_version:'v1',access_expires_at:new Date(Date.now()+3600000).toISOString()});
const fetcher=async(url,opts)=>{calls.push({url:String(url),opts});const path=new URL(url).pathname;if(path.endsWith('/construction_client_sources'))return Response.json(fixture());if(path.endsWith('/construction_client_document')){if(revoked)return Response.json({error:'denied'},{status:403});const d=doc(),again=calls.filter(c=>c.url.endsWith('/construction_client_document')).length>1;if(wrongVersion&&again)d.object_version='v2';Object.assign(d,again?currentDocumentOverride:firstDocumentOverride);return Response.json(d);}if(path.includes('/storage/v1/object/authenticated/'))return new Response(PDF,{headers:{'Content-Type':'application/pdf'}});throw Error('unexpected request');};
const handler=createHandler({supabaseUrl:base,serviceKey:'SERVER_SECRET',finance,validate:validateSnapshot,cryptoApi:webcrypto,fetcher});
const req=(endpoint='snapshot',body={},headers={},method='POST')=>new Request(base+'/functions/v1/construction-client-portal/'+endpoint,{method,headers:{origin,Authorization:'Bearer '+token,'Content-Type':'application/json',...headers},...(method==='POST'?{body:JSON.stringify(body)}:{})});
await check('Valid custom bearer produces DTO, digest only is passed to SQL',async()=>{calls=[];const r=await handler(req());assert.equal(r.status,200);validateSnapshot(await r.json());const params=JSON.parse(calls[0].opts.body);assert(/^[0-9a-f]{64}$/.test(params.p_token_digest));assert.notEqual(params.p_token_digest,token);assert(!calls[0].opts.headers['x-session-token']);assert.equal(r.headers.get('cache-control'),'private, no-store, max-age=0');});
await check('No/invalid token and employee session header are denied before data access',async()=>{for(const h of [{Authorization:''},{Authorization:'Bearer invalid'},{'x-session-token':'internal-token'}]){calls=[];assert.equal((await handler(req('snapshot',{},h))).status,403);assert.equal(calls.length,0);}});
await check('Owner preview proof is forwarded only to scoped snapshot and document RPCs',async()=>{
 calls=[];
 const snapshot=await handler(req('snapshot',{},ownerPreviewHeaders));
 assert.equal(snapshot.status,200);
 assert.equal(calls.length,1);
 assert.match(calls[0].url,/\/rest\/v1\/rpc\/construction_client_sources$/);
 assert.equal(calls[0].opts.headers['x-session-token'],ownerSession);
 assert.equal(calls[0].opts.headers['x-owner-preview-session'],undefined);
 assert(!JSON.stringify(await snapshot.json()).includes(ownerSession));

 calls=[];
 const document=await handler(req('document',{document_id:id(11)},ownerPreviewHeaders));
 assert.equal(document.status,200);
 assert.deepEqual(calls.map(call=>call.opts.headers['x-session-token']),[ownerSession,undefined,ownerSession]);
 assert.match(calls[1].url,/\/storage\/v1\/object\/authenticated\//);
 assert(![...document.headers.values()].join().includes(ownerSession));
});
await check('Invalid preview headers and previews on account endpoints are denied before any RPC',async()=>{
 for(const request of [
  req('snapshot',{}, {...ownerPreviewHeaders,Authorization:''}),
  req('snapshot',{}, {...ownerPreviewHeaders,'x-session-token':ownerSession}),
  req('snapshot',{}, {'x-owner-preview-session':''}),
  req('snapshot',{}, {'x-owner-preview-session':'short'}),
  req('snapshot',{}, {'x-owner-preview-session':ownerSession+', '+ownerSession}),
  req('snapshot',{}, {'x-owner-preview-session':'a'.repeat(513)}),
  req('login',{login:'fixture-client',password:'fixture-password'},{...ownerPreviewHeaders,Authorization:''}),
  req('logout',{},ownerPreviewHeaders),
  req('discussion',{},ownerPreviewHeaders),
  req('message',{message_id:id(50),body:'Question',invoice_id:null},ownerPreviewHeaders)
 ]){
  calls=[];
  assert.equal((await handler(request)).status,403);
  assert.equal(calls.length,0);
 }
});
await check('CORS rejects another origin and missing origin',async()=>{for(const h of [{origin:'https://evil.example'},{origin:''}]){calls=[];const r=await handler(req('snapshot',{},h));assert.equal(r.status,403);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);assert.equal(calls.length,0);}});
await check('Preflight is bounded to the known frontend origin',async()=>{const r=await handler(req('snapshot',{}, {},'OPTIONS'));assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);assert.equal(r.headers.get('Access-Control-Allow-Headers'),'authorization, content-type, x-owner-preview-session');});
await check('Project substitution, query tokens, unknown routes and writes rejected',async()=>{for(const request of [req('snapshot',{project_id:id(999)}),req('document',{document_id:id(11),project_id:id(999)}),req('save',{}),new Request(base+'/functions/v1/construction-client-portal/snapshot?access='+token,{method:'POST',headers:{origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'}),req('snapshot',{}, {},'GET')]){calls=[];assert.notEqual((await handler(request)).status,200);assert.equal(calls.length,0);}});
await check('Oversized request bodies are bounded before any RPC',async()=>{calls=[];const r=await handler(req('snapshot',{note:'x'.repeat(1100)}));assert.equal(r.status,503);assert.equal(calls.length,0);});
await check('Scoped document delivered with no storage location or signed token exposed',async()=>{calls=[];const r=await handler(req('document',{document_id:id(11)}));assert.equal(r.status,200);assert.deepEqual(new Uint8Array(await r.arrayBuffer()),PDF);assert(r.headers.get('Content-Disposition').includes('attachment'));assert(![...r.headers.values()].join().includes('SERVER_SECRET'));assert.equal(calls.filter(c=>c.url.endsWith('/construction_client_document')).length,2);});
await check('Revocation before document access denies without storage read',async()=>{calls=[];revoked=true;const r=await handler(req('document',{document_id:id(11)}));assert.equal(r.status,403);assert.equal(calls.length,1);revoked=false;});
await check('Changed object version during download is denied',async()=>{calls=[];wrongVersion=true;const r=await handler(req('document',{document_id:id(11)}));assert.equal(r.status,403);wrongVersion=false;});
await check('A project-duration grant still reauthorizes the document before delivery',async()=>{
 try{
  calls=[];
  firstDocumentOverride=currentDocumentOverride={access_expires_at:null};
  const response=await handler(req('document',{document_id:id(11)}));
  assert.equal(response.status,200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),PDF);
  assert.equal(calls.filter(call=>call.url.endsWith('/construction_client_document')).length,2);
 }finally{firstDocumentOverride=currentDocumentOverride=null;}
});
await check('Invalid document expiry or missing object version fails before Storage access',async()=>{try{for(const override of [{access_expires_at:'invalid'},{access_expires_at:undefined},{access_expires_at:new Date(Date.now()-1000).toISOString()},{object_version:''},{object_version:null}]){calls=[];firstDocumentOverride=override;const r=await handler(req('document',{document_id:id(11)}));assert.equal(r.status,503);assert.equal(calls.length,1);}}finally{firstDocumentOverride=null;}});
await check('Download reauthorization checks the same document and Storage binding',async()=>{try{for(const override of [{id:id(99)},{bucket_id:'another-private-bucket'},{object_path:pid+'/other.pdf'},{access_expires_at:'invalid'}]){calls=[];currentDocumentOverride=override;const r=await handler(req('document',{document_id:id(11)}));assert.equal(r.status,403);}}finally{currentDocumentOverride=null;}});
await check('SQL errors and server internals never reach error bodies',async()=>{const bad=createHandler({supabaseUrl:base,serviceKey:'SERVER_SECRET',finance,validate:validateSnapshot,cryptoApi:webcrypto,fetcher:async()=>{throw Error('SERVER_SECRET internal SQL password');}});const r=await bad(req());assert.equal(r.status,503);assert.equal(await r.text(),'{"error":"unavailable"}');});

const scopedCalls=[];
const savedMessages=[];
let scopedReply;
const scopedGateway=createHandler({supabaseUrl:base,serviceKey:'SERVER_SECRET',finance,validate:validateSnapshot,cryptoApi:webcrypto,
 onMessageSaved:messageId=>{savedMessages.push(messageId);throw Error('Fixture push scheduling failure');},
 fetcher:async(url,options)=>{
  scopedCalls.push({url:new URL(url),params:JSON.parse(options.body),headers:options.headers});
  return Response.json(scopedReply);
 }
});
await check('Undated work documents use the scoped entry day without confusing old portal bundles',async()=>{
 const source=fixture();
 const enteredOn=source.invoices[0].invoice_date;
 Object.assign(source.invoices[0],{invoice_date:null,created_on:enteredOn,item_type:'Работа'});
 source.costFacts[0].entry_date=null;
 scopedReply=source;
 scopedCalls.length=0;
 const legacy=await scopedGateway(req());
 assert.equal(legacy.status,200);
 const saved=await legacy.json();
 assert.equal(saved.invoices[0].date,enteredOn);
 assert.equal(saved.invoices[0].amount_kopeks,10000000);
 assert.equal(saved.pricing.confirmed_cost_base_kopeks,10000000);
 assert(!Object.hasOwn(saved.invoices[0],'created_on'));
 assert(!Object.hasOwn(saved.invoices[0],'document_date_missing'));
 const current=await scopedGateway(req('snapshot',{},{Accept:'application/json; profile=invoice-entry-date'}));
 assert.equal(current.status,200);
 assert.equal(current.headers.get('vary'),'Origin, Accept');
 assert.deepEqual((await current.json()).invoices[0],{...saved.invoices[0],created_on:enteredOn,document_date_missing:true});
 assert(scopedCalls.every(call=>call.url.pathname==='/rest/v1/rpc/construction_client_sources'));
 assert(scopedCalls.every(call=>Object.keys(call.params).sort().join(',')==='p_origin,p_token_digest'));
});
const credentials={login:' demo.client ',password:'   пароль123 '};
const loginReq=(body=credentials,headers={})=>new Request(base+'/functions/v1/construction-client-portal/login',{
 method:'POST',headers:{origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)
});
await check('Client login sends credentials only to the project RPC and exposes only the device grant',async()=>{
 scopedCalls.length=0;
 scopedReply={access:token,expires_at:null,scope_ref:scope,password_hash:'PRIVATE_HASH',project_id:pid};
 const response=await scopedGateway(loginReq());
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{access:token,expires_at:null,scope_ref:scope});
 assert.equal(response.headers.get('cache-control'),'private, no-store, max-age=0');
 assert.equal(scopedCalls.length,1);
 const [{url,params,headers}]=scopedCalls;
 assert.equal(url.pathname,'/rest/v1/rpc/construction_client_login');
 assert.equal(url.search,'');
 assert.equal(params.p_login,'demo.client');
 assert.equal(params.p_password,credentials.password);
 assert.match(params.p_attempt_key,/^[a-f0-9]{64}$/);
 assert(!headers['x-session-token']);
});
await check('Login constrains requests and masks denied and rate-limited SQL details',async()=>{
 for(const request of [loginReq({...credentials,project_id:pid}),loginReq({...credentials,password:'short'}),
  loginReq({...credentials,password:'в'.repeat(37)}),loginReq(credentials,{'x-session-token':'staff-token'}),
  loginReq(credentials,{authorization:'Bearer '+token}),loginReq(credentials,{origin:'https://other.example'})]){
  scopedCalls.length=0;
  assert([400,403].includes((await scopedGateway(request)).status));
  assert.equal(scopedCalls.length,0);
 }
 for(const [code,status] of [['access_denied',403],['rate_limited',429]]){
  scopedReply={error:code,password_hash:'PRIVATE_HASH'};
  const response=await scopedGateway(loginReq());
  assert.equal(response.status,status);
  assert.deepEqual(await response.json(),{error:code});
 }
 for(const reply of [{access:token,scope_ref:scope},{access:token,expires_at:null,scope_ref:'invalid'}]){
  scopedReply=reply;
  assert.equal((await scopedGateway(loginReq())).status,503);
 }
});
await check('Login uses a non-reversible throttle key from the Cloudflare address or a stable fallback',async()=>{
 const attemptKey=async headers=>{
  scopedCalls.length=0;
  scopedReply={error:'access_denied'};
  await scopedGateway(loginReq(credentials,headers));
  return scopedCalls[0].params.p_attempt_key;
 };
 const one=await attemptKey({'cf-connecting-ip':'203.0.113.1','x-forwarded-for':'203.0.113.2'});
 assert.equal(one,await attemptKey({'cf-connecting-ip':'203.0.113.1','x-forwarded-for':'203.0.113.3'}));
 assert.notEqual(one,await attemptKey({'cf-connecting-ip':'203.0.113.2'}));
 assert.equal(await attemptKey({'x-forwarded-for':'203.0.113.1'}),await attemptKey({'cf-connecting-ip':'203.0.113.1, 203.0.113.2'}));
});
await check('Client logout passes only a token digest and has an idempotent response',async()=>{
 for(const revoked of [true,false]){
  scopedCalls.length=0;
  scopedReply=revoked;
  const response=await scopedGateway(req('logout'));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true});
  assert.equal(scopedCalls[0].url.pathname,'/rest/v1/rpc/construction_client_logout');
  assert.deepEqual(Object.keys(scopedCalls[0].params),['p_token_digest']);
  assert.notEqual(scopedCalls[0].params.p_token_digest,token);
 }
});
await check('Discussion returns only public message fields and receives a scoped digest',async()=>{
 const message={id:id(70),invoice_id:null,role:'company',body:'Ответ ARHITTEK',created_at:now()};
 scopedCalls.length=0;
 scopedReply=[{...message,project_id:pid,created_by:'INTERNAL_ACTOR'}];
 const response=await scopedGateway(req('discussion'));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),[message]);
 assert.equal(scopedCalls[0].url.pathname,'/rest/v1/rpc/construction_client_messages');
 assert.deepEqual(Object.keys(scopedCalls[0].params),['p_token_digest','p_origin']);
 scopedReply=[{...message,role:'internal'}];
 assert.equal((await scopedGateway(req('discussion'))).status,503);
});
await check('Posting an invoice question keeps its idempotency ID and invoice scope',async()=>{
 const message={id:id(71),invoice_id:id(11),role:'customer',body:'Доставка входит в сумму?',created_at:now()};
 const payload={message_id:message.id,body:' '+message.body+' ',invoice_id:message.invoice_id};
 scopedCalls.length=0;
 savedMessages.length=0;
 scopedReply={...message,created_by:'INTERNAL_ACTOR'};
 const response=await scopedGateway(req('message',payload));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),message);
 assert.equal(scopedCalls[0].url.pathname,'/rest/v1/rpc/construction_client_post_message');
 assert.deepEqual(scopedCalls[0].params,{p_token_digest:scopedCalls[0].params.p_token_digest,p_origin:origin,
  p_message_id:message.id,p_body:message.body,p_invoice_id:message.invoice_id});
 scopedReply={...message,invoice_id:null};
 assert.equal((await scopedGateway(req('message',payload))).status,503);
 for(const invalid of [{...payload,invoice_id:'invalid'},{...payload,body:'🤝'.repeat(2001)},{...payload,project_id:pid},{...payload,role:'company'}]){
  scopedCalls.length=0;
  assert.equal((await scopedGateway(req('message',invalid))).status,400);
  assert.equal(scopedCalls.length,0);
 }
 assert.deepEqual(savedMessages,[message.id]);
});
await check('Owner push recovers by nonce, keeps lock-screen text generic, and only contacts known providers',async()=>{
 const {createOwnerPush}=await import('../supabase/functions/construction-client-portal/owner-push.mjs');
 const key='f'.repeat(64),messageId=id(88),sent=[],finished=[],claims=[];
 const devices=[
  {id:'1',lease:id(81),endpoint:'https://fcm.googleapis.com/fcm/send/fixture',p256dh:'a'.repeat(87),auth:'b'.repeat(22)},
  {id:'2',lease:id(82),endpoint:'https://web.push.apple.com/synthetic',p256dh:'a'.repeat(87),auth:'b'.repeat(22)},
  {id:'3',lease:id(83),endpoint:'https://fcm.googleapis.com@other.example/unsafe',p256dh:'a'.repeat(87),auth:'b'.repeat(22)}
 ];
 const push=createOwnerPush({supabaseUrl:base,serviceKey:'SERVER_SECRET',
  fetcher:async(url,options)=>{
   assert.equal(url.search,'');
   const params=JSON.parse(options.body);
   if(url.pathname.endsWith('/claim_construction_client_push')){
    claims.push(params);
    return Response.json(params.p_dispatch_key===key?{project_id:pid,deliveries:devices,body:'Do not display'}:null);
   }
   finished.push(params);
   return Response.json(true);
  },
  deliver:async(subscription,payload,options)=>{
   sent.push({subscription,payload:JSON.parse(payload),options});
   if(subscription.endpoint.includes('apple.com'))throw {statusCode:503};
  }
 });
 const recover=(body,headers={})=>new Request(base+'/functions/v1/construction-client-portal/push',{
  method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)
 });
 assert.equal((await push.recover(recover({message_id:messageId,dispatch_key:'short'}))).status,400);
 assert.equal((await push.recover(recover({message_id:messageId,dispatch_key:key},{origin}))).status,403);
 assert.equal(claims.length,0);
 const result=await push.recover(recover({message_id:messageId,dispatch_key:key}));
 assert.equal(result.status,204);
 assert.equal(await result.text(),'');
 assert.equal(sent.length,2);
 assert.equal(sent[0].options.topic,messageId.replace(/-/g,''));
 assert.deepEqual(sent[0].payload,{
  type:'customer-comments',title:'ARHITTEK',body:'Новое сообщение от заказчика',
  tag:'customer-comments-'+messageId,url:'./index.html?customer-comments='+pid
 });
 assert.deepEqual(Object.fromEntries(finished.map(row=>[row.p_subscription_id,row.p_status])),{'1':'sent','2':'retry','3':'unavailable'});
});
for(const t of tests)console.log((t.pass?'PASS':'FAIL')+' '+t.name+(t.pass?'':'\n'+t.error));console.log(JSON.stringify({passed:tests.filter(t=>t.pass).length,total:tests.length}));if(tests.some(t=>!t.pass))process.exitCode=1;
})();
