// ============================================================
// ДОГОВОРЫ
// ============================================================
const CONTRACT_TYPES = {
  ar: {
    label: 'Архитектурное проектирование',
    workName: 'Архитектурный проект',
    defaultScope: [
      'Планы фундамента, стен 1 и 2 этажа с маркировкой',
      'Генеральный план (схема расположения дома на участке)',
      'Фасады с 4 сторон',
      'Разрезы',
      'Схема кровли',
      'Ведомость окон и дверей',
      'Экспликация и площади помещений',
      'Расстановка мебели',
      '3D-визуализация экстерьера',
    ],
  },
  di: {
    label: 'Дизайн интерьера',
    workName: 'Дизайн-проект интерьера',
    defaultScope: [
      'Планировочное решение с расстановкой мебели',
      'Развёртки стен по каждому помещению',
      'Ведомость отделочных материалов (пол, стены, потолок)',
      'План освещения и расстановки электроточек',
      'Подбор мебели, сантехники и декора (по согласованному уровню)',
      '3D-визуализация ключевых помещений',
    ],
  },
  st: {
    label: 'Строительство / ремонт под ключ',
    workName: 'Строительно-монтажные и отделочные работы',
    defaultScope: [
      'Выполнение работ в соответствии с утверждённым проектом и сметой',
      'Закупка и доставка материалов (по отдельной смете / бюджету заказчика)',
      'Контроль качества выполняемых работ на всех этапах',
      'Фотоотчёты о ходе работ',
      'Передача объекта по акту приёма-передачи выполненных работ',
    ],
  },
};

let contractType = 'ar';

function fillContractDefaults(){
  const t = CONTRACT_TYPES[contractType];
  document.getElementById('ct-scope').value = t.defaultScope.map(s=>'— '+s).join('\n');
}

