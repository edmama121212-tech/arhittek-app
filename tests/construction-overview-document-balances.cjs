'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/features/overview/construction-summary.js', 'utf8');
const start = source.indexOf('function renderConstrSummary(){');
const end = source.indexOf('\nfunction renderOverview(){', start);
assert.ok(start >= 0 && end > start, 'construction overview function exists');
const renderSource = source.slice(start, end);

function render(records) {
  const el = {innerHTML:''};
  const scope = {
    document:{getElementById:id=>id==='constrSummaryBlock'?el:null},
    getConstrProjects:()=>records.map(({project})=>project),
    getConstructionFinancials:p=>{
      const f=records.find(({project})=>project.id===p.id).financials;
      return {...f,budgetRemaining:Math.max(0,f.balance)};
    },
    getProjectFee:()=>{throw new Error('Construction summary must not use employee commission');},
    sumConstructionMoney:(rows,amount)=>rows.reduce((kopeks,row)=>kopeks+Math.round(amount(row)*100),0)/100,
    fmtMoney:amount=>Number(amount).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽',
    findStatus:()=>({name:'В процессе'}),
    isFrozen:()=>false,
    escapeHtml:v=>String(v),
  };
  vm.createContext(scope);
  vm.runInContext(renderSource,scope);
  scope.renderConstrSummary();
  return el.innerHTML;
}

function cells(html, section) {
  const body = html.split('<'+section+'>')[1]?.split('</'+section+'>')[0];
  assert.ok(body, section+' must be rendered');
  return [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(row=>
    [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(cell=>
      cell[1].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
    )
  );
}

const noCash = {
  budgetReceived:0, companyMarkupRecordedPaid:0, balance:0, budgetSpent:0, invoiceTotal:1234.56,
};
const none = {...noCash,invoiceTotal:0};
const html = render([
  {project:{id:'a',name:'Тестовый объект A'},financials:noCash},
  {project:{id:'b',name:'Тестовый объект Б'},financials:none}
]);
assert.match(html, /<th scope="col">Объект<\/th><th scope="col">Остаток бюджета<\/th><th scope="col">Полученный гонорар<\/th>/);
assert.doesNotMatch(html, /Деньги по журналу|Не оплачено|Поступления|Потрачено|Накладные|Работы|В процессе/);
assert.deepEqual(cells(html,'tbody'),[
  ['Тестовый объект A','0 ₽','0 ₽'],
  ['Тестовый объект Б','0 ₽','0 ₽']
]);
assert.deepEqual(cells(html,'tfoot'),[[
  'Итого','0 ₽','0 ₽'
]]);

const paid = render([{project:{id:'c',name:'Расчётный объект'},financials:{
  budgetReceived:12000.25, companyMarkupRecordedPaid:625.55, balance:7000.15, budgetSpent:5000.10, invoiceTotal:3700.25, workTotal:1850.75,
}}]);
assert.deepEqual(cells(paid,'tbody'),[[
  'Расчётный объект','7 000,15 ₽','625,55 ₽'
]]);
assert.deepEqual(cells(paid,'tfoot'),[[
  'Итого','7 000,15 ₽','625,55 ₽'
]]);
const mixed=render([
  {project:{id:'low',name:'Объект А'},financials:{...none,budgetReceived:18,balance:-0.08}},
  {project:{id:'positive',name:'Объект Б'},financials:{...none,budgetReceived:12.34,balance:12.34,companyMarkupRecordedPaid:5}}
]);
assert.deepEqual(cells(mixed,'tbody'),[['Объект А','0 ₽','0 ₽'],['Объект Б','12,34 ₽','5 ₽']]);
assert.deepEqual(cells(mixed,'tfoot'),[['Итого','12,34 ₽','5 ₽']]);
assert.match(render([]),/Нет строительных объектов/);
console.log('Construction overview: recorded fees and object budget balances OK');
