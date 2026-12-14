const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),engine=process.env.TEST_BROWSER||'chromium';

(async()=>{
  const browser=await require('playwright')[engine].launch(engine==='chromium'?{
    executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']
  }:{});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await context.addInitScript({content:'if(window===window.top){\n'+fs.readFileSync(path.join(__dirname,'mock.js'),'utf8')+'\n}'});
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='app.test'){
        const file=path.join(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
        if(fs.existsSync(file))return route.fulfill({path:file});
      }
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    async function boot(data){
      await page.goto('https://app.test/');
      await page.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
      await page.evaluate(async data=>{
        const date='2026-12-01T10:00:00Z';
        __db.projects=['p1','p2','build-a'].map(id=>({
          id,name:'Дом '+id,category_id:id==='build-a'?'build':'arch',status_id:'active',
          client_name:'Клиент '+id,address:'Объект '+id,start_date:'2026-12-01',end_date:'2026-12-25',
          price:100000,advance:0,fee_base:'profit',area:250,updated_at:date
        }));
        __db.kp_catalog=[{id:'a',group_name:'Архитектура',name:'Проект',unit:'м²',rate:2000,sort_order:0}];
        __db.kp_forms=data||[{id:'k1',project_id:'p1',client_name:'КП 1',services:[{catalogIndex:0,qty:10,customRate:2000}],kp_date:'2026-12-01',updated_at:date}];
        __db.audit_log=['p1','p2'].map(project_id=>({
          id:'c'+project_id,entity_type:'contract',entity_id:'x'+project_id,created_at:date,
          changes:{snapshot:{new:{number:'D'+project_id,project_id,client_name:'Клиент '+project_id,contract_type:'ar',price:100000}}}
        }));
        window.by=id=>document.getElementById(id);
        window.prompts=[];
        window.confirm=message=>{prompts.push(message);return !!window.acceptChanges;};
        // Resolve the database operation first, then hold or lose the response.
        window.hold=(table,operation,lose=false)=>{
          const from=sb.from;
          window.releaseSave=null;
          sb.from=function(name){
            const q=from.apply(this,arguments);
            if(name!==table)return q;
            const run=q[operation],then=q.then;
            q[operation]=function(){
              sb.from=from;
              q.then=(resolve,reject)=>then.call(q,x=>x).then(async response=>{
                if(lose)return {data:null,error:{message:'Offline after commit'}};
                await new Promise(go=>window.releaseSave=go);return response;
              }).then(resolve,reject);
              return run.apply(this,arguments);
            };
            return q;
          };
        };
        await loadAll();
      },data);
    }
    const saveKp=async()=>{await page.click('#kpSaveBtn');await page.waitForFunction(()=>!kpSaveInFlight);};
    const saveContract=async()=>{await page.click('#ct-save-history');await page.waitForFunction(()=>!by('ct-save-history').disabled);};
    const files=async id=>{await page.evaluate(id=>openProjectSheet(id),id);await page.click('#project-tab-files');};
    await boot();

    await page.evaluate(()=>{resetKpForm();openKpView();});
    await page.fill('#kp-saved-search','КП');
    await page.click('#kpBack');
    assert.deepEqual(await page.evaluate(()=>[prompts.length,by('view-kp').classList.contains('active')]),[0,false]);
    await page.evaluate(()=>openKpView());
    await page.click('#kp-show-card');
    assert.match(await page.innerText('#kp-export-details'),/банковская карта/);
    await page.click('#kpNewBtn');
    assert.equal(await page.isChecked('#kp-show-card'),false);
    await page.click('#kp-show-account');
    await page.click('[data-open-kp="k1"]');
    assert.equal(await page.isChecked('#kp-show-account'),false);
    await page.click('#kpNewBtn');
    await page.fill('#kp-client-name','Черновик A');
    await page.click('#kpNewBtn');
    await page.click('[data-open-kp="k1"]');
    assert.deepEqual(await page.evaluate(()=>[by('kp-client-name').value,prompts.length]),['Черновик A',2]);

    await page.evaluate(()=>hold('kp_forms','insert'));
    await page.click('#kpSaveBtn');
    await page.waitForFunction(()=>window.releaseSave);
    await page.evaluate(()=>window.acceptChanges=true);
    await page.click('[data-open-kp="k1"]');
    await page.fill('#kp-client-name','Правка Б');
    await page.evaluate(()=>releaseSave());
    await page.waitForFunction(()=>!kpSaveInFlight);
    assert.deepEqual(await page.evaluate(()=>[editingKpId,by('view-kp').dataset.dirty]),['k1','1']);
    await page.evaluate(()=>{__db.kp_forms[0].services[0].customRate=5000;__db.kp_forms[0].updated_at='2026-12-13T10:00:00Z';});
    await saveKp();
    assert.deepEqual(await page.evaluate(()=>[__db.kp_forms.map(k=>k.client_name),getKpData().services[0].rate]),[['Правка Б','Черновик A'],5000]);
    await page.fill('#kp-client-name','Локальное имя');
    await page.evaluate(()=>{__db.kp_forms[0].client_name='Удалённое имя';__db.kp_forms[0].updated_at='2026-12-13T11:00:00Z';});
    await saveKp();
    assert.deepEqual(await page.evaluate(()=>[__db.kp_forms[0].client_name,by('kp-client-name').value,by('view-kp').dataset.dirty]),['Удалённое имя','Локальное имя','1']);
    await page.evaluate(()=>__db.kp_forms.shift());
    await saveKp();
    assert.equal(await page.isVisible('#kpSaveCopy'),true);
    await page.click('#kpSaveCopy');
    await page.waitForFunction(()=>!kpSaveInFlight);
    assert.deepEqual(await page.evaluate(()=>[__db.kp_forms.length,__db.kp_forms.at(-1).client_name]),[2,'Локальное имя']);
    console.log('КП — поиск, защита черновика, реквизиты, поздняя запись, слияние, конфликт и копия');

    await page.click('#kpNewBtn');
    await page.fill('#kp-client-name','Повтор');
    await page.evaluate(()=>hold('kp_forms','insert',true));
    await saveKp();await saveKp();
    assert.equal(await page.evaluate(()=>__db.kp_forms.filter(k=>k.client_name==='Повтор').length),1);
    await page.click('#kpNewBtn');
    await page.fill('#kp-client-name','Восстановление');
    await page.evaluate(()=>{hold('kp_forms','insert',true);__fail={table:'kp_forms',op:'select'};});
    await saveKp();
    assert.equal(await page.getAttribute('#view-kp','data-dirty'),'1');
    const beforeReload=await page.evaluate(()=>__db.kp_forms);
    await boot(beforeReload);
    await page.evaluate(()=>{resetKpForm();openKpView();});
    await page.fill('#kp-client-name','Восстановление');
    await saveKp();
    assert.equal(await page.evaluate(()=>__db.kp_forms.filter(k=>k.client_name==='Восстановление').length),1);
    await page.evaluate(()=>hold('kp_forms','update'));
    await page.fill('#kp-client-name','Ещё правка');
    await page.click('#kpSaveBtn');
    await page.waitForFunction(()=>window.releaseSave);
    await page.fill('#kp-comment','Добавлено позже');
    await page.evaluate(()=>releaseSave());
    await page.waitForFunction(()=>!kpSaveInFlight);
    assert.deepEqual(await page.evaluate(()=>[by('view-kp').dataset.dirty,by('kp-comment').value]),['1','Добавлено позже']);
    await saveKp();
    assert.equal(await page.evaluate(()=>__db.kp_forms.at(-1).client_comment),'Добавлено позже');
    await page.fill('#kp-discount-value','110');
    await saveKp();
    await page.click('#kpExportPdf');await page.click('#kpExportXlsx');
    assert.match(await page.textContent('#toast'),/100%/);
    await page.selectOption('#kp-discount-type','fixed');await page.fill('#kp-discount-value','2000.01');await saveKp();
    assert.equal(await page.evaluate(()=>__db.kp_forms.at(-1).discount_value),0);
    console.log('КП — повтор, перезагрузка, новая правка при записи и блокировка неверной скидки');

    await page.evaluate(()=>{document.querySelector('[data-view="view-projects"]').click();openProjectSheet('p1');});
    assert.deepEqual(await page.evaluate(()=>{
      const start=by('pf-start'),end=by('pf-end'),values=[start.value,end.value];
      start.type=end.type='text';start.value='2026-12-01';end.value='2026-11-20';
      const reversed=validateProjectDates();end.value='2026-02-31';const invalid=validateProjectDates();
      start.type=end.type='date';[start.value,end.value]=values;
      return [reversed,invalid];
    }),[false,false]);
    await page.fill('#pf-duration-days','-5');
    await page.click('#pf-save');
    assert.equal(await page.evaluate(()=>__db.projects[0].end_date),'2026-12-25');
    await page.fill('#pf-duration-days','1.5');await page.click('#pf-save');
    assert.equal(await page.evaluate(()=>__db.projects[0].end_date),'2026-12-25');
    await page.fill('#pf-duration-days','10');await page.fill('#pf-notes','Правка A');
    await page.click('#project-tab-files');
    await page.click('#pf-kp-list button[title="Редактировать"]');
    await page.click('[data-open-contract-id="cp1"]');
    assert.equal(await page.evaluate(()=>editingProjectId),'p1');
    await page.evaluate(()=>hold('projects','update'));
    await page.click('#pf-save');
    await page.waitForFunction(()=>window.releaseSave);
    await page.evaluate(()=>window.acceptChanges=true);
    await page.click('#projectSheetClose');await page.evaluate(()=>openProjectSheet('p2'));
    await page.fill('#pf-notes','Правка Б');
    await page.evaluate(()=>releaseSave());
    await page.waitForFunction(()=>!projectSaveInFlight);
    assert.deepEqual(await page.evaluate(()=>[editingProjectId,by('pf-notes').value,__db.projects[0].end_date,
      __db.audit_log.filter(x=>x.entity_type==='project').map(x=>x.entity_id)]),['p2','Правка Б','2026-12-11',['p1']]);
    await page.click('#projectSheetClose');
    await page.evaluate(()=>{hold('audit_log','select');openProjectSheet('p1');});
    await page.waitForFunction(()=>window.releaseSave);
    await page.click('#projectSheetClose');await files('p2');
    await page.waitForFunction(()=>by('pf-contract-list').innerText.includes('Dp2'));
    await page.evaluate(()=>releaseSave());
    await page.waitForTimeout(100);
    assert.match(await page.innerText('#pf-contract-list'),/Dp2/);
    await page.evaluate(()=>{__db.audit_log[1].changes.snapshot.new.price=200000;__db.audit_log[1].created_at='2026-12-12T10:00:00Z';});
    await page.click('[data-detach-project-contract-id]');
    assert.deepEqual(await page.evaluate(()=>{const s=__db.audit_log[1].changes.snapshot.new;return [s.price,s.project_id];}),[200000,'p2']);
    await page.click('[data-detach-project-contract-id]');
    assert.equal(await page.evaluate(()=>__db.audit_log[1].changes.snapshot.new.project_id),null);
    const free=await page.evaluate(()=>__db.kp_forms.find(k=>!k.project_id).id);
    await page.selectOption('#pf-kp-attach-select',free);
    await page.evaluate(id=>{__db.kp_forms.find(k=>k.id===id).project_id='p1';},free);
    await page.click('#pf-kp-attach-btn');
    assert.equal(await page.evaluate(id=>__db.kp_forms.find(k=>k.id===id).project_id,free),'p1');
    console.log('Проекты — сроки, отмена переходов, история и привязка КП и договоров');

    await page.click('#projectSheetClose');await page.evaluate(()=>openContractsForProject('p1'));
    await page.fill('#ct-number','Тест-4');await page.fill('#ct-client-name','Изменённый заказчик');
    await page.fill('#ct-advance-pct','150');await saveContract();
    await page.click('#ct-export-word');await page.click('#ct-export-pdf');
    assert.match(await page.textContent('#toast'),/аванс/);
    await page.fill('#ct-advance-pct','50');
    await page.evaluate(()=>{by('ct-start').type=by('ct-end').type='text';});
    await page.fill('#ct-end','2026-02-31');await saveContract();
    assert.match(await page.textContent('#toast'),/формат/i);
    await page.fill('#ct-end','2026-11-20');
    await saveContract();await page.click('#ct-export-word');await page.click('#ct-export-pdf');
    assert.match(await page.textContent('#toast'),/раньше/);
    assert.equal(await page.evaluate(()=>__db.audit_log.filter(x=>x.entity_type==='contract').length),2);
    await page.fill('#ct-end','2026-12-10');
    await page.evaluate(()=>__fail={table:'projects',op:'update'});
    await saveContract();
    assert.match(await page.textContent('#ct-project-sync-status'),/не обновлены/);
    const revision=await page.evaluate(()=>__db.audit_log.at(-1).created_at);
    await page.evaluate(()=>__fail=null);
    await saveContract();
    assert.deepEqual(await page.evaluate(()=>[__db.audit_log.at(-1).created_at,__db.projects[0].contract_number,by('ct-project-sync-status').hidden]),[revision,'Тест-4',true]);
    await page.click('#ct-new');
    assert.equal(await page.inputValue('#ct-client-name'),'Изменённый заказчик');
    await page.click('#contractsBack');await page.click('#projectSheetClose');
    console.log('Договоры — валидация, частичная запись и повтор только для данных проекта');

    await page.evaluate(()=>{window.acceptChanges=false;openProjectSheet('build-a');});
    await page.fill('#pf-notes','Черновик стройки');await page.click('#pf-open-as-object');
    assert.equal(await page.evaluate(()=>editingProjectId),'build-a');
    await page.evaluate(()=>window.acceptChanges=true);
    await page.click('#pf-open-as-object');
    assert.deepEqual(await page.evaluate(()=>[currentObjectId,by('view-object').classList.contains('active')]),['build-a',true]);
    await page.click('#objBack');await page.fill('#constrSearch','Дом');
    await page.click('#constrSearchClear');
    assert.deepEqual(await page.evaluate(()=>[constrSearchQuery,document.activeElement.id]),['','constrSearch']);
    assert.deepEqual(errors,[]);
    console.log('Стройка — подтверждение перехода и очистка поиска. '+engine+' OK');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
