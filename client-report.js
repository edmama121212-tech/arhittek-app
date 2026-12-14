/* Customer PDF export. All figures come from the validated customer snapshot. */
(function (root) {
  'use strict';
  const WIDTH = 595.28, HEIGHT = 841.89, MARGIN = 42, BODY = WIDTH - 2 * MARGIN;
  const INK = '0.10 0.16 0.25', MUTED = '0.30 0.36 0.45', BLUE = '0.08 0.24 0.50', DANGER = '0.65 0.15 0.17';
  const HAIRLINE = '0.84 0.88 0.93', PALE = '0.95 0.97 1';
  const STATUS = { planned: 'Запланировано', in_progress: 'В работе', completed: 'Выполнено', reported: 'Завершение уточняется', accepted: 'Принято' };
  const amountFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const dateFormat = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow' });
  const day = value => dateFormat.format(new Date(value.length === 10 ? value + 'T12:00:00Z' : value));
  const amount = value => value === null ? 'Уточняется' : amountFormat.format(value / 100) + ' руб.';
  const hex = code => code.toString(16).padStart(4, '0');
  const coord = value => value.toFixed(2);

  function clean(value) {
    const text = value.replace(/[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F]+/gu, ' ').replace(/[‐–—−]/gu, '-').trim();
    return Array.from(text, char => GLYPHS.has(char.codePointAt(0)) ? char : '?').join('');
  }

  function measure(line, size) {
    let width = 0;
    for (const char of line) width += GLYPHS.get(char.codePointAt(0))[1];
    return width * size / 1000;
  }

  function wrap(text, maxWidth, size) {
    const lines = [];
    let line = '';
    for (const word of clean(text).split(' ')) {
      if (!word) continue;
      const combined = line ? line + ' ' + word : word;
      if (measure(combined, size) <= maxWidth) {
        line = combined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && measure(line + char, size) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function pdfWriter() {
    const encoder = new TextEncoder();
    const parts = [];
    const offsets = [0];
    let length = 0;
    function write(value) {
      const bytes = typeof value === 'string' ? encoder.encode(value) : value;
      parts.push(bytes);
      length += bytes.length;
    }
    function object(id, value) {
      offsets[id] = length;
      write(id + ' 0 obj\n' + value + '\nendobj\n');
    }
    function stream(id, value, dictionary = '') {
      const bytes = typeof value === 'string' ? encoder.encode(value) : value;
      offsets[id] = length;
      write(id + ' 0 obj\n<< /Length ' + bytes.length + ' ' + dictionary + ' >>\nstream\n');
      write(bytes);
      write('\nendstream\nendobj\n');
    }
    write('%PDF-1.7\n%âãÏÓ\n');
    return {
      object,
      stream,
      finish() {
        const xref = length;
        write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
        write(offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join(''));
        write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
        return new Blob(parts, { type: 'application/pdf' });
      }
    };
  }

  // The embedded TrueType glyphs and ToUnicode map preserve searchable Cyrillic.
  function addFont(pdf, characters) {
    const codes = [...characters].sort((a, b) => a - b);
    pdf.object(3, '<< /Type /Font /Subtype /Type0 /BaseFont /Roboto-Regular /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 8 0 R >>');
    const widths = codes.map(code => code + ' [' + GLYPHS.get(code)[1] + ']').join(' ');
    pdf.object(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Roboto-Regular /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 5 0 R /W [' + widths + '] /CIDToGIDMap 7 0 R >>');
    pdf.object(5, '<< /Type /FontDescriptor /FontName /Roboto-Regular /Flags 32 /FontBBox [' + FONT.box.join(' ') + '] /Ascent ' + FONT.ascent + ' /Descent ' + FONT.descent + ' /CapHeight ' + FONT.capHeight + ' /ItalicAngle 0 /StemV 70 /FontFile2 6 0 R >>');
    pdf.stream(6, Uint8Array.from(atob(FONT.data), char => char.charCodeAt(0)), '/Filter /FlateDecode /Length1 ' + FONT.length);
    const glyphMap = new Uint8Array((codes[codes.length - 1] + 1) * 2);
    const mapView = new DataView(glyphMap.buffer);
    for (const code of codes) mapView.setUint16(code * 2, GLYPHS.get(code)[0]);
    pdf.stream(7, glyphMap);
    let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /ARHITTEK-Roboto-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
    for (let start = 0; start < codes.length; start += 100) {
      const block = codes.slice(start, start + 100);
      cmap += block.length + ' beginbfchar\n' +
        block.map(code => '<' + hex(code) + '> <' + hex(code) + '>\n').join('') + 'endbfchar\n';
    }
    pdf.stream(8, cmap + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n');
  }

  function layoutReport(pdf, generatedAt) {
    const characters = new Set();
    const pages = [];
    let commands = [];
    let y = 0;
    let sectionTitle = '';

    function text(textValue, x, top, size, color = INK, alignRight = false) {
      const line = clean(textValue);
      if (!line) return;
      let encoded = '';
      for (const char of line) {
        const code = char.codePointAt(0);
        characters.add(code);
        encoded += hex(code);
      }
      const left = alignRight ? x - measure(line, size) : x;
      commands.push('BT /R ' + size + ' Tf ' + color + ' rg 1 0 0 1 ' + coord(left) + ' ' + coord(HEIGHT - top) + ' Tm <' + encoded + '> Tj ET\n');
    }

    function line(top) {
      commands.push('q ' + HAIRLINE + ' RG 0.5 w ' + MARGIN + ' ' + coord(HEIGHT - top) + ' m ' + coord(WIDTH - MARGIN) + ' ' + coord(HEIGHT - top) + ' l S Q\n');
    }

    function flushPage() {
      const number = pages.length + 1;
      const id = 9 + (number - 1) * 2;
      line(HEIGHT - 52);
      text('ARHITTEK', MARGIN, HEIGHT - 36, 8, MUTED);
      text('Страница ' + number, WIDTH - MARGIN, HEIGHT - 36, 8, MUTED, true);
      pdf.stream(id + 1, commands.join(''));
      pdf.object(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + WIDTH + ' ' + HEIGHT + '] /Resources << /Font << /R 3 0 R >> >> /Contents ' + (id + 1) + ' 0 R >>');
      pages.push(id + ' 0 R');
    }

    function newPage() {
      if (commands.length) flushPage();
      commands = [];
      text('ARHITTEK', MARGIN, 47, 19, BLUE);
      text(day(generatedAt), WIDTH - MARGIN, 47, 10, MUTED, true);
      line(63);
      y = 88;
    }

    function reserve(height, repeatHeading = false) {
      if (y + height <= HEIGHT - 67) return;
      newPage();
      if (repeatHeading) {
        text(sectionTitle, MARGIN, y, 15, BLUE);
        y += 24;
      }
    }

    function paragraph(value, size, leading, color = INK) {
      for (const fragment of wrap(value, BODY, size)) {
        reserve(leading);
        text(fragment, MARGIN, y, size, color);
        y += leading;
      }
    }

    function heading(title) {
      reserve(75);
      sectionTitle = title;
      y += 8;
      text(title, MARGIN, y, 15, BLUE);
      y += 25;
    }

    function row(title, detail, total) {
      const titleLines = wrap(title, total ? BODY - 130 : BODY, 10.5);
      const detailLines = wrap(detail, BODY, 9);
      reserve(Math.max(1, titleLines.length) * 15 + detailLines.length * 12 + 11, true);
      if (total) text(total, WIDTH - MARGIN, y, 10.5, BLUE, true);
      for (const fragment of titleLines) {
        text(fragment, MARGIN, y, 10.5);
        y += 15;
      }
      for (const fragment of detailLines) {
        text(fragment, MARGIN, y, 9, MUTED);
        y += 12;
      }
      line(y - 3);
      y += 11;
    }

    function cover(snapshot) {
      newPage();
      paragraph('Отчёт по объекту', 12, 21, MUTED);
      paragraph(snapshot.project.name, 23, 30);
      if (snapshot.project.address) paragraph(snapshot.project.address, 11, 16, MUTED);
      paragraph('Статус: ' + snapshot.project.status, 11, 21, MUTED);
      y += 12;
      const cash = snapshot.cash;
      const accounting = snapshot.accounting;
      const received = accounting ? accounting.received_kopeks : cash.received_kopeks;
      const spent = accounting ? accounting.spent_kopeks : cash.company_spent_kopeks;
      const balance = accounting ? accounting.remaining_kopeks : cash.held_kopeks;
      const metrics = [['Поступило в бюджет', received], ['Потрачено из бюджета', spent], ['Остаток бюджета', balance]];
      const gap = 9;
      const box = (BODY - gap * 2) / 3;
      reserve(78);
      for (const [index, [label, value]] of metrics.entries()) {
        const x = MARGIN + index * (box + gap);
        const total = amount(value);
        const size = Math.min(15, 15 * (box - 22) / measure(clean(total), 15));
        commands.push('q ' + PALE + ' rg ' + coord(x) + ' ' + coord(HEIGHT - y - 51) + ' ' + coord(box) + ' 64 re f Q\n');
        text(label, x + 11, y + 6, 9, MUTED);
        text(total, x + 11, y + 31, Number(coord(size)), value < 0 ? DANGER : BLUE);
      }
      y += 75;
      heading('Гонорар ARHITTEK');
      if (accounting) {
        row('Начислено', '', accounting.fee_agreed_kopeks === null ? 'Сумма не указана' : amount(accounting.fee_agreed_kopeks));
        row('Выплачено', '', amount(accounting.fee_paid_kopeks));
        row('Осталось выплатить', '', accounting.fee_agreed_kopeks === null ? 'Сумма не указана' : amount(accounting.fee_remaining_kopeks));
        const excess = root.ARHITTEKClientPortal.feeExcess(accounting);
        if (excess > 0) row('Выплачено сверх начисленного', '', amount(excess));
        if (accounting.fee_from_budget_kopeks) row('На гонорар из бюджета', '', amount(accounting.fee_from_budget_kopeks));
      } else {
        row('Выделено из бюджета на гонорар', '', amount(cash.fee_allocated_kopeks));
      }
      if (cash.direct_paid_kopeks || cash.refunded_kopeks) {
        heading('Прямые оплаты и возвраты');
        if (cash.direct_paid_kopeks) row('Оплачено заказчиком напрямую', '', amount(cash.direct_paid_kopeks));
        if (cash.refunded_kopeks) row('Возвращено заказчику', '', amount(cash.refunded_kopeks));
      }
    }

    return {
      cover, heading, row,
      pageCount: () => pages.length,
      finish() {
        flushPage();
        pdf.object(1, '<< /Type /Catalog /Pages 2 0 R /Lang (ru-RU) >>');
        pdf.object(2, '<< /Type /Pages /Kids [' + pages.join(' ') + '] /Count ' + pages.length + ' >>');
        addFont(pdf, characters);
        return pdf.finish();
      }
    };
  }

  function* reportSections(snapshot) {
    const payments = entries => entries.map(entry => [entry.title, day(entry.date), amount(entry.amount_kopeks)]);
    const invoiceRow = entry => {
      const documentDay = entry.document_date_missing ? '—' : day(entry.date);
      const detail = ['Дата документа ' + documentDay, entry.number && '№ ' + entry.number, entry.kind,
        'Оплачено компанией: ' + amount(entry.company_paid_kopeks)];
      if (entry.created_on && (entry.document_date_missing || entry.created_on !== entry.date)) detail.push('Добавлено в приложение ' + day(entry.created_on));
      if (entry.direct_paid_kopeks) detail.push('Напрямую: ' + amount(entry.direct_paid_kopeks));
      if (entry.credit_kopeks) detail.push('Уменьшение: ' + amount(entry.credit_kopeks));
      if (entry.overpaid_kopeks) detail.push('Переплата: ' + amount(entry.overpaid_kopeks));
      return [entry.title, detail.filter(Boolean).join(' · '), amount(entry.net_amount_kopeks)];
    };
    yield ['Поступления', payments(snapshot.receipts)];
    yield ['Накладные', snapshot.invoices.filter(entry => entry.kind !== 'Работа').map(invoiceRow)];
    yield ['Работы по документам', snapshot.invoices.filter(entry => entry.kind === 'Работа').map(invoiceRow)];
    yield ['Другие оплаченные затраты', snapshot.other_costs.map(entry => [entry.title, day(entry.date), amount(entry.amount_kopeks)])];
    yield ['Работы по смете', snapshot.work_items.map(entry => {
      const dates = [['planned_date', 'План'], ['completed_at', 'Выполнено'],
        ['inspected_at', 'Проверено'], ['accepted_at', 'Принято']];
      const detail = [entry.zone, entry.quantity + ' ' + entry.unit + ' × ' + amount(entry.unit_price_kopeks), STATUS[entry.status]];
      for (const [key, label] of dates) if (entry[key]) detail.push(label + ': ' + day(entry[key]));
      return [entry.name, detail.filter(Boolean).join(' · '), amount(entry.amount_kopeks)];
    })];
    yield ['Этапы', snapshot.stages.map(entry => [
      entry.name,
      [STATUS[entry.status], entry.due_date && 'План: ' + day(entry.due_date),
        entry.completed_at && 'Завершён: ' + day(entry.completed_at)].filter(Boolean).join(' · '),
      ''
    ])];
    yield ['Возвраты', payments(snapshot.refunds)];
  }

  function fileName(name, generatedAt) {
    const safe = name.normalize('NFKC').replace(/[^\p{L}\p{N} _-]/gu, ' ').trim().replace(/\s+/g,'-');
    return 'ARHITTEK-' + (Array.from(safe).slice(0, 60).join('') || 'отчёт') + '-' + day(generatedAt).replace(/\./g, '-') + '.pdf';
  }

  async function download(snapshot, stillAuthorized = () => true) {
    if (!stillAuthorized()) return false;
    root.ARHITTEKClientPortal.validateSnapshot(snapshot);
    const pdf = pdfWriter();
    const layout = layoutReport(pdf, snapshot.generated_at);
    layout.cover(snapshot);
    let lastYield = 0;
    for (const [heading, rows] of reportSections(snapshot)) {
      if (!rows.length) continue;
      layout.heading(heading);
      for (const row of rows) {
        layout.row(...row);
        if (layout.pageCount() >= lastYield + 6) {
          await new Promise(resolve => root.setTimeout(resolve, 0));
          if (!stillAuthorized()) return false;
          lastYield = layout.pageCount();
        }
      }
    }
    if (!stillAuthorized()) return false;
    const url = root.URL.createObjectURL(layout.finish());
    const link = root.document.createElement('a');
    link.href = url;
    link.download = fileName(snapshot.project.name, snapshot.generated_at);
    root.document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      root.setTimeout(() => root.URL.revokeObjectURL(url), 30000);
    }
    return true;
  }

  /* Roboto Regular, copyright Google 2012. Subset of the studio report font.
     Apache-2.0 license: assets/roboto-license.txt. */
  const FONT = {
    box: [-479, -242, 1170, 943],
    ascent: 1048, descent: -271, capHeight: 711, length: 31520,
    glyphs: [
      [32,1,249], [33,2,263], [34,3,326], [35,4,623], [36,5,563], [37,6,731],
      [38,7,623], [39,8,175], [40,9,332], [41,10,335], [42,11,432], [43,12,567],
      [44,13,197], [45,14,274], [46,15,268], [47,16,415], [48,17,563], [49,18,563],
      [50,19,563], [51,20,563], [52,21,563], [53,22,563], [54,23,563], [55,24,563],
      [56,25,563], [57,26,563], [58,27,252], [59,28,256], [60,29,508], [61,30,563],
      [62,31,523], [63,32,476], [64,33,895], [65,34,647], [66,35,639], [67,36,633],
      [68,37,659], [69,38,584], [70,39,583], [71,40,682], [72,41,713], [73,42,283],
      [74,43,552], [75,44,643], [76,45,540], [77,46,878], [78,47,713], [79,48,682],
      [80,49,641], [81,50,682], [82,51,663], [83,52,624], [84,53,586], [85,54,677],
      [86,55,632], [87,56,883], [88,57,632], [89,58,610], [90,59,598], [91,60,270],
      [92,61,413], [93,62,270], [94,63,418], [95,64,455], [96,65,313], [97,66,550],
      [98,67,568], [99,68,531], [100,69,568], [101,70,529], [102,71,345], [103,72,568],
      [104,73,568], [105,74,252], [106,75,259], [107,76,513], [108,77,252], [109,78,874],
      [110,79,568], [111,80,568], [112,81,568], [113,82,568], [114,83,343], [115,84,523],
      [116,85,346], [117,86,568], [118,87,503], [119,88,757], [120,89,503], [121,90,503],
      [122,91,503], [123,92,340], [124,93,248], [125,94,340], [126,95,679], [160,96,249],
      [161,97,248], [162,98,548], [163,99,583], [164,100,711], [165,101,607], [166,102,244],
      [167,103,615], [168,104,499], [169,105,783], [170,106,448], [171,107,472], [172,108,555],
      [173,109,274], [174,110,783], [175,111,464], [176,112,373], [177,113,536], [178,114,424],
      [179,115,428], [180,116,319], [181,117,568], [182,118,491], [183,119,264], [184,120,249],
      [185,121,272], [186,122,456], [187,123,472], [188,124,779], [189,125,834], [190,126,870],
      [191,127,495], [192,128,647], [193,129,647], [194,130,647], [195,131,647], [196,132,647],
      [197,133,647], [198,134,938], [199,135,633], [200,136,584], [201,137,584], [202,138,584],
      [203,139,584], [204,140,283], [205,141,283], [206,142,283], [207,143,283], [208,144,673],
      [209,145,713], [210,146,682], [211,147,682], [212,148,682], [213,149,682], [214,150,682],
      [215,151,535], [216,152,682], [217,153,677], [218,154,677], [219,155,677], [220,156,677],
      [221,157,610], [222,158,590], [223,159,596], [224,160,550], [225,161,550], [226,162,550],
      [227,163,550], [228,164,550], [229,165,550], [230,166,844], [231,167,531], [232,168,529],
      [233,169,529], [234,170,529], [235,171,529], [236,172,251], [237,173,251], [238,174,251],
      [239,175,251], [240,176,587], [241,177,568], [242,178,568], [243,179,568], [244,180,568],
      [245,181,568], [246,182,568], [247,183,571], [248,184,568], [249,185,568], [250,186,568],
      [251,187,568], [252,188,568], [253,189,503], [254,190,579], [255,191,503], [1024,204,584],
      [1025,205,584], [1026,206,750], [1027,207,557], [1028,208,677], [1029,209,624], [1030,210,283],
      [1031,211,283], [1032,212,552], [1033,213,1075], [1034,214,1080], [1035,215,815], [1036,216,643],
      [1037,217,713], [1038,218,633], [1039,219,714], [1040,220,647], [1041,221,631], [1042,222,639],
      [1043,223,557], [1044,224,757], [1045,225,584], [1046,226,913], [1047,227,676], [1048,228,713],
      [1049,229,713], [1050,230,643], [1051,231,708], [1052,232,878], [1053,233,713], [1054,234,682],
      [1055,235,714], [1056,236,641], [1057,237,633], [1058,238,586], [1059,239,628], [1060,240,777],
      [1061,241,632], [1062,242,770], [1063,243,688], [1064,244,943], [1065,245,974], [1066,246,756],
      [1067,247,870], [1068,248,630], [1069,249,676], [1070,250,891], [1071,251,641], [1072,252,550],
      [1073,253,553], [1074,254,568], [1075,255,415], [1076,256,609], [1077,257,529], [1078,258,766],
      [1079,259,508], [1080,260,568], [1081,261,568], [1082,262,530], [1083,263,553], [1084,264,746],
      [1085,265,568], [1086,266,568], [1087,267,568], [1088,268,568], [1089,269,531], [1090,270,512],
      [1091,271,503], [1092,272,725], [1093,273,503], [1094,274,595], [1095,275,552], [1096,276,803],
      [1097,277,846], [1098,278,619], [1099,279,790], [1100,280,543], [1101,281,538], [1102,282,816],
      [1103,283,568], [1104,284,529], [1105,285,529], [1106,286,568], [1107,287,415], [1108,288,539],
      [1109,289,523], [1110,290,252], [1111,291,251], [1112,292,259], [1113,293,870], [1114,294,870],
      [1115,295,568], [1116,296,530], [1117,297,568], [1118,298,503], [1119,299,568], [1120,300,877],
      [1121,301,762], [1122,302,630], [1123,303,543], [1124,304,897], [1125,305,747], [1126,306,603],
      [1127,307,536], [1128,308,881], [1129,309,756], [1130,310,859], [1131,311,740], [1132,312,1136],
      [1133,313,986], [1134,314,518], [1135,315,481], [1136,316,691], [1137,317,703], [1138,318,682],
      [1139,319,569], [1140,320,632], [1141,321,503], [1142,322,632], [1143,323,503], [1144,324,1185],
      [1145,325,1071], [1146,326,682], [1147,327,568], [1148,328,874], [1149,329,762], [1150,330,878],
      [1151,331,762], [1152,332,652], [1153,333,537], [1154,334,626], [1155,335,569], [1156,336,590],
      [1157,337,384], [1158,338,414], [1160,339,1014], [1161,340,980], [1162,341,713], [1163,342,568],
      [1164,343,630], [1165,344,543], [1166,345,639], [1167,346,568], [1168,347,549], [1169,348,447],
      [1170,349,557], [1171,350,415], [1172,351,612], [1173,352,504], [1174,353,913], [1175,354,766],
      [1176,355,593], [1177,356,508], [1178,357,643], [1179,358,530], [1180,359,632], [1181,360,551],
      [1182,361,653], [1183,362,522], [1184,363,820], [1185,364,694], [1186,365,713], [1187,366,568],
      [1188,367,971], [1189,368,711], [1190,369,1025], [1191,370,872], [1192,371,741], [1193,372,605],
      [1194,373,633], [1195,374,531], [1196,375,586], [1197,376,512], [1198,377,610], [1199,378,503],
      [1200,379,610], [1201,380,503], [1202,381,632], [1203,382,503], [1204,383,902], [1205,384,697],
      [1206,385,688], [1207,386,552], [1208,387,683], [1209,388,553], [1210,389,683], [1211,390,553],
      [1212,391,849], [1213,392,593], [1214,393,776], [1215,394,593], [1216,395,283], [1217,396,913],
      [1218,397,766], [1219,398,632], [1220,399,547], [1221,400,708], [1222,401,553], [1223,402,713],
      [1224,403,568], [1225,404,713], [1226,405,568], [1227,406,688], [1228,407,552], [1229,408,878],
      [1230,409,746], [1231,410,283], [1232,411,647], [1233,412,550], [1234,413,647], [1235,414,550],
      [1236,415,938], [1237,416,844], [1238,417,584], [1239,418,529], [1240,419,696], [1241,420,532],
      [1242,421,696], [1243,422,532], [1244,423,824], [1245,424,719], [1246,425,676], [1247,426,539],
      [1248,427,583], [1249,428,583], [1250,429,713], [1251,430,568], [1252,431,713], [1253,432,568],
      [1254,433,682], [1255,434,568], [1256,435,682], [1257,436,569], [1258,437,682], [1259,438,569],
      [1260,439,676], [1261,440,538], [1262,441,628], [1263,442,503], [1264,443,628], [1265,444,503],
      [1266,445,628], [1267,446,503], [1268,447,688], [1269,448,552], [1270,449,557], [1271,450,415],
      [1272,451,870], [1273,452,790], [1274,453,593], [1275,454,411], [1276,455,632], [1277,456,503],
      [1278,457,632], [1279,458,503], [8470,462,1100],
    ],
    data:
      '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' +
      'h/K1dX1rT+vm1oHWodZDrCOtl1mvtt5qvd/6uPV569+tH1m/tTaoGqtaqDqqeqqGqqJUk1XZqueqjzbQpoZNbRtXm+4282yW26yx' +
      '2Waz3+aYzTl1E7W/upO6l3qoOlIdr05SL1Rnqx+oX6m/2gq2Sts6tm62bW0X2+bZ/mC7x7bI9rRtmZ1gZ23nYtfeLtJuvt16uyK7' +
      '83Z37avbu9kPsY+0j7ffYL/b/kktl1qNa7Wo1a5WQq0ttS7Wul3raa2/a1evbVO7Ve3A2t1qJ9ROrr299gsHzsHKwd6huUNbhyCH' +
      'UIcBDiMcIh1iHXIdbjjcc/hap04dXZ0+dWbW2VznrCPr2NYxyjHOcb/jM8evdRvU9azbv+6KujvrHqx7o+7Herb1GtfT1etcr0e9' +
      'WfWW1sup967e1/rW9bX1u9UfW39p/UP1/3BSOXV1indKdlrodNrpinMVZ6VzLWcX58bOYc7LnIucTztfcb7r/FnjoRmima/5SfO5' +
      'ga5B/wYzG2xrcNNF6dLFZZ7LSVel6zDXcNfxrltdH7gJbk3c/N06ufVyG+a22e1Vw94Nf274t7u3+3D3+e773E+5P3L/4MF7HGlk' +
      '28i1kW+jsEZLGh1thDyVng08AzwHeaZ6bvP8yfOE5wXPm56PPd81tmvcsnFY47mNtzQ+0/ha4/uNDU3sm3RoEtNE9Krt5erl7dXG' +
      'q6tXL69BXtO9Vnlt8drndcnrtVdZU0VT36ajm85puqTplWbWzeo282jm3axNs67NpjRb22xHswPN7nlbeNt41/f29G7uHegd6j3A' +
      'e7T3BO8Z3nO9F3uv9F7vvcv7qfc7b6StprXTarReWn9tlDZHu1G7W3tIW6K9pL2jfaT9S/vFh/Ox8nHwcfPx9mnj08Wnr89Inxif' +
      'BJ80n6U+a30KfY76XPC56fNYZ6nz1nXSDdJF6hJ0c3XLdbt1F3yr+fr6dpT4mVxhqdr2w2u2+sA4WlAGvnC91z7Tp94TKasMUZBs' +
      'DgssLekPMEgXtuq3w1VMKKfH2ulsZiJ/k4nE39uCCCYUbmbS4G5GYOOZOlw6EwJWME1hM0aDbYx1bC/Gikth4vA7v+BrJL5G48sP' +
      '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' +
      '9HoCNPKe6w=='
  };
  const GLYPHS = new Map(FONT.glyphs.map(([code, glyph, width]) => [code, [glyph, width]]));
  root.ARHITTEKCustomerReport = Object.freeze({ download });
})(typeof window !== 'undefined' ? window : globalThis);

