import {Bench} from './bench.js';
import {rate} from './skills.js';

const el=id=>document.getElementById(id);
const positions={GK:'ВР',FB:'КЗ',CB:'ЦЗ',DM:'ОП',AM:'АП',CM:'ЦП',ST:'НП'};
function button(text,action) {
  const b=document.createElement('button');
  b.type='button';
  b.textContent=text;
  b.onclick=action;
  return b;
}

// Ничего не меняем в живой заявке до явного подтверждения.
// Можно вернуться с паузы к той же очереди и изменить любую пару.
export function mountBench(m,card) {
  const sheet=el('bench-sheet'), open=el('plan-subs'), title=el('plan-topic');
  const field=el('sub-field'), pool=el('sub-pool'), order=el('sub-order');
  const ok=el('sub-confirm');
  let draft,selected;
  const first=node=>node.querySelector('button:enabled');
  function menu() {
    const t=m.humanTeam,b=t?.bench;
    open.hidden=!b?.pool.length || !!m.shootout;
    open.disabled=!!m.changes.item || m.state==='fulltime';
    if(b) open.textContent=b.pending.length ? 'ЗАЯВЛЕНО · '+b.pending.length : 'ЗАМЕНЫ · '+b.left;
  }
  function show() {
    const t=m.humanTeam;
    draft=new Bench(t);
    draft.pending=t.bench.pending.slice();
    draft.history=t.bench.history.slice();
    selected=null;
    card.classList.add('bench-open');
    sheet.hidden=false;
    title.textContent='Замены';
    function row(look,p=null) {
      const action=()=>p?select(p):pick(look);
      const btn=button('',action);
      btn.innerHTML='<b></b><i></i><span></span><strong></strong>';
      const [num,pos,name,end]=btn.children;
      num.textContent=look.number;
      name.textContent=look.name;
      const point=look.profile.position;
      pos.textContent=positions[point]||point;
      if(p) {
        const value=Math.round(p.fitness.condition*100)+'%';
        btn.style.setProperty('--legs',value);
        btn.classList.toggle('exhausted',p.fitness.condition<.48);
        btn.classList.toggle('booked',!!p.cautions);
        btn.classList.toggle('sent',!!p.sentOff);
        end.textContent=p.sentOff?'УДАЛЁН':value;
      } else end.textContent=rate(look.skills,point);
      return btn;
    }
    field.replaceChildren(...t.roster.map(p=>row(p.look,p)));
    pool.replaceChildren(...draft.pool.map(look=>row(look)));
    paint();
    (first(field)||first(order)||ok).focus({preventScroll:true});
    card.scrollTop=field.scrollTop=pool.scrollTop=0;
  }
  function paint() {
    const b=draft;
    const used=b.history.length;
    const count=b.pending.length;
    el('sub-count').textContent='Осталось '+b.left+' из '+(b.left+count+used);
    const info=el('sub-hint');
    info.textContent=!b.left ? (count?'Сними пару из заявки, чтобы её изменить.':'Все замены сделаны.') :
      selected ? (selected.name+' · '+(selected.isKeeper?'Выбери вратаря.':'Выбери игрока со скамейки.')) :
      count ? (m.interval?'Игроки выйдут перед вторым таймом.':'Игроки выйдут при ближайшей остановке.') :
      'Выбери, кто покинет поле, затем — кто выйдет.';
    for(const [i,p] of b.team.roster.entries()) {
      const node=field.children[i];
      const pending=b.pending.find(a=>a.off===p);
      node.setAttribute('aria-pressed',String(p===selected));
      node.disabled=!!pending || !b.left || !b.pool.some(look=>b.can(p,look));
      node.classList.toggle('queued',!!pending);
    }
    for(const [i,look] of b.pool.entries()) {
      const node=pool.children[i];
      node.disabled=!selected || !b.can(selected,look);
      const used=b.history.some(e=>e.on.look===look);
      node.classList.toggle('queued',used || b.pending.some(a=>a.on===look));
      node.lastElementChild.textContent=used?'ВЫХОДИЛ':rate(look.skills,look.profile.position);
    }
    order.replaceChildren(...b.pending.map(({off,on})=>{
      const undo=button('',()=>{
        b.cancel(off);selected=null;paint();
        field.children[off.homeIdx].focus();
      });
      undo.textContent=off.number+' → '+on.number+'  ×';
      undo.title='Отменить замену '+off.name+' на '+on.name;
      undo.setAttribute('aria-label',undo.title);
      return undo;
    }));
    ok.textContent=count?'ПОДТВЕРДИТЬ · '+count:b.team.bench.pending.length?'СНЯТЬ ЗАЯВКУ':'ГОТОВО';
  }
  function select(p) {
    selected=selected===p?null:p;
    paint();
    if(selected)first(pool)?.focus();
  }
  function pick(look) {
    if(!selected || !draft.add(selected,look))return;
    selected=null;
    paint();
    ok.focus({preventScroll:true});
  }
  function leave(save) {
    if(sheet.hidden)return;
    if(save) {
      draft.team.bench.pending=draft.pending;
      for(const e of draft.pending)m.changes.prepare(draft.team,e.on);
    }
    sheet.hidden=true;
    card.classList.remove('bench-open');
    title.textContent='План на матч';
    menu();
    open.focus();
  }
  open.onclick=show;
  el('sub-cancel').onclick=()=>leave(false);
  return {menu,leave,opened:()=>!sheet.hidden};
}
