begin;

-- The event stores identifiers only. An insert retry with the same message ID
-- has no AFTER INSERT event, and a company reply never enters this queue.
create table arhittek_client_private.discussion_push_events (
  message_id uuid primary key references arhittek_client_private.discussion_messages(id) on delete cascade,
  dispatch_key text not null default encode(extensions.gen_random_bytes(32),'hex')
    check (dispatch_key ~ '^[a-f0-9]{64}$'),
  queued_at timestamptz not null default clock_timestamp(),
  wake_at timestamptz not null default clock_timestamp()
);

create table arhittek_client_private.discussion_push_deliveries (
  message_id uuid not null references arhittek_client_private.discussion_push_events(message_id) on delete cascade,
  subscription_id bigint not null references public.push_subscriptions(id) on delete cascade,
  available_at timestamptz not null default clock_timestamp(),
  attempts smallint not null default 0 check (attempts between 0 and 4),
  lease uuid,
  done boolean not null default false,
  primary key (message_id,subscription_id)
);

create index discussion_push_wake on arhittek_client_private.discussion_push_events(wake_at,queued_at);
alter table arhittek_client_private.discussion_push_events enable row level security;
alter table arhittek_client_private.discussion_push_deliveries enable row level security;
revoke all on arhittek_client_private.discussion_push_events,arhittek_client_private.discussion_push_deliveries
  from public,anon,authenticated,service_role;

create function arhittek_client_private.queue_discussion_push(p_message_id uuid) returns void
language plpgsql security definer set search_path='' as $fn$
begin
  insert into arhittek_client_private.discussion_push_events(message_id) values(p_message_id) on conflict do nothing;
  if not found then return; end if;
  insert into arhittek_client_private.discussion_push_deliveries(message_id,subscription_id)
    select p_message_id,s.id
    from public.push_subscriptions s
    join arhittek_security.app_owner o on o.singleton and o.employee_id=s.employee_id
    join public.employees e on e.id=o.employee_id
    where e.deleted_at is null and coalesce(e.active,true);
end
$fn$;
revoke all on function arhittek_client_private.queue_discussion_push(uuid) from public,anon,authenticated,service_role;

create function arhittek_client_private.enqueue_discussion_push() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  perform arhittek_client_private.queue_discussion_push(new.message_id);
  return new;
end
$fn$;
revoke all on function arhittek_client_private.enqueue_discussion_push() from public,anon,authenticated,service_role;

create trigger enqueue_customer_discussion_push
after insert on arhittek_client_private.discussion_notice_events
for each row
execute function arhittek_client_private.enqueue_discussion_push();

-- Cover messages committed after unread tracking was installed while the push
-- migration was still pending. The notice table itself has no historic backfill.
do $seed$
begin
  perform arhittek_client_private.queue_discussion_push(n.message_id)
  from arhittek_client_private.discussion_notice_events n
  join arhittek_client_private.discussion_messages m on m.id=n.message_id and m.role='customer'
  join arhittek_client_private.discussion_threads t on t.project_id=m.project_id and t.scope_id=m.scope_id
  join arhittek_client_private.project_settings ps on ps.project_id=m.project_id and ps.published
  join public.projects p on p.id=m.project_id and p.deleted_at is null
  left join public.statuses st on st.id=p.status_id
  where st.name is distinct from 'Завершён' and m.created_at>clock_timestamp()-interval '1 day';
end
$seed$;

