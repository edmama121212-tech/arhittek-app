// In-memory PostgreSQL. All identities, sessions, projects and work items
// in this test are fictitious. No network or production credentials.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration = fs.readFileSync(path.resolve(__dirname,
  '../supabase/migrations/20261217120000_construction_schedules.sql'), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [one, two, design, legacy, missing] = [1, 2, 3, 4, 5].map(uuid);
const [workerA, workerB, owner] = [10, 11, 12].map(uuid);
const [active, complete, building, architecture] = [20, 21, 22, 23].map(uuid);
const session = n => 'schedule-test-only-' + String(n).padStart(36, '0');
const [a, b, boss, expired, disabled, otherDevice] = [1, 2, 3, 4, 5, 6].map(session);
const querySave = 'select public.save_construction_schedule($1::uuid,$2::bigint,$3::jsonb) as revision';
const queryRead = 'select project_id,tasks,revision,updated_at from public.construction_schedules order by project_id';
const job = {id: 1, phase:'Инженерные сети', title:'Разводка труб', zone:'Кухня',
  crew:'Монтажники', start:20804, end:20805, pct:40, time:'09:00', prev:null, note:''};
const next = {...job, id:2, title:'Опрессовка', prev:1, start:20806, end:20806, pct:0};
const fixtures = [job, next];

// Minimal substitutes for the existing staff and construction helpers.
// The actual schedule RLS, functions, grants and constraints are loaded below.
const schema = `
  create role anon nologin;
  create role authenticated nologin;
  create schema arhittek_security;
  grant usage on schema arhittek_security, public to anon, authenticated;
  create table public.statuses(id uuid primary key, name text not null);
  create table public.projects(id uuid primary key, employee_id uuid, category_id uuid,
    status_id uuid references public.statuses, deleted_at timestamptz);
  create table public.invoices(project_id uuid references public.projects);
  create table arhittek_security.test_sessions(
    token text primary key, employee_id uuid, is_admin boolean, active boolean, expires_at timestamptz);
  create function arhittek_security.session_employee()
  returns table(employee_id uuid, is_admin boolean)
  language sql stable security definer set search_path = pg_catalog, pg_temp as $session$
    select s.employee_id,s.is_admin from arhittek_security.test_sessions s
    where s.token = (nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-session-token')
      and s.active and s.expires_at > now()
  $session$;
  create function arhittek_security.category_is_construction(category uuid)
  returns boolean language sql stable as $category$
    select category = '${building}'::uuid
  $category$;
  create function arhittek_security.construction_access(p_project uuid)
  returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $access$
    select exists (
      select 1 from arhittek_security.session_employee() s where s.is_admin
        or exists (select 1 from public.projects p
          where p.id = p_project and p.deleted_at is null and p.employee_id = s.employee_id
            and (arhittek_security.category_is_construction(p.category_id)
              or exists(select 1 from public.invoices i where i.project_id = p.id)))
    )
  $access$;
  grant select on public.projects, public.invoices to anon, authenticated;
  alter table public.projects enable row level security;
  alter table public.invoices enable row level security;
  create policy project_visible on public.projects for select to anon,authenticated
    using (arhittek_security.construction_access(id));
  create policy invoices_select on public.invoices for select to anon,authenticated
    using (arhittek_security.construction_access(project_id));
  -- Simulate permissive defaults on the API schema. The migration must
  -- revoke them, even if the installation initially grants write access.
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
`;

