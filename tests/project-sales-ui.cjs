const assert=require('node:assert/strict');

module.exports=async({page,el,click,fill,select,screenshot})=>{
  const option=id=>page.locator('[data-sale-card="'+id+'"]');
  const start=async id=>{
    await page.evaluate(id=>{closeProjectSheet();openProjectSheet(id);},id);
    await click('project-tab-overview');
  };
  const save=async()=>{
    await page.evaluate(()=>saveProject());
    assert.ok(!await el('projectSheetOverlay').isVisible(),await el('toast').textContent());
  };
  const totals=()=>page.evaluate(()=>Array.from(catalogSales(),([k,v])=>[k,v.total,v.revised]).sort());
  await page.evaluate(()=>{
    __db.project_cards=[
      {id:'a',project_number:'00123',title:'Проект №00123 — Уютный дом',floors:1,total_area:'169,51',footprint:'12 × 15'},
      {id:'b',project_number:'123',title:'Дом на склоне с очень длинным названием в карточке',floors:2,total_area:'175',footprint:'10 × 12'},
      {id:'archived',title:'Архив',deleted_at:'2026-10-09'}];
  });
  await start();
  await select('pf-category','build');assert.ok(!await el('pf-sale-kind').isVisible());
  await select('pf-category','design');assert.ok(!await el('pf-sale-kind').isVisible());
  await select('pf-category','arch');await select('pf-sale-kind','revision');
  await option('a').waitFor();
  assert.equal(await option('archived').count(),0);
  await click('project-tab-money');await click('pf-save');
  assert.equal(await el('project-tab-overview').getAttribute('aria-selected'),'true');
  assert.equal(await page.evaluate(()=>__db.projects.length),1);
  if(process.env.SERVICE_SHOTS)await page.waitForTimeout(2600);
  for(const [width,height] of [[320,600],[390,844],[1366,920]]){
    await page.setViewportSize({width,height});
    await el('pf-sale-kind').evaluate(e=>e.scrollIntoView({block:'center'}));
    await page.waitForTimeout(100);
    await screenshot('catalog-picker-'+width);
    assert.ok(await el('pf-sale').evaluate(e=>{
      const s=e.closest('.sheet'),r=s.getBoundingClientRect();
      return s.scrollWidth<=s.clientWidth+1&&[...e.querySelectorAll('button,input,select')].every(b=>{
        const a=b.getBoundingClientRect();return !b.offsetWidth||(a.left>=r.left&&a.right<=r.right+1);
      });
    }));
  }
  await fill('pf-sale-search','№00123');assert.equal(await option('b').count(),0);
  await option('a').click();
  assert.equal(await el('pf-name').inputValue(),'Готовый проект №00123 с корректировкой');
  await el('pf-sale-kind').evaluate(e=>e.scrollIntoView({block:'center'}));
  await screenshot('catalog-selected');
  await fill('pf-name','Название заказчика');
  await fill('pf-area','99');await select('pf-sale-kind','ready');await select('pf-sale-kind','revision');
  assert.equal(await el('pf-name').inputValue(),'Название заказчика');
  await save();
  const order=await page.evaluate(()=>__db.projects.at(-1));
  assert.deepEqual([order.catalog_card_id,order.catalog_with_revision,order.area],['a',true,99]);
  await start(order.id);await el('pf-sale-title').getByText(/00123/).waitFor();
  assert.equal(await el('pf-sale-kind').inputValue(),'revision');
  await save();assert.deepEqual(await totals(),[['a',1,1]]);
  await start();await select('pf-category','arch');await select('pf-sale-kind','ready');
  await fill('pf-sale-search','уютный');await option('a').click();await save();
  const id=await page.evaluate(()=>__db.projects.at(-1).id);
  assert.deepEqual(await totals(),[['a',2,1]]);
  await page.evaluate(()=>{
    cardsData=__db.project_cards.filter(c=>!c.deleted_at);
    document.querySelector('.nav-btn[data-view="view-cards"]').click();renderCardsList();
  });
  const counts=page.locator('#cards-list .catalog-sales');
  await counts.first().waitFor();
  assert.deepEqual(await counts.allTextContents(),['2 продажи']);
  await page.setViewportSize({width:390,height:844});await counts.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await screenshot('catalog-count');
  await page.evaluate(()=>viewCard('a'));
  assert.match(await el('cardViewerCounter').textContent(),/2 продажи/);
  assert.doesNotMatch(await el('cardViewerFrame').getAttribute('srcdoc'),/catalog-sales|2 продажи/);
  await page.evaluate(()=>viewCard('b'));
  assert.doesNotMatch(await el('cardViewerCounter').textContent(),/продаж/);
  await page.evaluate(()=>{closeCardViewer();document.querySelector('.nav-btn[data-view="view-projects"]').click();});
  await start(id);await click('pf-sale-change');await option('b').click();
  assert.equal(await el('pf-name').inputValue(),'Готовый проект №123');
  await save();
  assert.deepEqual(await totals(),[['a',1,1],['b',1,0]]);
  await start(id);await el('pf-sale-title').getByText(/123/).waitFor();
  await select('pf-sale-kind','');await fill('pf-name','Индивидуальный заказ');await save();
  assert.deepEqual(await totals(),[['a',1,1]]);
  await page.evaluate(id=>{__db.projects.find(p=>p.id===id).deleted_at='2026-12-26';return loadAll();},order.id);
  assert.deepEqual(await totals(),[]);
  await page.evaluate(id=>{__db.projects.find(p=>p.id===id).deleted_at=null;return loadAll();},order.id);
  assert.deepEqual(await totals(),[['a',1,1]]);
  assert.ok(await page.evaluate(()=>{
    const owner=isOwner;
    try{isOwner=()=>false;renderCardsList();return !document.querySelector('#cards-list .catalog-sales')&&!catalogSales().size;}
    finally{isOwner=owner;}
  }));
};
