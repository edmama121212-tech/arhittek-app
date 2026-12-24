'use strict';
// In-memory only. All projects, sessions, invoices and amounts are synthetic.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const sql = fs.readFileSync(path.resolve(__dirname,'../supabase/construction_estimates.sql'),'utf8');
const migration=name=>fs.readFileSync(path.resolve(__dirname,'../supabase/migrations',name),'utf8');
const paid=migration('20261205094937_construction_invoice_payment_dates.sql');
const paidWrapper=migration('20261202111325_paid_construction_invoices.sql')
  .match(/create function public\.save_paid_construction_invoice[\s\S]*?\$\$;/)[0];
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [a,b,design,active,closed,invoice,foreign,manual,payment,income] =
  Array.from({length:10},(_,i)=>uuid(i+1));
const schema = `
  create role anon;
  create role authenticated;
  create schema arhittek_security;
  create schema arhittek_finance;
  grant usage on schema arhittek_security, public to anon, authenticated;
  create table public.statuses(id uuid primary key,name text);
  create table public.projects(id uuid primary key,status_id uuid,construction boolean,deleted_at timestamptz);
  create table public.invoices(id uuid primary key, project_id uuid, amount numeric,number text,
    invoice_date date,category text,item_type text,description text,photo_url text,paid_by_client boolean);
  create table public.ledger_entries(id uuid primary key, project_id uuid, amount numeric,
    type text,description text,payee_employee_id uuid,deleted_at timestamptz);
  create function public.has_admin_session() returns boolean language sql stable as $$
    select current_setting('fixture.actor',true) in ('owner','legacy_admin')
  $$;
  create function public.get_employee_access() returns table(is_owner boolean) language sql stable as $$
    select current_setting('fixture.actor',true)='owner'
  $$;
  create function arhittek_security.construction_schedule_access(target uuid) returns boolean
    language sql stable security definer set search_path=pg_catalog,pg_temp as $$
    select exists(select 1 from public.projects where id=target and construction and deleted_at is null
      and (current_setting('fixture.actor',true) in ('owner','legacy_admin')
           or (current_setting('fixture.actor',true)='employee' and id='${a}')))
  $$;
  grant select,insert,update on public.invoices to anon,authenticated;
  alter table public.invoices enable row level security;
  create policy staff on public.invoices for all to anon,authenticated
    using(arhittek_security.construction_schedule_access(project_id))
    with check(arhittek_security.construction_schedule_access(project_id));

  -- Run the real paid invoice function. Stand in only for the existing ledger
  -- writer and its unrelated finance helpers to test transaction rollback.
  grant usage on schema arhittek_finance to anon,authenticated;
  create function arhittek_finance.actor() returns void language plpgsql as $$
    begin if not public.has_admin_session() then raise insufficient_privilege; end if; end
  $$;
  create function arhittek_finance.construction_readonly(uuid) returns boolean language sql as $$select true$$;
  create function arhittek_finance.money(numeric) returns numeric language sql as $$select $1$$;
  create table public.test_payments(id uuid primary key, amount numeric,paid_on date);
  create function public.save_invoice_payment(uuid,uuid,numeric,date,text) returns void language plpgsql as $$
    begin
      if $3=777 then raise check_violation; end if;
      insert into public.test_payments values ($2,$3,$4) on conflict(id) do nothing;
    end
  $$;
  alter default privileges in schema public grant all on tables to anon,authenticated;
  alter default privileges in schema public grant all on functions to anon,authenticated;
`;
const row={id:'1.1',name:'Проверка',group:'Этап',materials:110.12,works:0};
const reserve={id:'reserve',name:'Непредвиденные расходы',group:'Непредвиденные расходы',materials:166.72,works:0,keywords:[]};
const line={id:row.id,amount:9000,kind:'materials'};
const progress={pct:null,closed:false,taskIds:[12]};
const ik='i:'+invoice, lk='l:'+manual;
const doc={rows:[row],allocations:{[ik]:[line,{id:row.id,amount:1000,kind:'works'}],
  [lk]:[{...line,amount:1}]},progress:{'Этап':progress}};

