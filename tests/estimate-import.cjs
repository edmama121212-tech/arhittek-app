const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const {parse} = require('../src/features/construction/estimate-import.js');

const simple = ['Этап', 'Материалы', 'Работы'];
const summary = ['№', 'Этап', 'Материалы, ₽', 'Работы, ₽', 'Итого, ₽'];
function excel(sheets) {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(wb, {type:'array', bookType:'xlsx'});
}
const read = rows => parse(XLSX, excel({Лист:rows}));

test('Summary uses leaf stages only, checks subtotals and keeps keywords within their own stage', () => {
  const buf = excel({
    'Материалы и работы': [
      ['1.1   Монтаж'], [1,'Профиль',,,,,,1,'Сборка'], [2,'Профиль'],
      ['1.2 Отделка'], [3,'Краска'], ['ИТОГО ПО РАЗДЕЛУ:'], [4,'Посторонняя позиция']
    ],
    'СВОДНАЯ СМЕТА': [
      ['Предварительные итоги'], [1, 'Работы', 3000], [], summary,
      [1,'Перегородки', 100.12, 45, 145.12], [],
      ['1.1','Монтаж',{t:'n',f:'90/2',v:45},45,90],
      ['1.2','Отделка',55.120000000000005,0,55.12],
      [2,'Свет',0,0,0], ['2.1','Установка',0,0,0],
      ['ИТОГО МАТЕРИАЛЫ И РАБОТЫ',null,100.12,45,145.12], ['Услуги компании',null,null,null,500]
    ]
  });
  assert.deepEqual(parse(XLSX,buf), [
    {id:'1.1',name:'Монтаж',group:'Перегородки',materials:45,works:45,keywords:['Профиль','Сборка']},
    {id:'1.2',name:'Отделка',group:'Перегородки',materials:55.12,works:0,keywords:['Краска']},
    {id:'2.1',name:'Установка',group:'Свет',materials:0,works:0,keywords:[]}
  ]);
});

test('Simple table handles an offset, reordered columns, rouble text and a blank category', () => {
  const stages = read([[], [null,'ЭТАП','Работы (руб.)','Материалы'],
    [null,'Пол','1 200,70 ₽',null], [], [null,'Свет',0,'250,03'], [null,'Итого',1200.7,250.03]]);
  assert.deepEqual(stages, [
    {id:'1', name:'Пол', group:'Пол', materials:0,works:1200.7,keywords:[]},
    {id:'2', name:'Свет', group:'Свет', materials:250.03,works:0,keywords:[]}
  ]);
});

test('Reject invalid input, blank budgets, orphan numbers, duplicates and unreconciled amounts', () => {
  assert.throws(() => parse(null, new ArrayBuffer(16)), /Модуль Excel/);
  assert.throws(() => parse(XLSX, new ArrayBuffer(0)), /файл Excel/);
  assert.throws(() => read([['Этап','Сумма'],['Ремонт',10]]), /столбцы/);
  assert.throws(() => read([simple]), /нет этапов/);
  assert.throws(() => read([simple,['Пол']]), /Нет суммы/);
  assert.throws(() => read([simple,['Пол',{t:'n',f:'10-1'},7]]), /Пересчитайте формулы/);
  for (const input of ['4 00', 'нет', -1, 0.001, true, {t:'e',v:7}]) {
    assert.throws(() => read([simple,['Пол',input,50]]), /Строка 2/);
  }
  assert.throws(() => read([summary,['2.1','Пол',0,50]]), /не найден/);
  assert.throws(() => read([summary,[1,'Пол',0,50],[1,'Свет',10,0]]), /повторов/);
  assert.throws(() => read([summary,[1,'Пол',3,50],['1.1','Плитка',3,40]]), /Итог не совпадает/);
  assert.throws(() => read([simple,['Свет',10,0],['Итого',11,0]]), /Итог не совпадает/);
});