-- The customer gateway claims after a successful, validated message reply.
-- Recovery requests require the dispatch nonce in addition to the service-role boundary.
create function public.claim_construction_client_push(p_message_id uuid,p_dispatch_key text) returns jsonb
language sql volatile security definer set search_path='' as $fn$
  with candidates as (
    select d.message_id,d.subscription_id,m.project_id
    from arhittek_client_private.discussion_push_events event
    join arhittek_client_private.discussion_push_deliveries d on d.message_id=event.message_id
    join arhittek_client_private.discussion_messages m on m.id=event.message_id and m.role='customer'
    join arhittek_client_private.discussion_threads t on t.project_id=m.project_id and t.scope_id=m.scope_id
    join arhittek_client_private.project_settings ps on ps.project_id=m.project_id and ps.published
    join public.projects p on p.id=m.project_id and p.deleted_at is null
    left join public.statuses st on st.id=p.status_id
    join public.push_subscriptions s on s.id=d.subscription_id
    join arhittek_security.app_owner o on o.singleton and o.employee_id=s.employee_id
    join public.employees e on e.id=o.employee_id and e.deleted_at is null and coalesce(e.active,true)
    where event.message_id=p_message_id
      and st.name is distinct from 'Завершён'
      and (p_dispatch_key is null or event.dispatch_key=p_dispatch_key)
      and event.queued_at>clock_timestamp()-interval '1 day'
      and d.available_at<=clock_timestamp() and not d.done and d.attempts<4
    order by d.subscription_id
    for update of d skip locked
    limit 20
  ), claimed as (
    update arhittek_client_private.discussion_push_deliveries d
    set attempts=d.attempts+1,lease=gen_random_uuid(),available_at=clock_timestamp()+interval '2 minutes'
    from candidates c where d.message_id=c.message_id and d.subscription_id=c.subscription_id
    returning d.subscription_id,d.lease,c.project_id
  )
  select jsonb_build_object('project_id',c.project_id,'deliveries',
    jsonb_agg(jsonb_build_object('id',s.id::text,'lease',c.lease,'endpoint',s.endpoint,'p256dh',s.p256dh,'auth',s.auth)))
  from claimed c join public.push_subscriptions s on s.id=c.subscription_id
  group by c.project_id
$fn$;

create function public.finish_construction_client_push(p_message_id uuid,p_subscription_id bigint,p_lease uuid,p_status text) returns boolean
language plpgsql volatile security definer set search_path='' as $fn$
begin
  if p_status is null or p_status not in ('sent','unavailable','retry') then return false; end if;
  update arhittek_client_private.discussion_push_deliveries
  set done=(p_status<>'retry' or attempts>=4),lease=null,
      available_at=clock_timestamp()+make_interval(secs=>30*attempts)
  where message_id=p_message_id and subscription_id=p_subscription_id and lease=p_lease and not done;
  return found;
end
$fn$;

revoke all on function public.claim_construction_client_push(uuid,text),
  public.finish_construction_client_push(uuid,bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_construction_client_push(uuid,text),
  public.finish_construction_client_push(uuid,bigint,uuid,text) to service_role;

-- Recover a worker interruption or a transient provider error. The nonce reaches
-- only the private queue and the HTTPS recovery request body. No provider secret
-- or service-role JWT needs to be stored in the scheduler command.
create function arhittek_client_private.wake_discussion_push() returns void
language plpgsql volatile security definer set search_path='' as $fn$
declare event record;
begin
  for event in
    select q.message_id,q.dispatch_key
    from arhittek_client_private.discussion_push_events q
    join arhittek_client_private.discussion_messages m on m.id=q.message_id
    join arhittek_client_private.discussion_threads t on t.project_id=m.project_id and t.scope_id=m.scope_id
    join arhittek_client_private.project_settings ps on ps.project_id=m.project_id and ps.published
    join public.projects p on p.id=m.project_id and p.deleted_at is null
    left join public.statuses st on st.id=p.status_id
    where q.wake_at<=clock_timestamp() and q.queued_at>clock_timestamp()-interval '1 day'
      and st.name is distinct from 'Завершён'
      and exists(select 1 from arhittek_client_private.discussion_push_deliveries d
        where d.message_id=q.message_id and not d.done and d.attempts<4 and d.available_at<=clock_timestamp())
    order by q.wake_at,q.queued_at
    for update of q skip locked
    limit 20
  loop
    update arhittek_client_private.discussion_push_events
      set wake_at=clock_timestamp()+interval '1 minute' where message_id=event.message_id;
    perform net.http_post(
      url:='https://chbkkoxwzpaghanofvqk.supabase.co/functions/v1/construction-client-portal/push',
      headers:='{"Content-Type":"application/json"}'::jsonb,
      body:=jsonb_build_object('message_id',event.message_id,'dispatch_key',event.dispatch_key),
      timeout_milliseconds:=30000
    );
  end loop;
end
$fn$;
revoke all on function arhittek_client_private.wake_discussion_push() from public,anon,authenticated,service_role;

do $schedule$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null
    and to_regnamespace('net') is not null then
    perform cron.schedule('arhittek-customer-comments-push','* * * * *',
      'select arhittek_client_private.wake_discussion_push()');
  end if;
end
$schedule$;

notify pgrst,'reload schema';
commit;
