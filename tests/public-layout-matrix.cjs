'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices, webkit } = require('playwright');

const root = path.resolve(process.env.TEST_APP_ROOT || path.join(__dirname, '..'));
const origin = 'https://public-layout.test';
const profiles = [
  { width: 320, height: 568, touch: true },
  { width: 390, height: 844, touch: true },
  { width: 430, height: 920, touch: true },
  { width: 844, height: 390, touch: true },
  { width: 1280, height: 800, touch: false }
];
const engines = { chromium, webkit };
const mock = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');
const media = {
  '/facade.svg': [1200, 800],
  '/detail.svg': [640, 960]
};
const fileTypes = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png' };

function seed() {
  const tariff = {
    id: 'landscape-tariff', name: 'Ландшафтный дизайн', group_name: 'Ландшафт',
    description: 'Проект озеленения, 3D-визуализация и рабочая документация', rate: 650
  };
  window.__db.kp_catalog = [tariff];
  window.__db.share_links = [
    { id: 'public-link', token: 'fixture', expires_at: '2099-01-01' },
    { id: 'expired-link', token: 'expired', expires_at: '2000-01-01' }
  ];
  const house = {
    id: 'three-floors', project_number: '13525', floors: 3,
    title: 'Трёхэтажный загородный дом с панорамными окнами, террасой и гаражом',
    total_area: 912.57, price: 1250000, beds: 6, footprint: '21,40 × 18,35 м',
    tags: ['Цокольный этаж', 'Современный', 'Панорамное остекление'],
    images: ['/facade.svg', '/detail.svg', '/facade.svg', '/detail.svg', '/facade.svg', '/detail.svg'],
    expl1: [{ name: 'Кухня-гостиная с выходом на крытую террасу', area: '148,50' }],
    floor1_area: '248,60',
    album_contents: [{ name: 'Архитектурно-строительная документация', count: 112 }]
  };
  window.__db.project_cards = [
    house,
    { ...house, id: 'one-floor', project_number: '13526', title: 'Одноэтажный дом', floors: 1, tags: [], images: [] }
  ];
  if (new URLSearchParams(location.search).get('t') === 'tour-fixture') {
    window.__db.share_links.push({ id: 'tour-link', token: 'tour-fixture', expires_at: '2099-01-01' });
    window.__db.project_cards = [
      { ...house, id: '0dbe7a0e-a7cd-4b13-93d9-6b721decb9e6', project_number: '17326', floors: 1, title: 'Дом с эркером' },
      { ...house, id: 'another-house', project_number: '117326', floors: 2 }
    ];
  }
  if (new URLSearchParams(location.search).get('token') === 'fixture') {
    window.__tz = { id: 'public-brief', answers: { full_name: 'Иван Иванов' } };
  }
}

async function routeLocal(route) {
  const url = new URL(route.request().url());
  if (url.origin === origin) {
    if (media[url.pathname]) {
      const [width, height] = media[url.pathname];
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#567" /></svg>`
      });
    }
    const file = path.join(root, url.pathname);
    if (fileTypes[path.extname(file)] && fs.existsSync(file)) {
      return route.fulfill({ path: file, contentType: fileTypes[path.extname(file)] });
    }
    return route.fulfill({ status: 404 });
  }
  const resource = route.request().resourceType();
  if (resource === 'script') return route.fulfill({ contentType: 'text/javascript', body: '' });
  if (resource === 'stylesheet') return route.fulfill({ contentType: 'text/css', body: '' });
  return route.abort();
}

async function assertFit(page, scene, containers) {
  const layout = await page.evaluate(selectors => {
    const doc = document.documentElement;
    return {
      width: doc.clientWidth,
      contentWidth: document.scrollingElement.scrollWidth,
      scrollX: window.scrollX,
      offsetLeft: visualViewport.offsetLeft,
      scale: visualViewport.scale,
      boxes: selectors.flatMap(selector => [...document.querySelectorAll(selector)]
        .filter(element => element.getClientRects().length)
        .map(element => {
          const { left, right } = element.getBoundingClientRect();
          const contentClips = ['hidden', 'clip'].includes(getComputedStyle(element).overflowX);
          return { selector, left, right, contentClips, innerWidth: element.clientWidth, contentWidth: element.scrollWidth };
        }))
    };
  }, containers);
  assert(layout.contentWidth <= layout.width + 1, `${scene} scrolls horizontally: ${layout.contentWidth}px over ${layout.width}px`);
  assert(Math.abs(layout.scrollX) < 1 && Math.abs(layout.offsetLeft) < 1,
    `${scene} shifted sideways: scroll ${layout.scrollX}px, visual offset ${layout.offsetLeft}px`);
  assert(Math.abs(layout.scale - 1) < 0.01, `${scene} zoomed to ${layout.scale}`);
  const clipped = layout.boxes.filter(box => box.left < -1 || box.right > layout.width + 1 ||
    (box.contentClips && box.innerWidth > 0 && box.contentWidth > box.innerWidth + 1));
  assert.deepEqual(clipped, [], `${scene} has clipped content`);
}

