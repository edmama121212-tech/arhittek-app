-- Apply after project-edit-permission.sql, before deploying the new client.
alter table public.employees add column if not exists project_rights text[] not null default '{}'
  check(project_rights <@ array['team','finish','money','pdf']::text[]);
grant insert(project_rights), update(project_rights) on public.employees to anon,authenticated;

-- Keep the previous projection and all existing profile redactions.
do $migration$
begin
  if to_regprocedure('arhittek_security.project_profiles_v2()') is null then
    alter function public.get_employee_profiles() rename to project_profiles_v2;
    alter function public.project_profiles_v2() set schema arhittek_security;
  end if;
end
$migration$;
create or replace function arhittek_security.employee_project_rights()
returns table(employee_id uuid,rights text[]) language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select e.id,e.project_rights from arhittek_security.session_employee() a
  join public.employees e on a.is_admin or a.employee_id=e.id
$$;
revoke all on function arhittek_security.employee_project_rights() from public;
grant execute on function arhittek_security.employee_project_rights() to anon,authenticated,service_role;

create or replace function public.get_employee_profiles()
returns table(id uuid,name text,role text,is_admin boolean,active boolean,can_edit_cards boolean,
  can_see_projects boolean,can_see_construction boolean,is_salaried boolean,fixed_salary numeric,
  deleted_at timestamptz,created_at timestamptz,can_edit_projects boolean,project_rights text[])
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select p.*,coalesce(r.rights,'{}'::text[]) from arhittek_security.project_profiles_v2() p
  left join arhittek_security.employee_project_rights() r on r.employee_id=p.id order by p.name,p.id
$$;
revoke all on function public.get_employee_profiles() from public;
grant execute on function public.get_employee_profiles() to anon,authenticated,service_role;

-- Preserve the construction workflow. Project staff receive no raw accounting
-- or payroll data, even when permitted to read the dedicated four-number summary.
create or replace function arhittek_security.workspace_project_rows()
returns setof public.projects language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare a record;
begin
  select * into a from arhittek_security.session_employee();
  if a.employee_id is null then return; end if;
  if a.is_admin then return query select p.* from public.projects p; return; end if;
  return query with filtered as materialized (select case when arhittek_security.category_is_construction(p.category_id)
    or exists(select 1 from public.invoices i where i.project_id=p.id)
    then p else jsonb_populate_record(null::public.projects,to_jsonb(p)-array[
    'price','advance','balance','expenses','fee_percent','fee_base','fee_paid','co_fee_percent',
    'co_fee_paid','payment_status','fee_settled','client_payment_limit','fee_plan','payroll_from_card']) end as row_data
    from public.projects p where arhittek_security.project_visible(p)) select (row_data).* from filtered;
end $$;
revoke all on function arhittek_security.workspace_project_rows() from public;
grant execute on function arhittek_security.workspace_project_rows() to anon,authenticated;
create or replace view public.workspace_projects with (security_invoker=true,security_barrier=true) as
 select * from arhittek_security.workspace_project_rows();
revoke all on public.workspace_projects from public,anon,authenticated;
grant select on public.workspace_projects to anon,authenticated;

-- Legacy payment undo/restore uses optimistic comparisons against the old amounts.
create or replace view public.owner_project_amounts with (security_barrier=true) as
 select id,advance,balance,expenses,fee_paid,co_fee_paid from public.projects
 where public.has_admin_session() with local check option;
revoke all on public.owner_project_amounts from public,anon,authenticated;
grant select,update(advance,balance,expenses,fee_paid,co_fee_paid) on public.owner_project_amounts to anon,authenticated;

-- The report always uses stored data. Every request checks assignment, department
-- and the two independent reading grants. No names of payees, rates or salaries.
create or replace function arhittek_security.project_readout(p_id uuid,p_report boolean)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare a record; p public.projects%rowtype; money boolean; result jsonb; direct numeric;
begin
  select s.employee_id,s.is_admin,e.project_rights,coalesce(e.can_see_projects,true) visible into a
    from arhittek_security.session_employee() s join public.employees e on e.id=s.employee_id;
  if a.employee_id is null or p_report is null then raise insufficient_privilege; end if;
  select * into p from public.projects x where x.id=p_id and x.deleted_at is null and arhittek_security.project_visible(x);
  if p.id is null or arhittek_security.category_is_construction(p.category_id)
     or exists(select 1 from public.invoices i where i.project_id=p.id)
     or not (a.is_admin or (a.visible and (case when p_report then 'pdf' else 'money' end)=any(a.project_rights)))
    then raise insufficient_privilege; end if;
  money:=a.is_admin or 'money'=any(a.project_rights);
  result:=jsonb_build_object('id',p.id,'updated_at',p.updated_at);
  if money then
    select sum(l.amount) into direct from public.ledger_entries l where l.project_id=p.id and l.deleted_at is null
      and (l.type in ('project_expense','expense') or (l.type='payment' and l.payee_employee_id is null));
    result:=result||jsonb_build_object('money',jsonb_build_object(
      'price',coalesce(p.price,0),'received',coalesce(p.advance,0),
      'remaining',greatest(0,coalesce(p.price,0)-coalesce(p.advance,0)),
      'expenses',case when direct>0 then direct else greatest(0,coalesce(p.expenses,0)) end));
  end if;
  if p_report then
    result:=result||jsonb_build_object('name',p.name,'category_id',p.category_id,
      'category',(select c.name from public.categories c where c.id=p.category_id),
      'status',(select s.name from public.statuses s where s.id=p.status_id),
      'client',p.client_name,'address',p.address,'area',p.area,'start',p.start_date,'end',p.end_date,
      'issued',(statement_timestamp() at time zone 'Europe/Moscow')::date,
      'team',coalesce((select jsonb_agg(e.name order by case e.id when p.employee_id then 1 when p.co_employee_id then 2 else 3 end,e.name)
        from public.employees e where e.id in (p.employee_id,p.co_employee_id)
           or exists(select 1 from public.project_members m where m.project_id=p.id and m.employee_id=e.id)),'[]'),
      'stages',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'done',s.done,'done_at',s.done_at,'due_date',s.due_date)
        order by s.sort_order,s.created_at,s.id) from public.project_stages s where s.project_id=p.id),'[]'));
  end if;
  return result;
