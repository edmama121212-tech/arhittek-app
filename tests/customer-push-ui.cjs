'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const origin = 'https://app.test/arhittek/';
const project = '4e514d00-9e4b-4d55-9a12-3ea462e63b9d';
const projectUrl = origin + 'index.html?customer-comments=' + project;

function worker(paths) {
  const handlers = {}, notifications = [], opened = [], messages = [], actions = [];
  const clients = paths.map(url => ({
    url,
    async focus() { actions.push(['focus', url]); },
    async navigate(next) { actions.push(['navigate', url, next]); },
    postMessage(message) { messages.push([url, message.type]); },
  }));
  const self = {
    location: { href: origin + 'sw.js' },
    registration: { async showNotification(title, options) { notifications.push({ title, options }); } },
    clients: { async matchAll() { return clients; }, async openWindow(url) { opened.push(url); } },
    addEventListener(name, handler) { handlers[name] = handler; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'src/app/sw.js'), 'utf8'), { self, URL });
  async function dispatch(name, input) {
    let completed;
    handlers[name]({ ...input, waitUntil(work) { completed = work; } });
    assert(completed);
    await completed;
  }
  return { notifications, opened, messages, actions, dispatch };
}

test('customer Push exposes generic copy and refreshes the staff app only', async () => {
  const staff = origin + 'index.html';
  const client = origin + 'client-portal.html';
  const a = worker([client, staff]);
  await a.dispatch('push', { data: { json: () => ({
    type: 'customer-comments', title: 'private project name', body: 'private message',
    url: projectUrl + '&untrusted=omitted#ignored', tag: 'comment-fixture',
  }) } });
  const notice = a.notifications[0];
  assert.equal(notice.title, 'ARHITTEK');
  assert.equal(notice.options.body, 'Новое сообщение от заказчика');
  assert.equal(notice.options.tag, 'comment-fixture');
  assert.equal(notice.options.data.url, projectUrl);
  assert.deepEqual(a.messages, [[staff, 'arhittek:customer-comments']]);

  let closed = false;
  await a.dispatch('notificationclick', { notification: {
    data: notice.options.data, close() { closed = true; },
  } });
  assert.equal(closed, true);
  assert.deepEqual(a.actions, [['navigate', staff, projectUrl], ['focus', staff]]);
  assert.deepEqual(a.opened, []);
});

test('a customer notification opens staff instead of a client tab and ignores unknown routes', async () => {
  const a = worker([origin + 'client-portal.html', 'https://other.test/arhittek/']);
  for (const [url, expected] of [
    [projectUrl, projectUrl],
    [origin + 'client-portal.html?customer-comments=' + project, origin + 'index.html'],
    [origin + 'index.html?customer-comments=invalid', origin + 'index.html'],
    ['https://other.test/index.html?customer-comments=' + project, origin + 'index.html'],
  ]) {
    await a.dispatch('notificationclick', { notification: { data: { type: 'customer-comments', url }, close() {} } });
    assert.equal(a.opened.at(-1), expected);
  }
  assert.deepEqual(a.actions, []);
});

test('legacy reminders still retain the existing copy, tag and internal route', async () => {
  const a = worker([]);
  await a.dispatch('push', { data: { json: () => ({
    title: 'Напоминание', body: 'Проверить просрочку', url: './index.html#overdue', tag: 'overdue',
  }) } });
  const notice = a.notifications[0];
  assert.equal(notice.title, 'Напоминание');
  assert.equal(notice.options.body, 'Проверить просрочку');
  assert.equal(notice.options.data.url, origin + 'index.html#overdue');
  assert.deepEqual(a.messages, []);
});

function device() {
  let verified = true, upsertError = null, delaySubscription;
  const installs = [], handlers = {}, shown = [];
  const card = { innerHTML: '' };
  const controller = {};
  const subscription = { toJSON: () => ({ endpoint: 'https://push.test/fixture', keys: { p256dh: 'fixture', auth: 'fixture' } }) };
  const reg = {
    scope: origin, active: {}, async update() {}, addEventListener() {},
    pushManager: { async getSubscription() { if(delaySubscription)await delaySubscription; return subscription; } },
    async showNotification(title, options) { shown.push({ title, options }); },
  };
  const context = {
    URL, Uint8Array, atob, Date, console: { log(){}, warn(){} },
    window: { addEventListener() {}, ARHITTEKCustomerUnread: { refresh() { context.refreshed++; } } },
    navigator: { serviceWorker: { controller, async register() { return reg; }, addEventListener(name, handler) { handlers[name] = handler; } } },
    document: { getElementById(id) { return id==='notifSettingsCard'?card:null; } },
    Notification: { permission: 'granted' }, refreshed: 0,
    session: { employeeId: 'owner', token: 'valid' }, hasVerifiedAccess: () => verified,
    sb: { from(table) { assert.equal(table, 'push_subscriptions'); return { async upsert(value) {
      installs.push(value); return { error: upsertError };
    } }; } },
  };
  context.window.Notification=context.Notification;
  context.window.PushManager={};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/app/notifications.js'), 'utf8'), context);
  return { context, card, installs, handlers, controller, shown,
    fail(value) { upsertError=value?new Error('Server rejected'):null; },
    lock() { verified=false; },
    pauseSubscription(promise) { delaySubscription=promise; },
    run(source) { return vm.runInContext(source,context); },
  };
}

test('permission alone does not mark a failed device registration active and an explicit retry recovers', async () => {
  const a = device();
  a.fail(true);
  assert.equal(await a.run('requestNotificationPermission()'), false);
  assert.match(a.card.innerHTML, /Подключите Push/);
  a.fail(false);
  const x = a.run('requestNotificationPermission()');
  const y = a.run('subscribeToPush()');
  assert.deepEqual(await Promise.all([x,y]), [true,true]);
  assert.equal(a.installs.length, 2);
  assert.match(a.card.innerHTML, /Уведомления включены/);
  assert.equal(await a.run("sendLocalNotification('ARHITTEK','Локальная проверка','test')"), true);
  assert.equal(a.shown[0].options.tag, 'test');
});

test('an interrupted registration does not write into a new session and only the controlling worker refreshes', async () => {
  const a = device();
  let release;
  a.pauseSubscription(new Promise(resolve=>{release=resolve;}));
  const old = a.run('subscribeToPush()');
  await Promise.resolve();
  a.context.session = { employeeId: 'another', token: 'new-session' };
  a.lock();
  release();
  assert.equal(await old, false);
  assert.deepEqual(a.installs, []);
  a.handlers.message({ source: {}, data: { type: 'arhittek:customer-comments' } });
  assert.equal(a.context.refreshed, 0);
  a.handlers.message({ source: a.controller, data: { type: 'arhittek:customer-comments' } });
  assert.equal(a.context.refreshed, 1);
});
