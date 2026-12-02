begin;

-- Save the invoice and its expense in one transaction. Replays use the same
-- ID for both rows and still pass the ordinary invoice and budget checks.
create function arhittek_finance.save_paid_construction_invoice(p_id uuid,p_invoice jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare draft public.invoices; saved public.invoices; expense_note text;
begin
  perform arhittek_finance.actor();
  select * into draft from jsonb_populate_record(null::public.invoices,p_invoice);
  if p_id is null or draft.project_id is null or draft.paid_by_client is distinct from false
    or not arhittek_finance.construction_readonly(draft.project_id)
    or not exists(select 1 from public.projects p where p.id=draft.project_id and p.deleted_at is null) then
    raise sqlstate '22023' using message='Проверьте объект и способ оплаты.';
  end if;
  if arhittek_finance.money(draft.amount)<=0 or (btrim(coalesce(draft.number,''))='' and btrim(coalesce(draft.description,''))='') then
    raise sqlstate '22023' using message='Укажите сумму и название расхода.';
  end if;
  if draft.invoice_date is null or draft.invoice_date>(clock_timestamp() at time zone 'Europe/Moscow')::date then
    raise sqlstate '22023' using message='Укажите дату фактического расхода.';
  end if;

  insert into public.invoices(id,project_id,number,invoice_date,category,item_type,description,amount,photo_url,paid_by_client)
  values(p_id,draft.project_id,draft.number,draft.invoice_date,draft.category,draft.item_type,draft.description,draft.amount,draft.photo_url,false)
  on conflict (id) do nothing;
  select * into saved from public.invoices where id=p_id for update;
  if row(saved.project_id,saved.number,saved.invoice_date,saved.category,saved.item_type,saved.description,saved.amount,saved.photo_url,saved.paid_by_client)
    is distinct from row(draft.project_id,draft.number,draft.invoice_date,draft.category,draft.item_type,draft.description,draft.amount,draft.photo_url,false) then
    raise sqlstate '23514' using message='Накладная уже сохранена с другими данными. Откройте её для проверки.';
  end if;
  expense_note:='[invoice-payment:'||saved.id||'] '||
    replace(coalesce(nullif(saved.description,''),nullif(saved.number,''),'Оплата по накладной'),'[invoice-payment:','invoice-payment:');
  perform public.save_invoice_payment(saved.id,p_id,saved.amount,saved.invoice_date,expense_note);
  return to_jsonb(saved);
end $$;
revoke all on function arhittek_finance.save_paid_construction_invoice(uuid,jsonb) from public;
grant execute on function arhittek_finance.save_paid_construction_invoice(uuid,jsonb) to anon,authenticated,service_role;

create function public.save_paid_construction_invoice(p_id uuid,p_invoice jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select arhittek_finance.save_paid_construction_invoice(p_id,p_invoice)
$$;
revoke all on function public.save_paid_construction_invoice(uuid,jsonb) from public;
grant execute on function public.save_paid_construction_invoice(uuid,jsonb) to anon,authenticated,service_role;

-- A verified administrative reconciliation may attach a ledger row to a
-- matching debit already posted by the database owner in this transaction.
-- Invoice locks and amount validation still run on the source row.
do $migration$
declare
  def text:=pg_get_functiondef('arhittek_finance.capture()'::regprocedure);
  anchor text:=' perform arhittek_finance.actor();';
  recorded text:=$recorded$
 if session_user='postgres' and current_setting('role') in ('none','postgres')
   and tg_table_name='ledger_entries' and tg_op='INSERT' then
  if new.type='expense' and new.deleted_at is null and new.payee_employee_id is null
   and new.entry_date between (cfg.activated_at at time zone 'Europe/Moscow')::date and (clock_timestamp() at time zone 'Europe/Moscow')::date
   and exists(select 1 from arhittek_finance.operations o
     where o.kind='payment' and o.source_table='ledger_entries' and o.source_id=new.id
       and o.actor='00000000-0000-0000-0000-000000000000' and o.cash_delta=-new.amount
       and o.changes=jsonb_build_object('project:'||new.project_id,-new.amount)
       and arhittek_finance.construction_readonly(new.project_id)
       and o.request->>'command'='confirm_existing_invoice_spending'
       and o.request->>'transaction_id'=txid_current()::text
       and o.request->>'entry_date'=new.entry_date::text
       and o.request->>'invoice_id'=arhittek_security.invoice_marker(new.description)::text) then
    return new;
  end if;
 end if;
$recorded$;
begin
  if length(def)-length(replace(def,anchor,''))<>length(anchor) then
    raise exception 'Unrecognized journal capture definition';
  end if;
  execute replace(def,anchor,recorded||anchor);
end $migration$;

notify pgrst,'reload schema';
commit;
