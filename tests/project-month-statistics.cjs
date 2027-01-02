const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('src/features/finance/finance-workspace.js', 'utf8');
const start = source.indexOf('const projectDirections=');
const end = source.indexOf('function financeArchive(', start);
assert.ok(start >= 0 && end > start);

const statuses = [
  {id:'lead',name:'Запись'}, {id:'active',name:'В процессе'},
  {id:'done',name:'Завершён'}, {id:'frozen',name:'Заморожен'}
];
const categories = [
  {id:'arch',name:'Архитектурное решение'}, {id:'interior',name:'Дизайн интерьера'},
  {id:'build',name:'Строительство'}, {id:'furniture',name:'Дизайн мебели'}
];
const projects = [
  {id:'arch',name:'Дом',category_id:'arch',status_id:'done',created_at:'2026-10-01T10:00:00Z',completed_at:'2026-11-15T10:00:00Z'},
  {id:'interior',name:'Квартира',category_id:'interior',status_id:'active',created_at:'2026-10-05T10:00:00Z'},
  {id:'build',name:'Ремонт',category_id:'build',status_id:'done',created_at:'2026-11-01T10:00:00Z',completed_at:'2026-12-22T10:00:00Z'},
  {id:'furniture',name:'Шкаф',category_id:'furniture',status_id:'active',created_at:'2026-12-01T10:00:00Z'},
  {id:'future',name:'Будущий',category_id:'arch',status_id:'active',created_at:'2027-01-03T10:00:00Z'},
  {id:'legacy',name:'Старый',category_id:'arch',status_id:'done',created_at:'2026-09-01T10:00:00Z',completed_at:'2026-11-04T10:00:00Z'},
  {id:'lead',name:'Заявка',category_id:'interior',status_id:'lead',created_at:'2026-10-01T10:00:00Z'},
  {id:'deleted',name:'Архив',category_id:'furniture',status_id:'active',created_at:'2026-10-01T10:00:00Z',deleted_at:'2026-12-15T10:00:00Z'}
];
const change = (entity_id, created_at, old, current) => ({
  entity_id, created_at, changes:{status_id:{old,new:current}}
});
const state = {statuses,categories,financialStatusHistory:[
  change('arch','2026-11-15T10:00:00Z','active','done'),
  change('interior','2026-11-20T10:00:00Z','active','frozen'),
  change('interior','2026-12-10T10:00:00Z','frozen','active'),
  change('build','2026-12-22T10:00:00Z','active','done')
]};
const context = {state, getFinancialProjects:()=>projects,
  isConstructionCategory:id=>id==='build',
  ARHITTEKCash:{day:date=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(date),cashEvents:()=>[]},
  ARHITTEKBudget:{completionDate:(_state,project)=>project.completed_at||null},
  fmtDate:date=>date,
  esc:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),
  Date,Intl,Map,Set,String,Number,Array
};
vm.createContext(context);
vm.runInContext(source.slice(start,end),context);
const stats = day => JSON.parse(JSON.stringify(vm.runInContext(`projectMonthStatistics('${day}')`,context)));
const names = (report,kind,group) => report[kind].find(entry=>entry.name===group).projects.map(project=>project.name);

const november=stats('2026-11-30');
assert.equal(november.completedCount,2);
assert.deepEqual(names(november,'completed','Архитектура'),['Дом','Старый']);
assert.equal(november.workingCount,2);
assert.deepEqual(names(november,'working','Строительство'),['Ремонт']);
assert.deepEqual(names(november,'working','Другие'),['Архив']);
assert.deepEqual(names(november,'working','Дизайн интерьера'),[]);

const december=stats('2026-12-31');
assert.equal(december.completedCount,1);
assert.deepEqual(names(december,'completed','Строительство'),['Ремонт']);
assert.equal(december.workingCount,2);
assert.deepEqual(names(december,'working','Дизайн интерьера'),['Квартира']);
assert.deepEqual(names(december,'working','Другие'),['Шкаф']);

const october=stats('2026-10-31');
assert.equal(october.completedCount,0);
assert.equal(october.workingCount,4);
assert.deepEqual(names(october,'working','Архитектура'),['Дом','Старый']);
assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("pastMonths({as_of:'2027-01-01',construction_history:{}})",context))),
  ['2026-12','2026-11','2026-10','2026-09']);

assert.equal(stats('2027-01-01').workingCount,2);
console.log('Project month statistics: OK');
