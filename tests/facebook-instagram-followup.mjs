import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createHandler} from '../supabase/functions/facebook-catalog/handler.mjs';

const page = '1384422664746307';
const sender = '7890000001';
const migration = 'migrations/20261209190000_facebook_instagram_followups.sql';
const readSql = path => readFile(new URL('../supabase/'+path, import.meta.url), 'utf8');

test('only confirmed Messenger deliveries enrol a next-day invite within the original messaging window', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema arhittek_marketing;
      create schema cron;
      create schema net;
      create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint';
      create table net.calls(headers jsonb);
      create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer)
      returns bigint language sql as 'insert into net.calls values($2); select 1::bigint';
    `);
    for (const sql of ['facebook-catalog-private-replies.sql','facebook-messenger-private-replies.sql','facebook-sheet-deliveries.sql',migration]) {
      await db.exec(await readSql(sql));
    }

    const readQueue = () => db.query('select * from arhittek_marketing.facebook_instagram_followups order by sender_id')
      .then(result => result.rows);
    const claim = (mid, who) => db.query(
      'select public.claim_facebook_message_catalog_reply($1,$2,$3,now()) as job', [page,who,mid]
    ).then(result => result.rows[0].job);
    const confirm = (mid, who, lease, receivedAt) => db.query(`
      select public.confirm_facebook_messenger_catalog_delivery($1,$2,$3,'Тест',$4,'test-out',
        now()+interval '48 hours',$5) as done
    `,[page,mid,who,lease,receivedAt]).then(result => result.rows[0].done);
    const dispatch = () => db.exec('select arhittek_marketing.dispatch_facebook_instagram_followups()');

    const now = new Date((await db.query("select date_trunc('second',clock_timestamp()) as ts")).rows[0].ts);
    const first = await claim('test-in-1',sender);
    assert.ok(first.claimed);
    assert.deepEqual(await readQueue(),[]);
    assert.equal(await confirm('test-in-1',sender,first.lease,now.toISOString()),true);
    let [job] = await readQueue();
    assert.equal(Date.parse(job.deadline_at),now.getTime()+24*3600000);
    const due = new Date(job.due_at);
    const moscowDay = date => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(date);
    assert.equal(moscowDay(due),moscowDay(new Date(now.getTime()+24*3600000)));

    const again = await claim('test-in-2',sender);
    assert.ok(again.claimed);
    assert.equal(await confirm('test-in-2',sender,again.lease,new Date().toISOString()),true);
    assert.equal((await readQueue()).length,1);
    assert.equal((await claim('test-in-2',sender)).claimed,false);
    await dispatch();
    assert.equal((await db.query('select * from net.calls')).rows.length,0);

    const other = '7890000002';
    const optingOut = await claim('test-in-3',other);
    await confirm('test-in-3',other,optingOut.lease,now.toISOString());
    await db.query('select public.cancel_facebook_instagram_followups($1,$2)',[page,other]);
    assert.equal((await readQueue()).find(row=>row.sender_id===other).state,'cancelled');

    // Advance the queue on test data only without contacting Meta.
    await db.query("update arhittek_marketing.facebook_instagram_followups set due_at=now()-interval '1 minute' where id=$1",[job.id]);
    await dispatch();
    const headers=(await db.query('select headers from net.calls')).rows[0].headers;
    const ticket=headers['x-arhittek-dispatch'];
    assert.deepEqual(Object.keys(headers).sort(),['Content-Type','x-arhittek-dispatch']);
    const getJobs = (claimPage,claimTicket) => db.query(
      'select public.claim_facebook_instagram_followups($1,$2) as jobs',[claimPage,claimTicket]
    ).then(result=>result.rows[0].jobs);
    assert.deepEqual(await getJobs('999',ticket),[]);
    assert.deepEqual(await getJobs(page,'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'),[]);
    assert.deepEqual((await getJobs(page,ticket)).map(row=>row.id),[job.id]);
    assert.deepEqual(await getJobs(page,ticket),[]);
    assert.equal((await db.query(`
      select public.finish_facebook_instagram_followup($1,$2,$3,'sent','followup-out',null) as done
    `,[page,ticket,job.id])).rows[0].done,true);
    [job] = await readQueue();
    assert.equal(job.sent_mid,'followup-out');

    const denied = (await db.query(`
      select not has_function_privilege('anon','public.claim_facebook_instagram_followups(text,uuid)','execute')
        and not has_table_privilege('anon','arhittek_marketing.facebook_instagram_followups','select') as ok
    `)).rows[0].ok;
    assert.equal(denied,true);
  } finally {
    await db.close();
  }
});

test('worker sends only the validated Instagram invitation and honors the cutoff', async () => {
  const now=Date.parse('2026-12-10T07:00:00Z');
  const ticket='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  const base='https://example.supabase.co/functions/v1/facebook-catalog/instagram-followup';
  const catalogEnv={
    SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fake-role',
    META_APP_SECRET:'fake-secret',FACEBOOK_PAGE_ID:page,FACEBOOK_PAGE_ACCESS_TOKEN:'fake-page-token'
  };
  const sendCalls=[];
  const settled=[];
  const handler=createHandler(catalogEnv,{now:()=>now,send:async(url,request)=>{
    const payload=JSON.parse(request.body);
    if(url.endsWith('/claim_facebook_instagram_followups')){
      if(payload.p_ticket!==ticket) return Response.json([]);
      return Response.json([
        {id:'eligible',sender_id:sender,deadline_at:new Date(now+3600000).toISOString()},
        {id:'expired',sender_id:'7890000002',deadline_at:new Date(now).toISOString()}
      ]);
    }
    if(url.endsWith('/finish_facebook_instagram_followup')){
      settled.push(payload);
      return Response.json(true);
    }
    assert.ok(url.startsWith('https://graph.facebook.com/'));
    sendCalls.push(payload);
    return Response.json({message_id:'test-invitation'});
  }});
  const run = headers => handler(new Request(base,{method:'POST',headers}));
  assert.equal((await run({})).status,403);
  assert.equal((await run({'x-arhittek-dispatch':'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'})).status,403);
  assert.deepEqual(sendCalls,[]);
  assert.equal((await run({'x-arhittek-dispatch':ticket})).status,200);
  assert.equal(sendCalls.length,1);
  assert.equal(sendCalls[0].recipient.id,sender);
  assert.equal(sendCalls[0].messaging_type,'UPDATE');
  assert.match(sendCalls[0].message.attachment.payload.text,/Подпишитесь/u);
  assert.deepEqual(sendCalls[0].message.attachment.payload.buttons,[
    {type:'web_url',title:'Открыть Instagram',url:'https://www.instagram.com/arhittek.plans/'}
  ]);
  assert.equal(settled.find(item=>item.p_id==='expired').p_state,'expired');
  assert.equal(settled.find(item=>item.p_id==='eligible').p_message,'test-invitation');
});
