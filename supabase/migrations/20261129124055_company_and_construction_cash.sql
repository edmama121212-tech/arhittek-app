-- Keep the owner's verified wallet total and the entrusted cash separate.
-- A planned payment can hold cash in obligation:<plan> before the supplier is paid.
do $$
begin
  if to_regprocedure('arhittek_finance.workspace_before_company_cash()') is null then
    alter function arhittek_finance.workspace() rename to workspace_before_company_cash;
  end if;
end $$;
revoke all on function arhittek_finance.workspace_before_company_cash() from public,anon,authenticated;

create or replace function arhittek_finance.workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  object_cash numeric;
begin
  perform arhittek_finance.actor();
  result := arhittek_finance.workspace_before_company_cash();
  with funding as (
    select case when p.id is null then b.account else p.terms->>'original_funding' end account, b.amount::numeric amount
      from jsonb_each_text(result->'balances') b(account,amount)
      left join arhittek_finance.plans p on b.account='obligation:'||p.id::text
  )
  select coalesce(sum(f.amount),0) into object_cash
    from funding f
    where case when split_part(f.account,':',1) in ('project','costs','team')
      then arhittek_finance.construction_readonly(split_part(f.account,':',2)::uuid) else false end;
  return result || jsonb_build_object('object_cash',object_cash,'company_cash',(result->>'cash')::numeric-object_cash);
end $$;
revoke all on function arhittek_finance.workspace() from public;
grant execute on function arhittek_finance.workspace() to anon,authenticated;
