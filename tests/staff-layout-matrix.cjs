/* Mobile geometry checks against the real staff UI and a local-only backend fixture. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');

const root = path.resolve(__dirname, '..');
const origin = 'https://app.test';
const day = '2026-11-07';
const profiles = [
  { width: 320, height: 568, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 430, height: 932, mobile: true },
  { width: 844, height: 390, mobile: true },
  { width: 1280, height: 800, mobile: false },
];

function seed() {
  __db.employees.push({id:'org-layout-employee',name:'Александр Александрович Александровский — сотрудник с длинным именем',role:'Ведущий специалист',active:true});
  localStorage.setItem('mock_org_assignments',JSON.stringify({ceo:'admin','architect-1':'org-layout-employee','interior-1':'designer'}));
  localStorage.setItem('mock_studio_preferences', JSON.stringify({revision:1,prefs:{constructionStages:[
    {name:'Подготовка',items:['Защита поверхностей']},
    {name:'Электрика, освещение и тёплый пол',items:['Испытание системы тёплого пола перед монтажом покрытия']}
  ]}}));
  const date = '2026-11-07';
  const timestamp = date + 'T10:00:00Z';
  const project = (id, name, category_id, employee_id, extra = {}) => ({
    id, name, category_id, employee_id, status_id: 'active', client_name: 'Учебный заказчик',
    address: 'Северная улица, 12', start_date: date, end_date: '2026-11-20',
    price: 480000, advance: 120000, balance: 360000, fee_base: 'profit', fee_percent: 40,
    created_at: timestamp, updated_at: timestamp, ...extra,
  });
  __db.projects = [project('home', 'Дом у озера', 'arch', 'architect'),
    project('site', 'Ремонт загородного дома', 'build', 'admin', { fee_percent: 15, fee_base: 'expenses' })];
  __db.project_stages = [{ id: 'stage-1', project_id: 'home', name: 'Эскиз', done: false, due_date: date }];
  __db.invoices = [{ id: 'invoice-material', project_id: 'site', number: '42', description: 'Кирпич для перегородок',
    supplier: 'Учебный склад', item_type: 'Материал', amount: 37000, invoice_date: date, created_at: timestamp,
    photo_url: 'https://app.test/qa-invoice.svg' },
  { id: 'invoice-work', project_id: 'site', number: '43', description: 'Возведение перегородок',
    item_type: 'Работа', amount: 9000, invoice_date: date, created_at: timestamp },
  { id: 'invoice-paid', project_id: 'site', number: '44', description: 'Оплаченные материалы',
    item_type: 'Материал', amount: 65000, invoice_date: date, created_at: timestamp },
  { id: 'invoice-direct', project_id: 'site', number: '45', description: 'Прямая оплата заказчика',
    paid_by_client: true, item_type: 'Материал', amount: 4000, invoice_date: date, created_at: timestamp }];
  __db.ledger_entries = [{ id: 'build-advance', project_id: 'site', type: 'construction_budget', amount: 420000,
    entry_date: date, created_at: timestamp },
  { id: 'home-advance', project_id: 'home', type: 'advance', amount: 120000, entry_date: date, created_at: timestamp },
  { id: 'invoice-paid-expense', project_id: 'site', type: 'expense', amount: 65000,
    description: '[invoice-payment:invoice-paid] Оплаченные материалы', entry_date: date, created_at: timestamp }];
  __db.tz_forms = [{ id: 'brief-home', project_id: 'home', token: 'brief-fixture', form_type: 'arch',
    status: 'submitted', answers: {}, created_at: timestamp }];
  __db.project_cards = [{ id: 'qa-card', title: 'Учебная карточка', project_number: '17', floors: 1, area: 94,
    images: ['https://app.test/qa-invoice.svg'], thumbnails: [], tags: [], expl1: [], expl2: [] }];
  __db.project_cards.push({
    ...__db.project_cards[0], id: '0dbe7a0e-a7cd-4b13-93d9-6b721decb9e6',
    project_number: '17326', title: 'Учебный дом № 17326', tags: ['Терраса'],
    images: Array(3).fill('https://app.test/qa-invoice.svg')
  });
  const balances = { reserve: 215000, amortization: 15000, 'project:site': 120000 };
  const forecast = Array.from({ length: 91 }, () => ({ conservative: 185000, expected: 215000,
    cash_conservative: 320000, cash_expected: 350000 }));
  window.__journal = { version: 1, active: true, revision: 2, balances, operations: [], fingerprint: 'layout-fixture',
    workspace: { version: 2, active: true, revision: 2, as_of: date, generated_at: timestamp,
      opening_mode: 'reconciled', cash: 350000, reserve: 215000, balances, available_30: 185000, minimum: 185000,
      forecast, rules: [], warnings: [], unscheduled_projects: [], unmatched: [], construction_fee_agreements: {},
      items: [{ key: 'rent', label: 'Аренда студии', direction: 'expense', remaining: 30000, amount: 30000,
        due_date: '2026-11-12', status: 'planned', origin: 'manual', funding: 'reserve' }],
      wallets: [{ id: 'studio-account', name: 'Основной счёт', kind: 'unallocated',
        is_default: true, balance: 350000, active: true }] } };
  const rpc = sb.rpc;
  sb.rpc = function (name, args) {
    if (name === 'get_construction_client_settings' && args.p_project_id === 'site') {
      return Promise.resolve({ data: { project_id: 'site', portal_enabled: true, published: true, revision: 1,
        cash_history_complete: true, saved_markup_percent: 15, account: { login: 'qa-account', expires_at: null } } });
    }
    if (name === 'issue_construction_client_preview') {
      return Promise.resolve({ data: { grant_id: 'qa-preview', access: 'a'.repeat(64),
        scope_ref: '00000000-0000-4000-8000-000000000001' } });
    }
    if (name === 'revoke_construction_client_grant') return Promise.resolve({ data: true });
    return rpc.apply(this, arguments);
  };
}

const mock = fs.readFileSync(path.join(root, 'tests/mock.js'), 'utf8');
const localLibraries = new Map([
  ['xlsx@', 'xlsx/dist/xlsx.full.min.js'],
  ['jspdf@', 'jspdf/dist/jspdf.umd.min.js'],
  ['jspdf-autotable@', 'jspdf-autotable/dist/jspdf.plugin.autotable.min.js'],
]);

async function serve(route) {
  const url = new URL(route.request().url());
  if (url.origin === origin && url.pathname === '/qa-invoice.svg') {
    return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="100%" height="100%" fill="#acc9ba"/></svg>' });
  }
  if (url.origin === origin && url.pathname === '/client-portal.html' && url.searchParams.get('preview') === '1') {
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Cabinet fixture</title>' });
  }
  let file = url.origin === origin ? path.join(root, url.pathname === '/' ? 'index.html' : url.pathname) : null;
  for (const [marker, library] of localLibraries) {
    if (url.href.includes(marker)) file = path.join(root, 'node_modules', library);
  }
  if (file && file.endsWith('.html') && fs.existsSync(file)) {
    // Omit speculative font connections as well as requests intercepted by Playwright.
    const body = fs.readFileSync(file, 'utf8').replace(/<link\b[^>]*(?:preconnect|dns-prefetch|fonts\.googleapis\.com)[^>]*>/gi, '');
    return route.fulfill({ contentType: 'text/html', body });
  }
  if (file && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
  return route.fulfill({ body: '', contentType: route.request().resourceType() === 'stylesheet' ? 'text/css' : 'text/javascript' });
}

// Navigation chips and data tables have independent, intentionally scrollable lanes.
const scrollLanes = '.filters-scroll, .filters, .project-tabs, .fw-tabs, .fw-calendar-scroll, .table-scroll, .table-wrap, #objTabs';

async function assertFits(locator, expectedWidth, controls = true) {
  const issues = await locator.evaluate((surface, { width, checkControls, lanes }) => {
    const issues = [];
    const viewport = window.visualViewport;
    const page = document.scrollingElement;
    const bounds = surface.getBoundingClientRect();
    const tolerance = 1.5;
    function checkBox(rect, left, right, label) {
      if (rect.left < left - tolerance || rect.right > right + tolerance) {
        issues.push(`${label} at [${rect.left.toFixed(1)}, ${rect.right.toFixed(1)}] outside [${left.toFixed(1)}, ${right.toFixed(1)}]`);
      }
    }
    if (Math.abs(innerWidth - width) > tolerance || page.scrollWidth > page.clientWidth + tolerance || Math.abs(page.scrollLeft) > tolerance) {
      issues.push(`page ${innerWidth}px, expected ${width}px, horizontal scroll ${page.scrollLeft}/${page.scrollWidth - page.clientWidth}`);
    }
    if (viewport && (Math.abs(viewport.scale - 1) > .02 || Math.abs(viewport.offsetLeft) > tolerance)) {
      issues.push(`visual viewport zoom ${viewport.scale}, horizontal offset ${viewport.offsetLeft}`);
    }
    checkBox(bounds, 0, innerWidth, surface.id || surface.className);
    if (surface.scrollWidth > surface.clientWidth + tolerance || Math.abs(surface.scrollLeft) > tolerance) {
      issues.push(`${surface.id || surface.className} horizontal scroll ${surface.scrollLeft}/${surface.scrollWidth - surface.clientWidth}`);
    }
    if (checkControls) {
      for (const control of surface.querySelectorAll('input, select, textarea, button, summary, iframe, img, label, h2, h3')) {
        const rect = control.getBoundingClientRect();
        if (!rect.width || !rect.height || getComputedStyle(control).visibility === 'hidden') continue;
        const lane = control.closest(lanes);
        if (lane && lane !== surface && surface.contains(lane) && ['auto', 'scroll'].includes(getComputedStyle(lane).overflowX)) continue;
        const name = control.id || control.getAttribute('aria-label') || control.innerText?.trim().slice(0, 55) || control.tagName;
        checkBox(rect, Math.max(0, bounds.left), Math.min(innerWidth, bounds.right), name);
      }
    }
    return issues.slice(0, 8);
  }, { width: expectedWidth, checkControls: controls, lanes: scrollLanes });
  assert.deepEqual(issues, []);
}

const nav = name => page => page.locator(`.nav-btn[data-view="view-${name}"]`).click();
const click = selector => page => page.locator(selector).first().click();
const call = (name, ...args) => page => page.evaluate(({ name, args }) => window[name](...args), { name, args });
const sequence = (...steps) => async page => { for (const step of steps) await step(page); };
const projectView = sequence(nav('projects'), click('.proj-row'));
const objectView = sequence(nav('construction'), click('.obj-card'));
const contractsView = sequence(nav('more'), click('#openContractsBtn'));
const objectTab = tab => click(`#objTabs [onclick*="'${tab}'"]`);
const invoiceView = sequence(objectView, objectTab('materials'), click('.inv-row[onclick*="invoice-material"]'));
const simpleRoutes = ['overview', 'projects', 'construction', 'cards', 'finance', 'more'];
const routes = [
  ...simpleRoutes.map(name => [name, nav(name)]),
  ['object', objectView],
  ['settings', click('#settingsBtn')],
  ['kp', sequence(nav('more'), click('#openKpBtn'))],
  ['company', sequence(nav('more'), click('#openCompanyBtn'))],
  ['timesheet', sequence(nav('more'), click('#openTimesheetBtn'))],
  ['contracts', contractsView],
];

function sheet(name, open, overlay, close = '.sheet-close') {
  return { name, open, overlay, surface: '.sheet', close };
}

const sheets = [
  sheet('project editor', projectView, '#projectSheetOverlay', '#projectSheetClose'),
  sheet('invoice editor with photo', invoiceView,
    '#invoiceSheetOverlay', 'button[onclick="closeInvoiceSheet()"]'),
  sheet('project payment', sequence(nav('projects'), call('openPaymentSheet', 'home')), '#paymentSheetOverlay'),
  sheet('employee editor', sequence(click('#settingsBtn'), call('openEmployeeSheet', 'architect')), '#empSheetOverlay'),
  sheet('category editor', sequence(click('#settingsBtn'), call('openCategorySheet')), '#catSheetOverlay'),
  sheet('tariff editor', sequence(nav('more'), call('openTariffSheet')), '#tariffSheetOverlay'),
  sheet('company income', sequence(nav('finance'), call('openCompanyIncomeSheet')), '#companyIncomeSheetOverlay'),
  sheet('company expense', sequence(nav('finance'), call('openCompanyExpenseSheet')), '#companyExpenseSheetOverlay'),
  sheet('brief answers', sequence(nav('projects'), call('viewTzAnswers', 'brief-home')), '#tzSheetOverlay'),
  sheet('catalog share', sequence(nav('cards'), call('createShareLink')), '#shareLinkOverlay'),
  sheet('price list', sequence(nav('more'), click('#openPriceListBtn')), '#priceListSheetOverlay'),
  sheet('invoice budget payment', sequence(objectView, call('openInvoicePayment', 'invoice-material')), '#cashInvoiceOverlay', '#cashInvoiceClose'),
  sheet('payroll payment', sequence(nav('more'), click('#openTimesheetBtn'), click('.payroll-pay')), '#salaryPaymentSheetOverlay'),
  sheet('finance workspace income', sequence(nav('finance'), page => page.evaluate(() => ARHITTEKFinanceWorkspace.openTools('record-income'))),
    '#financeWorkspaceModal', 'button[data-close]'),
  sheet('construction fee terms', sequence(objectView, click('[data-edit-site-fee-terms]')),
    '#financialJournalSheet', '#journalCancel'),
  { name: 'finance chat', open: sequence(nav('finance'), click('#financeChatBtn')),
    overlay: '#financeChatDialog', close: '#fc-close' },
  { name: 'proposal project picker', open: sequence(nav('more'), click('#openKpBtn'), click('#kp-project-link')),
    overlay: '#kp-project-dialog', close: '#kp-project-close' },
  { name: 'contract project picker', open: sequence(contractsView, click('#ct-project-picker')),
    overlay: '#ct-project-dialog', close: '#ct-project-close' },
  { name: 'catalog editor', open: sequence(nav('cards'), call('openCardEditor', null)),
    overlay: '#cardEditorOverlay', close: 'button[onclick="closeCardEditor()"]' },
  { name: 'catalog viewer', open: sequence(nav('cards'), call('viewCard', 'qa-card')),
    overlay: '#cardViewerOverlay', close: 'button[onclick="closeCardViewer()"]' },
  { name: 'owner customer preview', open: sequence(objectView, click('#obj-client-access [data-preview]')),
    overlay: '#owner-customer-preview', close: '[data-preview-back]' },
];

async function checkClose(close) {
  await close.waitFor({ state: 'visible' });
  assert.ok(await close.evaluate(button => {
    const rect = button.getBoundingClientRect();
    return rect.top >= -1 && rect.bottom <= innerHeight + 1 && rect.left >= -1 && rect.right <= innerWidth + 1;
  }), 'close control should be in the viewport when the window opens');
}

async function checkSheet(page, width, entry, result) {
  await entry.open(page);
  const overlay = page.locator(entry.overlay);
  const surface = entry.surface ? overlay.locator(entry.surface) : overlay;
  const close = overlay.locator(entry.close).first();
  await surface.waitFor({ state: 'visible' });
  await assertFits(surface, width);
  if (!['#financeWorkspaceModal', '#financialJournalSheet', '#cashInvoiceOverlay'].includes(entry.overlay)) await checkClose(close);

  const focusInside = () => overlay.evaluate(el => el.contains(document.activeElement));
  assert.ok(await focusInside(), 'focus must enter the visible dialog');
  await page.keyboard.press('Tab');
  assert.ok(await focusInside(), 'Tab moved focus behind the dialog');

  const labelled = {
    '#cashInvoiceOverlay': ['cashInvoiceExisting','cashInvoiceAmount','cashInvoiceDate','cashInvoiceNote'],
    '#shareLinkOverlay': ['sl-filter','sl-expires'],
    '#priceListSheetOverlay': ['priceListTitle'],
  };
  for (const id of labelled[entry.overlay] || []) {
    assert.ok(await overlay.locator('#' + id).evaluate(el => el.labels?.[0]?.textContent.trim()), id + ' is missing a label');
  }
  if (entry.name === 'project editor' || entry.name === 'invoice editor with photo') {
    const bounds = await close.boundingBox();
    assert.ok(bounds.width >= 44 && bounds.height >= 44, 'close requires a 44px touch target');
  }

  if (entry.name === 'invoice editor with photo') {
    const remove = await overlay.locator('.invoice-remove-attachment').boundingBox();
    assert.ok(remove.width >= 44 && remove.height >= 44, 'remove requires a 44px touch target');
    const photo = page.locator('#invSheet-photo-img');
    await photo.waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.getElementById('invSheet-photo-img').naturalWidth === 1200);
    assert.equal(await page.locator('#invSheet-date').inputValue(), day);
    assert.equal(await page.locator('#invSheet-amount').inputValue(), '37000');
    for (const field of ['#invSheet-date', '#invSheet-amount', '#invSheet-desc']) {
      await page.locator(field).focus();
      await assertFits(surface, width);
    }
    result.invoice = await surface.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth,
      left: element.getBoundingClientRect().left, scrollLeft: element.scrollLeft }));
  }
  if (entry.name === 'proposal project picker') {
    const search = overlay.locator('#kp-project-search');
    const results = overlay.locator('[data-kp-project-id]');
    await search.fill('озера учебный');
    assert.equal(await results.count(), 1);
    await assertFits(surface, width);
    await results.click();
    assert.match(await page.locator('#kp-project-link').textContent(), /Дом у озера/);
    assert.equal(await page.evaluate(() => editingKpProjectId), 'home');
    await page.locator('#kp-project-link').click();
    assert.equal(await search.inputValue(), '');
    assert.equal(await overlay.locator('[aria-current=true]').count(), 1);
    await search.fill('нет совпадений');
    assert.equal(await results.count(), 0);
    await overlay.locator('#kp-project-unlink').click();
    assert.equal(await page.evaluate(() => editingKpProjectId), null);
    await page.locator('#kp-project-link').click();
  }
  if (entry.name === 'catalog viewer') {
    const frame = page.frameLocator('#cardViewerFrame');
    assert.ok((await page.locator('#cardViewerFrame').getAttribute('title'))?.trim());
    const frameWidth = await page.locator('#cardViewerFrame').evaluate(element => element.clientWidth);
    await assertFits(frame.locator('body'), frameWidth);
  }
  if (entry.name === 'owner customer preview') {
    await overlay.locator('iframe').waitFor({ state: 'visible' });
    await assertFits(surface, width);
  }

  await surface.evaluate(element => {
    element.scrollTop = element.scrollHeight;
    element.scrollLeft = 9999;
  });
  await assertFits(surface, width);
  if (width === 390 && entry.name === 'catalog viewer') {
    const frame = page.frameLocator('#cardViewerFrame');
    await frame.locator('a').last().focus();
    await page.keyboard.press('Tab');
    assert.ok(await focusInside(), 'Tab must return to the viewer controls from the last preview link');
    await frame.locator('button.tab').first().focus();
  }
  if (width === 390) await page.keyboard.press('Escape');
  else await close.click();
  await overlay.waitFor({ state: 'hidden' });

  if (entry.name === 'invoice editor with photo') {
    await entry.open(page);
    await surface.waitFor({ state: 'visible' });
    await checkClose(close);
    assert.equal(await surface.evaluate(element => element.scrollTop), 0, 'invoice must reopen at the top');
    await assertFits(surface, width);
    await close.click();
    await overlay.waitFor({ state: 'hidden' });
  }
}

async function checkInvoiceFocus(page) {
  await invoiceView(page);
  const overlay = page.locator('#invoiceSheetOverlay');
  const description = overlay.locator('#invSheet-desc');
  const draft = 'Черновик только для этой накладной';
  await description.fill(draft);
  await page.locator('.inv-row[onclick*="invoice-paid"]').evaluate(row => row.focus());
  assert.ok(await description.evaluate(field => document.activeElement === field), 'another invoice stole focus');
  for (const key of ['Shift+Tab', 'Tab']) {
    for (let n = 0; n < 20; n++) {
      await page.keyboard.press(key);
      assert.ok(await overlay.evaluate(el => el.contains(document.activeElement)), key + ' escaped the invoice editor');
    }
  }
  await page.evaluate(() => {
    window.__invoiceConfirm = { original: window.confirm, messages: [] };
    window.confirm = message => { window.__invoiceConfirm.messages.push(message); return false; };
  });
  try {
    for (const action of [call('openInvoiceSheet','invoice-paid'), p => p.keyboard.press('Escape')]) {
      await action(page);
      assert.match(await page.evaluate(() => window.__invoiceConfirm.messages.pop()), /несохранённые изменения/);
      assert.equal(await description.inputValue(), draft);
      assert.equal(await overlay.getAttribute('data-dirty'), '1');
      assert.equal(await page.evaluate(() => invSheetCurrentId), 'invoice-material');
    }
  } finally {
    await page.evaluate(() => {
      window.confirm = window.__invoiceConfirm.original;
      delete window.__invoiceConfirm;
    });
  }
  await page.keyboard.press('Escape');
  await overlay.waitFor({ state: 'hidden' });
  assert.ok(await page.locator('.inv-row[onclick*="invoice-material"]').evaluate(row => row === document.activeElement),
    'focus should return to the invoice row');
}

async function checkSummary(page, width) {
  await nav('overview')(page);
  if (width <= 430) {
    const kpis = page.locator('#kpiGrid .kpi');
    assert.equal(await kpis.count(), 4);
    const navTop = (await page.locator('.bottom-nav').boundingBox()).y;
    const last = await kpis.last().boundingBox();
    assert.ok(last.y + last.height <= navTop, 'all four metrics must be visible above mobile navigation');
  }
  const contrasts = await page.evaluate(() => {
    function light(color) {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map(v => Number(v) / 255)
        .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    }
    const html = document.documentElement;
    const saved = html.dataset.studioTheme;
    const checks = [];
    for (const theme of ['dark','light']) {
      html.dataset.studioTheme = theme;
      for (const el of document.querySelectorAll('.constr-budget-summary tfoot td')) {
        const style = getComputedStyle(el);
        const [low, high] = [light(style.color),light(style.backgroundColor)].sort((a,b) => a - b);
        checks.push({ theme, text: el.textContent, ratio: (high + .05) / (low + .05) });
      }
    }
    html.dataset.studioTheme = saved;
    return checks;
  });
  assert.equal(contrasts.length, 6);
  for (const check of contrasts) assert.ok(check.ratio >= 4.5, JSON.stringify(check));
  if (width === 390) {
    const overdue=page.locator('#kpiGrid [aria-controls="overviewOverdue"]');
    const list=page.locator('#overviewOverdue');
    await overdue.press('Enter');
    assert.match(await list.innerText(),/Просроченных проектов нет/);
    await page.evaluate(()=>{
      state.projects.find(p=>p.id==='site').end_date='2026-10-25';
      renderOverview();
    });
    try {
      assert.equal(await list.locator('button').count(),1);
      assert.match(await list.innerText(),/Ремонт загородного дома/);
      await list.locator('button').click();
      await page.locator('#view-object.active').waitFor();
      assert.equal(await page.evaluate(()=>currentObjectId),'site');
    } finally {
      await page.evaluate(()=>{
        state.projects.find(p=>p.id==='site').end_date='2026-11-20';
        renderOverview();
      });
    }
    await nav('overview')(page);
    await overdue.click();
    assert.ok(await list.isHidden());
  }
}

async function checkNestedFocus(page) {
  await nav('overview')(page);
  const prompt = page.locator('[data-notif-toast]');
  if (await prompt.isVisible()) {
    const close = prompt.getByRole('button', { name: /Закрыть предложение/ });
    const bounds = await close.boundingBox();
    assert.ok(bounds.width >= 44 && bounds.height >= 44);
    assert.equal(await prompt.evaluate(node => getComputedStyle(node).position), 'static');
    await close.click();
  }
  await projectView(page);
  await page.locator('#project-tab-money').click();
  await page.locator('#pf-add-payment').click();
  const payment = page.locator('#paymentSheetOverlay');
  await payment.waitFor();
  assert.ok(await payment.evaluate(el => el.contains(document.activeElement)));
  assert.ok(await page.locator('#projectSheetOverlay').evaluate(el => el.inert));
  await page.keyboard.press('Escape');
  await payment.waitFor({state:'hidden'});
  assert.ok(await page.locator('#pf-add-payment').evaluate(el => el===document.activeElement));
  await page.keyboard.press('Escape');
  await page.locator('#projectSheetOverlay').waitFor({state:'hidden'});
  assert.ok(await page.locator('#view-projects').evaluate(el => el.contains(document.activeElement)));
}

async function checkRevokedSheets(page) {
  await invoiceView(page);
  await page.locator('#invSheet-desc').fill('Изменение из предыдущего сеанса');
  const result = await page.evaluate(async () => {
    // Simulate overlapping legacy panels, including one native modal.
    viewCard('qa-card');
    openCardEditor(null);
    document.getElementById('kp-project-dialog').showModal();
    const installed = ['invoiceSheetOverlay', 'cardViewerOverlay', 'cardEditorOverlay']
      .every(id => document.getElementById(id).style.display === 'flex');
    const rpc = sb.rpc;
    let release;
    sb.rpc = (name, args) => name === 'get_employee_access'
      ? new Promise(resolve => { release = () => resolve(rpc(name, args)); })
      : rpc(name, args);
    const pending = verifyCurrentEmployeeAccess().then(() => true, () => false);
    revokeVerifiedAccess();
    release();
    const accepted = await pending;
    sb.rpc = rpc;
    return {
      installed, accepted, authorized: hasVerifiedAccess(),
      dialog: !!document.querySelector('dialog[open], [data-front-sheet]'),
      loginBlocked: !!document.getElementById('loginOverlay').closest('[inert]'),
      invoice: invSheetCurrentId,
      description: document.getElementById('invSheet-desc').value,
      picture: document.getElementById('invSheet-photo-img').getAttribute('src'),
      card: document.getElementById('cardViewerFrame').srcdoc,
      cardCount: cardsData.length,
      clientPanel: !!document.getElementById('obj-client-access'),
    };
  });
  assert.deepEqual(result, { installed:true, accepted:false, authorized:false, dialog:false, loginBlocked:false,
    invoice:null, description:'', picture:null, card:'', cardCount:0, clientPanel:false });
}

async function checkInvoiceDeletion(page, width) {
  const overlay = page.locator('#invoiceSheetOverlay');
  const remove = overlay.locator('button[onclick="deleteInvoiceSheet()"]');
  const status = overlay.locator('#invSheet-delete-status');
  const history = page.locator('#cashInvoiceOverlay');
  const open = id => click(`.inv-row[onclick*="'${id}'"]`)(page);
  const confirmations = () => page.evaluate(() => window.__invoiceDeleteQA.confirmations);
  const readLedger = () => page.evaluate(() => structuredClone(__db.ledger_entries));
  const deletions = () => page.evaluate(() => __writes.filter(write => write.table === 'invoices' && write.op === 'delete').length);

  await objectView(page);
  await objectTab('materials')(page);
  const ledgerBefore = await readLedger();
  const deletionsBefore = await deletions();
  await page.evaluate(() => {
    const previousConfirm = window.confirm;
    window.__invoiceDeleteQA = { previousConfirm, confirmations: [], allow: false };
    window.confirm = message => {
      window.__invoiceDeleteQA.confirmations.push(message);
      return window.__invoiceDeleteQA.allow;
    };
  });
  try {
    await open('invoice-paid');
    await remove.click();
    assert.deepEqual(await confirmations(), [], 'linked invoice should explain the restriction before any destructive confirmation');
    await status.waitFor({ state: 'visible' });
    assert.match(await status.textContent(), /привязана оплата на 65\s000\s*₽/i);
    await assertFits(page.locator('#invoiceSheet'), width);
    assert.ok(await status.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight + 1 &&
        element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    }), 'payment warning should be on screen, above the invoice backdrop');
    assert.equal(await deletions(), deletionsBefore);
    assert.deepEqual(await readLedger(), ledgerBefore);

    const payments = overlay.locator('#invSheet-payment');
    assert.match(await payments.textContent(), /История оплаты/i);
    await payments.click();
    await overlay.waitFor({ state: 'hidden' });
    await history.waitFor({ state: 'visible' });
    assert.match(await history.textContent(), /Оплаченные материалы/);
    assert.equal(await history.locator('[data-cash-action="cancel-invoice"][data-id="invoice-paid-expense"]').count(), 1);
    await history.locator('#cashInvoiceClose').click();
    await history.waitFor({ state: 'hidden' });
    assert.deepEqual(await readLedger(), ledgerBefore);

    await open('invoice-material');
    await status.waitFor({ state: 'hidden' });
    await remove.click();
    assert.deepEqual(await confirmations(), ['Удалить эту накладную? Это необратимо.']);
    assert.equal(await deletions(), deletionsBefore);
    assert.ok(await overlay.isVisible());
    await overlay.locator('button[onclick="closeInvoiceSheet()"]').click();

    await open('invoice-direct');
    await status.waitFor({ state: 'hidden' });
    await page.evaluate(() => { window.__invoiceDeleteQA.allow = true; });
    await remove.click();
    await overlay.waitFor({ state: 'hidden' });
    assert.equal((await confirmations()).length, 2);
    assert.equal(await deletions(), deletionsBefore + 1);
    assert.ok(await page.evaluate(() => __db.invoices.some(invoice => invoice.id === 'invoice-paid') &&
      !__db.invoices.some(invoice => invoice.id === 'invoice-direct')));
    assert.deepEqual(await readLedger(), ledgerBefore);

    await open('invoice-material');
    await page.evaluate(() => {
      const date = '2026-11-07';
      __db.ledger_entries.push({ id: 'late-invoice-expense', project_id: 'site', type: 'expense', amount: 37000,
        description: '[invoice-payment:invoice-material] Оплата с другого устройства',
        entry_date: date, created_at: date + 'T10:00:00Z' });
      __fail = { table: 'invoices', op: 'delete', error: { code: '23514',
        message: 'Resolve linked invoice payments before changing or deleting this document' } };
    });
    await remove.click();
    await status.waitFor({ state: 'visible' });
    assert.match(await status.textContent(), /Сервер обнаружил связанную оплату/);
    assert.equal(await deletions(), deletionsBefore + 1);
    assert.equal((await confirmations()).length, 3);
    await overlay.locator('#invSheet-payment').click();
    await history.waitFor({ state: 'visible' });
    assert.equal(await history.locator('[data-cash-action="cancel-invoice"][data-id="late-invoice-expense"]').count(), 1);
    await history.locator('#cashInvoiceClose').click();
    await history.waitFor({ state: 'hidden' });
  } finally {
    await page.evaluate(() => {
      window.confirm = window.__invoiceDeleteQA.previousConfirm;
      delete window.__invoiceDeleteQA;
      __fail = null;
    });
  }
}

async function checkObjectFileDelivery(page, width) {
  const storage = 'https://chbkkoxwzpaghanofvqk.supabase.co/storage/v1/object';
  const fileBodies = {
    'site/material.jpg': 'qa-material-original',
    'site/work.pdf': 'qa-work-original',
    'site/photo.png': 'qa-object-photo-original',
    'foreign/private.jpg': 'qa-foreign-original',
  };
  const requestPaths = [];
  const fileRequests = storage + '/sign/construction-documents/**';
  await page.route(fileRequests, route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/sign/construction-documents/')[1];
    requestPaths.push(name);
    const contentType = name.endsWith('.pdf') ? 'application/pdf' : name.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return route.fulfill({
      contentType,
      headers: { 'Access-Control-Allow-Origin': origin },
      body: fileBodies[name] || '',
    });
  });
  try {
    await page.evaluate(async storage => {
      sb.storage.from = () => ({
        createSignedUrl: async name => ({ data: { signedUrl: storage + '/sign/construction-documents/' + name + '?token=fixture' } }),
      });
      const attachment = name => storage + '/public/construction-documents/' + name;
      __db.invoices.find(invoice => invoice.id === 'invoice-material').photo_url = attachment('site/material.jpg');
      __db.invoices.find(invoice => invoice.id === 'invoice-work').photo_url = attachment('site/work.pdf');
      __db.invoices.push({ id: 'outside-object', project_id: 'foreign', photo_url: attachment('foreign/private.jpg') });
      __db.expense_photos = [{ id: 'archive-photo', project_id: 'site', photo_url: attachment('site/photo.png') }];
      await loadAll();
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
        window.__sharedZip = { name: files[0].name, size: files[0].size, type: files[0].type };
      } });
    }, storage);
    await objectView(page);
    const download = page.waitForEvent('download');
    await page.locator('#objFilesBtn').click();
    const archive = await download;
    assert.match(archive.suggestedFilename(), /Файлы.*Ремонт загородного дома\.zip$/u);
    const bytes = fs.readFileSync(await archive.path());
    assert.equal(bytes.readUInt32LE(0), 0x04034b50);
    for (const [file, body] of Object.entries(fileBodies)) {
      assert.equal(bytes.includes(body), file.startsWith('site/'), file);
    }
    assert.ok(requestPaths.every(file => file.startsWith('site/')), 'requested attachment outside the current object');
    await assertFits(page.locator('#view-object'), width);

    const share = page.locator('[data-object-files-share]');
    const status = page.locator('[data-object-files-status]');
    assert.ok(await share.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), 'share must be visible and clickable without scrolling past navigation');
    await share.click();
    assert.deepEqual(await page.evaluate(() => window.__sharedZip),
      { name: archive.suggestedFilename(), size: bytes.length, type: 'application/zip' });
    await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false }));
    await share.click();
    assert.match(await status.textContent(), /Скачайте архив и прикрепите его/);

    await page.evaluate(() => {
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
      Object.defineProperty(navigator, 'share', { configurable: true, value: async () => {
        throw new DOMException('ZIP unavailable', 'NotAllowedError');
      } });
    });
    await share.click();
    assert.match(await status.textContent(), /Скачайте архив и прикрепите его/);
  } finally {
    await page.unroute(fileRequests);
  }
}

async function auditProfile(browser, engine, profile, report) {
  const { width, height, mobile } = profile;
  const phone = devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ userAgent: mobile ? phone.userAgent : undefined,
    viewport: { width, height }, screen: { width, height }, deviceScaleFactor: mobile ? phone.deviceScaleFactor : 1,
    isMobile: mobile, hasTouch: mobile, locale: 'ru-RU', timezoneId: 'Europe/Moscow', serviceWorkers: 'block',
    reducedMotion: 'reduce' });
  const label = `${engine} ${width}×${height}`;
  const result = { profile: label, passed: [] };
  report.results.push(result);
  try {
    await context.addInitScript({ content: `if (window === window.top) { ${mock}\n
      if (new URL(location.href).searchParams.has('staff-login')) localStorage.removeItem('arhittek_session');
    }` });
    await context.route('**/*', serve);
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    page.setDefaultNavigationTimeout(15000);
    page.on('pageerror', error => report.pageErrors.push({ profile: label, error: error.message }));
    if (process.env.LAYOUT_DEBUG) page.on('console', message => {
      if (message.type() === 'error') console.error(label, message.text());
    });
    await page.clock.setFixedTime(new Date(day + 'T10:00:00Z'));
    const start = async () => {
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof hasVerifiedAccess === 'function' && hasVerifiedAccess() && !loadAllInFlight);
      await page.evaluate(seed);
      await page.evaluate(async () => { await loadAll(); await loadCards(); });
      const stateCheck = await page.evaluate(() => ({ projects: state.projects.length, ready: state.financialDataReady,
        error: state.financialDataError }));
      assert.ok(stateCheck.projects && stateCheck.ready && !stateCheck.error, `staff fixture failed: ${JSON.stringify(stateCheck)}`);
    };
    const run = async (name, test) => {
      try {
        await test();
        result.passed.push(name);
      } catch (error) {
        report.failures.push({ profile: label, scenario: name, error: error.message });
        process.stderr.write(`${label} · ${name}: ${error.message.slice(0, 1000)}\n`);
        if (await page.locator('.sheet-overlay.active, dialog[open], #invoiceSheetOverlay:visible, #cardEditorOverlay:visible, #cardViewerOverlay:visible').count()) {
          await start();
        }
      }
    };
    await start();
    await run('route inventory and frame', async () => {
      const actual = await page.locator('.view[id]').evaluateAll(views => views.map(view => view.id.slice(5)).sort());
      assert.deepEqual(actual, routes.map(([name]) => name).sort());
      await assertFits(page.locator('header').first(), width);
      await assertFits(page.locator('.bottom-nav'), width);
    });
    for (const [name, open] of routes) {
      await run(`route ${name}`, async () => {
        await open(page);
        const view = page.locator(`#view-${name}.active`);
        await view.waitFor({ state: 'visible' });
        await assertFits(view, width);
        if (name === 'settings') {
          for (const group of await view.locator('.studio-group').all()) {
            if (!await group.evaluate(element => element.open)) await group.locator(':scope > summary').click();
            if (await group.locator('#cs-list').count()) {
              await group.locator('#cs-list summary').last().click();
              await group.locator('#cs-parent').selectOption('2');
              await assertFits(group.locator('#cs-form'), width);
            }
            if (await group.locator('#org-structure').count()) {
              await group.locator('select[data-org-slot="ceo"]').waitFor({ state: 'visible' });
              assert.equal(await group.locator('select[data-org-slot]').count(), 15);
              await assertFits(group.locator('#org-structure'), width);
            }
            await assertFits(group, width);
          }
        }
      });
    }
    await run('organization chart from company menu', async () => {
      await nav('more')(page);
      await page.locator('#openOrgStructureBtn').click();
      await page.locator('#view-settings.active').waitFor({ state: 'visible' });
      const chart = page.locator('#org-structure');
      const ceo = chart.locator('select[data-org-slot="ceo"]');
      const architect = chart.locator('select[data-org-slot="architect-1"]');
      const sales = chart.locator('select[data-org-slot="sales-1"]');
      await ceo.waitFor({ state: 'visible' });
      assert.equal(await ceo.inputValue(), 'admin');
      assert.equal(await architect.inputValue(), 'org-layout-employee');
      assert.equal(await chart.locator('select[data-org-slot]').count(), 15);
      await assertFits(chart, width);
      assert.equal(await chart.locator('.org-branch').count(), 4);
      const geometry = await chart.evaluate(root => [...root.querySelectorAll('.org-slot')].map(slot => {
        const a = slot.getBoundingClientRect(), b = slot.querySelector('select').getBoundingClientRect();
        return b.left >= a.left && b.right <= a.right + 1 && b.top >= a.top && b.bottom <= a.bottom + 1;
      }));
      assert.ok(geometry.every(Boolean), 'all employee pickers fit inside their own cells');
      await sales.selectOption('org-layout-employee');
      await page.waitForFunction(() => document.getElementById('org-status').dataset.kind === 'success');
      assert.equal(await sales.inputValue(), 'org-layout-employee');
      assert.equal(await architect.inputValue(), 'org-layout-employee');
      await assertFits(chart, width);
      await sales.selectOption('');
      await page.waitForFunction(() => !document.querySelector('[data-org-slot="sales-1"]').disabled && document.querySelector('[data-org-slot="sales-1"]').value === '');
      assert.equal(await sales.inputValue(), '');
    });
    await run('owner catalog preview and tour', async () => {
      await nav('cards')(page);
      const row = page.locator('#cards-list .catalog-list-title').filter({ hasText: '17326' });
      await row.click();
      const frame = page.frameLocator('#cardViewerFrame');
      await frame.locator('.start-tour').waitFor();
      for (const id of ['#cardViewerEditBtn', '#cardViewerPdfBtn']) assert(await page.locator(id).isVisible());
      assert.equal(await frame.locator('.album-contents').count(), 0);
      assert.equal(await frame.locator('.package-17326').count(), 1);
      await frame.locator('.tab').filter({ hasText: '1-й этаж' }).click();
      await frame.locator('.panel.active .plan-img').waitFor();
      for (const [type, pages] of [['architecture', '21'], ['interiors', '65']]) {
        const contents = frame.locator('.' + type + ' .contents');
        await contents.locator('summary').click();
        assert.equal(await contents.locator('tfoot td').innerText(), pages);
        await contents.locator('summary').click();
      }
      await frame.locator('.start-tour').click();
      const tour = frame.frameLocator('.ah-tour-sheet iframe');
      await tour.locator('#leave').waitFor({ timeout: 9000 });
      const full = await page.locator('#cardViewerFrame').boundingBox();
      assert(Math.abs(full.width - width) < 2 && Math.abs(full.height - height) < 2);
      await tour.locator('#leave').click();
      await frame.locator('.ah-tour-sheet').waitFor({ state: 'detached' });
      assert.equal(await frame.locator('.tab.active').innerText(), '1-й этаж');
      await page.locator('#cardViewerOverlay [title="Закрыть"]').click();
      await page.locator('#cardViewerOverlay').waitFor({ state: 'hidden' });
    });
    await run('contract terms editor', async () => {
      await contractsView(page);
      await click('#contract-type [data-value="st"]')(page);
      await page.locator('#ct-tariff').selectOption('markup');
      const markup = page.locator('#ct-markup-field');
      await markup.locator('input').fill('12.5');
      await assertFits(markup,width);
      await click('#ct-terms-editor summary')(page);
      const editor=page.locator('#ct-terms-editor');
      await editor.locator('textarea').focus();
      await assertFits(editor,width);
      await click('#contractsBack')(page);
      await page.locator('#view-more.active').waitFor();
    });
    for (const tab of ['materials', 'works', 'add', 'photos', 'audit']) {
      await run(`object ${tab}`, async () => {
        await objectView(page);
        await objectTab(tab)(page);
        await assertFits(page.locator('#view-object'), width);
      });
    }
    for (const tab of ['more', 'calendar', 'forecast', 'history', 'accounts', 'settings', 'review']) {
      await run(`finance ${tab}`, async () => {
        await nav('finance')(page);
        await page.evaluate(() => ARHITTEKFinanceWorkspace.openTools('more'));
        if (tab !== 'more') await click(`#financeWorkspace [data-fw-tab="${tab}"]`)(page);
        const finance = page.locator('#view-finance.active #financeWorkspace');
        await finance.locator('[data-fw-tab="overview"]').waitFor({ state: 'visible' });
        await assertFits(finance, width);
      });
    }
    await run('summary placement and contrast', () => checkSummary(page, width));
    if (width === 390) await run('nested payment focus and notification placement', () => checkNestedFocus(page));
    for (const entry of sheets) await run(entry.name, () => checkSheet(page, width, entry, result));
    await run('invoice draft and keyboard focus', () => checkInvoiceFocus(page));
    await run('invoice deletion and linked payment history', () => checkInvoiceDeletion(page, width));
    await run('construction archive download and sharing', () => checkObjectFileDelivery(page, width));
    if (width === 390) await run('revoked access dismisses sheets and rejects delayed authorization', () => checkRevokedSheets(page));
    await run('staff login: employee selection and PIN', async () => {
      await page.goto(`${origin}/?staff-login=1`, { waitUntil: 'domcontentloaded' });
      const login = page.locator('#loginOverlay');
      const owner = login.locator('[onclick="selectLoginEmployee(\'admin\')"]');
      await owner.waitFor({ state: 'visible' });
      await assertFits(login, width);
      if (width === 390) await owner.press('Enter');
      else await owner.click();
      assert.ok(await login.locator('#loginPin').isVisible());
      await assertFits(login, width);
      if (width === 390) {
        await page.evaluate(() => {
          const rpc=sb.rpc;
          window.__loginQA={calls:0};
          sb.rpc=(name,args)=>{
            if(name!=='verify_employee_pin')return rpc(name,args);
            window.__loginQA.calls++;
            return new Promise(resolve=>{window.__loginQA.release=()=>resolve({
              data:{employee_id:args.p_employee_id,session_token:'cancelled-login',name:'Тест'}
            });});
          };
        });
        await login.locator('#loginPin').fill('000000');
        await login.locator('#loginPin').press('Enter');
        await login.locator('#loginPin').press('Enter');
      }
      await login.locator('#loginBackBtn').click();
      if (width === 390) {
        assert.deepEqual(await page.evaluate(async () => {
          window.__loginQA.release();
          await Promise.resolve();
          return [window.__loginQA.calls, !!session,document.getElementById('loginPin').value];
        }),[1,false,''], 'a cancelled login request must not restore a session');
      }
      assert.ok(await login.locator('#loginEmployeeList').isVisible());
    });
  } finally {
    await context.close();
  }
}

async function main() {
  const selectedWidths = process.env.LAYOUT_WIDTHS?.split(',').map(Number);
  const selected = profiles.filter(profile => !selectedWidths || selectedWidths.includes(profile.width));
  assert.ok(selected.length, 'LAYOUT_WIDTHS did not select a profile');
  const targets = { chromium, webkit };
  const engines = (process.env.LAYOUT_ENGINES || 'chromium').split(',').map(item => item.trim());
  const report = { results: [], failures: [], pageErrors: [] };
  await Promise.all(engines.map(async engine => {
    assert.ok(targets[engine], `Unsupported layout engine ${engine}`);
    const browser = await targets[engine].launch(engine === 'chromium' ? {
      executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox'],
    } : {});
    try {
      for (const profile of selected) await auditProfile(browser, engine, profile, report);
    } finally {
      await browser.close();
    }
  }));
  console.log(JSON.stringify(report, null, 2));
  if (report.failures.length || report.pageErrors.length) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