end $$;
create or replace function public.get_project_readout(p_id uuid,p_report boolean)
returns jsonb language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select arhittek_security.project_readout(p_id,p_report)
$$;
revoke all on function arhittek_security.project_readout(uuid,boolean),public.get_project_readout(uuid,boolean) from public;
grant execute on function arhittek_security.project_readout(uuid,boolean),public.get_project_readout(uuid,boolean) to anon,authenticated;

-- A team or completion change is one locked transaction. The function never
-- takes a price, rate, arbitrary status or client-supplied actor identifier.
create or replace function arhittek_security.apply_project_action(p_id uuid,p_expected timestamptz,p_action text,p_team jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare a record; p public.projects%rowtype; target uuid; primary_id uuid; second_id uuid;
  members uuid[]; prev uuid[]; expected uuid[]; changes jsonb; stamp timestamptz:=clock_timestamp();
begin
  if p_action is null or p_action not in ('finish','team') then raise insufficient_privilege; end if;
  select * into p from public.projects x where x.id=p_id and x.deleted_at is null and arhittek_security.project_visible(x) for update;
  select e.id,e.name,s.is_admin,e.project_rights,coalesce(e.can_see_projects,true) visible into a
   from arhittek_security.session_employee() s join public.employees e on e.id=s.employee_id for share of e;
  if p.id is null or a.id is null or not arhittek_security.project_visible(p)
     or not (a.is_admin or (a.visible and p_action=any(a.project_rights)))
     or arhittek_security.category_is_construction(p.category_id)
     or exists(select 1 from public.invoices i where i.project_id=p.id)
     or exists(select 1 from public.statuses s where s.id=p.status_id and s.name='Завершён')
    then raise insufficient_privilege; end if;
  if p.updated_at is distinct from p_expected then raise exception 'Stale project' using errcode='40001'; end if;
  if p_action='finish' then
    select s.id into strict target from public.statuses s where s.name='Завершён';
    update public.projects set status_id=target,updated_at=stamp where id=p.id;
    changes:=jsonb_build_object('status_id',jsonb_build_object('old',p.status_id,'new',target));
  else
    if jsonb_typeof(p_team->'members') is distinct from 'array' or jsonb_typeof(p_team->'previous') is distinct from 'array'
       or not (p_team ?& array['main','second']) then raise invalid_parameter_value; end if;
    primary_id:=(p_team->>'main')::uuid; second_id:=(p_team->>'second')::uuid;
    select coalesce(array_agg(v::uuid order by v::uuid),'{}') into members from jsonb_array_elements_text(p_team->'members') t(v);
    select coalesce(array_agg(v::uuid order by v::uuid),'{}') into expected from jsonb_array_elements_text(p_team->'previous') t(v);
    select coalesce(array_agg(m.employee_id order by m.employee_id),'{}') into prev from public.project_members m where m.project_id=p.id;
    if expected is distinct from prev then raise exception 'Stale membership' using errcode='40001'; end if;
    if primary_id is null or primary_id=second_id or primary_id=any(members) or second_id=any(members)
       or cardinality(members)<>(select count(distinct x) from unnest(members) x)
       or exists(select from unnest(members||array[primary_id,second_id]) as t(x)
         where x is not null and not exists(select 1 from public.employees e where e.id=x and e.active is not false and e.deleted_at is null))
      then raise invalid_parameter_value using message='Invalid project team'; end if;
    delete from public.project_members where project_id=p.id and not (employee_id=any(members));
    insert into public.project_members(project_id,employee_id) select p.id,x from unnest(members) x where not (x=any(prev));
    update public.projects set employee_id=primary_id,co_employee_id=second_id,updated_at=stamp where id=p.id;
    changes:=jsonb_build_object('employee_id',jsonb_build_object('old',p.employee_id,'new',primary_id),
      'co_employee_id',jsonb_build_object('old',p.co_employee_id,'new',second_id),
      'members',jsonb_build_object('old',prev,'new',members));
  end if;
  insert into public.audit_log(entity_type,entity_id,entity_name,action,changes)
    values('project',p.id,p.name,'update',changes||jsonb_build_object('_actor',a.name));
  return jsonb_build_object('id',p.id,'action',p_action,'updated_at',stamp);
end $$;
create or replace function public.apply_project_action(p_id uuid,p_expected timestamptz,p_action text,p_team jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog,pg_temp as $$
  select arhittek_security.apply_project_action(p_id,p_expected,p_action,p_team)
$$;
revoke all on function arhittek_security.apply_project_action(uuid,timestamptz,text,jsonb),public.apply_project_action(uuid,timestamptz,text,jsonb) from public;
grant execute on function arhittek_security.apply_project_action(uuid,timestamptz,text,jsonb),public.apply_project_action(uuid,timestamptz,text,jsonb) to anon,authenticated;
notify pgrst,'reload schema';
