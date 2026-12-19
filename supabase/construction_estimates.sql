-- Apply as one transaction, after construction_schedules. The estimate is an
-- owner-only document, independent of the customer portal and of cash postings.
create function arhittek_security.valid_construction_estimate(d jsonb)
returns boolean language plpgsql immutable strict security invoker
set search_path = pg_catalog, pg_temp
as $check$
declare
  item jsonb;
  entry record;
  ids jsonb := '{}';
  groups jsonb := '{}';
  total numeric := 0;
begin
  if (jsonb_typeof(d) = 'object'
      and d - array['rows','allocations','progress'] = '{}'
      and jsonb_typeof(d->'rows') = 'array'
      and jsonb_typeof(d->'allocations') = 'object'
      and jsonb_typeof(d->'progress') = 'object') is not true then return false; end if;

  for item in select value from jsonb_array_elements(d->'rows') loop
    if (jsonb_typeof(item) = 'object'
        and item - array['id','name','group','materials','works','keywords'] = '{}'
        and jsonb_typeof(item->'id') = 'string' and (item->>'id') ~ '^[^_[:space:]]'
        and not ids ? (item->>'id')
        and jsonb_typeof(item->'name') = 'string' and (item->>'name') ~ '[^[:space:]]'
        and jsonb_typeof(item->'group') = 'string' and (item->>'group') ~ '[^[:space:]]'
        and jsonb_typeof(item->'materials') = 'number' and jsonb_typeof(item->'works') = 'number'
        and (item->>'materials')::numeric >= 0 and (item->>'works')::numeric >= 0
        and (item->>'materials')::numeric = round((item->>'materials')::numeric,2)
        and (item->>'works')::numeric = round((item->>'works')::numeric,2)
        and (not item ? 'keywords' or jsonb_typeof(item->'keywords') = 'array'))
        is not true then return false; end if;
    if exists (select 1 from jsonb_array_elements(item->'keywords') where jsonb_typeof(value) <> 'string')
      then return false; end if;
    ids := ids || jsonb_build_object(item->>'id', true);
    groups := groups || jsonb_build_object(item->>'group', true);
    total := total + ((item->>'materials')::numeric + (item->>'works')::numeric) * 100;
  end loop;
  if total > 9007199254740991 then return false; end if;

  for entry in select * from jsonb_each(d->'allocations') loop
    if entry.key !~ '^[il]:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      or jsonb_typeof(entry.value) <> 'array' then return false; end if;
    for item in select value from jsonb_array_elements(entry.value) loop
      if (jsonb_typeof(item) = 'object' and item - array['id','amount','kind'] = '{}'
          and jsonb_typeof(item->'id') = 'string'
          and ids ? (item->>'id')
          and (item->>'kind') in ('materials','works')
          and jsonb_typeof(item->'amount') = 'number'
          and (item->>'amount')::numeric between 1 and 9007199254740991
          and (item->>'amount')::numeric = trunc((item->>'amount')::numeric))
          is not true then return false; end if;
    end loop;
  end loop;

  for entry in select * from jsonb_each(d->'progress') loop
    item := entry.value;
    if (groups ? entry.key and jsonb_typeof(item) = 'object'
        and item - array['pct','closed','taskIds'] = '{}'
        and jsonb_typeof(item->'closed') = 'boolean'
        and jsonb_typeof(item->'taskIds') = 'array'
        and (item->'pct' = 'null' or (jsonb_typeof(item->'pct') = 'number'
          and (item->>'pct')::numeric between 0 and 100
          and (item->>'pct')::numeric = trunc((item->>'pct')::numeric))))
        is not true then return false; end if;
    if exists (select 1 from jsonb_array_elements(item->'taskIds')
        where jsonb_typeof(value) <> 'number' or value::numeric not between 1 and 9007199254740991
          or value::numeric <> trunc(value::numeric))
      or (select count(*) <> count(distinct value) from jsonb_array_elements(item->'taskIds'))
      then return false; end if;
  end loop;
  return true;
exception when data_exception then return false;
end
$check$;
revoke all on function arhittek_security.valid_construction_estimate(jsonb) from public, anon, authenticated;

create function arhittek_security.construction_estimate_access(p_project_id uuid)
returns boolean language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $access$
  select public.has_admin_session()
    and exists (select 1 from public.get_employee_access() s where s.is_owner)
    and arhittek_security.construction_schedule_access(p_project_id)
$access$;
revoke all on function arhittek_security.construction_estimate_access(uuid) from public, anon, authenticated;
grant execute on function arhittek_security.construction_estimate_access(uuid) to anon, authenticated;

