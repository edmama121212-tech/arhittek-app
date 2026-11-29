-- Cash reconciliation sets a balance. It does not start a new reporting month.
create or replace function arhittek_finance.monthly_construction_actuals(as_of date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare fees numeric;
begin
  perform arhittek_finance.actor();
  select coalesce(sum(amount),0) into fees from arhittek_finance.construction_fee_movements()
    where paid_date between date_trunc('month',as_of)::date and as_of;
  return jsonb_build_object('revenue',fees,'expense',0);
end $$;
