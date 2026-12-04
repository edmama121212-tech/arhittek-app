begin;

-- Read the same movements and fee facts as the owner's construction workspace.
-- The protected reader returns only the selected project's monetary totals.
create or replace function arhittek_client_private.project_accounting(p_project_id uuid,p_history_verified boolean)
returns jsonb
language sql stable security definer set search_path=''
as $fn$
  with movement as (
    select (arhittek_finance.object_cash_map(o.changes)->>p_project_id::text)::numeric amount
    from arhittek_finance.operations o
    where o.reverses is null
      and not exists(select 1 from arhittek_finance.operations undo where undo.reverses=o.id)
  ), budget as (
    select
      coalesce(sum(amount) filter (where amount>0),0) received,
      coalesce(sum(-amount) filter (where amount<0),0) spent,
      arhittek_finance.amount(arhittek_finance.object_cash_map(arhittek_finance.balances()),p_project_id::text) remaining
    from movement
  ), fees as (
    select
      coalesce(sum(amount),0) paid,
      coalesce(sum(amount) filter (where source='budget'),0) from_budget
    from arhittek_finance.construction_fee_facts()
    where project=p_project_id and paid_date<=(now() at time zone 'Europe/Moscow')::date
  ), project as (
    select p.advance,p.expenses,p.balance,p.fee_paid,f.active,
      f.active and b.received=0 and b.spent=0 and b.remaining=0
        and coalesce(s.name='Завершён',false)
        and coalesce(coalesce(p.completed_at,p.created_at)<coalesce(f.zero_start_date::timestamp at time zone 'Europe/Moscow',f.activated_at),false) archived
    from public.projects p
    left join public.statuses s on s.id=p.status_id
    cross join budget b
    cross join arhittek_finance.settings f
    where p.id=p_project_id and p.deleted_at is null and f.singleton
  ), legacy as (
    select
      coalesce(sum(l.amount) filter (where l.type in ('advance','final_payment','income','materials_budget','construction_budget')),0) received,
      coalesce(sum(l.amount) filter (
        where l.type in ('expense','project_expense','payment','withdrawal','fee_payment','salary_payment','client_refund')
          and not (l.type='project_expense' and coalesce(l.description,'') like '[cash:historical-expense]%')
          and not (l.type='project_expense' and coalesce(l.description,'')='Ранее внесённые расходы')
      ),0) spent
    from public.ledger_entries l
    where l.project_id=p_project_id and l.deleted_at is null
      and l.entry_date<=(now() at time zone 'Europe/Moscow')::date
  )
  select jsonb_build_object(
    'received',case
      when p.active and not p.archived then b.received
      when p_history_verified and p.archived then round(coalesce(nullif(l.received,0),p.advance,0),2)
      when p_history_verified then l.received end,
    'spent',case
      when p.active and not p.archived then b.spent
      when p_history_verified and p.archived then round(coalesce(p.expenses,l.spent),2)
      when p_history_verified then l.spent end,
    'remaining',case
      when p.active and not p.archived then greatest(0,b.remaining)
      when p_history_verified and p.archived then round(coalesce(p.balance,0),2)
      when p_history_verified then greatest(0,l.received-l.spent) end,
    'fee_from_budget',case when p.active then f.from_budget end,
    'fee_paid',case
      when p.active and not p.archived then f.paid
      when p_history_verified then round(greatest(0,coalesce(p.fee_paid,0)) + f.paid,2)
      when p.active and f.paid>0 then f.paid end,
    'fee_agreed',a.agreed_amount
  )
  from project p cross join budget b cross join fees f cross join legacy l
  left join arhittek_finance.construction_fee_agreements a on a.project_id=p_project_id
$fn$;

revoke all on function arhittek_client_private.project_accounting(uuid,boolean) from public,anon,authenticated;
grant execute on function arhittek_client_private.project_accounting(uuid,boolean) to service_role;

-- Both read-only projections use the same statement snapshot after authorizing
-- the grant. The caller cannot choose which object's accounting is read.
alter function arhittek_client_private.project_sources(uuid,uuid,timestamptz) stable;

create or replace function public.construction_client_sources(p_token_digest text,p_origin text)
returns jsonb
language plpgsql volatile security invoker set search_path=''
as $fn$
declare
  g arhittek_client_private.grants;
  result jsonb;
begin
  g:=arhittek_client_private.authorize_grant(p_token_digest,p_origin);
  select snapshot.sources || jsonb_build_object('accounting',arhittek_client_private.project_accounting(
    g.project_id,(snapshot.sources->>'cashHistoryComplete')::boolean))
  into result
  from (select arhittek_client_private.project_sources(g.project_id,g.scope_ref,g.expires_at) sources) snapshot;
  return result;
end
$fn$;

revoke all on function public.construction_client_sources(text,text) from public,anon,authenticated;
grant execute on function public.construction_client_sources(text,text) to service_role;

create or replace function public.issue_construction_client_grant(p_project_id uuid,p_expires_at timestamptz default null)
returns jsonb
language plpgsql volatile security definer set search_path=''
as $fn$
declare
  actor uuid;
  raw_token text;
  g arhittek_client_private.grants;
  cfg arhittek_client_private.settings;
begin
  actor:=arhittek_client_private.require_admin();
  select * into cfg from arhittek_client_private.settings where singleton for share;
  if cfg.enabled is not true or cfg.security_reviewed_at is null then
    raise sqlstate 'PT403' using message='Portal is not activated';
  end if;
  p_expires_at:=coalesce(p_expires_at,now()+interval '30 days');
  if p_expires_at<=now() or p_expires_at>now()+interval '30 days' then
    raise sqlstate '22023' using message='Invalid expiration';
  end if;

  -- Match the project-first lock order used when changing publication or owner.
  perform 1 from public.projects p
  join public.categories c on c.id=p.category_id
  join public.departments d on d.id=c.department_id
  where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел'
  for share of p;
  if not found then
    raise sqlstate 'PT403' using message='Project is not published';
  end if;
  perform 1 from arhittek_client_private.project_settings where project_id=p_project_id and published for share;
  if not found then
    raise sqlstate 'PT403' using message='Project is not published';
  end if;

  raw_token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into arhittek_client_private.grants(project_id,token_digest,expires_at,created_by)
  values(p_project_id,encode(extensions.digest(raw_token,'sha256'),'hex'),p_expires_at,actor)
  returning * into g;
  return jsonb_build_object('grant_id',g.id,'access',raw_token,'expires_at',g.expires_at);
end
$fn$;

revoke all on function public.issue_construction_client_grant(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.issue_construction_client_grant(uuid,timestamptz) to anon,authenticated;

notify pgrst,'reload schema';
commit;
