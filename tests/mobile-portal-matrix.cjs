const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices, webkit } = require('playwright');

const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const { validateSnapshot } = require(path.join(root, 'client-portal.js'));
// Route fixtures only, with outgoing network access disabled in both browser engines.
const portalOrigin = 'https://127.0.0.1:8809';
const portalUrl = `${portalOrigin}/arhittek-app/client-portal.html`;
const apiPath = '/functions/v1/construction-client-portal/';
const apiOrigin = 'https://chbkkoxwzpaghanofvqk.supabase.co';
const token = 'a'.repeat(64);
const scope = '10000000-0000-4000-8000-000000000001';
const invoiceId = '10000000-0000-4000-8000-000000000002';
const ownerSession = 'matrix-owner-preview-session-0123456789';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEklEQVR4nGOYt2jmpw9PGVAoAI3MDeEmHT0LAAAAAElFTkSuQmCC', 'base64');
const documentName = 'Накладная-на-материалы-и-комплектующие-для-завершения-строительных-работ.png';
const profiles = [
  { width: 320, height: 568, mode: 'touch' },
  { width: 375, height: 667, mode: 'touch' },
  { width: 390, height: 844, mode: 'touch' },
  { width: 430, height: 932, mode: 'touch' },
  { width: 844, height: 390, mode: 'touch' },
  { width: 1280, height: 800, mode: 'desktop' }
];

function snapshot() {
  const bill = {
    id: invoiceId, scope_ref: scope, number: 'Н-101026-'.repeat(6), date: '2025-01-15', created_on: '2025-01-16', kind: 'Материал',
    title: 'Чистовые материалы для гостиной и прихожей', amount_kopeks: 90000000, net_amount_kopeks: 90000000,
    credit_kopeks: 0, company_paid_kopeks: 1000000, direct_paid_kopeks: 0, overpaid_kopeks: 0,
    documents: [{id: 'image-1', scope_ref: scope, invoice_id: invoiceId, name: documentName, media_type: 'image/png', size_bytes: image.length}]
  };
  const work = {
    ...bill, id: 'work-1', number: 'Р-1', kind: 'Работа', title: 'Монтаж перегородок',
    date: '2025-01-16', document_date_missing: true, documents: []
  };
  const noFile = {
    ...bill, id: 'invoice-2', number: '', date: '2025-01-16', document_date_missing: true, title: 'Смета без вложения',
    amount_kopeks: 0, net_amount_kopeks: 0, company_paid_kopeks: 0, documents: []
  };
  return validateSnapshot({
    schema_version: 2, scope: 'construction_client_readonly', complete: true, generated_at: new Date().toISOString(), access_expires_at: null,
    project: {reference: scope, name: 'Ремонт квартиры с перепланировкой прихожей и гостиной', address: 'Грозный, тестовый адрес объекта', status: 'В работе'},
    pricing: {terms_confirmed: false, fee_basis: 'actual_cost_markup', fee_rate_bps: 1500, fee_mode: 'on_top', cost_facts_complete: false, confirmed_cost_base_kopeks: null, fee_total_kopeks: null, chargeable_cost_total_kopeks: null},
    cash: {classification_ok: true, received_kopeks: 910000000000, direct_paid_kopeks: 0, company_spent_kopeks: 2000000, fee_allocated_kopeks: 0, refunded_kopeks: 0, held_kopeks: 909998000000, accountable_outstanding_kopeks: 0},
    accounting: {received_kopeks: 910000000000, spent_kopeks: 2000000, remaining_kopeks: 909998000000, fee_from_budget_kopeks: 0, fee_paid_kopeks: 600000, fee_agreed_kopeks: 27000000, fee_remaining_kopeks: 26400000},
    stages: [{id: 'stage-1', scope_ref: scope, name: 'Подготовка и проверка документации', status: 'planned', due_date: '2025-01-31', completed_at: null}],
    work_items: [], invoices: [bill, work, noFile], other_costs: [], refunds: [],
    receipts: [{id: 'receipt-1', scope_ref: scope, title: 'Пополнение бюджета', date: '2025-01-10', amount_kopeks: 910000000000}],
    row_counts: {stages: 1, work_items: 0, invoices: 3, documents: 1, other_costs: 0, receipts: 1, refunds: 0}
  });
}

