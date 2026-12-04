// This module receives the reader's validated snapshot and scoped API only.
(() => {
  const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const time = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Europe/Moscow'
  });

  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value) element.textContent = value;
    return element;
  }

  function button(value, className) {
    const element = node('button', className, value);
    element.type = 'button';
    return element;
  }

  function validBody(body) {
    return typeof body === 'string' && body.trim().length > 0 && [...body].length <= 2000 &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body);
  }

  function validRow(row) {
    return row && UUID.test(row.id) && (row.invoice_id === null || UUID.test(row.invoice_id)) &&
      (row.role === 'customer' || row.role === 'company') && validBody(row.body) &&
      typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at));
  }

  function mount({container,snapshot,call,onDenied}) {
    const root = node('div', 'customer-discussion');
    const bar = node('div', 'discussion-bar');
    const subject = node('h3', 'discussion-subject');
    const back = button('Все вопросы', 'button secondary');
    const refresh = button('Обновить', 'button secondary');
    const list = node('ol', 'discussion-thread');
    const empty = node('p', 'empty', 'Здесь появятся вопросы и ответы по объекту.');
    const form = node('form', 'discussion-form');
    const label = node('label', '', 'Ваш вопрос');
    const input = node('textarea');
    const send = node('button', 'button', 'Отправить');
    const status = node('p', 'discussion-status');
    const drafts = new Map(), messages = new Map();
    let invoices = new Map(), invoiceId = null, active = true, loading = false, sending = false;

    input.id = 'client-question-body';
    input.required = true;
    input.rows = 3;
    input.maxLength = 4000;
    label.htmlFor = input.id;
    send.type = 'submit';
    status.setAttribute('role','status');
    list.setAttribute('aria-label','Переписка с ARHITTEK');
    bar.append(subject,back,refresh);
    form.append(label,input,send,status);
    root.append(bar,list,empty,form);
    container.replaceChildren(root);

    function draft() {
      if (!drafts.has(invoiceId)) drafts.set(invoiceId, {text:'',attempt:null});
      return drafts.get(invoiceId);
    }

    function invoiceLabel(id) {
      const invoice = invoices.get(id);
      if (invoice?.number) return 'Накладная № ' + invoice.number;
      return invoice?.title || 'Накладная';
    }

    function renderMessages() {
      const rows = [...messages.values()].filter(row => invoiceId === null || row.invoice_id === invoiceId);
      rows.sort((a,b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
      const batch = document.createDocumentFragment();
      for (const row of rows) {
        const item = node('li', 'discussion-message discussion-message-' + row.role);
        const meta = node('div', 'discussion-message-meta');
        const timestamp = node('time', '', time.format(new Date(row.created_at)));
        timestamp.dateTime = row.created_at;
        meta.append(node('strong', '', row.role === 'customer' ? 'Вы' : 'ARHITTEK'),timestamp);
        if (row.invoice_id && invoiceId === null) meta.append(node('span', '', invoiceLabel(row.invoice_id)));
        item.append(meta,node('p', 'discussion-message-body', row.body));
        batch.append(item);
      }
      list.replaceChildren(batch);
      list.hidden = rows.length === 0;
      empty.hidden = rows.length > 0;
      empty.textContent = loading ? 'Загружаем переписку…' : invoiceId ?
        'Вопросов по этой накладной пока нет.' : 'Здесь появятся вопросы и ответы по объекту.';
    }

    function showContext() {
      subject.textContent = invoiceId === null ? '' : invoiceLabel(invoiceId);
      subject.hidden = invoiceId === null;
      back.hidden = invoiceId === null;
      label.textContent = invoiceId === null ? 'Вопрос по объекту' : 'Вопрос по накладной';
      input.value = draft().text;
      status.textContent = '';
      renderMessages();
    }

    function update(current) {
      if (!active) return;
      invoices = new Map(current.invoices.map(invoice => [invoice.id,invoice]));
      if (invoiceId !== null && !invoices.has(invoiceId)) {
        invoiceId = null;
        showContext();
      } else {
        if (invoiceId !== null) subject.textContent = invoiceLabel(invoiceId);
        renderMessages();
      }
    }

    async function access(endpoint, body) {
      const response = await call(endpoint,body);
      if ([401,403,404].includes(response?.status)) throw Object.assign(new Error(),{denied:true});
      if (!response?.ok) throw new Error();
      return response.json();
    }

    async function load() {
      if (!active || loading) return;
      loading = true;
      refresh.disabled = true;
      renderMessages();
      try {
        const rows = await access('discussion',{});
        if (!active) return;
        if (!Array.isArray(rows) || rows.length > 1000 || !rows.every(validRow)) throw new Error();
        for (const row of rows) messages.set(row.id,row);
      } catch (error) {
        if (!active) return;
        if (error?.denied) onDenied();
        else status.textContent = 'Не удалось загрузить переписку. Нажмите «Обновить».';
      } finally {
        loading = false;
        if (active) {
          refresh.disabled = false;
          renderMessages();
        }
      }
    }

    input.addEventListener('input', () => { draft().text = input.value; });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!active || sending) return;
      const owner = draft();
      owner.text = input.value;
      const body = owner.text.trim(), selected = invoiceId;
      if (!validBody(body)) { status.textContent = 'Укажите сообщение длиной до 2 000 символов.'; return; }
      if (selected !== null && !invoices.has(selected)) return;
      if (owner.attempt?.body !== body) owner.attempt = {id:crypto.randomUUID(),body};
      const messageId = owner.attempt.id;
      sending = true;
      send.disabled = true;
      status.textContent = 'Отправляем…';
      try {
        const row = await access('message',{message_id:messageId,body,invoice_id:selected});
        if (!active) return;
        if (!validRow(row) || row.id !== messageId || row.invoice_id !== selected || row.role !== 'customer' || row.body !== body) throw new Error();
        messages.set(row.id,row);
        owner.attempt = null;
        if (owner.text.trim() === body) owner.text = '';
        if (selected === invoiceId) {
          input.value = owner.text;
          status.textContent = 'Сообщение отправлено.';
        }
        renderMessages();
      } catch (error) {
        if (!active) return;
        if (error?.denied) onDenied();
        else if (selected === invoiceId) status.textContent = 'Не удалось отправить. Черновик сохранён в форме.';
      } finally {
        sending = false;
        if (active) send.disabled = false;
      }
    });

    back.addEventListener('click', () => { invoiceId = null; showContext(); });
    refresh.addEventListener('click', () => { status.textContent = ''; load(); });
    update(snapshot);
    showContext();
    load();

    return {
      openInvoice(id) {
        if (!active || !invoices.has(id)) return false;
        invoiceId = id;
        showContext();
        input.focus();
        return true;
      },
      update(current) { update(current); load(); },
      dispose() {
        active = false;
        drafts.clear();
        messages.clear();
        invoices.clear();
        root.remove();
      }
    };
  }

  window.ARHITTEKCustomerDiscussion = Object.freeze({mount});
})();
