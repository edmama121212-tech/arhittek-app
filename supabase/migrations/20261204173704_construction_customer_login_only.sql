begin;

-- A preview ticket is separate from customer login sessions and requires
-- the same authenticated owner session for issuance and every read.
alter table arhittek_client_private.grants
  add column preview_session_digest text,
  add constraint construction_preview_requires_owner_session check (
    preview_session_digest is null or (
      preview_session_digest ~ '^[0-9a-f]{64}$'
      and account_project_id is null
      and expires_at is not null
      and expires_at <= created_at + interval '5 minutes'
    )
  );

revoke all on function public.issue_construction_client_grant(uuid,timestamptz)
  from public,anon,authenticated,service_role;
-- End pre-cutover sessions so every client signs in with their existing credentials.
update arhittek_client_private.grants
set revoked_at=clock_timestamp()
where revoked_at is null;

create function public.issue_construction_client_preview(p_project_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare
  actor uuid := arhittek_client_private.require_customer_account_owner();
  staff_session text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-session-token';
  issued_at timestamptz := clock_timestamp();
  raw_token text;
  g arhittek_client_private.grants;
begin
  if staff_session is null or length(staff_session) not between 32 and 512 then
    raise sqlstate 'PT403' using message='Access denied';
  end if;
  perform 1 from arhittek_client_private.settings
  where singleton and enabled and security_reviewed_at is not null for share;
  if not found then
    raise sqlstate 'PT403' using message='Portal is not activated';
  end if;
  perform 1 from public.projects p
  join public.categories c on c.id=p.category_id
  join public.departments d on d.id=c.department_id
  left join public.statuses st on st.id=p.status_id
  where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел'
    and st.name is distinct from 'Завершён'
  for share of p;
  if not found then
    raise sqlstate 'PT403' using message='Project is not published';
  end if;
  perform 1 from arhittek_client_private.project_settings
  where project_id=p_project_id and published for share;
  if not found then
    raise sqlstate 'PT403' using message='Project is not published';
  end if;
  raw_token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into arhittek_client_private.grants(
    project_id,token_digest,preview_session_digest,created_at,expires_at,created_by
  ) values (
    p_project_id,encode(extensions.digest(raw_token,'sha256'),'hex'),
    encode(extensions.digest(staff_session,'sha256'),'hex'),
    issued_at,issued_at+interval '5 minutes',actor
  ) returning * into g;
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"}]',true);
  return jsonb_build_object(
    'grant_id',g.id,'access',raw_token,'expires_at',g.expires_at,'scope_ref',g.scope_ref
  );
end
$fn$;
revoke all on function public.issue_construction_client_preview(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.issue_construction_client_preview(uuid) to anon,authenticated;

create or replace function arhittek_client_private.authorize_grant(p_digest text,p_origin text)
returns arhittek_client_private.grants language plpgsql volatile security definer set search_path='' as $fn$
declare
  cfg arhittek_client_private.settings;
  g arhittek_client_private.grants;
  staff_session text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-session-token';
  staff_digest text;
begin
  select * into cfg from arhittek_client_private.settings where singleton;
  if cfg.enabled is not true or cfg.security_reviewed_at is null
     or not coalesce(p_origin=any(cfg.allowed_origins),false)
     or p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then
    raise sqlstate 'PT403' using message='Access denied';
  end if;
  if staff_session is not null then
    if length(staff_session) not between 32 and 512 then
      raise sqlstate 'PT403' using message='Access denied';
    end if;
    staff_digest:=encode(extensions.digest(staff_session,'sha256'),'hex');
  elsif public.has_session() or public.has_admin_session() then
    raise sqlstate 'PT403' using message='Access denied';
  end if;
  select gr.* into g from arhittek_client_private.grants gr
  join arhittek_client_private.project_settings ps on ps.project_id=gr.project_id and ps.published
  join public.projects p on p.id=gr.project_id and p.deleted_at is null
  join public.categories cat on cat.id=p.category_id
  join public.departments dep on dep.id=cat.department_id and dep.name='Строительный отдел'
  left join public.statuses st on st.id=p.status_id
  where gr.token_digest=p_digest and gr.revoked_at is null
    and st.name is distinct from 'Завершён'
    and (gr.expires_at is null or gr.expires_at>now())
    and (
      (staff_digest is not null and gr.preview_session_digest=staff_digest) or
      (staff_digest is null and gr.account_project_id=gr.project_id and exists (
        select 1 from arhittek_client_private.customer_accounts a
        where a.project_id=gr.account_project_id and a.revoked_at is null
          and (a.expires_at is null or a.expires_at>now())
      ))
    )
  for update of gr;
  if g.id is null then
    raise sqlstate 'PT403' using message='Access denied';
  end if;
  if staff_digest is not null then
    if arhittek_client_private.require_customer_account_owner() is distinct from g.created_by then
      raise sqlstate 'PT403' using message='Access denied';
    end if;
  end if;
  if g.window_started_at<=now()-interval '1 minute' then
    g.window_started_at=now();
    g.window_requests=0;
  end if;
  if g.window_requests>=60 then
    raise sqlstate 'PT429' using message='Too many requests';
  end if;
  update arhittek_client_private.grants
  set window_started_at=g.window_started_at,window_requests=g.window_requests+1
  where id=g.id;
  return g;
end
$fn$;
revoke all on function arhittek_client_private.authorize_grant(text,text)
  from public,anon,authenticated,service_role;
grant execute on function arhittek_client_private.authorize_grant(text,text) to service_role;

notify pgrst,'reload schema';
commit;
