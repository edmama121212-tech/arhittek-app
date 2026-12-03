begin;

-- A receipt created while correcting the source of a fee has no company_income
-- row. Resolve it through the original transfer and its explicit reversal.
create or replace function arhittek_finance.construction_fee_entries()
returns table(operation_id uuid,project uuid,paid_date date,amount numeric,source text,supersedes uuid)
language sql stable set search_path='' as $$
  with transfers as (
    select o.id,arhittek_finance.funding_object(k.key) project,
      coalesce((select (c.after_value->>'date')::date from arhittek_finance.payment_date_corrections c
        where c.source_operation=o.id order by c.created_at desc,c.id desc limit 1),
        (o.request#>>'{payload,date}')::date,(o.created_at at time zone 'Europe/Moscow')::date) paid_date,
      (o.changes->>'reserve')::numeric amount
    from arhittek_finance.operations o cross join lateral jsonb_each_text(o.changes) k
    where o.kind='transfer' and k.key like 'project:%' and k.value::numeric<0
      and arhittek_finance.funding_object(k.key) is not null and (o.changes->>'reserve')::numeric=-k.value::numeric
  ), corrected as (
    select cash.id,t.project,
      coalesce((select (c.after_value->>'date')::date from arhittek_finance.payment_date_corrections c
        where c.source_operation=cash.id order by c.created_at desc,c.id desc limit 1),t.paid_date) paid_date,
      t.amount,t.id supersedes
    from transfers t
    join arhittek_finance.operations undo on undo.reverses=t.id and undo.kind='reverse'
    join arhittek_finance.operations cash on cash.id::text=undo.request->>'replacement'
    where undo.request->>'command'='correct_construction_fee_source' and cash.kind='receipt'
      and cash.request->>'command'='correct_construction_fee_source'
      and cash.request->>'supersedes'=t.id::text and cash.cash_delta=t.amount
      and cash.changes=jsonb_build_object('reserve',t.amount)
  )
  select t.id,t.project,t.paid_date,t.amount,'budget',null::uuid from transfers t
  where not exists(select 1 from corrected c where c.supersedes=t.id)
  union all
  select o.id,f.project_id,i.income_date,i.amount,'direct',null::uuid
  from arhittek_finance.construction_fee_income f
  join public.company_income i on i.id=f.income_id
  join arhittek_finance.operations o on o.source_table='company_income' and o.source_id=i.id and o.kind='receipt'
  union all
  select c.id,c.project,c.paid_date,c.amount,'direct',c.supersedes from corrected c
$$;
revoke all on function arhittek_finance.construction_fee_entries() from public,anon,authenticated,service_role;

create or replace function arhittek_finance.construction_fee_facts()
returns table(project uuid,paid_date date,amount numeric,source text)
language sql stable set search_path='' as $$
  select f.project,f.paid_date,f.amount,f.source from arhittek_finance.construction_fee_entries() f
  union all
  select f.project,(r.created_at at time zone 'Europe/Moscow')::date,-f.amount,f.source
  from arhittek_finance.construction_fee_entries() f join arhittek_finance.operations r on r.reverses=f.operation_id
$$;

do $migration$
declare
  definition text:=pg_get_functiondef('arhittek_finance.correct_payment_date(jsonb,uuid,bigint)'::regprocedure);
  anchor text:='  elsif original.source_table in (';
  fee_case text:=$fee$
  elsif original.kind='receipt' and original.source_table is null and original.source_id is null
    and original.request->>'command'='correct_construction_fee_source' then
    select f.paid_date,f.amount into old_day,source_amount from arhittek_finance.construction_fee_entries() f
    where f.operation_id=original.id and f.supersedes is not null;
    if not found then
      raise sqlstate '23514' using message='Не удалось подтвердить отдельное поступление гонорара.';
    end if;
    source_name:='construction_fee';
    source_key:=original.id;
    field_name:='date';
    old_value:=jsonb_build_object('date',old_day);
$fee$;
begin
  if position(fee_case in definition)>0 then return; end if;
  if position(anchor in definition)=0 then raise exception 'Unrecognized payment date correction'; end if;
  execute replace(definition,anchor,fee_case||anchor);
end $migration$;

create or replace function arhittek_finance.payment_date_details(kind text,request jsonb)
returns jsonb language sql stable set search_path='' as $$
 select case
   when kind='payment_date_correction' then jsonb_build_object('source_operation',request->'source_operation',
     'previous_date',request->'previous_date','date',request->'date','amount',request->'amount')
   when kind='transfer' then jsonb_build_object('date',request#>'{payload,date}')
   when kind='receipt' and request->>'command'='correct_construction_fee_source' then (
     select jsonb_build_object('date',f.paid_date,'construction_fee_receipt',true)
     from arhittek_finance.construction_fee_entries() f
     join arhittek_finance.operations cash on cash.id=f.operation_id
     where f.supersedes::text=$2->>'supersedes' and cash.request=$2
   )
 end
$$;

notify pgrst,'reload schema';
commit;
