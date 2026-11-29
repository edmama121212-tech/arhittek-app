-- Ownership of a held payment follows its original funding, even after a plan
-- moves it to an obligation. Design project accounts belong to the company.
create or replace function arhittek_finance.funding_object(account text) returns uuid
language plpgsql stable set search_path='' as $$
declare project uuid;
begin
  if account like 'obligation:%' then
    select p.terms->>'original_funding' into account from arhittek_finance.plans p
      where p.id=split_part(account,':',2)::uuid;
  end if;
  if split_part(account,':',1) in ('project','costs','team') then
    project:=split_part(account,':',2)::uuid;
    if arhittek_finance.construction_readonly(project) then return project;end if;
  end if;
  return null;
end $$;
revoke all on function arhittek_finance.funding_object(text) from public,anon,authenticated;

create or replace function arhittek_finance.object_cash_map(accounts jsonb) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_object_agg(project,amount),'{}'::jsonb) from (
    select arhittek_finance.funding_object(b.key) project,sum(b.value::numeric) amount
      from jsonb_each_text(accounts) b group by 1
  ) totals where project is not null
$$;
revoke all on function arhittek_finance.object_cash_map(jsonb) from public,anon,authenticated;

create or replace function arhittek_finance.construction_fee_movements()
returns table(project uuid,paid_date date,amount numeric) language sql stable set search_path='' as $$
  with fees as (
    select o.id,split_part(k.key,':',2)::uuid project,(o.changes->>'reserve')::numeric amount,
      coalesce((o.request#>>'{payload,date}')::date,(o.created_at at time zone 'Europe/Moscow')::date) paid_date
    from arhittek_finance.operations o cross join lateral jsonb_each_text(o.changes) k
    where o.kind='transfer' and k.key like 'project:%' and k.value::numeric<0
      and arhittek_finance.funding_object(k.key) is not null and (o.changes->>'reserve')::numeric=-k.value::numeric
  )
  select f.project,f.paid_date,f.amount from fees f
  union all
  select f.project,(r.created_at at time zone 'Europe/Moscow')::date,-f.amount
    from fees f join arhittek_finance.operations r on r.reverses=f.id
$$;
revoke all on function arhittek_finance.construction_fee_movements() from public,anon,authenticated;

create or replace function arhittek_finance.workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; objects jsonb; object_total numeric; fees jsonb; labels jsonb;
begin
  perform arhittek_finance.actor();
  result:=arhittek_finance.workspace_before_company_cash();
  objects:=arhittek_finance.object_cash_map(result->'balances');
  select coalesce(sum(value::numeric),0) into object_total from jsonb_each_text(objects);
  select coalesce(jsonb_object_agg(project,amount),'{}'::jsonb) into fees from
    (select project,sum(amount) amount from arhittek_finance.construction_fee_movements()
      where paid_date<=(result->>'as_of')::date group by project) by_object;
  select coalesce(jsonb_object_agg(e.id,p.label),'{}'::jsonb) into labels from public.company_expenses e
    join arhittek_finance.settlements s on s.source_id=e.id and s.direction='expense'
    join arhittek_finance.plans p on p.id::text=s.plan_key
    where e.deleted_at is null and e.expense_date between date_trunc('month',(result->>'as_of')::date)::date and (result->>'as_of')::date;
  return result||jsonb_build_object('company_expense_labels',labels,'construction_cash_by_project',objects,'construction_fees_received',fees,
    'object_cash',object_total,'company_cash',(result->>'cash')::numeric-object_total);
end $$;

create or replace function arhittek_finance.monthly_construction_actuals(as_of date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare fees numeric;
begin
  perform arhittek_finance.actor();
  select coalesce(sum(amount),0) into fees from arhittek_finance.construction_fee_movements()
    where paid_date between greatest(date_trunc('month',as_of)::date,
      (select zero_start_date from arhittek_finance.settings where singleton)) and as_of;
  return jsonb_build_object('revenue',fees,'expense',0);
end $$;

-- Validate the source and the approved allocation while the source insert
-- still holds the journal lock. All normal forms, invoices and plans pass here.
create or replace function arhittek_finance.department_changes(project uuid,typ text,receipt boolean,
  amount numeric,allocation jsonb,planned boolean) returns jsonb language plpgsql set search_path='' as $$
declare
  site uuid; source record; b jsonb:=arhittek_finance.balances(); own numeric; shortfall numeric;
begin
  if project is not null and arhittek_finance.construction_readonly(project) then site:=project;end if;
  if site is not null and not planned and typ='withdrawal' then
    allocation:=jsonb_build_object('project:'||site,-amount);
  end if;
  for source in select key,value::numeric change from jsonb_each_text(allocation) where value::numeric<>0 loop
    if arhittek_finance.funding_object(source.key) is distinct from site then
      if site is not null and not planned and source.key='reserve' and source.change<0 then
        raise sqlstate '23514' using message='Недостаточно денег на объекте для этой выплаты';
      end if;
      raise sqlstate '23514' using message='Расходы объекта оплачиваются только из его бюджета. Проверьте объект и источник средств.';
    end if;
    if site is not null and source.change<0 and -source.change>arhittek_finance.amount(b,source.key) then
      raise sqlstate '23514' using message='Недостаточно денег на объекте для этой выплаты';
    end if;
    if site is null and planned and not receipt and source.key like 'project:%' and source.change<0 then
      shortfall:=greatest(0,-source.change-arhittek_finance.amount(b,source.key));
      allocation:=arhittek_finance.add(arhittek_finance.add(allocation,source.key,shortfall),'reserve',-shortfall);
    end if;
  end loop;
  if site is null and not receipt then
    select coalesce(sum(value::numeric),0) into own from jsonb_each_text(b)
      where arhittek_finance.funding_object(key) is null;
    if own<amount then raise sqlstate '23514' using message=format('Недостаточно денег компании. Доступно %s ₽.',greatest(0,own));end if;
  end if;
  return allocation;
end $$;
revoke all on function arhittek_finance.department_changes(uuid,text,boolean,numeric,jsonb,boolean) from public,anon,authenticated;

do $migration$
declare
  func text;
  planned_marker text:='  perform arhittek_finance.post(settlement.source_id,';
  regular_marker text:=' perform arhittek_finance.post(gen_random_uuid(),case when incoming';
  guard text:='account=''reserve'' and counted is true';
begin
  func:=pg_get_functiondef('arhittek_finance.capture()'::regprocedure);
  if position('arhittek_finance.department_changes(' in func)=0 then
    if position(planned_marker in func)=0 or position(regular_marker in func)=0 then raise exception 'Unknown capture definition'; end if;
    func:=replace(func,planned_marker,
      '  ch:=arhittek_finance.department_changes(nullif(r->>''project_id'','''')::uuid,typ,incoming,a,ch,true);'||chr(10)||planned_marker);
    execute replace(func,regular_marker,
      ' ch:=arhittek_finance.department_changes(project,typ,incoming,a,ch,false);'||chr(10)||regular_marker);
  end if;
  -- An actual company payment may use the company's full verified balance.
  -- The source guard above and the journal check below exclude all object cash.
  func:=pg_get_functiondef('arhittek_finance.post(uuid,text,text,numeric,jsonb,jsonb,text,uuid,uuid)'::regprocedure);
  if position('department_payment_v1' in func)=0 then
    if position(guard in func)=0 then raise exception 'Unknown spending limit';end if;
    execute replace(func,guard,
      'account=''reserve'' and (counted is true or (kind=''payment'' and delta<0)) /* department_payment_v1 */');
  end if;
end $migration$;

create or replace function arhittek_finance.guard_department_post() returns trigger
language plpgsql set search_path='' as $$
declare moves jsonb; moved numeric; d date; own_after numeric;
begin
  moves:=arhittek_finance.object_cash_map(new.changes);
  select coalesce(sum(value::numeric),0) into moved from jsonb_each_text(moves);
  if new.kind='transfer' and exists(select 1 from jsonb_each_text(moves) where value::numeric<>0) then
    if moved>=0 or (new.changes->>'reserve')::numeric is distinct from -moved
      or (select count(*) from jsonb_each_text(new.changes) where value::numeric<>0)<>2
      or not exists(select 1 from jsonb_each_text(new.changes) where key like 'project:%' and value::numeric=moved)
    then raise sqlstate '23514' using message='Из бюджета объекта можно перечислить компании только полученный гонорар';end if;
    d:=coalesce((new.request#>>'{payload,date}')::date,(new.created_at at time zone 'Europe/Moscow')::date);
    if d>(clock_timestamp() at time zone 'Europe/Moscow')::date or d<(select (activated_at at time zone 'Europe/Moscow')::date from arhittek_finance.settings where singleton)
    then raise sqlstate '22023' using message='Проверьте дату получения гонорара';end if;
  end if;
  if new.kind in ('payment','reverse') and new.cash_delta-moved<0 then
    select coalesce(sum(value::numeric),0) into own_after from jsonb_each_text(new.balances_after)
      where arhittek_finance.funding_object(key) is null;
    if own_after<0 then raise sqlstate '23514' using message='Недостаточно денег компании для этой операции';end if;
  end if;
  return new;
end $$;
revoke all on function arhittek_finance.guard_department_post() from public,anon,authenticated;
drop trigger if exists guard_department_post on arhittek_finance.operations;
create trigger guard_department_post before insert on arhittek_finance.operations
  for each row execute function arhittek_finance.guard_department_post();

create or replace function arhittek_finance.check_plan_department() returns trigger
language plpgsql set search_path='' as $$
declare account text; site uuid;
begin
  if tg_op='UPDATE' and (old.project_id,old.funding,old.terms->>'original_funding') is not distinct from
    (new.project_id,new.funding,new.terms->>'original_funding') then return new;end if;
  account:=case when new.funding like 'obligation:%' then new.terms->>'original_funding' else new.funding end;
  if new.project_id is not null and arhittek_finance.construction_readonly(new.project_id) then site:=new.project_id;end if;
  if arhittek_finance.funding_object(account) is distinct from site then
    raise sqlstate '23514' using message='Расходы объекта оплачиваются только из его бюджета. Проверьте источник плана.';
  end if;
  return new;
end $$;
revoke all on function arhittek_finance.check_plan_department() from public,anon,authenticated;
drop trigger if exists check_plan_department on arhittek_finance.plans;
create trigger check_plan_department before insert or update of project_id,funding,terms on arhittek_finance.plans
  for each row execute function arhittek_finance.check_plan_department();
