const studioDefaults = Object.freeze({
  "theme": "light",
  "motion": true,
  "projectTab": "overview",
  "projectOrder": "number",
  "projectClient": true,
  "projectAddress": true,
  "projectTeam": true,
  "projectMoney": true,
  "designRate": 400,
  "objectTab": "materials",
  "objectCompleted": false,
  "objectAddress": true,
  "objectCosts": true,
  "objectMarkup": 15,
  "catalogStats": true,
  "catalogOrder": "number",
  "catalogIncludes": true,
  "catalogPrices": true,
  "catalogPhone": "79226593872",
  "shareDays": "2",
  "overdueAlerts": true,
  "rentAlerts": true
});
let studioPrefs = {...studioDefaults};
let studioRevision = -1;
let studioActor = null;
let studioReading = null;
let studioDirty = new Set();
const studioPending = new Set();
const studioRoot = document.getElementById('view-settings');
const studioMedia = window.matchMedia('(prefers-color-scheme: dark)');

function paintStudioTheme(){
  const dark = studioPrefs.theme === 'dark' || (studioPrefs.theme === 'system' && studioMedia.matches);
  document.documentElement.dataset.studioTheme = dark ? 'dark' : 'light';
  document.documentElement.dataset.studioMotion = String(studioPrefs.motion);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141a22' : '#f5f6f8');
}
studioMedia.addEventListener('change', paintStudioTheme);

