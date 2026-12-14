// Contract prices are saved with the document, independently of future catalogue edits.
let contractTariff = null;
let contractPricingMode = 'manual';
const ctField = id => document.getElementById('ct-' + id);
const ctRound = n => Math.round((n + Number.EPSILON) * 100) / 100;
const ctNumber = n => Number(n).toLocaleString('ru-RU', {maximumFractionDigits:2});

function renderContractTariffs(){
  const select=ctField('tariff');
  const mode=select.value;
  select.innerHTML='<option value="manual">Договорная сумма — за весь объём работ</option><option value="custom">Свой тариф за м²</option>';
  const markupAvailable = typeof constructionMarkupAvailable === 'function' && constructionMarkupAvailable();
  if (markupAvailable) select.add(new Option('Открытая наценка на расходы объекта', 'markup'));
  if(contractTariff){
    select.add(new Option(contractTariff.name,'selected'));
  }
  kpFlatCatalog().forEach((item,index)=>{
    if(!['м²','м2','m2','m²'].includes(String(item.unit).trim())) return;
    select.add(new Option(item.name+' · '+ctNumber(item.rate)+' ₽/м²','catalog:'+index));
  });
  const canKeepMode = mode === 'custom' || (mode === 'markup' && markupAvailable);
  select.value=contractTariff?'selected':canKeepMode?mode:'manual';
}

function contractPricingSnapshot(){
  const mode=ctField('tariff').value;
  const area=ctField('area').value===''?null:Number(ctField('area').value);
  if (mode === 'markup') {
    const markup = ctField('markup-pct').value;
    return {mode, area, markup_pct: markup === '' ? null : Number(markup)};
  }
  return {
    mode:mode==='manual'?'manual':'rate',
    area,
    tariff:mode==='manual'?null:{id:contractTariff?.id||null,name:contractTariff?.name||'Индивидуальный тариф'},
    base_rate:mode==='manual'?null:Number(ctField('rate').value),
    discount_mode:ctField('discount-mode').checked?'discount':'none',
    discount_pct:ctField('discount-mode').checked?Number(ctField('discount-pct').value):0
  };
}

function contractPricingResult(p){
  if(!p||p.mode!=='rate') return null;
  const discount=p.discount_mode==='discount'?p.discount_pct:0;
  if(!Number.isFinite(p.area)||p.area<=0||!Number.isFinite(p.base_rate)||p.base_rate<0||
     !Number.isFinite(discount)||discount<0||discount>100) return null;
  if([p.area,p.base_rate,discount].some(n=>ctRound(n)!==n)) return null;
  // Round the agreed unit price first so the printed rate × area equals the total.
  const rate=ctRound(p.base_rate*(1-discount/100));
  const total=ctRound(rate*p.area);
  return Number.isSafeInteger(Math.round(total*100))?{rate,total,discount}:null;
}

function updateContractPricing(){
  const p=contractPricingSnapshot(),rated=p.mode==='rate';
  const markup = p.mode === 'markup';
  contractPricingMode = ctField('tariff').value;
  ctField('rate-field').hidden=!rated;
  ctField('discount-fields').hidden=!rated;
  ctField('markup-field').hidden=!markup;
  ctField('markup-pct').required=markup;
  ctField('discount-value-field').hidden=p.discount_mode!=='discount';
  ctField('price').readOnly=rated;
  ctField('price-label').textContent=markup?'Ориентировочная смета расходов, ₽':rated?'Стоимость работ, ₽':'Договорная сумма, ₽';
  ctField('fixed-price-hint').hidden=rated||markup;
  ctField('markup-price-hint').hidden=!markup;
  ctField('advance-label').textContent=markup?'Аванс на расходы, %':'Аванс, %';
  ctField('area').required=rated;
  ctField('rate').required=rated;
  ctField('discount-pct').required=rated&&p.discount_mode==='discount';
  if(!rated) return;
  const result=contractPricingResult(p);
  const complete=ctField('rate').value!==''&&(p.discount_mode!=='discount'||ctField('discount-pct').value!=='');
  ctField('price').value=result&&complete?result.total:'';
  ctField('price-preview').textContent=result&&complete?
    ctNumber(p.area)+' м² × '+ctNumber(result.rate)+' ₽/м² = '+ctNumber(result.total)+' ₽':
    'Укажите площадь, тариф и размер скидки, если она выбрана.';
}

