// One keyboard boundary for custom sheets. Native <dialog> windows retain their own lifecycle.
(()=>{
'use strict';
const selector='.sheet-overlay,#invoiceSheetOverlay,#cardEditorOverlay,#cardViewerOverlay';
const controls='button,input:not([type="hidden"]),textarea,select,summary,a[href],iframe,[tabindex],[contenteditable="true"]';
const dismiss='.sheet-close,#cashInvoiceClose,#cashBalanceCancel,#journalCancel,[data-close],button[onclick="closeCardEditor()"],button[onclick="closeCardViewer()"]';
const stack=[];
const masked=new Set();
let trigger=null;
const visible=el=>el?.isConnected && !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden';
const eligible=el=>visible(el)&&!el.matches(':disabled')&&!el.closest('[inert]');
const tabStops=el=>Array.from(el.querySelectorAll(controls)).filter(node=>node.tabIndex>=0&&eligible(node));
const focus=el=>el?.focus({preventScroll:true});
function setBackground(layer){
  const next=new Set();
  if(layer){
    for(let n=layer;n&&n!==document.body;n=n.parentElement){
      for(const sibling of n.parentElement.children){
        if(sibling!==n&&!sibling.matches('script,style,link,#toast,dialog')&&(!sibling.inert||masked.has(sibling)))next.add(sibling);
      }
    }
  }
  for(const node of masked)if(!next.has(node)){node.inert=false;masked.delete(node);}
  for(const node of next)if(!masked.has(node)){node.inert=true;masked.add(node);}
}
function prepare(layer){
  const dialog=layer.querySelector('[role="dialog"]')||layer;
  dialog.setAttribute('role','dialog');
  dialog.setAttribute('aria-modal','true');
  const labelledBy=dialog.getAttribute('aria-labelledby')?.split(/\s+/).some(id=>document.getElementById(id));
  if(!dialog.hasAttribute('aria-label')&&!labelledBy){
    const name=dialog.querySelector('.sheet-title span,h2,h3,#cardEditorTitle');
    if(name){
      if(!name.id)name.id=layer.id+'-heading';
      dialog.setAttribute('aria-labelledby',name.id);
    }else dialog.setAttribute('aria-label',layer.id==='cardViewerOverlay'?'Просмотр проекта':'Окно приложения');
  }
  if(!dialog.hasAttribute('tabindex'))dialog.tabIndex=-1;
  for(const btn of layer.querySelectorAll('.sheet-close'))if(!btn.hasAttribute('aria-label'))btn.setAttribute('aria-label','Закрыть');
  // Returning from a nested panel keeps the original position, opening a new sheet starts at its title.
  for(const sheet of layer.querySelectorAll('.sheet'))sheet.scrollTop=0;
}
function sync(){
  const old=stack.at(-1), active=document.activeElement;
  const open=Array.from(document.querySelectorAll(selector)).filter(visible);
  for(let i=stack.length-1;i>=0;i--){
    if(!open.includes(stack[i].layer))stack.splice(i,1);
  }
  for(const layer of open)if(!stack.some(entry=>entry.layer===layer)){
    let opener=trigger?.isConnected&&!layer.contains(trigger)?trigger:layer.contains(active)?null:active;
    if(old&&!open.includes(old.layer)&&old.layer.contains(opener))opener=old.opener;
    stack.push({layer,opener:opener===document.body?null:opener});
    prepare(layer);
  }
  const current=stack.at(-1),layer=current?.layer;
  if(old!==current){
    old?.layer.removeAttribute('data-front-sheet');
    layer?.setAttribute('data-front-sheet','');
  }
  setBackground(layer);
  if(old===current||document.documentElement.dataset.access==='locked'||document.querySelector('dialog[open]'))return;
  const returning=old&&!open.includes(old.layer)&&old.opener;
  if(returning&&eligible(returning)&&(!layer||layer.contains(returning))){
    focus(returning);
    if(document.activeElement===returning)return;
  }
  if(layer&&!layer.contains(document.activeElement))focus(layer.querySelector('[role="dialog"]')||layer);
}
document.addEventListener('click',event=>{
  const origin=event.target.closest?.(controls+', [onclick]');
  if(!origin)return;
  trigger=origin;
  // Also remember buttons which Safari does not focus on click.
  setTimeout(()=>{if(trigger===origin)trigger=null;},0);
},true);
function dismissTop(event,layer){
  if(event.repeat)return;
  const close=Array.from(layer.querySelectorAll(dismiss)).find(eligible);
  if(!close)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  // Use the ordinary close path so the draft check and busy guards still run.
  close.click();
}
// The same-origin catalog preview has its own document. Key events cannot bubble
// out of it, so bridge the edges of its tab order to the surrounding controls.
document.getElementById('cardViewerFrame')?.addEventListener('load',event=>{
  const frame=event.currentTarget,doc=frame.contentDocument;
  doc?.addEventListener('keydown',key=>{
    if(key.defaultPrevented||key.isComposing||!['Escape','Tab'].includes(key.key)||doc.querySelector('dialog[open]'))return;
    const layer=stack.at(-1)?.layer;
    if(!layer?.contains(frame)||!visible(layer)||document.querySelector('dialog[open]'))return;
    if(key.key==='Escape')return dismissTop(key,layer);
    const inner=tabStops(doc);
    if(inner.length&&doc.activeElement!==(key.shiftKey?inner[0]:inner.at(-1)))return;
    const outer=tabStops(layer),index=outer.indexOf(frame);
    if(index===-1||outer.length<2)return;
    key.preventDefault();
    outer[(index+(key.shiftKey?-1:1)+outer.length)%outer.length].focus();
  });
});
document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing||!['Tab','Escape'].includes(event.key))return;
  const layer=stack.at(-1)?.layer;
  if(!layer||!visible(layer)||document.querySelector('dialog[open]'))return;
  if(event.key==='Escape')return dismissTop(event,layer);
  const stops=tabStops(layer), first=stops[0],last=stops.at(-1),active=document.activeElement;
  if(!first||!stops.includes(active)||active===(event.shiftKey?first:last)){
    event.preventDefault();
    event.stopPropagation();
    const target=(event.shiftKey?last:first)||layer;
    target.focus();
  }
},true);
const watch=new MutationObserver(records=>{
  for(const r of records){
    if(r.type==='attributes'&&r.target.matches(selector)||r.type==='childList'&&
      (r.target===document.body&&stack.length||[...r.addedNodes,...r.removedNodes].some(n=>n.matches?.(selector)))){
      sync();
      break;
    }
  }
});
watch.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden']});
sync();
})();
(()=>{
'use strict';
const icons={overview:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',projects:'<path d="M3 8h7l2-3h9v15H3zM7 13h10M7 17h6"/>',construction:'<path d="m3 11 9-8 9 8M5 9v12h14V9M9 21v-7h6v7"/>',finance:'<path d="M4 20h16M6 16v-5M12 16V4M18 16V8"/>',cards:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',more:'<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'};
const svg=n=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[n]||icons.cards}</svg>`;
const nav=document.querySelector('.bottom-nav');
if(nav){const brand=document.createElement('div');brand.className='studio-sidebar-brand';brand.innerHTML='ARHIT<span>TEK</span><small>STUDIO WORKSPACE</small>';nav.prepend(brand);const foot=document.createElement('div');foot.className='sidebar-note';foot.innerHTML='<strong>Пространство вашей студии</strong>Архитектура · Интерьеры · Строительство';nav.append(foot);nav.setAttribute('aria-label','Главная навигация');nav.querySelectorAll('.nav-btn').forEach(b=>{
  const icon=b.querySelector('.nav-icon svg');
  if(icon)icon.outerHTML=svg(b.dataset.view?.replace('view-',''));
  b.setAttribute('role','button');b.tabIndex=0;b.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();b.click();}});
});}
const titles={overview:'Обзор',projects:'Проекты',construction:'Строительство',cards:'Каталог проектов',more:'Инструменты',finance:'Финансы',timesheet:'Команда и выплаты',kp:'Коммерческое предложение',contracts:'Договоры',company:'Реквизиты',object:'Карточка объекта'};
for(const [id,title] of Object.entries(titles)){
  const view=document.getElementById('view-'+id);
  if(!view)continue;
  const head=document.createElement('div');
  head.className='workspace-head';
  const heading=document.createElement('h1');
  heading.textContent=title;
  head.append(heading);
  if(id==='overview'){
    const date=document.createElement('span');
    date.className='workspace-date';
    date.textContent=new Date().toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Moscow'});
    head.append(date);
  }
  view.prepend(head);
}
const overview=document.getElementById('overviewContent');
if(overview){
  const actions=document.createElement('div');
  actions.className='overview-actions';
  actions.innerHTML='<button type="button" class="btn btn-primary" id="premiumNewProject">+ Новый проект</button><button type="button" class="btn btn-secondary" id="premiumOpenPayroll">Выплаты команде</button>';
  document.getElementById('kpiGrid').after(actions);
  document.getElementById('premiumNewProject').onclick=()=>openProjectSheet(null);
  document.getElementById('premiumOpenPayroll').onclick=()=>document.getElementById('openTimesheetBtn').click();
}
const grid=document.querySelector('#view-more > div[style*="display:grid"]');if(grid){grid.classList.add('premium-tool-grid');Object.entries({openKpBtn:'Коммерческие предложения',openContractsBtn:'Договоры',openCompanyBtn:'Реквизиты',openPriceListBtn:'Прайс для клиента',exportXlsxBtn:'Экспорт в Excel',openTimesheetBtn:'Табель и выплаты'}).forEach(([id,text])=>{document.getElementById(id).innerHTML=svg('cards')+text;});}
const toast=document.getElementById('toast');if(toast){toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');}document.querySelectorAll('.sheet-close:not([aria-label])').forEach(b=>b.setAttribute('aria-label','Закрыть'));document.querySelectorAll('.field').forEach(f=>{const l=f.querySelector('label'),i=f.querySelector('input,select,textarea');if(l&&i?.id&&!l.htmlFor)l.htmlFor=i.id;});
const sync=()=>{const active=document.querySelector('.view.active')?.id,fab=document.getElementById('addProjectFab');const create=typeof window.canCreateProjectCard==='function'?window.canCreateProjectCard():!!session?.isAdmin;if(fab)fab.style.display=create&&['view-projects','view-construction'].includes(active)?'':'none';nav?.querySelectorAll('.nav-btn').forEach(b=>{if(b.dataset.view===active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});};const observer=new MutationObserver(sync);document.querySelectorAll('.view').forEach(v=>observer.observe(v,{attributes:true,attributeFilter:['class']}));sync();
const user=document.getElementById('userPill');if(user){user.setAttribute('role','button');if(!user.hasAttribute('aria-label'))user.setAttribute('aria-label','Выйти из аккаунта');user.tabIndex=0;user.setAttribute('data-key-activate','');}
})();

// The contract and its fee rules are one draft. No payment is posted here.
function createContractServices({$,mainLine,coLine,selectTab,refresh,isArchitecture,isInterior}){
  const price=$('pf-price'),box=document.createElement('div');
  box.id='pf-contract-services';
  box.innerHTML=`
    <button id="pf-split-price" type="button" class="team-add-link" aria-expanded="false" aria-controls="pf-parts">+ Разбить на услуги</button>
    <div id="pf-parts" hidden>
      <div class="service-toolbar"><strong>Услуги договора</strong><button type="button" id="pf-merge-price">Без разбивки</button></div>
      <div id="pf-service-list"></div>
      <div class="service-toolbar"><button type="button" id="pf-service-add">+ Добавить услугу</button><button type="button" id="pf-service-team">К гонорарам →</button></div>
    </div>`;
  $('pf-payment-hint').after(box);
  const list=$('pf-service-list'),tabs=$('projectSheetOverlay');
  const label=document.querySelector('label[for="pf-price"]');
  const controls=[mainLine,coLine].map((line,i)=>{
    const key=i?'co':'main',rate=$(i?'pf-co-feepercent':'pf-feepercent'),employee=$(i?'pf-co-employee-fee':'pf-employee-fee');
    const basis=document.createElement('div');
    basis.className='field fee-basis';
    basis.innerHTML='<label for="pf-'+key+'-basis">Расчёт</label><select id="pf-'+key+'-basis"></select>';
    const select=basis.querySelector('select');
    rate.closest('.field').before(basis);
    const fixed=document.createElement('input');
    fixed.type='number';fixed.id='pf-'+key+'-fixed';fixed.min='0.01';fixed.step='0.01';
    fixed.inputMode='decimal';fixed.placeholder='Сумма';fixed.hidden=true;
    rate.inputMode='decimal';rate.after(fixed);
    const all=document.createElement('button');
    all.type='button';all.className='fee-all';all.textContent='100%';all.hidden=true;
    all.title='Начислить всю стоимость услуги';
    all.onclick=()=>{rate.value='100';rate.dispatchEvent(new Event('input',{bubbles:true}));};
    const rateLabel=rate.closest('.field').querySelector('label');
    rateLabel.after(all);
    const personLabel=employee.closest('.field').querySelector('label');
    personLabel.htmlFor=employee.id;
    return {key,line,rate,employee,basis,select,fixed,all,rateLabel};
  });
  const cents=input=>Math.round((Number(input.value)||0)*100);
  let rows=[],autoRemaining=0,editedFirst=null;
  const enabled=()=>!!session?.isAdmin && !isConstructionCategory($('pf-category').value) &&
    !isInterior($('pf-category').value) && $('pf-compensation-method').value!=='m2';
  const dirty=()=>{projectEditVersion++;tabs.dataset.dirty='1';refresh();};
  function showError(text,field,tab='money'){
    selectTab(tab);
    field.focus();
    field.scrollIntoView({block:'nearest'});
    showToast(text);
    return false;
  }
  function services(){
    return rows.map(({id,name,amount})=>({id,name:name.value.trim(),amount:cents(amount)/100}));
  }
  function updateOptions(c,items,value=c.select.value){
    const choices=items.map((s,i)=>[s.id,s.name||'Услуга '+(i+1)]);
    if(items.length)choices.unshift(['','Выберите услугу']);
    else choices.push(['','По правилам проекта']);
    choices.push(['contract','Весь договор'],['fixed','Фиксированная сумма']);
    const signature=JSON.stringify(choices);
    if(c.signature!==signature){
      c.select.replaceChildren(...choices.map(([v,name])=>new Option(name,v)));
      c.signature=signature;
    }
    c.select.value=choices.some(([v])=>v===value)?value:'';
  }
  function addRow(item={}){
    const id=item.id||crypto.randomUUID();
    const el=document.createElement('div');
    el.className='contract-service field';
    el.innerHTML='<input type="text" class="service-name" maxlength="100" placeholder="Название услуги">'+
      '<span class="service-price"><input type="number" class="service-amount" min="0.01" step="0.01" inputmode="decimal" placeholder="Цена"><span aria-hidden="true">₽</span></span>'+
      '<button type="button" class="service-remove">×</button>';
    const name=el.children[0],amount=el.querySelector('.service-amount'),remove=el.children[2];
    name.value=item.name||'';amount.value=item.amount||'';
    const row={id,name,amount,remove,el};
    rows.push(row);list.append(el);
    amount.oninput=()=>{
      if(!autoRemaining||rows.length!==2)return;
      if(editedFirst&&row!==editedFirst){autoRemaining=0;return;}
      editedFirst=row;
      const other=rows.find(r=>r!==row);
      other.amount.value=autoRemaining>cents(amount)?(autoRemaining-cents(amount))/100:'';
    };
    remove.onclick=()=>{
      const linked=controls.find(c=>c.employee.value&&c.select.value===id);
      if(linked)return showError('Сначала выберите для сотрудника другую услугу или способ расчёта',linked.select,'team');
      autoRemaining=0;rows=rows.filter(s=>s!==row);el.remove();
      dirty();
    };
    return row;
  }
  function reset(plan){
    list.replaceChildren();rows=[];autoRemaining=0;editedFirst=null;
    (plan?.services||[]).forEach(addRow);
    for(const c of controls){
      const rule=plan?.[c.key];
      c.fixed.value=rule?.kind==='fixed'?rule.amount:'';
      updateOptions(c,services(),rule?.id||rule?.kind||'');
    }
    price.readOnly=false;
  }
  $('pf-split-price').onclick=()=>{
    if(!enabled()||rows.length)return;
    const arch=isArchitecture($('pf-category').value);
    autoRemaining=cents(price);editedFirst=null;
    if(!editingProjectId&&!controls[0].employee.value&&Number(controls[0].rate.value)===Number(findCategory($('pf-category').value)?.fee_percent))
      controls[0].rate.value='';
    const first=addRow({name:arch?'Готовый проект':'',amount:Number(price.value)||''});
    addRow({name:arch?'Корректировка':''});
    dirty();
    const input=arch?first.amount:first.name;
    input.focus();input.select();
  };
  $('pf-service-add').onclick=()=>{
    autoRemaining=0;
    const next=addRow();dirty();next.name.focus();
  };
  $('pf-merge-price').onclick=()=>{
    const linked=controls.find(c=>c.employee.value&&rows.some(r=>r.id===c.select.value));
    if(linked)return showError('Сначала смените расчёт гонорара за услугу',linked.select,'team');
    if(!confirm('Сохранить общую цену и убрать разбивку на услуги?'))return;
    rows=[];list.replaceChildren();autoRemaining=0;dirty();price.focus();
  };
  $('pf-service-team').onclick=()=>{
    if(!checkItems())return;
    selectTab('team');controls[0].employee.focus();
  };
  function read(){
    const active=enabled(),items=active?services():[],split=items.length>0;
    box.hidden=!active;
    $('pf-parts').hidden=!split;
    $('pf-split-price').hidden=split;
    $('pf-split-price').setAttribute('aria-expanded',String(split));
    price.readOnly=split;
    label.textContent=split?'Итого по услугам, ₽':'Цена договора, ₽';
    if(split){
      price.value=rows.reduce((n,r)=>n+cents(r.amount),0)/100;
      rows.forEach((r,i)=>{
        r.name.setAttribute('aria-label','Услуга '+(i+1));
        r.amount.setAttribute('aria-label','Цена услуги '+(i+1)+', ₽');
        r.remove.setAttribute('aria-label','Убрать услугу '+(i+1));
      });
    }
    const plan={services:items,main:null,co:null};
    for(const c of controls){
      if(active)updateOptions(c,items);
      const v=c.select.value,fixed=active&&v==='fixed',service=items.find(r=>r.id===v);
      c.basis.hidden=!active;
      c.line.classList.toggle('has-fee-basis',active);
      c.rate.hidden=fixed;c.fixed.hidden=!fixed;
      c.rateLabel.htmlFor=fixed?c.fixed.id:c.rate.id;
      c.all.hidden=!service||Number(c.rate.value)===100;
      if(!active||!c.employee.value)continue;
      if(fixed)plan[c.key]={kind:'fixed',amount:cents(c.fixed)/100};
      else if(v==='contract')plan[c.key]={kind:'contract'};
      else if(service)plan[c.key]={kind:'service',id:service.id};
    }
    return split||plan.main||plan.co?plan:null;
  }
  function decorate(p){
    for(const c of controls){
      if(!c.basis.hidden)c.rateLabel.textContent=c.fixed.hidden?'Ставка, %':'Сумма, ₽';
      if(!c.basis.hidden && !rows.length){
        const role=projectEmployeeRole(c.employee.value);
        c.select.options[0].textContent=role==='manager'?'От цены договора':
          role==='architect'?'После комиссии и расходов':p.fee_base==='profit'?'После расходов':'От цены проекта';
        c.select.options[1].hidden=role==='manager'&&c.select.value!=='contract';
      }
      const el=$('team-'+c.key+'-result');
      if(!p.fee_plan||!c.employee.value)continue;
      const line=feePlanLine(p,c.key);
      if(line){
        const detail=line.rate==null?'Фиксировано':fmtMoney(line.base)+' × '+fmt(line.rate)+'%';
        el.firstElementChild.textContent=detail;
        el.lastElementChild.textContent=fmtMoney(line.amount);
      }else if(rows.length){
        el.firstElementChild.textContent='Выберите услугу';el.lastElementChild.textContent='—';
      }
    }
  }
  function checkItems(){
    const seen=new Set();
    for(const r of rows){
      const key=r.name.value.trim().toLowerCase().replace(/\s+/g,' ');
      if(!key)return showError('Введите название услуги',r.name);
      if(seen.has(key))return showError('Услуга с таким названием уже есть',r.name);
      seen.add(key);
      if(!r.amount.validity.valid||!Number.isSafeInteger(cents(r.amount))||cents(r.amount)<=0)
        return showError('Укажите цену услуги больше нуля с точностью до копейки',r.amount);
    }
    return true;
  }
  function prepare(p,previous){
    if(!enabled()&&(rows.length||controls.some(c=>c.select.value))){
      showToast('Вернитесь к предыдущему способу расчёта и уберите условия по услугам перед сменой направления');
      return false;
    }
    const plan=read();
    if(enabled()){
      const empty=controls.find(c=>c.select.value&&!c.employee.value);
      if(empty)return showError('Выберите сотрудника для этого гонорара',empty.employee,'team');
    }
    if(!plan){
      if(previous?.fee_plan)p.fee_plan=null;
      return true;
    }
    if(!checkItems())return false;
    p.fee_plan=plan;
    const used=new Map(),shares=new Map();
    for(const c of controls){
      const rule=plan[c.key],field=c.key==='main'?'fee_percent':'co_fee_percent';
      if(!c.employee.value){p[field]=0;continue;}
      if(rows.length&&!rule)return showError('Выберите услугу, весь договор или фиксированную сумму',c.select,'team');
      if(rule?.kind==='fixed'){
        if(!c.fixed.validity.valid||!Number.isSafeInteger(cents(c.fixed))||cents(c.fixed)<=0)
          return showError('Укажите сумму гонорара больше нуля',c.fixed,'team');
        p[field]=0;
      }else if(rule&&(!c.rate.value||!c.rate.validity.valid)){
        return showError('Укажите ставку от 0 до 100%',c.rate,'team');
      }
      if(rule?.kind==='service'){
        const total=(used.get(rule.id)||0)+Math.round(feePlanLine(p,c.key).amount*100);
        const item=plan.services.find(s=>s.id===rule.id);
        const percent=(shares.get(rule.id)||0)+cents(c.rate);
        if(percent>10000||total>Math.round(item.amount*100))
          return showError('Гонорары за «'+item.name+'» превышают '+fmtMoney(item.amount),c.rate,'team');
        used.set(rule.id,total);shares.set(rule.id,percent);
      }
    }
    const fee=getProjectFee(p);
    if(Math.round(fee.feeAmount*100)>cents(price))return showError('Гонорары превышают цену договора',controls[0].select,'team');
    return true;
  }
  return {read,decorate,prepare,reset,clearSecond(){
    controls[1].select.value='';controls[1].fixed.value='';dirty();
  }};
}
// Separate staff actions from the owner's editor and accounting controls.
function createProjectRights({$,sheet,panels,selectTab}){
 const overlay=$('projectSheetOverlay');
 const actions=document.createElement('div');
 actions.className='pr-actions';
 actions.innerHTML='<button type="button" class="btn btn-secondary" id="pf-report-pdf">Скачать отчёт для директора (PDF)</button><button type="button" class="btn btn-secondary" id="pf-finish">Завершить проект</button>';
 $('pf-save').after(actions);
 const report=$('pf-report-pdf'),finish=$('pf-finish');
 const makeView=panel=>{
   const el=document.createElement('div');el.className='pr-view';el.hidden=true;panel.append(el);return el;
 };
 const money=makeView(panels.money),team=makeView(panels.team);
 money.setAttribute('aria-live','polite');
 let context=null,sequence=0,timer=null,working=false,teamDirty=false,overviewDirty=false;
 const project=()=>state.projects.find(p=>p.id===editingProjectId);
 function allowed(key){
   if(!hasVerifiedAccess())return false;
   if(isOwner()&&(key==='team'||key==='money'))return true;
   const p=project();
   if(!p||p.deleted_at||isConstructionProject(p))return false;
   if(key==='pdf'&&findStatus(p.status_id)?.name!=='Завершён')return false;
   if(isOwner())return key==='pdf';
   const e=findEmployee(session.employeeId);
   if(!e||e.active===false||e.deleted_at||!canSeeProjects()||state.projectMembersDataError||!isProjectMember(p.id))return false;
   if(key==='pdf'&&!['ведущий архитектор','ведущий дизайнер'].includes(String(e.role||'').trim().toLowerCase()))return false;
   if((key==='team'||key==='finish')&&findStatus(p.status_id)?.name==='Завершён')return false;
   return Array.isArray(e.project_rights)&&e.project_rights.includes(key);
 }
 function clearMoney(){
   clearTimeout(timer);sequence++;money.replaceChildren();money.hidden=true;
 }
 function reset(){
   clearMoney();team.replaceChildren();team.hidden=true;
   team.inert=panels.overview.inert=false;
   context=null;teamDirty=overviewDirty=working=false;report.disabled=finish.disabled=false;
   sheet.classList.remove('pr-staff-tab');
 }
 function same(c){
   return !!c&&c===context&&c.id===editingProjectId&&c.token===session?.token&&
     c.draft===projectNumberDraftVersion&&overlay.classList.contains('active');
 }
 function sync(){
   if(context&&(context.id!==editingProjectId||context.token!==session?.token||context.draft!==projectNumberDraftVersion))reset();
   const staff=!isOwner();
   for(const key of ['money','team']){
     panels[key].classList.toggle('pr-delegated',staff);
     const visible=allowed(key);
     $('project-tab-'+key).hidden=!visible;
     if(!visible&&!panels[key].hidden)selectTab('overview');
     if(!staff||!visible){
       if(key==='money')clearMoney();
       else{team.replaceChildren();team.hidden=true;teamDirty=false;}
     }
   }
   report.hidden=!allowed('pdf');finish.hidden=!allowed('finish');
   actions.hidden=report.hidden&&finish.hidden;
   sheet.classList.toggle('pr-staff-tab',staff&&(!panels.team.hidden||!panels.money.hidden));
 }
 function open(key){
   clearMoney();
   if(!same(context))reset();
   if(!context&&editingProjectId&&overlay.classList.contains('active')){
     context={id:editingProjectId,token:session?.token,draft:projectNumberDraftVersion};
   }
   sheet.classList.toggle('pr-staff-tab',!isOwner()&&(key==='money'||key==='team'));
   if(!same(context)||isOwner()||!allowed(key))return;
   if(key==='money')readMoney();
   if(key==='team'&&!team.childElementCount)renderTeam(project());
 }
 async function readout(c,pdf){
   const {data,error}=await sb.rpc('get_project_readout',{p_id:c.id,p_report:pdf});
   if(!same(c)||!allowed(pdf?'pdf':'money'))return null;
   if(error||data?.id!==c.id)throw error||new Error('Unavailable');
   return data;
 }
 async function readMoney(){
   const c=context;
   if(!same(c)||document.hidden||panels.money.hidden||isOwner()||!allowed('money'))return;
   const seq=++sequence;
   money.hidden=false;
   if(!money.childElementCount)money.textContent='Загружаем суммы…';
   try{
     const data=await readout(c,false);
     if(seq!==sequence||!same(c))return;
     if(!data?.money)throw new Error('Unavailable');
     const list=document.createElement('dl');list.className='pr-amounts';
     for(const [label,value] of projectReadoutAmounts(data.money)){
       const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
       dt.textContent=label;dd.textContent=value;row.append(dt,dd);list.append(row);
     }
     const note=document.createElement('p');note.className='project-note';note.textContent='Только просмотр. Данные на момент загрузки.';
     money.replaceChildren(list,note);
     timer=setTimeout(readMoney,30000);
   }catch(e){
     if(seq!==sequence||!same(c))return;
     money.textContent='Суммы недоступны. Откройте карточку заново.';
     if(e?.code==='42501')await loadAll();
   }
 }
 report.onclick=async()=>{
   const c=context;
   if(!same(c)||!allowed('pdf')||report.disabled)return;
   if((overviewDirty||teamDirty)&&!confirm('В отчёт войдут только сохранённые данные. Скачать?'))return;
   report.disabled=true;
   try{
     const data=await readout(c,true);
     if(data&&data.status!=='Завершён')throw Error('Статус изменился');
     if(data)saveProjectReadoutPdf(data,allowed('money'));
   }catch(e){
     if(same(c))showToast('Не удалось скачать отчёт. Проверьте доступ и подключение.');
   }finally{if(same(c))report.disabled=false;}
 };
 function renderTeam(p){
   team.hidden=false;
   team.innerHTML='<label>Основной исполнитель<select id="pf-team-main"></select></label>'+
     '<label>Второй исполнитель<select id="pf-team-second"></select></label>'+
     '<label>Дополнительные участники<select id="pf-team-add"></select></label>'+
     '<div id="pf-team-list"></div><p class="project-note">При замене исполнителя ставка сохраняется. Меняется получатель начислений. Дополнительные участники работают без проектных доплат.</p>'+
     '<button type="button" class="btn btn-primary" id="pf-team-save">Сохранить команду</button>';
   const main=$('pf-team-main'),second=$('pf-team-second'),add=$('pf-team-add'),list=$('pf-team-list'),save=$('pf-team-save');
   const previous=currentProjectMembers.map(m=>m.employee_id);
   const members=new Set(previous.filter(id=>id!==p.employee_id&&id!==p.co_employee_id));
   const employees=state.employees.filter(e=>e.active!==false&&!e.deleted_at);
   function options(el,empty,value){
     el.replaceChildren(new Option(empty,''));
     for(const e of employees)el.add(new Option(e.name,e.id));
     if(value&&!employees.some(e=>e.id===value))el.add(new Option((findEmployee(value)?.name||'Сотрудник')+' (архив)',value));
     el.value=value||'';
   }
   options(main,'Выберите сотрудника',p.employee_id);options(second,'Без второго исполнителя',p.co_employee_id);
   function rows(){
     list.replaceChildren();options(add,'Добавить участника…','');
     for(const el of [main,second,add])for(const opt of el.options){
       opt.disabled=!!opt.value&&((el!==main&&opt.value===main.value)||(el!==second&&opt.value===second.value)||members.has(opt.value));
     }
     for(const id of members){
       const row=document.createElement('div'),button=document.createElement('button');
       row.className='pr-member';row.textContent=findEmployee(id)?.name||'Сотрудник из архива';
       button.type='button';button.textContent='×';button.setAttribute('aria-label','Убрать из команды — '+row.textContent);
       button.onclick=()=>{members.delete(id);teamDirty=true;rows();};
       row.append(button);list.append(row);
     }
     save.disabled=working||!main.value||!teamDirty;
   }
   for(const el of [main,second,add])el.onchange=()=>{
     if(add.value)members.add(add.value);
     teamDirty=true;rows();
   };
   rows();
   save.onclick=()=>act('team',{main:main.value,second:second.value||null,members:[...members],previous});
 }
 async function act(key,values=null){
   const c=context;
   if(working||!same(c)||!allowed(key))return;
   if(key==='finish'&&!requireHandover(c.id))return;
   if(overviewDirty||key==='finish'&&teamDirty){showToast('Сначала сохраните изменения в карточке или откройте её заново.');return;}
   let warning=key==='finish'?'Завершить проект «'+project().name+'»? Это повлияет на начисления. После завершения исправить карточку сможет владелец.':
     'Сохранить команду? Ставки сохранятся, начисления будут рассчитаны для выбранных исполнителей.';
   if(values&&![values.main,values.second,...values.members].includes(session.employeeId))warning+='\nВы выйдете из команды и потеряете доступ к проекту.';
   if(!confirm(warning))return;
   working=true;finish.disabled=true;team.inert=true;panels.overview.inert=true;
   try{
     const {data,error}=await sb.rpc('apply_project_action',{p_id:c.id,p_expected:editingProjectLoadedAt,p_action:key,p_team:values});
     if(!same(c))return;
     if(error||data?.id!==c.id||data.action!==key)throw error||new Error('Unavailable');
     closeProjectSheet();showToast(key==='finish'?'Проект завершён':'Команда сохранена');
     await loadAll();
   }catch(e){
     if(same(c)){
       showToast(e?.message?.includes('исходных файлов')?'Обновите этапы и подтвердите передачу исходных файлов':e?.code==='23514'?'Состав команды связан с условиями договора. Обратитесь к владельцу.':e?.code==='40001'?'Карточка изменилась. Откройте её заново.':'Изменения не подтверждены. Обновите карточку и проверьте доступ.');
       await loadAll();
     }
   }finally{
     if(context===c){working=false;finish.disabled=false;team.inert=panels.overview.inert=false;}
   }
 }
 finish.onclick=()=>act('finish');
 for(const event of ['input','change'])panels.overview.addEventListener(event,e=>{
   if(same(context)&&e.target.matches('#pf-name,#pf-client-name,#pf-area,#pf-start,#pf-duration-days,#pf-end,#pf-address,#pf-phone,#pf-status,#pf-notes'))overviewDirty=true;
 });
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearMoney();else readMoney();});
 new MutationObserver(()=>{if(!overlay.classList.contains('active'))reset();}).observe(overlay,{attributes:true,attributeFilter:['class']});
 return {allowed,sync,open,reset,canSaveOverview:()=>!working&&(!teamDirty||confirm('Сохранить данные карточки и отменить несохранённые изменения команды?'))};
}

function projectReadoutAmounts(m){
 return [['Стоимость договора',m.price],['Поступило',m.received],['Осталось оплатить',m.remaining],['Прямые расходы',m.expenses]]
   .map(([label,value])=>[label,Number(value).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽']);
}

function saveProjectReadoutPdf(data,showAmounts){
 const doc=new window.jspdf.jsPDF({unit:'mm',format:'a4',compress:true,putOnlyUsedFonts:true});
 registerPdfFonts(doc);
 const navy=[27,47,75],blue=[32,84,150],muted=[83,103,127],green=[28,117,86];
 const clean=v=>String(v??'').replace(/\s+/g,' ').trim();
 const date=v=>!v?'':String(v).includes('T')?new Date(v).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'}):String(v).slice(0,10).split('-').reverse().join('.');
 const type=(size,bold,color)=>{doc.setFont('Roboto',bold?'bold':'normal');doc.setFontSize(size);doc.setTextColor(...color);};
 const line=y=>{doc.setDrawColor(216,225,236);doc.setLineWidth(.25);doc.line(17,y,193,y);};
 let y;
 function head(){
   type(13,true,blue);doc.text('ARHITTEK',17,17);
   type(10,false,muted);doc.text('Отчёт по проекту   /   '+date(data.issued),193,17,{align:'right'});
   line(22);y=33;
 }
 function room(height){if(y+height>274){doc.addPage();head();}}
 function section(title){
   room(23);
   doc.setFillColor(235,242,250);doc.roundedRect(17,y-5.5,176,9,1,1,'F');
   type(10.5,true,blue);doc.text(title,20,y+.5);y+=11;
 }
 function row(label,value,highlight=false,stage=false){
   const split=stage?116:54,first=stage?navy:muted;
   type(10,false,first);const left=doc.splitTextToSize(clean(label),split-6);
   type(10,true,navy);const right=doc.splitTextToSize(clean(value)||'—',174-split);
   const length=Math.max(left.length,right.length);
   for(let i=0;i<length;i++){
     room(7);
     if(left[i]){type(10,false,first);doc.text(left[i],18,y);}
     if(right[i]){type(10,true,highlight?green:navy);doc.text(right[i],18+split,y);}
     y+=5;
   }
   line(y-1.6);y+=4.5;
 }
 head();
 type(19,true,navy);
 for(const text of doc.splitTextToSize(clean(data.name)||'Проект',174)){
   room(10);type(19,true,navy);doc.text(text,17,y);y+=8.5;
 }
 y+=4;
 section('Сведения о проекте');
 row('Направление',data.category);row('Статус',data.status);
 if(data.client)row('Заказчик',data.client);
 if(data.address)row('Адрес',data.address);
 if(Number(data.area)>0)row('Площадь',Number(data.area).toLocaleString('ru-RU')+' м²');
 row('Сроки',[data.start?'с '+date(data.start):'',data.end?'до '+date(data.end):''].filter(Boolean).join('  '));
 row('Команда',(data.team||[]).join(', '));
 const stages=projectDisplayStages(data,data.stages||[]);
 y+=5;
 section('Этапы   /   Выполнено '+stages.filter(s=>s.done).length+' из '+stages.length);
 if(!stages.length)row('Этапы','Пока не добавлены');
 stages.forEach((s,i)=>row((i+1)+'.  '+s.name,s.done?'Готово '+date(s.done_at):s.due_date?'До '+date(s.due_date):'Не завершён',s.done,true));
 if(showAmounts&&data.money){
   y+=5;room(55);section('Финансы проекта');
   for(const [label,value] of projectReadoutAmounts(data.money))row(label,value.replace(' ₽',' руб.'));
 }
 y+=5;room(43);section('Передача отчёта');
 for(const role of ['Подготовил','Директор']){
   type(10,true,navy);doc.text(role,18,y+3);
   type(9,false,muted);doc.text('________________     ______________________________     ______________',52,y+3);
   doc.text('Подпись',58,y+8);doc.text('Фамилия и инициалы',97,y+8);doc.text('Дата',161,y+8);y+=14;
 }
 const count=doc.getNumberOfPages();
 for(let i=1;i<=count;i++){
   doc.setPage(i);line(280);type(9,false,muted);doc.text('Сохранённые данные проекта',17,286);doc.text(i+' / '+count,193,286,{align:'right'});
 }
 const name=clean(data.name).replace(/[^а-яёa-z0-9._ -]/gi,'').slice(0,72).trim()||'Проект';
 doc.save('ARHITTEK - '+name+' - '+data.issued+'.pdf');
}
// Project workspace: one team, explicit calculation, progressive disclosure.
(()=>{
'use strict';
const $=id=>document.getElementById(id), sheet=$('projectSheetOverlay').querySelector('.sheet');
const esc=s=>escapeHtml(String(s??'')), money=n=>fmtMoney(Number(n)||0);
const originalChildren=[...sheet.children], start=originalChildren.indexOf($('pf-category').closest('.field-row')), finish=originalChildren.indexOf($('pf-save'));
const nav=document.createElement('div');nav.className='project-tabs';nav.setAttribute('role','tablist');nav.setAttribute('aria-label','Разделы проекта');
const panels={};
for(const [id,label] of [['overview','Обзор'],['team','Команда'],['money','Деньги'],['files','Документы']]){
 const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.tab=id;b.id='project-tab-'+id;b.setAttribute('role','tab');b.setAttribute('aria-controls','project-panel-'+id);b.onclick=()=>selectTab(id);nav.append(b);
 const panel=document.createElement('section');panel.id='project-panel-'+id;panel.className='project-panel';panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',b.id);panels[id]=panel;
}
sheet.insertBefore(nav,originalChildren[start]);Object.values(panels).forEach(p=>sheet.insertBefore(p,originalChildren[start]));
let group='overview';
for(const node of originalChildren.slice(start,finish)){
 if(node.id==='pf-financial-section'){panels.money.append(node);continue;}
 if(node.id==='pf-employee-field'||node.id==='pf-members-field'){panels.team.append(node);continue;}
 if(node.classList.contains('section-label')&&node.textContent.includes('Техническое'))group='files';
 panels[group].append(node);
}
const compensation=$('pf-compensation-block');panels.team.prepend(compensation);
const overview=document.createElement('div');overview.id='project-glance';panels.overview.prepend(overview);
const teamSummary=document.createElement('div');teamSummary.id='project-team-summary';panels.team.prepend(teamSummary);
const economy=document.createElement('div');economy.id='project-economy';panels.money.prepend(economy);
const special=document.createElement('div');special.hidden=true;
const methodField=$('pf-compensation-method').closest('.field');methodField.before(special);special.append(methodField);
const methodHint=special.nextElementSibling;if(methodHint?.classList.contains('hint'))methodHint.remove();
const methods=document.createElement('div');methods.className='team-methods';methods.setAttribute('role','group');methods.setAttribute('aria-label','Способ расчёта');
methods.innerHTML='<button type="button" data-method="percent"><strong>Процент</strong><span>Доля от стоимости проекта</span></button><button type="button" data-method="m2"><strong>За м²</strong><span>Площадь работы × ставка</span></button>';
special.after(methods);
const baseField=document.createElement('label');baseField.className='team-base';baseField.innerHTML='<input type="checkbox" role="switch" id="team-deduct-costs"><span>Вычитать прямые расходы перед расчётом процента</span>';
methods.after(baseField);
const baseNote=document.createElement('div');baseNote.className='team-base-note';baseField.after(baseNote);
methods.addEventListener('click',e=>{const b=e.target.closest('[data-method]');if(!b)return;if(b.dataset.method==='percent'&&isInterior($('pf-category').value))return;if(b.dataset.method==='m2'&&isArchitecture($('pf-category').value))return;const next=isArchitecture($('pf-category').value)?'percent_profit':b.dataset.method==='m2'?'m2':$('team-deduct-costs').checked?'percent_profit':'percent_price';const saved=state.projects.find(p=>p.id===editingProjectId);if(next!=='m2'&&saved?.fee_base==='m2'&&projectRolePayoutEntries(editingProjectId).length){showToast('Сначала удалите сохранённые начисления по м²');return;}if(isInterior($('pf-category').value)&&saved?.fee_base!=='m2'&&saved&&(Number(saved.fee_percent)>0||Number(saved.co_fee_percent)>0)){if(findStatus(saved.status_id)?.name==='Завершён'){showToast('Старый завершённый расчёт сохранён для истории');return;}if(!confirm('Перейти на оплату за м²? После сохранения прежний процентный расчёт этого проекта будет заменён.'))return;}if(isArchitecture($('pf-category').value)&&saved&&saved.fee_base!=='profit'){if(findStatus(saved.status_id)?.name==='Завершён'){showToast('Старый завершённый расчёт сохранён для истории');return;}if(!confirm('После сохранения процент будет считаться от стоимости за вычетом прямых расходов. Продолжить?'))return;}$('pf-compensation-method').value=next;$('pf-compensation-method').dispatchEvent(new Event('change',{bubbles:true}));});
$('team-deduct-costs').addEventListener('change',()=>{$('pf-compensation-method').value=$('team-deduct-costs').checked?'percent_profit':'percent_price';$('pf-compensation-method').dispatchEvent(new Event('change',{bubbles:true}));});
compensation.querySelector('.accent-title').textContent='Вознаграждение команды';
const duplicate=$('pf-employee-field');duplicate.classList.add('project-legacy-selects');
$('pf-employee-fee').closest('.field').querySelector('label').textContent='Сотрудник';
$('pf-co-employee-fee').closest('.field').querySelector('label').textContent='Сотрудник';
const percentBox=$('pf-percent-method-fields');
const mainLine=document.createElement('div');mainLine.className='project-team-line';mainLine.append($('pf-employee-fee').closest('.field'),$('pf-feepercent').closest('.field'));
const coDetails=document.createElement('div');coDetails.className='team-second';coDetails.hidden=true;
const coLine=document.createElement('div');coLine.className='project-team-line';coLine.append($('pf-co-employee-fee').closest('.field'),$('pf-co-feepercent').closest('.field'));coDetails.append(coLine);
const addSecond=document.createElement('button');addSecond.type='button';addSecond.className='team-add-link';addSecond.textContent='+ Добавить второго сотрудника';addSecond.id='team-add-second';addSecond.onclick=()=>{coDetails.hidden=false;addSecond.hidden=true;$('pf-co-employee-fee').focus();};
const removeSecond=document.createElement('button');removeSecond.type='button';removeSecond.className='team-remove-link';removeSecond.textContent='Убрать';removeSecond.onclick=()=>{$('pf-co-employee-fee').value='';$('pf-co-employee').value='';$('pf-co-feepercent').value='';coDetails.hidden=true;addSecond.hidden=false;services.clearSecond();};coDetails.append(removeSecond);
mainLine.insertAdjacentHTML('beforeend','<div class="team-line-result" id="team-main-result" aria-live="polite"></div>');coLine.insertAdjacentHTML('beforeend','<div class="team-line-result" id="team-co-result" aria-live="polite"></div>');
percentBox.replaceChildren(mainLine,coDetails,addSecond);
$('pf-feepercent').closest('.field').querySelector('label').textContent='Ставка, %';$('pf-co-feepercent').closest('.field').querySelector('label').textContent='Ставка, %';

$('pf-members-field').querySelector('label').textContent='На окладе / без доплаты';$('pf-members-field').classList.add('team-members');
$('pf-rp-add-btn').textContent='Добавить сотрудника';
$('pf-rp-rate').placeholder='400';
const workAreaField=document.createElement('div');workAreaField.className='field';workAreaField.style.cssText='margin-bottom:0;flex:1;min-width:110px';
workAreaField.innerHTML='<label for="pf-rp-area">Площадь работы, м²</label><input id="pf-rp-area" type="number" min="0.01" step="0.01" placeholder="Площадь сотрудника">';
$('pf-rp-rate').closest('.field').before(workAreaField);
const workPreview=document.createElement('p');workPreview.id='pf-rp-preview';workPreview.className='team-work-preview';$('pf-rp-add-btn').before(workPreview);
const m2Row=$('pf-m2-add-row');m2Row.classList.add('team-m2-editor');m2Row.prepend($('pf-rp-employee').closest('.field'));m2Row.insertAdjacentHTML('afterbegin','<div class="team-editor-label">Добавить сотрудника</div>');
$('pf-rp-employee').closest('.field').querySelector('label').textContent='Сотрудник';

// Area belongs to the project rather than a hidden compensation method.
const area=$('pf-area').closest('.field');panels.overview.insertBefore(area,$('pf-phone-field'));
const salaryHint=document.createElement('p');salaryHint.className='project-note';salaryHint.textContent='Оклад учитывается в табеле отдельно от проекта.';$('pf-members-field').append(salaryHint);
const contacts=$('pf-phone-field'), contactDetails=document.createElement('details');contactDetails.className='project-special';contactDetails.innerHTML='<summary>Контакты и адрес</summary>';contacts.before(contactDetails);contactDetails.append(contacts);
const statusField=$('pf-department-field');statusField.classList.add('project-legacy-selects'); // Payment state is derived from received payments.
const moneyIntro=$('pf-financial-section').querySelector('.accent-block');if(moneyIntro)moneyIntro.style.display='none';
$('pf-save').textContent='Сохранить проект';
const saveNote=document.createElement('p');saveNote.className='project-note';saveNote.textContent='Изменения полей — по кнопке «Сохранить проект».';$('pf-save').before(saveNote);
const rights=createProjectRights({$,sheet,panels,selectTab});
saveNote.classList.add('pr-save-note');
function selectTab(id){
 if((id==='money'||id==='team')&&!rights.allowed(id))id='overview';
 Object.entries(panels).forEach(([key,p])=>p.hidden=key!==id);
 nav.querySelectorAll('button').forEach(b=>{b.setAttribute('aria-selected',String(b.dataset.tab===id));b.tabIndex=b.dataset.tab===id?0:-1;});
 rights.open(id);
}
nav.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const buttons=[...nav.querySelectorAll('button')].filter(b=>!b.hidden);let i=buttons.indexOf(document.activeElement);i=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;buttons[i].click();buttons[i].focus();});
function isArchitecture(categoryId){const n=(findCategory(categoryId)?.name||'').toLowerCase();return n.includes('архитект')||n.includes('ландшафт');}
function isInterior(categoryId){return (findCategory(categoryId)?.name||'').toLowerCase().includes('интерьер');}
const services=createContractServices({$,mainLine,coLine,selectTab,refresh,isArchitecture,isInterior});
function draft(){const fee_plan=services.read();const saved=state.projects.find(p=>p.id===editingProjectId)||{};return {...saved,fee_plan,id:editingProjectId,category_id:$('pf-category').value,status_id:$('pf-status').value,price:Number($('pf-price').value)||0,expenses:Number($('pf-expenses').value)||0,area:Number($('pf-area').value)||0,employee_id:$('pf-employee-fee').value||null,co_employee_id:$('pf-co-employee-fee').value||null,fee_percent:fee_plan?.main?.kind==='fixed'||(fee_plan?.services.length&&(!fee_plan.main||!$('pf-feepercent').value))?0:$('pf-feepercent').value===''?projectFeePercent({category_id:$('pf-category').value,employee_id:$('pf-employee-fee').value}):Number($('pf-feepercent').value),co_fee_percent:fee_plan?.co?.kind==='fixed'||(fee_plan?.services.length&&!fee_plan.co)?0:Number($('pf-co-feepercent').value)||0,fee_base:$('pf-compensation-method').value==='m2'?'m2':$('pf-compensation-method').value==='percent_profit'?'profit':'price'};}
function planRows(p){
 if(p.fee_base==='m2')return projectRolePayoutEntries(p.id).map(e=>({entryId:e.id,name:findEmployee(e.payee_employee_id)?.name||'Сотрудник не найден',formula:(e.description||'').replace(' — '+(findEmployee(e.payee_employee_id)?.name||'')+' (',' · ').replace(/\)$/,''),amount:Number(e.amount)||0}));
 const f=getProjectFee(p),base=p.fee_base==='profit'?Math.max(0,p.price-p.expenses):p.price;
 return [[p.employee_id,f.mainFeeAmount,p.fee_percent],[p.co_employee_id,f.coFeeAmount,p.co_fee_percent]].filter(x=>x[0]).map(([id,amount,rate])=>({name:findEmployee(id)?.name||'Сотрудник не найден',formula:isConstructionCategory(p.category_id)?'По правилам строительного объекта':`${money(projectEmployeeRole(id)==='manager'?p.price:projectEmployeeRole(id)==='architect'?f.architectBase:base)} × ${rate}%${projectEmployeeRole(id)==='manager'?' · менеджер, выплата по поступлениям':projectEmployeeRole(id)==='architect'?' · после комиссии менеджера и расходов':''}`,amount}));
}
function card(label,value){return `<div class="project-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;}
function canEditAssignedProject(project){
 if(!hasVerifiedAccess()||isOwner()||!project||project.deleted_at||!canSeeProjects())return false;
 const employee=findEmployee(session.employeeId);
 return employee?.can_edit_projects===true && employee.active!==false && !employee.deleted_at
   && !state.projectMembersDataError && isProjectMember(project.id) && !isConstructionProject(project)
   && findStatus(project.status_id)?.name!=='Завершён';
}
function refresh(){
 const selectedTeamEmployee=findEmployee($('pf-rp-employee').value);
 const salariedTeamEmployee=!!selectedTeamEmployee?.is_salaried;
 $('pf-rp-area').disabled=salariedTeamEmployee;
 $('pf-rp-rate').disabled=salariedTeamEmployee;
 $('pf-rp-add-btn').textContent=salariedTeamEmployee?'Добавить в проект':'Добавить сотрудника';
 const a=Number($('pf-rp-area').value),r=Number($('pf-rp-rate').value);
 workPreview.innerHTML=salariedTeamEmployee
   ? '<span>Сотрудник на окладе<small>Будет участником проекта без дополнительного начисления</small></span><strong>Без доплаты</strong>'
   : (a>0&&r>0&&Number.isFinite(a*r)?`<span>Гонорар сотрудника<small>${esc(a)} м² × ${esc(r.toLocaleString('ru-RU',{maximumFractionDigits:2}))} ₽</small></span><strong>${esc(money(Math.round(a*r*100)/100))}</strong>`:'Укажите площадь и ставку');
 const p=draft(),rows=planRows(p),total=rows.reduce((s,r)=>s+r.amount,0),done=findStatus(p.status_id)?.name==='Завершён',admin=!!session?.isAdmin;
 const basicCreate=!editingProjectId&&canCreateProjectCard();
 const current=editingProjectId&&state.projects.find(x=>x.id===editingProjectId);
 const basicEdit=canEditAssignedProject(current);
 $('pf-save').hidden=!admin&&!basicCreate&&!basicEdit;
 if(editingProjectId)$('pf-category').disabled=!admin||!!current?.number_series;
 for(const field of ['name','client-name','phone','address','area','start','duration-days','end','notes']){
   $('pf-'+field).readOnly=!!editingProjectId&&!admin&&!basicEdit;
 }
 $('pf-status').disabled=!!editingProjectId&&!admin&&!basicEdit;
 for(const option of $('pf-status').options)option.disabled=basicEdit&&option.textContent==='Завершён';
 saveNote.textContent=admin?'Изменения полей — по кнопке «Сохранить проект».':
   basicCreate?'Карточка будет создана с вами в качестве исполнителя. Стоимость, оплату и условия команды заполняет администратор.':
   basicEdit?'Можно менять данные проекта и рабочий статус.':
   'Карточка доступна для просмотра. Этапы и задачи сохраняются отдельно.';
 const activeView=document.querySelector('.view.active')?.id;
 if($('addProjectFab'))$('addProjectFab').style.display=canCreateProjectCard()&&['view-projects','view-construction'].includes(activeView)?'':'none';
 rights.sync();
 const isM2=p.fee_base==='m2',interior=isInterior(p.category_id),architecture=isArchitecture(p.category_id);
 methods.hidden=(interior&&isM2)||(architecture&&p.fee_base==='profit');
 methods.querySelector('[data-method="percent"]').hidden=interior;methods.classList.toggle('team-interior',interior||architecture);methods.querySelector('[data-method="m2"]').hidden=architecture;methods.querySelector('[data-method="percent"] strong').textContent=architecture?'Процент после расходов':'Процент';methods.querySelector('[data-method="percent"] span').textContent=architecture?'(Стоимость − прямые расходы) × ставка':'Доля от стоимости проекта';
 methods.querySelector('[data-method="m2"] span').textContent=interior?'Площадь работы × ставка; сотрудники на окладе — без доплаты':'Площадь работы × ставка';
 for(const option of [...$('pf-rp-employee').options]){
   if(!option.value) continue;
   const emp=findEmployee(option.value);
   if(emp) option.textContent=emp.name+(emp.is_salaried?' · на окладе':'');
 }

 methods.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.method==='m2')===isM2)));
 baseField.hidden=isM2||interior||architecture;baseNote.hidden=isM2;$('team-deduct-costs').checked=p.fee_base==='profit';
 const roleFees=getProjectFee(p);
 const calculationBase=p.fee_base==='profit'?Math.max(0,p.price-p.expenses):p.price;
 baseNote.textContent=roleFees.managerCommission>0?`Комиссия менеджера: ${money(roleFees.managerCommission)} · База архитектора: ${money(roleFees.architectBase)}`:isConstructionCategory(p.category_id)?'Стройка: расчёт по правилам строительного объекта.':p.fee_base==='profit'?`База: ${money(p.price)} − ${money(p.expenses)} расходов = ${money(calculationBase)}`:`База расчёта: ${money(p.price)}`;
 teamSummary.innerHTML='<h3>Гонорары команды</h3><p class="project-note">'+(interior?'Площадь работы × ставка. Сотрудники на окладе — без доплаты за проект.':architecture?'Гонорар = (стоимость − прямые расходы) × процент.':'Выберите способ расчёта и назначьте сотрудников.')+'</p>'+(interior&&!isM2?'<p class="project-warning">Здесь сохранён прежний процентный расчёт. Для новых начислений выберите «За м²». История автоматически не изменяется.</p>':'')+(architecture&&p.fee_base!=='profit'?'<p class="project-warning">Сохранены прежние условия. Для перехода выберите «Процент после расходов». Старые расчёты автоматически не изменяются.</p>':'');
 const lineResult=(id,employee,rate)=>{const el=$(id);const fees=getProjectFee(p);const row={amount:id==='team-main-result'?fees.mainFeeAmount:fees.coFeeAmount};el.innerHTML='<span>Гонорар</span><strong>'+(!employee?'—':findEmployee(employee)?.is_salaried&&rate===0?'На окладе':rate>0?esc(money(row?.amount||0)):rate===0?'Укажите %':'—')+'</strong>';};
 lineResult('team-main-result',p.employee_id,p.fee_percent);lineResult('team-co-result',p.co_employee_id,p.co_fee_percent);
 const rowsHtml=rows.length?rows.map(r=>`<div class="project-person"><div><strong>${esc(r.name)}</strong><small>${esc(r.formula)}</small></div><div class="project-person-actions"><strong>${esc(money(r.amount))}</strong>${r.entryId&&admin?`<button type="button" class="icon-btn" data-edit-payout="${esc(r.entryId)}" aria-label="Редактировать начисление: ${esc(r.name)}">✏️</button><button type="button" class="icon-btn" data-remove-payout="${esc(r.entryId)}" aria-label="Удалить из расчёта: ${esc(r.name)}">×</button>`:''}</div></div>`).join(''):'<p class="project-note">Выберите сотрудника и условия вознаграждения.</p>';
 const saved=state.projects.find(x=>x.id===editingProjectId), entries=projectRolePayoutEntries(editingProjectId);
 const staleArea=saved&&p.fee_base==='m2'&&entries.length&&p.area!==Number(saved.area||0);
 $('pf-compensation-summary').innerHTML=(isM2?rowsHtml:'')+`<div class="project-person project-total"><strong>${done?'Гонорары по договору':'Всего по проекту'}</strong><strong>${rows.some(r=>r.amount>0)?esc(money(total)):'—'}</strong></div><p class="team-total-note">${projectManagerSlots(p).length?'Менеджер: начисление с каждого поступления клиента. Архитектор: в табеле после завершения проекта.':done?'В табеле за месяц фактического завершения.':'Попадёт в табель после завершения проекта.'}</p>`+(staleArea?'<p class="project-warning">Площадь изменена. Сохранённые суммы не пересчитываются автоматически — проверьте расчёт команды.</p>':'');
 if(admin&&projectManagerSlots(p).length){
   const received=projectClientPayment(p).received;
   const commission=projectManagerSlots(p).reduce((sum,[id,rate])=>sum+managerFeeToDate(p,id,rate,received),0);
   $('pf-compensation-summary').innerHTML+=`<div class="project-person"><strong>Менеджеру с полученных денег</strong><strong>${esc(money(commission))}</strong></div><p class="team-total-note">Начислено с поступлений клиента; фактические выплаты отмечаются отдельно в табеле.</p>`;
 }
 if(admin&&!isConstructionCategory(p.category_id)){
   $('pf-compensation-summary').innerHTML+=`<div class="project-person project-total"><strong>Компании при полной оплате</strong><strong>${esc(money(p.price-getProjectExpenses(p)-total))}</strong></div><p class="team-total-note">При полной оплате договора, после комиссии менеджера, гонораров и прямых расходов. До амортизации 5% и общих расходов.</p>`;
 }
 const construction=isConstructionCategory(p.category_id);
 const payment=projectClientPayment(p);
 const paymentCap=projectClientPaymentCap(p);
 const objectMoney=construction?getConstructionFinancials(p):null;
 $('pf-advance').value=construction?objectMoney.received:payment.received;
 $('pf-balance').value=construction?objectMoney.cashRemaining:payment.remaining;
 sheet.querySelector('label[for="pf-balance"]').textContent=construction?'Деньги на объекте, ₽':'Осталось получить, ₽';
 $('pf-add-payment').textContent=paymentCap?.remaining===0?'Операции по проекту':'💰 Принять платёж';
 $('pf-payment-hint').textContent=paymentCap?paymentCap.message:construction?'Деньги на объекте — поступления заказчика за вычетом оплаченных расходов и возвратов.':'Записывайте платёж, когда деньги поступили. Аванс уже входит в полученную сумму.';
 const overspend=$('pf-cash-overspend');
 overspend.hidden=!objectMoney?.isOverspent;
 if(!overspend.hidden)overspend.textContent='Перерасход: '+money(objectMoney.cashOverspend);
 const receipts=card('Получено от клиента',money(construction?objectMoney.received:payment.received))+
   card(construction?'Деньги на объекте':'Осталось получить',money(construction?objectMoney.cashRemaining:payment.remaining));
 overview.innerHTML=`<div class="project-eyebrow">${esc(findCategory(p.category_id)?.name||'Новый проект')}</div><h3>${esc($('pf-name').value||'Начнём с основного')}</h3><p class="project-note">${esc(findStatus(p.status_id)?.name||'В работе')} · ${$('pf-end').value?'Срок: '+esc(fmtDate($('pf-end').value)):'Укажите срок проекта'}</p>`+(admin?`<div class="project-metrics">${receipts}</div>`:'');
 economy.innerHTML=admin?(construction?'<p class="project-note">Бюджет стройки, накладные и прямые оплаты клиента доступны в карточке объекта.</p>':`<div class="project-equation"><span>Стоимость договора <b>${esc(money(p.price))}</b></span><span>− Прямые расходы <b>${esc(money(p.expenses))}</b></span><span>− Вознаграждения команды <b>${esc(money(total))}</b></span><span class="project-total">Компании при полной оплате <b>${esc(money(p.price-p.expenses-total))}</b></span></div><p class="project-note">Оклады, аренда и другие общие расходы учитываются за месяц отдельно.</p>`):'';
 const mainRate=$('pf-feepercent'),mainRateField=mainRate.closest('.field');
 mainRate.readOnly=false;mainRateField.hidden=false;
 if(construction){
   methods.hidden=true;baseField.hidden=true;
   compensation.querySelector('.accent-title').textContent='Гонорар компании';
   mainRateField.querySelector('label').textContent='Наценка ARHITTEK, %';
   $('pf-employee-fee').closest('.field').querySelector('label').textContent='Ответственный за объект';
   $('pf-co-feepercent').closest('.field').hidden=true;addSecond.hidden=true;
   const source=state.projects.find(item=>item.id===p.id)||p;
   const terms=state.financialJournal?.workspace;
   const hasSavedTerms=!!source.id&&(Object.hasOwn(terms?.construction_fee_agreements||{},source.id)||
     Object.hasOwn(terms?.construction_fee_percentage_terms||{},source.id));
   const fee=hasSavedTerms?getConstructionFinancials(source):
     constructionCompanyMarkup({...source,fee_percent:p.fee_percent},getConstructionExpenses(source).expenses);
   mainRate.readOnly=hasSavedTerms;mainRateField.hidden=fee.feeMode==='fixed';
   $('team-main-result').innerHTML='<span>'+(fee.feeMode==='fixed'?'Фиксированный гонорар':'Наценка компании по документам')+
     '</span><strong>'+esc(constructionMoney(hasSavedTerms?fee.accruedFee:fee.companyMarkupAmount))+'</strong>';
   teamSummary.innerHTML='<h3>Компания и команда объекта</h3><p class="project-note">'+
     (fee.feeMode==='fixed'?'У объекта фиксированный гонорар компании.':'Наценка начисляется на расходы объекта.')+
     ' Выплаты сотрудникам учитываются отдельно.</p>';
   baseNote.textContent=hasSavedTerms
     ? 'Условия гонорара меняются в карточке объекта.'
     : 'Материалы, работы, доставка и другие расходы × сохранённая ставка. Сам аванс наценку не создаёт.';
   $('pf-compensation-summary').innerHTML='<p class="project-note">Суммы расходов, гонорар и деньги заказчика показаны в карточке объекта.</p>';
 }else{
   compensation.querySelector('.accent-title').textContent='Вознаграждение команды';
   $('pf-feepercent').closest('.field').querySelector('label').textContent='Ставка, %';
   $('pf-employee-fee').closest('.field').querySelector('label').textContent='Сотрудник';
   $('pf-co-feepercent').closest('.field').hidden=false;
 }
 if(p.fee_plan){
   const split=p.fee_plan.services.length;
   if(split){
     baseNote.hidden=true;baseField.hidden=true;
     teamSummary.innerHTML='<h3>Гонорары команды</h3><p class="project-note">Для каждого сотрудника выберите услугу, весь договор или фиксированную сумму.</p>';
   }else{
     teamSummary.innerHTML='<h3>Гонорары команды</h3>';
     baseNote.textContent='У каждого сотрудника свой способ расчёта.';
   }
   if(projectManagerSlots(p).length){
     const notes=$('pf-compensation-summary').querySelectorAll('.team-total-note');
     const receivedLabel=$('pf-compensation-summary').querySelector('.project-person:not(.project-total)>strong');
     if(receivedLabel)receivedLabel.textContent='Начислено менеджеру';
     if(notes[0])notes[0].textContent='Менеджеру начисляется доля гонорара пропорционально оплате договора. Остальным — при завершении проекта.';
     if(notes[1])notes[1].textContent='При сохранении условий табель пересчитает уже полученные оплаты. Записанные выплаты сохранятся.';
   }
 }
 services.decorate(p);
 if(!admin){overview.querySelector('.project-metrics')?.remove();}
}
window.refreshProjectWorkspace=refresh;
function defaults(){
 if(editingProjectId)return;
 const cat=findCategory($('pf-category').value),name=(cat?.name||'').toLowerCase();
 if(isConstructionCategory(cat?.id)){$('pf-compensation-method').value='percent_price';$('pf-feepercent').value=String(studioPrefs.objectMarkup);}
 else if(name.includes('интерьер')){$('pf-compensation-method').value='m2';$('pf-feepercent').value='0';}
 else if(name.includes('архитект')||name.includes('ландшафт')){$('pf-compensation-method').value='percent_profit';$('pf-feepercent').value=cat?.fee_percent>0?cat.fee_percent:40;}
 $('pf-feebase').value=$('pf-compensation-method').value==='m2'?'m2':$('pf-compensation-method').value==='percent_profit'?'profit':'price';
 renderCompensationMethodUI();
}
const oldOpen=openProjectSheet;openProjectSheet=function(id){if(!id&&!canCreateProjectCard()){showToast('Создание проекта доступно ведущему дизайнеру, ведущему архитектору и Мансуру');return;}rights.reset();services.reset();oldOpen(id);services.reset(session?.isAdmin&&id?state.projects.find(p=>p.id===id)?.fee_plan:null);$('projectSheetTitle').textContent=id?'Карточка проекта':'Новый проект';coDetails.hidden=!$('pf-co-employee').value;addSecond.hidden=!coDetails.hidden;special.open=false;contactDetails.open=false;defaults();$('pf-rp-rate').value=String(studioPrefs.designRate);$('pf-rp-area').value=$('pf-area').value;$('pf-employee-fee').value=$('pf-employee').value;$('pf-co-employee-fee').value=$('pf-co-employee').value;selectTab(id ? studioPrefs.projectTab : 'overview');refresh();sheet.scrollTop=0;};
const oldRole=applyRole;applyRole=function(){oldRole();refresh();};
const oldRecalc=recalcLiveFeeSummary;recalcLiveFeeSummary=function(){oldRecalc();refresh();};
const oldRenderRoles=renderProjectRolePayouts;renderProjectRolePayouts=function(id){oldRenderRoles(id);refresh();};
const oldSummary=renderM2CompensationSummary;renderM2CompensationSummary=function(p){oldSummary(p);refresh();};
const oldRenderAll=renderAll;renderAll=function(){
 oldRenderAll();
 if($('projectSheetOverlay').classList.contains('active')){
   if(isOwner()&&editingProjectId)renderPaymentHistory(editingProjectId);
   refresh();
 }
 if($('paymentSheetOverlay').classList.contains('active'))updateProjectPaymentHint();
};
sheet.addEventListener('click',e=>{
 const edit=e.target.closest('[data-edit-payout]');
 if(edit&&session?.isAdmin){
   const row=(state.ledger||[]).find(x=>x.id===edit.dataset.editPayout&&x.type==='role_payout');
   if(row){
     editingRolePayoutId=row.id;
     $('pf-rp-employee').value=row.payee_employee_id||'';
     const txt=row.description||'';
     const role=txt.split(' — ')[0]||'Другое';
     if([...$('pf-rp-role').options].some(o=>o.value===role)) $('pf-rp-role').value=role;
     const area=txt.match(/([\d.,]+)\s*м²/)?.[1]?.replace(',','.');
     const rate=txt.match(/×\s*([\d\s.,]+)\s*₽\/м²/)?.[1]?.replace(/\s/g,'')?.replace(',','.');
     if(area) $('pf-rp-area').value=area;
     if(rate) $('pf-rp-rate').value=rate;
     $('pf-rp-add-btn').textContent='Сохранить изменение';
     payoutCancel.style.display='';
     refresh();
   }
   return;
 }
 const b=e.target.closest('[data-remove-payout]');
 if(b&&session?.isAdmin)deleteProjectRolePayout(b.dataset.removePayout,editingProjectId);
});
sheet.addEventListener('input',e=>{if(e.target.id!=='team-deduct-costs')refresh();});sheet.addEventListener('change',e=>{if(e.target.id==='pf-category')defaults();refresh();});
// Stale duplicate selections must never restore an employee removed in the team tab.
['pf-employee-fee','pf-co-employee-fee'].forEach((id,i)=>$(id).addEventListener('change',()=>{$(i?'pf-co-employee':'pf-employee').value=$(id).value;}));
['pf-feepaid','pf-co-feepaid'].forEach(id=>{const el=$(id);if(el){el.readOnly=true;el.title='Фактическая выплата записывается через приём платежа или табель';}});
// The lead designer may start a project without editing contract or payroll terms.
// Keep this path separate from the administrator's financial form: those hidden
// fields may contain defaults or values from a previously opened project.
let basicProjectSaveInFlight=false;
async function updateAssignedProject(){
 const id=editingProjectId,before=state.projects.find(p=>p.id===id);
 if(!canEditAssignedProject(before)){showToast('Нет права редактировать эту карточку');return;}
 if(!rights.canSaveOverview()||!validateProjectDates())return;
 if(!$('pf-name').value.trim()){showToast('Введите название проекта');return;}
 const area=$('pf-area').value===''?null:Number($('pf-area').value);
 if($('pf-area').validity.badInput||area!==null&&(!Number.isFinite(area)||area<0)){
   showToast('Проверьте площадь проекта');return;
 }
 // Only fields from the overview. Never send finance, assignment, or numbering defaults.
 const values={
   name:projectNameForSave(),client_name:$('pf-client-name').value.trim()||null,
   phone:$('pf-phone').value.trim(),address:$('pf-address').value.trim(),area,
   start_date:$('pf-start').value||null,end_date:$('pf-end').value||null,notes:$('pf-notes').value.trim()
 };
 const status=findStatus($('pf-status').value);
 if(status&&status.id!==before.status_id){
   if(!['Запись','В процессе','Заморожен'].includes(status.name)){showToast('Завершение проекта подтверждает владелец');return;}
   values.status_id=status.id;
 }
 const payload=Object.fromEntries(Object.entries(values).filter(([key,value])=>
   String(before[key]??'').trim()!==String(value??'')));
 if(!Object.keys(payload).length){showToast('Нет изменений');return;}
 const token=session.token,draft=projectNumberDraftVersion,edit=projectEditVersion;
 const sameDraft=()=>token===session?.token&&draft===projectNumberDraftVersion&&id===editingProjectId;
 basicProjectSaveInFlight=true;$('pf-save').disabled=true;
 let accepted=false;
 try{
   const query=sb.from('projects').update(payload).eq('id',id).is('deleted_at',null);
   const guarded=editingProjectLoadedAt?query.eq('updated_at',editingProjectLoadedAt):query.is('updated_at',null);
   const {data,error}=await guarded.select('id,updated_at').maybeSingle();
   if(token!==session?.token)return;
   if(error)throw error;
   if(data?.id!==id){
     if(sameDraft())showToast('Данные или права изменились. Откройте карточку заново.');
     await loadAll();return;
   }
   accepted=true;
   if(sameDraft())editingProjectLoadedAt=data.updated_at;
   const changes=diffChanges(before,payload,Object.keys(payload));
   if(Object.keys(changes).length)await logAudit('project',id,payload.name||before.name,'update',changes);
   if(token!==session?.token)return;
   if(sameDraft()){
     if(edit===projectEditVersion){closeProjectSheet();showToast('Проект сохранён');}
     else showToast('Проект сохранён. Новые правки ещё не записаны.');
   }
   await loadAll();
 }catch(error){
   if(!sameDraft())return;
   if(error?.code==='42501'){showToast('Проверьте право редактирования проекта');await loadAll();return;}
   showToast(accepted?'Данные сохранены. Обновите список проектов.':'Не удалось сохранить проект. Проверьте соединение и повторите.');
 }finally{basicProjectSaveInFlight=false;$('pf-save').disabled=false;}
}
async function saveBasicProjectCard(){
 if(basicProjectSaveInFlight||!$('projectSheetOverlay').classList.contains('active'))return;
 if(editingProjectId)return updateAssignedProject();
 if(!canCreateProjectCard()){showToast('Условия проекта изменяет администратор');return;}
 const draftVersion=projectNumberDraftVersion,token=session?.token;
 if(!await prepareProjectNumberSave()||basicProjectSaveInFlight||token!==session?.token||draftVersion!==projectNumberDraftVersion||!validateProjectDates())return;
 const name=projectNameForSave(),category=findCategory($('pf-category').value);
 const rawArea=$('pf-area').value,area=rawArea===''?null:Number(rawArea);
 if(!name){showToast('Введите название проекта');return;}
 if(!category){showToast('Выберите категорию проекта');return;}
 if(isConstructionCategory(category.id)&&!canSeeConstruction()){showToast('Нет доступа к строительному отделу');return;}
 if(area!==null&&(!Number.isFinite(area)||area<0)){showToast('Площадь не может быть отрицательной');return;}
 const status=findStatus($('pf-status').value);
 if(!status){showToast('Выберите статус проекта');return;}
 if(status.name==='Завершён'){showToast('Завершение проекта подтверждает администратор');return;}
 const address=$('pf-address').value.trim(),normalize=value=>String(value||'').trim().toLowerCase().replace(/\s+/g,' ');
 const duplicate=address&&(state.projects||[]).find(p=>!p.deleted_at&&normalize(p.address)===normalize(address));
 if(duplicate&&!confirm(`Объект с адресом «${address}» уже есть в системе («${duplicate.name}»). Всё равно создать ещё один?`))return;
 const startDate=$('pf-start').value||null,endDate=$('pf-end').value||null;
 const payload={name,category_id:category.id,status_id:status.id,employee_id:session.employeeId,
   co_employee_id:null,phone:$('pf-phone').value.trim(),address,area,
   start_date:startDate,end_date:endDate,
   notes:$('pf-notes').value.trim(),client_name:$('pf-client-name').value.trim()||null,
   price:0,advance:0,balance:0,expenses:0,fee_paid:0,co_fee_paid:0,fee_percent:0,co_fee_percent:0,
   fee_base:isInterior(category.id)?'m2':isArchitecture(category.id)?'profit':(category.fee_base||'price'),
   payment_status:'Ждём оплату',updated_at:new Date().toISOString()};
 let accepted=false;
 basicProjectSaveInFlight=true;$('pf-save').disabled=true;
 try{
   const data=await createProjectDraft(payload);
   accepted=true;
   // Record success before secondary work: a failed refresh must not allow a
   // second insert of a project the server has already accepted.
   const sameDraft=()=>token===session?.token&&projectNumberDraftVersion===draftVersion&&!editingProjectId&&$('projectSheetOverlay').classList.contains('active');
   state.projects=[...(state.projects||[]).filter(p=>p.id!==data.id),{...payload,...data}];
   await logAudit('project',data.id,data.name,'create',{});
   if(sameDraft()){editingProjectId=data.id;editingProjectLoadedAt=data.updated_at;closeProjectSheet();}
   const refreshed=await loadAll();
   showToast(state.projectMembersDataError?'Проект создан. Состав команды не обновлён — повторите обновление.':refreshed===false||state.financialDataReady===false?'Проект создан. Не удалось обновить список — повторите обновление.':'Проект добавлен');
 }catch(error){console.error(error);showToast(accepted?'Проект создан. Не удалось обновить список — повторите обновление.':'Ошибка сохранения проекта. Данные формы сохранены — повторите попытку.');}
 finally{basicProjectSaveInFlight=false;$('pf-save').disabled=false;}
}
const oldSave=saveProject;saveProject=async function(){
 if(!session?.isAdmin){await saveBasicProjectCard();return;}
 if(!projectSale.complete()){selectTab('overview');projectSale.prompt();return;}
 const p=draft();
 if(p.employee_id&&p.employee_id===p.co_employee_id){selectTab('team');showToast('Один сотрудник выбран дважды. Оставьте его в одной строке.');return;}
 if(!isConstructionCategory(p.category_id)&&p.fee_base!=='m2'&&[[p.employee_id,p.fee_plan?.main?.amount??p.fee_percent],[p.co_employee_id,p.fee_plan?.co?.amount??p.co_fee_percent]].some(([id,rate])=>id&&rate>0&&findEmployee(id)?.is_salaried)){selectTab('team');showToast('Сотрудник на окладе: укажите 0% и добавьте его без проектной доплаты');return;}
 const old=state.projects.find(x=>x.id===editingProjectId);
 if(isInterior(p.category_id)&&p.fee_base!=='m2'&&(!old||old.category_id!==p.category_id||old.fee_base!==p.fee_base||Number(old.fee_percent||0)!==p.fee_percent||Number(old.co_fee_percent||0)!==p.co_fee_percent||(old.employee_id||null)!==p.employee_id||(old.co_employee_id||null)!==p.co_employee_id)){selectTab('team');showToast('В дизайне интерьера — только оплата за м². Выберите «За м²».');return;}

 if(isArchitecture(p.category_id)&&p.fee_base!=='profit'&&(!old||old.category_id!==p.category_id||old.fee_base!==p.fee_base||Number(old.fee_percent||0)!==p.fee_percent||Number(old.co_fee_percent||0)!==p.co_fee_percent||(old.employee_id||null)!==p.employee_id||(old.co_employee_id||null)!==p.co_employee_id)){selectTab('team');showToast('Для архитектуры и ландшафта выберите процент после расходов');return;}
 if(old&&old.fee_base!==p.fee_base&&projectRolePayoutEntries(old.id).length){selectTab('team');showToast('Сначала удалите прежние начисления по м², затем меняйте метод');return;}
 if(p.fee_base==='m2'){$('pf-feepercent').value='0';$('pf-co-feepercent').value='0';}
 $('pf-employee').value=p.employee_id||'';$('pf-co-employee').value=p.co_employee_id||'';
 if(!isConstructionCategory(p.category_id))$('pf-payment').value=projectClientPayment(p).status;
 if(!session?.isAdmin){showToast('Условия проекта изменяет администратор');return;}
 $('pf-save').disabled=true;try{await oldSave(services);}finally{$('pf-save').disabled=false;}
};
// The index button resolves saveProject at click time, including this wrapper.
const oldDelete=deleteProjectRolePayout;deleteProjectRolePayout=async function(id,pid){if(!session?.isAdmin){showToast('Расчёт команды изменяет администратор');return;}if(editingRolePayoutId===id){resetRolePayoutEditor();}await oldDelete(id,pid);refresh();};
const oldAdd=addProjectRolePayout;let adding=false,editingRolePayoutId=null;
let payoutCancel=$('pf-rp-cancel-edit');
if(!payoutCancel){
 payoutCancel=document.createElement('button');
 payoutCancel.type='button';payoutCancel.id='pf-rp-cancel-edit';payoutCancel.className='btn btn-secondary';
 payoutCancel.style.cssText='display:none;width:auto;white-space:nowrap;margin-bottom:0;padding:11px 12px;';
 payoutCancel.textContent='Отмена';
 $('pf-rp-add-btn').after(payoutCancel);
}
function resetRolePayoutEditor(){
 editingRolePayoutId=null;
 $('pf-rp-employee').value='';
 $('pf-rp-rate').value=String(studioPrefs.designRate);
 const p=state.projects.find(x=>x.id===editingProjectId);
 if(p)$('pf-rp-area').value=p.area||'';
 $('pf-rp-add-btn').textContent='Добавить сотрудника';
 payoutCancel.style.display='none';
 refresh();
}
payoutCancel.addEventListener('click',resetRolePayoutEditor);
addProjectRolePayout=async function(){
 if(!session?.isAdmin){showToast('Расчёт команды изменяет администратор');return;}
 if(adding)return;
 const emp=findEmployee($('pf-rp-employee').value),role=$('pf-rp-role').value,p=state.projects.find(x=>x.id===editingProjectId);
 if(emp?.is_salaried){
   if(!currentProjectMembers.some(m=>m.employee_id===emp.id)){
     currentProjectMembers.push({employee_id:emp.id});
     renderProjectMemberChips();
   }
   $('pf-rp-employee').value='';
   refresh();
   showToast('Сотрудник добавлен в проект без доплаты. Нажмите «Сохранить проект».');
   return;
 }
 if(p&&Number(p.area)!==Number($('pf-area').value)){showToast('Сначала сохраните новую площадь проекта');return;}
 if(projectRolePayoutEntries(editingProjectId).some(e=>e.id!==editingRolePayoutId&&e.payee_employee_id===emp?.id&&e.description?.startsWith(role+' —'))){showToast('Этот сотрудник уже добавлен на выбранную роль');return;}
 if(!p){showToast('Сначала сохраните проект');return;}
 if(isArchitecture(p.category_id)){showToast('В архитектуре и ландшафте применяется процент после расходов');return;}
 if(p.fee_base!=='m2'){showToast('Сохраните проект с методом «Ставка за м²»');return;}
 if(!emp||emp.active===false){showToast('Выберите сотрудника');return;}
 const area=Number($('pf-rp-area').value),rate=Number($('pf-rp-rate').value),amount=Math.round(area*rate*100)/100;
 if(!Number.isFinite(area)||area<=0||area>Number(p.area||0)){showToast('Площадь работы должна быть больше нуля и не превышать площадь проекта');return;}
 if(!Number.isFinite(rate)||rate<=0||!Number.isFinite(amount)||amount<=0){showToast('Укажите корректную положительную ставку');return;}
 const projectId=p.id,description=`${role} — ${emp.name} (${area} м² × ${rate.toLocaleString('ru-RU',{maximumFractionDigits:2})} ₽/м²)`;
 adding=true;$('pf-rp-add-btn').disabled=true;
 try{
  const wasEditing=!!editingRolePayoutId;
  if(editingRolePayoutId){
    const before=(state.ledger||[]).find(x=>x.id===editingRolePayoutId);
    const {error}=await sb.from('ledger_entries').update({payee_employee_id:emp.id,description,amount,entry_date:financeToday()}).eq('id',editingRolePayoutId);
    if(error)throw error;
    await logAudit('project',projectId,p.name,'update',{role_payout_edited:{old:before?(before.description+' — '+fmtMoney(before.amount)):null,new:description+' — '+fmtMoney(amount)}});
  }else{
    const {data,error}=await sb.from('ledger_entries').insert({type:'role_payout',project_id:projectId,payee_employee_id:emp.id,description,amount,entry_date:financeToday(),received_by:session.employeeId}).select().single();
    if(error)throw error;
    if(data){state.ledger=state.ledger||[];state.ledger.push(data);}
    await logAudit('project',projectId,p.name,'update',{role_payout_added:{old:null,new:description+' — '+fmtMoney(amount)}});
  }
  editingRolePayoutId=null;
  payoutCancel.style.display='none';
  await loadAll();
  if(editingProjectId===projectId){renderProjectRolePayouts(projectId);$('pf-rp-rate').value=String(studioPrefs.designRate);$('pf-rp-area').value=p.area;$('pf-rp-employee').value='';$('pf-rp-add-btn').textContent='Добавить сотрудника';refresh();}
  showToast(wasEditing?'Начисление изменено':'В расчёт добавлено '+fmtMoney(amount)+'. В табель — после завершения проекта.');
 }catch(e){console.error(e);showToast('Не удалось завершить сохранение. Обновите расчёт перед повторной попыткой.');}
 finally{adding=false;$('pf-rp-add-btn').disabled=false;}
};
$('pf-rp-add-btn').removeEventListener('click',oldAdd);$('pf-rp-add-btn').addEventListener('click',()=>addProjectRolePayout());
// Make the existing monthly flag explicit: it is not a partial-payment ledger.
// If the calculation changed after the "paid" mark, the mark is considered stale
// until the administrator confirms the payment again.
const rawIsTimesheetPaid=isTimesheetPaid;
function paidMarkState(employeeId,monthStr){
 const row=(state.timesheetPayments||[]).find(t=>t.employee_id===employeeId&&t.month===monthStr&&t.paid);
 if(!row)return {paid:false,stale:false};
 if(!row.paid_at)return {paid:true,stale:false};
 const paidAt=new Date(row.paid_at).getTime();
 const range=timesheetMonthRange(monthStr);
 let latest=0;
 const touch=v=>{const t=v?new Date(v).getTime():0;if(Number.isFinite(t)&&t>latest)latest=t;};
 const emp=findEmployee(employeeId);touch(emp?.updated_at);
 (state.projects||[]).forEach(p=>{
   const involved=p.employee_id===employeeId||p.co_employee_id===employeeId||(state.projectMembers||[]).some(m=>m.project_id===p.id&&m.employee_id===employeeId);
   if(!involved)return;
   const st=findStatus(p.status_id),ref=timesheetProjectRefDate(p);
   if(st?.name==='Завершён'&&ref&&ref>=range.from&&ref<=range.to){touch(p.updated_at);}
 });
 (state.ledger||[]).forEach(l=>{
   if(l.deleted_at)return;
   if(l.type==='bonus'&&l.payee_employee_id===employeeId&&l.entry_date>=range.from&&l.entry_date<=range.to){touch(l.updated_at||l.created_at);}
   if(l.type==='role_payout'&&l.payee_employee_id===employeeId){
     const p=(state.projects||[]).find(x=>x.id===l.project_id),ref=p?timesheetProjectRefDate(p):null;
     if(ref&&ref>=range.from&&ref<=range.to){touch(l.updated_at||l.created_at);touch(p?.updated_at);}
   }
 });
 return {paid:true,stale:latest>paidAt};
}
isTimesheetPaid=function(employeeId,monthStr){const s=paidMarkState(employeeId,monthStr);return s.paid&&!s.stale;};

