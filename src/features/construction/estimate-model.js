// Amounts in an imported row are rubles. All comparison and distribution uses integer kopeks.
;(function(root){
  'use strict';
  const cents = n => Math.round(Number(n)*100);
  const sum = (list,fn) => list.reduce((s,x)=>s+fn(x),0);
  const isReserve = row => row.id==='reserve'||[row.name,row.group].every(v=>String(v||'').trim().toLowerCase()==='непредвиденные расходы');
  const metrics = () => ({plan:0,actual:0,paid:0,materials:0,works:0,mPlan:0,wPlan:0,reservePlan:0});
  function add(t,b){
    for(const k of Object.keys(metrics())) t[k]+=b[k];
  }
  function calculate(doc,sources,tasks=[]){
    const stages=new Map(),groups=new Map(),pending=[],total=metrics(),byTask=new Map(tasks.map(t=>[t.id,t]));
    for(const row of doc.rows){
      const m=cents(row.materials),w=cents(row.works);
      const pooled=isReserve(row);
      const stage={...metrics(),row,lines:[],isReserve:pooled,plan:m+w,mPlan:pooled?0:m,wPlan:pooled?0:w,reservePlan:pooled?m+w:0};
      stages.set(row.id,stage);
      if(!groups.has(row.group))groups.set(row.group,{...metrics(),name:row.group,stages:[]});
      groups.get(row.group).stages.push(stage);
    }
    for(const source of sources){
      const links=doc.allocations[source.key]||[];
      const amount=sum(links,l=>l.amount);
      const valid=amount<=source.amount&&links.every(l=>stages.has(l.id)&&l.amount>0&&Number.isSafeInteger(l.amount)&&['works','materials'].includes(l.kind));
      // A smaller corrected invoice must not keep an overallocated amount in any stage.
      let used=0,paid=0;
      if(valid)for(const l of links){
        const s=stages.get(l.id);
        used+=l.amount;
        // Cumulative pro-rata rounding keeps the last kopek on a single line.
        const upto=Number((BigInt(source.paid)*BigInt(used)+BigInt(Math.floor(source.amount/2)))/BigInt(source.amount));
        const share=upto-paid;
        s.lines.push({source,amount:l.amount,kind:l.kind,paid:share});
        s[l.kind]+=l.amount;s.actual+=l.amount;s.paid+=share;paid=upto;
      }
      if(used!==source.amount)pending.push({source,amount:source.amount-used,paid:source.paid-paid,kind:source.kind,invalid:!valid});
    }
    let over=0,saved=0;
    for(const g of groups.values()){
      for(const stage of g.stages)add(g,stage);
      add(total,g);
      const status=Object.hasOwn(doc.progress,g.name)?doc.progress[g.name]:{};
      const ids=status.taskIds||[],linked=ids.map(id=>byTask.get(id)).filter(Boolean);
      g.isReserve=g.stages.every(s=>s.isReserve);
      g.missing=linked.length!==ids.length;
      g.tasks=linked;g.closed=!!status.closed;
      g.pct=g.closed?100:ids.length?(g.missing?null:Math.round(sum(linked,t=>t.pct)/ids.length)):status.pct??null;
      g.risk=!g.isReserve&&!g.closed&&g.pct!==null&&g.pct<100&&g.actual>0&&g.actual<=g.plan&&
        g.actual/g.plan*100>=g.pct+20;
      g.subOver=g.stages.some(s=>s.actual>s.plan||(!s.isReserve&&(s.works>s.wPlan||s.materials>s.mPlan)));
      g.near=!g.closed&&g.plan>0&&g.actual>=g.plan*.9;
      over+=Math.max(0,g.actual-g.plan);
      if(g.closed)saved+=Math.max(0,g.plan-g.actual);
    }
    const unassigned=sum(pending,l=>l.amount),unpaid=sum(sources,s=>s.amount-s.paid);
    if(total.actual+unassigned!==sum(sources,s=>s.amount))throw new Error('Проверьте суммы документов');
    return {groups:[...groups.values()],stages,pending,total,unassigned,unpaid,over,saved};
  }
  // A hint must never silently select a stage. Ambiguous matches are left blank.
  const words=s=>new Set((String(s).toLowerCase().replace(/ё/g,'е').match(/[а-яa-z]{4,}/g)||[]).map(w=>w.slice(0,6)));
  function suggest(rows,text){
    const q=words(text);
    if(!q.size)return null;
    const matches=rows.map(r=>{
      const terms=words([r.name,...(r.keywords||[])].join(' '));
      return {row:r,score:[...q].filter(x=>terms.has(x)).length};
    }).sort((a,b)=>b.score-a.score);
    return matches[0]?.score&&matches[0].score>(matches[1]?.score||0)?matches[0].row:null;
  }
  const api={calculate,suggest,cents,isReserve};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.ARHITTEKEstimateModel=api;
})(typeof window==='undefined'?null:window);
