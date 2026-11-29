const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { chromium } = require('playwright');
const root = path.join(__dirname, '..');

async function database(){
  const db = new PGlite();
  try{
    await db.exec(`
      create schema arhittek_security;
      create role anon; create role authenticated;
      create function public.has_session() returns boolean language sql as
        $$select current_setting('test.actor',true) in ('staff','owner')$$;
      create function public.has_admin_session() returns boolean language sql as
        $$select coalesce(current_setting('test.actor',true)='owner',false)$$;
      create table public.share_links(token text, deleted_at timestamptz, expires_at timestamptz);
      insert into public.share_links values ('active-example',null,now()+interval '1 day'),
        ('revoked-example',now(),null),('expired-example',null,now()-interval '1 day');
    `);
    await db.exec(fs.readFileSync(path.join(root,'supabase/studio-preferences.sql'),'utf8'));
    await db.exec("set role anon; set test.actor='visitor'");
    const save = (key,val)=>db.query('select public.save_studio_preference($1,$2::jsonb) s',[key,JSON.stringify(val)]);
    await assert.rejects(save('theme','dark'),e=>e.code==='42501');
    await assert.rejects(db.query('select public.get_studio_preferences()'),e=>e.code==='42501');
    await assert.rejects(db.query('select * from arhittek_security.studio_preferences'),e=>e.code==='42501');
    await db.exec("set test.actor='owner'");
    await save('theme','dark');
    await save('catalogPhone','79111111111');
    const saved = (await save('objectMarkup',12.75)).rows[0].s;
    assert.equal(saved.revision,3);
    assert.deepEqual(saved.prefs,{theme:'dark',catalogPhone:'79111111111',objectMarkup:12.75});
    for(const [key,value] of [['objectMarkup',101],['objectMarkup',0.001],['designRate',-10],['motion','false'],['theme','blue'],['theme',null],['catalogPhone','bad'],['unknown',1]]){
      await assert.rejects(save(key,value),e=>e.code==='22023');
    }
    await db.exec("set test.actor='staff'");
    assert.deepEqual((await db.query('select public.get_studio_preferences() s')).rows[0].s,saved);
    await assert.rejects(save('theme','light'),e=>e.code==='42501');
    for(const [token,expected] of [['active-example',{catalogPhone:'79111111111'}],['expired-example',{}],['revoked-example',{}],['bad',{}]]){
      assert.deepEqual((await db.query('select public.get_catalog_display_preferences($1) s',[token])).rows[0].s,expected);
    }
  } finally {await db.close();}
}

