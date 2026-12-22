// Exercise the public client with a local, mutable API fixture only.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium, webkit } = require('playwright');
const root = path.resolve(__dirname, '..');
const mock = `window.supabase={createClient:()=>({
  rpc: async(name,args)=>({data:name === 'get_catalog_display_preferences' ? {} : await fetch('/fixture'+(args.p_prices_only?'?light=1':'')).then(r=>r.json())}),
  from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:await fetch('/rates').then(r=>r.json()),error:null})})})})
})}`;
function card(id){
  return {id:String(id), project_number:String(id), title:'Дом №'+id, floors:1, total_area:'170', price:'', images:['/a.svg','/b.svg','/p.svg']};
}
async function check(browser,width,source){
  const page = await browser.newPage({viewport:{width,height:820}});
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', err=>errors.push(err.message));
  const data = {link:{floors_filter:'all',source:null},cards:[card(9950),card(9951),card(9952)],individual_design_rate:500};
  const rates={rate_under_100:150,rate_100_to_400:100,rate_over_400:80,minimum_project_price:0};
  const calls=[];
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname==='cdn.jsdelivr.net') return route.fulfill({contentType:'text/javascript',body:mock});
    if(url.hostname!=='catalog.test') return route.abort();
    if(url.pathname==='/rates') return route.fulfill({json:rates});
    if(url.pathname==='/fixture'){
      const light=url.searchParams.has('light');
      calls.push(light?'light':'full');
      const cards = light ? data.cards.map(({id,price,total_area})=>({id,price,total_area})) : data.cards;
      return route.fulfill({json:{...data,cards}});
    }
    if(url.pathname.endsWith('.svg')) return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="grey"/></svg>'});
    const file=path.join(root,url.pathname.slice(1));
    if(fs.existsSync(file))return route.fulfill({path:file});
    return route.abort();
  });
  const tick=()=>page.evaluate(()=>refreshCatalogPrices());
  const money=()=>page.locator('.card[data-id="9951"] .catalog-price-value').first().evaluate(el=>el.textContent.replace(/\s/g,''));
  await page.goto('https://catalog.test/catalog.html?t=fake-regular-site-test&utm_source='+source+'&project=9951');
  const selected=page.locator('.card[data-id="9951"]');
  await selected.waitFor();
  assert.deepEqual(calls,['full']);
  if(source!=='site'){
    data.cards.unshift(card(9949));
    await page.evaluate(()=>{lastFullCatalogAt=0;return refreshCatalogPrices({type:'visibilitychange'});});
    assert.deepEqual(calls,['full','light']);
    assert.equal(await page.locator('.card').count(),3);
    await page.close();
    return;
  }
  assert.equal(await page.locator('.card').first().getAttribute('data-id'),'9951');
  for(const a of [selected.locator('a.btn-primary'),page.locator('#catalogContact')]){
    const url=new URL(await a.getAttribute('href'));
    assert.match(url.searchParams.get('text'),/Я с сайта arhittek\.ru\./);
  }
  assert.equal(await money(),'17000₽');
  await selected.locator('.tab').nth(1).click();
  await selected.locator('.catalog-plan-open').click();
  await page.locator('.catalog-zoom-controls button').nth(2).click();
  const state=()=>page.evaluate(()=>[scrollY, document.querySelector('.catalog-zoom[open] img')?.style.transform, document.querySelector('.card[data-id="9951"] .tab.active').textContent]);
  const old=await state();
  assert.ok(old[1]);
  rates.minimum_project_price=27000;
  await tick();
  assert.deepEqual(await state(),old);
  assert.equal(await money(),'27000₽');
  data.cards[1].price='38000';
  await page.evaluate(()=>{lastFullCatalogAt=0;return refreshCatalogPrices();});
  assert.deepEqual(await state(),old);
  assert.equal(await money(),'38000₽');
  assert.deepEqual(calls,['full','light','full']);
  await page.locator('.catalog-zoom-controls button').last().click();
  await page.locator('.catalog-zoom').waitFor({state:'detached'});
  data.cards.unshift(card(9949));
  await tick();
  assert.deepEqual(calls.slice(-2),['light','full']);
  assert.equal(await page.locator('.card').count(),4);
  assert.equal(await page.locator('.card').first().getAttribute('data-id'),'9951');
  data.cards.shift();
  await tick();
  assert.deepEqual(calls.slice(-1),['light']);
  assert.equal(await page.locator('.card').count(),3);
  data.cards[1].images[0]='/new.svg';
  await page.evaluate(()=>{lastFullCatalogAt=Date.now()-62000;document.dispatchEvent(new Event('visibilitychange'));});
  await selected.locator('img[src="/new.svg"]').waitFor({state:'attached'});
  assert.equal(calls.at(-1),'full');
  assert.deepEqual(errors,[]);
  data.link=null;
  await tick();
  assert.equal(await page.locator('.card').count(),0);
  await page.close();
}
(async()=>{
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch();
    try {
      for (const width of [390,1280]){
        await check(browser,width,'site');
        console.log(engine.name(),width,'site contacts, rate, live price, zoom, additions, deletions, photos and access revocation OK');
      }
      await check(browser,390,'instagram');
      console.log(engine.name(),'Instagram refresh unchanged');
    } finally { await browser.close(); }
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
