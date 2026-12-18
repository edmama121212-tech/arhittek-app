
// The card fixes the active project. Other assignments are used for crew conflicts only.
let host,scope='',loading=false,ready=false,saving=false,sequence=0,versions=new Map();
const suggestions=['Демонтаж перегородок','Разметка стен','Кладка перегородок','Штукатурка стен','Устройство стяжки','Прокладка кабеля','Установка подрозетников','Сборка щита','Разводка труб','Опрессовка','Проверка скрытых работ','Гидроизоляция','Укладка плитки','Монтаж потолка','Покраска стен','Укладка напольного покрытия','Монтаж дверей','Монтаж светильников','Чистовая сантехника','Приёмка работ'];
const project=id=>host.projects.find(p=>p.id===id);
const isClosed=t=>project(t.projectId)?.completed!==false;
const editable=()=>project(scope)?.completed===false;
const inScope=t=>t.projectId===scope;
const projectName=t=>project(t.projectId)?.name||'';
function phaseList(){
 const labels=project(scope).phases;
 return [...new Set([...labels,...rows.filter(inScope).map(t=>t.phase)])].filter(v=>v&&v.length<=160);
}
function randomId(){
 const a=new Uint32Array(2);
 let n;
 do{crypto.getRandomValues(a);n=(a[0]&0xfffff)*4294967296+a[1]}while(!n||rows.some(t=>t.localId===n));
 return n;
}
function unpack(records){
 const list=[],rev=new Map();
 for(const r of records){
  if(!project(r.project_id)||rev.has(r.project_id))throw Error('project');
  const keys=new Map(r.tasks.map(t=>[t.id,++sequence]));
  if(keys.size!==r.tasks.length)throw Error('duplicate');
  for(const t of r.tasks){
   if(!Number.isSafeInteger(t.id)||!Number.isInteger(t.start)||!Number.isInteger(t.end)||!Number.isInteger(t.pct)||
    (t.prev!==null&&!keys.has(t.prev))||!['crew','phase','time','title','note','zone'].every(k=>typeof t[k]==='string'))throw Error('task');
   list.push({...t,id:keys.get(t.id),localId:t.id,projectId:r.project_id,prev:t.prev===null?null:keys.get(t.prev)});
  }
  rev.set(r.project_id,r.revision);
 }
 rows=list;versions=rev;
}
function pack(list,id){
 const own=list.filter(t=>t.projectId===id),keys=new Map(own.map(t=>[t.id,t.localId]));
 return own.map(t=>{
  const {phase,title,crew,zone,start,end,time,pct,note}=t;
  if(t.prev!==null&&!keys.has(t.prev))throw Error('cross-project link');
  return {id:t.localId,phase,title,crew,zone,start,end,time,pct,note,prev:t.prev===null?null:keys.get(t.prev)};
 });
}
function samePayload(a,b){
 return a?.length===b.length&&b.every((t,i)=>Object.keys(t).every(k=>a[i]?.[k]===t[k]));
}
function syncHeader(list){
 const tasks=list.filter(t=>!crew||crewKey(t.crew)===crewKey(crew));
 const late=tasks.filter(t=>statusOf(t)==='late').length;
 const active=tasks.filter(t=>covers(t,TODAY)&&t.pct<100).length;
 const n=tasks.length;
 const target=$('#summary');
 target.innerHTML=`${btn('overview',ic('layers',16)+`Все работы · ${n}`,'minor')}${btn('today',`Сегодня · ${active}`,'minor mobileToday')}${late?btn('overview',ic('warn',15)+`Просрочено · ${late}`,'minor overdue'):''}
 <label class="goto"><span>К дате</span><input aria-label="Перейти к дате" type="date" min="1900-01-01" max="2200-12-31" value="${iso(selected)}"></label>`;
 if(crew)target.insertAdjacentHTML('beforeend',`<button data-action="unfilter" class="minor removable">${esc(crew)} ${ic('close',14)}</button>`);
 target.querySelector('input').onchange=e=>{
  const d=dayOf(e.target.value);if(!isFinite(d)||!e.target.validity.valid)return;
  periodAnchor=null;selected=d;first=monday(d);draw()
 };
}
function showOverview(){
 const onlyLate=arguments[0]===true;
 const list=rows.filter(t=>inScope(t)&&(!crew||crewKey(t.crew)===crewKey(crew))&&(!onlyLate||statusOf(t)==='late')).sort(byPriority);
 modal.innerHTML=`${heading(onlyLate?'Просроченные работы':'Все работы')}<div class="panelbody info">
 ${list.length?`<input type="search" id="searchPlan" placeholder="Работа, бригада, помещение" aria-label="Найти работу">
 <div id="matches"></div>`:'Пока нет работ. Выберите дату и нажмите «+».'}</div>`;
 const field=$('#searchPlan');
 if(field){
  const search=()=>{
   const q=crewKey(field.value);
   $('#matches').innerHTML=list.filter(t=>crewKey([tooltip(t),t.phase].join(' ')).includes(q)).map(t=>
   `<button class="result ${statusOf(t)}" data-action="jump" data-jump="${t.start}"><strong>${esc(t.title)} · ${t.pct}%</strong>
    <small>${esc(projectName(t))} · ${esc(t.crew)} · ${esc(t.zone)}</small>
    <span>${datedRange(t.start,t.end)} · ${statuses[statusOf(t)]}</span></button>`).join('')||'<p>Совпадений нет</p>';
  };
  field.oninput=search;search();
 }
 modal.showModal();
}
function showDetails(t){
 modal.innerHTML=`${heading('Работа на завершённом объекте')}<div class="panelbody info">
 <p><b>${esc(t.title)} · ${t.pct}%</b></p><p>${esc(t.phase)} · ${esc(t.zone)}</p>
 <p>${esc(t.crew)} · ${datedRange(t.start,t.end)} · ${esc(t.time)}</p><p>${esc(t.note)}</p></div>`;
 modal.showModal();
}
function showHelp(){
 modal.innerHTML=`${heading('Планирование работ')}<div class="panelbody info">
 <p>«По датам» показывает работы по началу и времени, выполненные — в конце. «По этапам» собирает работы в группы. Стрелки листают выбранное число дней или целый месяц. Тяните шапку дат или свободную сетку влево и вправо, чтобы двигаться по одному дню, либо покрутите обычное колёсико мыши над сеткой (без Shift). Вне сетки колёсико прокручивает страницу.</p>
 <p>Выберите день. Нажмите «+», укажите работу, бригаду и сроки. Этап можно выбрать из карточки объекта или ввести свой.</p>
 <p>Длительность включает первый и последний дни, в том числе выходные. Время указано по Москве. Чтобы изменить срок, потяните полосу вбок. В карточке работы есть кнопки переноса на день или неделю в обе стороны.</p>
 <p>Поле «Начать после» связывает две работы одного объекта. Если предыдущая работа задержится, проверьте предложенные даты и подтвердите перенос.</p>
 <p>Используйте одно название бригады на всех объектах. При пересечении дат график покажет предупреждение. При необходимости можно оставить обе работы.</p>
 <p>На завершённом объекте график доступен для просмотра. Изменения графика не влияют на смету, оплаты и отчёты заказчику.</p></div>`;
 modal.showModal();
}
function lock(flag){
 saving=flag;
 for(const el of document.querySelectorAll('header,main,#form'))el.inert=flag;
 if($('#save'))$('#save').textContent=flag?'Сохранение…':'Сохранить';
}
function errorBox(e){
 const box=$('#writeError')||$('#notice');
 const clash=e?.code==='40001';
 const msg=clash?'Коллега уже изменил график. Ваша правка не записана. Обновите данные и повторите изменение.':
 e?.code==='22023'?'Проверьте даты, заполнение полей и связи между работами.':
 e?.code==='42501'?'Нет доступа к изменению графика.':'Сохранение не подтверждено. Проверьте соединение и повторите попытку.';
 box.hidden=false;box.innerHTML=msg+(clash?btn($('#form')?'discardReload':'reload','Обновить','align'):'');
 box.scrollIntoView({block:'nearest'});
}
// Store navigation only, never task data or an unsaved editor.
let pendingRoute=null;
window.scheduleRouteState=()=>{
 if(!ready)return null;
 const phases=phaseList();
 return {mode,span,first,selected,crew,manualSpan,
  folded:[...folded].map(i=>phases[i]).filter(Boolean),
  scrollLeft:$('.scroll')?.scrollLeft||0,scrollY:window.scrollY||0};
};
function restoreScheduleRoute(route){
 if(!route||typeof route!=='object')return;
 if(['gantt','phases','calendar'].includes(route.mode))mode=route.mode;
 if([7,14,28].includes(route.span)){span=route.span;manualSpan=route.manualSpan===true}
 if(validScheduleDay(route.selected))selected=route.selected;
 if(Number.isInteger(route.first)&&route.first<=maxScheduleDay&&route.first+span>minScheduleDay)first=route.first;
 else first=monday(selected);
 if(typeof route.crew==='string'&&teams().includes(route.crew))crew=route.crew;
 if(Array.isArray(route.folded)){
  const phases=phaseList();
  folded=new Set(phases.map((p,i)=>route.folded.includes(p)?i:-1).filter(i=>i>=0));
 }
}
async function refresh(){
 if(!host||loading||saving||modal.open)return;
 loading=true;
 ready=false;
 $('#notice').hidden=true;$('#toast').hidden=true;
 $('.head').inert=true;
 $('#summary').replaceChildren();app.innerHTML='<div class="empty">Загрузка графика…</div>';
 try{
  unpack(await host.load());
  ready=true;
  if(crew&&!teams().includes(crew))crew='';
  $('.head').inert=false;folded.clear();
  const route=pendingRoute;
  if(route)restoreScheduleRoute(route);
  pendingRoute=null;
  draw();
  if(route){
   const pane=$('.scroll');
   if(pane&&Number.isFinite(route.scrollLeft))pane.scrollLeft=Math.max(0,route.scrollLeft);
   if(Number.isFinite(route.scrollY))window.scrollTo(0,Math.max(0,route.scrollY));
   host.routeChanged?.();
  }
 }catch(e){
  ready=false;
  app.innerHTML=`<div class="empty"><b>Не удалось загрузить график</b><span>Проверьте соединение и повторите попытку.</span>${btn('reload','Повторить','outline')}</div>`;
 }finally{loading=false}
}
async function commitChange(id,next,message,after,allowUndo=true){
 if(!ready||saving||id!==scope||!editable())return;
 const rev=versions.get(id)||0, before=rows.filter(t=>t.projectId===id);
 const oldView={first,selected,crew,mode,span,periodAnchor};
 $('#toast').hidden=true;$('#notice').hidden=true;
 if($('#writeError'))$('#writeError').hidden=true;
 lock(true);
 let revision;
 try{
  const payload=pack(next,id);
  try{
   revision=await host.save(id,rev,payload);
  }catch(e){
   if(e?.code==='42501'||e?.code==='22023')throw e;
   // A transport failure may have happened after a successful transaction.
   // Read back the exact saved revision before offering a safe retry.
   let server;
   try{server=(await host.load()).find(r=>r.project_id===id)}catch{throw e}
   if(server?.revision===rev+1&&samePayload(server.tasks,payload))revision=rev+1;
   else if((server?.revision||0)!==rev)throw {code:'40001'};
   else throw e;
  }
  if(revision!==rev+1)throw Error('revision');
 }catch(e){
  lock(false);errorBox(e);return;
 }
 lock(false);
 versions.set(id,revision);rows=next;
 if(modal.open)modal.close();
 if(crew&&!teams().includes(crew))crew='';
 const changedId=after?.();folded.clear();draw(changedId);
 toast(message,allowUndo?()=>{
  if(versions.get(id)!==revision||saving||loading||modal.open)return;
  const restored=rows.filter(t=>t.projectId!==id).concat(before);
  commitChange(id,restored,'Изменение отменено',()=>{
   ({first,selected,crew,mode,span,periodAnchor}=oldView);
  },false)
 }:null)
}
function applyEdit(item,proposal,msg){
 commitChange(item.projectId,proposal.next,proposal.shifted.length?'График обновлён со связанными работами':msg,()=>{
  periodAnchor=null;
  if(crew&&crewKey(crew)!==crewKey(item.crew))crew='';
  if(mode!=='calendar'&&!covers(item,first,first+span-1))first=monday(item.start);
  if(!covers(item,selected))selected=mode!=='calendar'?Math.max(item.start,first):item.start;
  if(item.pct<100)return item.id;
 });
}
function removeTask(){
 const t=getRow(draft.id);if(!t||!inScope(t)||isClosed(t))return;
 const attached=rows.some(r=>r.prev===t.id);
 confirmBox('Удалить работу?',`«${t.title}» будет удалена из графика объекта «${projectName(t)}».`+(attached?' Связанные работы сохранят свои даты.':''),'Удалить',()=>{
  commitChange(t.projectId,rows.filter(r=>r.id!==t.id).map(r=>r.prev===t.id?{...r,prev:null}:r),'Работа удалена')
 });
}
window.requestScheduleClose=()=>{
 if(saving)return;
 if(ask.open){ask.close();return}
 if(modal.open){requestClose();return}
 host?.close();
};
window.mountSchedule=async api=>{
 if(host)return;
 host=api;scope=host.projectId;
 const site=project(scope);
 if(!scope||!site)throw Error('Missing construction object');
 TODAY=dayOf(host.today());first=monday(TODAY);selected=TODAY;
 pendingRoute=api.initialRoute||null;
 document.addEventListener('scroll',()=>host.routeChanged?.(),{capture:true,passive:true});
 const label=$('#projectName');
 label.textContent=site.name+(site.completed?' · Завершён':'');
 label.title=label.textContent;
 const tick=()=>{if(ready&&!saving&&!modal.open&&dayOf(host.today())!==TODAY)draw()};
 document.addEventListener('visibilitychange',tick);
 setInterval(tick,60000);
 await refresh();
};
