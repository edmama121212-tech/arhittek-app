begin;

-- NULL means the link has no calendar expiry. Completion and revocation still apply.
alter table arhittek_client_private.grants alter column expires_at drop not null;

create or replace function arhittek_client_private.authorize_grant(p_digest text,p_origin text)
returns arhittek_client_private.grants language plpgsql volatile security invoker set search_path = '' as $fn$
declare cfg arhittek_client_private.settings; g arhittek_client_private.grants;
begin
  select * into cfg from arhittek_client_private.settings where singleton;
  if cfg.enabled is not true or cfg.security_reviewed_at is null or not coalesce(p_origin = any(cfg.allowed_origins),false) then
    raise sqlstate 'PT403' using message='Access denied';
  end if;
  -- The customer gateway MUST NOT forward employee x-session-token headers.
  -- With no employee session both repaired helpers must be false. Stub=true is blocked.
  if public.has_session() or public.has_admin_session() then raise sqlstate 'PT403' using message='Access denied'; end if;
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise sqlstate 'PT403' using message='Access denied'; end if;
  select gr.* into g from arhittek_client_private.grants gr
    join arhittek_client_private.project_settings ps on ps.project_id=gr.project_id and ps.published
    join public.projects p on p.id=gr.project_id and p.deleted_at is null
    join public.categories cat on cat.id=p.category_id
    join public.departments dep on dep.id=cat.department_id and dep.name='Строительный отдел'
    left join public.statuses st on st.id=p.status_id
    where gr.token_digest=p_digest and gr.revoked_at is null
      and st.name is distinct from 'Завершён'
      and (gr.expires_at is null or gr.expires_at > now())
    for update of gr;
  if g.id is null then raise sqlstate 'PT403' using message='Access denied'; end if;
  if g.window_started_at <= now()-interval '1 minute' then g.window_started_at=now();g.window_requests=0; end if;
  if g.window_requests >= 60 then raise sqlstate 'PT429' using message='Too many requests'; end if;
  update arhittek_client_private.grants set window_started_at=g.window_started_at,window_requests=g.window_requests+1 where id=g.id;
  return g;
end
$fn$;
revoke all on function arhittek_client_private.authorize_grant(text,text) from public,anon,authenticated;
grant execute on function arhittek_client_private.authorize_grant(text,text) to service_role;

create or replace function arhittek_client_private.revoke_reassigned_project() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (old.client_name,old.phone,old.category_id,old.deleted_at) is distinct from
    (new.client_name,new.phone,new.category_id,new.deleted_at)
    or (old.status_id is distinct from new.status_id and exists (
      select 1 from public.statuses st where st.id=new.status_id and st.name='Завершён'
    )) then
  update arhittek_client_private.grants set revoked_at=clock_timestamp() where project_id=old.id and revoked_at is null;
  update arhittek_client_private.project_settings set published=false,revision=revision+1,updated_at=clock_timestamp() where project_id=old.id;
 end if;
 return new;
end $$;
revoke all on function arhittek_client_private.revoke_reassigned_project() from public,anon,authenticated;
create or replace trigger client_project_reassigned
 after update of client_name,phone,category_id,deleted_at,status_id on public.projects
 for each row execute function arhittek_client_private.revoke_reassigned_project();

create or replace function public.get_construction_client_settings(p_project_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare result jsonb;
begin
 perform arhittek_client_private.require_admin();
 if not exists(select 1 from public.projects p where p.id=p_project_id and p.deleted_at is null) then raise sqlstate 'PT404' using message='Project not found'; end if;
 select jsonb_build_object('project_id',p_project_id,'saved_markup_percent',(select p.fee_percent from public.projects p where p.id=p_project_id),'revision',coalesce(ps.revision,0),'published',coalesce(ps.published,false),
  'cost_facts_complete',coalesce(ps.cost_facts_complete and ps.source_fingerprint=arhittek_client_private.source_fingerprint(p_project_id),false),
  'cash_history_complete',coalesce(ps.cash_history_complete and ps.source_fingerprint=arhittek_client_private.source_fingerprint(p_project_id),false),
  'portal_enabled',coalesce(cfg.enabled,false),
  'completed',exists(select 1 from public.projects p join public.statuses st on st.id=p.status_id where p.id=p_project_id and st.name='Завершён'),
  'public_attachments_pending',(select count(*) from public.invoices i where i.project_id=p_project_id and coalesce(i.photo_url,'')<>'' and not exists(select 1 from arhittek_client_private.cost_facts f where f.invoice_id=i.id and f.project_id=i.project_id and f.cost_scope='company_fee') and not exists(select 1 from arhittek_client_private.document_sources d where d.invoice_id=i.id and d.project_id=i.project_id)),
  'grants',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'created_at',g.created_at,'expires_at',g.expires_at,'revoked_at',g.revoked_at) order by g.created_at desc) from arhittek_client_private.grants g where g.project_id=p_project_id),'[]'::jsonb)) into result
 from arhittek_client_private.settings cfg left join arhittek_client_private.project_settings ps on ps.project_id=p_project_id where cfg.singleton;
 return result;
end
$fn$;
revoke all on function public.get_construction_client_settings(uuid) from public,anon,authenticated;
grant execute on function public.get_construction_client_settings(uuid) to anon,authenticated;

