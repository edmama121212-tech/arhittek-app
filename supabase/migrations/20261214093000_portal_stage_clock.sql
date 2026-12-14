begin;

-- Only new transitions receive a server timestamp. Applying this migration
-- changes no historical rows, including those still awaiting a date check.
create or replace function arhittek_client_private.stamp_stage_completion()
returns trigger language plpgsql set search_path = ''
as $function$
begin
  if new.done is not true then
    new.done_at := null;
  elsif tg_op = 'UPDATE' and old.done is true then
    new.done_at := old.done_at;
  else
    new.done_at := statement_timestamp();
  end if;
  return new;
end
$function$;

revoke all on function arhittek_client_private.stamp_stage_completion() from public, anon, authenticated;
drop trigger if exists arhittek_stamp_stage_completion on public.project_stages;
create trigger arhittek_stamp_stage_completion
before insert or update of done, done_at on public.project_stages
for each row execute function arhittek_client_private.stamp_stage_completion();

commit;
