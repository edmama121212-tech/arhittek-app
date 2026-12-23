/* Owner-only organization chart: actual markup + controller, isolated RPC fixture. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '..');
const markup = fs.readFileSync(path.join(root, 'src/features/settings/tools-and-settings.html'), 'utf8');
const source = fs.readFileSync(path.join(root, 'src/features/settings/org-structure.js'), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = id(1), architect = id(2), designer = id(3), foreman = id(4), archived = id(5);
const roster = [
  { id: owner, name: 'Мансур', active: true, is_admin: true, role: 'Директор' },
  { id: architect, name: 'Архитектор А <тест>', active: true, role: 'Архитектор' },
  { id: designer, name: 'Дизайнер Б & коллеги', active: true, role: 'Дизайнер' },
  { id: foreman, name: 'Прораб В', active: true, role: 'Прораб' },
  { id: archived, name: 'Архив Г', active: false, role: 'Сотрудник' },
];
const clone = v => JSON.parse(JSON.stringify(v));
const server = { assignments: {}, calls: [], nextSave: null, nextRead: null };
// The server contract returns every known position, with null for vacancies.
const slotIds = ('ceo commercial-director marketing-lead smm ads seo content leads sales-lead sales-1 sales-2 client-care crm operations-director architecture-lead architect-1 architect-2 architect-3 structural mep bim exterior-visual catalog interior-lead interior-1 interior-2 interior-visual interior-drafts interior-procurement author-supervision construction-lead construction-pm foreman-1 foreman-2 estimator supply crew-lead finance-director accountant financial-analyst management-accounting hr office lawyer records it-lead developer automation sysadmin it-support quality-lead architecture-review interior-review site-supervision complaints').split(' ');
const visibleSlots = 'ceo marketing-lead smm sales-1 sales-2 architect-1 architect-2 structural catalog interior-1 interior-2 foreman-1 foreman-2 estimator accountant'.split(' ');
const snapshot = () => ({ assignments: Object.fromEntries(slotIds.map(slot => [slot, server.assignments[slot] ?? null])) });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(test, label) {
  for (let i = 0; i < 80; i++) {
    if (test()) return;
    await pause(5);
  }
  assert.fail(label);
}
function app(initialOwner = true) {
  const dom = new JSDOM(markup, { url: 'https://app.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, d = w.document;
  let verified = initialOwner;
  w.session = { employeeId: initialOwner ? owner : architect, token: 'isolated-test-token', isAdmin: initialOwner };
  w.state = { employees: clone(roster) };
  w.isOwner = () => verified;
  w.hasVerifiedAccess = () => verified;
  w.escapeHtml = str => String(str ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  w.showToast = () => {};
  w.sb = { async rpc(name, args = {}) {
    server.calls.push({ name, args: clone(args), owner: verified });
    if (!verified) return { data: null, error: { message: 'Not authorized' } };
    if (name === 'get_org_assignments') {
      if (server.nextRead) { const hook = server.nextRead; server.nextRead = null; return await hook(args); }
      return { data: snapshot(), error: null };
    }
    if (name === 'save_org_assignment') {
      if (server.nextSave) { const hook = server.nextSave; server.nextSave = null; return await hook(args); }
      const slot = args.p_slot;
      if ((server.assignments[slot] ?? null) !== (args.p_expected_employee_id ?? null)) {
        return { data: { ...snapshot(), saved: false, conflict: true }, error: null };
      }
      const employeeId = args.p_employee_id || null;
      if (employeeId) {
        assert.ok(roster.some(e => e.id === employeeId && e.active !== false), 'save only active roster IDs');
        server.assignments[slot] = employeeId;
      } else delete server.assignments[slot];
      return { data: { ...snapshot(), saved: true, conflict: false }, error: null };
    }
    assert.fail(`Unexpected RPC ${name}`);
  } };
  w.eval(source);
  const chart = d.getElementById('org-structure'), details = d.getElementById('studio-org');
  assert.ok(chart && details && d.getElementById('org-status') && d.getElementById('org-refresh'), 'actual chart markup is complete');
  assert.ok(w.ARHITTEKOrgStructure && typeof w.ARHITTEKOrgStructure.refreshEmployees === 'function' && typeof w.ARHITTEKOrgStructure.reset === 'function');
  const open = () => { details.open = true; details.dispatchEvent(new w.Event('toggle')); };
  const selects = () => [...chart.querySelectorAll('select[data-org-slot]')];
  const bySlot = slot => selects().find(s => s.dataset.orgSlot === slot);
  const select = (slot, value) => {
    const el = bySlot(slot);
    assert.ok(el && !el.disabled, `slot ${slot} is editable`);
    assert.ok([...el.options].some(option => option.value === value), 'selected value exists');
    el.value = value;
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  const activeOptions = s => [...s.options].map(o => o.value);
  const activeNameVisible = () => chart.textContent.includes(roster[1].name) || chart.textContent.includes(roster[2].name);
  const refresh = () => w.ARHITTEKOrgStructure.refreshEmployees();
  const lock = () => { verified = false; w.session = null; w.ARHITTEKOrgStructure.reset(); };
  const login = () => { verified = true; w.session = { employeeId: owner, token: 'new-isolated-test-token', isAdmin: true }; };
  return { dom, w, d, chart, details, open, selects, bySlot, select, activeOptions, activeNameVisible, refresh, lock, login };
}

(async () => {
  let count = 0;
  const check = (v, label) => { assert.ok(v, label); count++; };
  let a = app(false);
  a.open(); a.refresh();
  await pause(15);
  check(server.calls.length === 0, 'non-owner must not request organization data');
  check(!a.activeNameVisible() && a.selects().every(s => s.disabled || s.options.length <= 1), 'non-owner must not see the roster');
  a.dom.window.close();

  server.assignments['commercial-director'] = owner; // Retired role stays stored, not counted.
  a = app();
  a.open(); a.refresh();
  await until(() => a.selects().some(s => !s.disabled && a.activeOptions(s).includes(architect)), 'owner chart failed to initialize');
  check(a.selects().length === 15, 'the compact structure shows exactly 15 staffed/vacant slots');
  assert.deepEqual(a.selects().map(s => s.dataset.orgSlot), visibleSlots, 'stable reporting structure and ordering'); count++;
  check(a.chart.querySelectorAll('.org-branch').length === 4, 'four reporting branches');
  check(a.d.getElementById('org-stats').textContent === 'Занято 0 из 15 · Вакансий 15', 'retired role is not counted');
  check(server.assignments['commercial-director'] === owner, 'retired assignment stays stored');
  check(new Set(a.selects().map(s => s.dataset.orgSlot)).size === a.selects().length, 'each seat has a distinct stable key');
  const eligible = a.selects().filter(s => !s.disabled && a.activeOptions(s).includes(architect) && a.activeOptions(s).includes(designer));
  check(eligible.length >= 2, 'at least two positions accept active employees');
  check(a.selects().every(s => !a.activeOptions(s).includes(archived)), 'archived employee must not appear in appointment picker');
  check(eligible.some(s => [...s.options].find(o => o.value === architect)?.textContent.includes(roster[1].name)), 'employee names are rendered as text, even with angle brackets');
  const slot1 = eligible[0].dataset.orgSlot, slot2 = eligible[1].dataset.orgSlot;
  const initialRoster = clone(a.w.state.employees);
  const newId = id(6);
  a.w.state.employees.push({id: newId, name: 'Новый сотрудник', active: true, role: 'Менеджер'});
  a.refresh();
  await until(() => a.activeOptions(a.bySlot(slot1)).includes(newId), 'newly added roster member should appear automatically');
  a.w.state.employees.pop();
  a.refresh();
  await until(() => !a.activeOptions(a.bySlot(slot1)).includes(newId) && !a.bySlot(slot1).disabled, 'removed roster member should disappear automatically');
  count += 2;

  a.select(slot1, architect);
  await until(() => server.assignments[slot1] === architect && a.bySlot(slot1)?.value === architect && !a.bySlot(slot1)?.disabled, 'assignment was not saved');
  let write = server.calls.filter(c => c.name === 'save_org_assignment').at(-1);
  check(write.args.p_slot === slot1 && write.args.p_employee_id === architect, 'write references exact staff and position IDs');
  check((write.args.p_expected_employee_id ?? null) === null, 'initial assignment uses empty-seat compare-and-swap');

  a.select(slot2, architect);
  await until(() => server.assignments[slot2] === architect && a.bySlot(slot2)?.value === architect && !a.bySlot(slot2)?.disabled, 'same employee can combine duties');
  check(server.assignments[slot1] === architect, 'second duty must not displace first duty');
  assert.deepEqual(clone(a.w.state.employees), initialRoster, 'assignment does not mutate employee roles, pay, or permissions'); count++;

  a.select(slot1, '');
  await until(() => !(slot1 in server.assignments) && a.bySlot(slot1)?.value === '' && !a.bySlot(slot1)?.disabled, 'vacating a position was not saved');
  write = server.calls.filter(c => c.name === 'save_org_assignment').at(-1);
  check((write.args.p_employee_id ?? null) === null && write.args.p_expected_employee_id === architect, 'vacate clears exact occupied slot');
  check(server.assignments[slot2] === architect, 'vacating first duty must not change another duty');

  // Simulate another tab appointing a designer before this client attempts a change.
  server.assignments[slot2] = designer;
  a.select(slot2, foreman);
  await until(() => a.bySlot(slot2)?.value === designer && !a.bySlot(slot2)?.disabled, 'conflict should reload confirmed assignment');
  check(server.assignments[slot2] === designer, 'conflict must not overwrite remote appointment');
  check(/конфликт|измен|обнов|друг/i.test(a.d.getElementById('org-status').textContent), 'conflict should have understandable feedback');

  // Reopen on another browser context, reading the same server fixture.
  a.dom.window.close();
  a = app(); a.open(); a.refresh();
  await until(() => a.bySlot(slot2)?.value === designer && !a.bySlot(slot2)?.disabled, 'server assignment did not survive reload');
  check(a.bySlot(slot1)?.value === '', 'vacancy survives reload');

  // Server rejection keeps the confirmed employee in place.
  server.nextSave = async () => ({ data: null, error: { message: 'Network error' } });
  a.select(slot2, architect);
  await until(() => a.bySlot(slot2)?.value === designer && !a.bySlot(slot2)?.disabled, 'failed save should restore confirmed selection');
  check(server.assignments[slot2] === designer, 'failed write leaves confirmed assignment unchanged');

  // Delayed save completes after logout; old private data must not be re-rendered.
  let release;
  server.nextSave = () => new Promise(resolve => { release = resolve; });
  a.select(slot2, foreman);
  await until(() => typeof release === 'function', 'delayed write did not start');
  a.lock();
  check(!a.activeNameVisible(), 'logout clears roster immediately');
  release({ data: { ...snapshot(), saved: true, conflict: false }, error: null });
  await pause(25);
  check(!a.activeNameVisible(), 'late save response cannot reveal names after logout');
  check(a.selects().every(s => s.disabled || s.options.length <= 1), 'logout removes or disables assignment controls');
  const writes = server.calls.length;
  a.refresh(); a.open();
  await pause(15);
  check(server.calls.length === writes, 'locked UI does not fetch assignment data again');
  a.dom.window.close();

  // Delayed read completes after logout as well.
  let releaseRead;
  server.nextRead = () => new Promise(resolve => { releaseRead = resolve; });
  a = app(); a.open(); a.refresh();
  await until(() => typeof releaseRead === 'function', 'delayed read did not start');
  a.lock();
  releaseRead({ data: snapshot(), error: null });
  await pause(25);
  check(!a.activeNameVisible(), 'late read response cannot reveal names after logout');
  check(server.calls.every(c => c.owner), 'all backend requests were owner-only');
  a.dom.window.close();
  console.log(`${count} isolated organization-chart UI checks passed`);
})().catch(error => { console.error(error); process.exitCode = 1; });
