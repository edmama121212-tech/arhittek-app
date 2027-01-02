const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const root = path.resolve(__dirname, '..');
const output = process.env.REPORT_EVIDENCE;
const day = '2026-11-19';
const income = (amount, more) => ({ table:'company_income', amount, income_date:day, ...more });
const expense = (amount, more) => ({ table:'company_expenses', amount, expense_date:day, ...more });
const entry = (type, amount, more) => ({ table:'ledger_entries', type, amount, entry_date:day, project_id:'design-qa', ...more });
const cases = [
  {task:'Сотрудники, офис и вывод без повторов',rows:[income(90000),expense(3300.01),entry('salary_payment',5200),entry('payment',1000.20,{payee_employee_id:'qa'}),entry('role_payout',1500),entry('fee_payment',5000,{project_id:'build-qa'}),entry('withdrawal',8000,{project_id:'build-qa'}),expense(7000,{category:'Вывод средств'})],expected:[90000,3300.01],staff:6200.20,withdrawn:7000},
  { task:'Все направления, старые проекты и непроектные поступления',
    construction:{revenue:3500.05,expense:230,fee_lines:[
      {project_id:'build-qa',date:'2026-11-12',amount:3700.05},{project_id:'build-qa',date:'2026-11-15',amount:-200}]},
    rows:[entry('advance',1000),entry('client_refund',75.08),entry('income',1111.11,{project_id:'arch-qa'}),
      entry('advance',250.25,{project_id:'furniture-qa'}),entry('advance',100000,{project_id:'build-qa'}),
      entry('project_expense',8000,{project_id:'build-qa'}),entry('client_refund',83,{project_id:'build-qa'}),
      income(207.02,{category:'Аренда помещений'}),income(10),entry('income',12.15,{project_id:'missing-project'}),
      entry('income',47.12,{project_id:'archived-land'}),expense(200.10)],
    expected:[6062.62,200.10],
    breakdown:{'Дизайн интерьера':924.92,'Архитектурное решение':1111.11,'Ландшафтный дизайн':47.12,
      'Дизайн мебели':250.25,'Полученный гонорар':3500.05,'Аренда помещений':207.02,'Прочие поступления':22.15}},
  { task:'Платёж долга компании виден в расходах, накладная объекта остаётся в строительстве',labels:{'qa-0':'Возврат долгов'},
    rows:[expense(400000,{description:'Платёж по календарю'}),entry('project_expense',8000,{project_id:'build-qa'})],expected:[0,400000]},
  { task:'Длинный список оплаченных расходов прокручивается внутри карточки', longExpenses:true,
    rows:Array.from({length:18},(_,i)=>expense((i+1)*100,{expense_date:'2026-11-'+String(i+1).padStart(2,'0'),description:'Печать комплекта '+(i+1)})),
    expected:[0,17100] },
  { task:'Одинаковые гонорары и отмена показывают все движения даже при нулевой выручке',cancelledFees:true,
    construction:{revenue:0,expense:0,fee_lines:[{project_id:'build-qa',date:'2026-11-11',amount:50},
      {project_id:'build-qa',date:'2026-11-11',amount:50},{project_id:'build-qa',date:'2026-11-12',amount:-100}]},
    rows:[],expected:[0,0]},
  { task:'Длинные списки поступлений и расходов работают независимо',longReceipts:true,
    rows:Array.from({length:18},(_,i)=>[income(i+1,{description:'Аренда '+i}),expense(i+9)]).flat(),expected:[171,315]},
  { task:'Направления без выручки показывают ноль',rows:[],expected:[0,0] },
  { task:'Офисная аренда при отсутствии продаж', rows:[expense(55000.05)], expected:[0,55000.05] },
  { task:'Возврат заказчику после аванса', rows:[entry('advance',39000),entry('client_refund',4000.25)], expected:[34999.75,0] },
  { task:'Возврат по договору прошлого месяца', rows:[entry('advance',12000,{entry_date:'2026-10-31'}),entry('client_refund',8000)], expected:[-8000,0] },
  { task:'Оклад и гонорар в день поступления', rows:[income(50000),entry('salary_payment',35000),entry('fee_payment',1550.98)], expected:[50000,0],staff:36550.98 },
  { task:'Строительные деньги и оплата студии', rows:[entry('construction_budget',100000,{project_id:'build-qa'}),entry('expense',8000,{project_id:'build-qa'}),income(2300)], expected:[2300,0] },
  { task:'Сверка баланса компании и обычный расход', rows:[income(10000,{category:'Корректировка резерва (+)'}),expense(2000,{description:'[cash:adjustment] пересчёт'}),expense(503)], expected:[0,503] },
  { task:'Вывод собственника отдельно от хозяйственных расходов', rows:[entry('withdrawal',19000),expense(800,{category:'Вывод средств'}),income(1000)], expected:[1000,0],withdrawn:19800 },
  { task:'Перенос старых расходов и сегодняшняя оплата проекта',rows:[entry('project_expense',10000,{description:'Ранее внесённые расходы'}),entry('project_expense',1300.35)],expected:[0,1300.35] },
  { task:'Сверка кассы 14 ноября и полученный 6 ноября аванс за ландшафтный проект', start:'2026-11-14',
    rows:[entry('advance',50000,{project_id:'land-qa',entry_date:'2026-11-06'}),expense(3000,{expense_date:'2026-11-01',description:'Печать проекта'}),
      entry('advance',50000,{project_id:'land-qa',received_before_start:true}),expense(2500,{expense_date:'2026-10-31'})],
    expected:[50000,3000],landscape:50000,expenseBeforeOpening:'Печать проекта' },
  { task:'Нулевой старт 15 ноября сохраняет весь месяц в отчёте', mode:'zero',start:'2026-11-15',
    rows:[income(14999,{income_date:'2026-11-14'}),income(1500,{income_date:'2026-11-15'}),entry('advance',8000,{received_before_start:true}),
      entry('project_expense',250,{entry_date:'2026-11-01',description:'Доставка образцов'})],
    expected:[16499,250],expenseBeforeOpening:'Доставка образцов' },
  { task:'Первый день месяца и запланированный нулевой старт',day:'2026-11-01',mode:'zero',start:'2026-11-15',active:false,
    rows:[entry('advance',7500,{entry_date:'2026-11-01'}),expense(500,{expense_date:'2026-11-01'}),expense(350,{expense_date:'2026-11-02'})],
    expected:[7500,500] },
  { task:'Оплата будущей датой и аннулированный расход', rows:[expense(1999,{expense_date:'2026-11-20'}),expense(300,{deleted_at:day}),income(1500,{income_date:'2026-11-01'})], expected:[1500,0] }
];

