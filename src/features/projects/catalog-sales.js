// Catalog sales are order metadata. Never put counts into the public card or PDF.
function catalogSales(){
  const sales=new Map();
  if(!isOwner())return sales;
  for(const p of state.projects||[]){
    if(p.deleted_at||!p.catalog_card_id)continue;
    const count=sales.get(p.catalog_card_id)||{total:0,revised:0};
    count.total++;
    if(p.catalog_with_revision)count.revised++;
    sales.set(p.catalog_card_id,count);
  }
  return sales;
}
function catalogSalesText(sale){
  if(!sale)return '';
  const n=sale.total;
  return n+' '+(n%100>=11&&n%100<=14?'продаж':n%10===1?'продажа':n%10>=2&&n%10<=4?'продажи':'продаж');
}

const projectSale=(()=>{
  const el=id=>document.getElementById('pf-sale'+(id?'-'+id:''));
  const category=document.getElementById('pf-category'),name=document.getElementById('pf-name');
  const kind=el('kind'),search=el('search'),results=el('results'),change=el('change');
  const enabled=()=>isOwner()&&projectNumberSeries(category.value)==='architecture';
  const active=()=>enabled()&&!!kind.value;
  let generation=0,selected='',options=null,loading=false,error=false,choosing=false,generated='';
  const normalize=s=>String(s||'').trim().toLowerCase().replace(/ё/g,'е').replace(/№\s*/g,'');
  const summary=card=>{
    const area=CatalogFloors.catalogAreaText(card.total_area);
    return [card.floors?card.floors+' эт.':'',area&&area!=='—'?area+' м²':''].filter(Boolean).join(' · ');
  };
  function defaultName(card){
    const number=card&&catalogProjectNumber(card);
    return card?'Готовый проект '+(number?'№'+number:catalogListTitle(card))+
      (kind.value==='revision'?' с корректировкой':''):'';
  }
  function suggestName(){
    if(name.value&&name.value!==generated)return;
    generated=defaultName(active()&&options?.find(c=>c.id===selected));
    name.value=generated;
  }
  function searchCards(){
    results.replaceChildren();
    if(!options||!choosing)return;
    const terms=normalize(search.value).split(/\s+/).filter(Boolean);
    const matches=options.filter(c=>terms.every(t=>normalize(catalogListTitle(c)).includes(t)));
    for(const card of matches){
      const button=document.createElement('button'),title=document.createElement('span'),details=document.createElement('small');
      button.type='button';button.dataset.saleCard=card.id;
      title.textContent=catalogListTitle(card);details.textContent=summary(card);button.append(title,details);
      results.append(button);
    }
    results.scrollTop=0;
    el('note').textContent=matches.length?'Выберите дом. Один сохранённый заказ считается одной продажей.':
      options.length?'Совпадений нет. Проверьте номер или название.':'В каталоге пока нет проектов.';
  }
  function render(){
    el('').hidden=!enabled();el('picker').hidden=!active();
    if(!active())return;
    const card=options?.find(c=>c.id===selected);
    el('current').hidden=!selected;
    el('title').textContent=card?catalogListTitle(card):options?'Проект в архиве':'Привязанный проект';
    el('options').hidden=!choosing;
    change.textContent=choosing?'Отмена':'Заменить';
    change.setAttribute('aria-expanded',String(choosing));
    search.disabled=!options;
    el('retry').hidden=!error;
    el('note').textContent=error?'Не удалось загрузить каталог. Сохранённая привязка не изменена.':
      loading?'Загружаем каталог…':card?'Один заказ считается одной продажей.':
      'Выберите другой дом или оставьте текущую привязку.';
    searchCards();
  }
  async function load(){
    if(!active()||loading||options)return;
    const ticket=++generation,token=session?.token;
    loading=true;error=false;render();
    try{
      const data=await fetchAllRows(()=>sb.from('project_cards')
        .select('id,project_number,title,total_area,floors',{count:'exact'}).is('deleted_at',null).order('id'));
      if(ticket!==generation||token!==session?.token||!isOwner())return;
      if(data.error)throw data.error;
      options=(data.data||[]).slice().sort(CatalogFloors.compareCards(studioPrefs.catalogOrder));
      if(selected&&name.value===defaultName(options.find(c=>c.id===selected)))generated=name.value;
    }catch(e){if(ticket===generation)error=true;}
    finally{
      if(ticket===generation&&token===session?.token&&isOwner()){loading=false;render();}
    }
  }
  function reset(){
    generation++;options=null;loading=error=choosing=false;
    selected=generated=search.value=kind.value='';
    el('').hidden=true;el('picker').hidden=true;el('title').textContent='';results.replaceChildren();
  }
  function open(p){
    reset();
    if(p?.catalog_card_id&&isOwner()){
      selected=p.catalog_card_id;kind.value=p.catalog_with_revision?'revision':'ready';
    }
    render();void load();
  }
  function update(){
    choosing=!selected;search.value='';suggestName();render();void load();
  }
  category.addEventListener('change',update);
  kind.addEventListener('change',update);
  search.addEventListener('input',searchCards);
  change.onclick=()=>{
    choosing=!choosing;search.value='';render();if(choosing)search.focus();
  };
  el('retry').onclick=load;
  results.onclick=event=>{
    const id=event.target.closest('button')?.dataset.saleCard;
    if(!active()||!options?.some(c=>c.id===id))return;
    selected=id;kind.dispatchEvent(new Event('change',{bubbles:true}));change.focus();
  };
  function complete(){return !active()||!!selected;}
  function prompt(){
    showToast('Выберите готовый проект из каталога');
    (error?el('retry'):search.disabled?kind:search).focus();
  }
  function prepare(payload,previous){
    if(!complete()){prompt();return false;}
    if(!isOwner())return true;
    if(active()||previous?.catalog_card_id){
      payload.catalog_card_id=active()?selected:null;
      payload.catalog_with_revision=active()&&kind.value==='revision';
    }
    return true;
  }
  return {open,reset,prepare,complete,prompt};
})();
