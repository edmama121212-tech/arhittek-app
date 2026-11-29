-- Confirmed construction remuneration and costs paid from company funds.
-- The customer's advance and invoices paid on the customer's behalf are separate.
create or replace function arhittek_finance.monthly_construction_actuals(as_of date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  month_start date := date_trunc('month', as_of)::date;
  fee numeric;
  costs numeric;
begin
  perform arhittek_finance.actor();
  select greatest(month_start, zero_start_date) into month_start
    from arhittek_finance.settings where singleton;
  select coalesce(sum((o.changes->>'reserve')::numeric), 0) into fee
    from arhittek_finance.operations o
    cross join lateral jsonb_each_text(o.changes) as src(account, delta)
    join arhittek_finance.project_types p on src.account = 'project:' || p.project_id::text and p.construction
    where o.kind = 'transfer' and src.delta::numeric < 0 and (o.changes->>'reserve')::numeric > 0
      and coalesce((o.request#>>'{payload,date}')::date, (o.created_at at time zone 'Europe/Moscow')::date) between month_start and as_of
      and not exists (select 1 from arhittek_finance.operations undo where undo.reverses = o.id);
  select coalesce(sum(l.amount), 0) into costs
    from arhittek_finance.settlements s
    join public.ledger_entries l on l.id = s.source_id and l.deleted_at is null
    where s.direction = 'expense' and s.funding in ('reserve','amortization')
      and l.entry_date between month_start and as_of
      and arhittek_finance.construction_readonly(l.project_id);
  return jsonb_build_object('revenue', fee, 'expense', costs);
end $$;
revoke all on function arhittek_finance.monthly_construction_actuals(date) from public;
grant execute on function arhittek_finance.monthly_construction_actuals(date) to anon, authenticated;

create or replace function public.get_financial_journal()
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  journal jsonb := arhittek_finance.snapshot();
  workspace jsonb := arhittek_finance.workspace();
begin
  return journal || jsonb_build_object('workspace', workspace || jsonb_build_object(
    'construction_month', arhittek_finance.monthly_construction_actuals((workspace->>'as_of')::date)
  ));
end $$;