async function browserChecks(){
  const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox']});
  try{
    const ctx = await browser.newContext({viewport:{width:390,height:844},colorScheme:'dark',serviceWorkers:'block'});
    const mock = fs.readFileSync(path.join(__dirname,'mock.js'),'utf8');
    await ctx.addInitScript({content:mock+`
      __db.projects.push({id:'test-project',name:'Проект дома',category_id:'arch',status_id:'active',client_name:'Семья',address:'Тестовая, 1'});
      __db.project_cards=[{id:'card',project_number:'12026',title:'Дом',images:[],floors:2,total_area:'120'}];
      __db.share_links=[{id:'link',token:'valid-studio-catalog-link',expires_at:null,floors_filter:'all'}];
    `});
    await ctx.route('**/*',route=>{
      const u = new URL(route.request().url());
      const name = u.pathname.slice(1)||'index.html';
      if(u.host==='app.test' && fs.existsSync(path.join(root,name)))return route.fulfill({path:path.join(root,name)});
      return route.fulfill({body:'',contentType:'text/javascript'});
    });
    const page = await ctx.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const ready = ()=>page.waitForFunction(()=>typeof isOwner==='function' && isOwner() && !loadAllInFlight && studioRevision>=0);
    await page.goto('https://app.test/');
    await ready();
    await page.locator('#settingsBtn').click();
    assert.equal(await page.locator('#view-settings details.studio-group').count(),8);
    const match = async(q,count)=>{
      await page.locator('#studio-search').fill(q);
      assert.equal(await page.locator('.studio-group:visible').count(),count);
    };
    await match('уведомления',1); await match('ыыыы',0); await match('',8);
    const open = async(key)=>{
      const group=page.locator('#studio-'+key);
      if(!await group.evaluate(el=>el.open))await group.locator('summary').first().click();
    };
    const saved = key=>page.waitForFunction(k=>!studioPending.has(k),key);
    await open('look');
    await page.locator('#pref-theme').selectOption('system');
    await saved('theme');
    assert.equal(await page.locator('html').getAttribute('data-studio-theme'),'dark');
    await page.emulateMedia({colorScheme:'light'});
    await page.waitForFunction(()=>document.documentElement.dataset.studioTheme==='light');
    await page.locator('#pref-theme').selectOption('dark');await saved('theme');
    await open('projects');
    const address=page.getByRole('switch',{name:'Адрес в списке',exact:true});
    const appearance=el=>[getComputedStyle(el).width,getComputedStyle(el).height,getComputedStyle(el).backgroundColor,getComputedStyle(el,'::before').backgroundColor];
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.deepEqual(await address.evaluate(appearance),['39px','24px','rgb(36, 132, 78)','rgb(255, 255, 255)']);
    await address.focus();await page.keyboard.press('Space');await saved('projectAddress');
    assert.equal(await address.isChecked(),false);
    assert.deepEqual(await address.evaluate(appearance),['39px','24px','rgb(132, 140, 148)','rgb(255, 255, 255)']);
    await page.locator('#pref-projectTab').selectOption('files');await saved('projectTab');
    await page.locator('#pref-designRate').fill('550');
    await page.locator('[data-save-pref=designRate]').click();await saved('designRate');
    await open('construction');
    await page.locator('#pref-objectMarkup').fill('12.5');
    await page.locator('[data-save-pref=objectMarkup]').click();await saved('objectMarkup');
    await open('catalog');
    await page.locator('#pref-catalogPhone').fill('+7 (911) 111-11-11');
    await page.locator('[data-save-pref=catalogPhone]').click();await saved('catalogPhone');
    await page.locator('#pref-catalogPrices').uncheck();await saved('catalogPrices');
    await page.locator('#pref-catalogIncludes').uncheck();await saved('catalogIncludes');
    await page.evaluate(()=>window.__fail={rpc:'save_studio_preference'});
    await page.locator('#pref-catalogIncludes').click();await saved('catalogIncludes');
    assert.equal(await page.locator('#pref-catalogIncludes').isChecked(),false);
    assert.match(await page.locator('#studio-sync').innerText(),/Не удалось/);
    await page.evaluate(()=>window.__fail=null);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await open('company');
    await page.locator('#studio-company-link').click();await page.locator('#companyBack').click();
    assert.ok(await page.locator('#view-settings').isVisible());
    await page.reload();await ready();
    assert.equal(await page.locator('html').getAttribute('data-studio-theme'),'dark');
    await page.locator('.nav-btn[data-view=view-projects]').click();
    assert.doesNotMatch(await page.locator('#projectsCard').innerText(),/Тестовая/);
    await page.locator('#projectsCard .proj-row').click();
    assert.equal(await page.locator('#project-tab-files').getAttribute('aria-selected'),'true');
    await page.locator('#projectSheetClose').click();
    await page.locator('.nav-btn[data-view=view-construction]').click();
    await page.locator('#addProjectFab').click();
    assert.equal(await page.locator('#pf-category').inputValue(),'build');
    assert.equal(await page.locator('#pf-feepercent').inputValue(),'12.5');
    await page.locator('#projectSheetClose').click();
    const client=await ctx.newPage();
    await client.goto('https://app.test/catalog.html?t=valid-studio-catalog-link');
    await client.locator('#catFeed .card').waitFor();
    assert.equal(await client.locator('.catalog-prices,.includes-grid').count(),0);
    assert.match(await client.locator('#catalogContact').getAttribute('href'),/wa.me\/79111111111/);
    assert.equal(await client.locator('#catalogCall').getAttribute('href'),'tel:+79111111111');
    const deadlines=[
      [-127,'overdue','−127','Просрочка 127 дней'],[0,'soon','0','Срок сдачи сегодня'],
      [2,'soon','2','До сдачи 2 дня'],[7,'soon','7','До сдачи 7 дней'],[33,'normal','33','До сдачи 33 дня']
    ];
    await page.evaluate(async offsets=>{
      function project(id,days,status='active'){
        const due=new Date();
        due.setDate(due.getDate()+days);
        const date=[due.getFullYear(),String(due.getMonth()+1).padStart(2,'0'),String(due.getDate()).padStart(2,'0')].join('-');
        return {id,name:'Срок '+id,category_id:'arch',status_id:status,end_date:days===null?null:date,price:10000,balance:4000,advance:6000};
      }
      __db.projects=offsets.map(d=>project(String(d),d)).concat(project('пустой',null),project('заморожен',-127,'frozen'));
      await loadAll();
    },deadlines.map(d=>d[0]));

    const luminance=channels=>channels.map(value=>{
      const c=value/255;
      return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
    }).reduce((sum,c,i)=>sum+c*[0.2126,0.7152,0.0722][i],0);
    for(const theme of ['light','dark']){
      await page.locator('#settingsBtn').click();
      await open('look');
      await page.locator('#pref-theme').selectOption(theme);await saved('theme');
      await page.locator('.nav-btn[data-view=view-overview]').click();
      const rows=page.locator('#plBlock .list-item');
      assert.equal(await rows.count(),6);
      const rowFor=id=>rows.filter({has:page.getByText('Срок '+id,{exact:true})});
      for(const [d,urgency,value,label] of deadlines){
        const row=rowFor(d),badge=row.locator(':scope > .project-deadline');
        assert.equal(await badge.innerText(),value);
        assert.equal(await badge.getAttribute('data-urgency'),urgency);
        assert.equal((await badge.getAttribute('aria-label')).replace(/\s+/gu,' '),label);
        assert.match((await row.locator('.li-meta').innerText()).replace(/\s/gu,''),/оплачено6000₽·осталось4000₽/);
        const [ink,paper]=await badge.evaluate(el=>{
          const rgb=color=>color.match(/[\d.]+/g).map(Number);
          let surface=el;
          while(surface && getComputedStyle(surface).backgroundColor==='rgba(0, 0, 0, 0)')surface=surface.parentElement;
          return [rgb(getComputedStyle(el).color),rgb(getComputedStyle(surface).backgroundColor)];
        });
        const [r,g,b]=ink;
        const color=g>r&&g>b?'green':r>g&&g>b?(r-g>g-b?'red':'yellow'):'other';
        assert.equal(color,{overdue:'red',soon:'yellow',normal:'green'}[urgency],theme+' '+value);
        const fg=luminance(ink),bg=luminance(paper);
        assert.ok((Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05)>=4.5,theme+' '+value+' contrast');
      }
      assert.equal(await rowFor('пустой').count(),1);
      assert.equal(await rowFor('пустой').locator('.project-deadline').count(),0);
      assert.equal(await rowFor('заморожен').count(),0);
    }
    await page.locator('.nav-btn[data-view=view-projects]').click();
    const frozen=page.locator('#projectsCard .proj-row').filter({hasText:'Срок заморожен'});
    assert.match(await frozen.locator('.proj-name').innerText(),/❄/);
    assert.equal(await frozen.locator('.project-deadline').count(),0);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
}
(async()=>{await database();await browserChecks();console.log('Studio settings database, mobile workspace and client catalog verified.');})().catch(e=>{console.error(e);process.exitCode=1;});
