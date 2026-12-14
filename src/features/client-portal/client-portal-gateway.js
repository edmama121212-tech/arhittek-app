/* Server-only scoped adapter. Never pass its source response to a browser. */
(function(root,factory){
 'use strict'; const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.ARHITTEKClientGateway=api;
})(typeof globalThis!=='undefined'?globalThis:null,function(){
 'use strict';
 const MAX_JSON=5*1024*1024,MAX_FILE=25*1024*1024;
 const TYPES=new Set(['application/pdf','image/jpeg','image/png','image/webp']);
 const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const TOKEN=/^[a-f0-9]{64}$/;
 const OWNER_SESSION=/^[A-Za-z0-9._~+/=-]{32,512}$/;
 const INVOICE_ENTRY_DATE_ACCEPT='application/json; profile=invoice-entry-date';
 const INPUT_FIELDS=new Map([
  ['login',['login','password']],['logout',[]],['snapshot',[]],['document',['document_id']],
  ['discussion',[]],['message',['message_id','body','invoice_id']]
 ]);
 class Denied extends Error{constructor(status=403){super('Access denied');this.status=status;}}
 function iso(value){const n=Date.parse(value);if(!Number.isFinite(n))throw new Denied(503);return new Date(n).toISOString();}
 function expiryTime(value){
  if(value===null)return null;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value))return NaN;
  return Date.parse(value);
 }
 function grantIsCurrent(value){const expiry=expiryTime(value);return expiry===null||expiry>Date.now();}
 const isUuid=value=>typeof value==='string'&&UUID.test(value);
 const messageText=value=>typeof value==='string'&&value.trim().length>0&&[...value].length<=2000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
 function discussionRow(row){
  if(!row||!isUuid(row.id)||(row.invoice_id!==null&&!isUuid(row.invoice_id))||
     !['customer','company'].includes(row.role)||!messageText(row.body)||!Number.isFinite(expiryTime(row.created_at)))throw new Denied(503);
  return {id:row.id,invoice_id:row.invoice_id,role:row.role,body:row.body,created_at:iso(row.created_at)};
 }
 function day(value){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));}
 function incoming(row){return ['advance','final_payment','income','materials_budget','construction_budget'].includes(row.type);}
 function linked(row){return row.invoice_id||(String(row.description||'').match(/\[invoice-payment:([^\]]+)\]/)||[])[1]||null;}
 function isImported(row){return row.type==='project_expense'&&(row.description==='Ранее внесённые расходы'||String(row.description||'').startsWith('[cash:historical-expense]'));}
 function scopeRows(rows,pid){if(!Array.isArray(rows)||rows.length>10000)throw new Denied(503);const ids=new Set();for(const r of rows){if(!r||r.project_id!==pid||!UUID.test(r.id)||ids.has(r.id))throw new Denied(503);ids.add(r.id);}return rows;}
 function projectAccounting(accounting,finance,documentFee){
  if(!accounting||typeof accounting!=='object'||Array.isArray(accounting))throw new Denied(503);
  const amounts={};
  for(const key of ['received','spent','remaining','fee_from_budget','fee_paid','fee_agreed']){
   const value=accounting[key];
   if(value===null){amounts[key+'_kopeks']=null;continue;}
   if(typeof value!=='number'&&typeof value!=='string')throw new Denied(503);
   const decimal=String(value).trim();
   const negative=key==='remaining'&&decimal.startsWith('-');
   const minor=finance.toMinor(negative?decimal.slice(1):decimal);
   if(!Number.isSafeInteger(minor)||minor<0)throw new Denied(503);
   amounts[key+'_kopeks']=negative?-minor:minor;
  }
  // The SQL projection includes opening allocations, reversals, adjustments,
  // company fees from the budget and refunds in the same period. Do not mix it
  // with the independent customer-facing list of invoices/receipts. If an old
  // project cannot reconcile, withhold all three figures, not the entire portal.
  const {received_kopeks:received,spent_kopeks:spent,remaining_kopeks:remaining}=amounts;
  if(received===null||spent===null||remaining===null||received-spent!==remaining){
   amounts.received_kopeks=amounts.spent_kopeks=amounts.remaining_kopeks=null;
  }
  // Preserve fixed agreements, including zero. The legacy field carries the
  // current billable total to both current and already-installed clients.
  amounts.fee_agreed_kopeks??=documentFee;
  const {fee_agreed_kopeks:agreed,fee_paid_kopeks:paid}=amounts;
  return {...amounts,fee_remaining_kopeks:agreed===null||paid===null?null:Math.max(0,agreed-paid)};
 }
 function documentMarkup(invoices,otherCosts,costRows,costFacts,rateBps){
  const companyCosts=new Set(costFacts.filter(fact=>fact.source_type==='ledger'&&fact.cost_scope==='company_fee')
   .map(fact=>fact.source_id));
  const included=new Set(costRows.filter(row=>['expense','project_expense'].includes(row.type)||
    (row.type==='payment'&&!row.payee_employee_id)).filter(row=>!companyCosts.has(row.id)).map(row=>row.id));
  // Work invoices are costs. Work plans, invoice settlements and company
  // payouts do not add a second expense to the accrued company fee.
  let base=0n;
  for(const invoice of invoices)base+=BigInt(invoice.net_amount_kopeks);
  for(const cost of otherCosts)if(included.has(cost.id))base+=BigInt(cost.net_amount_kopeks);
  return Number((base*BigInt(rateBps)+5000n)/10000n);
 }
 function toSnapshot(source,finance,validate,now=Date.now(),includeInvoiceEntryDates=false){
  if(!source||source.source_version!==2||source.complete!==true||!source.project||!UUID.test(source.project.id)||!UUID.test(source.scope_ref))throw new Denied(503);
  const pid=source.project.id,scope=source.scope_ref,generated=iso(source.generated_at),asOf=day(generated);
  const expiry=expiryTime(source.access_expires_at);
  if(Number.isNaN(expiry))throw new Denied(503);
  if(Math.abs(Date.parse(generated)-now)>120000||(expiry!==null&&expiry<=now))throw new Denied();
  const names=['ledger','invoices','costFacts','costCredits','allocations','directPayments','stages','work_items','documents'];
  for(const n of names)scopeRows(source[n],pid);
  const invoiceMap=new Map(source.invoices.map(r=>[r.id,r]));
  const calculationInvoices=source.invoices.map(raw=>raw.invoice_date==null&&raw.created_on!=null
   ? {...raw,invoice_date:raw.created_on} : raw);
  const calculationFacts=source.costFacts.map(fact=>{
   if(fact.source_type!=='invoice'||fact.entry_date!=null)return fact;
   const raw=invoiceMap.get(fact.source_id);
   return raw&&raw.invoice_date==null&&raw.created_on!=null ? {...fact,entry_date:raw.created_on} : fact;
  });
  const options={projectId:pid,asOf,contract:source.contract,ledger:source.ledger,invoices:calculationInvoices,costFacts:calculationFacts,costCredits:source.costCredits,allocations:source.allocations,directPayments:source.directPayments,costFactsComplete:source.costFactsComplete===true};
  const calc=finance.evaluate(options),m=calc.minor;
  if(!calc.cash_ok||!calc.invoices_ok||m.received_by_company===null||m.direct_client_paid===null||m.company_fee_allocated===null||m.client_refunds===null)throw new Denied(503);
  const terms=calc.contract_ok&&calc.contract.version===2,costs=calc.costs_ok===true;
  const classOk=calc.classification_ok&&calc.allocation_ok&&m.client_resources_with_advances!==null&&m.client_accountable_advances_issued===0&&source.cashHistoryComplete===true;
  const actual=r=>!r.deleted_at&&r.entry_date<=asOf;
  const ledger=source.ledger.filter(actual);
  const facts=new Map(source.costFacts.filter(r=>r.source_type==='ledger'&&r.cost_scope==='project').map(r=>[r.source_id,r]));
  const credits=new Map();for(const c of source.costCredits)credits.set(c.cost_fact_id,(credits.get(c.cost_fact_id)||0)+finance.toMinor(c.amount));
  const excluded=new Set(source.invoices.filter(r=>r.cost_scope==='company_fee').map(r=>r.id));
  const documentsByInvoice=new Map();
  for(const file of source.documents){
   const files=documentsByInvoice.get(file.invoice_id)||[];
   files.push({id:file.id,scope_ref:scope,invoice_id:file.invoice_id,name:file.name,media_type:file.media_type,size_bytes:file.size_bytes});
   documentsByInvoice.set(file.invoice_id,files);
  }
  const paidByInvoice=new Map();
  for(const row of ledger){
   const invoiceId=linked(row);
   if(!invoiceId||!invoiceMap.has(invoiceId)||row.purpose==='cash_handover'||row.funding_source==='company_fee'||incoming(row)||['role_payout','bonus','client_refund'].includes(row.type))continue;
   if(row.funding_source!=='client'&&(row.payee_employee_id||['fee_payment','salary_payment','withdrawal'].includes(row.type)))continue;
   paidByInvoice.set(invoiceId,(paidByInvoice.get(invoiceId)??0)+finance.toMinor(row.amount));
  }
  const invoices=calc.invoices.filter(r=>!excluded.has(r.id)).map(r=>{
   const raw=invoiceMap.get(r.id),paid=paidByInvoice.get(r.id)??0;
   const invoice={id:r.id,scope_ref:scope,number:raw.number||'',date:raw.invoice_date??raw.created_on,kind:raw.item_type||'Прочее',title:raw.public_title||'Накладная по объекту',amount_kopeks:r.minor.amount,credit_kopeks:r.minor.credit,net_amount_kopeks:r.minor.net_amount,company_paid_kopeks:paid,direct_paid_kopeks:r.minor.direct_paid,overpaid_kopeks:Math.max(0,paid+r.minor.direct_paid-r.minor.net_amount),documents:documentsByInvoice.get(r.id)||[]};
   // Earlier portal bundles require exactly the original invoice keys.
   if(includeInvoiceEntryDates&&Object.hasOwn(raw,'created_on'))invoice.created_on=raw.created_on;
   if(includeInvoiceEntryDates&&raw.invoice_date==null)invoice.document_date_missing=true;
   return invoice;
  });
  const otherRows=ledger.filter(r=>!incoming(r)&&!linked(r)&&!['role_payout','bonus','client_refund'].includes(r.type)&&r.purpose!=='client_refund'&&r.purpose!=='cash_handover'&&r.purpose!=='company_fee_expense'&&r.funding_source!=='company_fee'&&!isImported(r)&&(r.funding_source==='client'||(!r.payee_employee_id&&!['fee_payment','salary_payment','withdrawal'].includes(r.type))));
  const other=otherRows.map(r=>{
   const amount=finance.toMinor(r.amount),f=facts.get(r.id),credit=f?(credits.get(f.id)||0):0;
   return {id:r.id,scope_ref:scope,title:'Затраты по объекту',date:r.entry_date,amount_kopeks:amount,credit_kopeks:credit,net_amount_kopeks:amount-credit};
  });
  const receipts=ledger.filter(incoming).map(r=>({id:r.id,scope_ref:scope,title:'Пополнение на объект',date:r.entry_date,amount_kopeks:finance.toMinor(r.amount)}));
  const refunds=ledger.filter(r=>r.type==='client_refund'||r.purpose==='client_refund').map(r=>({id:r.id,scope_ref:scope,title:'Возврат средств',date:r.entry_date,amount_kopeks:finance.toMinor(r.amount)}));
  const stages=source.stages.map(r=>{
   // Older clients stamped a stage using the phone's clock. A missing or
   // future stamp is unverified and must not hide the rest of the portal.
   const stamp=r.done?expiryTime(r.done_at):null;
   const verified=Number.isFinite(stamp)&&stamp<=Date.parse(generated);
   return {id:r.id,scope_ref:scope,name:r.name,status:verified?'completed':r.done?'reported':'planned',
    due_date:r.due_date,completed_at:verified?new Date(stamp).toISOString():null};
  });
  const work=source.work_items.map(r=>({id:r.id,scope_ref:scope,stage_id:r.stage_id,name:r.name,zone:r.zone||'',quantity:r.quantity,unit:r.unit,unit_price_kopeks:finance.toMinor(r.unit_price),amount_kopeks:quantityAmount(r.quantity,finance.toMinor(r.unit_price)),status:r.status,planned_date:r.planned_date,completed_at:r.completed_at?iso(r.completed_at):null,inspected_at:r.inspected_at?iso(r.inspected_at):null,accepted_at:r.accepted_at?iso(r.accepted_at):null}));
  const s={schema_version:2,scope:'construction_client_readonly',complete:true,generated_at:generated,access_expires_at:expiry===null?null:new Date(expiry).toISOString(),project:{reference:scope,name:source.project.name,address:source.project.address||'',status:source.project.status},pricing:{terms_confirmed:!!terms,fee_basis:'actual_cost_markup',fee_rate_bps:finance.toMinor(source.project.company_markup_percent),fee_mode:'on_top',cost_facts_complete:costs,confirmed_cost_base_kopeks:costs?m.confirmed_project_costs:null,fee_total_kopeks:terms&&costs?m.company_fee_total:null,chargeable_cost_total_kopeks:terms&&costs?m.chargeable_cost_total:null},cash:{classification_ok:!!classOk,received_kopeks:m.received_by_company,direct_paid_kopeks:m.direct_client_paid,company_spent_kopeks:classOk?m.confirmed_client_cash_costs:null,fee_allocated_kopeks:m.company_fee_allocated,refunded_kopeks:m.client_refunds,held_kopeks:classOk?m.client_resources_with_advances:null,accountable_outstanding_kopeks:classOk?0:null},stages,work_items:work,invoices,other_costs:other,receipts,refunds,row_counts:{stages:stages.length,work_items:work.length,invoices:invoices.length,documents:invoices.reduce((n,r)=>n+r.documents.length,0),other_costs:other.length,receipts:receipts.length,refunds:refunds.length}};
  try{
   if(Object.hasOwn(source,'accounting')){
    // Adding a document invalidates the cash reconciliation fingerprint.
    // Accrue against the current published documents at the confirmed rate.
    const documentFee=terms&&source.accounting?.fee_agreed===null
     ? documentMarkup(invoices,other,otherRows,source.costFacts,finance.toMinor(calc.contract.company_fee_rate)) : null;
    s.accounting=projectAccounting(source.accounting,finance,documentFee);
   }
   validate(s,now);
  }catch(e){throw new Denied(503);}return s;
 }
 function quantityAmount(q,unit){const [whole,fraction='']=q.split('.'),d=10n**BigInt(fraction.length);return Number((BigInt(whole+fraction)*BigInt(unit)+d/2n)/d);}
 function signature(b,t){const p=v=>v.every((x,i)=>b[i]===x);if(t==='application/pdf')return p([37,80,68,70,45]);if(t==='image/jpeg')return p([255,216,255]);if(t==='image/png')return p([137,80,78,71,13,10,26,10]);return t==='image/webp'&&p([82,73,70,70])&&b[8]===87&&b[9]===69&&b[10]===66&&b[11]===80;}
 async function bounded(response,max){const declared=response.headers.get('content-length');if(declared&&(!/^\d+$/.test(declared)||Number(declared)>max))throw new Denied(503);const reader=response.body?.getReader();if(!reader){const b=new Uint8Array(await response.arrayBuffer());if(b.length>max)throw new Denied(503);return b;}const parts=[];let size=0;try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>max){await reader.cancel();throw new Denied(503);}parts.push(r.value);}}finally{reader.releaseLock();}const bytes=new Uint8Array(size);let off=0;for(const b of parts){bytes.set(b,off);off+=b.length;}return bytes;}
 const hex=buffer=>Array.from(new Uint8Array(buffer),byte=>byte.toString(16).padStart(2,'0')).join('');
 function connectingAddress(headers){
  // Supabase's hosted Cloudflare ingress supplies this field. Do not trust a forwarded IP list.
  const address=headers.get('cf-connecting-ip')||'',ipv6=address.includes(':');
  if(!/^[a-f0-9:.]{1,45}$/i.test(address)||(!ipv6&&!/^\d{1,3}(\.\d{1,3}){3}$/.test(address)))return 'unavailable';
  try{return new URL('http://'+(ipv6?'['+address+']':address)).hostname;}catch(_){return 'unavailable';}
 }
 function createHandler({supabaseUrl,serviceKey,fetcher=fetch,cryptoApi=globalThis.crypto,finance,validate,onMessageSaved,allowedOrigins=['https://edmama121212-tech.github.io']}){
  const base=new URL(supabaseUrl);if(base.protocol!=='https:'||base.pathname!=='/'||!serviceKey)throw Error('Invalid server configuration');
  const origins=new Set(allowedOrigins),encoder=new TextEncoder();
  let loginHmacKey;
  return async function handler(req){
   const origin=req.headers.get('origin'),allowed=origins.has(origin),headers={'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','Vary':'Origin','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
   if(allowed){headers['Access-Control-Allow-Origin']=origin;headers['Access-Control-Allow-Methods']='POST, OPTIONS';headers['Access-Control-Allow-Headers']='authorization, content-type, x-owner-preview-session';}
   const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
   try{
    if(!allowed)throw new Denied();
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')throw new Denied(405);
    const url=new URL(req.url),endpoint=url.pathname.split('/').filter(Boolean).pop();
    const fields=INPUT_FIELDS.get(endpoint);if(!fields||url.search||url.hash)throw new Denied(404);
    const auth=req.headers.get('authorization');
    if(req.headers.has('x-session-token')||(endpoint==='login'?auth!==null:!/^Bearer [a-f0-9]{64}$/.test(auth||'')))throw new Denied();
    const ownerSession=req.headers.get('x-owner-preview-session');
    if(ownerSession!==null&&((endpoint!=='snapshot'&&endpoint!=='document')||!OWNER_SESSION.test(ownerSession)))throw new Denied();
    if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))throw new Denied(400);
    const bodyBytes=await bounded(req,endpoint==='message'?9216:1024);let body;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bodyBytes));}catch(e){throw new Denied(400);}
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==fields.length||!fields.every(field=>Object.hasOwn(body,field)))throw new Denied(400);
    if(endpoint==='document'&&!isUuid(body.document_id))throw new Denied(400);
    if(endpoint==='message'&&(!isUuid(body.message_id)||(body.invoice_id!==null&&!isUuid(body.invoice_id))||!messageText(body.body)))throw new Denied(400);
    const rpc=async(name,params,sessionProof=null)=>{
     const rpcHeaders={apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json'};
     if(sessionProof!==null)rpcHeaders['x-session-token']=sessionProof;
     const response=await fetcher(new URL('rest/v1/rpc/'+name,base),{method:'POST',headers:rpcHeaders,body:JSON.stringify(params),redirect:'error',signal:AbortSignal.timeout(12000)});
     if(!response.ok)throw new Denied([401,403,404,409,429].includes(response.status)?response.status:503);
     const bytes=await bounded(response,MAX_JSON);try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch(e){throw new Denied(503);}
    };
    if(endpoint==='login'){
     const login=typeof body.login==='string'?body.login.trim():'',password=body.password;
     if(!/^[a-z0-9._-]{3,48}$/i.test(login)||typeof password!=='string'||[...password].length<8||encoder.encode(password).length>72||password.includes('\u0000'))throw new Denied();
     loginHmacKey??=cryptoApi.subtle.importKey('raw',encoder.encode(serviceKey),{name:'HMAC',hash:'SHA-256'},false,['sign']);
     const address=encoder.encode('construction-client-login/ip:'+connectingAddress(req.headers));
     const attemptKey=hex(await cryptoApi.subtle.sign('HMAC',await loginHmacKey,address));
     const result=await rpc('construction_client_login',{p_login:login,p_password:password,p_attempt_key:attemptKey});
     if(result?.error==='rate_limited')throw new Denied(429);
     if(result?.error==='access_denied')throw new Denied();
     if(typeof result?.access!=='string'||!TOKEN.test(result.access)||!grantIsCurrent(result.expires_at)||!isUuid(result.scope_ref))throw new Denied(503);
     return reply(200,{access:result.access,expires_at:result.expires_at===null?null:iso(result.expires_at),scope_ref:result.scope_ref});
    }
    const digest=hex(await cryptoApi.subtle.digest('SHA-256',encoder.encode(auth.slice(7))));
    if(endpoint==='logout'){
     const revoked=await rpc('construction_client_logout',{p_token_digest:digest});
     if(typeof revoked!=='boolean')throw new Denied(503);
     return reply(200,{ok:true});
    }
    const params={p_token_digest:digest,p_origin:origin};
    if(endpoint==='snapshot'){
     headers.Vary='Origin, Accept';
     const raw=await rpc('construction_client_sources',params,ownerSession);
     return reply(200,toSnapshot(raw,finance,validate,Date.now(),req.headers.get('accept')===INVOICE_ENTRY_DATE_ACCEPT));
    }
    if(endpoint==='discussion'){
     const rows=await rpc('construction_client_messages',params);
     if(!Array.isArray(rows)||rows.length>1000)throw new Denied(503);
     return reply(200,rows.map(discussionRow));
    }
    if(endpoint==='message'){
     const result=await rpc('construction_client_post_message',{
      ...params,p_message_id:body.message_id,p_body:body.body.trim(),p_invoice_id:body.invoice_id
     });
     const row=discussionRow(result);
     if(row.id!==body.message_id.toLowerCase()||row.invoice_id!==(body.invoice_id?.toLowerCase()??null)||row.role!=='customer')throw new Denied(503);
     // A committed question must still return success if the push worker is busy.
     try{onMessageSaved?.(row.id);}catch(_){}
     return reply(200,row);
    }
    const doc=await rpc('construction_client_document',{...params,p_document_id:body.document_id},ownerSession);
    if(!doc||!UUID.test(doc.id)||doc.id!==body.document_id||!TYPES.has(doc.media_type)||!Number.isSafeInteger(doc.size_bytes)||doc.size_bytes<1||doc.size_bytes>MAX_FILE||typeof doc.bucket_id!=='string'||!/^[-a-z0-9]+$/.test(doc.bucket_id)||typeof doc.object_path!=='string'||doc.object_path.split('/').some(p=>!p||p==='.'||p==='..')||typeof doc.object_version!=='string'||!doc.object_version||typeof doc.name!=='string'||/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(doc.name)||!grantIsCurrent(doc.access_expires_at))throw new Denied(503);
    const path='storage/v1/object/authenticated/'+encodeURIComponent(doc.bucket_id)+'/'+doc.object_path.split('/').map(encodeURIComponent).join('/');
    const stored=await fetcher(new URL(path,base),{method:'GET',headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey},redirect:'error',signal:AbortSignal.timeout(15000)});
    if(!stored.ok||(stored.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!==doc.media_type)throw new Denied(503);
    const bytes=await bounded(stored,doc.size_bytes);if(bytes.length!==doc.size_bytes||!signature(bytes,doc.media_type))throw new Denied(503);
    const current=await rpc('construction_client_document',{...params,p_document_id:body.document_id},ownerSession);if(!current||current.id!==doc.id||current.bucket_id!==doc.bucket_id||current.object_path!==doc.object_path||current.object_version!==doc.object_version||current.size_bytes!==doc.size_bytes||current.media_type!==doc.media_type||!grantIsCurrent(current.access_expires_at))throw new Denied();
    return new Response(bytes,{status:200,headers:{...headers,'Content-Type':doc.media_type,'Content-Length':String(bytes.length),'Content-Disposition':"attachment; filename=\"document\"; filename*=UTF-8''"+encodeURIComponent(doc.name)}});
   }catch(error){const status=error instanceof Denied?error.status:503;return reply(status,{error:status===429?'rate_limited':status>=500?'unavailable':'access_denied'});}
  };
 }
 return Object.freeze({createHandler,toSnapshot});
});
