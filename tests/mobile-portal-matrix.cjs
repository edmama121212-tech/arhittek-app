const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices, webkit } = require('playwright');

const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const { validateSnapshot } = require(path.join(root, 'client-portal.js'));
const portalOrigin = 'https://portal.test';
const portalUrl = `${portalOrigin}/arhittek-app/client-portal.html`;
const apiPath = '/functions/v1/construction-client-portal/';
const apiOrigin = 'https://chbkkoxwzpaghanofvqk.supabase.co';
const token = 'a'.repeat(64);
const scope = '10000000-0000-4000-8000-000000000001';
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAxkAAAAASUVORK5CYII=', 'base64');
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
    id: 'invoice-1', scope_ref: scope, number: 'Н-1', date: '2025-01-15', created_on: '2025-01-16', kind: 'Материал',
    title: 'Чистовые материалы для гостиной и прихожей', amount_kopeks: 90000000, net_amount_kopeks: 90000000,
    credit_kopeks: 0, company_paid_kopeks: 1000000, direct_paid_kopeks: 0, overpaid_kopeks: 0,
    documents: [{id: 'image-1', scope_ref: scope, invoice_id: 'invoice-1', name: documentName, media_type: 'image/png', size_bytes: image.length}]
  };
  const work = {
    ...bill, id: 'work-1', number: 'Р-1', kind: 'Работа', title: 'Монтаж перегородок',
    date: '2025-01-16', document_date_missing: true, documents: []
  };
  return validateSnapshot({
    schema_version: 2, scope: 'construction_client_readonly', complete: true, generated_at: new Date().toISOString(), access_expires_at: null,
    project: {reference: scope, name: 'Ремонт квартиры с перепланировкой прихожей и гостиной', address: 'Грозный, тестовый адрес объекта', status: 'В работе'},
    pricing: {terms_confirmed: false, fee_basis: 'actual_cost_markup', fee_rate_bps: 1500, fee_mode: 'on_top', cost_facts_complete: false, confirmed_cost_base_kopeks: null, fee_total_kopeks: null, chargeable_cost_total_kopeks: null},
    cash: {classification_ok: true, received_kopeks: 910000000000, direct_paid_kopeks: 0, company_spent_kopeks: 2000000, fee_allocated_kopeks: 0, refunded_kopeks: 0, held_kopeks: 909998000000, accountable_outstanding_kopeks: 0},
    accounting: {received_kopeks: 910000000000, spent_kopeks: 2000000, remaining_kopeks: 909998000000, fee_from_budget_kopeks: 0, fee_paid_kopeks: 600000, fee_agreed_kopeks: 27000000, fee_remaining_kopeks: 26400000},
    stages: [{id: 'stage-1', scope_ref: scope, name: 'Подготовка и проверка документации', status: 'planned', due_date: '2025-01-31', completed_at: null}],
    work_items: [], invoices: [bill, work], other_costs: [], refunds: [],
    receipts: [{id: 'receipt-1', scope_ref: scope, title: 'Пополнение бюджета', date: '2025-01-10', amount_kopeks: 910000000000}],
    row_counts: {stages: 1, work_items: 0, invoices: 2, documents: 1, other_costs: 0, receipts: 1, refunds: 0}
  });
}

const headers = {
  'Access-Control-Allow-Origin': portalOrigin,
  'Access-Control-Allow-Headers': 'content-type, authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
};
const replies = {
  login: () => ({json: {access: token, expires_at: null, scope_ref: scope}}),
  snapshot: () => ({json: snapshot()}),
  discussion: () => ({json: []}),
  logout: () => ({json: {ok: true}}),
  document: () => ({body: image, contentType: 'image/png'})
};
const fileTypes = {'.css':'text/css', '.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.png':'image/png'};

async function startPage(browser, profile, events) {
  const mobile = profile.mode === 'touch';
  const context = await browser.newContext({
    ...(mobile ? devices['iPhone 13'] : {}),
    viewport: {width: profile.width, height: profile.height},
    reducedMotion: 'reduce', serviceWorkers: 'block', timezoneId: 'Europe/Moscow'
  });
  const page = await context.newPage();
  let authorized = false;
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => events.errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    const address = new URL(request.url());
    if (address.origin === apiOrigin && address.pathname.startsWith(apiPath)) {
      if (request.method() === 'OPTIONS') return route.fulfill({status: 204, headers});
      const endpoint = path.basename(address.pathname);
      events.calls.push({endpoint, bearer: request.headers().authorization, body: request.postData()});
      if (endpoint === 'login') {
        const {login, password} = request.postDataJSON();
        authorized = login === 'matrix-fixture' && password === 'matrix-password' && !request.headers().authorization;
        return route.fulfill(authorized ? {...replies.login(), headers} : {status: 403, headers});
      }
      if (!authorized || request.headers().authorization !== `Bearer ${token}` || !replies[endpoint]) {
        return route.fulfill({status: 403, headers});
      }
      return route.fulfill({...replies[endpoint](), headers});
    }
    if (address.origin !== portalOrigin) return route.abort();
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

    for (const [view, content] of [['documents','Дата документа'],['works','Добавлено в приложение'],['stages','Плановый срок'],['questions','Вопрос']]) {
      const section = page.locator(`[data-portal-section="${view}"]`);
      await page.locator(`[data-portal-view="${view}"]`).click();
      await section.waitFor({state:'visible'});
      assert((await section.innerText()).includes(content), `Missing ${content} in ${view}`);
      await fit(view);
    }

    await page.locator('[data-portal-view="documents"]').click();
    await page.locator('[data-document="image-1"]').click();
    await page.locator('#document-viewer[open] img').waitFor({state:'visible'});
    const close = page.locator('#document-viewer-close');
    const bounds = await close.boundingBox();
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= profile.width + 1 && bounds.y >= 0 && bounds.y + bounds.height <= profile.height, 'Document close button is outside the viewport');
    assert.equal(await page.locator('#document-viewer-download').getAttribute('download'), documentName);
    await fit('document viewer');
    await close.click();
    await page.locator('#document-viewer').waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-portal-section="documents"]').isVisible(), true);
    assert.equal(events.calls.filter(call => call.endpoint === 'document').length, 1);

    await page.locator('#close-portal').click();
    await page.locator('#login-panel').waitFor({state:'visible'});
    assert.equal(await page.locator('#portal-content').isVisible(), false);
    assert.deepEqual(events.errors, []);
  } finally {
    await context.close();
  }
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
