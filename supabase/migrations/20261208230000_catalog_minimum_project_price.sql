alter table public.catalog_pricing
  add column if not exists minimum_project_price integer not null default 0
  check (minimum_project_price between 0 and 100000000);

create or replace function public.save_catalog_pricing_settings(
  p_under_100 integer,
  p_100_to_400 integer,
  p_over_400 integer,
  p_minimum_project_price integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  result jsonb;
begin
  if not public.has_admin_session() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if p_minimum_project_price is null
     or p_minimum_project_price not between 0 and 100000000 then
    raise exception 'Invalid minimum project price' using errcode = '22023';
  end if;

  result := public.save_catalog_pricing_rates(p_under_100, p_100_to_400, p_over_400);
  update public.catalog_pricing
     set minimum_project_price = p_minimum_project_price
   where id = 1;

  return result || jsonb_build_object('minimum_project_price', p_minimum_project_price);
end;
$$;

revoke all on function public.save_catalog_pricing_settings(integer, integer, integer, integer) from public;
grant execute on function public.save_catalog_pricing_settings(integer, integer, integer, integer) to anon, authenticated;
