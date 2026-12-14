begin;
-- No backfill: older receipts can include a documented opening amount that
-- predates the journal. Only an explicit payment/refund/reversal changes it.

set local lock_timeout='5s';
select 1 from arhittek_finance.settings where singleton for update;

create table arhittek_finance.project_payment_requests(
  operation_id uuid primary key,
  actor_id uuid not null,
  project_id uuid not null,
  request_digest bytea not null
);
alter table arhittek_finance.project_payment_requests enable row level security;
revoke all on arhittek_finance.project_payment_requests from public,anon,authenticated,service_role;

create function arhittek_finance.project_budget_balance(target uuid)
returns numeric language plpgsql set search_path='' as $$
begin
  if (select active from arhittek_finance.settings where singleton) then
    return arhittek_finance.amount(arhittek_finance.object_cash_map(arhittek_finance.balances()),target::text);
  end if;
  return (select coalesce(sum(case
    when l.type in ('advance','final_payment','income','materials_budget','construction_budget') then l.amount
    when l.type in ('expense','project_expense','payment','withdrawal','fee_payment','salary_payment','client_refund')
      and not (l.type='project_expense' and (l.description='Ранее внесённые расходы' or l.description like '[cash:historical-expense]%'))
      then -l.amount else 0 end),0)
    from public.ledger_entries l where l.project_id=target and l.deleted_at is null
      and l.entry_date<=(clock_timestamp() at time zone 'Europe/Moscow')::date);
end $$;

-- Runs AFTER the source change, under the same journal and project locks.
-- A stale counter may never make a reversal erase another confirmed receipt.
create function arhittek_finance.sync_project_receipts(target uuid,delta numeric)
returns void language plpgsql set search_path='' as $$
declare
  card public.projects; posted numeric; opening numeric; paid numeric; site boolean;
begin
  select * into strict card from public.projects where id=target for update;
  select coalesce(sum(arhittek_finance.client_receipt_value(l.type,l.amount,l.deleted_at)),0)
    into posted from public.ledger_entries l where l.project_id=target and l.deleted_at is null;
  if posted<0 then
    raise sqlstate '23514' using message='Возврат превышает подтверждённые поступления по проекту. Проверьте платежи и возвраты.';
  end if;
  site:=arhittek_finance.construction_readonly(target);
  -- Without a journal the construction card is a cache of the source
  -- documents, not an opening settlement.
  opening:=case when site and not (select active from arhittek_finance.settings where singleton)
    then 0 else greatest(0,coalesce(card.advance,0)-(posted-delta)) end;
  paid:=arhittek_finance.money(opening+posted);
  update public.projects set advance=paid,
    balance=case when site then arhittek_finance.project_budget_balance(target)
                 else greatest(0,round(coalesce(price,0)-paid,2)) end,
    payment_status=case when site then payment_status
      when price>0 and paid>=price then 'Оплачен'
      when paid>0 then 'Частично оплачен' else 'Ждём оплату' end,
    updated_at=clock_timestamp()
  where id=target;
  if not found then raise sqlstate '40001' using message='Не удалось обновить проект.'; end if;
end $$;

-- Includes refunds entered by older clients. Reversing a refund restores the
-- previous contract balance and passes through the existing ceiling check.
create function arhittek_finance.sync_project_refund() returns trigger
language plpgsql security definer set search_path='' as $$
declare target uuid; delta numeric:=0;
begin
  if tg_op<>'INSERT' and old.type='client_refund' and old.deleted_at is null then
    target:=old.project_id;
    delta:=old.amount;
  end if;
  if tg_op<>'DELETE' and new.type='client_refund' and new.deleted_at is null then
    if new.project_id is null or (target is not null and new.project_id<>target)
       or arhittek_finance.money(new.amount)<=0 then
      raise sqlstate '22023' using message='Для возврата укажите проект и положительную сумму.';
    end if;
    target:=new.project_id;
    delta:=delta-new.amount;
  end if;
  if delta<>0 and target is not null then
    perform arhittek_finance.actor();
    perform arhittek_finance.sync_project_receipts(target,delta);
  elsif tg_op='UPDATE' and old.type in ('withdrawal','fee_payment','expense')
    and old.deleted_at is null and new.deleted_at is not null and old.project_id is not null
    and (select active from arhittek_finance.settings where singleton)
    and arhittek_finance.construction_readonly(old.project_id) then
    -- Journal reversal posts first. Refresh the construction cash cache
    -- from the ledger after that posting, including a negative balance.
    update public.projects set balance=arhittek_finance.project_budget_balance(old.project_id),
      updated_at=clock_timestamp() where id=old.project_id;
  end if;
  return null;
end $$;
create trigger sync_project_refund after insert or update or delete on public.ledger_entries
  for each row execute function arhittek_finance.sync_project_refund();
revoke all on function arhittek_finance.project_budget_balance(uuid),
  arhittek_finance.sync_project_receipts(uuid,numeric),arhittek_finance.sync_project_refund()
  from public,anon,authenticated,service_role;

-- Preserve previously installed guards (periods, payment dates, payroll,
-- construction and linked documents). Abort installation on unexpected drift.
do $patch$
declare
  body text:=pg_get_functiondef('arhittek_finance.command_before_zero_start(text,jsonb,uuid,bigint)'::regprocedure);
  anchor text:=$old$update public.projects set advance=greatest(0,coalesce(advance,0)-(item->>'amount')::numeric),balance=greatest(0,coalesce(price,0)-greatest(0,coalesce(advance,0)-(item->>'amount')::numeric)) where projects.id=project_id_value;$old$;
