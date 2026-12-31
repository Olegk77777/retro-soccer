// На готовой обложке, лучше в размере телефона и с сенсорным вводом. Обходит
// все экраны меню и меряет то, что видит игрок: буквы не мельче 12 точек,
// цель под палец от 44, подписи целиком. В конце матч стоит на паузе.
// await (await import('./tools/menu-size-test.js')).checkMenuSize(DBG)
import {steps} from '../src/coach.js';
const el=id=>document.getElementById(id);
const all=s=>[...document.querySelectorAll(s)];
const nap=ms=>new Promise(r=>setTimeout(r,ms));
const LETTER=12, FINGER=44;

// Наклон и масштаб родителей меняют размер буквы на экране.
function scale(node,root) {
  let k=1;
  for(let n=node;n && n!==root;n=n.parentElement){
    const m=getComputedStyle(n).transform.match(/matrix\(([^)]+)/);
    if(m)k*=Math.hypot(...m[1].split(',').slice(2,4).map(Number));
  }
  return k;
}
// Точка видна, если её не увёл прокрутка или край экрана.
function visible(node,x,y) {
  if(x<0 || y<0 || x>innerWidth || y>innerHeight)return false;
  for(let n=node.parentElement;n;n=n.parentElement){
    if(getComputedStyle(n).overflow==='visible')continue;
    const r=n.getBoundingClientRect();
    if(x<r.left || y<r.top || x>r.right || y>r.bottom)return false;
  }
  return true;
}
function owns(node,x,y) {
  const top=document.elementFromPoint(x,y);
  return !!top && (node===top || node.contains(top) || top.contains(node));
}
function onTop(node) {
  const r=node.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
  return !!r.width && !!r.height && visible(node,x,y) && owns(node,x,y);
}

export function measure(touch=document.body.classList.contains('touch')) {
  const root=el('tv-screen'),bad=[];
  const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),seen=new Set(),line=document.createRange();
  while(walk.nextNode()){
    const text=walk.currentNode.data.trim(),p=walk.currentNode.parentElement;
    // Полоска страны на наклейке — печать, её повторяет флаг.
    if(!text || seen.has(p) || p.closest('svg,style,script,.country'))continue;
    seen.add(p);
    // Заголовок только для чтения с экрана сжат в точку.
    const css=getComputedStyle(p),have=p.getBoundingClientRect().width;
    if(have<4 || css.visibility==='hidden' || +css.opacity===0 || !onTop(p))continue;
    const size=parseFloat(css.fontSize)*scale(p,root);
    if(size<LETTER-.05)bad.push('буквы '+size.toFixed(1)+' «'+text.slice(0,24)+'»');
    // Сравниваем саму строку с её местом: тени и подложки шире текста по делу.
    line.selectNodeContents(walk.currentNode);
    const box=line.getBoundingClientRect(),name=' «'+text.slice(0,28)+'»';
    if(box.width>have+2)bad.push((css.overflowX==='visible'?'выпирает':'обрезано')+name);
    const y=box.top+box.height/2;
    if([box.left+3,box.right-3].some(x=>visible(p,x,y) && !owns(p,x,y)))bad.push('перекрыто'+name);
  }
  if(touch)for(const b of root.querySelectorAll('button,input,select,a[href]')){
    if(!onTop(b))continue;
    // Область нажатия бывает больше рисунка: подпись поля или невидимая рамка.
    const boxes=[b.getBoundingClientRect()],host=b.closest('label');
    if(host)boxes.push(host.getBoundingClientRect());
    let w=Math.max(...boxes.map(r=>r.width)),h=Math.max(...boxes.map(r=>r.height));
    for(const part of ['::before','::after']){
      const css=getComputedStyle(b,part);
      if(css.content==='none' || css.position!=='absolute')continue;
      w=Math.max(w,parseFloat(css.width)||0);h=Math.max(h,parseFloat(css.height)||0);
    }
    if(w<FINGER-.5 || h<FINGER-.5)bad.push('цель '+w.toFixed(0)+'×'+h.toFixed(0)+' «'+(b.textContent.trim()||b.ariaLabel||b.id).slice(0,20)+'»');
  }
  return bad;
}

