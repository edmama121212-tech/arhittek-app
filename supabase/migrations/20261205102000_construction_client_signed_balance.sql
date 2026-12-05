begin;

-- The scoped customer summary reports the signed balance from the same
-- journal as the owner dashboard. Old archived ledgers retain their policy.
do $migration$
declare
  definition text:=pg_get_functiondef('arhittek_client_private.project_accounting(uuid,boolean)'::regprocedure);
  previous text:='when p.active and not p.archived then greatest(0,b.remaining)';
  replacement text:='when p.active and not p.archived then b.remaining';
begin
  if position(previous in definition)=0 then
    raise exception 'Unexpected construction client accounting definition';
  end if;
  execute replace(definition,previous,replacement);
end
$migration$;

commit;
