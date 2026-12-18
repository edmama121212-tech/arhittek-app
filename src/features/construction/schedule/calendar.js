
'use strict';
const $=q=>document.querySelector(q);
const esc=v=>String(v??'').replace(/[<>"'&]/g,k=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'}[k]));
const paths={
 chart:'M3 4v16h18 M7 6h6v2H7z M10 11h8v2h-8z M15 16h6v1h-6z',
 cal:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2z M7 3v4m10-4v4M3 10h18 M7 14h1m4 0h1m4 0h.1 M7 17h1m4 0h1',
 info:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20 M12 11v5m0-9v.4',
 left:'M15 5l-7 7 7 7', right:'M9 5l7 7-7 7',down:'M5 9l7 7 7-7',
 plus:'M5 12h14M12 5v14',close:'M6 6l12 12M6 18L18 6',
 check:'M5 12l5 5L20 7',warn:'M12 9v4m0 3v.2M10.3 4l-8 14q-.9 2 1.7 2h16q2.6 0 1.7-2l-8-14q-1.7-3-3.4 0z',
 crew:'M9 4a3.4 3.4 0 1 0 0 6.8A3.4 3.4 0 1 0 9 4 M2 20v-1a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v1 M16 4a3.5 3.5 0 0 1 0 6.8M18 14a5 5 0 0 1 4 5v1',
 save:'M4 4h13l4 4v11q0 2-2 2H5q-2 0-2-2V6q0-2 1-2 M8 4v5h8V4 M7 20v-6h10v6',
 clock:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20 M12 7v5l3 2',
 move:'M2 12h20M6 8l-4 4 4 4m12-8 4 4-4 4',
 link:'M10 14a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 10a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2',
 trash:'M3 6h18M10 10v7m4-7v7M8 6V3h8v3 M5 6l1 14h12l1-14',
 layers:'M2 7l10-5 10 5-10 5-10-5 M2 12l10 5 10-5M2 17l10 5 10-5',
 pin:'M19 10q0 5-7 12Q5 15 5 10a7 7 0 1 1 14 0 M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
 back:'M3 4v6h6 M3.5 10a9 9 0 1 1 1 7',
};
function ic(name,s=18){return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`}
document.querySelectorAll('[data-icon]').forEach(x=>x.outerHTML=ic(x.dataset.icon));
const statuses={done:'Выполнено',active:'В работе',late:'Просрочено',plan:'План'};
const months='января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const mon='янв фев мар апр мая июн июл авг сен окт ноя дек'.split(' ');
const weekdays='Пн Вт Ср Чт Пт Сб Вс'.split(' ');
const weekdaysFull='Понедельник Вторник Среда Четверг Пятница Суббота Воскресенье'.split(' ');
const monthTitle='Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
const m=d=>dateOf(d).getUTCMonth(),y=d=>dateOf(d).getUTCFullYear(),num=d=>dateOf(d).getUTCDate(),dow=d=>d-monday(d);
const dm=(d,full=false)=>`${num(d)} ${(full?months:mon)[m(d)]}`;
const range=(a,b,full=false)=>a===b?dm(a,full):m(a)===m(b)&&y(a)===y(b)?`${num(a)}–${dm(b,full)}`:`${dm(a)} – ${dm(b)}`;
function datedRange(a,b){
 return y(a)===y(b)?range(a,b,true)+' '+y(b):dm(a)+' '+y(a)+' – '+dm(b)+' '+y(b)
}
const word=(n,one,two,many)=>n%100>=11&&n%100<=14?many:n%10===1?one:n%10>=2&&n%10<=4?two:many;

const nDays=n=>`${n} ${word(n,'день','дня','дней')}`;
const create=(count,cb)=>Array.from({length:count},(_,i)=>cb(i)).join('');
const btn=(a,t,c='',title='')=>`<button type="button" class="${c}" data-action="${a}"${title?` aria-label="${title}" title="${title}"`:''}>${t}</button>`;
const option=(k,v,z)=>`<option value="${esc(k)}" ${String(k)===String(z)?'selected':''}>${esc(v)}</option>`;
const small=matchMedia('(max-width:760px)');
const modal=$('#modal'),ask=$('#question'),app=$('#workspace');
let rows=[],selected=TODAY,span=small.matches?7:14,first=monday(TODAY),crew='',folded=new Set(),toastTimer;
let mode=location.hash==='#calendar'?'calendar':'gantt';
const teams=()=>[...new Map(rows.filter(inScope).map(t=>[crewKey(t.crew),t.crew])).values()].sort((a,b)=>a.localeCompare(b,'ru'));
const getRow=id=>rows.find(t=>inScope(t)&&t.id===Number(id));
function toast(msg,undo){
 clearTimeout(toastTimer);
 const t=$('#toast');t.hidden=false;t.innerHTML=`${ic('check')}<span>${esc(msg)}</span>${undo?btn('undo','Отменить'):''}`;
 if(undo)t.querySelector('button').onclick=()=>{undo();t.hidden=true};
 toastTimer=setTimeout(()=>{t.hidden=true},undo?8000:3300);
}
function tooltip(t){return `${projectName(t)} · ${t.title} · ${t.crew} · ${t.zone} · ${range(t.start,t.end)} · ${t.pct}%`}
// Keep the work list independent of the visible dates. Only explicit filters may change it.
function filteredScheduleRows(scoped=rows.filter(inScope)){
 return scoped.filter(t=>!crew||crewKey(t.crew)===crewKey(crew)).sort(byPriority);
}
function draw(changedId){
 if(!ready)return;
 const scroll=$('.scroll');
 const oldLeft=scroll?.scrollLeft||0;
 const samePeriod=scroll?.dataset.period===first+'/'+span;
 const focus=document.activeElement;
 const restoreFocus=focus.matches('.switcher button')?'[data-action="'+focus.dataset.action+'"]':
  focus.matches('#crew,#span')?'#'+focus.id:focus.matches('[data-toggle]')?'[data-toggle="'+focus.dataset.toggle+'"]':null;
 TODAY=dayOf(host.today());
 const scoped=rows.filter(inScope);
 const phases=phaseList();
 syncHeader(scoped);
 const gantt=mode!=='calendar';
 document.querySelectorAll('[data-view]').forEach(el=>{el.setAttribute('aria-pressed',el.dataset.view===mode)});
 const a=gantt?first:monthFirst(selected),b=gantt?first+span-1:monthFirst(selected,1)-1;
 const filtered=filteredScheduleRows(scoped);
 const visible=gantt?filtered:filtered.filter(t=>covers(t,a,b));
 const counters=Object.keys(statuses).map(k=>`<span class="${k}"><i></i>${statuses[k]} <b>${visible.filter(t=>statusOf(t)===k).length}</b></span>`).join('');
 const next=gantt&&!visible.some(t=>covers(t,a,b))?visible.find(t=>t.pct<100&&t.start>b):null;
 const jump=next?`<button class="outline upcoming" data-action="upcoming" data-jump="${next.start}">Ближайшая работа · ${dm(next.start)}${y(next.start)!==y(b)?' '+y(next.start):''}${ic('right',16)}</button>`:'';
 const title=gantt?datedRange(a,b):monthTitle[m(a)]+' '+y(a);
 const options=option('','Все бригады',crew)+teams().map(c=>option(c,c,crew)).join('');
 const bar=`<div class="toolbar">
 <div class="period"><div class="switcher">
 ${btn('prev',ic('left',22),'','Предыдущий период')}
 <h2 aria-live="polite">${title}</h2>
 ${btn('next',ic('right',22),'','Следующий период')}
 </div>${btn('today','Сегодня','today')}</div>
 <div class="filters">
 ${gantt?`<label class="picker span">${ic('cal',17)}<select id="span" aria-label="Масштаб графика">${[7,14,28].map(k=>option(k,k+' дней',span)).join('')}</select>${ic('down',15)}</label>`:''}
 <label class="picker teams">${ic('crew',18)}<select id="crew" aria-label="Фильтр по бригаде">${options}</select>${ic('down',15)}</label>
 </div></div>`;
 app.innerHTML=`<div class="panel ${gantt?'gantt':'calendar'}">${bar}${gantt?ganttView(visible,a,b,phases):calendarView(visible,a,b)}<div class="legend">${counters}${jump}</div></div>`;
 $('.switcher [data-action=prev]').disabled=!canStepPeriod(-1);
 $('.switcher [data-action=next]').disabled=!canStepPeriod(1);
 if(restoreFocus)$(restoreFocus)?.focus({preventScroll:true});
 const pane=$('.scroll');
 if(pane){
  pane.dataset.period=first+'/'+span;
  if(samePeriod)pane.scrollLeft=oldLeft;
  if(!samePeriod||scroll?.dataset.selected!==String(selected))revealDay(pane);
  pane.dataset.selected=selected;
  if(changedId){
   const line=pane.querySelector('[data-row="'+changedId+'"]');
   if(line){
    line.classList.add('updated');
    const r=line.getBoundingClientRect();
    if(r.bottom<0||r.top>innerHeight-60)line.scrollIntoView({block:'center',inline:'nearest'});
   }
  }
 }
 $('#hint').innerHTML=gantt?(small.matches?'Тяните даты или свободную сетку — прокрутка. Полоса работы — перенос сроков.':ic('move',19)+'Колесо мыши или перетаскивание сетки — прокрутка дат. Полоса работы — перенос сроков.'):'Выберите дату в календаре, затем откройте нужную работу.';
 $('#storage').textContent='Время московское · Календарные дни';
 for(const b of document.querySelectorAll('[data-action="add"]'))b.disabled=!editable();
 if(project(scope)?.completed)$('#hint').textContent=gantt?'Объект завершён. Тяните даты для просмотра графика.':'Объект завершён. График доступен для просмотра.';
 host?.routeChanged?.();
}
function revealDay(pane){
 const day=pane.querySelector('[data-date="'+selected+'"]');
 if(!day)return;
 const r=day.getBoundingClientRect(), left=pane.querySelector('.headlabel').getBoundingClientRect().right;
 const right=pane.getBoundingClientRect().right;
 if(r.left<left-1)pane.scrollLeft+=r.left-left;
 else if(r.right>right+1)pane.scrollLeft+=r.right-right;
}
function ganttView(visible,a,b,phases,previewWidth=0){
 const count=b-a+1,pct=100/count;
 const col=(d,len=1)=>`left:${(d-a)*pct}%;width:${len*pct}%`;
 const monthStart=d=>num(d)===1?'month-start':'';
 const days=create(count,i=>{
  const d=a+i;
  return `<button aria-label="${dm(d,true)}, показать в календаре" class="weekday ${dow(d)>4?'weekend':''} ${d===TODAY?'now':''} ${d===selected?'chosen':''} ${monthStart(d)}" data-date="${d}" ${validScheduleDay(d)?'':'disabled'}><span>${weekdays[dow(d)]}</span><b>${num(d)}</b></button>`
 });
 const back=create(count,i=>`<i style="${col(a+i)}" class="${dow(a+i)>4?'weekend':''} ${a+i===TODAY?'now':''} ${a+i===selected?'chosen':''} ${monthStart(a+i)}"></i>`);
 let body='',empty='';
 // The first upcoming row sets the position of each optional group.
 const groups=new Map();
 for(const t of visible){
  const key=mode==='phases'?t.phase:null;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(t);
 }
 for(const [phase,items] of groups){
  if(phase!==null){
   const p=phases.indexOf(phase),closed=folded.has(p);
   const completed=items.filter(t=>t.pct===100).length;
   body+=`<div class="group"><button data-toggle="${p}" aria-expanded="${!closed}">${ic(closed?'right':'down',15)}<span>${esc(phase)}</span><small>${completed} из ${items.length}</small></button></div>`;
   if(closed)continue;
  }
  for(const t of items){
   const state=statusOf(t),start=Math.max(a,t.start),end=Math.min(b,t.end),len=end-start+1,hasBar=covers(t,a,b);
   const tip=esc(tooltip(t)), label=state==='done'?ic('check',15)+(len>=2?'<span class="completeNum">100%</span>':''):state==='plan'?(span>=28&&len<=2?'':nDays(t.end-t.start+1)):t.pct+'%';
   const stats=state==='late'?`${ic('warn',14)} ${nDays(TODAY-t.end)}`:t.pct+'%';
   const fill=t.pct;
   const subtitle=esc(t.crew),dates=range(t.start,t.end);
   const timing=`${dates} · ${esc(t.time)}`;
   const className=[state,len===1?'single':'',t.end>b?'beyond':'',t.start<a?'before':'',span===28&&len<3?'tight':''].join(' ');
   body+=`<div class="taskline" data-row="${t.id}">
   <button class="label" data-edit="${t.id}" title="${tip}">
     <span class="text"><strong>${esc(t.title)}${t.prev!=null?ic('link',13):''}</strong><small>${subtitle}<span class="zone"> · ${esc(t.zone)}</span></small><small class="when ${state}">${timing}</small></span>
     <span class="dates">${dates}<small>${esc(t.time)}</small></span><span class="percent ${state}">${stats}</span>
   </button>
   <div class="track" data-phase="${esc(t.phase)}">${hasBar?`<button type="button" class="taskbar ${className}" data-bar="${t.id}" data-edit="${t.id}" style="${col(start,len)};--fill:${fill}%" title="${tip}" aria-label="${tip}"><span class="barcore"><span class="progress"></span><b>${label}</b>${t.end<=b?'<i class="resize" title="Изменить окончание"></i>':''}</span></button>${state==='late'&&b-end>=3? `<span class="behind" style="left:${(end-a+1)*pct}%">${stats}</span>`:''}`:''}</div></div>`;
  }
 }
 if(!body&&!previewWidth){
  empty=`<div class="empty">${ic('cal',32)}<b>${!rows.some(inScope)?'Начните с первой работы':'Нет работ выбранной бригады'}</b><span>${crew?esc(crew):datedRange(a,b)}</span>${editable()?btn('add',ic('plus')+'Добавить работу','outline'):''}</div>`;
 }
 const matrix=`<div class="matrix zoom${span}" style="--span:${count}${previewWidth?';width:'+previewWidth+'px;min-width:'+previewWidth+'px':''}">
 <div class="g-top"><div class="label headlabel"><span class="text">Работа и бригада</span><span class="dates">Сроки</span><span class="percent">Готово</span></div><div class="days">${days}</div></div>
 <div class="lines"><div class="gridback">${back}</div>${body}</div>
 </div>`;
 return previewWidth?matrix:`<div class="scroll">${matrix}</div>${empty}`;
}
function calendarView(visible,a,b){
 const start=monday(a),weeks=(monday(b)-start)/7+1;
 let html=`<div class="calmain"><div class="month"><div class="dow">${weekdays.map(d=>`<span>${d}</span>`).join('')}</div>`;
 for(let w=0;w<weeks;w++){
  const from=start+w*7,to=from+6;
  const slots=Array(7).fill(0).map(()=>[]),rest=Array(7).fill(0);
  let entries='';
  const candidates=visible.filter(t=>covers(t,from,to));
  for(const t of candidates){
   const i=Math.max(t.start,from,a)-from,j=Math.min(t.end,to,b)-from;
   let line=0;while(slots.slice(i,j+1).some(l=>l.includes(line)))line++;
   for(let c=i;c<=j;c++){slots[c].push(line);if(line>=3)rest[c]++}
   if(line>=3)continue;
   entries+=`<button class="slot ${statusOf(t)}" data-edit="${t.id}" title="${esc(tooltip(t))}" style="left:calc(${i*100/7}% + 4px);width:calc(${(j-i+1)*100/7}% - 8px);--lane:${line}">${esc(t.title)}</button>`;
  }
  html+=`<div class="week">${create(7,i=>{
   const d=from+i,other=d<a||d>b;
   const events=other?[]:visible.filter(t=>covers(t,d)).slice(0,4);
   return `<button class="cell ${other?'other':''} ${d===selected?'picked':''} ${d===TODAY?'now':''} ${d===selected?'chosen':''}" data-date="${d}" ${validScheduleDay(d)?'':'disabled'} aria-label="${dm(d,true)}" aria-pressed="${d===selected}"><span>${num(d)}</span>
    <div class="dots">${events.map(t=>`<i class="${statusOf(t)}"></i>`).join('')}</div>${rest[i]?`<b>+${rest[i]}</b>`:''}</button>`}).toString()}${entries}</div>`;
 }
 const tasks=visible.filter(t=>covers(t,selected)).sort((a,b)=>doneLast(a,b)||a.time.localeCompare(b.time)||byPriority(a,b));
 html+=`</div><aside><div class="agendaheading"><div><div class="dayname">${weekdaysFull[dow(selected)]}${selected===TODAY?' · Сегодня':''}</div><h2>${dm(selected,true)}</h2></div>${btn('add',ic('plus',21),'addsmall','Добавить на выбранный день')}</div>`;
 html+=tasks.length?`<div class="agenda">${tasks.map(t=>`<button class="entry ${statusOf(t)}" data-edit="${t.id}">
 <span class="time">${t.time}</span><div class="entryBody"><strong>${esc(t.title)}</strong><small>${esc(t.crew)} · ${esc(t.zone)}</small>
 <span class="taskstate"><span>${statuses[statusOf(t)]}</span><b>${t.pct}%</b></span><i><em style="width:${t.pct}%"></em></i></div></button>`).join('')}</div>`:
 `<div class="empty">${ic('cal',30)}<b>Свободный день</b><span>${crew?esc(crew)+' · ':''}Работ на эту дату нет</span>${btn('add','Запланировать','outline')}</div>`;
 return html+'</aside></div>';
}


