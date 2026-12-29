// Одна обработка нажатия для всех окон. Крестовина и левый стик ходят
// по пунктам. Повторяем только направление, пока открыт тот же раздел.
import { stepFocus } from './album.js';

const el=id=>document.getElementById(id);
const cycle=(list,at,step)=>list[(at+step+list.length)%list.length];
const arrows=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];

function cover(key) {
  const start=el('sg-yes');
  const rows=['#side-modes','#light-modes','#weather-modes','#level-modes','.sg-row','#cover-links']
    .map(id=>[...document.querySelectorAll('#sound-gate '+id+' button:not(:disabled)')]);
  rows[2].push(el('random-conditions'));
  const active=rows.some(r=>r.includes(document.activeElement))?document.activeElement:start;
  const row=rows.find(r=>r.includes(active));
  if(key==='Enter') { active.click();return; }
  if(key==='Escape') { start.focus();return; }
  const dir=key==='ArrowUp'||key==='ArrowLeft'?-1:1;
  if(key==='ArrowUp'||key==='ArrowDown') {
    const next=cycle(rows,rows.indexOf(row),dir);
    (next.find(b=>b.getAttribute('aria-pressed')==='true') || next[0]).focus();
  } else cycle(row,row.indexOf(active),dir).focus();
}

function settings(root,key) {
  const b=document.activeElement;
  if(key==='Escape') { el('settings-close').click();return; }
  if(key==='ArrowUp'||key==='ArrowDown'||!root.contains(b)) {
    stepFocus(root,key==='ArrowUp');return;
  }
  const dir=key==='ArrowLeft'?-1:1;
  if (key==='Enter' && !b.matches('input,select')) { b.click();return; }
  if (b.matches('select')) {
    const options=[...b.options].filter(o=>!o.disabled);
    const value=cycle(options,options.indexOf(b.selectedOptions[0]),dir);
    if(!value || b.value===value.value) return;
    b.value=value.value;
  } else if (b.matches('input[type=range]')) {
    if (key==='Enter') {stepFocus(root,false);return;}
    const old=b.value;
    if (dir<0) b.stepDown(); else b.stepUp();
    if(old===b.value) return;
  } else {
    stepFocus(root,dir<0);
    return;
  }
  b.dispatchEvent(new Event('input',{bubbles:true}));
  b.dispatchEvent(new Event('change',{bubbles:true}));
}

function book(album,key,edge) {
  if(edge&0x30) {
    const tabs=[...document.querySelectorAll('.book-nav button[aria-pressed]')];
    const current=tabs.findIndex(b=>b.getAttribute('aria-pressed')==='true');
    cycle(tabs,current,edge&16?-1:1).click();
  } else if((edge&4) && el('book-scheme').getAttribute('aria-pressed')==='true') {
    const modes=[...el('scheme-phases').children];
    cycle(modes,modes.findIndex(b=>b.getAttribute('aria-pressed')==='true'),1).click();
  } else if((edge&4) && el('book-moves').getAttribute('aria-pressed')==='true' && !el('move-toggle').hidden) {
    el('move-toggle').click();
  } else if(key) album.navigate(key);
}

export function mountMenuPad(input,album,fixture) {
  let prev=0, axis=0, held=0, last=null;
  const pointer=()=>document.body.classList.remove('menu-pad');
  for(const ev of ['pointerdown','keydown']) window.addEventListener(ev,pointer,true);
  return (pad,dt,reviewing)=>{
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
      !el('sound-gate').classList.contains('hide') ? el('sound-gate') : fixture?.panel();
    if(!root || last!==root || !move || move!==(prev&0xf000)) held=0;
    else if((held+=dt)>.41) {edge|=move; held-=.115;}
    prev=now;
    last=root;
    if(!root || !edge) return;
    const key=edge&2?'Escape':edge&1?'Enter':arrows.find((_,i)=>edge&(1<<(i+12)));
    document.body.classList.add('menu-pad');
    if(edge&3) input.menuButton=edge&2?1:0;
    if(root.id==='screen-help') {
      if(edge&3) el('screen-dismiss').click();
    } else if(root.id==='match-book') book(album,key,edge);
    else if(!key) return;
    else if(root.id==='sound-gate') cover(key);
    else if(root.id==='settings') settings(root,key);
    else fixture.choose(root,key);
  };
}
