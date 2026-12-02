// Speech recognition supplies text. Only known records and unambiguous amounts
// become suggestions. A reviewed proposal is required for every write.
const financeChatParser=(()=>{
  const normalize=text=>String(text??'').trim().toLowerCase().replace(/ё/g,'е').replace(/[\u00a0\u202f]/g,' ');
  const words=text=>Array.from(text.matchAll(/[\p{L}\d]+/gu),m=>({word:m[0],start:m.index,end:m.index+m[0].length}));
  const wordPattern=pattern=>new RegExp('(?:^|[^\\p{L}])(?:'+pattern+')(?![\\p{L}])','u');
  const units=new Map(Object.entries({
    ноль:0,один:1,одна:1,одно:1,два:2,две:2,три:3,четыре:4,пять:5,шесть:6,семь:7,восемь:8,девять:9,
    десять:10,одиннадцать:11,двенадцать:12,тринадцать:13,четырнадцать:14,пятнадцать:15,шестнадцать:16,
    семнадцать:17,восемнадцать:18,девятнадцать:19,двадцать:20,тридцать:30,сорок:40,пятьдесят:50,
    шестьдесят:60,семьдесят:70,восемьдесят:80,девяносто:90,сто:100,двести:200,триста:300,четыреста:400,
    пятьсот:500,шестьсот:600,семьсот:700,восемьсот:800,девятьсот:900
  }));
  const scales=new Map(Object.entries({тыс:1000,тысяча:1000,тысячу:1000,тысячи:1000,тысяч:1000,
    миллион:1000000,миллиона:1000000,миллионов:1000000,млн:1000000}));
  const monthNames='января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
  const projectNoise=new Set('проект объект архитектура строительство квартира ремонт дизайн интерьера дом этаж одноэтажный'.split(' '));
  const projectCue=wordPattern('проект\\p{L}*|объект\\p{L}*|номер');
  const overlap=(a,b)=>a.start<b.end&&a.end>b.start;

  function containsName(token,name){
    if(token===name)return true;
    if(name.length<4||token.length<4)return false;
    if(token.startsWith(name)&&/^(а|у|е|ом|ы|и|ю|ем)$/.test(token.slice(name.length)))return true;
    return /[аяь]$/.test(name)&&token.startsWith(name.slice(0,-1))&&/^(а|я|ы|и|е|у|ю|ой|ей|ью)$/.test(token.slice(name.length-1));
  }
  function matchName(tokens,name){
    const parts=words(normalize(name)).map(token=>token.word).filter(word=>word.length>=3&&!projectNoise.has(word)&&!/\d/.test(word));
    const matched=parts.filter(part=>tokens.some(token=>containsName(token.word,part))).length;
    return matched&&matched===parts.length?matched+1:matched?1:0;
  }
  function choose(matches){
    const score=Math.max(0,...matches.map(match=>match.score));
    const strongest=matches.filter(match=>match.score===score&&score>0);
    return {match:strongest.length===1?strongest[0]:null,suggestions:strongest.map(item=>item.record.id)};
  }
  function pickProject(text,tokens,projects){
    const matches=projects.map(record=>{
      const score=Math.max(matchName(tokens,record.name),matchName(tokens,record.project_title));
      const nameTokens=words(normalize(record.name)).map(token=>token.word);
      const fullNameReferences=tokens.flatMap((_,index)=>nameTokens.length>=3&&nameTokens.every((word,i)=>
        tokens[index+i]&&containsName(tokens[index+i].word,word))?
        tokens.slice(index,index+nameTokens.length).filter(token=>/^\d+$/.test(token.word)):[]);
      const numbers=new Set([record.name,record.contract_number].flatMap(value=>String(value??'').match(/\d{4,8}/g)||[]));
      const references=tokens.flatMap((token,index)=>{
        const next=tokens[index+1],joined=next&&token.word+next.word;
        const split=next&&/^\d{2,6}$/.test(token.word)&&/^\d{2}$/.test(next.word)&&numbers.has(joined);
        const exact=numbers.has(token.word);
        if(!exact&&!split)return [];
        const context=text.slice(Math.max(0,token.start-32),token.start);
        const explicit=/#|№/.test(context.slice(-4))||projectCue.test(context)||score>0;
        return explicit?[{start:token.start,end:exact?token.end:next.end}]:[];
      });
      return {record,score:references.length?100+score:fullNameReferences.length?50+score:score,
        references:[...references,...fullNameReferences]};
    });
    const selected=choose(matches);
    return {...selected,spans:matches.flatMap(m=>m.references)};
  }
  function pickDate(text,today){
    const date=new Date(today+'T12:00:00Z');
    let m=text.match(/(?:^|[^\d])(\d{4})-(\d{2})-(\d{2})(?!\d)/);
    let value;
    if(m)value=m[1]+'-'+m[2]+'-'+m[3];
    else{
      m=text.match(new RegExp('(\\d{1,2})\\s+('+monthNames.join('|')+')(?:\\s+(\\d{4})(?!\\d))?','u'));
      if(m)value=(m[3]||today.slice(0,4))+'-'+String(monthNames.indexOf(m[2])+1).padStart(2,'0')+'-'+m[1].padStart(2,'0');
      else{
        const relative=wordPattern('позавчера').test(text)?2:wordPattern('вчера').test(text)?1:0;
        date.setUTCDate(date.getUTCDate()-relative);
        const vague=/на днях|дней назад|прошл[а-я]+ (недел|месяц)/u.test(text);
        return {value:vague?'':date.toISOString().slice(0,10),spans:[]};
      }
    }
    const check=new Date(value+'T12:00:00Z');
    return {value:Number.isFinite(+check)&&check.toISOString().slice(0,10)===value?value:'',
      spans:[{start:m.index,end:m.index+m[0].length}]};
  }
  function findMoney(text,tokens,excluded){
    const found=[];
    for(const m of text.matchAll(/(?<![\d\p{L}])(\d{1,3}(?: \d{3})+|\d+)([.,]\d{1,2})?(?:\s*(тыс(?:яч[аиу]?)?\.?|млн\.?|миллион(?:а|ов)?|к)(?!\p{L}))?(?:\s*(₽|руб(?:л(?:ь|я|ей))?\.?|р\.?)(?!\p{L}))?(?![\d\p{L}])/gu)){
      const span={start:m.index,end:m.index+m[0].length};
      if(excluded.some(other=>overlap(span,other)))continue;
      const scale=m[3]?.replace(/\.$/,'');
      const value=Number(m[1].replace(/ /g,'')+(m[2]||'').replace(',','.'))*(scales.get(scale)||(scale==='к'?1000:1));
      found.push({...span,value});
    }
    for(let i=0;i<tokens.length;i++){
      if(!units.has(tokens[i].word)&&!scales.has(tokens[i].word))continue;
      const start=i;
      let total=0,group=0,rank=Infinity,previousScale=Infinity;
      for(;i<tokens.length;i++){
        const word=tokens[i].word;
        if(scales.has(word)){
          const scale=scales.get(word);
          if(scale>=previousScale)break;
          total+=(group||1)*scale;group=0;rank=Infinity;previousScale=scale;
        }else if(units.has(word)){
          const value=units.get(word),nextRank=value>=100?3:value>=10?2:1;
          if(nextRank>=rank)break;
          rank=nextRank;group+=value;
        }else break;
      }
      const end=tokens[i-1].end,span={start:tokens[start].start,end};
      // A quantity after digits, such as «10 тысяч», belongs to the digit match.
      if(![...excluded,...found].some(other=>overlap(span,other)))found.push({...span,value:total+group});
      i--;
    }
    return found.filter(candidate=>candidate.value>0&&candidate.value<=1e12);
  }
  function interpret(input,{today,projects=[],employees=[]}){
    const text=normalize(input),tokens=words(text);
    const project=pickProject(text,tokens,projects);
    const employee=choose(employees.map(record=>({record,score:matchName(tokens,record.name)})));
    const date=pickDate(text,today);
    const amounts=findMoney(text,tokens,[...project.spans,...date.spans]);
    const income=wordPattern('получил[аи]?|приш(?:ло|ли|ла)|поступил[аои]?|перевел[аи]? мне|внес(?:ла|ли)?|выручка|поступление|приход').test(text);
    const expense=wordPattern('потратил[аи]?|оплатил[аи]?|заплатил[аи]?|выплатил[аи]?|выдал[аи]?|купил[аи]?|списал[аи]?|расход').test(text);
    const planned=wordPattern('получу|получим|оплачу|выплачу|потрачу|завтра|должны|планирую').test(text);
    const negated=wordPattern('не\\s+(?:получил\\p{L}*|заплатил\\p{L}*|выдал\\p{L}*|поступил\\p{L}*|оплатил\\p{L}*)').test(text);
    const payroll=wordPattern('гонорар\\p{L}*|зарплат\\p{L}*|оклад\\p{L}*|комисси\\p{L}*|сотрудник\\p{L}*|выплатил[аи]?').test(text);
    const salary=wordPattern('зарплат\\p{L}*|оклад\\p{L}*|зп').test(text);
    const projectMentioned=projectCue.test(text)||/по №|#\d/u.test(text)||project.suggestions.length>0;
    const site=project.match?!!project.match.record.construction:wordPattern('объект\\p{L}*|стройк\\p{L}*|строительств\\p{L}*').test(text);
    const companyFee=income&&wordPattern('гонорар\\p{L}*').test(text)&&site;
    const customer=wordPattern('клиент\\p{L}*|заказчик\\p{L}*|аванс\\p{L}*|остаток|доплат\\p{L}*').test(text);
    const rent=wordPattern('((суб)?аренд)\\p{L}*').test(text);
    let kind='';
    if(income&&!expense)kind=companyFee?'site_fee':rent?'company_income':site?'site_receipt':
      projectMentioned||customer?'project_receipt':'company_income';
    const namedPayout=employee.suggestions.length>0&&projectMentioned&&wordPattern('выдал[аи]?').test(text);
    if(expense&&!income)kind=payroll||namedPayout?(salary&&!projectCue.test(text)?'salary':'project_fee'):
      projectMentioned?(site?'site_expense':'project_expense'):'company_expense';
    const error=planned||negated?'В чат можно записать деньги, которые уже получили или выдали.':
      income&&expense?'Запишите поступление и расход двумя отдельными сообщениями.':'';
    if(error)kind='';
    const explicitAmount=amounts.length===1?amounts[0]:null;
    let purposeText=String(input??'').trim();
    if(explicitAmount)purposeText=purposeText.slice(0,explicitAmount.start)+' '+purposeText.slice(explicitAmount.end);
    purposeText=purposeText.replace(/\s+/g,' ')
      .replace(/^(?:я )?(?:сегодня |вчера )?(?:получил[аи]?|пришло|потратил[аи]?|оплатил[аи]?|заплатил[аи]?|выплатил[аи]?|выдал[аи]?)(?:\s+|$)/iu,'')
      .replace(/^\s*(?:₽|рубл(?:ей|я|ь))?\s*(?:за |на )?/iu,'').trim().slice(0,180);
    const purpose=income&&rent&&kind==='company_income'?(text.includes('субаренд')?'Субаренда':'Аренда помещений'):
      purposeText.charAt(0).toUpperCase()+purposeText.slice(1);
    return {kind,amount:explicitAmount?.value??'',date:date.value,purpose,project:project.match?.record.id||'',
      employee:employee.match?.record.id||'',incomeCategory:rent?'rent':'other',
      feeSource:kind==='site_fee'?(wordPattern('отдельно').test(text)?'direct':/из (бюджета|аванса)/u.test(text)?'budget':''):'',
      projectOptions:project.suggestions,employeeOptions:employee.suggestions,
      paymentKind:wordPattern('остаток|доплат\\p{L}*|финальн\\p{L}*').test(text)?'final_payment':'advance',
      error,ambiguousAmount:amounts.length>1};
  }
  return {interpret};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=financeChatParser;
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const types={
  company_income:'Поступление компании',company_expense:'Общий расход',
  project_receipt:'Оплата от клиента',project_expense:'Расход по проекту',
  site_receipt:'Поступление на объект',site_expense:'Расход объекта',site_fee:'Гонорар компании со стройки',
  project_fee:'Гонорар сотруднику за проект',salary:'Выплата зарплаты'
};
const company=kind=>kind==='company_income'||kind==='company_expense';
const payroll=kind=>kind==='project_fee'||kind==='salary';
const projects=()=>getFinancialProjects().filter(p=>!p.deleted_at).map(p=>({...p,construction:isConstructionProject(p)}));
const snapshot=()=>state.financialJournal?.workspace;
const storageKey=()=> 'arhittek_finance_chat_pending_'+session.employeeId;
const recognizer=()=>window.SpeechRecognition||window.webkitSpeechRecognition;
let dialog,recognition,pending,duplicate,previewRevision,busy=false;

function options(element,rows,placeholder,value=''){
  element.replaceChildren(...(placeholder?[new Option(placeholder,'')]:[]),...rows.map(([id,label])=>new Option(label,id)));
  if(rows.some(row=>String(row[0])===String(value)))element.value=value;
}
function setStatus(message,error=false){
  $('fc-message').textContent=message;
  $('fc-message').classList.toggle('fc-error',error);
}
function showField(name,visible){
  const field=$('fc-'+name+'-field');
  field.hidden=!visible;
  field.querySelector('input,select').disabled=!visible||!!pending;
}
function teamFor(project){
  if(!project)return [];
  const terms=project.completed_at?completedPayrollContext(project).project:project;
  const extra=project.completed_at&&project.fee_base==='m2'?(state.ledger||[]).filter(row=>
    row.project_id===project.id&&!row.deleted_at&&row.type==='role_payout').map(row=>row.payee_employee_id):[];
  return [...new Set([terms.employee_id,terms.co_employee_id,...extra].filter(Boolean))].map(id=>
    findEmployee(id)||state.salaryHistory?.employees.find(employee=>employee.id===id)).filter(Boolean);
}
function mount(){
  if(dialog)return;
  dialog=document.createElement('dialog');
  dialog.id='financeChatDialog';
  dialog.setAttribute('aria-labelledby','fc-title');
  dialog.innerHTML=
    '<div class="fc-heading"><h2 id="fc-title">Финансовый чат</h2><button class="sheet-close" id="fc-close" type="button" aria-label="Закрыть чат" autofocus>✕</button></div>'+
    '<form id="fc-composer"><label for="fc-text">Что получили или оплатили?</label>'+
      '<textarea id="fc-text" maxlength="500" rows="2" placeholder="Получил 10 000 ₽ за субаренду"></textarea>'+
      '<div class="fc-actions"><button class="btn btn-secondary" type="button" id="fc-mic">Микрофон</button>'+
      '<button class="btn btn-primary" type="submit" id="fc-analyze">Разобрать</button></div></form>'+
    '<p id="fc-message" class="fc-message" role="status" aria-live="polite"></p>'+
    '<form id="fc-preview" class="fc-preview" hidden novalidate>'+
      '<h3>Запись в журнал</h3><div id="fc-destination" class="fc-destination" aria-live="polite"></div>'+
      '<label>Вид операции<select id="fc-kind"></select></label>'+
      '<div class="fc-row"><label>Сумма, ₽<input id="fc-amount" type="number" inputmode="decimal" min="0.01" step="0.01"></label>'+
      '<label>Дата оплаты<input id="fc-date" type="date"></label></div>'+
      '<label id="fc-project-field">Проект или объект<select id="fc-project"></select></label>'+
      '<label id="fc-employee-field">Получатель<select id="fc-employee"></select></label>'+
      '<label id="fc-payroll-month-field">За какой месяц зарплата<input id="fc-payroll-month" type="month"></label>'+
      '<label id="fc-income-category-field">Категория<select id="fc-income-category"><option value="other">Прочий доход</option><option value="rent">Аренда помещений</option></select></label>'+
      '<label id="fc-site-fee-source-field">Как получен гонорар<select id="fc-site-fee-source"><option value="">Выберите источник</option>'+
      '<option value="direct">Заказчик оплатил отдельно</option><option value="budget">Получен из бюджета объекта</option></select></label>'+
      '<label id="fc-payment-kind-field">Оплата клиента<select id="fc-payment-kind"><option value="advance">Аванс или частичная оплата</option><option value="final_payment">Окончательная оплата</option></select></label>'+
      '<label id="fc-wallet-field">Счёт<select id="fc-wallet"></select></label>'+
      '<label id="fc-balance-treatment-field">Учёт в остатке<select id="fc-balance-treatment"><option value="">Выберите вариант</option>'+
      '<option value="debit">Вычесть из остатка</option><option value="included">Уже учтено при сверке</option></select></label>'+
      '<label>Назначение<input id="fc-purpose" type="text" maxlength="180"></label>'+
      '<div id="fc-duplicate" class="fc-duplicate" hidden><p id="fc-duplicate-details"></p>'+
      '<label><input id="fc-repeat" role="switch" type="checkbox">Это отдельная оплата</label></div>'+
      '<button class="btn btn-primary" id="fc-save" type="submit">Подтвердить и записать</button>'+
    '</form><button class="btn btn-secondary" id="fc-recover" type="button" hidden>Проверить запись</button>';
  document.body.appendChild(dialog);
  options($('fc-kind'),Object.entries(types),'Выберите вид операции');
  $('fc-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',stopRecognition);
  $('fc-composer').onsubmit=event=>{event.preventDefault();analyze();};
  $('fc-mic').onclick=listen;
  $('fc-preview').onsubmit=event=>{event.preventDefault();confirm();};
  $('fc-preview').onchange=event=>{
    if(event.target.id!=='fc-repeat')clearDuplicate();
    if(['fc-kind','fc-project'].includes(event.target.id))renderFields();
    if(event.target.id==='fc-date')$('fc-balance-treatment').value='';
    updatePreview();
  };
  $('fc-preview').oninput=event=>{
    if(['fc-amount','fc-purpose'].includes(event.target.id)){clearDuplicate();updatePreview();}
  };
  $('fc-text').oninput=()=>{if(!pending){$('fc-preview').hidden=true;clearDuplicate();}};
  $('fc-recover').onclick=()=>submitPending(true);
}
function syncAccess(){
  const button=$('financeChatBtn');
  if(button)button.hidden=!isOwner();
  if(!isOwner()&&dialog)clear();
}
function clear(){
  stopRecognition();
  dialog?.close();dialog?.remove();
  dialog=null;pending=null;duplicate=null;previewRevision=null;busy=false;
  const button=$('financeChatBtn');if(button)button.hidden=true;
}
function stopRecognition(){
  if(!recognition)return;
  const current=recognition;recognition=null;
  current.abort();
  if($('fc-mic'))$('fc-mic').textContent='Микрофон';
}
function open(){
  if(!isOwner())return;
  mount();
  if(!dialog.open)dialog.showModal();
  if(!pending){
    try{pending=JSON.parse(sessionStorage.getItem(storageKey())||'null');}catch{pending=null;}
  }
  if(pending)setStatus('Проверьте результат последней отправки.');
  updatePreview();
}
function listen(){
  if(!isOwner()||pending)return;
  if(recognition){recognition.stop();return;}
  const Speech=recognizer();
  if(!Speech){$('fc-text').focus();setStatus('Для диктовки нажмите микрофон на клавиатуре.');return;}
  let spoken='';
  try{
    const current=new Speech();
    recognition=current;current.lang='ru-RU';current.continuous=false;current.interimResults=true;
    current.onresult=event=>{
      if(recognition!==current||!dialog?.open||!isOwner())return;
      spoken=Array.from(event.results,result=>result[0].transcript).join(' ').trim();
      $('fc-text').value=spoken.slice(0,500);$('fc-preview').hidden=true;
    };
    current.onerror=()=>{
      if(recognition!==current)return;
      recognition=null;$('fc-mic').textContent='Микрофон';$('fc-text').focus();
      setStatus('Диктовка в браузере недоступна. Можно ввести текст или нажать микрофон на клавиатуре.');
    };
    current.onend=()=>{
      if(recognition!==current)return;
      recognition=null;$('fc-mic').textContent='Микрофон';
      if(spoken&&dialog?.open&&isOwner())analyze();
      else if(dialog?.open)setStatus('Продиктуйте ещё раз или введите текст.');
    };
    current.start();$('fc-mic').textContent='Остановить';setStatus('Слушаю…');
  }catch{
    recognition=null;$('fc-text').focus();setStatus('Используйте микрофон на клавиатуре или введите текст.');
  }
}
function analyze(){
  if(!isOwner()||pending)return;
  const text=$('fc-text').value.trim(),workspace=snapshot();
  if(!text){setStatus('Скажите или напишите, какую оплату записать.');return;}
  if(!workspace?.active||!state.financialDataReady||state.financialDataError){
    setStatus('Дождитесь загрузки финансов и попробуйте ещё раз.',true);return;
  }
  stopRecognition();
  const suggestion=financeChatParser.interpret(text,{today:workspace.as_of,projects:projects(),employees:state.employees});
  previewRevision=workspace.revision;
  clearDuplicate();
  if(suggestion.error){$('fc-preview').hidden=true;setStatus(suggestion.error,true);return;}
  $('fc-kind').value=suggestion.kind;
  $('fc-amount').value=suggestion.amount;
  $('fc-date').max=workspace.as_of;
  $('fc-date').min=workspace.start_date||'';
  $('fc-date').value=suggestion.date;
  $('fc-payroll-month').value=suggestion.date.slice(0,7);
  $('fc-purpose').value=suggestion.purpose;
  $('fc-income-category').value=suggestion.incomeCategory;
  $('fc-site-fee-source').value=suggestion.feeSource;
  $('fc-payment-kind').value=suggestion.paymentKind;
  $('fc-balance-treatment').value='';
  const wallets=workspace.wallets.filter(w=>w.active);
  options($('fc-wallet'),wallets.map(w=>[w.id,w.is_default?'Наличные':w.name]),wallets.length>1?'Выберите счёт':'');
  $('fc-preview').hidden=false;
  renderFields(suggestion.project,suggestion.employee);
  setStatus(suggestion.ambiguousAmount?'Укажите одну точную сумму.':
    !suggestion.kind?'Уточните вид операции.':
    !$('fc-project-field').hidden&&!$('fc-project').value?'Уточните проект или объект.':
    payroll(suggestion.kind)&&!$('fc-employee').value?'Уточните, кому выдали деньги.':'Проверьте сумму, дату и куда попадёт запись.');
  updatePreview();
}
function renderFields(projectValue=$('fc-project').value,employeeValue=$('fc-employee').value){
  const kind=$('fc-kind').value,needProject=kind&&!company(kind)&&kind!=='salary';
  const list=needProject?projects().filter(p=>p.construction===kind.startsWith('site_')):[];
  options($('fc-project'),list.map(p=>[p.id,p.name]),kind.startsWith('site_')?'Выберите объект':'Выберите проект',projectValue);
  const project=list.find(p=>p.id===$('fc-project').value);
  const people=kind==='project_fee'?teamFor(project):state.employees.filter(e=>!e.deleted_at);
  options($('fc-employee'),people.map(e=>[e.id,e.name]),'Выберите сотрудника',employeeValue);
  showField('project',!!needProject);showField('employee',payroll(kind));
  showField('payroll-month',kind==='salary');showField('income-category',kind==='company_income');
  showField('payment-kind',kind==='project_receipt');
}
function clearDuplicate(){
  duplicate=null;$('fc-duplicate').hidden=true;$('fc-repeat').checked=false;
}
function proposal(){
  const value=name=> $('fc-'+name).value;
  const kind=value('kind'),check=snapshot()?.last_balance_check;
  const useCheck=payroll(kind)&&value('date')&&check?.date&&value('date')<=check.date;
  const payload={kind,amount:Number(value('amount')),date:value('date'),purpose:value('purpose').trim()};
  if(kind==='site_fee'&&snapshot()?.construction_fee_sources){
    payload.fee_source=value('site-fee-source');
    if(payload.fee_source==='direct')payload.kind='site_fee_direct';
  }
  if(kind&&!company(kind)&&kind!=='salary')payload.project_id=value('project');
  if(payroll(kind))payload.employee_id=value('employee');
  if(payload.kind!=='site_fee')payload.wallet_id=value('wallet');
  if(kind==='company_income')payload.income_category=value('income-category');
  if(kind==='project_receipt')payload.payment_kind=value('payment-kind');
  if(kind==='salary')payload.payroll_month=value('payroll-month');
  if(useCheck){
    payload.balance_treatment=value('balance-treatment');
    if(payload.balance_treatment==='included')payload.balance_check=check.id;
  }
  if(duplicate&&$('fc-repeat').checked)payload.repeat_source=duplicate.id;
  return payload;
}
function updatePreview(){
  if(!dialog)return;
  $('fc-recover').hidden=!pending;
  $('fc-recover').disabled=busy;
  for(const id of ['fc-text','fc-mic','fc-analyze'])$(id).disabled=!!pending;
  if($('fc-preview').hidden)return;
  const workspace=snapshot(),treatment=$('fc-balance-treatment'),check=workspace?.last_balance_check;
  const checkId=payroll($('fc-kind').value)&&$('fc-date').value&&$('fc-date').value<=check?.date?check.id:'';
  if((treatment.dataset.check||'')!==checkId){treatment.value='';treatment.dataset.check=checkId;}
  const p=proposal();
  const project=projects().find(x=>x.id===p.project_id),employee=findEmployee(p.employee_id)||state.salaryHistory?.employees.find(e=>e.id===p.employee_id);
  const hasCheck=Object.hasOwn(p,'balance_treatment');
  showField('wallet',p.kind!=='site_fee'&&workspace?.wallets.filter(w=>w.active).length>1);
  showField('site-fee-source',$('fc-kind').value==='site_fee'&&!!workspace?.construction_fee_sources);
  showField('balance-treatment',hasCheck);
  let destination=types[p.kind]||'Выберите направление платежа';
  if(company(p.kind))destination='Компания · '+(p.kind==='company_income'?(p.income_category==='rent'?'Аренда помещений':'Прочий доход'):'Общий расход');
  if(project)destination=(project.construction?'Стройка':'Проектный отдел')+' → '+project.name+' · '+
    (p.kind==='site_fee_direct'?types.site_fee+' · отдельный платёж':types[p.kind]);
  if(payroll(p.kind)&&employee){
    const advance=project&&!project.completed_at&&projectEmployeeRole(employee.id)!=='manager';
    destination='Табель → '+employee.name+(project?' → '+project.name+(advance?' · Аванс гонорара':' · Выплата гонорара'):' · Зарплата');
  }
  $('fc-destination').textContent=destination+(p.amount>0?' · '+fmtMoney(p.amount):'');
  const invalid=!p.kind||!Number.isFinite(p.amount)||p.amount<=0||p.amount>1e12||
    Math.abs(p.amount*100-Math.round(p.amount*100))>0.001||!p.date||p.date>workspace?.as_of||
    p.purpose.length<3||Object.values(p).includes('')||(duplicate&&!p.repeat_source);
  $('fc-save').disabled=!!(invalid||busy||pending||!state.financialDataReady||state.financialDataError);
  if(pending)for(const el of $('fc-preview').elements)el.disabled=true;
  else for(const el of $('fc-preview').elements){
    const hidden=el.closest('[hidden]');
    if(el.id!=='fc-save')el.disabled=!!hidden;
  }
}
function remember(value){
  pending=value;
  try{if(value)sessionStorage.setItem(storageKey(),JSON.stringify(value));else sessionStorage.removeItem(storageKey());}catch{}
}
function confirm(){
  if(!isOwner()||pending||busy||$('fc-preview').hidden)return;
  updatePreview();
  if($('fc-save').disabled)return;
  const revision=snapshot().revision;
  if(revision!==previewRevision){
    previewRevision=revision;
    renderFields();updatePreview();
    setStatus('Данные обновились. Проверьте сумму и получателя ещё раз.');
    return;
  }
  remember({id:crypto.randomUUID(),revision,payload:proposal()});
  submitPending(false);
}
async function submitPending(retry){
  if(!isOwner()||!pending||busy)return;
  const request=pending,token=session.token;
  const current=()=>isOwner()&&session.token===token&&dialog&&pending===request;
  busy=true;updatePreview();
  try{
    let response;
    if(retry){
      const read=await sb.rpc('get_finance_request',{p_operation:request.id});
      if(read.error)throw read.error;
      if(!current())return;
      if(read.data?.confirmed)response={data:{status:'saved'}};
    }
    response??=await sb.rpc('confirm_finance_chat_operation',{
      p_proposal:request.payload,p_operation:request.id,p_revision:request.revision
    });
    if(!current())return;
    if(response.error)throw response.error;
    if(response.data?.status==='duplicate'){
      remember(null);
      duplicate=response.data.existing;
      if($('fc-preview').hidden){
        setStatus('В журнале уже есть такая операция. Проверьте историю платежей.',true);return;
      }
      $('fc-duplicate').hidden=false;
      $('fc-duplicate-details').textContent='Запись на эту сумму за указанную дату уже есть. Подтвердите, только если это другая оплата.';
      setStatus('Найдена похожая запись.',true);return;
    }
    if(response.data?.status!=='saved')throw new Error('Unconfirmed finance response');
    remember(null);$('fc-preview').hidden=true;$('fc-text').value='';
    clearDuplicate();
    setStatus('Записано в журнал · '+fmtMoney(request.payload.amount)+' · '+fmtDate(request.payload.date));
    await loadAll();
  }catch(error){
    if(!current())return;
    if(['22023','23514','42501','40001'].includes(error.code)){
      remember(null);
      setStatus(error.code==='42501'?'Чат доступен только владельцу.':error.message,true);
      if(error.code==='40001'){await loadAll();previewRevision=snapshot()?.revision;renderFields();}
    }else setStatus('Ответ от журнала пока не получен. Нажмите «Проверить запись».',true);
  }finally{
    if(session?.token===token){busy=false;updatePreview();}
  }
}
$('financeChatBtn')?.addEventListener('click',open);
window.ARHITTEKFinanceChat={clear,syncAccess};
syncAccess();
})();
