// Схема всегда ориентирована слева направо, как доска в раздевалке.
// Нагрузка и запас рывка берутся у конкретного игрока прямо на паузе.
import { mountBench } from './bench-view.js';
import { paintFlag } from './telecast.js';
import { boardSlots, formation } from './lineup.js';
import { place } from './menu-ui.js';

const el=id=>document.getElementById(id);
const plans={
  block:{cols:[8,24,46,71], wide:28,
    text:'Садимся ближе к воротам и сужаем центр. Крайние защитники остаются сзади. Для контратаки ищи нападающих.'},
  auto:{cols:[8,29,55,81], wide:36,
    text:'Тренер следит за счётом. В концовке команда отходит, если ведёт, и подключает ещё одного игрока, если уступает.'},
  press:{cols:[8,36,63,89], wide:38,
    text:'После потери один идёт в отбор, второй перекрывает ближний пас. Расход сил выше. За спинами защитников больше места.'}
};

export function mountPlan(m,pauseCard,stepFocus) {
  const card=el('tactics'), options=[...card.querySelectorAll('.plan-options button')];
  const bench=mountBench(m,card);
  const marks=Array.from({length:11},()=>{
    const node=document.createElement('span');
    node.innerHTML='<b></b><small></small><i></i><i></i>';
    el('plan-board').append(node);
    return node;
  });
  let from,selected;
  const opened=()=>!card.hidden;
  function preview(key) {
    selected=key;
    const plan=plans[key];
    for(const b of options) b.setAttribute('aria-pressed',String(b.value===key));
    const off=m.humanTeam.roster.filter(p=>p.sentOff).map(p=>'№'+p.number+' '+p.name);
    el('plan-info').textContent=(off.length?(off.length===1?'Удалён с поля ':'Удалены с поля ')+off.join(', ')+'. ':'')+plan.text;
    for(const node of marks) node.hidden=true;
    const slots=boardSlots(m.humanTeam.style.tactics, plan.cols, plan.wide);
    m.humanTeam.players.forEach(p=>{
      const i=p.duty, node=marks[i];
      node.hidden=false;
      node.classList.toggle('booked',!!p.cautions);
      place(node,slots[i].x,slots[i].y);
      const {condition,reserve}=p.fitness;
      const [num,name,legs,wind]=node.children;
      num.textContent=p.number;
      name.textContent=p.name;
      legs.style.setProperty('--level',Math.round(condition*100)+'%');
      wind.style.setProperty('--level',Math.round(reserve*100)+'%');
      node.setAttribute('aria-label',p.number+' '+p.name+', силы '+Math.round(condition*100)+'%, рывок '+Math.round(reserve*100)+'%');
      node.classList.toggle('low',reserve<.27);
    });
  }
  function show(e) {
    if (m.watching) return;
    from=e.currentTarget;
    if (from===el('pause-plan')) pauseCard.hidden=true;
    else m.hud.statsCard.classList.remove('show');
    card.hidden=false;
    bench.menu();
    const team=m.humanTeam.data;
    const mark=document.createElement('span');
    paintFlag(mark,team);
    el('plan-team').replaceChildren(mark,team.name+' · '+formation(m.humanTeam.style.tactics,m.humanTeam.players));
    preview(m.humanTeam.plan);
    options.find(b=>b.value===selected).focus({preventScroll:true});
    card.scrollTop=0;
  }
  function close(save) {
    if (!opened()) return;
    if(bench.opened()) {
      bench.leave(save);
      if(!save)return;
    }
    if (save && !m.watching) {
      const t=m.humanTeam;
      t.plan=selected;
      t.readPlan();
      t.trap=null;
      if(t.plan==='block') {
        t.recovery=0;
        t.overlapper=t.overlapTarget=null;
      }
      t._coachTimer=0;
    }
    card.hidden=true;
    if (from===el('pause-plan')) pauseCard.hidden=false;
    else m.hud.statsCard.classList.add('show');
    from.focus({preventScroll:true});
  }
  for (const b of options) b.addEventListener('click',()=>preview(b.value));
  el('sub-confirm').onclick=()=>close(true);
  el('plan-done').addEventListener('click',()=>close(true));
  for (const id of ['pause-plan','report-plan']) el(id).addEventListener('click',show);
  card.addEventListener('pointerdown',e=>e.stopPropagation());
  window.addEventListener('keydown',e=>{
    if (!opened()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.repeat) return;
    if (e.key==='Tab'||e.key.startsWith('Arrow')) {
      stepFocus(card,e.shiftKey||e.key==='ArrowLeft'||e.key==='ArrowUp');
    } else if(e.key==='Escape') close(false);
    else if(e.key==='Enter'||e.key===' ') {
      if(card.contains(document.activeElement)) document.activeElement.click();
    }
  },true);
  return {card,opened,close};
}
