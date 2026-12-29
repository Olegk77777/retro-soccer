// В каждый момент открыта одна страница. Обложка и пауза пользуются одними
// и теми же полями, включая регуляторы экрана и мгновенный просмотр погоды.
import {el,pressed,stepFocus,stepValue,icon,focusable,cycle} from './menu-ui.js';
import {mountGuide} from './guide.js';

function enhanceSelect(select) {
  const row=select.parentNode;
  const name=row.querySelector('label').firstChild.textContent;
  if(select.options.length===2 && select.options[0].value==='1' && select.options[1].value==='0') {
    const sw=document.createElement('button');
    sw.type='button';
    sw.id=select.id+'-switch';
    sw.setAttribute('role','switch');
    sw.setAttribute('aria-label',name);
    row.querySelector('label').htmlFor=sw.id;
    const sync=()=>sw.setAttribute('aria-checked',String(select.value==='1'));
    select.hidden=true;
    sw.onclick=()=>stepValue(select,1);
    select.addEventListener('change',sync);
    sync();
    row.append(sw);
    return;
  }
  row.classList.add('choice');
  const field=document.createElement('div');
  field.className='selector';
  const arrow=dir=>{
    const b=document.createElement('button');
    b.setAttribute('aria-label',name+' · '+(dir<0?'назад':'вперёд'));
    b.tabIndex=-1;
    b.append(icon('down'));
    b.onclick=()=>stepValue(select,dir);
    return b;
  };
  select.before(field);
  field.append(arrow(-1),select,arrow(1));
  const sync=()=>{
    row.classList.toggle('locked',select.disabled);
    for(const b of field.querySelectorAll('button'))b.disabled=select.disabled;
  };
  new MutationObserver(sync).observe(select,{attributeFilter:['disabled']});
  sync();
}

export function mountSettings(menu) {
  const root=el('settings'),pages=el('setting-pages'),body=el('setting-body');
  const guide=mountGuide();
  for(const group of body.querySelectorAll('.section-tabs')){
    for(const tab of group.children)tab.onclick=()=>{
      for(const b of group.children){
        pressed(b,b===tab);
        el(b.getAttribute('aria-controls')).hidden=b!==tab;
      }
      body.scrollTop=0;
    };
  }
  let owner,ready=false,last='play';
  const opened=()=>root.classList.contains('show');
  function show(page) {
    const button=pages.querySelector('[data-page="'+page+'"]');
    root.dataset.view=page;
    for(const b of pages.children)pressed(b,b===button);
    for(const panel of body.querySelectorAll('[data-panel]'))
      panel.hidden=panel.dataset.panel!==page || !ready && page!=='guide';
    el('settings-wait').hidden=ready || page==='guide';
    if(page==='guide')guide(menu.device,menu.guideTopic||'attack');
    else last=page;
    if(opened())button.scrollIntoView({block:'nearest',inline:'nearest'});
    body.scrollTop=0;
  }
  function open(trigger,page) {
    if(menu.album?.open || menu.review?.active || document.body.classList.contains('pad-edit'))return;
    menu.quiet?.();
    menu.input?.clear();
    owner=trigger;
    root.classList.add('show');
    if(page==='stadium')el('options-stadium').querySelector('.section-tabs button').click();
    show(page||last);
    const start=menu.device==='pad'?pages.querySelector('[aria-pressed=true]'):el('settings-close');
    start.focus({preventScroll:true});
  }
  function close() {
    if(!opened())return;
    menu.quiet?.();
    root.classList.remove('show');
    menu.input?.clear();
    owner?.focus({preventScroll:true});
    owner=null;
  }
  for(const b of pages.children)b.onclick=()=>show(b.dataset.page);
  for(const [id,page] of Object.entries({
    'sg-settings':null,'sg-guide':'guide','pause-settings':null,'pause-guide':'guide',
    'pause-stadium':'stadium','pause-sound':'sound','key-menu':null,
  }))el(id).onclick=e=>{
    e.stopPropagation();
    if(opened())close();else open(e.currentTarget,page);
  };
  el('settings-done').onclick=el('settings-close').onclick=close;
  root.addEventListener('pointerdown',e=>e.stopPropagation());
  root.addEventListener('click',e=>{if(e.target===root)close();});
  function turn(dir) {
    const tabs=[...pages.children];
    const next=cycle(tabs,tabs.findIndex(b=>b.getAttribute('aria-pressed')==='true'),dir);
    next.click();
    next.focus({preventScroll:true});
  }
  function arrow(key) {
    const b=document.activeElement;
    const across=key==='ArrowLeft'||key==='ArrowRight';
    const dir=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
    if(pages.contains(b)){
      if(across)return turn(dir);
      if(dir>0)return (focusable(body)[0]||el('settings-done')).focus();
      return el('settings-close').focus();
    }
    if(across && b.matches('select,input,[role=switch]'))return stepValue(b,dir);
    if(b===el('guide-list') && !across){
      const top=body.scrollTop;
      body.scrollTop+=dir*body.clientHeight*.7;
      if(Math.abs(top-body.scrollTop)>1)return;
    }
    if(dir<0 && body.contains(b) && b===focusable(body)[0])
      return pages.querySelector('[aria-pressed=true]').focus();
    stepFocus(root,dir<0);
  }
  window.addEventListener('keydown',e=>{
    if(!opened() || !e.key)return;
    e.stopImmediatePropagation();
    if(e.key==='Tab')stepFocus(root,e.shiftKey);
    else if(e.key==='Escape')close();
    else if(e.key.startsWith('Arrow'))arrow(e.key);
    else return;
    e.preventDefault();
  },true);
  return {
    opened,close,show,turn,arrow,
    ready(){
      for(const select of body.querySelectorAll('select'))enhanceSelect(select);
      ready=true;
      if(root.dataset.view!=='guide')show(root.dataset.view||last);
    },
  };
}