async function assertFacadeFits(swiper, currentImage) {
  const id = await swiper.getAttribute('id');
  await swiper.page().waitForFunction(({ swiperSelector, imageSelector }) => {
    const viewport = document.querySelector(swiperSelector);
    const image = document.querySelector(imageSelector);
    return image?.naturalWidth && Math.abs(viewport.clientHeight - image.clientHeight) <= 2;
  }, { swiperSelector: `#${id}`, imageSelector: `#${id} .swiper-slide:nth-child(${currentImage}) img` });
}

async function catalogue(page, profile) {
  for (const suffix of ['', '?t=expired']) {
    await page.goto(`${origin}/catalog.html${suffix}`);
    await page.locator('.state-msg').filter({ hasText: /ссылк/i }).waitFor();
    await assertFit(page, 'catalogue link message', ['.state-msg']);
  }

  await page.goto(`${origin}/catalog.html?t=fixture`);
  const card = page.locator('.card[data-id="three-floors"]');
  const swiper = card.locator('.swiper-wrap');
  const containers = ['.card', '.card-header', '.tabs', '.stats', '.stat', '.tag', '.project-title', '.swiper-caption', '.price-block'];
  await swiper.waitFor();
  await assertFacadeFits(swiper, 1);
  await assertFit(page, 'catalogue cards and first facade', containers);
  const zoom=page.locator('.catalog-zoom[open]');
  const checkImage=async (trigger,closeLabel)=>{
    const source=await trigger.locator('img').getAttribute('src');
    await trigger.click();
    await zoom.waitFor();
    assert.equal(await zoom.locator('img').evaluate(img=>img.getAttribute('src')),new URL(source,origin).href);
    await zoom.getByRole('button',{name:'Увеличить',exact:true}).click();
    assert.equal(await zoom.getByRole('button',{name:'Исходный размер'}).innerText(),'150%');
    await assertFit(page,'catalogue enlarged image',['.catalog-zoom','.catalog-zoom-controls']);
    assert.equal(await zoom.locator('[download],a[href*=".pdf"]').count(),0);
    await zoom.getByRole('button',{name:closeLabel,exact:true}).click();
    await page.locator('.catalog-zoom').waitFor({state:'detached'});
    assert(await trigger.evaluate(el=>document.activeElement===el),'Image trigger receives focus');
  };
  await checkImage(card.locator('.swiper-slide').first().locator('.catalog-facade-open'),'Закрыть фото');
  const box=await swiper.boundingBox();
  await page.mouse.move(box.x+box.width*.72,box.y+box.height*.52);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.28,box.y+box.height*.52,{steps:5});
  await page.mouse.up();
  assert.equal(await zoom.count(),0,'A facade swipe must not open the viewer');
  await card.locator('.swiper-dot:nth-child(2).active').waitFor();
  await assertFacadeFits(swiper, 2);
  await assertFit(page, 'catalogue second facade', containers);
  await checkImage(card.locator('.swiper-slide').nth(1).locator('.catalog-facade-open'),'Закрыть фото');

  for (const label of ['Цоколь', '1-й этаж', '2-й этаж', '3-й этаж']) {
    await card.getByRole('button', { name: label, exact: true }).click();
    await card.locator('.panel.active .plan-img').waitFor();
    await assertFit(page, `catalogue ${label}`, [...containers, '.plan-wrap', '.explication']);
    await checkImage(card.locator('.panel.active .catalog-plan-open'),'Закрыть план');
    assert.equal(await card.locator('.tab.active').innerText(),label);
  }

  if (profile.width === 390) {
    await page.setViewportSize({ width: 844, height: 390 });
    await card.locator('.tab').filter({ hasText: 'Фасад' }).click();
    await assertFacadeFits(swiper, 2);
    await assertFit(page, 'catalogue facade after rotating on a floor tab', containers);
    await page.setViewportSize({ width: profile.width, height: profile.height });
    await assertFacadeFits(swiper, 2);
  }

  await page.getByRole('button', { name: '1-этажные' }).click();
  await page.locator('.card[data-id="one-floor"]').waitFor();
  assert.equal(await page.locator('.card').count(), 1);
  await assertFit(page, 'catalogue with floor filter active', containers);
}

