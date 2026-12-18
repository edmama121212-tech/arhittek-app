'use strict';
// Exercise the real pixel preview and committed day window, not simply clicks
// on the previous/next buttons. No writes may occur when panning the calendar.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const engine=process.env.SITE_ENGINE||'chromium',rounds=Number(process.env.ROUNDS||10);
const root=path.resolve(process.env.TEST_APP_ROOT||path.join(__dirname,'..'));
const html=fs.readFileSync(path.join(root,'construction-schedule.html'),'utf8');
const day=86400000,monday=Date.UTC(2026,11,28)/day,iso=d=>new Date(d*day).toISOString().slice(0,10);
const task=(id,start,end,phase)=>({id,title:'Работа '+id,phase,crew:'Бригада '+id,zone:'Дом',time:'09:00',pct:0,start:monday+start,end:monday+end,note:'',prev:null});
const tasks=[task(1,2,4,'Черновые работы'),task(2,15,17,'Инженерные сети')];
const sizes=[[320,568,7],[390,844,7],[430,932,14],[844,390,14],[1280,800,14],[1440,900,28]];
async function run(page,width,height,span,touch=false){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.abort());await page.setContent(html);
 await page.evaluate(async ({tasks,day,span})=>{
  window.__pan={saves:0,tasks};
  await window.mountSchedule({
   today:()=>day,projectId:'A',projects:[{id:'A',name:'Дом',phases:['Черновые работы','Инженерные сети'],completed:false}],
   load:async()=>[{project_id:'A',revision:1,tasks:structuredClone(tasks)}],
   save:async()=>{window.__pan.saves++;throw Error('Unexpected save')}
  });
  const s=document.querySelector('#span');s.value=String(span);s.dispatchEvent(new Event('change',{bubbles:true}));
 },{tasks,day:iso(monday),span});
 const state=()=>page.evaluate(()=>{
  const pane=document.querySelector('.scroll'),label=pane.querySelector('.headlabel'),days=pane.querySelector('.days'),pr=pane.getBoundingClientRect(),lr=label.getBoundingClientRect(),dr=days.getBoundingClientRect();
  const first=Number(pane.dataset.period.split('/')[0]);
  const step=pane.querySelector('.weekday').getBoundingClientRect().width;
  return {first,step,scroll:pane.scrollLeft,labelX:lr.left,labelRight:lr.right,
    right:pr.right,x:Math.min(pr.right-8,lr.right+(pr.right-lr.right)*.55),y:dr.top+dr.height/2,
    title:document.querySelector('.switcher h2').textContent};
 });
 const verify=async(expected)=>{
  assert.equal((await state()).first,expected);
  const a=await page.evaluate(()=>({saves:window.__pan.saves,tasks:window.__pan.tasks,
   modal:document.querySelector('#modal').open,
   residue:!!document.querySelector('.timeline-panning,.dragtip,.dragging,#question[open]'),
   fits:document.documentElement.scrollWidth<=innerWidth+2}));
  assert.deepEqual(a,{saves:0,tasks,modal:false,residue:false,fits:true});
  assert.deepEqual(errors,[]);
 };
 const cdp=touch?await page.context().newCDPSession(page):null;
 const event=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x===undefined?[]:[{x,y,id:1}]});
 const down=async(x,y)=>touch?event('touchStart',x,y):(await page.mouse.move(x,y),await page.mouse.down());
 const move=async(x,y)=>touch?event('touchMove',x,y):page.mouse.move(x,y,{steps:2});
 const up=async()=>touch?event('touchEnd'):page.mouse.up();
 const gesture=async(direction,kind='header',cancel=false)=>{
  const s=await state();
  const x=s.x,y=kind==='track'?await page.locator('.track').first().evaluate(e=>e.getBoundingClientRect().top+4):s.y;
  // The chosen date must remain in the DOM while the buffered timeline moves.
  const date=s.first+Math.min(span-1,Math.floor((x-s.labelRight+s.scroll)/s.step));
  const get=()=>page.locator('.weekday[data-date="'+date+'"]').evaluate(e=>({
   x:e.getBoundingClientRect().left,label:document.querySelector('.headlabel').getBoundingClientRect().left
  }));
  const before=await get();
  const px=direction*s.step*1.35;
  await down(x,y);
  await move(x+px*.6,y);
  await move(x+px,y);
  await page.locator('.timeline-panning').waitFor();
  await page.waitForFunction(({date,x,px})=>Math.abs(document.querySelector('.weekday[data-date="'+date+'"]').getBoundingClientRect().left-x-px)<2.5,{date,x:before.x,px},{timeout:2000}).catch(()=>{});
  const after=await get();
  assert.ok(Math.abs((after.x-before.x)-px)<2.5,JSON.stringify({width,span,px,before,after}));
  assert.ok(Math.abs(after.label-before.label)<1,'Sticky labels must stay in place');
  if(cancel){
   if(touch)await event('touchCancel');else{await page.keyboard.press('Escape');await up()}
  }else await up();
  await verify(s.first+(cancel?0:-direction));
 };
 await verify(monday);
 await gesture(-1);
 await gesture(1,'header');
 await gesture(-1,'track',true);
 // Ordinary date click still opens the calendar; return to the timeline.
 const select=await state();
 await page.locator('.weekday[data-date="'+(monday+1)+'"]').click();
 assert.equal(await page.locator('[data-view=calendar]').getAttribute('aria-pressed'),'true');
 await page.locator('[data-view=gantt]').click();
 await verify(monday);
 // Grouped view also pans, with exactly the same geometry.
 await page.locator('[data-view=phases]').click();await gesture(-1);await gesture(1);
 await page.locator('[data-view=gantt]').click();
 // Empty periods still expose the date strip and can be dragged.
 await page.locator('#summary input[type=date]').evaluate(e=>{e.value='2027-04-05';e.dispatchEvent(new Event('change',{bubbles:true}))});
 await verify(Date.UTC(2027,3,5)/day);
 assert.equal(await page.locator('.taskline').count(),0);
 await gesture(-1);await gesture(1);
 if(!touch){
  const s=await state();await page.mouse.move(s.x,s.y);
  await page.mouse.wheel(s.step*2,0);
  await page.waitForFunction(d=>document.querySelector('.scroll')?.dataset.period.startsWith(d+'/')&&!document.querySelector('.timeline-panning'),s.first+2);
  await verify(s.first+2);
 }
}
(async()=>{
 const browser=await require('playwright')[engine].launch({headless:true});
 let mouse=0,touch=0;
 try {
  for(let round=0;round<rounds;round++){
   for(const [w,h,s] of sizes){
    const p=await browser.newPage({viewport:{width:w,height:h},serviceWorkers:'block'});try{await run(p,w,h,s);mouse++}finally{await p.context().close()}
   }
   if(engine==='chromium'){
    const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
    try{await run(p,390,844,7,true);touch++}finally{await p.context().close()}
   }
  }
  console.log(JSON.stringify({engine,rounds,mouse,touch,scenario:'pixel preview, fixed labels, day shift, cancel, empty window, date click, groups, wheel, no writes'}));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
