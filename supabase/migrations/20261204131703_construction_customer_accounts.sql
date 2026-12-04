begin;

create table arhittek_client_private.customer_accounts (
  project_id uuid primary key references public.projects(id),
  login text not null check (login collate "C" ~ '^[a-z0-9._-]{3,48}$'),
  password_hash text,
  expires_at timestamptz,
  configured_by uuid not null references public.employees(id),
  revoked_at timestamptz,
  check ((revoked_at is null) = (password_hash is not null))
);
create unique index construction_customer_active_login
  on arhittek_client_private.customer_accounts(login) where revoked_at is null;

alter table arhittek_client_private.customer_accounts enable row level security;
revoke all on arhittek_client_private.customer_accounts from public, anon, authenticated, service_role;

alter table arhittek_client_private.grants
  add column account_project_id uuid references arhittek_client_private.customer_accounts(project_id),
  add constraint construction_grant_account_scope check (account_project_id = project_id);
create index construction_customer_active_sessions
  on arhittek_client_private.grants(account_project_id)
  where account_project_id is not null and revoked_at is null;

create table arhittek_client_private.customer_login_attempts (
  attempt_key text primary key,
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0)
);
create index construction_customer_attempt_age
  on arhittek_client_private.customer_login_attempts(window_start);
alter table arhittek_client_private.customer_login_attempts enable row level security;
revoke all on arhittek_client_private.customer_login_attempts from public, anon, authenticated, service_role;

create function arhittek_client_private.take_customer_login_attempt(p_key text,p_limit integer)
returns boolean language plpgsql volatile set search_path='' as $fn$
declare
  current_window timestamptz := date_bin('15 minutes',clock_timestamp(),'2000-01-01 00:00:00+00'::timestamptz);
  allowed boolean;
begin
  insert into arhittek_client_private.customer_login_attempts as attempt(attempt_key,window_start,attempts)
  values(p_key,current_window,1)
  on conflict(attempt_key) do update
    set window_start=excluded.window_start,
        attempts=case when attempt.window_start=excluded.window_start then attempt.attempts+1 else 1 end
    where attempt.window_start<excluded.window_start or
      (attempt.window_start=excluded.window_start and attempt.attempts<p_limit)
  returning true into allowed;
  return coalesce(allowed,false);
end
$fn$;
revoke all on function arhittek_client_private.take_customer_login_attempt(text,integer) from public, anon, authenticated, service_role;

create function arhittek_client_private.revoke_customer_account(p_project_id uuid)
returns boolean language plpgsql volatile set search_path='' as $fn$
declare changed boolean;
begin
  update arhittek_client_private.customer_accounts
  set revoked_at=clock_timestamp(),password_hash=null
  where project_id=p_project_id and revoked_at is null;
  changed:=found;
  update arhittek_client_private.grants
  set revoked_at=clock_timestamp()
  where account_project_id=p_project_id and revoked_at is null;
  return changed;
end
$fn$;
revoke all on function arhittek_client_private.revoke_customer_account(uuid) from public, anon, authenticated, service_role;

create function arhittek_client_private.revoke_customer_account_on_close()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  perform arhittek_client_private.revoke_customer_account(new.project_id);
  return new;
end
$fn$;
revoke all on function arhittek_client_private.revoke_customer_account_on_close() from public, anon, authenticated, service_role;

-- The existing publication state changes on completion, reassignment, deletion,
-- and when the owner closes the object to customers.
create trigger construction_customer_account_close
after update of published on arhittek_client_private.project_settings
for each row when (old.published and not new.published)
execute function arhittek_client_private.revoke_customer_account_on_close();

create function public.configure_construction_client_account(
  p_project_id uuid,p_login text,p_password text,p_expires_at timestamptz default null
)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare
  actor uuid := arhittek_client_private.require_admin();
  normalized_login text := lower(btrim(p_login) collate "C");