async function interiorTour(page, profile) {
  await page.goto(origin + '/catalog.html?t=tour-fixture#interior-album');
  const section = page.locator('.package-17326');
  await section.locator('.interiors .contents[open]').waitFor();
  assert.equal(await section.count(), 1);
  assert.equal(await page.locator('#cardViewerEditBtn,#cardViewerPdfBtn,[download],a[href*=".pdf" i]').count(), 0);
  assert.equal(await page.getByRole('button', { name: /скачать|редактировать/i }).count(), 0);
  const preview = section.locator('.hero-strip img');
  assert(await preview.evaluate(img => !img.dispatchEvent(new Event('contextmenu', {bubbles:true,cancelable:true}))));
  await page.emulateMedia({media:'print'});
  assert(await section.isHidden());
  await page.emulateMedia({media:'screen'});
  const floorStat = page.locator('.card').filter({ has: section }).locator('.stat').filter({ hasText: /^1этаж$/ });
  assert.equal(await floorStat.count(), 1);
  assert.equal(await page.locator('[data-id="another-house"] .album-contents').count(), 1);
  assert.equal(await page.locator('.start-tour').count(), 1);
  for (const [type, pages] of [['interiors', 65], ['architecture', 21]]) {
    const details = section.locator('.' + type + ' .contents');
    if (type === 'architecture') await details.locator('summary').click();
    const counts = await details.locator('tbody td').allTextContents();
    assert.equal(counts.reduce((sum, n) => sum + Number(n), 0), pages);
    assert.equal(await details.locator('tfoot td').textContent(), String(pages));
    await assertFit(page, type, ['.package-17326', '.book-section', '.contents[open]', '.contents[open] table']);
    await details.locator('summary').click();
  }
  await section.locator('.glance summary').click();
  await section.locator('.sample-list button').last().click();
  await page.waitForFunction(() => document.querySelector('.sample-hero img')?.naturalWidth > 0);
  assert.equal(await section.locator('.sample-list button').count(), 7);
  await assertFit(page, 'interior views', ['.sample-hero', '.sample-list']);
  await page.getByRole('button', { name: '2-этажные', exact: true }).click();
  assert.equal(await page.locator('.start-tour').count(), 0);
  await page.getByRole('button', { name: '1-этажные', exact: true }).click();
  await page.locator('.start-tour').click();
  const tour = page.frameLocator('.ah-tour-sheet iframe');
  await tour.locator('#pins [data-to=hall]').waitFor();
  await assertFit(page, 'tour', ['.ah-tour-sheet', '.ah-tour-sheet iframe']);
  assert.equal(await tour.locator('[download],a[href*=".pdf" i]').count(), 0);
  await tour.locator('#about').click();
  await tour.locator('.interiors .contents summary').click();
  assert.equal(await tour.locator('.interiors tbody tr').count(), 12);
  assert.equal(await tour.locator('.interiors tbody tr').filter({ hasText: 'Потолки, карнизы и встроенное освещение' }).locator('td').textContent(), '4');
  await tour.locator('#infoAction').click();
  await tour.locator('#leave').click();
  await page.locator('.ah-tour-sheet').waitFor({ state: 'detached' });
  if (profile.width === 390) {
    await page.goto(origin + '/catalog.html?t=tour-fixture#tour');
    await tour.locator('#leave').waitFor();
    await page.evaluate(() => closePublicCatalog());
    await page.locator('.ah-tour-sheet').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.start-tour').count(), 0);
    await page.goto(origin + '/catalog.html?t=expired#tour');
    await page.locator('.state-msg').filter({ hasText: /ссылк/i }).waitFor();
    assert.equal(await page.locator('iframe, .package-17326').count(), 0);
  }
}

