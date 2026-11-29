-- Build the figure and its individual fee payments/reversals from the same owner-only read.
create or replace function arhittek_finance.monthly_construction_actuals(as_of date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  perform arhittek_finance.actor();
  select jsonb_build_object(
    'revenue',coalesce(sum(amount),0), 'expense',0,
    'fee_lines',coalesce(jsonb_agg(jsonb_build_object(
      'project_id',project, 'date',paid_date, 'amount',amount
    ) order by paid_date desc, project, amount desc),'[]'::jsonb)
  ) into result
  from arhittek_finance.construction_fee_movements()
  where paid_date between date_trunc('month',as_of)::date and as_of;
  return result;
end $$;
