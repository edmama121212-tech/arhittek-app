/* The planner is a same-origin view. Keep the employee token, database connection
   and access checks here, never in the frame URL or the saved schedule. */
;(() => {
  'use strict';
  if (typeof document === 'undefined' || window.ARHITTEKSchedule) return;
  const entry = document.getElementById('objScheduleBtn');
  if (!entry) return;
  let active = null;
  const expired = () => session?.createdAt && Date.now() >= Number(session.createdAt) + 30 * 86400000;
  const complete = p => findStatus(p.status_id)?.name === 'Завершён';
  const permissionError = () => Object.assign(new Error('Доступ к графику изменился.'), {code:'42501'});
  const invalid = () => Object.assign(new Error('Не удалось подтвердить данные графика.'), {code:'SCHEDULE_DATA'});
  const forbidden = e => ['42501','28000','PGRST301','PGRST302','PGRST303'].includes(e?.code) ||
    [401,403].includes(e?.status);

  function projectInfo(p) {
    const own = (state.projectStages || []).filter(s => s.project_id === p.id && !s.deleted_at)
      .sort((a,b) => a.sort_order - b.sort_order || String(a.created_at).localeCompare(String(b.created_at)));
    const phases = [], seen = new Set();
    for (const raw of [...own.map(s => s.name), ...window.ARHITTEKConstructionWorkflow.names]) {
      const name = String(raw || '').trim().replace(/\s+/g,' ');
      const key = name.toLowerCase().replace(/ё/g,'е');
      if (key && !seen.has(key)) { seen.add(key); phases.push(name); }
    }
    return Object.freeze({id:p.id, name:p.name || 'Объект без названия', phases:Object.freeze(phases), completed:complete(p)});
  }

  function current(ctx) {
    if (active !== ctx || !ctx.dialog.open || !ctx.view.classList.contains('active') ||
        !hasVerifiedAccess() || expired() || !canSeeConstruction() ||
        currentObjectId !== ctx.projectId) return false;
    return ctx.projects.every(p => canAccessConstructionProject(p.id, ctx.actor));
  }

  const routeChanged = () => window.dispatchEvent(new Event('arhittek-schedule-route'));
  function routeState() {
    if (!active || !current(active)) return null;
    // Keep the intended route while the frame is loading or retrying.
    const ctx = active;
    try {
      const view = ctx.ready && ctx.frame.contentWindow?.scheduleRouteState?.();
      if (view) ctx.route = view;
    } catch (_) {}
    return {projectId:ctx.projectId,view:ctx.route || null};
  }

  function dispose(ctx, restore = true, notify = true) {
    if (!ctx || active !== ctx) return;
    const focusBack = restore && ctx.view.classList.contains('active') && hasVerifiedAccess() &&
      currentObjectId === ctx.projectId;
    active = null;
    clearTimeout(ctx.timeout);
    clearInterval(ctx.timer);
    ctx.observer.disconnect();
    window.visualViewport?.removeEventListener('resize', ctx.size);
    ctx.frame.remove();
    if (ctx.dialog.open) ctx.dialog.close();
    ctx.dialog.remove();
    if (focusBack) entry.focus({preventScroll:true});
    if (notify) routeChanged();
  }

  function guard(ctx) {
    if (current(ctx)) return;
    dispose(ctx, false);
    throw permissionError();
  }

  async function request(ctx, query) {
    guard(ctx);
    try {
      const result = await query();
      guard(ctx);
      if (forbidden(result)) throw permissionError();
      if (result?.error) throw result.error;
      return result;
    } catch (error) {
      if (!current(ctx) || forbidden(error)) {
        dispose(ctx, false);
        throw permissionError();
      }
      // Preserve conflict and network codes, not the database error details.
      throw Object.assign(new Error('Не удалось обновить график.'), {code:error?.code || 'NETWORK'});
    }
  }

  // A native dialog suspends the main window's background poll. Check the
  // employee session here as well, including while a task editor is open.
  async function verify(ctx) {
    const {data} = await request(ctx, () => sb.rpc('get_employee_access', {}));
    guard(ctx);
    const access = Array.isArray(data) ? data[0] : data;
    if (!access || access.employee_id !== ctx.actor.employeeId || access.is_owner !== ctx.actor.isAdmin ||
        access.access_policy !== 'owner-only-v1') {
      dispose(ctx, false);
      throw permissionError();
    }
  }

  async function checkMembership(ctx) {
    if (ctx.actor.isAdmin) return;
    // Other accessible sites are consulted only to warn about crew conflicts. An
    // empty schedule alone cannot distinguish that from an unscheduled job.
    for (const ids of ctx.batches) {
      const {data} = await request(ctx, () => sb.from('projects').select('id,deleted_at').in('id',ids));
      guard(ctx);
      if (!Array.isArray(data) || ids.some(id => !data.some(p => p.id === id && !p.deleted_at))) {
        dispose(ctx, false);
        throw permissionError();
      }
    }
  }

  async function load(ctx) {
    const rows = [], seen = new Set();
    // At most one row per object. Bounded IN batches keep query URLs short
    // and avoid fetchAllRows, whose implicit order by id does not apply here.
    for (const ids of ctx.batches) {
      const {data,count} = await request(ctx, () => sb.from('construction_schedules')
        .select('project_id,revision,tasks',{count:'exact'}).in('project_id',ids));
      guard(ctx);
      if (!Array.isArray(data) || (Number.isInteger(count) && count !== data.length)) throw invalid();
      for (const row of data) {
        if (!ids.includes(row?.project_id) || seen.has(row.project_id) || !Array.isArray(row.tasks) ||
            !Number.isSafeInteger(row.revision) || row.revision < 0) throw invalid();
        seen.add(row.project_id);
        rows.push({project_id:row.project_id, revision:row.revision, tasks:row.tasks});
      }
    }
    // A denied SELECT can look like an empty plan under RLS.
    await verify(ctx);
    await checkMembership(ctx);
    guard(ctx);
    return rows;
  }

  async function save(ctx, id, revision, tasks) {
    guard(ctx);
    const project = state.projects.find(p => p.id === id);
    if (id !== ctx.projectId || !project || complete(project) || !ctx.projects.some(p => p.id === id && !p.completed) ||
        !canAccessConstructionProject(id,ctx.actor)) throw permissionError();
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(tasks)) throw invalid();
    const {data} = await request(ctx, () => sb.rpc('save_construction_schedule', {
      p_project_id:id, p_revision:revision, p_tasks:tasks
    }));
    guard(ctx);
    if (!Number.isSafeInteger(data) || data !== revision + 1) throw invalid();
    window.ARHITTEKEstimate?.schedule(id,tasks);
    return data;
  }

  function open(projectId, savedView = null) {
    if (active || document.querySelector('dialog[open],.sheet-overlay.active')) return;
    if (!window.ARHITTEKConstructionWorkflow?.names) {
      showToast('Не удалось загрузить этапы. Обновите приложение.');
      return;
    }
    const view = document.getElementById('view-object');
    if (!view?.classList.contains('active') || !hasVerifiedAccess() || expired() || !canSeeConstruction() ||
        !projectId || projectId !== currentObjectId || !canAccessConstructionProject(projectId)) {
      showToast('Нет доступа к графику. Обновите приложение.');
      return;
    }
    const actor = {employeeId:session.employeeId, token:session.token, isAdmin:!!session.isAdmin};
    const projects = Object.freeze(getConstrProjects().filter(p => (p.id === projectId || !complete(p)) && canAccessConstructionProject(p.id,actor)).map(projectInfo));
    if (!projects.some(p => p.id === projectId)) { showToast('Нет доступных объектов строительства.'); return; }
    const batches = [];
    for (let i=0; i<projects.length; i+=40) batches.push(projects.slice(i,i+40).map(p=>p.id));
    const dialog = document.createElement('dialog'), frame = document.createElement('iframe');
    const title = 'График работ';
    dialog.id = 'constructionScheduleDialog';
    dialog.setAttribute('aria-label', title);
    dialog.setAttribute('aria-modal','true');
    dialog.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;'+
      'margin:0;padding:0;border:0;color:var(--text);background:var(--bg);overflow:hidden;overscroll-behavior:contain';
    dialog.innerHTML = '<div style="padding:20px;max-width:480px;margin:auto">'+
      '<button class="btn btn-secondary" type="button" aria-label="Закрыть график" autofocus>Назад</button>'+
      '<p role="status" style="padding-top:16px">Открываем график работ…</p></div>';
    const waiting = dialog.firstElementChild;
    const ctx = active = {projectId, projects, actor, view, dialog, frame, batches, route:savedView};
    const close = () => dispose(ctx);
    const requestClose = () => {
      if (active !== ctx) return;
      const child = frame.contentWindow;
      if (ctx.ready && typeof child?.requestScheduleClose === 'function') child.requestScheduleClose();
      else close();
    };
    const escape = e => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.repeat ||
          e.currentTarget === frame.contentDocument && frame.contentDocument.querySelector('dialog[open]')) return;
      e.preventDefault();
      requestClose();
    };
    const failed = () => {
      if (active !== ctx) return;
      clearTimeout(ctx.timeout);
      frame.remove();
      ctx.ready = false;
      waiting.hidden = false;
      waiting.querySelector('p').textContent = 'Не удалось открыть график. Проверьте соединение и откройте график ещё раз.';
      waiting.querySelector('button').focus({preventScroll:true});
    };
    const check = () => { if (!current(ctx)) dispose(ctx,false); };
    ctx.observer = new MutationObserver(check);
    ctx.observer.observe(view,{attributes:true,attributeFilter:['class']});
    ctx.observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-access']});
    ctx.size = () => {
      if (window.visualViewport) dialog.style.height = window.visualViewport.height + 'px';
    };
    ctx.size();
    window.visualViewport?.addEventListener('resize',ctx.size);
    waiting.querySelector('button').onclick = close;
    dialog.addEventListener('cancel',e => {e.preventDefault();requestClose();});
    dialog.addEventListener('keydown',escape);
    dialog.addEventListener('close',close);
    document.body.append(dialog);
    dialog.showModal();
    routeChanged();
    frame.id = 'constructionScheduleFrame';
    frame.title = title;
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'visibility:hidden;display:block;width:100%;height:100%;border:0';
    frame.onerror = failed;
    frame.onload = async () => {
      try {
        guard(ctx);
        const child = frame.contentWindow;
        if (typeof child?.mountSchedule !== 'function') { failed(); return; }
        await verify(ctx);
        guard(ctx);
        if (!frame.isConnected) return;
        clearTimeout(ctx.timeout);
        waiting.hidden = true;
        frame.style.visibility = 'visible';
        ctx.ready = true;
        frame.contentDocument.addEventListener('keydown',escape);
        frame.focus({preventScroll:true});
        await child.mountSchedule(Object.freeze({
          projectId, projects, today:() => financeToday(), close,
          initialRoute:ctx.route, routeChanged:() => {if (current(ctx)) {routeState();routeChanged();}},
          load:() => load(ctx), save:(id,revision,tasks) => save(ctx,id,revision,tasks)
        }));
        guard(ctx);
      } catch (_) { failed(); }
    };
    ctx.timeout = setTimeout(failed, 20000);
    ctx.timer = setInterval(() => {
      check();
      if (active === ctx && ctx.ready && document.visibilityState === 'visible') {
        if (ctx.checking) return;
        // A temporary connection failure must not discard an unsaved task.
        // Explicit revocation and expiry always dispose the frame.
        ctx.checking = verify(ctx).then(() => checkMembership(ctx))
          .catch(() => {}).finally(() => { ctx.checking = null; });
      }
    }, 30000);
    frame.src = 'construction-schedule.html?v=3149';
    dialog.append(frame);
  }

  entry.addEventListener('click',() => open(currentObjectId));
  window.addEventListener('arhittek-data-ready',() => { if (active && !current(active)) dispose(active,false); });
  // The main application's pagehide listener records the route before removing
  // the dialog. Do not emit a close event for the unload itself.
  window.addEventListener('pagehide',() => dispose(active,false,false));
  window.ARHITTEKSchedule = {
    clear:() => dispose(active,false),
    routeState,
    restoreRouteState:route => {if (route?.projectId === currentObjectId) open(route.projectId,route.view);}
  };
})();