const oldTimesheet=renderTimesheet;renderTimesheet=function(){
 oldTimesheet();const card=$('timesheetCard');if(!card||!state.salaryHistory)return;
 const range=timesheetMonthRange($('ts-month').value),map=completedProjectEarningsForRange(range.from,range.to).employees,{result}=splitPayrollByEmployee(map);
 [...card.querySelectorAll('input[type="checkbox"]')].forEach(box=>{
  const row=box.closest('.list-item'),click=row.getAttribute('onclick')||'',id=click.match(/toggleTimesheetRow\('([^']+)'\)/)?.[1],r=result[id];if(!r)return;
  const mark=paidMarkState(id,$('ts-month').value);
  const meta=row.querySelector('.li-meta');
  meta.textContent=`Оклад ${money(r.salary)} · Проекты ${money(r.earned)} · ${mark.stale?'Сумма изменилась после выплаты — подтвердите заново':box.checked?'Отмечено выплаченным':'К выплате '+money(r.payout)}`;
  if(mark.stale){meta.style.color='var(--gold)';row.style.outline='1px solid rgba(232,163,61,.25)';}
  box.title=mark.stale?'Расчёт изменился после отметки. Проверьте сумму и отметьте выплату снова.':'Отметка о полной выплате за месяц';
 });
 const note=document.createElement('p');note.className='project-note payroll-explanation';note.textContent='Здесь — начисления выбранного месяца. Фактические и частичные выплаты учитываются отдельно.';card.prepend(note);
};
const oldToggle=toggleTimesheetPaid;toggleTimesheetPaid=async function(id,month,checked){if(session?.isAdmin&&checked&&!confirm('Отметить полную выплату сотруднику за '+month+'? Это отметка учёта, деньги не переводятся.')){renderTimesheet();return;}return oldToggle(id,month,checked);};
selectTab('overview');
})();


