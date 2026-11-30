begin;

-- A chat proposal contains only fields the owner reviewed. Source rows still go
-- through the existing journal, account, spending and receipt-limit triggers.
create function arhittek_finance.record_owner_chat(p jsonb, op uuid, expected bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid:=arhittek_finance.actor();
  request_value jsonb:=jsonb_build_object('command','finance_chat','payload',p);
  cfg arhittek_finance.settings;
  prior arhittek_finance.workspace_requests;
  kind text:=p->>'kind';
  target_project uuid:=nullif(p->>'project_id','')::uuid;
  recipient_id uuid:=nullif(p->>'employee_id','')::uuid;
  wallet_id uuid:=nullif(p->>'wallet_id','')::uuid;
  repeat_source uuid:=nullif(p->>'repeat_source','')::uuid;
  counted_check uuid:=nullif(p->>'balance_check','')::uuid;
  treatment text:=coalesce(p->>'balance_treatment','');
  paid_on date:=(p->>'date')::date;
  value numeric:=arhittek_finance.money((p->>'amount')::numeric);
  purpose text:=btrim(p->>'purpose');
  period text:=p->>'payroll_month';
  project public.projects;
  recipient public.employees;
  previous_terms jsonb;
  is_site boolean;
  early_fee boolean:=false;
  journal_type text;
  ledger_note text;
  income_category text;
  previous jsonb;
  last_check jsonb;
  saved_rev bigint;
  headers_before text;
begin
  if op is null or kind is null or kind not in ('company_income','company_expense','project_receipt','project_expense',
     'site_receipt','site_expense','site_fee','project_fee','salary') then
    raise sqlstate '22023' using message='Выберите вид операции.';
  end if;
  select * into cfg from arhittek_finance.settings where singleton for update;
  select * into prior from arhittek_finance.workspace_requests where id=op;
  if found then
    if prior.actor is distinct from actor_id or prior.request is distinct from request_value then
      raise sqlstate '23514' using message='Эта операция уже подтверждена с другими данными.';
    end if;
    return jsonb_build_object('status','saved','revision',prior.revision,'source_id',op);
  end if;
  if not cfg.active then raise sqlstate '23514' using message='Завершите начальную сверку денежных средств.'; end if;
  if expected is distinct from cfg.revision then
    raise sqlstate '40001' using message='Журнал изменился. Обновите данные и ещё раз проверьте запись.';
  end if;
  if value<=0 or paid_on is null or paid_on>(clock_timestamp() at time zone 'Europe/Moscow')::date or
     paid_on<coalesce(cfg.zero_start_date,(cfg.activated_at at time zone 'Europe/Moscow')::date) or
     purpose is null or length(purpose) not between 3 and 180 or purpose ~* '\[(cash|plan|salary|funded):' then
    raise sqlstate '22023' using message='Проверьте положительную сумму, фактическую дату и назначение платежа.';
  end if;

  if (kind in ('project_receipt','project_expense','site_receipt','site_expense','site_fee','project_fee')) is distinct from
      (target_project is not null) or (kind in ('project_fee','salary')) is distinct from (recipient_id is not null) then
    raise sqlstate '22023' using message='Проверьте проект и получателя для выбранной операции.';
  end if;
  if target_project is not null then
    select * into project from public.projects where id=target_project and deleted_at is null for update;
    if not found then raise sqlstate '22023' using message='Проект или объект недоступен.'; end if;
    is_site:=arhittek_finance.construction_readonly(target_project);
    if is_site is distinct from (kind in ('site_receipt','site_expense','site_fee')) then
      raise sqlstate '23514' using message='Выбранный проект относится к другому отделу. Проверьте раздел учёта.';
    end if;
  end if;
  if recipient_id is not null then
    select * into recipient from public.employees where id=recipient_id for share;
    if not found then raise sqlstate '22023' using message='Сотрудник недоступен.'; end if;
  end if;
  if kind='project_fee' then
    if project.completed_at is not null then
      select terms into previous_terms from arhittek_security.project_payroll_versions
      where project_payroll_versions.project_id=project.id and effective_at<=project.completed_at
      order by effective_at desc,id desc limit 1;
    end if;
    if not coalesce(recipient_id in (
      case when previous_terms is null then project.employee_id else (previous_terms->>'employee_id')::uuid end,
      case when previous_terms is null then project.co_employee_id else (previous_terms->>'co_employee_id')::uuid end),false)
      and not (coalesce(project.fee_base='m2',false) and project.completed_at is not null and exists (
        select 1 from public.ledger_entries l where l.project_id=project.id and l.payee_employee_id=recipient.id
        and l.type='role_payout' and l.deleted_at is null)) then
      raise sqlstate '23514' using message='Этот сотрудник не числится получателем гонорара по выбранному проекту.';
    end if;
    early_fee:=project.completed_at is null and recipient.deleted_at is null and
      lower(trim(coalesce(recipient.role,''))) !~ '(^|[[:space:]])менеджер([[:space:]]|$)';
  end if;
  if kind='salary' and (period is null or period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     or period>substring(paid_on::text,1,7)) then
    raise sqlstate '22023' using message='Укажите месяц, за который выдали зарплату.';
  end if;

  if kind in ('salary','project_fee') then
    last_check:=arhittek_finance.latest_payroll_balance_check();
    if paid_on<=(last_check->>'date')::date then
      if treatment not in ('debit','included') or (treatment='included' and
          counted_check::text is distinct from (last_check->>'id')) or
         (treatment='debit' and counted_check is not null) then
        raise sqlstate '23514' using message='Уточните, вошла ли выплата в последнюю сверку остатка.';
      end if;
    elsif counted_check is not null or treatment='included' then
      raise sqlstate '22023' using message='Дата выплаты позже последней сверки остатка.';
    end if;
  elsif counted_check is not null or treatment<>'' then
    raise sqlstate '22023' using message='Учёт при сверке доступен в чате для выплат сотрудникам.';
  end if;
  if kind<>'site_fee' and not exists(select 1 from arhittek_finance.wallets w where w.id=wallet_id and w.active) then
    raise sqlstate '22023' using message='Выберите счёт, на котором прошла оплата.';
  end if;

  journal_type:=case kind
    when 'project_receipt' then case when p->>'payment_kind'='final_payment' then 'final_payment' else 'advance' end
    when 'project_expense' then 'project_expense' when 'site_receipt' then 'materials_budget'
    when 'site_expense' then 'expense' when 'project_fee' then 'fee_payment' when 'salary' then 'salary_payment'
  end;
  income_category:=case when p->>'income_category'='rent' then 'Аренда помещений' else 'Прочий доход' end;
  if kind='company_income' then
    select jsonb_build_object('id',r.id,'purpose',r.description) into previous from public.company_income r
    where r.deleted_at is null and r.income_date=paid_on and r.amount=value
      and lower(btrim(regexp_replace(coalesce(r.description,''),'\s*\[plan:[^\]]+\]','','g')))=lower(purpose)
    order by r.created_at desc,r.id desc limit 1;
  elsif kind='company_expense' then
    select jsonb_build_object('id',r.id,'purpose',r.description) into previous from public.company_expenses r
    where r.deleted_at is null and r.expense_date=paid_on and r.amount=value
      and lower(btrim(regexp_replace(coalesce(r.description,''),'\s*\[plan:[^\]]+\]','','g')))=lower(purpose)
    order by r.created_at desc,r.id desc limit 1;
  elsif kind='site_fee' then
    select jsonb_build_object('id',o.id,'purpose',o.reason) into previous from arhittek_finance.operations o
    where o.kind='transfer' and (o.changes->>('project:'||target_project))::numeric = -value
      and (o.changes->>'reserve')::numeric=value
      and coalesce(nullif(o.request#>>'{payload,date}','')::date,(o.created_at at time zone 'Europe/Moscow')::date)=paid_on
      and not exists(select 1 from arhittek_finance.operations reversal where reversal.reverses=o.id)
    order by o.revision desc limit 1;
  else
    select jsonb_build_object('id',r.id,'purpose',r.description) into previous from public.ledger_entries r
    where r.deleted_at is null and r.entry_date=paid_on and r.amount=value
      and r.project_id is not distinct from target_project and r.payee_employee_id is not distinct from recipient_id
      and (r.type=journal_type or kind='project_receipt' and r.type in ('advance','final_payment','income')
        or kind='site_receipt' and r.type in ('advance','materials_budget','construction_budget')
        or kind='site_expense' and r.type in ('expense','project_expense','payment'))
    order by r.created_at desc,r.id desc limit 1;
  end if;
  if previous is not null and repeat_source::text is distinct from (previous->>'id') then
    return jsonb_build_object('status','duplicate','existing',previous);
  end if;

  if kind='site_fee' then
    perform arhittek_finance.command('transfer',jsonb_build_object('from','project:'||target_project,'to','reserve',
      'amount',value,'date',paid_on,'reason',purpose),op,expected);
  else
    headers_before:=coalesce(nullif(current_setting('request.headers',true),''),'{}');
    perform set_config('request.headers',(headers_before::jsonb||
      jsonb_build_object('x-finance-client','1','x-finance-wallet',wallet_id::text))::text,true);
    if kind='company_income' then
      insert into public.company_income(id,category,amount,income_date,description)
      values(op,income_category,value,paid_on,purpose);
    elsif kind='company_expense' then
      insert into public.company_expenses(id,category,amount,expense_date,description)
      values(op,'Прочее',value,paid_on,purpose);
    else
      ledger_note:=case when kind='salary' then '[salary:'||period||'] '||purpose||' [funded:0]' else purpose end;
      insert into public.ledger_entries(id,project_id,payee_employee_id,type,amount,entry_date,description,received_by,
        payroll_advance,paid_in_balance_check)
      values(op,target_project,recipient_id,journal_type,value,paid_on,ledger_note,actor_id,early_fee,counted_check);
      if kind='project_receipt' then
        update public.projects set advance=coalesce(advance,0)+value,
          balance=greatest(0,coalesce(price,0)-coalesce(advance,0)-value) where id=project.id;
      elsif kind='project_fee' and not early_fee and project.fee_base is distinct from 'm2' then
        update public.projects set
          fee_paid=case when employee_id=recipient.id then coalesce(fee_paid,0)+value else fee_paid end,
          co_fee_paid=case when co_employee_id=recipient.id and employee_id is distinct from recipient.id
            then coalesce(co_fee_paid,0)+value else co_fee_paid end where id=project.id;
      end if;
    end if;
    perform set_config('request.headers',headers_before,true);
  end if;
  select revision into saved_rev from arhittek_finance.settings where singleton;
  insert into arhittek_finance.workspace_requests(id,request,revision,actor) values(op,request_value,saved_rev,actor_id);
  return jsonb_build_object('status','saved','revision',saved_rev,'source_id',op);
end $$;

create function public.confirm_finance_chat_operation(p_proposal jsonb,p_operation uuid,p_revision bigint)
returns jsonb language sql security invoker set search_path='' as $$
  select arhittek_finance.record_owner_chat(p_proposal,p_operation,p_revision)
$$;
revoke all on function arhittek_finance.record_owner_chat(jsonb,uuid,bigint),
  public.confirm_finance_chat_operation(jsonb,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function arhittek_finance.record_owner_chat(jsonb,uuid,bigint),
  public.confirm_finance_chat_operation(jsonb,uuid,bigint) to anon,authenticated;
notify pgrst,'reload schema';
commit;
