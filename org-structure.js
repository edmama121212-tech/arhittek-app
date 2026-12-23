// The planned reporting structure is independent of employee permissions, salaries and project assignments.
;(()=>{
  'use strict';
  const group=document.getElementById('studio-org'), root=document.getElementById('org-structure');
  if(!group||!root)return;
  const chart=root.querySelector('#org-chart'), status=root.querySelector('#org-status'), stats=root.querySelector('#org-stats'), refresh=root.querySelector('#org-refresh');
  const CEO=['ceo','Генеральный директор'];
  // Keep the existing RPC slot keys. Retired planning slots remain stored server-side
  // so reducing the chart never destroys an owner's earlier appointments.
  const branches=[
    {title:'Продажи и маркетинг',color:'commercial',roles:[
      ['marketing-lead','Маркетолог / реклама'],['smm','SMM-специалист'],
      ['sales-1','Менеджер продаж 1'],['sales-2','Менеджер продаж 2']
    ]},
    {title:'Проектирование',color:'production',roles:[
      ['architect-1','Архитектор 1'],['architect-2','Архитектор 2'],
      ['structural','Инженер-конструктор'],['catalog','3D / каталог'],
      ['interior-1','Дизайнер 1'],['interior-2','Дизайнер 2']
    ]},
    {title:'Строительство',color:'construction',roles:[
      ['foreman-1','Прораб 1'],['foreman-2','Прораб 2'],['estimator','Сметчик / снабжение']
    ]},
    {title:'Финансы',color:'finance',roles:[['accountant','Бухгалтер']]}
  ];
  const slots=[CEO,...branches.flatMap(b=>b.roles)];
  let actor=null, assignments=null, reading=null, pending=false, generation=0, peopleSignature='';
  function owner(){return typeof isOwner==='function'&&isOwner()&&typeof session!=='undefined'&&!!session?.token;}
  function current(token,g){return owner()&&session.token===token&&actor===token&&generation===g;}
  function node(tag,cls,content){const el=document.createElement(tag);if(cls)el.className=cls;if(content!==undefined)el.textContent=content;return el;}
  function staff(){
    if(!owner())return [];
    return (state.employees||[]).filter(e=>e&&typeof e.id==='string'&&e.name&&e.active!==false&&!e.deleted_at)
      .slice().sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id));
  }
  function message(text,kind=''){status.textContent=text;status.dataset.kind=kind;}
  function clear(){
    generation++; actor=null;assignments=null;reading=null;pending=false;peopleSignature='';
    chart.replaceChildren();stats.textContent='';message('');refresh.disabled=true;
  }
  function reset(){clear();group.open=false;}
  function validated(payload){
    const map=payload?.assignments;
    if(!map||Array.isArray(map)||typeof map!=='object')throw Error('Некорректный ответ');
    const result={};
    for(const [id] of slots){
      if(!Object.prototype.hasOwnProperty.call(map,id)||!(map[id]===null||typeof map[id]==='string'&&map[id].length>0))throw Error('Некорректное назначение');
      result[id]=map[id];
    }
    return result;
  }
  function slotCard(slot,people,lead=false){
    const [id,title]=slot, selected=assignments[id];
    const card=node('div','org-slot'+(lead?' org-slot-lead':''));
    card.dataset.filled=String(selected!==null);
    const label=node('label','org-role',title);
    label.htmlFor='org-slot-'+id;
    const select=node('select','org-picker');select.id=label.htmlFor;select.dataset.orgSlot=id;
    const empty=node('option','', 'Вакансия');empty.value='';select.append(empty);
    for(const employee of people){
      const option=node('option','',employee.name);
      option.value=employee.id;option.title=employee.role?employee.name+' · '+employee.role:employee.name;select.append(option);
    }
    if(selected&&!people.some(e=>e.id===selected)){
      const opt=node('option','','Сотрудник недоступен в списке');opt.value=selected;opt.disabled=true;select.append(opt);
    }
    select.value=selected||'';select.disabled=pending||!!reading;
    select.title=people.find(e=>e.id===selected)?.name||'Вакансия';
    select.setAttribute('aria-label',title);
    card.append(label,select);
    return card;
  }
  function render(focusId){
    if(!owner()||actor!==session.token){clear();return;}
    if(!assignments){chart.replaceChildren();stats.textContent='';return;}
    const people=staff();
    peopleSignature=JSON.stringify(people.map(e=>[e.id,e.name,e.role]));
    const filled=slots.filter(([k])=>assignments[k]!==null).length;
    stats.textContent='Занято '+filled+' из '+slots.length+' · Вакансий '+(slots.length-filled);
    const tree=node('div','org-tree');
    const executive=node('div','org-executive');executive.append(slotCard(CEO,people,true));tree.append(executive);
    const blocks=node('div','org-branches');
    for(const b of branches){
      const branch=node('section','org-branch org-'+b.color);
      const heading=node('h3','org-branch-title',b.title);
      branch.append(heading);
      const roles=node('div','org-roles');
      for(const r of b.roles)roles.append(slotCard(r,people));
      branch.append(roles);blocks.append(branch);
    }
    tree.append(blocks);chart.replaceChildren(tree);
    refresh.disabled=pending||!!reading;
    if(focusId&&group.open)document.getElementById('org-slot-'+focusId)?.focus({preventScroll:true});
  }
  function disableControls(disabled){
    refresh.disabled=disabled;
    for(const el of chart.querySelectorAll('select'))el.disabled=disabled;
  }
  async function load(){
    if(!owner()){clear();return;}
    if(actor!==session.token){clear();actor=session.token;}
    if(reading||pending)return reading;
    const token=actor,g=generation;
    disableControls(true);message('Загрузка оргструктуры…');
    const task=(async()=>{
      try{
        const {data,error}=await sb.rpc('get_org_assignments',{});
        if(!current(token,g))return;
        if(error)throw error;
        assignments=validated(data);message('');
      }catch(err){
        if(!current(token,g))return;
        assignments=null;message('Не удалось загрузить оргструктуру. Повторите загрузку.','error');
      }finally{
        if(current(token,g)){
          reading=null;render();refresh.disabled=false;
        }
      }
    })();
    reading=task;
    return task;
  }
  async function assign(select){
    if(!owner()||actor!==session.token||!assignments||pending||reading){if(assignments&&owner())render();else clear();return;}
    const id=select.dataset.orgSlot;
    if(!slots.some(([k])=>k===id))return;
    const value=select.value||null,expected=assignments[id];
    if(value===expected)return;
    if(value!==null&&!staff().some(e=>e.id===value)){render(id);message('Выберите действующего сотрудника.','error');return;}
    const token=actor,g=generation;
    pending=true;disableControls(true);message('Сохранение назначения…');
    try{
      const {data,error}=await sb.rpc('save_org_assignment',{p_slot:id,p_employee_id:value,p_expected_employee_id:expected});
      if(!current(token,g))return;
      if(error)throw error;
      if(data?.saved!==true&&data?.conflict!==true)throw Error('Сохранение не подтверждено');
      assignments=validated(data);
      message(data.conflict?'Назначение изменилось на другом устройстве. Загружено актуальное состояние.':'Назначение сохранено.',data.conflict?'error':'success');
    }catch(err){
      if(current(token,g))message('Не удалось подтвердить сохранение. Нажмите «Обновить» перед повтором.','error');
    }finally{
      if(current(token,g)){pending=false;render(id);}
    }
  }
  function refreshEmployees(){
    if(!owner()){clear();return;}
    if(!group.open)return;
    if(actor!==session.token||!assignments){void load();return;}
    if(reading||pending)return;
    const signature=JSON.stringify(staff().map(e=>[e.id,e.name,e.role]));
    if(signature!==peopleSignature){void load();}
  }
  group.addEventListener('toggle',()=>{if(group.open)void load();});
  refresh.addEventListener('click',()=>void load());
  chart.addEventListener('change',e=>{const el=e.target.closest('select[data-org-slot]');if(el)void assign(el);});
  document.getElementById('openOrgStructureBtn')?.addEventListener('click',()=>{
    if(!owner())return;
    document.getElementById('settingsBtn')?.click();
    group.hidden=false;group.open=true;void load();
    requestAnimationFrame(()=>group.scrollIntoView({block:'start'}));
  });
  document.getElementById('settingsBtn')?.addEventListener('click',()=>{if(group.open&&owner())void load();});
  window.ARHITTEKOrgStructure={refreshEmployees,reset};
})();
