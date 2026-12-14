-- Version staff edits and public submissions together. Reference rows already cascade.
alter table public.tz_forms add column if not exists revision bigint not null default 0;
create or replace function public.bump_tz_revision()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  return new;
end;
$$;
revoke all on function public.bump_tz_revision() from public, anon, authenticated;
drop trigger if exists tz_revision_guard on public.tz_forms;
create trigger tz_revision_guard before update on public.tz_forms
for each row execute function public.bump_tz_revision();

-- Legacy requests may finish. Updated clients send the revision in the envelope.
create or replace function public.submit_tz_form(p_token text, p_answers jsonb, p_client_name text)
returns setof public.tz_forms
language sql security definer set search_path = '' as $$
  update public.tz_forms as t
  set answers = p_answers - '_expected_revision',
      client_name = coalesce(nullif(p_client_name, ''), t.client_name),
      status = 'Заполняется',
      submitted_at = now()
  where t.token = p_token and p_token <> '' and jsonb_typeof(p_answers) = 'object'
    and (not (p_answers ? '_expected_revision')
         or t.revision::text = p_answers->>'_expected_revision')
  returning t.*;
$$;
revoke all on function public.submit_tz_form(text,jsonb,text) from public;
grant execute on function public.submit_tz_form(text,jsonb,text) to anon, authenticated, service_role;
notify pgrst, 'reload schema';
