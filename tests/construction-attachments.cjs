'use strict';

const assert = require('node:assert/strict');
const {File} = require('node:buffer');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {unzipSync} = require('fflate');

const root = path.join(__dirname, '..');
const archiveScript = fs.readFileSync(path.join(root, 'src/features/construction/construction-attachments.js'), 'utf8');
const dataAccess = fs.readFileSync(path.join(root, 'src/app/data-access.js'), 'utf8');
const origin = 'https://storage.test';
const projectId = 'object-a';
const attachment = (project, key, bucket = 'construction-documents') =>
  origin + '/storage/v1/object/public/' + bucket + '/' + project + '/' + key;

function fixture() {
  const calls = {queries: [], signing: [], network: [], downloads: [], shares: []};
  const files = new Map();
  const records = {invoices: [], expense_photos: []};
  const state = {projects: [{id: projectId, name: '../Квартира: 21'}]};
  const session = {employeeId: 'owner', token: 'first-token', isAdmin: true};
  const controls = {owner: true, active: true, projectAccess: true, supportShare: true, badCount: false, badSigner: false};
  const sb = {
    from(table) {
      return {
        select(_columns, options) { assert.equal(options.count, 'exact'); return this; },
        eq(column, id) { assert.equal(column, 'project_id'); assert.equal(id, projectId); return this; },
        not(column, operator, value) {
          assert.deepEqual([column, operator, value], ['photo_url', 'is', null]);
          return this;
        },
        order(column) { assert.equal(column, 'id'); return this; },
        async range(from, to) {
          calls.queries.push({table, from, to});
          return {
            // Include an anomalous other-project row to exercise the local
            // filter even if the server's project filter were to regress.
            data: records[table].slice(from, from + 2),
            count: records[table].length + (controls.badCount ? 1 : 0)
          };
        }
      };
    }
  };
  const ARHITTEKConstructionOperations = {
    async imageUrl(raw) {
      calls.signing.push(raw);
      if (controls.badSigner) return attachment('object-b', 'foreign.pdf');
      return raw.replace('/object/public/', '/object/sign/') + '?token=sample-secret';
    }
  };
  class BrowserURL extends URL {
    static createObjectURL(file) { assert.ok(file instanceof File); return 'blob:fixture'; }
    static revokeObjectURL() {}
  }
  const sandbox = {
    URL: BrowserURL, File, Blob, AbortController, TextEncoder, setTimeout: setTimeoutFake, clearTimeout,
    SUPABASE_URL: origin, session, state, sb, ARHITTEKConstructionOperations, currentObjectId: projectId,
    canAccessConstructionProject(id, actor) {
      return controls.projectAccess && id === projectId && actor.employeeId === session.employeeId &&
        actor.token === session.token && actor.isAdmin === session.isAdmin;
    },
    isOwner: () => controls.owner,
    document: {
      getElementById(id) { assert.equal(id, 'view-object'); return {classList: {contains: () => controls.active}}; },
      createElement(tag) {
        assert.equal(tag, 'a');
        return {click() { calls.downloads.push(this.download); }, remove() {}};
      },
      body: {append() {}}
    },
    navigator: {
      canShare(data) { assert.equal(data.files.length, 1); return controls.supportShare; },
      async share(data) { calls.shares.push(data); if (controls.shareError) throw controls.shareError; }
    },
    async fetch(raw, options) {
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      calls.network.push(raw);
      const url = new URL(raw);
      const spec = files.get(url.pathname.replace('/object/sign/', '/object/public/'));
      if (!spec) return new Response('', {status: 404});
      if (spec.before) await spec.before();
      return new Response(spec.body, {headers: {'Content-Type': spec.type, ...spec.headers}});
    }
  };
  function setTimeoutFake(fn, delay) { return delay > 50000 ? undefined : setTimeout(fn, delay); }
  function put(url, body, type = 'application/pdf', more = {}) {
    files.set(new URL(url).pathname, {body, type, ...more});
  }
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(dataAccess, sandbox);
  vm.runInContext(archiveScript, sandbox);
  return {api: sandbox.ARHITTEKConstructionAttachments, records, controls, calls, session, put, sandbox};
}