async function brief(page) {
  for (const suffix of ['', '?token=expired']) {
    await page.goto(`${origin}/tz.html${suffix}`);
    await page.locator('.state-screen h2').filter({ hasText: /ссылка недействительна|форма не найдена/i }).waitFor();
    await assertFit(page, 'brief link message', ['.state-screen']);
  }

  await page.goto(`${origin}/tz.html?token=fixture`);
  const name = page.getByLabel('Ваше имя');
  const containers = ['.section', '.section-header', '.q', '.q-label', '.chip-option', '.ref-upload', '.submit-bar',
    '.q input:is([type="text"],[type="tel"],[type="number"])', '.q textarea'];
  await name.click();
  await name.fill('Иван Иванов Иванович');
  await assertFit(page, 'brief with text field focused', containers);

  for (const [service, section] of [
    ['Архитектурное проектирование (АР)', 'ar'],
    ['Дизайн интерьера (ДИ)', 'di'],
    ['Ландшафтный дизайн', 'landscape_site']
  ]) {
    await page.locator(`[data-field="service_type"][data-value="${service}"]`).click();
    if (section === 'landscape_site') await page.locator('.chip-option[data-field="ld_tariff"]').click();
    await page.locator(`[data-section="${section}"]`).waitFor();
    await assertFit(page, `brief ${service}`, containers);
    if (section === 'ar') {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.locator('[data-section="ar"] .ref-upload').click()
      ]);
      assert(chooser.isMultiple(), 'Brief label must open the multiple-image picker');
      await chooser.setFiles([]);
      await assertFit(page, 'brief after cancelling reference selection', containers);
    }
  }

  const field = page.getByLabel('Площадь проектирования, м² (если не весь участок)');
  await field.click();
  await field.fill('1450');
  await assertFit(page, 'brief with number field focused', containers);
  const notes = page.getByLabel('Любая другая важная информация');
  await notes.click();
  await notes.fill('Уточнить состав работ и порядок оплаты.');
  await assertFit(page, 'brief with multiline field focused', containers);
}

async function legalPages(page) {
  await page.goto(`${origin}/privacy-instagram.html`);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await assertFit(page, 'privacy notice', ['main', 'h1', 'p', 'li', 'footer']);
  await page.getByRole('link', { name: 'удаление данных Instagram и каталога' }).click();
  await page.getByRole('heading', { name: 'Удаление данных ARHITTEK Catalog' }).waitFor();
  await assertFit(page, 'data deletion instructions', ['h1', 'p', 'li']);
}

async function runProfile(browser, profile) {
  const context = await browser.newContext({
    ...(profile.touch ? devices['iPhone 13'] : {}),
    viewport: { width: profile.width, height: profile.height },
    reducedMotion: 'reduce', serviceWorkers: 'block'
  });
  try {
    await context.addInitScript({ content: `${mock};(${seed.toString()})()` });
    await context.route('**/*', routeLocal);
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const results = [];
    for (const scenario of [catalogue, interiorTour, brief, legalPages]) {
      try {
        await scenario(page, profile);
        results.push({ scenario: scenario.name, passed: true });
      } catch (error) {
        results.push({ scenario: scenario.name, passed: false, error: error.message });
      } finally {
        await page.setViewportSize({ width: profile.width, height: profile.height });
      }
    }
    assert.deepEqual(errors, [], 'Standalone pages raised browser errors');
    return results;
  } finally {
    await context.close();
  }
}

async function main() {
  const selected = (process.env.LAYOUT_ENGINES || 'chromium').split(',').map(engine => engine.trim());
  const results = [];
  for (const engine of selected) {
    assert(engines[engine], `Unknown browser engine: ${engine}`);
    const browser = await engines[engine].launch(engine === 'chromium' ? {
      executablePath: process.env.BROWSER_EXECUTABLE,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    } : {});
    try {
      for (const profile of profiles) {
        const label = `${engine} ${profile.width}×${profile.height}`;
        for (const result of await runProfile(browser, profile)) {
          results.push(result);
          console.log(`${result.passed ? 'PASS' : 'FAIL'} ${label} ${result.scenario}`);
          if (!result.passed) console.error(result.error);
        }
      }
    } finally {
      await browser.close();
    }
  }
  const passed = results.filter(result => result.passed).length;
  console.log(`Public layout matrix: ${passed}/${results.length} passed`);
  if (passed !== results.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
