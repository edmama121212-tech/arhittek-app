-- Optional contract items for project work. A NULL plan uses legacy role rules.
-- Do not update contracts, accruals or ledger rows at installation time.
set local lock_timeout='5s';
alter table public.projects add column fee_plan jsonb;

create function arhittek_security.validate_project_fee_plan()
returns trigger language plpgsql security invoker set search_path='' as $validate$
declare
  plan jsonb:=new.fee_plan; item jsonb; rule jsonb; k text; label text; item_id text;
  worker uuid; rate numeric; amount numeric; basis numeric;
  subtotal numeric:=0; allocated numeric:=0;
  names text[]:='{}'; prices jsonb:='{}'; amounts jsonb:='{}'; shares jsonb:='{}';
begin
  if plan is null and (tg_op='INSERT' or old.fee_plan is null) then return new; end if;
  if current_user in ('anon','authenticated') and public.has_admin_session() is not true then
    raise insufficient_privilege using message='Only the owner can set project fee rules';
  end if;
  if plan is null then return new; end if;
  if jsonb_typeof(plan)<>'object' or jsonb_typeof(plan->'services') is distinct from 'array'
    or plan-array['services','main','co']<>'{}'::jsonb
    or coalesce(new.price,0)<=0 or new.price<>round(new.price,2)
    or coalesce(new.fee_base,'') not in ('price','profit')
    or arhittek_security.category_is_construction(new.category_id)
    or new.employee_id=new.co_employee_id then
      raise check_violation using message='Invalid contract or employee slots';
  end if;
  for item in select value from jsonb_array_elements(plan->'services') loop
    label:=lower(regexp_replace(btrim(item->>'name'),'[[:space:]]+',' ','g'));
    item_id:=item->>'id';
    if jsonb_typeof(item)<>'object' or item-array['id','name','amount']<>'{}'::jsonb
      or jsonb_typeof(item->'id') is distinct from 'string' or item_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or prices ? item_id or jsonb_typeof(item->'name') is distinct from 'string'
      or length(btrim(label)) not between 1 and 100 or label=any(names)
      or jsonb_typeof(item->'amount') is distinct from 'number' then
      raise check_violation using message='Invalid or duplicate contract item';
    end if;
    amount:=(item->>'amount')::numeric;
    if amount<=0 or amount<>round(amount,2) then
      raise check_violation using message='Invalid contract item price';
    end if;
    names:=array_append(names,label);
    prices:=prices||jsonb_build_object(item_id,amount);
    subtotal:=subtotal+amount;
  end loop;
  if subtotal>0 and subtotal<>new.price then
    raise check_violation using message='Contract total differs from its items';
  end if;

  foreach k in array array['main','co'] loop
    rule:=nullif(plan->k,'null'::jsonb);
    worker:=case when k='main' then new.employee_id else new.co_employee_id end;
    rate:=case when k='main' then new.fee_percent else new.co_fee_percent end;
    if rule is null then
      if subtotal>0 and (worker is not null or coalesce(rate,0)<>0) then
        raise check_violation using message='Choose a fee basis for this employee';
      end if;
      continue;
    end if;
    if worker is null or rate is null or rate<0 or rate>100 or rate<>round(rate,2)
        or jsonb_typeof(rule)<>'object' then
      raise check_violation using message='Invalid employee or rate';
    end if;
    if rule->>'kind'='fixed' and rule-array['kind','amount']='{}'::jsonb
        and jsonb_typeof(rule->'amount')='number' then
      amount:=(rule->>'amount')::numeric;
      if rate<>0 or amount<=0 or amount<>round(amount,2) then
        raise check_violation using message='Invalid fixed fee';
      end if;
    elsif rule='{"kind":"contract"}'::jsonb then
      amount:=round(new.price*rate/100,2);
    elsif rule->>'kind'='service' and rule-array['kind','id']='{}'::jsonb
        and prices ? (rule->>'id') then
      item_id:=rule->>'id';basis:=(prices->>item_id)::numeric;
      amount:=round(basis*rate/100,2);
      shares:=shares||jsonb_build_object(item_id,coalesce((shares->>item_id)::numeric,0)+rate);
      amounts:=amounts||jsonb_build_object(item_id,coalesce((amounts->>item_id)::numeric,0)+amount);
      if (shares->>item_id)::numeric>100 or (amounts->>item_id)::numeric>basis then
        raise check_violation using message='Contract item is overallocated';
      end if;
    else
      raise check_violation using message='Unknown contract fee rule';
    end if;
    allocated:=allocated+amount;
  end loop;
  if allocated>new.price then raise check_violation using message='Fees exceed the contract'; end if;
  return new;
