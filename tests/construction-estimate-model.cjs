'use strict';
const assert=require('node:assert/strict');
const {calculate,suggest}=require('../src/features/construction/estimate-model.js');
const rows=[
  {id:'1.1',name:'Кладка',group:'Перегородки',materials:100,works:40,keywords:['Газоблок 200 мм']},
  {id:'1.2',name:'Усиление',group:'Перегородки',materials:40,works:0},
  {id:'2.1',name:'Плинтус',group:'Отделка',materials:0,works:0}
];
const sources=[{key:'a',amount:16101,paid:9501},{key:'b',amount:4110,paid:4110}];
const link=(id,amount,kind='materials')=>({id,amount,kind});
const check=(allocations={},progress={},tasks=[])=>calculate({rows,allocations,progress},sources,tasks);
const first=check();
assert.deepEqual([first.total.plan,first.unassigned,first.unpaid,first.over,first.saved],[18000,20211,6600,0,0]);
const split={a:[link('1.1',11001),link('1.2',5100)],b:[link('2.1',4110,'works')]};
const allocated=check(split,{'Перегородки':{closed:false,taskIds:[1,2]}},[{id:1,pct:50},{id:2,pct:30}]);
assert.deepEqual([allocated.total.paid,allocated.unassigned,allocated.total.actual,allocated.total.works],[13611,0,20211,4110]);
assert.deepEqual([allocated.over,allocated.saved,allocated.groups[0].subOver,allocated.groups[0].pct,allocated.groups[0].risk],[4110,0,true,40,true]);
const closed=check(split,{'Перегородки':{closed:true,taskIds:[]}});
assert.equal(closed.saved,1899);
assert.equal(closed.groups[0].pct,100);
assert.equal(closed.over,4110);
assert.equal(check({a:[link('1.1',16102)]}).unassigned,20211);
assert.equal(check({b:[link('wrong',4110)]}).unassigned,20211);
assert.equal(check({b:[link('2.1',4000)]}).unassigned,16211);
assert.equal(check({gone:[link('2.1',4000)]}).total.actual,0);
assert.equal(suggest(rows,'Газоблок 100 шт').id,'1.1');
assert.equal(suggest(rows,'накладная'),null);
assert.equal(suggest(rows,'Усиление кладка'),null);
console.log('Estimate model passed.');

const reserve={id:'reserve',name:'Непредвиденные расходы',group:'Непредвиденные расходы',materials:100,works:0,keywords:[]};
const doc={rows:[...rows,reserve],allocations:{a:[link('reserve',4000,'works')],b:[link('reserve',4110,'materials')]},progress:{}};
const pooled=calculate(doc,[{key:'a',amount:4000,paid:2000},{key:'b',amount:4110,paid:4110}]);
const g=pooled.groups.find(g=>g.isReserve);
assert.deepEqual([pooled.total.plan,pooled.total.mPlan,pooled.total.wPlan,pooled.total.reservePlan,g.plan,g.actual,g.paid,g.subOver,g.near,pooled.over],
 [28000,14000,4000,10000,10000,8110,6110,false,false,0]);
const excess=calculate({...doc,allocations:{a:[link('reserve',11000,'works')]}},[{key:'a',amount:11000,paid:10000}]);
assert.equal(excess.over,1000);
assert.equal(excess.groups.find(g=>g.isReserve).subOver,true);
console.log('Pooled contingency model passed.');
