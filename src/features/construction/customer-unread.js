/* Owner-only counters for questions in construction objects. */
(() => {
  'use strict';

  const destinationParameter = 'customer-comments';
  const refreshInterval = 30_000;
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  let scope = null;
  let landing = new URL(location.href).searchParams.get(destinationParameter);
  let discussion = null;

  function sessionScope() {
    const owner = isOwner() && session?.token ? session : null;
    if (scope?.token === owner?.token && scope?.employeeId === owner?.employeeId) return scope;
    if (scope) clearTimeout(scope.readTimer);
    discussion = null;
    scope = owner ? { token: owner.token, employeeId: owner.employeeId, counts: new Map(), acknowledged: new Map(),
      pending: new Map(), writing: false, readRetryAt: 0, revision: 0, aggregates: 0, lastRefresh: -Infinity } : null;
    draw(scope?.counts);
    return scope;
  }

  function paintNumber(element, count) {
    const value = count > 99 ? '99+' : String(count);
    element.hidden = count === 0;
    element.textContent = count ? value : '';
    if (count) element.setAttribute('aria-label', `Непрочитанные сообщения заказчиков — ${count}`);
    else element.removeAttribute('aria-label');
  }

  function draw(counts) {
    const total = counts ? [...counts.values()].reduce((sum, count) => sum + count, 0) : 0;
    const badge = document.querySelector('[data-customer-unread-total]');
    if (badge) paintNumber(badge, total);
    for (const element of document.querySelectorAll('[data-customer-unread-project]')) {
      paintNumber(element, counts?.get(element.dataset.customerUnreadProject) || 0);
    }
  }

  function available() {
    return !document.hidden && navigator.onLine !== false;
  }

  function parseCount(row) {
    if (row?.unread_count === null || row?.unread_count === undefined) return null;
    const count = Number(row?.unread_count);
    return Number.isSafeInteger(count) && count >= 0 ? count : null;
  }

  async function refresh(force = true) {
    const owner = sessionScope();
    if (!owner || !available() || !state.financialDataReady) return;
    if (owner.refreshing) {
      if (force) owner.refreshAgain = true;
      return owner.refreshing;
    }
    if (!force && Date.now() - owner.lastRefresh < refreshInterval) return;
    owner.lastRefresh = Date.now();
    const revision = owner.revision;
    owner.refreshing = (async () => {
      try {
        const result = await sb.rpc('list_construction_client_unread');
        if (sessionScope() !== owner || result.error || !Array.isArray(result.data)) return;
        if (owner.revision !== revision) {
          owner.refreshAgain = true;
          return;
        }
        const next = new Map();
        for (const row of result.data) {
          const count = parseCount(row);
          if (count && canAccessConstructionProject(row.project_id)) next.set(row.project_id, count);
        }
        const opened = discussion;
        owner.counts = next;
        owner.aggregates++;
        draw(next);
        if (opened?.isCurrent() && (next.get(opened.projectId) || 0) > 0) opened.reload();
      } catch (_) {
        // The last confirmed counts stay visible through a connection loss.
      }
    })();
    try { await owner.refreshing; }
    finally {
      owner.refreshing = null;
      if (sessionScope() === owner && owner.refreshAgain) {
        owner.refreshAgain = false;
        void refresh();
      }
    }
  }

  function scheduleRead(owner, delay = 250) {
    if (!owner.pending.size || owner.readTimer || owner.writing || !available()) return;
    owner.readTimer = setTimeout(() => {
      owner.readTimer = null;
      void writeRead(owner);
    }, Math.max(delay, owner.readRetryAt - Date.now()));
  }

  async function writeRead(owner) {
    if (sessionScope() !== owner || !available() || owner.writing) return;
    owner.writing = true;
    try {
      for (const [projectId, seen] of owner.pending) {
        if (!available() || sessionScope() !== owner) return;
        if (!canAccessConstructionProject(projectId)) {
          owner.pending.delete(projectId);
          continue;
        }
        const group = [...seen].slice(0, 1000);
        if (!group.length) continue;
        const aggregates = owner.aggregates;
        const result = await sb.rpc('mark_construction_client_comments_read', {
          p_project_id: projectId, p_message_ids: group,
        });
        if (sessionScope() !== owner) return;
        const row = Array.isArray(result.data) ? result.data[0] : result.data;
        const count = parseCount(row);
        if (result.error || row?.project_id !== projectId || count === null) throw new Error('Unconfirmed read receipt');
        const acknowledged = owner.acknowledged.get(projectId) || new Set();
        for (const id of group) { seen.delete(id); acknowledged.add(id); }
        owner.acknowledged.set(projectId, acknowledged);
        if (!seen.size) owner.pending.delete(projectId);
        if (count) owner.counts.set(projectId, count);
        else owner.counts.delete(projectId);
        owner.revision++;
        draw(owner.counts);
        if (owner.aggregates !== aggregates) void refresh();
      }
    } catch (_) {
      // Exact message IDs can be retried safely after reconnecting.
      owner.readRetryAt = Date.now() + refreshInterval;
    } finally {
      owner.writing = false;
    }
    scheduleRead(owner);
  }

  function seen(projectId, ids) {
    const owner = sessionScope();
    if (!owner || !available() || !canAccessConstructionProject(projectId)) return;
    const pending = owner.pending.get(projectId) || new Set();
    const acknowledged = owner.acknowledged.get(projectId);
    for (const id of ids) {
      if (typeof id === 'string' && uuid.test(id) && !acknowledged?.has(id)) pending.add(id);
    }
    if (!pending.size) return;
    owner.pending.set(projectId, pending);
    scheduleRead(owner);
  }

  function openLanding() {
    if (landing === null || document.readyState === 'loading' || !hasVerifiedAccess()) return;
    const projectId = landing;
    landing = null;
    const url = new URL(location.href);
    url.searchParams.delete(destinationParameter);
    history.replaceState(history.state, '', url);
    const owner = sessionScope();
    if (!owner || !uuid.test(projectId) || !canAccessConstructionProject(projectId)) return;
    owner.destination = projectId;
    openObjectView(projectId);
  }

  function bindDiscussion(projectId, details, isCurrent, reload) {
    const owner = sessionScope();
    if (!owner || !isCurrent()) return;
    discussion = { projectId, isCurrent: () => details.open && isCurrent(), reload };
    draw(owner.counts);
    if (owner.destination !== projectId) return;
    owner.destination = null;
    details.open = true;
    const summary = details.querySelector('summary');
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function update(force = false) {
    const owner = sessionScope();
    if (!owner) return;
    scheduleRead(owner);
    void refresh(force);
  }

  new MutationObserver(() => { sessionScope(); }).observe(document.documentElement,
    { attributes: true, attributeFilter: ['data-access'] });
  window.addEventListener('arhittek-data-ready', () => {
    update();
    queueMicrotask(openLanding);
  });
  document.addEventListener('DOMContentLoaded', () => {
    if (!state.financialDataReady) return;
    update();
    queueMicrotask(openLanding);
  }, { once: true });
  document.addEventListener('visibilitychange', () => { if (available()) update(true); });
  window.addEventListener('focus', () => update());
  window.addEventListener('online', () => update(true));
  setInterval(update, refreshInterval);
  window.ARHITTEKCustomerUnread = { refresh, seen, bindDiscussion, paint: () => draw(sessionScope()?.counts),
    hasLanding: () => isOwner() && uuid.test(landing || '') && canAccessConstructionProject(landing) };
})();
