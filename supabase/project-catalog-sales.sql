-- A sale is a property of the order. The public catalog never stores sales data.
set local lock_timeout='5s';
alter table public.projects
  add column catalog_card_id uuid references public.project_cards(id) on delete restrict,
  add column catalog_with_revision boolean not null default false,
  add column payroll_from_card boolean not null default false,
  add constraint project_revision_requires_catalog_card check (catalog_card_id is not null or not catalog_with_revision);
create index projects_catalog_card on public.projects(catalog_card_id) where catalog_card_id is not null;

create function arhittek_security.check_project_catalog_sale()
returns trigger language plpgsql security invoker set search_path='' as $sale$
begin
  if tg_op='UPDATE' and (old.catalog_card_id,old.catalog_with_revision,old.category_id)
    is not distinct from (new.catalog_card_id,new.catalog_with_revision,new.category_id) then return new; end if;
  if new.catalog_card_id is null then return new; end if;
  if current_user in ('anon','authenticated') and not public.has_admin_session() then
    raise insufficient_privilege using message='Only the owner can record catalog sales';
  end if;
  if not exists(select 1 from public.categories where id=new.category_id and name ilike '%архитект%'
      and name not ilike '%ландшафт%' and name not ilike '%интерьер%') then
    raise check_violation using message='Catalog sale requires an architecture project';
  end if;
  if not exists(select 1 from public.project_cards where id=new.catalog_card_id and deleted_at is null) then
    raise check_violation using message='Catalog card is unavailable';
  end if;
  return new;
end
$sale$;
revoke all on function arhittek_security.check_project_catalog_sale() from public,anon,authenticated,service_role;
create trigger arhittek_check_project_catalog_sale before insert or update of catalog_card_id,catalog_with_revision,category_id
  on public.projects for each row execute function arhittek_security.check_project_catalog_sale();

-- Existing payroll snapshots stay effective until a fee term is actually edited.
-- Saving a title, a catalog link or a payment must not switch a legacy contract.
create function arhittek_security.use_saved_project_fees()
returns trigger language plpgsql security invoker set search_path='' as $fees$
begin
  if tg_op='INSERT' then
    new.payroll_from_card:=true;
  else
    new.payroll_from_card:=old.payroll_from_card or
      (old.employee_id,old.co_employee_id,old.fee_percent,old.co_fee_percent,old.fee_base,old.price,old.category_id,old.fee_plan)
      is distinct from
      (new.employee_id,new.co_employee_id,new.fee_percent,new.co_fee_percent,new.fee_base,new.price,new.category_id,new.fee_plan);
  end if;
  return new;
end
$fees$;
revoke all on function arhittek_security.use_saved_project_fees() from public,anon,authenticated,service_role;
create trigger arhittek_use_saved_project_fees before insert or update of
  employee_id,co_employee_id,fee_percent,co_fee_percent,fee_base,price,category_id,fee_plan,payroll_from_card
  on public.projects for each row execute function arhittek_security.use_saved_project_fees();
notify pgrst,'reload schema';
