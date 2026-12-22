'use strict';
// Exercise the installed settings functions in an isolated database, including
// the actual RPC calls from the built app. No user data or network is needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { chromium, webkit } = require('playwright');
const engine = process.env.SITE_ENGINE || 'chromium';
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const file = name => fs.readFileSync(path.join(root,name),'utf8');
const first = '1.1 · Защита поверхностей';
const child = '14.1 · Утепление фасада';
const viewports = [[320,568],[390,844],[430,932],[844,390],[1280,800]];

async function setup(db) {
  await db.exec(`
    create schema arhittek_security;
    create role anon; create role authenticated;
    create function public.has_session() returns boolean language sql as
      $$select current_setting('test.actor',true) in ('owner','staff')$$;
    create function public.has_admin_session() returns boolean language sql as
      $$select coalesce(current_setting('test.actor',true)='owner',false)$$;
    create table public.share_links(token text,deleted_at timestamptz,expires_at timestamptz);
    insert into public.share_links values ('valid',null,null);
    set test.actor='owner';
  `);
  const migration = file('supabase/migrations/20261222141000_construction_stage_defaults.sql');
  const query = async (q,args=[]) => (await db.query('select public.'+q+' as result',args)).rows[0].result;
  const read = () => query('get_studio_preferences()');
  const add = (parent,name) => query('add_construction_stage($1::integer,$2::text)',[parent,name]);
  const save = (key,value) => query('save_studio_preference($1,$2::jsonb)',[key,JSON.stringify(value)]);
  await db.exec(file('supabase/studio-preferences.sql'));
  await save('objectMarkup',12.5);
  await save('catalogPhone','79111111111');
  await db.exec(migration);
  await db.exec('set role anon');
  const initial = await read();
  const groups = initial.prefs.constructionStages;
  assert.equal(groups.length,13);
  assert.equal(groups.flatMap(g=>g.items).length,50);
  assert.ok(groups.every(g=>g.name.trim() && g.items.every(s=>s.trim())));
  assert.equal(groups[0].name,'Подготовка');
  assert.equal(groups[0].items[0],'Защита поверхностей');
  assert.equal(groups[4].items[0],'Грунтование перед штукатуркой');
  assert.equal(initial.prefs.objectMarkup,12.5);
  assert.deepEqual(await add(null,'  ПОДГОТОВКА '),initial);
  assert.deepEqual(await add(1,' защита    поверхностей '),initial);
  for (const [parent,name] of [[0,'Этап'],[-1,'Этап'],[14,'Этап'],[1,'   '],[null,null],[null,'Я'.repeat(1000)]]) {
    await assert.rejects(add(parent,name),e=>e.code==='22023');
  }
  await assert.rejects(save('constructionStages',[]),e=>e.code==='22023');
  await db.exec("set test.actor='visitor'");
  await assert.rejects(read(),e=>e.code==='42501');
  await assert.rejects(add(null,'Чужой'),e=>e.code==='42501');
  await assert.rejects(db.query('select * from arhittek_security.studio_preferences'),e=>e.code==='42501');
  assert.deepEqual(await query('get_catalog_display_preferences($1)',['valid']),{catalogPhone:'79111111111'});
  await db.exec("set test.actor='staff'");
  assert.deepEqual(await read(),initial);
  await assert.rejects(add(1,'Чужой'),e=>e.code==='42501');
  await db.exec("set test.actor='owner'");
  return {read,add,migration,initial};
}

function install(staff) {
  __db.employees.push({id:'foreman',name:'Прораб',role:'Прораб',active:true,can_see_construction:true});
  if (staff) localStorage.setItem('arhittek_session',JSON.stringify({
    employeeId:'foreman',token:'test-staff',name:'Прораб',createdAt:Date.now()
  }));
  __db.projects = ['first','second','estimate'].map(id=>({
    id,name:'Объект '+id,category_id:'build',status_id:'active',employee_id:'foreman'
  }));
  __db.invoices = [{id:'old',project_id:'first',number:'Д-1',item_type:'Материал',
    category:'Крепёж',amount:100,invoice_date:'2026-01-02'}];
  __db.construction_estimates = [{project_id:'estimate',revision:1,document:{
    rows:[{id:'1.1',name:'Только из сметы',group:'Свой раздел',materials:200,works:400,keywords:[]}],
    allocations:{},progress:{}
  }}];
  const client = supabase.createClient(), rpc = client.rpc.bind(client);
  client.rpc = async (name,args={})=>{
    if (name==='get_studio_preferences' || name==='add_construction_stage') return window.stageRpc(name,args);
    if (name==='construction_estimate_stages') {
      const doc = __db.construction_estimates.find(r=>r.project_id===args.p_project_id)?.document;
      return {data:(doc?.rows||[]).map(({id,group,name})=>({id,group,name})),error:null};
    }
    return rpc(name,args);
  };
}

