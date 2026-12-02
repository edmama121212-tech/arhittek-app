begin;

-- A fee agreement records a commercial term only. Received fees still come
-- exclusively from the posted construction fee movements.
create table arhittek_finance.construction_fee_agreements (
  project_id uuid primary key references public.projects(id) on delete cascade,
  agreed_amount numeric not null check (agreed_amount between 0 and 1000000000000 and agreed_amount=round(agreed_amount,2))
);
alter table arhittek_finance.construction_fee_agreements enable row level security;
revoke all on arhittek_finance.construction_fee_agreements from public,anon,authenticated,service_role;

create or replace function arhittek_finance.workspace()
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; budget_fees jsonb; direct_ids jsonb; agreements jsonb;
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
  return result||jsonb_build_object('construction_fee_sources',true,
    'construction_fees_from_budget',budget_fees,'construction_direct_fee_ids',direct_ids,
    'construction_fee_agreements',agreements);
end $$;

create or replace function arhittek_finance.command(cmd text,p jsonb,op uuid,expected bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  receipt jsonb;
  owner_id uuid;
  target uuid;
  agreed numeric;
  old_amount numeric;
  project_name text;
  cfg arhittek_finance.settings;
  prior arhittek_finance.workspace_requests;
  request_value jsonb;
  saved_rev bigint;
begin
  if cmd='receive_site_fee_direct' then
    receipt:=arhittek_finance.record_owner_chat(p||jsonb_build_object('kind','site_fee_direct'),op,expected);
    if receipt->>'status'='duplicate' then
      raise sqlstate '23514' using message='Поступление на эту сумму по объекту уже записано за этот день.';
    end if;
    return public.get_financial_journal();
  end if;

  if cmd='set_site_fee_agreement' then
    owner_id:=arhittek_finance.actor();
    target:=(p->>'project_id')::uuid;
    if op is null or target is null or not coalesce(p?'amount',false) then
      raise sqlstate '22023' using message='Проверьте объект и согласованную сумму гонорара.';
    end if;
    if p->>'amount' is not null then
      agreed:=arhittek_finance.money((p->>'amount')::numeric);
      if agreed<0 then raise sqlstate '22023' using message='Гонорар не может быть отрицательным.'; end if;
    end if;
    request_value:=jsonb_build_object('command',cmd,'payload',p);
    select * into cfg from arhittek_finance.settings where singleton for update;
    select * into prior from arhittek_finance.workspace_requests where id=op;
    if found then
      if prior.actor is distinct from owner_id or prior.request is distinct from request_value then
        raise sqlstate '23514' using message='Эта запись уже подтверждена с другими данными.';
      end if;
      return public.get_financial_journal();
    end if;
    if exists(select 1 from arhittek_finance.operations where id=op) then
      raise sqlstate '23514' using message='Эта запись уже подтверждена с другими данными.';
    end if;
    if expected is distinct from cfg.revision then
      raise sqlstate '40001' using message='Данные изменились. Обновите карточку объекта.';
    end if;
    select name into project_name from public.projects where id=target and deleted_at is null for share;
    if not found or not arhittek_finance.construction_readonly(target) then
      raise sqlstate '22023' using message='Строительный объект недоступен.';
    end if;
    select agreed_amount into old_amount from arhittek_finance.construction_fee_agreements where project_id=target;
    saved_rev:=cfg.revision;
    if agreed is distinct from old_amount then
      if agreed is null then
        delete from arhittek_finance.construction_fee_agreements where project_id=target;
      else
        insert into arhittek_finance.construction_fee_agreements(project_id,agreed_amount) values(target,agreed)
          on conflict (project_id) do update set agreed_amount=excluded.agreed_amount;
      end if;
      update arhittek_finance.settings set revision=revision+1 where singleton returning revision into saved_rev;
      insert into arhittek_finance.plan_history(request_id,entity,before_value,after_value,actor)
        values(op,cmd,jsonb_build_object('project_id',target,'amount',old_amount),
          jsonb_build_object('project_id',target,'amount',agreed,'label','Согласованный гонорар · '||project_name),owner_id);
    end if;
    insert into arhittek_finance.workspace_requests(id,request,revision,actor) values(op,request_value,saved_rev,owner_id);
    return public.get_financial_journal();
  end if;
  return arhittek_finance.command_before_direct_site_fee(cmd,p,op,expected);
end $$;

notify pgrst,'reload schema';
commit;
