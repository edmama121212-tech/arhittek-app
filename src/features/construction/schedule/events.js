const minScheduleDay=dayOf('1900-01-01'),maxScheduleDay=dayOf('2200-12-31');
const validScheduleDay=d=>Number.isInteger(d)&&d>=minScheduleDay&&d<=maxScheduleDay;
let periodAnchor=null,manualSpan=false;
function changeView(view){
 if(view===mode)return;
 periodAnchor=null;
 mode=view;
 if(mode!=='calendar'&&(selected<first||selected>=first+span))first=monday(selected);
 draw()
}
function canStepPeriod(n){
 if(mode==='calendar')return validScheduleDay(monthFirst(selected,n));
 const next=first+n*span;
 return next<=maxScheduleDay&&next+span>minScheduleDay;
}
function updatePeriod(n){
 if(!canStepPeriod(n))return;
 // Remember the requested column or day across partial weeks and short months.
 const anchored=periodAnchor?.selected===selected&&(mode==='calendar'||periodAnchor.first===first);
 const offset=anchored?periodAnchor.offset:mode==='calendar'?num(selected)-1:defaultDay()-first;
 if(mode!=='calendar'){
  first+=n*span;
  selected=Math.max(minScheduleDay,Math.min(maxScheduleDay,first+offset));
 }else selected=Math.min(monthFirst(selected,n)+offset,monthFirst(selected,n+1)-1);
 periodAnchor={selected,first,offset};
 draw();
}
function defaultDay(){return mode==='calendar'||(selected>=first&&selected<first+span)?selected:Math.max(first,minScheduleDay)}
document.addEventListener('click',e=>{
 if(saving){e.preventDefault();return}
 const b=e.target.closest('button');
 if(!b){
  if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)requestClose()}
  if(e.target.closest('.track')){
   const track=e.target.closest('.track'),rect=track.getBoundingClientRect();
   if(e.detail&&(!cellPress||cellPress.track!==track||Math.hypot(e.clientX-cellPress.x,e.clientY-cellPress.y)>cellPress.threshold))return;
   const day=first+Math.floor(span*(e.clientX-rect.left)/rect.width);
   if(day>=first&&day<first+span&&validScheduleDay(day))edit(0,day,track.dataset.phase);
  }
  return
 }
 const {view,date,toggle,edit:id,action}=b.dataset;
 if(view)return changeView(view);
 if(date!==undefined){
  if(!validScheduleDay(+date))return;
  periodAnchor=null;selected=+date;
  if(mode!=='calendar')changeView('calendar');else draw();
  return
 }
 if(toggle!==undefined){if(folded.has(+toggle))folded.delete(+toggle);else folded.add(+toggle);draw();return}
 if(id)return edit(+id);
 switch(action){
  case 'today':periodAnchor=null;selected=TODAY;first=monday(TODAY);draw();break;
  case 'prev':updatePeriod(-1);break;
  case 'next':updatePeriod(1);break;
  case 'add':edit(0,defaultDay());break;
  case 'close':requestClose();break;

  case 'finish':$('#pct').value=100;recalc();break;
  case 'align':{
   const date=recalc().proposal.after,fields=$('#form').elements;
   fields.start.value=iso(date);fields.end.value=iso(date+Math.max(1,Number(fields.duration.value))-1);recalc();break}
  case 'delete':removeTask();break;
  case 'help':showHelp();break;
  case 'reload':refresh();break;
  case 'exit':window.requestScheduleClose();break;
  case "unfilter":crew="";draw();break;
  case "overview":showOverview(b.classList.contains("overdue"));break;
  case 'upcoming':periodAnchor=null;selected=+b.dataset.jump;first=monday(selected);folded.clear();draw();break;
  case 'jump':periodAnchor=null;selected=+b.dataset.jump;first=monday(selected);crew='';folded.clear();modal.close();draw();break;
  case 'discardReload':confirmBox('Загрузить новую версию?', 'Несохранённые изменения формы будут потеряны.', 'Обновить',()=>{modal.close();refresh()});break;
 }
});
modal.addEventListener('cancel',e=>{e.preventDefault();requestClose()});
modal.addEventListener('close',()=>{if(!modal.open)modal.innerHTML=''});
app.addEventListener('change',e=>{
 if(e.target.id==='crew'){crew=e.target.value;draw()}
 if(e.target.id==='span'){
  manualSpan=true;periodAnchor=null;span=+e.target.value;first=monday(selected);draw();
 }
});
small.addEventListener('change',()=>{
 if(!manualSpan){
  span=small.matches?7:14;first=monday(selected);
  if(mode!=='calendar')periodAnchor=null;
 }
 draw();
});