function studioStatus(text){
  document.getElementById('studio-sync').textContent = text;
  document.getElementById('studio-retry').hidden = !(studioRevision < 0 && text);
}
function paintStudioControls(){
  for(const el of studioRoot.querySelectorAll('[data-studio-key]')){
    const key = el.dataset.studioKey;
    const pending = studioPending.has(key);
    el.disabled = pending || !isOwner() || studioRevision < 0;
    if(el.type === 'checkbox') el.checked = studioPrefs[key];
    else if(!studioDirty.has(key)) el.value = studioPrefs[key];
    const save = el.parentElement.querySelector('[data-save-pref]');
    if(save) save.disabled = el.disabled || !studioDirty.has(key);
  }
}
function resetStudioPreferences(){
  studioActor = null;
  studioRevision = -1;
  studioReading = null;
  studioDirty.clear();
  studioPending.clear();
  studioPrefs = {...studioDefaults};
  resetConstructionStages();
  paintStudioTheme();
  paintStudioControls();
  studioStatus('');
}
function acceptStudioPreferences(data){
  if(!Number.isSafeInteger(data?.revision) || !data.prefs || Array.isArray(data.prefs) || typeof data.prefs !== 'object') throw Error('Некорректный ответ');
  if(data.revision < studioRevision) return;
  const changed = studioRevision !== data.revision;
  studioRevision = data.revision;
  studioPrefs = {...studioDefaults, ...data.prefs};
  if(changed) paintConstructionStages();
  paintStudioTheme();
  paintStudioControls();
  if(changed && hasVerifiedAccess()){
    renderProjects();
    renderConstruction();
    if(isOwner() && typeof cardsData !== 'undefined') renderCardsList();
  }
}
function loadStudioPreferences(){
  if(!hasVerifiedAccess()) return;
  const token = session.token;
  if(studioActor !== token){
    resetStudioPreferences();
    studioActor = token;
  }
  if(studioReading) return studioReading;
  const read = (async()=>{
    try {
      const {data,error} = await sb.rpc('get_studio_preferences');
      if(studioActor !== token || !hasVerifiedAccess()) return;
      if(error) throw error;
      const initial = studioRevision < 0;
      acceptStudioPreferences(data);
      if(initial) studioStatus('');
    } catch {
      if(studioActor === token && studioRevision < 0) studioStatus('Не удалось загрузить настройки. Повторите загрузку.');
    }
  })();
  studioReading = read;
  read.finally(()=>{if(studioReading === read) studioReading = null;});
  return read;
}
async function saveStudioPreference(el){
  if(!isOwner() || studioRevision < 0 || el.disabled) return;
  const key = el.dataset.studioKey;
  const token = session.token;
  let value = el.type === 'checkbox' ? el.checked : el.value;
  if(el.type === 'number'){
    if(!el.reportValidity()) return;
    value = el.valueAsNumber;
  }
  if(key === 'catalogPhone'){
    const phone = value.trim().replace(/[\s()+-]/g,'');
    if(!/^[1-9]\d{6,14}$/.test(phone)){
      studioStatus('Введите номер WhatsApp с кодом страны.');
      el.focus();
      return;
    }
    value = phone;
  }
  studioPending.add(key);
  el.disabled = true;
  const save = el.parentElement.querySelector('[data-save-pref]');
  if(save) save.disabled = true;
  studioStatus('Сохранение…');
  try {
    const {data,error} = await sb.rpc('save_studio_preference',{p_key:key,p_value:value});
    if(!isOwner() || session.token !== token) return;
    if(error) throw error;
    studioDirty.delete(key);
    acceptStudioPreferences(data);
    studioStatus('Сохранено для студии.');
  } catch {
    if(studioActor === token) studioStatus('Не удалось подтвердить сохранение. Проверьте связь и повторите.');
  } finally {
    if(studioActor === token){studioPending.delete(key);paintStudioControls();}
  }
}
studioRoot.addEventListener('input',e=>{
  const field = e.target.closest('.studio-entry input');
  if(field){
    studioDirty.add(field.dataset.studioKey);
    field.parentElement.querySelector('button').disabled = false;
  }
});
studioRoot.addEventListener('change',e=>{
  if(e.target.matches('select[data-studio-key],input[type=checkbox][data-studio-key]')) void saveStudioPreference(e.target);
});
studioRoot.addEventListener('keydown',e=>{
  if(e.key==='Enter' && e.target.matches('.studio-entry input')){
    e.preventDefault();
    void saveStudioPreference(e.target);
  }
});
let studioCompanyReturn = false;
studioRoot.addEventListener('click',e=>{
  if(!isOwner()) return;
  const button = e.target.closest('button');
  if(!button) return;
  if(button.dataset.savePref) void saveStudioPreference(document.getElementById('pref-'+button.dataset.savePref));
  if(button.id === 'studio-retry') void loadStudioPreferences();
  if(button.dataset.financeTool) window.ARHITTEKFinanceWorkspace?.openTools(button.dataset.financeTool);
  if(button.id === 'studio-company-link'){studioCompanyReturn=true;openCompanyView();}
});
document.getElementById('openCompanyBtn').addEventListener('click',()=>{studioCompanyReturn=false;});
document.getElementById('settingsBtn').addEventListener('click',()=>{if(isOwner()) void loadStudioPreferences();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden) void loadStudioPreferences();});
window.addEventListener('focus',()=>void loadStudioPreferences());
const studioSearch = document.getElementById('studio-search');
let studioOpenGroups = null;
studioSearch.addEventListener('input',()=>{
  const query = studioSearch.value.trim().toLocaleLowerCase('ru');
  const groups = Array.from(studioRoot.querySelectorAll('.studio-group'));
  if(query && !studioOpenGroups) studioOpenGroups = new Set(groups.filter(g=>g.open));
  let matches = 0;
  for(const group of groups){
    const labels = [...group.querySelectorAll('summary,label,.studio-action,.lbl-text')].map(e=>e.textContent).join(' ');
    group.hidden = !!query && !labels.toLocaleLowerCase('ru').includes(query);
    if(!group.hidden) matches++;
    if(query) group.open = !group.hidden;
    else if(studioOpenGroups) group.open = studioOpenGroups.has(group);
  }
  if(!query) studioOpenGroups = null;
  document.getElementById('studio-empty').hidden = matches > 0;
});
paintStudioTheme();
