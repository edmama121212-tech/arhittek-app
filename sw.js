// ARHITTEK: complete reads, consistent budgets and safe app updates.
const CACHE = 'arhittek-v3.173-company-amortization';
const ASSETS = ['./index.html','./org-structure.js?v=2','./org-structure.css?v=2','./mobile-viewport.js','./mobile-viewport.css','./brief-media.js','./premium.css?v=3168','./premium.js?v=3173','./contract-pricing.js','./contract-customer.js','./employee-access.js?v=3168','./data-access.js','./catalog-floors.js','./catalog-floors.css','./catalog-pdf-core.js','./catalog-quality.js','./catalog-pdf.js','./catalog-plan.js','./catalog-pdf-io.js','./catalog-ocr.js','./catalog-pdf-optimize-worker.js','./catalog-pdf.css','./financial-journal.js?v=3173','./project-budget.js?v=3158','./cash-finance.js?v=3156','./finance-workspace.js?v=3173','./finance-chat.js','./app-refresh.js','./construction-finance.js','./construction-workflow.js','./construction-operations.js?v=3154','./construction-estimate.js?v=3158','./construction-estimate.css?v=3156','./construction-schedule.html?v=3149','./client.css','./catalog.html','./assets/catalog-view-only.css','./assets/catalog-view-only.js','./tours/17326/tour-card.css','./tours/17326/albums.css','./tours/17326/tour-card.js?v=29','./tz.html','./landscape-brief.js','./manifest.json','./icon-192.png','./icon-512.png'];
const APP_BASE = new URL('./', self.location.href);
const APP_ENTRY = new URL('index.html', APP_BASE);
const CUSTOMER_COMMENTS = 'customer-comments';
const PROJECT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// CDN-библиотеки — кэшируем отдельно от основных ASSETS: если jsdelivr на
// момент установки недоступен, это не должно валить весь install (addAll — all-or-nothing).
const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
  'https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js',
];

self.addEventListener('install', e=>{
  e.waitUntil(
    caches.open(CACHE)
      .then(c=>c.addAll(ASSETS).then(()=>Promise.all(
        CDN_ASSETS.map(url=>c.add(url).catch(()=>{}))
      )))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener('message', e=>{
  if(e.data === 'SKIP_WAITING'){ self.skipWaiting(); }
});

self.addEventListener('activate', e=>{
  e.waitUntil(
    caches.keys().then(keys=>Promise.all(
      keys.filter(k=>k.startsWith('arhittek-') && k!==CACHE).map(k=>caches.delete(k))
    )).then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch', e=>{
  if(e.request.method !== 'GET') return;
  // Сеть первая — для API запросов; кэш для assets
  if(e.request.url.includes('supabase.co')){
    e.respondWith(fetch(e.request).catch(()=>new Response('', {status:503})));
    return;
  }
  // Кэшируем только ресурсы этого приложения и перечисленные публичные библиотеки.
  const requestURL = new URL(e.request.url);
  // A shared catalogue URL may contain the client's access token.
  // Leave these navigations to the browser without writing their URLs to Cache Storage.
  if(requestURL.origin === APP_BASE.origin && ['catalog.html','tz.html'].some(path=>requestURL.pathname===new URL(path,APP_BASE).pathname) && requestURL.search) return;
  const isOwnGet = requestURL.origin === APP_BASE.origin &&
    (requestURL.pathname === APP_BASE.pathname || ASSETS.some(path=>new URL(path, APP_BASE).pathname === requestURL.pathname));
  if(!isOwnGet && !CDN_ASSETS.includes(e.request.url)) return;
  // Для GET-запросов своего сайта принудительно обходим HTTP-дисковый кэш браузера
  // (на iOS он может годами отдавать старую версию index.html/catalog.html,
  // даже когда service worker уже обновился) — иначе deploy может "не доходить" до телефона.
  const networkRequest = isOwnGet ? new Request(e.request, {cache:'no-store'}) : e.request;
  e.respondWith(
    fetch(networkRequest)
      .then(res=>{
        if(res.ok){
          const clone = res.clone();
          caches.open(CACHE).then(c=>c.put(e.request, clone));
        }
        return res;
      })
      .catch(async()=>{
        const cache = await caches.open(CACHE);
        const cached = await cache.match(e.request);
        if(cached) return cached;
        if(requestURL.origin === APP_BASE.origin && requestURL.pathname === APP_BASE.pathname && !requestURL.search){
          const installedShell = await cache.match(new URL('index.html', APP_BASE).href);
          if(installedShell) return installedShell;
        }
        return new Response('Нет подключения. Откройте приложение после восстановления связи.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
      })
  );
});

function isStaffWindow(client){
  if(!('focus' in client))return false;
  const url=new URL(client.url);
  return url.origin===APP_BASE.origin&&(url.pathname===APP_ENTRY.pathname||url.pathname===APP_BASE.pathname);
}

function notificationTarget(data){
  let url;
  try{url=new URL(data?.url||APP_ENTRY.href,APP_BASE);}catch(_){return APP_ENTRY;}
  if(url.origin!==APP_BASE.origin||!url.pathname.startsWith(APP_BASE.pathname))return APP_ENTRY;
  if(data?.type!==CUSTOMER_COMMENTS)return url;
  const project=url.searchParams.get(CUSTOMER_COMMENTS);
  if(url.pathname!==APP_ENTRY.pathname||!PROJECT_ID.test(project||''))return APP_ENTRY;
  const target=new URL(APP_ENTRY.href);
  target.searchParams.set(CUSTOMER_COMMENTS,project);
  return target;
}

// Push-уведомления
self.addEventListener('push', e=>{
  let data = {};
  try{ data = e.data ? e.data.json() : {}; }
  catch(_){ data = {body: e.data?.text() || ''}; }
  if(!data || typeof data !== 'object') data = {};
  const isCustomerMessage = data.type === CUSTOMER_COMMENTS;
  const title = isCustomerMessage ? 'ARHITTEK' : data.title || 'ARHITTEK';
  const options = {
    body: isCustomerMessage ? 'Новое сообщение от заказчика' : data.body || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: data.tag || 'arhittek',
    data: { type: data.type, url: notificationTarget(data).href },
    vibrate: [200, 100, 200],
  };
  const notice=self.registration.showNotification(title,options);
  const refresh=isCustomerMessage?self.clients.matchAll({type:'window',includeUncontrolled:true}).then(clients=>{
    for(const client of clients)if(isStaffWindow(client))client.postMessage({type:'arhittek:customer-comments'});
  }).catch(()=>{}):null;
  e.waitUntil(Promise.all([notice,refresh]));
});

self.addEventListener('notificationclick', e=>{
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async cs=>{
      const data=e.notification.data;
      const url=notificationTarget(data);
      const match=data?.type===CUSTOMER_COMMENTS
        ?cs.find(isStaffWindow)
        :cs.find(c=>c.url.startsWith(APP_BASE.href)&&'focus' in c);
      if(match){ if(match.url !== url.href && 'navigate' in match) await match.navigate(url.href); return match.focus(); }
      return self.clients.openWindow(url.href);
    })
  );
});

