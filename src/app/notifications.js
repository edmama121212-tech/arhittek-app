// ============================================================
// PWA — Service Worker + Уведомления о просрочках
// ============================================================
async function registerSW(){
  if(!('serviceWorker' in navigator)) return;
  try{
    const reg = await navigator.serviceWorker.register('./sw.js');
    console.log('[SW] зарегистрирован:', reg.scope);
    window._swReg = reg;
    navigator.serviceWorker.addEventListener('message', event=>{
      if(event.source===navigator.serviceWorker.controller&&event.data?.type==='arhittek:customer-comments'){
        window.ARHITTEKCustomerUnread?.refresh();
      }
    });

    // Принудительно проверяем обновления при каждом открытии приложения —
    // на iOS PWA без этого может надолго зависнуть на старой закэшированной версии
    reg.update().catch(()=>{});

    // Если найдена новая версия — просим её активироваться немедленно
    reg.addEventListener('updatefound', ()=>{
      const newWorker = reg.installing;
      if(!newWorker) return;
      newWorker.addEventListener('statechange', ()=>{
        if(newWorker.state === 'installed' && navigator.serviceWorker.controller){
          newWorker.postMessage('SKIP_WAITING');
        }
      });
    });

    // Как только новый SW взял на себя контроль — перезагружаем страницу один раз,
    // чтобы подтянуть свежий index.html и все данные карточек
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', ()=>{
      if(reloaded) return;
      reloaded = true;
      if(document.querySelector('[data-dirty="1"]')){
        showToast('Новая версия готова. Сохраните изменения и обновите страницу.');
        return;
      }
      window.location.reload();
    });
    return reg;
  }catch(e){
    console.warn('[SW] ошибка регистрации:', e);
  }
}

// ФИКС (аудит, находка «фейковые push»): настоящий VAPID public key.
// Приватный ключ живёт ТОЛЬКО в секретах Supabase Edge Function — сюда его класть нельзя.
const VAPID_PUBLIC_KEY = 'BFiwEd8fQhKwAknET-k0xi6wGRjJ8mVcRTy-S_iVTcD5SrdKpG5mOQGbwbPQd-gx8X5erf8i110cL0yf6Y5rH3k';

function urlBase64ToUint8Array(base64String){
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for(let i = 0; i < rawData.length; i++){ outputArray[i] = rawData.charCodeAt(i); }
  return outputArray;
}