async function fixture(browser,api,staff,errors) {
  const ctx = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  ctx.setDefaultTimeout(7500);
  await ctx.exposeFunction('stageRpc',async (name,args)=>{
    try {
      const data = name==='get_studio_preferences' ? await api.read() : await api.add(args.p_parent,args.p_name);
      return {data,error:null};
    } catch (e) {return {data:null,error:{code:e.code,message:e.message}};}
  });
  await ctx.route('**/*',route=>{
    const url = new URL(route.request().url());
    const local = path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    if (url.origin==='https://app.test' && local.startsWith(root+path.sep) && fs.existsSync(local) && fs.statSync(local).isFile())
      return route.fulfill({path:local});
    return route.fulfill({body:'',contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
  });
  await ctx.addInitScript({content:'if(window===window.top && location.hostname==="app.test"){\n'+
    file('tests/mock.js')+'\n('+install.toString()+')('+staff+');\n}'});
  const page = await ctx.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://app.test/');
  await ready(page);
  assert.equal(await page.evaluate(()=>isOwner()),!staff);
  return page;
}

async function ready(page) {
  await page.waitForFunction(()=>typeof loadAll==='function' && state.financialDataReady &&
    hasVerifiedAccess() && !loadAllInFlight && studioRevision>=0);
}
async function widths(page,selector) {
  for (const [width,height] of viewports) {
    await page.setViewportSize({width,height});
    const problems = await page.locator(selector).evaluate(async box=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const bounds = box.getBoundingClientRect();
      const errors = [];
      if (bounds.left < -1 || bounds.right > innerWidth+1 || box.scrollWidth>box.clientWidth+2) errors.push('container');
      for (const el of box.querySelectorAll('input,button,select,textarea')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.left<bounds.left-1 || r.right>bounds.right+1)) errors.push(el.id || el.tagName);
      }
      return errors;
    });
    assert.deepEqual(problems,[],selector+' at '+width+'×'+height);
  }
}
async function settings(page) {
  await page.locator('#settingsBtn').click();
  const group = page.locator('#studio-construction');
  if (!await group.evaluate(el=>el.open)) await page.locator('#studio-construction > summary').click();
  await page.locator('#cs-parent').waitFor();
}
async function addSetting(page,parent,name,revision) {
  await page.locator('#cs-parent').selectOption(parent);
  await page.locator('#cs-name').fill(name);
  await page.locator('#cs-add').click();
  await page.waitForFunction(rev=>studioRevision===rev,revision);
}
async function openForm(page,id) {
  await page.evaluate(id=>openObjectView(id),id);
  await page.locator('#objTabs').getByText(/Добавить/).click();
  const field = page.locator(id==='estimate'?'#inv-estimate-obj':'#inv-cat-obj');
  await field.waitFor();
  await page.waitForFunction(()=>!document.querySelector('.add-invoice-form button[onclick="addInvoiceFromView()"]')?.disabled);
  return field;
}
async function strictEstimate(page) {
  const select = await openForm(page,'estimate');
  assert.deepEqual(await select.evaluate(el=>Array.from(el.options,o=>o.value)),['','1.1']);
  assert.match(await select.innerText(),/Только из сметы/);
  assert.equal(await page.locator('#inv-cat-obj:visible,#inv-cat-obj-custom:visible').count(),0);
  await page.locator('#inv-num-obj').fill('Без этапа');
  await page.locator('#inv-amount-obj').fill('100');
  await page.evaluate(()=>addInvoiceFromView());
  assert.equal(await page.evaluate(()=>__db.invoices.some(i=>i.project_id==='estimate')),false);
}

