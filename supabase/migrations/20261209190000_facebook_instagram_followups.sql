create table if not exists arhittek_marketing.facebook_instagram_followups (
  id uuid primary key default gen_random_uuid(),
  page_id text not null,
  sender_id text not null,
  send_on date not null,
  due_at timestamptz not null,
  deadline_at timestamptz not null,
  state text not null default 'pending'
    check (state in ('pending','sending','sent','failed','expired','uncertain','cancelled')),
  dispatch_hash bytea,
  dispatched_at timestamptz,
  sent_mid text,
  last_error text,
  updated_at timestamptz not null default now(),
  unique (page_id, sender_id, send_on)
);
create index if not exists facebook_instagram_followups_pending
  on arhittek_marketing.facebook_instagram_followups (due_at) where state='pending';

create table if not exists arhittek_marketing.facebook_instagram_optouts (
  page_id text not null,
  sender_id text not null,
  primary key (page_id, sender_id)
);
alter table arhittek_marketing.facebook_instagram_followups enable row level security;
alter table arhittek_marketing.facebook_instagram_optouts enable row level security;
revoke all on arhittek_marketing.facebook_instagram_followups, arhittek_marketing.facebook_instagram_optouts
  from public, anon, authenticated;

-- Confirm the catalogue and enrol its recipient in the same transaction.
-- Private replies to comments continue through confirm_facebook_report_delivery.
create or replace function public.confirm_facebook_messenger_catalog_delivery(
  p_page text,p_event text,p_sender text,p_text text,p_lease uuid,
  p_message text,p_expires_at timestamptz,p_inbound_at timestamptz
) returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp
as $fn$
declare
  delivered_at timestamptz:=clock_timestamp();
  next_day date:=((delivered_at at time zone 'Europe/Moscow')::date + 1);
  next_midnight timestamptz:=(next_day::timestamp at time zone 'Europe/Moscow');
  deadline timestamptz;
  due timestamptz;
begin
  if not public.confirm_facebook_report_delivery(
    p_page,'messenger',p_event,p_sender,p_text,p_lease,p_message,p_expires_at
  ) then return false; end if;
  if p_page is distinct from '1384422664746307' or p_inbound_at is null then return true; end if;

  -- Serialize opt-out and enrolment for this conversation.
  perform pg_advisory_xact_lock(hashtextextended('facebook-instagram:'||p_page||':'||p_sender,0));
  if exists(select 1 from arhittek_marketing.facebook_instagram_optouts
    where page_id=p_page and sender_id=p_sender) then return true; end if;

  deadline:=least(least(p_inbound_at,delivered_at)+interval '24 hours', next_midnight+interval '1 day');
  if deadline<=next_midnight+interval '20 seconds' then return true; end if;
  due:=greatest(next_midnight,least(next_midnight+interval '10 hours', deadline-interval '30 minutes'));
  insert into arhittek_marketing.facebook_instagram_followups as f (page_id,sender_id,send_on,due_at,deadline_at)
    values (p_page,p_sender,next_day,due,deadline)
    on conflict (page_id,sender_id,send_on) do update
      set deadline_at=greatest(f.deadline_at,excluded.deadline_at)
      where f.state='pending';
  return true;
end
$fn$;

create or replace function public.cancel_facebook_instagram_followups(p_page text,p_sender text)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp
as $fn$
begin
  if p_page is distinct from '1384422664746307' or coalesce(p_sender,'') !~ '^[0-9]{1,100}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('facebook-instagram:'||p_page||':'||p_sender,0));
  insert into arhittek_marketing.facebook_instagram_optouts(page_id,sender_id)
    values(p_page,p_sender) on conflict do nothing;
  update arhittek_marketing.facebook_instagram_followups
    set state='cancelled',dispatch_hash=null,updated_at=clock_timestamp()
    where page_id=p_page and sender_id=p_sender and state='pending';
  return true;
end
$fn$;

