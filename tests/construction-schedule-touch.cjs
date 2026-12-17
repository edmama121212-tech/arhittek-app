'use strict';
// Exercise the actual touch pipeline, including native scrolling and compatibility clicks.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const rounds = Number(process.env.ROUNDS || 10);
const viewport = {width:390, height:844};
const day = 86400000;
const monday = Date.UTC(2026, 11, 28) / day;
const iso = d => new Date(d * day).toISOString().slice(0, 10);
const base = {
  id:1, title:'Штукатурка', phase:'Черновые работы', crew:'Отделка', zone:'Кухня',
  start:monday+2, end:monday+3, time:'09:00', pct:0, prev:null, note:''
};
// Make the page genuinely scrollable without injecting test-only styles.
const rest = Array.from({length:15}, (_, i) => ({
  ...base, id:i+2, title:'Работа ' + i, crew:'Бригада ' + i, start:monday+5, end:monday+6
}));
const bar = '[data-bar][aria-label*="Штукатурка"]';
const counts = {};

async function run(page, html, round) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.abort());
  await page.setContent(html);
  await page.evaluate(async ({today, tasks}) => {
    const db = window.__touch = {revision:1, saves:0, tasks, cancels:0};
    window.addEventListener('pointercancel', e => {
      if (e.isTrusted && e.pointerType === 'touch') db.cancels++;
    }, true);
    await window.mountSchedule({
      projectId:'A', projects:[{id:'A', name:'Объект А', phases:['Черновые работы'], completed:false}],
      today:() => today, close:() => {},
      load:async () => [{project_id:'A', revision:db.revision, tasks:structuredClone(db.tasks)}],
      save:async (id, revision, tasks) => {
        db.saves++;
        if (id !== 'A' || revision !== db.revision) throw Error('Wrong project or revision');
        db.tasks = structuredClone(tasks);
        return ++db.revision;
      }
    });
  }, {today:iso(monday), tasks:[base, ...rest]});
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints:x === undefined ? [] : [{x, y, id:1}]
  });
  const settle = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const point = async selector => page.locator(selector).evaluate(el => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (!el.contains(document.elementFromPoint(x, y))) throw Error('Hidden touch target: ' + el.outerHTML.slice(0, 120));
    const step = el.closest('.track')?.getBoundingClientRect().width / Number(document.querySelector('#span')?.value);
    return {x, y, step};
  });
  const tap = async selector => {
    const {x, y} = await point(selector);
    await touch('touchStart', x, y);
    await touch('touchEnd');
    await settle();
  };
  const drag = async (direction, finish = 'touchEnd') => {
    const {x, y, step} = await point(bar);
    await touch('touchStart', x, y);
    for (const k of [0.4, 0.75, 1]) await touch('touchMove', x + direction * step * k, y);
    await settle();
    const preview = await page.evaluate(() => {
      const tip = document.querySelector('.dragtip');
      const r = tip?.getBoundingClientRect();
      const b = document.querySelector('.taskbar.dragging')?.getBoundingClientRect();
      return {text:tip?.textContent, fits:r && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        x:b && b.left + b.width / 2};
    });
    assert.ok(preview.fits && preview.text.includes('2 дня'), JSON.stringify(preview));
    assert.ok(Math.abs(preview.x - x - direction * step) < 2, 'Preview must move by one day');
    if (finish === 'return') {
      await touch('touchMove', x, y);
      await settle();
    }
    await touch(finish === 'touchCancel' ? finish : 'touchEnd');
    await settle();
  };
  const verify = async ({saves = 2, shift = 0, view = 'gantt', date = base.end, editor = false} = {}) => {
    const state = await page.evaluate(() => {
      const {tasks, revision, saves} = window.__touch;
      return {tasks, revision, saves, editor:document.querySelector('#modal').open,
        view:document.querySelector('[data-view][aria-pressed=true]')?.dataset.view,
        date:document.querySelector('#summary input[type=date]').value,
        leftover:!!document.querySelector('#question[open],.dragtip,.dragging,#notice:not([hidden])')};
    });
    assert.deepEqual(state, {
      tasks:[{...base, start:base.start + shift, end:base.end + shift}, ...rest],
      revision:saves + 1, saves, editor, view, date:iso(date), leftover:false
    });
  };
  const test = async (name, fn) => {
    try {
      await fn();
      assert.deepEqual(errors, []);
      counts[name] = (counts[name] || 0) + 1;
    } catch (e) {
      console.error({round, name, errors, counts});
      throw e;
    }
  };

  await verify({saves:0, date:monday});
  await test('Пальцем на день вперёд', async () => {
    await drag(1);
    await verify({saves:1, shift:1});
  });
  await test('Пальцем на день назад', async () => {
    await drag(-1);
    await verify();
  });
  await test('Системная отмена касания', async () => {
    const before = await page.evaluate(() => window.__touch.cancels);
    await drag(1, 'touchCancel');
    assert.equal(await page.evaluate(() => window.__touch.cancels), before + 1);
    await verify();
  });
  await test('Возврат пальца в исходную точку', async () => {
    await drag(-1, 'return');
    await verify();
  });
  await test('Касание полосы и закрытие карточки', async () => {
    await tap(bar);
    await verify({editor:true});
    const fields = await page.locator('#modal[open] #form').evaluate(form =>
      [form.elements.title.value, form.elements.start.value, form.elements.end.value]);
    assert.deepEqual(fields, [base.title, iso(base.start), iso(base.end)]);
    await tap('#modal .modalHead [data-action=close]');
    await verify();
  });
  await test('Вкладка этапов и возврат к датам', async () => {
    await tap('[data-view=phases]');
    await verify({view:'phases'});
    assert.equal(await page.locator('[data-toggle]').count(), 1);
    await tap('[data-view=gantt]');
    assert.equal(await page.locator('[data-toggle]').count(), 0);
    await verify();
  });
  await test('Следующая неделя', async () => {
    await tap('.switcher [data-action=next]');
    await verify({date:base.end + 7});
    assert.equal(await page.locator(bar).count(), 0);
  });
  await test('Предыдущая неделя', async () => {
    await tap('.switcher [data-action=prev]');
    await verify();
    assert.equal(await page.locator(bar).count(), 1);
  });
  await test('Вкладка календаря и переходы по месяцам', async () => {
    await tap('[data-view=calendar]');
    await verify({view:'calendar'});
    await tap('.switcher [data-action=next]');
    await verify({view:'calendar', date:Date.UTC(2027, 0, 31) / day});
    await tap('.switcher [data-action=prev]');
    await verify({view:'calendar'});
    await tap('[data-view=gantt]');
    await verify();
  });
  await test('Вертикальная прокрутка с полосы без переноса', async () => {
    const {x, y} = await point(bar);
    const before = await page.evaluate(() => window.scrollY);
    await touch('touchStart', x, y);
    for (const pixels of [12, 32, 54, 80, 110]) await touch('touchMove', x + 2, y - pixels);
    await touch('touchEnd');
    await page.waitForFunction(before => window.scrollY > before + 20, before);
    await settle();
    await verify();
  });
}

async function main() {
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
  const html = fs.readFileSync(path.join(root, 'construction-schedule.html'), 'utf8');
  const browser = await chromium.launch({
    headless:true, executablePath:process.env.BROWSER_EXECUTABLE || undefined,
    args:['--no-sandbox','--disable-dev-shm-usage']
  });
  try {
    for (let round = 1; round <= rounds; round++) {
      const page = await browser.newPage({viewport, isMobile:true, hasTouch:true, serviceWorkers:'block'});
      try { await run(page, html, round); } finally { await page.close(); }
    }
  } finally { await browser.close(); }
  assert.equal(Object.keys(counts).length, 10);
  assert.ok(Object.values(counts).every(n => n === rounds));
  console.log(JSON.stringify({engine:'chromium', viewport, rounds, total:Object.values(counts).reduce((a,b) => a+b, 0), counts}));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
