// The same section text is used by the editor and both document exporters.
const CONSTRUCTION_CONTRACT_TEMPLATE = 'construction-v1';
let contractTemplate = '';
let contractTermEdits = {};
let contractEditingSaved = false;

function isConstructionContract(s) {
  return s.contract_type === 'st' && s.contract_template === CONSTRUCTION_CONTRACT_TEMPLATE;
}

function constructionMarkupAvailable() {
  return isConstructionContract({contract_type:contractType, contract_template:contractTemplate});
}

function constructionMarkupRateForProject(projectId) {
  const workspace = state.financialJournal?.workspace;
  if (!projectId || workspace?.construction_fee_agreements?.[projectId] != null) return null;
  return workspace?.construction_fee_percentage_terms?.[projectId] ?? null;
}

function confirmConstructionPaymentModeChange() {
  if (!Object.hasOwn(contractTermEdits, 'payment')) return true;
  if (!confirm('Сменить способ расчёта? Раздел «Цена, оплата и материалы» загрузится из шаблона для нового способа расчёта.')) return false;
  delete contractTermEdits.payment;
  return true;
}

const CONSTRUCTION_MATERIALS_TERM = 'Материалы Заказчика передаются по перечню с указанием количества и состояния. Подрядчик обеспечивает их сохранность, ведёт учёт использования и возвращает неиспользованный остаток.';

function constructionFixedPaymentLines(s) {
  const advance = ctRound(s.price * s.advance_pct / 100);
  const payment = s.advance_pct
    ? 'Заказчик оплачивает аванс ' + s.advance_pct + '% (' + numToWordsRub(advance) + ') в течение 7 календарных дней со дня получения счёта. Остаток по договору составляет ' + numToWordsRub(ctRound(s.price - advance)) + '.'
    : 'Оплата производится без аванса.';
  const closingPayment = s.advance_pct === 100
    ? 'При поэтапной приёмке ранее перечисленный аванс засчитывается в оплату принятых работ.'
    : 'Окончательный расчёт производится в течение 7 календарных дней после подписания итогового акта. Поэтапная оплата применяется, если её порядок установлен в подписанной сторонами смете или графике платежей. Ранее перечисленные суммы засчитываются в оплату.';
  return [
    '2.1. Согласованная цена работ по смете составляет ' + numToWordsRub(s.price) + '. Оплата производится в рублях на основании договора и согласованной сметы.',
    ...contractPricingLines(s.pricing),
    '2.2. ' + payment,
    '2.3. ' + closingPayment,
    '2.4. Смета определяет, какие материалы входят в цену работ и кто их предоставляет. Средства, отдельно переданные Заказчиком для закупки материалов, доставки или иных согласованных расходов по объекту, учитываются отдельно от цены работ и вознаграждения Подрядчика. Подрядчик расходует их на нужды объекта, предоставляет подтверждающие документы и возвращает неиспользованный остаток в течение 10 календарных дней после завершения или прекращения договора.',
    '2.5. ' + CONSTRUCTION_MATERIALS_TERM
  ];
}