const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Headers': 'content-type, authorization, x-owner-preview-session',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
};
const replies = {
  login: () => ({json: {access: token, expires_at: null, scope_ref: scope}}),
  snapshot: () => ({json: snapshot()}),
  discussion: () => ({json: []}),
  message: ({message_id,invoice_id,body}) => invoice_id === invoiceId ? {
    json: {id:message_id, invoice_id, body, role:'customer', created_at:new Date().toISOString()}
  } : {status: 403},
  logout: () => ({json: {ok: true}}),
  document: ({document_id}) => document_id === 'image-1' ? {body: image, contentType: 'image/png'} : {status: 403}
};
const fileTypes = {'.css':'text/css', '.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.png':'image/png'};

async function startPage(browser, profile, events) {
  const mobile = profile.mode === 'touch';
  const context = await browser.newContext({
    ...(mobile ? devices['iPhone 13'] : {}),
    viewport: {width: profile.width, height: profile.height},
    reducedMotion: 'reduce', offline: browser.browserType().name() === 'chromium', serviceWorkers: 'block', timezoneId: 'Europe/Moscow'
  });
  // WebKit's offline flag rejects even loopback navigation before routing.
  // Only the page-level fixtures below can reply. Block every unmatched request.
  await context.route('**/*',route => route.abort('blockedbyclient'));
  const page = await context.newPage();
  let authorized = false;
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => events.errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const address = new URL(request.url());
    if (address.protocol === 'blob:') return route.continue();
    if (address.origin === apiOrigin && address.pathname.startsWith(apiPath)) {
      if (request.method() === 'OPTIONS') return route.fulfill({status: 204, headers});
      const endpoint = path.basename(address.pathname);
      const owner = request.headers()['x-owner-preview-session'];
      events.calls.push({endpoint, bearer: request.headers().authorization, body: request.postData(), owner});
      if (endpoint === 'login') {
        const {login, password} = request.postDataJSON();
        authorized = login === 'matrix-fixture' && password === 'matrix-password' && !request.headers().authorization;
        return route.fulfill(authorized ? {...replies.login(), headers} : {status: 403, headers});
      }
      const isOwner = owner === ownerSession && ['snapshot','document'].includes(endpoint);
      if ((!authorized && !isOwner) || request.headers().authorization !== `Bearer ${token}` || !replies[endpoint]) {
        return route.fulfill({status: 403, headers});
      }
      const reply = events.replies?.[endpoint] || replies[endpoint];
      return route.fulfill({...reply(request.postDataJSON()), headers});
    }
    if (address.origin !== portalOrigin) return route.abort();
    if (address.pathname === '/owner-preview-fixture') return route.fulfill({contentType:'text/html',body:
      `<iframe id="owner-view" src="${portalUrl}?preview=1" style="width:100%;height:98vh;border:0"></iframe>`});
    const name = path.basename(address.pathname);
    const file = path.join(root, name);
    const contentType = fileTypes[path.extname(name)];
    if (contentType && fs.existsSync(file)) return route.fulfill({path: file, contentType});
    return route.fulfill({status: 404});
  });
  return {page, context};
}

async function assertFit(page, viewport, scene) {
  const size = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    scale: visualViewport.scale
  }));
  assert.equal(size.width, viewport, `${scene} layout viewport`);
  assert(size.scroll <= size.width + 1, `${scene} spills horizontally: ${JSON.stringify(size)}`);
  assert.equal(size.scale, 1, `${scene} zoomed: ${JSON.stringify(size)}`);
}

async function touchGestures(context, page) {
  const cdp = await context.newCDPSession(page);
  const touch = (type, touchPoints = []) => cdp.send('Input.dispatchTouchEvent', {type,touchPoints});
  try {
    await touch('touchStart',[{x:145,y:188,id:1},{x:235,y:188,id:2}]);
    await touch('touchMove',[{x:98,y:188,id:1},{x:282,y:188,id:2}]);
    await touch('touchMove',[{x:49,y:188,id:1},{x:331,y:188,id:2}]);
    await touch('touchEnd');
    await assertFit(page, 390, 'two-finger pinch at summary');
    await touch('touchStart',[{x:190,y:660,id:1}]);
    for (const y of [600,530,455,380]) await touch('touchMove',[{x:190,y,id:1}]);
    await touch('touchEnd');
    await page.waitForFunction(() => scrollY > 30);
  } finally {
    await cdp.detach();
  }
}

