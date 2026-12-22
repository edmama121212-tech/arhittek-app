// The planned reporting structure is independent of employee permissions, salaries and project assignments.
;(()=>{
  'use strict';
  const group=document.getElementById('studio-org'), root=document.getElementById('org-structure');
  if(!group||!root)return;
  const chart=root.querySelector('#org-chart'), status=root.querySelector('#org-status'), stats=root.querySelector('#org-stats'), refresh=root.querySelector('#org-refresh');
  const CEO=['ceo','Генеральный директор'];
  const branches=[
    {title:'Коммерческий блок',color:'commercial',lead:['commercial-director','Коммерческий директор'],departments:[
      {title:'Маркетинг',lead:['marketing-lead','Руководитель маркетинга'],roles:[['smm','SMM-специалист'],['ads','Специалист по рекламе'],['seo','SEO-специалист'],['content','Контент-мейкер'],['leads','Специалист по лидогенерации']]},
      {title:'Продажи',lead:['sales-lead','Руководитель отдела продаж'],roles:[['sales-1','Менеджер по продажам № 1'],['sales-2','Менеджер по продажам № 2'],['client-care','Менеджер по сопровождению клиентов'],['crm','CRM-администратор']]}
    ]},
    {title:'Производственный блок',color:'production',lead:['operations-director','Операционный директор'],departments:[
      {title:'Архитектура',lead:['architecture-lead','Главный архитектор'],roles:[['architect-1','Архитектор № 1'],['architect-2','Архитектор № 2'],['architect-3','Архитектор № 3'],['structural','Инженер-конструктор'],['mep','Инженер инженерных систем'],['bim','BIM-специалист / чертёжник'],['exterior-visual','3D-визуализатор'],['catalog','Специалист по готовым проектам']]},
      {title:'Дизайн интерьера',lead:['interior-lead','Главный дизайнер'],roles:[['interior-1','Дизайнер интерьера № 1'],['interior-2','Дизайнер интерьера № 2'],['interior-visual','3D-визуализатор интерьера'],['interior-drafts','Чертёжник'],['interior-procurement','Комплектатор'],['author-supervision','Специалист авторского надзора']]},
      {title:'Строительство и ремонт',lead:['construction-lead','Руководитель строительства'],roles:[['construction-pm','Руководитель проектов'],['foreman-1','Прораб № 1'],['foreman-2','Прораб № 2'],['estimator','Сметчик'],['supply','Снабженец'],['crew-lead','Руководитель рабочих бригад / субподрядчиков']]}
    ]},
    {title:'Финансы и администрация',color:'finance',lead:['finance-director','Финансово-административный директор'],departments:[
      {title:'Финансы',roles:[['accountant','Главный бухгалтер'],['financial-analyst','Финансовый аналитик'],['management-accounting','Специалист по управленческому учёту']]},
      {title:'Администрация',roles:[['hr','HR-менеджер'],['office','Офис-менеджер'],['lawyer','Юрист'],['records','Делопроизводитель']]}
    ]},
    {title:'IT и автоматизация',color:'digital',lead:['it-lead','Руководитель IT и цифровых продуктов'],departments:[
      {title:'Цифровые продукты',roles:[['developer','Разработчик приложения и сайта'],['automation','Специалист по автоматизации и ИИ'],['sysadmin','Администратор информационных систем'],['it-support','Специалист технической поддержки']]}
    ]},
    {title:'Контроль качества',color:'quality',lead:['quality-lead','Руководитель контроля качества'],departments:[
      {title:'Независимый контроль',roles:[['architecture-review','Специалист по проверке архитектурных проектов'],['interior-review','Специалист по проверке дизайн-проектов'],['site-supervision','Инженер технического надзора'],['complaints','Специалист по работе с рекламациями']]}
    ]}
  ];
  const slots=[CEO,...branches.flatMap(b=>[b.lead,...b.departments.flatMap(d=>[...(d.lead?[d.lead]:[]),...d.roles])])];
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
    const empty=node('option','', 'Вакансия — назначить');empty.value='';select.append(empty);
    for(const employee of people){
      const option=node('option','',employee.name+(employee.role?' · '+employee.role:''));
      option.value=employee.id;select.append(option);
    }
    if(selected&&!people.some(e=>e.id===selected)){
      const opt=node('option','','Сотрудник недоступен в списке');opt.value=selected;opt.disabled=true;select.append(opt);
    }
    select.value=selected||'';select.disabled=pending||!!reading;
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
    stats.textContent=filled+' из '+slots.length+' должностей занято · '+(slots.length-filled)+' вакансий';
    const tree=node('div','org-tree');
    const executive=node('div','org-executive');executive.append(slotCard(CEO,people,true));tree.append(executive);
    const blocks=node('div','org-branches');
    for(const b of branches){
      const branch=node('section','org-branch org-'+b.color);
      const heading=node('h3','org-branch-title',b.title);branch.append(heading,slotCard(b.lead,people,true));
      const departments=node('div','org-departments');
      for(const d of b.departments){
        const department=node('section','org-department');
        department.append(node('h4','org-department-title',d.title));
        if(d.lead)department.append(slotCard(d.lead,people,true));
        const roles=node('div','org-roles');
        for(const r of d.roles)roles.append(slotCard(r,people));
        department.append(roles);departments.append(department);
      }
      branch.append(departments);blocks.append(branch);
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