function constructionMarkupPaymentLines(s) {
  const rate = s.pricing.markup_pct == null ? '____' : ctNumber(s.pricing.markup_pct);
  const advance = s.advance_pct
    ? 'Заказчик перечисляет аванс на расходы объекта в размере ' + ctNumber(s.advance_pct) + '% от ориентировочной сметы (' + numToWordsRub(ctRound(s.price * s.advance_pct / 100)) + ') в течение 7 календарных дней со дня получения счёта.'
    : 'Оплата производится без аванса.';
  return [
    '2.1. Стороны применяют открытый расчёт цены. Цена договора в рублях складывается из согласованных и подтверждённых фактических расходов по объекту и вознаграждения Подрядчика. Ориентировочная (приблизительная) смета расходов без вознаграждения Подрядчика составляет ' + numToWordsRub(s.price) + ' Превышение сметы согласуется письменно до возникновения дополнительных расходов с учётом требований закона.',
    ...contractPricingLines(s.pricing),
    '2.2. Вознаграждение Подрядчика составляет ' + rate + '% сверх подтверждённых фактических расходов по объекту. В базу расчёта включаются работы, материалы, доставка и иные расходы, предусмотренные согласованной сметой или письменно согласованные сторонами и подтверждённые накладными, чеками, актами либо другими документами. Скидки, возвраты и зачёты поставщиков уменьшают соответствующий расход. Авансы, выдача под отчёт, внутренние расходы компании и само вознаграждение Подрядчика в базу не входят. Один расход учитывается один раз.',
    '2.3. ' + advance + ' Средства на расходы объекта учитываются отдельно от вознаграждения Подрядчика и расходуются по согласованному назначению. Покупки, оплаченные Заказчиком напрямую и включённые в смету по соглашению сторон, учитываются по подтверждающим документам. Суммы прямых оплат и ранее внесённые авансы засчитываются при сверке расчётов.',
    '2.4. Подрядчик передаёт Заказчику при сдаче каждого согласованного этапа и при итоговой сдаче отчёт с разбивкой по расходам, подтверждающими документами, возвратами и отдельным расчётом вознаграждения. Стороны могут согласовать оплату по этапам в смете или графике платежей.',
    '2.5. Заказчик оплачивает остаток согласованных расходов и вознаграждения в течение 7 календарных дней после подписания итогового акта и получения отчёта и счёта. При окончательном расчёте учитываются ранее внесённые суммы. Подрядчик возвращает неиспользованные средства на расходы объекта в течение 10 календарных дней после завершения или прекращения договора с учётом сроков, установленных законом.',
    '2.6. ' + CONSTRUCTION_MATERIALS_TERM
  ];
}