function seed({rows,start,mode='reconciled',active=true,day,construction,labels}) {
  window.__db.categories.push({id:'furniture',name:'Дизайн мебели',department_id:'d'});
  window.__db.projects = ['design','arch','land','furniture','build'].map(type=>({
    id:type+'-qa', name:'QA '+type, category_id:type,status_id:'active', created_at:day+'T00:00:00Z'
  }));
  window.__db.projects.push({id:'archived-land',category_id:'land',name:'Архивный проект',deleted_at:day});
  rows.forEach(({table,...data},i)=>{
    (window.__db[table] ||= []).push({id:'qa-'+i,created_at:day+'T06:00:00Z',...data});
  });
  const cash=active?75000:0,balances={reserve:cash};
  window.__journal = {version:1,active,revision:2,balances,operations:[],fingerprint:'monthly-qa',
    workspace:{version:2,active,revision:2,as_of:day,opening_mode:mode,start_date:start,
      cash,reserve:cash,balances,company_expense_labels:labels||{},construction_month:construction||{revenue:0,expense:0,fee_lines:[]},items:[],forecast:Array(91).fill({}),wallets:[
        {id:'primary-account',name:'Основной счёт',is_default:true,balance:cash,active:true}
      ]}};
}

function parseRubles(text) { return text==='—'?null:Number(text.replace(/[\s₽]/gu,'').replace(',','.')); }
async function run(browser, spec, index) {
  const width=index%2===0?390:1280;
  const context=await browser.newContext({viewport:{width,height:844},locale:'ru-RU',timezoneId:'Europe/Moscow',serviceWorkers:'block',reducedMotion:'reduce'});
  try {
    await context.addInitScript({content:fs.readFileSync(path.join(__dirname,'mock.js'),'utf8')+';('+seed.toString()+')('+JSON.stringify({day,...spec})+')'});
    await context.route('**/*', async route=>{
      const url=new URL(route.request().url());
      if (url.origin!=='http://127.0.0.1:41731') return route.fulfill({body:'',contentType:'text/javascript'});
      const file=path.join(root, url.pathname==='/'?'index.html':url.pathname);
      if(!fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({status:404,body:''});
      return route.fulfill({path:file});
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addLocatorHandler(page.locator('[data-notif-toast]'),prompt=>prompt.getByRole('button').last().click());
    await page.goto('http://127.0.0.1:41731/');
    await page.waitForFunction(()=>typeof hasVerifiedAccess==='function'&&hasVerifiedAccess()&&state.financialDataReady&&!loadAllInFlight);
    await page.locator('#nav-finance').click();
    const workspace=page.locator('#financeWorkspace');
    const expenseAction=workspace.getByRole('button',{name:'Добавить общий расход',exact:true});
    assert.equal(await workspace.getByRole('button').count(),spec.active===false?1:2);
    assert.equal(await expenseAction.isEnabled(),spec.active!==false);
    const expectedCash=spec.active===false?null:75000;
    const balance=workspace.locator('.fw-overview-title .fw-company-balance strong');
    assert.equal(parseRubles(await balance.innerText()),expectedCash,spec.task);
    const period=(await workspace.locator('.fw-overview-title > p').innerText()).replace(/\s+/gu,' ');
    assert.equal(period,spec.day==='2026-11-01'?'1 ноября 2026 г.':'1–19 ноября 2026 г.');
    if(spec.active===false)assert.match(await workspace.getByRole('status').innerText(),/Учёт остатка начнётся/);
    const report=workspace.locator('.fw-overview-grid').first();
    const cards=report.locator('article[data-metric]');
    assert.deepEqual(await cards.evaluateAll(items=>items.map(el=>el.dataset.metric)),['revenue','expense','staff','withdrawn']);
    assert.deepEqual(await cards.locator(':scope > span').allTextContents(),['Поступления','Расходы','Выплаты сотрудникам','Выведено']);
    const actual=(await cards.locator(':scope > strong').allTextContents()).map(parseRubles);
    assert.deepEqual(actual,[...spec.expected,spec.staff||0,spec.withdrawn||0],spec.task);
    for(const key of ['staff','withdrawn']){
      const lines=report.locator('.fw-company-'+key+' li b');
      const cents=(await lines.allTextContents()).reduce((sum,value)=>sum+Math.round(parseRubles(value)*100),0);
      assert.equal(cents,Math.round((spec[key]||0)*100));
    }
    const table=workspace.getByRole('table',{name:'Поступления по направлениям'});
    const lines=await table.locator('tr[data-direction-row]').evaluateAll(trs=>trs.map(tr=>[tr.cells[0].textContent,tr.cells[1].textContent]));
    const amounts=Object.fromEntries(lines.map(([name,value])=>[name,parseRubles(value)]));
    assert.equal(lines.length,Object.keys(amounts).length);
    assert.equal(await table.locator('tfoot').count(),0);
    assert.ok(await table.locator('tbody[aria-label="Проектирование"]').count());
    assert.ok(await table.locator('tbody[aria-label="Строительство"]').count());
    if(spec.landscape)assert.equal(amounts['Ландшафтный дизайн'],spec.landscape);
    if(index===0){
      const projects=workspace.locator('.fw-project-month[aria-labelledby="fw-project-current"]');
      assert.equal(await projects.count(),1);
      assert.equal(await projects.locator('[data-project-metric="completed"] h3 strong').innerText(),'0');
      assert.equal(await projects.locator('[data-project-metric="working"] h3 strong').innerText(),'5');
      assert.deepEqual(await projects.locator('[data-project-metric="working"] li').allTextContents(),
        ['QA arch','QA design','QA build','QA furnitureДизайн мебели','QA landЛандшафтный дизайн']);
      const october=workspace.locator('[data-archive-month="2026-10"]');
      await october.locator('summary').click();
      assert.equal(await october.locator('[data-project-metric="working"] h3 strong').innerText(),'0');
      await october.locator('summary').click();
      for(const size of [{width:320,height:844},{width:390,height:844},{width:430,height:844},
        {width:844,height:390},{width:1280,height:844}]){
        await page.setViewportSize(size);
        assert.ok(await projects.evaluate(section=>{
          const columns=[...section.querySelectorAll('.fw-project-column')];
          const sectionBox=section.getBoundingClientRect();
          return document.documentElement.scrollWidth<=document.documentElement.clientWidth+1 &&
            section.scrollWidth<=section.clientWidth+1 && columns.every(column=>{
              const box=column.getBoundingClientRect();
              return box.left>=sectionBox.left-1&&box.right<=sectionBox.right+1&&
                column.scrollWidth<=column.clientWidth+1;
            });
        }),`Project report overflow at ${size.width}x${size.height}`);
      }
      await page.setViewportSize({width,height:844});
    }
    const receipts=report.locator('[data-metric=revenue] .fw-company-receipts');
    if(!spec.expected[0]&&!spec.cancelledFees)assert.equal(await receipts.count(),0);
    else{
      await receipts.getByText('Посмотреть поступления',{exact:true}).click();
      const list=receipts.getByRole('list',{name:'Поступления за месяц'}),received=list.locator('li');
      const values=(await received.locator('b').allTextContents()).map(parseRubles);
      assert.equal(values.reduce((sum,value)=>sum+Math.round(value*100),0),Math.round(spec.expected[0]*100),spec.task);
      const dates=(await received.locator('small').allTextContents()).map(meta=>meta.split(' · ')[0]);
      assert.ok(dates.every(d=>/^\d{2}\.11\.2026$/.test(d)));
      assert.deepEqual(dates,dates.slice().sort().reverse());
      if(spec.breakdown){
        assert.equal(values.length,10);
        assert.match(await received.filter({hasText:'Гонорар строительства'}).innerText(),/12\.11\.2026 · QA build/);
        assert.match(await received.filter({hasText:'Отмена гонорара'}).innerText(),/15\.11\.2026 · QA build/);
        assert.match(await received.filter({hasText:'Возврат клиенту'}).innerText(),/QA design/);
        assert.equal(values.includes(100000),false);
      }
      if(spec.cancelledFees)assert.deepEqual(values,[-100,50,50]);
      if(spec.longReceipts){
        const expenses=report.locator('.fw-company-expenses');
        await expenses.locator('summary').click();
        const expList=expenses.locator('ul');
        for(const deviceWidth of [390,1280]){
          await page.setViewportSize({width:deviceWidth,height:844});
          await expList.evaluate(el=>el.scrollTop=75);
          await list.focus();
          await list.press('End');
          await page.waitForFunction(()=>{const l=document.querySelector('.fw-company-receipts ul');return l.scrollTop>0&&l.lastElementChild.getBoundingClientRect().bottom<=l.getBoundingClientRect().bottom+1;});
          const offsets=()=>page.evaluate(()=>['receipts','expenses'].map(key=>document.querySelector('.fw-company-'+key+' ul').scrollTop));
          const before=await offsets();
          await page.evaluate(async()=>{
            __db.company_income[0].description+='.';
            await loadAll();ARHITTEKFinanceWorkspace.render();
          });
          assert.deepEqual(await offsets(),before);
          assert.equal(await list.evaluate(el=>el===document.activeElement),true);
          await expenses.locator('summary').click();
          assert.ok(await receipts.evaluate(el=>el.open));
          await expenses.locator('summary').click();
        }
        await expenses.locator('summary').click();
        await page.setViewportSize({width,height:844});
      }
      await receipts.locator('summary').click();
    }
    if(spec.expenseBeforeOpening){
      const expensePanel=workspace.locator('.fw-company-expenses');
      await expensePanel.locator('summary').click();
      const line=expensePanel.locator('li').filter({hasText:spec.expenseBeforeOpening});
      assert.match(await line.innerText(),/01\.11\.2026/);
      assert.equal(parseRubles(await line.locator('b').innerText()),spec.expected[1]);
      await expensePanel.locator('summary').click();
    }
    if(spec.labels){
      const expensePanel=workspace.locator('.fw-company-expenses');
      await expensePanel.locator('summary').click();
      assert.match(await expensePanel.innerText(),/Возврат долгов/);
      assert.equal(await expensePanel.locator('li').count(),1);
      assert.equal(parseRubles(await expensePanel.locator('b').innerText()),400000);
      assert.ok(await expensePanel.locator('ul').evaluate(list=>list.clientHeight>0 && list.scrollHeight<=list.clientHeight+1));
      await expensePanel.locator('summary').click();
    }
    if(spec.longExpenses){
      const expenseCard=report.locator('[data-metric=expense]'),panel=expenseCard.locator('details.fw-company-expenses');
      const list=panel.locator(':scope > ul');
      for(const viewportWidth of [390,1280]){
        await page.setViewportSize({width:viewportWidth,height:844});
        await panel.locator('summary').click();
        assert.equal(await list.getAttribute('tabindex'),'0');
        assert.ok((await list.getAttribute('aria-label'))?.trim());
        assert.equal(await list.locator('li').count(),spec.rows.length);
        assert.match(await list.locator('li').last().innerText(),/Печать комплекта 1\D/);
        assert.ok(await list.evaluate(el=>{
          el.focus();
          return document.activeElement===el && el.scrollHeight>el.clientHeight;
        }));
        await list.press('Home');
        await page.waitForFunction(()=>document.querySelector('.fw-company-expenses[open] > ul')?.scrollTop===0);
        assert.ok(await list.evaluate(el=>el.lastElementChild.getBoundingClientRect().top>=el.getBoundingClientRect().bottom));
        const positions=()=>expenseCard.evaluate(card=>[
          window.scrollY,card.querySelector('span').getBoundingClientRect().top,
          card.querySelector('strong').getBoundingClientRect().top,card.querySelector('summary').getBoundingClientRect().top
        ]);
        const before=await positions();
        await list.press('End');
        await page.waitForFunction(()=>{
          const list=document.querySelector('.fw-company-expenses[open] > ul');
          return list?.scrollTop>0 && list.lastElementChild.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
        });
        assert.deepEqual(await positions(),before);
        const scrollState=await list.evaluate(async previous=>{
          const offset=previous.scrollTop;
          const change={id:'scroll-refresh',income_date:'2026-11-19',amount:1};
          (__db.company_income ||= []).push(change);
          try{
            await loadAll();
            ARHITTEKFinanceWorkspace.render();
            const current=document.querySelector('.fw-company-expenses[open] > ul');
            return {replaced:previous!==current,offsetPreserved:current?.scrollTop===offset,focused:document.activeElement===current};
          }finally{
            __db.company_income=__db.company_income.filter(row=>row.id!==change.id);
            await loadAll();
            ARHITTEKFinanceWorkspace.render();
          }
        });
        assert.deepEqual(scrollState,{replaced:true,offsetPreserved:true,focused:true});
        assert.equal(parseRubles(await expenseCard.locator(':scope > strong').innerText()),spec.expected[1]);
        await panel.locator('summary').click();
      }
      await page.setViewportSize({width,height:844});
    }
    const total=lines.reduce((sum,[,value])=>sum+Math.round(parseRubles(value)*100),0)/100;
    assert.equal(total,spec.expected[0]);
    assert.equal(await report.locator('[data-metric]').count(),4);
    if(spec.breakdown)assert.deepEqual(amounts,spec.breakdown);
    if(!spec.rows.length)assert.ok(lines.length===5&&Object.values(amounts).every(n=>n===0));
    assert.ok(await table.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(spec.breakdown){
      await page.evaluate(async()=>{
        __db.company_income.push({id:'delta-test',income_date:'2026-11-19',category:'Аренда помещений',amount:1.05});await loadAll();
      });
      const rent=table.getByRole('row',{name:/Аренда помещений/}).getByRole('cell');
      await rent.getByText(/208,07/).waitFor();
      await page.evaluate(()=>{state.financialDataReady=false;ARHITTEKFinanceWorkspace.render();});
      assert.equal(await table.count(),0);
      assert.equal(await receipts.count(),0);
      assert.deepEqual(await cards.locator(':scope > strong').allTextContents(),['—','—','—','—']);
      assert.equal(await balance.innerText(),'—');
      await page.evaluate(()=>{state.financialDataReady=true;ARHITTEKFinanceWorkspace.render();});
      assert.equal(parseRubles(await rent.innerText()),208.07);
      const revenueCard=report.locator('[data-metric=revenue]');
      await page.evaluate(()=>{
        delete state.financialJournal.workspace.construction_month.fee_lines;
        ARHITTEKFinanceWorkspace.render();
      });
      assert.equal(await receipts.count(),0);
      assert.match(await revenueCard.innerText(),/Обновите данные/);
      assert.equal(parseRubles(await revenueCard.locator('strong').innerText()),spec.expected[0]+1.05);
    }
    const layout=await report.evaluate(element=>{
      const cards=[...element.querySelectorAll('article')], boxes=cards.map(c=>c.getBoundingClientRect());
      const fits=cards.every(c=>c.scrollWidth<=c.clientWidth+1 && [...c.querySelectorAll('small,strong,p')].every(el=>{
        const range=document.createRange();range.selectNodeContents(el);
        const bounds=c.getBoundingClientRect();
        return [...range.getClientRects()].every(b=>b.left>=bounds.left && b.right<=bounds.right+1);
      }));
      const header=element.closest('#financeWorkspace').querySelector('.fw-overview-title');
      const heading=header.getBoundingClientRect();
      const cash=header.querySelector('.fw-company-balance').getBoundingClientRect();
      const visibleOrder=cards.slice().sort((a,b)=>{
        const first=a.getBoundingClientRect(),second=b.getBoundingClientRect();
        return first.top-second.top || first.left-second.left;
      }).map(el=>el.dataset.metric);
      return {columns:new Set(boxes.map(b=>Math.round(b.x))).size,visibleOrder,fits,pageFits:document.documentElement.scrollWidth<=innerWidth+1,
        cashAbove:cash.bottom<=Math.min(...boxes.map(b=>b.top))+1,cashCentered:Math.abs(cash.left+cash.width/2-heading.left-heading.width/2)<=1};
    });
    assert.equal(layout.columns,width===390?1:2);
    assert.deepEqual(layout.visibleOrder,['revenue','expense','staff','withdrawn']);
    assert.ok(layout.fits && layout.pageFits && layout.cashAbove,JSON.stringify(layout));
    if(width===1280)assert.ok(layout.cashCentered,JSON.stringify(layout));
    if(output)await report.screenshot({path:path.join(output,'month-'+index+'.png')});
    if(spec.breakdown){
      await page.evaluate(()=>{session.employeeId='designer';ARHITTEKFinanceWorkspace.render();});
      assert.equal(await table.count(),0);
      assert.equal(await workspace.count(),0);
    }
    assert.deepEqual(errors,[]);
    return [spec.task,JSON.stringify(spec.rows),spec.start||'2026-11-01',actual.join(' / '),width,layout.columns];
  } finally { await context.close(); }
}
(async()=>{
  const browserType=process.env.REPORT_BROWSER==='webkit'?webkit:chromium;
  const browser=await browserType.launch(browserType===webkit?{}:{executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox']});
  try {
    if(output)fs.mkdirSync(output,{recursive:true});
    const build=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'index.html'))).update(fs.readFileSync(path.join(root,'finance-workspace.js'))).update(fs.readFileSync(path.join(root,'cash-finance.js'))).digest('hex').slice(0,16);
    const rows=[['ID','Сборка','Сценарий','Операции','Начало учёта','Поступления / выплаты / разница','Ширина экрана','Столбцов']];
    for(const [i,spec] of cases.entries()) rows.push(['FW-MONTH-REPORT',build,...await run(browser,spec,i)]);
    if(output)fs.writeFileSync(path.join(output,'QA_MONTH_REPORT_RUNS.csv'),'\uFEFF'+rows.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
    console.log(rows.length-1,'monthly report journeys passed. Build',build);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
