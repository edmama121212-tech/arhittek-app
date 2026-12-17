'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const engine = process.env.SITE_ENGINE || 'chromium';
const rounds = Number(process.env.ROUNDS || 10);
const sizes = [[390,844],[1280,800],[320,568],[430,932],[844,390],[375,667],[360,800],[768,1024],[1024,768],[1440,900]];
const shots = process.env.SCHEDULE_SCREENSHOTS;
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
async function main(){
 assert.ok(['chromium','webkit'].includes(engine) && Number.isSafeInteger(rounds) && rounds>0);
 const browser=await require('playwright')[engine].launch({headless:true});
 const errors=[];
 let total=0;
 try {
  for(const [width,height] of sizes){
   const touch=width<760 || height<500;
   const page=await browser.newPage({viewport:{width,height},locale:'ru-RU',hasTouch:touch,isMobile:touch,serviceWorkers:'block'});
   page.on('pageerror',e=>errors.push(e.message));
   page.setDefaultTimeout(5000);
   await page.route('**/*',r=>r.abort());
   await page.setContent(fs.readFileSync(path.join(root,'construction-schedule.html'),'utf8'));
   await page.evaluate(async ()=>{
    const day=Date.UTC(2026,11,21)/86400000;
    const phases=['Черновые работы','Инженерные сети'];
    const tasks=['Штукатурка','Отопление и сантехника, черновой этап','Черновая электрика'].map((title,i)=>({
     id:i+1,phase:phases[i===2?1:0],title,crew:['Отделочники','Сантехники','Электрики'][i],zone:'Квартира',time:'09:00',pct:0,
     start:day+[1,4,0][i],end:day+[7,8,0][i],note:'',prev:null
    }));
    await window.mountSchedule({
     today:()=>'2026-12-17',projectId:'A',projects:[{id:'A',name:'Квартира · ремонт',phases,completed:false}],
     load:async()=>[{project_id:'A',revision:1,tasks}],save:async()=>{throw Error('Unexpected save')}
    });
   });
   const shot=async label=>{if(shots&&[320,390,430,844,1280].includes(width))await page.screenshot({path:path.join(shots,engine+width+label+'.png')})};
   for(let j=0;j<rounds;j++){
    const check=async (view)=>{
     const issues=await page.evaluate(view=>{
      const q=s=>document.querySelector(s),box=s=>q(s).getBoundingClientRect();
      const issues=[];
      const wide=s=>q(s)?.scrollWidth>q(s)?.clientWidth+2;
      for(const s of ['html','body','.head','.tabs','.toolbar','.period','.switcher','.filters','#summary','#form','#form .panelbody','.shiftDays'])
       if(wide(s))issues.push(s+' overflow '+q(s).scrollWidth+'/'+q(s).clientWidth);
      if(view==='form'){
       for(const s of ['#save','#form [data-action=close]']){
        const r=box(s);if(!r.width||r.y<0||r.right>innerWidth+1||r.bottom>innerHeight+1)issues.push(s+' position');
       }
       if(document.querySelectorAll('[data-shift]').length!==4)issues.push('missing shift');
       return issues;
      }
      for(const s of ['prev','next']){
       const r=box('[data-action='+s+']');
       if(r.width<44||r.height<44||r.x<0||r.right>innerWidth+1)issues.push(s+' position');
      }
      if(q('[data-view][aria-pressed=true]')?.dataset.view!==view)issues.push('wrong tab');
      if(view==='gantt'){
       if([...document.querySelectorAll('.label strong')].map(e=>e.textContent).join('|')!=='Черновая электрика|Штукатурка|Отопление и сантехника, черновой этап')issues.push('order');
       if(innerWidth<=760&&wide('.scroll'))issues.push('week cropped '+q('.scroll').scrollWidth+'/'+q('.scroll').clientWidth);
      }
      if(view==='phases'&&document.querySelectorAll('.group').length!==2)issues.push('phase groups');
      if(view==='calendar'&&!q('.entry'))issues.push('no agenda');
      return issues;
     },view);
     assert.deepEqual(issues,[],engine+' '+width+' '+view+' round '+(j+1)+' '+issues);
     assert.deepEqual(errors,[]);
     total++;
     if(!j)await shot(view);
    };
    await page.evaluate(()=>{
     document.querySelector('[data-view=gantt]').click();
     const input=document.querySelector('#summary input');
     input.value='2026-12-24';input.dispatchEvent(new Event('change'));
    });
    await check('gantt');
    for(const view of ['phases','calendar']){
     await page.evaluate(v=>document.querySelector('[data-view='+v+']').click(),view);
     await check(view);
    }
    await page.evaluate(()=>document.querySelector('.entry').click());
    await check('form');
    await page.evaluate(()=>document.querySelector('#form [data-action=close]').click());
   }
   await page.context().close();
  }
  console.log(JSON.stringify({engine,rounds,widths:sizes.length,views:4,total}));
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