async function run(){
  const db=new PGlite();
  let checks=0;
  const equal=(x,y)=>{assert.deepEqual(x,y);checks++;};
  const fails=async(code,fn)=>{await assert.rejects(fn,e=>e.code===code);checks++;};
  try{
    await db.exec(schema);
    await db.query("insert into public.statuses values($1,'В работе'),($2,'Завершён')",[active,closed]);
    await db.query("insert into public.projects values($1,$4,true,null),($2,$4,true,null),($3,$4,false,null)",[a,b,design,active]);
    await db.query("insert into public.invoices(id,project_id,amount) values($1,$2,100),($3,$4,100)",[invoice,a,foreign,b]);
    await db.query(`insert into public.ledger_entries values
      ($1,$2,0.01,'expense','Тест',null,null),
      ($3,$2,100,'payment',$4,null,null),
      ($5,$2,150,'income','Тест',null,null)`,[manual,a,payment,'[invoice-payment:'+invoice+']',income]);
    await db.exec(paid+'\n'+paidWrapper);
    await db.exec('begin;\n'+sql+'\ncommit;');
    let role='anon',actor='owner';
    async function query(text,args=[]){
      await db.exec('begin; set local role '+role+';');
      try{
        await db.query("select set_config('fixture.actor',$1,true)",[actor]);
        const {rows}=await db.query(text,args);
        await db.exec('commit;');
        return rows;
      }catch(e){await db.exec('rollback;');throw e;}
    }
    const save=async(id,rev,body)=>Number((await query(
      'select public.save_construction_estimate($1,$2,$3) as rev',[id,rev,JSON.stringify(body)]))[0].rev);
    const read=()=>query('select project_id,document from public.construction_estimates order by project_id');
    await fails('42501',()=>save(design,0,doc));
    await fails('40001',()=>save(a,1,doc));
    equal(await save(a,0,doc),1);
    equal(await read(),[{project_id:a,document:doc}]);
    await fails('40001',()=>save(a,0,doc));
    for (role of ['anon','authenticated']){
      for(actor of ['','customer','employee','expired','legacy_admin']){
        equal(await read(),[]);
        await fails('42501',()=>save(a,1,doc));
      }
      actor='owner';
      for(const command of ['update public.construction_estimates set revision=99',
          'insert into public.construction_estimates default values',
          'delete from public.construction_estimates','truncate public.construction_estimates']){
        await fails('42501',()=>query(command));
      }
    }
    const split=(key,parts)=>({...doc,allocations:{[key]:parts}});
    const link=(key,part)=>split(key,[{...line,...part}]);
    for(const bad of [
      null,{},[],{...doc,unknown:true},{...doc,rows:[row,row]},{...doc,rows:[{...row,keywords:[1]}]},
      ...[{works:-1},{works:0.001},{materials:'5'},{group:''},{name:' '},{name:undefined},{x:1},{id:''}]
        .map(fields=>({...doc,rows:[{...row,...fields}]})),
      ...[{pct:101},{pct:2.5},{pct:-1},{pct:undefined},{closed:0},{taskIds:[1.2]},{taskIds:[1,1]},{taskIds:[0]}]
        .map(fields=>({...doc,progress:{'Этап':{...progress,...fields}}})),
      ...[{amount:10001},{amount:1.5},{amount:0},{amount:-1},{kind:'other'},{id:'xyz'},{id:undefined},{z:true}]
        .map(part=>link(ik,part)),
      split(ik,[line,{...line,amount:1001}]),link('l:'+income,{}),link('l:'+payment,{}),
      link('i:'+foreign,{}),link('i:'+uuid(100),{}),link(lk,{amount:2}),link('i:bad',{})
    ]) await fails('22023',()=>save(a,1,bad));
    await fails('22023',()=>save(b,0,doc));
    const changed={...doc,rows:[{...row,keywords:['плитка']}],
      progress:{'Этап':{...progress,pct:100,closed:true}}};
    await fails('22023',()=>query('update public.invoices set amount=3.15 where id=$1',[invoice]));
    await db.query('update public.ledger_entries set deleted_at=now() where id=$1',[manual]);
    equal(await save(a,1,changed),2);
    await fails('40001',()=>save(a,1,doc));
    await fails('22023',()=>save(a,2,link(ik,{amount:10001})));
    await fails('22023',()=>save(a,2,link(lk,{kind:'works',amount:1})));
    equal(await save(a,2,link(ik,{amount:315})),3);
    await db.query('delete from public.invoices where id=$1',[invoice]);
    const old=link(ik,{amount:315});
    equal(await save(a,3,old),4);
    await fails('22023',()=>save(a,4,link(ik,{amount:10})));

    const body={project_id:a,number:'T1',description:'Материалы',amount:123.45,item_type:'Материал',
      invoice_date:'2025-01-01',payment_date:'2025-01-03',category:'Тест',photo_url:'demo',paid_by_client:false};
    const post=async(id,payload,stage,mode)=>(await query(
      'select public.save_estimated_invoice($1,$2,$3,$4) result',[id,JSON.stringify(payload),stage,mode]))[0].result;
    const stages=async(id)=>(await query('select public.construction_estimate_stages($1) result',[id]))[0].result;
    const chosen=async(id,project=a)=>(await query('select public.construction_invoice_stage($1,$2) result',[project,id]))[0].result;
    const count=async(id)=>Number((await db.query('select count(*) n from public.invoices where id=$1',[id])).rows[0].n);
    const revision=async()=>Number((await db.query('select revision from public.construction_estimates where project_id=$1',[a])).rows[0].revision);
    const [normal,charged,reverted,free]=[31,32,33,34].map(uuid);
    for (actor of ['','customer','expired']){
      await fails('42501',()=>stages(a));
      await fails('42501',()=>chosen(invoice));
      await fails('42501',()=>post(normal,body,row.id,'insert'));
    }
    actor='employee';
    await fails('42501',()=>stages(b));
    await fails('42501',()=>chosen(foreign,b));
    equal(await chosen(foreign),{});
    equal(await stages(a),[{id:row.id,name:row.name,group:row.group}]);
    await fails('42501',()=>post(normal,{...body,project_id:b},row.id,'insert'));
    await fails('42501',()=>post(normal,body,row.id,'paid'));
    await fails('22023',()=>post(normal,body,'free text','insert'));
    await fails('22023',()=>post(normal,body,null,'insert'));
    await fails('22023',()=>query('insert into public.invoices(id,project_id,amount) values($1,$2,25)',[normal,a]));
    equal(await count(normal),0);
    equal((await post(normal,body,row.id,'insert')).id,normal);
    equal(await read(),[]);
    equal(await chosen(normal),{id:row.id});
    equal(await revision(),5);
    equal((await post(normal,body,row.id,'insert')).id,normal);
    equal(await revision(),5);
    await fails('23514',()=>post(normal,body,'2.1','insert'));
    await fails('23514',()=>post(normal,{...body,amount:456},row.id,'insert'));
    await fails('22023',()=>post(normal,body,null,'edit'));
    await fails('22023',()=>post(normal,body,'other','edit'));
    const edit={...body,amount:42,item_type:'Работа',photo_url:undefined};
    equal((await post(normal,edit,row.id,'edit')).photo_url,'demo');
    equal(await revision(),6);
    actor='owner';
    const updated=(await read())[0].document;
    equal(updated.allocations['i:'+normal],[{id:row.id,amount:4200,kind:'works'}]);
    const second={...row,id:'1.2',name:'Доставка'};
    updated.rows.push(second,reserve);
    updated.allocations['i:'+normal]=[{id:row.id,amount:1200,kind:'works'},{id:second.id,amount:3000,kind:'works'}];
    equal(await save(a,6,updated),7);
    actor='employee';
    equal(await chosen(normal),{split:true});
    equal((await post(normal,{...edit,description:'Правка'},null,'edit')).description,'Правка');
    equal(await revision(),7);
    await fails('22023',()=>post(normal,{...edit,amount:25},null,'edit'));
    await fails('22023',()=>query('update public.invoices set amount=99 where id=$1',[normal]));
    await query("update public.invoices set number='T2' where id=$1",[normal]);
    equal(await chosen(normal),{split:true});
    actor='owner';
    equal((await read())[0].document,updated);
    await fails('22023',()=>query("update public.invoices set project_id=$1 where id=$2",[b,normal]));
    equal(await stages(b),[]);
    equal((await post(free,{...body,project_id:b},null,'insert')).id,free);
    await fails('22023',()=>post(free,{...body,project_id:b},row.id,'edit'));
    await fails('22023',()=>post(free,{...body,project_id:b},reserve.id,'edit'));
    await fails('22023',()=>query('select public.save_paid_construction_invoice($1,$2)',[charged,JSON.stringify(body)]));
    await fails('22023',()=>post(charged,body,'missing','paid'));
    await fails('23514',()=>post(reverted,{...body,amount:777},row.id,'paid'));
    equal(await revision(),7);
    equal(await count(reverted),0);
    equal(await count(charged),0);
    equal((await db.query('select * from public.test_payments')).rows,[]);
    for(let i=0;i<2;i++) equal((await post(charged,body,reserve.id,'paid')).id,charged);
    await fails('23514',()=>post(charged,body,row.id,'paid'));
    equal(await revision(),8);
    equal(await chosen(charged),{id:reserve.id});
    equal((await db.query('select id,paid_on::text from public.test_payments')).rows,[{id:charged,paid_on:body.payment_date}]);
    equal((await read())[0].document.allocations['i:'+charged],[{id:reserve.id,amount:12345,kind:'materials'}]);
    actor='employee';
    const contingencyWork=uuid(35);
    equal((await stages(a)).find(x=>x.id===reserve.id),{id:reserve.id,name:reserve.name,group:reserve.group});
    equal((await post(contingencyWork,{...body,item_type:'Работа',amount:40},reserve.id,'insert')).id,contingencyWork);
    equal(await chosen(contingencyWork),{id:reserve.id});
    equal(await revision(),9);
    actor='owner';
    equal((await read())[0].document.allocations['i:'+contingencyWork],[{id:reserve.id,amount:4000,kind:'works'}]);
    const final=await read();
    await db.query('update public.projects set status_id=$2 where id=$1',[a,closed]);
    await fails('42501',()=>save(a,9,old));
    await fails('42501',()=>post(normal,edit,row.id,'edit'));
    equal(await read(),final);
    await db.query('update public.projects set deleted_at=now() where id=$1',[a]);
    equal(await read(),[]);
    await fails('42501',()=>save(a,4,old));
    console.log('construction-estimate-sql: '+checks+' checks passed');
  }finally{await db.close();}
}
run().catch(e=>{console.error(e.message,e.code,e.position,e.where,e.stack);process.exitCode=1;});
