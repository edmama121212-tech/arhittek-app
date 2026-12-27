-- Run after the app reads workspace_projects and requests narrow mutation results.
-- Keep RLS on the physical table. Its monetary columns must never be readable directly.
revoke select on public.projects from public,anon,authenticated;
grant select(id,name,category_id,status_id,employee_id,address,phone,description,start_date,end_date,notes,
  created_at,updated_at,deleted_at,floors_total,floors_done,stage_notes,co_employee_id,
  contract_client_name,contract_passport,contract_birthdate,contract_passport_issuer,contract_passport_date,
  contract_address,contract_scope,contract_advance_pct,contract_number,client_name,area,
  number_series,number_year,number_sequence,project_title)
  on public.projects to anon,authenticated;
do $snapshot$
declare body text;
begin
  if to_regprocedure('public.get_app_snapshot()') is not null then
    select pg_get_functiondef('public.get_app_snapshot()'::regprocedure) into body;
    if position('from public.projects t' in body)>0 then
      execute replace(body,'from public.projects t','from public.workspace_projects t');
    elsif position('from public.workspace_projects t' in body)=0 then
      raise exception 'Unexpected snapshot definition';
    end if;
  end if;
end
$snapshot$;
notify pgrst,'reload schema';
