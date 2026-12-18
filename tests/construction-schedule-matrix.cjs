'use strict';
// Run the generated scheduler as-is, replacing only its host and storage.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const engine = process.env.SITE_ENGINE || 'chromium';
const rounds = Number(process.env.ROUNDS || 10);
const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const day = 86400000;
const monday = Date.UTC(2026, 11, 28) / day;
const iso = d => new Date(d * day).toISOString().slice(0, 10);
const task = (id, title, start, end, prev = null) => ({
  id, title, phase:'Черновые работы', crew:'Отделка', zone:'Кухня',
  start:monday + start, end:monday + end, time:'09:00', pct:0, prev, note:''
});
const base = task(1, 'Штукатурка', 2, 3);
const shifted = (t, n) => ({...t, start:t.start + n, end:t.end + n});

async function run(page) {
  const html = fs.readFileSync(path.join(root, 'construction-schedule.html'), 'utf8');
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*', route => route.abort());
  await page.setContent(html);
  await page.evaluate(async ({today, base}) => {
    const db = window.__matrix = {revision:1, saves:0, tasks:[base], other:[]};
    await window.mountSchedule({
      projectId:'A', projects:['A','B'].map(id => ({
        id, name:'Объект ' + id, phases:['Черновые работы','Инженерные сети'], completed:false
      })),
      today:() => today, close:() => {},
      load:async () => structuredClone([
        {project_id:'A', revision:db.revision, tasks:db.tasks},
        {project_id:'B', revision:1, tasks:db.other}
      ]),
      save:async (id, revision, tasks) => {
        db.saves++;
        if (id !== 'A' || revision !== db.revision) throw Error('Wrong project or revision');
        db.tasks = structuredClone(tasks);
        return ++db.revision;
      }
    });
  }, {today:iso(monday), base});

  const click = selector => page.evaluate(s => {
    const el = document.querySelector(s);
    if (!el || el.disabled || !el.getClientRects().length) throw Error('Unavailable: ' + s);
    el.click();
  }, selector);
  const enter = (selector, value, event = 'input') => page.evaluate(({selector, value, event}) => {
    const el = document.querySelector(selector);
    el.value = value;
    el.dispatchEvent(new Event(event, {bubbles:true}));
  }, {selector, value, event});
  const reset = async (tasks = [base], other = []) => {
    await page.evaluate(({tasks, other}) => {
      Object.assign(window.__matrix, {tasks, other, saves:0, revision:1});
      document.querySelector('header [data-action=reload]').click();
    }, {tasks, other});
    await page.evaluate(today => {
      document.querySelector('[data-view=gantt]').click();
      const change = (selector, value) => {
        const input = document.querySelector(selector);
        input.value = value;
        input.dispatchEvent(new Event('change', {bubbles:true}));
      };
      change('#span', '14');
      change('#summary input[type=date]', today);
    }, iso(monday));
  };
  const verify = async (tasks, saves, editor = false) => {
    const actual = await page.evaluate(() => {
      const {tasks, revision, saves} = window.__matrix;
      return {tasks, revision, saves, editor:document.querySelector('#modal').open,
        leftover:!!document.querySelector('#question[open],.dragtip,.dragging,#notice:not([hidden])')};
    });
    assert.deepEqual(actual, {tasks, revision:saves + 1, saves, editor, leftover:false});
  };
  const undo = () => click('#toast:not([hidden]) [data-action=undo]');
  const checkDraft = async t => {
    const draft = await page.evaluate(() => {
      const fields = document.querySelector('#modal[open] #form').elements;
      return [fields.title.value, fields.start.value, fields.end.value, +fields.duration.value];
    });
    assert.deepEqual(draft, [t.title, iso(t.start), iso(t.end), t.end - t.start + 1]);
  };
  const drag = async (days, mode = 'move') => {
    const {x,y,step} = await page.evaluate(resize => {
      const bar = document.querySelector('[data-bar][aria-label*="Штукатурка"]');
      const target = resize ? bar.querySelector('.resize') : bar;
      const rect = target.getBoundingClientRect();
      return {x:rect.left + rect.width / 2, y:rect.top + rect.height / 2,
        step:bar.closest('.track').getBoundingClientRect().width / Number(document.querySelector('#span').value)};
    }, mode === 'resize');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + days * step, y, {steps:2});
    if (mode === 'cancel') {
      assert.equal(await page.locator('.dragtip').count(), 1);
      await page.keyboard.press('Escape');
    }
    await page.mouse.up();
  };
  const navigate = async (width, year) => {
    const month = !width;
    const start = month ? year + '-01-31' : iso(monday);
    const directions = month ? [1,1,-1,-1] : [1,-1,1,1,1,-1,-1,-1];
    const actual = await page.evaluate(({width, start, directions}) => {
      const q = s => document.querySelector(s);
      const change = (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('change', {bubbles:true}));
      };
      q(width ? '[data-view=gantt]' : '[data-view=calendar]').click();
      if (width) change(q('#span'), String(width));
      change(q('#summary input[type=date]'), start);
      return directions.map(direction => {
        q('[data-action=' + (direction > 0 ? 'next' : 'prev') + ']').click();
        const value = q('#summary input[type=date]').value;
        const date = q(width ? '.weekday[data-date]' : '.cell.picked[data-date]');
        return [value, Number(date.dataset.date)];
      });
    }, {width, start, directions});
    let offset = 0;
    const expected = directions.map(direction => {
      offset += direction;
      const d = month ? Date.UTC(year, offset + 1, 0) / day : monday + offset * width;
      return [iso(d), d];
    });
    assert.deepEqual(actual, expected);
  };
  // Deliberately put the tied jobs in reverse persisted ID order.
  const engineering = 'Инженерные сети';
  const mixed = [
    {...task(9, 'Демонтаж', 0, 0), pct:100},
    {...task(7, 'Кабель', 2, 3), phase:engineering},
    task(1, 'Стяжка', 2, 4),
    {...task(6, 'Электрика', 1, 2), phase:engineering, time:'16:00'},
    {...task(5, 'Разметка', 2, 5), time:'08:00'},
    task(2, 'Штукатурка', 2, 3),
    {...task(3, 'Вентиляция', 5, 6), phase:engineering}
  ].map(t => ({...t, crew:'Бригада ' + t.id}));
  const order = ['Электрика','Разметка','Штукатурка','Кабель','Стяжка','Вентиляция','Демонтаж'];
  const rowTitles = () => page.locator('.taskline .label strong').allTextContents();
  const activeView = () => page.locator('[data-view][aria-pressed=true]').getAttribute('data-view');
  assert.equal(await activeView(), 'gantt', 'По умолчанию открыт график по датам');
  const counts = {};
  for (let i = 1; i <= rounds; i++) {
    const test = async (name, fn) => {
      try {
        await fn();
        assert.deepEqual(errors, []);
        counts[name] = (counts[name] || 0) + 1;
      } catch (e) {
        console.error({engine, round:i, name, errors, counts});
        throw e;
      }
    };

    await test('Порядок между этапами по дате, времени, окончанию и ID, готовые внизу', async () => {
      await reset(mixed);
      assert.equal(await activeView(), 'gantt');
      assert.equal(await page.locator('[data-toggle]').count(), 0);
      assert.deepEqual(await rowTitles(), order);
    });
    await test('Пересортировка после переноса и отмены', async () => {
      await click('button.label[title*="Электрика"]');
      await click('#form [data-shift="7"]');
      await click('#save');
      await verify(mixed.map(t => t.id === 6 ? shifted(t, 7) : t), 1);
      assert.deepEqual(await rowTitles(), [...order.slice(1, -1), 'Электрика', 'Демонтаж']);
      await undo();
      await verify(mixed, 2);
      assert.deepEqual(await rowTitles(), order);
    });
    await test('По этапам, сворачивание каждой группы и возврат к датам', async () => {
      await click('[data-view=phases]');
      assert.equal(await activeView(), 'phases');
      assert.equal(await page.locator('[data-toggle]').count(), 2);
      for (const phase of ['Черновые работы', engineering]) {
        const group = page.locator('[data-toggle]').filter({hasText:phase});
        const other = order.filter(title => mixed.find(t => t.title === title).phase !== phase);
        const before = await rowTitles();
        await group.evaluate(el => el.click());
        assert.equal(await group.getAttribute('aria-expanded'), 'false');
        assert.deepEqual(await rowTitles(), other);
        await group.evaluate(el => el.click());
        assert.equal(await group.getAttribute('aria-expanded'), 'true');
        assert.deepEqual(await rowTitles(), before);
      }
      await click('[data-view=gantt]');
      assert.equal(await activeView(), 'gantt');
      assert.equal(await page.locator('[data-toggle]').count(), 0);
      assert.deepEqual(await rowTitles(), order);
      await verify(mixed, 2);
    });

    await test('Фильтр бригад, счётчик и возврат ко всем работам', async () => {
      const tasks = mixed.map(t => [3,6].includes(t.id) ? {...t, crew:t.id === 3 ? 'Электрики' : 'ЭЛЕКТРИКИ'} : t);
      await reset(tasks);
      const options = await page.locator('#crew option').allTextContents();
      const crew = options.filter(s => s.toLowerCase() === 'электрики');
      assert.equal(crew.length, 1);
      await enter('#crew', crew[0], 'change');
      assert.deepEqual(await rowTitles(), ['Электрика','Вентиляция']);
      assert.match(await page.locator('#summary [data-action=overview]').textContent(), /Все работы · 2/);
      await click('[data-action=unfilter]');
      assert.deepEqual(await rowTitles(), order);
      await verify(tasks, 0);
    });
    await test('Все работы, порядок, поиск по этапу и переход к найденной дате', async () => {
      const extra = task(10, 'Установка дверей', 35, 36);
      const tasks = [...mixed, extra];
      await reset(tasks, [task(1, 'Работа другого объекта', 3, 5)]);
      await click('#summary [data-action=overview]');
      const results = async () => (await page.locator('#matches strong').allTextContents()).map(s => s.split(' · ')[0]);
      assert.deepEqual(await results(), [...order.slice(0, -1), extra.title, 'Демонтаж']);
      await enter('#searchPlan', '  ИНЖЕНЕРНЫЕ  сети ');
      assert.deepEqual(await results(), ['Электрика','Кабель','Вентиляция']);
      await enter('#searchPlan', 'несуществующая работа');
      assert.deepEqual(await results(), []);
      assert.match(await page.locator('#matches').textContent(), /Совпадений нет/);
      await enter('#searchPlan', 'дверей');
      assert.deepEqual(await results(), [extra.title]);
      await click('#matches [data-action=jump]');
      assert.equal(await page.locator('#summary input[type=date]').inputValue(), iso(extra.start));
      assert.deepEqual(await rowTitles(), [...order.slice(0, -1), extra.title, 'Демонтаж']);
      assert.deepEqual(await page.locator('.taskbar').evaluateAll(es=>es.map(e=>e.closest('.taskline').querySelector('.label strong').textContent)),[extra.title]);
      await verify(tasks, 0);
    });
    await test('Пустые две недели и переход к ближайшей работе', async () => {
      await reset(mixed);
      await click('.switcher [data-action=prev]');
      assert.equal(await page.locator('#summary input[type=date]').inputValue(), iso(monday - 14));
      assert.deepEqual(await rowTitles(), order);
      assert.equal(await page.locator('.taskbar').count(),0);
      await click('[data-action=upcoming]');
      assert.equal(await activeView(), 'gantt');
      assert.equal((await rowTitles())[0], 'Электрика');
      await verify(mixed, 0);
    });
    await test('Ошибочная длительность и восстановление после исправления', async () => {
      await reset();
      await click('button.label[data-edit]');
      for (const bad of ['', '0', '-1', '1.5']) {
        await enter('#form [name=duration]', bad);
        assert.ok(await page.locator('#save').isDisabled());
        assert.equal(await page.locator('#form [data-shift]:disabled').count(), 4);
        assert.equal(await page.locator('#effects .bad').count(), 1);
        await verify([base], 0, true);
      }
      const corrected = {...base, end:base.start + 2};
      await enter('#form [name=duration]', '3');
      await checkDraft(corrected);
      assert.equal(await page.locator('#form [data-shift]:enabled').count(), 4);
      await click('#save');
      await verify([corrected], 1);
    });
    await test('Пересчёт по окончанию и сохранение длительности при смене начала', async () => {
      await reset();
      await click('button.label[data-edit]');
      const longer = {...base, end:base.start + 4};
      await enter('#form [name=end]', iso(longer.end));
      await checkDraft(longer);
      await enter('#form [name=start]', iso(longer.start + 3));
      await checkDraft(shifted(longer, 3));
      await click('#save');
      await verify([shifted(longer, 3)], 1);
    });
    for (const [limit, blocked, step] of [['1900-01-01','prev',1], ['2200-12-31','next',-1]]) {
      await test('Граница ' + limit + ', стрелки и перенос внутрь диапазона', async () => {
        const date = Date.parse(limit + 'T00:00:00Z') / day;
        const edge = {...base, start:date, end:date};
        await reset([edge]);
        await enter('#summary input[type=date]', limit, 'change');
        for (const view of ['calendar','gantt']) {
          await click('[data-view=' + view + ']');
          assert.ok(await page.locator('.switcher [data-action=' + blocked + ']').isDisabled());
          assert.equal(await page.locator('#summary input[type=date]').inputValue(), limit);
        }
        await click('button.label[data-edit]');
        await checkDraft(edge);
        for (const n of [1,7]) assert.ok(await page.locator('#form [data-shift="' + -step*n + '"]').isDisabled());
        await click('#form [data-shift="' + step + '"]');
        await checkDraft(shifted(edge, step));
        await click('#save');
        await verify([shifted(edge, step)], 1);
        await undo();
        await verify([edge], 2);
      });
    }

    // Keep a visible row on every page so the real date headers can be checked.
    await reset([task(1, 'Подготовка', 0, 120)]);
    for (const width of [7,14,28])
      await test('Стрелки и быстрые переходы через Новый год, ' + width + ' дн.', () => navigate(width));
    for (const year of [2027,2028])
      await test('31 января — февраль — март и обратно, ' + year, () => navigate(0, year));

    await reset();
    await test('Перенос мышью через Новый год и сразу обратно без редактора', async () => {
      await drag(2);
      await verify([shifted(base, 2)], 1);
      await drag(-2);
      await verify([base], 2);
    });
    await test('Удлинение правым краем и сокращение до одного дня', async () => {
      await drag(2, 'resize');
      await verify([{...base, end:base.end + 2}], 3);
      await drag(-4, 'resize');
      await verify([{...base, end:base.start}], 4);
    });
    await test('Escape при перетаскивании', async () => {
      await drag(2, 'cancel');
      await verify([{...base, end:base.start}], 4);
    });
    for (const n of [-7,-1,1,7]) {
      await test('Сдвиг на ' + n + ' дн., сохранение и отмена', async () => {
        await reset();
        await click('button.label[data-edit]');
        await click('#form [data-shift="' + n + '"]');
        await checkDraft(shifted(base, n));
        await click('#save');
        await verify([shifted(base, n)], 1);
        await undo();
        await verify([base], 2);
      });
    }
    await test('Отмена черновика после нескольких сдвигов', async () => {
      await reset();
      await click('button.label[data-edit]');
      await click('#form [data-shift="7"]');
      await click('#form [data-shift="-1"]');
      await checkDraft(shifted(base, 6));
      await click('#form .actions [data-action=close]');
      await click('#question[open] [data-action=yes]');
      await verify([base], 0);
    });

    for (const linked of [false,true]) {
      await test(linked ? 'Цепочка из трёх работ и отмена' : 'Пересечение на разных объектах и отмена', async () => {
        const tasks = linked ? [base, task(2, 'Грунтование', 4, 5, 1), task(3, 'Покраска', 6, 6, 2)] : [base];
        const other = linked ? [] : [task(1, 'Стяжка', 4, 5)];
        await reset(tasks, other);
        await drag(1);
        await checkDraft(shifted(base, 1));
        const text = await page.locator('#effects').innerText();
        for (const label of linked ? ['Грунтование','Покраска'] : ['Объект B','Стяжка'])
          assert.ok(text.includes(label), text);
        await click('#save');
        await click('#question[open] [data-action=no]');
        await verify(tasks, 0, true);
        await click('#save');
        await click('#question[open] [data-action=yes]');
        await verify(tasks.map(t => shifted(t, 1)), 1);
        await undo();
        await verify(tasks, 2);
        assert.deepEqual(await page.evaluate(() => window.__matrix.other), other);
      });
    }
  }
  assert.ok(Object.values(counts).every(n => n === rounds));
  console.log(JSON.stringify({engine, rounds, total:Object.values(counts).reduce((a,b) => a+b, 0), counts}));
}

async function main() {
  assert.ok(engine === 'chromium' || engine === 'webkit');
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
  const browser = await (engine === 'webkit' ? webkit : chromium).launch({
    headless:true, ...(engine === 'chromium' ? {executablePath:process.env.BROWSER_EXECUTABLE || undefined,
      args:['--no-sandbox','--disable-dev-shm-usage']} : {})
  });
  try {
    await run(await browser.newPage({viewport:{width:1280, height:900}, serviceWorkers:'block'}));
  } finally { await browser.close(); }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