// Monthly financial forecast: active projects, fixed costs, Reels and debt plan.
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const view=$('view-finance');
if(!view || window.__arhittekForecastInstalled) return;
window.__arhittekForecastInstalled=true;

const style=document.createElement('style');
style.textContent=`
.forecast-wrap{margin-bottom:18px}.forecast-hero{border:1px solid var(--line);border-radius:16px;padding:18px;background:linear-gradient(135deg,rgba(0,113,235,.10),rgba(255,255,255,.92));box-shadow:0 10px 24px -16px rgba(22,35,58,.25)}
.forecast-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px}.forecast-title{font-family:'Space Grotesk',sans-serif;font-size:18px;font-weight:700}.forecast-sub{font-size:11px;color:var(--text-dim);margin-top:4px;line-height:1.45}
.forecast-result{font-family:'Space Grotesk',sans-serif;font-size:30px;font-weight:700;line-height:1}.forecast-result.pos{color:var(--green)}.forecast-result.neg{color:var(--red)}
.forecast-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:14px}.forecast-metric{background:rgba(255,255,255,.82);border:1px solid var(--line);border-radius:12px;padding:12px}.forecast-metric span{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:var(--text-dim);margin-bottom:5px}.forecast-metric strong{font-family:'Space Grotesk',sans-serif;font-size:15px}
.forecast-line{display:flex;justify-content:space-between;gap:14px;padding:9px 0;border-bottom:1px solid var(--line);font-size:12px}.forecast-line:last-child{border-bottom:0}.forecast-line b{font-family:'Space Grotesk',sans-serif}.forecast-line.total{font-size:13px;font-weight:700}
.forecast-project{padding:10px 0;border-bottom:1px solid var(--line)}.forecast-project:last-child{border-bottom:0}.forecast-project-top{display:flex;justify-content:space-between;gap:10px;font-size:12px;font-weight:600}.forecast-project small{display:block;color:var(--text-dim);margin-top:3px;line-height:1.4}
.forecast-controls{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px}.forecast-controls .field{margin:0}.forecast-note{font-size:10px;color:var(--text-dim);line-height:1.5;margin-top:10px}
@media(max-width:370px){.forecast-grid,.forecast-controls{grid-template-columns:1fr}}
`;
document.head.append(style);

const wrap=document.createElement('section');
wrap.className='forecast-wrap';
wrap.innerHTML=`
  <div class="section-label" style="margin-top:4px"><span class="lbl-text">Прогноз</span><span class="section-label-line"></span></div>
  <div id="forecastMain"></div>
  <details class="finance-disclosure">
    <summary>Показать расчёт прогноза и проекты</summary>
    <div class="section-label finance-inner-label"><span class="lbl-text">Из чего складывается прогноз</span><span class="section-label-line"></span></div>
    <div class="card" id="forecastBreakdown"></div>
    <div class="section-label finance-inner-label"><span class="lbl-text">Проекты в прогнозе</span><span class="section-label-line"></span></div>
    <div class="card" id="forecastProjects"></div>
  </details>
`;
const first=view.querySelector('.workspace-head')?.nextSibling || view.firstChild;
view.insertBefore(wrap, first);

function num(v){const n=Number(v);return Number.isFinite(n)?n:0;}
function money(v){return fmtMoney(num(v));}
function monthKey(d=new Date()){return d.toISOString().slice(0,7);}
function inMonth(date,key){return !!date && String(date).slice(0,7)===key;}
function monthBounds(key){
 const [y,m]=key.split('-').map(Number);
 const start=new Date(y,m-1,1), end=new Date(y,m,0);
 return {start,end,days:end.getDate()};
}
function endOfMonthISO(key){const b=monthBounds(key);return b.end.toISOString().slice(0,10);}
function activeEmployees(){return (state.employees||[]).filter(e=>e.active!==false && !e.deleted_at);}
function salaryTotal(){
 const rows=activeEmployees().filter(e=>e.is_salaried);
 const detected=rows.reduce((s,e)=>s+num(e.salary ?? e.fixed_salary ?? e.monthly_salary),0);
 return detected>0?detected:100000;
}
function projectTeamCost(p){
 try{
  if(p.fee_base==='m2'){
    return (projectRolePayoutEntries(p.id)||[]).reduce((s,e)=>s+num(e.amount),0);
  }
  const f=getProjectFee(p)||{};
  return num(f.mainFeeAmount)+num(f.coFeeAmount);
 }catch(e){return 0;}
}
function isConstruction(p){
 try{return isConstructionCategory(p.category_id);}catch(e){
  const n=((findCategory?.(p.category_id)?.name)||'').toLowerCase();
  return n.includes('строит')||n.includes('ремонт');
 }
}
function projectDueThisMonth(p,key){
 const end=String(p.end_date||'');
 const status=(typeof findStatus==='function'?findStatus(p.status_id)?.name:'')||'';
 const completed=status==='Завершён';
 const frozen=status==='Заморожен';
 if(frozen || p.deleted_at) return false;
 if(inMonth(end,key)) return true;
 // Просроченный долг клиента также должен попасть в ближайший текущий прогноз.
 if(key===monthKey() && end && end<monthBounds(key).start.toISOString().slice(0,10) && num(p.price)>num(p.advance) && !completed) return true;
 return false;
}
function projectRows(key){
 return (state.projects||[]).filter(p=>!isConstruction(p) && projectDueThisMonth(p,key)).map(p=>{
   const price=num(p.price), received=num(p.advance), expected=Math.max(0,price-received);
   const direct=Math.max(0,num(p.expenses));
   const team=Math.max(0,projectTeamCost(p));
   return {p,expected,direct,team,net:expected-direct-team};
 }).filter(r=>r.expected||r.direct||r.team);
}
function recurringIncome(key){
 const operationalIncome=i=>!i.deleted_at && (typeof isOperationalCompanyIncome!=='function' || isOperationalCompanyIncome(i));
 const entered=(state.companyIncome||[]).filter(i=>operationalIncome(i) && inMonth(i.income_date,key)).reduce((s,i)=>s+num(i.amount),0);
 // Если аренда за месяц уже занесена в доходы, второй раз 20 000 ₽ не добавляем.
 const hasRent=(state.companyIncome||[]).some(i=>operationalIncome(i) && inMonth(i.income_date,key) && String(i.category||'').toLowerCase().includes('аренд'));
 return {entered,autoRent:hasRent?0:20000};
}
function settings(){
 if(localStorage.getItem('finance_debt_zero_20260923')!=='1'){
   localStorage.setItem('forecast_debt_payment','0');
   localStorage.setItem('forecast_debt_workers','0');
   localStorage.setItem('forecast_debt_furniture','0');
   localStorage.setItem('finance_debt_zero_20260923','1');
 }
 return {
  rent: num(localStorage.getItem('forecast_rent') ?? 110000),
  internet: num(localStorage.getItem('forecast_internet') ?? 2500),
  reelsUnit: num(localStorage.getItem('forecast_reels_unit') ?? 2000),
  debtPayment: num(localStorage.getItem('forecast_debt_payment') ?? 0),
  debtWorkers: num(localStorage.getItem('forecast_debt_workers') ?? 0),
  debtFurniture: num(localStorage.getItem('forecast_debt_furniture') ?? 0)
 };
}
function renderForecast(){
 const key=$('forecast-month')?.value || monthKey();
 const set=settings(), bounds=monthBounds(key);
 const reelsDays=Math.ceil(bounds.days/2), reels=reelsDays*set.reelsUnit;
 const salaries=salaryTotal();
 const bonuses=(state.ledger||[]).filter(l=>!l.deleted_at && l.type==='bonus' && inMonth(l.entry_date,key)).reduce((s,l)=>s+num(l.amount),0);
 const officeRows=(state.companyExpenses||[]).filter(x=>!x.deleted_at && inMonth(x.expense_date,key) && (typeof isOperationalCompanyExpense!=='function' || isOperationalCompanyExpense(x)));
 const recordedRent=officeRows.filter(x=>String(x.category||'').toLowerCase().includes('аренд')).reduce((s,x)=>s+num(x.amount),0);
 const recordedInternet=officeRows.filter(x=>/интернет|связь/i.test(String(x.category||''))).reduce((s,x)=>s+num(x.amount),0);
 const officeExtras=officeRows.filter(x=>!/аренд|интернет|связь|реклам|продвиж/i.test(String(x.category||''))).reduce((s,x)=>s+num(x.amount),0);
 const rentCost=recordedRent||set.rent;
 const internetCost=recordedInternet||set.internet;
 const rows=projectRows(key);
 const projectsIncome=rows.reduce((s,r)=>s+r.expected,0);
 const direct=rows.reduce((s,r)=>s+r.direct,0);
 const team=rows.reduce((s,r)=>s+r.team,0);
 const extra=recurringIncome(key);
 const income=projectsIncome+extra.entered+extra.autoRent;
 const fixed=rentCost+internetCost+salaries+bonuses+reels+officeExtras;
 const operating=income-fixed-direct-team;
 const debtTotal=set.debtWorkers+set.debtFurniture;
 const plannedDebtPayment=debtTotal>0?Math.min(set.debtPayment,debtTotal):0;
 const afterDebt=operating-plannedDebtPayment;
 const remainingDebt=Math.max(0,debtTotal-plannedDebtPayment);
 const cls=afterDebt>=0?'pos':'neg';
 const label=afterDebt>=0?'Ожидаемый плюс':'Ожидаемый минус';
 $('forecastMain').innerHTML=`
 <div class="forecast-hero">
   <div class="forecast-head">
     <div><div class="forecast-title">${label}</div><div class="forecast-sub">Прогноз на месяц по текущим проектам и обязательным расходам.</div></div>
     <div style="min-width:126px"><div class="field" style="margin:0"><label>Месяц</label><input type="month" id="forecast-month" value="${key}"></div></div>
   </div>
   <div class="forecast-result ${cls}">${money(afterDebt)}</div>
   <div class="forecast-grid forecast-grid-simple">
     <div class="forecast-metric"><span>Поступления</span><strong>${money(income)}</strong></div>
     <div class="forecast-metric"><span>Расходы</span><strong>${money(fixed+direct+team)}</strong></div>
     <div class="forecast-metric"><span>Результат месяца</span><strong>${money(operating)}</strong></div>
   </div>
 </div>`;

 $('forecastBreakdown').innerHTML=`
   ${debtTotal>0?`<div class="forecast-controls">
     <div class="field"><label>Платёж по долгам в этом месяце, ₽</label><input type="number" id="forecast-debt-payment" min="0" step="1000" max="${debtTotal}" value="${plannedDebtPayment}"></div>
     <div class="field"><label>Долг после этого платежа</label><input type="text" readonly value="${money(remainingDebt)}"></div>
   </div>
   <div class="forecast-note">Текущий долг: ${money(debtTotal)}. После планового платежа останется ${money(remainingDebt)}.</div>`:`<div class="forecast-note forecast-note-ok">Долгов компании сейчас нет.</div>`}
   <div class="forecast-note">Reels: ${reelsDays} выходов × ${money(set.reelsUnit)} = ${money(reels)}.</div>
   <div class="forecast-line"><span>Остатки оплат по проектам месяца</span><b>+${money(projectsIncome)}</b></div>
   <div class="forecast-line"><span>Прочие доходы, уже внесённые</span><b>+${money(extra.entered)}</b></div>
   <div class="forecast-line"><span>Субаренда, если ещё не внесена</span><b>+${money(extra.autoRent)}</b></div>
   <div class="forecast-line"><span>Аренда офиса</span><b>−${money(rentCost)}</b></div>
   <div class="forecast-line"><span>Интернет / связь</span><b>−${money(internetCost)}</b></div>
   <div class="forecast-line"><span>Фиксированные зарплаты</span><b>−${money(salaries)}</b></div>
   <div class="forecast-line"><span>Премии сотрудникам</span><b>−${money(bonuses)}</b></div>
   <div class="forecast-line"><span>Доп. расходы офиса</span><b>−${money(officeExtras)}</b></div>
   <div class="forecast-line"><span>Reels · через день</span><b>−${money(reels)}</b></div>
   <div class="forecast-line"><span>Прямые расходы проектов</span><b>−${money(direct)}</b></div>
   <div class="forecast-line"><span>Гонорары команды по проектам</span><b>−${money(team)}</b></div>
   <div class="forecast-line total"><span>Операционный итог</span><b>${money(operating)}</b></div>
   ${debtTotal>0?`<div class="forecast-line total"><span>После планового платежа по долгам</span><b>${money(afterDebt)}</b></div>`:''}`;

 $('forecastProjects').innerHTML=rows.length?rows.map(r=>`
   <div class="forecast-project">
     <div class="forecast-project-top"><span>${escapeHtml(r.p.name||'Проект')}</span><strong>+${money(r.expected)}</strong></div>
     <small>Срок: ${r.p.end_date?fmtDate(r.p.end_date):'не указан'} · расходы ${money(r.direct)} · команда ${money(r.team)} · вклад до общих расходов ${money(r.net)}</small>
   </div>`).join(''):'<div class="note">На выбранный месяц нет проектных поступлений, которые приложение может уверенно отнести к прогнозу. Укажите сроки проектов — и они появятся здесь автоматически.</div>';

 $('forecast-month')?.addEventListener('change',renderForecast,{once:true});
 $('forecast-debt-payment')?.addEventListener('change',e=>{localStorage.setItem('forecast_debt_payment',String(Math.max(0,num(e.target.value))));renderForecast();},{once:true});
}
window.renderFinancialForecast=renderForecast;