function constructionContractSections(s) {
  const date = value => fmtDate(value) || '________________';
  const scope = String(s.scope || '').split('\n').map(line => line.trim()).filter(Boolean);
  return [
    {key:'scope', title:'Предмет договора', lines:[
      '1.1. Подрядчик выполняет согласованные строительно-монтажные, ремонтные и отделочные работы на объекте по адресу: ' + (s.object || '________________') + '. Заказчик обеспечивает условия для их выполнения, принимает результат работ и оплачивает его.',
      '1.2. Перечень работ по договору:',
      ...scope,
      '1.3. Стороны до начала работ подписывают смету (приложение № 1), в которой указывают виды, объёмы и стоимость работ. Если работы ведутся по проекту, Заказчик передаёт Подрядчику согласованную сторонами проектную документацию до начала соответствующих работ.',
      '1.4. Перенос общедомовых коммуникаций, вмешательство в несущие конструкции, перепланировка, фасадные работы и вывоз имущества Заказчика входят в объём работ при прямом указании в смете и при наличии необходимых согласований и разрешений.'
    ]},
    {key:'payment', title:'Цена, оплата и материалы', lines:s.pricing?.mode === 'markup' ? constructionMarkupPaymentLines(s) : constructionFixedPaymentLines(s)},
    {key:'schedule', title:'Сроки и дополнительные работы', lines:[
      '3.1. Начало работ — ' + date(s.start_date) + '. Окончание работ — ' + date(s.end_date) + '. Промежуточные сроки стороны могут установить в подписанном графике.',
      '3.2. Сторона, обнаружившая обстоятельства, которые могут повлиять на сроки, незамедлительно письменно уведомляет другую сторону. При наличии оснований для приостановки Подрядчик сообщает её причины и объём приостанавливаемых работ. Изменение дат и этапов стороны фиксируют письменно.',
      '3.3. При необходимости дополнительных работ Подрядчик письменно сообщает Заказчику их причину, объём, цену и влияние на сроки. Дополнительные работы выполняются после письменного согласования сметы и сроков, кроме случаев, прямо предусмотренных законом.'
    ]},
    {key:'duties', title:'Права и обязанности сторон', lines:[
      '4.1. Подрядчик выполняет работы по согласованной смете и проектной документации, соблюдает применимые требования к качеству и безопасности, организует работы и отвечает за действия привлечённых им лиц.',
      '4.2. Подрядчик своевременно предупреждает Заказчика о непригодных материалах, ошибках в указаниях или документации и иных обстоятельствах, угрожающих качеству или срокам. До получения указаний Подрядчик приостанавливает затронутые работы в случаях, установленных законом.',
      '4.3. Заказчик предоставляет доступ к объекту, освобождает рабочую зону и обеспечивает согласованный доступ к воде и электроэнергии. Стороны заранее определяют, кто и в какой срок взаимодействует с управляющей организацией и получает необходимые согласования.',
      '4.4. Заказчик вправе проверять ход, качество и объём работ, соблюдая требования безопасности и порядок доступа на объект. Подрядчик сообщает о ходе работ и о готовности скрытых работ к осмотру, когда их освидетельствование предусмотрено проектом или обязательными требованиями.'
    ]},
    {key:'acceptance', title:'Сдача, приёмка и гарантия', lines:[
      '5.1. Подрядчик уведомляет Заказчика о готовности результата работ или согласованного этапа. Стороны организуют осмотр и оформляют акт сдачи-приёмки. Заказчик подписывает акт либо направляет мотивированные замечания с перечнем обнаруженных недостатков.',
      '5.2. Стороны фиксируют замечания в акте или отдельном перечне и определяют срок устранения в пределах, установленных законом. Подрядчик устраняет за свой счёт недостатки, за которые отвечает, и повторно предъявляет соответствующие работы к приёмке.',
      '5.3. Заказчик вправе предъявлять требования в связи с недостатками в порядке и сроки, предусмотренные законодательством РФ. Дополнительный гарантийный срок стороны вправе согласовать письменно.'
    ]},
    {key:'liability', title:'Ответственность и прекращение договора', lines:[
      '6.1. Ответственность за нарушение сроков, качество работ и ущерб, причинённый имуществу другой стороны, определяется законодательством РФ и настоящим договором. Подрядчик возмещает ущерб имуществу Заказчика, возникший по его вине.',
      '6.2. Сторона, которая не может исполнить обязательство из-за обстоятельств непреодолимой силы, уведомляет другую сторону о таких обстоятельствах и их влиянии на исполнение. Основания освобождения от ответственности определяются законом.',
      '6.3. Договор прекращается по соглашению сторон или в случаях, предусмотренных законом. При прекращении стороны фиксируют объём выполненных работ и производят расчёт с учётом аванса и остатка средств на нужды объекта. Если Заказчик является потребителем, его право на отказ от договора и порядок расчётов определяются законодательством о защите прав потребителей.'
    ]},
    {key:'other', title:'Заключительные положения', lines:[
      '7.1. Договор действует со дня подписания. Стороны подписывают его в двух экземплярах. Подписанные сторонами смета, график и дополнительные соглашения являются частью договора.',
      '7.2. Уведомления направляются по указанным сторонами контактам способом, позволяющим подтвердить отправление и получение. Изменения объёма, цены и сроков работ оформляются письменно.',
      '7.3. Стороны стремятся урегулировать разногласия переговорами. При отсутствии соглашения спор рассматривается в порядке, установленном законодательством РФ.',
      '7.4. Стороны используют полученные в связи с договором персональные данные для его исполнения и иных законных целей. Публикация фото объекта в рекламных материалах согласуется с Заказчиком отдельно.'
    ]}
  ];
}

