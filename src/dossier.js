// Разворот альбома читает те же профили, что и игроки на поле.
// На нём нет собственного матча или рендера, только уже напечатанная наклейка.
import { MOVES, repertoire, standard } from './moves.js';
import { SKILLS, TRAITS, rate, receiveRatings, duelRating } from './skills.js';
import { boardSlots, formation } from './lineup.js';
import { paintFlag } from './telecast.js';
import { icon } from './menu-ui.js';
import { attackingPoint, defendingPoint } from './ai/patterns.js';
import { CONFIG } from './config.js';

const el = id => document.getElementById(id);
const groups = [
  ['Физика','speed','acceleration','agility','strength','stamina'],
  ['Техника','control','dribble','shortPass','longPass','crossing'],
  ['Удар','finishing','longShot','power','heading','setPiece'],
  ['Оборона','tackle','marking','interception','positioning','aerial'],
  ['Игра и характер','vision','movement','instinct','composure','leadership'],
  ['В воротах','reflexes','handling','rushing'],
];

const position = {
  GK:'Вратарь', CB:'Центральный защитник', FB:'Крайний защитник',
  DM:'Опорный полузащитник', CM:'Центральный полузащитник',
  AM:'Атакующий полузащитник', ST:'Нападающий',
};

function tag(name, content, css) {
  const node=document.createElement(name);
  if (css) node.className=css;
  node.textContent=content ?? '';
  return node;
}

function section([title,...keys], scores) {
  const box=tag('section');
  box.append(tag('h3', title));
  for (const key of keys) {
    const row=tag('div'), value=scores[key];
    row.dataset.skill=key;
    const bar=tag('i');
    bar.style.setProperty('--points',value+'%');
    if (value>=90) row.className='exceptional';
    row.append(tag('span',SKILLS[key]),bar,tag('b',value));
    box.append(row);
  }
  return box;
}

const directions={side:'Вбок',back:'Назад',sprint:'Вбок на рывке'};
const common={step:'Без направления',past:'По ходу бега',croq:'Вбок',roul:'Назад',
  fake:'Shift + D · LT + B · «Удар» вниз'};
function showBench(open) {
  el('move-standards').hidden=open;
  el('move-bench').hidden=!open;
  el('move-caption').textContent=open?'Запасные':'У всех игроков';
  el('move-toggle').replaceChildren(...open ? [icon('left'),'Общие финты'] : ['Запасные',icon('right')]);
  el('move-toggle').setAttribute('aria-expanded',String(open));
}
function benchMoves(bench) {
  const table=el('move-bench');
  table.replaceChildren();
  el('move-toggle').hidden=!bench?.length;
  if(!bench?.length)return showBench(false);
  const head=table.createTHead().insertRow();
  for(const name of ['Игрок',...Object.values(directions)])head.append(tag('th',name));
  const body=table.createTBody();
  for(const sub of bench) {
    const row=body.insertRow(), moves=repertoire(sub);
    row.append(tag('th',sub.number+' '+sub.name));
    for(const slot of Object.keys(directions))row.insertCell().textContent=MOVES[moves[slot]][0];
  }
}
function showMoves(p,bench) {
  el('move-tip').textContent=p.profile?.position==='GK'
    ? 'С мячом в руках нажми Shift / LT или смахни с «Рывка» вверх. Положи мяч на газон и меняй курс.'
    : 'Разгонись с мячом и резко смени направление стиком или стрелками.';
  benchMoves(bench);
  const list=el('move-list');
  const old=el('move-common');
  list.replaceChildren();
  const moves=repertoire(p);
  for(const slot of Object.keys(directions)) {
    const key=moves[slot];
    const row=tag('div');
    row.dataset.slot=slot;
    row.dataset.move=key;
    const [name,detail]=MOVES[key];
    row.append(tag('strong',directions[slot]),tag('b',name),tag('p',detail));
    list.append(row);
  }
  if(old.childElementCount)return;
  for(const key of standard) {
    const row=tag('div');
    row.append(tag('span',common[key]),tag('b',MOVES[key][0]));
    old.append(row);
  }
}

