// Общие действия для обложки и паузы. Не зависят от Three или загрузки пака.
export const el=id=>document.getElementById(id);
export const active=button=>button?.getAttribute('aria-pressed')==='true';
export const pressed=(button,on)=>button.setAttribute('aria-pressed',String(on));
export const label=node=>node.selectedOptions[0]?.text || '';
export const cycle=(list,i,step)=>list[(i+step+list.length)%list.length];
// Знаки времени суток и погоды одинаковы на плитках, в меню и настройках.
export const symbols={morning:'sunset',day:'sun',evening:'sunset',night:'moon',dry:'sun',rain:'rain',snow:'snow',fog:'fog'};
export function icon(id) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('class','glyph');
  svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#i-'+id);
  svg.append(use);
  return svg;
}
// Точка на тактической доске. На узком экране доска стоит вертикально,
// тогда стили меняют оси местами.
export function place(node,x,y) {
  for(const [name,v] of [['left',x],['top',y],['--x',x],['--y',y]])node.style.setProperty(name,v+'%');
}
export function pick(select,value) {
  if(select.disabled || select.value===value)return;
  select.value=value;
  select.dispatchEvent(new Event('change',{bubbles:true}));
}

export function stepValue(field,dir) {
  if(field.disabled)return;
  if(field.matches('select')) {
    const list=[...field.options].filter(o=>!o.disabled);
    if(list.length)pick(field,cycle(list,list.indexOf(field.selectedOptions[0]),dir).value);
  } else if(field.matches('input[type=range]')) {
    const old=field.value;
    if(dir<0)field.stepDown();else field.stepUp();
    if(field.value===old)return;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
  }
}

// Жёлтая плашка одна на список и переезжает к выбранному пункту. Мышь
// выбирает так же, как стрелки. На сенсорном экране плашка остаётся на
// главном действии, след касания читался бы там как ошибка.
export function slideCursor(column,home,taps) {
  const cursor=column.querySelector('.cursor');
  let chosen=home;
  function to(node=chosen) {
    if(!column.contains(node) || taps())node=home;
    chosen=node;
    for(const b of column.querySelectorAll('.on'))b.classList.remove('on');
    node.classList.add('on');
    // Список мог открыться в скрытой вкладке, без размеров.
    if(!node.offsetHeight)return;
    const box=column.getBoundingClientRect(),r=node.getBoundingClientRect(),k=column.offsetWidth/box.width||1;
    // Курсор лежит внутри списка и прокручивается вместе с ним.
    for(const [name,v] of [['x',r.left-box.left],['y',r.top-box.top+column.scrollTop/k],['w',r.width],['h',r.height]])
      cursor.style.setProperty('--'+name,v*k+'px');
  }
  column.addEventListener('focusin',e=>to(e.target));
  column.addEventListener('focusout',e=>{if(!column.contains(e.relatedTarget))to(home);});
  // Без движения руки выбор не прыгает, даже если под неподвижным
  // указателем поменялась раскладка.
  column.addEventListener('pointermove',e=>{
    if(e.pointerType!=='mouse' || !(e.movementX||e.movementY))return;
    const b=e.target.closest('button');
    if(b && b!==document.activeElement)b.focus({preventScroll:true});
  },{passive:true});
  if(window.ResizeObserver)new ResizeObserver(()=>to()).observe(column);
  to();
  return to;
}

export function focusable(root) {
  return [...root.querySelectorAll('button,select,input,summary,a[href],[tabindex="0"]')]
    .filter(node=>!node.disabled && node.tabIndex>=0 && node.getClientRects().length &&
      getComputedStyle(node).visibility!=='hidden');
}
export function stepFocus(root,back) {
  const list=focusable(root), i=list.indexOf(document.activeElement);
  (i<0 ? list[back?list.length-1:0] : cycle(list,i,back?-1:1))?.focus();
}

// Стрелка выбирает ближайшую кнопку на видимой раскладке. После поворота
// устройства её положение может измениться, поэтому считаем в момент нажатия.
export function spatialFocus(root,key,start) {
  const list=focusable(root);
  const from=list.includes(document.activeElement)?document.activeElement:start;
  if(!from)return stepFocus(root,false);
  const horizontal=key==='ArrowLeft'||key==='ArrowRight';
  const dir=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
  const box=from.getBoundingClientRect();
  let best=Infinity,next;
  for(const b of list) {
    if(b===from)continue;
    const r=b.getBoundingClientRect();
    const dx=(r.left+r.right-box.left-box.right)/2,dy=(r.top+r.bottom-box.top-box.bottom)/2;
    const along=dir*(horizontal?dx:dy);
    const cross=Math.abs(horizontal?dy:dx);
    const span=horizontal?(box.height+r.height):(box.width+r.width);
    if(along<2 || cross>span*.51 && along<cross*.52)continue;
    const score=along+cross*.54+Math.max(0,cross-span*.5)*3;
    if(score<best){next=b;best=score;}
  }
  (next||from).focus();
}