test('downloads every attached category once as original bytes in one valid ZIP', async () => {
  const {api, calls, records, put} = fixture();
  const pdf = attachment(projectId, 'materials.pdf');
  const work = attachment(projectId, 'work.png');
  const photo = attachment(projectId, 'photo.jpg');
  const legacy = attachment(projectId, 'legacy.jpg', 'expense-photos');
  records.invoices.push(
    {id: '1', project_id: projectId, number: '../№ 10:\\?', invoice_date: '2026-12-01', photo_url: pdf},
    {id: '2', project_id: projectId, number: 'Монтаж', item_type: 'Работа', photo_url: work},
    {id: '3', project_id: projectId, photo_url: ''},
    {id: '4', project_id: projectId, deleted_at: '2026-12-01', photo_url: attachment(projectId, 'deleted.pdf')},
    {id: '5', project_id: 'object-b', photo_url: attachment('object-b', 'foreign.pdf')}
  );
  records.expense_photos.push(
    {id: '6', project_id: projectId, photo_url: photo},
    {id: '7', project_id: projectId, photo_url: work},
    {id: '8', project_id: projectId, photo_url: legacy}
  );
  put(pdf, '%PDF-file');
  put(work, new Uint8Array([1, 2, 3, 255]), 'image/png');
  put(photo, new Uint8Array([32, 0, 33]), 'image/jpeg');
  put(legacy, 'original legacy', 'application/octet-stream');
  const file = await api.prepareArchive(projectId);
  assert.equal(file.name, 'Файлы — Квартира 21.zip');
  assert.equal(file.type, 'application/zip');
  assert.equal(calls.queries.filter(call => call.table === 'invoices').length, 3);
  assert.deepEqual(calls.signing, [pdf, work, photo]);
  assert.equal(calls.network.length, 4);
  const binary = Buffer.from(await file.arrayBuffer());
  assert.equal(binary.includes(origin), false);
  assert.equal(binary.includes('sample-secret'), false);
  assert.equal(binary.readUInt32LE(14), 0x86869a26); // CRC-32 of the first attachment.
  const archive = unzipSync(binary);
  const names = Object.keys(archive);
  assert.deepEqual(names, ['Накладные/001 — 2026-12-01 — No 10.pdf', 'Работы/002 — Монтаж.png',
    'Фото объекта/003.jpg', 'Фото объекта/004.jpg']);
  assert.equal(Buffer.from(archive[names[0]]).toString(), '%PDF-file');
  assert.deepEqual(Array.from(archive[names[1]]), [1, 2, 3, 255]);
  assert.deepEqual(Array.from(archive[names[2]]), [32, 0, 33]);
  assert.equal(Buffer.from(archive[names[3]]).toString(), 'original legacy');
  api.downloadArchive(projectId, file);
  assert.deepEqual(calls.downloads, [file.name]);
  assert.equal(await api.shareArchive(projectId, file), true);
  assert.equal(calls.shares[0].files[0], file);
  assert.deepEqual(Object.keys(calls.shares[0]), ['files']);
});

test('denies empty and incomplete reads, wrong paths, and missing files without returning a partial archive', async () => {
  const {api, calls, records, controls, put} = fixture();
  await assert.rejects(api.prepareArchive(projectId), /нет загруженных файлов/);
  const first = attachment(projectId, 'first.pdf');
  records.invoices.push({id: '1', project_id: projectId, photo_url: first});
  put(first, 'first');
  controls.badCount = true;
  await assert.rejects(api.prepareArchive(projectId), /полный список файлов/);
  assert.deepEqual(calls.signing, []);
  controls.badCount = false;

  const row = {id: '2', project_id: projectId, photo_url: ''};
  records.expense_photos.push(row);
  const malformed = [attachment('object-b', 'foreign.pdf'), attachment(projectId, '../object-b/foreign.pdf'),
    attachment(projectId, '%2e%2e/object-b/foreign.pdf'), attachment(projectId, 'scan.pdf') + '?token=old',
    attachment(projectId, 'nested%2Fscan.pdf'), attachment(projectId, '%252e%252e/foreign.pdf', 'expense-photos'),
    'https://elsewhere.test/object-a/file.pdf'];
  for (const raw of malformed) {
    row.photo_url = raw;
    await assert.rejects(api.prepareArchive(projectId), /файл №2.*Архив не создан/);
    assert.equal(calls.signing.includes(raw), false);
  }
  row.photo_url = attachment(projectId, 'missing.pdf');
  await assert.rejects(api.prepareArchive(projectId), /Архив не создан/);
  controls.badSigner = true;
  const fetches = calls.network.length;
  await assert.rejects(api.prepareArchive(projectId), /Архив не создан/);
  assert.equal(calls.network.length, fetches);
  controls.badSigner = false;

  put(row.photo_url, '<html>Temporary error</html>', 'text/html');
  await assert.rejects(api.prepareArchive(projectId), /Архив не создан/);
  put(row.photo_url, 'oversized', 'application/pdf', {headers: {'Content-Length': '4500000000'}});
  await assert.rejects(api.prepareArchive(projectId), /предел одного ZIP/);
  assert.deepEqual(calls.downloads, []);
  assert.deepEqual(calls.shares, []);
});

test('denies non-owner, cross-object, and changed session or view at the asynchronous delivery boundaries', async () => {
  const {api, calls, records, controls, session, sandbox, put} = fixture();
  const url = attachment(projectId, 'example.pdf');
  records.invoices.push({id: '1', project_id: projectId, photo_url: url});
  put(url, '%PDF-file');
  controls.owner = false;
  await assert.rejects(api.prepareArchive(projectId), /владельца/);
  assert.deepEqual(calls.queries, []);
  controls.owner = true;
  const file = await api.prepareArchive(projectId);
  assert.throws(() => api.downloadArchive('object-b', file), /архив этого объекта/);
  assert.throws(() => api.downloadArchive(projectId, new File([], 'forged.zip')), /архив этого объекта/);

  controls.supportShare = false;
  assert.equal(await api.shareArchive(projectId, file), false);
  controls.supportShare = true;
  controls.shareError = new DOMException('Cancelled', 'AbortError');
  await assert.rejects(api.shareArchive(projectId, file), {name: 'AbortError'});
  controls.shareError = null;

  session.token = 'second-token';
  assert.throws(() => api.downloadArchive(projectId, file), /владельца/);
  await assert.rejects(api.shareArchive(projectId, file), /владельца/);
  put(url, '%PDF-file', 'application/pdf', {before: () => {sandbox.currentObjectId = 'object-b';}});
  await assert.rejects(api.prepareArchive(projectId), /владельца/);
  sandbox.currentObjectId = projectId;
  session.token = 'first-token';
  controls.active = false;
  assert.throws(() => api.downloadArchive(projectId, file), /владельца/);
  assert.deepEqual(calls.downloads, []);
});
