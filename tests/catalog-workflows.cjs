'use strict';
// Local fixtures only. Test both a shared link and the owner workspace.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const playwright=require('playwright');
const root=path.resolve(__dirname,'..');
const images=['front','side','plan'].map(name=>'https://images.test/'+name+'.svg');
const card={id:'house',title:'Проект №123 — Берег',project_number:'123',total_area:'912.57',footprint:'21,40 × 18,35 м',
  floors:1,tags:['Современный','Плоская кровля'],price:'72360',images,thumbnails:images,updated_at:'2026-01-01T10:00:00Z'};

async function run(engine){
  const browser=await playwright[engine].launch({executablePath:engine==='chromium'?process.env.BROWSER_EXECUTABLE||undefined:undefined});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',hasTouch:true,isMobile:true});
    await context.addInitScript({content:fs.readFileSync(path.join(__dirname,'mock.js'),'utf8')+
      '\n__db.project_cards=['+JSON.stringify(card)+'];__db.share_links=[{id:"first",token:"fixture",project_id:"house",floors_filter:"all",label:"Пример",created_at:"2026-03-01"}];'});
    await context.route('**/*',r=>{
      const u=new URL(r.request().url()),file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));
      if(u.hostname==='app.test'&&fs.existsSync(file))return r.fulfill({path:file});
      if(u.hostname==='images.test')return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="600" height="500"><rect width="100%" height="100%" fill="#ddeafa"/></svg>'});
      return r.fulfill({body:'',contentType:'text/javascript'});
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(9000);
    page.on('dialog',d=>d.dismiss());
    await page.goto('https://app.test/');
    await page.waitForFunction(()=>typeof state!=='undefined'&&state.financialDataReady&&!loadAllInFlight);
    await page.click('#nav-cards');
    const cardOpen=page.locator('#cards-list .catalog-list-title');
    await cardOpen.waitFor();
    for(const [width,height] of [[320,568],[390,844],[430,932],[844,390],[1280,800]]){
      await page.setViewportSize({width,height});
      assert(await page.locator('#view-cards').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Internal catalogue fits '+width);
      if(width<800)assert((await cardOpen.boundingBox()).y<height-88,'First card visible at '+width);
    }
    await page.setViewportSize({width:390,height:844});
    await page.click('#catalog-extra summary');
    await page.click('#style-filters [data-style="classic"]');
    assert.match(await page.locator('#catalog-conditions').textContent(),/Классический/);
    await page.click('#view-cards .catalog-reset');
    await cardOpen.press('Enter');
    await page.locator('#cardViewerFrame').waitFor();
    const frame=page.frameLocator('#cardViewerFrame');
    const ownerZoom=frame.locator('.catalog-zoom[open]');
    for(const [tab,selector,src,label] of [
      ['Фасад','.swiper-slide:first-child .catalog-facade-open',images[0],'Закрыть фото'],
      ['Фасад','.swiper-slide:nth-child(2) .catalog-facade-open',images[1],'Закрыть фото'],
      ['1-й этаж','.panel.active .catalog-plan-open',images[2],'Закрыть план']
    ]){
      if(tab==='Фасад'&&src===images[1])await frame.getByRole('button',{name:'Следующее фото'}).click();
      if(tab!=='Фасад')await frame.getByRole('button',{name:tab,exact:true}).click();
      await frame.locator(selector).tap();
      await ownerZoom.waitFor();
      assert.equal(await ownerZoom.locator('img').getAttribute('src'),src);
      await page.waitForFunction(()=>document.querySelector('#cardViewerFrame').hasAttribute('data-image-open'));
      const rect=await page.locator('#cardViewerFrame').boundingBox();
      assert(Math.abs(rect.width-390)<2&&Math.abs(rect.height-844)<2,'Owner viewer fills the device');
      await ownerZoom.getByRole('button',{name:'Увеличить',exact:true}).click();
      assert.equal(await ownerZoom.getByRole('button',{name:'Исходный размер'}).innerText(),'150%');
      if(label==='Закрыть план')await page.setViewportSize({width:844,height:390});
      await ownerZoom.getByRole('button',{name:label}).click();
      await ownerZoom.waitFor({state:'hidden'});
      await page.waitForFunction(()=>!document.querySelector('#cardViewerFrame').hasAttribute('data-image-open'));
      assert.equal(await frame.locator('.tab.active').innerText(),tab);
      await page.setViewportSize({width:390,height:844});
    }
    await page.click('#cardViewerEditBtn');
    for(const mode of ['dark','light']){
      const contrast=await page.evaluate(theme=>{
        document.documentElement.dataset.studioTheme=theme;
        const lum=rgb=>rgb.match(/\d+/g).slice(0,3).map(v=>Number(v)/255).reduce((n,c,i)=>n+[.2126,.7152,.0722][i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4),0);
        const bg=lum(getComputedStyle(document.querySelector('.ce-editor-form')).backgroundColor);
        const fg=lum(getComputedStyle(document.querySelector('#feature-btn-basement').parentElement).color);
        const style=getComputedStyle(document.querySelector('#style-btn-modern'));
        const on=lum(style.color),fill=lum(style.backgroundColor);
        return Math.min((Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05),(Math.max(on,fill)+.05)/(Math.min(on,fill)+.05));
      },mode);
      assert(contrast>=4.5,mode+' switch contrast '+contrast);
    }

    // An old editor can update independent fields but cannot clobber a concurrent title.
    await page.click('#feature-btn-flat');
    await page.evaluate(()=>Object.assign(__db.project_cards[0],{title:'Проект №123 — Новое имя',updated_at:'2026-03-01T10:00:00Z'}));
    await page.click('#ce-save-btn');
    await page.locator('#cardEditorOverlay').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[__db.project_cards[0].title,__db.project_cards[0].tags]),['Проект №123 — Новое имя',['Современный']]);
    await page.evaluate(()=>openCardEditor('house'));
    await page.fill('#ce-title','Мой вариант');
    await page.evaluate(()=>Object.assign(__db.project_cards[0],{title:'Другое название',updated_at:'2026-03-02T10:00:00Z'}));
    const conflict=await page.evaluate(async()=>saveCard());
    assert.match(conflict.error,/уже изменили/);
    assert.equal(await page.inputValue('#ce-title'),'Мой вариант');
    assert.equal(await page.evaluate(()=>__db.project_cards[0].title),'Другое название');
    await page.evaluate(()=>{window.confirm=()=>false;openCardEditor(null);});
    await page.click('#style-btn-modern');
    await page.click('#cardEditorOverlay button[onclick="closeCardEditor()"]');
    assert(await page.locator('#cardEditorOverlay').isVisible());
    assert.equal(await page.getAttribute('#style-btn-modern','aria-pressed'),'true');
    await page.evaluate(()=>{closeCardEditor();openCardEditor(null);});
    assert.equal(await page.getAttribute('#style-btn-modern','aria-pressed'),'false');
    await page.evaluate(()=>closeCardEditor());

    // Hold a successful global insert until a different project-specific request completes.
    await page.click('#cards-admin-bar button[onclick="createShareLink()"]');
    await page.evaluate(()=>{
      const from=sb.from.bind(sb);
      window.nextInsert='hold';
      sb.from=table=>{
        const q=from(table);
        if(table!=='share_links')return q;
        const insert=q.insert.bind(q);
        q.insert=async row=>{
          const mode=window.nextInsert;
          window.nextInsert=null;
          const result=await insert(row);
          if(mode==='hold')await new Promise(resolve=>window.releaseLink=resolve);
          if(mode==='lost')throw Error('Network disconnected');
          return result;
        };
        return q;
      };
    });
    await page.click('#sl-create');
    await page.waitForFunction(()=>window.releaseLink);
    assert(await page.isDisabled('#sl-create'));
    await page.evaluate(()=>generateShareLink());
    assert.equal(await page.evaluate(()=>__db.share_links.length),2);
    await page.click('#shareLinkOverlay .sheet-close');
    await page.click('#cards-list .icon-btn');
    await page.click('#sl-create');
    await page.locator('#sl-result').waitFor();
    const single=await page.inputValue('#sl-url');
    await page.evaluate(()=>releaseLink());
    assert.equal(await page.inputValue('#sl-url'),single);
    assert.equal(await page.evaluate(url=>__db.share_links.find(link=>url.endsWith(link.token)).project_id,single),'house');
    assert.match(await page.textContent('#sl-summary'),/123/);
    await page.selectOption('#sl-expires','30');
    assert.equal(await page.inputValue('#sl-url'),'');
    assert(!await page.locator('#sl-result').isVisible());
    await page.evaluate(()=>window.nextInsert='lost');
    await page.click('#sl-create');
    await page.waitForFunction(()=>document.querySelector('#sl-create').textContent==='Повторить');
    const beforeRetry=await page.evaluate(()=>__db.share_links.length);
    await page.click('#sl-create');
    await page.locator('#sl-result').waitFor();
    assert.equal(await page.evaluate(()=>__db.share_links.length),beforeRetry);
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw new DOMException('Denied','NotAllowedError');}}}));
    await page.click('#sl-result button');
    assert.match(await page.textContent('#sl-status'),/вручную/);
    assert.equal(await page.evaluate(()=>document.activeElement.id),'sl-url');
    await page.click('#shareLinkOverlay .sheet-close');
    await page.evaluate(()=>{createShareLink();});
    assert.equal(await page.inputValue('#sl-filter'),'all');
    await page.click('#sl-create');
    await page.locator('#sl-result').waitFor();
    await page.selectOption('#sl-filter','2');
    assert.equal(await page.inputValue('#sl-url'),'');
    await page.evaluate(async()=>{
      document.getElementById('shareLinkOverlay').classList.remove('active');
      __fail={table:'share_links',op:'select'};
      await renderShareLinks();
      __fail=null;
    });
    assert.match(await page.textContent('#cards-links-list'),/Не удалось/);
    await page.click('#cards-links-list button');
    const first=page.locator('.catalog-link-row').first();
    await first.locator('.btn-secondary').click();
    assert.match(await first.textContent(),/вручную/);
    assert((await first.locator('input').inputValue()).includes('catalog.html?t='));

    // Logout must also work if the optional OCR script was never loaded.
    const cleared=await page.evaluate(()=>{
      openCardEditor('house');
      const orig=window.CatalogScreenshot;
      window.CatalogScreenshot=undefined;
      clearPrivateCatalog();
      window.CatalogScreenshot=orig;
      return [cardsData.length,cardViewerList.length,document.getElementById('ce-title').value,document.getElementById('cards-links-list').childElementCount];
    });
    assert.deepEqual(cleared,[0,0,'',0]);
    await page.goto('https://app.test/catalog.html?t=fixture');
    await page.locator('.card').waitFor();
    assert.equal(await page.textContent('.stat-area'),'913');
    assert.equal(await page.locator('.stat-val').last().textContent(),'21 × 18 м');
    await page.getByRole('button',{name:'Следующее фото'}).press('Enter');
    assert.equal(await page.locator('.swiper-dot.active').getAttribute('id'),'dot-0-1');
    await page.getByRole('button',{name:'Предыдущее фото'}).press('Enter');
    assert.equal(await page.locator('.swiper-dot.active').getAttribute('id'),'dot-0-0');
    if(engine==='chromium'){
      const cdp=await context.newCDPSession(page);
      const b=await page.locator('.swiper-wrap').boundingBox();
      const finger=(type,x)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x===null?[]:[{x,y:b.y+b.height*.53,id:0}]});
      await finger('touchStart',b.x+b.width*.72);
      await finger('touchMove',b.x+b.width*.48);
      await finger('touchMove',b.x+b.width*.28);
      await finger('touchEnd',null);
      await page.waitForFunction(()=>document.querySelector('.swiper-dot.active')?.id==='dot-0-1');
      assert.equal(await page.locator('.catalog-zoom[open]').count(),0);
      // Wait until the horizontal transition settles before a separate touch.
      await page.waitForFunction(()=>{
        const track=document.querySelector('.swiper-track');
        return Math.abs(new DOMMatrix(getComputedStyle(track).transform).m41+track.clientWidth)<1;
      });
      await page.getByRole('button',{name:'Предыдущее фото'}).tap();
      await page.waitForFunction(()=>document.querySelector('.swiper-dot.active')?.id==='dot-0-0');
    }
    await page.locator('.swiper-slide:first-child .catalog-facade-open').tap();
    await page.locator('.catalog-zoom[open]').waitFor();
    assert.equal(await page.locator('.catalog-zoom img').getAttribute('src'),images[0]);
    if(engine==='chromium'){
      const cdp=await context.newCDPSession(page);
      const touch=(type,xs)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:xs.map((x,id)=>({x,y:415,id}))});
      await touch('touchStart',[140,240]);
      await touch('touchMove',[70,310]);
      await touch('touchEnd',[]);
      await page.waitForFunction(()=>parseInt(document.querySelector('.catalog-zoom button:nth-child(2)').textContent)>=200);
      await page.screenshot({path:'facade-zoom-test.png'});
    }
    await page.getByRole('button',{name:'Увеличить',exact:true}).click();
    assert(parseInt(await page.getByRole('button',{name:'Исходный размер'}).innerText())>100);
    await page.getByRole('button',{name:'Закрыть фото'}).click();
    await page.locator('.catalog-zoom').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'1-й этаж',exact:true}).press('Enter');
    await page.locator('.catalog-plan-open').press('Enter');
    await page.locator('.catalog-zoom[open]').waitFor();
    await page.keyboard.press('+');
    assert.equal(await page.getByRole('button',{name:'Исходный размер'}).textContent(),'150%');
    await page.keyboard.press('0');
    if(engine==='chromium'){
      const cdp=await context.newCDPSession(page);
      const touch=(type,xs)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:xs.map((x,id)=>({x,y:415,id}))});
      await touch('touchStart',[140,240]);
      await touch('touchMove',[70,310]);
      await touch('touchEnd',[]);
      await page.waitForFunction(()=>parseInt(document.querySelector('.catalog-zoom button:nth-child(2)').textContent)>=200);
      await touch('touchStart',[180]);
      await touch('touchMove',[110]);
      await touch('touchEnd',[]);
      await page.waitForFunction(()=>document.querySelector('.catalog-zoom img').style.transform.includes('translate(-'));
    }
    await page.keyboard.press('Escape');
    await page.locator('.catalog-zoom').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Фасад'}).press('Enter');
    assert.equal(await page.locator('.tab[aria-pressed="true"]').textContent(),'Фасад');
    await page.setViewportSize({width:320,height:680});
    await page.evaluate(()=>document.documentElement.style.fontSize='200%');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Text resize');
    await page.getByRole('button',{name:'1-й этаж',exact:true}).click();
    await page.locator('.catalog-plan-open').click();
    await page.evaluate(async()=>{__db.share_links=[];await refreshCatalogPrices();});
    assert.equal(await page.locator('.catalog-zoom[open],.card').count(),0);
    assert.deepEqual(errors,[]);
    console.log(engine,'catalogue owner, sharing, race conditions, public navigation and zoom passed');
  }finally{await browser.close();}
}
(async()=>{for(const engine of (process.env.LAYOUT_ENGINES||'chromium').split(','))await run(engine);})().catch(err=>{console.error(err);process.exitCode=1;});
