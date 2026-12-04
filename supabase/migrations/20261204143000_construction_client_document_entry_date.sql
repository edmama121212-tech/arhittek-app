begin;

-- Enrich the existing project-scoped invoice projection with the local entry date.
do $patch$
declare
  signature regprocedure := 'arhittek_client_private.project_sources(uuid,uuid,timestamptz)'::regprocedure;
  definition text := pg_get_functiondef(signature);
  marker constant text := $sql$'invoice_date',i.invoice_date,'item_type',$sql$;
  projection constant text := $sql$'invoice_date',i.invoice_date,'created_on',(i.created_at at time zone 'Europe/Moscow')::date,'item_type',$sql$;
begin
  if length(definition)-length(replace(definition,marker,'')) <> length(marker) then
    raise exception 'Unexpected construction invoice projection';
  end if;
  execute replace(definition,marker,projection);
end
$patch$;

-- Keep the same date fallback when a customer asks about a historical invoice.
do $patch$
declare
  signature regprocedure := 'arhittek_client_private.add_discussion_message(uuid,uuid,text,uuid,text)'::regprocedure;
  definition text := pg_get_functiondef(signature);
  marker constant text := $sql$i.invoice_date<=(now() at time zone 'Europe/Moscow')::date$sql$;
  predicate constant text := $sql$coalesce(i.invoice_date,(i.created_at at time zone 'Europe/Moscow')::date)<=(now() at time zone 'Europe/Moscow')::date$sql$;
begin
  if length(definition)-length(replace(definition,marker,'')) <> length(marker) then
    raise exception 'Unexpected discussion invoice date predicate';
  end if;
  execute replace(definition,marker,predicate);
end
$patch$;

commit;