// Подписывает текущее устройство на настоящий серверный push и сохраняет
// подписку в push_subscriptions, привязанную к текущему сотруднику.
let pushSetup = null;
function supportsPush(){
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function subscribeToPush(retry = false){
  if(!supportsPush() || Notification.permission !== 'granted' || !hasVerifiedAccess()) return Promise.resolve(false);
  const { token, employeeId } = session;
  const isCurrent = ()=>session?.token===token&&session?.employeeId===employeeId&&hasVerifiedAccess();
  if(pushSetup?.token===token && (pushSetup.status!=='failed' || !retry))return pushSetup.promise;
  const setup={token,status:'pending',promise:null};
  pushSetup=setup;
  setup.promise=(async()=>{
    try{
      const registered=window._swReg||await staffWorkerRegistration;
      if(!registered||!isCurrent())return false;
      const active=registered.active?registered:await navigator.serviceWorker.ready;
      let subscription=await active.pushManager.getSubscription();
      if(!isCurrent())return false;
      if(!subscription)subscription=await active.pushManager.subscribe({
        userVisibleOnly:true,
        applicationServerKey:urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
      if(!isCurrent())return false;
      const {endpoint,keys}=subscription.toJSON();
      const {error}=await sb.from('push_subscriptions').upsert({
        endpoint,p256dh:keys.p256dh,auth:keys.auth,employee_id:employeeId,updated_at:new Date().toISOString(),
      },{onConflict:'endpoint'});
      if(error)throw error;
      return isCurrent();
    }catch(_){
      return false;
    }
  })().then(ok=>{
    if(pushSetup===setup){
      setup.status=ok?'active':'failed';
      if(isCurrent())renderNotifSettings();
    }
    return ok;
  });
  return setup.promise;
}

async function requestNotificationPermission(){
  if(!supportsPush()||!hasVerifiedAccess()||Notification.permission==='denied')return false;
  try{
    if(Notification.permission==='default'&&await Notification.requestPermission()!=='granted')return false;
    return await subscribeToPush(true);
  }catch(_){return false;}
}

function renderNotifSettings(){
  const card = document.getElementById('notifSettingsCard');
  if(!card) return;

  if(!supportsPush()){
    card.innerHTML = `<div class="hint">Уведомления не поддерживаются этим браузером.</div>`;
    return;
  }

  const perm = Notification.permission;

  const registration=pushSetup?.token===session?.token?pushSetup?.status:null;
  if(perm==='granted'&&registration==='active'){
    card.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
        <div>
          <div style="font-size:13px; font-weight:600; color:#3ecf6b;">Уведомления включены</div>
          <div class="hint" style="margin-top:2px;">Сообщения заказчиков, просрочки и важные события</div>
        </div>
        <button class="btn btn-secondary" id="notifTestBtn" style="width:auto; padding:8px 14px; font-size:12px;">Тест</button>
      </div>
    `;
    const testBtn = document.getElementById('notifTestBtn');
    if(testBtn) testBtn.addEventListener('click', async ()=>{
      const shown=await sendLocalNotification('ARHITTEK', 'Тестовое уведомление на этом устройстве', 'test');
      showToast(shown?'Тестовое уведомление показано':'Не удалось показать тестовое уведомление');
    });
    return;
  }

  if(perm === 'denied'){
    card.innerHTML = `
      <div style="font-size:13px; font-weight:600; color:var(--red, #e05555); margin-bottom:6px;">Уведомления заблокированы</div>
      <div class="hint">Браузер/устройство запретили уведомления для этого сайта. Включить обратно можно только вручную:</div>
      <div class="hint" style="margin-top:8px; line-height:1.6;">
        <b>iPhone (Safari/PWA):</b> Настройки → Safari (или само приложение) → Уведомления → включить<br>
        <b>Android/Chrome:</b> три точки → Настройки сайта → Уведомления → включить<br>
        <b>Компьютер (Chrome):</b> значок замка рядом с адресом → Уведомления → Разрешить
      </div>
    `;
    return;
  }

  const connecting=perm==='granted'&&registration==='pending';
  const status=connecting?'Подключаем Push…':perm==='granted'?'Подключите Push на этом устройстве':'Уведомления выключены';
  card.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
      <div>
        <div style="font-size:13px; font-weight:600;">${status}</div>
        <div class="hint" style="margin-top:2px;">Сообщения заказчиков, просрочки и важные события</div>
      </div>
      <button class="btn btn-primary" id="notifEnableBtn" style="width:auto; padding:8px 14px; font-size:12px;" ${connecting?'disabled':''}>Включить</button>
    </div>
  `;
  const enableBtn = document.getElementById('notifEnableBtn');
  if(enableBtn) enableBtn.addEventListener('click', async ()=>{
    enableBtn.disabled=true;
    const ok = await requestNotificationPermission();
    if(ok) showToast('Уведомления включены');
    else if(Notification.permission==='granted')showToast('Не удалось подключить Push. Попробуйте ещё раз.');
    renderNotifSettings();
  });
}

async function sendLocalNotification(title,body,tag='arhittek'){
  if(!('Notification' in window)||Notification.permission!=='granted')return false;
  const options={body,icon:'./icon-192.png',tag};
  try{
    if(window._swReg?.active)await window._swReg.showNotification(title,options);
    else new Notification(title,options);
    return true;
  }catch(_){return false;}
}

// Проверка просрочек — вызывается после loadAll
function checkOverdueNotifications(){
  if(!session) return;
  if(!('Notification' in window) || Notification.permission !== 'granted') return;

  const now = new Date();
  const today = now.toISOString().slice(0,10);

  // Просроченные этапы (замороженные проекты игнорируем)
  const overdueStages = state.projectStages.filter(s=>{
    if(s.done || !s.due_date) return false;
    const pr = state.projects.find(x=>x.id===s.project_id);
    if(isFrozen(pr)) return false;
    return s.due_date < today;
  });

  // Просроченные проекты
  const doneStatus = state.statuses.find(s=>s.name==='Завершён');
  const overdueProjects = state.projects.filter(p=>{
    if(doneStatus && p.status_id === doneStatus.id) return false;
    if(isFrozen(p)) return false;
    if(!p.end_date) return false;
    return p.end_date < today;
  });

  // Проверяем — уже уведомляли сегодня?
  const lastNotifKey = 'arhittek_last_notif';
  const lastNotif = localStorage.getItem(lastNotifKey);
  if(lastNotif === today) return; // уже отправляли сегодня

  if(studioPrefs.overdueAlerts && (overdueStages.length || overdueProjects.length)){
    let body = '';
    if(overdueProjects.length) body += `Просрочено проектов: ${overdueProjects.length}. `;
    if(overdueStages.length) body += `Просроченных этапов: ${overdueStages.length}.`;
    sendLocalNotification('⚠ ARHITTEK — просрочки', body.trim(), 'overdue');
    localStorage.setItem(lastNotifKey, today);
  }

  // Напоминание про аренду 2 помещений — в последний день месяца, если за этот
  // месяц ещё нет ни одной записи дохода с категорией «Аренда помещений».
  const rentNotifKey = 'arhittek_last_rent_notif';
  const lastRentDay = now.getDate();
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate();
  if(studioPrefs.rentAlerts && lastRentDay === lastDayOfMonth && localStorage.getItem(rentNotifKey) !== today){
    const monthPrefix = today.slice(0,7); // YYYY-MM
    const hasRentThisMonth = (state.companyIncome||[]).some(i =>
      i.category === 'Аренда помещений' && !i.deleted_at && (i.income_date||'').slice(0,7) === monthPrefix
    );
    if(!hasRentThisMonth){
      sendLocalNotification('💹 ARHITTEK — аренда помещений', 'Сегодня последний день месяца — не забудьте внести доход по аренде 2 помещений в Финансы.', 'rent-reminder');
    }
    localStorage.setItem(rentNotifKey, today);
  }
}

// Кнопка запроса разрешения в приложении
function showNotifPrompt(){
  if(!('Notification' in window)) return;
  if(Notification.permission === 'granted') return;
  // Показываем тост с предложением
  setTimeout(()=>{
    if(Notification.permission === 'default'){
      const toast = document.createElement('div');
      toast.style.cssText = `position:fixed;bottom:80px;left:50%;transform:translateX(-50%);width:calc(100% - 32px);max-width:448px;background:#1a2d45;border:1px solid rgba(61,143,224,0.3);border-radius:14px;padding:14px 16px;z-index:9999;display:flex;align-items:center;gap:12px;box-shadow:0 8px 32px rgba(0,0,0,0.4);`;
      toast.innerHTML = `
        <div style="font-size:24px;">🔔</div>
        <div style="flex:1;">
          <div style="font-size:13px;font-weight:600;margin-bottom:2px;">Включить уведомления?</div>
          <div style="font-size:11px;color:rgba(255,255,255,0.5);">Сообщения заказчиков, просрочки и важные события</div>
        </div>
        <button onclick="requestNotificationPermission().then(ok=>{ if(ok) showToast('Уведомления включены'); this.closest('[data-notif-toast]').remove(); })" style="background:var(--blue);color:#fff;border:none;border-radius:8px;padding:8px 14px;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit;">Включить</button>
        <button onclick="this.closest('[data-notif-toast]').remove()" style="background:transparent;color:rgba(255,255,255,0.4);border:none;font-size:18px;cursor:pointer;padding:4px;">×</button>
      `;
      toast.setAttribute('data-notif-toast','1');
      document.body.appendChild(toast);
      setTimeout(()=>toast.remove(), 12000);
    }
  }, 3000);
}

// Запуск
const staffWorkerRegistration=registerSW();
window.addEventListener('arhittek-data-ready',()=>{
  if(!supportsPush()||!isOwner()||Notification.permission!=='default'||document.querySelector('[data-notif-toast]'))return;
  if(window._arhittekNotifPromptShown)return;
  window._arhittekNotifPromptShown=true;
  showNotifPrompt();
});
