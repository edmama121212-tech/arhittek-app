'use strict';
// Run the shipped application. Only its network transport is replaced.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const engine = process.env.SITE_ENGINE || 'chromium';
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const viewports = [[320,568], [390,844], [430,932], [844,390], [1280,800]];
const ids = {
  a:'10000000-0000-4000-8000-000000000001', b:'10000000-0000-4000-8000-000000000002',
  assigned:'20000000-0000-4000-8000-000000000001', pending:'20000000-0000-4000-8000-000000000002'
};

function install({a, b, assigned, pending}, staff) {
  __db.employees.push({id:'foreman',name:'Прораб',role:'Прораб',active:true,can_see_construction:true});
  if (staff) localStorage.setItem('arhittek_session',JSON.stringify({
    employeeId:'foreman',token:'test-staff',name:'Прораб',createdAt:Date.now()
  }));
  __db.projects = [
    {id:a,name:'Квартира',category_id:'build',status_id:'active',employee_id:'foreman'},
    {id:b,name:'Дом',category_id:'build',status_id:'active',employee_id:'architect'}
  ];
  __db.invoices = [
    {id:assigned,project_id:a,number:'Накладная 1',description:'Газоблок',item_type:'Материал',amount:120.05,invoice_date:'2026-01-02'},
    {id:pending,project_id:a,number:'Накладная 2',description:'Длинное описание '.repeat(15)+'<check>',item_type:'Материал',amount:80.15,invoice_date:'2026-01-03'}
  ];
  __db.construction_estimates = JSON.parse(sessionStorage.getItem('mockEstimates')) || [
    {project_id:a,revision:1,document:{rows:[
      {id:'1.1',name:'Кладка',group:'Перегородки',materials:100,works:200,keywords:['Газоблок']},
      {id:'2.1',name:'Грунт',group:'Стены',materials:500,works:700,keywords:[]},
      {id:'reserve',name:'Непредвиденные расходы',group:'Непредвиденные расходы',materials:100,works:0,keywords:[]}
    ],allocations:{['i:'+assigned]:[{id:'1.1',amount:12005,kind:'materials'}]},progress:{}}},
    {project_id:b,revision:1,document:{rows:[
      {id:'1.1',name:'Доставка',group:'Другой объект',materials:987,works:12,keywords:[]}
    ],allocations:{},progress:{}}}
  ];
  __db.construction_schedules = [{project_id:a,revision:1,tasks:[
    {id:101,title:'Кладка блоков',phase:'Перегородки',crew:'Монтажники',zone:'Кухня',start:20700,end:20705,pct:15,time:'11:00',prev:null,note:''}
  ]}];
  const db = window.supabase.createClient();
  const rpc = db.rpc.bind(db);
  window.__saves = [];
  window.__invoiceSaves = [];
  db.rpc = async (name, args) => {
    if (['construction_estimate_stages','construction_invoice_stage','save_estimated_invoice'].includes(name)) {
      const id = args.p_project_id || args.p_invoice?.project_id;
      const current = __db.construction_estimates.find(r=>r.project_id===id);
      if (!current || !canAccessConstructionProject(id)) return {data:null,error:{code:'42501'}};
      const document = current.document;
      if (name==='construction_estimate_stages') {
        return {data:document.rows.map(({id,name,group})=>({id,name,group})),error:null};
      }
      const key = 'i:'+args.p_id;
      if (name==='construction_invoice_stage') {
        const parts = document.allocations[key] || [];
        return {data:parts.length>1 ? {split:true} : parts.length ? {id:parts[0].id} : {},error:null};
      }
      __invoiceSaves.push(args);
      if (!document.rows.some(row=>row.id===args.p_row_id)) return {data:null,error:{code:'22023'}};
      const {payment_date,...payload} = args.p_invoice;
      const invoice = {id:args.p_id,...payload};
      const previous = __db.invoices.find(row=>row.id===args.p_id && row.project_id===id);
      if (args.p_mode==='edit' && previous) Object.assign(previous,invoice);
      else if (args.p_mode==='insert' && !previous) __db.invoices.push(invoice);
      else return {data:null,error:{code:'22023'}};
      document.allocations[key] = [{id:args.p_row_id,amount:Math.round(invoice.amount*100),
        kind:invoice.item_type==='Работа'?'works':'materials'}];
      current.revision++;
      return {data:invoice,error:null};
    }
    if (name !== 'save_construction_estimate') return rpc(name,args);
    const {p_project_id:id, p_revision:revision, p_document:doc} = args;
    __saves.push({id,revision});
    if (!isOwner() || !canAccessConstructionProject(id)) return {data:null,error:{code:'42501'}};
    const rows = __db.construction_estimates;
    const current = rows.find(row=>row.project_id === id);
    if ((current?.revision || 0) !== revision) return {data:null,error:{code:'40001'}};
    const next = {project_id:id,revision:revision+1,document:JSON.parse(JSON.stringify(doc))};
    if (current) Object.assign(current,next);
    else rows.push(next);
    sessionStorage.setItem('mockEstimates',JSON.stringify(rows));
    if (window.__loseResponse) {
      window.__loseResponse = false;
      return {data:null,error:{message:'Lost response'}};
    }
    return {data:next.revision,error:null};
  };
}