async function checkProfile(browser, engine, profile) {
  const events = {calls: [], errors: []};
  const {page, context} = await startPage(browser, profile, events);
  const fit = scene => assertFit(page, profile.width, scene);
  try {
    await page.goto(portalUrl);
    await page.locator('#login-panel').waitFor();
    assert.deepEqual(events.calls, []);
    assert.equal(await page.locator('#portal-content').isVisible(), false);
    await fit('entry without credentials');

    await page.goto('about:blank');
    await page.goto(`${portalUrl}#access=${token}`);
    await page.locator('#login-panel').waitFor();
    assert.equal(new URL(page.url()).hash, '');
    assert.deepEqual(events.calls, []);
    assert.equal(await page.locator('#portal-content').isVisible(), false);

    await page.goto(`${portalUrl}?install=1`);
    assert(await page.locator('#install-panel').isVisible());
    assert.equal(await page.locator('#install-button').isVisible(), false);
    assert.deepEqual(events.calls, []);
    await fit('installer');
    await page.locator('#installer-login').click();
    await page.locator('#client-login-input').fill('matrix-fixture');
    const password = page.locator('#client-password-input');
    const eye = page.locator('#client-password-eye');
    await password.fill('matrix-password');
    assert.equal(await password.evaluate(input => getComputedStyle(input).fontSize), '16px');
    assert.equal(await password.getAttribute('type'), 'password');
    const hit = await eye.boundingBox();
    assert(hit && hit.width >= 44 && hit.height >= 44, 'Password toggle has a 44 px touch target');
    await eye.click();
    assert.equal(await password.getAttribute('type'), 'text');
    assert.equal(await password.inputValue(), 'matrix-password');
    await eye.click();
    assert.equal(await password.getAttribute('type'), 'password');
    await fit('login with focused password');
    await page.locator('#client-login-form button[type=submit]').click();
    await page.locator('#project-name').waitFor({state:'visible'});
    assert.equal(events.calls.filter(call => call.endpoint === 'snapshot').length, 1);
    await page.reload();
    await page.locator('#project-name').waitFor({state:'visible'});
    assert.equal(events.calls.filter(call => call.endpoint === 'login').length, 1);
    assert.equal(events.calls.filter(call => call.endpoint === 'snapshot').length, 2);
    assert.match(await page.locator('#money-content').textContent(), /Остаток бюджета/);
    const fee = page.locator('#money-content .budget-panel').filter({hasText:'Гонорар ARHITTEK'});
    assert.deepEqual((await fee.locator('.detail-row').allTextContents()).map(text=>text.replace(/\s/g,'')),[
      'Начислено270000₽','Выплачено6000₽','Осталосьвыплатить264000₽'
    ]);
    await fit('summary with large amounts');
    if (engine === 'chromium' && profile.width === 390) await touchGestures(context, page);

    assert.equal(events.calls.filter(call => call.endpoint === 'document').length,0,'Photos stay unloaded outside the invoice list');
    for (const [view, content] of [['documents','Накладная №'],['works','Добавлено в приложение'],['stages','Плановый срок'],['questions','Вопрос']]) {
      const section = page.locator(`[data-portal-section="${view}"]`);
      await page.locator(`[data-portal-view="${view}"]`).click();
      await section.waitFor({state:'visible'});
      assert((await section.innerText()).includes(content), `Missing ${content} in ${view}`);
      await fit(view);
    }

    await page.locator('[data-portal-view="documents"]').click();
    const summary = page.locator(`[data-invoice-open="${invoiceId}"]`);
    assert.equal(await summary.locator('time').innerText(),'15.01.2025');
    assert.doesNotMatch(await page.locator('#documents-content').innerText(),/Задать вопрос|Оплачено компанией/);
    assert.match(await page.locator('[data-invoice-open="invoice-2"]').innerText(),/Дата не указана/);
    const photo = page.locator('#documents-content [data-document="image-1"]');
    await photo.locator('img[src^="blob:"]').waitFor();
    await photo.click();
    await page.locator('#document-viewer[open] img').waitFor({state:'visible'});
    const close = page.locator('#document-viewer-close');
    const bounds = await close.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= profile.width + 1 && bounds.y >= 0 && bounds.y + bounds.height <= profile.height, 'Document close button is outside the viewport');
    assert.equal(await page.locator('#document-viewer-download').getAttribute('download'), documentName);
    await fit('document viewer');
    await close.click();
    await page.locator('#document-viewer').waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-portal-section="documents"]').isVisible(), true);
    await page.locator('[data-invoice-open="invoice-2"]').click();
    assert.match(await page.locator('#invoice-detail-content').innerText(),/Файл накладной пока не опубликован/);
    assert.match(await page.locator('#invoice-detail-content').innerText(),/Добавлено в приложение\s+16\.01\.2025/);
    await page.locator('#invoice-back').click();
    await summary.click();
    const details=page.locator('#invoice-detail-content');
    await details.waitFor();
    assert.match(await details.innerText(),/Добавлено в приложение\s+16\.01\.2025/);
    assert.match(await details.locator('.invoice-total-value').innerText(),/900\s000\s₽/);
    await fit('invoice detail with a long number and filename');
    await details.locator('[data-document="image-1"]').click();
    await page.locator('#document-viewer[open] img').waitFor();
    await close.click();
    assert(await details.isVisible());
    await page.locator('#invoice-question').click();
    const question = page.locator('#invoice-question-dialog[open]');
    await question.locator('textarea').fill('Когда была сделана эта закупка?');
    await fit('question in opened invoice');
    assert(await question.evaluate(dialog=>dialog.scrollWidth<=dialog.clientWidth+1));
    await question.getByRole('button',{name:'Отправить'}).click();
    await question.getByText('Сообщение отправлено.').waitFor();
    assert.equal(JSON.parse(events.calls.find(call=>call.endpoint==='message').body).invoice_id,invoiceId);
    await page.locator('#invoice-question-close').click();
    assert(await details.isVisible());
    await page.locator('#invoice-back').click();
    assert(await summary.isVisible());
    assert.equal(await summary.evaluate(element=>element===document.activeElement),true);
    assert(events.calls.filter(call => call.endpoint === 'document').length >= 3);
    assert(events.calls.filter(call => call.endpoint === 'document').every(call =>
      call.bearer === `Bearer ${token}` && JSON.parse(call.body).document_id === 'image-1'));

    await page.locator('#close-portal').click();
    await page.locator('#login-panel').waitFor({state:'visible'});
    assert.equal(await page.locator('#portal-content').isVisible(), false);
    assert.equal(await page.locator('img[src^="blob:"]').count(),0);
    assert.deepEqual(events.errors, []);
  } finally {
    await context.close();
  }
}