create or replace function public.configure_construction_client_project(p_project_id uuid,p_published boolean,p_confirm_history boolean,p_confirm_markup boolean,p_expected_revision bigint) returns jsonb
language plpgsql volatile security definer set search_path='' as $fn$
declare actor uuid; current_revision bigint; stamp text;
begin
 actor=arhittek_client_private.require_admin();
 perform 1 from public.projects p join public.categories c on c.id=p.category_id join public.departments d on d.id=c.department_id
 where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел' for update of p;
 if not found then raise sqlstate 'PT404' using message='Construction project not found';end if;
 select revision into current_revision from arhittek_client_private.project_settings where project_id=p_project_id for update;
 if coalesce(current_revision,0) is distinct from p_expected_revision then raise sqlstate 'PT409' using message='Project settings changed; reload';end if;
 if p_published is null or p_confirm_history is null or p_confirm_markup is null then raise sqlstate '22023' using message='Confirmation required';end if;
 if p_published and exists(select 1 from public.projects p join public.statuses st on st.id=p.status_id where p.id=p_project_id and st.name='Завершён') then
  raise sqlstate 'PT403' using message='Проект завершён. Доступ заказчика закрыт';end if;
 if p_published and exists(select 1 from public.projects p where p.id=p_project_id and (p.fee_percent is null or p.fee_percent<0 or p.fee_percent>100 or p.fee_percent<>round(p.fee_percent,2))) then raise sqlstate '22023' using message='Set the saved markup rate before publication';end if;
 if p_published and not p_confirm_markup then raise sqlstate '22023' using message='Confirm the saved open markup rate';end if;
 if p_published and exists(select 1 from public.invoices i where i.project_id=p_project_id and coalesce(i.photo_url,'')<>'' and not exists(select 1 from arhittek_client_private.cost_facts f where f.invoice_id=i.id and f.project_id=i.project_id and f.cost_scope='company_fee') and not exists(select 1 from arhittek_client_private.document_sources d where d.invoice_id=i.id and d.project_id=i.project_id)) then
  raise sqlstate 'PT409' using message='Invoice photos must be moved to private construction documents before publication';end if;
 stamp=arhittek_client_private.source_fingerprint(p_project_id);
 insert into arhittek_client_private.project_settings(project_id,published,cost_facts_complete,cash_history_complete,source_fingerprint,revision,updated_by)
 values(p_project_id,p_published,p_published,p_confirm_history,stamp,1,actor)
 on conflict(project_id) do update set published=excluded.published,cost_facts_complete=excluded.cost_facts_complete,cash_history_complete=excluded.cash_history_complete,source_fingerprint=excluded.source_fingerprint,revision=arhittek_client_private.project_settings.revision+1,updated_at=now(),updated_by=actor;
 if p_published then
 insert into arhittek_client_private.terms(project_id,company_fee_rate,revision,confirmed_by) select p_project_id,p.fee_percent,coalesce(current_revision,0)+1,actor from public.projects p where p.id=p_project_id
 on conflict(project_id) do update set company_fee_rate=excluded.company_fee_rate,revision=excluded.revision,confirmed_at=now(),confirmed_by=actor;
 else
 update arhittek_client_private.grants set revoked_at=coalesce(revoked_at,now()) where project_id=p_project_id;
 end if;
 return public.get_construction_client_settings(p_project_id);
end
$fn$;
revoke all on function public.configure_construction_client_project(uuid,boolean,boolean,boolean,bigint) from public,anon,authenticated;
grant execute on function public.configure_construction_client_project(uuid,boolean,boolean,boolean,bigint) to anon,authenticated;

create or replace function public.issue_construction_client_grant(p_project_id uuid,p_expires_at timestamptz default null)
returns jsonb
language plpgsql volatile security definer set search_path=''
as $fn$
declare
  actor uuid;
  raw_token text;
  g arhittek_client_private.grants;
  cfg arhittek_client_private.settings;
  project_status text;
begin
  actor:=arhittek_client_private.require_admin();
  select * into cfg from arhittek_client_private.settings where singleton for share;
  if cfg.enabled is not true or cfg.security_reviewed_at is null then
    raise sqlstate 'PT403' using message='Portal is not activated';
  end if;
  if p_expires_at is not null and (not isfinite(p_expires_at) or p_expires_at<=now()) then
    raise sqlstate '22023' using message='Invalid expiration';
  end if;

  -- Match the project-first lock order used when changing publication or owner.
  select st.name into project_status from public.projects p
  join public.categories c on c.id=p.category_id
  join public.departments d on d.id=c.department_id
  left join public.statuses st on st.id=p.status_id
  where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел'
  for share of p;
  if not found then
    raise sqlstate 'PT403' using message='Project is not published';
  end if;
  if project_status='Завершён' then
    raise sqlstate 'PT403' using message='Проект завершён. Доступ заказчика закрыт';
  end if;
  perform 1 from arhittek_client_private.project_settings where project_id=p_project_id and published for share;
  if not found then
    raise sqlstate 'PT403' using message='Project is not published';
  end if;

  raw_token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into arhittek_client_private.grants(project_id,token_digest,expires_at,created_by)
  values(p_project_id,encode(extensions.digest(raw_token,'sha256'),'hex'),p_expires_at,actor)
  returning * into g;
  return jsonb_build_object('grant_id',g.id,'access',raw_token,'expires_at',g.expires_at);
end
$fn$;

revoke all on function public.issue_construction_client_grant(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.issue_construction_client_grant(uuid,timestamptz) to anon,authenticated;

notify pgrst,'reload schema';
commit;
