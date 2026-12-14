const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PGlite}=require(process.env.PGLITE_MODULE_PATH || '@electric-sql/pglite');
const ROOT=path.resolve(__dirname,'..'),ID=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const checks=[];async function check(name,fn){try{await fn();checks.push({name,pass:true});}catch(e){checks.push({name,pass:false,error:e.message});}}
(async()=>{
 const db=new PGlite();
 await db.exec(`create role anon; create role authenticated;create role service_role bypassrls;create schema extensions;create schema storage;create schema arhittek_security;create schema vault;
 create function extensions.gen_random_bytes(n integer) returns bytea language sql volatile as $$select decode(left(repeat(md5(random()::text),10),n*2),'hex')$$;
 create function extensions.digest(v text,a text) returns bytea language sql immutable as $$select decode(md5(v)||md5(v),'hex')$$;
 create function extensions.gen_salt(a text,c integer) returns text language sql volatile as $$select md5(random()::text)$$;
 create function extensions.crypt(p text,s text) returns text language sql immutable as $$select split_part(s,'|',1)||'|'||md5(p||split_part(s,'|',1))$$;
 create table public.employees(id uuid primary key,name text);create table public.departments(id uuid primary key,name text);create table public.categories(id uuid primary key,name text,department_id uuid);
 create table public.statuses(id uuid primary key,name text);create table public.projects(id uuid primary key,name text,address text,status_id uuid,category_id uuid,deleted_at timestamptz,fee_percent numeric);
 create table public.ledger_entries(id uuid primary key,project_id uuid,type text,amount numeric,entry_date date,created_at timestamptz default now(),deleted_at timestamptz,payee_employee_id uuid,description text);
 create table public.invoices(id uuid primary key,project_id uuid,number text,invoice_date date,item_type text,amount numeric,paid_by_client boolean,photo_url text,description text);
 create table public.project_stages(id uuid primary key,project_id uuid,name text,due_date date,done boolean,done_at timestamptz,sort_order integer,created_at timestamptz default now());
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key,bucket_id text,name text,version text,metadata jsonb,is_delete_marker boolean,archived_at timestamptz);
 create function public.current_session_employee() returns table(employee_id uuid,is_admin boolean) language sql stable as $$
  select case current_setting('test.employee_session',true) when 'admin' then '${ID(9)}'::uuid else '${ID(105)}'::uuid end,true
  where current_setting('test.employee_session',true) in ('admin','legacy-admin')
 $$;
 create function arhittek_security.session_employee()
 returns table(employee_id uuid,is_admin boolean) language sql stable as $$select * from public.current_session_employee()$$;
 create table arhittek_security.app_owner(singleton boolean primary key,employee_id uuid not null);
 insert into arhittek_security.app_owner values(true,'${ID(9)}');
 -- Fixture only: exercise the Vault API contract and privilege boundaries.
 create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text not null);
 create view vault.decrypted_secrets as select id,reverse(secret) decrypted_secret from vault.secrets;
 create function vault.create_secret(new_secret text) returns uuid language sql as $$
   insert into vault.secrets(secret) values(reverse(new_secret)) returning id
 $$;
 create function vault.update_secret(secret_id uuid,new_secret text) returns void language sql as $$
   update vault.secrets set secret=reverse(new_secret) where id=secret_id
 $$;
 create function public.has_session() returns boolean language sql stable as $$select current_setting('test.employee_session',true) in ('admin','staff')$$;
 create function public.has_admin_session() returns boolean language sql stable as $$select coalesce(current_setting('test.employee_session',true)='admin',false)$$;
 grant usage on schema storage,extensions to anon,authenticated,service_role;
 grant all on all tables in schema public,storage to service_role;
 insert into public.employees values('${ID(9)}','Fixture administrator');
 insert into public.departments values('${ID(10)}','Строительный отдел');insert into public.categories values('${ID(11)}','Строительство','${ID(10)}');
 insert into public.projects values('${ID(1)}','Object A','Address A',null,'${ID(11)}',null,15),('${ID(2)}','Object B','Address B',null,'${ID(11)}',null,20);
 insert into public.ledger_entries(id,project_id,type,amount,entry_date,description) values('${ID(3)}','${ID(1)}','advance',115000,current_date,'Fixture advance');
 insert into public.invoices values('${ID(4)}','${ID(1)}','1',current_date,'Материал',100000,false,null,'Смеси для подготовки стен');`);
 await check('Prepared installation creates successfully against current referenced schema',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/client-portal-draft.sql'),'utf8')));
 if(checks.some(c=>!c.pass))throw Error(checks[0].error);
 await check('Stage transitions use server time, preserve prior completions and clear dates on undo',async()=>{
  const migration=fs.readFileSync(path.join(ROOT,'supabase/migrations/20261214093000_portal_stage_clock.sql'),'utf8');
  await db.query("insert into public.project_stages(id,project_id,name,done,done_at) values($1,$2,'History',true,'2025-01-01T10:00:00Z')",[ID(425),ID(1)]);
  await db.exec(migration);
  await db.exec(migration);
  const result=async sql=>(await db.query(sql)).rows[0].ok;
  assert.equal(await result("select done_at = '2025-01-01T10:00:00Z' as ok from public.project_stages where name='History'"),true);
  assert.equal(await result("update public.project_stages set done=true,done_at='2099-01-01' where name='History' returning done_at='2025-01-01T10:00:00Z' as ok"),true);
  assert.equal(await result("update public.project_stages set done=false where name='History' returning done_at is null as ok"),true);
  assert.equal(await result("update public.project_stages set done=true,done_at='2099-01-01' where name='History' returning done_at=statement_timestamp() as ok"),true);
  const inserted=await db.query("insert into public.project_stages(id,project_id,name,done,done_at) values($1,$2,'New',true,null) returning done_at=statement_timestamp() as ok",[ID(426),ID(1)]);
  assert.equal(inserted.rows[0].ok,true);
  await db.query('delete from public.project_stages where id in ($1,$2)',[ID(425),ID(426)]);
 });
 await db.exec("alter table public.projects add column client_name text default '',add column phone text default '',add column created_at timestamptz default now(),add column updated_at timestamptz default now(),add column completed_at timestamptz,add column advance numeric,add column expenses numeric,add column balance numeric,add column fee_paid numeric;");
 await db.exec(fs.readFileSync(path.join(ROOT,'supabase/client-portal-isolation.sql'),'utf8'));
 await db.exec(`
  create schema arhittek_finance;
  create table arhittek_finance.settings(singleton boolean primary key,active boolean,zero_start_date date,activated_at timestamptz);
  insert into arhittek_finance.settings values(true,true,current_date,now());
  create table arhittek_finance.operations(id uuid primary key,changes jsonb,reverses uuid);
  insert into arhittek_finance.operations values
    ('${ID(1)}','{"${ID(1)}":115000}',null),
    ('${ID(2)}','{"${ID(1)}":-100000}',null),
    ('${ID(3)}','{"${ID(1)}":-5000}',null),
    ('${ID(4)}','{"${ID(2)}":900000}',null),
    ('${ID(5)}','{"${ID(1)}":-8000}',null),
    ('${ID(6)}','{"${ID(1)}":8000}','${ID(5)}');
  create function arhittek_finance.object_cash_map(accounts jsonb) returns jsonb language sql stable as $$select accounts$$;
  create function arhittek_finance.balances() returns jsonb language sql stable as $$select jsonb_build_object('${ID(1)}',10000,'${ID(2)}',900000)$$;
  create function arhittek_finance.amount(b jsonb,k text) returns numeric language sql immutable as $$select coalesce((b->>k)::numeric,0)$$;
  create function arhittek_finance.construction_fee_facts()
  returns table(project uuid,paid_date date,amount numeric,source text) language sql stable as $$
    values ('${ID(1)}'::uuid,(now() at time zone 'Europe/Moscow')::date,5000::numeric,'budget'),
      ('${ID(1)}'::uuid,(now() at time zone 'Europe/Moscow')::date,30000::numeric,'direct'),
      ('${ID(1)}'::uuid,(now() at time zone 'Europe/Moscow')::date+1,9000::numeric,'direct'),
      ('${ID(2)}'::uuid,(now() at time zone 'Europe/Moscow')::date,400000::numeric,'direct')
  $$;
  create table arhittek_finance.construction_fee_agreements(project_id uuid primary key,agreed_amount numeric);
  insert into arhittek_finance.construction_fee_agreements values('${ID(1)}',50000);
 `);
 const accountingMigration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_client_accounting.sql'));
 await check('Customer accounting migration installs against the journal and grant schema',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',accountingMigration),'utf8')));
 const signedBalanceMigration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_client_signed_balance.sql'));
 await check('Signed live accounting installs without changing the legacy projection',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',signedBalanceMigration),'utf8')));
 await db.exec(fs.readFileSync(path.join(ROOT,'supabase/client-portal-isolation.sql'),'utf8'));
 const lifetimeMigration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_client_grants_until_completion.sql'));
 await check('Completion-scoped grants migration installs against existing authorization',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',lifetimeMigration),'utf8')));
 const accountMigration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_customer_accounts.sql'));
 await check('Customer credential schema installs alongside existing object links',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',accountMigration),'utf8')));
 const discussionMigration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_customer_discussion.sql'));
 await check('Customer discussion schema installs over the account-scoped grant schema',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',discussionMigration),'utf8')));
 const ownerCredentials=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_customer_owner_credentials.sql'));
 await check('Owner credential recovery installs on the account and owner registry schema',()=>db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',ownerCredentials),'utf8')));
 await db.exec(`grant all on all tables in schema storage to service_role;set test.employee_session='admin';`);
 let config;
 await check('Admin sees initial unpublished project, no raw tokens',async()=>{const r=await db.query(`select public.get_construction_client_settings('${ID(1)}') cfg`);config=r.rows[0].cfg;assert.equal(config.revision,0);assert.equal(config.published,false);assert.deepEqual(config.grants,[]);});
 await check('Normal staff cannot publish or issue links',async()=>{await db.exec("set test.employee_session='staff';set role anon;");await assert.rejects(db.query(`select public.configure_construction_client_project('${ID(1)}',true,false,true,0)`),/Administrator session required/);await db.exec("reset role;set test.employee_session='admin';");});
 await check('Missing saved rate stays unknown and cannot be published as zero',async()=>{await db.exec(`update public.projects set fee_percent=null where id='${ID(2)}';`);assert.equal((await db.query(`select public.get_construction_client_settings('${ID(2)}') c`)).rows[0].c.saved_markup_percent,null);await assert.rejects(db.query(`select public.configure_construction_client_project('${ID(2)}',true,false,true,0)`),/Set the saved markup rate/);await db.exec(`update public.projects set fee_percent=20 where id='${ID(2)}';`);});
 await check('Publication requires explicit open markup confirmation',async()=>{await assert.rejects(db.query(`select public.configure_construction_client_project('${ID(1)}',true,false,false,0)`),/Confirm the saved/);});
 await check('Publication synthesizes facts from existing invoices without new financial rows',async()=>{const before=await db.query('select count(*)::int n from public.ledger_entries');await db.query(`select public.configure_construction_client_project('${ID(1)}',true,true,true,0)`);const after=await db.query('select count(*)::int n from public.ledger_entries');assert.equal(after.rows[0].n,before.rows[0].n);const sources=(await db.query(`select public.get_construction_finance_sources('${ID(1)}') s`)).rows[0].s;assert.equal(sources.costFacts.length,1);assert.equal(sources.costFacts[0].source_id,ID(4));assert.equal(sources.costFactsComplete,true);assert.equal(sources.cashHistoryComplete,true);});
 await check('Published invoice uses the existing material/work description as the client title',async()=>{const source=(await db.query(`select public.get_construction_finance_sources('${ID(1)}') s`)).rows[0].s;assert.equal(source.invoices[0].public_title,'Смеси для подготовки стен');});
 await check('A later saved rate edit cannot inherit the previous confirmed contract',async()=>{await db.exec(`update public.projects set fee_percent=20 where id='${ID(1)}';`);const source=(await db.query(`select public.get_construction_finance_sources('${ID(1)}') s`)).rows[0].s;assert.equal(Number(source.project.company_markup_percent),20);assert.equal(source.contract,null);assert.equal(source.costFactsComplete,false);const stored=(await db.query(`select company_fee_rate from arhittek_client_private.terms where project_id='${ID(1)}'`)).rows[0];assert.equal(Number(stored.company_fee_rate),15);await db.exec(`update public.projects set fee_percent=15 where id='${ID(1)}';`);});
 await check('Lost revision cannot overwrite newer publication',()=>assert.rejects(db.query(`select public.configure_construction_client_project('${ID(1)}',false,false,false,0)`),/changed; reload/));
 await check('Publication preserves old saved rate without rewriting project terms',async()=>{await db.query(`select public.configure_construction_client_project('${ID(2)}',true,false,true,0)`);const rate=(await db.query(`select t.company_fee_rate,p.fee_percent from arhittek_client_private.terms t join public.projects p on p.id=t.project_id where p.id='${ID(2)}'`)).rows[0];assert.equal(Number(rate.company_fee_rate),20);assert.equal(Number(rate.fee_percent),20);});
 await check('Portal cannot issue a grant until global review gate is enabled',()=>assert.rejects(db.query(`select public.issue_construction_client_grant('${ID(1)}',now()+interval '1 day')`),/not activated/));
 await db.exec(`update arhittek_client_private.settings set enabled=true,security_reviewed_at=now(),security_review_reference='isolated-fixture-preflight';`);
 let grant,digest,documentId;
 await check('Default grant has no calendar expiry and returns its token once',async()=>{
  grant=(await db.query(`select public.issue_construction_client_grant('${ID(1)}') g`)).rows[0].g;
  assert.match(grant.access,/^[0-9a-f]{64}$/);
  assert.equal(grant.expires_at,null);
  const saved=(await db.query(`select token_digest,expires_at from arhittek_client_private.grants where id='${grant.grant_id}'`)).rows[0];
  digest=saved.token_digest;
  assert.notEqual(grant.access,digest);
  assert.equal(saved.expires_at,null);
 });
 await check('Explicit preview, preset and custom deadlines are kept; expired and infinite choices are rejected',async()=>{
  for(const period of ['5 minutes','7 days','30 days','90 days','1 year']){
   const {grant:timed,expires}=(await db.query(`
      select public.issue_construction_client_grant('${ID(1)}',deadline) as grant,to_jsonb(deadline) as expires
      from (select now()+interval '${period}' deadline) choice
    `)).rows[0];
    assert.equal(timed.expires_at,expires);
  }
  for(const expiry of ["now()-interval '1 second'","'infinity'::timestamptz"]){
   await assert.rejects(db.query(`select public.issue_construction_client_grant('${ID(1)}',${expiry})`),/Invalid expiration/);
  }
 });
 await check('Customer source RPC cannot be called with anon',async()=>{await db.exec("set role anon;");await assert.rejects(db.query(`select public.construction_client_sources('${digest}','https://edmama121212-tech.github.io')`),/permission denied/);await db.exec('reset role;');});
 await check('Private tables cannot be read by anon/authenticated',async()=>{for(const role of ['anon','authenticated']){await db.exec('set role '+role);await assert.rejects(db.query('select * from arhittek_client_private.grants'),/permission denied/);await db.exec('reset role');}});
 await check('Service gateway with scoped token reads only its project',async()=>{await db.exec("set test.employee_session='';set role service_role;");const s=(await db.query(`select public.construction_client_sources('${digest}','https://edmama121212-tech.github.io') s`)).rows[0].s;assert.equal(s.project.id,ID(1));assert.equal(s.access_expires_at,null);assert.equal(s.ledger.length,1);assert(!JSON.stringify(s).includes('Address B'));await db.exec('reset role;');});
 await check('Customer totals exclude canceled and foreign movements and split budget fees from direct receipts',async()=>{
  await db.exec("set role service_role;");
  const {accounting}=(await db.query(`select public.construction_client_sources('${digest}','https://edmama121212-tech.github.io') s`)).rows[0].s;
  assert.deepEqual(accounting,{received:115000,spent:105000,remaining:10000,fee_from_budget:5000,fee_paid:35000,fee_agreed:50000});
  await db.exec('reset role;set role authenticated;');
  await assert.rejects(db.query(`select arhittek_client_private.project_accounting('${ID(2)}',true)`),/permission denied/);
  await db.exec('reset role;');
 });
 await check('A scoped customer sees the signed live balance after a 12,000 invoice payment',async()=>{
  await db.exec(`
   begin;
   insert into arhittek_finance.operations values('${ID(103)}','{"${ID(1)}":-12000}',null);
   create or replace function arhittek_finance.balances() returns jsonb language sql stable
     as $$select jsonb_build_object('${ID(1)}',-2000,'${ID(2)}',900000)$$;
   set local role service_role;
  `);
  try{
   const {s}= (await db.query("select public.construction_client_sources($1,'https://edmama121212-tech.github.io') s",[digest])).rows[0];
   assert.equal(s.project.id,ID(1));
   assert.equal(s.accounting.received,115000);
   assert.equal(s.accounting.spent,117000);
   assert.equal(s.accounting.remaining,-2000);
   assert.equal(s.accounting.fee_paid,35000);
   await db.exec(`
    reset role;
    update arhittek_finance.settings set active=false;
    insert into public.ledger_entries(id,project_id,type,amount,entry_date)
      values('${ID(104)}','${ID(1)}','project_expense',120000,current_date);
   `);
   const {legacy}= (await db.query('select arhittek_client_private.project_accounting($1,true) legacy',[ID(1)])).rows[0];
   assert.equal(legacy.remaining,0);
  }finally{
   await db.exec('rollback;reset role');
  }
 });
 await check('Wrong origin/token are rejected by database itself',async()=>{await db.exec('set role service_role');for(const [d,o] of [[digest,'https://evil.example'],['0'.repeat(64),'https://edmama121212-tech.github.io']])await assert.rejects(db.query(`select public.construction_client_sources('${d}','${o}')`),/Access denied/);await db.exec('reset role');});
 await check('A customer cannot fetch another project document',async()=>{await db.exec('set role service_role');await assert.rejects(db.query(`select public.construction_client_document('${digest}','https://edmama121212-tech.github.io','${ID(999)}')`),/Access denied/);await db.exec('reset role');});
 await check('New financial edits invalidate owner completeness automatically',async()=>{await db.exec(`update public.invoices set amount=110000 where id='${ID(4)}';set test.employee_session='admin';`);const cfg=(await db.query(`select public.get_construction_client_settings('${ID(1)}') cfg`)).rows[0].cfg;assert.equal(cfg.cost_facts_complete,false);assert.equal(cfg.cash_history_complete,false);});
 await check('Public invoice attachments cannot be published to customers',async()=>{await db.exec(`update public.invoices set photo_url='https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object/public/expense-photos/public.jpg' where id='${ID(4)}';`);await assert.rejects(db.query(`select public.configure_construction_client_project('${ID(1)}',true,true,true,1)`),/private construction documents/);});
 await check('Private original photo is reused from existing invoice mapping',async()=>{await db.exec(`update public.invoices set photo_url='https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object/public/construction-documents/${ID(1)}/invoice.pdf' where id='${ID(4)}'; insert into storage.objects values('${ID(12)}','construction-documents','${ID(1)}/invoice.pdf','v1','{"mimetype":"application/pdf","size":20}',false,null);`);const cfg=(await db.query(`select public.configure_construction_client_project('${ID(1)}',true,true,true,1) c`)).rows[0].c;assert.equal(cfg.revision,2);const s=(await db.query(`select public.get_construction_finance_sources('${ID(1)}') s`)).rows[0].s;assert.equal(s.documents.length,1);assert.equal(s.documents[0].invoice_id,ID(4));documentId=s.documents[0].id;assert.notEqual(documentId,ID(12));assert(!('object_path' in s.documents[0]));});
 await check('Current private object version is checked by server document lookup',async()=>{await db.exec("set test.employee_session='';set role service_role;");const d=(await db.query(`select public.construction_client_document('${digest}','https://edmama121212-tech.github.io','${documentId}') d`)).rows[0].d;assert.equal(d.object_version,'v1');assert.equal(d.bucket_id,'construction-documents');assert.equal(d.access_expires_at,null);await db.exec('reset role');});
 await check('One photo may belong to multiple invoice rows without duplicate document IDs',async()=>{await db.exec(`set test.employee_session='admin';insert into public.invoices values('${ID(16)}','${ID(1)}','2',current_date,'Работа',2000,false,'https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object/public/construction-documents/${ID(1)}/invoice.pdf','Работы из той же накладной');`);const docs=(await db.query(`select public.get_construction_finance_sources('${ID(1)}') s`)).rows[0].s.documents;assert.equal(docs.length,2);assert.equal(new Set(docs.map(d=>d.id)).size,2);assert.equal(new Set(docs.map(d=>d.invoice_id)).size,2);await db.exec(`delete from public.invoices where id='${ID(16)}';`);});
 await check('Rebinding an own invoice URL to another private project path never grants access',async()=>{await db.exec(`insert into storage.objects values('${ID(14)}','construction-documents','${ID(2)}/foreign.pdf','foreign-v1','{"mimetype":"application/pdf","size":20}',false,null);update public.invoices set photo_url='https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object/public/construction-documents/${ID(2)}/foreign.pdf' where id='${ID(4)}';`);assert.equal((await db.query(`select count(*)::int n from arhittek_client_private.document_sources where invoice_id='${ID(4)}'`)).rows[0].n,0);await db.exec(`set test.employee_session='';set role service_role;`);await assert.rejects(db.query(`select public.construction_client_document('${digest}','https://edmama121212-tech.github.io','${ID(14)}')`),/Access denied/);await db.exec(`reset role;set test.employee_session='admin';`);await assert.rejects(db.query(`select public.configure_construction_client_project('${ID(1)}',true,true,true,2)`),/private construction documents/);await db.exec(`update public.invoices set photo_url='https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object/public/construction-documents/${ID(1)}/invoice.pdf' where id='${ID(4)}';`);});
 await check('An explicitly reviewed mapping cannot bind foreign project Storage either',async()=>{await db.exec(`insert into arhittek_client_private.documents(id,project_id,invoice_id,bucket_id,object_path,object_version,filename,media_type,size_bytes,published,reviewed_at,reviewed_by) values('${ID(15)}','${ID(1)}','${ID(4)}','construction-documents','${ID(2)}/foreign.pdf','foreign-v1','Foreign.pdf','application/pdf',20,true,now(),'${ID(9)}');`);assert.equal((await db.query(`select count(*)::int n from arhittek_client_private.document_sources where id='${ID(15)}'`)).rows[0].n,0);await db.exec(`set test.employee_session='';set role service_role;`);await assert.rejects(db.query(`select public.construction_client_document('${digest}','https://edmama121212-tech.github.io','${ID(15)}')`),/Access denied/);await db.exec(`reset role;delete from arhittek_client_private.documents where id='${ID(15)}';`);});
 await check('An internal company expense document remains inaccessible even within the same object',async()=>{await db.exec(`insert into arhittek_client_private.cost_facts(id,project_id,invoice_id,cost_scope,amount,entry_date,confirmed_by) values('${ID(13)}','${ID(1)}','${ID(4)}','company_fee',110000,current_date,'${ID(9)}');set test.employee_session='';set role service_role;`);await assert.rejects(db.query(`select public.construction_client_document('${digest}','https://edmama121212-tech.github.io','${documentId}')`),/Access denied/);await db.exec(`reset role;delete from arhittek_client_private.cost_facts where id='${ID(13)}';`);});


 await check('A valid document of object B is downloadable by B but never by A',async()=>{
  await db.exec(`set test.employee_session='admin';insert into public.invoices values('${ID(20)}','${ID(2)}','FOREIGN',current_date,'Материал',2000,false,'https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object/public/construction-documents/${ID(2)}/private-b.pdf','FOREIGN_CUSTOMER_SECRET');
   insert into storage.objects values('${ID(21)}','construction-documents','${ID(2)}/private-b.pdf','b-v1','{"mimetype":"application/pdf","size":20}',false,null);`);
  const b=(await db.query(`select public.issue_construction_client_grant('${ID(2)}',now()+interval '1 day') g`)).rows[0].g;
  const bd=(await db.query(`select token_digest from arhittek_client_private.grants where id='${b.grant_id}'`)).rows[0].token_digest;
  const document=(await db.query(`select public.get_construction_finance_sources('${ID(2)}') s`)).rows[0].s.documents.find(x=>x.invoice_id===ID(20));
  await db.exec("set test.employee_session='';set role service_role;");
  assert.equal((await db.query(`select public.construction_client_document('${bd}','https://edmama121212-tech.github.io','${document.id}') d`)).rows[0].d.id,document.id);
  await assert.rejects(db.query(`select public.construction_client_document('${digest}','https://edmama121212-tech.github.io','${document.id}')`),/Access denied/);
  const source=(await db.query(`select public.construction_client_sources('${digest}','https://edmama121212-tech.github.io') s`)).rows[0].s;
  assert(!JSON.stringify(source).includes('FOREIGN_CUSTOMER_SECRET'));
  await db.exec('reset role');
 });
 await check('Grant cannot be silently rebound to another project or scope',async()=>{
  await db.exec("set test.employee_session='admin';");
  await assert.rejects(db.query(`update arhittek_client_private.grants set project_id='${ID(2)}' where id='${grant.grant_id}'`),/immutable/);
  await assert.rejects(db.query(`update arhittek_client_private.grants set scope_ref=gen_random_uuid() where id='${grant.grant_id}'`),/immutable/);
 });
 await check('Changing customer identity revokes links and unpublishes the object',async()=>{
  await db.exec(`update public.projects set client_name='A new customer' where id='${ID(2)}';`);
  assert.equal((await db.query(`select published from arhittek_client_private.project_settings where project_id='${ID(2)}'`)).rows[0].published,false);
  assert.equal((await db.query(`select count(*)::int n from arhittek_client_private.grants where project_id='${ID(2)}' and revoked_at is null`)).rows[0].n,0);
  assert.equal((await db.query(`select revoked_at from arhittek_client_private.grants where id='${grant.grant_id}'`)).rows[0].revoked_at,null);
 });
 await check('Revocation denies the next access',async()=>{await db.exec("set test.employee_session='admin';");assert.equal((await db.query(`select public.revoke_construction_client_grant('${grant.grant_id}') ok`)).rows[0].ok,true);await db.exec("set test.employee_session='';set role service_role;");await assert.rejects(db.query(`select public.construction_client_sources('${digest}','https://edmama121212-tech.github.io')`),/Access denied/);await db.exec('reset role');});
 await check('Expired grants cannot be reused',async()=>{await db.exec("set test.employee_session='admin';");const g=(await db.query(`select public.issue_construction_client_grant('${ID(1)}',now()+interval '1 day') g`)).rows[0].g;await db.exec(`alter table arhittek_client_private.grants disable trigger client_grant_identity;update arhittek_client_private.grants set expires_at=now()-interval '1 second' where id='${g.grant_id}';alter table arhittek_client_private.grants enable trigger client_grant_identity;set test.employee_session='';set role service_role;`);const hash=(await db.query(`select encode(extensions.digest('${g.access}','sha256'),'hex') d`)).rows[0].d;await assert.rejects(db.query(`select public.construction_client_sources('${hash}','https://edmama121212-tech.github.io')`),/Access denied/);await db.exec('reset role');});
 await check('Completion closes both grant types, affects only this project and cannot revive old links',async()=>{
  await db.exec(`set test.employee_session='admin';
    insert into public.statuses values('${ID(24)}','Заморожен'),('${ID(25)}','Завершён');
    update public.projects set status_id='${ID(24)}' where id='${ID(1)}';`);
  const {cfg:before}=(await db.query(`select public.get_construction_client_settings('${ID(1)}') cfg`)).rows[0];
  assert.equal(before.completed,false);
  assert.equal(before.published,true);
  const {cfg:other}=(await db.query(`select public.get_construction_client_settings('${ID(2)}') cfg`)).rows[0];
  await db.query(`select public.configure_construction_client_project('${ID(2)}',true,false,true,${other.revision})`);
  const otherLink=(await db.query(`select public.issue_construction_client_grant('${ID(2)}') g`)).rows[0].g;
  const links=(await db.query(`select
    public.issue_construction_client_grant('${ID(1)}') as lifetime,
    public.issue_construction_client_grant('${ID(1)}',now()+interval '5 minutes') as preview`)).rows[0];
  const digestOf=async link=>(await db.query(`select token_digest from arhittek_client_private.grants where id='${link.grant_id}'`)).rows[0].token_digest;
  const lifetimeHash=await digestOf(links.lifetime),previewHash=await digestOf(links.preview),otherHash=await digestOf(otherLink);
  await db.exec(`update public.projects set status_id='${ID(25)}' where id='${ID(1)}';`);
  const {cfg:after}=(await db.query(`select public.get_construction_client_settings('${ID(1)}') cfg`)).rows[0];
  assert.equal(after.completed,true);
  assert.equal(after.published,false);
  assert.equal(after.revision,before.revision+1);
  const revoked=after.grants.filter(g=>[links.lifetime.grant_id,links.preview.grant_id].includes(g.id));
  assert.equal(revoked.length,2);
  assert.ok(revoked.every(g=>g.revoked_at));
  await assert.rejects(db.query(`select public.issue_construction_client_grant('${ID(1)}')`),/Проект завершён/);
  await assert.rejects(db.query(`select public.configure_construction_client_project('${ID(1)}',true,false,true,${after.revision})`),/Проект завершён/);
  await db.exec("set test.employee_session='';set role service_role;");
  for(const hash of [lifetimeHash,previewHash]) {
   await assert.rejects(db.query(`select public.construction_client_sources('${hash}','https://edmama121212-tech.github.io')`),/Access denied/);
   await assert.rejects(db.query(`select public.construction_client_document('${hash}','https://edmama121212-tech.github.io','${documentId}')`),/Access denied/);
  }
  assert.equal((await db.query(`select public.construction_client_sources('${otherHash}','https://edmama121212-tech.github.io') s`)).rows[0].s.project.id,ID(2));
  await db.exec(`reset role;set test.employee_session='admin';update public.projects set status_id=null where id='${ID(1)}';`);
  await db.query(`select public.configure_construction_client_project('${ID(1)}',true,false,true,${after.revision})`);
  await db.exec("set test.employee_session='';set role service_role;");
  await assert.rejects(db.query(`select public.construction_client_sources('${lifetimeHash}','https://edmama121212-tech.github.io')`),/Access denied/);
  await db.exec('reset role');
 });
 const ownerMode=()=>db.exec("reset role;set test.employee_session='admin'");
 const serviceMode=()=>db.exec("reset role;set test.employee_session='';set role service_role");
 const createAccount=async (project,login,password,expiry=null)=>
  (await db.query('select public.configure_construction_client_account($1,$2,$3,$4) a',[project,login,password,expiry])).rows[0].a;
 const settingsFor=async project=>(await db.query('select public.get_construction_client_settings($1) cfg',[project])).rows[0].cfg;
 const signIn=async (login,password,key='1'.repeat(64))=>
  (await db.query('select public.construction_client_login($1,$2,$3) response',[login,password,key])).rows[0].response;
 const hashOf=async token=>(await db.query("select encode(extensions.digest($1,'sha256'),'hex') digest",[token])).rows[0].digest;
 const clientSource=async hash=>
  (await db.query("select public.construction_client_sources($1,'https://edmama121212-tech.github.io') data",[hash])).rows[0].data;
 const originalPassword='Fixture-password-123';
 const updatedPassword='Fixture-password-456';
 await check('Only the owner can configure credentials and login RPC is restricted to the gateway',async()=>{
  await db.exec("set test.employee_session='staff';set role anon");
  await assert.rejects(createAccount(ID(1),'project.a',originalPassword),/владельцу приложения/);
  await assert.rejects(signIn('project.a',originalPassword),/permission denied/);
  await assert.rejects(db.query("select public.construction_client_logout($1)",['2'.repeat(64)]),/permission denied/);
  await assert.rejects(db.query('select * from arhittek_client_private.customer_accounts'),/permission denied/);
  await ownerMode();
 });
 await check('Owner-created credentials normalize login and expose no stored hash, password or device grants',async()=>{
  await ownerMode();
  await assert.rejects(createAccount(ID(1),'project.a','short'),/Пароль/);
  await assert.rejects(createAccount(ID(1),'project.a','🧪'.repeat(19)),/Пароль/);
  const account=await createAccount(ID(1),' Project.A ',originalPassword);
  assert.deepEqual(account,{login:'project.a',expires_at:null});
  await assert.rejects(createAccount(ID(2),'project.a',originalPassword),/Логин уже используется/);
  const privateRow=(await db.query('select password_hash from arhittek_client_private.customer_accounts where project_id=$1',[ID(1)])).rows[0];
  assert.ok(privateRow.password_hash && !privateRow.password_hash.includes(originalPassword));
  const grants=(await settingsFor(ID(1))).grants.length;
  await serviceMode();
  const access=await signIn('PROJECT.A',originalPassword);
  assert.deepEqual(Object.keys(access).sort(),['access','expires_at','scope_ref']);
  assert.match(access.access,/^[a-f0-9]{64}$/);
  assert.match(access.scope_ref,/^[a-f0-9-]{36}$/);
  assert.equal(access.expires_at,null);
  const source=await clientSource(await hashOf(access.access));
  assert.equal(source.scope_ref,access.scope_ref);
  assert.notEqual(source.scope_ref,ID(1));
  assert.equal(source.project.id,ID(1));
  assert(!JSON.stringify(source).includes('Address B'));
  await assert.rejects(db.query('select * from arhittek_client_private.customer_accounts'),/permission denied/);
  await ownerMode();
  const settings=await settingsFor(ID(1));
  assert.deepEqual(settings.account,account);
  assert.equal(settings.grants.length,grants);
 });
 await check('Incorrect and unknown credentials have the same denial and committed throttle limits',async()=>{
  await serviceMode();
  const expected={error:'access_denied'};
  for(let i=0;i<10;i++){
   assert.deepEqual(await signIn('project.a','wrong-password-1','2'.repeat(64)),expected);
   assert.deepEqual(await signIn('unknown-1','wrong-password-1','2'.repeat(64)),expected);
  }
  for(const name of ['project.a','unknown-1']){
   assert.deepEqual(await signIn(name,'wrong-password-1','3'.repeat(64)),{error:'rate_limited'});
  }
  await ownerMode();
  await db.exec("update arhittek_client_private.customer_login_attempts set window_start=now()-interval '30 minutes'");
 });
 await check('Password reset and logout invalidate device sessions while preserving independent access links',async()=>{
  await ownerMode();
  const directLink=(await db.query('select public.issue_construction_client_grant($1) g',[ID(1)])).rows[0].g;
  await serviceMode();
  const old=await hashOf((await signIn('project.a',originalPassword)).access);
  await ownerMode();
  const deadline=(await db.query("select date_trunc('second',now()+interval '1 day')::text t")).rows[0].t;
  const account=await createAccount(ID(1),'project.a',updatedPassword,deadline);
  await serviceMode();
  await assert.rejects(clientSource(old),/Access denied/);
  assert.deepEqual(await signIn('project.a',originalPassword),{error:'access_denied'});
  const first=await signIn('project.a',updatedPassword);
  const second=await hashOf((await signIn('project.a',updatedPassword)).access);
  const firstHash=await hashOf(first.access);
  assert.equal(first.expires_at,account.expires_at);
  const logout=async hash=>(await db.query('select public.construction_client_logout($1) ok',[hash])).rows[0].ok;
  assert.equal(await logout(firstHash),true);
  assert.equal(await logout(firstHash),false);
  assert.equal(await logout(await hashOf(directLink.access)),false);
  await assert.rejects(clientSource(firstHash),/Access denied/);
  assert.equal((await clientSource(second)).project.id,ID(1));
  assert.equal((await clientSource(await hashOf(directLink.access))).project.id,ID(1));
 });
 await check('Closing an object or revoking its customer account invalidates that object alone',async()=>{
  await ownerMode();
  await createAccount(ID(2),'project.b',originalPassword);
  await serviceMode();
  const first=await hashOf((await signIn('project.a',updatedPassword)).access);
  const second=await hashOf((await signIn('project.b',originalPassword)).access);
  await ownerMode();
  await db.query('update public.projects set status_id=$2 where id=$1',[ID(1),ID(25)]);
  assert.equal((await settingsFor(ID(1))).account,null);
  assert.deepEqual((await settingsFor(ID(2))).account,{login:'project.b',expires_at:null});
  await serviceMode();
  assert.deepEqual(await signIn('project.a',updatedPassword),{error:'access_denied'});
  await assert.rejects(clientSource(first),/Access denied/);
  assert.equal((await clientSource(second)).project.id,ID(2));
  await ownerMode();
  assert.equal((await db.query('select public.revoke_construction_client_account($1) ok',[ID(2)])).rows[0].ok,true);
  await serviceMode();
  await assert.rejects(clientSource(second),/Access denied/);
  await ownerMode();
 });
 const allowedOrigin='https://edmama121212-tech.github.io';
 const discussion=async hash=>
  (await db.query('select public.construction_client_messages($1,$2) messages',[hash,allowedOrigin])).rows[0].messages;
 const postDiscussion=async (hash,id,body,invoice=null)=>
  (await db.query('select public.construction_client_post_message($1,$2,$3,$4,$5) message',[hash,allowedOrigin,id,body,invoice])).rows[0].message;
 const ownerDiscussion=async project=>
  (await db.query('select public.get_construction_client_messages($1) messages',[project])).rows[0].messages;
 const reply=async (project,id,body,invoice=null)=>
  (await db.query('select public.post_construction_client_reply($1,$2,$3,$4) message',[project,id,body,invoice])).rows[0].message;
 const publish=async project=>{
  const {revision}=await settingsFor(project);
  await db.query('select public.configure_construction_client_project($1,true,false,true,$2)',[project,revision]);
 };
 let discussionA,discussionB,legacyDiscussion;
 await check('Only an account session can discuss its own object and approved invoices',async()=>{
  await ownerMode();
  await db.query('update public.projects set status_id=null where id=$1',[ID(1)]);
  await publish(ID(1));
  await createAccount(ID(1),'discussion.a',originalPassword);
  await createAccount(ID(2),'discussion.b',originalPassword);
  const oldLink=(await db.query('select public.issue_construction_client_grant($1) g',[ID(1)])).rows[0].g;
  await db.query(`insert into public.invoices values($1,$2,'INTERNAL',current_date,'Материал',1000,false,null,'Внутренние затраты')`,[ID(28),ID(1)]);
  await db.query(`insert into arhittek_client_private.cost_facts(id,project_id,invoice_id,cost_scope,amount,entry_date,confirmed_by)
    values($1,$2,$3,'company_fee',1000,current_date,$4)`,[ID(29),ID(1),ID(28),ID(9)]);
  await serviceMode();
  legacyDiscussion=await hashOf(oldLink.access);
  discussionA=await hashOf((await signIn('discussion.a',originalPassword)).access);
  discussionB=await hashOf((await signIn('discussion.b',originalPassword)).access);
  const general=await postDiscussion(discussionA,ID(30),'  Вопрос по объекту  ');
  assert.equal(general.body,'Вопрос по объекту');
  assert.equal(general.role,'customer');
  assert.equal(general.invoice_id,null);
  const invoice=await postDiscussion(discussionA,ID(31),'Вопрос по накладной',ID(4));
  assert.equal(invoice.invoice_id,ID(4));
  assert.deepEqual(await postDiscussion(discussionA,ID(31),'Вопрос по накладной',ID(4)),invoice);
  await assert.rejects(postDiscussion(discussionA,ID(31),'Изменённый вопрос',ID(4)),/Сообщение изменилось/);
  await assert.rejects(postDiscussion(discussionA,ID(32),'Чужая накладная',ID(20)),/Access denied/);
  await assert.rejects(postDiscussion(discussionA,ID(33),'Внутренняя накладная',ID(28)),/Access denied/);
  await assert.rejects(postDiscussion(discussionB,ID(34),'Попытка чужой привязки',ID(4)),/Access denied/);
  await assert.rejects(discussion(legacyDiscussion),/Access denied/);
  await assert.rejects(postDiscussion(legacyDiscussion,ID(35),'По старой ссылке'),/Access denied/);
  assert.deepEqual(await discussion(discussionA),[general,invoice]);
  assert.deepEqual(await discussion(discussionB),[]);
 });
 await check('Owner replies stay in the object and staff or anonymous RPCs cannot write',async()=>{
  await ownerMode();
  const answer=await reply(ID(1),ID(36),'Разъяснение компании',ID(4));
  assert.equal(answer.role,'company');
  assert.equal(answer.invoice_id,ID(4));
  await assert.rejects(reply(ID(2),ID(37),'Привязка к чужой накладной',ID(4)),/Access denied/);
  assert.deepEqual(await ownerDiscussion(ID(2)),[]);
  assert.equal((await ownerDiscussion(ID(1))).length,3);
  await db.exec("set test.employee_session='staff';set role anon");
  await assert.rejects(ownerDiscussion(ID(1)),/Administrator session required/);
  await assert.rejects(reply(ID(1),ID(38),'Ответ сотрудника'),/Administrator session required/);
  await assert.rejects(discussion(discussionA),/permission denied/);
  await assert.rejects(postDiscussion(discussionA,ID(39),'Прямой запрос'),/permission denied/);
  await serviceMode();
  await assert.rejects(db.query('select * from arhittek_client_private.discussion_messages'),/permission denied/);
  const rows=await discussion(discussionA);
  assert.deepEqual(rows[2],answer);
  assert.deepEqual(await discussion(discussionB),[]);
  await postDiscussion(discussionB,ID(40),'Вопрос по второму объекту');
 });
 await check('Completion denies discussion and reassignment isolates the replacement customer from prior messages',async()=>{
  await ownerMode();
  await db.query('update public.projects set status_id=$2 where id=$1',[ID(1),ID(25)]);
  await assert.rejects(reply(ID(1),ID(41),'Ответ после завершения'),/Обсуждение объекта закрыто/);
  await serviceMode();
  await assert.rejects(discussion(discussionA),/Access denied/);
  await assert.rejects(postDiscussion(discussionA,ID(42),'После завершения'),/Access denied/);
  assert.deepEqual((await discussion(discussionB)).map(m=>m.id),[ID(40)]);
  await ownerMode();
  await db.query('update public.projects set status_id=null where id=$1',[ID(1)]);
  await publish(ID(1));
  await serviceMode();
  await assert.rejects(discussion(discussionA),/Access denied/);
  await ownerMode();
  assert.equal((await ownerDiscussion(ID(1))).length,3);
  await db.query("update public.projects set client_name='Replacement customer' where id=$1",[ID(1)]);
  await publish(ID(1));
  await createAccount(ID(1),'discussion.replacement',updatedPassword);
  assert.deepEqual(await ownerDiscussion(ID(1)),[]);
  await serviceMode();
  const replacement=await hashOf((await signIn('discussion.replacement',updatedPassword)).access);
  assert.deepEqual(await discussion(replacement),[]);
  await assert.rejects(discussion(discussionA),/Access denied/);
  await assert.rejects(discussion(legacyDiscussion),/Access denied/);
  const posted=await postDiscussion(replacement,ID(43),'Вопрос нового заказчика');
  assert.deepEqual(await discussion(replacement),[posted]);
  assert.deepEqual((await discussion(discussionB)).map(m=>m.id),[ID(40)]);
 });
 const credentials=async project=>(await db.query('select public.get_construction_client_credentials($1) account',[project])).rows[0].account;
 const secretFor=async project=>(await db.query('select password_secret_id from arhittek_client_private.customer_accounts where project_id=$1',[project])).rows[0].password_secret_id;
 const revokeAccount=project=>db.query('select public.revoke_construction_client_account($1)',[project]);
 await check('Only the registered owner can reveal configured credentials, without exposing password or Vault ID in settings',async()=>{
  await ownerMode();
  const secret=await secretFor(ID(1));
  assert.ok(secret);
  const {rows:[{account,headers}]}=await db.query(`
    with response as materialized (select public.get_construction_client_credentials($1) account)
    select account,current_setting('response.headers',true)::jsonb headers from response
  `,[ID(1)]);
  assert.deepEqual(account,{login:'discussion.replacement',password:updatedPassword,expires_at:null});
  assert.ok(headers.some(header=>header['Cache-Control']==='private, no-store'));
  assert.deepEqual((await settingsFor(ID(1))).account,{login:'discussion.replacement',expires_at:null});
  assert.equal(JSON.stringify(await settingsFor(ID(1))).includes(secret),false);
  assert.equal(await credentials(ID(999)),null);
  await db.exec("set test.employee_session='legacy-admin';set role anon");
  assert.equal((await settingsFor(ID(1))).account,null);
  for(const mode of ['legacy-admin','staff','']){
   await db.exec("set test.employee_session='"+mode+"'");
   await assert.rejects(credentials(ID(1)),/владельцу приложения/);
   await assert.rejects(createAccount(ID(1),'unauthorized',originalPassword),/владельцу приложения/);
   await assert.rejects(revokeAccount(ID(1)),/владельцу приложения/);
   await assert.rejects(db.query('select * from vault.decrypted_secrets'),/permission denied/);
  }
  await serviceMode();
  await assert.rejects(credentials(ID(1)),/permission denied/);
  await ownerMode();
  assert.equal((await credentials(ID(2))).password,originalPassword);
 });
 await check('The owner can edit just the login, replace the password and retry a conflicting change atomically',async()=>{
  const secret=await secretFor(ID(1));
  assert.deepEqual(await createAccount(ID(1),'customer.renamed',null),{login:'customer.renamed',expires_at:null});
  assert.equal(await secretFor(ID(1)),secret);
  assert.equal((await credentials(ID(1))).password,updatedPassword);
  await assert.rejects(createAccount(ID(1),'discussion.b',originalPassword),/Логин уже используется/);
  assert.deepEqual(await credentials(ID(1)),{login:'customer.renamed',password:updatedPassword,expires_at:null});
  await serviceMode();
  assert.deepEqual(await signIn('discussion.replacement',updatedPassword),{error:'access_denied'});
  const first=await signIn('customer.renamed',updatedPassword);
  assert.equal((await clientSource(await hashOf(first.access))).project.id,ID(1));
  await ownerMode();
  assert.deepEqual(await createAccount(ID(1),'customer.renamed',originalPassword),{login:'customer.renamed',expires_at:null});
  assert.equal((await credentials(ID(1))).password,originalPassword);
  assert.equal(await secretFor(ID(1)),secret);
  assert.equal((await credentials(ID(2))).password,originalPassword);
  await serviceMode();
  await assert.rejects(clientSource(await hashOf(first.access)),/Access denied/);
  assert.deepEqual(await signIn('customer.renamed',updatedPassword),{error:'access_denied'});
  assert.ok((await signIn('customer.renamed',originalPassword)).access);
  await ownerMode();
 });
 await check('Historic hash-only accounts remain usable and can be changed to a revealable password',async()=>{
  const secret=await secretFor(ID(1));
  await db.query('update arhittek_client_private.customer_accounts set password_secret_id=null where project_id=$1',[ID(1)]);
  await db.query('delete from vault.secrets where id=$1',[secret]);
  assert.deepEqual(await credentials(ID(1)),{login:'customer.renamed',password:null,expires_at:null});
  assert.deepEqual(await createAccount(ID(1),'customer.legacy',null),{login:'customer.legacy',expires_at:null});
  assert.equal((await credentials(ID(1))).password,null);
  await serviceMode();
  assert.ok((await signIn('customer.legacy',originalPassword)).access);
  await ownerMode();
  await createAccount(ID(1),'customer.legacy',updatedPassword);
  assert.equal((await credentials(ID(1))).password,updatedPassword);
  assert.ok(await secretFor(ID(1)));
 });
 const dateMigration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_client_document_entry_date.sql'));
 await check('Invoice entry dates use the Moscow calendar for scoped rows',async()=>{
  await db.exec("alter table public.invoices add column created_at timestamptz default now()");
  await db.query("update public.invoices set created_at='2026-10-18 22:00:00+00',invoice_date=null where id=$1",[ID(4)]);
  await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',dateMigration),'utf8'));
  await serviceMode();
  const scope=await hashOf((await signIn('customer.legacy',updatedPassword)).access);
  const invoiceRows=(await clientSource(scope)).invoices;
  assert.equal(invoiceRows.find(item=>item.id===ID(4)).created_on,'2026-10-19');
  assert.equal(invoiceRows.find(item=>item.id===ID(4)).invoice_date,null);
  assert.ok(invoiceRows.every(item=>item.project_id===ID(1)));
  assert.equal(invoiceRows.some(item=>item.id===ID(20)),false);
  assert.equal((await postDiscussion(scope,ID(106),'Вопрос по накладной без даты документа',ID(4))).invoice_id,ID(4));
  await ownerMode();
 });
 await check('Access expiry, explicit revocation and completion preserve only the intended secrets',async()=>{
  const ownSecret=await secretFor(ID(1)),otherSecret=await secretFor(ID(2));
  await db.query("update arhittek_client_private.customer_accounts set expires_at=now()-interval '1 day' where project_id=$1",[ID(1)]);
  assert.equal((await credentials(ID(1))).password,updatedPassword);
  await serviceMode();
  assert.deepEqual(await signIn('customer.legacy',updatedPassword),{error:'access_denied'});
  await ownerMode();
  await revokeAccount(ID(1));
  assert.equal(await credentials(ID(1)),null);
  assert.equal(await secretFor(ID(1)),null);
  await assert.rejects(createAccount(ID(1),'customer.legacy',null),/Задайте пароль/);
  assert.equal((await db.query('select exists(select 1 from vault.secrets where id=$1) present',[ownSecret])).rows[0].present,false);
  assert.equal(await secretFor(ID(2)),otherSecret);
  await db.query('update public.projects set status_id=$2 where id=$1',[ID(2),ID(25)]);
  assert.equal(await credentials(ID(2)),null);
  assert.equal((await db.query('select count(*)::int n from vault.secrets')).rows[0].n,0);
 });
 const loginOnly=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_customer_login_only.sql'));
 const clientDocument=(hash,id=documentId)=>db.query('select public.construction_client_document($1,$2,$3) d',[hash,allowedOrigin,id]);
 const previewFor=async project=>(await db.query('select public.issue_construction_client_preview($1) p',[project])).rows[0].p;
 const setStaffHeader=token=>db.query("select set_config('request.headers',$1,false)",[JSON.stringify(token?{'x-session-token':token}:{})]);
 const ownerSession='a'.repeat(64);
 let oldLinkHash,oldSessionHash,activeAccountHash;
 await check('Login-only migration ends prior sessions and removes the public link mint',async()=>{
  await ownerMode();
  await createAccount(ID(1),'customer.login-only',originalPassword);
  const previous=(await db.query('select public.issue_construction_client_grant($1) g',[ID(1)])).rows[0].g;
  oldLinkHash=await hashOf(previous.access);
  await serviceMode();
  oldSessionHash=await hashOf((await signIn('customer.login-only',originalPassword)).access);
  assert.equal((await clientSource(oldLinkHash)).project.id,ID(1));
  assert.equal((await clientSource(oldSessionHash)).project.id,ID(1));
  await ownerMode();
  await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',loginOnly),'utf8'));
  for(const role of ['anon','authenticated','service_role']){
    const {rows:[{allowed}]}=await db.query("select has_function_privilege($1,'public.issue_construction_client_grant(uuid,timestamptz)','execute') allowed",[role]);
    assert.equal(allowed,false);
  }
  assert.deepEqual((await settingsFor(ID(1))).account,{login:'customer.login-only',expires_at:null});
  await serviceMode();
  for(const hash of [oldLinkHash,oldSessionHash]){
    await assert.rejects(clientSource(hash),/Access denied/);
    await assert.rejects(clientDocument(hash),/Access denied/);
    await assert.rejects(discussion(hash),/Access denied/);
  }
  assert.deepEqual(await signIn('customer.login-only',updatedPassword),{error:'access_denied'});
  const access=await signIn('customer.login-only',originalPassword);
  activeAccountHash=await hashOf(access.access);
  assert.equal((await clientSource(activeAccountHash)).scope_ref,access.scope_ref);
  assert.equal((await clientDocument(activeAccountHash)).rows[0].d.id,documentId);
 });
 await check('The grant gate rejects legacy links even if a privileged writer could still mint one',async()=>{
  await ownerMode();
  const legacy=(await db.query('select public.issue_construction_client_grant($1) g',[ID(1)])).rows[0].g;
  const hash=await hashOf(legacy.access);
  await serviceMode();
  await assert.rejects(clientSource(hash),/Access denied/);
  await assert.rejects(clientDocument(hash),/Access denied/);
 });
 await check('Preview issuance and reads require the same live owner session',async()=>{
  await ownerMode();
  await setStaffHeader(null);
  await assert.rejects(previewFor(ID(1)),/Access denied/);
  await setStaffHeader(ownerSession);
  await db.exec("set test.employee_session='legacy-admin';set role anon");
  await assert.rejects(previewFor(ID(1)),/владельцу приложения/);
  await db.exec("set test.employee_session='admin'");
  await assert.rejects(previewFor(ID(2)),/Project is not published/);
  const preview=await previewFor(ID(1));
  assert.deepEqual(Object.keys(preview).sort(),['access','expires_at','grant_id','scope_ref']);
  const hash=await hashOf(preview.access);
  await serviceMode();
  await setStaffHeader(null);
  await assert.rejects(clientSource(hash),/Access denied/);
  await assert.rejects(clientDocument(hash),/Access denied/);
  await db.exec("set test.employee_session='admin'");
  await setStaffHeader('b'.repeat(64));
  await assert.rejects(clientSource(hash),/Access denied/);
  await setStaffHeader(ownerSession);
  const source=await clientSource(hash);
  assert.equal(source.project.id,ID(1));
  assert.equal(source.scope_ref,preview.scope_ref);
  assert.equal((await clientDocument(hash)).rows[0].d.id,documentId);
  await assert.rejects(clientDocument(hash,ID(999)),/Access denied/);
  await assert.rejects(clientSource(activeAccountHash),/Access denied/);
  await assert.rejects(discussion(hash),/Access denied/);
  await assert.rejects(postDiscussion(hash,ID(108),'Предпросмотр доступен только для чтения'),/Access denied/);
  await db.exec("set test.employee_session='legacy-admin'");
  await assert.rejects(clientSource(hash),/владельцу приложения/);
  await db.exec("set test.employee_session=''");
  await assert.rejects(clientSource(hash),/владельцу приложения/);
  await setStaffHeader(null);
  assert.equal((await clientSource(activeAccountHash)).project.id,ID(1));
  await ownerMode();
  const ticket=(await db.query(
    'select account_project_id,preview_session_digest,expires_at-created_at=interval \'5 minutes\' as expires_in_five from arhittek_client_private.grants where id=$1',
    [preview.grant_id]
  )).rows[0];
  assert.deepEqual(ticket,{account_project_id:null,preview_session_digest:await hashOf(ownerSession),expires_in_five:true});
  await db.query('select public.revoke_construction_client_grant($1)',[preview.grant_id]);
  await serviceMode();
  await setStaffHeader(ownerSession);
  await db.exec("set test.employee_session='admin'");
  await assert.rejects(clientSource(hash),/Access denied/);
  await setStaffHeader(null);
 });
 const changeFee=async(project,terms,op,revision)=>(await db.query(
  "select public.confirm_financial_operation('set_site_fee_terms',$1,$2,$3) j",
  [{project_id:project,...terms},ID(op),revision]
 )).rows[0].j;
 await check('Fee terms migration wraps the finance journal and restricts writes to the registered owner',async()=>{
  await ownerMode();
  // Use the existing portal and owner permissions with an isolated journal fixture.
  await db.exec(`
    alter table arhittek_finance.settings add column revision bigint not null default 9;
    create table arhittek_finance.workspace_requests(id uuid primary key,request jsonb,revision bigint,actor uuid);
    create table arhittek_finance.plan_history(request_id uuid,entity text,before_value jsonb,after_value jsonb,actor uuid);
    create function arhittek_finance.actor() returns uuid language plpgsql as $$declare actor_id uuid; begin
      select employee_id into actor_id from public.current_session_employee() where is_admin;
      if actor_id is null then raise insufficient_privilege using message='Finance requires owner'; end if;
      return actor_id;
    end$$;
    create function arhittek_finance.construction_readonly(p_id uuid) returns boolean language sql stable as $$
      select exists(select 1 from public.projects p join public.categories c on c.id=p.category_id
        join public.departments d on d.id=c.department_id where p.id=p_id and d.name='Строительный отдел')
    $$;
    create function arhittek_finance.money(n numeric) returns numeric language plpgsql as $$begin
      if abs(n)>1000000000000 or n<>round(n,2) then raise invalid_parameter_value; end if; return n;
    end$$;
    create function arhittek_finance.workspace() returns jsonb language plpgsql security definer as $$begin
      perform arhittek_finance.actor();
      return jsonb_build_object('construction_fee_agreements',
        (select coalesce(jsonb_object_agg(project_id,agreed_amount),'{}') from arhittek_finance.construction_fee_agreements));
    end$$;
    create function arhittek_finance.command(cmd text,p jsonb,op uuid,expected bigint)
    returns jsonb language sql as $$select jsonb_build_object('prior_command',cmd)$$;
    create function public.confirm_financial_operation(p_command text,p_payload jsonb,p_operation uuid,p_revision bigint)
    returns jsonb language sql as $$select arhittek_finance.command(p_command,p_payload,p_operation,p_revision)$$;
    create function public.get_financial_journal() returns jsonb language sql security definer as $$
      select jsonb_build_object('revision',revision,'workspace',arhittek_finance.workspace())
        from arhittek_finance.settings where singleton
    $$;
    grant usage on schema arhittek_finance to anon;
  `);
  const migration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_fee_terms.sql'));
  await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',migration),'utf8'));
  const legacy=(await db.query("select public.confirm_financial_operation('set_site_fee_agreement','{}',$1,9) j",[ID(120)])).rows[0].j;
  assert.deepEqual(legacy,{prior_command:'set_site_fee_agreement'});
  await db.exec("set test.employee_session='legacy-admin';set role anon");
  await assert.rejects(changeFee(ID(1),{mode:'percent',rate:20},121,9),/доступны только владельцу/);
  await assert.rejects(db.query('select * from arhittek_finance.construction_fee_percentage_terms'),/permission denied/);
  await assert.rejects(db.query("select arhittek_finance.command_before_site_fee_terms('set_site_fee_agreement','{}',$1,9)",[ID(122)]),/permission denied/);
 });
 await check('Switching published terms updates the rate atomically and preserves receipts and grants',async()=>{
  await ownerMode();
  const beforePublication=await settingsFor(ID(1));
  await db.query('select public.configure_construction_client_project($1,true,true,true,$2)',[ID(1),beforePublication.revision]);
  const basePublication=await settingsFor(ID(1));
  const oldProject=(await db.query('select fee_percent,updated_at from public.projects where id=$1',[ID(1)])).rows[0];
  assert.equal(Number(oldProject.fee_percent),15);
  const current=await changeFee(ID(1),{mode:'percent',rate:22.25},123,9);
  assert.equal(current.revision,10);
  assert.deepEqual(current.workspace.construction_fee_agreements,{});
  assert.deepEqual(current.workspace.construction_fee_percentage_terms,{[ID(1)]:22.25});
  assert((await db.query('select updated_at from public.projects where id=$1',[ID(1)])).rows[0].updated_at>oldProject.updated_at);
  const settings=await settingsFor(ID(1));
  assert.equal(settings.revision,basePublication.revision+1);
  assert.equal(settings.cost_facts_complete,true);
  assert.equal(settings.cash_history_complete,true);
  assert.equal((await changeFee(ID(1),{mode:'percent',rate:22.25},123,9)).revision,10);
  await assert.rejects(changeFee(ID(1),{mode:'percent',rate:15},123,10),/уже подтверждена/);
  await assert.rejects(changeFee(ID(1),{mode:'percent',rate:15},124,9),/Данные изменились/);
  await serviceMode();
  const currentSnapshot=await clientSource(activeAccountHash);
  assert.equal(currentSnapshot.contract.company_fee_rate,22.25);
  assert.deepEqual(currentSnapshot.accounting,{received:115000,spent:105000,remaining:10000,fee_from_budget:5000,fee_paid:35000,fee_agreed:null});
  await ownerMode();
  await db.query('update public.invoices set amount=amount+1 where id=$1',[ID(4)]);
  const fixed=await changeFee(ID(1),{mode:'fixed',amount:0},125,10);
  assert.equal(fixed.revision,11);
  assert.deepEqual(fixed.workspace.construction_fee_agreements,{[ID(1)]:0});
  assert.deepEqual(fixed.workspace.construction_fee_percentage_terms,{});
  assert.equal((await settingsFor(ID(1))).cost_facts_complete,false);
  await serviceMode();
  assert.deepEqual((await clientSource(activeAccountHash)).accounting,{...currentSnapshot.accounting,fee_agreed:0});
  await ownerMode();
  assert.equal((await settingsFor(ID(1))).saved_markup_percent,22.25);
  const zero=await changeFee(ID(1),{mode:'percent',rate:0},126,11);
  assert.deepEqual(zero.workspace.construction_fee_agreements,{});
  assert.deepEqual(zero.workspace.construction_fee_percentage_terms,{[ID(1)]:0});
  await serviceMode();
  const zeroSnapshot=await clientSource(activeAccountHash);
  assert.equal(zeroSnapshot.contract.company_fee_rate,0);
  assert.equal(zeroSnapshot.costFactsComplete,false);
  assert.deepEqual(zeroSnapshot.accounting,currentSnapshot.accounting);
 });
 await check('A fixed agreement supports publication without a prior rate and rejects invalid terms',async()=>{
  await ownerMode();
  const draft=ID(130);
  await db.query('insert into public.projects(id,name,category_id) values($1,$2,$3)',[draft,'Fixed fixture',ID(11)]);
  for(const rate of [100.01,-1,14.555,'20']){
    await assert.rejects(changeFee(draft,{mode:'percent',rate},131,12),/Укажите процент/);
  }
  await assert.rejects(changeFee(draft,{mode:'fixed',amount:-1},131,12),/не может быть отрицательным/);
  await assert.rejects(changeFee(draft,{mode:'fixed',amount:1,rate:5},131,12),/фиксированную сумму/);
  await assert.rejects(changeFee(ID(999),{mode:'fixed',amount:1},131,12),/объект недоступен/);
  const fixed=await changeFee(draft,{mode:'fixed',amount:32000.50},132,12);
  assert.equal(fixed.workspace.construction_fee_agreements[draft],32000.50);
  assert.equal((await settingsFor(draft)).saved_markup_percent,0);
  assert.equal((await settingsFor(draft)).published,false);
  const published=(await db.query('select public.configure_construction_client_project($1,true,false,true,0) c',[draft])).rows[0].c;
  assert.equal(published.published,true);
 });
 const unread=async()=>(await db.query('select public.list_construction_client_unread() counts')).rows[0].counts;
 const mark=async(project,ids)=>(await db.query('select public.mark_construction_client_comments_read($1,$2::uuid[]) result',[project,ids])).rows[0].result;
 const unreadCount=(project,count)=>({project_id:project,unread_count:count});
 let notifyA,notifyB;
 await check('Unread alerts initialize empty while earlier object discussions remain readable',async()=>{
  await ownerMode();
  assert((await ownerDiscussion(ID(2))).length>0);
  const migration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_customer_unread.sql'));
  await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',migration),'utf8'));
  assert.deepEqual(await unread(),[]);
  await db.query('update public.projects set status_id=null where id=$1',[ID(2)]);
  await publish(ID(2));
  await createAccount(ID(1),'notice.a',originalPassword);
  await createAccount(ID(2),'notice.b',originalPassword);
  await serviceMode();
  notifyA=await hashOf((await signIn('notice.a',originalPassword)).access);
  notifyB=await hashOf((await signIn('notice.b',originalPassword)).access);
 });
 await check('New object questions and invoice comments each count once and company replies never count',async()=>{
  await serviceMode();
  const question=await postDiscussion(notifyA,ID(140),'Новый вопрос');
  assert.deepEqual(await postDiscussion(notifyA,ID(140),'Новый вопрос'),question);
  await postDiscussion(notifyB,ID(141),'Комментарий к накладной',ID(20));
  await ownerMode();
  await reply(ID(1),ID(142),'Ответ владельца');
  assert.deepEqual(await unread(),[unreadCount(ID(1),1),unreadCount(ID(2),1)]);
 });
 await check('Reading rendered IDs preserves newer questions and never clears another object',async()=>{
  await ownerMode();
  const renderedIds=(await ownerDiscussion(ID(1))).map(m=>m.id);
  await serviceMode();
  await postDiscussion(notifyA,ID(143),'Вопрос во время чтения');
  await ownerMode();
  // Another insert can become visible after the owner's load even with an earlier timestamp.
  await db.query("update arhittek_client_private.discussion_messages set created_at=now()-interval '1 second' where id=$1",[ID(143)]);
  assert.deepEqual(await mark(ID(1),renderedIds.concat(ID(141))),unreadCount(ID(1),1));
  assert.deepEqual(await mark(ID(1),renderedIds),unreadCount(ID(1),1));
  assert.deepEqual(await unread(),[unreadCount(ID(1),1),unreadCount(ID(2),1)]);
  assert.deepEqual(await mark(ID(1),[ID(143)]),unreadCount(ID(1),0));
  assert.deepEqual(await unread(),[unreadCount(ID(2),1)]);
 });
 await check('Only the registered owner can read or clear alerts and receipts remain owner-specific',async()=>{
  for(const session of ['', 'staff', 'legacy-admin']){
   await db.query("select set_config('test.employee_session',$1,false)",[session]);
   await db.exec('set role anon');
   await assert.rejects(unread(),/Действие доступно владельцу/);
   await assert.rejects(mark(ID(2),[ID(141)]),/Действие доступно владельцу/);
   await db.exec('reset role');
  }
  await ownerMode();
  await db.query("insert into public.employees values($1,'Second fixture owner')",[ID(105)]);
  await db.query('update arhittek_security.app_owner set employee_id=$1 where singleton',[ID(105)]);
  try{
   await db.exec("set test.employee_session='legacy-admin';set role anon");
   assert.deepEqual(await unread(),[unreadCount(ID(1),2),unreadCount(ID(2),1)]);
  }finally{
   await db.exec('reset role');
   await db.query('update arhittek_security.app_owner set employee_id=$1 where singleton',[ID(9)]);
  }
  await ownerMode();
  assert.deepEqual(await unread(),[unreadCount(ID(2),1)]);
  await serviceMode();
  await assert.rejects(unread(),/permission denied/);
  await assert.rejects(db.query('select * from arhittek_client_private.discussion_read_receipts'),/permission denied/);
 });
 await check('Unread alerts for an earlier customer never resurface after reassignment',async()=>{
  await ownerMode();
  await db.query("update public.projects set client_name='Next fixture customer' where id=$1",[ID(2)]);
  assert.deepEqual(await unread(),[]);
  await publish(ID(2));
  await createAccount(ID(2),'notice.next',updatedPassword);
  await serviceMode();
  const next=await hashOf((await signIn('notice.next',updatedPassword)).access);
  assert.deepEqual(await discussion(next),[]);
  await assert.rejects(discussion(notifyB),/Access denied/);
  await ownerMode();
  assert.deepEqual(await mark(ID(2),[ID(141)]),unreadCount(ID(2),0));
  assert.deepEqual(await unread(),[]);
 });
 await check('Owner push queues new and migration-gap messages once and retries an expired lease',async()=>{
  await ownerMode();
  await db.exec(`
   alter table public.employees add column active boolean default true,add column deleted_at timestamptz;
   create table public.push_subscriptions(id bigint primary key,employee_id uuid not null,endpoint text,p256dh text,auth text);
   insert into public.push_subscriptions values(91,'${ID(9)}','https://fcm.googleapis.com/fcm/send/fixture','key','auth'),
     (92,'${ID(105)}','https://fcm.googleapis.com/fcm/send/other','key','auth');
  `);
  const migration=fs.readdirSync(path.join(ROOT,'supabase/migrations')).find(name=>name.endsWith('_construction_discussion_owner_push.sql'));
  await db.exec(fs.readFileSync(path.join(ROOT,'supabase/migrations',migration),'utf8'));
  const claim=async(id,key=null)=>(await db.query('select public.claim_construction_client_push($1,$2) job',[id,key])).rows[0].job;
  const finish=async(id,delivery,status)=>(await db.query('select public.finish_construction_client_push($1,$2,$3,$4) ok',[id,delivery.id,delivery.lease,status])).rows[0].ok;
  const eventIds=(await db.query('select message_id from arhittek_client_private.discussion_push_events order by message_id')).rows.map(row=>row.message_id);
  assert.deepEqual(eventIds,[ID(140),ID(143)]);
  await serviceMode();
  const general=await postDiscussion(notifyA,ID(150),'Очередь уведомлений');
  assert.deepEqual(await postDiscussion(notifyA,ID(150),'Очередь уведомлений'),general);
  await postDiscussion(notifyA,ID(151),'Вопрос по накладной',ID(4));
  assert.equal(await claim(ID(150),'a'.repeat(64)),null);
  const job=await claim(ID(150));
  assert.equal(job.project_id,ID(1));
  assert.deepEqual(job.deliveries.map(row=>row.id),['91']);
  assert.equal(await claim(ID(150)),null);
  const delivery=job.deliveries[0];
  await ownerMode();
  await db.query("update arhittek_client_private.discussion_push_deliveries set available_at=now()-interval '1 second' where message_id=$1",[ID(150)]);
  const {dispatch_key}= (await db.query('select dispatch_key from arhittek_client_private.discussion_push_events where message_id=$1',[ID(150)])).rows[0];
  await serviceMode();
  const retry=(await claim(ID(150),dispatch_key)).deliveries[0];
  assert.notEqual(retry.lease,delivery.lease);
  assert.equal(await finish(ID(150),delivery,'sent'),false);
  assert.equal(await finish(ID(150),retry,'sent'),true);
  assert.equal(await claim(ID(150)),null);
  assert.equal((await claim(ID(151)).then(result=>result.project_id)),ID(1));
  await ownerMode();
  await db.exec('set role anon');
  await assert.rejects(claim(ID(151)),/permission denied/);
  await ownerMode();
 });
 await db.close();for(const c of checks)console.log((c.pass?'PASS ':'FAIL ')+c.name+(c.pass?'':'\n'+c.error));console.log(JSON.stringify({passed:checks.filter(c=>c.pass).length,total:checks.length}));if(checks.some(c=>!c.pass))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});
