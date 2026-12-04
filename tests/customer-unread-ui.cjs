'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit, devices } = require('playwright');

const root = path.join(__dirname, '..');
const origin = 'https://app.test';
const projectA = '10000000-0000-4000-8000-000000000001';
const projectB = '10000000-0000-4000-8000-000000000002';
const first = '20000000-0000-4000-8000-000000000001';
const second = '20000000-0000-4000-8000-000000000002';
const other = '20000000-0000-4000-8000-000000000003';
const incoming = '20000000-0000-4000-8000-000000000004';
const mock = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');

function seed({ projectA, projectB, first, second, other, employee }) {
  const timestamp = '2026-12-04T12:00:00Z';
  const project = (id, name) => ({ id, name, employee_id: employee, category_id: 'build', status_id: 'active',
    created_at: timestamp, updated_at: timestamp });
  __db.projects = [project(projectA, 'Первый объект'), project(projectB, 'Второй объект')];
  if (employee !== 'admin') {
    const person = __db.employees.find(row => row.id === employee);
    person.can_see_construction = true;
    localStorage.setItem('arhittek_session', JSON.stringify({ employeeId: person.id, name: person.name,
      isAdmin: true, token: 'staff-fixture', createdAt: Date.now() }));
  }
  sessionStorage.setItem('arhittek_ui_route_v1', JSON.stringify({ view: 'view-more', employeeId: employee, scrollY: 0 }));

  const message = (id, body, role = 'customer') => ({ id, body, role, created_at: timestamp });
  const unread = { [projectA]: new Set([first, second]), [projectB]: new Set([other]) };
  const threads = {
    [projectA]: [message(first, 'Первый вопрос по смете'),
      message('company', 'Ответ компании\n'.repeat(64), 'company'),
      message(second, 'Второй вопрос ниже экрана')],
    [projectB]: [message(other, 'Другой объект, другое сообщение')],
  };
  window.__qaUnread = { unread, threads, requests: [], hold: null, release: null, holdThread: false, releaseThread: null };
  const counts = () => Object.entries(unread).filter(([, ids]) => ids.size)
    .map(([project_id, ids]) => ({ project_id, unread_count: ids.size }));
  const create = window.supabase.createClient;
  window.supabase.createClient = function () {
    const client = create.apply(this, arguments);
    if (client.__qaUnread) return client;
    client.__qaUnread = true;
    const rpc = client.rpc;
    client.rpc = async function (name, args) {
      const fixture = window.__qaUnread;
      if (['list_construction_client_unread', 'mark_construction_client_comments_read', 'get_construction_client_messages'].includes(name)) {
        fixture.requests.push({ name, args: structuredClone(args) });
        if (employee !== 'admin') return { error: { message: 'Требуются права владельца' } };
      }
      if (name === 'list_construction_client_unread') {
        const snapshot = counts();
        if (fixture.hold === 'summary') {
          fixture.hold = null;
          await new Promise(resolve => { fixture.release = resolve; });
        }
        return { data: snapshot };
      }
      if (name === 'mark_construction_client_comments_read') {
        const ids = unread[args.p_project_id];
        if (fixture.hold === 'read') {
          fixture.hold = null;
          await new Promise(resolve => { fixture.release = resolve; });
        }
        for (const id of args.p_message_ids) ids.delete(id);
        return { data: { project_id: args.p_project_id, unread_count: ids.size } };
      }
      if (name === 'get_construction_client_messages') {
        const snapshot = structuredClone(threads[args.p_project_id]);
        if (fixture.holdThread) {
          fixture.holdThread = false;
          await new Promise(resolve => { fixture.releaseThread = resolve; });
        }
        return { data: snapshot };
      }
      if (name === 'get_construction_client_settings') {
        return { data: { project_id: args.p_project_id, published: true, portal_enabled: true, revision: 1,
          account: { login: 'customer-fixture', expires_at: null } } };
      }
      return rpc.apply(this, arguments);
    };
    return client;
  };
}

const projectBadge = id => `[data-customer-unread-project="${id}"]`;
const messageRow = id => `[data-customer-message-id="${id}"]`;
const summary = '#obj-client-access [data-client-messages] summary';
const total = '[data-customer-unread-total]';
const markCalls = page => page.evaluate(() => __qaUnread.requests.filter(row => row.name === 'mark_construction_client_comments_read')
  .map(row => row.args));

async function waitForCount(page, selector, count) {
  await page.waitForFunction(({ selector, count }) => {
    const node = document.querySelector(selector);
    return node && (count ? !node.hidden && node.textContent === String(count) : node.hidden);
  }, { selector, count });
}

