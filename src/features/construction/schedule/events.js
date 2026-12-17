function changeView(view){
 if(view===mode)return;
 mode=view;
 if(mode==='gantt'&&(selected<first||selected>=first+span))first=monday(selected);
 draw()
}
function updatePeriod(n){
 if(mode==='gantt'){
  first+=n*span;selected+=n*span;
  if(selected<first||selected>first+span-1)selected=first;
 }else selected=Math.min(monthFirst(selected,n)+num(selected)-1,monthFirst(selected,n+1)-1);
 draw();
}
function defaultDay(){return mode==='calendar'||(selected>=first&&selected<first+span)?selected:first}
let blockClick=false;
document.addEventListener('click',e=>{
 if(saving){e.preventDefault();return}
 if(blockClick){blockClick=false;return}
 const b=e.target.closest('button');
 if(!b){
  if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)requestClose()}
  if(e.target.closest('.track')){
   const track=e.target.closest('.track'),rect=track.getBoundingClientRect();
   edit(0,first+Math.min(span-1,Math.floor(span*(e.clientX-rect.x)/rect.width)),track.dataset.phase);
  }
  return
 }
 const {view,date,toggle,edit:id,action}=b.dataset;
 if(view)return changeView(view);
 if(date!==undefined){selected=+date;if(mode==='gantt')changeView('calendar');else draw();return}
 if(toggle!==undefined){if(folded.has(+toggle))folded.delete(+toggle);else folded.add(+toggle);draw();return}
 if(id)return edit(+id);
 switch(action){
  case 'today':selected=TODAY;first=monday(TODAY);draw();break;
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
  case 'jump':selected=+b.dataset.jump;first=monday(selected);crew='';folded.clear();modal.close();draw();break;
  case 'discardReload':confirmBox('Загрузить новую версию?', 'Несохранённые изменения формы будут потеряны.', 'Обновить',()=>{modal.close();refresh()});break;
 }
});
modal.addEventListener('cancel',e=>{e.preventDefault();requestClose()});
modal.addEventListener('close',()=>{if(!modal.open)modal.innerHTML=''});
app.addEventListener('change',e=>{
 if(e.target.id==='crew')crew=e.target.value;
 if(e.target.id==='span'){span=+e.target.value;first=monday(selected)}
 draw();
});
app.addEventListener('pointerdown',e=>{
 const bar=e.target.closest('[data-bar]');if(!ready||saving||!bar||e.button!==0||e.pointerType==='touch')return;
 const t=getRow(bar.dataset.bar),size=bar.parentElement.getBoundingClientRect().width/span;
 if(!t||isClosed(t))return;
 const x=e.clientX,resizing=e.target.classList.contains('resize'),w=bar.getBoundingClientRect().width;
 let dx=0,tip,drag=false;
 function move(v){
  if(!drag&&Math.abs(v.clientX-x)<5)return;
  drag=true;dx=Math.round((v.clientX-x)/size);
  if(resizing)dx=Math.max(t.start-t.end,dx);
  if(!tip){tip=document.createElement('span');tip.className='dragtip';document.body.append(tip);bar.classList.add('dragging')}
  if(resizing)bar.style.width=Math.max(24,w+size*dx)+'px';
  else bar.style.transform=`translateX(${dx*size}px)`;
  tip.textContent=range(t.start+(resizing?0:dx),t.end+dx);
  tip.style.left=`${Math.max(60,Math.min(innerWidth-60,v.clientX))}px`;tip.style.top=`${v.clientY-45}px`
 }
 function finish(v){
  window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',finish);window.removeEventListener('blur',finish);
  if(!drag)return;
  tip?.remove();bar.style.transform='';bar.style.width='';bar.classList.remove('dragging');
  blockClick=true;setTimeout(()=>{blockClick=false},50);
  if(!dx||v.type!=='pointerup'||!bar.isConnected||saving)return;
  const item={...t,start:t.start+(resizing?0:dx),end:t.end+dx};
  const proposal=propose(rows,item);
  if(proposal.error||proposal.clashes?.length||proposal.shifted?.length)edit(t.id,selected,t.phase,item);
  else applyEdit(item,proposal,'Новые даты · '+range(item.start,item.end))
 }
 window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);window.addEventListener('blur',finish)
});
small.addEventListener('change',()=>{span=small.matches?7:14;first=monday(selected);draw()});
