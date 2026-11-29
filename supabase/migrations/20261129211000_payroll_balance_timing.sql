begin;
set local lock_timeout='5s';
select 1 from arhittek_finance.settings where singleton for update;

alter table public.ledger_entries
  add column paid_in_balance_check uuid,
  add column payroll_advance boolean not null default false,
  add constraint ledger_project_payroll_advance check (
    not payroll_advance or (type='fee_payment' and project_id is not null and payee_employee_id is not null)
  );

create function arhittek_finance.latest_payroll_balance_check()
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',o.id,'date',(o.created_at at time zone 'Europe/Moscow')::date)
  from arhittek_finance.operations o
  where o.kind in ('activate','reconcile','wallet_reconcile')
    and not (o.request?'duplicate_debit')
    and not exists(select 1 from arhittek_finance.operations undo where undo.reverses=o.id)
  order by o.revision desc limit 1
$$;
revoke all on function arhittek_finance.latest_payroll_balance_check() from public,anon,authenticated,service_role;

-- Use the same locked insertion that records normal salary payments. The
-- actual payment stays in the payroll/monthly expense sources, while the
-- journal entry represents its bookkeeping with zero new cash movement.
do $migration$
declare
  definition text:=pg_get_functiondef('arhittek_finance.capture()'::regprocedure);
  anchor text:='perform arhittek_finance.actor();';
  addition text:=$insert$
 if tg_table_name='ledger_entries' and tg_op='INSERT' then
  if new.payroll_advance and not exists (
    select 1 from public.projects p join public.employees e on e.id=new.payee_employee_id
    where p.id=new.project_id and p.deleted_at is null and e.deleted_at is null
      and new.payee_employee_id in (p.employee_id,p.co_employee_id)
      and trim(lower(coalesce(e.role,''))) !~ '(^|[[:space:]])менеджер([[:space:]]|$)'
      and not arhittek_finance.construction_readonly(p.id)
      and (p.completed_at is null or new.entry_date<=(p.completed_at at time zone 'Europe/Moscow')::date)
    for share of p,e
  ) then
    raise sqlstate '23514' using message='Проверьте проект, получателя и дату выдачи аванса.';
  end if;
  if new.paid_in_balance_check is not null then
   if not ((new.type='salary_payment' and new.project_id is null
        and coalesce(new.description,'') ~ '^\[salary:[0-9]{4}-(0[1-9]|1[0-2])\]')
       or (new.type='fee_payment' and new.project_id is not null and not arhittek_finance.construction_readonly(new.project_id)))
      or not exists(select 1 from public.employees where id=new.payee_employee_id)
      or new.deleted_at is not null or arhittek_finance.money(new.amount)<=0
      or new.entry_date is null or new.entry_date>(clock_timestamp() at time zone 'Europe/Moscow')::date
      or coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-finance-client','')<>'1'
      or new.paid_in_balance_check::text is distinct from (arhittek_finance.latest_payroll_balance_check()->>'id')
      or new.entry_date>(arhittek_finance.latest_payroll_balance_check()->>'date')::date then
    raise sqlstate '23514' using message='Сверка остатка изменилась или дата выплаты не подходит. Обновите табель.';
   end if;
   perform arhittek_finance.post(gen_random_uuid(),'salary_paid_before_check','Выплата учтена при сверке остатка',0,'{}',
     jsonb_build_object('balance_check',new.paid_in_balance_check),'ledger_entries',new.id);
   return new;
  end if;
 end if;
$insert$;
begin
  if position(anchor in definition)=0 then raise exception 'Unrecognized finance capture'; end if;
  execute replace(definition,anchor,anchor||addition);
end $migration$;

alter function arhittek_finance.workspace() rename to workspace_before_payroll_balance_timing;
revoke all on function arhittek_finance.workspace_before_payroll_balance_timing() from public,anon,authenticated,service_role;
create function arhittek_finance.workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform arhittek_finance.actor();
  return arhittek_finance.workspace_before_payroll_balance_timing()
    || jsonb_build_object('last_balance_check',arhittek_finance.latest_payroll_balance_check(),'project_payroll_advances',true);
end
$$;
revoke all on function arhittek_finance.workspace() from public;
grant execute on function arhittek_finance.workspace() to anon,authenticated,service_role;

do $migration$
declare
  definition text:=pg_get_functiondef('arhittek_finance.command_before_zero_start(text,jsonb,uuid,bigint)'::regprocedure);
  anchor text:='select jsonb_object_agg(key,-value::numeric) into ch from jsonb_each_text(original.changes);cash:=-original.cash_delta;';
  fee_anchor text:='elsif project_id_value is not null and item->>''type''=''fee_payment'' then';
  payroll_anchor text:='project_id_value:=(item->>''project_id'')::uuid;';
  payroll_undo text:=$payroll$
   if item->>'type'='salary_payment' and item->>'payee_employee_id' is not null then
    update public.timesheet_payments set paid=false,paid_at=null
    where employee_id=(item->>'payee_employee_id')::uuid
      and month=substring(item->>'description' from '\[salary:([0-9]{4}-[0-9]{2})\]');
   end if;
$payroll$;
  replacement text:=$undo$
  if original.request?'duplicate_debit' then
    raise sqlstate '23514' using message='Актуальную сумму денег можно уточнить новой сверкой.';
  end if;
  if original.kind='salary_paid_before_check' or
    (original.source_table='ledger_entries' and exists(select 1 from arhittek_finance.operations fix
       where fix.kind='wallet_reconcile' and fix.request->>'duplicate_debit'=original.id::text)) then
    ch:='{}'::jsonb; cash:=0;
  else
    select coalesce(jsonb_object_agg(key,-value::numeric),'{}') into ch from jsonb_each_text(original.changes);
    cash:=-original.cash_delta;
  end if;
$undo$;
begin
  if position(anchor in definition)=0 or position(fee_anchor in definition)=0 or position(payroll_anchor in definition)=0 then
    raise exception 'Unrecognized finance reversal';
  end if;
  definition:=replace(definition,anchor,replacement);
  definition:=replace(definition,payroll_anchor,payroll_anchor||payroll_undo);
  execute replace(definition,fee_anchor,replace(fee_anchor,' then',' and not coalesce((item->>''payroll_advance'')::boolean,false) then'));
end $migration$;

notify pgrst,'reload schema';
commit;