export async function checkMenuSize({match:m,coach,input}=window.DBG) {
  const checks=[],bad=[];
  if(m.state!=='intro')throw Error('Нужна обложка до старта матча');
  const look=async(name,wait=320)=>{
    await nap(wait);
    checks.push(name);
    for(const line of measure())bad.push(name+': '+line);
  };
  const tap=id=>el(id).click();
  await look('Обложка');
  tap('sg-weather');await look('Условия');tap('quick-done');
  tap('sg-penalties');await look('Пенальти');tap('pens-close');
  // Фото героя целиком внутри карточки. Волосы начинаются в 5% от верха снимка.
  const cards=()=>all('.cup-side').map(card=>{
    const photo=card.querySelector('.cup-photo').getBoundingClientRect(),name=card.querySelector('h3').getBoundingClientRect();
    if(photo.height && photo.top+photo.height*.05<card.getBoundingClientRect().top)bad.push('У героя срезана голова · '+card.querySelector('h3').textContent);
    return [photo.top,photo.left,name.top];
  });
  tap('sg-match');await look('Выбор хозяев');
  const was=cards();
  document.querySelector('.cup-scout .primary').click();await look('Выбор гостей');
  if(cards().some((card,i)=>card.some((v,k)=>Math.abs(v-was[i][k])>1.5)))bad.push('Карточки команд сдвинулись при смене стороны');
  tap('cup-tab');await look('Кубок мира');if(el('cup-content').querySelector('.cup-side'))cards();
  tap('league-tab');await look('Лига корон');if(el('cup-content').querySelector('.cup-side'))cards();
  tap('cup-close');
  for(let i=0;i<3 && !el('competitions').hidden;i++)tap('cup-close');
  tap('sg-roster');await look('Составы');
  tap('book-cards');await look('Альбом',900);
  tap('book-skills');await look('Навыки',500);
  tap('receive-toggle');await look('Приём');tap('receive-toggle');
  tap('book-scheme');await look('Тактика');
  tap('book-moves');await look('Финты');
  if(!el('move-toggle').hidden){tap('move-toggle');await look('Финты запасных');tap('move-toggle');}
  tap('book-back');
  tap('sg-settings');
  for(const b of all('#setting-pages button')){b.click();await look('Настройки · '+b.textContent.trim());}
  tap('settings-close');
  if(el('sg-sound').getAttribute('aria-pressed')==='true')tap('sg-sound');
  tap('sg-yes');await look('Составы в эфире',900);
  tap('intro-skip');await look('Матч',1500);
  // Подсказка первого матча висит рядом с табло, паузой и мини-картой.
  coach.step=()=>{};
  for(const step of steps){
    coach.close();coach.open(step,input);
    await look('Подсказка · '+step.text,450);
    const a=el('coach').getBoundingClientRect();
    if([...el('coach').children].some(n=>n.getBoundingClientRect().right>a.right))bad.push('Подсказка «'+step.text+'» шире своей плашки');
    for(const id of ['scoreboard','touch-pause','radar']){
      const b=el(id).getBoundingClientRect();
      if(a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top)bad.push('Подсказка «'+step.text+'» задевает '+id);
    }
  }
  coach.close();delete coach.step;
  tap('touch-pause');await look('Пауза');
  tap('pause-report');await look('Протокол');tap('report-next');
  if(el('pause-card').hidden)tap('touch-pause');
  tap('pause-plan');await look('План на матч');
  if(!el('plan-subs').hidden){tap('plan-subs');await look('Замены');tap('sub-cancel');}
  tap('plan-done');
  tap('pause-exit');await look('Выход в меню');tap('leave-back');
  if(bad.length)throw Error(bad.join('\n'));
  return checks;
}
