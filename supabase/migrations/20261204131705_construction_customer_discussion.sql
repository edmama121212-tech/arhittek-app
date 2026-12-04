begin;

create table arhittek_client_private.discussion_threads (
  project_id uuid primary key references public.projects(id) on delete cascade,
  scope_id uuid not null default gen_random_uuid()
);

create table arhittek_client_private.discussion_messages (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  scope_id uuid not null,
  invoice_id uuid references public.invoices(id) on delete set null,
  role text not null check (role in ('customer','company')),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default clock_timestamp()
);
create index discussion_messages_thread on arhittek_client_private.discussion_messages(project_id,scope_id,created_at desc,id desc);
alter table arhittek_client_private.discussion_threads enable row level security;
alter table arhittek_client_private.discussion_messages enable row level security;
revoke all on table arhittek_client_private.discussion_threads,arhittek_client_private.discussion_messages from public,anon,authenticated,service_role;

-- Replies from the previous customer remain inaccessible after reassignment.
create function arhittek_client_private.rotate_customer_discussion() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  if (old.client_name,old.phone,old.category_id,old.deleted_at) is distinct from
     (new.client_name,new.phone,new.category_id,new.deleted_at) then
    update arhittek_client_private.discussion_threads
      set scope_id=gen_random_uuid() where project_id=old.id;
  end if;
  return new;
end
$fn$;
revoke all on function arhittek_client_private.rotate_customer_discussion() from public,anon,authenticated;
create trigger client_thread_reassigned after update of client_name,phone,category_id,deleted_at on public.projects
for each row execute function arhittek_client_private.rotate_customer_discussion();

create function arhittek_client_private.discussion_message_json(m arhittek_client_private.discussion_messages) returns jsonb
language sql stable set search_path='' as $fn$
  select jsonb_build_object('id',m.id,'invoice_id',m.invoice_id,'role',m.role,'body',m.body,'created_at',m.created_at)
$fn$;
revoke all on function arhittek_client_private.discussion_message_json(arhittek_client_private.discussion_messages) from public,anon,authenticated;

create function arhittek_client_private.get_discussion(p_project_id uuid) returns jsonb
language sql stable security definer set search_path='' as $fn$
  select coalesce(jsonb_agg(arhittek_client_private.discussion_message_json(msg.item) order by msg.created_at,msg.id),'[]'::jsonb)
  from (
    select m as item,m.created_at,m.id from arhittek_client_private.discussion_messages m
    join arhittek_client_private.discussion_threads t on t.project_id=m.project_id and t.scope_id=m.scope_id
    where t.project_id=p_project_id order by m.created_at desc,m.id desc limit 1000
  ) msg
$fn$;
revoke all on function arhittek_client_private.get_discussion(uuid) from public,anon,authenticated;

create function arhittek_client_private.add_discussion_message(p_project_id uuid,p_message_id uuid,p_body text,p_invoice_id uuid,p_role text) returns jsonb
language plpgsql volatile security definer set search_path='' as $fn$
declare thread uuid; item arhittek_client_private.discussion_messages;
begin
  p_body:=btrim(p_body,E' \r\n\t');
  if p_body is null or char_length(p_body) not between 1 and 2000
    or translate(p_body,E'\r\n\t','') ~ '[[:cntrl:]]' or p_message_id is null then
    raise sqlstate '22023' using message='Укажите сообщение длиной до 2000 символов';
  end if;
  if p_invoice_id is not null then
    perform 1 from public.invoices i
    where i.id=p_invoice_id and i.project_id=p_project_id
      and i.invoice_date<=(now() at time zone 'Europe/Moscow')::date
      and not exists(select 1 from arhittek_client_private.cost_facts f
        where f.invoice_id=i.id and f.project_id=p_project_id and f.cost_scope='company_fee')
    for share of i;
    if not found then raise sqlstate 'PT403' using message='Access denied'; end if;
  end if;

  insert into arhittek_client_private.discussion_threads(project_id) values(p_project_id) on conflict do nothing;
  select scope_id into thread from arhittek_client_private.discussion_threads where project_id=p_project_id for share;
  insert into arhittek_client_private.discussion_messages(id,project_id,scope_id,invoice_id,role,body)
    values(p_message_id,p_project_id,thread,p_invoice_id,p_role,p_body) on conflict(id) do nothing returning * into item;
  if not found then
    select * into item from arhittek_client_private.discussion_messages where id=p_message_id
      and project_id=p_project_id and scope_id=thread and role=p_role and body=p_body and invoice_id is not distinct from p_invoice_id;
    if not found then raise sqlstate 'PT409' using message='Сообщение изменилось. Отправьте его ещё раз'; end if;
  end if;
  return arhittek_client_private.discussion_message_json(item);
