'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
(async()=>{
 const db=new PGlite();
 try{
  await db.exec(fs.readFileSync('tests/fixtures/session-security-baseline.sql','utf8'));
  await db.exec("alter table public.tz_references add foreign key(tz_form_id) references public.tz_forms(id) on delete cascade; insert into public.tz_forms(token) values ('revision-test'); insert into public.tz_references(tz_form_id,photo_url) select id,'sample' from public.tz_forms;");
  await db.exec(fs.readFileSync('supabase/migrations/20261214092000_brief_revision.sql','utf8'));
  const submit=async(token,values)=>(await db.query("select revision,answers from public.submit_tz_form($1,$2,'')",[token,JSON.stringify(values)])).rows;
  await db.exec('set role anon');
  assert.equal((await submit('invalid',{_expected_revision:0})).length,0);
  const first=await submit('revision-test',{_expected_revision:0,rooms:3});
  assert.equal(+first[0].revision,1);
  assert.deepEqual(first[0].answers,{rooms:3});
  assert.equal((await submit('revision-test',{_expected_revision:0,rooms:4})).length,0);
  await db.exec('reset role');
  assert.equal((await db.query("update public.tz_forms set answers='{}' where revision=0 returning id")).rows.length,0);
  assert.equal(+(await db.query("update public.tz_forms set answers='{}' where revision=1 returning revision")).rows[0].revision,2);
  assert.equal((await submit('revision-test',{_expected_revision:1,rooms:5})).length,0);
  assert.equal(+(await submit('revision-test',{rooms:6}))[0].revision,3);
  await db.exec('begin; delete from public.tz_forms; rollback;');
  assert.equal((await db.query('select * from public.tz_references')).rows.length,1);
  await db.exec('delete from public.tz_forms');
  assert.equal((await db.query('select * from public.tz_references')).rows.length,0);
  console.log('Brief versions, old clients, scope, stale writes and cascading rollback passed');
 }finally{await db.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
