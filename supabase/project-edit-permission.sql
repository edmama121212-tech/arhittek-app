-- Apply in one transaction after owner-access.sql and project-numbering.sql.
-- Existing employee RLS restricts INSERT and UPDATE to the verified owner.
alter table public.employees add column if not exists can_edit_projects boolean not null default false;
grant insert (can_edit_projects), update (can_edit_projects) on public.employees to anon, authenticated;

-- Only the owner sees other employees' switches. Never expose raw employee rows.
create or replace function arhittek_security.project_editors()
returns table(employee_id uuid) language sql stable security definer
set search_path = pg_catalog, pg_temp as $$
  select e.id from arhittek_security.session_employee() a
  join public.employees e on (a.is_admin or a.employee_id=e.id)
  where e.can_edit_projects is true
$$;
revoke all on function arhittek_security.project_editors() from public;
grant execute on function arhittek_security.project_editors() to anon, authenticated, service_role;

-- Preserve the existing wrapper and its grants in the private schema. Existing
-- clients keep the same public call, with one additional field in its response.
do $migration$
begin
  if to_regprocedure('arhittek_security.get_employee_profiles()') is null then
    alter function public.get_employee_profiles() set schema arhittek_security;
  end if;
end
$migration$;
create or replace function public.get_employee_profiles()
returns table(id uuid,name text,role text,is_admin boolean,active boolean,can_edit_cards boolean,
  can_see_projects boolean,can_see_construction boolean,is_salaried boolean,fixed_salary numeric,
  deleted_at timestamptz,created_at timestamptz,can_edit_projects boolean)
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  select p.*, r.employee_id is not null from arhittek_security.get_employee_profiles() p
  left join arhittek_security.project_editors() r on r.employee_id=p.id
  order by p.name,p.id
$$;
revoke all on function public.get_employee_profiles() from public;
grant execute on function public.get_employee_profiles() to anon, authenticated, service_role;

-- Recheck the assignment and department on the stored row, even for an open form.
create or replace function arhittek_security.can_edit_assigned_project(p_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select exists (
    select 1 from arhittek_security.session_employee() a
    join public.employees e on e.id=a.employee_id
    join public.projects p on p.id=p_id
    where e.can_edit_projects and coalesce(e.can_see_projects,true)
      and arhittek_security.project_visible(p) and p.deleted_at is null
      and not arhittek_security.category_is_construction(p.category_id)
      and not exists (select 1 from public.invoices i where i.project_id=p.id)
      and not exists (select 1 from public.statuses s where s.id=p.status_id and s.name='Завершён')
  )
$$;
revoke all on function arhittek_security.can_edit_assigned_project(uuid) from public;
grant execute on function arhittek_security.can_edit_assigned_project(uuid) to anon, authenticated;

create or replace function arhittek_security.protect_project_update()
returns trigger language plpgsql security invoker set search_path=pg_catalog,pg_temp
as $$ declare v_allowed text[]:=array['expenses','balance','updated_at']; begin
  if current_user not in ('anon','authenticated') or public.has_admin_session() then return new; end if;
  if not arhittek_security.project_access(old.id) then raise insufficient_privilege using message='Project access required'; end if;
  if arhittek_security.can_use_documents() then v_allowed:=v_allowed||array[
    'contract_client_name','contract_passport','contract_birthdate','contract_passport_issuer',
    'contract_passport_date','contract_address','contract_scope','contract_advance_pct','contract_number']; end if;
  if (to_jsonb(new)-v_allowed) is distinct from (to_jsonb(old)-v_allowed)
     and arhittek_security.can_edit_assigned_project(old.id) then
    -- assign_project_number runs first and derives project_title from the validated name.
    v_allowed:=v_allowed||array['name','project_title','client_name','phone','address','area',
                               'start_date','end_date','notes','status_id'];
    if new.status_id is distinct from old.status_id and not exists (
      select 1 from public.statuses s where s.id=new.status_id and s.name in ('Запись','В процессе','Заморожен')
    ) then raise insufficient_privilege using message='Only owner can complete projects'; end if;
    if nullif(btrim(new.name),'') is null or new.area<0 or new.area::text in ('NaN','Infinity')
       or new.end_date<new.start_date then
      raise check_violation using message='Invalid project details';
    end if;
  end if;
  if (to_jsonb(new)-v_allowed) is distinct from (to_jsonb(old)-v_allowed) then
    raise insufficient_privilege using message='Project conditions require owner';
  end if;
  new.expenses:=old.expenses;new.balance:=old.balance;new.updated_at:=now();return new;
end $$;
notify pgrst, 'reload schema';
