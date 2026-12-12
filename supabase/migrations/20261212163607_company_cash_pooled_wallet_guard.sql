-- The single unallocated wallet carries the signed sum of company and site balances.
-- Only company-only debits may use company cash independently of site deficits.
create or replace function arhittek_finance.company_cash_of(accounts jsonb)
returns numeric language sql stable set search_path='' as $$
 select coalesce(sum(value::numeric),0) from jsonb_each_text(accounts)
 where arhittek_finance.funding_object(key) is null
$$;
create or replace function arhittek_finance.pooled_company_debit(k text, movement jsonb, after_state jsonb, w uuid)
returns boolean language sql stable set search_path='' as $$
 select k in ('payment','reverse','wallet_reconcile')
 and not exists(select from jsonb_each_text(movement) where value::numeric<>0 and arhittek_finance.funding_object(key) is not null)
 and arhittek_finance.company_cash_of(after_state)>=0
 and exists(select from arhittek_finance.wallets where active and is_default and kind='unallocated' and (w is null or id=w))
 and (select count(*) from arhittek_finance.wallets)=1
$$;
revoke all on function arhittek_finance.company_cash_of(jsonb), arhittek_finance.pooled_company_debit(text,jsonb,jsonb,uuid) from public,anon,authenticated;

do $patch$ declare body text; begin
 select pg_get_functiondef(oid) into strict body from pg_proc where pronamespace='arhittek_finance'::regnamespace and proname='post';
 if strpos(body,$new$((payload->>'target')::numeric>=0 or arhittek_finance.pooled_company_debit(kind,changes,arhittek_finance.add(balances,'reserve',delta),s.wallet_id))$new$)=0 then
 if strpos(body,$old$(payload->>'target')::numeric>=0$old$)=0 then raise exception 'Unexpected post definition'; end if;
 body:=replace(body,$old$(payload->>'target')::numeric>=0$old$,$new$((payload->>'target')::numeric>=0 or arhittek_finance.pooled_company_debit(kind,changes,arhittek_finance.add(balances,'reserve',delta),s.wallet_id))$new$); end if;
 if strpos(body,$new$and arhittek_finance.invoice_debit_object(kind,reason,delta,changes,request,src,sid,rev) is null
    and not arhittek_finance.pooled_company_debit(kind,changes,balances,null) then$new$)=0 then
 if strpos(body,$old$and arhittek_finance.invoice_debit_object(kind,reason,delta,changes,request,src,sid,rev) is null then$old$)=0 then raise exception 'Unexpected post definition'; end if;
 body:=replace(body,$old$and arhittek_finance.invoice_debit_object(kind,reason,delta,changes,request,src,sid,rev) is null then$old$,$new$and arhittek_finance.invoice_debit_object(kind,reason,delta,changes,request,src,sid,rev) is null
    and not arhittek_finance.pooled_company_debit(kind,changes,balances,null) then$new$); end if;
 if strpos(body,$new$if kind='wallet_reconcile' and delta<0 and arhittek_finance.company_cash_of(balances)<0
    and (select count(*) from arhittek_finance.wallets)=1 then
    raise sqlstate '23514' using message='Сверка не может расходовать деньги объектов';
  end if;
  if change_total<>delta then$new$)=0 then
 if strpos(body,$old$if change_total<>delta then$old$)=0 then raise exception 'Unexpected post definition'; end if;
 body:=replace(body,$old$if change_total<>delta then$old$,$new$if kind='wallet_reconcile' and delta<0 and arhittek_finance.company_cash_of(balances)<0
    and (select count(*) from arhittek_finance.wallets)=1 then
    raise sqlstate '23514' using message='Сверка не может расходовать деньги объектов';
  end if;
  if change_total<>delta then$new$); end if;
 execute body; end $patch$;

do $patch$ declare body text; begin
 select pg_get_functiondef(oid) into strict body from pg_proc where pronamespace='arhittek_finance'::regnamespace and proname='wallet_capture';
 if strpos(body,$new$and arhittek_finance.wallet_balance(w)+new.cash_delta<0
  and not (arhittek_finance.pooled_company_debit(new.kind,new.changes,new.balances_after,w)
    and arhittek_finance.wallet_balance(w)+new.cash_delta=(select coalesce(sum(value::numeric),0) from jsonb_each_text(new.balances_after)))$new$)=0 then
 if strpos(body,$old$and arhittek_finance.wallet_balance(w)+new.cash_delta<0$old$)=0 then raise exception 'Unexpected wallet_capture definition'; end if;
 body:=replace(body,$old$and arhittek_finance.wallet_balance(w)+new.cash_delta<0$old$,$new$and arhittek_finance.wallet_balance(w)+new.cash_delta<0
  and not (arhittek_finance.pooled_company_debit(new.kind,new.changes,new.balances_after,w)
    and arhittek_finance.wallet_balance(w)+new.cash_delta=(select coalesce(sum(value::numeric),0) from jsonb_each_text(new.balances_after)))$new$); end if;
 execute body; end $patch$;

