/* Shared landscape brief schema; tariff snapshots are stored in answers JSON. */
window.LandscapeBrief = (() => {
 const service = 'Ландшафтный дизайн';
 const defaults = [];
 const fields = [{"id": "ld_area", "label": "Площадь участка, м²", "type": "number", "group": "site", "placeholder": "Например: 600"}, {"id": "ld_project_area", "label": "Площадь проектирования, м² (если не весь участок)", "type": "number", "group": "site", "placeholder": "Можно оставить пустым"}, {"id": "ld_cadastre", "label": "Кадастровый номер (если есть)", "type": "text", "group": "site", "placeholder": "Необязательно"}, {"id": "ld_survey", "label": "Какие документы уже есть?", "type": "chips", "group": "site", "options": ["Топографическая съёмка", "План участка / обмеры", "Геология", "Планы существующих сетей", "Документов пока нет"], "multi": true}, {"id": "ld_relief", "label": "Какой рельеф участка?", "type": "chips", "group": "site", "options": ["Ровный", "Небольшой уклон", "Сильный уклон", "Не знаю"]}, {"id": "ld_flooding", "label": "Есть подтопления или застой воды?", "type": "chips", "group": "site", "options": ["Да", "Нет", "Не знаю"]}, {"id": "ld_existing", "label": "Что на участке нужно сохранить?", "type": "chips", "group": "site", "options": ["Дом и постройки", "Деревья", "Кустарники", "Дорожки и площадки", "Забор", "Существующие сети", "Ничего"], "multi": true}, {"id": "ld_users", "label": "Кто будет пользоваться участком?", "type": "chips", "group": "zones", "options": ["Взрослые", "Дети", "Пожилые", "Люди с ограниченной мобильностью", "Домашние животные"], "multi": true}, {"id": "ld_zones", "label": "Какие зоны нужны?", "type": "chips", "group": "zones", "options": ["Отдых", "Барбекю / летняя кухня", "Детская площадка", "Спорт", "Огород", "Плодовый сад", "Парковка", "Бассейн", "Тихий отдых", "Хозяйственная зона"], "multi": true}, {"id": "ld_routes", "label": "Какие проходы и подъезды нужны?", "type": "chips", "group": "zones", "options": ["От ворот к дому", "Подъезд к гаражу", "Проход к террасе", "Связь между зонами", "Доступ к хозпостройкам", "На усмотрение дизайнера"], "multi": true}, {"id": "ld_style", "label": "Какой стиль участка нравится?", "type": "chips", "group": "plants", "options": ["Современный минимализм", "Классический", "Природный / пейзажный", "Средиземноморский", "На усмотрение дизайнера"], "multi": true}, {"id": "ld_plants", "label": "Какое озеленение хотите?", "type": "chips", "group": "plants", "options": ["Газон", "Деревья", "Хвойные", "Кустарники", "Цветники", "Живая изгородь", "Плодовые растения", "На усмотрение дизайнера"], "multi": true}, {"id": "ld_care", "label": "Сколько времени готовы уделять уходу?", "type": "chips", "group": "plants", "options": ["Минимум — неприхотливый сад", "Регулярный самостоятельный уход", "Будет садовник", "Пока не знаю"]}, {"id": "ld_allergies", "label": "Есть аллергия на растения?", "type": "chips", "group": "plants", "options": ["Да", "Нет", "Не знаю"]}, {"id": "ld_season", "label": "Когда будете пользоваться участком?", "type": "chips", "group": "plants", "options": ["Круглый год", "Только в тёплый сезон", "Редкие приезды"]}, {"id": "ld_paving", "label": "Какие покрытия предпочитаете?", "type": "chips", "group": "engineering", "options": ["Брусчатка", "Крупноформатные плиты", "Натуральный камень", "Гравий", "Террасная доска", "На усмотрение дизайнера"], "multi": true}, {"id": "ld_lighting", "label": "Нужно наружное освещение?", "type": "chips", "group": "engineering", "options": ["Да", "Нет", "На усмотрение дизайнера"]}, {"id": "ld_lighting_zones", "label": "Где нужно освещение?", "type": "chips", "group": "engineering", "options": ["Дорожки", "Вход / въезд", "Зона отдыха", "Фасад", "Растения", "Периметр", "На усмотрение дизайнера"], "multi": true}, {"id": "ld_irrigation", "label": "Нужен автоматический полив?", "type": "chips", "group": "engineering", "options": ["Да", "Нет", "Нужна консультация"]}, {"id": "ld_water", "label": "Источник воды для полива", "type": "chips", "group": "engineering", "options": ["Водопровод", "Скважина / колодец", "Накопительная ёмкость", "Пока нет", "Не знаю"], "multi": true}, {"id": "ld_drainage", "label": "Нужны дренаж и ливневая канализация?", "type": "chips", "group": "engineering", "options": ["Да", "Нет", "Определить после обследования"]}, {"id": "ld_structures", "label": "Какие сооружения нужны?", "type": "chips", "group": "engineering", "options": ["Беседка / пергола", "Забор", "Подпорные стены", "Лестницы", "Пруд / фонтан", "Не нужны"], "multi": true}, {"id": "ld_visual", "label": "Что показать на визуализации?", "type": "chips", "group": "final", "options": ["Общий вид участка", "Входная зона", "Зона отдыха", "Вечернее освещение", "На усмотрение дизайнера"], "multi": true}, {"id": "ld_budget", "label": "Бюджет благоустройства", "type": "chips", "group": "final", "options": ["До 500 тыс. ₽", "500 тыс.–1 млн ₽", "1–3 млн ₽", "3–5 млн ₽", "Более 5 млн ₽", "Пока не определён"]}, {"id": "ld_phases", "label": "Как планируете выполнять работы?", "type": "chips", "group": "final", "options": ["Всё сразу", "Поэтапно", "Нужна консультация"]}, {"id": "ld_notes", "label": "Особые пожелания (необязательно)", "type": "textarea", "group": "final", "placeholder": "Например: какие растения нельзя использовать, что ещё важно учесть"}, {"id": "ld_refs", "label": "Фото участка, планы и понравившиеся примеры", "type": "refs", "group": "final"}];
 const detail = new Set(fields.filter(f=>f.group==='engineering').map(f=>f.id));
 function tariffs(a){return Array.isArray(a._ld_tariffs)?a._ld_tariffs.filter(t=>!t.profile):[];}
 function catalog(rows){return (rows||[]).filter(t=>/ландшафт/i.test((t.group_name||'')+' '+(t.name||''))).map(t=>({id:t.id,name:t.name,desc:t.description||'',rate:Number(t.rate)||0,unit:t.unit||'м²'}));}
 function sync(a,items){
   // The selected scope belongs to this brief; changing the price list cannot rewrite it.
   const previous=selected(a)||(a.ld_tariff?{name:a.ld_tariff,desc:a.ld_scope||'',rate:0,unit:'м²'}:null);
   a._ld_tariffs=(items||[]).filter(t=>!previous||t.name!==previous.name).map(t=>({...t}));
   if(previous)a._ld_tariffs.unshift({...previous});
   if(!selected(a)){a.ld_tariff='';a.ld_scope='';}else setTariff(a,a.ld_tariff);
   return a;
 }
 function selected(a){return tariffs(a).find(t=>t.name===a.ld_tariff);}
 function visible(key,a){
   if(!key.startsWith('ld_') || key==='ld_tariff' || key==='ld_scope') return true;
   if(!(a.service_type||[]).includes(service)) return false;
   const t=selected(a); if(!t) return false;
   const desc=t.desc||'';
   if(key==='ld_visual') return t.profile==='full'||(/визуализ|3d/i.test(desc)&&! /без[^.]*визуализ/i.test(desc));
   if(detail.has(key)) return t.profile==='full'||(/рабоч|инженер|дренаж|автополив|наружное освещение/i.test(desc)&&! /без[^.]*документац/i.test(desc));
   return true;
 }
 function sections(a){
 const groups=[['site','📐','Участок и исходные данные'],['zones','🏡','Зоны и использование'],['plants','🌿','Стиль и озеленение'],['engineering','💡','Покрытия и инженерные системы'],['final','📋','Бюджет и пожелания']];
 return groups.map(([id,icon,title])=>({id:'landscape_'+id,icon,title,sub:'Выберите подходящие варианты',requiresService:service,fields:fields.filter(f=>f.group===id&&visible(f.id,a)).map(f=>{
   if(f.type!=='chips')return f;
   const old=Array.isArray(a[f.id])?a[f.id]:a[f.id]?[a[f.id]]:[];
   return {...f,options:[...f.options,...old.filter(v=>!f.options.includes(v))]};
 })})).filter(s=>s.fields.length);
 }
 function setTariff(a,name){a.ld_tariff=name; a.ld_scope=selected(a)?.desc||'';}
 return {service,defaults,fields,catalog,sync,tariffs,selected,visible,sections,setTariff};
})();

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
