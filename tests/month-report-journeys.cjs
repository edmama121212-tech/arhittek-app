const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const output = process.env.REPORT_EVIDENCE;
const day = '2026-11-19';
const income = (amount, more) => ({ table:'company_income', amount, income_date:day, ...more });
const expense = (amount, more) => ({ table:'company_expenses', amount, expense_date:day, ...more });
const entry = (type, amount, more) => ({ table:'ledger_entries', type, amount, entry_date:day, project_id:'design-qa', ...more });
const cases = [
  { task:'Все направления, старые проекты и непроектные поступления',
    construction:{revenue:3500.05,expense:230},
    rows:[entry('advance',1000),entry('client_refund',75.08),entry('income',1111.11,{project_id:'arch-qa'}),
      entry('advance',250.25,{project_id:'furniture-qa'}),entry('advance',100000,{project_id:'build-qa'}),
      entry('project_expense',8000,{project_id:'build-qa'}),entry('client_refund',83,{project_id:'build-qa'}),
      income(207.02,{category:'Аренда помещений'}),income(10),entry('income',12.15,{project_id:'missing-project'}),
      entry('income',47.12,{project_id:'archived-land'}),expense(200.10)],
    expected:[6062.62,200.10,5862.52],
    breakdown:{'Дизайн интерьера':924.92,'Архитектурное решение':1111.11,'Ландшафтный дизайн':47.12,
      'Дизайн мебели':250.25,'Полученный гонорар':3500.05,'Аренда помещений':207.02,'Прочие доходы':22.15}},
  { task:'Платёж долга компании виден в расходах, накладная объекта остаётся в строительстве',labels:{'qa-0':'Возврат долгов'},
    rows:[expense(400000,{description:'Платёж по календарю'}),entry('project_expense',8000,{project_id:'build-qa'})],expected:[0,400000,-400000]},
  { task:'Направления без выручки показывают ноль',rows:[],expected:[0,0,0] },
  { task:'Офисная аренда при отсутствии продаж', rows:[expense(55000.05)], expected:[0,55000.05,-55000.05] },
  { task:'Возврат заказчику после аванса', rows:[entry('advance',39000),entry('client_refund',4000.25)], expected:[34999.75,0,34999.75] },
  { task:'Возврат по договору прошлого месяца', rows:[entry('advance',12000,{entry_date:'2026-10-31'}),entry('client_refund',8000)], expected:[-8000,0,-8000] },
  { task:'Оклад и гонорар в день поступления', rows:[income(50000),entry('salary_payment',35000),entry('fee_payment',1550.98)], expected:[50000,36550.98,13449.02] },
  { task:'Строительные деньги и оплата студии', rows:[entry('construction_budget',100000,{project_id:'build-qa'}),entry('expense',8000,{project_id:'build-qa'}),income(2300)], expected:[2300,0,2300] },
  { task:'Сверка сейфа и обычный расход', rows:[income(10000,{category:'Корректировка резерва (+)'}),expense(2000,{description:'[cash:adjustment] пересчёт'}),expense(503)], expected:[0,503,-503] },
  { task:'Вывод собственника отдельно от хозяйственных расходов', rows:[entry('withdrawal',19000),expense(800,{category:'Вывод средств'}),income(1000)], expected:[1000,0,1000] },
  { task:'Перенос старых расходов и сегодняшняя оплата проекта',rows:[entry('project_expense',10000,{description:'Ранее внесённые расходы'}),entry('project_expense',1300.35)],expected:[0,1300.35,-1300.35] },
  { task:'Старт учёта в середине месяца', start:'2026-11-15', rows:[income(14999,{income_date:'2026-11-14'}),income(1500,{income_date:'2026-11-15'}),entry('advance',8000,{received_before_start:true})],expected:[1500,0,1500] },
  { task:'Оплата будущей датой и аннулированный расход', rows:[expense(1999,{expense_date:'2026-11-20'}),expense(300,{deleted_at:day}),income(1500,{income_date:'2026-11-01'})], expected:[1500,0,1500] }
];

function seed({rows,start,day,construction,labels}) {
  window.__db.categories.push({id:'furniture',name:'Дизайн мебели',department_id:'d'});
  window.__db.projects = ['design','arch','furniture','build'].map(type=>({
    id:type+'-qa', name:'QA '+type, category_id:type,status_id:'active', created_at:day+'T00:00:00Z'
  }));
  window.__db.projects.push({id:'archived-land',category_id:'land',name:'Архивный проект',deleted_at:day});
  rows.forEach(({table,...data},i)=>{
    (window.__db[table] ||= []).push({id:'qa-'+i,created_at:day+'T06:00:00Z',...data});
  });
  const balances = {reserve:75000};
  window.__journal = {version:1,active:true,revision:2,balances,operations:[],fingerprint:'monthly-qa',
    workspace:{version:2,active:true,revision:2,as_of:day,opening_mode:start?'zero':'reconciled',start_date:start,
      cash:75000,reserve:75000,balances,company_expense_labels:labels||{},construction_month:construction||{revenue:0,expense:0},items:[],forecast:Array(91).fill({}),wallets:[
        {id:'safe',name:'Сейф',is_default:true,balance:75000,active:true}
      ]}};
}