do $patch$ declare body text; begin
 select pg_get_functiondef(oid) into strict body from pg_proc where pronamespace='arhittek_finance'::regnamespace and proname='workspace_command_before_zero_start';
 if strpos(body,$new$if a<0 and not (cmd='wallet_reconcile' and arhittek_finance.pooled_company_debit(cmd,'{}',arhittek_finance.add(arhittek_finance.balances(),'reserve',a-arhittek_finance.wallet_balance(w)),w)) then raise sqlstate '22023' using message='Введите остаток не меньше нуля'$new$)=0 then
 if strpos(body,$old$if a<0 then raise sqlstate '22023' using message='Введите остаток не меньше нуля'$old$)=0 then raise exception 'Unexpected workspace_command_before_zero_start definition'; end if;
 body:=replace(body,$old$if a<0 then raise sqlstate '22023' using message='Введите остаток не меньше нуля'$old$,$new$if a<0 and not (cmd='wallet_reconcile' and arhittek_finance.pooled_company_debit(cmd,'{}',arhittek_finance.add(arhittek_finance.balances(),'reserve',a-arhittek_finance.wallet_balance(w)),w)) then raise sqlstate '22023' using message='Введите остаток не меньше нуля'$new$); end if;
 if strpos(body,$new$if a<0 and arhittek_finance.wallet_balance(w)+a<0 and not (cmd='wallet_reconcile' and arhittek_finance.pooled_company_debit(cmd,'{}',arhittek_finance.add(arhittek_finance.balances(),'reserve',a),w)) then$new$)=0 then
 if strpos(body,$old$if a<0 and arhittek_finance.wallet_balance(w)+a<0 then$old$)=0 then raise exception 'Unexpected workspace_command_before_zero_start definition'; end if;
 body:=replace(body,$old$if a<0 and arhittek_finance.wallet_balance(w)+a<0 then$old$,$new$if a<0 and arhittek_finance.wallet_balance(w)+a<0 and not (cmd='wallet_reconcile' and arhittek_finance.pooled_company_debit(cmd,'{}',arhittek_finance.add(arhittek_finance.balances(),'reserve',a),w)) then$new$); end if;
 execute body; end $patch$;

do $patch$ declare body text; begin
 select pg_get_functiondef(oid) into strict body from pg_proc where pronamespace='arhittek_finance'::regnamespace and proname='workspace_before_payroll_balance_timing';
 if strpos(body,$new$'company_cash',arhittek_finance.company_cash_of(result->'balances')$new$)=0 then
 if strpos(body,$old$'company_cash',(result->>'cash')::numeric-object_total$old$)=0 then raise exception 'Unexpected workspace_before_payroll_balance_timing definition'; end if;
 body:=replace(body,$old$'company_cash',(result->>'cash')::numeric-object_total$old$,$new$'company_cash',arhittek_finance.company_cash_of(result->'balances')$new$); end if;
 execute body; end $patch$;

-- Regression checks for a pooled company wallet. No journal writes.
do $checks$
declare site_key text; example jsonb;
begin
 if (select count(*) from arhittek_finance.wallets)=1 and exists(select from arhittek_finance.wallets where active and is_default and kind='unallocated') then
   select key into site_key from jsonb_each_text(arhittek_finance.balances()) where arhittek_finance.funding_object(key) is not null limit 1;
   if site_key is not null then
     example:=jsonb_build_object('reserve',0,site_key,-123.45);
     if arhittek_finance.company_cash_of(example)<>0
       or not arhittek_finance.pooled_company_debit('payment','{"reserve":-1000}',example,null)
       or not arhittek_finance.pooled_company_debit('wallet_reconcile','{"reserve":-1000}',example,null)
       or arhittek_finance.pooled_company_debit('payment',jsonb_build_object(site_key,-1),example,null)
       or arhittek_finance.pooled_company_debit('payment','{"reserve":-1000.01}',jsonb_build_object('reserve',-0.01,site_key,1000),null)
     then raise exception 'Company / construction cash regression';end if;
   end if;
 end if;
end $checks$;