-- Apply after catalog-floors.sql. Existing cards and RLS policies are untouched.
alter table public.project_cards add column if not exists pdf_import_meta jsonb;
alter table public.project_cards add column if not exists album_contents jsonb
  check (album_contents is null or (jsonb_typeof(album_contents) = 'array' and jsonb_array_length(album_contents) <= 160));

create or replace function public.import_catalog_pdf(p_card jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  v_card public.project_cards%rowtype;
  v_number text;
  v_hash text;
  v_id uuid;
  v_key text;
  v_item jsonb;
  v_contents jsonb := p_card->'album_contents';
begin
  if not coalesce(public.has_admin_session(), false) then
    raise exception 'Нет доступа к импорту каталога' using errcode = '42501';
  end if;
  if jsonb_typeof(p_card) is distinct from 'object' or octet_length(p_card::text) > 262144 then
    raise exception 'Некорректная карточка PDF';
  end if;
  v_number := btrim(p_card->>'project_number');
  v_hash := p_card->'pdf_import_meta'->>'sha256';
  if coalesce(v_number, '') = '' or length(v_number) > 80 then
    raise exception 'Нужен номер проекта из PDF';
  end if;
  if v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Не получен идентификатор PDF';
  end if;
  foreach v_key in array array['tags','images','thumbnails','expl1','expl2','expl3','expl_basement'] loop
    if jsonb_typeof(p_card->v_key) is distinct from 'array' then
      raise exception 'Некорректное поле карточки: %', v_key;
    end if;
    if jsonb_array_length(p_card->v_key) > 200 then
      raise exception 'Слишком много элементов: %', v_key;
    end if;
  end loop;
  if v_contents is not null then
    if jsonb_typeof(v_contents) <> 'array' or jsonb_array_length(v_contents) > 160 then
      raise exception 'Некорректный состав альбома';
    end if;
    for v_item in select value from jsonb_array_elements(v_contents) loop
      if jsonb_typeof(v_item) is distinct from 'object' or jsonb_typeof(v_item->'name') is distinct from 'string'
        or length(btrim(v_item->>'name')) not between 1 and 240 or jsonb_typeof(v_item->'count') is distinct from 'number'
        or (v_item->>'count') !~ '^[1-9][0-9]{0,3}$' or (v_item->>'count')::integer > 9999
        or (v_item - 'name' - 'count') <> '{}'::jsonb then
        raise exception 'Проверьте названия и количество листов альбома';
      end if;
    end loop;
  end if;
  select * into v_card from jsonb_populate_record(null::public.project_cards, p_card);
  if v_card.floors is null or v_card.floors not between 1 and 3
    or coalesce(v_card.beds, 0) not between 0 and 999
    or coalesce(v_card.baths, 0) not between 0 and 999 then
    raise exception 'Проверьте этажность и количество помещений';
  end if;
  -- Serialize imports of the same file or project, including retries after a lost response.
  perform pg_advisory_xact_lock(hashtextextended('catalog-pdf-hash:' || v_hash, 0));
  perform pg_advisory_xact_lock(hashtextextended('catalog-pdf-number:' || lower(v_number), 0));
  select id into v_id from public.project_cards
    where deleted_at is null and
      (lower(btrim(project_number)) = lower(v_number) or pdf_import_meta->>'sha256' = v_hash)
    order by created_at, id limit 1;
  if v_id is not null then
    if jsonb_array_length(v_contents) > 0 then
      update public.project_cards set album_contents=v_contents, updated_at=clock_timestamp()
        where id=v_id and deleted_at is null and pdf_import_meta->>'sha256'=v_hash and album_contents is distinct from v_contents;
      if found then
        return jsonb_build_object('id',v_id,'created',false,'contents_updated',true);
      end if;
    end if;
    return jsonb_build_object('id', v_id, 'created', false);
  end if;
  insert into public.project_cards (
    project_number,title,floors,total_area,footprint,beds,baths,price,tags,
    floor1_area,floor2_area,floor3_area,basement_area,expl1,expl2,expl3,expl_basement,
    images,thumbnails,album_contents,pdf_import_meta
  ) values (
    v_number,v_card.title,v_card.floors,v_card.total_area,v_card.footprint,v_card.beds,v_card.baths,v_card.price,v_card.tags,
    v_card.floor1_area,v_card.floor2_area,v_card.floor3_area,v_card.basement_area,v_card.expl1,v_card.expl2,v_card.expl3,v_card.expl_basement,
    v_card.images,v_card.thumbnails,nullif(v_contents,'[]'::jsonb),jsonb_build_object(
      'sha256',v_hash,'version',1,'pages',v_card.pdf_import_meta->'pages',
      'sources',v_card.pdf_import_meta->'sources','warnings',v_card.pdf_import_meta->'warnings'
    )
  ) returning id into v_id;
  return jsonb_build_object('id', v_id, 'created', true);
end;
$$;

revoke all on function public.import_catalog_pdf(jsonb) from public;
grant execute on function public.import_catalog_pdf(jsonb) to anon, authenticated;
