-- Global names only. Array order defines permanent numbers: append, never reorder.
-- This does not create estimates, record progress, or modify existing invoices.
update arhittek_security.studio_preferences
   set prefs = prefs || jsonb_build_object('constructionStages', $stages$[
     {"name":"Подготовка","items":["Защита поверхностей","Доставка, разгрузка и подъём","Сбор и вывоз мусора"]},
     {"name":"Газоблочные перегородки","items":["Кладка перегородок 150 и 250 мм","Армирование и примыкания","Перемычки и усиление проёмов"]},
     {"name":"Штукатурка и стяжка","items":["Гипсовая штукатурка стен и откосов","Цементная штукатурка санузла","Стяжка пола 100 мм"]},
     {"name":"Короба ГКЛ и потолки","items":["Короба, закладные и общая закупка ГКЛ","Монтаж потолка и ниш для штор","Заделка швов и подготовка потолка","Потолочный карниз","Направляющие для штор"]},
     {"name":"Отделка стен и окраска","items":["Грунтование перед штукатуркой","Подготовка стен и откосов под окраску","Окраска стен и откосов","Окраска потолков","Молдинги и бамбуковые панели"]},
     {"name":"Напольные покрытия","items":["Подготовка пола и укладка керамогранита","Укладка ламината ёлкой","Плинтусы и переходные профили"]},
     {"name":"Плитка и гидроизоляция","items":["Устройство душевого подиума","Монтаж ревизионных люков","Гидроизоляция санузла","Закупка плитки, облицовка стен и подиума","Затирка и герметизация швов"]},
     {"name":"Электрика, освещение и тёплый пол","items":["Черновая электрика","Предчистовая электрика","Чистовая электрика"]},
     {"name":"Сантехника","items":["Узел ввода и коллекторы","Разводка водопровода и канализации","Инсталляция, унитаз и ревизионные люки","Душевая система и трап","Чистовой монтаж в санузле","Сантехника кухни"]},
     {"name":"Отопление и вентиляция","items":["Система отопления","Трасса кондиционера","Воздуховоды и вытяжная вентиляция","Установка сплит-системы"]},
     {"name":"Двери и откосы","items":["Замена входной двери","Подоконники и откосы","Межкомнатные двери","Раздвижная перегородка"]},
     {"name":"Зеркала и аксессуары","items":["Закупка зеркал с подсветкой","Закупка аксессуаров санузла","Монтаж зеркал и аксессуаров"]},
     {"name":"Монтаж мебели и завершение","items":["Сборка и монтаж мебели","Установка и подключение техники","Финальная уборка"]}
   ]$stages$::jsonb), revision = revision + 1
 where singleton and not (prefs ? 'constructionStages');

-- Keep the generic settings whitelist intact. Lock the shared row before checking
-- names so concurrent devices and retries after a lost response cannot duplicate an entry.
create or replace function public.add_construction_stage(p_parent integer, p_name text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $fn$
declare
  current_prefs jsonb;
  rev bigint;
  groups_list jsonb;
  siblings jsonb;
  label text;
  name_key text;
  source_chars constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';
  target_chars constant text := 'abcdefghijklmnopqrstuvwxyzабвгдеёжзийклмнопрстуфхцчшщъыьэюя';
begin
  if public.has_admin_session() is not true then raise insufficient_privilege; end if;
  label := btrim(regexp_replace(replace(p_name, chr(160), ' '), '[[:space:]]+', ' ', 'g'));
  if label is null or length(label) not between 1 and 100 or label ~ '[[:cntrl:]]' then
    raise exception 'Укажите название длиной до 100 символов' using errcode = '22023';
  end if;
  select prefs,revision into strict current_prefs,rev
    from arhittek_security.studio_preferences where singleton for update;
  groups_list := current_prefs->'constructionStages';
  if jsonb_typeof(groups_list) is distinct from 'array' or
     (p_parent is not null and p_parent not between 1 and jsonb_array_length(groups_list)) then
    raise exception 'Обновите список этапов' using errcode = '22023';
  end if;
  -- Make Cyrillic matching work on C-locale databases too.
  name_key := lower(translate(label,source_chars,target_chars));
  if p_parent is null then
    select coalesce(jsonb_agg(g->'name'),'[]'::jsonb) into siblings
      from jsonb_array_elements(groups_list) g;
  else
    siblings := groups_list->(p_parent-1)->'items';
  end if;
  if exists (select from jsonb_array_elements_text(siblings) s
             where lower(translate(s,source_chars,target_chars)) = name_key) then
    return jsonb_build_object('revision', rev, 'prefs', current_prefs);
  end if;
  if p_parent is null then
    groups_list := groups_list || jsonb_build_array(jsonb_build_object('name',label,'items','[]'::jsonb));
  else
    groups_list := jsonb_set(groups_list, array[(p_parent-1)::text,'items'],
                             siblings || jsonb_build_array(label));
  end if;
  update arhittek_security.studio_preferences
     set prefs = jsonb_set(prefs,'{constructionStages}',groups_list),
         revision = revision + 1
   where singleton returning prefs,revision into strict current_prefs,rev;
  return jsonb_build_object('revision', rev, 'prefs', current_prefs);
end;
$fn$;
revoke all on function public.add_construction_stage(integer,text) from public;
grant execute on function public.add_construction_stage(integer,text) to anon,authenticated;