-- A dispatch ticket authorizes only the due jobs selected by the database.
-- The HTTP request never carries a Meta or Supabase credential.
create or replace function arhittek_marketing.dispatch_facebook_instagram_followups()
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp
as $fn$
declare
  tick timestamptz:=clock_timestamp();
  ticket uuid:=gen_random_uuid();
  picked integer;
begin
  update arhittek_marketing.facebook_instagram_followups
    set state='uncertain',last_error='Delivery needs reconciliation',updated_at=tick
    where state='sending' and updated_at<tick-interval '2 minutes';
  update arhittek_marketing.facebook_instagram_followups
    set state='expired',dispatch_hash=null,updated_at=tick
    where state='pending' and deadline_at<=tick+interval '20 seconds';

  with batch as (
    select id from arhittek_marketing.facebook_instagram_followups
      where state='pending' and due_at<=tick
        and (dispatch_hash is null or dispatched_at<tick-interval '2 minutes')
      order by due_at,id limit 20 for update skip locked
  )
  update arhittek_marketing.facebook_instagram_followups f
    set dispatch_hash=sha256(convert_to(ticket::text,'UTF8')),dispatched_at=tick
    from batch where f.id=batch.id;
  get diagnostics picked=row_count;
  if picked>0 then
    perform net.http_post(
      url:='https://chbkkoxwzpaghanofvqk.supabase.co/functions/v1/facebook-catalog/instagram-followup',
      headers:=jsonb_build_object('Content-Type','application/json','x-arhittek-dispatch',ticket::text),
      body:='{}'::jsonb,timeout_milliseconds:=45000
    );
  end if;
end
$fn$;

create or replace function public.claim_facebook_instagram_followups(p_page text,p_ticket uuid)
returns jsonb language sql security definer set search_path=pg_catalog,pg_temp
as $fn$
  with claimed as (
    update arhittek_marketing.facebook_instagram_followups
      set state='sending',updated_at=clock_timestamp()
      where page_id=p_page and page_id='1384422664746307'
        and dispatch_hash=sha256(convert_to(p_ticket::text,'UTF8'))
        and dispatched_at>=clock_timestamp()-interval '2 minutes'
        and state='pending' and due_at<=clock_timestamp()
        and deadline_at>clock_timestamp()+interval '20 seconds'
      returning id,sender_id,deadline_at
  )
  select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) from claimed;
$fn$;

create or replace function public.finish_facebook_instagram_followup(
  p_page text,p_ticket uuid,p_id uuid,p_state text,p_message text,p_error text
) returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp
as $fn$
begin
  if p_state is null or p_state not in ('pending','sent','failed','expired','uncertain')
     or (p_state='sent' and nullif(p_message,'') is null) then return false; end if;
  update arhittek_marketing.facebook_instagram_followups
    set state=p_state,dispatch_hash=null,sent_mid=case when p_state='sent' then p_message end,
      last_error=left(p_error,200),updated_at=clock_timestamp(),
      due_at=case when p_state='pending' then clock_timestamp()+interval '2 minutes' else due_at end
    where id=p_id and page_id=p_page and state='sending'
      and dispatch_hash=sha256(convert_to(p_ticket::text,'UTF8'));
  return found;
end
$fn$;

revoke all on function arhittek_marketing.dispatch_facebook_instagram_followups() from public,anon,authenticated,service_role;
revoke all on function public.confirm_facebook_messenger_catalog_delivery(text,text,text,text,uuid,text,timestamptz,timestamptz),
  public.cancel_facebook_instagram_followups(text,text),public.claim_facebook_instagram_followups(text,uuid),
  public.finish_facebook_instagram_followup(text,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.confirm_facebook_messenger_catalog_delivery(text,text,text,text,uuid,text,timestamptz,timestamptz),
  public.cancel_facebook_instagram_followups(text,text),public.claim_facebook_instagram_followups(text,uuid),
  public.finish_facebook_instagram_followup(text,uuid,uuid,text,text,text) to service_role;

select cron.schedule('arhittek-facebook-instagram-followups','* * * * *',
  'select arhittek_marketing.dispatch_facebook_instagram_followups()');
notify pgrst,'reload schema';