// Drag the timeline itself independently from dragging a task. Build a temporary
// date buffer on both sides so every pixel follows the pointer, even when the
// selected period initially fits the entire desktop width. All filtered task
// rows stay fixed; bars appear as their dates enter the buffered view. Commit the new window on release.
let wheelPan=null;
function beginTimelinePan(pane){
 const days=pane.querySelector('.days'),label=pane.querySelector('.headlabel');
 if(!days||!label)return null;
 const step=days.getBoundingClientRect().width/span,left=label.getBoundingClientRect().width;
 if(!step||!left)return null;
 const origin=first,offset=defaultDay()-first,oldLeft=pane.scrollLeft;
 const low=Math.max(minScheduleDay-span+1,origin-56),high=Math.min(maxScheduleDay,origin+56);
 const a=low,b=high+span-1,base=(origin-a)*step+oldLeft;
 const visible=filteredScheduleRows();
 const title=$('.switcher h2'),originalLive=title.getAttribute('aria-live');
 const bounded=n=>Math.max(low,Math.min(high,n));
 let displacement=0,provisional=origin;
 pane.classList.add('timeline-panning');
 pane.innerHTML=ganttView(visible,a,b,phaseList(),left+(b-a+1)*step);
 pane.scrollLeft=base;
 title.setAttribute('aria-live','off');
 return {
  pane,step,
  move(px){
   if(!pane.isConnected||first!==origin||saving||modal.open)return false;
   displacement=Math.max((low-origin)*step,Math.min((high-origin)*step,px));
   pane.scrollLeft=base+displacement;
   const next=bounded(origin+Math.round(displacement/step));
   if(next!==provisional){
    provisional=next;
    title.textContent=datedRange(next,next+span-1);
   }
   return true;
  },
  end(commit){
   pane.classList.remove('timeline-panning');
   if(!pane.isConnected||first!==origin)return;
   title.setAttribute('aria-live',originalLive||'polite');
   if(commit&&provisional!==origin){
    periodAnchor=null;first=provisional;
    selected=Math.max(minScheduleDay,Math.min(maxScheduleDay,first+offset));
   }
   draw();
   const fresh=$('.scroll');
   if(fresh)fresh.scrollLeft=oldLeft;
  }
 };
}
function startTimelinePointer(e,pane,threshold){
 const {pointerId,clientX,clientY}=e,touch=e.pointerType==='touch';
 const controller=new AbortController(),options={signal:controller.signal,capture:true};
 let pan=null;
 function cleanup(commit,block){
  controller.abort();cancelDrag=null;
  if(app.hasPointerCapture(pointerId))app.releasePointerCapture(pointerId);
  if(block)suppressDragClick=true;
  if(pan)pan.end(commit);
 }
 function move(v){
  if(v.pointerId!==pointerId)return;
  if(!pane.isConnected||saving||modal.open)return cleanup(false,true);
  const x=v.clientX-clientX,y=v.clientY-clientY;
  if(!pan){
   if(Math.abs(y)>=threshold&&Math.abs(y)*(touch?1.25:1)>=Math.abs(x))return cleanup(false,true);
   if(Math.abs(x)<threshold)return;
   pan=beginTimelinePan(pane);
   if(!pan)return cleanup(false,true);
   if(e.isTrusted)app.setPointerCapture(pointerId);
  }
  if(!pan.move(-x))cleanup(false,true);
 }
 function finish(v){
  if(v.pointerId!==pointerId)return;
  if(pan)move(v);
  if(cancelDrag)cleanup(true,!!pan);
 }
 cancelDrag=()=>cleanup(false,true);
 window.addEventListener('pointermove',move,options);
 window.addEventListener('pointerup',finish,options);
 window.addEventListener('pointercancel',v=>{if(v.pointerId===pointerId)cleanup(false,true)},options);
 app.addEventListener('lostpointercapture',v=>{if(v.pointerId===pointerId)cleanup(false,true)},options);
 // Replacing a focused date button fires element blur in Chromium; only window blur cancels.
 window.addEventListener('blur',cancelDrag,{signal:controller.signal});
 window.addEventListener('resize',cancelDrag,options);
 document.addEventListener('visibilitychange',cancelDrag,options);
 window.addEventListener('keydown',v=>{if(v.key==='Escape'){v.preventDefault();v.stopImmediatePropagation();cleanup(false,true)}},options);
}
function stopWheelPan(commit){
 if(!wheelPan)return;
 const {pan,timer}=wheelPan;wheelPan=null;clearTimeout(timer);pan.end(commit);
}
app.addEventListener('wheel',e=>{
 const pane=e.target.closest('.scroll');
 if(!pane||mode==='calendar'||!ready||saving||modal.open||cancelDrag||e.ctrlKey||e.metaKey)return;
 // A regular vertical mouse wheel navigates dates while hovering the grid.
 // Trackpads with horizontal movement and Shift+wheel keep the same direction.
 // Do not trap page scrolling outside this date pane or Ctrl/Meta+wheel zoom.
 const horizontal=Math.abs(e.deltaX)>=Math.abs(e.deltaY)?e.deltaX:e.deltaY;
 if(!horizontal)return;
 e.preventDefault();
 if(wheelPan&&wheelPan.pan.pane!==pane)stopWheelPan(false);
 if(!wheelPan){
  const pan=beginTimelinePan(pane);
  if(!pan)return;
  wheelPan={pan,px:0,timer:null};
 }
 const w=wheelPan;
 w.px+=horizontal*(e.deltaMode===1?16:e.deltaMode===2?pane.clientWidth:1);
 if(!w.pan.move(w.px))return stopWheelPan(false);
 clearTimeout(w.timer);w.timer=setTimeout(()=>stopWheelPan(true),160);
},{passive:false});
window.addEventListener('blur',()=>stopWheelPan(false));
window.addEventListener('resize',()=>stopWheelPan(false));
document.addEventListener('visibilitychange',()=>stopWheelPan(false));

