// PostgreSQL tests for the final owner/rank policy (no live users or secrets).
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const root=path.resolve(__dirname,'..'),U=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
(async()=>{
 const db=new PGlite();await db.waitReady;
 await db.exec(fs.readFileSync(path.join(root,'tests/fixtures/session-security-baseline.sql'),'utf8'));
 const tokens={};
 for(const [n,name,role,admin] of [[1,'Мансур','Генеральный директор',true],[2,'Lead architect','Ведущий архитектор',false],
  [3,'Lead designer','Ведущий дизайнер',false],[4,'Worker','Архитектор',false],[5,'Other administrator','Генеральный директор',true]]){
  await db.query('insert into public.employees(id,name,role,is_admin,active,can_see_projects,can_see_construction,fixed_salary) values($1,$2,$3,$4,true,true,true,50000)',[U(n),name,role,admin]);
  tokens[n]='isolated-owner-policy-token-'+String(n).repeat(40);
  await db.query("insert into public.employee_sessions(employee_id,token,expires_at) values($1,$2,now()+interval '1 day')",[U(n),tokens[n]]);
 }
 await db.query("insert into public.departments(id,name) values($1,'Проектный отдел')",[U(10)]);
 await db.query("insert into public.categories(id,name,department_id) values($1,'Архитектура',$2)",[U(11),U(10)]);
 await db.query("insert into public.statuses(id,name) values($1,'В работе')",[U(12)]);
 for(const n of [2,3,4,5])await db.query('insert into public.projects(id,name,category_id,status_id,employee_id,price) values($1,$2,$3,$4,$5,100000)',[U(20+n),'Assigned '+n,U(11),U(12),U(n)]);
 await db.query("insert into public.company_expenses(id,category,amount,expense_date) values($1,'Fixture',100,current_date)",[U(40)]);
 await db.query("insert into public.company_income(id,category,amount,income_date) values($1,'Fixture',100,current_date)",[U(41)]);
 await db.query("insert into public.ledger_entries(id,project_id,type,amount) values($1,$2,'advance',100)",[U(42),U(24)]);
 await db.query("insert into public.timesheet_payments(employee_id,month,paid) values($1,'2026-10',true)",[U(4)]);
 await db.query("insert into public.kp_forms(id,project_id) values($1,$2),($3,$4),($5,null)",[U(43),U(22),U(44),U(24),U(45)]);
 await db.exec(fs.readFileSync(path.join(root,'supabase/install-owner-access.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(root,'supabase/owner-access.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(root,'supabase/owner-access.sql'),'utf8'));
 let checks=0;
 async function as(n,sql,params=[],extra={}){
  await db.exec('begin;set local role anon;');
  try{await db.query("select set_config('request.headers',$1,true)",[JSON.stringify({...extra,...(n?{'x-session-token':tokens[n]||n}:{})})]);
   return await db.query(sql,params);
  }finally{await db.exec('rollback');}
 }
 async function eq(actual,expected,label){assert.deepEqual(await actual,expected,label);checks++;}
 const rows=async(n,sql,p=[],x={})=>(await as(n,sql,p,x)).rows;
 for(const n of [2,3])await eq((async()=>(await rows(n,"insert into public.projects(name,category_id,status_id,employee_id,fee_percent) values('New lead project',$1,$2,$3,0) returning employee_id",[U(11),U(12),U(n)]))[0].employee_id)(),U(n),'Both leads create self-assigned cards');
 for(const n of [null,'invalid-token-with-more-than-thirty-two-characters',2,3,4,5]){
  for(const table of ['company_expenses','company_income','timesheet_payments','ledger_entries','audit_log'])
   await eq(rows(n,'select * from public.'+table),[],table+' hidden from '+n);
 }
 for(const table of ['company_expenses','company_income','timesheet_payments','ledger_entries'])
  await eq((async()=> (await rows(1,'select * from public.'+table)).length)(),1,'Owner reads '+table);
 for(const n of [2,3,4,5]){
  await eq((async()=>(await rows(n,'select id from public.projects')).map(x=>x.id))(),[U(20+n)],'Own projects '+n);
  await eq((async()=>(await rows(n,'select * from public.get_employee_profiles()')).every(x=>x.fixed_salary===null&&x.is_salaried===null))(),true,'No payroll profile '+n);
  await eq((async()=>(await rows(n,'select * from public.get_employee_access()'))[0].is_owner)(),false,'Not owner '+n);
 }
 for(const n of [1,2,3])await eq((async()=>(await rows(n,'select * from public.get_employee_access()'))[0].can_documents)(),true,'Documents '+n);
 for(const n of [4,5])await eq((async()=>(await rows(n,'select * from public.get_employee_access()'))[0].can_documents)(),false,'No extra tools '+n);
 await eq(rows(4,'select * from public.kp_forms'),[],'Worker cannot read even own proposals');
 await eq((async()=>(await rows(2,'select id from public.kp_forms')).map(x=>x.id))(),[U(43)],'Lead sees assigned proposals');
 await eq((async()=>(await rows(1,'select id from public.kp_forms')).length)(),3,'Owner sees all proposals');
 await eq((async()=>(await rows(2,"insert into public.kp_forms(project_id) values(null) returning created_by"))[0].created_by)(),U(2),'Standalone proposal attributed by server');
 await eq((async()=>(await rows(5,'select public.has_admin_session() allowed',[],{'is_admin':'true','employee_id':U(1)}))[0].allowed)(),false,'Forged headers do not transfer owner');
 await db.query('update public.employees set name=$1,role=$2,is_admin=true where id=$3',['Мансур','Ведущий архитектор',U(5)]);
 await eq((async()=>(await rows(5,'select public.has_admin_session() allowed'))[0].allowed)(),false,'Name and flag do not transfer owner');
 await db.query("update public.employees set name='Owner renamed',role='Сотрудник',is_admin=false,can_see_projects=false,can_see_construction=false where id=$1",[U(1)]);
 await eq((async()=>(await rows(1,'select public.has_admin_session() allowed'))[0].allowed)(),true,'Owner retains full access despite labels and flags');
 await eq((async()=>(await rows(1,'select id from public.projects')).length)(),4,'Owner still sees every project');
 for(const n of [2,3,4,5]){
  let blocked=false;try{await as(n,'select fixed_salary from public.employees');}catch(e){blocked=e.code==='42501';}
  await eq(Promise.resolve(blocked),true,'Raw payroll column denied '+n);
 }
 await db.exec(fs.readFileSync(path.join(root,'supabase/project-numbering.sql'),'utf8'));
 const permissionSQL=fs.readFileSync(path.join(root,'supabase/project-edit-permission.sql'),'utf8');
 await db.exec(permissionSQL);
 await db.exec(permissionSQL);
 const change="update public.projects set notes='Details' where id=$1 returning notes";
 const denied=async (n,sql,params=[U(22)])=>{await assert.rejects(as(n,sql,params),{code:'42501'});checks++;};
 await denied(2,change);
 await eq(rows(2,'update public.employees set can_edit_projects=true where id=$1 returning id',[U(2)]),[],'No self grant');
 await eq(rows(1,'update public.employees set can_edit_projects=true where id=$1 returning id',[U(2)]),[{id:U(2)}],'Owner grants');
 await db.query('update public.employees set can_edit_projects=true where id=$1',[U(2)]);
 for(const n of [1,2,3])await eq(rows(n,'select can_edit_projects from public.get_employee_profiles() where id=$1',[U(2)]),[{can_edit_projects:n!==3}],'Scoped permissions');
 await denied(null,'select * from public.get_employee_profiles()',[]);
 await db.query("insert into public.statuses(id,name) values($1,'Заморожен'),($2,'Завершён')",[U(13),U(14)]);
 await db.query("insert into public.categories(id,name) values($1,'Строительство')",[U(15)]);
 await db.query("insert into public.projects(id,name,category_id,status_id,employee_id) values($1,'New',$2,$3,$4),($5,'Done',$2,$6,$4),($7,'Construction',$8,$3,$4)",[U(26),U(11),U(12),U(2),U(27),U(14),U(28),U(15)]);
 await eq(rows(2,"update public.projects set name='Changed',client_name='Client',phone='123',address='Street',area=120,start_date='2026-01-02',end_date='2026-01-31',notes='Note',status_id=$2 where id=$1 returning name,price,employee_id",[U(22),U(13)]),[{name:'Changed',price:'100000',employee_id:U(2)}],'Edit assigned card only');
 await eq(rows(2,"update public.projects set name=name||' edited' where id=$1 returning project_title",[U(26)]),[{project_title:'New edited'}],'Number preserved');
 for(const field of ["price=1","employee_id=null","deleted_at=now()","category_id=null","advance=1","fee_percent=100","status_id='"+U(14)+"'"])await denied(2,"update public.projects set notes='x',"+field+" where id=$1");
 for(const n of [27,28])await denied(2,change,[U(n)]);
 for(const n of [null,3])await eq(rows(n,change,[U(22)]),[],'Unassigned or unauthenticated');
 await eq(rows(2,change,[U(23)]),[],'Another project');
 await db.query("insert into public.project_members(project_id,employee_id) values($1,$2)",[U(23),U(2)]);
 await eq(rows(2,change,[U(23)]),[{notes:'Details'}],'Additional team member');
 await db.query('update public.employees set can_edit_projects=false where id=$1',[U(2)]);
 await denied(2,change);
 for(const script of ['project-rights','project-rights-lockdown']){
  const sql=fs.readFileSync(path.join(root,'supabase',script+'.sql'),'utf8');
  await db.exec(sql);await db.exec(sql);
 }
 const read="select public.get_project_readout($1,$2) r";
 const action="select public.apply_project_action(id,updated_at,$2,$3::jsonb) r from public.projects where id=$1";
 for(const n of [null,2,3]){
  await denied(n,read,[U(22),true]);await denied(n,read,[U(22),false]);
  await denied(n,'select price from public.projects',[]);
 }
 await eq(rows(2,'select price,fee_percent from public.workspace_projects where id=$1',[U(22)]),[{price:null,fee_percent:null}],'No project amounts');
 await eq(rows(1,'select price from public.workspace_projects where id=$1',[U(22)]),[{price:'100000'}],'Owner amounts');
 await eq(rows(2,"select id from public.owner_project_amounts"),[],'No access to owner comparisons');
 await eq(rows(1,"update public.owner_project_amounts set advance=300 where id=$1 and advance=0 returning id",[U(22)]),[{id:U(22)}],'Owner comparison');
 await eq(rows(1,"update public.employees set project_rights='{pdf}' where id=$1 returning id",[U(2)]),[{id:U(2)}],'Owner controls');
 await eq(rows(2,"update public.employees set project_rights='{money}' where id=$1 returning id",[U(2)]),[],'No self grant');
 const grant=values=>db.query("update public.employees set project_rights=$1::text[] where id=$2",[values,U(2)]);
 await grant(['pdf']);
 await eq(Promise.resolve(Object.hasOwn((await rows(2,read,[U(22),true]))[0].r,'money')),false,'PDF excludes money');
 await denied(2,read,[U(22),false]);
 await grant(['money']);
 await denied(2,read,[U(22),true]);
 await denied(2,action,[U(22),'finish',null]);
 const team={main:U(3),second:U(4),members:[U(2)],previous:[]};
 await denied(2,action,[U(22),'team',team]);
 await grant(['team','pdf','money','finish']);
 await eq(rows(2,'select project_rights from public.get_employee_profiles() where id=$1',[U(2)]),[{project_rights:['team','pdf','money','finish']}],'Saved rights');
 await eq(rows(3,'select project_rights from public.get_employee_profiles() where id=$1',[U(2)]),[{project_rights:[]}],'Hidden grants');
 for(const id of [24,28])await denied(2,read,[U(id),false]);
 await denied(2,action,[U(27),'team',team]);
 await denied(2,"update public.projects set price=0 where id=$1");
 await denied(2,"update public.projects set employee_id=null where id=$1");
 await eq(rows(2,"update public.projects set notes='x' where id=$1 returning id",[U(22)]).catch(e=>e.code),'42501','Actions do not grant editing');
 await db.query("update public.employees set can_edit_projects=true where id=$1",[U(2)]);
 await eq(rows(2,change,[U(22)]),[{notes:'Details'}],'Independent editing after lockdown');
 await eq(rows(2,"insert into public.projects(name,category_id,status_id,employee_id,fee_percent) values('Lead',$1,$2,$3,0) returning employee_id",[U(11),U(12),U(2)]),[{employee_id:U(2)}],'Creation after lockdown');
 await db.query("insert into public.ledger_entries(project_id,type,amount) values($1,'expense',45),($1,'role_payout',99)",[U(22)]);
 await eq(Promise.resolve((await rows(2,read,[U(22),true]))[0].r.money),{price:100000,received:0,remaining:100000,expenses:45},'Summary excludes payroll');
 await eq(Promise.resolve((await rows(2,action,[U(22),'team',team]))[0].r.action),'team','Can assign primary and co-executor');
 await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20270101182500_source_handover.sql'),'utf8'));
 const stageInsert="insert into public.project_stages(id,project_id,name,done,sort_order) values($1,$2,'Передача исходных файлов на основной компьютер',true,10) returning done,done_at";
 await assert.rejects(as(2,action,[U(22),'finish',null]),{code:'23514'});checks++;
 await assert.rejects(as(1,"update public.projects set status_id=$2 where id=$1",[U(22),U(14)]),{code:'23514'});checks++;
 await denied(3,stageInsert,[U(440),U(22)]);
 await db.exec('begin; set local role anon');
 await db.query("select set_config('request.headers',$1,true)",[JSON.stringify({'x-session-token':tokens[2]})]);
 const proof=await db.query(stageInsert,[U(440),U(22)]);assert.ok(proof.rows[0].done_at);checks++;
 await db.exec('commit');
 await assert.rejects(as(2,stageInsert,[U(441),U(22)]),{code:'23505'});checks++;
 await eq(Promise.resolve((await rows(2,action,[U(22),'finish',null]))[0].r.action),'finish','Can complete after handover');
 await assert.rejects(as(2,action,[U(22),'team',{...team,previous:[U(3)]}]),{code:'40001'});
 await assert.rejects(as(2,action,[U(22),'team',{...team,second:U(3)}]),{code:'22023'});
 await denied(2,read,[U(22),true]);
 await eq(Promise.resolve((await rows(2,read,[U(27),true]))[0].r.status),'Завершён','Legacy finished project remains printable');
 await db.exec('begin;set local role anon');
 await db.query("select set_config('request.headers',$1,true)",[JSON.stringify({'x-session-token':tokens[2]})]);
 await db.query(action,[U(22),'finish',null]);
 await db.exec('commit');
 await eq(Promise.resolve((await rows(2,read,[U(22),true]))[0].r.stages.at(-1).done),true,'PDF contains handover');
 await assert.rejects(as(2,'update public.project_stages set done=false where id=$1',[U(440)]),{code:'23514'});checks++;
 await db.query("update public.employees set role='Архитектор' where id=$1",[U(2)]);
 await denied(2,read,[U(22),true]);
 await db.query("update public.employees set role='Ведущий дизайнер' where id=$1",[U(2)]);
 await eq(Promise.resolve((await rows(2,read,[U(22),true]))[0].r.status),'Завершён','Lead designer report');
 await db.query("update public.employees set role='Ведущий архитектор' where id=$1",[U(2)]);
 await grant([]);
 await denied(2,read,[U(22),true]);await denied(2,action,[U(22),'finish',null]);
 await db.query("update public.employee_sessions set expires_at=now()-interval '1 second' where employee_id=$1",[U(2)]);
 await eq(rows(2,'select * from public.get_employee_access()'),[],'Expired session closed');
 await eq(rows(2,'select * from public.workspace_projects'),[],'Expired project access closed');
 await db.query("update public.employees set active=false where id=$1",[U(3)]);
 await eq(rows(3,'select * from public.get_employee_access()'),[],'Inactive session closed');
 await eq(rows(null,'select * from public.get_employee_access()'),[],'Unsigned access closed');
 for(const statement of ["update public.employees set active=false where id=$1","delete from public.employees where id=$1"]){
  let blocked=false;try{await as(1,statement,[U(1)]);}catch(e){blocked=e.code==='42501';}
  await eq(Promise.resolve(blocked),true,'Owner cannot be archived or deleted');
 }
 console.log(checks+' owner/rank PostgreSQL checks passed');await db.close();
})().catch(e=>{console.error(e);process.exit(1)});
