'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const root=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const markup=read('src/features/settings/tools-and-settings.html').match(/<details class="studio-group" id="studio-org">[\s\S]*?<\/details>/)[0];
const frontend=read('src/features/settings/org-structure.js');
const css=['src/app/styles/base.css','src/features/settings/studio.css','src/features/settings/org-structure.css'].map(read).join('\n');
const ids='ceo marketing-lead smm sales-1 sales-2 architect-1 architect-2 structural catalog interior-1 interior-2 foreman-1 foreman-2 estimator accountant'.split(' ');
(async()=>{
  for(const name of (process.env.LAYOUT_ENGINES||'chromium').split(',')){
    const browser=await ({chromium,webkit})[name].launch(name==='chromium'?{executablePath:process.env.BROWSER_EXECUTABLE,args:['--no-sandbox'] }:{});
    try{
      for(const width of [320,390,430,844,1280]){
        const page=await browser.newPage({viewport:{width,height:width===844?390:850}});
        await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css+'</style><div style="width:100%;max-width:1180px;margin:auto;padding:12px">'+markup+'</div>');
        await page.evaluate(ids=>{
          window.session={token:'fixture'};
          window.isOwner=()=>true;
          window.state={employees:[{id:'owner',name:'Мансур',active:true},{id:'long',name:'Александр Александрович Александровский — длинное имя',active:true}]};
          const assignments=Object.fromEntries(ids.map(slot=>[slot,null]));
          assignments.ceo='owner';assignments['architect-1']='long';assignments.ads='long';
          window.sb={rpc:async(name,args)=>{
            if(name==='save_org_assignment')assignments[args.p_slot]=args.p_employee_id;
            return {data:{assignments:{...assignments},saved:true},error:null};
          }};
        },ids);
        await page.addScriptTag({content:frontend});
        await page.locator('#studio-org summary').click();
        await page.locator('select[data-org-slot=ceo]').waitFor();
        const result=await page.locator('#org-structure').evaluate(root=>{
          const box=root.getBoundingClientRect();
          return {width:box.width,count:root.querySelectorAll('select').length,
            branchCount:root.querySelectorAll('.org-branch').length,
            cells:[...root.querySelectorAll('.org-slot')].map(slot=>{
              const a=slot.getBoundingClientRect(), b=slot.querySelector('select').getBoundingClientRect();
              return a.left>=box.left-1&&a.right<=box.right+1&&b.left>=a.left&&b.right<=a.right+1&&b.top>=a.top&&b.bottom<=a.bottom+1;
            }),
            columns:getComputedStyle(root.querySelector('.org-branches')).gridTemplateColumns.split(' ').length,
            firstRoleColumns:getComputedStyle(root.querySelector('.org-roles')).gridTemplateColumns.split(' ').length
          };
        });
        assert.equal(result.count,15);assert.equal(result.branchCount,4);
        assert.ok(result.cells.every(Boolean),'cell geometry fits at '+width);
        assert.equal(result.columns,result.width<=750?1:4);
        assert.equal(result.firstRoleColumns,result.width<=750?2:1);
        assert.equal(await page.locator('#org-stats').innerText(),'Занято 2 из 15 · Вакансий 13');
        await page.locator('select[data-org-slot=sales-1]').selectOption('long');
        await page.waitForFunction(()=>document.querySelector('#org-status').dataset.kind==='success');
        assert.equal(await page.locator('select[data-org-slot=sales-1]').inputValue(),'long');
        assert.equal(await page.locator('select[data-org-slot=architect-1]').inputValue(),'long');
        if(process.env.ORG_SCREENSHOT&&width===390)await page.screenshot({path:process.env.ORG_SCREENSHOT,fullPage:true});
        await page.close();
        console.log('PASS',name,width);
      }
    }finally{await browser.close();}
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
