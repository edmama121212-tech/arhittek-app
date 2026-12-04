begin;

-- Keep the configured rate in projects. The marker distinguishes an explicit
-- zero percent from a legacy project without an agreement or a saved markup.
create table arhittek_finance.construction_fee_percentage_terms (
  project_id uuid primary key references public.projects(id) on delete cascade
);
alter table arhittek_finance.construction_fee_percentage_terms enable row level security;
revoke all on arhittek_finance.construction_fee_percentage_terms from public,anon,authenticated,service_role;

alter function arhittek_finance.workspace() rename to workspace_before_site_fee_terms;
revoke all on function arhittek_finance.workspace_before_site_fee_terms() from public,anon,authenticated,service_role;

create function arhittek_finance.workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; rates jsonb;
begin
  result:=arhittek_finance.workspace_before_site_fee_terms();
  select coalesce(jsonb_object_agg(p.id,p.fee_percent),'{}') into rates
  from arhittek_finance.construction_fee_percentage_terms t
  join public.projects p on p.id=t.project_id
  where p.deleted_at is null and p.fee_percent between 0 and 100
    and p.fee_percent=round(p.fee_percent,2)
    and arhittek_finance.construction_readonly(p.id)
    and not exists(select 1 from arhittek_finance.construction_fee_agreements a where a.project_id=p.id);
  return result||jsonb_build_object('construction_fee_percentage_terms',rates);
end $$;

revoke all on function arhittek_finance.workspace() from public;
grant execute on function arhittek_finance.workspace() to anon,authenticated,service_role;

