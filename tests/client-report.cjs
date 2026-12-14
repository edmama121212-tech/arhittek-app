const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const portal = require('../client-portal.js');

const source = fs.readFileSync(path.join(__dirname, '../src/features/client-portal/client-report.js'), 'utf8');
const scope = 'report-object-1';

function fixture(stageCount = 1) {
  const snapshot = {
    schema_version: 2,
    scope: 'construction_client_readonly',
    complete: true,
    generated_at: new Date().toISOString(),
    access_expires_at: null,
    project: { reference: scope, name: '../Ремонт квартиры', address: 'Грозный, ул. Гимаева, 14', status: 'В работе' },
    pricing: { terms_confirmed: false, fee_basis: 'actual_cost_markup', fee_rate_bps: 1500, fee_mode: 'on_top', cost_facts_complete: false, confirmed_cost_base_kopeks: null, fee_total_kopeks: null, chargeable_cost_total_kopeks: null },
    cash: { classification_ok: true, received_kopeks: 40000000, direct_paid_kopeks: 1000000, company_spent_kopeks: 8500000, fee_allocated_kopeks: 3000000, refunded_kopeks: 1000000, held_kopeks: 27500000, accountable_outstanding_kopeks: 0 },
    // The full journal outflow includes the fee paid from budget and the refund.
    accounting: { received_kopeks: 40000000, spent_kopeks: 12500000, remaining_kopeks: 27500000, fee_from_budget_kopeks: 3000000, fee_paid_kopeks: 3500000, fee_agreed_kopeks: 5000000, fee_remaining_kopeks: 1500000 },
    receipts: [{ id: 'receipt', scope_ref: scope, title: 'Аванс на ремонт', date: '2026-01-19', amount_kopeks: 40000000 }],
    refunds: [{ id: 'refund', scope_ref: scope, title: 'Возврат остатка', date: '2026-01-19', amount_kopeks: 1000000 }],
    invoices: [
      { id: 'material', scope_ref: scope, number: 'Н-1', date: '2026-01-19', created_on: '2026-01-20', kind: 'Материалы', title: 'Шпаклёвка и грунтовка', amount_kopeks: 6000000, credit_kopeks: 0, net_amount_kopeks: 6000000, overpaid_kopeks: 0, company_paid_kopeks: 5000000, direct_paid_kopeks: 1000000, documents: [] },
      { id: 'work', scope_ref: scope, number: 'А-2', date: '2026-01-19', created_on: '2026-01-19', document_date_missing: true, kind: 'Работа', title: 'Укладка плитки', amount_kopeks: 5000000, credit_kopeks: 1000000, net_amount_kopeks: 4000000, overpaid_kopeks: 0, company_paid_kopeks: 3200000, direct_paid_kopeks: 0, documents: [] }
    ],
    other_costs: [{ id: 'cost', scope_ref: scope, title: 'Доставка материалов', date: '2026-01-19', amount_kopeks: 300000, credit_kopeks: 0, net_amount_kopeks: 300000 }],
    work_items: [{ id: 'work-item', scope_ref: scope, stage_id: null, name: 'Подготовка стен', zone: 'Кухня', quantity: '10', unit: 'м²', unit_price_kopeks: 20000, amount_kopeks: 200000, status: 'in_progress', planned_date: '2026-01-20', completed_at: null, inspected_at: null, accepted_at: null }],
    stages: Array.from({ length: stageCount }, (_, index) => ({
      id: 'stage-' + index, scope_ref: scope, name: 'Отделка помещения № ' + (index + 1),
      status: 'completed', due_date: '2026-01-19', completed_at: '2026-01-19T12:00:00Z'
    })),
    row_counts: { stages: stageCount, work_items: 1, invoices: 2, documents: 0, other_costs: 1, receipts: 1, refunds: 1 }
  };
  return portal.validateSnapshot(snapshot);
}

function browser() {
  const downloads = [];
  let blob;
  const window = {
    ARHITTEKClientPortal: portal,
    document: {
      body: { append() {} },
      createElement(tag) {
        assert.equal(tag, 'a');
        return { click() { downloads.push({ name: this.download, blob }); }, remove() {} };
      }
    },
    URL: {
      createObjectURL(value) { blob = value; return 'blob:client-report'; },
      revokeObjectURL() {}
    },
    setTimeout(callback, ms) { if (!ms) setTimeout(callback, ms); }
  };
  vm.runInNewContext(source, { window, Blob, TextEncoder, atob });
  return { download: window.ARHITTEKCustomerReport.download, downloads };
}

async function extract(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.equal(Buffer.from(bytes.slice(0, 8)).toString(), '%PDF-1.7');
  if (process.env.ARHITTEK_TEST_PDF) fs.writeFileSync(process.env.ARHITTEK_TEST_PDF, bytes);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loading = pdfjs.getDocument({ data: bytes, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const doc = await loading.promise;
  try {
    const pages = [];
    for (let index = 1; index <= doc.numPages; index++) {
      const page = await doc.getPage(index);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => item.str || '').join(' '));
    }
    return pages;
  } finally {
    await loading.destroy();
  }
}