function legacyContractSections(s) {
  const t = CONTRACT_TYPES[s.contract_type] || CONTRACT_TYPES.ar;
  const {object = '', scope = '', price = 0, advance_pct:advancePct = 50, start_date:start, end_date:end} = s;
  const sections = [];
  let section;
  const addLine = (text, options) => section.lines.push({text, ...options});
  section = {key:'scope', title:'Предмет договора', lines:[]}; sections.push(section);
  addLine('1.1. Исполнитель обязуется на основании Технического задания (ТЗ), предоставленного Заказчиком, выполнить ' + t.workName.toLowerCase() + ' (далее — «Работа»)' + (object ? ' по объекту: ' + object : '') + ', а Заказчик обязуется принять и оплатить Работу.', {gap:5.5});
  addLine('1.2. Работа включает в себя следующие разделы / этапы:', {gap:5.5});
  scope.split('\n').forEach(function(line){
    if(line.trim()) addLine(line.trim(), {indent:5, gap:5.5});
  });
  addLine('1.3. Техническое задание предоставляется Заказчиком после подписания настоящего Договора.', {gap:5.5});
  addLine('1.4. Передача и приём выполненных по настоящему Договору работ производится по Акту приёма-передачи выполненных работ.', {gap:5.5});

  section = {key:'payment', title:'Стоимость работ и порядок оплаты', lines:[]}; sections.push(section);
  addLine('2.1. Стоимость работ по настоящему Договору составляет ' + numToWordsRub(price) + ', НДС не облагается в связи с применением Исполнителем упрощённой системы налогообложения.', {gap:5.5});
  contractPricingLines(s.pricing).forEach(line=>addLine(line,{gap:5.5}));
  addLine('2.2. Стоимость работ может быть увеличена при внесении изменений в Техническое задание Заказчиком.', {gap:5.5});
  addLine('2.3. Заказчик оплачивает Исполнителю аванс в размере ' + advancePct + '% от стоимости работ, указанной в п.2.1 настоящего Договора, перед началом выполнения работ. Оставшаяся сумма оплачивается после завершения работ согласно Акту приёма-передачи.', {gap:5.5});
  if(s.contract_type === 'st'){
    addLine('2.4. Денежные средства, переданные Заказчиком на закупку строительных материалов, учитываются Исполнителем отдельно от стоимости работ по настоящему Договору и расходуются исключительно на нужды объекта Заказчика.', {gap:5.5});
  }
  addLine('2.5. Оплата производится в рублях РФ.', {gap:5.5});

  section = {key:'schedule', title:'График выполнения работ', lines:[]}; sections.push(section);
  addLine('3.1. Исполнитель приступает к выполнению работ' + (start ? ' с ' + fmtDate(start) : ' в течение 5 рабочих дней') + ' при условии оплаты Заказчиком авансового платежа.', {gap:5.5});
  addLine('3.2. Работы по Договору должны быть завершены ' + (end ? 'до ' + fmtDate(end) : 'в срок, согласованный Сторонами') + '. Срок может быть продлён при внесении изменений в ТЗ со стороны Заказчика.', {gap:5.5});

  section = {key:'duties', title:'Обязанности сторон', lines:[]}; sections.push(section);
  addLine('4.1. Исполнитель обязан:', {bold:true, gap:6});
  addLine('4.1.1. Выполнить работы добросовестно и качественно в соответствии с ТЗ;', {indent:5, gap:5.5});
  addLine('4.1.2. В ходе выполнения работ согласовывать с Заказчиком принимаемые решения и учитывать его мнение;', {indent:5, gap:5.5});
  addLine('4.1.3. Передать Заказчику результаты работы в электронном виде (PDF); по завершении работ направить Заказчику на подпись Акт выполненных работ;', {indent:5, gap:5.5});
  addLine('4.1.4. Оказывать Заказчику консультации по вопросам, касающимся предмета настоящего Договора;', {indent:5, gap:5.5});
  addLine('4.1.5. Не передавать результаты работы по настоящему Договору третьим лицам без согласия Заказчика.', {indent:5, gap:5.5});
  addLine('4.2. Заказчик обязан:', {bold:true, gap:6});
  addLine('4.2.1. Передать Исполнителю Техническое задание и иную документацию, необходимую для выполнения работ;', {indent:5, gap:5.5});
  addLine('4.2.2. Оплатить Исполнителю стоимость работ на условиях настоящего Договора;', {indent:5, gap:5.5});
  addLine('4.2.3. Оказывать Исполнителю содействие, отвечать на запросы Исполнителя в срок не более 2 рабочих дней;', {indent:5, gap:5.5});
  addLine('4.2.4. В течение 3 календарных дней с момента получения Акта подписать и направить его Исполнителю либо направить мотивированные возражения. Если в указанный срок Заказчик не подпишет Акт и не направит возражений, Акт считается принятым в редакции Исполнителя.', {indent:5, gap:5.5});

  section = {key:'liability', title:'Ответственность сторон', lines:[]}; sections.push(section);
  addLine('5.1. Стороны несут ответственность по настоящему Договору в пределах, предусмотренных законодательством РФ.', {gap:5.5});

  section = {key:'force', title:'Обстоятельства непреодолимой силы', lines:[]}; sections.push(section);
  addLine('6.1. Стороны освобождаются от ответственности за частичное или полное неисполнение обязательств по настоящему Договору, если оно явилось следствием обстоятельств непреодолимой силы.', {gap:5.5});

  section = {key:'disputes', title:'Порядок разрешения споров', lines:[]}; sections.push(section);
  addLine('7.1. Все споры и разногласия по настоящему Договору решаются Сторонами путём переговоров. При недостижении согласия споры рассматриваются в порядке, предусмотренном законодательством РФ.', {gap:5.5});

  section = {key:'other', title:'Прочие условия', lines:[]}; sections.push(section);
  addLine('8.1. Настоящий Договор вступает в силу с момента подписания и действует до полного исполнения Сторонами своих обязательств.', {gap:5.5});
  addLine('8.2. При изменении реквизитов, адресов или контактных данных Сторона обязана в течение 3 дней письменно известить об этом другую Сторону.', {gap:5.5});
  addLine('8.3. Все изменения и дополнения к настоящему Договору действительны при условии письменной формы и подписания Сторонами.', {gap:5.5});
  addLine('8.4. При досрочном расторжении Договора по инициативе Заказчика, Заказчику возвращаются уплаченные суммы за исключением стоимости фактически выполненных Исполнителем работ.', {gap:5.5});
  addLine('8.5. Исполнитель может использовать результаты Работы в рекламных целях по своему усмотрению при условии сохранения конфиденциальности персональных данных Заказчика.', {gap:5.5});
  addLine('8.6. Стороны признают переписку по электронной почте, указанной в настоящем Договоре, официальной корреспонденцией, имеющей доказательственную силу.', {gap:5.5});

  return sections;
}

