// Общие действия для обложки и паузы. Не зависят от Three или загрузки пака.
export const el=id=>document.getElementById(id);
export const active=button=>button?.getAttribute('aria-pressed')==='true';
export const pressed=(button,on)=>button.setAttribute('aria-pressed',String(on));
export const label=node=>node.selectedOptions[0]?.text || '';
export const cycle=(list,i,step)=>list[(i+step+list.length)%list.length];
export function icon(id) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('class','glyph');
  svg.setAttribute('aria-hidden','true');
  const use=document.createElementNS(svg.namespaceURI,'use');
  use.setAttribute('href','#i-'+id);
  svg.append(use);
  return svg;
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
  } else if(field.matches('[role=switch]'))field.click();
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
