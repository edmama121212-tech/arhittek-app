begin;

-- Customer fee money received separately is ordinary company cash, linked to
-- its building project for reporting. It never credits or debits the site.
create table arhittek_finance.construction_fee_income (
  income_id uuid primary key references public.company_income(id),
  project_id uuid not null references public.projects(id)
);
alter table arhittek_finance.construction_fee_income enable row level security;
revoke all on arhittek_finance.construction_fee_income from public,anon,authenticated,service_role;

create function arhittek_finance.construction_fee_facts()
returns table(project uuid,paid_date date,amount numeric,source text)
language sql stable set search_path='' as $$
  with fees as (
    select o.id,split_part(k.key,':',2)::uuid project,(o.changes->>'reserve')::numeric amount,'budget'::text source,
      coalesce((select (c.after_value->>'date')::date from arhittek_finance.payment_date_corrections c
        where c.source_operation=o.id order by c.created_at desc,c.id desc limit 1),
        (o.request#>>'{payload,date}')::date,(o.created_at at time zone 'Europe/Moscow')::date) paid_date
    from arhittek_finance.operations o cross join lateral jsonb_each_text(o.changes) k
    where o.kind='transfer' and k.key like 'project:%' and k.value::numeric<0
      and arhittek_finance.funding_object(k.key) is not null and (o.changes->>'reserve')::numeric=-k.value::numeric
    union all
    select o.id,f.project_id,i.amount,'direct',i.income_date
    from arhittek_finance.construction_fee_income f
    join public.company_income i on i.id=f.income_id
    join arhittek_finance.operations o on o.source_table='company_income' and o.source_id=i.id and o.kind='receipt'
  )
  select f.project,f.paid_date,f.amount,f.source from fees f
  union all
  select f.project,(r.created_at at time zone 'Europe/Moscow')::date,-f.amount,f.source
  from fees f join arhittek_finance.operations r on r.reverses=f.id
$$;
revoke all on function arhittek_finance.construction_fee_facts() from public,anon,authenticated,service_role;

create or replace function arhittek_finance.construction_fee_movements()
returns table(project uuid,paid_date date,amount numeric) language sql stable set search_path='' as $$
  select f.project,f.paid_date,f.amount from arhittek_finance.construction_fee_facts() f
$$;

do $migration$
declare
  def text:=pg_get_functiondef('arhittek_finance.record_owner_chat(jsonb,uuid,bigint)'::regprocedure);
  kinds text:='''site_receipt'',''site_expense'',''site_fee''';
  find_direct text:=$lookup$
  elsif kind='site_fee_direct' then
    select jsonb_build_object('id',r.id,'purpose',r.description) into previous
    from arhittek_finance.construction_fee_income f join public.company_income r on r.id=f.income_id
    where f.project_id=target_project and r.deleted_at is null and r.income_date=paid_on and r.amount=value
    order by r.created_at desc,r.id desc limit 1;
$lookup$;
  incoming text:=$incoming$
    if kind in ('company_income','site_fee_direct') then
      insert into public.company_income(id,category,amount,income_date,description)
      values(op,case when kind='site_fee_direct' then 'Гонорар строительства' else income_category end,value,paid_on,purpose);
      if kind='site_fee_direct' then
        insert into arhittek_finance.construction_fee_income(income_id,project_id) values(op,target_project);
      end if;
$incoming$;
  source_note text:='  if kind=''site_fee'' then';
  source_guard text:=$guard$
  if kind='site_fee' and (p->>'fee_source') is distinct from 'budget' then
    raise sqlstate '22023' using message='Укажите, получен гонорар из бюджета объекта или отдельным платежом.';
  end if;
$guard$;
  income_anchor text:=$old$    if kind='company_income' then
      insert into public.company_income(id,category,amount,income_date,description)
      values(op,income_category,value,paid_on,purpose);
$old$;
begin
  if position(kinds in def)=0 or position(income_anchor in def)=0 or
     position('elsif kind=''site_fee'' then' in def)=0 or position(source_note in def)=0 then
    raise exception 'Unrecognized money entry definition';
  end if;
  def:=replace(def,kinds,kinds||',''site_fee_direct''');
  def:=replace(def,'  elsif kind=''site_fee'' then',find_direct||'  elsif kind=''site_fee'' then');
  def:=replace(def,source_note,source_guard||source_note);
  execute replace(def,income_anchor,incoming);
end $migration$;

alter function arhittek_finance.command(text,jsonb,uuid,bigint) rename to command_before_direct_site_fee;
revoke all on function arhittek_finance.command_before_direct_site_fee(text,jsonb,uuid,bigint) from public,anon,authenticated,service_role;
create function arhittek_finance.command(cmd text,p jsonb,op uuid,expected bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare receipt jsonb;
begin
  if cmd='receive_site_fee_direct' then
    receipt:=arhittek_finance.record_owner_chat(p||jsonb_build_object('kind','site_fee_direct'),op,expected);
    if receipt->>'status'='duplicate' then
      raise sqlstate '23514' using message='Поступление на эту сумму по объекту уже записано за этот день.';
    end if;
    return public.get_financial_journal();
  end if;
  return arhittek_finance.command_before_direct_site_fee(cmd,p,op,expected);
end $$;
revoke all on function arhittek_finance.command(text,jsonb,uuid,bigint) from public;
grant execute on function arhittek_finance.command(text,jsonb,uuid,bigint) to anon,authenticated,service_role;
create or replace function public.confirm_financial_operation(p_command text,p_payload jsonb,p_operation uuid,p_revision bigint)
returns jsonb language sql security invoker set search_path='' as $$
  select arhittek_finance.command(p_command,p_payload,p_operation,p_revision)
$$;

alter function arhittek_finance.workspace() rename to workspace_before_direct_site_fee;
revoke all on function arhittek_finance.workspace_before_direct_site_fee() from public,anon,authenticated,service_role;
create function arhittek_finance.workspace() returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; budget_fees jsonb; direct_ids jsonb;
begin
  perform arhittek_finance.actor();
  result:=arhittek_finance.workspace_before_direct_site_fee();
  select coalesce(jsonb_object_agg(project,amount),'{}') into budget_fees from (
    select project,sum(amount) amount from arhittek_finance.construction_fee_facts()
    where source='budget' and paid_date<=(result->>'as_of')::date group by project
  ) grouped;
  select coalesce(jsonb_agg(income_id),'[]') into direct_ids from arhittek_finance.construction_fee_income;
  return result||jsonb_build_object('construction_fee_sources',true,
    'construction_fees_from_budget',budget_fees,'construction_direct_fee_ids',direct_ids);
end $$;
revoke all on function arhittek_finance.workspace() from public;
grant execute on function arhittek_finance.workspace() to anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
