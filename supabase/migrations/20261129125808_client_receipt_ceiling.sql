-- A ceiling is opt-in. Old contracts without one retain their existing payment terms.
alter table public.projects add column if not exists client_payment_limit numeric(14,2)
  check (client_payment_limit is null or (client_payment_limit>=0 and coalesce(advance,0)<=client_payment_limit));

create or replace function arhittek_finance.client_receipt_value(kind text, amount numeric, deleted_at timestamptz)
returns numeric language sql immutable set search_path='' as $$
  select case when deleted_at is not null then 0
    when kind in ('advance','final_payment','income','materials_budget','construction_budget') then amount
    when kind='client_refund' then -amount else 0 end
$$;
revoke all on function arhittek_finance.client_receipt_value(text,numeric,timestamptz) from public,anon,authenticated;

create or replace function arhittek_finance.check_client_receipt_limit() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  old_project uuid; new_project uuid; old_value numeric:=0; new_value numeric:=0;
  change record; ceiling numeric; paid numeric; posted numeric;
begin
  if tg_op<>'INSERT' then
    old_project:=old.project_id;
    old_value:=arhittek_finance.client_receipt_value(old.type,old.amount,old.deleted_at);
  end if;
  if tg_op<>'DELETE' then
    new_project:=new.project_id;
    new_value:=arhittek_finance.client_receipt_value(new.type,new.amount,new.deleted_at);
  end if;
  -- Net increases include restoration of a receipt and removal of a refund.
  -- Ledger writes already take the journal lock. The project lock also serializes
  -- changes to the project's received amount with the check below.
  for change in
    select project_id, sum(delta) increase from (values(old_project,-old_value),(new_project,new_value)) v(project_id,delta)
    where project_id is not null group by project_id having sum(delta)>0 order by project_id
  loop
    select p.client_payment_limit,coalesce(p.advance,0) into ceiling,paid
      from public.projects p where p.id=change.project_id and p.client_payment_limit is not null for update;
    if found then
      select coalesce(sum(arhittek_finance.client_receipt_value(l.type,l.amount,l.deleted_at)),0) into posted
        from public.ledger_entries l where l.project_id=change.project_id and l.deleted_at is null;
      if greatest(paid,posted)+change.increase>ceiling then
        raise sqlstate '23514' using message=format('Лимит оплат по договору %s ₽. Осталось получить %s ₽.',
          ceiling,greatest(0,ceiling-greatest(paid,posted)));
      end if;
    end if;
  end loop;
  if tg_op='DELETE' then return old;end if;
  return new;
end $$;
revoke all on function arhittek_finance.check_client_receipt_limit() from public,anon,authenticated;
drop trigger if exists check_client_receipt_limit on public.ledger_entries;
create trigger check_client_receipt_limit before insert or update or delete on public.ledger_entries
  for each row execute function arhittek_finance.check_client_receipt_limit();

-- Only the database administrator, using an immutable before/after audit in
-- this transaction, can restate the amount of a receipt from a settled period.
-- Both the original cash journal posting and the later counted opening stay immutable.
do $migration$
declare
  definition text:=pg_get_functiondef('arhittek_finance.capture()'::regprocedure);
  marker text:=' perform arhittek_finance.actor();';
  addition text:=$body$
 -- audited_closed_receipt_amount_v1
 if session_user='postgres' and current_setting('role') in ('none','postgres')
   and tg_table_name='ledger_entries' and tg_op='UPDATE' then
   if old.type in ('advance','final_payment','income','materials_budget','construction_budget')
     and old.deleted_at is null and old.entry_date<(cfg.activated_at at time zone 'Europe/Moscow')::date
     and new.amount>0 and new.amount<old.amount and (to_jsonb(old)-'amount')=(to_jsonb(new)-'amount')
     and exists(select 1 from arhittek_finance.receipt_corrections c
       where c.source_id=old.id and c.transaction_id=txid_current()
         and c.request->>'command'='closed_receipt_amount'
         and c.before_value=to_jsonb(old) and c.after_value=to_jsonb(new)) then
     return new;
   end if;
 end if;
$body$;
begin
  if position('audited_closed_receipt_amount_v1' in definition)=0 then
    if position(marker in definition)=0 then raise exception 'Unknown financial capture definition';end if;
    execute replace(definition,marker,addition||marker);
  end if;
end $migration$;