end
$fn$;
revoke all on function arhittek_client_private.add_discussion_message(uuid,uuid,text,uuid,text) from public,anon,authenticated;

create function public.construction_client_messages(p_token_digest text,p_origin text) returns jsonb
language plpgsql volatile security definer set search_path='' as $fn$
declare g arhittek_client_private.grants;
begin
  g:=arhittek_client_private.authorize_grant(p_token_digest,p_origin);
  if g.account_project_id is distinct from g.project_id then raise sqlstate 'PT403' using message='Access denied'; end if;
  return arhittek_client_private.get_discussion(g.project_id);
end
$fn$;

create function public.construction_client_post_message(p_token_digest text,p_origin text,p_message_id uuid,p_body text,p_invoice_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $fn$
declare g arhittek_client_private.grants;
begin
  g:=arhittek_client_private.authorize_grant(p_token_digest,p_origin);
  if g.account_project_id is distinct from g.project_id then raise sqlstate 'PT403' using message='Access denied'; end if;
  return arhittek_client_private.add_discussion_message(g.project_id,p_message_id,p_body,p_invoice_id,'customer');
end
$fn$;

revoke all on function public.construction_client_messages(text,text) from public,anon,authenticated;
revoke all on function public.construction_client_post_message(text,text,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.construction_client_messages(text,text) to service_role;
grant execute on function public.construction_client_post_message(text,text,uuid,text,uuid) to service_role;

create function public.get_construction_client_messages(p_project_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
begin
  perform arhittek_client_private.require_admin();
  if not exists(select 1 from public.projects p join public.categories c on c.id=p.category_id
    join public.departments d on d.id=c.department_id where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел') then
    raise sqlstate 'PT404' using message='Объект не найден';
  end if;
  return arhittek_client_private.get_discussion(p_project_id);
end
$fn$;

create function public.post_construction_client_reply(p_project_id uuid,p_message_id uuid,p_body text,p_invoice_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $fn$
begin
  perform arhittek_client_private.require_admin();
  perform 1 from public.projects p join public.categories c on c.id=p.category_id
    join public.departments d on d.id=c.department_id left join public.statuses st on st.id=p.status_id
    where p.id=p_project_id and p.deleted_at is null and d.name='Строительный отдел' and st.name is distinct from 'Завершён'
    for share of p;
  if not found then raise sqlstate 'PT403' using message='Обсуждение объекта закрыто'; end if;
  perform 1 from arhittek_client_private.project_settings where project_id=p_project_id and published for share;
  if not found then raise sqlstate 'PT403' using message='Обсуждение объекта закрыто'; end if;
  return arhittek_client_private.add_discussion_message(p_project_id,p_message_id,p_body,p_invoice_id,'company');
end
$fn$;

revoke all on function public.get_construction_client_messages(uuid) from public,anon,authenticated;
revoke all on function public.post_construction_client_reply(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.get_construction_client_messages(uuid) to anon,authenticated;
grant execute on function public.post_construction_client_reply(uuid,uuid,text,uuid) to anon,authenticated;

notify pgrst,'reload schema';
commit;
