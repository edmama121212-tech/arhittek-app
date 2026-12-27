(()=>{
// Model the download-only browser unless a test explicitly enables native file sharing.
if (typeof navigator !== 'undefined') {
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
}
window.__writes=[];window.__reads=[];window.__subscriptions=[];window.__fail=null;window.__rowLimit=Infinity;
window.__db={projects:[],employees:[{id:'admin',name:'Мансур',role:'Директор',is_admin:true,active:true,is_salaried:true,fixed_salary:50000,created_at:'2026-01-01T00:00:00Z'},{id:'designer',name:'Амина',role:'Ведущий дизайнер',active:true,is_salaried:true,fixed_salary:50000,created_at:'2026-01-01T00:00:00Z'},{id:'visual',name:'Ислам',role:'Визуализатор',active:true},{id:'architect',name:'Адам',role:'Архитектор',active:true}],categories:[{id:'design',name:'Дизайн интерьера',department_id:'d',fee_percent:0,fee_base:'m2'},{id:'arch',name:'Архитектурное решение',department_id:'d',fee_percent:40,fee_base:'profit'},{id:'land',name:'Ландшафтный дизайн',department_id:'d',fee_percent:40,fee_base:'profit'},{id:'build',name:'Строительство',department_id:'b',fee_percent:10}],statuses:[{id:'active',name:'В процессе'},{id:'done',name:'Завершён'},{id:'frozen',name:'Заморожен'},{id:'new',name:'Запись'}],departments:[{id:'d',name:'Проектный отдел'},{id:'b',name:'Строительный отдел'}],company_info:[{id:'company',name:'ARHITTEK',company_name:'ARHITTEK'}]};
// Real reference lists have an explicit order; id is only the pagination tie breaker.
for(const table of ['categories','statuses','departments'])__db[table].forEach((row,index)=>row.sort_order=index);
const clone=x=>JSON.parse(JSON.stringify(x));
const payrollRoster=new Map();let salaryVersion=0;
const moscowDay=value=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
function captureMockSalary(row,deleted=false){
 const old=payrollRoster.get(row.id),now=new Date().toISOString();
 const fields={is_salaried:!!row.is_salaried,fixed_salary:Math.max(0,Number(row.fixed_salary)||0),active:row.active!==false,deleted:deleted||!!row.deleted_at};
 const current={id:row.id,name:row.name,role:row.role||'',created_at:row.created_at||'2026-01-01T00:00:00Z',active:fields.active,is_salaried:fields.is_salaried,fixed_salary:fields.fixed_salary,deleted_at:fields.deleted?(row.deleted_at||now):null,versions:old?.versions||[]};
 const previous=current.versions.at(-1);
 if(!previous||Object.keys(fields).some(k=>previous[k]!==fields[k])){
  const changed_at=previous?now:current.created_at;
  current.versions.push({id:String(++salaryVersion),effective_from:moscowDay(changed_at),changed_at,...fields,source:previous?'server':'legacy_baseline',uncertain:!previous});
 }
 payrollRoster.set(row.id,current);
}

function query(table){
 if(table==='workspace_projects'||table==='owner_project_amounts')table='projects';
 let op='select',val,filters=[],single=false,limit=Infinity,offset=0,orders=[],countRequested=false;
const q={select(columns,options){countRequested=options?.count==='exact';return q},insert(v){op='insert';val=clone(v);return q},upsert(v){return q.insert(v)},update(v){op='update';val=clone(v);return q},delete(){op='delete';return q},eq(k,v){filters.push(r=>r[k]===v);return q},is(k,v){filters.push(r=>v===null?r[k]==null:r[k]===v);return q},not(k){filters.push(r=>r[k]!=null);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},order(k,options){orders.push([k,options?.ascending!==false]);return q},limit(n){limit=n;return q},range(from,to){offset=from;limit=to-from+1;return q},single(){single=true;return q},maybeSingle(){single=true;return q},then(resolve,reject){return Promise.resolve().then(()=>{if(op==='select')__reads.push({table,offset,limit,countRequested});if(__fail?.table===table&&(!__fail.op||__fail.op===op)&&(__fail.offset===undefined||__fail.offset===offset))return {data:null,error:__fail.error||{message:'Simulated database failure'}};const rows=__db[table]||=[];
if(table==='tz_forms')rows.forEach(r=>{r.revision??=0;});
let matches=rows.filter(r=>filters.every(f=>f(r)));if(op!=='select')__writes.push({table,op,val});if(op==='insert'){matches=(Array.isArray(val)?val:[val]).map(v=>({id:crypto.randomUUID(),created_at:new Date().toISOString(),...v}));rows.push(...matches)}if(op==='update')matches.forEach(r=>{if(table==='employees'&&!payrollRoster.has(r.id))captureMockSalary(r);Object.assign(r,val);if(table==='tz_forms')r.revision++;
if(table==='employees')captureMockSalary(r)});if(op==='delete'){if(table==='employees')matches.forEach(r=>captureMockSalary(r,true));__db[table]=rows.filter(r=>!matches.includes(r));}if(orders.length)matches.sort((a,b)=>{for(const [k,asc] of orders){if(a[k]===b[k])continue;return (a[k]>b[k]?1:-1)*(asc?1:-1)}return 0});const count=matches.length;matches=matches.slice(offset,offset+Math.min(limit,op==='select'?__rowLimit:Infinity));return {data:clone(single?matches[0]||null:matches),error:null,count:countRequested?count:null}}).then(resolve,reject)}};return q;}
const client={from:query,rpc:async(n,a={})=>{
 if(n==='get_org_assignments'||n==='save_org_assignment'){
  if(window.session?.employeeId!=='admin'||!window.session?.token)return {data:null,error:{code:'42501',message:'Owner session required'}};
  if(__fail?.rpc===n)return {data:null,error:{message:'Organization unavailable'}};
  const keys='ceo commercial-director marketing-lead smm ads seo content leads sales-lead sales-1 sales-2 client-care crm operations-director architecture-lead architect-1 architect-2 architect-3 structural mep bim exterior-visual catalog interior-lead interior-1 interior-2 interior-visual interior-drafts interior-procurement author-supervision construction-lead construction-pm foreman-1 foreman-2 estimator supply crew-lead finance-director accountant financial-analyst management-accounting hr office lawyer records it-lead developer automation sysadmin it-support quality-lead architecture-review interior-review site-supervision complaints'.split(' ');
  const existing=JSON.parse(localStorage.getItem('mock_org_assignments')||'{}');
  const assignments=Object.fromEntries(keys.map(key=>[key,existing[key]??null]));
  if(n==='get_org_assignments')return {data:{assignments},error:null};
  if(!keys.includes(a.p_slot)||a.p_employee_id!=null&&!__db.employees.some(e=>e.id===a.p_employee_id&&e.active!==false&&!e.deleted_at))
   return {data:null,error:{code:'22023',message:'Invalid assignment'}};
  if(assignments[a.p_slot]!==a.p_expected_employee_id)return {data:{assignments,saved:false,conflict:true},error:null};
  assignments[a.p_slot]=a.p_employee_id??null;
  localStorage.setItem('mock_org_assignments',JSON.stringify(assignments));
  return {data:{assignments,saved:true,conflict:false},error:null};
 }
 if(n==='get_studio_preferences'||n==='save_studio_preference'||n==='get_catalog_display_preferences'){
  if(__fail?.rpc===n)return {data:null,error:{message:'Settings unavailable'}};
  let shared=JSON.parse(localStorage.getItem('mock_studio_preferences')||'{"revision":0,"prefs":{}}');
  if(n==='get_catalog_display_preferences')return {data:clone(shared.prefs),error:null};
  if(n==='save_studio_preference'){
    if(window.session?.employeeId!=='admin')return {data:null,error:{code:'42501'}};
    shared.prefs[a.p_key]=a.p_value;shared.revision++;
    localStorage.setItem('mock_studio_preferences',JSON.stringify(shared));
  }
  return {data:clone(shared),error:null};
 }
 if(n==='get_public_catalog'){
   const link=(__db.share_links||[]).find(row=>row.token===a.p_token&&!row.deleted_at&&(!row.expires_at||new Date(row.expires_at).getTime()>Date.now()));
   if(!link)return {data:null,error:null};
   let cards=(__db.project_cards||[]).filter(row=>!row.deleted_at&&(link.project_id==null||row.id===link.project_id));
   if(link.floors_filter==='1'||link.floors_filter==='2')cards=cards.filter(row=>String(row.floors)===link.floors_filter);
   if(link.floors_filter==='3')cards=cards.filter(row=>Number(row.floors)>=3);
   cards=cards.map(({pdf_import_meta,...row})=>row);
   return {data:{link:{id:link.id,project_id:link.project_id??null,floors_filter:link.floors_filter||'all',expires_at:link.expires_at||null},cards:clone(cards)},error:null};
 }
 if(n==='get_next_project_numbers'){
  if(__fail?.rpc===n)return {data:null,error:{message:'Number service offline'}};
  const year=Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Europe/Moscow'}).format(new Date()));
  return {data:__db.categories.map(c=>{const name=c.name.toLowerCase(),series=name.includes('ландшафт')?'landscape':name.includes('интерьер')?'interior':name.includes('архитект')?'architecture':null;if(!series)return null;const nums=__db.projects.filter(p=>p.category_id===c.id).map(p=>Number((p.name.match(/(?:№|проект\s+)([0-9]+)/i)?.[1]||'0').slice(0,-2))||0),sequence=Math.max(0,...nums)+1;return {category_id:c.id,series,year,sequence,prefix:'Проект '+(series==='interior'?'ДИ ':series==='landscape'?'ЛД ':'')+'№'+sequence+String(year).slice(-2)};}).filter(Boolean),error:null};
 }

 if(n==='get_employee_salary_history'){
  (window.__rpcCalls||=[]).push({rpc:n,args:clone(a)});
  if(__fail?.rpc===n)return {data:null,error:{code:__fail.code||'PGRST202',message:'Salary history unavailable'}};
  if(window.session?.employeeId!=='admin'||!window.session?.token)return {data:null,error:{code:'42501',message:'Owner session required'}};
  if(window.__salaryHistory!==undefined)return {data:clone(window.__salaryHistory),error:null};
  (__db.employees||[]).forEach(e=>captureMockSalary(e));
  return {data:clone({version:1,history_policy:'effective-salary-v1',employees:[...payrollRoster.values()]}),error:null};
 }
 // The transactional implementation is exercised against PGlite separately.
 if(n==='save_project_payment'){
  const id=a.p_operation,row=a.p_payload;
  const previous=(__db.ledger_entries||=[]).find(e=>e.id===id);
  if(previous)return {data:{id,project_id:previous.project_id,state:previous.deleted_at?'reversed':'posted',repeated:true},error:null};
  if(!row)return {data:{id,state:'unknown'},error:null};
  const p=__db.projects.find(p=>p.id===row.project_id&&!p.deleted_at);
  if(!p||__fail?.rpc===n||__fail?.table==='projects'&&__fail.op==='update'||__fail?.table==='ledger_entries'&&__fail.op==='insert')
   return {data:null,error:{code:'23514',message:'Simulated project payment failure'}};
  const entry={id,received_by:window.session.employeeId,created_at:new Date().toISOString(),...clone(row)};
  const previous_updated_at=p.updated_at, cents=v=>Math.round((Number(v)||0)*100);
  if(PROJECT_RECEIPT_TYPES.includes(row.type)){
   p.advance=(cents(p.advance)+cents(row.amount))/100;
   p.balance=Math.max(0,cents(p.price)-cents(p.advance))/100;
  }
  if(row.type==='fee_payment'&&!row.payroll_advance){
   const field=projectFeePaidField(p,row);
   if(field)p[field]=(cents(p[field])+cents(row.amount))/100;
  }
  if(isConstructionProject(p)){
   const site=getConstructionFinancials(p,[...__db.ledger_entries,entry]);
   p.balance=site.balance;
   if(PROJECT_RECEIPT_TYPES.includes(row.type)&&!state.financialJournal?.active)p.advance=site.received;
  }
  p.updated_at=entry.created_at;
  __db.ledger_entries.push(entry);
  __writes.push({table:'ledger_entries',op:'insert',val:clone(entry)});
  return {data:{id,project_id:p.id,state:'posted',repeated:false,previous_updated_at,updated_at:p.updated_at},error:null};
 }
 if(n==='get_financial_journal'){if(__fail?.rpc===n)return {data:null,error:{message:'Journal unavailable'}};return {data:window.__journal||{version:1,active:false,revision:0,balances:{},operations:[],fingerprint:'fixture'},error:null};}
 // Compatibility fixture: transactional invoice RPC has its own server tests.
 if(n==='save_invoice_payment')return {data:null,error:{code:'PGRST202',message:'Invoice RPC unavailable in compatibility fixture'}};
 if(n==='get_construction_client_settings'){
  (window.__rpcCalls||=[]).push({rpc:n,args:clone(a)});
  return {data:null,error:{code:'PGRST202',message:'Client access RPC unavailable in compatibility fixture'}};
 }
 if(n==='get_employee_access'){
  (window.__rpcCalls||=[]).push({rpc:n,args:clone(a)});
  if(__fail?.rpc===n)return {data:null,error:{code:'42501',message:'Access unavailable'}};
  const e=(__db.employees||[]).find(x=>x.id===window.session?.employeeId&&x.active!==false&&!x.deleted_at);
  if(!e||!window.session?.token)return {data:[],error:null};
  const owner=e.id==='admin';
  return {data:[{employee_id:e.id,name:e.name,role:e.role,is_owner:owner,can_documents:owner||['ведущий архитектор','ведущий дизайнер'].includes(String(e.role||'').trim().toLowerCase()),access_policy:'owner-only-v1'}],error:null};
 }
 if(n==='get_employee_login_options'||n==='get_employee_profiles'){
  (window.__rpcCalls||=[]).push({rpc:n,args:clone(a)});
  if(__fail?.rpc===n||(__fail?.table==='employees'&&(!__fail.op||__fail.op==='select')))return {data:null,error:{message:'Simulated employee read failure'}};
  const rows=__db.employees||[];
  if(n==='get_employee_login_options')return {data:clone(rows.filter(e=>e.active!==false&&!e.deleted_at).map(e=>({id:e.id,name:e.name,active:e.active}))),error:null};
  const employee=rows.find(e=>e.id===window.session?.employeeId&&e.active!==false&&!e.deleted_at);
  if(!window.session?.token||!employee)return {data:null,error:{code:'42501',message:'Session required'}};
  const keys=['id','name','role','is_admin','active','can_edit_cards','can_edit_projects','can_see_projects','can_see_construction','is_salaried','fixed_salary','deleted_at','created_at'];
  return {data:clone(rows.filter(e=>employee.is_admin||!e.deleted_at).map(e=>{
   const safe={};for(const key of keys)if(Object.hasOwn(e,key))safe[key]=e[key];
   safe.project_rights=(employee.id==='admin'||e.id===employee.id)?clone(e.project_rights||[]):[];
   safe.can_edit_projects=(employee.id==='admin'||e.id===employee.id)&&e.can_edit_projects===true;
   safe.fixed_salary=employee.is_admin||e.id===employee.id?(e.fixed_salary??null):null;
   return safe;
  })),error:null};
 }
 if(n==='construction_estimate_stages'){
  const rows=__db.construction_estimates?.find(r=>r.project_id===a.p_project_id)?.document.rows||[];
  return {data:rows.map(({id,name,group})=>({id,name,group})),error:null};
 }
 __writes.push({rpc:n,args:clone(a)});if(n==='get_tz_form_by_token')return {data:clone(window.__tz||null),error:null};
 if(n==='submit_tz_form'){
   const {_expected_revision,...answers}=a.p_answers;
   if(!window.__tz || _expected_revision!==(window.__tz.revision??0))return {data:[],error:null};
   window.__tz={...window.__tz,answers,revision:_expected_revision+1};
   return {data:[clone(window.__tz)],error:null};
 }
 return {data:null,error:null}
},channel(){const c={state:'joined',on(kind,filter){if(filter?.table)__subscriptions.push(filter.table);return c},subscribe(){return c}};return c},removeChannel(){},storage:{from(){return {upload:async()=>({data:{path:'test'},error:null}),getPublicUrl:()=>({data:{publicUrl:'https://example.invalid/test.jpg'}}),remove:async()=>({error:null})}}}};
window.supabase={createClient:()=>client};window.confirm=()=>true;window.alert=()=>{};
localStorage.setItem('arhittek_session',JSON.stringify({employeeId:'admin',name:'Мансур',isAdmin:true,token:'test',createdAt:Date.now()}));sessionStorage.setItem('arhittek_frozen_tried','1');sessionStorage.setItem('arhittek_landscape_tried','1');
})();
