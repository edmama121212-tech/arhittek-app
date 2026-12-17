'use strict';
// Exercise the shipped functions with fixed dates, independent of host timezone.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.resolve(__dirname,'../src/features/construction/schedule/dates.js'),'utf8');
const env=vm.createContext({isClosed:t=>t.projectId==='archived'});
vm.runInContext(source+'\nTODAY=dayOf("2026-12-17");this.schedule={propose,iso,dayOf,monday,monthFirst,linked,statusOf,covers,TODAY}',env);
const {propose,iso,dayOf,monday,monthFirst,linked,statusOf,covers,TODAY}=env.schedule;
const row=(id,offset,days,prev=null,projectId='a',crew='Сантехники')=>({
 id,projectId,start:TODAY+offset,end:TODAY+offset+days-1,crew,prev,title:'Этап '+id,pct:0
});
const list=[row(1,0,2),row(2,2,1,1),row(3,3,2,2),row(4,4,1,null,'b',' САНТЕХНИКИ '),
 row(5,3,2,null,'archived'),row(6,0,1,null,'a','Электрики'),row(7,12,1,2)];
const before=JSON.stringify(list);
const change=(id,diff)=>propose(list,{...list.find(t=>t.id===id),...diff});
const longer=change(1,{end:TODAY+2});
assert.equal(longer.shifted.length,2);
assert.equal(iso(longer.next[1].start),'2026-12-20');
assert.equal(iso(longer.next[2].end),'2026-12-22');
assert.equal(longer.next[6].start,list[6].start);
assert.equal(longer.next[5].start,list[5].start);
assert.equal(longer.clashes.length,1);
assert.equal(longer.clashes[0].b.projectId,'b');
assert.equal(JSON.stringify(list),before);
assert.ok(change(1,{prev:3}).error);
assert.ok(change(7,{prev:4}).error);
assert.ok(change(2,{start:TODAY}).error);
assert.ok(change(2,{start:TODAY}).after===TODAY+2);
assert.ok(change(1,{end:TODAY-1}).error);
assert.ok(change(1,{start:NaN}).error);
assert.ok(change(1,{pct:101}).error);
assert.ok(change(1,{end:dayOf('2200-12-31')}).error);
assert.ok(propose([list[0],{...list[1],pct:100}],{...list[0],end:TODAY+5}).error);
assert.equal(change(1,{end:TODAY}).shifted.length,0);
assert.equal(iso(monday(dayOf('2027-01-03'))),'2026-12-28');
assert.equal(iso(monthFirst(TODAY,1)),'2027-01-01');
assert.equal(iso(monthFirst(dayOf('2028-02-20'),1)-1),'2028-02-29');
assert.equal(statusOf(row(1,-1,1)),'late');
assert.equal(statusOf({...row(1,-1,1),pct:100}),'done');
assert.equal(statusOf({...row(1,-1,2),pct:20}),'active');
assert.equal(statusOf(row(1,0,1)),'plan');
assert.equal(covers(list[0],TODAY+1),true);
assert.equal(covers(list[0],TODAY+2),false);
assert.ok(linked(list,1).has(7));
console.log('Schedule dates, project boundaries, collisions, dependencies and calendar boundaries passed.');
