'use strict';
// The production shell and scheduler run unchanged. Only the data transport is simulated.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const engine = process.env.SITE_ENGINE || 'chromium';
const cases = [[320,568], [390,844], [430,932], [844,390], [1280,800]];
const A = '10000000-0000-4000-8000-000000000001';
const B = '10000000-0000-4000-8000-000000000002';
const title = 'Монтаж и проверка распределительного щита в техническом помещении первого этажа';

async function fixture(browser, staff = false) {
  const context = await browser.newContext({ viewport: {width: 390, height: 844}, serviceWorkers: 'block' });
  context.setDefaultTimeout(7500);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://app.test') {
      const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
        return route.fulfill({ path: file });
    }
    return route.fulfill({ body: '', contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript' });
  });
  const mock = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');
  await context.addInitScript({ content: 'if (window === window.top && location.hostname === "app.test") {\n' + mock + '\n}' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('https://app.test/');
  await page.waitForFunction(() => typeof loadAll === 'function' && state.financialDataReady && hasVerifiedAccess());
  await page.evaluate(async ({A,B,staff}) => {
    __db.employees.push({id:'foreman',name:'Прораб',role:'Прораб',active:true,can_see_construction:true});
    __db.projects = [
      {id:A,name:'Дом с гостевым флигелем и террасой возле центрального парка',category_id:'build',status_id:'active',employee_id:'foreman'},
      {id:B,name:'Квартира на набережной',category_id:'build',status_id:'active',employee_id:'architect'},
      {id:'other',name:'Архитектурный проект',category_id:'arch',status_id:'active',employee_id:'foreman'}
    ];
    __db.project_stages = [{id:'phase',name:'Приёмка скрытых работ',project_id:A,sort_order:0,done:false}];
    if (staff) {
      setSession({employeeId:'foreman',token:'test-staff',name:'Прораб'});
      await verifyCurrentEmployeeAccess();
    }
    await loadAll();
    const day = Date.parse(financeToday() + 'T00:00:00Z') / 86400000;
    __db.construction_schedules = [{project_id:B,revision:1,tasks:[
      {id:1,title:'Проверка труб',phase:'Инженерные сети',crew:'Сантехники',zone:'Санузел',
        start:day,end:day,pct:15,time:'11:00',prev:null,note:''}
    ]}];
    window.__saves = [];
    const rpc = sb.rpc.bind(sb);
    sb.rpc = async (name, args) => {
      if (name !== 'save_construction_schedule') return rpc(name, args);
      const {p_project_id:id, p_revision:version, p_tasks:tasks} = args;
      const records = __db.construction_schedules;
      const current = records.find(r => r.project_id === id);
      __saves.push({id,version});
      if (!canAccessConstructionProject(id)) return {data:null,error:{code:'42501'}};
      if ((current?.revision || 0) !== version) return {data:null,error:{code:'40001',message:'Concurrent edit'}};
      const next = {project_id:id, revision:version+1, tasks:JSON.parse(JSON.stringify(tasks))};
      if (current) Object.assign(current, next);
      else records.push(next);
      if (window.__loseResponse) {
        window.__loseResponse = false;
        return {data:null,error:{message:'Network response lost after commit'}};
      }
      return {data:next.revision,error:null};
    };
    openObjectView(A);
    __writes.length = 0;
  }, {A,B,staff});
  return {context, page, errors};
}

async function checkWidth(page, frame, form = false) {
  for (const [width, height] of cases) {
    await page.setViewportSize({width,height});
    await frame.locator('#workspace').evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
    const shell = await page.locator('#constructionScheduleFrame').boundingBox();
    assert.ok(shell && shell.x >= -1 && shell.x + shell.width <= width + 1 && shell.y >= -1 &&
      shell.y + shell.height <= height + 1, 'Frame outside viewport ' + width);
    const issues = await frame.locator('body').evaluate((body, form) => {
      const check = (node) => !node || node.scrollWidth > node.clientWidth+2 || Math.abs(node.scrollLeft)>1;
      const failed = [];
      if (check(document.documentElement) || check(body)) failed.push('page');
      if (form) {
        for (const sel of ['#modal', '#form', '#form .panelbody']) if (check(body.querySelector(sel))) failed.push(sel);
        for (const sel of ['#form [data-action=close]', '#save']) {
          const r = body.querySelector(sel).getBoundingClientRect();
          if (!r.width || !r.height || r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth+1)
            failed.push(sel);
        }
      }
      return failed;
    }, form);
    assert.deepEqual(issues, [], 'Layout at ' + width + '×' + height + ', form=' + form + ': ' + issues);
  }
}

async function checkEntry(page) {
  const entry = page.locator('#view-object #objScheduleBtn');
  assert.equal(await page.locator('#constructionScheduleAll, #objTabs #objScheduleBtn').count(), 0);
  assert.equal(await page.getByText('Общий график', {exact:true}).count(), 0);
  assert.equal(await entry.count(), 1);
  assert.match(await entry.textContent(), /График работ/);
  for (const [width,height] of cases) {
    await page.setViewportSize({width,height});
    // Measure before clicking. Playwright would otherwise scroll a hidden tab into view.
    const position = await entry.evaluate(async button => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const {top,bottom,left,right,width,height} = button.getBoundingClientRect();
      const summary = document.getElementById('objSummary');
      return {
        aboveSummary: !!(button.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING),
        inside: width > 0 && height > 0 && left >= -1 && top >= -1 &&
          right <= innerWidth+1 && bottom <= innerHeight+1,
        reachable: button.contains(document.elementFromPoint(left+width/2,top+height/2))
      };
    });
    assert.deepEqual(position, {aboveSummary:true,inside:true,reachable:true}, 'Schedule entry at ' + width + '×' + height);
  }
  await page.setViewportSize({width:390,height:844});
}

