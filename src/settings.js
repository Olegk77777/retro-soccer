// В каждый момент открыта одна страница. Обложка и пауза пользуются одними
// и теми же полями, включая регуляторы экрана и мгновенный просмотр погоды.
import {el,pressed,pick,symbols,stepFocus,stepValue,icon,focusable,cycle} from './menu-ui.js';
import {mountGuide} from './guide.js';

// Новый переключатель добавляется одной строкой: раздел, ключ, название и
// пояснение. Выбор хранится в f98.<ключ>, игра читает lobby.flags.<ключ>.
export const flags=[
  ['assist','coach','Подсказки в матче','Включи снова для повтора'],
];
function addFlag([page,id,name,about]) {
  const row=document.createElement('div'),label=document.createElement('label'),select=document.createElement('select');
  const small=document.createElement('small');
  row.className='option';
  small.textContent=about;
  label.append(name,small);
  label.htmlFor=select.id='set-'+id;
  select.add(new Option('Вкл','1'));
  select.add(new Option('Выкл','0'));
  row.append(label,select);
  [...el('options-'+page).querySelectorAll('.option')].pop().after(row);
}

// Короткий список виден целиком, значение ставится одним нажатием. Само
// поле остаётся под ним для стрелок, геймпада и чтения с экрана.
const strips=[];
function enhanceSelect(select) {
  const row=select.parentNode,name=row.querySelector('label').firstChild.textContent;
  const field=document.createElement('div'),buttons=[];
  const button=(text,click)=>{
    const b=document.createElement('button');
    b.type='button';
    b.tabIndex=-1;
    b.onclick=click;
    b.append(text);
    buttons.push(b);
    return b;
  };
  select.before(field);
  let sync=()=>{};
  if(select.options.length<6) {
    const strip=document.createElement('div');
    strip.className='segments';
    for(const {text,value} of select.options){
      // «Матч · 18 полос» пишем в две строки, без точки на краю.
      const b=button(text.replace(' · ','\n'),()=>pick(select,value));
      b.value=value;
      if(symbols[value])b.prepend(icon(symbols[value]));
      strip.append(b);
    }
    row.classList.toggle('pair',buttons.length===2);
    field.className='field';
    field.append(select,strip);
    sync=()=>{for(const b of buttons)pressed(b,b.value===select.value);};
    strips.push(sync);
    select.addEventListener('change',sync);
  } else {
    const arrow=dir=>{
      const b=button(icon('down'),()=>stepValue(select,dir));
      b.setAttribute('aria-label',name+' · '+(dir<0?'назад':'вперёд'));
      return b;
    };
    field.className='selector';
    field.append(arrow(-1),select,arrow(1));
  }
  const lock=()=>{
    row.classList.toggle('locked',select.disabled);
    for(const b of buttons)b.disabled=select.disabled;
  };
  new MutationObserver(lock).observe(select,{attributeFilter:['disabled']});
  lock();
  sync();
}

export function mountSettings(menu) {
  const root=el('settings'),pages=el('setting-pages'),body=el('setting-body');
  const guide=mountGuide();
  flags.forEach(addFlag);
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
    show(page||last);
    // С клавиатуры и геймпада сразу стоим на первой строке раздела.
    const start=menu.device!=='touch' && focusable(body)[0] || el('settings-close');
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
    'pause-sound':'sound','key-menu':null,
  }))el(id).onclick=e=>{
    e.stopPropagation();
    if(opened())close();else open(e.currentTarget,page);
  };
  el('settings-close').onclick=close;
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
      // На широком экране разделы идут столбцом, на узком строками.
      const column=pages.children[1].offsetTop>pages.children[0].offsetTop;
      if(across!==column)return turn(dir);
      return (dir>0 && focusable(body)[0] || el('settings-close')).focus();
    }
    if(across && b.matches('select,input'))return stepValue(b,dir);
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
    else if(e.key==='PageUp'||e.key==='PageDown')turn(e.key==='PageUp'?-1:1);
    else if(e.key==='Escape')close();
    else if(e.key.startsWith('Arrow'))arrow(e.key);
    else if((e.key==='Enter'||e.key===' ') && document.activeElement.matches('select'))stepValue(document.activeElement,1);
    else return;
    e.preventDefault();
  },true);
  return {
    opened,close,show,turn,arrow,
    sync(){strips.forEach(fn=>fn());},
    ready(){
      for(const select of body.querySelectorAll('select'))enhanceSelect(select);
      ready=true;
      if(root.dataset.view!=='guide')show(root.dataset.view||last);
    },
  };
}
