// One keyboard boundary for custom sheets. Native <dialog> windows retain their own lifecycle.
(()=>{
'use strict';
const selector='.sheet-overlay,#invoiceSheetOverlay,#cardEditorOverlay,#cardViewerOverlay';
const controls='button,input:not([type="hidden"]),textarea,select,summary,a[href],iframe,[tabindex],[contenteditable="true"]';
const dismiss='.sheet-close,#cashInvoiceClose,#cashBalanceCancel,#journalCancel,[data-close],button[onclick="closeCardEditor()"],button[onclick="closeCardViewer()"]';
const stack=[];
const masked=new Set();
let trigger=null;
const visible=el=>el?.isConnected && !el.hidden && el.getClientRects().length && getComputedStyle(el).visibility!=='hidden';
const eligible=el=>visible(el)&&!el.matches(':disabled')&&!el.closest('[inert]');
const tabStops=el=>Array.from(el.querySelectorAll(controls)).filter(node=>node.tabIndex>=0&&eligible(node));
const focus=el=>el?.focus({preventScroll:true});
function setBackground(layer){
  const next=new Set();
  if(layer){
    for(let n=layer;n&&n!==document.body;n=n.parentElement){
      for(const sibling of n.parentElement.children){
        if(sibling!==n&&!sibling.matches('script,style,link,#toast,dialog')&&(!sibling.inert||masked.has(sibling)))next.add(sibling);
      }
    }
  }
  for(const node of masked)if(!next.has(node)){node.inert=false;masked.delete(node);}
  for(const node of next)if(!masked.has(node)){node.inert=true;masked.add(node);}
}
function prepare(layer){
  const dialog=layer.querySelector('[role="dialog"]')||layer;
  dialog.setAttribute('role','dialog');
  dialog.setAttribute('aria-modal','true');
  const labelledBy=dialog.getAttribute('aria-labelledby')?.split(/\s+/).some(id=>document.getElementById(id));
  if(!dialog.hasAttribute('aria-label')&&!labelledBy){
    const name=dialog.querySelector('.sheet-title span,h2,h3,#cardEditorTitle');
    if(name){
      if(!name.id)name.id=layer.id+'-heading';
      dialog.setAttribute('aria-labelledby',name.id);
    }else dialog.setAttribute('aria-label',layer.id==='cardViewerOverlay'?'Просмотр проекта':'Окно приложения');
  }
  if(!dialog.hasAttribute('tabindex'))dialog.tabIndex=-1;
  for(const btn of layer.querySelectorAll('.sheet-close'))if(!btn.hasAttribute('aria-label'))btn.setAttribute('aria-label','Закрыть');
  // Returning from a nested panel keeps the original position, opening a new sheet starts at its title.
  for(const sheet of layer.querySelectorAll('.sheet'))sheet.scrollTop=0;
}
function sync(){
  const old=stack.at(-1), active=document.activeElement;
  const open=Array.from(document.querySelectorAll(selector)).filter(visible);
  for(let i=stack.length-1;i>=0;i--){
    if(!open.includes(stack[i].layer))stack.splice(i,1);
  }
  for(const layer of open)if(!stack.some(entry=>entry.layer===layer)){
    let opener=trigger?.isConnected&&!layer.contains(trigger)?trigger:layer.contains(active)?null:active;
    if(old&&!open.includes(old.layer)&&old.layer.contains(opener))opener=old.opener;
    stack.push({layer,opener:opener===document.body?null:opener});
    prepare(layer);
  }
  const current=stack.at(-1),layer=current?.layer;
  if(old!==current){
    old?.layer.removeAttribute('data-front-sheet');
    layer?.setAttribute('data-front-sheet','');
  }
  setBackground(layer);
  if(old===current||document.documentElement.dataset.access==='locked'||document.querySelector('dialog[open]'))return;
  const returning=old&&!open.includes(old.layer)&&old.opener;
  if(returning&&eligible(returning)&&(!layer||layer.contains(returning))){
    focus(returning);
    if(document.activeElement===returning)return;
  }
  if(layer&&!layer.contains(document.activeElement))focus(layer.querySelector('[role="dialog"]')||layer);
}
document.addEventListener('click',event=>{
  const origin=event.target.closest?.(controls+', [onclick]');
  if(!origin)return;
  trigger=origin;
  // Also remember buttons which Safari does not focus on click.
  setTimeout(()=>{if(trigger===origin)trigger=null;},0);
},true);
function dismissTop(event,layer){
  if(event.repeat)return;
  const close=Array.from(layer.querySelectorAll(dismiss)).find(eligible);
  if(!close)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  // Use the ordinary close path so the draft check and busy guards still run.
  close.click();
}
// The same-origin catalog preview has its own document. Key events cannot bubble
// out of it, so bridge the edges of its tab order to the surrounding controls.
document.getElementById('cardViewerFrame')?.addEventListener('load',event=>{
  const frame=event.currentTarget,doc=frame.contentDocument;
  doc?.addEventListener('keydown',key=>{
    if(key.defaultPrevented||key.isComposing||!['Escape','Tab'].includes(key.key)||doc.querySelector('dialog[open]'))return;
    const layer=stack.at(-1)?.layer;
    if(!layer?.contains(frame)||!visible(layer)||document.querySelector('dialog[open]'))return;
    if(key.key==='Escape')return dismissTop(key,layer);
    const inner=tabStops(doc);
    if(inner.length&&doc.activeElement!==(key.shiftKey?inner[0]:inner.at(-1)))return;
    const outer=tabStops(layer),index=outer.indexOf(frame);
    if(index===-1||outer.length<2)return;
    key.preventDefault();
    outer[(index+(key.shiftKey?-1:1)+outer.length)%outer.length].focus();
  });
});
document.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing||!['Tab','Escape'].includes(event.key))return;
  const layer=stack.at(-1)?.layer;
  if(!layer||!visible(layer)||document.querySelector('dialog[open]'))return;
  if(event.key==='Escape')return dismissTop(event,layer);
  const stops=tabStops(layer), first=stops[0],last=stops.at(-1),active=document.activeElement;
  if(!first||!stops.includes(active)||active===(event.shiftKey?first:last)){
    event.preventDefault();
    event.stopPropagation();
    const target=(event.shiftKey?last:first)||layer;
    target.focus();
  }
},true);
const watch=new MutationObserver(records=>{
  for(const r of records){
    if(r.type==='attributes'&&r.target.matches(selector)||r.type==='childList'&&
      (r.target===document.body&&stack.length||[...r.addedNodes,...r.removedNodes].some(n=>n.matches?.(selector)))){
      sync();
      break;
    }
  }
});
watch.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden']});
sync();
})();