const oldRenderAll=window.renderAll;
if(typeof oldRenderAll==='function'){
 window.renderAll=function(){const r=oldRenderAll.apply(this,arguments);try{renderForecast();}catch(e){console.warn('[Forecast]',e);}return r;};
}
const oldFinance=window.renderFinance;
if(typeof oldFinance==='function'){
 window.renderFinance=function(){const r=oldFinance.apply(this,arguments);try{renderForecast();}catch(e){console.warn('[Forecast]',e);}return r;};
}
setTimeout(()=>{try{renderForecast();}catch(e){console.warn('[Forecast init]',e);}},700);
})();


/* ARHITTEK FINANCE VISUAL WORKSPACE V2 */
(()=>{
'use strict';

const view=document.getElementById('view-finance');
if(!view || window.__arhittekFinanceVisualV2) return;
window.__arhittekFinanceVisualV2=true;

const byId=id=>document.getElementById(id);
const n=v=>{const x=Number(v);return Number.isFinite(x)?x:0;};
const cash=v=>fmtMoney(n(v));
const esc=v=>{try{return escapeHtml(v);}catch(e){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}};
const inRange=(d,from,to)=>!!d && (!from||d>=from) && (!to||d<=to);

function period(){
  try{return financeCurrentRange();}catch(e){
    const d=new Date(), y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0');
    const last=new Date(y,d.getMonth()+1,0).getDate();
    return {from:`${y}-${m}-01`,to:`${y}-${m}-${String(last).padStart(2,'0')}`};
  }
}
function periodName(from,to){
  try{return financePeriodLabel(from,to);}catch(e){return `${from||''} — ${to||''}`;}
}
function completedRows(from,to){
  return (state.projects||[]).filter(p=>{
    if(p.deleted_at) return false;
    const st=typeof findStatus==='function'?findStatus(p.status_id):null;
    if(!st || st.name!=='Завершён') return false;
    const d=typeof timesheetProjectRefDate==='function'?timesheetProjectRefDate(p):(p.end_date||'');
    return inRange(d,from,to);
  }).map(p=>{
    let revenue=0, cost=0;
    try{
      if(isConstructionCategory(p.category_id)){
        const f=getConstructionFinancials(p);
        revenue=n(f.received)+n(f.directPaid);
        cost=n(f.directCosts);
      }else{
        revenue=n(p.price);
        cost=n(getProjectExpenses(p));
      }
    }catch(e){revenue=n(p.price);cost=n(p.expenses);}
    let dept='Проекты';
    try{dept=financeDeptOf(p)||dept;}catch(e){}
    return {p,revenue,cost,dept};
  }).sort((a,b)=>b.revenue-a.revenue);
}
function payrollRows(from,to){
  try{
    const earned=completedProjectEarningsForRange(from,to).employees;
    const split=splitPayrollByEmployee(earned).result;
    return payrollEmployees().filter(e=>e.active!==false&&!e.deleted_at || n(split[e.id]?.payout)>0).map(e=>{
      const row=split[e.id]||{salary:0,earned:0,payout:0};
      const method=n(row.salary)>0?'Оклад'+(n(row.earned)>0?' + проекты':''):(n(row.earned)>0?'По проектам':'Без начислений');
      return {employee:e,salary:n(row.salary),earned:n(row.earned),payout:n(row.payout),method};
    }).sort((a,b)=>b.payout-a.payout);
  }catch(e){return [];}
}
function removeLabelBefore(el){
  const prev=el?.previousElementSibling;
  if(prev?.classList?.contains('section-label')) prev.remove();
}
function moveWithLabelRemoved(el,target){
  if(!el||!target) return;
  removeLabelBefore(el);
  target.appendChild(el);
}

const oldHeader=byId('financeBack')?.parentElement;
if(oldHeader) oldHeader.style.display='none';
view.querySelector('.finance-intro')?.remove();

const tabs=document.createElement('div');
tabs.id='financeVisualTabs';
tabs.className='finance-visual-tabs';
tabs.setAttribute('role','tablist');
tabs.innerHTML=[
  ['overview','Обзор'],
  ['income','Доходы'],
  ['expense','Расходы'],
  ['team','Команда'],
  ['forecast','Прогноз'],
  ['reserve','Резерв'],
  ['amortization','Амортизация']
].map(([id,label])=>`<button type="button" role="tab" data-fin-tab="${id}">${label}</button>`).join('');

const workspaceHead=view.querySelector('.workspace-head');
if(workspaceHead) workspaceHead.insertAdjacentElement('afterend',tabs);
else view.prepend(tabs);

const panels=document.createElement('div');
panels.className='finance-visual-panels';
tabs.insertAdjacentElement('afterend',panels);

function makePanel(id){
  const el=document.createElement('section');
  el.className='finance-visual-panel';
  el.dataset.finPanel=id;
  el.hidden=true;
  panels.appendChild(el);
  return el;
}
const overview=makePanel('overview');
const income=makePanel('income');
const expense=makePanel('expense');
const team=makePanel('team');
const forecast=makePanel('forecast');
const reserve=makePanel('reserve');
makePanel('amortization');

const analytics=byId('analyticsBlock');
moveWithLabelRemoved(analytics,overview);
const flow=document.createElement('div');
flow.id='financeFlowMap';
overview.appendChild(flow);

const incomeVisual=document.createElement('div');
incomeVisual.id='financeIncomeVisual';
income.appendChild(incomeVisual);
const companyIncome=byId('companyIncomeList');
moveWithLabelRemoved(companyIncome,income);
const incomeButton=[...view.querySelectorAll('button')].find(b=>(b.getAttribute('onclick')||'').includes('openCompanyIncomeSheet'));
if(incomeButton) income.appendChild(incomeButton);

const expenseVisual=document.createElement('div');
expenseVisual.id='financeExpenseVisual';
expense.appendChild(expenseVisual);
const teamVisual=document.createElement('div');
teamVisual.id='financeTeamVisual';
team.appendChild(teamVisual);
const salaryCard=byId('finSalariesCard');
if(salaryCard){
  removeLabelBefore(salaryCard);
  const details=document.createElement('details');
  details.className='finance-visual-disclosure';
  details.innerHTML='<summary>Показать только фиксированные оклады</summary>';
  details.appendChild(salaryCard);
  team.appendChild(details);
}

const forecastWrap=view.querySelector('.forecast-wrap');
if(forecastWrap) forecast.appendChild(forecastWrap);

const reserveVisual=document.createElement('div');
reserveVisual.id='financeReserveVisual';
reserve.appendChild(reserveVisual);
const budget=byId('companyBudgetBlock');
moveWithLabelRemoved(budget,reserve);

function setTab(id,remember=true){
  const valid=['overview','income','expense','team','forecast','reserve','amortization'];
  if(!valid.includes(id)) id='overview';
  tabs.querySelectorAll('[data-fin-tab]').forEach(b=>{
    const on=b.dataset.finTab===id;
    b.classList.toggle('active',on);
    b.setAttribute('aria-selected',on?'true':'false');
  });
  panels.querySelectorAll('.finance-visual-panel').forEach(p=>p.hidden=p.dataset.finPanel!==id);
  if(remember){try{sessionStorage.setItem('arhittek_finance_tab',id);}catch(e){}}
  if(id==='forecast'){try{window.renderFinancialForecast?.();}catch(e){}}
  if(id==='reserve'){try{const r=period();renderCompanyBudget?.(r.from,r.to);}catch(e){}}
}
tabs.addEventListener('click',e=>{
  const b=e.target.closest('[data-fin-tab]');
  if(b) setTab(b.dataset.finTab);
});
window.setFinanceVisualTab=setTab;

function renderVisuals(){
  const {from,to}=period();
  let f;
  try{f=computeFinancePeriod(from,to);}catch(e){return;}
  const extras=(state.companyIncome||[]).filter(i=>!i.deleted_at && (typeof isOperationalCompanyIncome!=='function' || isOperationalCompanyIncome(i)) && inRange(i.income_date,from,to));
  const extraTotal=extras.reduce((s,i)=>s+n(i.amount),0);
  const totalIncome=n(f.revenue)+extraTotal;
  const totalExpense=n(f.totalExpenses);
  const result=n(f.netProfit)+extraTotal;
  const amort=result>0?result*.10:0;
  const rows=completedRows(from,to);
  const payRows=payrollRows(from,to);
  const label=periodName(from,to);

  const kpiGrid=analytics?.querySelector('.finance-kpi-grid');
  if(kpiGrid){
    let reserveKpi=kpiGrid.querySelector('.finance-kpi-reserve');
    if(!reserveKpi){
      reserveKpi=document.createElement('div');
      reserveKpi.className='finance-kpi finance-kpi-reserve';
      kpiGrid.appendChild(reserveKpi);
    }
    reserveKpi.innerHTML=`<span>Амортизация</span><strong>${cash(amort)}</strong><small>10% положительного результата</small>`;
  }

  if(flow) flow.innerHTML=`
    <div class="finance-visual-title"><div><span>Движение денег</span><strong>Как формируется результат</strong></div><small>${esc(label)}</small></div>
    <div class="finance-flow-map">
      <div class="finance-flow-node income">
        <span>Выручка</span><strong>${cash(totalIncome)}</strong><small>Проекты + прочие доходы</small>
      </div>
      <div class="finance-flow-connector down"></div>
      <div class="finance-flow-split">
        <div class="finance-flow-node cost"><span>Прямые расходы</span><strong>−${cash(f.projectCosts)}</strong><small>Расходы проектов</small></div>
        <div class="finance-flow-node cost"><span>Команда</span><strong>−${cash(f.payrollPaidOut)}</strong><small>Оклады и гонорары</small></div>
        <div class="finance-flow-node cost"><span>Компания</span><strong>−${cash(f.overhead)}</strong><small>Офис и прочие расходы</small></div>
      </div>
      <div class="finance-flow-merge"></div>
      <div class="finance-flow-node result ${result<0?'negative':''}">
        <span>Осталось компании</span><strong>${cash(result)}</strong><small>${esc(label)}</small>
      </div>
      <div class="finance-flow-tail">
        <div class="finance-flow-node reserve"><span>Амортизация</span><strong>${cash(amort)}</strong><small>10% результата</small></div>
        <button type="button" class="finance-flow-more" onclick="setFinanceVisualTab('reserve')">Резерв подробнее →</button>
      </div>
    </div>`;

  if(incomeVisual){
    const projectItems=rows.length?rows.map(r=>`
      <div class="finance-v-list-row" onclick="try{openProjectSheet('${r.p.id}')}catch(e){}">
        <div><strong>${esc(r.p.name||'Проект')}</strong><small>${esc(r.dept)}</small></div>
        <b>+${cash(r.revenue)}</b>
      </div>`).join(''):'<div class="finance-v-empty">Нет завершённых проектов за выбранный период.</div>';
    const extraItems=extras.length?extras.sort((a,b)=>String(b.income_date||'').localeCompare(String(a.income_date||''))).map(i=>`
      <div class="finance-v-list-row">
        <div><strong>${esc(i.category||i.description||'Прочий доход')}</strong><small>${esc(i.income_date||'')}</small></div>
        <b>+${cash(i.amount)}</b>
      </div>`).join(''):'<div class="finance-v-empty">Прочих доходов за период нет.</div>';
    incomeVisual.innerHTML=`
      <div class="finance-v-hero income-hero"><span>Общий доход</span><strong>${cash(totalIncome)}</strong><small>${esc(label)}</small></div>
      <div class="finance-v-sections">
        <section><div class="finance-v-section-head"><strong>По проектам</strong><span>${cash(f.revenue)}</span></div><div class="finance-v-list">${projectItems}</div></section>
        <section><div class="finance-v-section-head"><strong>Прочие доходы</strong><span>${cash(extraTotal)}</span></div><div class="finance-v-list">${extraItems}</div></section>
      </div>`;
  }

  if(expenseVisual){
    const overheadCats=Object.entries(f.overheadByCat||{}).sort((a,b)=>n(b[1])-n(a[1]));
    const companyExpenses=(state.companyExpenses||[]).filter(x=>!x.deleted_at&&(typeof isOperationalCompanyExpense!=='function'||isOperationalCompanyExpense(x))&&inRange(x.expense_date,from,to)).sort((a,b)=>String(b.expense_date||'').localeCompare(String(a.expense_date||'')));
    const max=Math.max(1,n(f.projectCosts),n(f.payrollPaidOut),n(f.overhead));
    const categoryBars=[
      ['Прямые расходы проектов',n(f.projectCosts)],
      ['Зарплаты и гонорары',n(f.payrollPaidOut)],
      ['Постоянные и прочие расходы',n(f.overhead)]
    ].map(([name,val])=>`
      <div class="finance-expense-bar"><div><span>${esc(name)}</span><b>${cash(val)}</b></div><i><u style="width:${Math.max(3,Math.min(100,val/max*100))}%"></u></i></div>`).join('');
    const details=companyExpenses.length?companyExpenses.map(x=>`
      <div class="finance-v-list-row"><div><strong>${esc(x.category||'Расход')}</strong><small>${esc(x.expense_date||'')}${x.description?' · '+esc(x.description):''}</small></div><b class="negative">−${cash(x.amount)}</b></div>`).join(''):'<div class="finance-v-empty">Дополнительных расходов компании за период нет.</div>';
    const cats=overheadCats.length?overheadCats.map(([name,val])=>`<span class="finance-expense-chip">${esc(name)} · ${cash(val)}</span>`).join(''):'';
    expenseVisual.innerHTML=`
      <div class="finance-v-hero expense-hero"><span>Общие расходы</span><strong>${cash(totalExpense)}</strong><small>${esc(label)}</small></div>
      <div class="finance-expense-bars">${categoryBars}</div>
      ${cats?`<div class="finance-expense-chips">${cats}</div>`:''}
      <div class="finance-v-section-head finance-expense-history-head"><strong>Записи расходов компании</strong><span>${companyExpenses.length}</span></div>
      <div class="finance-v-list">${details}</div>`;
  }

  if(teamVisual){
    const total=payRows.reduce((s,r)=>s+r.payout,0);
    const list=payRows.length?payRows.map(r=>`
      <div class="finance-team-row">
        <div class="finance-team-avatar">${esc((r.employee.name||'?').trim().charAt(0).toUpperCase())}</div>
        <div class="finance-team-main"><strong>${esc(r.employee.name||'Сотрудник')}</strong><small>${esc(r.employee.role||r.method)}</small></div>
        <div class="finance-team-money"><small>${esc(r.method)}</small><strong>${cash(r.payout)}</strong></div>
      </div>`).join(''):'<div class="finance-v-empty">Нет начислений команде за выбранный период.</div>';
    teamVisual.innerHTML=`
      <div class="finance-v-hero team-hero"><span>Всего начислено команде</span><strong>${cash(total)}</strong><small>${esc(label)}</small></div>
      <div class="finance-team-list">${list}</div>`;
  }

  if(reserveVisual){
    const reserveBalance=typeof getCompanyReserveBalance==='function'?getCompanyReserveBalance():190000;
    reserveVisual.innerHTML=`
      <div class="finance-v-hero reserve-hero"><span>Свободно для расходов</span><strong>${cash(Math.max(0,reserveBalance))}</strong>${reserveBalance<0?'<small>Не покрыто деньгами: '+cash(-reserveBalance)+'</small>':''}<small>Указанный остаток средств · с учётом корректировок и выводов</small></div>`;
    if(typeof window.renderFinanceControls==='function') window.renderFinanceControls();
  }
}
window.renderFinanceVisualPanels=renderVisuals;

const oldAnalytics=window.renderAnalytics;
if(typeof oldAnalytics==='function'){
  window.renderAnalytics=function(){
    const r=oldAnalytics.apply(this,arguments);
    try{renderVisuals();}catch(e){console.warn('[Finance visual]',e);}
    return r;
  };
}
const oldFinance=window.renderFinance;
if(typeof oldFinance==='function'){
  window.renderFinance=function(){
    const r=oldFinance.apply(this,arguments);
    try{renderVisuals();}catch(e){console.warn('[Finance visual]',e);}
    return r;
  };
}
const oldAll=window.renderAll;
if(typeof oldAll==='function'){
  window.renderAll=function(){
    const r=oldAll.apply(this,arguments);
    try{renderVisuals();}catch(e){console.warn('[Finance visual]',e);}
    return r;
  };
}

let initial='overview';
try{initial=sessionStorage.getItem('arhittek_finance_tab')||'overview';}catch(e){}
setTab(initial,false);
setTimeout(()=>{try{renderVisuals();}catch(e){console.warn('[Finance visual init]',e);}},850);
})();


/* ARHITTEK FINANCE CONTROLS V3 */
(()=>{
'use strict';
const view=document.getElementById('view-finance');
if(!view || window.__arhittekFinanceControlsV3) return;
window.__arhittekFinanceControlsV3=true;
const $=id=>document.getElementById(id);
const num=v=>{const x=Number(v);return Number.isFinite(x)?x:0;};
const money=v=>fmtMoney(num(v));
const esc=v=>{try{return escapeHtml(v);}catch(e){return String(v??'');}};
const isAdmin=()=>!!window.session?.isAdmin || !!session?.isAdmin;
let editingBonusId=null;

function financeSheet(){
  let o=$('financeControlSheetOverlay');
  if(o) return o;
  o=document.createElement('div');
  o.className='sheet-overlay';
  o.id='financeControlSheetOverlay';
  o.innerHTML=`
    <div class="sheet finance-control-sheet">
      <div class="sheet-handle"></div>
      <div class="sheet-title"><span id="financeControlTitle">Финансовая операция</span><button class="sheet-close" type="button" id="financeControlClose">✕</button></div>
      <div id="financeControlBody"></div>
    </div>`;
  document.body.appendChild(o);
  $('financeControlClose').onclick=closeFinanceControl;
  return o;
}
function closeFinanceControl(){
  $('financeControlSheetOverlay')?.classList.remove('active');
  editingBonusId=null;
}
window.closeFinanceControl=closeFinanceControl;

function activeEmployees(){
  return (state.employees||[]).filter(e=>e.active!==false&&!e.deleted_at);
}
function bonusEntries(){
  return (state.ledger||[]).filter(l=>l.type==='bonus'&&!l.deleted_at).sort((a,b)=>String(b.entry_date||'').localeCompare(String(a.entry_date||'')));
}
function findBonus(id){return bonusEntries().find(x=>String(x.id)===String(id));}

window.openFinanceBonusSheet=function(id=null){
  if(!isAdmin()){showToast('Требуются права администратора');return;}
  editingBonusId=id;
  const row=id?findBonus(id):null;
  const o=financeSheet();
  $('financeControlTitle').textContent=row?'Редактировать премию':'Назначить премию';
  $('financeControlBody').innerHTML=`
    <div class="field"><label>Сотрудник</label><select id="finance-bonus-employee">${activeEmployees().map(e=>`<option value="${e.id}">${esc(e.name)}${e.role?' · '+esc(e.role):''}</option>`).join('')}</select></div>
    <div class="field-row">
      <div class="field"><label>Сумма, ₽</label><input id="finance-bonus-amount" type="number" min="1" step="500" placeholder="0"></div>
      <div class="field"><label>Дата начисления</label><input id="finance-bonus-date" type="date"></div>
    </div>
    <div class="field"><label>За что премия</label><textarea rows="3" id="finance-bonus-desc" placeholder="например: за сдачу проекта раньше срока"></textarea></div>
    <button type="button" class="btn btn-primary" id="finance-bonus-save">${row?'Сохранить изменения':'Назначить премию'}</button>
    ${row?'<button type="button" class="btn btn-danger finance-control-danger" id="finance-bonus-delete">Удалить премию</button>':''}
  `;
  if(row){
    $('finance-bonus-employee').value=row.payee_employee_id||'';
    $('finance-bonus-amount').value=row.amount||'';
    $('finance-bonus-date').value=row.entry_date||'';
    $('finance-bonus-desc').value=row.description||'';
  }else{
    $('finance-bonus-date').value=financeToday();
  }
  $('finance-bonus-save').onclick=saveFinanceBonus;
  if(row) $('finance-bonus-delete').onclick=deleteFinanceBonus;
  o.classList.add('active');
};

async function saveFinanceBonus(){
  if(!isAdmin()) return;
  const employee=$('finance-bonus-employee')?.value;
  const amount=num($('finance-bonus-amount')?.value);
  const entry_date=$('finance-bonus-date')?.value;
  const description=($('finance-bonus-desc')?.value||'').trim();
  if(!employee){showToast('Выберите сотрудника');return;}
  if(amount<=0){showToast('Укажите сумму премии');return;}
  if(!entry_date){showToast('Укажите дату');return;}
  try{
    const payload={type:'bonus',project_id:null,payee_employee_id:employee,amount,entry_date,description:description||'Премия',received_by:session?.employeeId||null};
    let q;
    if(editingBonusId) q=await sb.from('ledger_entries').update(payload).eq('id',editingBonusId);
    else q=await sb.from('ledger_entries').insert(payload);
    if(q.error) throw q.error;
    closeFinanceControl();
    showToast(editingBonusId?'Премия изменена':'Премия назначена');
    await loadAll();
    try{renderTimesheet();}catch(e){}
    try{renderFinanceVisualPanels();}catch(e){}
  }catch(e){console.error(e);showToast('Не удалось сохранить премию');}
}
async function deleteFinanceBonus(){
  if(!editingBonusId||!confirm('Удалить эту премию?')) return;
  try{
    const {error}=await sb.from('ledger_entries').delete().eq('id',editingBonusId);
    if(error) throw error;
    closeFinanceControl();
    showToast('Премия удалена');
    await loadAll();
  }catch(e){console.error(e);showToast('Ошибка удаления премии');}
}

window.openReserveCorrection=function(){
  if(!isAdmin()){showToast('Требуются права администратора');return;}
  const current=typeof getCompanyReserveBalance==='function'?getCompanyReserveBalance():190000;
  const o=financeSheet();
  $('financeControlTitle').textContent='Корректировать резерв';
  $('financeControlBody').innerHTML=`
    <div class="finance-current-balance"><span>Сейчас в резерве</span><strong>${money(current)}</strong></div>
    <div class="field"><label>Фактический остаток резерва, ₽</label><input id="finance-reserve-target" type="number" min="0" step="0.01" value="${Math.max(0,Math.round(current*100)/100)}"></div>
    <div class="field"><label>Комментарий</label><textarea rows="3" id="finance-reserve-comment" placeholder="Сверка наличных и банковских счетов"></textarea></div>
    <button type="button" class="btn btn-primary" id="finance-reserve-save">Сохранить фактический резерв</button>
  `;
  $('finance-reserve-save').onclick=saveReserveCorrection;
  o.classList.add('active');
};
async function saveReserveCorrection(){
  const current=typeof getCompanyReserveBalance==='function'?getCompanyReserveBalance():190000;
  const field=$('finance-reserve-target');
  const target=field.valueAsNumber;
  if(!Number.isFinite(target)||field.validity.stepMismatch){showToast('Укажите фактический остаток с точностью до копейки');return;}
  const comment=($('finance-reserve-comment')?.value||'').trim();
  if(target<0){showToast('Резерв не может быть отрицательным');return;}
  const delta=(Math.round(target*100)-Math.round(current*100))/100;
  if(delta===0){closeFinanceControl();showToast('Резерв уже совпадает');return;}
  const today=financeToday();
  try{
    if(delta>0){
      const {error}=await sb.from('company_income').insert({category:RESERVE_INCREASE_CATEGORY,amount:delta,income_date:today,description:comment||'Корректировка фактического резерва'});
      if(error) throw error;
    }else{
      const {error}=await sb.from('company_expenses').insert({category:RESERVE_DECREASE_CATEGORY,amount:Math.abs(delta),expense_date:today,description:comment||'Корректировка фактического резерва'});
      if(error) throw error;
    }
    closeFinanceControl();showToast('Резерв скорректирован');await loadAll();
  }catch(e){console.error(e);showToast('Не удалось скорректировать резерв');}
}

window.openCompanyWithdrawal=function(){
  if(!isAdmin()){showToast('Требуются права администратора');return;}
  openCompanyExpenseSheet(null,COMPANY_WITHDRAWAL_CATEGORY);
};

function renderFinanceControls(){
  const team=document.querySelector('.finance-visual-panel[data-fin-panel="team"]');
  const expense=document.querySelector('.finance-visual-panel[data-fin-panel="expense"]');
  const reserve=document.querySelector('.finance-visual-panel[data-fin-panel="reserve"]');
  const teamVisual=$('financeTeamVisual');
  const expenseVisual=$('financeExpenseVisual');
  const reserveVisual=$('financeReserveVisual');
  if(!team||!expense||!reserve) return;

  let bonusActions=$('financeBonusActions');
  if(!bonusActions){
    bonusActions=document.createElement('div');
    bonusActions.id='financeBonusActions';
    bonusActions.className='finance-management-actions';
    teamVisual?.insertAdjacentElement('afterend',bonusActions);
  }
  const bonuses=bonusEntries();
  const {from,to}=(()=>{try{return financeCurrentRange();}catch(e){return {from:'0000-01-01',to:'9999-12-31'};}})();
  const periodBonuses=bonuses.filter(b=>(b.entry_date||'')>=from&&(b.entry_date||'')<=to);
  bonusActions.innerHTML=`
    ${isAdmin()?'<button type="button" class="btn btn-primary" onclick="openFinanceBonusSheet()">+ Назначить премию</button>':''}
    <details class="finance-visual-disclosure finance-bonus-history" ${periodBonuses.length?'':'open'}>
      <summary>Премии за период · ${periodBonuses.length}</summary>
      <div class="finance-management-list">
      ${periodBonuses.length?periodBonuses.map(b=>{
        const emp=(state.employees||[]).find(e=>e.id===b.payee_employee_id);
        return `<div class="finance-management-row"><div><strong>${esc(emp?.name||'Сотрудник')}</strong><small>${esc(b.entry_date||'')}${b.description?' · '+esc(b.description):''}</small></div><div><b>${money(b.amount)}</b>${isAdmin()?`<button type="button" class="icon-btn" onclick="openFinanceBonusSheet('${b.id}')">✎</button>`:''}</div></div>`;
      }).join(''):'<div class="finance-v-empty">Премий за выбранный период нет.</div>'}
      </div>
    </details>`;

  let expenseManage=$('financeExpenseManage');
  if(!expenseManage){
    expenseManage=document.createElement('div');
    expenseManage.id='financeExpenseManage';
    expenseManage.className='finance-management-block';
    expenseVisual?.insertAdjacentElement('afterend',expenseManage);
  }
  const operational=(state.companyExpenses||[]).filter(x=>!x.deleted_at&&(typeof isOperationalCompanyExpense!=='function'||isOperationalCompanyExpense(x))).sort((a,b)=>String(b.expense_date||'').localeCompare(String(a.expense_date||'')));
  expenseManage.innerHTML=`
    <details class="finance-visual-disclosure">
      <summary>Управление расходами · ${operational.length}</summary>
      <div class="finance-management-list">
      ${operational.length?operational.slice(0,30).map(x=>`<div class="finance-management-row"><div><strong>${esc(x.category||'Расход')}</strong><small>${esc(x.expense_date||'')}${x.description?' · '+esc(x.description):''}</small></div><div><b class="negative">−${money(x.amount)}</b>${isAdmin()?`<button type="button" class="icon-btn" onclick="openCompanyExpenseSheet('${x.id}')">✎</button>`:''}</div></div>`).join(''):'<div class="finance-v-empty">Расходов пока нет.</div>'}
      </div>
    </details>`;

  const actualReserve=typeof getCompanyReserveBalance==='function'?getCompanyReserveBalance():190000;
  if(reserveVisual){
    const withdrawals=(state.companyExpenses||[]).filter(x=>!x.deleted_at&&x.category===COMPANY_WITHDRAWAL_CATEGORY).sort((a,b)=>String(b.expense_date||'').localeCompare(String(a.expense_date||'')));
    const corrections=[
      ...(state.companyIncome||[]).filter(x=>!x.deleted_at&&x.category===RESERVE_INCREASE_CATEGORY).map(x=>({...x,_dir:1,_date:x.income_date})),
      ...(state.companyExpenses||[]).filter(x=>!x.deleted_at&&x.category===RESERVE_DECREASE_CATEGORY).map(x=>({...x,_dir:-1,_date:x.expense_date}))
    ].sort((a,b)=>String(b._date||'').localeCompare(String(a._date||'')));
    reserveVisual.innerHTML=`
      <div class="finance-v-hero reserve-hero"><span>Фактический резерв компании</span><strong>${money(actualReserve)}</strong><small>Старт: 190 000 ₽ на 23.09.2026 · корректируется вручную по фактическому остатку</small></div>
      ${isAdmin()?'<div class="finance-management-actions reserve-actions"><button type="button" class="btn btn-primary" onclick="openReserveCorrection()">Корректировать резерв</button><button type="button" class="btn btn-secondary" onclick="openCompanyWithdrawal()">Вывести деньги</button></div>':''}
      <div class="finance-reserve-cards"><div><span>Выводов за всё время</span><strong>${money(withdrawals.reduce((s,x)=>s+num(x.amount),0))}</strong></div><div><span>Корректировок</span><strong>${corrections.length}</strong></div></div>
      <details class="finance-visual-disclosure"><summary>История резерва и выводов</summary><div class="finance-management-list">
        <div class="finance-management-row finance-opening-row"><div><strong>Стартовый резерв</strong><small>23.09.2026 · зафиксированный фактический остаток</small></div><div><b>+${money(190000)}</b></div></div>
        ${[...withdrawals.map(x=>({...x,_kind:'Вывод',_dir:-1,_date:x.expense_date})),...corrections].sort((a,b)=>String(b._date||'').localeCompare(String(a._date||''))).map(x=>`<div class="finance-management-row"><div><strong>${esc(x._kind||'Корректировка')}</strong><small>${esc(x._date||'')}${x.description?' · '+esc(x.description):''}</small></div><div><b class="${x._dir<0?'negative':''}">${x._dir<0?'−':'+'}${money(x.amount)}</b>${x._kind==='Вывод'&&isAdmin()?`<button type="button" class="icon-btn" title="Редактировать вывод" onclick="openCompanyExpenseSheet('${x.id}')">✎</button>`:''}</div></div>`).join('')}
      </div></details>`;
  }
  const flowReserve=document.querySelector('.finance-flow-node.reserve');
  if(flowReserve) flowReserve.innerHTML=`<span>Резерв компании</span><strong>${money(actualReserve)}</strong><small>Фактический остаток</small>`;
}
window.renderFinanceControls=renderFinanceControls;

const oldVisual=window.renderFinanceVisualPanels;
if(typeof oldVisual==='function'){
  window.renderFinanceVisualPanels=function(){
    const r=oldVisual.apply(this,arguments);
    try{renderFinanceControls();}catch(e){console.warn('[Finance controls]',e);}
    return r;
  };
}
const oldAll=window.renderAll;
if(typeof oldAll==='function'){
  window.renderAll=function(){
    const r=oldAll.apply(this,arguments);
    setTimeout(()=>{try{renderFinanceControls();}catch(e){}},0);
    return r;
  };
}
setTimeout(()=>{try{renderFinanceControls();}catch(e){console.warn('[Finance controls init]',e);}},1050);
})();



