-- On-demand owner review. Keep decimal strings intact across the JSON boundary.
-- No data repairs, new postings, dynamic SQL, grants on tables or locks on writers.
begin;
create or replace function arhittek_finance.owner_money_review()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform arhittek_finance.actor();
  return (
    with precision_rows as (
      select p.id project_id, p.id row_id, v.field, v.amount
      from public.projects p
      cross join lateral (values ('balance',p.balance), ('expenses',p.expenses),
        ('price',p.price), ('advance',p.advance)) as v(field,amount)
      where p.deleted_at is null and v.amount <> round(v.amount,2)
      union all
      select l.project_id,l.id,'ledger_amount',l.amount from public.ledger_entries l
        where l.deleted_at is null and l.amount <> round(l.amount,2)
      union all
      select i.project_id,i.id,'invoice_amount',i.amount from public.invoices i
        where i.amount <> round(i.amount,2)
      union all
      select null::uuid,e.id,'expense_amount',e.amount from public.company_expenses e
        where e.deleted_at is null and e.amount <> round(e.amount,2)
      union all
      select null::uuid,i.id,'income_amount',i.amount from public.company_income i
        where i.deleted_at is null and i.amount <> round(i.amount,2)
    ), unlinked as (
      -- A direct journal payment without a reference cannot be matched by amount.
      select o.revision, (o.created_at at time zone 'Europe/Moscow')::date posted,
        -o.cash_delta amount, o.reason, arhittek_finance.funding_object(k.key) project_id,
        -k.value::numeric allocated
      from arhittek_finance.operations o cross join lateral jsonb_each_text(o.changes) k
      where o.kind='payment' and o.cash_delta<0 and o.reverses is null
        and o.source_table is null and k.value::numeric<0
        and not exists(select from arhittek_finance.operations r where r.reverses=o.id)
    )
    select jsonb_build_object(
      'revision',s.revision,'as_of',(now() at time zone 'Europe/Moscow')::date,
      'precision_rows',coalesce((select jsonb_agg(jsonb_build_object(
        'project_id',v.project_id,'row_id',v.row_id,'field',v.field,
        'original',v.amount::text,'rounded',round(v.amount,2)::text,
        'difference',(v.amount-round(v.amount,2))::text
      ) order by v.project_id,v.field,v.row_id) from precision_rows v),'[]'::jsonb),
      'unlinked',coalesce((select jsonb_agg(to_jsonb(d) order by d.revision desc) from unlinked d),'[]'::jsonb),
      'last_posted',(select max(created_at) from arhittek_finance.operations),
      'last_count',(select max(o.created_at) from arhittek_finance.operations o
        where o.kind in ('wallet_reconcile','reconcile','activate') and not (o.request?'duplicate_debit')
        and not exists(select from arhittek_finance.operations r where r.reverses=o.id))
    ) from arhittek_finance.settings s where singleton
  );
end $$;
create or replace function public.get_owner_money_review()
returns jsonb language sql stable security invoker set search_path='' as $$
  select arhittek_finance.owner_money_review()
$$;
revoke all on function arhittek_finance.owner_money_review(),public.get_owner_money_review() from public,anon,authenticated,service_role;
grant execute on function arhittek_finance.owner_money_review(),public.get_owner_money_review() to anon,authenticated;
notify pgrst,'reload schema';
commit;
