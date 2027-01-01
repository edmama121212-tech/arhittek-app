-- Derived allocation, never a second journal posting. Corrections follow the source date.
create function arhittek_finance.company_amortization() returns jsonb
language sql stable set search_path='' as $$
 with receipts(d,a) as (
   select e.entry_date,e.amount from public.ledger_entries e
    where e.deleted_at is null and not coalesce(e.received_before_start,false)
      and e.type in ('advance','income','final_payment')
      and (e.project_id is null or not arhittek_finance.construction_readonly(e.project_id))
   union all
   select i.income_date,i.amount from public.company_income i
    where i.deleted_at is null and coalesce(i.category,'') not in ('Корректировка резерва (+)','Вывод средств')
      and coalesce(i.description,'') not like '[cash:adjustment]%'
      and not exists(select from arhittek_finance.construction_fee_income f where f.income_id=i.id)
   union all
   select f.paid_date,f.amount from arhittek_finance.construction_fee_entries() f
    where not exists(select from arhittek_finance.operations u where u.reverses=f.operation_id)
 ), monthly as (
   select to_char(d,'YYYY-MM') m,sum(round(a::numeric*0.05,2)) savings
   from receipts where d between date '2027-01-01' and (now() at time zone 'Europe/Moscow')::date and a>0
   group by 1
 )
 select jsonb_build_object('total',coalesce(sum(savings),0),'months',coalesce(jsonb_object_agg(m,savings),'{}'::jsonb)) from monthly
$$;
revoke all on function arhittek_finance.company_amortization() from public,anon,authenticated;

alter function arhittek_finance.workspace() rename to workspace_before_company_amortization;
create function arhittek_finance.workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 return arhittek_finance.workspace_before_company_amortization() ||
   jsonb_build_object('company_amortization',arhittek_finance.company_amortization());
end $$;
revoke all on function arhittek_finance.workspace() from public;
grant execute on function arhittek_finance.workspace() to anon,authenticated;
revoke all on function arhittek_finance.workspace_before_company_amortization() from public,anon,authenticated;

-- The existing journal serializes writes and updates balances before this check.
create function arhittek_finance.guard_company_withdrawal() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.category='Вывод средств' and new.deleted_at is null and
   (tg_op='INSERT' or old.deleted_at is not null or old.category is distinct from new.category or new.amount>old.amount)
   and (select coalesce(sum(value::numeric),0) from jsonb_each_text(arhittek_finance.balances())
        where arhittek_finance.funding_object(key) is null) <
    (arhittek_finance.company_amortization()->>'total')::numeric then
    raise sqlstate '23514' using message='Сумма превышает доступный остаток после амортизации.';
 end if;
 return new;
end $$;
revoke all on function arhittek_finance.guard_company_withdrawal() from public,anon,authenticated;
create trigger company_withdrawal_limit after insert or update on public.company_expenses
 for each row when (new.category='Вывод средств') execute function arhittek_finance.guard_company_withdrawal();
