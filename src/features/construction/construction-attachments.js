/* Owner export of the original files attached to one construction object. */
(() => {
  'use strict';

  const zipLimit = 0xfffffffe;
  const entryLimit = 0xfffe;
  const archiveSizeError = 'Файлы превышают предел одного ZIP-архива (4 ГБ). Скачайте вложения по отдельности.';
  const prepared = new WeakMap();
  const encoder = new TextEncoder();
  const zipUtf8 = 0x0800;
  const extensions = {
    'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif', 'image/avif': 'avif',
    'image/bmp': 'bmp', 'image/tiff': 'tiff'
  };
  const allowedExtensions = new Set([...Object.values(extensions), 'jpeg', 'tif']);
  const crcTable = Uint32Array.from({length: 256}, (_, index) => {
    let crc = index;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    return crc;
  });

  function assertScope(projectId, actor) {
    if (!isOwner() || !actor?.token || currentObjectId !== projectId ||
        !document.getElementById('view-object')?.classList.contains('active') ||
        !canAccessConstructionProject(projectId, actor)) {
      throw new Error('Откройте карточку объекта под учётной записью владельца.');
    }
  }

  function readableName(value) {
    return [...String(value ?? '').normalize('NFKC').replace(/[<>:"/\\|?*\p{C}]/gu, ' ')
      .replace(/\s+/g, ' ').trim()].slice(0, 72).join('').replace(/^[. ]+|[. ]+$/g, '');
  }

  function checkedSource(value, projectId) {
    const origin = new URL(SUPABASE_URL).origin;
    const match = value.startsWith(origin + '/') && value.slice(origin.length).match(
      /^\/storage\/v1\/object\/(public|authenticated)\/(construction-documents|expense-photos)\/([^?#]+)$/
    );
    if (!match || /%2f|%5c/i.test(match[3]) || (match[2] === 'expense-photos' && match[1] !== 'public')) {
      throw new Error('Адрес файла не относится к хранилищу объекта.');
    }
    const path = decodeURIComponent(match[3]);
    const segments = path.split('/');
    if (segments.length < 2 || segments[0] !== projectId ||
        segments.some(segment => !segment || segment === '.' || segment === '..' || /[%\\\p{Cc}]/u.test(segment))) {
      throw new Error('Файл находится за пределами хранилища объекта.');
    }
    return {origin, bucket: match[2], path, url: value};
  }

  async function attachmentRows(table, projectId, assertCurrent) {
    const result = await fetchAllRows(() => {
      assertCurrent();
      return sb.from(table).select('*', {count: 'exact'}).eq('project_id', projectId).not('photo_url', 'is', null);
    });
    assertCurrent();
    if (result.error || result.truncated || result.count !== result.data?.length) {
      throw new Error('Не удалось загрузить полный список файлов объекта. Повторите попытку.');
    }
    return result.data.filter(row => row.project_id === projectId && !row.deleted_at &&
      typeof row.photo_url === 'string' && row.photo_url.trim());
  }

  async function readFile(source, remainingBytes, assertCurrent) {
    let url = source.url;
    if (source.bucket === 'construction-documents') {
      url = await ARHITTEKConstructionOperations.imageUrl(url);
      assertCurrent();
      const signed = new URL(url);
      const signedPath = '/storage/v1/object/sign/construction-documents/' + source.path;
      if (signed.origin !== source.origin || decodeURIComponent(signed.pathname) !== signedPath || !signed.searchParams.get('token')) {
        throw new Error('Хранилище вернуло некорректный адрес файла.');
      }
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    let reader;
    try {
      const response = await fetch(url, {signal: controller.signal, cache: 'no-store', credentials: 'omit',
        redirect: 'error', referrerPolicy: 'no-referrer'});
      assertCurrent();
      const mediaType = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      if (!response.ok || ['text/html', 'application/json'].includes(mediaType)) {
        throw new Error('Не удалось получить оригинал файла.');
      }
      if (Number(response.headers.get('Content-Length')) > remainingBytes) throw new Error(archiveSizeError);
      const blob = await response.blob();
      assertCurrent();
      if (!blob.size) throw new Error('Оригинал файла пуст.');
      if (blob.size > remainingBytes) throw new Error(archiveSizeError);
      reader = blob.stream().getReader();
      let crc = 0xffffffff;
      while (true) {
        const {value, done} = await reader.read();
        assertCurrent();
        if (done) break;
        for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]) & 0xff] ^ (crc >>> 8);
      }
      const pathExtension = source.path.split('.').pop().toLowerCase();
      const extension = Object.hasOwn(extensions, mediaType)
        ? extensions[mediaType] : allowedExtensions.has(pathExtension) ? pathExtension : 'bin';
      return {blob, crc: (crc ^ 0xffffffff) >>> 0, extension};
    } finally {
      clearTimeout(timeout);
      controller.abort();
      reader?.releaseLock();
    }
  }

  // ZIP32 with stored entries preserves PDF and image bytes and avoids copies
  // of the entire archive in the JavaScript heap.
  function zipHeader(length, signature) {
    const buffer = new ArrayBuffer(length);
    const view = new DataView(buffer);
    view.setUint32(0, signature, true);
    return view;
  }

  function zipEntry(name, file, offset) {
    const filename = encoder.encode(name);
    const local = zipHeader(30, 0x04034b50);
    local.setUint16(4, 20, true);
    local.setUint16(6, zipUtf8, true);
    local.setUint16(12, 33, true); // MS-DOS date 1980-01-01.
    local.setUint32(14, file.crc, true);
    local.setUint32(18, file.blob.size, true);
    local.setUint32(22, file.blob.size, true);
    local.setUint16(26, filename.length, true);

    const directory = zipHeader(46, 0x02014b50);
    directory.setUint16(4, 20, true);
    new Uint8Array(directory.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
    directory.setUint32(42, offset, true);
    return {filename, local: local.buffer, directory: directory.buffer};
  }

  async function prepareArchive(projectId) {
    const actor = {employeeId: session?.employeeId, token: session?.token, isAdmin: !!session?.isAdmin};
    const assertCurrent = () => assertScope(projectId, actor);
    assertCurrent();
    const [invoices, photos] = await Promise.all([
      attachmentRows('invoices', projectId, assertCurrent),
      attachmentRows('expense_photos', projectId, assertCurrent)
    ]);
    assertCurrent();
    const attachments = [...invoices.map(row => ({
      row, folder: row.item_type === 'Работа' ? 'Работы' : 'Накладные',
      label: readableName(row.number), date: row.invoice_date
    })), ...photos.map(row => ({row, folder: 'Фото объекта', label: '', date: row.entry_date}))];
    if (!attachments.length) throw new Error('На этом объекте пока нет загруженных файлов.');
    if (attachments.length > entryLimit) throw new Error('Слишком много файлов для одного архива.');

    const archiveName = 'Файлы — ' + (readableName(state.projects.find(row => row.id === projectId)?.name) || 'объект') + '.zip';
    const parts = [], directory = [], seen = new Set();
    let offset = 0;
    let directorySize = 0;
    for (const attachment of attachments) {
      const index = seen.size + 1;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(attachment.date) ? attachment.date : '';
      const label = [String(index).padStart(3, '0'), day, attachment.label].filter(Boolean).join(' — ');
      let file;
      try {
        const source = checkedSource(attachment.row.photo_url, projectId);
        const key = source.bucket + '/' + source.path;
        if (seen.has(key)) continue;
        assertCurrent();
        file = await readFile(source, zipLimit - offset - directorySize - 22, assertCurrent);
        assertCurrent();
        seen.add(key);
      } catch (error) {
        assertCurrent();
        if (error?.message === archiveSizeError) throw error;
        throw new Error('Не удалось загрузить файл №' + index + ' из раздела «' + attachment.folder +
          '». Архив не создан. Проверьте, открывается ли вложение в карточке объекта.');
      }
      const name = attachment.folder + '/' + label + '.' + file.extension;
      const entry = zipEntry(name, file, offset);
      parts.push(entry.local, entry.filename, file.blob);
      directory.push(entry.directory, entry.filename);
      offset += entry.local.byteLength + entry.filename.length + file.blob.size;
      directorySize += entry.directory.byteLength + entry.filename.length;
      if (offset + directorySize + 22 > zipLimit) throw new Error(archiveSizeError);
    }
    const end = zipHeader(22, 0x06054b50);
    end.setUint16(8, seen.size, true);
    end.setUint16(10, seen.size, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    assertCurrent();
    const archive = new File([...parts, ...directory, end.buffer], archiveName, {type: 'application/zip'});
    prepared.set(archive, {projectId, actor});
    return archive;
  }

  function checkArchive(projectId, file) {
    const scope = prepared.get(file);
    if (!scope || scope.projectId !== projectId) throw new Error('Подготовьте архив этого объекта.');
    assertScope(projectId, scope.actor);
  }

  function downloadArchive(projectId, file) {
    checkArchive(projectId, file);
    const href = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.download = file.name;
    anchor.href = href;
    document.body.append(anchor);
    try { anchor.click(); }
    finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    }
  }

  async function shareArchive(projectId, file) {
    checkArchive(projectId, file);
    const data = {files: [file]};
    if (!navigator.share || !navigator.canShare?.(data)) return false;
    await navigator.share(data);
    return true;
  }

  window.ARHITTEKConstructionAttachments = {prepareArchive, downloadArchive, shareArchive};
})();