// В сводке используем те же оценки, что на поле. Для сравнения скамейки
// достаточно данных заявки, запасным не нужны отдельные портреты.
function showReception(grid,team,player,expanded) {
  const parts={foot:'Стопой',thigh:'Бедром',chest:'Грудью',head:'Головой',duel:'Верх'};
  const ratings=p=>({...receiveRatings(p.skills),duel:duelRating(p)});
  const hint='Верх — борьба за мяч в воздухе. Важны рост, прыжок, сила, выбор места и игра головой. У вратаря учитываются выходы и ловля.';
  const line=tag('button',null,'skill-receive'), title=tag('strong');
  const table=tag('table'), r=ratings(player);
  table.id='receive-team';
  table.setAttribute('aria-label','Приём и борьба в воздухе · '+team.name);
  line.id='receive-toggle';
  line.type='button';
  line.setAttribute('aria-controls',table.id);
  line.append(title);
  for(const [part,name] of Object.entries(parts)) {
    const mark=tag('b',r[part],r[part]>=90?'exceptional':'');
    mark.dataset.part=part;
    const item=tag('span',name);
    if(part==='duel')item.title=hint;
    item.append(mark);
    line.append(item);
  }
  function toggle(open) {
    if(open && !table.rows.length) {
      for(const [group,players] of [['Основа',team.squad],['Запасные',team.bench]]) {
        if(!players?.length)continue;
        const body=table.createTBody(), header=body.insertRow();
        for(const name of [group,...Object.values(parts)])header.append(tag('th',name));
        header.lastChild.title=hint;
        for(const mate of players) {
          const row=body.insertRow(), marks=mate.skills && ratings(mate);
          row.dataset.number=mate.number;
          if(mate===player)row.setAttribute('aria-current','true');
          row.append(tag('th',mate.number+'  '+mate.name));
          for(const k of Object.keys(parts)) {
            const cell=row.insertCell();
            cell.append(tag('b',marks?.[k] ?? '—',marks?.[k]>=90?'exceptional':''));
          }
        }
      }
    }
    grid.classList.toggle('comparing',open);
    table.hidden=!open;
    line.setAttribute('aria-expanded',String(open));
    title.replaceChildren(...open ? [icon('left'),'Навыки'] : ['Приём',icon('right')]);
    line.title=open?'Вернуться к навыкам':'Сравнить игроков команды';
  }
  grid.append(table,line);
  line.onclick=()=>toggle(table.hidden);
  toggle(expanded);
}

function showSkills(team,i,picture,moves) {
  const p=team.squad[i], f=p.profile;
  el('skill-picture').replaceChildren(picture);
  el('skill-name').textContent=p.name;
  const rank=el('skill-rank');
  rank.replaceChildren();
  const grid=el('skill-grid');
  const expanded=el('receive-toggle')?.getAttribute('aria-expanded')==='true';
  grid.classList.remove('comparing');
  grid.replaceChildren();
  grid.hidden=moves;
  el('move-grid').hidden=!moves;
  if(moves)showMoves(p,team.bench);
  const traits=el('skill-traits');
  traits.replaceChildren();
  if (!p.skills || !f) {
    el('skill-style').textContent='Нет оценок';
    el('skill-detail').textContent='Для этого игрока в составе пока нет профиля.';
    return;
  }
  const rating=rate(p.skills,f.position);
  const score=tag('b',rating);
  score.title='Общая оценка по позиции из 100';
  const leg={L:'Левая нога',R:'Правая нога',B:'Обе ноги'};
  const role=tag('span',position[f.position]);
  role.append(tag('small',leg[f.foot]));
  rank.append(score,role);
  el('skill-style').textContent=f.style;
  el('skill-detail').textContent=f.detail;
  for(const t of f.traits) traits.append(tag('span',TRAITS[t]));
  if(moves)return;
  grid.append(...groups.map(g=>section(g,p.skills)));
  showReception(grid,team,p,expanded);
}

// Один эпизод для обеих сборных. Подаём в общий расчёт только
// положение мяча, не переставляя живых игроков во время паузы.
function phaseSlots(team,phase) {
  const attack=phase==='attack', s=team.side, F=CONFIG.field;
  const b={x:(attack ? 17 : -11)*s,z:-17*s};
  const view={side:s,style:team.style,defence:team.defence,plan:team.plan,phase:'PROGRESS',
    defLineX:team.defLineTarget({mesh:{position:b}})};
  const position=attack ? attackingPoint : defendingPoint;
  const plot=p=>({x:50+92*s*p.x/F.length,y:50+92*s*p.z/F.width});
  // В альбоме остаётся исходный замысел тренера. Если после удаления
  // полузащитник подменяет защитника, его текущая роль есть на паузе.
  const slots=team.bench.starters.map(p=>{
    if(p.isKeeper) return {x:8,y:50};
    const role=p.duty===p.homeIdx ? p : {homeIdx:p.homeIdx,ability:p.ability};
    return plot(position(view,role,b));
  });
  // Цифра на маленьком экране шире игрока. Чуть разводим только
  // плашки на доске, оставляя привычные стороны и расстояния линий.
  const ball=plot(b), points=[...slots,ball];
  for(let n=0;n<16;n++) for(let i=0;i<slots.length;i++) {
    const a=slots[i];
    for(let j=i+1;j<points.length;j++) {
      const b=points[j], isBall=b===ball;
      const dx=b.x-a.x, dy=b.y-a.y;
      const x=(isBall ? 6.1 : 8.35)-Math.abs(dx), y=(isBall ? 8.9 : 11.55)-Math.abs(dy);
      if(x<=0 || y<=0) continue;
      const axis=x<y ? 'x' : 'y';
      const push=(Math.sign(b[axis]-a[axis])||1)*Math.min(x,y)*(isBall?1:.5);
      a[axis]-=push;
      if(!isBall) b[axis]+=push;
    }
  }
  return {slots,ball};
}

