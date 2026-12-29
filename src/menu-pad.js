// Одна обработка нажатия для всех окон. Крестовина и левый стик ходят
// по пунктам. Повторяем только направление, пока открыт тот же раздел.
import { el, cycle, stepFocus, stepValue, spatialFocus } from './menu-ui.js';

const arrows=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];

function settings(menu,key,edge) {
  if(key==='Escape') { el('settings-close').click();return; }
  if(edge&0x30)return menu.settings.turn(edge&16?-1:1);
  const b=document.activeElement;
  if(!key)return;
  if(key!=='Enter')return menu.settings.arrow(key);
  if(!el('settings').contains(b))return stepFocus(el('settings'),false);
  if(b.matches('select,[role=switch]'))return stepValue(b,1);
  if(b.matches('input,#guide-list,#setting-pages button'))return menu.settings.arrow('ArrowDown');
  b.click();
}

function book(album,key,edge) {
  if(edge&0x30) {
    const tabs=[...document.querySelectorAll('.book-nav button[aria-pressed]')];
    const current=tabs.findIndex(b=>b.getAttribute('aria-pressed')==='true');
    cycle(tabs,current,edge&16?-1:1).click();
  } else if((edge&4) && el('book-scheme').getAttribute('aria-pressed')==='true') {
    const modes=[...el('scheme-phases').children];
    cycle(modes,modes.findIndex(b=>b.getAttribute('aria-pressed')==='true'),1).click();
  } else if((edge&4) && el('book-skills').getAttribute('aria-pressed')==='true') {
    el('receive-toggle')?.click();
  } else if((edge&4) && el('book-moves').getAttribute('aria-pressed')==='true' && !el('move-toggle').hidden) {
    el('move-toggle').click();
  } else if(key) album.navigate(key);
}

export function mountMenuPad(menu) {
  let prev=0, axis=0, held=0, last=null;
  const pointer=()=>document.body.classList.remove('menu-pad');
  for(const ev of ['pointerdown','keydown']) window.addEventListener(ev,pointer,true);
  return (pad,dt,reviewing)=>{
    const {input,album,fixture}=menu;
    if(!pad) {
      if(last || prev)pointer();
      last=null;
      prev=axis=held=0;
      return;
    }
    const x=pad.axes?.[0]||0,y=pad.axes?.[1]||0;
    if(Math.max(Math.abs(x),Math.abs(y))<.32) axis=0;
    else if(Math.max(Math.abs(x),Math.abs(y))>.58)
      axis=Math.abs(x)>Math.abs(y)?(x<0?14:15):(y<0?12:13);
    let now=0;
    for(const i of [0,1,2,4,5,12,13,14,15]) if(pad.buttons[i]?.pressed) now|=1<<i;
    if(axis && !(now&0xf000)) now|=1<<axis;
    let edge=now & ~prev;
    const move=now&0xf000;
    const root=reviewing || document.body.classList.contains('pad-edit') ? null :
      !el('screen-help').hidden ? el('screen-help') :
      el('settings').classList.contains('show') ? el('settings') :
      album?.open ? el('match-book') :
      menu.open ? menu.panel() : fixture?.panel();
    if(!root || last!==root || !move || move!==(prev&0xf000)) held=0;
    else if((held+=dt)>.41) {edge|=move; held-=.115;}
    prev=now;
    last=root;
    if(!root || !edge) return;
    const key=edge&2?'Escape':edge&1?'Enter':arrows.find((_,i)=>edge&(1<<(i+12)));
    document.body.classList.add('menu-pad');
    if(edge&3) {
      menu.button=edge&2?1:0;
      if(input)input.menuButton=menu.button;
    }
    if(root.id==='screen-help') {
      if(edge&3) el('screen-dismiss').click();
    } else if(root.id==='match-book') book(album,key,edge);
    else if(root.id==='settings') settings(menu,key,edge);
    else if(!key) return;
    else if(menu.open)menu.navigate(key);
    else if(root.id==='pause-card') {
      const back=el('leave-game').hidden ? el('pause-resume') : el('leave-back');
      if(key==='Escape')back.click();
      else if(key==='Enter')(root.contains(document.activeElement)?document.activeElement:back).click();
      else spatialFocus(root,key,back);
    } else fixture.choose(root,key);
  };
}
