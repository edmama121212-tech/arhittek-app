begin;

create table arhittek_client_private.discussion_notice_events (
  message_id uuid primary key references arhittek_client_private.discussion_messages(id) on delete cascade
);
create table arhittek_client_private.discussion_read_receipts (
  employee_id uuid not null references public.employees(id) on delete cascade,
  message_id uuid not null references arhittek_client_private.discussion_notice_events(message_id) on delete cascade,
  read_at timestamptz not null default clock_timestamp(),
  primary key(employee_id,message_id)
);
create index discussion_read_receipts_message
  on arhittek_client_private.discussion_read_receipts(message_id);

alter table arhittek_client_private.discussion_notice_events enable row level security;
alter table arhittek_client_private.discussion_read_receipts enable row level security;
revoke all on arhittek_client_private.discussion_notice_events,arhittek_client_private.discussion_read_receipts
  from public,anon,authenticated,service_role;

-- Only incoming customer messages create events. Existing messages and
-- idempotent retries do not create alerts.
create function arhittek_client_private.record_discussion_notice() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  insert into arhittek_client_private.discussion_notice_events(message_id) values(new.id);
  return new;
end
$fn$;
revoke all on function arhittek_client_private.record_discussion_notice() from public,anon,authenticated,service_role;

create trigger construction_customer_discussion_notice
after insert on arhittek_client_private.discussion_messages
for each row when (new.role='customer')
execute function arhittek_client_private.record_discussion_notice();

create function arhittek_client_private.unread_discussion(
  p_employee_id uuid,p_project_id uuid default null
)
returns table(project_id uuid,message_id uuid) language sql stable set search_path='' as $fn$
  select t.project_id,m.id
  from arhittek_client_private.discussion_threads t
  join arhittek_client_private.project_settings ps on ps.project_id=t.project_id and ps.published
  join public.projects p on p.id=t.project_id and p.deleted_at is null
  join public.categories c on c.id=p.category_id
  join public.departments d on d.id=c.department_id and d.name='Строительный отдел'
  left join public.statuses s on s.id=p.status_id
  -- Count the same recent messages the discussion screen can display.
  cross join lateral (
    select latest.id from arhittek_client_private.discussion_messages latest
    where latest.project_id=t.project_id and latest.scope_id=t.scope_id
    order by latest.created_at desc,latest.id desc limit 1000
  ) m
  join arhittek_client_private.discussion_notice_events e on e.message_id=m.id
  left join arhittek_client_private.discussion_read_receipts r
    on r.message_id=m.id and r.employee_id=p_employee_id
  where (p_project_id is null or t.project_id=p_project_id)
    and s.name is distinct from 'Завершён' and r.message_id is null
$fn$;
revoke all on function arhittek_client_private.unread_discussion(uuid,uuid) from public,anon,authenticated,service_role;

create function public.list_construction_client_unread() returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare actor uuid := arhittek_client_private.require_customer_account_owner();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object('project_id',counts.project_id,'unread_count',counts.unread_count)
      order by counts.project_id),'[]'::jsonb)
    from (
      select m.project_id,count(*)::integer unread_count
      from arhittek_client_private.unread_discussion(actor) m group by m.project_id
    ) counts
  );
end
$fn$;
revoke all on function public.list_construction_client_unread() from public,anon,authenticated,service_role;
grant execute on function public.list_construction_client_unread() to anon,authenticated;

create function public.mark_construction_client_comments_read(
  p_project_id uuid,p_message_ids uuid[]
)
returns jsonb language plpgsql volatile security definer set search_path='' as $fn$
declare
  actor uuid := arhittek_client_private.require_customer_account_owner();
  unread_count integer;
begin
  if p_project_id is null or p_message_ids is null or cardinality(p_message_ids)>1000 then
    raise sqlstate '22023' using message='Некорректный список прочитанных сообщений';
  end if;

  -- Use the IDs the owner actually rendered, independent of commit or creation order.
  insert into arhittek_client_private.discussion_read_receipts(employee_id,message_id)
    select actor,m.message_id from arhittek_client_private.unread_discussion(actor,p_project_id) m
    where m.message_id=any(p_message_ids)
  on conflict do nothing;

  select count(*)::integer into unread_count from arhittek_client_private.unread_discussion(actor,p_project_id);
  return jsonb_build_object('project_id',p_project_id,'unread_count',unread_count);
end
$fn$;
revoke all on function public.mark_construction_client_comments_read(uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.mark_construction_client_comments_read(uuid,uuid[]) to anon,authenticated;

notify pgrst,'reload schema';
commit;