function moveBoard(team,phase) {
  const field=el('scheme-board'), tabs=el('scheme-phases'), t=team.style.tactics;
  tabs.hidden=!t || !team.bench;
  if(tabs.hidden)phase='lineup';
  for(const b of tabs.children) b.setAttribute('aria-pressed',String(phase===b.value));
  const {slots,ball}=phase==='lineup' ? {slots:boardSlots(t,[9,28,57,89],36)} : phaseSlots(team,phase);
  field.dataset.phase=phase;
  field.querySelectorAll('button').forEach((dot,i)=>{
    dot.style.left=slots[i].x+'%';
    dot.style.top=slots[i].y+'%';
  });
  const symbol=field.querySelector('i');
  symbol.hidden=!ball;
  if(ball) {
    symbol.style.left=ball.x+'%';
    symbol.style.top=ball.y+'%';
  }
}

function showScheme(team,tactics,chosen,open) {
  const field=el('scheme-board');
  field.replaceChildren(el('plan-board').querySelector('svg').cloneNode(true));
  const ball=tag('i');
  ball.setAttribute('aria-hidden','true');
  const legend=tag('strong');
  const name=i=>legend.textContent=team.squad[i].number+'  '+team.squad[i].name;
  name(chosen);
  field.append(ball,legend);
  for(const [i,p] of team.squad.entries()) {
    const dot=tag('button');
    dot.type='button';
    dot.setAttribute('aria-label',p.number+' · '+p.name+' · Навыки');
    dot.setAttribute('aria-current',String(i===chosen));
    dot.append(tag('b',p.number),tag('span',p.name));
    dot.addEventListener('focus',()=>name(i));
    dot.addEventListener('click',()=>open(i));
    field.append(dot);
  }
  const info=el('scheme-notes');
  info.replaceChildren(tag('h2',tactics?.title ?? 'Базовая схема'));
  if (!tactics) return;
  info.append(tag('h3','С мячом'),tag('p',tactics.inPossession),
    tag('h3','Смена владения'),tag('p',tactics.transition),tag('h3','Стандарты'));
  for (const [key,label] of [['left','Угловой слева'],['right','Угловой справа'],
    ['near','На ближней штанге'],['free','Ближний штрафной'],['distant','Дальний штрафной'],['penalty','Пенальти']]) {
    const p=team.squad[tactics.setPieces?.[key]];
    if(!p) continue;
    const row=tag('div');
    row.append(tag('span',label),tag('b',p.number+'  '+p.name));
    info.append(row);
  }
}

export function mountDossier(teams, switchTeam, flip, open) {
  const tabs=el('dossier-switch');
  showBench(false);
  el('move-toggle').addEventListener('click',()=>showBench(el('move-bench').hidden));
  let active=teams[0], phase='lineup';
  for(const b of el('scheme-phases').children) b.addEventListener('click',()=>{
    phase=b.value;
    moveBoard(active,phase);
  });
  teams.forEach(({data},i)=>{
    const b=tag('button',data.short);
    b.type='button';
    b.setAttribute('aria-label',data.name);
    b.addEventListener('click',()=>switchTeam(i));
    tabs.append(b);
  });
  el('skill-prev').addEventListener('click',()=>flip(-1));
  el('skill-next').addEventListener('click',()=>flip(1));
  return (side,i,scheme,picture,moves=false)=>{
    const {data,style}=teams[side];
    const mark=tag('span','','flag');
    paintFlag(mark,data);
    el('dossier-team').replaceChildren(mark,tag('span',data.name),tag('b',formation(style.tactics)));
    for (const [j,b] of [...tabs.children].entries()) b.setAttribute('aria-pressed',String(j===side));
    el('skill-page').hidden=scheme;
    el('scheme-page').hidden=!scheme;
    if (scheme) {
      active=teams[side];
      showScheme(data,style.tactics,i,open);
      moveBoard(active,phase);
    } else showSkills(data,i,picture,moves);
    el('dossier').scrollTop=0;
  };
}