async function checkOwnerInvoicePreview(browser) {
  const events = {errors:[], calls:[]};
  const {page,context} = await startPage(browser,profiles[0],events);
  try {
    await page.goto(portalOrigin + '/owner-preview-fixture');
    const frame = page.frameLocator('#owner-view');
    await frame.getByText('Открываем предпросмотр').waitFor();
    assert.deepEqual(events.calls,[]);
    await page.evaluate(grant => document.querySelector('#owner-view').contentWindow.postMessage(grant,location.origin),{
      type:'arhittek-owner-preview', access:token, scopeRef:scope, ownerSession
    });
    await frame.locator('#project-name').waitFor();
    await frame.locator('[data-portal-view="documents"]').click();
    const photo = frame.locator('#documents-content [data-document="image-1"]');
    await photo.locator('img[src^="blob:"]').waitFor();
    await frame.locator(`[data-invoice-open="${invoiceId}"]`).click();
    assert(await frame.locator('#invoice-heading').isVisible());
    assert.equal(await frame.locator('#invoice-question').count(),0);
    await frame.locator('#invoice-detail-content [data-document="image-1"]').click();
    await frame.locator('#document-viewer[open] img').waitFor();
    await frame.locator('#document-viewer-close').click();
    await frame.locator('#invoice-back').click();
    assert(await photo.isVisible());
    assert(events.calls.length >= 3);
    assert(events.calls.every(call => call.bearer === `Bearer ${token}` && call.owner === ownerSession));
    assert.deepEqual(events.errors,[]);
  } finally {
    await context.close();
  }
}

