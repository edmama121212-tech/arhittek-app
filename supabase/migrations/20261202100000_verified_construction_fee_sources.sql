begin;

-- A verified source correction supersedes the internal transfer while retaining
-- it and its reversal in the immutable journal. Revenue uses the original
-- actual payment date, even if the source is corrected in a later month.
create or replace function arhittek_finance.construction_fee_facts()
returns table(project uuid,paid_date date,amount numeric,source text)
language sql stable set search_path='' as $$
  with transfers as (
    select o.id,split_part(k.key,':',2)::uuid project,(o.changes->>'reserve')::numeric amount,'budget'::text source,
      coalesce((select (c.after_value->>'date')::date from arhittek_finance.payment_date_corrections c
        where c.source_operation=o.id order by c.created_at desc,c.id desc limit 1),
        (o.request#>>'{payload,date}')::date,(o.created_at at time zone 'Europe/Moscow')::date) paid_date
    from arhittek_finance.operations o cross join lateral jsonb_each_text(o.changes) k
    where o.kind='transfer' and k.key like 'project:%' and k.value::numeric<0
      and arhittek_finance.funding_object(k.key) is not null and (o.changes->>'reserve')::numeric=-k.value::numeric
  ), corrected as (
    select cash.id,t.project,t.amount,'direct'::text source,t.paid_date,t.id supersedes
    from transfers t
    join arhittek_finance.operations undo on undo.reverses=t.id and undo.kind='reverse'
    join arhittek_finance.operations cash on cash.id::text=undo.request->>'replacement'
    where undo.request->>'command'='correct_construction_fee_source' and cash.kind='receipt'
      and cash.request->>'command'='correct_construction_fee_source'
      and cash.request->>'supersedes'=t.id::text and cash.cash_delta=t.amount
      and cash.changes=jsonb_build_object('reserve',t.amount)
  ), fees as (
    select t.id,t.project,t.amount,t.source,t.paid_date from transfers t
    where not exists(select 1 from corrected c where c.supersedes=t.id)
    union all
    select o.id,f.project_id,i.amount,'direct',i.income_date
    from arhittek_finance.construction_fee_income f
    join public.company_income i on i.id=f.income_id
    join arhittek_finance.operations o on o.source_table='company_income' and o.source_id=i.id and o.kind='receipt'
    union all
    select id,project,amount,source,paid_date from corrected
  )
  select f.project,f.paid_date,f.amount,f.source from fees f
  union all
  select f.project,(r.created_at at time zone 'Europe/Moscow')::date,-f.amount,f.source
  from fees f join arhittek_finance.operations r on r.reverses=f.id
$$;

notify pgrst,'reload schema';
commit;
