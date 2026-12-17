-- One atomic schedule per construction project. The migration runner wraps
-- this file in a transaction. No existing project, invoice or stage is edited.

create function arhittek_security.valid_construction_schedule(p_tasks jsonb)
returns boolean
language sql immutable strict security invoker
set search_path = pg_catalog, pg_temp
as $validate$
  select case when jsonb_typeof(p_tasks) <> 'array' then false else (
    with items as materialized (
      select value as t from jsonb_array_elements(p_tasks)
    )
    select
      (select count(*) = count(distinct (t->'id')) from items)
      and not exists (
        select 1 from items
        where (case
          when jsonb_typeof(t) <> 'object' then false
          when jsonb_typeof(t->'id') = 'number'
            and jsonb_typeof(t->'start') = 'number'
            and jsonb_typeof(t->'end') = 'number'
            and jsonb_typeof(t->'pct') = 'number'
          then
            -- Reject extra keys, missing fields, strings posing as numbers
            -- and fractional values before any client can read the document.
            t - array['id','phase','title','zone','crew','start','end','pct','time','prev','note']::text[] = '{}'::jsonb
            and (t->>'id')::numeric between 1 and 9007199254740991
            and (t->>'id')::numeric = trunc((t->>'id')::numeric)
            and (t->>'start')::numeric = trunc((t->>'start')::numeric)
            and (t->>'end')::numeric = trunc((t->>'end')::numeric)
            and (t->>'start')::numeric >= date '1900-01-01' - date '1970-01-01'
            and (t->>'end')::numeric <= date '2200-12-31' - date '1970-01-01'
            and (t->>'end')::numeric >= (t->>'start')::numeric
            and (t->>'pct')::numeric between 0 and 100
            and (t->>'pct')::numeric = trunc((t->>'pct')::numeric)
            and jsonb_typeof(t->'phase') = 'string'
            and char_length(t->>'phase') between 1 and 160 and (t->>'phase') ~ '[^[:space:]]'
            and jsonb_typeof(t->'title') = 'string'
            and char_length(t->>'title') between 1 and 100 and (t->>'title') ~ '[^[:space:]]'
            and jsonb_typeof(t->'crew') = 'string'
            and char_length(t->>'crew') between 1 and 60 and (t->>'crew') ~ '[^[:space:]]'
            and jsonb_typeof(t->'zone') = 'string' and char_length(t->>'zone') <= 60
            and jsonb_typeof(t->'note') = 'string' and char_length(t->>'note') <= 1000
            and jsonb_typeof(t->'time') = 'string' and (t->>'time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
            and jsonb_typeof(t->'prev') in ('null','number')
          else false
        end) is not true
      )
      -- A unique numeric predecessor must finish strictly before its child.
      -- With end >= start on every task this also rules out all cycles.
      and not exists (
        select 1 from items child
        left join items parent on (parent.t->'id') = (child.t->'prev')
        where child.t->'prev' <> 'null'::jsonb
          and (parent.t is null or parent.t->'end' >= child.t->'start')
      )
  ) end
$validate$;
revoke all on function arhittek_security.valid_construction_schedule(jsonb) from public, anon, authenticated;

-- Reuse the staff session and project-membership checks used by invoices.
-- Even an owner must target a live construction object. The employee session
-- helper reads x-session-token and verifies active status and expiry.
create function arhittek_security.construction_schedule_access(p_project_id uuid)
returns boolean
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $access$
  select exists (select 1 from arhittek_security.session_employee() s where s.employee_id is not null)
     and arhittek_security.construction_access(p_project_id)
     and exists (
       select 1 from public.projects p
       where p.id = p_project_id and p.deleted_at is null
         and (arhittek_security.category_is_construction(p.category_id)
              or exists (select 1 from public.invoices i where i.project_id = p.id))
     )
$access$;
revoke all on function arhittek_security.construction_schedule_access(uuid) from public, anon, authenticated;
grant execute on function arhittek_security.construction_schedule_access(uuid) to anon, authenticated;

create table public.construction_schedules (
  project_id uuid primary key references public.projects(id) on delete cascade,
  tasks jsonb not null constraint construction_schedules_valid_tasks
    check (arhittek_security.valid_construction_schedule(tasks)),
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.construction_schedules enable row level security;
revoke all on table public.construction_schedules from public, anon, authenticated;
create policy construction_schedules_select on public.construction_schedules
  for select to anon, authenticated
  using (arhittek_security.construction_schedule_access(project_id));
grant select on table public.construction_schedules to anon, authenticated;

-- No direct write grants or write policies. The only privileged helper is
-- private, uses qualified names and checks the caller before touching data.
create function arhittek_security.write_construction_schedule(
  p_project_id uuid, p_revision bigint, p_tasks jsonb
)
returns bigint
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $write$
declare
  v_revision bigint;
begin
  if arhittek_security.construction_schedule_access(p_project_id) is not true then
    raise exception using errcode = '42501', message = 'Нет доступа к графику объекта';
  end if;
  if p_revision is null or p_revision < 0 or p_tasks is null then
    raise exception using errcode = '22023', message = 'Укажите версию и задания графика';
  end if;

  -- A concurrent project deletion or reassignment must complete before the
  -- second authorization check, or wait until this transaction finishes.
  perform 1 from public.projects p
    where p.id = p_project_id and p.deleted_at is null
      and not exists (
        select 1 from public.statuses st
        where st.id = p.status_id and st.name = 'Завершён'
      )
    for share of p;
  if not found or arhittek_security.construction_schedule_access(p_project_id) is not true then
    raise exception using errcode = '42501', message = 'Нет доступа к графику объекта';
  end if;

  if p_revision = 0 then
    insert into public.construction_schedules(project_id, tasks)
      values (p_project_id, p_tasks)
      on conflict (project_id) do nothing
      returning revision into v_revision;
  else
    update public.construction_schedules s
      set tasks = p_tasks, revision = s.revision + 1, updated_at = clock_timestamp()
      where s.project_id = p_project_id and s.revision = p_revision
      returning s.revision into v_revision;
  end if;

  if v_revision is null then
    raise exception using errcode = '40001', message = 'График изменился. Обновите данные и повторите правку.';
  end if;
  return v_revision;
exception
  when check_violation then
    raise exception using errcode = '22023', message = 'Проверьте поля, сроки и связи работ';
end;
$write$;
revoke all on function arhittek_security.write_construction_schedule(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function arhittek_security.write_construction_schedule(uuid,bigint,jsonb) to anon, authenticated;

create function public.save_construction_schedule(
  p_project_id uuid, p_revision bigint, p_tasks jsonb
)
returns bigint
language sql volatile security invoker
set search_path = pg_catalog, pg_temp
as $rpc$
  select arhittek_security.write_construction_schedule(p_project_id, p_revision, p_tasks)
$rpc$;
revoke all on function public.save_construction_schedule(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.save_construction_schedule(uuid,bigint,jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