async function checkDiscussionRecovery(browser) {
  const rows = new Map();
  const events = { errors: [], calls: [], replies: {
    snapshot() {
      const s = snapshot();
      Object.assign(s.accounting,{fee_paid_kopeks:27004000,fee_remaining_kopeks:0});
      s.stages[0].status = 'reported';
      return { json:validateSnapshot(s) };
    },
    discussion: () => ({ json:[...rows.values()] }),
    message({message_id:id,invoice_id,body}) {
      rows.set(id,{id,invoice_id,body,role:'customer',created_at:new Date().toISOString()});
      return { status:503 };
    }
  }};
  const { page,context } = await startPage(browser,profiles[0],events);
  const tab = name => page.locator('[data-portal-view="' + name + '"]').click();
  const visibility = hidden => page.evaluate(value => {
    Object.defineProperty(document,'hidden',{value,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  try {
    await page.goto(portalUrl);
    await page.locator('#client-login-input').fill('matrix-fixture');
    await page.locator('#client-password-input').fill('matrix-password');
    await page.locator('#client-login-form button[type=submit]').click();
    await page.getByText('Выплачено сверх начисленного').waitFor();
    assert.match(await page.locator('#money-content .budget-panel').last().innerText(),/40\s*₽/);
    await assertFit(page,320,'fee excess');
    await tab('stages');
    await page.getByText('Завершение уточняется').waitFor();
    await assertFit(page,320,'stage date pending');
    await tab('questions');
    const field = page.locator('#client-question-body');
    await field.fill('Вопрос по объекту до переключения');
    await tab('documents');
    await page.locator('[data-invoice-open="' + invoiceId + '"]').click();
    await page.locator('#invoice-question').click();
    assert.equal(await field.inputValue(),'');
    await field.fill('Вопрос по накладной до сворачивания');
    await visibility(true);
    await page.locator('#portal-content').waitFor({state:'hidden'});
    await visibility(false);
    await page.getByText('Продолжить вопрос').click();
    assert.equal(await field.inputValue(),'Вопрос по накладной до сворачивания');
    await page.locator('#invoice-question-close').click();
    await page.locator('#invoice-back').click();
    await tab('questions');
    const original = 'Вопрос по объекту до переключения';
    assert.equal(await field.inputValue(),original);
    await page.locator('.discussion-form button').click();
    await page.getByText(/Доставка пока не подтверждена/).waitFor();
    await visibility(true);
    await visibility(false);
    await page.getByText('Сообщение отправлено.').waitFor();
    assert.equal(await field.inputValue(),'');
    await field.fill(original);
    await page.locator('.discussion-form button').click();
    await page.getByText('Этот вопрос уже доставлен.').waitFor();
    assert.equal(events.calls.filter(c=>c.endpoint==='message').length,1);
    assert.equal(rows.size,1);
    assert.equal([...rows.values()][0].invoice_id,null);
    assert.deepEqual(events.errors,[]);
  } finally { await context.close(); }
}

async function run() {
  const engines = (process.env.PORTAL_MATRIX_ENGINES || 'chromium').split(',');
  const passes = Number(process.env.PORTAL_MATRIX_PASSES || 3);
  const browsers = {chromium,webkit};
  const results = [];
  for (const engine of engines) {
    const options = engine === 'chromium' ? {
      executablePath: process.env.BROWSER_EXECUTABLE,
      args: ['--no-sandbox','--disable-dev-shm-usage']
    } : {};
    const browser = await browsers[engine].launch(options);
    try {
      const recovery = engine + ' 320×568 restore question drafts and reconcile delivery';
      try {
        await checkDiscussionRecovery(browser);
        results.push({scenario:recovery,passed:true});
        console.log('PASS ' + recovery);
      } catch (error) {
        results.push({scenario:recovery,passed:false,error:error.message});
        console.error('FAIL ' + recovery,error.message);
      }
      const ownerScenario = `${engine} 320×568 scoped owner invoice preview`;
      try {
        await checkOwnerInvoicePreview(browser);
        results.push({scenario:ownerScenario,passed:true});
        console.log(`PASS ${ownerScenario}`);
      } catch (error) {
        results.push({scenario:ownerScenario,passed:false,error:error.message});
        console.error(`FAIL ${ownerScenario}: ${error.message}`);
      }
      for (let pass = 1; pass <= passes; pass++) {
        for (const profile of profiles) {
          const scenario = `${engine} ${profile.width}×${profile.height} pass ${pass}`;
          try {
            await checkProfile(browser,engine,profile);
            results.push({scenario,passed:true});
            console.log(`PASS ${scenario}`);
          } catch (error) {
            results.push({scenario,passed:false,error:error.message});
            console.error(`FAIL ${scenario}: ${error.message}`);
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
  const failed = results.filter(result => !result.passed);
  console.log(JSON.stringify({passed:results.length - failed.length, total:results.length, failed}));
  if (failed.length) process.exitCode = 1;
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
