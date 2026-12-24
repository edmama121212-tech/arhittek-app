// Read saved Excel values. Only the explicitly budgeted contingency is added outside the stage table.
(function (root) {
  'use strict';
  const clean = value => String(value ?? '').replace(/\s+/gu, ' ').trim();
  const lower = value => clean(value).toLowerCase();
  const label = value => lower(value).replace(/[, (]*(?:₽|руб\.?)\)?$/u, '').trim();
  const total = value => /^итого(?:$|[ :])/iu.test(clean(value));
  const isBlank = value => clean(value) === '';
  const reserveName = 'Непредвиденные расходы';
  const reserveLabel = value => lower(value) === lower(reserveName);
  const invalid = (row, reason) => { throw new Error('Строка ' + row + '. ' + reason); };

  function amount(cell, row) {
    if (cell?.t === 'e' || (cell?.f && (cell.t === 'z' || isBlank(cell.v)))) {
      invalid(row, 'Пересчитайте формулы в Excel и сохраните файл.');
    }
    if (cell?.t === 'z' || isBlank(cell?.v)) return null;
    const text = clean(cell.v).replace(/\s*(?:₽|руб\.?)$/iu, '');
    const n = typeof cell.v === 'number' ? cell.v :
      /^(?:\d+|\d{1,3}(?: \d{3})+)(?:[,.]\d{1,2})?$/.test(text)
        ? Number(text.replace(/ /g, '').replace(',', '.')) : NaN;
    const cents = Math.round(n * 100);
    if (n < 0 || !Number.isSafeInteger(cents) || Math.abs(cents - n * 100) > 0.0001) {
      invalid(row, 'Укажите неотрицательную сумму с точностью до копейки.');
    }
    return cents;
  }

  function addKeywords(rows, items) {
    const byId = new Map(items.map(item => [item.id, item]));
    let active;
    for (const row of rows) {
      const marker = clean(row[0]);
      const sub = marker.match(/^(\d+\.\d+)(?: |$)/);
      if (sub) active = byId.get(sub[1]);
      else if (total(marker) || /^\d+\. /.test(marker)) active = null;
      else if (active) {
        for (const index of [1, 8]) {
          const word = clean(row[index]);
          if (word && /^\d+$/.test(clean(row[index-1])) && !active.keywords.includes(word)) {
            active.keywords.push(word);
          }
        }
      }
    }
  }

  function parse(XLSX, buffer) {
    if (!XLSX?.read) throw new Error('Модуль Excel не загрузился. Проверьте подключение и повторите.');
    if (!buffer?.byteLength || buffer.byteLength > 10 * 1024 * 1024) {
      throw new Error('Выберите непустой файл Excel размером до 10 МБ.');
    }
    let book;
    try {
      book = XLSX.read(buffer, {type:'array', cellHTML:false, cellStyles:false, cellDates:true, sheetStubs:true, sheetRows:5001});
    } catch {
      throw new Error('Не удалось прочитать файл. Выберите книгу Excel без пароля.');
    }
    const sheet = name => book.Sheets[book.SheetNames.find(key => lower(key) === name)];
    const main = sheet('сводная смета') || book.Sheets[book.SheetNames[0]];
    const rowsOf = ws => {
      if (!ws?.['!ref']) return [];
      const {e} = XLSX.utils.decode_range(ws['!fullref'] || ws['!ref']);
      if (e.r >= 5000 || e.c >= 64) throw new Error('В таблице должно быть до 5 000 строк и 64 столбцов.');
      return XLSX.utils.sheet_to_json(ws, {header:1, raw:true, range:{s:{r:0,c:0},e}, blankrows:true});
    };
    const rows = rowsOf(main);
    const header = rows.findIndex(row => {
      const labels = row.map(label);
      return ['этап', 'материалы', 'работы'].every(key => labels.includes(key));
    });
    if (header < 0) throw new Error('В таблице нужны столбцы «Этап», «Материалы» и «Работы».');
    const labels = rows[header].map(label);
    const title = labels.indexOf('этап'), number = labels.indexOf('№');
    const money = (r, key) => {
      const c = labels.indexOf(key);
      return c < 0 ? null : amount(main[XLSX.utils.encode_cell({r, c})], r+1);
    };
    const items = [], ids = new Set();
    let parent, materialsTotal = 0, worksTotal = 0, end = rows.length;
    const verify = (row, materials, works) => {
      for (const [key, expected] of [['материалы', materials], ['работы', works], ['итого', materials+works]]) {
        const saved = money(row, key);
        if (saved !== null && saved !== expected) invalid(row+1, 'Итог не совпадает с суммой позиций. Проверьте смету.');
      }
    };
    const finishGroup = () => {
      if (parent) verify(parent.row, parent.materials, parent.works);
    };
    const nextCode = r => {
      if (number < 0) return '';
      for (let i=r+1; i<rows.length; i++) {
        if (!isBlank(rows[i][number]) || !isBlank(rows[i][title])) return clean(rows[i][number]).replace(',', '.');
      }
      return '';
    };
    for (let r=header+1; r<rows.length; r++) {
      const row = rows[r], name = clean(row[title]), code = clean(row[number]);
      if (total(code) || total(name)) {
        verify(r, materialsTotal, worksTotal);
        end = r;
        break;
      }
      if (!name && !code && [money(r,'материалы'), money(r,'работы')].every(x => x === null)) continue;
      if (!name || name.length > 200) invalid(r+1, 'Укажите название этапа длиной до 200 символов.');
      const id = number < 0 ? String(items.length+1) : code.replace(',', '.');
      if (!/^\d{1,5}(?:\.\d{1,5})?$/.test(id) || ids.has(id)) invalid(r+1, 'Проверьте номер этапа и отсутствие повторов.');
      ids.add(id);
      if (!id.includes('.')) {
        finishGroup();
        // A numbered parent followed by child rows supplies a subtotal, never another expense.
        parent = nextCode(r).startsWith(id + '.')
          ? {id, name, row:r, materials:0, works:0} : null;
        if (parent) continue;
      } else if (!parent || !id.startsWith(parent.id+'.')) {
        invalid(r+1, 'Для подэтапа не найден соответствующий раздел.');
      }
      const m = money(r,'материалы'), w = money(r,'работы');
      if (m === null && w === null) invalid(r+1, 'Нет суммы материалов и работ. Укажите ноль или пересчитайте формулы в Excel.');
      const materials = m ?? 0, works = w ?? 0;
      verify(r, materials, works);
      materialsTotal += materials;
      worksTotal += works;
      if (!Number.isSafeInteger(materialsTotal+worksTotal)) invalid(r+1, 'Слишком большая сумма сметы.');
      if (parent) { parent.materials += materials; parent.works += works; }
      items.push({id, name, group:parent?.name || name, materials:materials/100, works:works/100, keywords:[]});
    }
    finishGroup();
    if (!items.length) throw new Error('В смете нет этапов.');
    // The usual workbook has the same reserve in the budget summary above
    // the stage table and in the footer after its subtotal. Read only the
    // explicitly headed amount columns, reconcile both copies, never sum them.
    const reserves = [];
    const readReserve = (r,c) => {
      const value=amount(main[XLSX.utils.encode_cell({r,c})],r+1);
      if(value===null)invalid(r+1,'Укажите сумму непредвиденных расходов.');
      reserves.push({value,row:r+1});
    };
    for(let i=0;i<header;i++){
      const columns=rows[i].map(label),section=columns.indexOf('раздел'),sum=columns.indexOf('сумма');
      if(section<0||sum<0)continue;
      for(let r=i+1;r<header;r++){
        if(total(rows[r][0])||total(rows[r][section]))break;
        if(reserveLabel(rows[r][section]))readReserve(r,sum);
      }
    }
    const totalColumn=labels.indexOf('итого');
    if(totalColumn>=0)for(let r=end+1;r<rows.length;r++){
      if(/^общий итог|^итого бюджет/iu.test(clean(rows[r][0])))break;
      if(rows[r].slice(0,Math.min(2,totalColumn)).some(reserveLabel))readReserve(r,totalColumn);
    }
    const existing=items.filter(item=>reserveLabel(item.name));
    if(existing.length>1)throw new Error('В смете повторяются непредвиденные расходы.');
    if(existing.length)reserves.push({value:Math.round((existing[0].materials+existing[0].works)*100),row:header+1});
    if(reserves.some(r=>r.value!==reserves[0].value))invalid(reserves.find(r=>r.value!==reserves[0].value).row,'Суммы непредвиденных расходов не совпадают.');
    if(reserves.length&&!existing.length){
      if(!Number.isSafeInteger(materialsTotal+worksTotal+reserves[0].value))throw new Error('Слишком большая сумма сметы.');
      // The persisted schema has two numeric money fields. For the special
      // reserve ID, materials stores the pooled amount; the model reports it
      // separately from both materials and works and never divides the limit.
      items.push({id:'reserve',name:reserveName,group:reserveName,materials:reserves[0].value/100,works:0,keywords:[]});
    }
    addKeywords(rowsOf(sheet('материалы и работы')), items);
    return items;
  }

  const api = {parse};
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ArhittekEstimateImport = api;
})(typeof window !== 'undefined' ? window : null);