begin
  if normalized_login is null or normalized_login collate "C" !~ '^[a-z0-9._-]{3,48}$' then
    raise sqlstate '22023' using message='Логин должен содержать 3–48 латинских букв, цифр или знаков . _ -';
  end if;
  if p_password is null or char_length(p_password)<8 or octet_length(p_password)>72 then
    raise sqlstate '22023' using message='Пароль должен содержать от 8 символов и занимать не более 72 байт';
  end if;
  if p_expires_at is not null and (not isfinite(p_expires_at) or p_expires_at<=clock_timestamp()) then
    raise sqlstate '22023' using message='Укажите будущий срок доступа';
  end if;
  perform 1 from arhittek_client_private.settings
  where singleton and enabled and security_reviewed_at is not null for share;
  if not found then
    raise sqlstate 'PT403' using message='Кабинет заказчика недоступен';
  end if;

  -- Serialize account changes with a concurrent sign-in or closing the object.
  perform 1 from public.projects p
  join public.categories c on c.id=p.category_id
  join public.departments d on d.id=c.department_id
  left join public.statuses st on st.id=p.status_id
  where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел'
    and st.name is distinct from 'Завершён'
  for update of p;
  if not found then
    raise sqlstate 'PT403' using message='Кабинет заказчика для этого объекта закрыт';
  end if;
  perform 1 from arhittek_client_private.project_settings
  where project_id=p_project_id and published for share;
  if not found then
    raise sqlstate 'PT409' using message='Сначала подготовьте доступ заказчика к объекту';
  end if;

  insert into arhittek_client_private.customer_accounts(project_id,login,password_hash,expires_at,configured_by)
  values(p_project_id,normalized_login,extensions.crypt(p_password,extensions.gen_salt('bf',10)),p_expires_at,actor)
  on conflict(project_id) do update
    set login=excluded.login,password_hash=excluded.password_hash,expires_at=excluded.expires_at,
        configured_by=excluded.configured_by,revoked_at=null;

  update arhittek_client_private.grants set revoked_at=clock_timestamp()
  where account_project_id=p_project_id and revoked_at is null;
  return jsonb_build_object('login',normalized_login,'expires_at',p_expires_at);
exception when unique_violation then
  raise sqlstate 'PT409' using message='Логин уже используется';