function parseRubles(text) { return Number(text.replace(/[\s₽]/gu,'').replace(',','.')); }
async function run(browser, spec, index) {
  const width=index%2===0?390:1280;
  const context=await browser.newContext({viewport:{width,height:844},locale:'ru-RU',timezoneId:'Europe/Moscow',serviceWorkers:'block',reducedMotion:'reduce'});
  try {
    await context.addInitScript({content:fs.readFileSync(path.join(__dirname,'mock.js'),'utf8')+';('+seed.toString()+')('+JSON.stringify({...spec,day})+')'});
    await context.route('**/*', async route=>{
      const url=new URL(route.request().url());
      if (url.hostname!=='app.test') return route.fulfill({body:'',contentType:'text/javascript'});
      const file=path.join(root, url.pathname==='/'?'index.html':url.pathname);
      if(!fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({status:404,body:''});
      return route.fulfill({path:file});
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('https://app.test/');
    await page.waitForFunction(()=>typeof hasVerifiedAccess==='function'&&hasVerifiedAccess()&&state.financialDataReady&&!loadAllInFlight);
    await page.locator('#nav-finance').click();
    const workspace=page.locator('#financeWorkspace');
    const homeExpenses=parseRubles(await workspace.locator('.studio-money-grid article').filter({hasText:'Расходы за месяц'}).locator('strong').innerText());
    assert.equal(homeExpenses,spec.expected[1],spec.task);
    assert.equal(await workspace.getByRole('button').count(),0);
    assert.equal(parseRubles(await workspace.locator('article strong').first().innerText()),spec.expected[2]);
    assert.equal(parseRubles(await workspace.locator('article strong').last().innerText()),75000);
    const report=workspace.locator('.fw-overview-grid');
    const actual=(await report.locator('article strong').allTextContents()).map(parseRubles);
    assert.deepEqual(actual,[spec.expected[2],spec.expected[1],75000],spec.task);
    assert.deepEqual(await report.locator('article span').allTextContents(),['Заработали чистыми за месяц','Расходы за месяц','Остаток баланса компании']);
    const table=workspace.getByRole('table',{name:'Доходы по направлениям'});
    const lines=await table.locator('tr[data-direction-row]').evaluateAll(trs=>trs.map(tr=>[tr.cells[0].textContent,tr.cells[1].textContent]));
    const amounts=Object.fromEntries(lines.map(([name,value])=>[name,parseRubles(value)]));
    assert.equal(lines.length,Object.keys(amounts).length);
    assert.equal(await table.locator('tfoot').count(),0);
    assert.ok(await table.locator('tbody[aria-label="Проектирование"]').count());
    assert.ok(await table.locator('tbody[aria-label="Строительство"]').count());
    if(spec.labels){
      const expensePanel=workspace.locator('.fw-company-expenses');
      await expensePanel.locator('summary').click();
      assert.match(await expensePanel.innerText(),/Возврат долгов/);
      assert.equal(await expensePanel.locator('li').count(),1);
      assert.equal(parseRubles(await expensePanel.locator('b').innerText()),400000);
      await expensePanel.locator('summary').click();
    }
    const total=lines.reduce((sum,[,value])=>sum+Math.round(parseRubles(value)*100),0)/100;
    assert.equal(total,spec.expected[0]);
    assert.equal(Math.round(total*100)-Math.round(homeExpenses*100),Math.round(actual[0]*100));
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
      await page.evaluate(()=>{state.financialDataReady=true;ARHITTEKFinanceWorkspace.render();});
      assert.equal(parseRubles(await rent.innerText()),208.07);
    }
    const layout=await report.evaluate(element=>{
      const cards=[...element.querySelectorAll('article')], boxes=cards.map(c=>c.getBoundingClientRect());
      const fits=cards.every(c=>c.scrollWidth<=c.clientWidth+1 && [...c.querySelectorAll('small,strong,p')].every(el=>{
        const range=document.createRange();range.selectNodeContents(el);
        const bounds=c.getBoundingClientRect();
        return [...range.getClientRects()].every(b=>b.left>=bounds.left && b.right<=bounds.right+1);
      }));
      return {columns:new Set(boxes.map(b=>Math.round(b.x))).size,fits,pageFits:document.documentElement.scrollWidth<=innerWidth+1};
    });
    assert.ok(layout.fits && layout.pageFits,JSON.stringify(layout));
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
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,args:['--no-sandbox']});
  try {
    if(output)fs.mkdirSync(output,{recursive:true});
    const build=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'index.html'))).update(fs.readFileSync(path.join(root,'finance-workspace.js'))).update(fs.readFileSync(path.join(root,'cash-finance.js'))).digest('hex').slice(0,16);
    const rows=[['ID','Сборка','Сценарий','Операции','Начало учёта','Чистый доход / расход / баланс','Ширина экрана','Столбцов']];
    for(const [i,spec] of cases.entries()) rows.push(['FW-MONTH-REPORT',build,...await run(browser,spec,i)]);
    if(output)fs.writeFileSync(path.join(output,'QA_MONTH_REPORT_RUNS.csv'),'\uFEFF'+rows.map(row=>row.map(value=>'"'+String(value).replaceAll('"','""')+'"').join(',')).join('\n')+'\n');
    console.log(rows.length-1,'monthly report journeys passed. Build',build);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