async function run(){
  const db = new PGlite();
  await db.waitReady;
  let checks = 0;
  try {
    await db.exec(schema);
    await db.query("insert into public.statuses values ($1,'В работе'),($2,'Завершён')", [active, complete]);
    for (const [id, person, category] of [[one,workerA,building],[two,workerB,building],
      [design,workerA,architecture],[legacy,workerB,architecture]]) {
      await db.query('insert into public.projects(id,employee_id,category_id,status_id) values($1,$2,$3,$4)',
        [id,person,category,active]);
    }
    await db.query('insert into public.invoices(project_id) values($1)',[legacy]);
    for (const [token, person] of [[a,workerA],[b,workerB],[boss,owner],[expired,workerA],[disabled,workerA],[otherDevice,workerA]]) {
      await db.query('insert into arhittek_security.test_sessions values($1,$2,$3,$4,now()+$5::interval)',
        [token,person,person===owner,token!==disabled,token===expired?'-1 day':'1 day']);
    }
    await db.exec('begin;\n'+migration+'\ncommit;');

    async function as(token, sql, params=[], role='anon') {
      assert.ok(role==='anon'||role==='authenticated');
      await db.exec('begin; set local role '+role+';');
      try {
        await db.query("select set_config('request.headers',$1,true)",
          [JSON.stringify(token ? {'x-session-token':token} : {})]);
        const out = await db.query(sql,params);
        await db.exec('commit;');
        return out.rows;
      } catch (e) {
        await db.exec('rollback;');
        throw e;
      }
    }
    const save = async (token,id,revision,tasks,role) =>
      Number((await as(token,querySave,[id,revision,JSON.stringify(tasks)],role))[0].revision);
    const read = (token, role) => as(token,queryRead,[],role);
    const ids = async (token,role) => (await read(token,role)).map(row=>row.project_id);
    async function rejects(code, fn, label){
      await assert.rejects(fn, e => e.code === code, label+' ('+code+')');
      checks++;
    }
    const equal = (actual,expected,label) => {assert.deepEqual(actual,expected,label);checks++;};
    const denied = (fn,label) => rejects('42501',fn,label);
    const conflict = (fn,label) => rejects('40001',fn,label);
    const invalid = (fn,label) => rejects('22023',fn,label);

    equal((await db.query("select relrowsecurity from pg_class where oid='public.construction_schedules'::regclass")).rows[0].relrowsecurity,
      true,'RLS enabled');
    equal((await db.query("select prosecdef from pg_proc where oid='public.save_construction_schedule(uuid,bigint,jsonb)'::regprocedure")).rows[0].prosecdef,
      false,'public RPC is an invoker');
    for (const role of ['anon','authenticated']) {
      const grants = await db.query(`select privilege_type from information_schema.table_privileges
        where table_schema='public' and table_name='construction_schedules' and grantee=$1
        order by privilege_type`,[role]);
      equal(grants.rows.map(t=>t.privilege_type),['SELECT'],role+' has only SELECT');
      await denied(()=>save(null,one,0,fixtures,role),role+' without application session');
    }
    await conflict(()=>save(a,one,1,fixtures),'missing document with nonzero revision');
    equal(await save(a,one,0,fixtures),1,'first insert');
    equal(await save(b,two,0,[job],'authenticated'),1,'second user, independent project and role');
    equal(await ids(a),[one],'first user reads only own schedule');
    equal(await ids(b,'authenticated'),[two],'second user reads only own schedule');
    equal(await ids(boss),[one,two],'owner reads both');
    equal((await read(a))[0].tasks,fixtures,'integer dates and predecessor survive round trip');
    for (const role of ['anon','authenticated']) {
      for (const token of [null,session(999),expired,disabled]) {
        equal(await ids(token,role),[],role+' denies invalid staff session');
        await denied(()=>save(token,one,1,[],role),'invalid session cannot edit');
      }
      await denied(()=>save(a,two,1,[],role),'foreign project');
      await denied(()=>save(b,one,1,[],role),'other foreign project');
      for (const command of [
        "insert into public.construction_schedules(project_id,tasks) values ('"+legacy+"','[]')",
        "update public.construction_schedules set tasks='[]'",
        'delete from public.construction_schedules',
        'truncate public.construction_schedules'
      ]) await denied(()=>as(boss,command,[],role),role+' cannot bypass revision check');
    }
    await denied(()=>save(boss,missing,0,[]),'owner cannot write nonexistent object');
    await denied(()=>save(boss,design,0,[]),'owner cannot write non-construction project');
    await denied(()=>save(a,design,0,fixtures),'office project');
    equal(await save(b,legacy,0,[]),1,'older construction project identified by invoice');
    await conflict(()=>save(otherDevice,one,0,fixtures),'second initial creation');
    const changed = [{...job,pct:100},next];
    equal(await save(otherDevice,one,1,changed),2,'same employee, new session');
    await conflict(()=>save(a,one,1,fixtures),'stale editor must lose');
    equal((await read(a))[0].tasks,changed,'lost-response retry does not overwrite');
    await invalid(()=>save(a,one,-1,fixtures),'negative revision');
    await invalid(()=>save(a,one,null,fixtures),'missing revision');
    const minDay = Date.parse('1900-01-01')/86400000;
    const maxDay = Date.parse('2200-12-31')/86400000;
    const invalidCases = [
      ['object instead of array',{}], ['null JSON',null], ['primitive',[42]], ['duplicate ID',[job,job]],
      ['dangling reference',[next]],['self reference',[{...job,prev:1}]],
      ['overlap',[job,{...next,start:job.end}]],['cycle',[{...job,prev:2},next]],
      ['text reference',[job,{...next,prev:'1'}]],
      ...Object.keys(job).map(k=>['missing '+k,[{...job,[k]:undefined}]]),
      ...[{id:0},{id:-1},{id:'1'},{id:1.5},{id:9007199254740992},{pct:101},{pct:-1},{pct:1.25},
        {pct:'5'},{phase:' '},{title:' '},{crew:''},{zone:3},{note:null},{time:'8:00'},
        {time:'25:00'},{time:'01:60'},{time:'12:00:00'},{start:minDay-1},{end:maxDay+1},
        {start:job.end+1},{start:job.start+0.5},{end:'20810'},{client_id:'demo'},
        {phase:'x'.repeat(161)},{title:'x'.repeat(101)},{zone:'x'.repeat(61)},
        {crew:'x'.repeat(61)},{note:'x'.repeat(1001)}].map((p,i)=>['invalid field '+i,[{...job,...p}]])
    ];
    for (const [label,payload] of invalidCases) {
      await invalid(()=>save(a,one,2,payload),label);
    }
    const unchanged = (await read(a))[0];
    equal(Number(unchanged.revision),2,'validation failure leaves revision unchanged');
    equal(unchanged.tasks,changed,'validation failure leaves tasks unchanged');
    equal(await save(a,one,2,[{...job,id:Number.MAX_SAFE_INTEGER,start:minDay,end:maxDay,phase:'HVAC',time:'23:59'}]),
      3,'valid boundaries and Latin phase');
    equal(await save(a,one,3,[]),4,'empty schedule preserves revision');
    await conflict(()=>save(a,one,0,[]),'empty schedule cannot be recreated as revision 0');
    await db.query('update public.projects set status_id=$2 where id=$1',[one,complete]);
    equal(await ids(a),[one],'finished project remains readable');
    await denied(()=>save(a,one,4,fixtures),'finished project is read only');
    await denied(()=>save(boss,one,4,fixtures),'finished project is read only for owner too');
    await db.query('update public.projects set deleted_at=now() where id=$1',[two]);
    equal(await ids(b),[legacy],'deleted object hidden from worker');
    equal(await ids(boss),[one,legacy],'deleted object hidden from owner');
    await denied(()=>save(b,two,1,[]),'deleted object cannot be edited');
    await denied(()=>save(boss,two,1,[]),'deleted object cannot be edited by owner');
    await db.query('update public.projects set status_id=$2,employee_id=$3 where id=$1',[one,active,workerB]);
    equal(await ids(a),[],'reassignment immediately revokes project access');
    await denied(()=>save(a,one,4,fixtures),'old staff form after reassignment');
    equal(await save(b,one,4,fixtures),5,'new assignee inherits last revision');
    await db.query('delete from arhittek_security.test_sessions where token=$1',[b]);
    equal(await ids(b),[],'revoked session cannot read');
    await denied(()=>save(b,one,5,[]),'revoked session cannot save');
    equal(await save(boss,one,5,fixtures),6,'owner persists to eligible active project');
    console.log('construction-schedule-sql: '+checks+' checks passed');
  } finally {
    await db.close();
  }
}
run().catch(e=>{ console.error(e.message,e.code||'',e.position||'',e.stack); process.exitCode=1; });
