'use strict';
// Actual route persistence, schedule host and planner. All test data/auth is fictional.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const engine=process.env.SITE_ENGINE||'chromium',root=path.resolve(process.env.TEST_APP_ROOT||path.join(__dirname,'..'));
const source=p=>fs.readFileSync(path.join(root,p),'utf8');
const routeJS=source('src/app/premium/navigation-persistence.js');
const hostJS=source('src/features/construction/schedule-host.js');
const schedule=source('construction-schedule.html');
const fixture=`<!doctype html><meta charset="utf-8"><style>.view:not(.active){display:none}</style>
<div id="loginOverlay" style="display:none"></div>
<button class="nav-btn active" data-view="view-construction" onclick="showList()">Стройка</button>
<section class="view active" id="view-construction"><button onclick="openObjectView('A')">Дом A</button><button onclick="openObjectView('B')">Дом B</button></section>
<section class="view" id="view-object"><h2 id="objTitle"></h2><button id="objScheduleBtn">График работ</button><div id="objTabs"></div></section>
<script>
const session={employeeId:sessionStorage.getItem('testEmployee')||'owner',token:'fake',isAdmin:true,createdAt:Date.now()};
window.session=session;
let verified=false;
const state={financialDataReady:false,projects:[{id:'A',name:'Дом A',status_id:'active'},{id:'B',name:'Дом B',status_id:'active'}]};
let currentObjectId=null,activeObjTab='materials';
const canAccessView=()=>verified,hasVerifiedAccess=()=>verified,canSeeConstruction=()=>verified;
const denied=sessionStorage.getItem('testDenied');
const canAccessConstructionProject=id=>verified&&state.projects.some(p=>p.id===id)&&denied!==id;
const getConstrProjects=()=>state.projects,findStatus=()=>({name:'В работе'}),financeToday=()=>'2026-12-28';
const renderObjTabs=()=>{},renderObjTabContent=()=>{},showToast=()=>{};
window.ARHITTEKConstructionWorkflow={names:['Черновые работы','Инженерные сети']};
function showList(){document.querySelectorAll('.view').forEach(e=>e.classList.toggle('active',e.id==='view-construction'));currentObjectId=null}
function openObjectView(id){if(!canAccessConstructionProject(id))return;currentObjectId=id;document.querySelectorAll('.view').forEach(e=>e.classList.toggle('active',e.id==='view-object'));document.querySelector('#objTitle').textContent=state.projects.find(p=>p.id===id).name}
const day=Date.UTC(2026,11,28)/86400000;
const task=(id,crew)=>({id,title:'Работа '+id,phase:'Черновые работы',crew,zone:'Дом',time:'09:00',pct:0,start:day,end:day+2,note:'',prev:null});
window.__calls={verify:0,writes:0};
const sb={rpc:async name=>{if(name==='get_employee_access'){__calls.verify++;return {data:{employee_id:session.employeeId,is_owner:true,access_policy:'owner-only-v1'}}}__calls.writes++;throw Error('Unexpected write')},
from:()=>({select:()=>({in:async(_,ids)=>({data:ids.map(project_id=>({project_id,revision:1,tasks:[task(1,'Бригада 1'),task(2,'Бригада 2')]}))})})})};
</script><script src="/route.js"></script><script src="/host.js"></script>
<script>setTimeout(()=>{verified=true;state.financialDataReady=true;window.dispatchEvent(new Event('arhittek-data-ready'))},30)</script>`;
async function test(browser,width,height){
 const page=await browser.newPage({viewport:{width,height},serviceWorkers:'block'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url()),p=u.pathname;
  if(u.origin!=='https://app.test')return r.abort();
  if(p==='/route.js'||p==='/host.js')return r.fulfill({contentType:'text/javascript',body:p==='/route.js'?routeJS:hostJS});
  return r.fulfill({contentType:'text/html; charset=utf-8',body:p==='/construction-schedule.html'?schedule:fixture});
 });
 const boot=async()=>{await page.waitForFunction(()=>state.financialDataReady&&hasVerifiedAccess());};
 const reload=async()=>{await page.reload();await boot()};
 const frame=page.frameLocator('#constructionScheduleFrame');
 const ready=async()=>{try{await frame.locator('#workspace .toolbar').waitFor({timeout:8000})}catch(e){console.error('Route restore failed',await page.evaluate(()=>({saved:sessionStorage.getItem('arhittek_ui_route_v1'),view:document.querySelector('.view.active')?.id,object:currentObjectId,dialog:!!document.querySelector('#constructionScheduleDialog'),route:window.ARHITTEKSchedule?.routeState(),verified,errors:__calls})),errors);throw e}};
 const route=()=>frame.locator('body').evaluate(()=>window.scheduleRouteState());
 await page.goto('https://app.test/');await boot();
 await page.getByRole('button',{name:'Дом A'}).click();await page.locator('#objScheduleBtn').click();await ready();
 await frame.locator('[data-view=phases]').click();await frame.locator('#span').selectOption('28');await frame.locator('#crew').selectOption('Бригада 2');
 await frame.locator('[data-action=next]').click();
 await frame.locator('[data-toggle]').first().click();
 await frame.locator('.scroll').evaluate(el=>el.scrollLeft=Math.min(el.scrollWidth-el.clientWidth,80));
 const saved=await route();
 assert.equal(saved.mode,'phases');assert.equal(saved.span,28);assert.equal(saved.crew,'Бригада 2');
 await reload();await ready();
 assert.equal(await page.evaluate(()=>currentObjectId),'A');assert.equal(await frame.locator('#projectName').textContent(),'Дом A');
 const after=await route();
 for(const k of ['mode','span','first','selected','crew','manualSpan'])assert.equal(after[k],saved[k],k);
 assert.deepEqual(after.folded,saved.folded);
 assert.ok(Math.abs(after.scrollLeft-saved.scrollLeft)<2,'Horizontal scroll restored');
 assert.ok(await page.evaluate(()=>__calls.verify>0&&__calls.writes===0),'Access verified, no mutation');
 await frame.locator('[data-view=calendar]').click();const calendar=await route();
 await reload();await ready();
 assert.equal((await route()).mode,'calendar');assert.equal((await route()).selected,calendar.selected);
 // Normal close must overwrite the saved modal route, without reopening it on refresh.
 await frame.locator('[data-action=exit]').click();
 await page.locator('#constructionScheduleFrame').waitFor({state:'detached'});
 await reload();await page.locator('#view-object.active').waitFor();assert.equal(await page.evaluate(()=>currentObjectId),'A');
 assert.equal(await page.locator('#constructionScheduleDialog').count(),0);
 // A different accessible object remembers its own route, not the previous object's period.
 await page.evaluate(()=>{showList();openObjectView('B')});await page.locator('#objScheduleBtn').click();await ready();
 assert.equal((await route()).mode,'gantt');await reload();await ready();assert.equal(await frame.locator('#projectName').textContent(),'Дом B');
 // Permission revoked on the next boot. Never reopen the inaccessible object.
 await page.evaluate(()=>sessionStorage.setItem('testDenied','B'));await reload();
 assert.equal(await page.locator('#constructionScheduleDialog').count(),0);
 assert.equal(await page.evaluate(()=>currentObjectId),null);
 // Different employee cannot inherit the prior employee's route.
 await page.getByRole('button',{name:'Дом A'}).click();await page.locator('#objScheduleBtn').click();await ready();
 await page.evaluate(()=>sessionStorage.setItem('testEmployee','other'));await reload();
 assert.equal(await page.locator('#constructionScheduleDialog').count(),0);
 assert.equal(await page.evaluate(()=>currentObjectId),null);
 assert.deepEqual(errors,[]);await page.close();
 console.log('Refresh route OK',engine,width,height);
}
(async()=>{const browser=await require('playwright')[engine].launch({headless:true});
 try{await test(browser,1280,800);await test(browser,390,844)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
