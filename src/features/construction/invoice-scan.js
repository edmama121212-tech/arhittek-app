// Read the selected attachment locally. Only reviewed description text goes into the invoice.
;(()=>{
  'use strict';
  // One line per row. Keep prices only when the printed columns agree or explicitly identify the unit price.
  function parseInvoiceItems(text) {
    const items = new Set();
    const unit = /^(?:шт(?:ук[аи]?)?|ед|кг|г|т|л|мл|мм|см|м[²³23]?|пог\.?м|м\.?п|кв\.?м|куб\.?м|уп(?:ак)?|пач|меш(?:ок)?|лист(?:а|ов)?|компл(?:ект)?|к-т|рул(?:он)?|пар[аы]?|кор|набор|час|ч|усл)\.?$/iu;
    const number = /^\d{1,9}(?:[.,]\d{1,4})?$/;
    const value = s => Number(s.replace(',', '.'));
    const money = tokens => {
      const raw = tokens.join(' ');
      if (!/^(?:\d{1,9}|\d{1,3}(?: \d{3}){1,2})(?:[.,]\d{1,2})?$/.test(raw)) return 0;
      return Math.round(value(raw.replace(/ /g, '')) * 100);
    };
    let table = false, priceOnly = false, unitFirst = false;
    function readPrice(qty, tokens, allowSingle) {
      if (!number.test(qty) || value(qty) <= 0 || tokens.length > 8) return 0;
      const explicit = tokens[0] === '×';
      if (explicit) tokens = tokens.slice(1);
      for (let split = 1; split < tokens.length; split++) {
        const price = money(tokens.slice(0, split));
        const total = money(tokens.slice(split + (tokens[split] === '=' ? 1 : 0)));
        if (price && total && Math.round(value(qty) * price) === total) return price;
      }
      return (explicit && allowSingle) || priceOnly ? money(tokens) : 0;
    }
    for (let row of String(text || '').split(/[\r\n]+/)) {
      row = row.replace(/[|¦]+/g, ' ').replace(/\s+/gu, ' ').trim();
      if (!row || row.length > 360) continue;
      if (/^(?:итого|всего|к оплате|подпись|отпустил|получил|груз получил|сумма прописью|общая сумма|общая стоимость|сумма к оплате)/i.test(row)) {
        table = priceOnly = unitFirst = false;
        continue;
      }
      if (/наименован|(?:товар|материал).*кол-?во|кол(?:-?во|ичество).*цена/i.test(row)) {
        table = true;
        priceOnly = /кол.*цена/i.test(row) && !/сумм|стоимость|всего|итог/i.test(row);
        unitFirst = /ед\S*.*кол/i.test(row);
        continue;
      }
      if (/[@%]|\d{10}|\+7\s*\(|\d\d[./-]\d\d[./-]\d{2}/.test(row)) continue;
      const numbered = /^№?\d{1,4}[.)]?\s+/.test(row);
      row = row.replace(/^№?\d{1,4}[.)]?\s+/, '').replace(/^\d{5,9} +(?=[а-яёa-z])/i, '');
      if (/^(?:ооо|ип|ао|инн|кпп|бик|банк|сч[её]т|накладная|поставщик|продавец|покупатель|заказчик|грузоотправитель|грузополучатель|адрес|тел(?:ефон)?|кассир|менеджер|ндс|без ндс|скидка|сумма|оплата|наличными|сдача|в т\.ч\.|в том числе|дата|код|артикул|цена|количество|товары|номер|подытог|итог|итого|всего)(?=$|[\s:.,№])/i.test(row)) continue;
      const parts = row.replace(/(?:₽|руб(?:лей)?\.?)(?=\s|$)/gi, ' ')
        .replace(/(\d)\s*[xх×*]\s*(?=\d)|(?:^| )(?:[xх×*]|по)(?= |\d)|[×*](?=\d)/gi, '$1 × ')
        .replace(/=/g, ' = ')
        .replace(/(кв|куб|пог)\.? м(?=\s)/gi, '$1.м')
        .replace(/(?:^| )(\d+(?:[.,]\d+)?)(шт|кг|м[²³23]?|л|уп|меш)\.?(?= |$)/gi, ' $1 $2')
        .trim().split(/\s+/);
      let tail = parts.length;
      while (tail && (number.test(parts[tail-1]) || ['×', '='].includes(parts[tail-1]))) tail--;
      const hasUnit = tail > 1 && unit.test(parts[tail-1]);
      let end = hasUnit ? tail-1 : tail;
      let detail = '';
      const options = [];
      const beforeUnit = hasUnit && number.test(parts[tail-2]);
      if (beforeUnit) {
        end = tail-2;
        options.push([end, parts[end], tail, parts[tail-1]]);
        if (/^\d{3}$/.test(parts[end]) && /^\d{1,3}$/.test(parts[end-1])) {
          options.push([end-1, parts[end-1]+parts[end], tail, parts[tail-1]]);
        }
      }
      if (hasUnit && (!beforeUnit || unitFirst)) options.unshift([tail-1, parts[tail], tail+1, parts[tail-1]]);
      // A package size such as «25 кг» can be part of the name before a unitless quantity.
      if (!hasUnit || beforeUnit) for (let i = tail; i < Math.min(tail+5, parts.length-1); i++) {
        if (number.test(parts[i]) && parts[i-1] !== '×' && (table || parts.length-i >= 3)) options.push([i, parts[i], i+1, '']);
      }
      for (const [nameEnd, qty, firstPrice, rawUnit] of options) {
        const price = readPrice(qty, parts.slice(firstPrice), rawUnit || /₽|руб/i.test(row));
        if (!price) continue;
        const label = rawUnit.toLowerCase().replace(/\.$/, '').replace(/^м2$/, 'м²').replace(/^м3$/, 'м³')
          .replace(/^штук[аи]?$/, 'шт');
        const u = label.replace(/^лист(а|ов)$/, 'лист');
        detail = ' — ' + qty.replace('.', ',') + (label ? ' '+label : '') + ' × ' +
          (price / 100).toFixed(2).replace('.', ',') + ' ₽' + (u ? '/'+u : '');
        end = nameEnd;
        break;
      }
      if (!detail && !(hasUnit && tail < parts.length) && !(table && numbered)) continue;
      if (!detail && tail === parts.length) end = tail;
      const name = parts.slice(0, end).join(' ').replace(/[,:;–—-]+$/, '').trim();
      if (/[а-яёa-z]{2}/i.test(name) && name.length <= 160 && !/[=×]$/.test(name)) items.add(name + detail);
    }
    return [...items];
  }

  const base='https://cdn.jsdelivr.net/npm/pdfjs-dist@6.4.299/';
  async function read(file,signal){
    const job={shouldStop:()=>signal.aborted};
    let worker,loading,render;
    const items=new Set();
    let partial=false;
    const check=()=>{if(signal.aborted)throw new DOMException('Отменено','AbortError');};
    const release=()=>{
      render?.cancel();
      worker?.terminate().catch(()=>{});
      loading?.destroy().catch(()=>{});
      worker=loading=render=null;
    };
    signal.addEventListener('abort',release,{once:true});
    function collect(text){
      const rows=parseInvoiceItems(text);
      rows.forEach(row=>items.add(row));
      return rows.length;
    }
    async function recognize(canvas){
      try{
        check();
        if(!worker){
          await loadTesseractScript();
          check();
          worker=await window.Tesseract.createWorker('rus',window.Tesseract.OEM.LSTM_ONLY,{errorHandler:()=>{}});
          check();
          await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
        }
        check();
        async function rowsFrom(image){
          const {data}=await worker.recognize(image,{}, {text:true,blocks:true});
          check();
          const lines=CatalogOcr.lines(CatalogOcr.words(data));
          return parseInvoiceItems(lines.length?lines.join('\n'):data.text);
        }
        let rows=await rowsFrom(canvas);
        // A single misread digit can invalidate a line. Retry at another resolution.
        // Never infer a price from a total or replace a validated price.
        if(!rows.length||rows.some(row=>!row.includes(' ₽'))){
          const small=document.createElement('canvas');
          small.width=Math.max(1,Math.round(canvas.width*.72));
          small.height=Math.max(1,Math.round(canvas.height*.72));
          try{
            small.getContext('2d').drawImage(canvas,0,0,small.width,small.height);
            const retry=await rowsFrom(small);
            rows=rows.length?rows.map(row=>{
              if(row.includes(' ₽'))return row;
              const matches=retry.filter(item=>item.startsWith(row+' — ')&&item.includes(' ₽'));
              return matches.length===1?matches[0]:row;
            }):retry;
          }finally{small.width=small.height=0;}
        }
        rows.forEach(row=>items.add(row));
      }finally{canvas.width=canvas.height=0;}
    }
    async function pageItems(page,pdfjs){
      const content=await CatalogPdfImport.readTextContent(page,job);
      check();
      const tokens=CatalogPdfImport.pdfItems(pdfjs,page,content);
      if(collect(CatalogOcr.lines(tokens).join('\n')))return;
      // Scans can have a text header but no searchable rows.
      const size=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(4,2600/Math.max(size.width,size.height))});
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);
      canvas.height=Math.ceil(viewport.height);
      render=page.render({canvasContext:canvas.getContext('2d'),viewport});
      await render.promise;
      render=null;
      await recognize(canvas);
    }
    try{
      check();
      if(invoiceDocumentType(file.name)==='application/pdf'){
        const pdfjs=await import(base+'legacy/build/pdf.min.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc=base+'legacy/build/pdf.worker.min.mjs';
        const data=new Uint8Array(await file.arrayBuffer());
        check();
        loading=pdfjs.getDocument({data,isEvalSupported:false,enableXfa:false,standardFontDataUrl:base+'standard_fonts/',cMapUrl:base+'cmaps/',cMapPacked:true});
        loading.onPassword=()=>{loading?.destroy().catch(()=>{});};
        const pdf=await loading.promise;
        for(let i=1;i<=pdf.numPages;i++){
          check();
          const page=await pdf.getPage(i);
          const before=items.size;
          try{await pageItems(page,pdfjs);}catch(_){check();partial=true;}
          finally{page.cleanup();}
          if(items.size===before)partial=true;
        }
      }else{
        await recognize(await preprocessForOcr(file));
      }
      check();
      return {items:[...items],partial};
    }finally{
      signal.removeEventListener('abort',release);
      release();
    }
  }
  window.InvoiceScan={read,parseInvoiceItems};
})();
