'use strict';
const DAY=86400000;
function iso(day){return new Date(day*DAY).toISOString().slice(0,10)}
function dayOf(s){return s?Date.parse(s+'T00:00:00Z')/DAY:NaN}
function dateOf(d){return new Date(d*DAY)}
let TODAY=Math.floor(Date.now()/DAY);
const crewKey=name=>name.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ').replace(/ё/g,'е');
const statusOf=t=>t.pct===100?'done':t.end<TODAY?'late':t.pct>0?'active':'plan';
const covers=(t,a,b=a)=>t.start<=b&&t.end>=a;
const byStart=(a,b)=>a.start-b.start||a.time.localeCompare(b.time)||a.id-b.id;
// Phase order and upload order must not decide which work is shown first.
const doneLast=(a,b)=>Number(a.pct===100)-Number(b.pct===100);
const byPriority=(a,b)=>doneLast(a,b)||a.start-b.start||a.time.localeCompare(b.time)||
 a.end-b.end||(a.localId??a.id)-(b.localId??b.id);
const monday=d=>d-(dateOf(d).getUTCDay()+6)%7;
function monthFirst(d,offset=0){const date=dateOf(d);return Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+offset,1)/DAY}
function linked(rows,id){
 const ids=new Set([id]);for(const found of ids)for(const r of rows)if(r.prev===found)ids.add(r.id);
 return ids;
}
// Only dependent tasks that no longer fit are shifted. Completed dates stay fixed.
function propose(rows,edit){
 if(!Number.isInteger(edit.start)||!Number.isInteger(edit.end)||edit.start>edit.end||edit.start<dayOf('1900-01-01')||edit.end>dayOf('2200-12-31'))return {error:'Проверьте даты. Окончание должно быть не раньше начала.'};
 if(!Number.isInteger(edit.pct)||edit.pct<0||edit.pct>100)return {error:'Укажите готовность от 0 до 100%.'};
 const found=rows.find(r=>r.id===edit.id);
 const next=rows.map(t=>t.id===edit.id?{...edit}:{...t});
 if(!found)next.push({...edit});
 const moving=[next.find(t=>t.id===edit.id)],shifted=[],clashes=[];
 const pred=next.find(t=>t.id===edit.prev);
 if(edit.prev!=null&&(!pred||pred.projectId!==edit.projectId||linked(rows,edit.id).has(edit.prev)))return {error:'Проверьте связь между работами.'};
 if(pred&&edit.start<=pred.end)return {error:'Выберите начало после завершения работы «'+pred.title+'».',after:pred.end+1};
 for(const t of moving){
  for(const s of next.filter(v=>v.prev===t.id)){
   const n=t.end+1-s.start;
   if(n<1)continue;
   if(s.pct===100)return {error:'Следующая работа «'+s.title+'» уже выполнена. Проверьте даты или измените связь.'};
   if(s.end+n>dayOf('2200-12-31'))return {error:'Перенос выходит за допустимые даты.'};
   const before={...s};s.start+=n;s.end+=n;shifted.push({before,after:s});moving.push(s);
  }
 }
 const pairs=new Set();
 for(const t of moving){
  for(const r of next){
   if(t.id===r.id||t.pct===100||r.pct===100||!t.crew.trim()||crewKey(t.crew)!==crewKey(r.crew)||isClosed(r)||!covers(r,t.start,t.end))continue;
   const key=[r.id,t.id].sort().join('/');
   if(!pairs.has(key)){clashes.push({a:t,b:r,start:Math.max(t.start,r.start),end:Math.min(t.end,r.end)});pairs.add(key)}
  }
 }
 return {next,shifted,clashes};
}