end
$fn$;
revoke all on function public.configure_construction_client_account(uuid,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.configure_construction_client_account(uuid,text,text,timestamptz) to anon, authenticated;

create function public.revoke_construction_client_account(p_project_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $fn$
begin
  perform arhittek_client_private.require_admin();
  perform 1 from public.projects where id=p_project_id for update;
  if not found then return false; end if;
  return arhittek_client_private.revoke_customer_account(p_project_id);
end
$fn$;
revoke all on function public.revoke_construction_client_account(uuid) from public, anon, authenticated, service_role;
grant execute on function public.revoke_construction_client_account(uuid) to anon, authenticated;

create function public.construction_client_login(p_login text,p_password text,p_attempt_key text)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare
  normalized_login text := lower(btrim(p_login) collate "C");
  candidate uuid;
  account arhittek_client_private.customer_accounts%rowtype;
  matched_hash text;
  raw_token text;
  grant_scope uuid;
begin
  if p_attempt_key is null or p_attempt_key !~ '^[a-f0-9]{64}$' or
      normalized_login is null or normalized_login collate "C" !~ '^[a-z0-9._-]{3,48}$' or
      p_password is null or char_length(p_password)<8 or octet_length(p_password)>72 then
    return jsonb_build_object('error','access_denied');
  end if;
  if not arhittek_client_private.take_customer_login_attempt('network:'||p_attempt_key,60) then
    return jsonb_build_object('error','rate_limited');
  end if;
  if not arhittek_client_private.take_customer_login_attempt(
    'login:'||encode(extensions.digest(normalized_login,'sha256'),'hex'),10
  ) then
    return jsonb_build_object('error','rate_limited');
  end if;

  -- Keep the throttle table small without holding locks on another login.
  delete from arhittek_client_private.customer_login_attempts
  where attempt_key in (
    select attempt_key from arhittek_client_private.customer_login_attempts
    where window_start<now()-interval '1 day'
    order by window_start limit 20 for update skip locked
  );

  perform 1 from arhittek_client_private.settings
  where singleton and enabled and security_reviewed_at is not null for share;
  if not found then
    return jsonb_build_object('error','access_denied');
  end if;
  select a.project_id into candidate from arhittek_client_private.customer_accounts a
  where a.login=normalized_login and a.revoked_at is null;
  if candidate is not null then
    perform 1 from public.projects p
    join public.categories c on c.id=p.category_id
    join public.departments d on d.id=c.department_id
    left join public.statuses st on st.id=p.status_id
    where p.id=candidate and p.deleted_at is null and d.name='Строительный отдел'
      and st.name is distinct from 'Завершён'
    for share of p;
    if found then
      perform 1 from arhittek_client_private.project_settings
      where project_id=candidate and published for share;
      if found then
        select a.* into account from arhittek_client_private.customer_accounts a
        where a.project_id=candidate and a.login=normalized_login and a.revoked_at is null
          and (a.expires_at is null or a.expires_at>clock_timestamp())
        for share;
      end if;
    end if;
  end if;

  -- Unknown and disabled accounts still do the same cost of password hashing.
  matched_hash:=extensions.crypt(p_password,coalesce(account.password_hash,'$2a$10$......................'));
  if account.password_hash is null or matched_hash is distinct from account.password_hash then
    return jsonb_build_object('error','access_denied');
  end if;
  raw_token:=encode(extensions.gen_random_bytes(32),'hex');
  insert into arhittek_client_private.grants(project_id,account_project_id,token_digest,expires_at,created_by)
  values(account.project_id,account.project_id,encode(extensions.digest(raw_token,'sha256'),'hex'),
    account.expires_at,account.configured_by)
  returning scope_ref into grant_scope;

  delete from arhittek_client_private.customer_login_attempts
  where attempt_key='login:'||encode(extensions.digest(normalized_login,'sha256'),'hex');
  return jsonb_build_object('access',raw_token,'expires_at',account.expires_at,'scope_ref',grant_scope);
end
$fn$;
revoke all on function public.construction_client_login(text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.construction_client_login(text,text,text) to service_role;

create function public.construction_client_logout(p_token_digest text)
returns boolean language plpgsql volatile security definer set search_path='' as $fn$
begin
  if p_token_digest is null or p_token_digest !~ '^[a-f0-9]{64}$' then return false; end if;
  update arhittek_client_private.grants set revoked_at=clock_timestamp()
  where token_digest=p_token_digest and account_project_id is not null and revoked_at is null;
  return found;
end
$fn$;
revoke all on function public.construction_client_logout(text) from public, anon, authenticated, service_role;
grant execute on function public.construction_client_logout(text) to service_role;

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
  'account',(select jsonb_build_object('login',a.login,'expires_at',a.expires_at) from arhittek_client_private.customer_accounts a
    where a.project_id=p_project_id and a.revoked_at is null),
  'grants',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'created_at',g.created_at,'expires_at',g.expires_at,'revoked_at',g.revoked_at) order by g.created_at desc) from arhittek_client_private.grants g where g.project_id=p_project_id and g.account_project_id is null),'[]'::jsonb)) into result
 from arhittek_client_private.settings cfg left join arhittek_client_private.project_settings ps on ps.project_id=p_project_id where cfg.singleton;
 return result;
end
$fn$;
revoke all on function public.get_construction_client_settings(uuid) from public,anon,authenticated;
grant execute on function public.get_construction_client_settings(uuid) to anon,authenticated;

notify pgrst,'reload schema';
commit;
