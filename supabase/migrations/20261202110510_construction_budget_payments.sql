begin;

create or replace function arhittek_finance.workspace()
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; budget_fees jsonb; direct_ids jsonb; agreements jsonb; budget_activity jsonb;
begin
  perform arhittek_finance.actor();
  result:=arhittek_finance.workspace_before_direct_site_fee();
  select coalesce(jsonb_object_agg(project,amount),'{}') into budget_fees from (
    select project,sum(amount) amount from arhittek_finance.construction_fee_facts()
    where source='budget' and paid_date<=(result->>'as_of')::date group by project
  ) grouped;
  select coalesce(jsonb_agg(income_id),'[]') into direct_ids from arhittek_finance.construction_fee_income;
  select coalesce(jsonb_object_agg(a.project_id,a.agreed_amount),'{}') into agreements
    from arhittek_finance.construction_fee_agreements a join public.projects p on p.id=a.project_id
    where p.deleted_at is null and arhittek_finance.construction_readonly(p.id);

  -- Net each movement within a single site first. Money held for future
  -- payments stays in the site budget, and a canceled movement counts zero.
  with movements as (
    select site.key project_id,site.value::numeric amount
    from arhittek_finance.operations o
    cross join lateral jsonb_each_text(arhittek_finance.object_cash_map(o.changes)) site
    where o.reverses is null and not exists(select 1 from arhittek_finance.operations undo where undo.reverses=o.id)
  )
  select coalesce(jsonb_object_agg(project_id,jsonb_build_object('received',received,'spent',spent)),'{}')
    into budget_activity from (
      select project_id,sum(greatest(amount,0)) received,sum(greatest(-amount,0)) spent
      from movements group by project_id
  ) grouped;

  return result||jsonb_build_object('construction_fee_sources',true,
    'construction_fees_from_budget',budget_fees,'construction_direct_fee_ids',direct_ids,
    'construction_fee_agreements',agreements,'construction_budget_activity',budget_activity);
end $$;

notify pgrst,'reload schema';
commit;