create table public.construction_estimates (
  project_id uuid primary key references public.projects(id) on delete cascade,
  revision bigint not null default 1 check (revision > 0),
  document jsonb not null check (arhittek_security.valid_construction_estimate(document)),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.construction_estimates enable row level security;
revoke all on public.construction_estimates from public, anon, authenticated;
create policy construction_estimates_owner_read on public.construction_estimates
  for select to anon, authenticated using (arhittek_security.construction_estimate_access(project_id));
grant select on public.construction_estimates to anon, authenticated;

-- Only changed links require a current source. An old invoice may have been
-- corrected or removed since the allocation was made. Do not lose that history
-- or block an unrelated change. A changed split always revalidates in full.
create function arhittek_security.write_construction_estimate(
  p_project_id uuid, p_revision bigint, p_document jsonb
)
returns bigint language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $write$
declare
  previous jsonb;
  version bigint;
  src record;
  source_id uuid;
  available numeric;
  allocated numeric;
begin
  if arhittek_security.construction_estimate_access(p_project_id) is not true then
    raise exception using errcode = '42501', message = 'Нет доступа к смете объекта';
  end if;
  perform 1 from public.projects p
    where p.id = p_project_id and p.deleted_at is null
      and not exists (select 1 from public.statuses st where st.id = p.status_id and st.name = 'Завершён')
    for no key update of p;
  if not found or arhittek_security.construction_estimate_access(p_project_id) is not true then
    raise exception using errcode = '42501', message = 'Смета недоступна для изменения';
  end if;
  if p_revision is null or p_revision < 0 or p_document is null then
    raise exception using errcode = '22023', message = 'Укажите смету и её версию';
  end if;
  select revision, document into version, previous from public.construction_estimates
    where project_id = p_project_id for update;
  if coalesce(version,0) <> p_revision then
    raise exception using errcode = '40001', message = 'Смета изменилась. Обновите данные.';
  end if;
  if arhittek_security.valid_construction_estimate(p_document) is not true then
    raise exception using errcode = '22023', message = 'Проверьте этапы и суммы сметы';
  end if;
  for src in select key,value from jsonb_each(p_document->'allocations')
             where value is distinct from previous->'allocations'->key order by key loop
    source_id := substr(src.key,3)::uuid;
    if left(src.key,2) = 'i:' then
      select round(i.amount::numeric*100) into available from public.invoices i
        where i.id = source_id and i.project_id = p_project_id for share of i;
    else
      select round(l.amount::numeric*100) into available from public.ledger_entries l
        where l.id = source_id and l.project_id = p_project_id and l.deleted_at is null
          and (l.type in ('expense','project_expense') or (l.type = 'payment' and l.payee_employee_id is null))
          and not exists (select 1 from public.invoices i where i.project_id = p_project_id
            and i.id::text = substring(l.description from '\[invoice-payment:([^]]+)\]'))
        for share of l;
    end if;
    select coalesce(sum((value->>'amount')::numeric),0) into allocated from jsonb_array_elements(src.value);
    if available is null or allocated > available then
      raise exception using errcode = '22023', message = 'Проверьте исходный расход и сумму распределения';
    end if;
  end loop;
  if p_revision = 0 then
    insert into public.construction_estimates(project_id,document) values (p_project_id,p_document)
      on conflict (project_id) do nothing returning revision into version;
  else
    update public.construction_estimates set document = p_document, revision = revision + 1,
      updated_at = clock_timestamp() where project_id = p_project_id and revision = p_revision
      returning revision into version;
  end if;
  if version is null then
    raise exception using errcode = '40001', message = 'Смета изменилась. Обновите данные.';
  end if;
  return version;
end
$write$;
revoke all on function arhittek_security.write_construction_estimate(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function arhittek_security.write_construction_estimate(uuid,bigint,jsonb) to anon, authenticated;

create function public.save_construction_estimate(p_project_id uuid, p_revision bigint, p_document jsonb)
returns bigint language sql volatile security invoker set search_path = pg_catalog, pg_temp
as $rpc$
  select arhittek_security.write_construction_estimate(p_project_id,p_revision,p_document)
$rpc$;
revoke all on function public.save_construction_estimate(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.save_construction_estimate(uuid,bigint,jsonb) to anon, authenticated;

-- A foreman may pick a stage for an assigned site. Never return the plan,
-- prices, allocations, manual ledger entries, or progress to that caller.
create function arhittek_security.estimate_lookup(p_project_id uuid,p_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $lookup$
declare
  parts jsonb;
  cents numeric;
begin
  if arhittek_security.construction_schedule_access(p_project_id) is not true then
    raise exception using errcode = '42501', message = 'Нет доступа к объекту';
  end if;
  if p_id is null then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',r->>'id','name',r->>'name',
      'group',r->>'group') order by n),'[]'::jsonb)
      from public.construction_estimates e
      cross join lateral jsonb_array_elements(e.document->'rows') with ordinality as rows(r,n)
      where e.project_id = p_project_id);
  end if;
  select e.document->'allocations'->('i:'||i.id::text), round(i.amount::numeric*100)
    into parts,cents from public.construction_estimates e
    join public.invoices i on i.project_id=e.project_id
    where e.project_id=p_project_id and i.id=p_id;
  if parts is null or cents is null or
      (select sum((value->>'amount')::numeric) from jsonb_array_elements(parts)) is distinct from cents
    then return '{}'; end if;
  if jsonb_array_length(parts)>1 then return '{"split":true}'; end if;
  return jsonb_build_object('id',parts->0->>'id');