create function arhittek_finance.set_site_fee_terms(p jsonb,op uuid,expected bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid := arhittek_finance.actor();
  target uuid;
  term_mode text := p->>'mode';
  rate numeric;
  fixed_amount numeric;
  old_amount numeric;
  old_rate numeric;
  explicit_percent boolean;
  project_name text;
  current_revision bigint;
  saved_revision bigint;
  prior arhittek_finance.workspace_requests;
  request_value jsonb := jsonb_build_object('command','set_site_fee_terms','payload',p);
  portal_published boolean;
  portal_fingerprint text;
  carry_fingerprint boolean;
  portal_revision bigint;
begin
  if not exists(select 1 from arhittek_security.app_owner o where o.singleton and o.employee_id=actor_id) then
    raise insufficient_privilege using message='Условия гонорара доступны только владельцу';
  end if;
  if op is null or jsonb_typeof(p) is distinct from 'object' or term_mode is null
     or term_mode not in ('percent','fixed') or p->>'project_id' is null then
    raise invalid_parameter_value using message='Проверьте объект и условия гонорара';
  end if;
  begin
    target:=(p->>'project_id')::uuid;
  exception when invalid_text_representation then
    raise invalid_parameter_value using message='Проверьте объект';
  end;
  if term_mode='percent' then
    if jsonb_typeof(p->'rate') is distinct from 'number' or p?'amount' then
      raise invalid_parameter_value using message='Укажите процент гонорара';
    end if;
    rate:=(p->>'rate')::numeric;
    if rate not between 0 and 100 or rate<>round(rate,2) then
      raise invalid_parameter_value using message='Укажите процент от 0 до 100 с точностью до двух знаков';
    end if;
  else
    if jsonb_typeof(p->'amount') is distinct from 'number' or p?'rate' then
      raise invalid_parameter_value using message='Укажите фиксированную сумму гонорара';
    end if;
    fixed_amount:=arhittek_finance.money((p->>'amount')::numeric);
    if fixed_amount<0 then
      raise invalid_parameter_value using message='Гонорар не может быть отрицательным';
    end if;
  end if;

  select revision into current_revision from arhittek_finance.settings where singleton for update;
  select * into prior from arhittek_finance.workspace_requests where id=op;
  if found then
    if prior.actor is distinct from actor_id or prior.request is distinct from request_value then
      raise check_violation using message='Эта запись уже подтверждена с другими данными';
    end if;
    return public.get_financial_journal();
  end if;
  if exists(select 1 from arhittek_finance.operations where id=op) then
    raise check_violation using message='Эта запись уже подтверждена с другими данными';
  end if;
  if current_revision is null or expected is distinct from current_revision then
    raise serialization_failure using message='Данные изменились. Обновите карточку объекта';
  end if;
  select name,fee_percent into project_name,old_rate from public.projects
  where id=target and deleted_at is null for update;
  if not found or not arhittek_finance.construction_readonly(target) then
    raise invalid_parameter_value using message='Строительный объект недоступен';
  end if;

  select agreed_amount into old_amount from arhittek_finance.construction_fee_agreements where project_id=target;
  explicit_percent:=exists(select 1 from arhittek_finance.construction_fee_percentage_terms where project_id=target);
  -- The existing customer snapshot also carries the saved numeric rate.
  -- Preserve a valid rate for switching back, including a previous zero.
  if term_mode='fixed' then
    rate:=case when old_rate between 0 and 100 and old_rate=round(old_rate,2) then old_rate else 0 end;
  end if;

  saved_revision:=current_revision;
  if old_rate is distinct from rate or old_amount is distinct from fixed_amount
      or explicit_percent is distinct from (term_mode='percent') then
    select published,source_fingerprint into portal_published,portal_fingerprint
    from arhittek_client_private.project_settings where project_id=target for update;
    if portal_published then
      carry_fingerprint:=portal_fingerprint=arhittek_client_private.source_fingerprint(target);
    end if;

    if old_rate is distinct from rate then
      update public.projects set fee_percent=rate,updated_at=clock_timestamp() where id=target;
    end if;
    if term_mode='percent' then
      delete from arhittek_finance.construction_fee_agreements where project_id=target;
      insert into arhittek_finance.construction_fee_percentage_terms(project_id) values(target)
        on conflict (project_id) do nothing;
    else
      delete from arhittek_finance.construction_fee_percentage_terms where project_id=target;
      insert into arhittek_finance.construction_fee_agreements(project_id,agreed_amount) values(target,fixed_amount)
        on conflict (project_id) do update set agreed_amount=excluded.agreed_amount;
    end if;

    if portal_published then
      -- Changing the agreed terms must not silently reverify edited documents.
      update arhittek_client_private.project_settings
      set revision=revision+1,source_fingerprint=case when carry_fingerprint and old_rate is distinct from rate
        then arhittek_client_private.source_fingerprint(target) else source_fingerprint end
      where project_id=target returning revision into portal_revision;
      insert into arhittek_client_private.terms(project_id,company_fee_rate,revision,confirmed_by)
      values(target,rate,portal_revision,actor_id)
      on conflict (project_id) do update set company_fee_rate=excluded.company_fee_rate,
        revision=excluded.revision,confirmed_at=now(),confirmed_by=excluded.confirmed_by;
    end if;

    update arhittek_finance.settings set revision=revision+1 where singleton returning revision into saved_revision;
    insert into arhittek_finance.plan_history(request_id,entity,before_value,after_value,actor)
    values(op,'set_site_fee_terms',jsonb_build_object('project_id',target,'mode',
      case when old_amount is not null then 'fixed' when explicit_percent or old_rate>0 then 'percent' else null end,
      'rate',old_rate,'amount',old_amount),
      jsonb_build_object('project_id',target,'mode',term_mode,'rate',rate,'amount',fixed_amount,
        'label','Условия гонорара · '||project_name),actor_id);
  end if;
  insert into arhittek_finance.workspace_requests(id,request,revision,actor) values(op,request_value,saved_revision,actor_id);
  return public.get_financial_journal();
end $$;
revoke all on function arhittek_finance.set_site_fee_terms(jsonb,uuid,bigint) from public,anon,authenticated,service_role;

alter function arhittek_finance.command(text,jsonb,uuid,bigint) rename to command_before_site_fee_terms;
revoke all on function arhittek_finance.command_before_site_fee_terms(text,jsonb,uuid,bigint) from public,anon,authenticated,service_role;
create function arhittek_finance.command(cmd text,p jsonb,op uuid,expected bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if cmd='set_site_fee_terms' then
    return arhittek_finance.set_site_fee_terms(p,op,expected);
  end if;
  return arhittek_finance.command_before_site_fee_terms(cmd,p,op,expected);
end $$;
revoke all on function arhittek_finance.command(text,jsonb,uuid,bigint) from public;
grant execute on function arhittek_finance.command(text,jsonb,uuid,bigint) to anon,authenticated,service_role;

create or replace function public.confirm_financial_operation(p_command text,p_payload jsonb,p_operation uuid,p_revision bigint)
returns jsonb language sql security invoker set search_path='' as $$
  select arhittek_finance.command(p_command,p_payload,p_operation,p_revision)
$$;

notify pgrst,'reload schema';
commit;
