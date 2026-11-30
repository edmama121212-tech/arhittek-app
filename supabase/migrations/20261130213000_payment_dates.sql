begin;

create table arhittek_finance.payment_date_corrections (
  id uuid primary key,
  source_operation uuid not null references arhittek_finance.operations(id),
  source_table text not null,
  source_id uuid not null,
  date_field text not null,
  request jsonb not null,
  before_value jsonb not null,
  after_value jsonb not null,
  actor uuid not null,
  transaction_id bigint not null,
  created_at timestamptz not null default clock_timestamp()
);
create index payment_date_corrections_source on arhittek_finance.payment_date_corrections(source_table,source_id,transaction_id);
alter table arhittek_finance.payment_date_corrections enable row level security;
revoke all on arhittek_finance.payment_date_corrections from public,anon,authenticated,service_role;
create trigger payment_date_corrections_immutable before update or delete on arhittek_finance.payment_date_corrections
  for each row execute function arhittek_finance.immutable();

-- Keep the source immutable except for the exact date correction staged by
-- the owner in this transaction. No usual source insert/update is bypassed.
do $migration$
declare def text:=pg_get_functiondef('arhittek_finance.capture()'::regprocedure);
  anchor text:='perform arhittek_finance.actor();';
  guard text:=$guard$
 if tg_op='UPDATE' and exists(
    select 1 from arhittek_finance.payment_date_corrections c
    where c.source_table=tg_table_name and c.source_id=new.id and c.transaction_id=txid_current()
      and c.before_value=to_jsonb(old) and c.after_value=to_jsonb(new)
      and (to_jsonb(new)-c.date_field)=(to_jsonb(old)-c.date_field)
  ) then return new; end if;
$guard$;
begin
 if position(anchor in def)=0 then raise exception 'Unrecognized finance capture'; end if;
 execute replace(def,anchor,anchor||guard);
end $migration$;