begin
  if position(anchor in body)=0 then raise exception 'Unexpected project reversal definition'; end if;
  execute replace(body,anchor,$new$perform arhittek_finance.sync_project_receipts(project_id_value,-(item->>'amount')::numeric);$new$);
end $patch$;

-- Null payload is a status check, never a new write. The operation UUID is
-- also the immutable source id, not a hash of the date or amount. Two separate
-- receipts for the same amount and date are legitimate.
create function arhittek_finance.save_project_payment(op uuid,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=arhittek_finance.actor();
  wallet text:=nullif(current_setting('request.headers',true),'')::jsonb->>'x-finance-wallet';
  digest bytea:=sha256(convert_to(jsonb_build_array(p,wallet)::text,'UTF8'));
  previous arhittek_finance.project_payment_requests;
  card public.projects; target uuid; payee uuid; kind text; label text; amount_paid numeric; paid_on date;
  receipt boolean; site boolean; early boolean; historical boolean; counted uuid;
begin
  if op is null then raise sqlstate '22023' using message='Не указан номер операции.'; end if;
  perform 1 from arhittek_finance.settings where singleton for update;
  select * into previous from arhittek_finance.project_payment_requests where operation_id=op;
  if found then
    if previous.actor_id<>owner_id or (p is not null and digest<>previous.request_digest) then
      raise sqlstate '22023' using message='Номер операции уже использован с другими данными. Проверьте журнал.';
    end if;
    return jsonb_build_object('id',op,'project_id',previous.project_id,'repeated',true,'state',
      case when exists(select 1 from public.ledger_entries where id=op and deleted_at is null)
           then 'posted' else 'reversed' end);
  end if;
  if p is null then return jsonb_build_object('id',op,'state','unknown'); end if;
  target:=(p->>'project_id')::uuid;
  kind:=p->>'type';
  label:=trim(p->>'description');
  amount_paid:=arhittek_finance.money((p->>'amount')::numeric);
  paid_on:=(p->>'entry_date')::date;
  payee:=(p->>'payee_employee_id')::uuid;
  early:=coalesce((p->>'payroll_advance')::boolean,false);
  historical:=coalesce((p->>'received_before_start')::boolean,false);
  counted:=(p->>'paid_in_balance_check')::uuid;
  receipt:=kind in ('advance','final_payment','materials_budget','construction_budget','income');
  if kind is null or not (receipt or kind in ('fee_payment','withdrawal','expense'))
     or amount_paid<=0 or paid_on is null or paid_on>(clock_timestamp() at time zone 'Europe/Moscow')::date
     or nullif(label,'') is null or (historical and not receipt)
     or ((kind='fee_payment')<>(payee is not null))
     or (kind<>'fee_payment' and (early or counted is not null)) then
    raise sqlstate '22023' using message='Проверьте тип, получателя, дату и сумму платежа.';
  end if;
  select * into card from public.projects where id=target and deleted_at is null for update;
  if not found then raise sqlstate '22023' using message='Проект не найден.'; end if;
  site:=arhittek_finance.construction_readonly(target);
  if kind in ('expense','withdrawal') and not site then
    raise sqlstate '22023' using message='Эта выплата доступна только для строительного объекта.';
  end if;
  if payee is not null and not exists(select 1 from public.employees where id=payee and deleted_at is null) then
    raise sqlstate '22023' using message='Проверьте получателя выплаты.';
  end if;
  insert into arhittek_finance.project_payment_requests values(op,owner_id,target,digest);
  insert into public.ledger_entries(id,project_id,type,entry_date,amount,description,received_by,
    received_before_start,payee_employee_id,payroll_advance,paid_in_balance_check)
    values(op,target,kind,paid_on,amount_paid,label,owner_id,historical,payee,early,counted);
  if not found then raise sqlstate '40001' using message='Не удалось подтвердить платёж.'; end if;
  if receipt then
    perform arhittek_finance.sync_project_receipts(target,amount_paid);
  elsif site or (kind='fee_payment' and not early and card.fee_base is distinct from 'm2') then
    update public.projects set
      fee_paid=case when payee=employee_id and fee_base is distinct from 'm2' and not early
        then coalesce(fee_paid,0)+amount_paid else fee_paid end,
      co_fee_paid=case when payee=co_employee_id and payee is distinct from employee_id
        and fee_base is distinct from 'm2' and not early
        then coalesce(co_fee_paid,0)+amount_paid else co_fee_paid end,
      balance=case when site then arhittek_finance.project_budget_balance(target) else balance end,
      updated_at=clock_timestamp()
      where id=target;
    if not found then raise sqlstate '40001' using message='Не удалось обновить проект.'; end if;
  end if;
  return jsonb_build_object('id',op,'project_id',target,'state','posted','repeated',false,
    'previous_updated_at',card.updated_at,'updated_at',(select updated_at from public.projects where id=target));
end $$;
create function public.save_project_payment(p_operation uuid,p_payload jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select arhittek_finance.save_project_payment(p_operation,p_payload)
$$;
revoke all on function arhittek_finance.save_project_payment(uuid,jsonb),public.save_project_payment(uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function arhittek_finance.save_project_payment(uuid,jsonb),public.save_project_payment(uuid,jsonb)
  to anon,authenticated;
notify pgrst,'reload schema';

commit;
