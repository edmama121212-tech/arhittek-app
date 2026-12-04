begin;

-- Keep login verification on bcrypt. A separate Vault secret is only read from
-- the owner's explicit reveal action. Existing hashes have no recovery copy.
alter table arhittek_client_private.customer_accounts
  add column password_secret_id uuid unique,
  add constraint construction_customer_revoked_password check (revoked_at is null or password_secret_id is null);

create function arhittek_client_private.require_customer_account_owner()
returns uuid language plpgsql stable set search_path='' as $fn$
declare actor uuid;
begin
  select o.employee_id into actor
  from arhittek_security.session_employee() s
  join arhittek_security.app_owner o on o.employee_id=s.employee_id
  where o.singleton;
  if actor is null then
    raise insufficient_privilege using message='Действие доступно владельцу приложения';
  end if;
  return actor;
end
$fn$;
revoke all on function arhittek_client_private.require_customer_account_owner() from public, anon, authenticated, service_role;

create or replace function arhittek_client_private.revoke_customer_account(p_project_id uuid)
returns boolean language plpgsql volatile set search_path='' as $fn$
declare
  stored_secret uuid;
  changed boolean;
begin
  select password_secret_id into stored_secret
  from arhittek_client_private.customer_accounts
  where project_id=p_project_id and revoked_at is null
  for update;
  changed:=found;
  if changed then
    update arhittek_client_private.customer_accounts
    set revoked_at=clock_timestamp(),password_hash=null,password_secret_id=null
    where project_id=p_project_id;
    if stored_secret is not null then
      delete from vault.secrets where id=stored_secret;
    end if;
  end if;
  update arhittek_client_private.grants
  set revoked_at=clock_timestamp()
  where account_project_id=p_project_id and revoked_at is null;
  return changed;
end
$fn$;
revoke all on function arhittek_client_private.revoke_customer_account(uuid) from public, anon, authenticated, service_role;

create or replace function public.configure_construction_client_account(
  p_project_id uuid,p_login text,p_password text,p_expires_at timestamptz default null
)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare
  actor uuid := arhittek_client_private.require_customer_account_owner();
  normalized_login text := lower(btrim(p_login) collate "C");
  current_account arhittek_client_private.customer_accounts%rowtype;
  stored_hash text;
  stored_secret uuid;
begin
  if normalized_login is null or normalized_login collate "C" !~ '^[a-z0-9._-]{3,48}$' then
    raise sqlstate '22023' using message='Логин должен содержать 3–48 латинских букв, цифр или знаков . _ -';
  end if;
  if p_password is not null and (char_length(p_password)<8 or octet_length(p_password)>72) then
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

  select * into current_account from arhittek_client_private.customer_accounts
  where project_id=p_project_id for update;
  stored_hash:=current_account.password_hash;
  stored_secret:=current_account.password_secret_id;
  if p_password is null then
    if stored_hash is null then
      raise sqlstate '22023' using message='Задайте пароль заказчика';
    end if;
    if normalized_login=current_account.login and p_expires_at is not distinct from current_account.expires_at then
      return jsonb_build_object('login',current_account.login,'expires_at',current_account.expires_at);
    end if;
  else
    stored_hash:=extensions.crypt(p_password,extensions.gen_salt('bf',10));
    if stored_secret is null then
      stored_secret:=vault.create_secret(p_password);
    else
      perform vault.update_secret(stored_secret,p_password);
    end if;
  end if;

  insert into arhittek_client_private.customer_accounts(project_id,login,password_hash,expires_at,configured_by,password_secret_id)
  values(p_project_id,normalized_login,stored_hash,p_expires_at,actor,stored_secret)
  on conflict(project_id) do update
    set login=excluded.login,password_hash=excluded.password_hash,expires_at=excluded.expires_at,
        configured_by=excluded.configured_by,password_secret_id=excluded.password_secret_id,revoked_at=null;

  update arhittek_client_private.grants set revoked_at=clock_timestamp()
  where account_project_id=p_project_id and revoked_at is null;
  return jsonb_build_object('login',normalized_login,'expires_at',p_expires_at);
exception when unique_violation then
  raise sqlstate 'PT409' using message='Логин уже используется';