async function open(page, id = A) {
  assert.equal(await page.evaluate(() => currentObjectId), id);
  const name = await page.locator('#objTitle').textContent();
  await page.locator('#view-object #objScheduleBtn').click();
  const frame = page.frameLocator('#constructionScheduleFrame');
  await frame.locator('#workspace .toolbar').waitFor();
  assert.ok((await frame.locator('#projectName').textContent()).includes(name));
  assert.equal(await frame.locator('#projectFilter, header select').count(), 0);
  assert.equal(await frame.getByText('Все объекты', {exact:true}).count(), 0);
  return frame;
}

async function switchObject(page, frame, id) {
  await frame.locator('[data-action=exit]').click();
  await page.locator('#constructionScheduleFrame').waitFor({state:'detached'});
  await page.locator('#objBack').click();
  await page.locator('#view-construction.active').waitFor();
  assert.equal(await page.locator('#constructionScheduleAll').count(), 0);
  await page.evaluate(id => openObjectView(id), id);
  return open(page, id);
}

async function main() {
  assert.ok(engine === 'webkit' || engine === 'chromium');
  const browser = await (engine === 'webkit' ? webkit : chromium).launch({
    headless:true, ...(engine === 'chromium' ? {executablePath:process.env.BROWSER_EXECUTABLE || undefined,
      args:['--no-sandbox','--disable-dev-shm-usage']} : {})
  });
  try {
    const {page,errors,context} = await fixture(browser);
    const record = (id = A) => page.evaluate(id => __db.construction_schedules.find(r => r.project_id === id), id);
    const beforeB = await record(B);
    await checkEntry(page);
    let frame = await open(page);
    const f = sel => frame.locator(sel);
    const field = name => f('#form [name="' + name + '"]');
    const view = mode => f('.tabs [data-view="' + mode + '"]').click();
    const edit = () => f('button[data-edit]:visible').filter({hasText:title}).first().click();
    const saved = () => f('#form').waitFor({state:'hidden'});
    assert.equal(await record(), undefined, 'Opening the schedule must not create data');
    assert.equal(await f('button[data-edit]:visible').count(), 0, 'No demo or foreign tasks');
    await f('.new[data-action=add]').click();
    assert.equal(await f('select[name=site]:enabled').count(), 0);
    await field('title').fill(title);
    assert.ok((await f('#phaseNames option').evaluateAll(nodes => nodes.map(n => n.value))).includes('Приёмка скрытых работ'));
    await field('crew').fill('Сантехники');
    await f('#effects').getByText(/Квартира на набережной/).waitFor();
    await field('crew').fill('Электрики');
    await f('#effects .bad').waitFor({state:'hidden'});
    await field('zone').fill('Щитовая');
    await field('duration').fill('2');
    await field('note').fill('Кабель ПВС <test> & вводной автомат');
    assert.equal(await field('start').inputValue(), await page.evaluate(() => financeToday()));
    await checkWidth(page, frame, true);
    await f('#save').click();
    await saved();
    const added = await record();
    assert.equal(added.revision, 1);
    assert.equal(added.tasks.length, 1);
    assert.equal(added.tasks[0].title, title);
    assert.equal(added.tasks[0].end - added.tasks[0].start, 1);
    assert.equal(added.tasks[0].note, 'Кабель ПВС <test> & вводной автомат');
    assert.equal(await f('#workspace test').count(), 0);
    for (const mode of ['calendar', 'phases', 'gantt']) {
      await view(mode);
      await f('button[data-edit]:visible').filter({hasText:title}).first().waitFor();
      assert.equal(await f('#workspace').getByText('Проверка труб').count(), 0);
      await checkWidth(page, frame);
    }
    await edit();
    await field('duration').fill('3');
    await page.evaluate(() => {window.__loseResponse = true;});
    await f('#save').click();
    await saved();
    assert.equal((await record()).tasks[0].end - added.tasks[0].start, 2);
    assert.equal((await record()).revision, 2, 'Lost response must not be committed twice');
    frame = await switchObject(page,frame,B);
    await view('gantt');
    await f('button[data-edit]:visible').filter({hasText:'Проверка труб'}).first().waitFor();
    assert.equal(await f('button[data-edit]:visible').filter({hasText:title}).count(), 0);
    frame = await switchObject(page,frame,A);
    await edit();
    assert.equal(await field('duration').inputValue(), '3');
    await f('[data-action=delete]').click();
    await f('#question [data-action=yes]').click();
    await saved();
    assert.deepEqual((await record()).tasks, []);
    assert.deepEqual(await record(B), beforeB, 'Other sites must remain unchanged');
    assert.deepEqual(await page.evaluate(() => __saves.map(s => s.id)), [A,A,A]);
    assert.deepEqual(await page.evaluate(() => __writes.filter(r => ['invoices','ledger_entries','project_stages'].includes(r.table))), []);
    // The same card becomes read-only on completion, even for the owner.
    await page.evaluate(id => {state.projects.find(p => p.id===id).status_id='done';}, B);
    frame = await switchObject(page,frame,B);
    assert.equal(await f('[data-action=add]:enabled').count(), 0);
    await f('button[data-edit]:visible').filter({hasText:'Проверка труб'}).first().click();
    await f('#modal[open]').waitFor();
    assert.equal(await f('#form, #save, [data-action=delete]').count(), 0);
    await f('#modal [data-action=close]').click();
    assert.deepEqual(await record(B), beforeB);
    // A concurrent edit to the same task may never be silently overwritten.
    await page.evaluate(id => {state.projects.find(p => p.id===id).status_id='active';}, B);
    frame = await switchObject(page,frame,B);
    await f('button[data-edit]:visible').filter({hasText:'Проверка труб'}).first().click();
    await field('note').fill('Мои правки');
    await page.evaluate(id => {
      const current = __db.construction_schedules.find(r => r.project_id === id);
      current.revision++;
      current.tasks[0].note = 'Правки второго сотрудника';
    }, B);
    await f('#save').click();
    await f('#writeError').waitFor();
    assert.equal((await record(B)).tasks[0].note, 'Правки второго сотрудника');
    assert.equal(await field('note').inputValue(), 'Мои правки');
    assert.deepEqual(errors, []);
    await context.close();

    const staff = await fixture(browser, true);
    await checkEntry(staff.page);
    await staff.page.evaluate(id => openObjectView(id), B);
    assert.equal(await staff.page.evaluate(() => currentObjectId), A, 'A foreman cannot open another crew’s site');
    frame = await open(staff.page);
    await f('.new[data-action=add]').click();
    await field('crew').fill('Сантехники');
    assert.equal(await f('body').getByText(/Квартира на набережной|Проверка труб/).count(), 0);
    assert.equal(await staff.page.evaluate(() => __saves.length), 0);
    await staff.page.evaluate(() => revokeVerifiedAccess());
    await staff.page.locator('#constructionScheduleFrame').waitFor({state:'detached'});
    assert.deepEqual(staff.errors, []);
    await staff.context.close();
    console.log('Schedule checks passed in ' + engine + ': create, reopen, edit, cross-site crew conflict, lost response, stale version, delete, two projects, two sessions and ' + cases.length + ' viewports.');
  } finally { await browser.close(); }
}

main().catch(e => {console.error(e);process.exitCode = 1;});
