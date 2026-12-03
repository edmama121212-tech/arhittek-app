-- The journal routes unassigned movements to this unique, permanent wallet.
update arhittek_finance.wallets
set name = 'Основной счёт'
where is_default is true
  and name is distinct from 'Основной счёт';
