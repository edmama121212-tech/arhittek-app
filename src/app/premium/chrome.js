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