// A drag may end on an empty cell, a re-rendered row or the newly opened dialog.
// Ignore only its compatibility click. A new press or keyboard activation is independent.
let cancelDrag=null,suppressDragClick=false,cellPress=null;
window.addEventListener('click',e=>{
 if(suppressDragClick&&e.detail>0){e.preventDefault();e.stopImmediatePropagation()}
},true);
window.addEventListener('pointerdown',e=>{
 suppressDragClick=false;cellPress=null;
 if(wheelPan){stopWheelPan(true);suppressDragClick=true;return}
 if(cancelDrag){cancelDrag();return}
 if(!ready||saving||e.button!==0||!e.isPrimary||!app.contains(e.target))return;
 const touch=e.pointerType==='touch',threshold=touch?10:5;
 const bar=e.target.closest('[data-bar]');
 if(!bar){
  const track=e.target.closest('.track'),dateHeader=e.target.closest('.days');
  if(track)cellPress={track,x:e.clientX,y:e.clientY,threshold};
  if(track||dateHeader){
   const pane=e.target.closest('.scroll');
   if(pane)startTimelinePointer(e,pane,threshold);
  }
  return;
 }
 const t=getRow(bar.dataset.bar);
 if(!t||isClosed(t))return;
 const track=bar.closest('.track'),rect=track.getBoundingClientRect();
 if(!rect.width)return;
 const resizing=!touch&&!!e.target.closest('.resize');
 const {pointerId,clientX,clientY}=e,origin=clientX-rect.left;
 const {left,width,opacity}=bar.style;
 const controller=new AbortController(),options={signal:controller.signal,capture:true};
 let tip,delta=0,last=e;
 function cleanup(){
  controller.abort();
  cancelDrag=null;
  if(bar.hasPointerCapture(pointerId))bar.releasePointerCapture(pointerId);
  if(tip){
   tip.remove();bar.classList.remove('dragging');
   Object.assign(bar.style,{left,width,opacity});
  }
 }
 function cancel(){suppressDragClick=true;cleanup()}
 function preview(v){
  if(v.pointerId!==pointerId)return;
  if(!bar.isConnected||!ready||saving||modal.open)return cancel();
  last=v;
  const dx=Math.abs(v.clientX-clientX),dy=Math.abs(v.clientY-clientY);
  if(!tip){
   if(dy>=threshold&&dy*(touch?1.25:1)>=dx)return cancel();
   if(dx<threshold)return;
   tip=document.createElement('span');tip.className='dragtip';
   document.body.append(tip);bar.classList.add('dragging');
  }
  // Compute in track coordinates so horizontal scrolling does not lose days.
  const current=track.getBoundingClientRect();
  if(!current.width)return cancel();
  const days=(v.clientX-current.left-origin)*span/current.width;
  const min=resizing?t.start-t.end:minScheduleDay-t.start;
  delta=Math.max(min,Math.min(maxScheduleDay-t.end,Math.sign(days)*Math.round(Math.abs(days))));
  const start=t.start+(resizing?0:delta),end=t.end+delta;
  const from=Math.max(first,Math.min(first+span,start)),to=Math.min(first+span-1,end);
  bar.style.opacity=to<from?'0':opacity;
  bar.style.left=(from-first)*100/span+'%';
  bar.style.width=Math.max(0,to-from+1)*100/span+'%';
  const date=y(start)===y(end)?range(start,end):dm(start)+' '+y(start)+' – '+dm(end)+' '+y(end);
  tip.textContent=(resizing?'Срок · ':'Перенос · ')+date+' · '+nDays(end-start+1);
  const {offsetWidth:w,offsetHeight:h}=tip;
  tip.style.left=Math.max(8,Math.min(innerWidth-w-8,v.clientX-w/2))+'px';
  tip.style.top=Math.max(8,Math.min(innerHeight-h-8,v.clientY-h-(touch?48:14)))+'px';
 }
 function finish(v){
  if(v.pointerId!==pointerId)return;
  preview(v);
  if(!cancelDrag)return;
  suppressDragClick=!!tip;
  cleanup();
  if(!delta||getRow(t.id)!==t||isClosed(t))return;
  const item={...t,start:t.start+(resizing?0:delta),end:t.end+delta};
  const proposal=propose(rows,item);
  if(proposal.error||proposal.clashes?.length||proposal.shifted?.length)edit(t.id,selected,t.phase,item);
  else applyEdit(item,proposal,'Новые даты · '+range(item.start,item.end))
 }
 // Synthetic events do not have a live pointer to capture.
 if(e.isTrusted)bar.setPointerCapture(pointerId);
 cancelDrag=cancel;
 window.addEventListener('pointermove',preview,options);
 window.addEventListener('pointerup',finish,options);
 window.addEventListener('scroll',()=>{if(tip)preview(last)},options);
 window.addEventListener('pointercancel',v=>{if(v.pointerId===pointerId)cancel()},options);
 bar.addEventListener('lostpointercapture',v=>{if(v.pointerId===pointerId)cancel()},options);
 // Element focus changes on press must not cancel the gesture.
 window.addEventListener('blur',cancel,{signal:controller.signal});
 window.addEventListener('resize',cancel,options);
 document.addEventListener('visibilitychange',cancel,options);
 window.addEventListener('keydown',v=>{
  if(v.key==='Escape'){v.preventDefault();v.stopImmediatePropagation();cancel()}
 },options);
},true);
