begin;

-- Keep the source document date distinct from the cash movement date.
-- Cached callers that omit payment_date keep their existing behavior.
create or replace function arhittek_finance.save_paid_construction_invoice(p_id uuid,p_invoice jsonb)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
  draft public.invoices;
  saved public.invoices;
  expense_note text;
  paid_on date;
  today date := (clock_timestamp() at time zone 'Europe/Moscow')::date;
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
  if draft.invoice_date is null or not isfinite(draft.invoice_date) or draft.invoice_date>today then
    raise sqlstate '22023' using message='Укажите дату накладной, не позже сегодняшнего дня.';
  end if;

  paid_on:=draft.invoice_date;
  if p_invoice ? 'payment_date' then
    if jsonb_typeof(p_invoice->'payment_date') is distinct from 'string'
      or p_invoice->>'payment_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise sqlstate '22023' using message='Укажите фактическую дату оплаты.';
    end if;
    begin
      paid_on:=(p_invoice->>'payment_date')::date;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise sqlstate '22023' using message='Укажите фактическую дату оплаты.';
    end;
  end if;
  if paid_on>today then
    raise sqlstate '22023' using message='Укажите дату оплаты, не позже сегодняшнего дня.';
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

  -- The existing payment RPC locks and deduplicates the ledger source. Its
  -- journal trigger remains authoritative for the opening date and budget.
  perform public.save_invoice_payment(saved.id,p_id,saved.amount,paid_on,expense_note);
  return to_jsonb(saved);
end $fn$;

notify pgrst,'reload schema';
commit;
