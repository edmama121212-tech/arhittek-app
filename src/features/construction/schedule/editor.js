function heading(title,action='close'){
 return `<div class="modalHead"><h2 id="modalName">${title}</h2>${btn(action,ic('close',20),'icon','Закрыть')}</div>`
}
function confirmBox(title,description,ok,accept){
 ask.innerHTML=`<div class="confirm"><h2 id="qtitle">${esc(title)}</h2><p>${esc(description)}</p><div class="actions">${btn('no','Отмена','outline')}${btn('yes',ok,'primary')}</div></div>`;
 ask.querySelector('[data-action="no"]').onclick=()=>ask.close();
 ask.querySelector('[data-action="yes"]').onclick=()=>{ask.close();accept()};
 ask.showModal();
}
let draft,initial;
const dayInput=(k,title,d)=>`<label>${title}<input type="date" name="${k}" required value="${iso(d)}" min="1900-01-01" max="2200-12-31"></label>`;
function edit(id=0,day=selected,phase=null,patch){
 if(!ready||saving)return;
 const existing=getRow(id);
 if(existing&&isClosed(existing))return showDetails(existing);
 if(!editable())return;
 const projectId=existing?.projectId||scope||(writable().length===1?writable()[0].id:'');
 draft=existing?{...existing,...patch}:{id:++sequence, localId:randomId(),projectId,title:'',phase:phase||'',crew:crew||'',zone:'',start:day,end:day,pct:0,time:'09:00',prev:null,note:''};
 const t=draft;
 modal.innerHTML=`<form id="form">${heading(existing?'Карточка работы':'Новая работа')}
 <div class="panelbody">
 <label>Объект<span class="select"><select name="site" required ${existing||scope?'disabled':''}>${option('','Выберите объект',t.projectId)}${writable().map(p=>option(p.id,p.name,t.projectId)).join('')}</select>${ic('down',15)}</span></label>
 <label>Название работы<input list="suggested" id="name" name="title" value="${esc(t.title)}" maxlength="100" placeholder="Например, монтаж дверей" required></label>
 <datalist id="suggested"></datalist>
 <label>Этап<input name="phase" maxlength="160" required list="phaseNames" placeholder="Выберите или введите этап" value="${esc(t.phase)}"></label><datalist id="phaseNames"></datalist>
 <div class="two"><label>Бригада<input name="crew" required maxlength="60" placeholder="Выберите или введите" list="teams" value="${esc(t.crew)}"></label><label>Помещение<input name="zone" maxlength="60" placeholder="Весь дом" value="${esc(t.zone)}"></label></div>
 <datalist id="teams">${teams().map(k=>option(k,k)).join('')}</datalist>
 <div class="two">${dayInput('start','Начало',t.start)}${dayInput('end','Окончание',t.end)}</div>
 <div class="two"><label>Время начала<input required name="time" type="time" value="${t.time}"></label>
 <label>Длительность, дней<input name="duration" type="number" min="1" max="109500" required value="${t.end-t.start+1}"></label></div>
 <label>Начать после<span class="select"><select name="prev">${option('','Без привязки',t.prev)}</select>${ic('down',15)}</span></label>
 <div class="pwrap"><label for="pct">Готовность <b id="percent">${t.pct}%</b></label><div class="progressfield"><input name="pct" id="pct" type="range" min="0" max="100" step="1" value="${t.pct}">${btn('finish',ic('check',15)+'Готово','outline')}</div></div>
 <label>Примечание<textarea name="note" rows="2" maxlength="1000" placeholder="Поставка, приёмка, причина задержки…">${esc(t.note)}</textarea></label>
 <div id="writeError" class="notice bad" hidden role="alert"></div>
 <div id="effects" aria-live="polite"></div></div>
 <div class="actions">${existing?btn('delete',ic('trash'),'icon danger','Удалить работу'):''}<div class="push"></div>${btn('close','Отмена','outline')}<button type="submit" class="primary" id="save">Сохранить</button></div></form>`;
 const f=$('#form'),fields=f.elements;
 function setChoices(){
  const pid=fields.site.value;
  const phases=phaseList(pid);
  const own=rows.filter(r=>r.projectId===pid);
  $('#phaseNames').innerHTML=phases.map(k=>option(k,k)).join('');
  if(!fields.phase.value&&pid)fields.phase.value=phases[0]||'Основные работы';
  const excluded=linked(own,t.id);
  fields.prev.innerHTML=option('','Без привязки',t.prev)+own.filter(v=>!excluded.has(v.id)).sort(byStart).map(v=>option(v.id,`${v.title} · до ${dm(v.end)} ${y(v.end)}`,t.prev)).join('');
  $('#suggested').innerHTML=[...new Set([...own.map(v=>v.title),...phases,...suggestions])].map(k=>option(k,k)).join('');
 }
 setChoices();
 f.addEventListener('input',e=>{
  const k=e.target.name;
  if(k==='site')setChoices();
  let start=dayOf(fields.start.value),end=dayOf(fields.end.value),n=Number(fields.duration.value);
  if(k==='start'&&isFinite(start)&&n>0&&n<=109500)fields.end.value=iso(start+n-1);
  if(k==='duration'&&isFinite(start)&&n>0&&n<=109500&&Number.isInteger(n))fields.end.value=iso(start+n-1);
  if(k==='end'&&isFinite(start)&&isFinite(end))fields.duration.value=end-start+1;
  if(k==='crew'||k==='title'||k==='phase')e.target.setCustomValidity('');
  recalc();
 });
 f.onsubmit=e=>{
  e.preventDefault();
  if(saving)return;
  for(const k of ['title','crew','phase'])if(!fields[k].value.trim()){fields[k].setCustomValidity('Заполните поле');fields[k].reportValidity();return}
  const {item,proposal}=recalc();if(!proposal||proposal.error)return;
  const apply=()=>{applyEdit(item,proposal,existing?'Работа обновлена':'Работа добавлена')};
  if(proposal.shifted.length||proposal.clashes.length){
   const parts=proposal.shifted.map(v=>`«${v.after.title}» — ${range(v.after.start,v.after.end)}.`);if(proposal.clashes.length)parts.push('Совпадение у бригады. '+proposal.clashes.slice(0,4).map(({a,b,start,end})=>a.crew+' · '+projectName(b)+' · '+b.title+' · '+range(start,end)).join('. '));
   confirmBox('Сохранить изменения?',parts.join(' '),'Сохранить',apply)
  }else apply();
 };
 recalc();initial=JSON.stringify([...new FormData(f)]);
 modal.showModal();modal.scrollTop=0;$('.panelbody').scrollTop=0;
 if(!existing&& !small.matches)fields.title.focus();
}
function recalc(){
 const r=Object.fromEntries(new FormData($('#form')));
 const item={id:draft.id,localId:draft.localId,projectId:$('#form').elements.site.value,title:r.title.trim(),crew:r.crew.trim(),zone:r.zone.trim()||'Весь дом',phase:r.phase.trim(),start:dayOf(r.start),end:dayOf(r.end),time:r.time,prev:r.prev?+r.prev:null,pct:+r.pct,note:r.note.trim()};
 const proposal=propose(rows,item),box=$('#effects');
 $('#percent').textContent=item.pct+'%';
 let html='';
 if(proposal.error){
  html=`<div class="notice bad">${esc(proposal.error)}${proposal.after?btn('align',`Начать ${dm(proposal.after)}`,'align'):''}</div>`;
 }else{
  if(proposal.shifted.length)html+=`<div class="notice blue"><b>Перенос связанных работ</b>${proposal.shifted.map(({before,after})=>`<div>${esc(after.title)} · ${range(before.start,before.end)} → <strong>${range(after.start,after.end)}</strong></div>`).join('')}</div>`;
  if(proposal.clashes.length)html+=`<div class="notice bad"><b>Бригада занята в те же дни</b>${proposal.clashes.map(({a,b,start,end})=>`<div>${esc(a.crew)} · ${esc(projectName(b))} · ${range(start,end)} · «${esc(b.title)}»</div>`).join('')}</div>`;
 }
 box.innerHTML=html;box.hidden=!html;$('#save').disabled=!!proposal.error;
 $('#save').textContent=proposal.shifted?.length?'Согласовать перенос':'Сохранить';
 return {item,proposal};
}
function requestClose(){
 if(saving)return;
 if($('#form')&&initial!==JSON.stringify([...new FormData($('#form'))])){
  confirmBox('Закрыть без сохранения?','Внесённые изменения будут потеряны.','Закрыть',()=>modal.close());
 }else modal.close()
}