function validateContractPricing(){
  updateContractPricing();
  const p=contractPricingSnapshot();
  if(p.mode==='rate'&&(!contractPricingResult(p)||ctField('price').value==='')){
    showToast('Укажите площадь больше нуля, тариф и скидку от 0 до 100% — до двух знаков после запятой');return false;
  }
  if(p.area!==null&&(!Number.isFinite(p.area)||p.area<=0)){
    showToast('Площадь должна быть больше нуля');return false;
  }
  if (p.mode === 'markup' && (!Number.isFinite(p.markup_pct) || p.markup_pct < 0 || p.markup_pct > 100 || ctRound(p.markup_pct) !== p.markup_pct)) {
    showToast('Укажите наценку от 0 до 100% с точностью до двух знаков после запятой');
    return false;
  }
  const price = ctField('price').value;
  const total = Number(price);
  const validTotal = Number.isFinite(total) && total >= 0 && ctRound(total) === total && Number.isSafeInteger(Math.round(total * 100));
  if(p.mode==='markup'&&(price===''||!validTotal)){
    showToast('Укажите ориентировочную смету расходов с точностью до копеек');
    return false;
  }
  const advance = Number(ctField('advance-pct').value);
  if (ctField('advance-pct').validity.badInput || !Number.isFinite(advance) || advance < 0 || advance > 100 || ctRound(advance) !== advance) {
    showToast('Укажите аванс от 0 до 100% с точностью до двух знаков после запятой');
    return false;
  }
  const start=ctField('start'),end=ctField('end');
  // Some WebKit builds render date inputs as text and always return NaN for valueAsNumber.
  for(const field of [start,end]){
    const iso=field.value;
    const ms=Date.parse(iso+'T00:00:00Z');
    if(field.validity.badInput || (iso && (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith('0000-') ||
        !Number.isFinite(ms) || new Date(ms).toISOString().slice(0,10)!==iso))){
      showToast('Проверьте дату. Формат для ручного ввода — ГГГГ-ММ-ДД.');
      field.focus();
      return false;
    }
  }
  if(start.value && end.value && end.value<start.value){
    showToast('Проверьте даты договора. Окончание не может быть раньше начала.');
    return false;
  }
  if(p.mode==='manual'&&price!==''&&!validTotal){
    showToast('Укажите неотрицательную договорную сумму с точностью до копеек');return false;
  }
  return true;
}

function resetContractPricing(area){
  contractTariff=null;
  ctField('tariff').value='manual';
  ctField('area').value=Number(area)>0?area:'';
  ctField('rate').value='';
  ctField('discount-mode').checked=false;
  ctField('discount-pct').value='';
  ctField('markup-pct').value='';
  renderContractTariffs();updateContractPricing();
}

function applyContractPricing(p){
  resetContractPricing();
  if(!p) return; // Legacy documents retain their original total and have no invented rate.
  ctField('area').value=p.area??'';
  if(p.mode==='rate'){
    contractTariff=p.tariff?{...p.tariff}:null;
    ctField('tariff').value='custom';renderContractTariffs();
    ctField('rate').value=p.base_rate??'';
    ctField('discount-mode').checked=p.discount_mode==='discount';
    ctField('discount-pct').value=p.discount_pct??'';
  }
  if (p.mode === 'markup' && typeof constructionMarkupAvailable === 'function' && constructionMarkupAvailable()) {
    ctField('tariff').value = 'markup';
    ctField('markup-pct').value = p.markup_pct ?? '';
  }
  updateContractPricing();
}

function contractPricingLines(p){
  if(!p) return [];
  const lines=[];
  if(Number(p.area)>0) lines.push('Площадь объекта: '+ctNumber(p.area)+' м².');
  if (p.mode === 'markup') return lines;
  if(p.mode==='manual'){
    lines.push('Стоимость работ установлена по соглашению сторон за весь объём работ, без расчёта по тарифу за квадратный метр.');
    return lines;
  }
  const r=contractPricingResult(p);
  if(!r) return lines;
  lines.push('Тариф «'+(p.tariff?.name||'Индивидуальный тариф')+'»: '+ctNumber(p.base_rate)+' ₽/м² без скидки.');
  if(p.discount_mode==='discount') lines.push('Скидка: '+ctNumber(r.discount)+'%. Тариф со скидкой: '+ctNumber(r.rate)+' ₽/м².');
  else lines.push('Скидка не применяется.');
  lines.push('Расчёт стоимости: '+ctNumber(p.area)+' м² × '+ctNumber(r.rate)+' ₽/м² = '+ctNumber(r.total)+' ₽.');
  return lines;
}

ctField('tariff').addEventListener('change',()=>{
  const value=ctField('tariff').value;
  if ((value === 'markup') !== (contractPricingMode === 'markup') && !confirmConstructionPaymentModeChange()) {
    ctField('tariff').value = contractPricingMode;
    return;
  }
  if(value.startsWith('catalog:')){
    const item=kpFlatCatalog()[Number(value.slice(8))];
    if(!item) return;
    contractTariff={id:item.id||null,name:item.name};
    ctField('rate').value=item.rate;
    renderContractTariffs();
  }else if(value!=='selected'){
    contractTariff=null;
    renderContractTariffs();
  }
  if (value === 'markup' && ctField('markup-pct').value === '') {
    ctField('markup-pct').value = constructionMarkupRateForProject(ctField('project').value) ?? '';
  }
  updateContractPricing();
});
ctField('rate').addEventListener('input',()=>{
  // An edited catalogue rate becomes an explicitly agreed individual rate.
  if(contractTariff){contractTariff=null;ctField('tariff').value='custom';renderContractTariffs();}
});
['area','rate','discount-pct'].forEach(id=>ctField(id).addEventListener('input',updateContractPricing));
ctField('discount-mode').addEventListener('change',updateContractPricing);
resetContractPricing();
