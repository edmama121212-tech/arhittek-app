// ============================================================
// КОМПАНИЯ (реквизиты)
// ============================================================
function openCompanyView(){
  if(!isOwner())return;
  const c = state.companyInfo || {};
  document.getElementById('co-full-name').value = c.full_name || '';
  document.getElementById('co-short-name').value = c.short_name || '';
  document.getElementById('co-director').value = c.director || '';
  document.getElementById('co-inn').value = c.inn || '';
  document.getElementById('co-kpp').value = c.kpp || '';
  document.getElementById('co-ogrn').value = c.ogrn || '';
  document.getElementById('co-tax-system').value = c.tax_system || '';
  document.getElementById('co-legal-addr').value = c.legal_address || '';
  document.getElementById('co-office-addr').value = companyOfficeAddress();
  document.getElementById('co-phone').value = c.phone || '';
  document.getElementById('co-email').value = c.email || '';
  document.getElementById('co-bank-name').value = c.bank_name || '';
  document.getElementById('co-bank-account').value = c.bank_account || '';
  document.getElementById('co-bik').value = c.bik || '';
  document.getElementById('co-corr-account').value = c.corr_account || '';
  document.getElementById('co-card-number').value = c.card_number || '';
  document.getElementById('co-card-holder').value = c.card_holder || '';
  document.getElementById('co-card-bank').value = c.card_bank || '';

  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('view-company').classList.add('active');
  window.scrollTo(0,0);
}

// Настройка «Ставка за м²» для каталога готовых проектов — видна только
// редакторам каталога (canEditCards), как и сама вкладка «Каталог».
function renderCatalogPriceSettings(){
  const section=document.getElementById('catalogPriceSection');
  const card=document.getElementById('catalogPriceCard');
  if(!section||!card)return;
  if(!canEditCards()){section.style.display='none';card.style.display='none';return;}
  section.style.display='';card.style.display='';
  const pricing=state.catalogPricing||CatalogFloors.getRates();
  const fields=[
    ['catalogRateSmall','rate_under_100'],
    ['catalogRateMedium','rate_100_to_400'],
    ['catalogRateLarge','rate_over_400']
  ];
  for(const [id,key] of fields){
    const field=document.getElementById(id);
    if(field&&Number.isInteger(Number(pricing[key])))field.value=String(pricing[key]);
  }
  const minimum=document.getElementById('catalogMinimumPrice');
  if(minimum)minimum.value=String(pricing.minimum_project_price??0);
}
async function saveCatalogPriceSettings(){
  if(!canEditCards()){showToast('Недостаточно прав для изменения ставок');return;}
  const fields=[
    ['catalogRateSmall','rate_under_100'],
    ['catalogRateMedium','rate_100_to_400'],
    ['catalogRateLarge','rate_over_400']
  ];
  const proposed={};
  for(const [id,key] of fields){
    const raw=document.getElementById(id)?.value.trim()||'';
    const n=Number(raw);
    if(!/^\d+$/.test(raw)||!Number.isInteger(n)||n<1||n>100000){
      showToast('Введите целые ставки от 1 до 100 000 ₽/м²');
      document.getElementById(id)?.focus();
      return;
    }
    proposed[key]=n;
  }
  const minimum=document.getElementById('catalogMinimumPrice');
  const rawMinimum=minimum?.value.trim()||'';
  const minimumPrice=Number(rawMinimum);
  if(!/^\d+$/.test(rawMinimum)||!Number.isInteger(minimumPrice)||minimumPrice>100000000){
    showToast('Введите минимальную цену целым числом от 0 до 100 000 000 ₽');
    minimum?.focus();
    return;
  }
  proposed.minimum_project_price=minimumPrice;
  const button=document.getElementById('catalogRateSave');
  const status=document.getElementById('catalogPriceSaveStatus');
  const actor=session?.token;
  if(button)button.disabled=true;
  if(status)status.textContent='Сохраняем и пересчитываем цены…';
  try{
    const {data,error}=await sb.rpc('save_catalog_pricing_settings',{
      p_under_100:proposed.rate_under_100,
      p_100_to_400:proposed.rate_100_to_400,
      p_over_400:proposed.rate_over_400,
      p_minimum_project_price:proposed.minimum_project_price
    });
    if(error)throw error;
    if(actor!==session?.token||!canEditCards())return;
    if(!data||typeof data.updated_cards!=='number')throw new Error('Сервер не подтвердил сохранение');
    state.catalogPricing={...state.catalogPricing,...proposed};
    CatalogFloors.setRates(proposed);
    const count=data.updated_cards;
    if(status)status.textContent='Сохранено. Автоматически пересчитано карточек: '+count+'.';
    await loadCards();
    showToast('Настройки цен сохранены');
  }catch(error){
    if(actor!==session?.token)return;
    if(status)status.textContent='Не удалось сохранить. Изменения не применены.';
    showToast('Не удалось сохранить ставки. Проверьте соединение.');
  }finally{
    if(button&&actor===session?.token)button.disabled=false;
  }
}

async function saveCompanyInfo(){
  if(!session?.isAdmin){showToast("Требуются права администратора");return;}
  const payload = {
    full_name: document.getElementById('co-full-name').value.trim(),
    short_name: document.getElementById('co-short-name').value.trim(),
    director: document.getElementById('co-director').value.trim(),
    inn: document.getElementById('co-inn').value.trim(),
    kpp: document.getElementById('co-kpp').value.trim(),
    ogrn: document.getElementById('co-ogrn').value.trim(),
    tax_system: document.getElementById('co-tax-system').value.trim(),
    legal_address: document.getElementById('co-legal-addr').value.trim(),
    office_address: document.getElementById('co-office-addr').value.trim(),
    phone: document.getElementById('co-phone').value.trim(),
    email: document.getElementById('co-email').value.trim(),
    bank_name: document.getElementById('co-bank-name').value.trim(),
    bank_account: document.getElementById('co-bank-account').value.trim(),
    bik: document.getElementById('co-bik').value.trim(),
    corr_account: document.getElementById('co-corr-account').value.trim(),
    card_number: document.getElementById('co-card-number').value.trim(),
    card_holder: document.getElementById('co-card-holder').value.trim(),
    card_bank: document.getElementById('co-card-bank').value.trim(),
    updated_at: new Date().toISOString(),
  };

  showToast('Сохранение…');
  try{
    if(state.companyInfo && state.companyInfo.id){
      const {error} = await sb.from('company_info').update(payload).eq('id', state.companyInfo.id);
      if(error) throw error;
    }else{
      const {error} = await sb.from('company_info').insert(payload);
      if(error) throw error;
    }
    showToast('Реквизиты сохранены');
    await loadAll();
  }catch(e){
    console.error(e);
    showToast('Ошибка сохранения');
  }
}