create function arhittek_finance.correct_payment_date(p jsonb,op uuid,expected bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid:=arhittek_finance.actor();
  cfg arhittek_finance.settings;
  original arhittek_finance.operations;
  prior arhittek_finance.payment_date_corrections;
  source_name text;
  source_key uuid;
  field_name text;
  old_value jsonb;
  new_value jsonb;
  old_day date;
  new_day date:=nullif(p->>'date','')::date;
  original_check date;
  source_amount numeric;
  reason_text text:=trim(p->>'reason');
begin
  select * into cfg from arhittek_finance.settings where singleton for update;
  select * into prior from arhittek_finance.payment_date_corrections where id=op;
  if found then
    if prior.request is distinct from p or prior.actor is distinct from actor_id then
      raise sqlstate '23514' using message='Эта корректировка уже сохранена с другими данными.';
    end if;
    return public.get_financial_journal();
  end if;
  if op is null or not cfg.active or expected is distinct from cfg.revision then
    raise sqlstate '40001' using message='Финансы изменились. Обновите историю операций.';
  end if;
  if reason_text is null or length(reason_text) not between 3 and 180
     or new_day is null or new_day>(clock_timestamp() at time zone 'Europe/Moscow')::date
     or new_day<coalesce(cfg.zero_start_date,(cfg.activated_at at time zone 'Europe/Moscow')::date) then
    raise sqlstate '22023' using message='Укажите фактическую дату оплаты в открытом периоде учёта.';
  end if;
  select * into original from arhittek_finance.operations where id=(p->>'operation')::uuid;
  if not found or original.reverses is not null or
     exists(select 1 from arhittek_finance.operations o where o.reverses=original.id) then
    raise sqlstate '23514' using message='Выберите действующую оплату в истории операций.';
  end if;

  if original.kind='transfer' and exists (
    select 1 from jsonb_each_text(original.changes) move
    where move.key like 'project:%' and move.value::numeric<0
      and arhittek_finance.funding_object(move.key) is not null
      and (original.changes->>'reserve')::numeric=-move.value::numeric
  ) then
    source_name:='construction_fee';
    source_key:=original.id;
    field_name:='date';
    select c.after_value into old_value from arhittek_finance.payment_date_corrections c
    where c.source_operation=original.id order by c.created_at desc,c.id desc limit 1;
    old_value:=coalesce(old_value,jsonb_build_object('date',coalesce(
      (original.request#>>'{payload,date}')::date,(original.created_at at time zone 'Europe/Moscow')::date)));
    source_amount:=(original.changes->>'reserve')::numeric;
  elsif original.source_table in ('company_expenses','company_income','ledger_entries')
    and original.kind in ('payment','receipt','salary_paid_before_check') and original.source_id is not null then
    source_name:=original.source_table;
    source_key:=original.source_id;
    field_name:=case source_name when 'company_expenses' then 'expense_date' when 'company_income' then 'income_date' else 'entry_date' end;
    execute format('select to_jsonb(s) from public.%I s where s.id=$1 and s.deleted_at is null for update',source_name)
      into old_value using source_key;
    source_amount:=(old_value->>'amount')::numeric;
    if old_value is null or coalesce((old_value->>'received_before_start')::boolean,false)
       or (original.kind<>'salary_paid_before_check' and abs(original.cash_delta) is distinct from source_amount) then
      raise sqlstate '23514' using message='Для записи требуется отдельная корректировка платежа.';
    end if;
    if old_value->>'paid_in_balance_check' is not null then
      select (o.created_at at time zone 'Europe/Moscow')::date into original_check
      from arhittek_finance.operations o where id=(old_value->>'paid_in_balance_check')::uuid;
      if original_check is null or new_day>original_check then
        raise sqlstate '22023' using message='Дата выплаты должна быть не позже сверки, в которую она вошла.';
      end if;
    end if;
    if coalesce((old_value->>'payroll_advance')::boolean,false) and exists (
        select 1 from public.projects where id=(old_value->>'project_id')::uuid
          and new_day>(completed_at at time zone 'Europe/Moscow')::date) then
      raise sqlstate '22023' using message='Аванс гонорара выдан до сдачи проекта. Проверьте дату.';
    end if;
  else
    raise sqlstate '23514' using message='Для этой операции фактическая дата оплаты не предусмотрена.';
  end if;

  old_day:=(old_value->>field_name)::date;
  if old_day is null or old_day is distinct from nullif(p->>'previous_date','')::date then
    raise sqlstate '40001' using message='Дата оплаты изменилась. Обновите историю операций.';
  end if;
  if old_day=new_day then raise sqlstate '22023' using message='Выберите другую дату.'; end if;
  new_value:=jsonb_set(old_value,array[field_name],to_jsonb(new_day));
  insert into arhittek_finance.payment_date_corrections
    (id,source_operation,source_table,source_id,date_field,request,before_value,after_value,actor,transaction_id)
  values(op,original.id,source_name,source_key,field_name,p,old_value,new_value,actor_id,txid_current());

  if source_name<>'construction_fee' then
    execute format('update public.%I set %I=$1 where id=$2',source_name,field_name) using new_day,source_key;
  end if;
  -- Money and account allocations still belong to the initial source.
  perform arhittek_finance.post(op,'payment_date_correction',reason_text,0,'{}',
    jsonb_build_object('source_operation',original.id,'amount',source_amount,'previous_date',old_day,'date',new_day));
  insert into arhittek_finance.workspace_requests(id,request,revision,actor)
    select op,jsonb_build_object('command','correct_payment_date','payload',p),revision,actor_id
    from arhittek_finance.settings where singleton;
  return public.get_financial_journal();
end $$;
revoke all on function arhittek_finance.correct_payment_date(jsonb,uuid,bigint)
  from public,anon,authenticated,service_role;

alter function arhittek_finance.workspace_command(text,jsonb,uuid,bigint) rename to workspace_before_payment_dates;
revoke all on function arhittek_finance.workspace_before_payment_dates(text,jsonb,uuid,bigint)
  from public,anon,authenticated,service_role;
create function arhittek_finance.workspace_command(cmd text,p jsonb,op uuid,expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if cmd='correct_payment_date' then
    return arhittek_finance.correct_payment_date(p,op,expected_revision);
  end if;
  return arhittek_finance.workspace_before_payment_dates(cmd,p,op,expected_revision);
end $$;
revoke all on function arhittek_finance.workspace_command(text,jsonb,uuid,bigint) from public;
grant execute on function arhittek_finance.workspace_command(text,jsonb,uuid,bigint) to anon,authenticated,service_role;
create or replace function public.confirm_finance_workspace(p_command text,p_payload jsonb,p_operation uuid,p_revision bigint)
returns jsonb language sql security invoker set search_path='' as $$
  select arhittek_finance.workspace_command(p_command,p_payload,p_operation,p_revision)
$$;

-- Snapshots and history pages expose the reporting date, not the underlying
-- request payload. Older pages use the same fields as the latest snapshot.
create function arhittek_finance.payment_date_details(kind text,request jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select case
   when kind='payment_date_correction' then jsonb_build_object('source_operation',request->'source_operation',
     'previous_date',request->'previous_date','date',request->'date','amount',request->'amount')
   when kind='transfer' then jsonb_build_object('date',request#>'{payload,date}')
 end
$$;
revoke all on function arhittek_finance.payment_date_details(text,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare
  reversal text:=pg_get_functiondef('arhittek_finance.command_before_zero_start(text,jsonb,uuid,bigint)'::regprocedure);
  reverse_anchor text:='if not found or original.kind=''activate'' or original.reverses is not null then';
  fees text:=pg_get_functiondef('arhittek_finance.construction_fee_movements()'::regprocedure);
  fee_anchor text:=$anchor$coalesce((o.request#>>'{payload,date}')::date,(o.created_at at time zone 'Europe/Moscow')::date) paid_date$anchor$;
  fee_date text:=$date$(select (c.after_value->>'date')::date
    from arhittek_finance.payment_date_corrections c where c.source_operation=o.id
    order by c.created_at desc,c.id desc limit 1),$date$;
  snapshot_definition text:=pg_get_functiondef('arhittek_finance.snapshot_before_zero_start()'::regprocedure);
  snapshot_anchor text:='balances_after,source_table,source_id,reverses';
  history_definition text:=pg_get_functiondef('arhittek_finance.history(bigint)'::regprocedure);
  history_anchor text:='x.source_table,x.source_id,x.reverses,';
begin
  if position(reverse_anchor in reversal)=0 or position(fee_anchor in fees)=0 or
     position(snapshot_anchor in snapshot_definition)=0 or position(history_anchor in history_definition)=0 then
    raise exception 'Unrecognized finance history definition';
  end if;
  execute replace(reversal,reverse_anchor,replace(reverse_anchor,'original.kind=''activate''','original.kind in (''activate'',''payment_date_correction'')'));
  execute replace(fees,fee_anchor,replace(fee_anchor,'coalesce(','coalesce('||fee_date));
  execute replace(snapshot_definition,snapshot_anchor,snapshot_anchor||
    ',arhittek_finance.payment_date_details(kind,request) as date_details');
  execute replace(history_definition,history_anchor,history_anchor||
    'arhittek_finance.payment_date_details(x.kind,x.request) as date_details,');
end $migration$;

notify pgrst,'reload schema';
commit;