async function fixture(browser,staff=false) {
  const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  context.setDefaultTimeout(7500);
  await context.route('**/*',route=>{
    const url = new URL(route.request().url());
    if(url.hostname==='cdn.jsdelivr.net' && url.pathname.endsWith('/xlsx.full.min.js'))
      return route.fulfill({path:require.resolve('xlsx/dist/xlsx.full.min.js')});
    if (url.origin === 'https://app.test') {
      const file = path.resolve(root, '.'+(url.pathname === '/' ? '/index.html' : url.pathname));
      if (file.startsWith(root+path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
        return route.fulfill({path:file});
    }
    return route.fulfill({body:'',contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript'});
  });
  const mock = fs.readFileSync(path.join(__dirname,'mock.js'),'utf8');
  await context.addInitScript({content:'if(window === window.top && location.hostname === "app.test"){\n'+mock+
    '\n('+install.toString()+')('+JSON.stringify(ids)+','+staff+');\n}'});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('https://app.test/');
  await page.waitForFunction(()=>typeof loadAll==='function' && state.financialDataReady && hasVerifiedAccess());
  await page.evaluate(id=>openObjectView(id),ids.a);
  await page.locator('#view-object.active #objTitle').waitFor();
  assert.equal(await page.evaluate(()=>isOwner()),!staff);
  assert.equal(await page.evaluate(()=>currentObjectId),ids.a);
  return {context,page,errors};
}

async function checkWidths(page,selector) {
  const area = page.locator(selector);
  await area.waitFor();
  for (const [width,height] of viewports) {
    await page.setViewportSize({width,height});
    const issues = await area.evaluate(async box=>{
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const result = [];
      const bounds = box.getBoundingClientRect();
      if (bounds.left < -1 || bounds.right > innerWidth+1 || !bounds.width) result.push('bounds');
      if (box.matches('dialog') && (bounds.top < -1 || bounds.bottom > innerHeight + 1)) result.push('height');
      for (const el of [document.documentElement,box,...box.querySelectorAll('form,fieldset,.ec-content')]) {
        el.scrollLeft = 100;
        if (el.scrollWidth>el.clientWidth+2 || Math.abs(el.scrollLeft)>1) result.push(el.id||el.tagName);
        el.scrollLeft = 0;
      }
      const controls = [];
      for (const el of box.querySelectorAll('input,select,button,textarea')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (r.left < bounds.left-1 || r.right > bounds.right+1) result.push(el.outerHTML.slice(0,75));
        // A scrolled-away field can extend geometrically behind a pinned footer.
        // Compare controls inside each clipping container, including off-screen siblings.
        const area=el.closest('.ec-content,.ec-list');
        if (controls.some(({s,parent})=>parent===area && s.left<r.right-1 && s.right>r.left+1 && s.top<r.bottom-1 && s.bottom>r.top+1))
          result.push('Overlap: '+el.outerHTML.slice(0,75));
        if (box.matches('dialog') && !area && (r.top<bounds.top-1 || r.bottom>bounds.bottom+1))
          result.push('Outside dialog: '+el.outerHTML.slice(0,75));
        controls.push({s:r,parent:area});
      }
      return result;
    });
    assert.deepEqual(issues,[],engine+' '+selector+' at '+width+'×'+height+': '+issues.join(', '));
  }
}

async function checkStagePicker(page) {
  await page.locator('#objTabs').getByText(/Добавить/).click();
  const select = page.locator('select#inv-estimate-obj');
  await select.waitFor();
  await page.waitForFunction(()=>document.querySelector('#inv-estimate-obj')?.options?.length>=3);
  const options = await select.evaluate(el=>Array.from(el.options,o=>[o.value,o.textContent]));
  assert.deepEqual(options.map(([value])=>value),['','1.1','2.1','reserve']);
  assert.match(options[1][1],/Кладка/);
  assert.match(options[2][1],/Грунт/);
  assert.equal(options[3][1],'Непредвиденные расходы');
  assert.doesNotMatch(options.flat().join(' '),/другое|вне сметы|_extra|другой объект/i);
  assert.equal(await select.inputValue(),'');
  assert.equal(await page.locator('#inv-cat-obj:visible,#inv-cat-obj-custom:visible').count(),0);
  await checkWidths(page,'#ecNewInvoice');
  await page.locator('#inv-num-obj').fill('Документ 3');
  await page.locator('#inv-amount-obj').fill('40.25');
  const budget = page.locator('#inv-budget-expense-obj');
  if (await budget.count()) await budget.uncheck();
  for (const kind of ['Материал','Работа']) {
    await page.locator('#inv-type-obj').selectOption(kind);
    await page.evaluate(()=>addInvoiceFromView());
    assert.equal(await page.evaluate(()=>__db.invoices.length),2,'Missing estimate stage must block '+kind);
  }
  assert.equal(await page.evaluate(()=>__invoiceSaves.length),0,'Empty stage must be caught before saving');
  await select.evaluate(el=>el.add(new Option('Вручную','__other__')));
  await select.selectOption('__other__');
  await page.evaluate(()=>addInvoiceFromView());
  assert.equal(await page.evaluate(()=>__db.invoices.length),2,'Unknown stage must be rejected');
  assert.equal(await page.evaluate(()=>__invoiceSaves.length),0,'Reject a fabricated option before saving');
  await select.evaluate(el=>el.querySelector('option[value="__other__"]')?.remove());
  await select.selectOption('reserve');
  assert.equal(await select.inputValue(),'reserve');
  await page.evaluate(()=>addInvoiceFromView());
  const {count,request,parts,writes} = await page.evaluate(()=>{
    const request = __invoiceSaves.at(-1);
    return {count:__db.invoices.length,request,parts:__db.construction_estimates[0].document.allocations['i:'+request?.p_id],
      writes:__writes.filter(w=>['invoices','ledger_entries'].includes(w.table))};
  });
  assert.equal(count,3);
  assert.equal(request.p_mode,'insert');
  assert.equal(request.p_row_id,'reserve');
  assert.equal(request.p_invoice.project_id,ids.a);
  assert.deepEqual(parts,[{id:'reserve',amount:4025,kind:'works'}]);
  assert.deepEqual(writes,[],'No second write of the invoice or payment');

  await page.locator('#objTabs').getByText(/Работы/).click();
  await page.locator('#objInvList .inv-row').filter({hasText:'Документ 3'}).click();
  const edit = page.locator('#invSheet-estimate');
  await edit.waitFor();
  await page.waitForFunction(()=>document.querySelector('#ecEditInvoice select')?.value==='reserve');
  assert.deepEqual(await edit.evaluate(el=>Array.from(el.options,o=>o.value).filter(Boolean)),['1.1','2.1','reserve']);
  await edit.selectOption('1.1');
  await page.evaluate(()=>saveInvoiceSheet());
  await page.locator('#invoiceSheetOverlay').waitFor({state:'hidden'});
  const edited = await page.evaluate(()=>__invoiceSaves.at(-1));
  assert.equal(edited.p_id,request.p_id);
  assert.equal(edited.p_mode,'edit');
  assert.equal(edited.p_row_id,'1.1');
  assert.equal(await page.evaluate(()=>__db.invoices.length),3);
  await page.locator('#objTabs').getByText(/Добавить/).click();
  await page.locator('#inv-type-obj').selectOption('Материал');
  await page.locator('#inv-num-obj').fill('Документ резерв');
  await page.locator('#inv-amount-obj').fill('25.25');
  if(await page.locator('#inv-budget-expense-obj').count())await page.locator('#inv-budget-expense-obj').uncheck();
  await page.locator('#inv-estimate-obj').selectOption('reserve');
  await page.evaluate(()=>addInvoiceFromView());
  const material=await page.evaluate(()=>{const r=__invoiceSaves.at(-1);return {request:r,parts:__db.construction_estimates[0].document.allocations['i:'+r.p_id],count:__db.invoices.length}});
  assert.equal(material.count,4,'Second expense not saved: '+JSON.stringify(material)+' '+await page.locator('body').innerText().then(x=>x.slice(-1000)));
  assert.equal(material.request.p_row_id,'reserve');
  assert.deepEqual(material.parts,[{id:'reserve',amount:2525,kind:'materials'}]);
}

async function main(){
  const browser = await ({chromium,webkit})[engine].launch({headless:true,
    ...(engine==='chromium'?{executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--disable-dev-shm-usage']}: {})});
  try {
    const {page,context,errors}=await fixture(browser);
    const record = (id=ids.a)=>page.evaluate(id=>__db.construction_estimates.find(r=>r.project_id===id),id);
    const summary = page.locator('#estimateControl');
    const dialog = page.locator('dialog#estimateDialog[open]');
    const group = summary.locator('[data-ec-group]').filter({hasText:'Перегородки'});
    const expand = async () => {
      await summary.locator('[data-ec-toggle]').waitFor();
      if (!await group.isVisible()) await summary.locator('[data-ec-toggle]').click();
      await group.waitFor();
    };
    const foreign = await record(ids.b);
    assert.equal((await record()).revision,1);
    await expand();
    const metrics=(await summary.locator('.ec-metrics').innerText()).replace(/\s/g,'');
    assert.match(metrics,/Остатокповсейсмете1399[,.]80₽/);
    assert.equal(await summary.locator('.ec-metrics>div').count(),3);
    assert.equal(await summary.getByText('Другой объект').count(),0);
    assert.match((await group.innerText()).replace(/\s/g,''),/120[,.]05/);
    await group.click();
    await summary.locator('.ec-leaf summary').first().click();
    assert.match((await summary.innerText()).replace(/\s/g,''),/Перерасход20[,.]05/);
    await checkWidths(page,'#estimateControl');
    await summary.locator('[data-ec-import]').click();
    const XLSX = require('xlsx');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
      ['Этап','Материалы','Работы'], ['Новая отделка',200,300.55]
    ]),'Смета');
    await dialog.locator('input[type=file]').setInputFiles({name:'plan.xlsx',
      mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'})});
    await dialog.locator('[data-preview]').getByText('Новая отделка').waitFor();
    assert.match(await dialog.innerText(),/500[,.]55/);
    await checkWidths(page,'#estimateDialog[open]');
    await dialog.locator('[data-close]').click();
    assert.equal((await record()).revision,1,'Cancelled preview must not modify the plan');
    await summary.locator('[data-ec-progress]:visible').first().click();
    await checkWidths(page,'#estimateDialog[open]');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await summary.locator('[data-ec-pending]').click();
    await page.locator('[data-ec-edit="i:'+ids.pending+'"]:visible').first().click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('check').count(),0);
    const stages = dialog.locator('select[data-ec-stage]');
    const amounts = dialog.locator('input[data-ec-amount]');
    await stages.first().selectOption('1.1');
    await amounts.first().fill('30.05');
    await dialog.locator('[data-ec-add]').click();
    await stages.nth(1).selectOption('2.1');
    await amounts.nth(1).fill('50.11');
    await checkWidths(page,'#estimateDialog[open]');
    await dialog.locator('[data-ec-save]').click();
    assert.equal((await record()).revision,1,'Must reject allocation exceeding invoice by one kopek');
    assert.equal(await dialog.isVisible(),true);
    await amounts.nth(1).fill('50.10');
    await page.evaluate(()=>{window.__loseResponse=true;});
    await dialog.locator('[data-ec-save]').click();
    await dialog.waitFor({state:'hidden'});
    const saved=await record();
    assert.equal(saved.revision,2);
    assert.equal(await page.evaluate(()=>__saves.length),1,'No duplicate request after a lost response');
    assert.deepEqual(saved.document.allocations['i:'+ids.pending],[
      {id:'1.1',amount:3005,kind:'materials'},{id:'2.1',amount:5010,kind:'materials'}
    ]);
    assert.deepEqual(await record(ids.b),foreign);
    assert.deepEqual(await page.evaluate(()=>__writes.filter(w=>['invoices','ledger_entries','construction_schedules'].includes(w.table))),[]);
    await page.waitForFunction(id=>JSON.parse(sessionStorage.getItem('arhittek_ui_route_v1'))?.objectId===id,ids.a);
    await page.reload();
    await page.locator('#view-object.active').waitFor();
    await expand();
    assert.deepEqual(await record(),saved);
    assert.match((await group.innerText()).replace(/\s/g,''),/150[,.]1/);
    await group.click();
    const progress = summary.locator('[data-ec-progress]:visible').first();
    await progress.click();
    await dialog.locator('[data-task="101"]').check();
    await dialog.locator('[data-ec-save]').click();
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual((await record()).document.progress['Перегородки'].taskIds,[101]);
    assert.match(await summary.innerText(),/Кладка блоков.*15%/);
    await progress.click();
    await dialog.locator('[data-closed]').check();
    await page.evaluate(()=>{__db.construction_estimates[0].revision++;});
    await dialog.locator('[data-ec-save]').click();
    await dialog.getByRole('alert').filter({hasText:/изменилась/}).waitFor();
    assert.equal((await record()).document.progress['Перегородки'].closed,false);
    await dialog.locator('[data-close]').click();
    await checkStagePicker(page);
    await expand();
    const reserveGroup=summary.locator('[data-ec-group]').filter({hasText:'Непредвиденные расходы'});
    await reserveGroup.waitFor();
    assert.match((await reserveGroup.innerText()).replace(/\s/g,''),/Остаток74[,.]75/);
    assert.doesNotMatch(await reserveGroup.innerText(),/Превышение внутри этапа/);
    const beforeOrder=await record();
    await summary.locator('[data-ec-order]').click();
    await checkWidths(page,'#estimateDialog[open]');
    await dialog.locator('[data-ec-position="2"]').selectOption('0');
    await dialog.locator('[data-close]').click();
    assert.deepEqual(await record(),beforeOrder,'Cancelled order must not modify the estimate');
    await summary.locator('[data-ec-order]').click();
    await dialog.locator('[data-ec-position="2"]').selectOption('0');
    await dialog.locator('[data-ec-save]').click();
    await dialog.waitFor({state:'hidden'});
    const ordered=await record();
    assert.equal(ordered.revision,beforeOrder.revision+1);
    assert.deepEqual([...new Set(ordered.document.rows.map(row=>row.group))],['Непредвиденные расходы','Перегородки','Стены']);
    assert.deepEqual(ordered.document.allocations,beforeOrder.document.allocations);
    assert.deepEqual(ordered.document.progress,beforeOrder.document.progress);
    assert.match(await summary.locator('[data-ec-group]').first().innerText(),/Непредвиденные расходы/);
    await page.reload();
    await page.locator('#view-object.active').waitFor();
    await expand();
    assert.match(await summary.locator('[data-ec-group]').first().innerText(),/Непредвиденные расходы/);
    await page.evaluate(id=>openObjectView(id),ids.b);
    await summary.locator('[data-ec-toggle]').waitFor();
    if (!await summary.locator('[data-ec-group]').first().isVisible()) await summary.locator('[data-ec-toggle]').click();
    await summary.locator('[data-ec-group]').filter({hasText:'Другой объект'}).waitFor();
    assert.doesNotMatch(await summary.innerText(),/Перегородки|Непредвиденные расходы.*100/);
    await page.locator('#objTabs').getByText(/Добавить/).click();
    await page.locator('#inv-estimate-obj').waitFor();
    assert.equal(await page.locator('#inv-estimate-obj option[value="reserve"]').count(),0);
    assert.deepEqual(errors,[]);
    await context.close();
    const staff=await fixture(browser,true);
    assert.equal(await staff.page.locator('#estimateControl:visible').count(),0);
    await checkStagePicker(staff.page);
    assert.equal(await staff.page.evaluate(()=>__reads.some(r=>r.table==='construction_estimates')),false);
    assert.deepEqual(staff.errors,[]);
    await staff.context.close();
    console.log('Estimate UI passed in '+engine+': Excel, split, rounding, reload, concurrency, schedule, role-specific invoice stages and '+viewports.length+' viewports.');
  } finally { await browser.close(); }
}

main().catch(e=>{console.error(e);process.exitCode=1;});
