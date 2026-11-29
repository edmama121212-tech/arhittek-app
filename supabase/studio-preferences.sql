-- One shared row. Merge a single validated preference under a row lock,
-- so two devices changing different controls retain both updates.
create table if not exists arhittek_security.studio_preferences (
  singleton boolean primary key default true check (singleton),
  revision bigint not null default 0,
  prefs jsonb not null default '{}'::jsonb
);
revoke all on arhittek_security.studio_preferences from public, anon, authenticated;
alter table arhittek_security.studio_preferences enable row level security;
insert into arhittek_security.studio_preferences(singleton) values (true) on conflict do nothing;

create or replace function public.get_studio_preferences() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
begin
  if not public.has_session() then raise insufficient_privilege; end if;
  return (select jsonb_build_object('revision', revision, 'prefs', prefs)
          from arhittek_security.studio_preferences where singleton);
end;
$$;

create or replace function public.save_studio_preference(p_key text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare result jsonb;
begin
  if not public.has_admin_session() then raise insufficient_privilege; end if;
  if not coalesce((case p_key
      when 'theme' then p_value in ('"light"'::jsonb, '"dark"'::jsonb, '"system"'::jsonb)
      when 'motion' then jsonb_typeof(p_value) = 'boolean'
      when 'projectTab' then p_value in ('"overview"'::jsonb, '"team"'::jsonb, '"money"'::jsonb, '"files"'::jsonb)
      when 'projectOrder' then p_value in ('"number"'::jsonb, '"name"'::jsonb, '"deadline"'::jsonb)
      when 'projectClient' then jsonb_typeof(p_value) = 'boolean'
      when 'projectAddress' then jsonb_typeof(p_value) = 'boolean'
      when 'projectTeam' then jsonb_typeof(p_value) = 'boolean'
      when 'projectMoney' then jsonb_typeof(p_value) = 'boolean'
      when 'designRate' then case when jsonb_typeof(p_value) = 'number' then (p_value #>> '{}')::numeric between 1 and 100000 and mod((p_value #>> '{}')::numeric, 1) = 0 else false end
      when 'objectTab' then p_value in ('"materials"'::jsonb, '"works"'::jsonb, '"photos"'::jsonb)
      when 'objectCompleted' then jsonb_typeof(p_value) = 'boolean'
      when 'objectAddress' then jsonb_typeof(p_value) = 'boolean'
      when 'objectCosts' then jsonb_typeof(p_value) = 'boolean'
      when 'objectMarkup' then case when jsonb_typeof(p_value) = 'number' then (p_value #>> '{}')::numeric between 0 and 100 and mod((p_value #>> '{}')::numeric, 0.01) = 0 else false end
      when 'catalogStats' then jsonb_typeof(p_value) = 'boolean'
      when 'catalogOrder' then p_value in ('"number"'::jsonb, '"area"'::jsonb, '"name"'::jsonb)
      when 'catalogIncludes' then jsonb_typeof(p_value) = 'boolean'
      when 'catalogPrices' then jsonb_typeof(p_value) = 'boolean'
      when 'catalogPhone' then jsonb_typeof(p_value) = 'string' and (p_value #>> '{}') ~ '^[1-9][0-9]{6,14}$'
      when 'shareDays' then p_value in ('"2"'::jsonb, '"3"'::jsonb, '"4"'::jsonb, '"5"'::jsonb, '"6"'::jsonb, '"7"'::jsonb, '"14"'::jsonb, '"30"'::jsonb, '"90"'::jsonb, '"0"'::jsonb)
      when 'overdueAlerts' then jsonb_typeof(p_value) = 'boolean'
      when 'rentAlerts' then jsonb_typeof(p_value) = 'boolean'
      else false end), false) then
    raise exception 'Недопустимое значение настройки' using errcode = '22023';
  end if;
  update arhittek_security.studio_preferences
     set prefs = prefs || jsonb_build_object(p_key, p_value), revision = revision + 1
   where singleton
   returning jsonb_build_object('revision', revision, 'prefs', prefs) into strict result;
  return result;
end;
$$;

-- Return only the four settings that are displayed on a valid public catalog link.
create or replace function public.get_catalog_display_preferences(p_token text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select coalesce(jsonb_object_agg(k,v), '{}'::jsonb)
  from arhittek_security.studio_preferences, lateral jsonb_each(prefs) opts(k,v)
  where singleton and k in ('catalogOrder','catalogPrices','catalogPhone','catalogIncludes')
    and exists (select 1 from public.share_links l where l.token::text=p_token
                and l.deleted_at is null and (l.expires_at is null or l.expires_at>now()));
$$;

revoke all on function public.get_studio_preferences(), public.save_studio_preference(text,jsonb),
  public.get_catalog_display_preferences(text) from public;
grant execute on function public.get_studio_preferences(), public.save_studio_preference(text,jsonb),
  public.get_catalog_display_preferences(text) to anon, authenticated;
