(()=>{
'use strict';
const base=new URL('./',document.currentScript.src),file=new URL('tour.html?v=6k1#tour',base);
const media=k=>new URL('assets17326/'+k,base).href;
const projectId='0dbe7a0e-a7cd-4b13-93d9-6b721decb9e6';
const preview=document.querySelector('.card[data-preview-id="'+projectId+'"]');
const viewer=preview&&window.frameElement?.id==='cardViewerFrame'?window.frameElement:null;
const pictures=[['salon','Гостиная'],['family','Кухня и столовая'],['study','Кабинет с эркером'],['bed','Основная спальня'],['second','Вторая спальня'],['bath','Ванная'],['hall','Холл']];
const icon=paths=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+paths+'</svg>';
const descriptions={
  "salon": "Оттенки горного пейзажа повторяются в текстиле. Круглый столик объединяет светлый диван и кресло терракотового цвета.",
  "family": "Три подвесных светильника выделяют обеденную зону. Стол стоит в нескольких шагах от террасы, поэтому летом удобно накрывать и на улице.",
  "study": "Рабочий стол развёрнут к окнам эркера с видом на сад. Рядом с креслом стоит торшер, чтобы вечером можно было читать при мягком свете.",
  "bed": "Широкая деревянная панель объединяет изголовье и прикроватные тумбы. Вечером два бра мягко освещают стену по обе стороны кровати.",
  "second": "Оливковая обивка кровати перекликается с зеленью за окном. Тонкие молдинги и парные бра подчёркивают симметрию комнаты.",
  "bath": "Матовое стекло пропускает дневной свет и сохраняет приватность. Светлая отделка под камень оттеняет подвесную тумбу под дерево.",
  "hall": "За деревянными фасадами скрыты шкафы для верхней одежды. В нише у зеркала мы предусмотрели мягкую скамью и полку для ключей."
};
let openNow=null;
function closeTour(){
 if(!openNow)return;
 const {dlg,source,x,y}=openNow;openNow=null;
 if(dlg.close)dlg.close();dlg.remove();document.documentElement.classList.remove('ah-tour-lock');
 viewer?.removeAttribute('data-tour-open');
 if(source.isConnected){source.focus({preventScroll:true});window.scrollTo(x,y)}
 if(location.hash==='#tour')history.replaceState(null,'',location.pathname+location.search)
}
function openTour(source){
 if(openNow||!source.isConnected)return;
 let dlg=document.createElement('dialog');
 dlg.className='ah-tour-sheet';dlg.setAttribute('aria-label','3D-тур по дому № 17326');
 dlg.innerHTML='<button type="button" autofocus>Вернуться к проекту</button><iframe title="3D-тур по дому № 17326" allowfullscreen referrerpolicy="no-referrer"></iframe>';
 dlg.querySelector('button').onclick=closeTour;
 dlg.addEventListener('cancel',e=>{e.preventDefault();closeTour()});
 const frame=dlg.querySelector('iframe');
 openNow={dlg,source,frame,x:window.scrollX,y:window.scrollY};
 viewer?.setAttribute('data-tour-open','');
 frame.src=file.href;document.body.append(dlg);document.documentElement.classList.add('ah-tour-lock');
 if(typeof dlg.showModal==='function')dlg.showModal();else dlg.setAttribute('open','');
}
window.addEventListener('message',e=>{
 if(!openNow||e.source!==openNow.frame.contentWindow||e.origin!==file.origin)return;
 if(e.data==='arhittek:tour:ready:17326')openNow.dlg.querySelector('button')?.remove();
 if(e.data==='arhittek:tour:close:17326')closeTour()
});
function attach(card){
 const badge=card.querySelector('.swiper-num'),tags=card.querySelector('.info-block .tags');
 if(!tags||!badge||!/^\s*№?\s*17326\s*$/.test(badge.textContent)||card.querySelector('.ah-tour-17326'))return;
 const area=document.createElement('section');area.className='ah-tour-17326';area.setAttribute('aria-label','3D-тур и состав комплекта');
 area.innerHTML='<button type="button" class="start-tour" aria-haspopup="dialog">'+icon('<path d="M12 2 22 7v10l-10 5-10-5V7zM2 7l10 5 10-5m-10 5v10M7 4.5l10 5"/>')+'3D-тур по дому <small>360°</small></button>'+
 "<section class=\"package-17326\" aria-label=\"Два альбома в комплекте\"><h2 class=\"package-title\">В стоимость входят два альбома</h2><section class=\"book-section architecture\" aria-label=\"Архитектурный проект\"><div class=\"book-meta\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7\"/></svg><strong>Альбом 01</strong><span>21&nbsp;страница</span></div><h3>Архитектурный проект</h3><ul class=\"book-key\"><li>Генплан и план этажа с мебелью</li><li>Фасады, разрезы и внешние виды дома</li><li>Планы фундамента, кладки, перекрытия и кровли</li></ul><details class=\"contents\"><summary>Состав архитектурного проекта<svg class=\"chev\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m5 9 7 7 7-7\"/></svg></summary><table aria-label=\"Состав архитектурного проекта\"><thead><tr><th scope=\"col\">Раздел</th><th scope=\"col\">Страниц</th></tr></thead><tbody><tr><th scope=\"row\">Обложка</th><td>1</td></tr><tr><th scope=\"row\">Ведомость чертежей</th><td>1</td></tr><tr><th scope=\"row\">Генеральный план участка</th><td>1</td></tr><tr><th scope=\"row\">План этажа с расстановкой мебели</th><td>1</td></tr><tr><th scope=\"row\">Фасады дома с четырёх сторон</th><td>4</td></tr><tr><th scope=\"row\">Маркировочный план</th><td>1</td></tr><tr><th scope=\"row\">Спецификация окон и дверей</th><td>1</td></tr><tr><th scope=\"row\">Кладочный план первого этажа</th><td>1</td></tr><tr><th scope=\"row\">Разбивочный план фундамента</th><td>1</td></tr><tr><th scope=\"row\">Разрезы дома</th><td>2</td></tr><tr><th scope=\"row\">План перекрытия первого этажа</th><td>1</td></tr><tr><th scope=\"row\">План кровли</th><td>1</td></tr><tr><th scope=\"row\">Визуализации дома снаружи</th><td>5</td></tr></tbody><tfoot><tr><th scope=\"row\">Всего с обложкой</th><td>21</td></tr></tfoot></table></details></section><section class=\"book-section interiors\" aria-label=\"Дизайн интерьера. Концепция\"><div class=\"book-meta\"><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M3 11V7a2 2 0 012-2h14a2 2 0 012 2v4 M5 16v-3a2 2 0 00-4 0v5a2 2 0 002 2h18a2 2 0 002-2v-5a2 2 0 00-4 0v3H5z M5 20v2m14-2v2M12 5v7\"/></svg><strong>Альбом 02</strong><span>61&nbsp;страница</span></div><h3>Дизайн интерьера. Концепция</h3><p class=\"book-lead\">Вместе с проектом дома вы получите отдельный альбом интерьера для всех 11 помещений.</p><ul class=\"book-key\"><li>Визуализации и расстановка мебели</li><li>Планы освещения и подбор светильников</li><li>Расположение розеток, сантехники и техники</li><li>Отделка стен, пола и потолков</li><li>Развёртки стен и схемы встроенной мебели</li></ul><details class=\"contents\"><summary>Состав альбома интерьера<svg class=\"chev\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m5 9 7 7 7-7\"/></svg></summary><table aria-label=\"Состав альбома интерьера\"><thead><tr><th scope=\"col\">Раздел</th><th scope=\"col\">Страниц</th></tr></thead><tbody><tr><th scope=\"row\">Обложка и содержание</th><td>2</td></tr><tr><th scope=\"row\">Визуализации интерьера</th><td>9</td></tr><tr><th scope=\"row\">Размеры помещений, перегородки, двери и проёмы</th><td>5</td></tr><tr><th scope=\"row\">Расстановка и подбор мебели, объёмные виды планировки</th><td>9</td></tr><tr><th scope=\"row\">Покрытия пола, раскладка, плинтусы и отделка потолков</th><td>5</td></tr><tr><th scope=\"row\">Расстановка и подбор сантехники и техники</th><td>2</td></tr><tr><th scope=\"row\">Сценарии освещения, планы и спецификация светильников</th><td>7</td></tr><tr><th scope=\"row\">План и ведомость розеток и выводов</th><td>2</td></tr><tr><th scope=\"row\">Отделка стен, расход краски и раскрой плитки</th><td>5</td></tr><tr><th scope=\"row\">Развёртки стен и габариты встроенной мебели</th><td>10</td></tr><tr><th scope=\"row\">Схемы мебели для кухни, холла, гардеробных, прачечной и кабинета</th><td>5</td></tr></tbody><tfoot><tr><th scope=\"row\">Всего с обложкой</th><td>61</td></tr></tfoot></table></details><details class=\"glance\"><summary><span class=\"hero-strip\"><img src=\"tours/17326/assets17326/thumb-s-salon.jpg\" alt=\"\" loading=\"lazy\"></span><span class=\"gallery-label\">Интерьеры дома<span>7 видов</span></span><svg class=\"chev\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"m5 9 7 7 7-7\"/></svg></summary><div class=\"samples\"><p class=\"concept-intro\">Центр дома — кухня-гостиная с выходом на террасу. Здесь мы предусмотрели большой стол для семейных ужинов, а в эркере кабинета устроили тихий уголок для чтения.</p><div class=\"sample-hero\"><img alt=\"\" draggable=\"false\"><i aria-label=\"ARHITTEK\"></i><span aria-live=\"polite\"></span></div><div class=\"sample-list\"></div><p class=\"room-description\" aria-live=\"polite\"></p></div></details><p class=\"book-note\">Концепция показывает один из вариантов обустройства дома. Размеры и привязки ориентировочные. Для ремонта и заказа мебели нужны обмеры и рабочие чертежи.</p></section></section>";
 const action=area.querySelector('.start-tour');action.onclick=()=>openTour(action);
 const detail=area.querySelector('.glance'),strip=area.querySelector('.sample-list'),hero=area.querySelector('.sample-hero');
 let n=0,x=0;
 function choose(i){
  n=(pictures.length+i)%pictures.length;
  const [key,title]=pictures[n];hero.querySelector('img').src=media('s-'+key+'.jpg');hero.querySelector('img').alt=title;
  hero.querySelector('span').textContent=title;
  area.querySelector('.room-description').textContent=descriptions[key];
  [...strip.children].forEach((el,k)=>el.setAttribute('aria-pressed',String(n===k)))
 }
 detail.addEventListener('toggle',()=>{
  if(!detail.open||strip.children.length)return;
  area.style.setProperty('--ah-logo','url("'+media('logo.png')+'")');
  pictures.forEach(([key,title],i)=>{
    const b=document.createElement('button');b.type='button';b.setAttribute('aria-label',title);
    const img=new Image();img.alt='';img.src=media('thumb-s-'+key+'.jpg');b.append(img);b.onclick=()=>choose(i);strip.append(b)
  });choose(0)
 });
 hero.onpointerdown=e=>{x=e.clientX};hero.onpointerup=e=>{if(Math.abs(e.clientX-x)>35)choose(n+(x>e.clientX?1:-1))};
 // Match the singular label used in the approved one-storey card.
 for(const stat of card.querySelectorAll('.info-block .stat')){
  const label=stat.querySelector('.stat-sub');
  if(label?.textContent==='этажа'&&stat.querySelector('.stat-val')?.textContent==='1')label.textContent='этаж';
 }
 const older=card.querySelector('.info-block > .album-contents');
 if(older)older.remove();
 const plus=card.querySelector('.info-block > .section-label-sm');
 if(plus)plus.textContent='Дополнительно к проекту дома';
 tags.after(area)
}
// The app already supplied a permitted card in its local preview. It never needs a share link.
window.addEventListener('pagehide',closeTour);
if(preview){attach(preview);return}
const feed=document.getElementById('catFeed');
if(!feed)return;
// Wait for the shared catalog to authorize the card and render its current filter.
function render(){
 if(openNow&&!openNow.source.isConnected)closeTour();
 if(typeof catalogDisplay==='undefined'||!catalogDisplay.catalogIncludes)return;
 const card=feed.querySelector('.card[data-id="'+projectId+'"]');
 if(!card||card.querySelector('.ah-tour-17326'))return;
 attach(card);
 visit()
}
function visit(){
 const module=feed.querySelector('.ah-tour-17326');if(!module)return;
 const card=module.closest('.card');
 if(location.hash==='#tour'){openTour(module.querySelector('.start-tour'));return}
 if(openNow)closeTour();
 const floor=location.hash==='#floor1';
 const path={'#albums':'.package-17326','#interior':'.glance','#interior-album':'.interiors .contents','#architecture':'.architecture .contents'}[location.hash];
 if(!floor&&!path)return;
 const block=floor?card.querySelector('[aria-controls^=floor1_]'):module.querySelector(path);
 if(!block)return;
 if(floor)block.click();
 if(block.tagName==='DETAILS')block.open=true;
 const target=floor?card:((location.hash==='#interior-album'||location.hash==='#architecture')?block.closest('.book-section'):block);
 const align=()=>{
  if(!target.isConnected)return;
  const header=document.querySelector('.cat-header')?.getBoundingClientRect().height||0;
  window.scrollTo(0,Math.max(0,window.scrollY+target.getBoundingClientRect().top-header-12))
 };
 requestAnimationFrame(align)
}
new MutationObserver(render).observe(feed,{childList:true});
render();
window.addEventListener('hashchange',visit);
})();