test('customer downloads a paginated, searchable Cyrillic PDF with scoped totals and details', async () => {
  const { download, downloads } = browser();
  assert.equal(await download(fixture(45)), true);
  assert.equal(downloads.length, 1);
  const [{ name, blob }] = downloads;
  assert.match(name, /^ARHITTEK-Ремонт-квартиры-[\d-]+\.pdf$/);
  assert.equal(blob.type, 'application/pdf');
  const pages = await extract(blob);
  assert(pages.length > 1);
  const text = pages.join(' ').replace(/\s+/g, ' ');
  for (const required of [
    'Отчёт по объекту', 'Остаток бюджета', '275 000 руб.', '50 000 руб. Начислено', '35 000 руб. Выплачено', '15 000 руб. Осталось выплатить',
    'Аванс на ремонт', 'Шпаклёвка и грунтовка', 'Укладка плитки', 'Доставка материалов',
    'Подготовка стен', 'м²', 'Возврат остатка', 'Отделка помещения № 45',
    'Дата документа 19.01.2026', 'Добавлено в приложение 20.01.2026',
    'Дата документа -', 'Добавлено в приложение 19.01.2026'
  ]) {
    assert(text.includes(required), 'missing report text ' + required);
  }
  assert(!text.includes(scope));
  for (const [index, page] of pages.entries()) assert(page.includes('Страница ' + (index + 1)));
});

test('export rejects foreign rows and cancels without downloading after authorization changes', async () => {
  const { download, downloads } = browser();
  const foreign = fixture();
  foreign.invoices[0].scope_ref = 'another-project';
  await assert.rejects(download(foreign), /Invalid client portal response/);
  let checks = 0;
  assert.equal(await download(fixture(250), () => ++checks === 1), false);
  assert(checks > 1);
  assert.deepEqual(downloads, []);
});

test('a stale journal balance cannot be exported and a fee excess is explicit to the kopek', async () => {
  const snapshot = fixture();
  const {download, downloads} = browser();
  snapshot.accounting.remaining_kopeks++;
  await assert.rejects(download(snapshot), /Invalid client portal response/);
  assert.equal(downloads.length, 0);
  snapshot.accounting.remaining_kopeks--;
  Object.assign(snapshot.accounting, {fee_paid_kopeks: 5004001, fee_remaining_kopeks: 0});
  Object.assign(snapshot.stages[0], {status: 'reported', completed_at: null});
  assert.equal(await download(snapshot), true);
  const text = (await extract(downloads[0].blob)).join(' ').replace(/\s+/g,' ');
  assert.match(text, /40,01 руб\. Выплачено сверх начисленного/);
  assert.match(text, /0 руб\. Осталось выплатить/);
  assert.match(text, /Завершение уточняется/);
  assert.match(text, /Потрачено из бюджета 125 000 руб\./);
});

test('withheld budget figures stay unknown in the PDF, regardless of available cash and document rows', async () => {
  const snapshot = fixture();
  Object.assign(snapshot.accounting, {received_kopeks: null, spent_kopeks: null, remaining_kopeks: null});
  const {download, downloads} = browser();
  assert.equal(await download(snapshot), true);
  const text = (await extract(downloads[0].blob)).join(' ').replace(/\s+/g,' ');
  assert.match(text, /Поступило в бюджет Уточняется Потрачено из бюджета Уточняется Остаток бюджета Уточняется/);
  assert.match(text, /35 000 руб\. Выплачено/);
  assert.match(text, /Возврат остатка/);
});

test('customer PDF preserves a signed object deficit and the actual paid invoice', async () => {
  const snapshot = fixture();
  snapshot.invoices = [{
    ...snapshot.invoices[0],
    title: 'Оплаченная накладная',
    amount_kopeks: 1200000,
    net_amount_kopeks: 1200000,
    company_paid_kopeks: 1200000,
    direct_paid_kopeks: 0
  }];
  snapshot.other_costs = [];
  snapshot.refunds = [];
  snapshot.receipts[0].amount_kopeks = 800000;
  Object.assign(snapshot.row_counts, { invoices: 1, other_costs: 0, refunds: 0 });
  Object.assign(snapshot.cash, {
    received_kopeks: 800000, direct_paid_kopeks: 0, company_spent_kopeks: 1200000,
    fee_allocated_kopeks: 0, refunded_kopeks: 0, held_kopeks: -400000
  });
  snapshot.accounting = {
    received_kopeks: 800000, spent_kopeks: 1200000, remaining_kopeks: -400000,
    fee_from_budget_kopeks: 0, fee_paid_kopeks: 0, fee_agreed_kopeks: null, fee_remaining_kopeks: null
  };

  const {download, downloads} = browser();
  assert.equal(await download(snapshot), true);
  const text = (await extract(downloads[0].blob)).join(' ').replace(/\s+/g, ' ');
  assert.match(text, /Остаток бюджета -4 000 руб\./);
  assert.match(text, /Потрачено из бюджета 12 000 руб\./);
  assert.match(text, /Оплаченная накладная/);
});