function contractSections(s) {
  const defaults = isConstructionContract(s) ? constructionContractSections(s) : legacyContractSections(s);
  return defaults.map(section => {
    const edit = s.terms?.[section.key];
    return typeof edit === 'string' ? {...section, lines:edit.split('\n')} : section;
  });
}

function contractFormDetails() {
  return {
    contract_type: contractType,
    contract_template: contractTemplate,
    terms: {...contractTermEdits},
    contractor_authority: contractValue('contractor-authority'),
    number: contractValue('number'),
    date: contractValue('date') || financeToday(),
    object: contractValue('object'),
    scope: document.getElementById('ct-scope').value,
    price: Number(contractValue('price')) || 0,
    pricing: contractPricingSnapshot(),
    advance_pct: Number(contractValue('advance-pct')) || 0,
    start_date: contractValue('start'),
    end_date: contractValue('end')
  };
}

function applyContractTerms(s = {}) {
  contractTemplate = s.contract_template === CONSTRUCTION_CONTRACT_TEMPLATE ? s.contract_template : '';
  contractTermEdits = {};
  const sections = contractSections({...contractFormDetails(), terms:undefined, contract_type:s.contract_type || 'ar'});
  for (const {key} of sections) {
    if (typeof s.terms?.[key] === 'string') contractTermEdits[key] = s.terms[key];
  }
  document.getElementById('ct-contractor-authority').value = s.contractor_authority || '';
  document.getElementById('ct-terms-editor').open = false;
  syncContractTermsEditor();
}

function resetContractTerms(type = contractType) {
  applyContractTerms({contract_type:type, contract_template:type === 'st' ? CONSTRUCTION_CONTRACT_TEMPLATE : ''});
  renderContractTariffs();
  updateContractPricing();
}

