-- Preserve the default account and all existing ledger references.
update arhittek_finance.wallets
set name = 'Основной счёт'
where is_default is true
  and name is distinct from 'Основной счёт';
