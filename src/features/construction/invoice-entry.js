// Track only the two live forms. Do not retain a detached draft or write to another object.
;(()=>{
  'use strict';
  const forms=new Map();
  const byId=id=>document.getElementById(id);
  function refresh(editing=false){
    const c=forms.get(editing);
    if(!c||!c.form.isConnected)return;
    const {form,number,description,amount,date,category,type,file,stageHost,summary}=c;
    function mark(field,ok,optional=false){
      if(!field)return;
      const label=form.querySelector('label[for="'+field.id+'"]:not(.photo-upload-label)');
      if(!label)return;
      label.dataset.filled=ok?'yes':'no';
      label.toggleAttribute('data-optional',optional);
      const status=ok?'Заполнено':optional?'Необязательно':'Нужно заполнить';
      label.title=status;
      label.setAttribute('aria-label',label.textContent.trim()+'. '+status);
    }
    const missing=[];
    let total=0;
    function need(ok,name){
      total++;
      if(!ok)missing.push(name);
    }
    const num=!!number.value.trim(),desc=!!description.value.trim();
    mark(number,num,editing||desc);
    mark(description,desc,editing||num);
    if(!editing)need(num||desc,'номер или описание');
    const day=!!date.value&&date.validity.valid;
    mark(date,day);need(day,'дату');
    mark(type,!!type.value);need(type.value,'тип');
    const price=Number(amount.value),cents=Math.round(price*100);
    const valid=price>0&&Number.isSafeInteger(cents)&&price===cents/100;
    mark(amount,valid);need(valid,'сумму');
    const custom=category.value==='__other__'&&!editing;
    mark(category,!!(custom?byId('inv-cat-obj-custom').value:category.value).trim(),true);
    if(editing)mark(byId('invSheet-default-stage'),!!category.value.trim(),true);
    const stage=stageHost?.querySelector('select');
    if(stage){
      mark(stage,!!stage.value);
      need(stage.value,'этап сметы');
    }else if(stageHost&&!stageHost.hidden&&stageHost.textContent.trim()){
      need(false,'этап сметы');
    }
    const payment=!editing&&byId('inv-payment-date-obj');
    if(payment&&!payment.disabled){
      const paid=!!payment.value&&payment.validity.valid;
      mark(payment,paid);need(paid,'дату оплаты');
    }
    const saved=editing?byId('invSheet-photo-wrap').style.display!=='none':
      file.dataset.restored==='saved'&&file.dataset.discardAttachment!=='1';
    const retry=!editing&&file.dataset.restored==='missing'&&!file.files.length&&file.dataset.discardAttachment!=='1';
    mark(file,!!file.files.length||saved,!retry);
    if(retry)need(false,'файл повторно или уберите его');
    const done=total-missing.length;
    const text='Обязательные поля · '+done+' из '+total;
    const note=missing.length?'Укажите '+missing.join(', '):'Все обязательные поля заполнены';
    if(summary.dataset.note===note&&summary.firstChild?.textContent===text)return;
    summary.dataset.complete=missing.length?'no':'yes';
    summary.dataset.note=note;
    const title=document.createElement('strong'),track=document.createElement('span');
    title.textContent=text;
    track.className='invoice-track';
    track.style.setProperty('--filled',Math.round(100*done/total)+'%');
    summary.replaceChildren(title,track,document.createTextNode(note));
  }

  function stop(c){
    c.scan?.abort();
    c.scan=null;
    c.notice.textContent='';
  }
  function skipScan(editing){
    const c=forms.get(editing);
    if(!c?.scan)return true;
    if(!confirm('Распознавание ещё идёт. Сохранить запись без новых позиций из файла?'))return false;
    stop(c);
    return true;
  }
  function unmount(editing){
    const c=forms.get(editing);
    if(!c)return;
    stop(c);
    c.events.abort();
    c.observer.disconnect();
    forms.delete(editing);
  }
  async function scan(c){
    stop(c);
    const {file,description,notice,projectId,actor,editing}=c;
    // Remove only untouched lines from a previous selection in this session.
    if(c.added){
      const lines=description.value.split('\n');
      for(const row of c.added){
        const index=lines.lastIndexOf(row);
        if(index!==-1)lines.splice(index,1);
      }
      description.value=lines.join('\n');
      c.added=null;
      description.dispatchEvent(new Event('input',{bubbles:true}));
    }
    const picked=file.files[0];
    if(!picked||!validInvoiceDocument(picked))return;
    const task=c.scan=new AbortController();
    const current=()=>c.scan===task&&file.isConnected&&file.files[0]===picked&&
      (editing?invSheetCurrentId===c.invoice.id:currentObjectId===projectId)&&
      canAccessConstructionProject(projectId,actor);
    notice.textContent='Распознаём позиции…';
    const timeout=setTimeout(()=>{
      if(current()){stop(c);notice.textContent='Распознавание заняло слишком много времени. Заполните описание вручную.';}
    },90000);
    try{
      const {items,partial}=await window.InvoiceScan.read(picked,task.signal);
      if(!current())return;
      const known=new Set(description.value.split('\n').map(s=>s.trim().toLowerCase()));
      const added=items.filter(s=>!known.has(s.toLowerCase()));
      if(added.length){
        c.added=added;
        const value=description.value;
        description.value=value+(value&&!value.endsWith('\n')?'\n':'')+added.join('\n');
        description.dispatchEvent(new Event('input',{bubbles:true}));
      }
      const missingPrices=items.some(row=>!row.includes(' ₽'));
      notice.textContent=items.length?(partial?'Распознана часть документа. ':'')+
        (missingPrices?'Часть цен не удалось подтвердить. Проверьте описание.':'Проверьте позиции и цены в описании.'):
        'Позиции не распознаны. Проверьте описание.';
    }catch(_){
      if(current())notice.textContent='Не удалось прочитать документ. Описание можно заполнить вручную.';
    }finally{
      clearTimeout(timeout);
      if(c.scan===task)c.scan=null;
    }
  }

  function mount(form,projectId,invoice){
    const editing=!!invoice;
    unmount(editing);
    const field=(key,alt=key)=>byId(editing?'invSheet-'+alt:'inv-'+key+'-obj');
    const c={form,editing,invoice,projectId,actor:{employeeId:session.employeeId,token:session.token,isAdmin:!!session.isAdmin},
      number:field('num','number'),date:field('date'),type:field('type'),amount:field('amount'),
      category:field('cat','category'),description:field('desc'),file:field('photo','photo-input'),
      summary:form.querySelector('[data-invoice-progress]'),notice:form.querySelector('.invoice-scan-note'),
      stageHost:byId(editing?'ecEditInvoice':'ecNewInvoice'),events:new AbortController()};
    forms.set(editing,c);
    const update=()=>refresh(editing);
    const changed=e=>{
      if(!editing)form.dataset.dirty='1';
      if(e.type==='change'&&e.target===c.file)scan(c);
      update();
    };
    for(const event of ['input','change'])form.addEventListener(event,changed,{signal:c.events.signal});
    c.observer=new MutationObserver(update);
    if(c.stageHost)c.observer.observe(c.stageHost,{childList:true,attributes:true,attributeFilter:['hidden']});
    update();
  }
  window.InvoiceEntry={mount,unmount,refresh,skipScan};
})();