end
$lookup$;
revoke all on function arhittek_security.estimate_lookup(uuid,uuid) from public, anon, authenticated;
grant execute on function arhittek_security.estimate_lookup(uuid,uuid) to anon, authenticated;

create function public.construction_estimate_stages(p_project_id uuid)
returns jsonb language sql stable security invoker set search_path = pg_catalog, pg_temp
as $rpc$ select arhittek_security.estimate_lookup(p_project_id,null) $rpc$;
create function public.construction_invoice_stage(p_project_id uuid,p_id uuid)
returns jsonb language sql stable security invoker set search_path = pg_catalog, pg_temp
as $rpc$ select case when p_id is null then '{}'::jsonb
                   else arhittek_security.estimate_lookup(p_project_id,p_id) end $rpc$;
revoke all on function public.construction_estimate_stages(uuid), public.construction_invoice_stage(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.construction_estimate_stages(uuid), public.construction_invoice_stage(uuid,uuid)
  to anon, authenticated;

-- The transaction-local choice is untrusted input. Authorize the employee
-- against NEW.project_id and derive the amount and kind only from the actual
-- inserted/updated row. No invoice column or customer fingerprint changes.
create function arhittek_security.bind_estimate_stage()
returns trigger language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $bind$
declare
  choice jsonb := nullif(current_setting('arhittek.estimate_choice',true),'')::jsonb;
  selected_id text;
  plan jsonb;
  source_key text := 'i:'||new.id::text;
  parts jsonb;
  replacement jsonb;
  cents numeric := new.amount::numeric*100;
  unchanged boolean := false;
begin
  if tg_op = 'UPDATE' then
    if row(new.id,new.project_id) is distinct from row(old.id,old.project_id)
        and exists(select 1 from public.construction_estimates e
                   where e.project_id in (old.project_id,new.project_id)) then
      raise exception using errcode='22023', message='Нельзя перенести документ между объектами сметы';
    end if;
    unchanged := row(new.id,new.project_id,new.amount,new.item_type)
      is not distinct from row(old.id,old.project_id,old.amount,old.item_type);
    if choice is null and unchanged then return new; end if;
  end if;
  if choice is not null then
    if choice->>'invoice' is distinct from new.id::text or
       choice->>'project' is distinct from new.project_id::text then
      raise exception using errcode='22023', message='Этап выбран для другого документа';
    end if;
    selected_id := choice->>'row';
  end if;

  -- Serialize against the first import. A manual allocation takes a project
  -- lock before checking its source invoice. Never wait here in reverse order.
  perform 1 from public.projects p where p.id=new.project_id for share of p nowait;
  select e.document into plan from public.construction_estimates e
    where e.project_id=new.project_id for update nowait;
  if plan is null or jsonb_array_length(plan->'rows')=0 then
    if selected_id is not null then
      raise exception using errcode='22023', message='Смета объекта изменилась. Обновите список этапов.';
    end if;
    return new;
  end if;
  if arhittek_security.construction_schedule_access(new.project_id) is not true or
    exists(select 1 from public.projects p join public.statuses st on st.id=p.status_id
           where p.id=new.project_id and st.name='Завершён') then
    raise exception using errcode='42501', message='Нет доступа к изменению этапа';
  end if;
  parts := plan->'allocations'->source_key;
  if selected_id is null and unchanged and jsonb_array_length(parts)>1 and
    (select sum((value->>'amount')::numeric) from jsonb_array_elements(parts))=cents then
    return new;
  end if;
  if selected_id is null or not exists(select 1 from jsonb_array_elements(plan->'rows')
      where value->>'id'=selected_id) then
    raise exception using errcode='22023', message='Выберите этап из сметы этого объекта';
  end if;
  if cents is null or cents not between 1 and 9007199254740991 or cents<>trunc(cents) then
    raise exception using errcode='22023', message='Проверьте сумму документа';
  end if;
  replacement := jsonb_build_array(jsonb_build_object('id',selected_id,'amount',cents,
    'kind',case when new.item_type='Работа' then 'works' else 'materials' end));
  if parts is distinct from replacement then
    update public.construction_estimates set
      document=jsonb_set(plan,array['allocations',source_key],replacement),
      revision=revision+1, updated_at=clock_timestamp()
    where project_id=new.project_id;
  end if;
  return new;
exception when lock_not_available then
  raise exception using errcode='40001', message='Объект изменяется. Обновите данные и повторите.';
end
$bind$;
revoke all on function arhittek_security.bind_estimate_stage() from public, anon, authenticated;
create trigger construction_invoice_estimate_stage
  after insert or update on public.invoices
  for each row execute function arhittek_security.bind_estimate_stage();

-- The original paid RPC still owns all payment checks, locking and retries.
-- Other writes run with the caller's existing invoice privileges and RLS.
create function public.save_estimated_invoice(p_id uuid,p_invoice jsonb,p_row_id text,p_mode text)
returns jsonb language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $invoice$
declare
  draft public.invoices;
  saved public.invoices;
  result jsonb;
  previous text := current_setting('arhittek.estimate_choice',true);
begin
  if p_id is null or p_mode is null or p_mode not in ('paid','insert','edit')
    or jsonb_typeof(p_invoice) is distinct from 'object' then
    raise exception using errcode='22023', message='Проверьте документ и способ сохранения';
  end if;
  select * into draft from jsonb_populate_record(null::public.invoices,p_invoice);
  if arhittek_security.construction_schedule_access(draft.project_id) is not true or
     (p_mode='paid' and arhittek_security.construction_estimate_access(draft.project_id) is not true) then
    raise exception using errcode='42501', message='Нет доступа к операции с документом';
  end if;
  perform set_config('arhittek.estimate_choice',jsonb_build_object(
    'invoice',p_id,'project',draft.project_id,'row',p_row_id)::text,true);
  if p_mode='paid' then
    result := public.save_paid_construction_invoice(p_id,p_invoice);
  elsif p_mode='insert' then
    insert into public.invoices(id,project_id,number,invoice_date,category,item_type,description,amount,photo_url,paid_by_client)
      values(p_id,draft.project_id,draft.number,draft.invoice_date,draft.category,draft.item_type,
             draft.description,draft.amount,draft.photo_url,draft.paid_by_client)
      on conflict (id) do nothing;
    select * into saved from public.invoices where id=p_id and project_id=draft.project_id for update;
    if not found or row(saved.number,saved.invoice_date,saved.category,saved.item_type,saved.description,
        saved.amount,saved.photo_url,saved.paid_by_client) is distinct from
        row(draft.number,draft.invoice_date,draft.category,draft.item_type,draft.description,
        draft.amount,draft.photo_url,draft.paid_by_client) then
      raise exception using errcode='23514', message='Документ с этим номером уже изменён';
    end if;
    result := to_jsonb(saved);
  else
    update public.invoices i set number=draft.number,invoice_date=draft.invoice_date,category=draft.category,
      item_type=draft.item_type,description=draft.description,amount=draft.amount,paid_by_client=draft.paid_by_client,
      photo_url=case when p_invoice ? 'photo_url' then draft.photo_url else i.photo_url end
      where i.id=p_id and i.project_id=draft.project_id returning * into saved;
    if not found then
      raise exception using errcode='42501', message='Документ недоступен. Обновите список.';
    end if;
    result := to_jsonb(saved);
  end if;
  perform set_config('arhittek.estimate_choice',coalesce(previous,''),true);
  -- A replay can hit ON CONFLICT without firing the insert trigger.
  if p_mode<>'edit' and p_row_id is not null and
      public.construction_invoice_stage(draft.project_id,p_id)->>'id' is distinct from p_row_id then
    raise exception using errcode='23514', message='Документ уже распределён иначе. Проверьте его этап.';
  end if;
  return result;
end
$invoice$;
revoke all on function public.save_estimated_invoice(uuid,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.save_estimated_invoice(uuid,jsonb,text,text) to anon, authenticated;
notify pgrst, 'reload schema';