end
$validate$;
revoke all on function arhittek_security.validate_project_fee_plan() from public,anon,authenticated,service_role;
create trigger arhittek_validate_project_fee_plan before insert or update of fee_plan,price,category_id,
  employee_id,co_employee_id,fee_percent,co_fee_percent,fee_base on public.projects
  for each row execute function arhittek_security.validate_project_fee_plan();

-- Keep the existing private, append-only payroll history and its permissions.
CREATE OR REPLACE FUNCTION arhittek_security.project_payroll_terms(p public.projects)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'employee_id',p.employee_id,'co_employee_id',p.co_employee_id,
    'employee_role',coalesce(e.role,''),'co_employee_role',coalesce(co.role,''),
    'fee_base',coalesce(nullif(p.fee_base,''),c.fee_base,'profit'),
    'fee_percent',coalesce(p.fee_percent,case when e.is_salaried then 0 else c.fee_percent end,0),
    'co_fee_percent',coalesce(p.co_fee_percent,0),'price',coalesce(p.price,0),
    'category_id',p.category_id,'fee_plan',p.fee_plan)
  from (values (1)) one(x)
  left join public.categories c on c.id=p.category_id
  left join public.employees e on e.id=p.employee_id
  left join public.employees co on co.id=p.co_employee_id
$function$;
CREATE OR REPLACE FUNCTION arhittek_security.capture_project_payroll_terms()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare effective timestamptz:=statement_timestamp();
begin
  if tg_op='UPDATE' then
    if (old.employee_id,old.co_employee_id,old.fee_percent,old.co_fee_percent,old.fee_base,old.price,old.category_id,old.completed_at,old.fee_plan)
      is not distinct from (new.employee_id,new.co_employee_id,new.fee_percent,new.co_fee_percent,new.fee_base,new.price,new.category_id,new.completed_at,new.fee_plan) then
      return null;
    end if;
    if old.completed_at is null and new.completed_at is not null then effective:=new.completed_at; end if;
  elsif new.completed_at is not null then
    effective:=new.completed_at;
  end if;
  insert into arhittek_security.project_payroll_versions(project_id,effective_at,terms)
  values(new.id,effective,arhittek_security.project_payroll_terms(new));
  return null;
end
$function$;

create or replace trigger arhittek_capture_project_payroll_terms
after insert or update of employee_id,co_employee_id,fee_percent,co_fee_percent,fee_base,price,category_id,status_id,fee_plan
on public.projects for each row execute function arhittek_security.capture_project_payroll_terms();
-- Changing only a service must also invalidate a stale financial-close preview.
create or replace function arhittek_finance.fingerprint() returns text language sql stable set search_path='' as $fingerprint$
 select md5(jsonb_build_array(
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.ledger_entries x),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.company_income x),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.company_expenses x),
 (select coalesce(jsonb_agg(jsonb_build_array(id,category_id,status_id,employee_id,co_employee_id,price,advance,balance,expenses,fee_base,fee_percent,co_fee_percent,fee_paid,co_fee_paid,end_date,area,deleted_at) || case when fee_plan is null then '[]'::jsonb else jsonb_build_array(fee_plan) end order by id),'[]') from public.projects),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.invoices x),
 (select coalesce(jsonb_agg(jsonb_build_array(id,role,is_salaried,fixed_salary,active,deleted_at) order by id),'[]') from public.employees),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.categories x),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.timesheet_payments x),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.statuses x),
 (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]') from public.departments x),
 (select coalesce(jsonb_agg(jsonb_build_array(id,entity_id,changes,created_at) order by id),'[]') from public.audit_log where changes ? 'status_id' or action='cash_count')
 )::text)
$fingerprint$;
notify pgrst,'reload schema';
