-- Private organization chart. These positions are planning slots, not application
-- roles or permissions; never update a profile when assigning an employee.
create table if not exists arhittek_security.org_assignments (
  slot text primary key check (slot in (
    'ceo','commercial-director','marketing-lead','smm','ads','seo','content','leads',
    'sales-lead','sales-1','sales-2','client-care','crm','operations-director',
    'architecture-lead','architect-1','architect-2','architect-3','structural','mep',
    'bim','exterior-visual','catalog','interior-lead','interior-1','interior-2',
    'interior-visual','interior-drafts','interior-procurement','author-supervision',
    'construction-lead','construction-pm','foreman-1','foreman-2','estimator','supply',
    'crew-lead','finance-director','accountant','financial-analyst','management-accounting',
    'hr','office','lawyer','records','it-lead','developer','automation','sysadmin',
    'it-support','quality-lead','architecture-review','interior-review','site-supervision',
    'complaints'
  )),
  employee_id uuid references public.employees(id) on delete set null
);
alter table arhittek_security.org_assignments enable row level security;
revoke all on arhittek_security.org_assignments from public, anon, authenticated;
create index if not exists org_assignments_employee_idx
  on arhittek_security.org_assignments(employee_id) where employee_id is not null;

-- The seeded vacant rows allow independent row locking even for an initial assignment.
-- Rerunning the migration never overwrites an existing employee assignment.
insert into arhittek_security.org_assignments(slot)
select unnest(array[
    'ceo','commercial-director','marketing-lead','smm','ads','seo','content','leads',
    'sales-lead','sales-1','sales-2','client-care','crm','operations-director',
    'architecture-lead','architect-1','architect-2','architect-3','structural','mep',
    'bim','exterior-visual','catalog','interior-lead','interior-1','interior-2',
    'interior-visual','interior-drafts','interior-procurement','author-supervision',
    'construction-lead','construction-pm','foreman-1','foreman-2','estimator','supply',
    'crew-lead','finance-director','accountant','financial-analyst','management-accounting',
    'hr','office','lawyer','records','it-lead','developer','automation','sysadmin',
    'it-support','quality-lead','architecture-review','interior-review','site-supervision',
    'complaints'
]) on conflict (slot) do nothing;

create or replace function arhittek_security.read_org_assignments()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp as $$
begin
  if not coalesce(public.has_admin_session(), false) then
    raise insufficient_privilege using message = 'Оргструктура доступна только владельцу';
  end if;
  return (
    select jsonb_build_object('assignments', coalesce(jsonb_object_agg(a.slot, e.id), '{}'::jsonb))
      from arhittek_security.org_assignments a
      left join public.employees e on e.id = a.employee_id
       and e.deleted_at is null and e.active is distinct from false
  );
end;
$$;

create or replace function arhittek_security.write_org_assignment(
  p_slot text, p_employee_id uuid, p_expected_employee_id uuid
) returns jsonb
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp as $$
declare
  stored_employee uuid;
  current_employee uuid;
begin
  if not coalesce(public.has_admin_session(), false) then
    raise insufficient_privilege using message = 'Оргструктура доступна только владельцу';
  end if;

  if p_slot is null or not exists (
    select 1 from arhittek_security.org_assignments where slot = p_slot
  ) then
    raise exception 'Неизвестная должность' using errcode = '22023';
  end if;

  -- Lock a selected active employee against concurrent archival/deletion until write.
  if p_employee_id is not null then
    perform 1 from public.employees e where e.id = p_employee_id
      and e.deleted_at is null and e.active is distinct from false
      for share;
    if not found then
      raise exception 'Сотрудник недоступен. Обновите список' using errcode = '22023';
    end if;
  end if;

  select a.employee_id into strict stored_employee
    from arhittek_security.org_assignments a
    where a.slot = p_slot for update;

  -- The effective vacancy reported by read is also used for the optimistic check.
  select e.id into current_employee from public.employees e
    where e.id = stored_employee
      and e.deleted_at is null and e.active is distinct from false;

  if current_employee is distinct from p_employee_id
      and current_employee is distinct from p_expected_employee_id then
    return arhittek_security.read_org_assignments()
      || jsonb_build_object('saved', false, 'conflict', true);
  end if;

  -- A retry after a lost response must succeed when the requested value is already
  -- present. When clearing a stale archived employee, clear the stored value too.
  if stored_employee is distinct from p_employee_id then
    update arhittek_security.org_assignments
      set employee_id = p_employee_id where slot = p_slot;
  end if;
  return arhittek_security.read_org_assignments()
    || jsonb_build_object('saved', true, 'conflict', false);
end;
$$;

-- Public RPC endpoints remain invokers. The private helpers check the actual
-- server-verified ARHITTEK owner session even when directly called by API roles.
create or replace function public.get_org_assignments()
returns jsonb language sql stable security invoker
set search_path = pg_catalog, pg_temp as $$
  select arhittek_security.read_org_assignments()
$$;

create or replace function public.save_org_assignment(
  p_slot text, p_employee_id uuid, p_expected_employee_id uuid
) returns jsonb language sql volatile security invoker
set search_path = pg_catalog, pg_temp as $$
  select arhittek_security.write_org_assignment(p_slot,p_employee_id,p_expected_employee_id)
$$;

revoke all on function arhittek_security.read_org_assignments(),
  arhittek_security.write_org_assignment(text,uuid,uuid),
  public.get_org_assignments(), public.save_org_assignment(text,uuid,uuid)
  from public, anon, authenticated;
grant execute on function arhittek_security.read_org_assignments(),
  arhittek_security.write_org_assignment(text,uuid,uuid),
  public.get_org_assignments(), public.save_org_assignment(text,uuid,uuid)
  to anon, authenticated;