async function browserChecks(browser,db,api) {
  const errors = [];
  const page = await fixture(browser,api,false,errors);
  await settings(page);
  assert.equal(await page.locator('#cs-list > details').count(),13);
  await page.locator('#cs-list [data-number="1"] > summary').click();
  await page.locator('#cs-list [data-number="1"] button').click();
  assert.equal(await page.locator('#cs-parent').inputValue(),'1');
  await page.locator('#cs-name').fill(' ЗАЩИТА   поверхностей ');
  await page.locator('#cs-add').click();
  assert.match(await page.locator('#cs-status').innerText(),/уже есть/);
  assert.deepEqual(await api.read(),api.initial);
  await widths(page,'#studio-construction');
  const revision = api.initial.revision;
  await addSetting(page,'','Фасады',revision+1);
  const group = (await api.read()).prefs.constructionStages.at(-1);
  assert.deepEqual(group,{name:'Фасады',items:[]});
  const firstForm = await openForm(page,'first');
  assert.ok(await firstForm.locator('option[value="14 · Фасады"]').count());
  // An unconfirmed invoice may still refer to the parent after its first child
  // is added. Restore it even when the estimate read finishes after the form.
  await page.evaluate(()=>{
    sessionStorage.setItem('arhittek_invoice_pending_v1:admin:first',JSON.stringify({
      version:1,id:'30000000-0000-4000-8000-000000000001',budgetExpense:false,
      payload:{project_id:'first',number:'Черновик',invoice_date:'2026-01-03',category:'14 · Фасады',
        amount:100,item_type:'Материал',paid_by_client:false,description:'',photo_url:''}
    }));
  });
  await settings(page);
  await addSetting(page,'14','Утепление фасада',revision+2);
  await addSetting(page,'1','Защитная сетка',revision+3);
  assert.match(await page.locator('#cs-status').innerText(),/1\.4 · Защитная сетка/);
  const saved = await api.read();
  assert.equal(saved.prefs.objectMarkup,12.5);
  assert.deepEqual(saved.prefs.constructionStages[13].items,['Утепление фасада']);
  assert.deepEqual(await api.add(14,'  УТЕПЛЕНИЕ  фасада  '),saved);
  assert.deepEqual(await api.add(null,'Фасады'),saved);
  assert.deepEqual(await page.evaluate(()=>__writes.filter(w=>['invoices','project_stages','construction_estimates','ledger_entries'].includes(w.table))),[]);
  await page.reload();
  await ready(page);
  await page.evaluate(()=>{openObjectView('first');switchObjTab('add');});
  await page.locator('#inv-cat-obj optgroup option[value="14.1 · Утепление фасада"]').waitFor({state:'attached'});
  assert.equal(await page.locator('#inv-cat-obj').inputValue(),'14 · Фасады');
  assert.equal(await page.locator('#inv-num-obj').inputValue(),'Черновик');
  assert.equal(await page.evaluate(()=>__db.invoices.length),1);
  await page.evaluate(()=>sessionStorage.removeItem('arhittek_invoice_pending_v1:admin:first'));
  for (const [project,type,value] of [['first','Материал',first],['second','Работа',child]]) {
    const select = await openForm(page,project);
    const options = await select.evaluate(el=>Array.from(el.options,o=>o.value));
    for (const label of [first,'1.4 · Защитная сетка',child,'__other__'])
      assert.equal(options.filter(v=>v===label).length,1,label);
    assert.equal(options.includes('Крепёж'),project==='first');
    assert.equal(await select.inputValue(),'');
    assert.match(await select.locator('optgroup').first().getAttribute('label'),/Подготовка/);
    if (project==='first') await widths(page,'.add-invoice-form');
    await select.selectOption(value);
    await page.locator('#inv-num-obj').fill(project);
    await page.locator('#inv-type-obj').selectOption(type);
    await page.locator('#inv-amount-obj').fill('175.50');
    await page.locator('#inv-budget-expense-obj').uncheck();
    await page.evaluate(()=>addInvoiceFromView());
    const invoice = await page.evaluate(id=>__db.invoices.find(i=>i.number===id),project);
    assert.equal(invoice?.category,value);
    assert.equal(invoice.item_type,type);
    assert.equal(invoice.project_id,project);
    await page.evaluate(id=>openInvoiceSheet(id),invoice.id);
    const edit = page.locator('#invSheet-default-stage');
    await edit.waitFor();
    assert.equal(await edit.inputValue(),value);
    if (project==='first') await widths(page,'#invoiceSheet');
    const next = value===first ? child : first;
    await edit.selectOption(next);
    assert.equal(await page.locator('#invSheet-category').inputValue(),next);
    await page.evaluate(()=>saveInvoiceSheet());
    await page.locator('#invoiceSheetOverlay').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(id=>__db.invoices.find(i=>i.id===id).category,invoice.id),next);
  }
  await page.evaluate(()=>{openObjectView('first');openInvoiceSheet('old');});
  await page.locator('#invSheet-default-stage').waitFor();
  assert.equal(await page.locator('#invSheet-category').inputValue(),'Крепёж');
  await page.evaluate(()=>closeInvoiceSheet());
  await strictEstimate(page);
  assert.equal(await page.evaluate(()=>__db.invoices.length),3);
  assert.deepEqual(await page.evaluate(()=>__writes.filter(w=>w.table==='ledger_entries'||w.rpc==='save_estimated_invoice')),[]);
  await page.context().close();
  await db.exec('reset role');
  await db.exec(api.migration);
  await db.exec("set role anon; set test.actor='staff'");
  assert.deepEqual(await api.read(),saved,'Reapplying the migration must preserve custom entries and revision');
  const staff = await fixture(browser,api,true,errors);
  const select = await openForm(staff,'second');
  await select.selectOption(child);
  assert.equal(await select.inputValue(),child);
  assert.equal(await staff.locator('#settingsBtn:visible').count(),0);
  assert.equal(await staff.locator('#cs-add:enabled').count(),0);
  await strictEstimate(staff);
  assert.equal(await staff.evaluate(()=>__reads.some(r=>r.table==='construction_estimates')),false);
  await staff.context().close();
  assert.deepEqual(errors,[]);
}

async function main() {
  const db = new PGlite();
  try {
    const api = await setup(db);
    const browser = await ({chromium,webkit})[engine].launch({headless:true,
      ...(engine==='chromium'?{executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']}: {})});
    try {await browserChecks(browser,db,api);} finally {await browser.close();}
    console.log('Default construction stages passed in '+engine+': SQL, owner, staff, settings, reload, invoices, work, estimates and five widths.');
  } finally {await db.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
