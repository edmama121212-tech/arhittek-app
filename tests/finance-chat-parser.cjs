const assert=require('node:assert/strict');
const {interpret}=require('../src/features/finance/finance-chat-parser');
const facts={
  today:'2026-12-01',
  projects:[
    {id:'emi',name:'Проект №41852 Лира'},
    {id:'denis',name:'Проект №96327 Сокол Пристройка'},
    {id:'site',name:'Орион квартира 47 ремонт',construction:true},
    {id:'zareta',name:'Проект №69517 Орион'},
  ],
  employees:[{id:'rizvan',name:'Тимур'},{id:'petimat',name:'Самира'}]
};
const check=(phrase,expected)=>{
  const found=interpret(phrase,facts);
  for(const [key,value] of Object.entries(expected))assert.deepEqual(found[key],value,phrase+' / '+key);
};
check('Получил десять тысяч рублей за субаренду',{kind:'company_income',amount:10000,incomeCategory:'rent',purpose:'Субаренда'});
check('Заплатил двадцать тысяч за газ',{kind:'company_expense',amount:20000,purpose:'Газ'});
check('Выплатил Тимуру гонорар за проект 41852 23 460',{kind:'project_fee',amount:23460,project:'emi',employee:'rizvan'});
check('Выплатил гонорар Тимуру 30 ноября 23 460 за проект Лира',{kind:'project_fee',amount:23460,project:'emi',employee:'rizvan',date:'2026-11-30'});
check('Вчера получил от клиента тридцать семь тысяч аванс за проект 963 27',{kind:'project_receipt',amount:37000,project:'denis',date:'2026-11-30'});
check('Получил остаток за проект 41852 52 000',{kind:'project_receipt',paymentKind:'final_payment',amount:52000,project:'emi'});
check('Получил от клиента 12 500 рублей',{kind:'project_receipt',amount:12500,project:''});
check('Потратил 20000 на материалы по объекту Орион квартира 47 ремонт',{kind:'site_expense',amount:20000,project:'site'});
check('Получил гонорар со стройки 5 000 по объекту Орион квартира 47 ремонт',{kind:'site_fee',amount:5000,project:'site'});
check('Получил отдельно гонорар 5 000 по объекту Орион квартира 47 ремонт',{kind:'site_fee',feeSource:'direct'});
check('Получил гонорар из бюджета объекта Орион квартира 47 ремонт 5 000',{kind:'site_fee',feeSource:'budget'});
check('Оплатил 2290,30 ₽ за интернет',{kind:'company_expense',amount:2290.3,purpose:'Интернет'});
check('Заплатил 5 000 и 6 000 рублей за материалы',{kind:'company_expense',amount:'',ambiguousAmount:true});
check('Выплатил Семира гонорар за проект 96327 12 тысяч',{kind:'project_fee',amount:12000,project:'denis',employee:''});
check('Потратил 2000 на проект Орион',{kind:'project_expense',amount:2000,project:'',projectOptions:['site','zareta']});
check('Не заплатил 5000 за свет',{kind:''});
check('Выплачу завтра десять тысяч Тимуру',{kind:''});
check('Получил 1000 и потратил 500',{kind:''});
console.log('Finance chat parses receipts, dates, payroll, site budgets and unresolved proposals');
