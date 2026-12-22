const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),engine=process.env.TEST_BROWSER||'chromium';
(async()=>{
 const browser=await require('playwright')[engine].launch({headless:true,proxy:{server:'http://127.0.0.1:1'}});
 try {
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
    timezoneId:'Europe/Moscow',serviceWorkers:'block',offline:engine==='chromium'});
  await ctx.addInitScript(()=>{navigator.sendBeacon=()=>false;});
  await ctx.addInitScript({path:path.join(__dirname,'mock.js')});
  await ctx.route('**/*',r=>{
    const url=new URL(r.request().url()),f=path.join(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
    if(url.hostname==='app.test'&&f.endsWith('index.html'))return r.fulfill({contentType:'text/html',
      body:fs.readFileSync(f,'utf8').replace(/<link\b[^>]*(?:preconnect|dns-prefetch|fonts\.googleapis\.com)[^>]*>/gi,'')});
    if(url.hostname==='app.test'&&fs.existsSync(f))return r.fulfill({path:f});
    return r.fulfill({body:'',contentType:'text/javascript'});
  });
  const page=await ctx.newPage(),errors=[];
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await page.goto('https://app.test/');
  await page.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
  const el=id=>page.locator('#'+id),click=id=>el(id).click(),fill=(id,v)=>el(id).fill(v),
    select=(id,v)=>el(id).selectOption(v),money=async id=>(await el(id).innerText()).replace(/\s/g,'');
  const screenshot=async name=>{
    if(process.env.SERVICE_SHOTS)await page.screenshot({path:path.resolve(process.env.SERVICE_SHOTS,engine+'-'+name+'.png')});
  };
  await page.evaluate(async()=>{
    __db.employees.push({id:'seller',name:'Маркетолог',role:'Менеджер',active:true});
    await loadAll();document.querySelector('.nav-btn[data-view="view-projects"]').click();
    openProjectSheet();
  });
  await select('pf-category','arch');await fill('pf-name','Проверка услуг');
  await click('project-tab-money');await fill('pf-price','35000');await click('pf-split-price');
  assert.deepEqual(await page.locator('.service-name').evaluateAll(nodes=>nodes.map(n=>n.value)),['Готовый проект','Корректировка']);
  await page.locator('.service-amount').first().fill('25000');
  const second=page.locator('.service-amount').last();
  assert.equal(await second.inputValue(),'10000');
  assert.equal(await el('pf-price').inputValue(),'35000');
  assert.ok(await el('pf-price').isEditable()===false);
  await click('pf-service-team');
  const ids=await el('pf-main-basis').evaluate(s=>[...s.options].slice(1,3).map(o=>o.value));
  await select('pf-employee-fee','seller');await select('pf-main-basis',ids[0]);await fill('pf-feepercent','15');
  await click('team-add-second');await select('pf-co-employee-fee','architect');await select('pf-co-basis',ids[1]);
  await page.locator('.team-second .fee-all').click();
  assert.match(await money('team-main-result'),/3750₽$/);
  assert.match(await money('team-co-result'),/10000₽$/);
  assert.match(await money('pf-compensation-summary'),/21250₽/);
  const fits=async()=>{
    const bad=await page.evaluate(()=>{
      const sheet=document.querySelector('#projectSheetOverlay .sheet'),a=sheet.getBoundingClientRect();
      const nodes=[...sheet.querySelectorAll('input,button,select')].filter(n=>n.offsetWidth&&n.closest('#pf-contract-services,.project-team-line'));
      const errors=[];
      if(sheet.scrollWidth>sheet.clientWidth+2||Math.abs(sheet.scrollLeft)>2){
        errors.push('sheet overflow '+sheet.scrollWidth+'/'+sheet.clientWidth);
        for(const e of sheet.querySelectorAll('*'))if(e.offsetWidth&&e.getBoundingClientRect().right>a.right+1)errors.push(e.id||e.className||e.tagName);
      }
      for(const [i,n] of nodes.entries()){
        const b=n.getBoundingClientRect();
        if(b.left<a.left-1||b.right>a.right+1||b.width<22)errors.push((n.id||n.className)+' outside');
        for(const m of nodes.slice(i+1)){
          const d=m.getBoundingClientRect();
          if(Math.min(b.right,d.right)-Math.max(b.left,d.left)>1&&Math.min(b.bottom,d.bottom)-Math.max(b.top,d.top)>1)
            errors.push((n.id||n.className)+' overlaps '+(m.id||m.className));
        }
      }
      return errors;
    });
    assert.deepEqual(bad,[]);
  };
  for(const [width,height] of [[320,568],[390,844],[430,932],[844,390],[1366,1000]]){
    await page.setViewportSize({width,height});
    for(const tab of ['money','team']){
      await click('project-tab-'+tab);
      await page.locator('#projectSheetOverlay .sheet').evaluate(s=>s.scrollTop=0);
      await page.waitForTimeout(70);
      if([320,390,1366].includes(width)){
        await screenshot(tab+width);
        if(process.env.SERVICE_SHOTS){
          await el(tab==='money'?'pf-contract-services':'pf-co-basis').evaluate(s=>s.scrollIntoView({block:'center'}));
          await page.waitForTimeout(100);
          await screenshot(tab+width+'-detail');
        }
      }
      await fits();
    }
  }
  await select('pf-co-basis',ids[0]);await click('pf-save');
  await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('превышают'));
  assert.equal(await page.evaluate(()=>__db.projects.length),0);
  await select('pf-co-basis',ids[1]);
  await click('project-tab-money');
  assert.match(await money('project-economy'),/13750₽.*21250₽/);
  await page.locator('.service-remove').first().click();
  assert.equal(await page.locator('.contract-service').count(),2);
  assert.equal(await el('project-tab-team').getAttribute('aria-selected'),'true');
  await page.evaluate(async()=>{await Promise.all([saveProject(),saveProject()]);});
  const data=await page.evaluate(()=>({p:__db.projects[0],count:__db.projects.length,toast:document.querySelector('#toast').textContent}));
  assert.equal(data.count,1,data.toast);
  const p=data.p;
  assert.deepEqual([p.price,p.balance,p.fee_percent,p.co_fee_percent,p.fee_plan.main.id,p.fee_plan.co.id,p.expenses],[35000,35000,15,100,...ids,0]);
  const reopen=async()=>{await page.evaluate(async id=>{await loadAll();openProjectSheet(id);},p.id);await click('project-tab-team');};
  await reopen();
  assert.equal(await el('pf-main-basis').inputValue(),ids[0]);
  assert.match(await money('team-main-result'),/3750₽$/);
  await click('project-tab-money');await second.fill('12000');
  assert.equal(await el('pf-price').inputValue(),'37000');
  await click('project-tab-team');
  assert.match(await money('team-main-result'),/3750₽$/);
  assert.match(await money('team-co-result'),/12000₽$/);
  await select('pf-co-basis','fixed');await fill('pf-co-fixed','10000');
  await page.evaluate(()=>saveProject());await reopen();
  assert.equal(await el('pf-co-fixed').inputValue(),'10000');
  assert.match(await money('team-co-result'),/10000₽$/);
  await select('pf-co-basis',ids[1]);
  assert.equal(await page.locator('label[for="pf-co-feepercent"]').innerText(),'Ставка, %');
  await select('pf-co-basis','fixed');
  await select('pf-main-basis','contract');assert.match(await money('team-main-result'),/5550₽$/);
  await click('project-tab-money');await click('pf-service-add');
  await page.locator('.service-name').last().fill('Другая услуга с очень длинным названием в карточке');
  await page.locator('.service-amount').last().fill('200.50');
  assert.equal(await el('pf-price').inputValue(),'37200.5');
  await page.locator('.service-remove').last().click();
  assert.equal(await el('pf-price').inputValue(),'37000');
  page.once('dialog',d=>d.accept());await click('pf-cancel');
  await reopen();assert.equal(await el('pf-main-basis').inputValue(),ids[0]);
  const payroll=await page.evaluate(p=>{
    const s={...state};
    try{
      const project={...p,status_id:'done',completed_at:'2026-12-10T12:00:00Z',advance:35000};
      state.projects=state.financialProjects=[project];
      state.salaryHistory={...state.salaryHistory,project_versions:[]};
      state.ledger=[17500,17500,1000].map((amount,i)=>({id:'pay'+i,type:i?'final_payment':'advance',
        entry_date:['2026-11-30','2026-12-05','2026-12-11'][i],project_id:p.id,amount}));
      const amounts=(a,b)=>{const e=completedProjectEarningsForRange(a,b).employees;return [e.seller?.earned||0,e.architect?.earned||0];};
      const nov=amounts('2026-11-01','2026-11-30'),dec=amounts('2026-12-01','2026-12-31');
      const all=amounts('2026-11-01','2026-12-31');
      const budget=ARHITTEKBudget.calculate({...state,financialJournal:null},'2026-12-31',{salary:()=>0});
      const totals=budget.projects.find(b=>b.id===p.id).team.map(t=>t.due).sort((a,b)=>a-b);
      state.ledger=[0.01,12333.33,22666.66].map((amount,i)=>({...state.ledger[i],amount}));
      const partial=amounts('2026-11-01','2026-12-31');
      const legacy={...project,employee_role:'Менеджер',co_employee_role:'Архитектор',co_employee_id:null};
      delete legacy.fee_plan;
      state.salaryHistory.project_versions=[{at:'2026-11-01T10:00:00Z',project_id:p.id,terms:legacy}];
      const past=projectPayrollContext(project,Date.parse('2026-11-30')).project;
      return {nov,dec,all,totals,partial,old:getProjectFee(past).mainFeeAmount};
    }finally{Object.assign(state,s);}
  },p);
  assert.deepEqual(payroll,{nov:[1875,0],dec:[1875,10000],all:[3750,10000],totals:[1875,1875,10000],partial:[3750,10000],old:5250});
  await page.clock.setFixedTime(new Date('2026-12-26T10:00:00Z'));
  const late=await page.evaluate(p=>{
    const saved={...state},month=document.getElementById('ts-month'),previous=month.value;
    try{
      const base={category_id:'arch',price:35000,employee_id:'admin',employee_role:'Директор',
        fee_base:'profit',fee_percent:0,co_employee_id:null,co_employee_role:'',co_fee_percent:0};
      const assigned={...base,co_employee_id:'seller',co_employee_role:'Менеджер'};
      const fixed={...assigned,fee_plan:{services:[],co:{kind:'fixed',amount:25000}}};
      const split={...assigned,co_fee_percent:15,fee_plan:{services:p.fee_plan.services,main:{kind:'contract'},co:p.fee_plan.main}};
      const project={...split,id:'split',name:'Проект с разбивкой',status_id:'active',advance:17500,balance:17500};
      const prior={...assigned,id:'prior',name:'Предыдущий проект',price:70000,co_fee_percent:15,status_id:'active'};
      const version=(time,terms)=>({project_id:project.id,at:'2026-12-15T'+time+'Z',terms});
      const versions=[version('08:00:00',base),version('10:00:00',fixed),version('11:00:00',split)];
      const receipt={id:'a',project_id:project.id,type:'advance',entry_date:'2026-12-15',created_at:'2026-12-15T09:00:00Z',amount:17500};
      state.projects=state.financialProjects=[prior,project];
      state.salaryHistory={...state.salaryHistory,project_versions:versions};
      state.ledger=[{id:'prev',project_id:prior.id,type:'advance',entry_date:'2026-12-02',amount:70000},
        {id:'paid',type:'salary_payment',payee_employee_id:'seller',entry_date:'2026-12-02',amount:10500,description:'[salary:2026-12]'},
        receipt];
      const earned=()=>completedProjectEarningsForRange('2026-12-01','2026-12-31').employees;
      const payment=salaryPaymentState('seller','2026-12',earned().seller.earned);
      month.value='2026-12';timesheetExpanded.seller=true;renderTimesheet();renderTimesheet();
      const row=document.querySelector('[data-payroll-toggle="seller"]').closest('article').textContent.replace(/\s/g,'');
      const budget=ARHITTEKBudget.calculate({...state,financialJournal:null},'2026-12-26',{salary:()=>0});
      const due=budget.projects.find(b=>b.id===project.id).team.map(t=>t.due);
      state.ledger=[receipt,{...receipt,id:'b',type:'final_payment',entry_date:'2026-12-20',created_at:'2026-12-20T09:00:00Z'}];
      const full=earned().seller?.items.map(i=>i.amount);
      state.ledger=[receipt];
      state.salaryHistory.project_versions=[versions[0],{...versions[2],at:'2027-01-03T11:00:00Z'}];
      const nextDay=earned().seller?.earned||0;
      project.co_fee_percent=20;
      const newRate=earned().seller.earned;
      project.fee_plan={...project.fee_plan,co:fixed.fee_plan.co};project.co_fee_percent=0;
      const fixedOnly=earned().seller.earned;
      project.fee_plan=null;project.payroll_from_card=true;project.co_fee_percent=15;
      const merged=earned().seller.earned;
      project.co_employee_id=null;project.co_fee_percent=0;
      const removed=earned().seller?.earned||0;
      project.co_employee_id='seller';project.co_fee_percent=15;
      state.salaryHistory.project_versions=[version('08:00:00',{...assigned,co_employee_id:'first',co_fee_percent:10}),versions[2]];
      const reassigned=earned();
      project.payroll_from_card=false;
      const original=earned();
      return {totals:[payment.due,payment.actualPaid,payment.remaining],row,due,full,nextDay,newRate,merged,removed,
        reassigned:[reassigned.first?.earned||0,reassigned.seller?.earned||0],
        legacy:[original.first?.earned||0,original.seller?.earned||0],fixedOnly};
    }finally{Object.assign(state,saved);delete timesheetExpanded.seller;month.value=previous;}
  },p);
  assert.deepEqual(late.totals,[12375,10500,1875]);
  assert.equal(late.row.split('Проектсразбивкой').length,2);
  assert.match(late.row,/Осталосьвыплатить1875₽.*Начислено12375₽.*Выплачено10500₽/);
  assert.match(late.row,/Проектсразбивкой.*Готовыйпроект.*15\.12\.2026.*Начислено1875₽/);
  assert.deepEqual(late.due,[1875]);
  assert.deepEqual(late.full,[1875,1875]);
  assert.deepEqual([late.nextDay,late.newRate,late.fixedOnly,late.merged,late.removed],[1875,2500,12500,2625,0]);
  assert.deepEqual([late.reassigned,late.legacy],[[0,2625],[1750,0]]);
  await page.evaluate(()=>{closeProjectSheet();openProjectSheet();});
  await select('pf-category','arch');await click('project-tab-money');
  assert.equal(await el('pf-price').inputValue(),'');assert.equal(await el('pf-price').isEditable(),true);
  assert.equal(await page.locator('.contract-service').count(),0);
  await fill('pf-price','35000');await click('pf-split-price');await second.fill('10000');
  assert.equal(await page.locator('.service-amount').first().inputValue(),'25000');
  page.once('dialog',d=>d.accept());await click('pf-merge-price');
  assert.equal(await el('pf-price').inputValue(),'35000');assert.ok(await el('pf-price').isEditable());
  await click('project-tab-team');await select('pf-employee-fee','architect');await select('pf-main-basis','fixed');
  await fill('pf-main-fixed','7100');assert.match(await money('team-main-result'),/7100₽$/);
  await select('pf-main-basis','');await fill('pf-feepercent','30');
  assert.match(await money('team-main-result'),/10500₽$/);
  await click('project-tab-overview');await select('pf-category','design');await click('project-tab-money');
  assert.ok(!await el('pf-split-price').isVisible());
  await click('project-tab-overview');await select('pf-category','build');await click('project-tab-money');
  assert.ok(!await el('pf-split-price').isVisible());
  await require('./project-sales-ui.cjs')({page,el,click,fill,select,screenshot});
  assert.deepEqual(errors,[]);
  console.log(engine,'contract services, five widths, save and cancel, recalculation, legacy terms and catalog sales OK');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
