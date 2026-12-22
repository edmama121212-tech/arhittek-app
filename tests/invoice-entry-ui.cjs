'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium,webkit} = require('playwright');
const engine = process.env.SITE_ENGINE || 'chromium';
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname,'..'));

function seed(){
  __db.projects = ['plain','estimate'].map(id=>({id,name:'Объект '+id,category_id:'build',status_id:'active'}));
  __db.invoices = ['Материал','Работа'].map((item_type,i)=>({
    id:'entry-'+i,project_id:'plain',number:'Д-0'+i,item_type,amount:205.15,
    description:'Исходное описание',invoice_date:'2026-01-02'
  }));
  __db.construction_estimates = [{project_id:'estimate',revision:1,document:{
    rows:[{id:'1.1',name:'Перегородки',group:'Стены',materials:500,works:750,keywords:[]}],
    allocations:{},progress:{}
  }}];
}

async function fixture(browser){
  const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  context.setDefaultTimeout(7500);
  await context.route('**/*',route=>{
    const url = new URL(route.request().url());
    if(url.origin==='https://app.test'){
      const file = path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(file.startsWith(root+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
        return route.fulfill({path:file});
    }
    return route.fulfill({body:'',contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
  });
  const mock = fs.readFileSync(path.join(__dirname,'mock.js'),'utf8');
  // Keep the browser's real confirmation prompt instead of the mock's auto-accept.
  await context.addInitScript({content:'if(window===top && location.hostname==="app.test"){const ask=window.confirm;\n'+
    mock+'\nwindow.confirm=ask;('+seed.toString()+')();}'});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto('https://app.test/');
  await page.waitForFunction(()=>typeof loadAll==='function' && state.financialDataReady && hasVerifiedAccess());
  await page.evaluate(()=>openObjectView('plain'));
  await page.locator('#view-object.active #objTabs').waitFor();
  return {page,errors};
}

async function checkWidths(page,form){
  for(const [width,height] of [[320,568],[390,844],[430,932],[844,390],[1280,800]]){
    await page.setViewportSize({width,height});
    const issues = await form.evaluate(async box=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const bounds = box.getBoundingClientRect();
      const problems = [];
      if(bounds.left < -1 || bounds.right > innerWidth+1 || box.scrollWidth>box.clientWidth+2)
        problems.push('form');
      const actions = [];
      for(const el of box.querySelectorAll('[data-invoice-progress],button,label[data-filled]')){
        const r = el.getBoundingClientRect();
        if(!r.width || !r.height)continue;
        if(r.left<bounds.left-1 || r.right>bounds.right+1)problems.push(el.outerHTML.slice(0,90));
        if(el.matches('button')){
          if(actions.some(a=>r.left<a.right-1 && r.right>a.left+1 && r.top<a.bottom-1 && r.bottom>a.top+1))
            problems.push('overlap '+el.innerText);
          actions.push(r);
        }
      }
      return problems;
    });
    assert.deepEqual(issues,[],engine+' '+width+'×'+height+' '+issues.join(', '));
  }
  await page.setViewportSize({width:390,height:844});
}

async function cancel(page,form,accept){
  const button = form.locator('[data-invoice-cancel]');
  assert.match(await button.innerText(),/Отмена/);
  const prompts = [];
  const answer = dialog=>{prompts.push(dialog.type());return accept?dialog.accept():dialog.dismiss();};
  page.on('dialog',answer);
  try { await button.click(); } finally { page.off('dialog',answer); }
  assert.deepEqual(prompts,['confirm'],'Exactly one confirmation for unsaved changes');
  await form.waitFor({state:accept?'hidden':'visible'});
}

async function main(){
  const browser = await ({chromium,webkit})[engine].launch({headless:true,
    ...(engine==='chromium'?{executablePath:process.env.BROWSER_EXECUTABLE||undefined}: {})});
  try{
    const {page,errors} = await fixture(browser);
    const byId = id=>page.locator('#'+id);
    const add = page.locator('.add-invoice-form');
    const edit = byId('invoiceSheet');
    const open = ()=>byId('objTabs').getByText(/Добавить/).click();
    const field = (id,yes)=>page.locator('label[for="'+id+'"][data-filled="'+(yes?'yes':'no')+'"]').waitFor();
    const ready = (form,yes)=>form.locator('[data-invoice-progress][data-complete="'+(yes?'yes':'no')+'"]').waitFor();
    const snapshot = ()=>page.evaluate(()=>({
      rows:__db.invoices,ledger:__db.ledger_entries,plan:__db.construction_estimates,
      writes:__writes.filter(w=>['invoices','ledger_entries','projects'].includes(w.table)||/^save_.*invoice/.test(w.rpc))
    }));
    const before = await snapshot();
    for(const [type,tab,number] of [['Материал','materials','Д-00'],['Работа','works','Д-01']]){
      await open();
      await ready(add,false);
      for(const id of ['inv-num-obj','inv-desc-obj','inv-amount-obj']){
        assert.equal(await byId(id).inputValue(),'');
        await field(id,false);
      }
      await byId('inv-type-obj').selectOption(type);
      await field('inv-type-obj',true);
      await field('inv-date-obj',true);
      await field('inv-payment-date-obj',true);
      await byId('inv-num-obj').fill('Документ');
      for(const invalid of ['0','-1','1.123']){
        await byId('inv-amount-obj').fill(invalid);
        await field('inv-amount-obj',false);
        await ready(add,false);
      }
      await byId('inv-amount-obj').fill('125.50');
      await field('inv-amount-obj',true);
      await ready(add,true); // No description, category or attachment required.
      await byId('inv-num-obj').fill('   ');
      await ready(add,false);
      await byId('inv-desc-obj').fill('Тестовая запись');
      await field('inv-desc-obj',true);
      await ready(add,true);
      await byId('inv-payment-date-obj').fill('');
      await field('inv-payment-date-obj',false);
      await ready(add,false);
      await byId('inv-paid-client-obj').check();
      await ready(add,true);
      await byId('inv-paid-client-obj').uncheck();
      await ready(add,false);
      await byId('inv-budget-expense-obj').uncheck();
      await ready(add,true);
      if(type==='Материал'){
        await checkWidths(page,add);
        await byId('inv-cat-obj').selectOption('__other__');
        await field('inv-cat-obj',false);
        await byId('inv-cat-obj-custom').fill('Крепёж');
        await field('inv-cat-obj',true);
        await field('inv-photo-obj',false);
        await byId('inv-photo-obj').setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')});
        await field('inv-photo-obj',true);
        await byId('inv-photo-status-obj').getByText('Убрать').click();
        await field('inv-photo-obj',false);
        await ready(add,true);
      }
      await cancel(page,add,false);
      assert.equal(await byId('inv-desc-obj').inputValue(),'Тестовая запись');
      await cancel(page,add,true);
      assert.equal(await page.evaluate(()=>activeObjTab),tab);
      const row = byId('objInvList').locator('.inv-row').filter({hasText:number});
      await row.click();
      await ready(edit,true);
      await byId('invSheet-amount').fill('0');
      await field('invSheet-amount',false);
      await ready(edit,false);
      await byId('invSheet-desc').fill('Изменения без сохранения');
      if(type==='Материал')await checkWidths(page,edit);
      await cancel(page,edit,false);
      assert.equal(await byId('invSheet-desc').inputValue(),'Изменения без сохранения');
      await cancel(page,edit,true);
      await row.click();
      await ready(edit,true);
      assert.equal(await byId('invSheet-desc').inputValue(),'Исходное описание');
      assert.equal(await byId('invSheet-amount').inputValue(),'205.15');
      await edit.locator('[data-invoice-cancel]').click();
      await edit.waitFor({state:'hidden'});
      assert.deepEqual(await snapshot(),before);
    }

    // Deliberately complete scans out of order. Neither a stale file nor a
    // cancelled edit may affect the next record, the amount or manual notes.
    await page.evaluate(()=>{
      window.scans=[];
      InvoiceScan.read=(file,signal)=>new Promise(resolve=>scans.push({signal,resolve}));
    });
    const upload=async(id,name)=>byId(id).setInputFiles({
      name,mimeType:'image/jpeg',buffer:Buffer.from('fixture')
    });
    const finish=(i,line)=>page.evaluate(([index,item])=>{
      scans[index].resolve({items:[item]});
    },[i,line]);
    await open();
    await byId('inv-amount-obj').fill('124.50');
    await upload('inv-camera-obj','camera.jpg');
    await upload('inv-photo-obj','second.jpg');
    await byId('inv-desc-obj').fill('Вручную');
    await finish(0,'Старая позиция');
    await finish(1,'Блок — 2 шт × 30,00 ₽/шт');
    assert.equal(await byId('inv-desc-obj').inputValue(),'Вручную\nБлок — 2 шт × 30,00 ₽/шт');
    assert.equal(await byId('inv-amount-obj').inputValue(),'124.50');
    await byId('inv-photo-status-obj').getByText('Убрать').click();
    assert.equal(await byId('inv-desc-obj').inputValue(),'Вручную');
    await upload('inv-photo-obj','cancel.jpg');
    await cancel(page,add,true);
    await open();
    await finish(2,'Чужая строка');
    assert.equal(await byId('inv-desc-obj').inputValue(),'');
    await page.evaluate(()=>openInvoiceSheet('entry-0'));
    await upload('invSheet-photo-input','edit.jpg');
    await finish(3,'Песок');
    assert.equal(await byId('invSheet-desc').inputValue(),'Исходное описание\nПесок');
    await upload('invSheet-photo-input','close.jpg');
    await cancel(page,edit,true);
    await page.evaluate(()=>openInvoiceSheet('entry-1'));
    await finish(4,'Запоздалый результат');
    assert.equal(await byId('invSheet-desc').inputValue(),'Исходное описание');
    assert.ok(await page.evaluate(()=>[0,2,4].every(i=>scans[i].signal.aborted)));
    await edit.locator('[data-invoice-cancel]').click();
    assert.deepEqual(await snapshot(),before);

    // A failed insert leaves a recoverable draft. Cancellation must not revive it
    // on the next visit or issue a second insert / a budget payment.
    await open();
    await byId('inv-desc-obj').fill('Неподтверждённая запись');
    await byId('inv-amount-obj').fill('975');
    await byId('inv-budget-expense-obj').uncheck();
    await page.evaluate(async()=>{
      window.__fail={table:'invoices',op:'insert'};
      try{await addInvoiceFromView();}finally{window.__fail=null;}
    });
    await open();
    await byId('invoice-pending-notice').waitFor();
    assert.equal(await byId('inv-desc-obj').inputValue(),'Неподтверждённая запись');
    await cancel(page,add,true);
    await open();
    assert.equal(await byId('invoice-pending-notice').count(),0);
    assert.equal(await byId('inv-desc-obj').inputValue(),'');
    assert.equal(await byId('inv-amount-obj').inputValue(),'');
    assert.deepEqual(await snapshot(),before);

    await page.evaluate(()=>openObjectView('estimate'));
    await open();
    await field('inv-estimate-obj',false);
    await byId('inv-amount-obj').fill('250');
    await byId('inv-desc-obj').fill('Кладка');
    await ready(add,false);
    await byId('inv-estimate-obj').selectOption('1.1');
    await field('inv-estimate-obj',true);
    await ready(add,true);
    await cancel(page,add,true);
    await open();
    await field('inv-estimate-obj',false);
    assert.equal(await byId('inv-desc-obj').inputValue(),'');
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(errors,[]);
    console.log('Invoice entry passed in '+engine+': materials, work, dates, stage, cancellation and five widths.');
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
