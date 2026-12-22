'use strict';
// In-memory Postgres: no live data or actual session credentials.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const { PGlite }=require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration=fs.readFileSync(path.resolve(__dirname,'../supabase/org-structure.sql'),'utf8');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [boss,one,two,archived,deleted,missing]=[1,2,3,4,5,6].map(uuid);
const slots='ceo commercial-director marketing-lead smm ads seo content leads sales-lead sales-1 sales-2 client-care crm operations-director architecture-lead architect-1 architect-2 architect-3 structural mep bim exterior-visual catalog interior-lead interior-1 interior-2 interior-visual interior-drafts interior-procurement author-supervision construction-lead construction-pm foreman-1 foreman-2 estimator supply crew-lead finance-director accountant financial-analyst management-accounting hr office lawyer records it-lead developer automation sysadmin it-support quality-lead architecture-review interior-review site-supervision complaints'.split(' ');
const initial=Object.fromEntries(slots.map(slot=>[slot,null]));

(async ()=>{
  const db=new PGlite();await db.waitReady;
  let checks=0;
  const eq=(actual,expected,label)=>{assert.deepEqual(actual,expected,label);checks++;};
  try{
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create schema arhittek_security;
      grant usage on schema arhittek_security, public to anon, authenticated;
      alter default privileges in schema arhittek_security grant all on tables to anon, authenticated;
      alter default privileges in schema public grant all on functions to anon, authenticated;
      create table public.employees(id uuid primary key,name text, role text,
        active boolean, deleted_at timestamptz, is_admin boolean);
      create function public.has_admin_session() returns boolean language sql stable
        security definer set search_path=pg_catalog,pg_temp as $session$
        select current_setting('arhittek.test_token',true)='owner-test-token' $session$;
      grant execute on function public.has_admin_session() to anon, authenticated;
    `);
    for(const [id,name,role,active,isAdmin,wasDeleted] of [
      [boss,'Test owner','Role A',true,true,false],
      [one,'Test one','Role B',true,false,false],
      [two,'Test two','Role C',null,false,false],
      [archived,'Test archive','Role D',false,false,false],
      [deleted,'Test deleted','Role E',true,false,true]
    ])await db.query(
      'insert into public.employees values($1,$2,$3,$4,case when $6::boolean then now() else null end,$5)',
      [id,name,role,active,isAdmin,wasDeleted]);
    await db.exec(migration);

    async function as(actor,sql,params=[],role='anon'){
      assert.ok(role==='anon'||role==='authenticated');
      await db.exec('begin; set local role '+role+';');
      try{
        await db.query("select set_config('arhittek.test_token',$1,true)",[actor||'']);
        const out=await db.query(sql,params);await db.exec('commit;');return out.rows;
      }catch(e){await db.exec('rollback;');throw e;}
    }
    const owner='owner-test-token';
    const read=async(actor=owner,role='anon')=>
      (await as(actor,'select public.get_org_assignments() as data',[],role))[0].data;
    const save=async(slot,employee,expected,actor=owner,role='anon')=>
      (await as(actor,'select public.save_org_assignment($1,$2,$3) as data',[slot,employee,expected],role))[0].data;
    const deny=async(fn,label,code='42501')=>{await assert.rejects(fn,e=>e.code===code,label);checks++;};
    const before=(await db.query('select * from public.employees order by id')).rows;
    eq(await read(),{assignments:initial},'all known slots are vacant');
    for(const role of ['anon','authenticated']){
      for(const token of ['', 'staff-test-token','revoked-test-token']){
        await deny(()=>read(token,role),'read denied without owner');
        await deny(()=>save('ceo',boss,null,token,role),'write denied without owner');
        await deny(()=>as(token,'select arhittek_security.read_org_assignments()',[],role),'private read also guarded');
        await deny(()=>as(token,'select arhittek_security.write_org_assignment($1,$2,$3)',['ceo',boss,null],role),'private write also guarded');
      }
      await deny(()=>as(owner,'select * from arhittek_security.org_assignments',[],role),'even owner cannot directly read private table');
      await deny(()=>as(owner,"update arhittek_security.org_assignments set employee_id=null",[],role),'even owner cannot bypass write RPC');
    }
    let r=await save('ceo',boss,null);
    eq(r.saved,true,'initial assignment');
    eq(r.assignments.ceo,boss,'owner assigned');
    r=await save('ceo',boss,null);
    eq([r.saved,r.conflict],[true,false],'same retry after lost response accepted');
    r=await save('ceo',one,null);
    eq([r.saved,r.conflict,r.assignments.ceo],[false,true,boss],'stale conflicting edit cannot overwrite');
    r=await save('architect-1',one,null);
    eq(r.assignments['architect-1'],one,'employee assigned');
    r=await save('smm',two,null,owner,'authenticated');
    eq([r.assignments.smm,r.assignments['architect-1']],[two,one],'different slots preserve both edits');
    r=await save('architect-2',one,null);
    eq(r.assignments['architect-2'],one,'same employee may cover two slots');
    r=await save('architect-1',two,one);
    eq(r.assignments['architect-1'],two,'replace with expected old employee');
    r=await save('architect-1',null,one);
    eq([r.saved,r.conflict,r.assignments['architect-1']],[false,true,two],'stale clearing conflicts');
    r=await save('architect-1',null,two);
    eq([r.saved,r.assignments['architect-1']],[true,null],'unassign slot');
    r=await save('architect-1',null,two);
    eq(r.saved,true,'retry of unassign is harmless');
    for(const id of [archived,deleted,missing])await deny(()=>save('smm',id,two),'invalid employee rejected','22023');
    await deny(()=>save('fake-role',one,null),'unknown slot rejected','22023');
    await deny(()=>save(null,one,null),'null slot rejected','22023');
    eq((await db.query('select * from public.employees order by id')).rows,before,'chart writes never alter employee role or access');
    await db.query('update public.employees set active=false where id=$1',[two]);
    eq((await read()).assignments.smm,null,'archived assignment displays as vacancy');
    r=await save('smm',one,null);
    eq(r.assignments.smm,one,'can replace a vacant archived assignment');
    await db.query('update public.employees set deleted_at=now() where id=$1',[one]);
    eq((await read()).assignments['architect-2'],null,'deleted employee hidden');
    r=await save('architect-2',null,null);
    eq(r.assignments['architect-2'],null,'clear soft-deleted assignment');
    await db.query('update public.employees set deleted_at=null where id=$1',[one]);
    eq((await read()).assignments['architect-2'],null,'explicit clear survives restoration');
    await db.exec(migration);
    eq((await read()).assignments.ceo,boss,'repeat migration does not reset a filled slot');
    const config=(await db.query("select relrowsecurity from pg_class where oid='arhittek_security.org_assignments'::regclass")).rows[0];
    eq(config.relrowsecurity,true,'RLS enabled on private table');
    for(const signature of ['public.get_org_assignments()','public.save_org_assignment(text,uuid,uuid)']){
      const flags=(await db.query('select prosecdef from pg_proc where oid=$1::regprocedure',[signature])).rows[0];
      eq(flags.prosecdef,false,'public endpoint is invoker');
    }
    console.log('Org structure SQL checks passed:',checks);
  }finally{await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
