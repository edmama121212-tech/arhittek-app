begin;

-- Each archived month uses the exact same fee and reversal facts as today.
alter function arhittek_finance.workspace() rename to workspace_before_month_archive;
revoke all on function arhittek_finance.workspace_before_month_archive() from public,anon,authenticated,service_role;
create function arhittek_finance.workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; fees jsonb;
begin
  perform arhittek_finance.actor();
  result:=arhittek_finance.workspace_before_month_archive();
  select coalesce(jsonb_object_agg(month_key,month_report),'{}') into fees
  from (
    select to_char(paid_date,'YYYY-MM') month_key,jsonb_build_object(
      'revenue',sum(amount),'expense',0,'fee_lines',jsonb_agg(
        jsonb_build_object('project_id',project,'date',paid_date,'amount',amount)
        order by paid_date desc,project,amount desc)) month_report
    from arhittek_finance.construction_fee_movements()
    where paid_date<date_trunc('month',(result->>'as_of')::date)::date
    group by to_char(paid_date,'YYYY-MM')
  ) by_month;
  return result||jsonb_build_object('construction_history',fees);
end $$;
revoke all on function arhittek_finance.workspace() from public;
grant execute on function arhittek_finance.workspace() to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
