-- One final, server-confirmed handover per design project.
create unique index project_source_handover_once on public.project_stages(project_id)
 where name='Передача исходных файлов на основной компьютер';

create policy project_handover_insert on public.project_stages for insert to anon,authenticated
 with check (name='Передача исходных файлов на основной компьютер' and due_date is null and arhittek_security.project_access(project_id));

create function arhittek_security.guard_source_handover() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 label constant text:='Передача исходных файлов на основной компьютер';
 p public.projects%rowtype;
begin
 if tg_op='DELETE' then
   if old.name=label and exists(select from public.projects where id=old.project_id) then
     raise exception using errcode='23514',message='Обязательный этап нельзя удалить';
   end if;
   return old;
 end if;
 if tg_op='UPDATE' and (old.name=label or new.name=label) and
    (old.name is distinct from new.name or old.project_id is distinct from new.project_id) then
   raise exception using errcode='23514',message='Обязательный этап нельзя переносить или переименовывать';
 end if;
 if new.name is distinct from label then return new; end if;
 select * into p from public.projects where id=new.project_id for update;
 if p.id is null or p.deleted_at is not null or arhittek_security.category_is_construction(p.category_id)
    or exists(select from public.invoices where project_id=p.id)
    or exists(select from public.statuses where id=p.status_id and name='Завершён') then
   raise exception using errcode='23514',message='Передача исходных файлов недоступна для этого проекта';
 end if;
 if not arhittek_security.project_visible(p) or not exists(
   select from arhittek_security.session_employee() s join public.employees e on e.id=s.employee_id
   where s.is_admin or lower(e.role) like '%архитект%' or lower(e.role) like '%дизайнер%') then
   raise insufficient_privilege;
 end if;
 new.sort_order:=1000000;
 new.due_date:=null;
 if new.done is not true then new.done_at:=null;
 elsif tg_op='UPDATE' and old.done then new.done_at:=old.done_at;
 else new.done_at:=statement_timestamp(); end if;
 return new;
end $$;
revoke all on function arhittek_security.guard_source_handover() from public,anon,authenticated;
create trigger arhittek_source_handover before insert or update or delete on public.project_stages
 for each row execute function arhittek_security.guard_source_handover();

create function arhittek_security.require_source_handover() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.status_id is not distinct from old.status_id and new.category_id is not distinct from old.category_id then return new;end if;
 if exists(select from public.statuses where id=new.status_id and name='Завершён')
   and not arhittek_security.category_is_construction(new.category_id)
   and not exists(select from public.invoices where project_id=new.id)
   and not exists(select from public.project_stages where project_id=new.id and name='Передача исходных файлов на основной компьютер' and done is true and done_at is not null) then
   raise exception using errcode='23514',message='Сначала подтвердите передачу исходных файлов на основной компьютер';
 end if;
 return new;
end $$;
revoke all on function arhittek_security.require_source_handover() from public,anon,authenticated;
create trigger arhittek_require_source_handover before insert or update of status_id,category_id on public.projects
 for each row execute function arhittek_security.require_source_handover();

create or replace function arhittek_security.project_readout(p_id uuid,p_report boolean)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare a record; p public.projects%rowtype; money boolean; result jsonb; direct numeric;
begin
  select s.employee_id,s.is_admin,e.project_rights,coalesce(e.can_see_projects,true) visible into a
    from arhittek_security.session_employee() s join public.employees e on e.id=s.employee_id;
  if a.employee_id is null or p_report is null then raise insufficient_privilege; end if;
  select * into p from public.projects x where x.id=p_id and x.deleted_at is null and arhittek_security.project_visible(x);
  if p.id is null or arhittek_security.category_is_construction(p.category_id)
     or exists(select 1 from public.invoices i where i.project_id=p.id)
     or not (a.is_admin or (a.visible and (case when p_report then 'pdf' else 'money' end)=any(a.project_rights)))
    then raise insufficient_privilege; end if;
  if p_report and (
     not exists(select from public.statuses st where st.id=p.status_id and st.name='Завершён')
     or (not a.is_admin and not exists(select from public.employees e where e.id=a.employee_id
           and lower(trim(e.role)) in ('ведущий архитектор','ведущий дизайнер')))
  ) then raise insufficient_privilege; end if;
  money:=a.is_admin or 'money'=any(a.project_rights);
  result:=jsonb_build_object('id',p.id,'updated_at',p.updated_at);
  if money then
    select sum(l.amount) into direct from public.ledger_entries l where l.project_id=p.id and l.deleted_at is null
      and (l.type in ('project_expense','expense') or (l.type='payment' and l.payee_employee_id is null));
    result:=result||jsonb_build_object('money',jsonb_build_object(
      'price',coalesce(p.price,0),'received',coalesce(p.advance,0),
      'remaining',greatest(0,coalesce(p.price,0)-coalesce(p.advance,0)),
      'expenses',case when direct>0 then direct else greatest(0,coalesce(p.expenses,0)) end));
  end if;
  if p_report then
    result:=result||jsonb_build_object('name',p.name,'category_id',p.category_id,
      'category',(select c.name from public.categories c where c.id=p.category_id),
      'status',(select s.name from public.statuses s where s.id=p.status_id),
      'client',p.client_name,'address',p.address,'area',p.area,'start',p.start_date,'end',p.end_date,
      'issued',(statement_timestamp() at time zone 'Europe/Moscow')::date,
      'team',coalesce((select jsonb_agg(e.name order by case e.id when p.employee_id then 1 when p.co_employee_id then 2 else 3 end,e.name)
        from public.employees e where e.id in (p.employee_id,p.co_employee_id)
           or exists(select 1 from public.project_members m where m.project_id=p.id and m.employee_id=e.id)),'[]'),
      'stages',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'done',s.done,'done_at',s.done_at,'due_date',s.due_date)
        order by s.sort_order,s.created_at,s.id) from public.project_stages s where s.project_id=p.id),'[]'));
  end if;
  return result;
end $$;