function getCompanyExportSections(scope){
    const general = {
      'Полное наименование': document.getElementById('co-full-name').value,
      'Краткое наименование': document.getElementById('co-short-name').value,
      'Генеральный директор': document.getElementById('co-director').value,
      'ИНН': document.getElementById('co-inn').value,
      'КПП': document.getElementById('co-kpp').value,
      'ОГРН': document.getElementById('co-ogrn').value,
      'Система налогообложения': document.getElementById('co-tax-system').value,
      'Юридический адрес': document.getElementById('co-legal-addr').value,
      'Фактический адрес': document.getElementById('co-office-addr').value,
      'Телефон': document.getElementById('co-phone').value,
      'Email': document.getElementById('co-email').value,
  };
    const account = {
      'Банк': document.getElementById('co-bank-name').value,
      'Номер счёта (р/с)': document.getElementById('co-bank-account').value,
      'БИК банка': document.getElementById('co-bik').value,
      'Корр. счёт': document.getElementById('co-corr-account').value,
  };
    const card = {
      'Номер карты': document.getElementById('co-card-number').value,
      'Получатель (ФИО)': document.getElementById('co-card-holder').value,
      'Банк карты': document.getElementById('co-card-bank').value,
  };
    const sections = [];
    if(scope==='all'||scope==='general') sections.push({title:'Общие данные', data: general});
    if(scope==='all'||scope==='account') sections.push({title:'Оплата на расчётный счёт', data: account});
    if(scope==='all'||scope==='card') sections.push({title:'Оплата на банковскую карту', data: card});
    return sections;
  }

  function exportCompanyInfo(){
    const scope = document.getElementById('co-export-scope').value;
    const format = document.getElementById('co-export-format').value;
    const sections = getCompanyExportSections(scope);
    const companyName = (document.getElementById('co-short-name').value || document.getElementById('co-full-name').value || 'Company').trim();
    const safeName = companyName.replace(/[^a-zA-Zа-яА-Я0-9]/g,'_').slice(0,40) || 'Company';
    const fileBase = 'Rekvizity-' + safeName + '-' + financeToday();

    if(format==='pdf'){
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({unit:'mm', format:'a4'});
      registerPdfFonts(doc);
      const margin = 15; let y = 20;
      const pageWidth = doc.internal.pageSize.getWidth();
      doc.setFont('Roboto','bold'); doc.setFontSize(16); doc.setTextColor(0);
      doc.text('Реквизиты компании', margin, y); y += 10;
      sections.forEach(sec=>{
        if(y>270){ doc.addPage(); y=20; }
        doc.setFont('Roboto','bold'); doc.setFontSize(11); doc.setTextColor(0);
        doc.text(sec.title, margin, y); y += 6;
        doc.setFont('Roboto','normal'); doc.setFontSize(10); doc.setTextColor(60);
        Object.entries(sec.data).forEach(([label,val])=>{
          if(!val) return;
          if(y>280){ doc.addPage(); y=20; }
          const lines = doc.splitTextToSize(label+': '+val, pageWidth - margin*2);
          lines.forEach(line=>{ doc.text(line, margin, y); y+=5.5; });
  });
        y += 4;
  });
      deliverDocumentPdf(doc,fileBase + '.pdf');
  } else if(format==='excel'){
      const wsData = [];
      sections.forEach(sec=>{
        wsData.push([sec.title]);
        Object.entries(sec.data).forEach(([label,val])=>{ wsData.push([label, val || '']); });
        wsData.push([]);
  });
      const ws = XLSX.utils.aoa_to_sheet(wsData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Реквизиты');
      XLSX.writeFile(wb, fileBase + '.xlsx');
      showToast('Excel скачивается...');
  } else {
      let html = '<html><head><meta charset=\'utf-8\'><title>Реквизиты</title></head><body>';
      html += '<h2>Реквизиты компании</h2>';
      sections.forEach(sec=>{
        html += '<h3>'+escapeHtml(sec.title)+'</h3><table border=\'0\' cellpadding=\'4\'>';
        Object.entries(sec.data).forEach(([label,val])=>{
          if(!val) return;
          html += '<tr><td><b>'+escapeHtml(label)+'</b></td><td>'+escapeHtml(val)+'</td></tr>';
  });
        html += '</table>';
  });
      html += '</body></html>';
      const blob = new Blob(['\ufeff', html], {type:'application/msword'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fileBase + '.doc';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(()=>URL.revokeObjectURL(url), 1000);
      showToast('Word скачивается...');
  }
  }
// KP payment method (account / card) — selected in-session
let kpPaymentMethod = 'account';

function kpFileName(data, ext){
  const parts = ['КП', data.clientName || 'Клиент'];
  if(data.object) parts.push(data.object);
  const safe = parts.map(p=>p.replace(/[^a-zA-Zа-яА-Я0-9 ]/g,'').trim().replace(/\s+/g,'_')).filter(Boolean);
  return safe.join('-') + '.' + ext;
}

const KP_VALIDITY_TEXT = '7 дней с даты КП';

function getKpData(){
  const flat = kpFlatCatalog();
  const totals = updateKpTotals();
  const c = state.companyInfo || {};
  return {
    clientName: document.getElementById('kp-client-name').value.trim() || 'Клиент',
    clientPhone: document.getElementById('kp-client-phone').value.trim(),
    date: document.getElementById('kp-date').value || financeToday(),
    object: document.getElementById('kp-object').value.trim(),
    deadline: document.getElementById('kp-deadline').value.trim(),
    comment: document.getElementById('kp-comment').value.trim(),
    startDate: document.getElementById('kp-start').value.trim(),
    showCompany: document.getElementById('kp-show-company')?.checked !== false,
    showAccount: document.getElementById('kp-show-account')?.checked === true,
    showCard: document.getElementById('kp-show-card')?.checked === true,
    company: c.short_name || c.full_name || '',
    inn: c.inn || '',
    kpp: c.kpp || '',
    ogrn: c.ogrn || '',
    officeAddr: companyOfficeAddress(),
    bankAcc: c.bank_account || '',
    bankName: c.bank_name || '',
    bik: c.bik || '',
    corrAccount: c.corr_account || '',
    companyPhone: c.phone || '',
    cardNumber: c.card_number || '',
    cardHolder: c.card_holder || '',
    cardBank: c.card_bank || '',
    services: kpServices.map(s=>{
      const item = kpServiceItem(s);
      const rate = (s.customRate !== null && s.customRate !== undefined) ? s.customRate : item.rate;
      return {
        name: item.name,
        unit: item.unit,
        preliminaryArea: item.unit === 'м²' && s.preliminaryArea === true,
        rate: rate,
        listRate: item.rate,
        desc: item.desc || '',
        qty: Number(s.qty)||0,
        sum: kpLineTotal(s),
      };
    }),
    discountType: document.getElementById('kp-discount-type').value,
    discountValue: parseFloat(document.getElementById('kp-discount-value').value) || 0,
    ...totals,
  };
}

const ROBOTO_REGULAR_B64 = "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BLkAowTFAIkEZgBqBGYAagRmAGoEZgBqBGYAagRmAGoGwQA6BD8AYQQ7AGMEOwBjBDsAYwQ7AGMCA/+5AgMAmQID/8wCA/+mBLIASASMAI8EjABhBIwAYQSMAGEEjABhBIwAYQSSAEcEjABhBIwAiwSMAIsEjACLBIwAiwQGABoEogCZBAYAGgIDAJkD0wCrA2wAhgK4AIUD0wCHAvoAZAAA/CwEdAC0BbcAtAWIAFcEBwAuBaAAWwStALQErQC0BgEAKQR0ALQFagCHBP0AZgJDAL4CQ//LBGoAQgiZADIIpAC0BoYAQgUlALQFtQC0BREAVQW3ALQFLgAUBQwAowUdALQEdAC0Bg4AMAStALQHTQAcBWkAfQW1ALQFtQC0BSUAtAWrADEHBwC0BbUAtAV0AHEFtwC0BSAAtAURAHYEsAAiBQcAVQY3AFUFDwBCBigAtQWBAJMHjAC0B8oAtAYMABYG9gC0BQoAowVpALoHIQC+BSEAYwRmAGoEbQBhBIwAkANRAI8E3wAuBDsAYwYgABUEEABdBIwAjwSMAI8EPgCZBG0AGgX4AJkEjACPBIwAYQSMAI8EjACPBD8AYQQYAEcEBgAaBc0AYgQGAC4EwgCPBGsAfwZtAI8GxACPBPQAHQZRAK0EWQCZBE4AaAaHAJkEiwBOBDsAYwQ7AGMEjP/nA1EAjwRPAGsELwBtAgQAnwID/6YCEv++BvYAQQb1AI8EjAATBD4AmQSMAI8EBgAaBIwAjwcFAJ0GGAB8BQr/zQRZ/9sHLQC/BfoAlwTTACsESQANBw0A0QYNALoG3wCVBewAlQkWAL4H4wCZBCUASgPaAEkFiABXBaAAWwV0AHEEjQBhBQ8AFgQHAC4FDwAWBAf//gl6AHEIkgBhBXQAcQSMAGEG/gCdBhgAewcGAJ0GGQB8BTgAdgRLAGIFAgBwBI0A1AS5APsDEwEAA08BLAgcAEAH2ABNBbUAtASMAI8FCv/NBFn/2wUdALQEiwCPBGQAowOTAI8EdP/8A1H/8wTmALQECACPB00AHAYgABUEvwB9BBAAXQUlALQEPgCZBQ8AowRoAJkFOf/1BC7/zwaQAEMFjgBBBbUAtASMAI8HxAC0BbAAjwgzALQG+gCPBe4AcQTXAGwFEQB2BD8AYQSwACIEGABHBOIAFAQHAC4E4gAUBAcALgUPAEIEBgAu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ACUAJgAnACgAKgArAC0ALgAvADAAMQAyADMANAA2ADgAOQA6ADsAPAA9AEMARABHAEgATQBRAFIAVABYAFkAWgBbAF0AgQCCAIMAhACFAIYAiACJAIoAiwCMAI0AjgCPAJAAkQCSAJMAlACVAJYAlwCeAKEAogCjAKQApQCmAKkAqgCrAKwAswC0ALUAtgC3AL4AvwDAAM0AzgDPANAA0wDUANYA1wDYANkA2wDcAN0A3gDfAOAA4QDiAOMA5ADlAOcA6ADpAOoA6wDtAO4A7wDwAPIA8wD1APYA9wD5APoA+wD8AP0A/gD/AQABAQECAQMBBAEHAQsBDQEPARABEQESARMBFgEXARkBGgEbAR0BHgEgASEBJgEnASsBLwEwATMBQAFBAUIBQwFEAU4BWwFcAV0BXgFiAWMBZgFoAWoBbAFuAXYBeAF6AXsBfAF+AX8BjAGNAY4BlQGZAZsBnAGdAZ4BnwGiAaMBpQGnAagBqQGyAbMBtwG5AboBuwG8Ab0BvgG/AcIBwwHHAcgByQHRAdIB0wHUAdUB1wHZAdoB3AHgAeEB6AHrAAEAWQALAAgAOAAUADkAJQA7ABYAngAWAUEAFAFDABQBegAWAXwAFgBUAA7+7wAQ/u8AHP7vACP/xQA2ABQAQ//eAEX/6wBG/+sAR//rAEn/6wBR/+sAU//rAFT/5gBX/+oAWP/oAFv/6ACB/8UAgv/FAIP/xQCE/8UAhf/FAIb/xQCh/94Aov/eAKP/3gCk/94Apf/eAKb/3gCo/+sAqf/rAKr/6wCr/+sArP/rALP/6wC0/+sAtf/rALb/6wC3/+sAuv/qALv/6gC8/+oAvf/qAL7/6ADA/+gAzwAUANgAFADd/8UA7wAUAP3/3gEC/+sBC//rAQ7/6wEQ/+gBEf/rAR3/6wEe/+sBIf/rASv/6AEz/8UBQP/rAUL/6AFE/+gBRv/rAUr/6wFO/+sBbAAUAXX/6wF3/+sBeAAUAXv/6AGAABQBnP/FAZ3/3gGe/8UBn//eAaP/6wGl/+sBp//rAbP/6wG1/+sBt//rAbv/6AG9/+gBv//oAAcAWf/MAdL/tQHU/9YB1f+3Adb/7gHX/7sB2v/yAA8ANv/fADj/5AA5/+wAO//dAJ7/3QDP/98A2P/fAO//3wFB/+QBQ//kAWz/3wF4/98Bev/dAXz/3QGA/98ADgA2/84AOP/tADv/0ACe/9AAz//OANj/zgDv/84BQf/tAUP/7QFs/84BeP/OAXr/0AF8/9ABgP/OAAUACwAPAD8ADABU/+sAXwAOAdr/5wACAFn/5QHa/+wABwAs/+4AN//uAJr/7gCb/+4AnP/uAJ3/7gDV/+4AHgAEABAACQAQAAsAFAA/ABIARf/oAEb/6ABH/+gASf/oAFP/6ABfABMAqP/oAKn/6ACq/+gAq//oAKz/6AEC/+gBDv/oARH/6AEd/+gBHv/oASH/6AFG/+gBSv/oAU7/6AF1/+gBd//oAaP/6AGl/+gBp//oAbX/6AAZAEX/7ABG/+wAR//sAEn/7ABT/+wAqP/sAKn/7ACq/+wAq//sAKz/7AEC/+wBDv/sARH/7AEd/+wBHv/sASH/7AFG/+wBSv/sAU7/7AF1/+wBd//sAaP/7AGl/+wBp//sAbX/7AADAEgADwBWABEAWQARAAMADv+EABD/hAAc/4QABwAs/+wAN//sAJr/7ACb/+wAnP/sAJ3/7ADV/+wAOwAE/8oACf/KADb/0gA4/9QAOv/0ADv/0wBY/+YAWv/vAFv/5gCe/9MAvv/mAMD/5gDP/9IA2P/SANv/7QDj//QA7//SAPD/7QDy//QA9P/hAPn/1AED/+8BD//JARD/5gES/+8BK//mAS7/5QFB/9QBQv/mAUP/1AFE/+YBTP/jAWL/9AFj/+8BbP/SAW3/xAF4/9IBev/TAXv/5gF8/9MBfv/0AX//7wGA/9IBgv/hAYT/4QGN//QBjv/vAZf/4QGo//QBqf/vAbr/7QG7/+YBvP/tAb3/5gG+/+0Bv//mAcD/4QHI//QByf/vABkANv++AFj/7wBb/+8Avv/vAMD/7wDP/74A2P++AO//vgD5/8kBD//fARD/7wEr/+8BLv/tAUL/7wFE/+8BTP/rAWz/vgFt/98BeP++AXv/7wGA/74BiP/pAbv/7wG9/+8Bv//vACsANv/mADj/5wA6//IAO//nAFr/8QCe/+cAz//mANj/5gDb/+4A4//yAO//5gDw/+4A8v/yAPT/6AD5/+YBA//xAQ//0AES//EBQf/nAUP/5wFi//IBY//xAWz/5gFt/84BeP/mAXr/5wF8/+cBfv/yAX//8QGA/+YBgv/oAYT/6AGN//IBjv/xAZf/6AGo//IBqf/xAbr/7gG8/+4Bvv/uAcD/6AHI//IByf/xAAEBNwALAEgAIwAQACX/6AAp/+gAMf/oADP/6AA2/+AAOP/gADv/3wCBABAAggAQAIMAEACEABAAhQAQAIYAEACI/+gAk//oAJT/6ACV/+gAlv/oAJf/6ACZ/+gAnv/fAM//4ADR/+gA1gAQANj/4ADdABAA4QAUAOgAEADr/+gA7v/oAO//4AD0/+EA+f/gAQEAEwEIABABFP/gASYAEAEt/+gBMwAQAT//6AFB/+ABQ//gAUX/6AFH/+gBSf/oAUv/6AFN/+gBbP/gAXT/6AF2/+gBeP/gAXr/3wF8/98BgP/gAYL/4QGD/+ABhP/hAYX/4AGJ/+EBkQAQAZIAEAGX/+EBmP/gAZwAEAGeABABpP/pAbL/6AG0/+gBtv/oAcD/4QHB/+AAIAAZ//IANv/xADj/9AA6//QAO//wAJ7/8ADP//EA1v/1ANj/8QDb//MA4//0AOj/9QDv//EA8P/zAPL/9AD5//EBQf/0AUP/9AFi//QBbP/xAXj/8QF6//ABfP/wAX7/9AGA//EBjf/0AZH/9QGo//QBuv/zAbz/8wG+//MByP/0AAQAVgAOAIf+2wDh/xUBAf9VADwAIwAPADb/5gA4/+YAOgAOADv/5gCBAA8AggAPAIMADwCEAA8AhQAPAIYADwCe/+YAz//mANYADgDY/+YA2wALAN0ADwDhABMA4wAOAOgADgDv/+YA8AALAPIADgD0/+UA+f/mAPr/9AEBABIBCAAPAQ//5wEU/+gBJgAPATMADwFB/+YBQ//mAWIADgFs/+YBbf/nAXj/5gF6/+YBfP/mAX4ADgGA/+YBgv/lAYP/6AGE/+UBhf/oAY0ADgGRAA4BkgAPAZf/5QGY/+gBnAAPAZ4ADwGoAA4BugALAbwACwG+AAsBwP/lAcH/6AHIAA4AHwA2/+MAOv/lADv/5ACe/+QAz//jANb/5QDY/+MA2//pAOH/4gDj/+UA6P/lAO//4wDw/+kA8v/lAQj/6gEm/+oBYv/lAWz/4wF4/+MBev/kAXz/5AF+/+UBgP/jAY3/5QGR/+UBkv/qAaj/5QG6/+kBvP/pAb7/6QHI/+UAHAA2/+IAOv/kAM//4gDW/+QA2P/iANv/6QDh/+EA4//kAOj/5ADv/+IA8P/pAPL/5AEB/+QBCP/rASb/6wFi/+QBbP/iAXj/4gF+/+QBgP/iAY3/5AGR/+QBkv/rAaj/5AG6/+kBvP/pAb7/6QHI/+QACwA2/+sAO//zAJ7/8wDP/+sA2P/rAO//6wFs/+sBeP/rAXr/8wF8//MBgP/rAC4AT//vAFD/7wBS/+8AWv/wALL/7wEA/+8BAf/uAQP/8AEF/+8BBv/vAQf/7wEJ/+8BCv/vAQz/7wEN/+8BD//uARL/8AET/+8BFf/vARb/7wEZ/+8BG//vASD/7wEn/+8BKf/vASr/7wEu//QBTP/xAVf/7wFj//ABZ//vAW3/7wFv/+8Bcf/vAX//8AGO//ABlP/vAZb/7wGa/+8Bqf/wAa//7wGx/+8Bw//vAcX/7wHH/+8Byf/wABEABP/yAAn/8gBY//UAW//1AL7/9QDA//UBD//0ARD/9QEr//UBLv/1AUL/9QFE//UBbf/1AXv/9QG7//UBvf/1Ab//9QAIAQEAFAEP/+0BFP/tAW3/7QGD/+0Bhf/tAZj/7QHB/+0AAgAE//UACf/1ACUARf/wAEb/8ABH//AASf/wAFH/yABT//AAqP/wAKn/8ACq//AAq//wAKz/8ACz/8gAtP/IALX/yAC2/8gAt//IAQL/8AEL/8gBDv/wARH/8AEd//ABHv/wASH/8AFA/8gBRv/wAUj/6wFK//ABTv/wAXX/8AF3//ABo//wAaX/8AGn//ABs//IAbX/8AG3/8gB2v/rAEcABAANAAkADQBD//AARf/uAEb/7gBH/+4ASAANAEn/7gBR/+oAU//uAFgACwBbAAsAof/wAKL/8ACj//AApP/wAKX/8ACm//AAqP/uAKn/7gCq/+4Aq//uAKz/7gCz/+oAtP/qALX/6gC2/+oAt//qAL4ACwDAAAsA/f/wAQH/yAEC/+4BCP/XAQv/6gEO/+4BEAALARH/7gEd/+4BHv/uASH/7gEm/9cBKwALAUD/6gFCAAsBRAALAUb/7gFI/+wBSv/uAUwADAFO/+4Bdf/uAXf/7gF7AAsBkv/XAZ3/8AGf//ABo//uAaX/7gGn/+4Bs//qAbX/7gG3/+oBuwALAb0ACwG/AAsB0gANAdUADQHXAA4B2P/1Adr/7AAMAQEAFAEIABABD//wART/8AEcAAwBJgAQAW3/8AGD//ABhf/wAZIAEAGY//ABwf/wACQARf/uAEb/7gBH/+4ASf/uAFP/7gCo/+4Aqf/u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AfUB9gHrAeoB6QHoAecB5gHlAeQB4wHiAeEB4AHfAd0B3AH3AdoB2QHYAdcB1gHVAdQB0wHSAdEB6wHqAekB6AHnAeYB5QHkAeMB4gHhAeAB3wHdAdwB9wHaAdkB2AHXAdYB1QHUAdMB0gHRAf0B/gH/AgACAQICAgMCBAIFAgYCBwIIAgkCCgILAfwCDAINAg4CDwIQAhECEgITAhQCFQIWAhcB/QH+Af8CAAIBAgICAwIEAgUCBgIHAggCCQIKAgsB/AIMAg0CDgIPAhACEQISAhMCFAIVAhYCGAACAAoAEgAbAAAAIwA8AAoAQwBcACQAgQCGAD4AiACXAEQAmgCeAFQAoACmAFkAqAC3AGAAugC+AHAAwADAAHUAAQAAAAEACAACAN4AbAHrAeoB6QHoAecB5gHlAeQB4wHiAeEB4AHfAd0B3AH3AdoB2QHYAdcB1gHVAdQB0wHSAdEB6wHqAekB6AHnAeYB5QHkAeMB4gHhAeAB3wHdAdwB9wHaAdkB2AHXAdYB1QHUAdMB0gHRAf0B/gH/AgACAQICAgMCBAIFAgYCBwIIAgkCCgILAfwCDAINAg4CDwIQAhECEgITAhQCFQIWAhcB/QH+Af8CAAIBAgICAwIEAgUCBgIHAggCCQIKAgsB/AIMAg0CDgIPAhACEQISAhMCFAIVAhYCGAACAAkAIwA8AAAAQwBcABoAgQCGADQAiACXADoAmgCeAEoAoACmAE8AqAC3AFYAugC+AGYAwADAAGsABAAAAAEACAABABIAAQAIAAEABAHQAAIASwABAAEASAABAAAAAQAIAAIAGgAKAdsB7gHvAfAB8QHyAfMB9AH1AfYAAgABABIAGwAA";
const ROBOTO_BOLD_B64 = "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AtwAGwSEAEMEhABpAiMAfwIf/54ESQBwAiMAfwbsAHAEhABrBIQAQwSEAHAEhABDAs0AcAQgAEACywAJBIQAaQQWABAF4wAdBBYAEwQWAAUEFgBLAqQAMAIHAK0CpAAiBS8AaQH+AAACRACOBJ0ASATAAFwFiQBQBOUAFgIFAH8FBwBeBEIAnAZGAFYDjQBwBAEAYgRpAH4DIQBxBkYAVgQEAJQDHAB+BE0AWgNcAGwDWABfAtcAbATwAIsENgA9AmsAnwIlAGECPQBOA6kAdgQBAGYF1QCnBhEApwa1AG8EDQBLBR8ADAUfAAwFHwAMBR8ADAUfAAwFHwAMB4UAAwUdAF0EmACIBJgAiASYAIgEmACIAln/xgJZAJgCWf/AAln/rwVcAB8FqgCIBXcAXAV3AFwFdwBcBXcAXAV3AFwEQABABYIAXAV/AHgFfwB4BX8AeAV/AHgFDAAFBN8AhAUOAIcETAA3BEwANwRMADcETAA3BEwANwRMADcGwQAuBCQAPgQ8AE0EPABNBDwATQQ8AE0CMv+yAjIAhAIy/6wCMv+bBMIAMASEAGsEhABDBIQAQwSEAEMEhABDBIQAQwSQAD8EhABDBIQAaQSEAGkEhABpBIQAaQQWAAUEigB5BBYABQIyAIUD+ACJA44AcAKqAIED2gB3A2wAjQAA+/UEdQCIBaoAiAXLADgEFgAQBfYARASYAIgEmACIBfwAHgR1AIgFCgBuBRMAWgJZAJoCWf+vBJEAPwh5ACoIewCIBjMAJQUrAIgFnAB+BQ0AJAWdAHsFHwAMBQMAdwUiAIgEdQCIBf0AGwSYAIgH8AASBUEAXQWcAH4FnAB+BSsAiAWnACoG+wCIBaoAiAV3AFwFqgCIBTYAiAUdAF0EkQAcBQ0AJAaLAEkFFwAfBiEAlgWPAIsHqQCFCC4AhQYrABoG+QCVBQMAhAUIAFsHjwCaBM3/7wRMADcEjwBUBIQAfwNXAGsFDwAhBDwATQbaABkEHQBMBIQAawSEAGsEfACBBH0ADwYVAIEEhABrBIQAQwSEAGsEhABwBCQAPgQuADAEFgAFBdkARAQWABME3wBrBHsAZwabAGsHPwBrBUIAIganAJUEdwCBBCgARAZ+AIUEhAAzBDwATQQ8AE0EhP/xA1cAawQoAEgEIABAAiMAfwIy/5sCH/+eBusAGQboAGsEhAAdBHwAgQSEAGsEFgAFBIQAaweKAHsGlABjBQP/5gR3/+YHJACBBgoAdAVCABIEegAHB38ArQZmAKYG+ABxBd0AbglPAJoIDgCFBBwABQQJABwFywA4BfYARAWCAGEEhABBBSMADQQWABAFIwANBBb/0QmNAFwImgBDBYIAXASEAEMHiAB7BnkAbAeLAHsGlABjBP0AXARHAFYE+wBrA5AAXAO4AGYB3AB9AesAawgUADwH0ABJBZwAfgSEAGsFA//mBHf/5gUIAIgEggBwBHIAdwOyAGsEdf/0A1f/0gR9AIgEPQBrB/AAEgbaABkE7ABdBB0ATAUrAIgEfACBBUcAhASgAIEFP//CBF3/zQacACUFugA6BaoAiASEAGsH4wCIBaYAawhdAIgG7QBrBmUAYQUsAFQFHQBdBCQAPgSRABwELgAwBQwABQQWABAFDAAFBBYAEAUXAB8EFgATBzEAKwWMAC4FjwCLBHsAZwVyAIsEfABnBZkATgR8AF8GkP/uBMn/vAYR/+4Eyf+8AlkAmgfwABIG2gAZBTAAhASSAIEFpwAqBH0ADwWqAIgEhABrBaoAiASEAGsFjwCLBHsAZwb7AIgGFQCBAlkAmgUfAAwETAA3BR8ADARMADcHhQADBsEALgSYAIgEPABNBeIAVgQ5AF8F4gBWBDkAXwfwABIG2gAZBUEAXQQdAEwEogBZBKIAWQWcAH4EhABrBZwAfgSEAGsFdwBcBIQAQwWCAGEEhABBBYIAYQSEAEEFCABbBCgARAUNACQEFgAFBQ0AJAQWAAUFDQAkBBYABQWPAIsEewBnBHUAiANXAGsG+QCVBqcAlQTPAEsDYABMBRcAHwQWABMFFwAfBBYAEwJ/AGwCawBQA5EAHQjDAH8E4QAUBFwARARGAAcEjgAfBh0AKASmAA8E/ABxBDQAMARvAEkEogCBBNUAXwS/AG4EyQBbBSYAgQPTAJwGFQCBA7wAgQSPAIEEHwAiAicAgQUqAIEE4wBfBDUAgQRGAIEEtACBBJYAXwSiAIEE1wAPAdsAWgIb/54DLwAtBJcAUwSiAEsEnwA9BJ8AcwSfAG4D8AAPBL4AWwSfAFYEogCBA4AAQANeAF8DTQBsAjgATgS0/98E1wAPBNcADwTXAA8E1wAPBNcADwTXAA8ElgBfBEYAgQRGAIEERgCBBEYAgQIn/60CJwB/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AL7/5ADA/+QAzwAUANgAFADd/10A7wAUAP3/vAEC/8wBC//KAQ7/zAEQ/+QBEf/MAR3/zAEe/8wBIf/MASv/5AEz/10BQP/KAUL/5AFE/+QBRv/MAUr/zAFO/8wBbAAUAXX/zAF3/8wBeAAUAXv/5AGAABQBnP9dAZ3/vAGe/10Bn/+8AaP/zAGl/8wBp//MAbP/ygG1/8wBt//KAbv/5AG9/+QBv//kAev/hwALAFn/mAHS/6oB1P/QAdX/qwHW/+sB1/+xAdr/8AHc//AB5f/vAen/8QHrABYAEAA2/9kAOP/fADn/6QA7/7kAnv+5AM//2QDY/9kA7//ZAUH/3wFD/98BbP/ZAXj/2QF6/7kBfP+5AYD/2QHrABAADgA2/+EAOP/qADv/xwCe/8cAz//hANj/4QDv/+EBQf/qAUP/6gFs/+EBeP/hAXr/xwF8/8cBgP/hAAkACwARAD8ADgBU/+gAXwAQAdr/4wHc/+MB5f/jAen/5gHr/5wABgBZ/+EB2v/pAdz/6QHl/+gB6f/qAesADwAHACz/6wA3/+sAmv/rAJv/6wCc/+sAnf/rANX/6wAFAAQAIgAJACIACwA1AD8AQgBfACUAGQBF/+kARv/pAEf/6QBJ/+kAU//pAKj/6QCp/+kAqv/pAKv/6QCs/+kBAv/pAQ7/6QER/+kBHf/pAR7/6QEh/+kBRv/pAUr/6QFO/+kBdf/pAXf/6QGj/+kBpf/pAaf/6QG1/+kAAwBIABgAVgAbAFkAGwADAA7/uAAQ/7gAHP+4AAcALP/pADf/6QCa/+kAm//pAJz/6QCd/+kA1f/pADsABP/BAAn/wQA2/8oAOP/MADr/8gA7/8sAWP/iAFr/7ABb/+IAnv/LAL7/4gDA/+IAz//KANj/ygDb/+oA4//yAO//ygDw/+oA8v/yAPT/3AD5/8wBA//sAQ//wAEQ/+IBEv/sASv/4gEu/+EBQf/MAUL/4gFD/8wBRP/iAUz/3gFi//IBY//sAWz/ygFt/7kBeP/KAXr/ywF7/+IBfP/LAX7/8gF//+wBgP/KAYL/3AGE/9wBjf/yAY7/7AGX/9wBqP/yAan/7AG6/+oBu//iAbz/6gG9/+IBvv/qAb//4gHA/9wByP/yAcn/7AABAev/6AA6ADb/sgBP/9wAUP/cAFL/3ABY/+wAW//sALL/3AC+/+wAwP/sAM//sgDY/7IA7/+yAPn/wAEA/9wBBf/cAQb/3AEH/9wBCf/cAQr/3AEM/9wBDf/cAQ//2QEQ/+wBE//cARX/3AEW/9wBGf/cARv/3AEg/9wBJ//cASn/3AEq/9wBK//sAS7/6gFC/+wBRP/sAUz/6AFX/9wBZ//cAWz/sgFt/9kBb//cAXH/3AF4/7IBe//sAYD/sgGI/+YBlP/cAZb/3AGa/9wBr//cAbH/3AG7/+wBvf/sAb//7AHD/9wBxf/cAcf/3AArADb/4gA4/+MAOv/wADv/4wBa/+8Anv/jAM//4gDY/+IA2//rAOP/8ADv/+IA8P/rAPL/8AD0/+QA+f/iAQP/7wEP/8cBEv/vAUH/4wFD/+MBYv/wAWP/7wFs/+IBbf/FAXj/4gF6/+MBfP/jAX7/8AF//+8BgP/iAYL/5AGE/+QBjf/wAY7/7wGX/+QBqP/wAan/7wG6/+sBvP/rAb7/6wHA/+QByP/wAcn/7wBIACMAEwAl/+QAKf/kADH/5AAz/+QANv/aADj/2gA7/9kAgQATAIIAEwCDABMAhAATAIUAEwCGABMAiP/kAJP/5ACU/+QAlf/kAJb/5ACX/+QAmf/kAJ7/2QDP/9oA0f/kANYAEwDY/9oA3QATAOEAFwDoABMA6//kAO7/5ADv/9oA9P/cAPn/2gEBABYBCAATART/2gEmABMBLf/kATMAEwE//+QBQf/aAUP/2gFF/+QBR//kAUn/5AFL/+QBTf/kAWz/2gF0/+QBdv/kAXj/2gF6/9kBfP/ZAYD/2gGC/9wBg//aAYT/3AGF/9oBif/cAZEAEwGSABMBl//cAZj/2gGcABMBngATAaT/5gGy/+QBtP/kAbb/5AHA/9wBwf/aACAAGf/wADb/7wA4//IAOv/yADv/7QCe/+0Az//vANb/9ADY/+8A2//xAOP/8gDo//QA7//vAPD/8QDy//IA+f/vAUH/8gFD//IBYv/yAWz/7wF4/+8Bev/tAXz/7QF+//IBgP/vAY3/8gGR//QBqP/yAbr/8QG8//EBvv/xAcj/8gAFAFYAEACH/1sA4f9FAQH/SQHr/18APAAjABEANv/iADj/4gA6ABAAO//iAIEAEQCCABEAgwARAIQAEQCFABEAhgARAJ7/4gDP/+IA1gAQANj/4gDbAAwA3QARAOEAFgDjABAA6AAQAO//4gDwAAwA8gAQAPT/4QD5/+IA+v/yAQEAFQEIABEBD//jART/5AEmABEBMwARAUH/4gFD/+IBYgAQAWz/4gFt/+MBeP/iAXr/4gF8/+IBfgAQAYD/4gGC/+EBg//kAYT/4QGF/+QBjQAQAZEAEAGSABEBl//hAZj/5AGcABEBngARAagAEAG6AAwBvAAMAb4ADAHA/+EBwf/kAcgAEAAfADb/3gA6/+EAO//fAJ7/3wDP/94A1v/hANj/3gDb/+YA4f/dAOP/4QDo/+EA7//eAPD/5gDy/+EBCP/nASb/5wFi/+EBbP/eAXj/3gF6/98BfP/fAX7/4QGA/94Bjf/hAZH/4QGS/+cBqP/hAbr/5gG8/+YBvv/mAcj/4QAcADb/3QA6/98Az//dANb/3wDY/90A2//mAOH/3ADj/98A6P/fAO//3QDw/+YA8v/fAQH/3wEI/+gBJv/oAWL/3wFs/90BeP/dAX7/3wGA/90Bjf/fAZH/3wGS/+gBqP/fAbr/5gG8/+YBvv/mAcj/3wALADb/6AA7//EAnv/xAM//6ADY/+gA7//oAWz/6AF4/+gBev/xAXz/8QGA/+gALgBP/+wAUP/sAFL/7ABa/+0Asv/sAQD/7AEB/+sBA//tAQX/7AEG/+wBB//sAQn/7AEK/+wBDP/sAQ3/7AEP/+sBEv/tARP/7AEV/+wBFv/sARn/7AEb/+wBIP/sASf/7AEp/+wBKv/sAS7/8gFM/+8BV//sAWP/7QFn/+wBbf/sAW//7AFx/+wBf//tAY7/7QGU/+wBlv/sAZr/7AGp/+0Br//sAbH/7AHD/+wBxf/sAcf/7AHJ/+0AEQAE//AACf/wAFj/9ABb//QAvv/0AMD/9AEP//IBEP/0ASv/9AEu//QBQv/0AUT/9AFt//QBe//0Abv/9AG9//QBv//0AAgBAQAXAQ//6gEU/+oBbf/qAYP/6gGF/+oBmP/qAcH/6gACAAT/7AAJ/+wAKABF/+0ARv/tAEf/7QBJ/+0AUf/fAFP/7QCo/+0Aqf/tAKr/7QCr/+0ArP/tALP/3wC0/98Atf/fALb/3wC3/98BAv/tAQv/3wEO/+0BEf/tAR3/7QEe/+0BIf/tAUD/3wFG/+0BSP/oAUr/7QFO/+0Bdf/tAXf/7QGj/+0Bpf/tAaf/7QGz/98Btf/tAbf/3wHa/+gB3P/oAeX/5gHp/+gAQgAEAA8ACQAPAEP/7QBF/+sARv/rAEf/6wBIAA8ASf/rAFH/5wBT/+sAWAAMAFsADACh/+0Aov/tAKP/7QCk/+0Apf/tAKb/7QCo/+sAqf/rAKr/6wCr/+sArP/rALP/5wC0/+cAtf/nALb/5wC3/+cAvgAMAMAADAD9/+0BAf++AQL/6wEI/9ABC//nAQ7/6wEQAAwBEf/rAR3/6wEe/+sBIf/rASb/0AErAAwBQP/nAUIADAFEAAwBRv/rAUj/6QFK/+sBTAAOAU7/6wF1/+sBd//rAXsADAGS/9ABnf/tAZ//7QGj/+sBpf/rAaf/6wGz/+cBtf/rAbf/5wG7AAwBvQAMAb8ADAAMAQEAFwEIABMBD//tART/7QEcAA4BJgATAW3/7QGD/+0Bhf/tAZIAEwGY/+0Bwf/tACQARf/rAEb/6wBH/+sASf/rAFP/6wCo/+sAqf/rAKr/6wCr/+sArP/rAQEAFQEC/+sBCAAQAQ7/6wEP/94BEf/rART/3gEd/+sBHv/rASH/6wEmABABRv/rAUr/6wFO/+sBbf+LAXX/6wF3/+sBg//eAYX/3gGSABABmP/eAaP/6wGl/+sBp//rAbX/6wHB/94AGABY//IAWv/tAFv/8gC+//IAwP/yAQH/7AED/+0BCP/xARD/8gES/+0BJv/xASv/8gFC//IBRP/yAWP/7QF7//IBf//tAY7/7QGS//EBqf/tAbv/8gG9//IBv//yAcn/7QACAAT/zwAJ/88ABQD5/7gBD//GAW3/xQGE/+MBiP/ZAAUBD/+uAS7/0wFM/9UBbf+OAYX/6gAJAAsAFwA/ABQAVP/dAF8AFgHa/9MB3P/TAeX/0wHp/9MB6/9qAAIABP/lAAn/5QANAFn/tgD+/9ABD/+tAS7/pAFI/8oBTP++AW3/YQGF/4YBpP/QAdr/4wHc/+MB5f/iAen/5AACAAv/4gGJ/+oAKABU/7MAWf/JAGz/UQB8/1MAh/89AKf/nQC5/5AA4f+gAPkAEQD+/98A//+OAQH/WgEE/2gBD/+kARj/ZQEa/2gBHP9hASz/ZQEu/2cBSP94AUz/1AFb/2oBXf+FAWn/ZQFt/6UBc/+OAYX/ZAGH/2QBiP+IAYn/UQGk/+IB0//qAdT/7wHX/+8B2P+wAdr/rQHc/60B5f+tAen/rQHr/2QAFQAI/8cACwAXAAz/qAA/ABUASP/YAFT/wgBW/98AXwAWAGz/iQB8/8QAh/94AKf/pwC5/6UB0//sAdT/8QHX//EB2v+rAdz/qwHl/6sB6f+uAev/bwASACH/swBW/+wAWf/ZAOEAFgEP/6QBbf+NAYT/VAGF/4IBiP+nAYn/1wGk//AB0v94AdT/1wHV/8QB1v/vAdf/vQHc//QB5f/0AAQBD//tAS7/7wFM//EBbf/RAAQAWf/nAdL/7QHU/+oB1f/tAAEBD//0AAQAh//DAOH/wwHT//QB6//qAAQBD//nAS7/7QFM/+8Bbf/ZAAMBAf/GAQ//6AFt/+kAEADh/58A+QAVAP//2gEB/54BBP/PARj/2QEc/8oBLP/aAUj/xQFb/9cBXf/dAWn/2gFz/9oBhf/mAYf/2AGJ/9QAAwBIAA8BAf+vAUj/7wAfAFT/agBZ/48AbP7CAHz+xwCH/qAAp/9DALn/LgDh/0oA+QAIAP7/tAD//ysBAf7SAQT+6gEP/1ABGP7lARr+6gEc/t0BLP7lAS7+6QFI/v4BTP+hAVv+7gFd/xsBaf7lAW3/UgFz/ysBhf7iAYf+4gGI/yABif7CAaT/uQACAQH/wAFI/+sADADhABwA/v/mAQ//wQFt/5QBhf+tAYj/zwGJ/7sBpP/jAdr/5gHc/+MB5f/jAen/5gABAUj/7wAFAdr/7QHc/+0B5f/tAen/7QHrAA4ACQHSABMB1AAPAdUAEwHXABEB2v/oAdz/6AHl/+gB6f/qAev/tAAEAdr/6AHc/+gB5f/oAen/6gACAdcAEAHr/9YABQHa/+0B3P/tAeX/7QHp//AB6/+9AAEB6//sAAkB0gAPAdUADwHXABAB2P/0Adr/6QHc/+oB5f/pAen/6wHr/7MABAHS/+sB1P/0AdX/7wHX//AABAHS/+EB1P/vAdX/6AHX/+YABQHS/+cB0//pAdX/7wHX/+sB6//xAAoB0v+mAdT/zgHV/6oB1v/pAdf/rwHa/+0B3P/sAeX/6wHp/+0B6wAUAAQB2v/oAdz/6AHl/+YB6f/oAAEB6//KAAIB1P/0AdX/6wAJAdL/pAHU/9EB1f+uAdb/6QHX/6UB2v/wAdz/8AHl//AB6f/wAAEB6//OAAIHFgAEAAAIXguAAB8AHQAA/9X/Uv+v/6T/6f+p/6kAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP7jAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/h/+T/fv/DAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/3gAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/+gAAAAAAAAAAAAA/+H/5//OAAD/qP/n/+b/zQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/8wAA/+oAAAAUAAAAAAAAAAAAAAAAAAD/7P/iAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/5wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/iAAD/4QAAAAAAAAAAAAAAAAAAAAAAAP/m/9H/WP/G/5IAAAAAAAAAAAAAAAAAAAAAAAD+1gAWAAAAAAAAAAAAAP8r/yn+9QAAAAAAAAAAAAD/8P90AAD/xQAA/+T/iwAAAAAAAAAAAAAAAAAAAAD/WP/0//EAAP/xAAAAAAAAAAAAAP6C/7P/2f9mAAAAEQAAAAAAAAAAAAD/oQAAAAAAAAAAAAAAAAAA/5z/nv+X/63/o/+mABMAEwATAAD/NQAAAAD/wv+z/5//OP/f/2QAAAAR/2b/7f+l/7kAAAAAAAAAAP9z/8r/zAAA/8oAAAAAAAAAAAAA/ykAAAAAAAD/3//0/7f/4gAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/t//Z/9wAAP/cAAAAEAAAAAAAAP9XAAAAAAAA/+oAAP+bAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/iAAD/4AAAAAAAEAAAAAAAAAAAAAAAFP/o/83/Rv/b/7MAAAAAABQAAAAAAAAAAAAAAAAAAP9h/6D/f/+z/3D/hwAUABUAFQAA/wkAAAAAAAD/tf/p/33/3gAA/8MAFAAA/+3/3v/W/2EAAAAAAAAADwAA/+gAAP/oAAAAAAAAAAAAAAAAAAAAAAAA/+r/4QAA/+IAAAAAAAAAAAAAAAAAAAAAAAAAAP/OAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/+8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/zwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/0AAAAAAAAAAAAAP/wAAD/7//vAAAAAAAA/9YAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/aAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//EAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/yAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/8MAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/7wAAAAAAAAAAAAD/7QAA/+D/7QAAAAAAAAATAAAAAAAAAAAAAAAAAAAAAAAAAAD/bgAAAAAAAAAAABwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/+//8QAA/+8AAAAAAAAAAAAA/3QAAAAAAAAAAAAAAAAAAAAAAAAAAP/IAAAAAAAAAAAAAAAAAAAAAAAA/+kAAP/kAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/tAAD/7QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP9C/0b/Ov9g/07/UwAMAAwADAAA/pMAAAAA/4L/av9I/pj/tP7iAAAACP7n/8z/Uv90AAAAAAAA/7QAAAAAAAAAAAAAAAD/jf++/57/6AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/8AAAAAA/+MAAAAA/5X/oP+x/8X/sf/KABUAAAAVAAD/KwAAAAD/wQAAAAD/YP/m/+YAAAAA/68AAAAAAAAAAAAAAAAAAAAAAAD/6QAA/+kAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/RAAAAAAAAAAAAAAAA/2EAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/uQAAAAD/6gAAAAAAAAAA//QAAAAAAAAAAQCiAAQACQAOABAAHAAkACUAJgAnACwALQAuADEAMgA2ADcAOAA5ADoAOwA8AEMARABFAEcASgBPAFAAUQBSAFQAWABaAFsAXACIAIkAigCLAIwAkQCTAJQAlQCWAJcAmgCbAJwAnQCeAKEAogCjAKQApQCmAKgAqQCqAKsArACyALMAtAC1ALYAtwC+AL8AwADNAM4A0ADVANYA1wDZANsA3wDgAOIA4wDnAOsA7QDuAO8A8ADyAPcA+QD9AQABAgEDAQsBDQEOARABEQESARcBGQEaAR0BHgEgASYBJwErAS8BMAFAAUEBQgFDAUQBWwFcAV0BXgFiAWMBZgFoAWoBbAF2AXcBeAF6AXsBfAF+AX8BhwGNAY4BnQGfAaIBowGlAacBqAGpAbIBswG3AbkBugG7AbwBvQG+Ab8BwgHDAccByAHJAAIAhQAOAA4AAQAQABAAAQAcABwAAQAkACQAAgAlACUAAwAmACYABAAnACcABQAsACwABgAtAC0ABwAuAC4ACAAxADEABAAyADIACQA2ADYACgA3ADcABgA4ADgACwA5ADkADAA6ADoADQA7ADsADgA8ADwADwBDAEMAEABEAEQAEQBFAEUAEgBHAEcAEwBKAEoAFABPAFAAFABRAFEAFQBSAFIAEQBUAFQAFgBYAFgAFwBaAFoAGABbAFsAFwBcAFwAGQCIAIgAAwCJAIwABQCRAJEABACTAJcABACaAJ0ABgCeAJ4ADgChAKYAEACoAKgAEgCpAKwAEwCyALIAFACzALcAFQC+AL4AFwC/AL8AEQDAAMAAFwDNAM4ABQDQANAAGgDVANUABgDWANcAGwDZANkABwDbANsAHADfAN8AAgDgAOAAGgDiAOIABQDjAOMADQDnAOcABwDrAOsABADtAO0ACQDuAO4AAwDvAO8ACgDwAPAAHADyAPIADQD3APcAGwD5APkAGwD9AP0AEAEAAQAAHQECAQIAEwEDAQMAGAELAQsAFQENAQ0AEQEOAQ4AEgEQARAAFwERAREAEQESARIAGAEXARcAHgEZARkAHgEaARoAEQEdAR4AEwEgASAAHQEmAScAHgErASsAFwEvAS8AGwEwATAAHgFAAUAAFQFBAUEACwFCAUIAFwFDAUMACwFEAUQAFwFbAVsAEQFcAVwAGgFdAV0AHQFeAV4AGgFiAWIADQFjAWMAGAFmAWYABwFoAWgABwFqAWoABwFsAWwABwF2AXYAAwF3AXcAEgF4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";

const ARHITTEK_LOGO_B64 = "data:image/png;base64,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";

function companyOfficeAddress(){
  return String(state.companyInfo?.office_address ?? 'г. Грозный, ул. Умара Димаева, 14').trim();
}
function companyDocumentAddress(){
  return String(state.companyInfo?.legal_address || '').trim();
}
function pdfCompanyAddress(doc, margin, y, reservedWidth=0, address=companyDocumentAddress()){
  if(!address)return;
  const width=doc.internal.pageSize.getWidth()-margin*2-reservedWidth;
  const lines=doc.splitTextToSize(address,width);
  const maxY=doc.internal.pageSize.getHeight()-5;
  if(reservedWidth){y=Math.min(y,maxY-(lines.length-1)*3.5);}
  else if(y+(lines.length-1)*3.5>maxY){doc.addPage();y=20;}
  doc.text(lines,margin,y);
}
function pdfRangeText(value){
  if(Array.isArray(value))return value.map(pdfRangeText);
  return typeof value==='string'?value.replace(/(\d)\s*[–—−]\s*(?=\d)/g,'$1-'):value;
}
function registerPdfFonts(doc){
  doc.addFileToVFS('Roboto-Regular.ttf', ROBOTO_REGULAR_B64);
  doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
  doc.addFileToVFS('Roboto-Bold.ttf', ROBOTO_BOLD_B64);
  doc.addFont('Roboto-Bold.ttf', 'Roboto', 'bold');
  doc.setFont('Roboto', 'normal');
  if(!doc._arhittekRanges){
    doc._arhittekRanges=true;
    const originalText=doc.text,originalSplit=doc.splitTextToSize;
    doc.text=function(text,...args){return originalText.call(this,pdfRangeText(text),...args);};
    doc.splitTextToSize=function(text,...args){return originalSplit.call(this,pdfRangeText(text),...args);};
  }
}

function pdfMoney(n){
  return kpNumber(n) + ' руб.';
}

function exportKpToPdf(){
  if(!validateKpForm())return;
  const data = getKpData();
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({unit:'mm', format:'a4'});
  registerPdfFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 15;

  // Logo badge
  const logoSize = 14;
  doc.addImage(ARHITTEK_LOGO_B64, 'PNG', margin, 10, logoSize, logoSize * (87/100));

  const textX = margin + logoSize + 4;
  doc.setFont('Roboto','bold');
  doc.setFontSize(18);
  doc.setTextColor(0);
  doc.text('ARHIT', textX, 19);
  const arhitWidth = doc.getTextWidth('ARHIT');
  doc.setTextColor(69,134,236);
  doc.text('TEK', textX + arhitWidth, 19);
  doc.setTextColor(0);
  doc.setFontSize(11);
  doc.setFont('Roboto','normal');
  doc.text('Коммерческое предложение', textX, 26);
  doc.setFontSize(9);
  doc.setTextColor(120);
  doc.text(`Дата: ${fmtDate(data.date)}`, pageWidth - margin, 20, {align:'right'});
  doc.setTextColor(0);

  let y = 38;
  doc.setFontSize(10);
  const infoRows = [
    ['Клиент:', data.clientName || 'Клиент'],
    data.clientPhone && ['Телефон:', data.clientPhone],
    data.object && ['Объект:', data.object],
    data.deadline && ['Срок:', data.deadline],
    data.startDate && ['Начало работ:', data.startDate],
    ['Срок действия:', KP_VALIDITY_TEXT],
  ].filter(Boolean);

  infoRows.forEach(([lbl, val])=>{
    doc.setFont('Roboto','bold'); doc.text(lbl, margin, y);
    doc.setFont('Roboto','normal'); doc.text(val, margin + 32, y);
    y += 6;
  });

  y += 4;

  const rows = data.services.map((s,i)=>[
    String(i+1),
    s.name,
    `${s.qty} ${s.unit}${s.preliminaryArea?' (предв.)':''}`,
    pdfMoney(s.listRate) + '/' + s.unit,
    pdfMoney(s.rate) + '/' + s.unit,
    `${pdfMoney(s.sum)}${s.preliminaryArea?' (предв.)':''}`,
  ]);
  const preliminary = data.services.some(s=>s.preliminaryArea);

  doc.autoTable({
    startY: y,
    head: [['№', 'Услуга', 'Объём', 'По тарифу', 'Для клиента', 'Сумма']],
    body: rows,
    theme: 'grid',
    headStyles: {fillColor: [69,134,236], textColor: [255,255,255], fontStyle:'bold', font:'Roboto'},
    styles: {fontSize: 9, cellPadding: 3, font:'Roboto'},
    columnStyles: {0:{cellWidth:10}, 2:{cellWidth:21}, 3:{cellWidth:30}, 4:{cellWidth:30}, 5:{cellWidth:29}},
    margin: {left: margin, right: margin},
  });

  let finalY = doc.lastAutoTable.finalY + 5;

  if(data.comment){
    doc.setFont('Roboto','normal');doc.setFontSize(10);
    const lines=doc.splitTextToSize('Комментарий: '+data.comment,pageWidth-margin*2);
    for(const line of lines){
      if(finalY>270){doc.addPage();finalY=20;}
      doc.text(line,margin,finalY);finalY+=5;
    }
    finalY+=4;
  }

  if(preliminary){
    doc.setFont('Roboto','normal');doc.setFontSize(9);doc.setTextColor(70);
    const note = 'Предварительная площадь: отмеченные позиции могут увеличиться или уменьшиться в ходе проектирования. Итоговая стоимость рассчитывается по уточнённой площади по согласованному тарифу за м² и изменяется пропорционально — как в большую, так и в меньшую сторону.';
    const lines = doc.splitTextToSize(note,pageWidth-margin*2);
    if(finalY+lines.length*4.5+6>270){doc.addPage();finalY=20;}
    doc.text(lines,margin,finalY);finalY+=lines.length*4.5+6;doc.setTextColor(0);
  }

  // Состав услуг (описания тарифов)
  const withDesc = data.services.filter(s=>s.desc);
  if(withDesc.length){
    doc.setFont('Roboto','bold');
    doc.setFontSize(9);
    doc.text('Что входит в услуги:', margin, finalY);
    finalY += 5;
    doc.setFont('Roboto','normal');
    doc.setFontSize(8);
    doc.setTextColor(90);
    withDesc.forEach(s=>{
      const lines = doc.splitTextToSize(`${s.name}: ${s.desc}`, pageWidth - margin*2);
      lines.forEach(line=>{
        if(finalY > 270){ doc.addPage(); finalY = 20; }
        doc.text(line, margin, finalY);
        finalY += 4.2;
      });
      finalY += 1.5;
    });
    doc.setTextColor(0);
    finalY += 3;
  }

  if(finalY > 238){ doc.addPage(); finalY = 20; }

  const labelX = pageWidth - margin - 45;
  const valueX = pageWidth - margin;

  doc.setFontSize(10);
  doc.setFont('Roboto','normal');
  doc.text('Стоимость до скидок:', labelX, finalY, {align:'right'});
  doc.text(pdfMoney(data.beforeDiscounts), valueX, finalY, {align:'right'});
  finalY += 6;
  if(data.tariffSaving>0){
    doc.setFont('Roboto','bold');
    doc.text('Скидка на тарифы:',labelX,finalY,{align:'right'});
    doc.text('- '+pdfMoney(data.tariffSaving),valueX,finalY,{align:'right'});
    doc.setFont('Roboto','normal');finalY+=6;
  }

  if(data.discountAmount > 0){
    doc.text('Дополнительная скидка:', labelX, finalY, {align:'right'});
    doc.text(`- ${pdfMoney(data.discountAmount)}`, valueX, finalY, {align:'right'});
    finalY += 6;
  }

  doc.setFont('Roboto','bold');
  doc.setFontSize(12);
  doc.text(preliminary?'Предварительный итог:':'Итого к оплате:', labelX, finalY, {align:'right'});
  doc.text(pdfMoney(data.total), valueX, finalY, {align:'right'});
  finalY += 8;

  doc.setFont('Roboto','normal');
  doc.setFontSize(10);
  doc.text(data.advancePercent===100?'Оплата (100%):':'Аванс (50%):', labelX, finalY, {align:'right'});
  doc.text(pdfMoney(data.advance), valueX, finalY, {align:'right'});
  finalY += 6;
  doc.text('Остаток:', labelX, finalY, {align:'right'});
  doc.text(pdfMoney(data.remainder), valueX, finalY, {align:'right'});

  finalY += 14;

  // Requisites block
  const showAnyReq = data.showCompany || data.showAccount || data.showCard;
  if(showAnyReq){
    if(finalY > 250){ doc.addPage(); finalY = 20; }
    doc.setDrawColor(180); doc.line(margin, finalY, pageWidth-margin, finalY); finalY += 6;
    doc.setFont('Roboto','bold'); doc.setFontSize(9); doc.setTextColor(0);
    const reqTitle = ['Реквизиты исполнителя'];
    const methods = [];
    if(data.showAccount) methods.push('расчётный счёт');
    if(data.showCard) methods.push('банковская карта');
    if(methods.length) reqTitle.push(`(оплата: ${methods.join(', ')})`);
    doc.text(reqTitle.join(' '), margin, finalY); finalY += 5;
    doc.setFont('Roboto','normal'); doc.setFontSize(8); doc.setTextColor(50);

    let reqRows = [];

    if(data.showCompany){
      if(data.company) reqRows.push(`Компания: ${data.company}`);
      if(data.inn) reqRows.push(`ИНН: ${data.inn}${data.kpp?' | КПП: '+data.kpp:''}${data.ogrn?' | ОГРН: '+data.ogrn:''}`);
      if(data.officeAddr) reqRows.push(`Фактический адрес: ${data.officeAddr}`);
      if(data.companyPhone) reqRows.push(`Тел.: ${data.companyPhone}`);
    }

    if(data.showAccount){
      if(!data.bankAcc) reqRows.push('⚠ Реквизиты счёта не заполнены — заполните в разделе «Компания»');
      if(data.bankAcc) reqRows.push(`Р/с: ${data.bankAcc}`);
      if(data.bankName) reqRows.push(`Банк: ${data.bankName}`);
      if(data.bik) reqRows.push(`БИК: ${data.bik}${data.corrAccount?' | К/с: '+data.corrAccount:''}`);
    }

    if(data.showCard){
      if(!data.cardNumber && !data.cardHolder) reqRows.push('⚠ Реквизиты карты не заполнены — заполните в разделе «Компания»');
      if(data.cardNumber) reqRows.push(`Карта для оплаты: ${data.cardNumber}`);
      if(data.cardHolder) reqRows.push(`Получатель: ${data.cardHolder}`);
      if(data.cardBank) reqRows.push(`Банк карты: ${data.cardBank}`);
    }

    reqRows.forEach(r=>{ for(const line of doc.splitTextToSize(r,pageWidth-2*margin)){
      if(finalY>268){doc.addPage();finalY=20;}
      doc.text(line,margin,finalY);finalY+=4.5;
    } });
    finalY += 4;
    doc.setTextColor(140);
  }else{
    doc.setFont('Roboto','normal'); doc.setFontSize(8); doc.setTextColor(140);
  }

  if(finalY > 272){doc.addPage();finalY=20;}
  doc.text('ARHITTEK — архитектурное проектирование, дизайн интерьера, ремонт под ключ', margin, finalY);
  pdfCompanyAddress(doc, margin, finalY+5, 0, data.officeAddr);

  const fileName = kpFileName(data, 'pdf');
  deliverDocumentPdf(doc,fileName);
}

function exportKpToXlsx(){
  if(!validateKpForm())return;
  const data = getKpData();
  const wb = XLSX.utils.book_new();

  const rows = [];
  rows.push(['ARHITTEK — Коммерческое предложение']);
  rows.push([]);
  rows.push(['Клиент', data.clientName]);
  if(data.clientPhone) rows.push(['Телефон', data.clientPhone]);
  if(data.object) rows.push(['Объект', data.object]);
  rows.push(['Дата', fmtDate(data.date)]);
  rows.push(['Срок действия', KP_VALIDITY_TEXT]);
  rows.push([]);
  if(data.comment) rows.push(['Комментарий', data.comment]);
  rows.push(['№','Услуга','Объём','Ед.','По тарифу, ₽ за ед.','Для клиента, ₽ за ед.','Сумма, ₽']);
  data.services.forEach((s,i)=>{
    rows.push([i+1, s.name, s.qty, s.unit, s.listRate, s.rate, s.sum]);
  });
  rows.push([]);
  rows.push(['', '', '', '', '', 'Стоимость до скидок:', data.beforeDiscounts]);
  if(data.tariffSaving>0) rows.push(['', '', '', '', '', 'Скидка на тарифы:', -data.tariffSaving]);
  if(data.discountAmount > 0) rows.push(['', '', '', '', '', 'Дополнительная скидка:', -data.discountAmount]);
  rows.push(['', '', '', '', '', 'Итого:', data.total]);
  rows.push(['', '', '', '', '', data.advancePercent===100?'Оплата (100%):':'Аванс (50%):', data.advance]);
  rows.push(['', '', '', '', '', 'Остаток:', data.remainder]);

  const withDesc = data.services.filter(s=>s.desc);
  if(withDesc.length){
    rows.push([]);
    rows.push(['Что входит в услуги:']);
    withDesc.forEach(s=>{
      rows.push([s.name]);
      rows.push(['', s.desc]);
    });
  }

  if(data.deadline || data.startDate){
    rows.push([]);
    rows.push(['Сроки:']);
    if(data.startDate) rows.push(['Начало работ', data.startDate]);
    if(data.deadline) rows.push(['Срок выполнения', data.deadline]);
  }

  // Requisites — выбранные блоки
  if(data.showCompany || data.showAccount || data.showCard){
    rows.push([]);
    const xlsMethods = [];
    if(data.showAccount) xlsMethods.push('расчётный счёт');
    if(data.showCard) xlsMethods.push('банковская карта');
    rows.push([`Реквизиты исполнителя${xlsMethods.length?' (оплата: '+xlsMethods.join(', ')+')':''}`]);
    if(data.showCompany){
      if(data.company) rows.push(['Компания', data.company]);
      if(data.inn) rows.push(['ИНН / КПП / ОГРН', [data.inn, data.kpp, data.ogrn].filter(Boolean).join(' / ')]);
      if(data.officeAddr) rows.push(['Фактический адрес', data.officeAddr]);
      if(data.companyPhone) rows.push(['Телефон', data.companyPhone]);
    }
    if(data.showAccount){
      if(data.bankAcc) rows.push(['Р/с', data.bankAcc]);
      if(data.bankName) rows.push(['Банк', data.bankName]);
      if(data.bik) rows.push(['БИК / К/с', [data.bik, data.corrAccount].filter(Boolean).join(' / ')]);
    }
    if(data.showCard){
      if(data.cardNumber) rows.push(['Карта для оплаты', data.cardNumber]);
      if(data.cardHolder) rows.push(['Получатель', data.cardHolder]);
      if(data.cardBank) rows.push(['Банк карты', data.cardBank]);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'КП');

  const fileName = kpFileName(data, 'xlsx');
  XLSX.writeFile(wb, fileName);
  showToast('Excel скачивается...');
}

function openKpView(){
  if(!canUseDocuments())return;
  if(!kpServices.length) addKpService();
  if(!document.getElementById('kp-date').value) document.getElementById('kp-date').value = financeToday();
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.getElementById('view-kp').classList.add('active');
  renderKpSavedList();
  window.scrollTo(0,0);
}

let editingKpId = null;
let editingKpProjectId = null;
let kpSaveInFlight = false;
let kpDraft = {};

function showKpExportDetails(){
  const parts=[];
  if(document.getElementById('kp-show-company').checked)parts.push('компания');
  if(document.getElementById('kp-show-account').checked)parts.push('расчётный счёт');
  if(document.getElementById('kp-show-card').checked)parts.push('банковская карта');
  document.getElementById('kp-export-details').textContent=parts.length?'В PDF и Excel войдут реквизиты — '+parts.join(', '):'PDF и Excel без реквизитов';
}
for(const id of ['kp-show-company','kp-show-account','kp-show-card']){
  document.getElementById(id).addEventListener('change',showKpExportDetails);
}
showKpExportDetails();

function beginKpDraft(){
  kpDraft={};
  document.getElementById('view-kp').dataset.dirty='0';
  document.getElementById('kp-save-conflict').hidden=true;
  document.getElementById('kp-show-company').checked=true;
  document.getElementById('kp-show-account').checked=false;
  document.getElementById('kp-show-card').checked=false;
  showKpExportDetails();
}

function resetKpForm(){
  beginKpDraft();
  editingKpId = null;
  editingKpProjectId = null;
  kpServices = [];
  document.getElementById('kp-client-name').value = '';
  document.getElementById('kp-client-phone').value = '';
  document.getElementById('kp-object').value = '';
  document.getElementById('kp-date').value = financeToday();
  document.getElementById('kp-deadline').value = '';
  document.getElementById('kp-start').value = '';
  document.getElementById('kp-comment').value = '';
  document.getElementById('kp-advance-percent').value = '50';
  document.getElementById('kp-discount-type').value = 'percent';
  document.getElementById('kp-discount-value').value = '';
  kpPaymentMethod = 'account';
  document.querySelectorAll('#kp-payment-method .yn-btn').forEach(b=>b.classList.toggle('selected', b.dataset.value==='account'));
  addKpService();
}

function loadKpForm(kp,keepDetails=false){
  if(!keepDetails)beginKpDraft();
  editingKpId = kp.id;
  editingKpProjectId = kp.project_id || null;
  document.getElementById('kp-client-name').value = kp.client_name || '';
  document.getElementById('kp-client-phone').value = kp.client_phone || '';
  document.getElementById('kp-object').value = kp.object || '';
  document.getElementById('kp-date').value = kp.kp_date || financeToday();
  document.getElementById('kp-deadline').value = kp.deadline || '';
  document.getElementById('kp-start').value = kp.start_date || '';
  document.getElementById('kp-comment').value = kp.client_comment || '';
  document.getElementById('kp-advance-percent').value = Number(kp.advance_percent)===100?'100':'50';
  document.getElementById('kp-discount-type').value = kp.discount_type || 'percent';
  document.getElementById('kp-discount-value').value = kp.discount_value || '';

  kpPaymentMethod = kp.payment_method || 'account';
  document.querySelectorAll('#kp-payment-method .yn-btn').forEach(b=>b.classList.toggle('selected', b.dataset.value===kpPaymentMethod));

  kpServices = (kp.services || []).map(s=>({
    id: 'kpsvc-' + (++kpServiceCounter),
    catalogIndex: s.catalogIndex || 0,
    qty: s.qty ?? 1,
    snapshot: kpServiceSnapshot(kpServiceItem(s)),
    customRate: (s.customRate===undefined ? null : s.customRate),
    preliminaryArea: s.preliminaryArea === true,
  }));
  if(!kpServices.length) addKpService();
  renderKpServices();
  kpDraft.base=kpFormValues();
  kpDraft.version=kp.updated_at;
}

function kpServiceFields(s){
  return {catalogIndex:s.catalogIndex||0,snapshot:kpServiceSnapshot(kpServiceItem(s)),qty:s.qty??1,
    customRate:s.customRate??null,preliminaryArea:s.preliminaryArea===true};
}
function kpFormValues(){
  const value=id=>document.getElementById('kp-'+id).value.trim();
  return {
    project_id:editingKpProjectId||null,client_name:value('client-name'),client_phone:value('client-phone'),
    object:value('object'),kp_date:value('date')||financeToday(),deadline:value('deadline'),start_date:value('start'),
    client_comment:value('comment'),advance_percent:Number(value('advance-percent')),payment_method:kpPaymentMethod,
    discount_type:value('discount-type'),discount_value:Number(value('discount-value')),services:kpServices.map(kpServiceFields)
  };
}
function kpStoredValues(row){
  return {
    project_id:row.project_id||null,client_name:row.client_name||'',client_phone:row.client_phone||'',
    object:row.object||'',kp_date:row.kp_date||financeToday(),deadline:row.deadline||'',start_date:row.start_date||'',
    client_comment:row.client_comment||'',advance_percent:Number(row.advance_percent)===100?100:50,payment_method:row.payment_method||'account',
    discount_type:row.discount_type||'percent',discount_value:Number(row.discount_value)||0,services:(row.services||[]).map(kpServiceFields)
  };
}
function validateKpForm(values=kpFormValues()){
  const {services,discount_type:type,discount_value:discount}=values;
  const validNumber=n=>Number.isFinite(n)&&n>=0&&kpRound(n)===n&&Number.isSafeInteger(Math.round(n*100));
  if(services.some(s=>!validNumber(Number(s.qty))||!validNumber(Number(s.customRate??kpServiceItem(s).rate))||!validNumber(kpLineTotal(s))) ||
     document.querySelector('#kpServicesList input[type=number]:invalid')){
    showToast('Проверьте количество и цену услуг. Допустимы неотрицательные числа с точностью до сотых.');return false;
  }
  const {subtotal}=kpAmounts(services,type,discount,values.advance_percent);
  if(!validNumber(subtotal)){showToast('Проверьте общую сумму КП');return false;}
  if(document.getElementById('kp-discount-value').validity.badInput || !validNumber(discount) || discount>(type==='percent'?100:subtotal)){
    showToast(type==='percent'?'Укажите скидку от 0 до 100% с точностью до сотых':'Скидка должна быть от нуля до стоимости услуг с точностью до копейки');
    return false;
  }
  return true;
}
function kpVersionQuery(query,row){
  const q=query.eq('id',row.id);
  return row.updated_at?q.eq('updated_at',row.updated_at):q.is('updated_at',null);
}
async function readKp(id){
  const {data,error}=await sb.from('kp_forms').select('*').eq('id',id).maybeSingle();
  if(error)throw error;
  return data;
}
const sameKpValue=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// Only persist the operation ID and a fingerprint. Never put customer details in storage.
async function pendingKpInsert(values,draft,actor){
  if(draft.pending)return draft.pending;
  const bytes=new TextEncoder().encode(JSON.stringify(values));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const key='arhittek_kp_create_v1:'+actor+':'+Array.from(new Uint8Array(digest)).join('.');
  let previous;
  try{previous=sessionStorage.getItem(key);}catch(_){}
  const id=previous||crypto.randomUUID();
  try{sessionStorage.setItem(key,id);}catch(_){}
  draft.pending={id,key,values,retry:!!previous};
  return draft.pending;
}
async function createKpOnce(values,draft,actor,validSession){
  const request=await pendingKpInsert(values,draft,actor);
  if(!validSession())return null;
  let row=request.retry?await readKp(request.id):null;
  if(!row && validSession()){
    request.retry=true;
    try{
      const {data,error}=await sb.from('kp_forms').insert({...values,id:request.id,updated_at:new Date().toISOString()}).select('*').single();
      if(error||data?.id!==request.id)throw error||new Error('Нет подтверждения записи КП');
      row=data;
    }catch(error){
      if(!validSession())return null;
      row=await readKp(request.id);
      if(!row)throw error;
    }
  }
  if(!row||!validSession())return null;
  try{sessionStorage.removeItem(request.key);}catch(_){}
  // If the user edited the draft while disconnected, apply only their later edits.
  if(!sameKpValue(kpStoredValues(row),values)){
    return updateKpVersion(row,request.values,values);
  }
  return row;
}

async function updateKpVersion(row,base,values){
  if(!row||!base)return null;
  const remote=kpStoredValues(row),patch={};
  for(const key of Object.keys(values)){
    if(sameKpValue(values[key],base[key]))continue;
    if(!sameKpValue(remote[key],base[key])&&!sameKpValue(remote[key],values[key]))return null;
    patch[key]=values[key];
  }
  // An amount and its unit belong together. Never reinterpret a rouble discount as a percentage.
  if(('discount_type' in patch||'discount_value' in patch) &&
    ['discount_type','discount_value'].some(k=>remote[k]!==base[k]&&remote[k]!==values[k]))return null;
  if(!Object.keys(patch).length)return row;
  if(!validateKpForm({...remote,...patch}))return null;
  patch.updated_at=new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1)).toISOString();
  const {data,error}=await kpVersionQuery(sb.from('kp_forms').update(patch),row).select('*').maybeSingle();
  if(error)throw error;
  return data;
}

async function saveKpForm(){
  if(kpSaveInFlight||!canUseDocuments())return false;
  const values=kpFormValues(),draft=kpDraft,id=editingKpId,token=session?.token,actor=session?.employeeId;
  if(!validateKpForm(values))return false;
  const validSession=()=>session?.token===token && session?.employeeId===actor;
  const sameDraft=()=>validSession() && kpDraft===draft;
  const saveButton=document.getElementById('kpSaveBtn'),view=document.getElementById('view-kp');
  kpSaveInFlight=true;saveButton.disabled=true;
  showToast('Сохранение…');
  try{
    let saved;
    if(id){
      const remote=await readKp(id);
      if(!validSession())return false;
      saved=await updateKpVersion(remote,draft.base,values);
    }else{
      saved=await createKpOnce(values,draft,actor,validSession);
    }
    if(!validSession())return false;
    if(!saved){
      if(sameDraft()){
        view.dataset.dirty='1';
        document.getElementById('kp-save-conflict').hidden=false;
        showToast('КП изменено или удалено. Ваши правки остались в форме.');
      }
      await loadAll();
      if(validSession())renderKpSavedList();
      return false;
    }
    if(sameDraft()){
      editingKpId=saved.id;
      draft.version=saved.updated_at;
      draft.base=values;
      document.getElementById('kp-save-conflict').hidden=true;
      const newer=!sameKpValue(values,kpFormValues());
      const merged=!sameKpValue(values,kpStoredValues(saved));
      if(!newer&&merged)loadKpForm(saved,true);
      view.dataset.dirty=newer?'1':'0';
      showToast(newer?'КП сохранено. Новые правки ещё не записаны.':merged?'КП сохранено с изменениями другого сотрудника':'КП сохранено');
    }
    await loadAll();
    if(validSession()){
      renderKpSavedList();
      if(editingProjectId)renderKpListForProject(editingProjectId);
    }
    return true;
  }catch(e){
    console.error(e);
    if(sameDraft()){
      view.dataset.dirty='1';
      showToast('Не удалось подтвердить сохранение КП. Повторите сохранение.');
    }
    return false;
  }finally{kpSaveInFlight=false;saveButton.disabled=false;}
}

document.getElementById('kpSaveCopy').addEventListener('click',()=>{
  if(kpSaveInFlight)return;
  editingKpId=null;
  kpDraft={};
  document.getElementById('kp-save-conflict').hidden=true;
  saveKpForm();
});

async function deleteKpForm(id){
  const kp=state.kpForms.find(k=>k.id===id),token=session?.token,draft=kpDraft;
  if(!kp||kpSaveInFlight||!confirm('Удалить это КП? Действие необратимо.')) return;
  showToast('Удаление…');
  try{
    const expected=editingKpId===id?{id,updated_at:draft.version}:kp;
    const {data,error}=await kpVersionQuery(sb.from('kp_forms').delete(),expected).select('id').maybeSingle();
    if(token!==session?.token)return;
    if(error)throw error;
    if(data && draft===kpDraft && editingKpId===id)resetKpForm();
    showToast(data?'КП удалено':'КП уже удалено или изменилось. Проверьте обновлённый список.');
    await loadAll();
    renderKpSavedList();
    if(editingProjectId) renderKpListForProject(editingProjectId);
  }catch(e){
    console.error(e);
    showToast('Ошибка удаления');
  }
}

function kpRowSummary(kp){
  return kpAmounts(kp.services || [], kp.discount_type || 'percent', Number(kp.discount_value)||0, Number(kp.advance_percent)||50).total;
}

function loadKpFormById(id){
  const kp = state.kpForms.find(k=>k.id===id);
  if(!kp) return;
  const sheetOpen = document.getElementById('projectSheetOverlay').classList.contains('active');
  if(sheetOpen) closeProjectSheet();
  loadKpForm(kp);
  openKpView();
}

function kpSearchMatches(query, fields){
  const normalize=value=>String(value??'').toLocaleLowerCase('ru').replaceAll('ё','е').replaceAll('№',' ');
  const haystack=normalize(fields.join(' '));
  return normalize(query).trim().split(/\s+/).every(term=>haystack.includes(term));
}
function renderKpSavedList(){
  const container = document.getElementById('kpSavedList');
  const query = document.getElementById('kp-saved-search').value;
  const rows = state.kpForms.map(kp=>({
    kp, project: state.projects.find(p=>p.id===kp.project_id),
  })).filter(({kp,project})=>kpSearchMatches(query,[kp.client_name,kp.object,project?.name,project?.client_name,project?.address]));
  if(!rows.length){
    container.innerHTML = `<div class="empty-state" role="status">${query.trim()?'КП не найдены':'Сохранённых КП пока нет'}</div>`;
    return;
  }
  container.innerHTML = rows.map(({kp,project})=>{
    const details = [kp.object,project?.name].filter(Boolean).map(escapeHtml).join(' · ');
    return `<div class="list-item">
      <button type="button" class="kp-saved-open" data-open-kp="${escapeHtml(kp.id)}">
        <strong>${escapeHtml(kp.client_name || 'Без имени')}</strong>
        <small>${details?details+' · ':''}${fmtDate(kp.kp_date)}</small>
      </button>
      <span class="kp-saved-price">${kpMoney(kpRowSummary(kp))}</span>
      <button type="button" class="icon-btn kp-saved-delete" data-remove-kp="${escapeHtml(kp.id)}" aria-label="Удалить КП">×</button>
    </div>`;
  }).join('');
}
document.getElementById('kpSavedList').addEventListener('click',e=>{
  const open=e.target.closest('[data-open-kp]');
  const remove=e.target.closest('[data-remove-kp]');
  if(open)loadKpFormById(open.dataset.openKp);
  if(remove)deleteKpForm(remove.dataset.removeKp);
});

function openKpViewForProject(projectId){
  const p = state.projects.find(x=>x.id===projectId);
  if(!p) return;
  closeProjectSheet();

  resetKpForm();
  editingKpProjectId = projectId;

  openKpView();
  document.getElementById('kp-client-name').value = p.client_name || '';
  document.getElementById('kp-client-phone').value = p.phone || '';
  document.getElementById('kp-object').value = p.address || p.name || '';
}

document.getElementById('kpNewBtn').addEventListener('click', ()=>resetKpForm());
document.getElementById('kpSaveBtn').addEventListener('click', ()=>saveKpForm());

document.getElementById('pf-create-kp').addEventListener('click', ()=>{
  if(editingProjectId) openKpViewForProject(editingProjectId);
});

document.getElementById('objBack').addEventListener('click', ()=>{
  currentObjectId = null;
  document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById('view-construction').classList.add('active');
  document.querySelector('.nav-btn[data-view="view-construction"]').classList.add('active');
  const fab = document.getElementById('addProjectFab');
  if(fab){ fab.style.display = ''; fab.title = 'Добавить объект'; }
  const y=constructionReturnScrollY||0;
  requestAnimationFrame(()=>window.scrollTo(0,y));
});

let navigationRenderVersion=0;
document.querySelectorAll('.nav-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    const navigationVersion=++navigationRenderVersion;
    document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.view).classList.add('active');
    window.scrollTo({top:0, behavior:'instant'});
    // Показываем FAB только в Проектный и Стройка
    const fab = document.getElementById('addProjectFab');
    const showFab = ['view-projects','view-construction'].includes(btn.dataset.view);
    if(fab){
      fab.style.display = showFab ? '' : 'none';
      fab.title = btn.dataset.view === 'view-construction' ? 'Добавить объект' : 'Добавить проект';
    }
    // В Готовые проекты — загружаем карточки
    if(btn.dataset.view === 'view-cards') loadCards();
    // В Финансы — рендерим зарплаты и P&L (раньше это делал отдельный openFinanceBtn)
    if(btn.dataset.view === 'view-finance'){
      // Paint the selected page before synchronous financial calculations.
      requestAnimationFrame(()=>setTimeout(()=>{
        if(navigationVersion!==navigationRenderVersion||!document.getElementById('view-finance').classList.contains('active'))return;
        renderFinanceSalaries();renderAnalytics();
      },0));
    }
  });
});

