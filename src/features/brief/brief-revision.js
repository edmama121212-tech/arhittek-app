
// Shared by the employee and client editors.
const BriefRevision=(()=>{
 const services={ar:'Архитектурное проектирование (АР)',di:'Дизайн интерьера (ДИ)',furniture:'Дизайн мебели',repair:'Ремонт под ключ',ld:'Ландшафтный дизайн'};
 const exclusive={ar_garage:'Не нужен',ar_windows:'На усмотрение архитектора',di_materials:'Без предпочтений',di_av:'Не нужно',di_floor:'На усмотрение дизайнера',ld_survey:'Документов пока нет',ld_existing:'Ничего',ld_zones:'На усмотрение дизайнера',ld_plants:'На усмотрение дизайнера',ld_lighting_zones:'На усмотрение дизайнера',ld_water:'Пока не знаю',ld_structures:'Не нужны',ld_visual:'На усмотрение дизайнера'};
 const groups=[['Пристроенный','Отдельно стоящий'],['На 1 машину','На 2 машины','На 3+ машины']];
 function choose(key,list,value){
   if(exclusive[key]===value)return [value];
   const group=key==='ar_garage'&&groups.find(g=>g.includes(value));
   return [...list.filter(v=>v!==value && v!==exclusive[key] && !(group&&group.includes(v))),value];
 }
 function active(draft){
   const out=structuredClone(draft);
   if(!Array.isArray(out.service_type))return out;
   for(const key of Object.keys(out)){
     const prefix=key.split('_')[0],service=services[prefix];
     if(service&&(!out.service_type.includes(service)||(prefix==='ld'&&!LandscapeBrief.visible(key.replace(/_files$/,''),out))))delete out[key];
   }
   if(!out.service_type.includes(services.ld))delete out._ld_tariffs;
   return out;
 }
 function same(a,b){
   if(a===b)return true;
   if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
   return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
 }
 function merge(base,draft,latest){
   const result={...latest},conflicts=[];
   for(const key of new Set([...Object.keys(base),...Object.keys(draft)])){
     if(same(draft[key],base[key]))continue;
     if(!same(latest[key],base[key])&&!same(latest[key],draft[key]))conflicts.push(key);
     if(Object.hasOwn(draft,key))result[key]=draft[key];else delete result[key];
   }
   const visible=active(result);
   for(const key of Object.keys(result)){
     if(!Object.hasOwn(visible,key)&&(!same(latest[key],base[key])||!same(result[key],base[key])))conflicts.push(key);
   }
   return {answers:visible,conflicts};
 }
 // Save with optimistic concurrency. If a reply was lost, verify what's already stored.
 async function save(form,draft,write,read){
   let revision=form.revision??0,next=draft;
   for(let attempt=0;attempt<2;attempt++){
     const {data,error}=await write(next,revision);
     if(error)throw error;
     const row=Array.isArray(data)?data[0]:data;
     if(row?.id===form.id&&row.revision>revision&&same(row.answers,next))return row;
     const check=await read();
     if(check.error)throw check.error;
     const latest=Array.isArray(check.data)?check.data[0]:check.data;
     if(!latest||latest.id!==form.id)throw Object.assign(new Error(),{removed:true});
     const merged=merge(form.answers||{},draft,latest.answers||{});
     if(merged.conflicts.length)throw Object.assign(new Error(),{field:merged.conflicts[0]});
     if(!(latest.revision>revision))break;
     if(same(merged.answers,latest.answers))return latest;
     next=merged.answers;revision=latest.revision;
   }
   throw new Error('brief update unconfirmed');
 }
 return {choose,active,merge,same,save};
})();
