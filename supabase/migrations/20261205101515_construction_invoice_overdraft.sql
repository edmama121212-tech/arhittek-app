begin;

-- Only the journal's linked invoice capture can classify an overdraft. Verify
-- the document, source, operation and the complete allocation at each floor.
create or replace function arhittek_finance.invoice_debit_object(
  p_kind text,p_reason text,p_delta numeric,p_changes jsonb,p_request jsonb,
  p_source_table text,p_source_id uuid,p_reverses uuid
)
returns uuid language plpgsql stable set search_path='' as $fn$
declare
  invoice_id uuid;
  site_id uuid;
  cost_debit numeric;
begin
  if p_kind is distinct from 'payment' or p_source_table is distinct from 'ledger_entries'
      or p_source_id is null or p_reverses is not null or p_delta is null or p_delta>=0
      or not coalesce(p_request ? 'construction_invoice_debit',false) then
    return null;
  end if;
  invoice_id:=arhittek_security.invoice_marker(p_reason);
  if invoice_id is null or p_request is distinct from jsonb_build_object('construction_invoice_debit',invoice_id) then
    return null;
  end if;
  select i.project_id into site_id
  from public.invoices i join public.projects p on p.id=i.project_id and p.deleted_at is null
  where i.id=invoice_id and not coalesce(i.paid_by_client,false) and i.amount>=-p_delta
    and arhittek_finance.construction_readonly(i.project_id);
  if not found then return null; end if;
  cost_debit:=arhittek_finance.amount(p_changes,'costs:'||site_id);
  if cost_debit not between p_delta and 0 or p_changes is distinct from jsonb_build_object(
      'costs:'||site_id,cost_debit,'project:'||site_id,p_delta-cost_debit
    ) then
    return null;
  end if;
  return site_id;
end
$fn$;
revoke all on function arhittek_finance.invoice_debit_object(text,text,numeric,jsonb,jsonb,text,uuid,uuid)
  from public,anon,authenticated,service_role;

-- Patch only the ordinary source and floor checks. The live journal can have
-- other independently installed security and reconciliation rules.
do $migration$
declare
  definition text;
  capture_anchor text:=E' b:=arhittek_finance.balances();\n if incoming then';
  capture_branch text:=$capture$
 if tg_table_name='ledger_entries' and typ in ('expense','project_expense','payment')
     and emp is null and project is not null and arhittek_security.invoice_marker(r->>'description') is not null then
  declare
   request_value jsonb:=jsonb_build_object('construction_invoice_debit',arhittek_security.invoice_marker(r->>'description'));
   source_id uuid:=(r->>'id')::uuid;
  begin
   take:=least(a,greatest(0,arhittek_finance.amount(b,'costs:'||project)));
   ch:=jsonb_build_object('costs:'||project,-take,'project:'||project,take-a);
   if arhittek_finance.invoice_debit_object('payment',r->>'description',-a,ch,request_value,tg_table_name,source_id,null)=project then
    perform arhittek_finance.post(gen_random_uuid(),'payment',r->>'description',-a,ch,request_value,tg_table_name,source_id);
    return new;
   end if;
   ch:='{}';
  end;
 end if;
$capture$;
  project_anchor text:='k:=''project:''||project;take:=least(leftpay,arhittek_finance.amount(b,k));';
  project_clamp text:='k:=''project:''||project;take:=least(leftpay,greatest(0,arhittek_finance.amount(b,k)));';
  account_anchor text:='/* department_payment_v1 */) then';
  total_anchor text:='if delta<0 and (select coalesce(sum(value::numeric),0) from jsonb_each_text(balances))<0 then';
  wallet_anchor text:='if new.cash_delta<0 and arhittek_finance.wallet_balance(w)+new.cash_delta<0 then';
begin
  definition:=pg_get_functiondef('arhittek_finance.capture()'::regprocedure);
  if position('arhittek_finance.invoice_debit_object(' in definition)=0 then
    if length(definition)-length(replace(definition,capture_anchor,''))<>length(capture_anchor)
        or length(definition)-length(replace(definition,project_anchor,''))<>length(project_anchor) then
      raise exception 'Unexpected construction invoice capture definition';
    end if;
    definition:=replace(definition,capture_anchor,' b:=arhittek_finance.balances();'||capture_branch||' if incoming then');
    execute replace(definition,project_anchor,project_clamp);
  end if;

  definition:=pg_get_functiondef('arhittek_finance.post(uuid,text,text,numeric,jsonb,jsonb,text,uuid,uuid)'::regprocedure);
  if position('arhittek_finance.invoice_debit_object(' in definition)=0 then
    if length(definition)-length(replace(definition,account_anchor,''))<>length(account_anchor)
        or length(definition)-length(replace(definition,total_anchor,''))<>length(total_anchor) then
      raise exception 'Unexpected finance journal floor definition';
    end if;
    definition:=replace(definition,account_anchor,
      '/* department_payment_v1 */)'||E'\n      and account is distinct from (\'project:\'||arhittek_finance.invoice_debit_object(kind,reason,delta,changes,request,src,sid,rev)) then');
    execute replace(definition,total_anchor,
      'if delta<0 and (select coalesce(sum(value::numeric),0) from jsonb_each_text(balances))<0'||
      E'\n    and arhittek_finance.invoice_debit_object(kind,reason,delta,changes,request,src,sid,rev) is null then');
  end if;

  definition:=pg_get_functiondef('arhittek_finance.wallet_capture()'::regprocedure);
  if position('arhittek_finance.invoice_debit_object(' in definition)=0 then
    if length(definition)-length(replace(definition,wallet_anchor,''))<>length(wallet_anchor) then
      raise exception 'Unexpected payment wallet floor definition';
    end if;
    execute replace(definition,wallet_anchor,'if new.cash_delta<0 and arhittek_finance.wallet_balance(w)+new.cash_delta<0'||
      E'\n  and arhittek_finance.invoice_debit_object(new.kind,new.reason,new.cash_delta,new.changes,new.request,new.source_table,new.source_id,new.reverses) is null then');
  end if;
end
$migration$;

commit;