/* ARHITTEK FINANCE OBLIGATIONS V4 */
(()=>{
'use strict';
if(window.__arhittekFinanceObligationsV4)return;
window.__arhittekFinanceObligationsV4=true;
const $=id=>document.getElementById(id), n=v=>Number.isFinite(Number(v))?Number(v):0;
const cash=v=>fmtMoney(n(v));
const esc=v=>{try{return escapeHtml(String(v??''));}catch(e){return String(v??'');}};
const dateISO=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const today=financeToday, isAdmin=()=>!!(window.session?.isAdmin||session?.isAdmin);
const monthName=k=>{const a=String(k||'').split('-').map(Number);return a[0]&&a[1]?new Date(a[0],a[1]-1,1).toLocaleDateString('ru-RU',{month:'long',year:'numeric'}):k;};
const day=(key,d)=>Math.max(1,Math.min(28,parseInt(localStorage.getItem(key)||d,10)||d));
const payroll=month=>{
 const {from,to}=timesheetMonthRange(month);
 return splitPayrollByEmployee(completedProjectEarningsForRange(from,to).employees).result;
};
const accrued=(emp,month)=>n(payroll(month)[emp]?.payout);
const paid=(emp,month,total)=>salaryPaymentState(emp,month,total).paid;
const balance=(emp,month,total)=>salaryPaymentState(emp,month,total).remaining;
function salaryDue(month){const a=month.split('-').map(Number),d=day('finance_salary_due_day',5),x=new Date(a[0],a[1],d);return dateISO(x);}
function dueThisMonth(month,key,def){const a=month.split('-'),d=day(key,def);return a[0]+'-'+a[1]+'-'+String(d).padStart(2,'0');}
const overdue=(sum,due)=>n(sum)>0&&today()>due;
window.salaryPaidForMonth=paid;
window.salaryBalanceForMonth=balance;
window.salaryPaymentsForMonth=(emp,month)=>salaryPaymentState(emp,month,0).rows;

function style(){
 if($('financeObligationStyle'))return;
 const s=document.createElement('style');s.id='financeObligationStyle';s.textContent=`
 #timesheetCard{padding:0;background:transparent;border:0}
 .payroll-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:8px}
 .payroll-summary>div,.payroll-card{border:1px solid var(--line);border-radius:14px;background:var(--card)}
 .payroll-summary>div{min-width:0;padding:12px}
 .payroll-summary>div:first-child{border-color:var(--blue);background:var(--blue-soft)}
 .payroll-summary span,.payroll-caption,.payroll-detail-label{display:block;font-size:.84rem;color:var(--text-dim)}
 .payroll-summary strong{display:block;margin-top:4px;font-size:clamp(1.125rem,3vw,1.55rem);line-height:1.2;overflow-wrap:anywhere}
 .payroll-card{margin:0 0 10px;overflow:hidden}
 .payroll-card.late{border-color:var(--red)}
 .payroll-head{display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;min-height:56px;padding:13px;text-align:left;color:var(--text);background:none;border:0;cursor:pointer;font:inherit}
 .payroll-head>span{min-width:0;overflow-wrap:anywhere}
 .payroll-head .payroll-balance{text-align:right}
 .payroll-head[aria-expanded=true] .payroll-arrow{transform:rotate(90deg)}
 .payroll-arrow{display:inline-block;color:var(--text-dim);margin-right:6px}
 .payroll-caption{margin-top:3px}
 .payroll-metrics{display:flex;flex-wrap:wrap;justify-content:space-between;gap:7px 15px;margin:0;padding:0 13px 12px;font-size:.86rem}
 .payroll-metrics>div{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px}
 .payroll-metrics dt{color:var(--text-dim)}
 .payroll-metrics dd{margin:0;font-weight:650}
 .payroll-paid{color:var(--green)}
 .payroll-due{color:var(--red)}
 .payroll-pay{margin:0 13px 12px;width:calc(100% - 26px);min-height:44px}
 .payroll-more{border-top:1px solid var(--line);padding:12px 13px}
 .payroll-more h3{font:inherit;font-weight:700;margin:0 0 2px}
 .payroll-more section+section{margin-top:16px}
 .payroll-detail{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line);font-size:.9rem}
 .payroll-detail>div{min-width:0;overflow-wrap:anywhere}
 .payroll-detail-amount{text-align:right;font-variant-numeric:tabular-nums}
 .payroll-detail button{min-width:44px;min-height:44px}
 .payroll-status{margin:0 13px 10px;font-size:.85rem}
 .payroll-period-notes{margin:8px 0 14px}
 .payroll-period-notes .note{margin:6px 0}
 .payroll-advance-picker{margin:0 0 12px;padding:0 12px 10px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
 .payroll-advance-picker summary{cursor:pointer;padding-top:11px;font-size:.91rem;font-weight:650;color:var(--blue)}
 .payroll-advance-picker .field{margin:10px 0}
 .status-pill{font-size:9px;font-weight:700;padding:3px 7px;border-radius:15px;background:rgba(232,163,61,.1);color:var(--gold)}
 .status-pill.ok{background:rgba(50,170,105,.1);color:var(--green)}
 .status-pill.late{background:rgba(220,70,70,.1);color:var(--red)}
 .obligation-row{border:1px solid var(--line);border-radius:12px;padding:11px;margin-bottom:7px}.obligation-top{display:flex;justify-content:space-between;gap:10px}.obligation-top>div:last-child{text-align:right}.obligation-settings{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.obligation-settings .field{margin:0}
 @media(max-width:520px){.payroll-summary{grid-template-columns:1fr 1fr}.payroll-summary>div:first-child{grid-column:1/-1}.obligation-settings{grid-template-columns:1fr}}
 `;
 document.head.appendChild(s);
}
function pill(left,due){return left<=0?'<span class="status-pill ok">Оплачено</span>':overdue(left,due)?'<span class="status-pill late">Просрочено</span>':'<span class="status-pill">К оплате</span>';}

function payrollDetail(title,description,label,amount,kind='',action=''){
 return '<div class="payroll-detail"><div><strong>'+esc(title)+'</strong>'+
  (description?'<span class="payroll-caption">'+esc(description)+'</span>':'')+'</div>'+
  '<div class="payroll-detail-amount '+kind+'"><span class="payroll-detail-label">'+esc(label)+'</span><strong>'+cash(amount)+'</strong>'+action+'</div></div>';
}

renderTimesheet=function(){
 if(!isOwner())return;
 const input=$('ts-month'),card=$('timesheetCard');
 if(!input||!card)return;
 if(!state.salaryHistory){
  card.innerHTML='<div class="empty-state">История окладов недоступна. Обновите данные.</div>';
  return;
 }
 style();
 if(!input.value)input.value=today().slice(0,7);
 const month=input.value,{from,to}=timesheetMonthRange(month);
 const {employees:earned}=completedProjectEarningsForRange(from,to);
 const projects=new Map(getFinancialProjects().map(project=>[project.id,project]));
 const rows=payrollEmployees().map(employee=>{
  const accrual=earned[employee.id];
  const total=n(accrual?.salary)+n(accrual?.earned);
  return {employee,accrual,...salaryPaymentState(employee.id,month,total,accrual||{})};
 }).filter(x=>x.due||x.actualPaid||x.openAdvances||x.advanceReview.size)
  .sort((a,b)=>b.overdue-a.overdue||b.remaining-a.remaining||a.employee.name.localeCompare(b.employee.name,'ru'));
 const total=rows.reduce((sum,row)=>{
  sum.due+=row.due;
  sum.paid+=row.actualPaid;
  sum.remaining+=row.remaining;
  if(row.overdue)sum.overdue+=row.remaining;
  if(row.legacyMarked)sum.legacy+=row.paid;
  return sum;
 },{due:0,paid:0,remaining:0,overdue:0,legacy:0});
 const tile=(caption,amount,kind='')=>'<div><span>'+caption+'</span><strong class="'+kind+'">'+cash(amount)+'</strong></div>';
 const assignmentEdits=new Set((state.salaryHistory.assignment_edits||[]).filter(edit=>{
  const project=projects.get(edit.entity_id);
  if(!project?.completed_at||edit.changes?.status_id)return false;
  const reference=timesheetProjectRefDate(project);
  const baseline=state.salaryHistory.project_versions?.find(v=>v.project_id===project.id);
  return reference>=from&&reference<=to&&Date.parse(edit.created_at)>Date.parse(project.completed_at)&&
   (!baseline||Date.parse(edit.created_at)<Date.parse(baseline.at));
 }).map(edit=>edit.entity_id));
 const notices=payrollHistoryNotice(from,to)+
  (total.overdue?'<p class="payroll-due">Из остатка просрочено '+cash(total.overdue)+'</p>':'')+
  (total.legacy?'<p class="note">По прежним отметкам о выплатах учтено '+cash(total.legacy)+' без денежных записей в журнале.</p>':'')+
  (assignmentEdits.size?'<details class="note"><summary>Сверить получателей старых начислений</summary><p>После сдачи менялись исполнители. Проектов за этот месяц — '+assignmentEdits.size+'. По этим проектам сохранён последний известный расчёт.</p></details>':'');
 const header='<div class="payroll-summary">'+tile('Осталось выплатить',total.remaining)+
  tile('Начислено за месяц',total.due)+tile('Выплачено по журналу',total.paid,'payroll-paid')+'</div>';
 const advanceProjects=state.financialDataReady?state.projects.filter(canRecordProjectPayrollAdvance):[];
 const currentPicker=card.querySelector('.payroll-advance-picker');
 const chosenProject=$('payrollAdvanceProject')?.value;
 const retainedProject=advanceProjects.some(p=>p.id===chosenProject)?chosenProject:'';
 const pickerFocus=currentPicker?.contains(document.activeElement)?document.activeElement.id:'';
 const advancePicker=advanceProjects.length?'<details class="payroll-advance-picker"'+(currentPicker?.open?' open':'')+'><summary>Записать аванс за проект</summary>'+
   '<div class="field"><label for="payrollAdvanceProject">Проект</label><select id="payrollAdvanceProject"><option value="">Выберите проект</option>'+
   advanceProjects.map(p=>'<option value="'+esc(p.id)+'"'+(retainedProject===p.id?' selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select></div>'+
   '<button class="btn btn-secondary" type="button" id="payrollAdvanceContinue"'+(retainedProject?'':' disabled')+'>Указать выплату</button></details>':'';
 const activeToggle=card.contains(document.activeElement)?document.activeElement.dataset.payrollToggle:null;
 card.innerHTML=header+advancePicker+(notices?'<div class="payroll-period-notes">'+notices+'</div>':'')+(rows.length?rows.map(x=>{
  const person=x.employee,id=esc(person.id),expanded=!!timesheetExpanded[person.id];
  const items=(x.accrual?.items||[]).map(it=>payrollDetail(it.name,it.role,'Начислено',it.amount));
  if(x.accrual?.salary)items.unshift(payrollDetail('Оклад за месяц','','Начислено',x.accrual.salary));
  for(const [projectId,value] of x.creditByProject){
   items.push(payrollDetail(projects.get(projectId)?.name||'Проект','','Зачтено из аванса',value,'payroll-paid'));
  }
  const payments=x.payments.map(payment=>{
   const project=projects.get(payment.project_id);
   const edit=payment.type==='salary_payment'&&!window.ARHITTEKJournal?.active()?
    '<button type="button" class="icon-btn" data-payroll-edit="'+esc(payment.id)+'" data-employee="'+id+'" aria-label="Изменить выплату">✎</button>':'';
   const note=[project?.name,payment.paid_in_balance_check?'Учтено при сверке остатка':'',payrollPaymentNote(payment)].filter(Boolean).join(' · ');
   return payrollDetail(fmtDate(payment.entry_date),note,payment.payroll_advance?'Выдано авансом':'Выплачено',payment.amount,'payroll-paid',edit);
  });
  const details=expanded?'<div class="payroll-more" id="payroll-'+id+'"><section><h3>Начисления</h3>'+
    (items.join('')||'<p class="payroll-caption">За этот месяц начислений нет</p>')+'</section>'+
    '<section><h3>Выплаты</h3>'+(payments.join('')||'<p class="payroll-caption">В журнале выплат нет</p>')+'</section></div>':'';
  const notice=x.legacyMarked?'Оплата отмечена в старом табеле':x.overpaid?'Сверх начисления выплачено '+cash(x.overpaid):
   x.overdue?'Срок выплаты прошёл '+fmtDate(x.dueDate):x.remaining?'Выплатить до '+fmtDate(x.dueDate):'';
  return '<article class="payroll-card '+(x.overdue?'late':'')+'"><button class="payroll-head" type="button" data-payroll-toggle="'+id+
    '" aria-expanded="'+expanded+'"'+(expanded?' aria-controls="payroll-'+id+'"':'')+'><span><strong><span class="payroll-arrow" aria-hidden="true">▸</span>'+
    esc(person.name)+'</strong><span class="payroll-caption">'+esc(person.role||'Сотрудник')+'</span></span>'+
    '<span class="payroll-balance"><span class="payroll-caption">Осталось выплатить</span><strong class="'+(x.overdue?'payroll-due':'')+'">'+
    cash(x.remaining)+'</strong></span></button><dl class="payroll-metrics"><div><dt>Начислено</dt><dd>'+cash(x.due)+
    '</dd></div><div><dt>Выплачено</dt><dd class="payroll-paid">'+cash(x.actualPaid)+'</dd></div></dl>'+
    (notice?'<p class="payroll-status '+(x.overdue?'payroll-due':'')+'">'+esc(notice)+'</p>':'')+
    (x.openAdvances?'<p class="payroll-status">Авансы до сдачи · '+cash(x.openAdvances)+'</p>':'')+
    (x.credited?'<p class="payroll-status payroll-paid">Зачтено из аванса · '+cash(x.credited)+'</p>':'')+
    (x.advanceReview.size?'<p class="payroll-status payroll-due">Сверить аванс · '+esc([...x.advanceReview].map(id=>projects.get(id)?.name||'Проект').join(', '))+'</p>':'')+
    (x.remaining?'<button class="btn btn-secondary payroll-pay" type="button" data-payroll-pay="'+id+'">Записать выплату</button>':'')+
    details+'</article>';
 }).join(''):'<div class="empty-state">За этот месяц начислений и выплат нет</div>');
 card.querySelectorAll('[data-payroll-toggle]').forEach(button=>{
  button.onclick=()=>toggleTimesheetRow(button.dataset.payrollToggle);
  if(button.dataset.payrollToggle===activeToggle)button.focus({preventScroll:true});
 });
 card.querySelectorAll('[data-payroll-pay]').forEach(button=>{button.onclick=()=>openSalaryPaymentSheet(button.dataset.payrollPay,month);});
 card.querySelectorAll('[data-payroll-edit]').forEach(button=>{
  button.onclick=()=>openSalaryPaymentSheet(button.dataset.employee,month,button.dataset.payrollEdit);
 });
 const advanceSelect=$('payrollAdvanceProject'),advanceButton=$('payrollAdvanceContinue');
 if(advanceSelect){
  advanceSelect.onchange=()=>{advanceButton.disabled=!advanceSelect.value;};
  advanceButton.onclick=()=>openPaymentSheet(advanceSelect.value,{advanceOnly:true});
  if(pickerFocus)$(pickerFocus)?.focus({preventScroll:true});
 }
};
toggleTimesheetPaid=async function(emp,month,checked){if(!isAdmin()||!state.salaryHistory)return;if(!checked){renderTimesheet();return;}const left=balance(emp,month,accrued(emp,month));if(left<=0){showToast('Зарплата уже выплачена');return;}openSalaryPaymentSheet(emp,month);};

function expensePaid(month,re){return (state.companyExpenses||[]).filter(x=>!x.deleted_at&&String(x.expense_date||'').slice(0,7)===month&&re.test(String(x.category||'')+' '+String(x.description||''))).reduce((a,x)=>a+n(x.amount),0);}
function obligations(month){const rp=n(localStorage.getItem('forecast_rent')??110000),ip=n(localStorage.getItem('forecast_internet')??2500),r=expensePaid(month,/аренд/i),i=expensePaid(month,/интернет|связь/i);return [{id:'rent',name:'Аренда офиса',plan:rp,paid:r,left:Math.max(0,rp-r),due:dueThisMonth(month,'finance_rent_due_day',5),cat:'Аренда'},{id:'internet',name:'Интернет / связь',plan:ip,paid:i,left:Math.max(0,ip-i),due:dueThisMonth(month,'finance_internet_due_day',10),cat:'Связь и интернет'}];}
function renderObligations(){
 style();const team=document.querySelector('.finance-visual-panel[data-fin-panel="team"]'),expense=document.querySelector('.finance-visual-panel[data-fin-panel="expense"]');if(!team||!expense)return;
 let month=today().slice(0,7);try{const r=financeCurrentRange();if(r?.from)month=String(r.from).slice(0,7);}catch(e){}
 const pp=payroll(month),people=payrollEmployees().map(e=>{const total=n(pp[e.id]?.payout),got=paid(e.id,month,total),left=Math.max(0,total-got),due=salaryDue(month);return {total,got,left,late:overdue(left,due)};}).filter(x=>x.total||x.got),a=people.reduce((s,x)=>({t:s.t+x.total,p:s.p+x.got,l:s.l+x.left,o:s.o+(x.late?x.left:0)}),{t:0,p:0,l:0,o:0});
 let ps=$('financePayrollStatus');if(!ps){ps=document.createElement('div');ps.id='financePayrollStatus';$('financeTeamVisual')?.insertAdjacentElement('beforebegin',ps);}if(ps)ps.innerHTML='<div class="finance-v-hero team-hero"><span>Расчёты с сотрудниками · '+esc(monthName(month))+'</span><strong>'+cash(a.l)+' к выплате</strong><small>Начислено '+cash(a.t)+' · выплачено '+cash(a.p)+(a.o?' · просрочено '+cash(a.o):'')+'</small></div>';
 let box=$('financeObligations');if(!box){box=document.createElement('div');box.id='financeObligations';$('financeExpenseVisual')?.insertAdjacentElement('beforebegin',box);}const list=obligations(month);
 const obligationLeft=list.reduce((s,x)=>s+x.left,0),obligationLate=list.reduce((s,x)=>s+(overdue(x.left,x.due)?x.left:0),0),allLeft=a.l+obligationLeft,allLate=a.o+obligationLate;
 let commitment=$('financeCommitmentStatus');
 if(!commitment){commitment=document.createElement('div');commitment.id='financeCommitmentStatus';const flow=$('financeFlowMap');flow?.insertAdjacentElement('beforebegin',commitment);}
 if(commitment)commitment.innerHTML='<div class="finance-v-hero '+(allLate>0?'expense-hero':'reserve-hero')+'"><span>Обязательства компании · '+esc(monthName(month))+'</span><strong>'+cash(allLeft)+' ещё нужно оплатить</strong><small>Зарплата '+cash(a.l)+' · офис '+cash(obligationLeft)+(allLate>0?' · просрочено '+cash(allLate):' · просрочки нет')+'</small></div>';

 if(box)box.innerHTML='<div class="finance-v-section-head"><strong>Обязательные платежи · '+esc(monthName(month))+'</strong><span>'+list.filter(x=>x.left>0).length+' открыто</span></div>'+list.map(o=>'<div class="obligation-row"><div class="obligation-top"><div><strong>'+esc(o.name)+'</strong><small>Срок '+fmtDate(o.due)+' · план '+cash(o.plan)+'</small></div><div>'+pill(o.left,o.due)+'<strong style="display:block">'+cash(o.left)+' осталось</strong><small>оплачено '+cash(o.paid)+'</small></div></div>'+(isAdmin()&&o.left>0?'<button class="btn btn-secondary" style="margin-top:8px" data-obligation="'+o.id+'">+ Записать оплату</button>':'')+'</div>').join('')+(isAdmin()?'<details class="finance-visual-disclosure"><summary>Сроки обязательных платежей</summary><div class="obligation-settings"><div class="field"><label>Зарплата — до числа следующего месяца</label><input id="salaryDueDay" type="number" min="1" max="28" value="'+day('finance_salary_due_day',5)+'"></div><div class="field"><label>Аренда — до числа</label><input id="rentDueDay" type="number" min="1" max="28" value="'+day('finance_rent_due_day',5)+'"></div><div class="field"><label>Интернет — до числа</label><input id="internetDueDay" type="number" min="1" max="28" value="'+day('finance_internet_due_day',10)+'"></div></div></details>':'');
 box?.querySelectorAll('[data-obligation]').forEach(b=>b.onclick=()=>{const o=list.find(x=>x.id===b.dataset.obligation);if(o)openCompanyExpenseSheet(null,o.cat);});
 [['salaryDueDay','finance_salary_due_day'],['rentDueDay','finance_rent_due_day'],['internetDueDay','finance_internet_due_day']].forEach(a=>$(a[0])?.addEventListener('change',e=>{localStorage.setItem(a[1],String(Math.max(1,Math.min(28,parseInt(e.target.value)||1))));renderObligations();}));
}
window.renderFinanceObligations=renderObligations;
const oldVisual=window.renderFinanceVisualPanels;if(typeof oldVisual==='function')window.renderFinanceVisualPanels=function(){const r=oldVisual.apply(this,arguments);try{renderObligations();}catch(e){}return r;};
const oldAll=window.renderAll;if(typeof oldAll==='function')window.renderAll=function(){const r=oldAll.apply(this,arguments);setTimeout(()=>{try{renderObligations();}catch(e){}},0);return r;};
$('ts-month')?.addEventListener('change',()=>{renderTimesheet();try{renderObligations();}catch(e){}});
setTimeout(()=>{try{renderTimesheet();renderObligations();}catch(e){console.warn('[Finance obligations]',e);}},1200);
})();

// ARHITTEK document workflow v1
(()=>{
'use strict';
const $=id=>document.getElementById(id);
let editingContractId=null;
let editingContractRevision=null;
let contractSaveInProgress=false;
let contractHistoryRows=[];
let contractHistoryRequest=0,projectContractRequest=0,objectDocumentRequest=0,historyListRequest=0;
let contractDraftVersion=0,contractDefaultsRetry=null;

function setContractDefaultsRetry(retry){
  contractDefaultsRetry=retry;
  const message=$('ct-project-sync-status');
  if(message){
    message.hidden=!retry;
    message.textContent=retry?.conflict?'Договор сохранён. Другой сотрудник изменил реквизиты проекта. Обновите карточку и сверьте их с договором.':
      retry?'Договор сохранён. Реквизиты проекта не обновлены. Повторите сохранение без правок, чтобы обновить только проект.':'';
  }
}
let contractSearchQuery='';
let documentReturnContext=null;
let linkedDocumentProjectId=null;

function currentDocumentOrigin(projectId){
  const objectOpen = $('view-object')?.classList.contains('active') && typeof currentObjectId!=='undefined' && currentObjectId===projectId;
  return {kind:objectOpen?'object':'project', projectId, scrollY:window.scrollY||0};
}
function showWorkspaceView(viewId){
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  $(viewId)?.classList.add('active');
  const nav=document.querySelector('.nav-btn[data-view="'+viewId+'"]');
  if(nav) nav.classList.add('active');
}
function returnFromDocumentView(){
  const ctx=documentReturnContext;
  documentReturnContext=null;
  linkedDocumentProjectId=null;
  if(!ctx){
    showWorkspaceView('view-more');
    document.querySelector('.nav-btn[data-view="view-more"]')?.classList.add('active');
    window.scrollTo(0,0);
    return;
  }
  if(ctx.kind==='object'){
    if(typeof openObjectView==='function') openObjectView(ctx.projectId);
  }else{
    showWorkspaceView('view-projects');
    if(typeof openProjectSheet==='function') openProjectSheet(ctx.projectId);
  }
  setTimeout(()=>window.scrollTo(0,ctx.scrollY||0),0);
}

function escDoc(v){
  return String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
}
function contractSnapshotFromForm(){
  return {
    project_id: $('ct-project')?.value || null,
    ...contractFormDetails(),
    ...contractCustomerSnapshot(),
  };
}
function contractLabel(type){
  return (typeof CONTRACT_TYPES!=='undefined' && CONTRACT_TYPES[type]?.label) || ({ar:'Архитектурный проект',di:'Дизайн интерьера',st:'Строительство'})[type] || 'Договор';
}
function contractProjectName(projectId){
  const p=(typeof state!=='undefined' && state.projects||[]).find(x=>x.id===projectId);
  return p?.name || '';
}
function applyContractSnapshot(s){
  if(!s) return;
  contractType=s.contract_type||'ar';
  document.querySelectorAll('#contract-type .yn-btn').forEach(b=>b.classList.toggle('selected',b.dataset.value===contractType));
  const map={
    'ct-project':s.project_id||'','ct-client-name':s.client_name||'','ct-passport':s.passport||'',
    'ct-birthdate':s.birthdate||'','ct-passport-issuer':s.passport_issuer||'','ct-passport-date':s.passport_date||'',
    'ct-address':s.address||'','ct-phone':s.phone||'','ct-number':s.number||'','ct-date':s.date||'',
    'ct-object':s.object||'','ct-scope':s.scope||'','ct-price':s.price??'','ct-advance-pct':s.advance_pct??50,
    'ct-start':s.start_date||'','ct-end':s.end_date||''
  };
  Object.entries(map).forEach(([id,v])=>{const el=$(id); if(el) el.value=v;});
  applyContractCustomer(s);
  applyContractTerms(s);
  applyContractPricing(s.pricing);
  syncContractProjectPicker();
}
function contractRowSnapshot(row){ return row?.changes?.snapshot?.new || row?.changes?.snapshot || null; }

async function queryContractHistory(strict=false){
  const request=++contractHistoryRequest,token=session?.token;
  try{
    const {data,error}=await fetchAllRows(()=>sb.from('audit_log').select('*',{count:'exact'}).eq('entity_type','contract').order('created_at',{ascending:false}));
    if(error) throw error;
    if(token!==session?.token)return [];
    if(request===contractHistoryRequest)contractHistoryRows=data||[];
    return data||[];
  }catch(e){
    if(strict) throw e;
    console.error('contract history load error',e);
    if(request===contractHistoryRequest && token===session?.token)contractHistoryRows=[];
    return null;
  }
}
function latestContractRowsForProject(projectId,rows){
  return latestUniqueContracts(rows).filter(r=>{
    const s=contractRowSnapshot(r);
    return s && s.project_id===projectId;
  });
}
function contractIdentity(s){
  const number=String(s?.number||'').trim().toLowerCase();
  return number ? JSON.stringify([s.project_id||'',number,String(s.object||'').trim().toLowerCase()]) : '';
}
function latestUniqueContracts(rows){
  const seenContracts=new Set(), seenNumbers=new Set(), out=[];
  for(const r of rows){
    const id=r.entity_id||r.id;
    if(seenContracts.has(id)) continue;
    seenContracts.add(id);
    const identity=contractIdentity(contractRowSnapshot(r));
    if(identity && seenNumbers.has(identity)) continue;
    if(identity) seenNumbers.add(identity);
    out.push(r);
  }
  return out;
}
async function renderContractHistory(){
  const list=$('ct-history-list'); if(!list) return;
  const request=++historyListRequest,token=session?.token;
  const history=await queryContractHistory();
  if(request!==historyListRequest||token!==session?.token)return;
  if(!history){list.textContent='Не удалось загрузить договоры. Повторите поиск.';return;}
  if(!history.length){
    list.innerHTML='<div class="empty-state">Сохранённых договоров пока нет</div>'; return;
  }
  let rows=latestUniqueContracts(history);
  if(contractSearchQuery.trim()){
    const q=contractSearchQuery.trim().toLowerCase();
    rows=rows.filter(r=>{
      const s=contractRowSnapshot(r)||{};
      return [s.number,s.client_name,s.object,contractProjectName(s.project_id),contractLabel(s.contract_type)]
        .some(v=>String(v||'').toLowerCase().includes(q));
    });
  }
  if(!rows.length){
    list.innerHTML='<div class="empty-state">По вашему поиску договоры не найдены</div>';
    return;
  }
  list.innerHTML=rows.map(r=>{
    const s=contractRowSnapshot(r)||{}, p=contractProjectName(s.project_id);
    return `<div class="list-item">
      <div style="cursor:pointer;flex:1" data-contract-history-id="${escDoc(r.id)}">
        <div class="li-name">Договор № ${escDoc(s.number||'без номера')} · ${escDoc(contractLabel(s.contract_type))}</div>
        <div class="li-meta">${p?escDoc(p)+' · ':''}${escDoc(s.client_name||'Без заказчика')} · ${escDoc(typeof fmtDateTime==='function'?fmtDateTime(r.created_at):r.created_at||'')}</div>
      </div>
      <div class="li-actions">
        <button class="icon-btn" type="button" data-contract-history-id="${escDoc(r.id)}" title="Редактировать договор">✏️</button>
        <button class="icon-btn danger" type="button" data-delete-contract-row="${escDoc(r.id)}" title="Удалить договор">🗑</button>
      </div>
    </div>`;
  }).join('');
}
async function loadContractVersion(rowId){
  if(contractSaveInProgress) return;
  const draft=++contractDraftVersion,token=session?.token;
  let row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  if(!row){
    const {data}=await sb.from('audit_log').select('*').eq('id',rowId).maybeSingle();
    row=data;
  }
  if(draft!==contractDraftVersion||token!==session?.token)return;
  const s=contractRowSnapshot(row); if(!s) return;
  setContractDefaultsRetry(null);
  editingContractId=row.entity_id;
  editingContractRevision=row.created_at;
  contractEditingSaved=true;
  applyContractSnapshot(s);
  if(contractView) contractView.dataset.dirty='0';
  showToast('Договор открыт для редактирования');
  window.scrollTo({top:0,behavior:'smooth'});
}

async function deleteSavedContract(rowId){
  let row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  if(!row){
    const {data}=await sb.from('audit_log').select('*').eq('id',rowId).maybeSingle();
    row=data;
  }
  if(!row) return;
  const s=contractRowSnapshot(row)||{};
  const label='Договор № '+(s.number||'без номера');
  if(!confirm('Удалить '+label+'? Восстановить его из приложения будет нельзя.')) return;

  try{
    // Удаляем все записи этого договора, чтобы не осталось старых дублей.
    const entityId=row.entity_id;
    if(entityId){
      const {error}=await sb.from('audit_log').delete().eq('entity_type','contract').eq('entity_id',entityId);
      if(error) throw error;
    }else{
      const {error}=await sb.from('audit_log').delete().eq('id',row.id);
      if(error) throw error;
    }

    if(editingContractId===entityId)newContractDraft(false);
    await renderContractHistory();

    if(s.project_id){
      await renderProjectContractList(s.project_id);
      if(typeof currentObjectId!=='undefined' && currentObjectId===s.project_id){
        await renderObjectDocuments(s.project_id);
      }
    }

    showToast('Договор удалён');
  }catch(e){
    console.error(e);
    showToast('Не удалось удалить договор');
  }
}
async function saveContractVersion(){
  if(contractSaveInProgress || !canUseDocuments() || !validateContractPricing()) return;
  const s=contractSnapshotFromForm();
  if(!s.client_name && !s.object && !s.number){showToast('Заполните хотя бы заказчика, объект или номер договора');return;}
  if(!editingContractId) editingContractId=(crypto?.randomUUID?.() || ('contract-'+Date.now()+'-'+Math.random().toString(16).slice(2)));
  const contractId=editingContractId;
  const revision=editingContractRevision,token=session?.token,draft=contractDraftVersion;
  const sameDraft=()=>draft===contractDraftVersion && token===session?.token && editingContractId===contractId;
  const retry=contractDefaultsRetry;
  const retryOnly=retry?.id===contractId && revision===retry.revision && JSON.stringify(retry.snapshot)===JSON.stringify(s);
  const expectedProject=retryOnly?retry.project:state.projects.find(p=>p.id===s.project_id);
  const saveButton=$('ct-save-history');
  contractSaveInProgress=true;
  saveButton.disabled=true;

  const projectName=contractProjectName(s.project_id);
  const actor=(typeof session!=='undefined'&&session?.name)?session.name:'';
  const payloadChanges={
    snapshot:{old:null,new:s},
    project_id:{old:null,new:s.project_id||null}
  };
  if(actor) payloadChanges._actor=actor;

  try{
    const rows=await queryContractHistory(true);
    if(!sameDraft())return;
    const identity=contractIdentity(s);
    const existing=rows.find(r=>r.entity_id===contractId);
    const changedIdentity=identity!==contractIdentity(contractRowSnapshot(existing));
    if(identity && changedIdentity && rows.some(r=>r.entity_id!==contractId && contractIdentity(contractRowSnapshot(r))===identity)){
      showToast('Договор с этим номером уже есть. Откройте его из списка или укажите другой номер.');
      return;
    }
    if(revision && existing?.created_at!==revision){
      showToast('Договор изменился. Откройте свежую версию из списка.');
      await renderContractHistory();
      return;
    }
    let updatedRevision=revision;
    if(!retryOnly && existing){
      updatedRevision=new Date(Math.max(Date.now(),(Date.parse(existing.created_at)||0)+1)).toISOString();
      const {data,error}=await sb.from('audit_log').update({
        entity_name:`Договор № ${s.number||'без номера'}${projectName?' · '+projectName:''}`,
        action:'update',
        changes:payloadChanges,
        created_at:updatedRevision
      }).eq('id',existing.id).eq('created_at',existing.created_at).select('created_at').maybeSingle();
      if(error) throw error;
      if(!data){
        showToast('Договор изменился. Откройте свежую версию из списка.');
        await renderContractHistory();
        return;
      }
      updatedRevision=data.created_at;
    }else if(!retryOnly){
      const {data,error}=await sb.from('audit_log').insert({
        entity_type:'contract', entity_id:contractId,
        entity_name:`Договор № ${s.number||'без номера'}${projectName?' · '+projectName:''}`,
        action:'create', changes:payloadChanges
      }).select('created_at').maybeSingle();
      if(error) throw error;
      if(!data?.created_at)throw new Error('Нет подтверждения записи договора');
      updatedRevision=data.created_at;
    }
    if(token!==session?.token)return;
    let defaultsSaved=false,conflict=false;
    try{
      await saveContractFields(s,expectedProject);
      defaultsSaved=true;
    }catch(error){
      conflict=error.code==='CONTRACT_DEFAULTS_CHANGED';
      console.warn('contract project fields',error);
    }
    if(token!==session?.token)return;
    showToast(defaultsSaved?(retryOnly?'Реквизиты проекта обновлены':'Договор сохранён'):'Договор сохранён. Реквизиты проекта не обновлены.');
    if(sameDraft()){
      setContractDefaultsRetry(defaultsSaved?null:{id:contractId,revision:updatedRevision,snapshot:s,project:expectedProject,conflict});
      contractEditingSaved=true;
      editingContractRevision=updatedRevision;
      if(JSON.stringify(contractSnapshotFromForm())===JSON.stringify(s)) contractView.dataset.dirty='0';
    }
    await renderContractHistory();
    if(s.project_id) await renderProjectContractList(s.project_id);
    if(typeof currentObjectId!=='undefined' && currentObjectId===s.project_id) await renderObjectDocuments(s.project_id);
  }catch(e){ console.error(e); if(sameDraft())showToast(retryOnly?'Договор сохранён. Не удалось повторить обновление проекта.':'Не удалось сохранить договор'); }
  finally{
    contractSaveInProgress=false;
    saveButton.disabled=false;
  }
}
function newContractDraft(notify=true){
  contractDraftVersion++;
  setContractDefaultsRetry(null);
  editingContractId=null;
  editingContractRevision=null;
  contractEditingSaved=false;
  const keepProjectId=linkedDocumentProjectId||null;
  const ids=['ct-client-name','ct-passport','ct-birthdate','ct-passport-issuer','ct-passport-date','ct-address','ct-phone','ct-number','ct-object','ct-price','ct-start','ct-end'];
  ids.forEach(id=>{if($(id))$(id).value='';});
  if($('ct-project')) $('ct-project').value='';
  if($('ct-date')) $('ct-date').value=financeToday();
  if($('ct-advance-pct')) $('ct-advance-pct').value=50;
  resetContractPricing();
  resetContractCustomer();
  syncContractProjectPicker();
  contractType='ar';
  document.querySelectorAll('#contract-type .yn-btn').forEach(b=>b.classList.toggle('selected',b.dataset.value==='ar'));
  if(typeof fillContractDefaults==='function') fillContractDefaults();
  resetContractTerms();
  if(keepProjectId && $('ct-project')){
    $('ct-project').value=keepProjectId;
    $('ct-project').dispatchEvent(new Event('change',{bubbles:true}));
  }
  if(contractView) contractView.dataset.dirty='0';
  if(notify) showToast('Новый договор');
}

function wordContractHtml(s){
  const c=(typeof state!=='undefined'&&state.companyInfo)||{};
  const construction=isConstructionContract(s);
  const executor=construction?'Подрядчик':'Исполнитель';
  const sections=contractSections(s);
  const dateFmt=v=>(typeof fmtDate==='function'?fmtDate(v):v)||'';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Договор</title>
  <style>body{font-family:Arial,sans-serif;font-size:11pt;line-height:1.45;color:#111;margin:32px}h1{text-align:center;font-size:16pt}h2{font-size:12pt;margin-top:22px}table{width:100%;border-collapse:collapse;margin:10px 0}td{vertical-align:top;padding:5px;border:1px solid #bbb}.muted{color:#555}</style></head><body>
  <h1>${construction?'ДОГОВОР ПОДРЯДА':'ДОГОВОР'} № ${escDoc(s.number||'____')}</h1>
  <p style="text-align:center">${escDoc(contractLabel(s.contract_type))}<br>${construction?'г. Грозный, ':''}${escDoc(dateFmt(s.date))}</p>
  <p><b>${executor}:</b> ${escDoc(construction ? contractContractorIntro(s,c) : (c.full_name||c.short_name||'ARHITTEK')+', в лице '+(c.director||'руководителя'))}.</p>
  <p><b>Заказчик:</b> ${escDoc(contractCustomerIntro(s))}.</p>
  ${sections.map(({title,lines},i)=>`<h2>${i+1}. ${escDoc(title)}</h2>${lines.map(line=>`<p>${escDoc(typeof line==='string'?line:line.text)||'&nbsp;'}</p>`).join('')}`).join('')}
  <h2>${sections.length+1}. Реквизиты и подписи</h2>
  <table><tr><td><b>${executor}</b><br>${contractContractorLines(c,construction).map(escDoc).join('<br>')}</td>
  <td><b>Заказчик</b><br>${contractCustomerLines(s).map(escDoc).join('<br>')}</td></tr></table>
  <p style="margin-top:40px">${executor} ____________________ &nbsp;&nbsp;&nbsp; Заказчик ____________________</p>
  </body></html>`;
}
function exportContractToWord(){
  if(!validateContractPricing()) return;
  const s=contractSnapshotFromForm();
  if(!validateContractExport(s)) return;
  const blob=new Blob(['\ufeff',wordContractHtml(s)],{type:'application/msword;charset=utf-8'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
  const safe=(s.number||'bez-nomera').replace(/[^a-zA-Zа-яА-Я0-9_-]/g,'_');
  a.download=`Dogovor-${safe}-${s.date||financeToday()}.doc`;
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  showToast('Word-файл скачивается...');
}

async function detachContractFromProject(rowId,projectId){
  let row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  if(!row){await queryContractHistory();row=contractHistoryRows.find(r=>String(r.id)===String(rowId));}
  if(!row)return;
  const s=contractRowSnapshot(row)||{};
  if(!projectId||s.project_id!==projectId){showToast('Связь договора с проектом изменилась. Обновите список.');return;}
  if(!confirm('Открепить договор № '+(s.number||'без номера')+' от проекта? Сам договор останется сохранённым.'))return;
  try{
    const next={...s,project_id:null};
    const changesObj={...(row.changes||{}),snapshot:{old:s,new:next},project_id:{old:projectId||s.project_id||null,new:null}};
    const actor=(typeof session!=='undefined'&&session?.name)?session.name:'';
    if(actor)changesObj._actor=actor;
    const {data,error}=await sb.from('audit_log').update({
      entity_name:'Договор № '+(s.number||'без номера'),
      action:'update',
      changes:changesObj,
      created_at:new Date(Math.max(Date.now(),(Date.parse(row.created_at)||0)+1)).toISOString()
    }).eq('id',row.id).eq('entity_type','contract').eq('created_at',row.created_at).select('id').maybeSingle();
    if(error)throw error;
    showToast(data?'Договор откреплён. Он остался в сохранённых договорах.':'Договор уже изменён или удалён. Проверьте обновлённый список.');
    await queryContractHistory();
    if(projectId)await renderProjectContractList(projectId);
    if(typeof currentObjectId!=='undefined'&&currentObjectId===projectId)await renderObjectDocuments(projectId);
  }catch(e){console.error(e);showToast('Не удалось открепить договор');}
}
async function detachKpFromProject(kpId,projectId){
  const kp=(state?.kpForms||[]).find(k=>k.id===kpId);
  if(!kp||!projectId||kp.project_id!==projectId)return;
  if(!confirm('Открепить это КП от проекта? Само КП останется в сохранённых.'))return;
  try{
    const query=sb.from('kp_forms').update({project_id:null,updated_at:new Date().toISOString()}).eq('project_id',projectId);
    const {data,error}=await kpVersionQuery(query,kp).select('id').maybeSingle();
    if(error)throw error;
    showToast(data?'КП откреплено. Оно осталось в сохранённых КП.':'КП изменено или удалено. Проверьте обновлённый список.');
    await loadAll();
    if(editingProjectId===projectId){
      renderKpListForProject(projectId);
      refreshProjectKpAttachSelect(projectId);
    }
    if(typeof currentObjectId!=='undefined'&&currentObjectId===projectId)await renderObjectDocuments(projectId);
  }catch(e){console.error(e);showToast('Не удалось открепить КП');}
}
window.detachKpFromProject=detachKpFromProject;
window.detachContractFromProject=detachContractFromProject;

async function renderProjectContractList(projectId){
  const list=$('pf-contract-list'); if(!list||editingProjectId!==projectId)return;
  const request=++projectContractRequest,token=session?.token,draft=projectNumberDraftVersion;
  list.textContent='Загрузка договоров…';
  const history=await queryContractHistory();
  if(request!==projectContractRequest||token!==session?.token||draft!==projectNumberDraftVersion||editingProjectId!==projectId)return;
  if(!history){list.textContent='Не удалось загрузить договоры. Откройте карточку повторно.';return;}
  const rows=latestContractRowsForProject(projectId,history);
  if(!rows.length){list.innerHTML='<div class="empty-state">Договор пока не прикреплён</div>';return;}
  list.innerHTML=rows.map(r=>{const s=contractRowSnapshot(r)||{};return `<div class="list-item"><div style="flex:1"><div class="li-name">Договор № ${escDoc(s.number||'без номера')}</div><div class="li-meta">${escDoc(contractLabel(s.contract_type))} · ${escDoc(s.client_name||'Без заказчика')}</div></div><div class="li-actions"><button type="button" class="icon-btn" data-open-contract-id="${escDoc(r.id)}" title="Открыть">✏️</button><button type="button" class="icon-btn" data-detach-project-contract-id="${escDoc(r.id)}" title="Открепить от проекта">🔗</button></div></div>`;}).join('');
}
function openContractsForProject(projectId){
  documentReturnContext=currentDocumentOrigin(projectId);
  linkedDocumentProjectId=projectId;
  if($('projectSheetOverlay')?.classList.contains('active') && typeof closeProjectSheet==='function') closeProjectSheet();
  openContractsView();
  newContractDraft(false);
}
function openContractHistoryFromAnywhere(rowId){
  const row=contractHistoryRows.find(r=>String(r.id)===String(rowId));
  const snap=contractRowSnapshot(row)||{};
  const sourceProject=(typeof editingProjectId!=='undefined'&&editingProjectId) || (typeof currentObjectId!=='undefined'&&currentObjectId) || snap.project_id || null;
  if(sourceProject){
    documentReturnContext=currentDocumentOrigin(sourceProject);
    linkedDocumentProjectId=sourceProject;
  }
  if($('projectSheetOverlay')?.classList.contains('active') && typeof closeProjectSheet==='function') closeProjectSheet();
  openContractsView();
  loadContractVersion(rowId);
}

function refreshKpProjectPicker(){
  const project=(state.projects||[]).find(p=>p.id===editingKpProjectId && !p.deleted_at);
  const label=project?.name|| (editingKpProjectId?'Карточка недоступна':'Выбрать карточку');
  $('kp-project-link').firstElementChild.textContent=label;
}
function renderKpProjectResults(){
  const list=$('kp-project-results');
  const query=$('kp-project-search').value;
  const projects=(state.projects||[]).filter(p=>!p.deleted_at &&
    kpSearchMatches(query,[p.name,p.client_name,p.address,projectNumberPrefix(p)]));
  list.innerHTML=projects.length?projects.map(p=>{
    const details=[p.client_name,p.address].filter(Boolean).join(' · ');
    return `<button type="button" data-kp-project-id="${escDoc(p.id)}"${p.id===editingKpProjectId?' aria-current="true"':''}>
      <strong>${escDoc(p.name||'Карточка без названия')}</strong>
      ${details?`<small>${escDoc(details)}</small>`:''}
    </button>`;
  }).join(''):'<p class="hint" role="status">Карточки не найдены</p>';
  list.scrollTop=0;
}
async function attachKpToCurrentProject(){
  const select=$('pf-kp-attach-select'); if(!select||!editingProjectId||!select.value) return;
  try{
    const projectId=editingProjectId,kp=state.kpForms.find(k=>k.id===select.value);
    if(!kp||kp.project_id){showToast('КП уже прикреплено или недоступно');refreshProjectKpAttachSelect(projectId);return;}
    const query=sb.from('kp_forms').update({project_id:projectId,updated_at:new Date().toISOString()}).is('project_id',null);
    const {data,error}=await kpVersionQuery(query,kp).select('id').maybeSingle();
    if(error)throw error;
    showToast(data?'КП прикреплено к проекту':'КП изменено или удалено. Проверьте обновлённый список.');
    await loadAll();
    if(editingProjectId!==projectId)return;
    renderKpListForProject(projectId);
    refreshProjectKpAttachSelect(projectId);
  }catch(e){console.error(e);showToast('Не удалось прикрепить КП');}
}
function refreshProjectKpAttachSelect(projectId){
  const sel=$('pf-kp-attach-select');if(!sel)return;
  const free=(state?.kpForms||[]).filter(k=>!k.project_id);
  sel.innerHTML='<option value="">— выбрать сохранённое КП —</option>'+free.map(k=>`<option value="${escDoc(k.id)}">${escDoc(k.client_name||k.object||'КП')} · ${escDoc(typeof fmtDate==='function'?fmtDate(k.kp_date):k.kp_date||'')}</option>`).join('');
}
async function renderObjectDocuments(projectId){
  const box=$('objDocumentsContent'); if(!box||currentObjectId!==projectId)return;
  const request=++objectDocumentRequest,token=session?.token;
  box.textContent='Загрузка документов…';
  const history=await queryContractHistory();
  if(request!==objectDocumentRequest||token!==session?.token||currentObjectId!==projectId)return;
  if(!history){box.textContent='Не удалось загрузить договоры. Откройте объект повторно.';return;}
  const contracts=latestContractRowsForProject(projectId,history);
  const kps=(state?.kpForms||[]).filter(k=>k.project_id===projectId);
  const cHtml=contracts.length?contracts.map(r=>{const s=contractRowSnapshot(r)||{};return `<div class="list-item"><div style="flex:1"><div class="li-name">Договор № ${escDoc(s.number||'без номера')}</div><div class="li-meta">${escDoc(s.client_name||'Без заказчика')}</div></div><div class="li-actions"><button class="icon-btn" type="button" data-object-contract-id="${escDoc(r.id)}" title="Открыть">✏️</button><button class="icon-btn" type="button" data-object-detach-contract-id="${escDoc(r.id)}" title="Открепить">🔗</button></div></div>`;}).join(''):'<div class="empty-state">Договоров нет</div>';
  const kHtml=kps.length?kps.map(k=>`<div class="list-item"><div style="flex:1"><div class="li-name">КП · ${escDoc(k.client_name||'Без имени')}</div><div class="li-meta">${escDoc(typeof fmtDate==='function'?fmtDate(k.kp_date):k.kp_date||'')} · ${escDoc(kpMoney(kpRowSummary(k)))}</div></div><div class="li-actions"><button class="icon-btn" type="button" data-object-kp-id="${escDoc(k.id)}" title="Открыть">✏️</button><button class="icon-btn" type="button" data-object-detach-kp-id="${escDoc(k.id)}" title="Открепить">🔗</button></div></div>`).join(''):'<div class="empty-state">КП нет</div>';
  box.innerHTML=`<div class="project-eyebrow">Договоры</div>${cHtml}<div class="project-eyebrow" style="margin-top:12px">Коммерческие предложения</div>${kHtml}<div class="btn-row" style="margin-top:10px"><button class="btn btn-secondary" type="button" id="objNewContractBtn">+ Договор</button><button class="btn btn-secondary" type="button" id="objNewKpBtn">+ КП</button></div><button class="btn btn-secondary" type="button" id="objDownloadPriceBtn" style="margin-top:8px">Скачать прайс по направлению</button>`;
  $('objNewContractBtn')?.addEventListener('click',()=>openContractsForProject(projectId));
  $('objNewKpBtn')?.addEventListener('click',()=>openKpViewForProject(projectId));
  $('objDownloadPriceBtn')?.addEventListener('click',()=>window.openPriceListSheet?.(projectId));
}

// Inject contract history/actions.
const contractView=$('view-contracts');
if(contractView){
  const typeLabel=contractView.querySelector('.section-label');
  if(typeLabel){
    const historyLabel=document.createElement('div');historyLabel.className='section-label';historyLabel.innerHTML='<span class="lbl-text">Сохранённые договоры</span><span class="section-label-line"></span>';
    const search=document.createElement('div');search.className='search-box';search.innerHTML='<input type="text" id="ct-history-search" placeholder="Поиск по номеру, клиенту, объекту или проекту"><button class="search-clear" id="ct-history-searchClear" type="button">✕</button>';
    const historyCard=document.createElement('div');historyCard.id='ct-history-list';historyCard.className='card';historyCard.style.marginBottom='8px';
    const newBtn=document.createElement('button');newBtn.type='button';newBtn.id='ct-new';newBtn.className='btn btn-secondary';newBtn.style.marginBottom='12px';newBtn.textContent='+ Новый договор';
    contractView.insertBefore(historyLabel,typeLabel);contractView.insertBefore(search,typeLabel);contractView.insertBefore(historyCard,typeLabel);contractView.insertBefore(newBtn,typeLabel);
    const searchInput=$('ct-history-search'), searchClear=$('ct-history-searchClear');
    const syncSearch=()=>{contractSearchQuery=searchInput?.value||'';search?.classList.toggle('has-value',!!contractSearchQuery);renderContractHistory();};
    searchInput?.addEventListener('input',syncSearch);
    searchClear?.addEventListener('click',()=>{searchInput.value='';syncSearch();searchInput.focus();});
  }
  const pdf=$('ct-export-pdf');
  if(pdf){
    pdf.textContent='Скачать PDF';
    const save=document.createElement('button');save.type='button';save.id='ct-save-history';save.className='btn btn-primary';save.style.marginBottom='8px';save.textContent='Сохранить договор';
    const word=document.createElement('button');word.type='button';word.id='ct-export-word';word.className='btn btn-secondary';word.style.marginBottom='8px';word.textContent='Скачать Word';
    const del=document.createElement('button');del.type='button';del.id='ct-delete-contract';del.className='btn btn-danger';del.style.marginTop='8px';del.textContent='Удалить договор';
    pdf.parentNode.insertBefore(save,pdf);pdf.parentNode.insertBefore(word,pdf);pdf.parentNode.insertBefore(del,pdf.nextSibling);
    const status=document.createElement('p');status.id='ct-project-sync-status';status.setAttribute('role','status');status.hidden=true;
    save.before(status);
    del.addEventListener('click',async()=>{
      if(!editingContractId){showToast('Сначала откройте сохранённый договор');return;}
      await queryContractHistory();
      const row=contractHistoryRows.find(r=>r.entity_id===editingContractId);
      if(!row){showToast('Сохранённый договор не найден');return;}
      deleteSavedContract(row.id);
    });
  }
  $('ct-history-list')?.addEventListener('click',e=>{
    const del=e.target.closest('[data-delete-contract-row]');
    if(del){ e.stopPropagation(); deleteSavedContract(del.dataset.deleteContractRow); return; }
    const b=e.target.closest('[data-contract-history-id]');
    if(b && (contractView.dataset.dirty!=='1' || confirm('Открыть другой договор без сохранения текущих правок?'))) loadContractVersion(b.dataset.contractHistoryId);
  });
  $('ct-new')?.addEventListener('click',()=>{
    if(contractSaveInProgress) return;
    if(contractView.dataset.dirty==='1' && !confirm('Создать новый договор без сохранения текущих правок?')) return;
    newContractDraft();
  });
  $('ct-save-history')?.addEventListener('click',saveContractVersion);
  $('ct-export-word')?.addEventListener('click',exportContractToWord);
}

// Inject contracts + existing-KP attachment into the project Documents tab.
const kpList=$('pf-kp-list');
if(kpList && !$('pf-contract-list')){
  const kpBtn=$('pf-create-kp');
  const attach=document.createElement('div');attach.className='card';attach.style.margin='8px 0 0';
  attach.innerHTML='<div class="field" style="margin-bottom:8px"><label>Прикрепить сохранённое КП</label><select id="pf-kp-attach-select"><option value="">— выбрать сохранённое КП —</option></select></div><button type="button" class="btn btn-secondary" id="pf-kp-attach-btn">Прикрепить КП</button>';
  kpBtn?.after(attach);
  const label=document.createElement('div');label.className='section-label';label.style.margin='18px 0 10px';label.innerHTML='<span class="lbl-text">Договоры</span><span class="section-label-line"></span>';
  const list=document.createElement('div');list.id='pf-contract-list';list.className='card';list.style.marginBottom='8px';
  const btn=document.createElement('button');btn.type='button';btn.id='pf-create-contract';btn.className='btn btn-secondary';btn.textContent='+ Создать / прикрепить договор';
  attach.after(label,list,btn);
  $('pf-kp-attach-btn')?.addEventListener('click',attachKpToCurrentProject);
  list.addEventListener('click',e=>{
    const detach=e.target.closest('[data-detach-project-contract-id]');
    if(detach){detachContractFromProject(detach.dataset.detachProjectContractId,editingProjectId);return;}
    const b=e.target.closest('[data-open-contract-id]');
    if(b)openContractHistoryFromAnywhere(b.dataset.openContractId);
  });
  btn.addEventListener('click',()=>{if(editingProjectId)openContractsForProject(editingProjectId);});
}

// Keep the editor's project ID as the source for saving and reopening proposals.
const kpProjectDialog=$('kp-project-dialog');
$('kp-saved-search').addEventListener('input',renderKpSavedList);
$('kp-project-link').addEventListener('click',()=>{
  $('kp-project-search').value='';
  renderKpProjectResults();
  kpProjectDialog.showModal();
  $('kp-project-search').focus();
});
$('kp-project-search').addEventListener('input',renderKpProjectResults);
$('kp-project-close').addEventListener('click',()=>kpProjectDialog.close());
kpProjectDialog.addEventListener('cancel',e=>{
  e.preventDefault();
  kpProjectDialog.close();
});
kpProjectDialog.addEventListener('close',()=>$('kp-project-link').focus());
kpProjectDialog.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
function chooseKpProject(projectId){
  if(editingKpProjectId!==projectId){
    editingKpProjectId=projectId;
    $('view-kp').dataset.dirty='1';
    refreshKpProjectPicker();
  }
  kpProjectDialog.close();
}
$('kp-project-results').addEventListener('click',e=>{
  const button=e.target.closest('[data-kp-project-id]');
  if(button){
    const project=state.projects.find(p=>String(p.id)===button.dataset.kpProjectId && !p.deleted_at);
    if(project)chooseKpProject(project.id);
  }
});
$('kp-project-unlink').addEventListener('click',()=>chooseKpProject(null));

// Inject documents into construction object card.
const objSummary=$('objSummary');
if(objSummary && !$('objDocumentsContent')){
  const label=document.createElement('div');label.className='section-label';label.style.marginTop='14px';label.innerHTML='<span class="lbl-text">Документы</span><span class="section-label-line"></span>';
  const box=document.createElement('div');box.id='objDocumentsContent';box.className='card';
  objSummary.after(label,box);
  box.addEventListener('click',e=>{
    const dc=e.target.closest('[data-object-detach-contract-id]');
    if(dc){detachContractFromProject(dc.dataset.objectDetachContractId,typeof currentObjectId!=='undefined'?currentObjectId:null);return;}
    const dk=e.target.closest('[data-object-detach-kp-id]');
    if(dk){detachKpFromProject(dk.dataset.objectDetachKpId,typeof currentObjectId!=='undefined'?currentObjectId:null);return;}
    const c=e.target.closest('[data-object-contract-id]');if(c){openContractHistoryFromAnywhere(c.dataset.objectContractId);return;}
    const k=e.target.closest('[data-object-kp-id]');if(k){loadKpFormById(k.dataset.objectKpId);}
  });
}

// Wrap existing flows so the new document UI stays in sync.
if(typeof openContractsView==='function'){
  const old=openContractsView;
  openContractsView=function(){
    const r=old.apply(this,arguments);
    contractDraftVersion++;
    editingContractId=null;
    editingContractRevision=null;
    setContractDefaultsRetry(null);
    if(!linkedDocumentProjectId) newContractDraft(false);
    renderContractHistory();
    if(contractView) contractView.dataset.dirty='0';
    return r;
  };
}
if(typeof openProjectSheet==='function'){
  const old=openProjectSheet;
  openProjectSheet=function(id){old.apply(this,arguments);if(id){renderProjectContractList(id);refreshProjectKpAttachSelect(id);}else{if($('pf-contract-list'))$('pf-contract-list').innerHTML='<div class="empty-state">Сохраните проект, чтобы прикреплять договоры</div>';refreshProjectKpAttachSelect('');}};
}
if(typeof openObjectView==='function'){
  const old=openObjectView;
  openObjectView=function(id){const r=old.apply(this,arguments);setTimeout(()=>renderObjectDocuments(id),0);return r;};
}
if(typeof openKpView==='function'){
  const old=openKpView;
  openKpView=function(){const r=old.apply(this,arguments);refreshKpProjectPicker();return r;};
}
if(typeof loadKpForm==='function'){
  const old=loadKpForm;
  loadKpForm=function(kp){const r=old.apply(this,arguments);refreshKpProjectPicker();return r;};
}
if(typeof resetKpForm==='function'){
  const old=resetKpForm;
  resetKpForm=function(){
    const keep=linkedDocumentProjectId||null;
    const r=old.apply(this,arguments);
    if(keep) editingKpProjectId=keep;
    refreshKpProjectPicker();
    if(keep){
      const p=(state?.projects||[]).find(x=>x.id===keep);
      if(p){
        if($('kp-client-name'))$('kp-client-name').value=p.client_name||'';
        if($('kp-client-phone'))$('kp-client-phone').value=p.phone||'';
        if($('kp-object'))$('kp-object').value=p.address||p.name||'';
      }
    }
    if($('view-kp'))$('view-kp').dataset.dirty='0';
    return r;
  };
}
if(typeof saveKpForm==='function'){
  const old=saveKpForm;
  saveKpForm=async function(){
    const projectId=editingKpProjectId;
    const r=await old.apply(this,arguments);
    if(r===true && projectId && currentObjectId===projectId)renderObjectDocuments(projectId);
    return r;
  };
}

// Existing addEventListener bindings in index.html keep the original function reference,
 // so refresh the enhanced UI explicitly after those legacy handlers run.
 $('openContractsBtn')?.addEventListener('click',()=>{documentReturnContext=null;linkedDocumentProjectId=null;setTimeout(()=>{newContractDraft(false);renderContractHistory();},0);});
 $('openKpBtn')?.addEventListener('click',()=>{documentReturnContext=null;linkedDocumentProjectId=null;resetKpForm();});

 // Existing index.html back handlers always go to «Ещё». Capture the click first
 // so documents opened from a project/object return to the same place.
 ['contractsBack','kpBack'].forEach(id=>{
   $(id)?.addEventListener('click',e=>{
     if(documentReturnContext){
       e.preventDefault();e.stopImmediatePropagation();
       returnFromDocumentView();
     }
   },true);
 });

 // Remember where KP was opened from, including the construction object view.
 if(typeof openKpViewForProject==='function'){
   const originalOpenKpForProject=openKpViewForProject;
   openKpViewForProject=function(projectId){
     documentReturnContext=currentDocumentOrigin(projectId);
     linkedDocumentProjectId=projectId;
     return originalOpenKpForProject.apply(this,arguments);
   };
 }
 if(typeof loadKpFormById==='function'){
   const originalLoadKpById=loadKpFormById;
   loadKpFormById=function(id){
     const sourceProject=$('projectSheetOverlay')?.classList.contains('active')?editingProjectId:
       $('view-object')?.classList.contains('active')?currentObjectId:null;
     if(sourceProject){
       documentReturnContext=currentDocumentOrigin(sourceProject);
       linkedDocumentProjectId=sourceProject;
     }else if(!$('view-kp')?.classList.contains('active')){
       documentReturnContext=null;
       linkedDocumentProjectId=null;
     }
     return originalLoadKpById.apply(this,arguments);
   };
 }

 window.openContractsForProject=openContractsForProject;
 window.renderProjectContractList=renderProjectContractList;
 window.exportContractToWord=exportContractToWord;
})();


// ===== Client-facing price list export =====
(()=>{
'use strict';
if(window.__arhittekPriceListInstalled) return;
window.__arhittekPriceListInstalled=true;

const $=id=>document.getElementById(id);
const esc=v=>{try{return escapeHtml(String(v??''));}catch(e){return String(v??'');}};
let priceProjectId=null;
let priceMode='all';
let selectedPriceGroups=new Set();
let selectedPriceItems=new Set();

function allPriceGroups(){
  try{return (kpCatalogGrouped()||[]).filter(g=>g?.items?.length);}
  catch(e){return [];}
}
function itemKey(groupName,item,index){
  return String(groupName)+'::'+String(item.id||item.name||index);
}
function priceGroupForProject(projectId){
  const p=(state.projects||[]).find(x=>x.id===projectId);
  if(!p) return null;
  const cat=(typeof findCategory==='function'?findCategory(p.category_id):null);
  const name=String(cat?.name||'').toLowerCase();
  const groups=allPriceGroups();
  const tests=[];
  if(name.includes('интерьер')) tests.push('интерьер');
  if(name.includes('архитект')) tests.push('архитект');
  if(name.includes('ландшафт')) tests.push('ландшафт');
  if(name.includes('мебел')) tests.push('мебел');
  if(name.includes('строит')||name.includes('ремонт')||name.includes('монтаж')) tests.push('строит','ремонт');
  tests.push(...name.split(/\s+/).filter(x=>x.length>4));
  return groups.find(g=>tests.some(t=>String(g.group||'').toLowerCase().includes(t))) || null;
}
function filteredPriceGroups(){
  const groups=allPriceGroups();
  if(priceMode==='all') return groups;
  if(priceMode==='group'){
    return groups.filter(g=>selectedPriceGroups.has(g.group));
  }
  return groups.map(g=>({
    group:g.group,
    items:g.items.filter((it,i)=>selectedPriceItems.has(itemKey(g.group,it,i)))
  })).filter(g=>g.items.length);
}
function ensurePriceSheet(){
  let o=$('priceListSheetOverlay');
  if(o) return o;
  o=document.createElement('div');
  o.className='sheet-overlay';
  o.id='priceListSheetOverlay';
  o.innerHTML=`
    <div class="sheet" style="max-width:640px">
      <div class="sheet-handle"></div>
      <div class="sheet-title">
        <span>Скачать прайс для клиента</span>
        <button class="sheet-close" id="priceListClose" type="button">✕</button>
      </div>
      <div class="field">
        <label>Что скачать</label>
        <div class="yn-group" id="priceListMode" style="flex-wrap:wrap">
          <div class="yn-btn selected" data-value="all" style="flex-basis:31%">Весь прайс</div>
          <div class="yn-btn" data-value="group" style="flex-basis:31%">Направление</div>
          <div class="yn-btn" data-value="custom" style="flex-basis:31%">Выбрать услуги</div>
        </div>
      </div>
      <div id="priceProjectHint" class="note" style="display:none;margin-bottom:10px"></div>
      <div id="priceGroupBox" class="card" style="display:none;margin-bottom:10px"></div>
      <div id="priceCustomBox" class="card" style="display:none;margin-bottom:10px;max-height:340px;overflow:auto"></div>
      <div class="field">
        <label for="priceListTitle">Заголовок для клиента</label>
        <input id="priceListTitle" type="text" value="Прайс-лист услуг ARHITTEK">
      </div>
      <label style="display:flex;align-items:flex-start;gap:9px;margin:4px 0 14px;font-size:12px;color:var(--text-dim)">
        <input id="priceIncludeDesc" type="checkbox" role="switch" checked>
        <span>Показывать краткое описание того, что входит в услугу</span>
      </label>
      <div class="btn-row">
        <button class="btn btn-primary" id="priceDownloadPdf" type="button">Скачать PDF</button>
        <button class="btn btn-secondary" id="priceDownloadXlsx" type="button">Скачать Excel</button>
      </div>
    </div>`;
  document.body.appendChild(o);
  $('priceListClose').onclick=()=>o.classList.remove('active');
  $('priceListMode').addEventListener('click',e=>{
    const b=e.target.closest('[data-value]');if(!b)return;
    priceMode=b.dataset.value;
    $('priceListMode').querySelectorAll('.yn-btn').forEach(x=>x.classList.toggle('selected',x===b));
    renderPricePicker();
  });
  $('priceDownloadPdf').onclick=exportPricePdf;
  $('priceDownloadXlsx').onclick=exportPriceXlsx;
  return o;
}
function renderPricePicker(){
  const groups=allPriceGroups();
  const gb=$('priceGroupBox'), cb=$('priceCustomBox');
  if(!gb||!cb) return;

  gb.style.display=priceMode==='group'?'':'none';
  cb.style.display=priceMode==='custom'?'':'none';

  if(priceMode==='group'){
    gb.innerHTML=groups.map(g=>`
      <label class="list-item" style="cursor:pointer">
        <div><div class="li-name">${esc(g.group)}</div><div class="li-meta">${g.items.length} услуг</div></div>
        <input type="radio" name="priceGroupChoice" value="${esc(g.group)}" ${selectedPriceGroups.has(g.group)?'checked':''} style="width:auto">
      </label>`).join('');
    gb.querySelectorAll('input[name="priceGroupChoice"]').forEach(r=>r.addEventListener('change',()=>{
      selectedPriceGroups=new Set([r.value]);
    }));
  }

  if(priceMode==='custom'){
    cb.innerHTML=groups.map(g=>`
      <div class="project-eyebrow" style="margin:10px 0 5px">${esc(g.group)}</div>
      ${g.items.map((it,i)=>{
        const key=itemKey(g.group,it,i);
        return `<label class="list-item" style="cursor:pointer">
          <div style="min-width:0"><div class="li-name">${esc(it.name)}</div><div class="li-meta">${Number(it.rate||0).toLocaleString('ru-RU')} ₽ / ${esc(it.unit||'м²')}</div></div>
          <input type="checkbox" role="switch" data-price-key="${esc(key)}" ${selectedPriceItems.has(key)?'checked':''}>
        </label>`;
      }).join('')}`).join('');
    cb.querySelectorAll('[data-price-key]').forEach(ch=>ch.addEventListener('change',()=>{
      if(ch.checked) selectedPriceItems.add(ch.dataset.priceKey);
      else selectedPriceItems.delete(ch.dataset.priceKey);
    }));
  }
}
function openPriceListSheet(projectId=null){
  priceProjectId=projectId||null;
  const groups=allPriceGroups();
  selectedPriceGroups=new Set();
  selectedPriceItems=new Set();
  priceMode='all';

  const matched=projectId?priceGroupForProject(projectId):null;
  if(matched){
    priceMode='group';
    selectedPriceGroups.add(matched.group);
  }else if(groups.length){
    selectedPriceGroups.add(groups[0].group);
  }

  const o=ensurePriceSheet();
  $('priceListMode').querySelectorAll('.yn-btn').forEach(x=>x.classList.toggle('selected',x.dataset.value===priceMode));
  const hint=$('priceProjectHint');
  if(projectId){
    const p=(state.projects||[]).find(x=>x.id===projectId);
    if(matched){
      hint.style.display='';
      hint.textContent='Для проекта «'+(p?.name||'')+'» автоматически выбрано направление: '+matched.group+'. При необходимости можно выбрать другой режим.';
    }else{
      hint.style.display='';
      hint.textContent='Для этого проекта не удалось однозначно определить направление. Выберите нужный раздел прайса вручную.';
    }
  }else hint.style.display='none';

  renderPricePicker();
  o.classList.add('active');
}
function priceSelectionOrWarn(){
  const groups=filteredPriceGroups();
  if(!groups.length){
    showToast(priceMode==='custom'?'Выберите хотя бы одну услугу':'Выберите направление прайса');
    return null;
  }
  return groups;
}
function priceSafeName(groups,ext){
  let tag='ves-prays';
  if(priceMode==='group'&&groups.length===1) tag=groups[0].group;
  else if(priceMode==='custom') tag='vybrannye-uslugi';
  tag=String(tag).replace(/[^a-zA-Zа-яА-Я0-9_-]+/g,'_').replace(/^_+|_+$/g,'');
  return 'ARHITTEK-Price-'+tag+'-'+financeToday()+'.'+ext;
}
function exportPricePdf(){
  const groups=priceSelectionOrWarn(); if(!groups)return;
  const {jsPDF}=window.jspdf||{};
  if(!jsPDF){showToast('PDF-модуль не загружен');return;}
  const doc=new jsPDF({unit:'mm',format:'a4'});
  registerPdfFonts(doc);
  const pageW=doc.internal.pageSize.getWidth(), margin=15, blue=[69,134,236];
  const title=($('priceListTitle')?.value||'Прайс-лист услуг ARHITTEK').trim();
  const includeDesc=!!$('priceIncludeDesc')?.checked;

  const logoSize=14;
  try{doc.addImage(ARHITTEK_LOGO_B64,'PNG',margin,10,logoSize,logoSize*(87/100));}catch(e){}
  const tx=margin+logoSize+4;
  doc.setFont('Roboto','bold');doc.setFontSize(18);doc.setTextColor(0);doc.text('ARHIT',tx,19);
  const w=doc.getTextWidth('ARHIT');doc.setTextColor(...blue);doc.text('TEK',tx+w,19);
  doc.setTextColor(0);doc.setFont('Roboto','normal');doc.setFontSize(11);doc.text(title,tx,26);
  doc.setFontSize(8.5);doc.setTextColor(120);doc.text('Актуально на '+fmtDate(financeToday()),pageW-margin,19,{align:'right'});
  doc.setTextColor(0);
  let y=37;

  groups.forEach((g,gi)=>{
    if(y>250){doc.addPage();y=18;}
    doc.setFillColor(...blue);doc.roundedRect(margin,y-5,pageW-margin*2,9,1.5,1.5,'F');
    doc.setFont('Roboto','bold');doc.setFontSize(10);doc.setTextColor(255);doc.text(String(g.group).toUpperCase(),margin+3,y+0.5);
    doc.setTextColor(0);y+=8;

    const rows=g.items.map(it=>[
      it.name||'Услуга',
      Number(it.rate||0).toLocaleString('ru-RU')+' ₽',
      it.unit||'м²'
    ]);
    doc.autoTable({
      startY:y,
      head:[['Услуга','Стоимость','Ед.']],
      body:rows,
      theme:'grid',
      headStyles:{fillColor:[240,244,250],textColor:[35,44,60],font:'Roboto',fontStyle:'bold'},
      styles:{font:'Roboto',fontSize:9,cellPadding:3,textColor:[35,44,60]},
      columnStyles:{1:{cellWidth:32,halign:'right'},2:{cellWidth:18,halign:'center'}},
      margin:{left:margin,right:margin}
    });
    y=doc.lastAutoTable.finalY+4;

    if(includeDesc){
      doc.setFont('Roboto','normal');doc.setFontSize(8);doc.setTextColor(90);
      for(const it of g.items){
        if(!it.desc)continue;
        if(y>270){doc.addPage();y=18;}
        doc.setFont('Roboto','bold');doc.setTextColor(45);doc.text(it.name,margin,y);y+=4;
        doc.setFont('Roboto','normal');doc.setTextColor(100);
        const lines=doc.splitTextToSize(it.desc,pageW-margin*2);
        lines.forEach(line=>{if(y>276){doc.addPage();y=18;}doc.text(line,margin,y);y+=3.8;});
        y+=2;
      }
      doc.setTextColor(0);
    }
    if(gi<groups.length-1)y+=4;
  });

  if(y>265){doc.addPage();y=20;}
  doc.setDrawColor(210);doc.line(margin,y,pageW-margin,y);y+=6;
  doc.setFont('Roboto','normal');doc.setFontSize(8);doc.setTextColor(105);
  doc.text('Стоимость указана по действующему прайсу и может уточняться после изучения объекта и технического задания.',margin,y);y+=4.5;
  doc.text('ARHITTEK — архитектура · дизайн интерьера · строительство под ключ',margin,y);y+=4.5;
  const ci=state.companyInfo||{};
  const contacts=[ci.phone,ci.email,ci.website].filter(Boolean).join(' · ');
  if(contacts)doc.text(contacts,margin,y);

  deliverDocumentPdf(doc,priceSafeName(groups,'pdf'));
}
function exportPriceXlsx(){
  const groups=priceSelectionOrWarn(); if(!groups)return;
  if(typeof XLSX==='undefined'){showToast('Excel-модуль не загружен');return;}
  const rows=[['ARHITTEK — прайс-лист услуг'],['Актуально на',fmtDate(financeToday())],[]];
  groups.forEach(g=>{
    rows.push([g.group]);
    rows.push(['Услуга','Стоимость, ₽','Единица','Что входит']);
    g.items.forEach(it=>rows.push([it.name,Number(it.rate)||0,it.unit||'м²',$('priceIncludeDesc')?.checked?(it.desc||''):'']));
    rows.push([]);
  });
  const ws=XLSX.utils.aoa_to_sheet(rows);
  ws['!cols']=[{wch:42},{wch:16},{wch:12},{wch:80}];
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,'Прайс');
  XLSX.writeFile(wb,priceSafeName(groups,'xlsx'));
  showToast('Прайс Excel скачивается...');
}

window.openPriceListSheet=openPriceListSheet;

// Main entry point: Studio Tools.

const studioGrid=document.querySelector('#view-more .premium-tool-grid') || document.querySelector('#view-more > div[style*="display:grid"]');
if(studioGrid && !$('openPriceListBtn')){
  const b=document.createElement('button');
  b.id='openPriceListBtn';b.type='button';b.className='btn btn-primary';b.textContent='Прайс для клиента';
  studioGrid.appendChild(b);
  b.dataset.priceListToolFallback='1';
}
$('openPriceListBtn')?.addEventListener('click',()=>openPriceListSheet()); // price-list-tool-fallback


// KP workspace: quick access while talking to a potential client.
const kpNew=$('kpNewBtn');
if(kpNew && !$('kpPriceListBtn')){
  const btn=document.createElement('button');
  btn.className='btn btn-secondary';
  btn.id='kpPriceListBtn';
  btn.type='button';
  btn.style.marginBottom='10px';
  btn.textContent='Скачать прайс';
  kpNew.after(btn);
  btn.addEventListener('click',()=>openPriceListSheet(typeof editingKpProjectId!=='undefined'?editingKpProjectId:null));
}

// Project card / object: one-click relevant price list.
const projectContractBtn=$('pf-create-contract');
if(projectContractBtn && !$('pf-download-price')){
  const btn=document.createElement('button');
  btn.className='btn btn-secondary';
  btn.id='pf-download-price';
  btn.type='button';
  btn.style.marginTop='8px';
  btn.textContent='Скачать прайс по направлению';
  projectContractBtn.after(btn);
  btn.addEventListener('click',()=>{if(typeof editingProjectId!=='undefined'&&editingProjectId)openPriceListSheet(editingProjectId);});
}

const objectDocs=$('objDocumentsContent');
if(objectDocs){
  objectDocs.addEventListener('click',e=>{
    const b=e.target.closest?.('#objDownloadPriceBtn');
    if(b&&typeof currentObjectId!=='undefined'&&currentObjectId)openPriceListSheet(currentObjectId);
  });
}
const oldRenderObjectDocs=window.renderObjectDocuments;
if(typeof oldRenderObjectDocs==='function'){
  window.renderObjectDocuments=async function(projectId){
    const r=await oldRenderObjectDocs.apply(this,arguments);
    const box=$('objDocumentsContent');
    if(box&&!$('objDownloadPriceBtn')){
      const actions=box.querySelector('.btn-row');
      if(actions){
        const b=document.createElement('button');
        b.className='btn btn-secondary';b.type='button';b.id='objDownloadPriceBtn';b.textContent='Прайс по направлению';
        actions.append(b);
      }
    }
    return r;
  };
}
})();


// ===== Preserve current screen across page refresh =====
(()=>{
'use strict';
if(window.__arhittekRoutePersistenceInstalled) return;
window.__arhittekRoutePersistenceInstalled=true;

const ROUTE_KEY='arhittek_ui_route_v1';
let restoring=true;
let saveTimer=null;
let leaving=false;

function readRoute(){
  try{return JSON.parse(sessionStorage.getItem(ROUTE_KEY)||'null');}catch(e){return null;}
}
const bootRoute=readRoute();

function activeViewId(){
  return document.querySelector('.view.active')?.id || null;
}
function projectTab(){
  return document.querySelector('#projectSheetOverlay.active .project-tabs button[aria-selected="true"]')?.dataset.tab || null;
}
function routeSnapshot(){
  const view=activeViewId();
  return {
    employeeId:(typeof session!=='undefined'&&session?.employeeId)||window.session?.employeeId||null,
    view,
    finance:view==='view-finance' ? window.ARHITTEKFinanceWorkspace?.routeState() : null,
    objectId:view==='view-object' && typeof currentObjectId!=='undefined' ? currentObjectId : null,
    objectTab:view==='view-object' && typeof activeObjTab!=='undefined' ? activeObjTab : null,
    schedule:view==='view-object' ? window.ARHITTEKSchedule?.routeState?.() : null,
    projectId:document.getElementById('projectSheetOverlay')?.classList.contains('active') && typeof editingProjectId!=='undefined' ? editingProjectId : null,
    projectTab:projectTab(),
    scrollY:Math.max(0,Math.round(window.scrollY||0)),
    at:Date.now()
  };
}
function saveRouteNow(){
  if(leaving||restoring||!hasVerifiedAccess()||!state.financialDataReady)return;
  const route=routeSnapshot();
  if(!route.view||!canAccessView(route.view))return;
  try{sessionStorage.setItem(ROUTE_KEY,JSON.stringify(route));}catch(e){}
}
function scheduleRouteSave(){
  if(restoring)return;
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveRouteNow,100);
}
function canUseSavedRoute(r){
  if(!r||!r.view||!canAccessView(r.view))return false;
  const sid=(typeof session!=='undefined'&&session?.employeeId)||window.session?.employeeId||null;
  if(!sid||!r.employeeId||sid!==r.employeeId)return false;
  if(r.view==='view-settings' && !(typeof session!=='undefined'&&session?.isAdmin))return false;
  return document.getElementById(r.view)?.classList.contains('view');
}
function showViewDirect(id){
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById(id)?.classList.add('active');
  const nav=document.querySelector('.nav-btn[data-view="'+id+'"]');
  if(nav && nav.style.display!=='none') nav.classList.add('active');
}
function navAllowed(id){
  const nav=document.querySelector('.nav-btn[data-view="'+id+'"]');
  return !nav || nav.style.display!=='none';
}
function restoreRoute(r){
  if(!canUseSavedRoute(r)) return false;

  // Screens that need their own initialization.
  if(r.view==='view-object'){
    if(!r.objectId || !canAccessConstructionProject(r.objectId))return false;
    openObjectView(r.objectId);
    if(r.objectTab && typeof activeObjTab!=='undefined'){
      activeObjTab=r.objectTab;
      try{renderObjTabs();renderObjTabContent();}catch(e){}
    }
    if(r.schedule?.projectId===r.objectId && activeViewId()==='view-object'){
      window.ARHITTEKSchedule?.restoreRouteState?.(r.schedule);
    }
  }else if(r.view==='view-kp'){
    if(typeof openKpView==='function')openKpView(); else showViewDirect(r.view);
  }else if(r.view==='view-contracts'){
    if(typeof openContractsView==='function')openContractsView(); else showViewDirect(r.view);
  }else if(r.view==='view-settings'){
    document.getElementById('settingsBtn')?.click();
  }else if(r.view==='view-company'){
    document.getElementById('openCompanyBtn')?.click();
  }else if(r.view==='view-timesheet'){
    document.getElementById('openTimesheetBtn')?.click();
  }else if(r.view==='view-cards'){
    const nav=document.querySelector('.nav-btn[data-view="view-cards"]');
    if(nav&&nav.style.display!=='none')nav.click();else showViewDirect(r.view);
  }else{
    if(!navAllowed(r.view))return false;
    const nav=document.querySelector('.nav-btn[data-view="'+r.view+'"]');
    if(nav&&nav.style.display!=='none')nav.click();else showViewDirect(r.view);
  }

  if(r.view==='view-finance' && r.finance)window.ARHITTEKFinanceWorkspace?.restoreRouteState(r.finance);

  // Reopen a saved project card after the underlying screen is restored.
  if(r.projectId && (state.projects||[]).some(p=>p.id===r.projectId) && typeof openProjectSheet==='function'){
    openProjectSheet(r.projectId);
    if(r.projectTab){
      const tabs=document.querySelectorAll('#projectSheetOverlay .project-tabs button');
      [...tabs].find(button=>button.dataset.tab===r.projectTab && !button.hidden)?.click();
    }
  }

  setTimeout(()=>window.scrollTo(0,Number(r.scrollY)||0),80);
  return true;
}

function attemptRestore(){
  if(!restoring||document.readyState==='loading'||!state.financialDataReady||!hasVerifiedAccess())return;
  if(document.getElementById('loginOverlay')?.style.display!=='none')return;
  if(!window.ARHITTEKCustomerUnread?.hasLanding())restoreRoute(bootRoute);
  restoring=false;
  saveRouteNow();
}

// Observe every view switch and sheet open/close.
const viewObserver=new MutationObserver(()=>scheduleRouteSave());
document.querySelectorAll('.view').forEach(v=>viewObserver.observe(v,{attributes:true,attributeFilter:['class']}));
const projectOverlay=document.getElementById('projectSheetOverlay');
if(projectOverlay)viewObserver.observe(projectOverlay,{attributes:true,attributeFilter:['class']});

document.addEventListener('click',e=>{
  if(restoring && e.isTrusted && e.target.closest('.nav-btn,#settingsBtn') && hasVerifiedAccess()){
    restoring=false;
  }
  if(e.target.closest('.nav-btn,#objTabs,.project-tabs,#kpBack,#contractsBack,#settingsBack,#objBack'))setTimeout(scheduleRouteSave,0);
},true);
// The planner is a native dialog, not a .view or a project sheet.
window.addEventListener('arhittek-schedule-route',saveRouteNow);
window.addEventListener('scroll',scheduleRouteSave,{passive:true});
window.addEventListener('pagehide',()=>{saveRouteNow();leaving=true;clearTimeout(saveTimer);});
window.addEventListener('pageshow',()=>{leaving=false;});
window.addEventListener('beforeunload',saveRouteNow);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saveRouteNow();});

// A slow or failed first read keeps the saved route for the next successful load.
window.addEventListener('arhittek-data-ready',attemptRestore);
document.addEventListener('DOMContentLoaded',attemptRestore,{once:true});
attemptRestore();

window.__arhittekClearSavedRoute=()=>{try{sessionStorage.removeItem(ROUTE_KEY);}catch(e){}};
})();
// ===== UX safety: protect unsaved form edits =====
(()=>{
  const overlayIds=[
    'projectSheetOverlay','paymentSheetOverlay','empSheetOverlay','catSheetOverlay',
    'tariffSheetOverlay','companyExpenseSheetOverlay','companyIncomeSheetOverlay',
    'tzSheetOverlay','invoiceSheetOverlay','shareLinkOverlay','financeControlSheetOverlay'
  ];

  function visibleOverlay(el){
    if(!el) return false;
    return el.classList.contains('active') || (el.style.display && el.style.display!=='none');
  }
  function resetDirty(el){ if(el) el.dataset.dirty='0'; }
  function markDirtyFromEvent(e){
    if(e.target.id==='pf-sale-search')return;
    if(e.target.matches('#kp-saved-search,#kp-project-search,#ct-history-search,#ct-project-search,#pf-kp-attach-select,#kp-show-company,#kp-show-card,#kp-show-account'))return;
    const el=overlayIds.map(id=>document.getElementById(id)).find(o=>o&&o.contains(e.target)&&visibleOverlay(o));
    if(el && !e.target.matches('button')) el.dataset.dirty='1';
    const view=e.target.closest?.('#view-kp,#view-contracts');
    if(view && view.classList.contains('active') && !e.target.matches('button,#ct-term-section')) view.dataset.dirty='1';
  }
  document.addEventListener('input',markDirtyFromEvent,true);
  document.addEventListener('change',markDirtyFromEvent,true);

  // Reset when a sheet is freshly opened.
  const observer=new MutationObserver(records=>{
    records.forEach(r=>{
      const el=r.target;
      if(overlayIds.includes(el.id) && visibleOverlay(el)) resetDirty(el);
    });
  });
  overlayIds.forEach(id=>{
    const el=document.getElementById(id);
    if(el) observer.observe(el,{attributes:true,attributeFilter:['class','style']});
  });

  document.addEventListener('click',e=>{
    const close=e.target.closest?.('.sheet-close,#pf-cancel,#ef-cancel,#cf-cancel,#tf-cancel,#cex-cancel,#cin-cancel');
    if(close){
      const overlay=overlayIds.map(id=>document.getElementById(id)).find(o=>o&&o.contains(close)&&visibleOverlay(o));
      if(overlay?.dataset.dirty==='1' && !confirm('Есть несохранённые изменения. Закрыть окно и потерять их?')){
        e.preventDefault();e.stopImmediatePropagation();
        return;
      }
    }

    const kpView=document.getElementById('view-kp');
    if(kpView?.classList.contains('active')){
      if(e.target.closest?.('#kpNewBtn,[data-open-kp]') && kpView.dataset.dirty==='1' &&
         !confirm('В КП есть несохранённые изменения. Продолжить без сохранения?')){
        e.preventDefault();e.stopImmediatePropagation();
        return;
      }
      if(e.target.closest?.('#kpAddService,#kpServicesList button,#kp-payment-method button'))kpView.dataset.dirty='1';
    }
    const leavesProject=e.target.closest?.('#pf-create-kp,#pf-create-contract,#pf-open-as-object,#pf-kp-list [onclick^="loadKpFormById"],#pf-contract-list [data-open-contract-id]');
    const projectOverlay=document.getElementById('projectSheetOverlay');
    if(leavesProject && projectOverlay?.classList.contains('active') && projectOverlay.dataset.dirty==='1'){
      if(!confirm('В карточке проекта есть несохранённые изменения. Продолжить и потерять их?')){
        e.preventDefault();e.stopImmediatePropagation();
        return;
      }
      projectOverlay.dataset.dirty='0';
    }

    const back=e.target.closest?.('#kpBack,#contractsBack');
    if(back){
      const view=back.closest('.view');
      if(view?.dataset.dirty==='1' && !confirm('Есть несохранённые изменения. Выйти без сохранения?')){
        e.preventDefault();e.stopImmediatePropagation();
      }
    }
  },true);

  // Навигация по нижнему/боковому меню из КП или договора.
  document.querySelectorAll('.nav-btn').forEach(btn=>{
    btn.addEventListener('click',e=>{
      const active=document.querySelector('#view-kp.active,#view-contracts.active');
      if(active?.dataset.dirty==='1' && !confirm('Есть несохранённые изменения. Перейти в другой раздел без сохранения?')){
        e.preventDefault();e.stopImmediatePropagation();
      }
    },true);
  });

  window.addEventListener('beforeunload',e=>{
    const dirtyOverlay=overlayIds.some(id=>{const el=document.getElementById(id);return visibleOverlay(el)&&el.dataset.dirty==='1';});
    const dirtyView=document.querySelector('#view-kp.active[data-dirty="1"],#view-contracts.active[data-dirty="1"]');
    if(dirtyOverlay||dirtyView){e.preventDefault();e.returnValue='';}
  });

  // Each save flow clears its marker only after a confirmed database write.

})();


// ===== ARHITTEK PAYROLL & OBLIGATIONS V1 =====
(()=>{
'use strict';
if(window.__arhittekPayrollObligationsInstalled) return;
window.__arhittekPayrollObligationsInstalled=true;

const $=id=>document.getElementById(id);
const LEGACY_PAID_FN = typeof isTimesheetPaid==='function' ? isTimesheetPaid : (()=>false);
let editingSalaryPaymentId=null;
let salarySheetEmployeeId=null;
let salarySheetMonth=null;
let salarySaveInFlight=false;

function num(v){const n=Number(v);return Number.isFinite(n)?n:0;}
function monthLabel(key){
  try{return ruMonthLabel(key);}catch(e){return key||'';}
}
function monthRange(key){
  return timesheetMonthRange(key);
}
function payrollDueForEmployee(employeeId,month){
  const range=monthRange(month);
  const earned=completedProjectEarningsForRange(range.from,range.to).employees;
  const split=splitPayrollByEmployee(earned).result;
  return Math.max(0,num(split[employeeId]?.payout));
}
function salaryPaymentMonth(row){
  const m=String(row?.description||'').match(/\[salary:(\d{4}-\d{2})\]/);
  return m?m[1]:null;
}
function salaryPaymentNote(row){
  return ARHITTEKCash.displayNote(String(row?.description||'')
    .replace(/\s*\[(?:salary:\d{4}-\d{2}|plan:[^\]]+)\]/g,'')).trim();
}
function salaryPaymentRows(employeeId,month){
  const today=todayISO();
  return (state.ledger||[])
    .filter(x=>!x.deleted_at&&x.type==='salary_payment'&&x.payee_employee_id===employeeId&&
      x.entry_date&&x.entry_date<=today&&salaryPaymentMonth(x)===month)
    .sort((a,b)=>String(b.entry_date||'').localeCompare(String(a.entry_date||''))||String(b.created_at||'').localeCompare(String(a.created_at||'')));
}
function salaryDueDay(){
  return Math.min(28,Math.max(1,parseInt(localStorage.getItem('finance_salary_due_day')||'5',10)||5));
}
function officeDueDay(kind){
  const def=kind==='rent'?5:10;
  return Math.min(28,Math.max(1,parseInt(localStorage.getItem('finance_'+kind+'_due_day')||String(def),10)||def));
}
function salaryDueDate(month){
  const p=month.split('-').map(Number),d=new Date(Date.UTC(p[0],p[1],salaryDueDay(),12));
  return financeLocalDate(d);
}
function officeDueDate(month,kind){
  const p=month.split('-').map(Number),d=new Date(Date.UTC(p[0],p[1]-1,officeDueDay(kind),12));
  return financeLocalDate(d);
}
function financeLocalDate(d){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
}
function todayISO(){return financeLocalDate(new Date());}
function salaryPaymentState(employeeId,month,dueOverride,accrual){
  const due=dueOverride==null?payrollDueForEmployee(employeeId,month):Math.max(0,num(dueOverride));
  const rows=salaryPaymentRows(employeeId,month);
  const today=todayISO(),projects=new Map((typeof getFinancialProjects==='function'?getFinancialProjects():state.projects||[]).map(project=>[project.id,project]));
  const sum=payments=>Math.round(payments.reduce((total,row)=>total+num(row.amount)*100,0))/100;
  const advances=(state.ledger||[]).filter(row=>row.type==='fee_payment'&&row.payroll_advance&&
    !row.deleted_at&&row.payee_employee_id===employeeId&&row.entry_date&&row.entry_date<=today);
  const projectFeeRows=(state.ledger||[]).filter(row=>{
    if(row.deleted_at||row.type!=='fee_payment'||row.payroll_advance||row.payee_employee_id!==employeeId||!row.entry_date||row.entry_date>today)return false;
    const project=projects.get(row.project_id);
    if(!project||isConstructionProject(project))return false;
    const explicit=salaryPaymentMonth(row);
    if(explicit)return explicit===month;
    const receiptContext=projectPayrollContext(project,payrollReceiptTime(row));
    const manager=receiptContext.role(employeeId)==='manager';
    const finished=project.completed_at||findStatus(project.status_id)?.name==='Завершён';
    return (manager||!finished?row.entry_date:timesheetProjectRefDate(project))?.slice(0,7)===month;
  });
  const creditByProject=new Map(),advanceReview=new Set();
  let openAdvances=0;
  if(advances.length){
    const {from,to}=monthRange(month);
    const items=(accrual||completedProjectEarningsForRange(from,to).employees[employeeId])?.items||[];
    const dueByProject=new Map();
    items.filter(item=>item.advanceEligible).forEach(item=>dueByProject.set(item.projectId,(dueByProject.get(item.projectId)||0)+item.amount));
    for(const projectId of new Set(advances.map(row=>row.project_id))){
      const project=projects.get(projectId),forProject=advances.filter(row=>row.project_id===projectId);
      if(!project){if(forProject.some(row=>row.entry_date<=to))advanceReview.add(projectId);continue;}
      const completed=project.completed_at||findStatus(project.status_id)?.name==='Завершён';
      const completion=completed?timesheetProjectRefDate(project):null;
      if(!completion||completion>to){openAdvances+=sum(forProject.filter(row=>row.entry_date<=to));continue;}
      if(completion>=from){
        const available=Math.max(0,(dueByProject.get(projectId)||0)-sum(projectFeeRows.filter(row=>row.project_id===projectId)));
        const credit=Math.min(sum(forProject),available);
        if(credit)creditByProject.set(projectId,credit);
        if(sum(forProject)>credit+0.009)advanceReview.add(projectId);
      }else{
        const {project:terms}=completedPayrollContext(project);
        if(![terms.employee_id,terms.co_employee_id].includes(employeeId))advanceReview.add(projectId);
      }
    }
  }
  const credited=Math.round([...creditByProject.values()].reduce((a,b)=>a+b,0)*100)/100;
  const advanceRows=advances.filter(row=>row.entry_date.slice(0,7)===month);
  const payments=[...rows,...projectFeeRows,...advanceRows].sort((a,b)=>b.entry_date.localeCompare(a.entry_date));
  const actualPaid=sum(payments),regular=sum([...rows,...projectFeeRows]);
  const legacyMarked=!rows.length&&!projectFeeRows.length&&!credited&&LEGACY_PAID_FN(employeeId,month);
  const paid=Math.max(0,Math.round((legacyMarked?due:regular+credited)*100)/100);
  const remaining=Math.max(0,Math.round((due-paid)*100)/100);
  const dueDate=salaryDueDate(month);
  const overdue=remaining>0&&today>dueDate;
  return {due,paid,actualPaid,legacyMarked,overpaid:Math.max(0,Math.round((regular+credited-due)*100)/100),
    remaining,dueDate,overdue,rows,payments,openAdvances,creditByProject,credited,advanceReview,full:due>0&&remaining===0};
}
window.salaryPaymentState=salaryPaymentState;
window.payrollDueForEmployee=payrollDueForEmployee;
window.payrollPaymentNote=salaryPaymentNote;

async function syncLegacySalaryFlag(employeeId,month){
  const st=salaryPaymentState(employeeId,month);
  const existing=(state.timesheetPayments||[]).find(x=>x.employee_id===employeeId&&x.month===month);
  const payload={paid:st.full,paid_at:st.full?new Date().toISOString():null};
  if(existing){
    const r=await sb.from('timesheet_payments').update(payload).eq('id',existing.id);
    if(r.error)throw r.error;
    Object.assign(existing,payload);
  }else if(st.full){
    const r=await sb.from('timesheet_payments').insert({employee_id:employeeId,month:month,paid:true,paid_at:payload.paid_at}).select().single();
    if(r.error)throw r.error;
    state.timesheetPayments=state.timesheetPayments||[];
    if(r.data)state.timesheetPayments.push(r.data);
  }
}
function ensureSalarySheet(){
  let o=$('salaryPaymentSheetOverlay');
  if(o)return o;
  o=document.createElement('div');
  o.className='sheet-overlay';
  o.id='salaryPaymentSheetOverlay';
  o.innerHTML=
    '<div class="sheet" style="max-width:560px">'+
      '<div class="sheet-handle"></div>'+
      '<div class="sheet-title"><span id="salaryPaymentSheetTitle">Выплата зарплаты</span><button class="sheet-close" id="salaryPaymentClose" type="button">✕</button></div>'+
      '<div id="salaryPaymentSummary" class="fee-card" style="margin-bottom:12px"></div>'+
      '<div class="field-row">'+
        '<div class="field"><label for="salaryPaymentAmount">Сумма выплаты, ₽</label><input type="number" id="salaryPaymentAmount" min="0.01" step="0.01"></div>'+
        '<div class="field"><label for="salaryPaymentDate">Дата выплаты</label><input type="date" id="salaryPaymentDate"></div>'+
      '</div>'+
      (window.ARHITTEKJournal?.payrollBalanceMarkup?.('salaryPaymentBalance')||'')+
      '<div class="field"><label for="salaryPaymentNote">Комментарий</label><textarea rows="3" id="salaryPaymentNote" placeholder="Например, часть зарплаты"></textarea></div>'+
      '<button class="btn btn-primary" id="salaryPaymentSave" type="button">Сохранить выплату</button>'+
      '<button class="btn btn-secondary" id="salaryPaymentCancelEdit" type="button" style="display:none;margin-top:8px">Отменить редактирование</button>'+
      '<div class="section-label" style="margin-top:18px"><span class="lbl-text">История выплат</span><span class="section-label-line"></span></div>'+
      '<div id="salaryPaymentHistory" class="card"></div>'+
    '</div>';
  document.body.appendChild(o);
  $('salaryPaymentClose').addEventListener('click',()=>o.classList.remove('active'));
  $('salaryPaymentDate').addEventListener('input',renderSalaryBalanceChoice);
  $('salaryPaymentBalance-choice')?.addEventListener('change',renderSalaryBalanceChoice);
  $('salaryPaymentSave').addEventListener('click',saveSalaryPayment);
  $('salaryPaymentCancelEdit').addEventListener('click',()=>{editingSalaryPaymentId=null;renderSalaryPaymentSheet();});
  $('salaryPaymentHistory').addEventListener('click',e=>{
    const edit=e.target.closest('[data-edit-salary-payment]');
    if(edit){editingSalaryPaymentId=edit.dataset.editSalaryPayment;renderSalaryPaymentSheet();return;}
    const del=e.target.closest('[data-delete-salary-payment]');
    if(del)deleteSalaryPayment(del.dataset.deleteSalaryPayment);
  });
  return o;
}
function renderSalaryBalanceChoice(){
  window.ARHITTEKJournal?.renderPayrollBalanceChoice?.('salaryPaymentBalance',$('salaryPaymentDate').value);
  const funding=$('journalSalaryField');
  if(funding)funding.hidden=$('salaryPaymentBalance-choice')?.value==='included';
}
function renderSalaryPaymentSheet(){
  if(!salarySheetEmployeeId||!salarySheetMonth)return;
  const emp=findEmployee(salarySheetEmployeeId);
  const st=salaryPaymentState(salarySheetEmployeeId,salarySheetMonth);
  const edit=editingSalaryPaymentId?st.rows.find(x=>x.id===editingSalaryPaymentId):null;
  $('salaryPaymentSheetTitle').textContent=(edit?'Редактировать выплату':'Выплата зарплаты')+' · '+(emp?.name||'');
  $('salaryPaymentSummary').innerHTML=
    '<div class="fee-row"><div class="fl">Начислено за '+escapeHtml(monthLabel(salarySheetMonth))+'</div><div class="fv">'+fmtMoney(st.due)+'</div></div>'+
    '<div class="fee-row"><div class="fl">Выплачено по журналу</div><div class="fv" style="color:var(--green)">'+fmtMoney(st.actualPaid)+'</div></div>'+
    (st.credited?'<div class="fee-row"><div class="fl">Зачтено из аванса</div><div class="fv">'+fmtMoney(st.credited)+'</div></div>':'')+
    '<div class="fee-row total"><div class="fl">Осталось выплатить</div><div class="fv" style="color:'+(st.overdue?'var(--red)':'var(--gold)')+'">'+fmtMoney(st.remaining)+'</div></div>'+
    '<div class="project-note" style="margin-top:8px">'+(st.full?'Закрыто полностью':st.overdue?'Просрочка · срок был до '+fmtDate(st.dueDate):'Срок выплаты до '+fmtDate(st.dueDate))+'</div>'+
    (st.legacyMarked?'<div class="note">По прежней отметке оплаты; отдельной денежной записи нет. Перед новой выплатой сверьте историю.</div>':'')+
    (st.overpaid>0.009?'<div class="note" style="color:var(--red)">Выплачено сверх начисления: '+fmtMoney(st.overpaid)+'</div>':'');
  const max=Math.max(0,st.remaining+num(edit?.amount));
  $('salaryPaymentAmount').value=edit?edit.amount:(st.remaining||'');
  $('salaryPaymentAmount').max=String(max);
  $('salaryPaymentDate').value=edit?.entry_date||todayISO();
  $('salaryPaymentDate').max=todayISO();
  $('salaryPaymentNote').value=edit?salaryPaymentNote(edit):'';
  window.ARHITTEKCash?.attachCountField('salaryPaymentNote');
  window.ARHITTEKJournal?.salaryField(salarySheetEmployeeId,salarySheetMonth);
  if($('salaryPaymentBalance-choice'))$('salaryPaymentBalance-choice').value='';
  renderSalaryBalanceChoice();
  $('salaryPaymentSave').textContent=edit?'Сохранить изменение':'Сохранить выплату';
  $('salaryPaymentSave').disabled=!edit&&st.remaining<=0.009;
  $('salaryPaymentCancelEdit').style.display=edit?'':'none';
  $('salaryPaymentHistory').innerHTML=st.rows.length?st.rows.map(x=>
    '<div class="list-item">'+
      '<div><div class="li-name">'+fmtMoney(x.amount)+'</div><div class="li-meta">'+fmtDate(x.entry_date)+(x.paid_in_balance_check?' · Учтено при сверке остатка':'')+(salaryPaymentNote(x)?' · '+escapeHtml(salaryPaymentNote(x)):'')+'</div></div>'+
      (window.ARHITTEKJournal?.active()?'':'<div class="li-actions"><button class="icon-btn" type="button" data-edit-salary-payment="'+escapeHtml(x.id)+'" title="Редактировать">✏️</button><button class="icon-btn danger" type="button" data-delete-salary-payment="'+escapeHtml(x.id)+'" title="Удалить выплату">🗑</button></div>')+
    '</div>'
  ).join(''):'<div class="empty-state">Выплат пока нет</div>';
}
function openSalaryPaymentSheet(employeeId,month,paymentId=null){
  if(!isOwner()){showToast('Выплаты отмечает администратор');return;}
  if(!state.salaryHistory||!state.financialDataReady){showToast('Обновите данные табеля');return;}
  if(!payrollEmployee(employeeId)||salarySaveInFlight)return;
  salarySheetEmployeeId=employeeId;salarySheetMonth=month;
  editingSalaryPaymentId=salaryPaymentRows(employeeId,month).find(row=>row.id===paymentId)?.id||null;
  const o=ensureSalarySheet();renderSalaryPaymentSheet();o.classList.add('active');
}
window.openSalaryPaymentSheet=openSalaryPaymentSheet;

async function saveSalaryPayment(){
  if(salarySaveInFlight||!session?.isAdmin||!salarySheetEmployeeId||!salarySheetMonth)return;
  const amount=num($('salaryPaymentAmount').value),date=$('salaryPaymentDate').value,note=$('salaryPaymentNote').value.trim();
  const current=salaryPaymentState(salarySheetEmployeeId,salarySheetMonth);
  const edit=editingSalaryPaymentId?current.rows.find(x=>x.id===editingSalaryPaymentId):null;
  const max=current.remaining+num(edit?.amount);
  if(amount<=0){showToast('Укажите сумму выплаты');return;}
  if(amount>max+0.009){showToast('Сумма больше остатка к выплате: '+fmtMoney(max));return;}
  if(!date){showToast('Укажите дату выплаты');return;}
  if(date>todayISO()){showToast('Фактическая выплата не может быть в будущем');return;}
  let description,paidInBalanceCheck;
  try{
    paidInBalanceCheck=window.ARHITTEKJournal?.payrollBalancePayment?.('salaryPaymentBalance',date);
    const paymentNote=paidInBalanceCheck?note:(window.ARHITTEKCash?.operationDescription?.('salaryPaymentNote',note)||note);
    description='[salary:'+salarySheetMonth+']'+(paymentNote?' '+paymentNote:'');
    if(!paidInBalanceCheck)description=window.ARHITTEKJournal?.salaryDescription(description,amount)||description;
  }catch(e){showToast(e.message);return;}
  salarySaveInFlight=true;$('salaryPaymentSave').disabled=true;
  let saved=false;
  try{
    let savedId=edit?.id||null;
    if(edit){
      const r=await sb.from('ledger_entries').update({amount:amount,entry_date:date,description:description,payee_employee_id:salarySheetEmployeeId}).eq('id',edit.id);
      if(r.error)throw r.error;
      saved=true;
      await logAudit('salary_payment',edit.id,(findEmployee(salarySheetEmployeeId)?.name||'Сотрудник')+' · '+salarySheetMonth,'update',{
        amount:{old:num(edit.amount),new:amount},
        entry_date:{old:edit.entry_date||null,new:date},
        note:{old:salaryPaymentNote(edit),new:note}
      });
    }else{
      const r=await sb.from('ledger_entries').insert({type:'salary_payment',payee_employee_id:salarySheetEmployeeId,amount:amount,entry_date:date,description:description,received_by:session.employeeId,
        ...(paidInBalanceCheck?{paid_in_balance_check:paidInBalanceCheck}:{})}).select().single();
      if(r.error)throw r.error;
      saved=true;
      savedId=r.data?.id||null;
      await logAudit('salary_payment',savedId,(findEmployee(salarySheetEmployeeId)?.name||'Сотрудник')+' · '+salarySheetMonth,'create',{
        amount:{old:null,new:amount},entry_date:{old:null,new:date},note:{old:null,new:note},
        ...(paidInBalanceCheck?{paid_in_balance_check:{old:null,new:paidInBalanceCheck}}:{})
      });
    }
    editingSalaryPaymentId=null;
    await loadAll();
    await syncLegacySalaryFlag(salarySheetEmployeeId,salarySheetMonth);
    renderTimesheet();
    renderFinancialObligations();
    try{enhanceFinanceSalaryCard();}catch(_){}
    try{enhanceCompanyBudgetObligations();}catch(_){}
    showToast(edit?'Выплата изменена':'Выплата сохранена');
  }catch(e){console.error(e);showToast(ARHITTEKCash.insufficientFundsNotice?.(e)||(e.code==='23514'?e.message:'Не удалось сохранить выплату. Проверьте журнал перед повтором.'));
  }finally{salarySaveInFlight=false;if(saved)renderSalaryPaymentSheet();else $('salaryPaymentSave').disabled=false;}
}
async function deleteSalaryPayment(id){
  if(!session?.isAdmin)return;
  if(!confirm('Удалить эту запись о выплате? Она будет перемещена в корзину.'))return;
  try{
    const before=(state.ledger||[]).find(x=>x.id===id);
    const r=await sb.from('ledger_entries').update({deleted_at:new Date().toISOString()}).eq('id',id);
    if(r.error)throw r.error;
    await logAudit('salary_payment',id,(findEmployee(before?.payee_employee_id)?.name||'Сотрудник')+' · '+(salaryPaymentMonth(before)||''),'delete',{
      amount:{old:num(before?.amount),new:null},entry_date:{old:before?.entry_date||null,new:null}
    });
    await loadAll();
    await syncLegacySalaryFlag(salarySheetEmployeeId,salarySheetMonth);
    renderTimesheet();renderSalaryPaymentSheet();renderFinancialObligations();try{enhanceFinanceSalaryCard();}catch(_){}try{enhanceCompanyBudgetObligations();}catch(_){}
    showToast('Выплата удалена');
  }catch(e){console.error(e);showToast('Не удалось удалить выплату');}
}

function obligationPeriod(row){
  const m=String(row?.description||'').match(/период\s+(\d{4}-\d{2})/i);
  return m?m[1]:String(row?.expense_date||'').slice(0,7);
}
function officeExpected(kind){
  const def=kind==='rent'?110000:2500;
  return Math.max(0,num(localStorage.getItem('forecast_'+kind)??def));
}
function officePaid(kind,month){
  const re=kind==='rent'?/аренд/i:/интернет|связь/i;
  return (state.companyExpenses||[]).filter(x=>!x.deleted_at&&re.test(String(x.category||''))&&obligationPeriod(x)===month).reduce((s,x)=>s+num(x.amount),0);
}
function officeRecordedByCashMonth(kind,month){
  const re=kind==='rent'?/аренд/i:/интернет|связь/i;
  return (state.companyExpenses||[]).filter(x=>!x.deleted_at&&re.test(String(x.category||''))&&String(x.expense_date||'').slice(0,7)===month).reduce((s,x)=>s+num(x.amount),0);
}
function adjustedMonthResult(month){
  try{
    const r=timesheetMonthRange(month),f=computeFinancePeriod(r.from,r.to);
    const extraIncome=(state.companyIncome||[]).filter(i=>isOperationalCompanyIncome(i)&&i.income_date&&String(i.income_date).slice(0,7)===month).reduce((s,i)=>s+num(i.amount),0);
    const rentGap=Math.max(0,officeExpected('rent')-officeRecordedByCashMonth('rent',month));
    const internetGap=Math.max(0,officeExpected('internet')-officeRecordedByCashMonth('internet',month));
    return {raw:f.netProfit+extraIncome,adjusted:f.netProfit+extraIncome-rentGap-internetGap,rentGap,internetGap};
  }catch(e){return null;}
}
function officeObligation(kind,month){
  const expected=officeExpected(kind),paid=Math.min(expected,officePaid(kind,month)),remaining=Math.max(0,expected-paid),dueDate=officeDueDate(month,kind),overdue=remaining>0.009&&todayISO()>dueDate;
  return {kind,expected,paid,remaining,dueDate,overdue,full:remaining<=0.009};
}
function currentObligationMonth(){return $('finance-obligation-month')?.value||todayISO().slice(0,7);}
function financeTrackingStart(){
  let v=localStorage.getItem('finance_obligations_tracking_start');
  if(!v){
    const candidates=[todayISO().slice(0,7)];
    (state.timesheetPayments||[]).forEach(x=>{if(/^\d{4}-\d{2}$/.test(x.month||''))candidates.push(x.month);});
    (state.ledger||[]).filter(x=>!x.deleted_at&&x.type==='salary_payment').forEach(x=>{const m=salaryPaymentMonth(x);if(m)candidates.push(m);});
    (state.companyExpenses||[]).filter(x=>!x.deleted_at&&/аренд|интернет|связь/i.test(String(x.category||''))).forEach(x=>{
      const m=obligationPeriod(x);if(/^\d{4}-\d{2}$/.test(m||''))candidates.push(m);
    });
    v=candidates.sort()[0];
    localStorage.setItem('finance_obligations_tracking_start',v);
  }
  return v;
}
function monthSequence(from,to){
  if(!/^\d{4}-\d{2}$/.test(from||'')||!/^\d{4}-\d{2}$/.test(to||'')||from>to)return [];
  const out=[],a=from.split('-').map(Number),b=to.split('-').map(Number);
  let y=a[0],m=a[1],guard=0;
  while((y<b[0]||(y===b[0]&&m<=b[1]))&&guard<36){
    out.push(String(y)+'-'+String(m).padStart(2,'0'));
    m++;if(m>12){m=1;y++;}guard++;
  }
  return out;
}
function allOverdueObligations(){
  const current=todayISO().slice(0,7),start=financeTrackingStart();
  let salary=0,rent=0,internet=0;
  monthSequence(start,current).forEach(month=>{
    const s=salaryAggregate(month),r=officeObligation('rent',month),i=officeObligation('internet',month);
    salary+=s.overdue;
    if(r.overdue)rent+=r.remaining;
    if(i.overdue)internet+=i.remaining;
  });
  return {salary,rent,internet,total:salary+rent+internet,start};
}
function openOfficePayment(kind,month){
  const st=officeObligation(kind,month);
  if(st.remaining<=0){showToast('Обязательство уже оплачено');return;}
  const category=kind==='rent'?'Аренда':'Связь и интернет';
  openCompanyExpenseSheet(null,category);
  setTimeout(()=>{
    if($('cex-amount'))$('cex-amount').value=st.remaining;
    if($('cex-date'))$('cex-date').value=todayISO();
    if($('cex-desc'))$('cex-desc').value=(kind==='rent'?'Оплата аренды':'Оплата интернета / связи')+' · период '+month;
  },0);
}
window.openOfficePayment=openOfficePayment;

function salaryAggregate(month){
  let due=0,paid=0,remaining=0,overdue=0;
  payrollEmployees().filter(e=>e.active!==false&&!e.deleted_at||payrollDueForEmployee(e.id,month)>0).forEach(e=>{
    const st=salaryPaymentState(e.id,month);
    due+=st.due;paid+=st.paid;remaining+=st.remaining;if(st.overdue)overdue+=st.remaining;
  });
  return {due,paid,remaining,overdue};
}
function ensureObligationsBlock(){
  const view=$('view-finance');if(!view)return null;
  let wrap=$('financeObligationsWrap');if(wrap)return wrap;
  wrap=document.createElement('section');wrap.id='financeObligationsWrap';wrap.style.marginBottom='18px';
  const forecast=$('forecastMain')?.closest('.forecast-wrap');
  if(forecast)forecast.after(wrap);else view.querySelector('.workspace-head')?.after(wrap);
  return wrap;
}
function statusBadge(st){
  if(st.full)return '<span style="color:var(--green);font-weight:700">ОПЛАЧЕНО</span>';
  if(st.overdue)return '<span style="color:var(--red);font-weight:700">ПРОСРОЧЕНО</span>';
  if(st.paid>0)return '<span style="color:var(--gold);font-weight:700">ЧАСТИЧНО</span>';
  return '<span style="color:var(--text-dim);font-weight:700">К ОПЛАТЕ</span>';
}
function renderFinancialObligations(){
  if(!state.salaryHistory){$('financeObligationsWrap')?.replaceChildren();return;}
  const wrap=ensureObligationsBlock();if(!wrap)return;
  const month=currentObligationMonth(),salary=salaryAggregate(month),rent=officeObligation('rent',month),internet=officeObligation('internet',month);
  const totalDue=salary.due+rent.expected+internet.expected,totalPaid=salary.paid+rent.paid+internet.paid,totalRemaining=salary.remaining+rent.remaining+internet.remaining,totalOverdue=salary.overdue+(rent.overdue?rent.remaining:0)+(internet.overdue?internet.remaining:0);
  const backlog=allOverdueObligations();
  const adjusted=adjustedMonthResult(month);
  wrap.innerHTML=
    '<div class="section-label"><span class="lbl-text">Обязательства и оплаты</span><span class="section-label-line"></span></div>'+
    '<div class="card">'+
      '<div class="field" style="margin-bottom:12px"><label>Месяц</label><input type="month" id="finance-obligation-month" value="'+month+'"></div>'+
      '<div class="finance-kpi-grid">'+
        '<div class="finance-kpi"><span>Начислено / план</span><strong>'+fmtMoney(totalDue)+'</strong></div>'+
        '<div class="finance-kpi"><span>Фактически оплачено</span><strong style="color:var(--green)">'+fmtMoney(totalPaid)+'</strong></div>'+
        '<div class="finance-kpi finance-kpi-main"><span>Осталось оплатить</span><strong style="color:'+(backlog.total?'var(--red)':'var(--gold)')+'">'+fmtMoney(totalRemaining)+'</strong><small>'+(backlog.total?'общая просрочка '+fmtMoney(backlog.total):'просрочек нет')+'</small></div>'+
      '</div>'+
      (backlog.total?'<div class="note" style="margin:10px 0;border:1px solid rgba(224,82,82,.35);background:rgba(224,82,82,.08);color:var(--red)"><b>Просроченные обязательства: '+fmtMoney(backlog.total)+'</b><br>Зарплата '+fmtMoney(backlog.salary)+' · аренда '+fmtMoney(backlog.rent)+' · интернет '+fmtMoney(backlog.internet)+' · учёт с '+escapeHtml(backlog.start)+'</div>':'')+
      '<div class="list-item"><div><div class="li-name">Зарплата сотрудникам</div><div class="li-meta">Начислено '+fmtMoney(salary.due)+' · выплачено '+fmtMoney(salary.paid)+' · осталось '+fmtMoney(salary.remaining)+'</div></div><div class="li-actions">'+(salary.overdue?'<span style="color:var(--red);font-size:11px;font-weight:700">ПРОСРОЧЕНО</span>':'')+'<button class="btn btn-secondary" type="button" id="financeOpenTimesheet" style="width:auto;padding:7px 10px">Табель</button></div></div>'+
      '<div class="list-item"><div><div class="li-name">Аренда офиса · '+fmtMoney(rent.expected)+'</div><div class="li-meta">Оплачено '+fmtMoney(rent.paid)+' · осталось '+fmtMoney(rent.remaining)+' · срок до '+fmtDate(rent.dueDate)+'</div></div><div class="li-actions">'+statusBadge(rent)+(rent.remaining>0?'<button class="btn btn-secondary" type="button" data-pay-office="rent" style="width:auto;padding:7px 10px">Оплатить</button>':'')+'</div></div>'+
      '<div class="list-item"><div><div class="li-name">Интернет / связь · '+fmtMoney(internet.expected)+'</div><div class="li-meta">Оплачено '+fmtMoney(internet.paid)+' · осталось '+fmtMoney(internet.remaining)+' · срок до '+fmtDate(internet.dueDate)+'</div></div><div class="li-actions">'+statusBadge(internet)+(internet.remaining>0?'<button class="btn btn-secondary" type="button" data-pay-office="internet" style="width:auto;padding:7px 10px">Оплатить</button>':'')+'</div></div>'+
      (adjusted?'<div class="fee-row total" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line-strong)"><div class="fl">Результат месяца после обязательных расходов</div><div class="fv" style="color:'+(adjusted.adjusted>=0?'var(--green)':'var(--red)')+'">'+fmtMoney(adjusted.adjusted)+'</div></div><div class="project-note">Если аренда или интернет ещё не внесены в расходы, здесь они всё равно зарезервированы в расчёте.</div>':'')+
      '<details style="margin-top:10px"><summary style="cursor:pointer;font-size:12px;color:var(--text-dim)">Настроить суммы и сроки</summary>'+
        '<div class="field-row" style="margin-top:10px"><div class="field"><label>Аренда в месяц, ₽</label><input type="number" id="financeRentExpected" value="'+rent.expected+'"></div><div class="field"><label>Аренда до числа</label><input type="number" min="1" max="28" id="financeRentDueDay" value="'+officeDueDay('rent')+'"></div></div>'+
        '<div class="field-row"><div class="field"><label>Интернет в месяц, ₽</label><input type="number" id="financeInternetExpected" value="'+internet.expected+'"></div><div class="field"><label>Интернет до числа</label><input type="number" min="1" max="28" id="financeInternetDueDay" value="'+officeDueDay('internet')+'"></div></div>'+
        '<div class="field"><label>Зарплата за месяц — выплатить до числа следующего месяца</label><input type="number" min="1" max="28" id="financeSalaryDueDay" value="'+salaryDueDay()+'"></div>'+
        '<div class="field"><label>С какого месяца учитывать просрочки</label><input type="month" id="financeTrackingStart" value="'+financeTrackingStart()+'"></div>'+
      '</details>'+
    '</div>';
  $('finance-obligation-month')?.addEventListener('change',()=>{renderFinancialObligations();try{enhanceFinanceSalaryCard();}catch(_){}try{enhanceCompanyBudgetObligations();}catch(_){}});
  wrap.querySelectorAll('[data-pay-office]').forEach(b=>b.addEventListener('click',()=>openOfficePayment(b.dataset.payOffice,month)));
  $('financeOpenTimesheet')?.addEventListener('click',()=>{
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
    $('view-timesheet').classList.add('active');$('ts-month').value=month;renderTimesheet();window.scrollTo(0,0);
  });
  [['financeRentExpected','forecast_rent'],['financeInternetExpected','forecast_internet'],['financeRentDueDay','finance_rent_due_day'],['financeInternetDueDay','finance_internet_due_day'],['financeSalaryDueDay','finance_salary_due_day']].forEach(pair=>{
    $(pair[0])?.addEventListener('change',e=>{localStorage.setItem(pair[1],String(Math.max(0,num(e.target.value))));renderFinancialObligations();try{renderFinancialForecast?.();}catch(_){}try{enhanceCompanyBudgetObligations();}catch(_){}});  });
  $('financeTrackingStart')?.addEventListener('change',e=>{if(e.target.value)localStorage.setItem('finance_obligations_tracking_start',e.target.value);renderFinancialObligations();try{enhanceCompanyBudgetObligations();}catch(_){}});
  const nav=document.querySelector('.nav-btn[data-view="view-finance"]');
  if(nav){
    let badge=nav.querySelector('.finance-overdue-badge');
    if(backlog.total>0){
      if(!badge){badge=document.createElement('span');badge.className='finance-overdue-badge';badge.style.cssText='position:absolute;top:3px;right:8px;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:var(--red);color:white;font-size:9px;font-weight:700;display:flex;align-items:center;justify-content:center';nav.style.position='relative';nav.appendChild(badge);}
      badge.textContent='!';
      nav.title='Есть просроченные обязательства на '+fmtMoney(backlog.total);
    }else if(badge)badge.remove();
  }
}
window.renderFinancialObligations=renderFinancialObligations;

function enhanceCompanyBudgetObligations(){
  const el=$('companyBudgetBlock');if(!el)return;
  const month=currentObligationMonth();
  const salary=salaryAggregate(month),rent=officeObligation('rent',month),internet=officeObligation('internet',month);
  const committed=salary.remaining+rent.remaining+internet.remaining;
  let reserve=0;
  try{reserve=getCompanyReserveBalance();}catch(e){}
  const free=reserve-committed;
  const old=el.querySelector('.reserve-obligations-extra');if(old)old.remove();
  const extra=document.createElement('div');extra.className='reserve-obligations-extra';
  extra.innerHTML=
    '<div class="fee-row" style="border-top:1px solid var(--line-strong);margin-top:8px;padding-top:8px"><div class="fl">Плановые оплаты, ещё не отмеченные · '+escapeHtml(monthLabel(month))+'</div><div class="fv" style="color:'+(committed?'var(--gold)':'var(--green)')+'">−'+fmtMoney(committed)+'</div></div>'+
    '<div class="fee-row total"><div class="fl">'+(free>=0?'Останется после плановых оплат':'Не хватает для плановых оплат')+'</div><div class="fv" style="color:'+(free>=0?'var(--green)':'var(--red)')+'">'+fmtMoney(Math.abs(free))+'</div></div>'+
    '<div class="note" style="margin-top:8px">Это прогноз по указанному резерву: зарплата, аренда и интернет за выбранный месяц. Неотмеченная оплата не означает подтверждённый долг. Внесите уже сделанные выплаты, чтобы остатки обновились.</div>';
  el.appendChild(extra);
}

const oldRenderCompanyBudgetOb=typeof renderCompanyBudget==='function'?renderCompanyBudget:null;
if(oldRenderCompanyBudgetOb){
  renderCompanyBudget=function(){const r=oldRenderCompanyBudgetOb.apply(this,arguments);try{enhanceCompanyBudgetObligations();}catch(e){console.warn('[Reserve obligations]',e);}return r;};
}

function enhanceFinanceSalaryCard(){
  const el=$('finSalariesCard');if(!el)return;
  const month=currentObligationMonth();
  const range=monthRange(month),rows=payrollEmployees().filter(e=>salaryForRange(e,range.from,range.to)>0);
  if(!rows.length){el.innerHTML='<div class="empty-state">Нет начисленных окладов за выбранный месяц</div>';return;}
  let totalDue=0,totalPaid=0,totalRemaining=0,totalOverdue=0;
  const body=rows.map(e=>{
    const st=salaryPaymentState(e.id,month);
    totalDue+=st.due;totalPaid+=st.paid;totalRemaining+=st.remaining;if(st.overdue)totalOverdue+=st.remaining;
    return '<div class="list-item">'+
      '<div><div class="li-name">'+escapeHtml(e.name)+(e.role?' <span style="color:var(--text-dim);font-weight:400">· '+escapeHtml(e.role)+'</span>':'')+'</div>'+
      '<div class="li-meta">'+monthLabel(month)+' · начислено '+fmtMoney(st.due)+' · выплачено '+fmtMoney(st.paid)+' · осталось '+fmtMoney(st.remaining)+(st.overdue?' · <b style="color:var(--red)">ПРОСРОЧЕНО</b>':'')+'</div></div>'+
      '<div class="li-actions"><div class="proj-sum" style="color:'+(st.remaining?(st.overdue?'var(--red)':'var(--gold)'):'var(--green)')+'">'+(st.remaining?fmtMoney(st.remaining):'Оплачено')+'</div>'+
      (session?.isAdmin?'<button class="btn btn-secondary" type="button" data-fin-salary-pay="'+escapeHtml(e.id)+'" style="width:auto;padding:7px 10px">'+(st.remaining?'Выплатить':'История')+'</button>':'')+'</div>'+
    '</div>';
  }).join('');
  el.innerHTML='<div class="project-note" style="padding:10px 0">Фиксированный оклад — это начисление. Реальная выплата учитывается отдельно и может быть частичной.</div>'+payrollHistoryNotice(range.from,range.to)+body+
    '<div class="list-item" style="border-top:1px solid var(--line-strong)"><div class="li-name" style="font-weight:700">Итого · '+escapeHtml(monthLabel(month))+'</div><div class="proj-sum" style="font-weight:700">'+fmtMoney(totalDue)+'</div></div>'+
    '<div class="list-item"><div class="li-name">Фактически выплачено</div><div class="proj-sum" style="color:var(--green)">'+fmtMoney(totalPaid)+'</div></div>'+
    '<div class="list-item"><div class="li-name">Осталось'+(totalOverdue?' · просрочено '+fmtMoney(totalOverdue):'')+'</div><div class="proj-sum" style="color:'+(totalOverdue?'var(--red)':'var(--gold)')+'">'+fmtMoney(totalRemaining)+'</div></div>';
  el.querySelectorAll('[data-fin-salary-pay]').forEach(b=>b.addEventListener('click',()=>openSalaryPaymentSheet(b.dataset.finSalaryPay,month)));
}

const oldRenderFinanceSalariesPayroll=typeof renderFinanceSalaries==='function'?renderFinanceSalaries:null;
if(oldRenderFinanceSalariesPayroll){
  renderFinanceSalaries=function(){const r=oldRenderFinanceSalariesPayroll.apply(this,arguments);try{enhanceFinanceSalaryCard();}catch(e){console.warn('[Finance salaries]',e);}return r;};
}

const oldRenderAnalyticsPayroll=typeof renderAnalytics==='function'?renderAnalytics:null;
if(oldRenderAnalyticsPayroll){
  renderAnalytics=function(){const r=oldRenderAnalyticsPayroll.apply(this,arguments);setTimeout(renderFinancialObligations,0);return r;};
}
const oldRenderAllPayroll=typeof renderAll==='function'?renderAll:null;
if(oldRenderAllPayroll){
  renderAll=function(){const r=oldRenderAllPayroll.apply(this,arguments);setTimeout(()=>{try{renderFinancialObligations();}catch(e){}try{if($('view-finance')?.classList.contains('active'))enhanceFinanceSalaryCard();}catch(e){}},0);return r;};
}
setTimeout(()=>{try{renderFinancialObligations();}catch(e){console.warn('[Obligations]',e);}},900);
})();