function syncContractTermsEditor() {
  const select = document.getElementById('ct-term-section');
  const current = select.value;
  const s = contractFormDetails();
  const sections = contractSections(s);
  const options = [...select.options];
  if (options.length !== sections.length || options.some((option, i) =>
    option.value !== sections[i].key || option.textContent !== (i+1) + '. ' + sections[i].title)) {
    select.replaceChildren(...sections.map(({key,title}, i) => new Option((i+1) + '. ' + title, key)));
  }
  if (sections.some(section => section.key === current)) select.value = current;
  document.getElementById('ct-contractor-authority-row').hidden = !isConstructionContract(s);
  document.getElementById('ct-term-text').value = sections.find(section => section.key === select.value).lines.map(line => typeof line === 'string' ? line : line.text).join('\n');
  document.getElementById('ct-term-reset').disabled = !Object.hasOwn(contractTermEdits, select.value);
}

function validateContractExport(s) {
  if (!isConstructionContract(s)) return true;
  const c = state.companyInfo || {};
  let message = '';
  if (!c.full_name?.trim() || !c.inn?.trim() || !c.legal_address?.trim()) {
    message = 'Заполните полное наименование, ИНН и юридический адрес в разделе «Реквизиты компании».';
  } else if (c.director?.trim() && !s.contractor_authority) {
    message = 'Укажите основание полномочий представителя подрядчика.';
  } else if (!s.client_name || !s.object || !s.scope.trim() || !contractValue('price')) {
    message = 'Заполните заказчика, адрес объекта, состав и стоимость работ.';
  } else if (!s.start_date || !s.end_date || s.start_date > s.end_date) {
    message = 'Укажите даты начала и окончания работ в правильном порядке.';
  } else if (s.advance_pct < 0 || s.advance_pct > 100) {
    message = 'Укажите аванс от 0 до 100%.';
  }
  if (message) showToast(message);
  return !message;
}

function contractContractorIntro(s, company) {
  if (!isConstructionContract(s)) return company.short_name || company.full_name || 'Исполнитель';
  const c = company.full_name || '________________';
  const representative = company.director?.trim();
  return representative && s.contractor_authority
    ? c + ' в лице представителя (' + representative + '), действующего на основании ' + s.contractor_authority
    : c;
}

function contractContractorLines(company, construction) {
  const c = company || {};
  const lines = [
    [c.full_name, ''], [c.inn, 'ИНН: '], [c.kpp, 'КПП: '], [c.ogrn, construction && String(c.ogrn).length === 15 ? 'ОГРНИП: ' : 'ОГРН: '],
    [c.legal_address, 'Юр. адрес: '], [c.bank_name, 'Банк: '], [c.bank_account, 'Р/с: '], [c.bik, 'БИК: '],
    [c.corr_account, 'К/с: '], [c.phone, 'Тел.: '], [c.email, 'Эл. почта: '],
    [c.director, construction ? 'Представитель: ' : 'Ген. директор: ']
  ];
  return lines.filter(([value]) => value).map(([value,label]) => label + value);
}

const contractTermsEditor = document.getElementById('ct-terms-editor');
const contractTermSelect = document.getElementById('ct-term-section');
const contractTermText = document.getElementById('ct-term-text');
const contractTermReset = document.getElementById('ct-term-reset');
contractTermsEditor.addEventListener('toggle', () => {
  if (contractTermsEditor.open) syncContractTermsEditor();
});
contractTermSelect.addEventListener('change', syncContractTermsEditor);
contractTermText.addEventListener('input', () => {
  contractTermEdits[contractTermSelect.value] = contractTermText.value;
  contractTermReset.disabled = false;
});
contractTermReset.addEventListener('click', () => {
  delete contractTermEdits[contractTermSelect.value];
  syncContractTermsEditor();
  document.getElementById('view-contracts').dataset.dirty = '1';
});
document.getElementById('view-contracts').addEventListener('change', event => {
  if (contractTermsEditor.open && !contractTermsEditor.contains(event.target)) syncContractTermsEditor();
});