async function open(browser, engine, employee, query = '') {
  const phone = devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const context = await browser.newContext({ ...phone, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript({ content: `${mock}\n;(${seed.toString()})(${JSON.stringify({ projectA, projectB, first, second, other, employee })});` });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = url.origin === origin ? path.join(root, url.pathname === '/' ? 'index.html' : url.pathname) : null;
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
    return route.fulfill({ body: '', contentType: route.request().resourceType() === 'stylesheet' ? 'text/css' : 'text/javascript' });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(4500);
  await page.goto(`${origin}/index.html${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof hasVerifiedAccess === 'function' && hasVerifiedAccess() && !loadAllInFlight);
  await page.evaluate(async () => { if (!state.financialDataReady) await loadAll(); });
  return { page, errors, close: () => context.close() };
}

async function checkOwner(browser, engine) {
  const { page, close, errors } = await open(browser, engine, 'admin');
  try {
    await waitForCount(page, total, 3);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const geometry = await page.locator(total).evaluate(badge => {
        const icon = badge.parentElement.querySelector('svg').getBoundingClientRect();
        const next = badge.closest('.nav-btn').nextElementSibling.querySelector('svg').getBoundingClientRect();
        const rect = badge.getBoundingClientRect();
        return { overlap: icon.right - rect.left, room: next.left - rect.right, fits: document.documentElement.scrollWidth <= innerWidth };
      });
      assert.ok(geometry.overlap <= 4 && geometry.room >= 2 && geometry.fits, `${width}px badge geometry ${JSON.stringify(geometry)}`);
    }
    await page.locator('.nav-btn[data-view="view-construction"]').click();
    const object = page.locator(`.obj-card:has(${projectBadge(projectA)})`);
    assert.equal(await object.locator(projectBadge(projectA)).textContent(), '2');
    assert.equal(await page.locator(projectBadge(projectB)).textContent(), '1');
    await object.click();
    await page.locator(summary).waitFor({ state: 'visible' });
    await waitForCount(page, `${summary} ${projectBadge(projectA)}`, 2);
    assert.deepEqual(await markCalls(page), []);

    await page.evaluate(() => { __qaUnread.hold = 'summary'; void ARHITTEKCustomerUnread.refresh(); });
    await page.waitForFunction(() => typeof __qaUnread.release === 'function');
    await page.locator(summary).click();
    await page.locator(messageRow(first)).scrollIntoViewIfNeeded();
    await waitForCount(page, total, 2);
    assert.deepEqual(await markCalls(page), [{ p_project_id: projectA, p_message_ids: [first] }]);
    await page.evaluate(({ incoming, projectB }) => {
      __qaUnread.unread[projectB].add(incoming);
      __qaUnread.threads[projectB].push({ id: incoming, role: 'customer', body: 'Новый вопрос второго объекта', created_at: '2026-12-04T12:00:00Z' });
      __qaUnread.release();
    }, { incoming, projectB });
    await waitForCount(page, total, 3);
    assert.equal(await page.locator(`${summary} ${projectBadge(projectA)}`).textContent(), '1');

    await page.evaluate(() => loadAll());
    assert.equal(await page.locator('#obj-client-access [data-client-messages]').evaluate(details => details.open), true);
    await page.locator(messageRow(second)).scrollIntoViewIfNeeded();
    await waitForCount(page, total, 2);
    assert.deepEqual(await markCalls(page), [{ p_project_id: projectA, p_message_ids: [first] },
      { p_project_id: projectA, p_message_ids: [second] }]);
    await page.locator('.nav-btn[data-view="view-construction"]').click();
    await waitForCount(page, projectBadge(projectB), 2);
    await page.locator(`.obj-card:has(${projectBadge(projectB)})`).click();
    await page.evaluate(() => { __qaUnread.holdThread = true; });
    await page.locator(summary).click();
    await page.waitForFunction(() => typeof __qaUnread.releaseThread === 'function');
    await page.evaluate(id => openObjectView(id), projectA);
    await page.evaluate(() => __qaUnread.releaseThread());
    assert.equal(await page.locator(messageRow(other)).count(), 0);
    assert.equal(await markCalls(page).then(rows => rows.length), 2);
    await waitForCount(page, total, 2);

    await page.evaluate(() => { __qaUnread.hold = 'summary'; void ARHITTEKCustomerUnread.refresh(); });
    await page.waitForFunction(() => __qaUnread.hold === null);
    await page.evaluate(() => revokeVerifiedAccess());
    await page.evaluate(() => __qaUnread.release());
    await waitForCount(page, total, 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(engine, JSON.stringify(await page.evaluate(() => ({ ready: state.financialDataReady, problem: state.financialDataError,
      visible: document.visibilityState, owner: isOwner(), projects: state.projects.map(row => row.id),
      requests: __qaUnread.requests, badge: document.querySelector('[data-customer-unread-total]')?.textContent,
      discussion: document.querySelector('[data-client-messages]')?.outerHTML.slice(0, 1500) }))), errors);
    throw error;
  } finally {
    await close();
  }
}

async function checkLanding(browser, engine, employee) {
  const { page, close, errors } = await open(browser, engine, employee, `?customer-comments=${projectB}&keep=1`);
  try {
    await page.waitForFunction(() => !new URL(location.href).searchParams.has('customer-comments'));
    assert.equal(new URL(page.url()).searchParams.get('keep'), '1');
    if (employee === 'admin') {
      await page.locator('#view-object.active').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#objTitle').textContent(), 'Второй объект');
      await page.locator(messageRow(other)).waitFor({ state: 'visible' });
      assert.equal(await page.locator(summary).evaluate(element => element === document.activeElement), true);
      assert.equal(await page.locator(messageRow(first)).count(), 0);
    } else {
      assert.equal(await page.locator('#view-object.active').count(), 0);
      assert.equal(await page.locator(total).isVisible(), false);
      assert.deepEqual(await page.evaluate(() => __qaUnread.requests), []);
    }
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
}

async function main() {
  const targets = { chromium, webkit };
  for (const engine of (process.env.LAYOUT_ENGINES || 'chromium').split(',')) {
    assert.ok(targets[engine], `Unsupported engine ${engine}`);
    const browser = await targets[engine].launch(engine === 'chromium' ? {
      executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox'],
    } : {});
    try {
      await checkOwner(browser, engine);
      await checkLanding(browser, engine, 'admin');
      await checkLanding(browser, engine, 'designer');
      console.log(`${engine}: owner counters, viewport reads, late updates and push routing passed`);
    } finally {
      await browser.close();
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