function openContractsView(){
  if(!canUseDocuments())return;
  const sel = document.getElementById('ct-project');
  sel.innerHTML = '<option value="">— не выбран —</option>' +
    state.projects.map(p=>`<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
  sel.value = '';

  document.getElementById('ct-date').value = financeToday();
  if(!document.getElementById('ct-scope').value.trim()) fillContractDefaults();

  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('view-contracts').classList.add('active');
  renderContractTariffs();
  syncContractProjectPicker();
  window.scrollTo(0,0);
}

document.querySelectorAll('#contract-type .yn-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    if (btn.dataset.value === contractType) return;
    if (Object.keys(contractTermEdits).length && !confirm('Сменить вид договора и загрузить его шаблон? Правки текста текущего вида будут сброшены.')) return;
    document.querySelectorAll('#contract-type .yn-btn').forEach(b=>b.classList.toggle('selected', b===btn));
    contractType = btn.dataset.value;
    fillContractDefaults();
    resetContractTerms();
    document.getElementById('view-contracts').dataset.dirty = '1';
  });
});

document.getElementById('ct-project').addEventListener('change', (e)=>{
  syncContractProjectPicker();
  if (contractEditingSaved) return;
  resetContractCustomer();
  const p = state.projects.find(x=>x.id===e.target.value);
  if(!p){ resetContractPricing(); return; }

  // Тип договора определяем по направлению проекта.
  const cat = findCategory(p.category_id);
  const catName = (cat?.name||'').toLowerCase();
  let suggestedType = 'ar';
  if(isConstructionCategory(p.category_id)) suggestedType = 'st';
  else if(catName.includes('дизайн') && !catName.includes('ландшафт')) suggestedType = 'di';
  else suggestedType = 'ar';
  contractType = suggestedType;
  document.querySelectorAll('#contract-type .yn-btn').forEach(b=>b.classList.toggle('selected',b.dataset.value===contractType));

  document.getElementById('ct-object').value = p.address || p.name || '';
  resetContractPricing(p.area);
  document.getElementById('ct-price').value = p.price ?? '';
  document.getElementById('ct-start').value = p.start_date || '';
  document.getElementById('ct-end').value = p.end_date || '';
  if(p.phone) document.getElementById('ct-phone').value = p.phone;
  if(p.client_name && !p.contract_client_name) document.getElementById('ct-client-name').value = p.client_name;
  if(!p.contract_scope) fillContractDefaults();
  // Restore saved contract data for this project
  if(p.contract_client_name) document.getElementById('ct-client-name').value = p.contract_client_name;
  if(p.contract_passport) document.getElementById('ct-passport').value = p.contract_passport;
  if(p.contract_birthdate) document.getElementById('ct-birthdate').value = p.contract_birthdate;
  if(p.contract_passport_issuer) document.getElementById('ct-passport-issuer').value = p.contract_passport_issuer;
  if(p.contract_passport_date) document.getElementById('ct-passport-date').value = p.contract_passport_date;
  if(p.contract_address) document.getElementById('ct-address').value = p.contract_address;
  if(p.contract_scope) document.getElementById('ct-scope').value = p.contract_scope;
  document.getElementById('ct-advance-pct').value = p.contract_advance_pct ?? 50;
  document.getElementById('ct-number').value = p.contract_number || '';
  resetContractTerms();
});

// Keep the legacy project defaults in sync with the saved snapshot.
async function saveContractFields(s,expectedProject){
  const projectId = s.project_id;
  if(!projectId) return;
  const fields = {
    contract_client_name: s.client_name,
    contract_passport: s.passport,
    contract_birthdate: s.birthdate || null,
    contract_passport_issuer: s.passport_issuer,
    contract_passport_date: s.passport_date || null,
    contract_address: s.address,
    contract_scope: s.scope,
    contract_advance_pct: s.advance_pct,
    contract_number: s.number,
  };
  if(s.customer_type==='legal'){
    for(const key of ['contract_client_name','contract_passport','contract_birthdate','contract_passport_issuer','contract_passport_date','contract_address']) delete fields[key];
  }
  const token=session?.token;
  const {data:project,error:readError}=await sb.from('workspace_projects').select('*').eq('id',projectId).is('deleted_at',null).maybeSingle();
  if(readError)throw readError;
  if(!project || !expectedProject || token!==session?.token)throw new Error('Проект недоступен');
  const same=(a,b)=>String(a??'')===String(b??'');
  const changed=Object.keys(fields).filter(key=>!same(project[key],fields[key]));
  if(changed.some(key=>!same(project[key],expectedProject[key]))){
    const conflict=new Error('Реквизиты проекта уже изменены. Обновите карточку.');
    conflict.code='CONTRACT_DEFAULTS_CHANGED';
    throw conflict;
  }
  let saved=project;
  if(changed.length){
    const patch=Object.fromEntries(changed.map(key=>[key,fields[key]]));
    patch.updated_at=new Date(Math.max(Date.now(),(Date.parse(project.updated_at)||0)+1)).toISOString();
    const query=sb.from('projects').update(patch).eq('id',projectId).is('deleted_at',null);
    const {data,error}=await (project.updated_at?query.eq('updated_at',project.updated_at):query.is('updated_at',null)).select(['id','updated_at',...changed].join(',')).maybeSingle();
    if(error)throw error;
    if(!data)throw new Error('Проект изменён или недоступен');
    saved={...project,...data};
  }
  if(token!==session?.token)return;
  const local=state.projects.find(p=>p.id===projectId);
  if(local && local.updated_at===expectedProject.updated_at)Object.assign(local,saved);
}
function scheduleContractSave(){
  // Намеренно отключено: договор сохраняется только по явной кнопке «Сохранить договор».
  // Так пользователь не получает частично сохранённый документ после случайного выхода.
}

function numToWordsRub(n){
  return ctNumber(n) + ' руб.';
}

function exportContractToPdf(){
  if (!validateContractPricing()) return;
  const customer = contractCustomerSnapshot();
  const s = {...contractFormDetails(), ...customer};
  if (!validateContractExport(s)) return;
  const t = CONTRACT_TYPES[s.contract_type];
  const c = state.companyInfo || {};
  const construction = isConstructionContract(s);
  const executor = construction ? 'Подрядчик' : 'Исполнитель';
  const sections = contractSections(s);
  const number = s.number || '____';
  const date = s.date;
  const clientName = customer.client_name || '_____________________';

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({unit:'mm', format:'a4'});
  registerPdfFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 18;
  const contentWidth = pageWidth - margin*2;
  const BLUE = [69,134,236];
  let y = 0;

  // ---- Continuation header (drawn at top of every page after the first) ----
  function drawContinuationHeader(){
    const logoSize = 9;
    doc.addImage(ARHITTEK_LOGO_B64, 'PNG', margin, 10, logoSize, logoSize * (87/100));
    const textX = margin + logoSize + 3;
    doc.setFont('Roboto','bold'); doc.setFontSize(12); doc.setTextColor(0);
    doc.text('ARHIT', textX, 16);
    const w = doc.getTextWidth('ARHIT');
    doc.setTextColor(BLUE[0],BLUE[1],BLUE[2]);
    doc.text('TEK', textX + w, 16);
    doc.setTextColor(120); doc.setFont('Roboto','normal'); doc.setFontSize(8);
    doc.text('Договор № ' + number + ' от ' + (fmtDate(date) || 'дата'), pageWidth - margin, 14, {align:'right'});
    doc.setDrawColor(BLUE[0],BLUE[1],BLUE[2]); doc.setLineWidth(0.6);
    doc.line(margin, 19, pageWidth - margin, 19);
    doc.setLineWidth(0.2); doc.setDrawColor(0); doc.setTextColor(0);
  }

  function newPage(){
    doc.addPage();
    drawContinuationHeader();
    y = 27;
  }

  function addLine(text, opts={}){
    const bold = opts.bold || false;
    const size = opts.size || 10;
    const gap = opts.gap || 5;
    const indent = opts.indent || 0;
    const align = opts.align || 'left';
    doc.setFont('Roboto', bold?'bold':'normal');
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(text, contentWidth - indent);
    lines.forEach(function(line){
      if(y > pageHeight - 22){ newPage(); }
      doc.text(line, margin + indent, y, {align: align});
      y += gap;
    });
  }
  function addSpacer(h){ y += (h || 3); }
  function checkPage(threshold){ if(y > (threshold || 270)){ newPage(); } }

  function sectionHeader(text){
    checkPage(265);
    doc.setFillColor(BLUE[0],BLUE[1],BLUE[2]);
    doc.rect(margin, y-4.5, contentWidth, 7.5, 'F');
    doc.setFont('Roboto','bold'); doc.setFontSize(11); doc.setTextColor(255);
    doc.text(text, margin+3, y);
    doc.setTextColor(0);
    y += 9;
  }

  // ============================================================
  // PAGE 1 — BRANDED HEADER
  // ============================================================
  const logoSize = 16;
  doc.addImage(ARHITTEK_LOGO_B64, 'PNG', margin, 14, logoSize, logoSize * (87/100));
  const textX = margin + logoSize + 4;
  doc.setFont('Roboto','bold'); doc.setFontSize(20); doc.setTextColor(0);
  doc.text('ARHIT', textX, 24);
  const arhitWidth = doc.getTextWidth('ARHIT');
  doc.setTextColor(BLUE[0],BLUE[1],BLUE[2]);
  doc.text('TEK', textX + arhitWidth, 24);
  doc.setTextColor(120); doc.setFont('Roboto','normal'); doc.setFontSize(9);
  doc.text('Архитектурное проектирование · Дизайн интерьера · Строительство', textX, 30);

  // Thick blue accent line under header
  doc.setFillColor(BLUE[0],BLUE[1],BLUE[2]);
  doc.rect(margin, 36, contentWidth, 1.2, 'F');

  // Title block — bordered box with contract number/date/type
  y = 46;
  doc.setDrawColor(220); doc.setFillColor(248,250,253);
  doc.roundedRect(margin, y, contentWidth, 22, 2, 2, 'FD');
  doc.setFont('Roboto','bold'); doc.setFontSize(15); doc.setTextColor(0);
  doc.text((construction ? 'ДОГОВОР ПОДРЯДА № ' : 'ДОГОВОР № ') + number, margin + contentWidth/2, y + 9, {align:'center'});
  doc.setFont('Roboto','normal'); doc.setFontSize(10); doc.setTextColor(90);
  doc.text((construction ? 'г. Грозный, ' : 'от ') + (fmtDate(date) || '____'), margin + contentWidth/2, y + 15, {align:'center'});
  doc.setFont('Roboto','bold'); doc.setFontSize(9); doc.setTextColor(BLUE[0],BLUE[1],BLUE[2]);
  doc.text(t.label.toUpperCase(), margin + contentWidth/2, y + 20, {align:'center'});
  doc.setTextColor(0);
  y += 30;

  const companyShort = contractContractorIntro(s,c);
  const intro = construction
    ? 'Подрядчик — ' + companyShort + '. Заказчик — ' + contractCustomerIntro(customer) + '. Стороны заключили настоящий договор о нижеследующем.'
    : companyShort + ', именуемое в дальнейшем «Исполнитель», в лице ' + (c.director || 'Генерального директора') + ', действующего на основании Устава, с одной стороны, и ' + contractCustomerIntro(customer) + ', именуемый(ая) в дальнейшем «Заказчик», с другой стороны, далее совместно именуемые «Стороны», заключили настоящий Договор о нижеследующем:';
  addLine(intro, {gap:5.5});
  addSpacer(3);

  // ============================================================
  // SECTIONS
  // ============================================================
  sections.forEach(({title, lines}, i) => {
    sectionHeader((i+1) + '. ' + title.toUpperCase());
    lines.forEach(line => {
      if (typeof line === 'string') {
        if (line.trim()) addLine(line, {gap:5.5});
        else addSpacer(3);
      } else {
        addLine(line.text, line);
      }
    });
    addSpacer(3);
  });

  // ============================================================
  // 9. REQUISITES — two-column card layout
  // ============================================================
  sectionHeader((sections.length+1) + '. АДРЕСА И РЕКВИЗИТЫ СТОРОН');

  const colGap = 6;
  const colWidth = (contentWidth - colGap) / 2;
  const customerLines = contractCustomerLines(customer);

  const executorLines = contractContractorLines(c,construction);

  // Measure heights first (without drawing) to size the boxes equally
  function measureLines(lines, width){
    let h = 8; // top padding + title
    doc.setFont('Roboto','normal'); doc.setFontSize(9);
    lines.forEach(line=>{
      const wrapped = doc.splitTextToSize(line, width - 6);
      h += wrapped.length * 4.6;
    });
    return h + 10;
  }
  const custH = measureLines(customerLines, colWidth);
  const execH = measureLines(executorLines, colWidth);
  const boxH = Math.max(custH, execH, 26);

  if(y + boxH > 285){ newPage(); }
  const finalBoxTopY = y;

  function drawPartyBox(title, lines, x){
    doc.setDrawColor(225); doc.setFillColor(250,251,253);
    doc.roundedRect(x, finalBoxTopY, colWidth, boxH, 2, 2, 'FD');
    let ly = finalBoxTopY + 7;
    doc.setFont('Roboto','bold'); doc.setFontSize(10); doc.setTextColor(BLUE[0],BLUE[1],BLUE[2]);
    doc.text(title, x + 4, ly);
    doc.setTextColor(0);
    ly += 6;
    doc.setFont('Roboto','normal'); doc.setFontSize(9);
    lines.forEach((line, i)=>{
      const wrapped = doc.splitTextToSize(line, colWidth - 6);
      wrapped.forEach((wl, wi)=>{
        if(i===0 && wi===0) doc.setFont('Roboto','bold'); else doc.setFont('Roboto','normal');
        doc.text(wl, x + 4, ly);
        ly += 4.6;
      });
    });
  }

  if(boxH>230){
    addLine('ЗАКАЗЧИК',{bold:true});customerLines.forEach(line=>addLine(line));
    addSpacer(4);addLine(executor.toUpperCase(),{bold:true});executorLines.forEach(line=>addLine(line));
    addSpacer(14);
  }else{
    drawPartyBox('ЗАКАЗЧИК', customerLines, margin);
    drawPartyBox(executor.toUpperCase(), executorLines, margin + colWidth + colGap);
    y = finalBoxTopY + boxH + 14;
  }
  // Keep the labels with the signature lines on the same page.
  doc.setFont('Roboto','normal'); doc.setFontSize(9);
  const signatureName=customer.customer_type==='legal'?(customer.legal_entity.representative||'____________'):clientName;
  const signatureLines=doc.splitTextToSize('Заказчик / '+signatureName,colWidth);
  const executorSignature=doc.splitTextToSize(executor + ' / ' + (c.director || '____________'),colWidth);
  if(y+5+Math.max(signatureLines.length,executorSignature.length)*4>pageHeight-22){
    newPage();
    addSpacer(13);
    doc.setFont('Roboto','normal'); doc.setFontSize(9);
  }
  doc.setDrawColor(0);
  doc.line(margin, y, margin + 70, y);
  doc.line(margin + colWidth + colGap, y, margin + colWidth + colGap + 70, y);
  doc.text(signatureLines, margin, y+5);
  doc.text(executorSignature, margin + colWidth + colGap, y+5);

  // ============================================================
  // FOOTER on every page
  // ============================================================
  const totalPages = doc.internal.getNumberOfPages();
  for(let i=1; i<=totalPages; i++){
    doc.setPage(i);
    doc.setDrawColor(230); doc.setLineWidth(0.2);
    doc.line(margin, pageHeight - 18, pageWidth - margin, pageHeight - 18);
    doc.setFont('Roboto','normal'); doc.setFontSize(7.5); doc.setTextColor(140);
    doc.text('ARHITTEK — архитектурное проектирование, дизайн интерьера, ремонт под ключ', margin, pageHeight - 14);
    pdfCompanyAddress(doc, margin, pageHeight - 6, 35);
    doc.text('Стр. ' + i + ' из ' + totalPages, pageWidth - margin, pageHeight - 6, {align:'right'});
    doc.setTextColor(0);
  }

  const fileName = 'Dogovor-' + t.label.replace(/[^a-zA-Zа-яА-Я0-9]/g,'_') + '-' + (clientName||'klient').replace(/[^a-zA-Zа-яА-Я0-9]/g,'_').slice(0,30) + '-' + date + '.pdf';
  deliverDocumentPdf(doc,fileName);
}


document.getElementById('openContractsBtn').addEventListener('click', openContractsView);
document.getElementById('contractsBack').addEventListener('click', function(){
  document.querySelectorAll('.view').forEach(function(v){ v.classList.remove('active'); });
  document.querySelectorAll('.nav-btn').forEach(function(b){ b.classList.remove('active'); });
  document.getElementById('view-more').classList.add('active');
  document.querySelector('.nav-btn[data-view="view-more"]').classList.add('active');
  window.scrollTo(0,0);
});
document.getElementById('ct-export-pdf').addEventListener('click', exportContractToPdf);