end
$fn$;
revoke all on function public.configure_construction_client_account(uuid,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.configure_construction_client_account(uuid,text,text,timestamptz) to anon, authenticated;

create or replace function public.revoke_construction_client_account(p_project_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $fn$
begin
  perform arhittek_client_private.require_customer_account_owner();
  perform 1 from public.projects where id=p_project_id for update;
  if not found then return false; end if;
  return arhittek_client_private.revoke_customer_account(p_project_id);
end
$fn$;
revoke all on function public.revoke_construction_client_account(uuid) from public, anon, authenticated, service_role;
grant execute on function public.revoke_construction_client_account(uuid) to anon, authenticated;

create function public.get_construction_client_credentials(p_project_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare result jsonb;
begin
  perform arhittek_client_private.require_customer_account_owner();
  perform set_config('response.headers','[{"Cache-Control":"private, no-store"},{"Pragma":"no-cache"}]',true);
  select jsonb_build_object('login',a.login,'password',secret.decrypted_secret,'expires_at',a.expires_at)
  into result
  from arhittek_client_private.customer_accounts a
  join arhittek_client_private.project_settings ps on ps.project_id=a.project_id and ps.published
  join arhittek_client_private.settings cfg on cfg.singleton and cfg.enabled and cfg.security_reviewed_at is not null
  join public.projects p on p.id=a.project_id and p.deleted_at is null
  join public.categories c on c.id=p.category_id
  join public.departments d on d.id=c.department_id and d.name='Строительный отдел'
  left join public.statuses st on st.id=p.status_id
  left join vault.decrypted_secrets secret on secret.id=a.password_secret_id
  where a.project_id=p_project_id and a.revoked_at is null
    and st.name is distinct from 'Завершён';
  return result;
end
$fn$;
revoke all on function public.get_construction_client_credentials(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_construction_client_credentials(uuid) to anon, authenticated;

create or replace function public.get_construction_client_settings(p_project_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare
  result jsonb;
  actor uuid := arhittek_client_private.require_admin();
begin
 if not exists(select 1 from public.projects p where p.id=p_project_id and p.deleted_at is null) then raise sqlstate 'PT404' using message='Project not found'; end if;
 select jsonb_build_object('project_id',p_project_id,'saved_markup_percent',(select p.fee_percent from public.projects p where p.id=p_project_id),'revision',coalesce(ps.revision,0),'published',coalesce(ps.published,false),
  'cost_facts_complete',coalesce(ps.cost_facts_complete and ps.source_fingerprint=arhittek_client_private.source_fingerprint(p_project_id),false),
  'cash_history_complete',coalesce(ps.cash_history_complete and ps.source_fingerprint=arhittek_client_private.source_fingerprint(p_project_id),false),
  'portal_enabled',coalesce(cfg.enabled,false),
  'completed',exists(select 1 from public.projects p join public.statuses st on st.id=p.status_id where p.id=p_project_id and st.name='Завершён'),
  'public_attachments_pending',(select count(*) from public.invoices i where i.project_id=p_project_id and coalesce(i.photo_url,'')<>'' and not exists(select 1 from arhittek_client_private.cost_facts f where f.invoice_id=i.id and f.project_id=i.project_id and f.cost_scope='company_fee') and not exists(select 1 from arhittek_client_private.document_sources d where d.invoice_id=i.id and d.project_id=i.project_id)),
  'account',(select jsonb_build_object('login',a.login,'expires_at',a.expires_at) from arhittek_client_private.customer_accounts a
    where a.project_id=p_project_id and a.revoked_at is null
      and exists(select 1 from arhittek_security.app_owner o where o.singleton and o.employee_id=actor)),
  'grants',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'created_at',g.created_at,'expires_at',g.expires_at,'revoked_at',g.revoked_at) order by g.created_at desc) from arhittek_client_private.grants g where g.project_id=p_project_id and g.account_project_id is null),'[]'::jsonb)) into result
 from arhittek_client_private.settings cfg left join arhittek_client_private.project_settings ps on ps.project_id=p_project_id where cfg.singleton;
 return result;
end
$fn$;
revoke all on function public.get_construction_client_settings(uuid) from public,anon,authenticated;
grant execute on function public.get_construction_client_settings(uuid) to anon,authenticated;

notify pgrst,'reload schema';
commit;
