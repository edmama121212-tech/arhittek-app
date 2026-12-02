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
