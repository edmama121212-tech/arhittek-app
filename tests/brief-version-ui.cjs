'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const engine=process.env.TEST_BROWSER||'chromium',pw=require('playwright');
(async()=>{
 const browser=await pw[engine].launch(engine==='chromium'?{executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox']}:{});
 try{
  const c=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await c.addInitScript({content:'if(window.top===window){'+fs.readFileSync('tests/mock.js','utf8')+'\nwindow.__tz={id:"brief",revision:0,answers:{full_name:"Test"}};}'});
  await c.route('**/*',route=>{
    const u=new URL(route.request().url()),file=path.resolve(u.pathname==='/'?'index.html':u.pathname.slice(1));
    if(u.hostname==='127.0.0.1' && fs.existsSync(file))return route.fulfill({path:file});
    return route.fulfill({body:'',contentType:'text/javascript'});
  });
  const page=await c.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto('http://127.0.0.1/tz.html?token=sample');
  const chip=(field,value)=>page.locator('.chip-option[data-field="'+field+'"][data-value="'+value+'"]').click();
  const ar='Архитектурное проектирование (АР)';
  await chip('service_type',ar);
  for(const value of ['Не нужен','Пристроенный','На 1 машину','На 2 машины','Отдельно стоящий'])await chip('ar_garage',value);
  assert.deepEqual(await page.evaluate(()=>answers.ar_garage),['На 2 машины','Отдельно стоящий']);
  await chip('service_type',ar);
  await chip('service_type','Дизайн мебели');await chip('service_type','Ремонт под ключ');
  await page.fill('#brief-furniture_scope','Кухня');await page.fill('#brief-repair_kind','Дом');
  assert.deepEqual(await page.evaluate(async()=>{
    clearTimeout(saveTimer);await autoSave();
    return [__tz.answers.ar_garage??null,__tz.answers.furniture_scope,__tz.answers.repair_kind,answersDirty];
  }),[null,'Кухня','Дом',false]);
  await chip('service_type',ar);
  assert.equal(await page.locator('[data-field="ar_garage"].checked').count(),2);
  assert.deepEqual(await page.evaluate(async()=>{
    const rpc=sb.rpc;
    let release;
    sb.rpc=async(...args)=>{await new Promise(r=>release=r);return rpc(...args);};
    answers.full_name='First';scheduleAutoSave();clearTimeout(saveTimer);
    const first=autoSave();
    answers.full_name='Last';scheduleAutoSave();clearTimeout(saveTimer);
    release();await first;
    const status=document.getElementById('saveStatus').textContent;
    sb.rpc=rpc;await autoSave();
    return [status.startsWith('Сохранено'),__tz.answers.full_name,answersDirty];
  }),[false,'Last',false]);
  assert.deepEqual(await page.evaluate(async()=>{
    __tz.answers.phone='remote';__tz.revision++;
    answers.full_name='Local';scheduleAutoSave();clearTimeout(saveTimer);await autoSave();
    return [__tz.answers.phone,answers.phone,__tz.answers.full_name,answersDirty];
  }),['remote','remote','Local',false]);
  assert.deepEqual(await page.evaluate(async()=>{
    __tz.answers.phone='remote2';__tz.revision++;
    answers.phone='local2';scheduleAutoSave();clearTimeout(saveTimer);await autoSave();
    return [__tz.answers.phone,answers.phone,answersDirty,document.getElementById('saveStatus').textContent.includes('другом окне')];
  }),['remote2','local2',true,true]);
  await page.evaluate(()=>{answersDirty=false;});
  await page.goto('http://127.0.0.1/');
  await page.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
  const option='Архитектурно-строительная часть (АР, КР, ПЗУ)';
  await page.evaluate(async line=>{
    __db.projects=[{id:'p',name:'Brief test',category_id:'arch',status_id:'active'}];
    __db.tz_forms=[{id:'a',token:'sample',project_id:'p',revision:0,answers:{ar_sections:[line],ar_bedrooms:'2',ar_notes:'old'}}];
    __db.tz_references=[{tz_form_id:'a',photo_url:'photo'}];
    await loadAll();openProjectSheet('p');viewTzAnswers('a');
  },option);
  await page.fill('[data-key="ar_bedrooms"]','3');
  assert.deepEqual(await page.evaluate(async()=>{
    await sb.from('tz_forms').update({answers:{...__db.tz_forms[0].answers,ar_notes:'concurrent'}}).eq('id','a');
    await saveTzAnswers('a');
    return __db.tz_forms[0].answers;
  }),{ar_sections:[option],ar_bedrooms:'3',ar_notes:'concurrent'});
  assert.deepEqual(await page.evaluate(async()=>{
    window.confirm=()=>true;
    __fail={table:'tz_forms',op:'delete'};await deleteTzForm('a');__fail=null;
    return [__db.tz_forms.length,__db.tz_references.length];
  }),[1,1]);
  assert.deepEqual(await page.evaluate(async()=>{
    await Promise.all([createTzForm(),createTzForm()]);
    const row=__db.tz_forms[1];
    sessionStorage.setItem('brief-create:'+session.employeeId+':p',row.id);
    await createTzForm();
    return [__db.tz_forms.length,sessionStorage.getItem('brief-create:'+session.employeeId+':p')];
  }),[2,null]);
  await page.evaluate(()=>viewTzAnswers('a'));
  await page.fill('[data-key="ar_bedrooms"]','4');
  assert.deepEqual(await page.evaluate(async()=>{
    __db.tz_forms=[];await saveTzAnswers('a');
    return [document.querySelector('[data-save-notice]').textContent.includes('удалено'),document.querySelector('[data-key="ar_bedrooms"]').value];
  }),[true,'4']);
  assert.deepEqual(errors,[]);
  console.log(engine+': brief versions, conditional questions, delayed save, concurrent edits, copies and delete rollback passed');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
