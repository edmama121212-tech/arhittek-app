
// The shared directory contains names only. A document keeps its readable label
// even when a standalone stage later acquires its first child.
function constructionStageGroups(){
  return Array.isArray(studioPrefs.constructionStages) ? studioPrefs.constructionStages : [];
}
const stageEditor = document.getElementById('cs-editor');
const stageParent = document.getElementById('cs-parent');
const stageName = document.getElementById('cs-name');
const stageSubmit = document.getElementById('cs-add');
const stageFeedback = document.getElementById('cs-status');
const stageDirectory = document.getElementById('cs-list');
let stageSaving = false;

function resetConstructionStages(){
  stageSaving = false;
  stageEditor.hidden = true;
  stageName.value = stageFeedback.textContent = '';
  document.getElementById('cs-selection').textContent = '';
  stageParent.replaceChildren(stageParent.options[0]);
  stageDirectory.replaceChildren();
  stageParent.disabled = stageName.disabled = stageSubmit.disabled = true;
}
function stageEditorMode(){
  const child = !!stageParent.value;
  const selected = stageParent.selectedOptions[0]?.textContent || '';
  document.getElementById('cs-selection').textContent = selected.length>23 ? selected : '';
  stageName.placeholder = child ? 'Название подэтапа' : 'Например, Фасады';
  stageSubmit.textContent = stageSaving ? 'Сохранение…' : child ? 'Добавить подэтап' : 'Добавить этап';
  stageParent.disabled = stageName.disabled = stageSubmit.disabled = stageSaving || !isOwner() || !constructionStageGroups().length;
}
function paintConstructionStages(){
  const groups = constructionStageGroups();
  if(!isOwner() || !groups.length) resetConstructionStages();
  else {
    stageEditor.hidden = false;
    const selected = stageParent.value;
    const open = new Set([...stageDirectory.querySelectorAll('details[open]')].map(d=>d.dataset.number));
    stageParent.replaceChildren(stageParent.options[0]);
    const parents = document.createElement('optgroup');
    parents.label = 'Подэтап в разделе';
    stageParent.append(parents);
    const list = document.createDocumentFragment();
    groups.forEach(({name,items},index)=>{
      const number = String(index+1);
      const title = number + '. ' + name;
      parents.append(new Option(title,number));
      const section = document.createElement('details');
      section.dataset.number = number;
      section.open = open.has(number);
      const summary = document.createElement('summary');
      const count = document.createElement('span');
      count.textContent = String(items.length);
      summary.append(title,count);
      section.append(summary);
      items.forEach((item,i)=>{
        const row = document.createElement('div');
        row.textContent = number+'.'+(i+1)+' · '+item;
        section.append(row);
      });
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'ec-link';
      add.textContent = '+ Добавить подэтап';
      add.setAttribute('aria-label','Добавить подэтап в раздел «'+name+'»');
      add.onclick = ()=>{
        if(stageParent.disabled) return;
        stageParent.value = number;
        stageParent.dispatchEvent(new Event('change'));
        stageName.focus();
        stageName.scrollIntoView({block:'center'});
      };
      section.append(add);
      list.append(section);
    });
    stageParent.value = selected;
    stageDirectory.replaceChildren(list);
    stageEditorMode();
  }
  window.ARHITTEKEstimate?.refreshDefaults?.();
}
stageParent.onchange = ()=>{
  stageFeedback.textContent = '';
  stageEditorMode();
};
stageName.oninput = ()=>{stageFeedback.textContent = '';};
document.getElementById('cs-form').onsubmit = async event=>{
  event.preventDefault();
  if(stageSaving || !isOwner() || studioRevision < 0 || stageParent.disabled) return;
  const name = stageName.value.trim().replace(/\s+/gu,' ');
  const parent = Number(stageParent.value) || null;
  const groups = constructionStageGroups();
  const names = parent ? groups[parent-1]?.items : groups.map(g=>g.name);
  if(!name || !names){
    stageFeedback.textContent = 'Введите название.';
    stageName.focus();
    return;
  }
  const matches = text=>text.toLocaleLowerCase('ru')===name.toLocaleLowerCase('ru');
  if(names.some(matches)){
    stageFeedback.textContent = parent ? 'Такой подэтап уже есть в этом разделе.' : 'Такой этап уже есть в списке.';
    stageName.select();
    return;
  }
  const token = session.token;
  stageSaving = true;
  stageEditorMode();
  stageFeedback.textContent = 'Сохранение…';
  try {
    const {data,error} = await sb.rpc('add_construction_stage',{p_parent:parent,p_name:name});
    if(!isOwner() || session.token!==token || studioActor!==token) return;
    if(error) throw error;
    acceptStudioPreferences(data);
    const saved = constructionStageGroups();
    const group = parent || saved.findIndex(g=>matches(g.name))+1;
    const index = parent ? saved[group-1]?.items.findIndex(matches) : 0;
    if(!group || !(index>=0)) throw Error('Нет подтверждения');
    const number = parent ? group+'.'+(index+1) : group;
    stageFeedback.textContent = (parent ? 'Добавлен подэтап ' : 'Добавлен этап ')+number+' · '+name;
    stageName.value = '';
    stageDirectory.querySelector('[data-number="'+group+'"]').open = true;
  } catch(error) {
    if(studioActor===token) stageFeedback.textContent = error?.code==='42501' ?
      'Добавлять этапы может только владелец.' : 'Не удалось подтвердить сохранение. Повторите попытку.';
  } finally {
    if(studioActor===token){stageSaving = false;stageEditorMode();}
  }
};
