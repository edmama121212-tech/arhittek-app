// The contract and its fee rules are one draft. No payment is posted here.
function createContractServices({$,mainLine,coLine,selectTab,refresh,isArchitecture,isInterior}){
  const price=$('pf-price'),box=document.createElement('div');
  box.id='pf-contract-services';
  box.innerHTML=`
    <button id="pf-split-price" type="button" class="team-add-link" aria-expanded="false" aria-controls="pf-parts">+ Разбить на услуги</button>
    <div id="pf-parts" hidden>
      <div class="service-toolbar"><strong>Услуги договора</strong><button type="button" id="pf-merge-price">Без разбивки</button></div>
      <div id="pf-service-list"></div>
      <div class="service-toolbar"><button type="button" id="pf-service-add">+ Добавить услугу</button><button type="button" id="pf-service-team">К гонорарам →</button></div>
    </div>`;
  $('pf-payment-hint').after(box);
  const list=$('pf-service-list'),tabs=$('projectSheetOverlay');
  const label=document.querySelector('label[for="pf-price"]');
  const controls=[mainLine,coLine].map((line,i)=>{
    const key=i?'co':'main',rate=$(i?'pf-co-feepercent':'pf-feepercent'),employee=$(i?'pf-co-employee-fee':'pf-employee-fee');
    const basis=document.createElement('div');
    basis.className='field fee-basis';
    basis.innerHTML='<label for="pf-'+key+'-basis">Расчёт</label><select id="pf-'+key+'-basis"></select>';
    const select=basis.querySelector('select');
    rate.closest('.field').before(basis);
    const fixed=document.createElement('input');
    fixed.type='number';fixed.id='pf-'+key+'-fixed';fixed.min='0.01';fixed.step='0.01';
    fixed.inputMode='decimal';fixed.placeholder='Сумма';fixed.hidden=true;
    rate.inputMode='decimal';rate.after(fixed);
    const all=document.createElement('button');
    all.type='button';all.className='fee-all';all.textContent='100%';all.hidden=true;
    all.title='Начислить всю стоимость услуги';
    all.onclick=()=>{rate.value='100';rate.dispatchEvent(new Event('input',{bubbles:true}));};
    const rateLabel=rate.closest('.field').querySelector('label');
    rateLabel.after(all);
    const personLabel=employee.closest('.field').querySelector('label');
    personLabel.htmlFor=employee.id;
    return {key,line,rate,employee,basis,select,fixed,all,rateLabel};
  });
  const cents=input=>Math.round((Number(input.value)||0)*100);
  let rows=[],autoRemaining=0,editedFirst=null;
  const enabled=()=>!!session?.isAdmin && !isConstructionCategory($('pf-category').value) &&
    !isInterior($('pf-category').value) && $('pf-compensation-method').value!=='m2';
  const dirty=()=>{projectEditVersion++;tabs.dataset.dirty='1';refresh();};
  function showError(text,field,tab='money'){
    selectTab(tab);
    field.focus();
    field.scrollIntoView({block:'nearest'});
    showToast(text);
    return false;
  }
  function services(){
    return rows.map(({id,name,amount})=>({id,name:name.value.trim(),amount:cents(amount)/100}));
  }
  function updateOptions(c,items,value=c.select.value){
    const choices=items.map((s,i)=>[s.id,s.name||'Услуга '+(i+1)]);
    if(items.length)choices.unshift(['','Выберите услугу']);
    else choices.push(['','По правилам проекта']);
    choices.push(['contract','Весь договор'],['fixed','Фиксированная сумма']);
    const signature=JSON.stringify(choices);
    if(c.signature!==signature){
      c.select.replaceChildren(...choices.map(([v,name])=>new Option(name,v)));
      c.signature=signature;
    }
    c.select.value=choices.some(([v])=>v===value)?value:'';
  }
  function addRow(item={}){
    const id=item.id||crypto.randomUUID();
    const el=document.createElement('div');
    el.className='contract-service field';
    el.innerHTML='<input type="text" class="service-name" maxlength="100" placeholder="Название услуги">'+
      '<span class="service-price"><input type="number" class="service-amount" min="0.01" step="0.01" inputmode="decimal" placeholder="Цена"><span aria-hidden="true">₽</span></span>'+
      '<button type="button" class="service-remove">×</button>';
    const name=el.children[0],amount=el.querySelector('.service-amount'),remove=el.children[2];
    name.value=item.name||'';amount.value=item.amount||'';
    const row={id,name,amount,remove,el};
    rows.push(row);list.append(el);
    amount.oninput=()=>{
      if(!autoRemaining||rows.length!==2)return;
      if(editedFirst&&row!==editedFirst){autoRemaining=0;return;}
      editedFirst=row;
      const other=rows.find(r=>r!==row);
      other.amount.value=autoRemaining>cents(amount)?(autoRemaining-cents(amount))/100:'';
    };
    remove.onclick=()=>{
      const linked=controls.find(c=>c.employee.value&&c.select.value===id);
      if(linked)return showError('Сначала выберите для сотрудника другую услугу или способ расчёта',linked.select,'team');
      autoRemaining=0;rows=rows.filter(s=>s!==row);el.remove();
      dirty();
    };
    return row;
  }
  function reset(plan){
    list.replaceChildren();rows=[];autoRemaining=0;editedFirst=null;
    (plan?.services||[]).forEach(addRow);
    for(const c of controls){
      const rule=plan?.[c.key];
      c.fixed.value=rule?.kind==='fixed'?rule.amount:'';
      updateOptions(c,services(),rule?.id||rule?.kind||'');
    }
    price.readOnly=false;
  }
  $('pf-split-price').onclick=()=>{
    if(!enabled()||rows.length)return;
    const arch=isArchitecture($('pf-category').value);
    autoRemaining=cents(price);editedFirst=null;
    if(!editingProjectId&&!controls[0].employee.value&&Number(controls[0].rate.value)===Number(findCategory($('pf-category').value)?.fee_percent))
      controls[0].rate.value='';
    const first=addRow({name:arch?'Готовый проект':'',amount:Number(price.value)||''});
    addRow({name:arch?'Корректировка':''});
    dirty();
    const input=arch?first.amount:first.name;
    input.focus();input.select();
  };
  $('pf-service-add').onclick=()=>{
    autoRemaining=0;
    const next=addRow();dirty();next.name.focus();
  };
  $('pf-merge-price').onclick=()=>{
    const linked=controls.find(c=>c.employee.value&&rows.some(r=>r.id===c.select.value));
    if(linked)return showError('Сначала смените расчёт гонорара за услугу',linked.select,'team');
    if(!confirm('Сохранить общую цену и убрать разбивку на услуги?'))return;
    rows=[];list.replaceChildren();autoRemaining=0;dirty();price.focus();
  };
  $('pf-service-team').onclick=()=>{
    if(!checkItems())return;
    selectTab('team');controls[0].employee.focus();
  };
  function read(){
    const active=enabled(),items=active?services():[],split=items.length>0;
    box.hidden=!active;
    $('pf-parts').hidden=!split;
    $('pf-split-price').hidden=split;
    $('pf-split-price').setAttribute('aria-expanded',String(split));
    price.readOnly=split;
    label.textContent=split?'Итого по услугам, ₽':'Цена договора, ₽';
    if(split){
      price.value=rows.reduce((n,r)=>n+cents(r.amount),0)/100;
      rows.forEach((r,i)=>{
        r.name.setAttribute('aria-label','Услуга '+(i+1));
        r.amount.setAttribute('aria-label','Цена услуги '+(i+1)+', ₽');
        r.remove.setAttribute('aria-label','Убрать услугу '+(i+1));
      });
    }
    const plan={services:items,main:null,co:null};
    for(const c of controls){
      if(active)updateOptions(c,items);
      const v=c.select.value,fixed=active&&v==='fixed',service=items.find(r=>r.id===v);
      c.basis.hidden=!active;
      c.line.classList.toggle('has-fee-basis',active);
      c.rate.hidden=fixed;c.fixed.hidden=!fixed;
      c.rateLabel.htmlFor=fixed?c.fixed.id:c.rate.id;
      c.all.hidden=!service||Number(c.rate.value)===100;
      if(!active||!c.employee.value)continue;
      if(fixed)plan[c.key]={kind:'fixed',amount:cents(c.fixed)/100};
      else if(v==='contract')plan[c.key]={kind:'contract'};
      else if(service)plan[c.key]={kind:'service',id:service.id};
    }
    return split||plan.main||plan.co?plan:null;
  }
  function decorate(p){
    for(const c of controls){
      if(!c.basis.hidden)c.rateLabel.textContent=c.fixed.hidden?'Ставка, %':'Сумма, ₽';
      if(!c.basis.hidden && !rows.length){
        const role=projectEmployeeRole(c.employee.value);
        c.select.options[0].textContent=role==='manager'?'От цены договора':
          role==='architect'?'После комиссии и расходов':p.fee_base==='profit'?'После расходов':'От цены проекта';
        c.select.options[1].hidden=role==='manager'&&c.select.value!=='contract';
      }
      const el=$('team-'+c.key+'-result');
      if(!p.fee_plan||!c.employee.value)continue;
      const line=feePlanLine(p,c.key);
      if(line){
        const detail=line.rate==null?'Фиксировано':fmtMoney(line.base)+' × '+fmt(line.rate)+'%';
        el.firstElementChild.textContent=detail;
        el.lastElementChild.textContent=fmtMoney(line.amount);
      }else if(rows.length){
        el.firstElementChild.textContent='Выберите услугу';el.lastElementChild.textContent='—';
      }
    }
  }
  function checkItems(){
    const seen=new Set();
    for(const r of rows){
      const key=r.name.value.trim().toLowerCase().replace(/\s+/g,' ');
      if(!key)return showError('Введите название услуги',r.name);
      if(seen.has(key))return showError('Услуга с таким названием уже есть',r.name);
      seen.add(key);
      if(!r.amount.validity.valid||!Number.isSafeInteger(cents(r.amount))||cents(r.amount)<=0)
        return showError('Укажите цену услуги больше нуля с точностью до копейки',r.amount);
    }
    return true;
  }
  function prepare(p,previous){
    if(!enabled()&&(rows.length||controls.some(c=>c.select.value))){
      showToast('Вернитесь к предыдущему способу расчёта и уберите условия по услугам перед сменой направления');
      return false;
    }
    const plan=read();
    if(enabled()){
      const empty=controls.find(c=>c.select.value&&!c.employee.value);
      if(empty)return showError('Выберите сотрудника для этого гонорара',empty.employee,'team');
    }
    if(!plan){
      if(previous?.fee_plan)p.fee_plan=null;
      return true;
    }
    if(!checkItems())return false;
    p.fee_plan=plan;
    const used=new Map(),shares=new Map();
    for(const c of controls){
      const rule=plan[c.key],field=c.key==='main'?'fee_percent':'co_fee_percent';
      if(!c.employee.value){p[field]=0;continue;}
      if(rows.length&&!rule)return showError('Выберите услугу, весь договор или фиксированную сумму',c.select,'team');
      if(rule?.kind==='fixed'){
        if(!c.fixed.validity.valid||!Number.isSafeInteger(cents(c.fixed))||cents(c.fixed)<=0)
          return showError('Укажите сумму гонорара больше нуля',c.fixed,'team');
        p[field]=0;
      }else if(rule&&(!c.rate.value||!c.rate.validity.valid)){
        return showError('Укажите ставку от 0 до 100%',c.rate,'team');
      }
      if(rule?.kind==='service'){
        const total=(used.get(rule.id)||0)+Math.round(feePlanLine(p,c.key).amount*100);
        const item=plan.services.find(s=>s.id===rule.id);
        const percent=(shares.get(rule.id)||0)+cents(c.rate);
        if(percent>10000||total>Math.round(item.amount*100))
          return showError('Гонорары за «'+item.name+'» превышают '+fmtMoney(item.amount),c.rate,'team');
        used.set(rule.id,total);shares.set(rule.id,percent);
      }
    }
    const fee=getProjectFee(p);
    if(Math.round(fee.feeAmount*100)>cents(price))return showError('Гонорары превышают цену договора',controls[0].select,'team');
    return true;
  }
  return {read,decorate,prepare,reset,clearSecond(){
    controls[1].select.value='';controls[1].fixed.value='';dirty();
  }};
}
