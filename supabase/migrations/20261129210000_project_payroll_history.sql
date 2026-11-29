begin;
set local lock_timeout = '5s';

-- Keep the terms used at each accrual. Starting balances use the last known
-- terms; a migration cannot establish who earned an already edited old fee.
create table arhittek_security.project_payroll_versions (
  id bigint generated always as identity primary key,
  project_id uuid not null,
  effective_at timestamptz not null,
  terms jsonb not null
);
create index project_payroll_versions_lookup
  on arhittek_security.project_payroll_versions(project_id,effective_at,id);
alter table arhittek_security.project_payroll_versions enable row level security;
revoke all on arhittek_security.project_payroll_versions from public,anon,authenticated,service_role;

create function arhittek_security.project_payroll_terms(p public.projects)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object(
    'employee_id',p.employee_id,'co_employee_id',p.co_employee_id,
    'employee_role',coalesce(e.role,''),'co_employee_role',coalesce(co.role,''),
    'fee_base',coalesce(nullif(p.fee_base,''),c.fee_base,'profit'),
    'fee_percent',coalesce(p.fee_percent,case when e.is_salaried then 0 else c.fee_percent end,0),
    'co_fee_percent',coalesce(p.co_fee_percent,0),'price',coalesce(p.price,0),
    'category_id',p.category_id)
  from (values (1)) one(x)
  left join public.categories c on c.id=p.category_id
  left join public.employees e on e.id=p.employee_id
  left join public.employees co on co.id=p.co_employee_id
$$;
revoke all on function arhittek_security.project_payroll_terms(public.projects) from public,anon,authenticated,service_role;

create function arhittek_security.capture_project_payroll_terms()
returns trigger language plpgsql security definer set search_path='' as $$
declare effective timestamptz:=statement_timestamp();
begin
  if tg_op='UPDATE' then
    if (old.employee_id,old.co_employee_id,old.fee_percent,old.co_fee_percent,old.fee_base,old.price,old.category_id,old.completed_at)
      is not distinct from (new.employee_id,new.co_employee_id,new.fee_percent,new.co_fee_percent,new.fee_base,new.price,new.category_id,new.completed_at) then
      return null;
    end if;
    if old.completed_at is null and new.completed_at is not null then effective:=new.completed_at; end if;
  elsif new.completed_at is not null then
    effective:=new.completed_at;
  end if;
  insert into arhittek_security.project_payroll_versions(project_id,effective_at,terms)
  values(new.id,effective,arhittek_security.project_payroll_terms(new));
  return null;
end
$$;
revoke all on function arhittek_security.capture_project_payroll_terms() from public,anon,authenticated,service_role;

lock table public.projects in share row exclusive mode;
insert into arhittek_security.project_payroll_versions(project_id,effective_at,terms)
select p.id,statement_timestamp(),arhittek_security.project_payroll_terms(p) from public.projects p;

create trigger arhittek_capture_project_payroll_terms
after insert or update of employee_id,co_employee_id,fee_percent,co_fee_percent,fee_base,price,category_id,status_id
on public.projects for each row execute function arhittek_security.capture_project_payroll_terms();

create function arhittek_security.capture_payroll_default_changes()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='employees' then
    if (old.role,old.is_salaried) is not distinct from (new.role,new.is_salaried) then return null; end if;
    insert into arhittek_security.project_payroll_versions(project_id,effective_at,terms)
    select p.id,statement_timestamp(),arhittek_security.project_payroll_terms(p)
    from public.projects p where p.employee_id=new.id or p.co_employee_id=new.id;
  else
    if (old.fee_percent,old.fee_base) is not distinct from (new.fee_percent,new.fee_base) then return null; end if;
    insert into arhittek_security.project_payroll_versions(project_id,effective_at,terms)
    select p.id,statement_timestamp(),arhittek_security.project_payroll_terms(p)
    from public.projects p where p.category_id=new.id and (p.fee_percent is null or nullif(p.fee_base,'') is null);
  end if;
  return null;
end
$$;
revoke all on function arhittek_security.capture_payroll_default_changes() from public,anon,authenticated,service_role;
create trigger arhittek_capture_employee_payroll_defaults after update of role,is_salaried on public.employees
for each row execute function arhittek_security.capture_payroll_default_changes();
create trigger arhittek_capture_category_payroll_defaults after update of fee_percent,fee_base on public.categories
for each row execute function arhittek_security.capture_payroll_default_changes();

create function arhittek_security.payroll_project_history()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from arhittek_security.session_employee() a where a.employee_id is not null and a.is_admin) then
    raise insufficient_privilege using message='Owner session required for project payroll history';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('project_id',project_id,'at',effective_at,'terms',terms)
    order by effective_at,id),'[]'::jsonb) from arhittek_security.project_payroll_versions);
end
$$;
revoke all on function arhittek_security.payroll_project_history() from public;
grant execute on function arhittek_security.payroll_project_history() to anon,authenticated,service_role;

create or replace function public.get_employee_salary_history()
returns jsonb language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select arhittek_security.employee_salary_history() ||
    jsonb_build_object('project_versions',arhittek_security.payroll_project_history());
$$;
notify pgrst,'reload schema';
commit;
