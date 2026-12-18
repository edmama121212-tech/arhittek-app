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
