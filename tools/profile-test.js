// В новой вкладке до свистка. Оба альбома и карточки используют живой состав.
import { matchRandom, sequence } from '../src/match-random.js';
import { spotToWorld } from '../src/setpieces.js';
import { repertoire, MOVES, standard } from '../src/moves.js';
import { SKILLS, TRAITS, rate, receiveRatings, duelRating } from '../src/skills.js';
import { formation, boardSlots } from '../src/lineup.js';

const pick=s=>document.querySelector(s);
const list=s=>[...document.querySelectorAll(s)];
const key=k=>window.dispatchEvent(new KeyboardEvent('keydown',{key:k,code:k,bubbles:true,cancelable:true}));
const ok=(v,reason)=>{ if(!v) throw Error(reason); };

export async function checkProfiles({match}) {
  ok(match.state==='intro','Нужна свежая вкладка на обложке');
  const clock=match.clock, poses=()=>match.allPlayers.map(p=>p.group.position.toArray().join()).join('|');
  const before=poses(), bottom=()=>pick('#match-book').getBoundingClientRect().bottom;
  const fit=sel=>{
    const node=pick(sel);
    const {left,bottom:b}=node.getBoundingClientRect();
    const screen=pick('#tv-screen').getBoundingClientRect();
    // Наклон плашек выступает на полбуквы за свою колонку. Нужна
    // граница видимого экрана и кнопок, а не рамка родителя.
    const right=left+node.scrollWidth;
    ok(b<bottom()+.5 && right<=screen.right+1 && left>=screen.left-1,
       'За границами страницы '+sel+' y '+Math.round(b)+'/'+Math.round(bottom())+' x '+Math.round(right)+'/'+Math.round(screen.right));
  };
  const verify=(p)=>{
    ok(!pick('#skill-page').hidden && pick('#skill-name').textContent===p.name,'Выбор '+p.name);
    const f=p.profile;
    ok(Number(pick('#skill-rank b').textContent)===rate(p.skills,f.position),'Общая оценка '+p.name);
    ok(pick('#skill-style').textContent===f.style && pick('#skill-detail').textContent===f.detail,'Роль '+p.name);
    ok(list('#skill-traits span').every((s,i)=>s.textContent===TRAITS[f.traits[i]]),'Черты '+p.name);
    const r={...receiveRatings(p.skills),duel:duelRating(p)};
    const marks=list('#skill-grid .skill-receive b');
    ok(marks.length===5 && marks.every(el=>Number(el.textContent)===r[el.dataset.part]),'Приём '+p.name);
    fit('.skill-receive');
    const rows=list('#skill-grid [data-skill]');
    ok(rows.length===Object.keys(SKILLS).length,'Количество оценок');
    for(const row of rows) {
      const k=row.dataset.skill;
      ok(row.querySelector('span').textContent===SKILLS[k] &&
        Number(row.querySelector('b').textContent)===p.skills[k],'Навык '+k+' у '+p.name);
    }
    fit('#skill-page');
    fit('#skill-grid');
    fit('#skill-bio');
  };
  let count=0;
  try {
    await document.fonts.ready;
    pick('#sg-roster').click();
    pick('#book-scheme').click();
    for(const [side,t] of match.teams.entries()) {
      const squad=t.data.squad, slots=boardSlots(t.style.tactics,[9,28,57,89],36);
      list('#dossier-switch button')[side].click();
      ok(pick('#dossier-team b').textContent===formation(t.style.tactics),'Номер схемы');
      const positions=()=>list('#scheme-board button').map(b=>[parseFloat(b.style.left),parseFloat(b.style.top)]);
      const phase=value=>{
        const b=pick('#scheme-phases [value="'+value+'"]');
        b.click();
        ok(b.getAttribute('aria-pressed')==='true','Выбрана фаза '+value);
        fit('#scheme-page');
        return positions();
      };
      const base=positions(), attack=phase('attack'), defence=phase('defence');
      // При тройке центральных за ширину отвечают игроки следующей линии.
      const {lines,shape}=t.style.tactics;
      const width=lines[0].length===3 ? lines[1] : lines[0];
      const left=width[0],right=width.at(-1);
      ok(shape[left][1]<0 && shape[right][1]>0 && attack[left][1]<50 && attack[right][1]>50,
        'Поле всегда развёрнуто вправо · '+t.data.name);
      ok(attack[left][0]>defence[left][0]+18 && attack[right][0]>defence[right][0]+13,
        'Подключения на краях · '+t.data.name);
      ok(lines.at(-1).every(i=>attack[i][0]>defence[i][0]),'Перестроение впереди');
      ok(attack.concat(defence).flat().every(n=>n>=4 && n<=96),'Расстановка в границах поля');
      ok(JSON.stringify(phase('lineup'))===JSON.stringify(base),'Восстановлена схема');
      for(const [i,p] of squad.entries()) {
        const b=list('#scheme-board button')[i];
        ok(b.querySelector('span').textContent===p.name && Number(b.querySelector('b').textContent)===p.number &&
          Math.abs(parseFloat(b.style.top)-slots[i].y)<.01,'Позиция '+p.name);
        b.click();
        verify(p);
        if(i===0) {
          const button=pick('#receive-toggle'), roster=[...squad,...(t.data.bench || [])];
          const top=button.getBoundingClientRect().top;
          button.click();
          const table=pick('#receive-team'), players=list('#receive-team tr[data-number]');
          ok(!table.hidden && getComputedStyle(pick('#skill-grid section')).visibility==='hidden' && button.getAttribute('aria-expanded')==='true' &&
             players.length===roster.length && players.every((row,j)=>{
               const player=roster[j], r={...receiveRatings(player.skills),duel:duelRating(player)};
               return Number(row.dataset.number)===player.number && row.cells[0].textContent.includes(player.name) &&
                 ['foot','thigh','chest','head','duel'].every((part,k)=>Number(row.cells[k+1].textContent)===r[part]);
             }),'Приём и борьба в воздухе у основы и запасных');
          ok(Math.abs(button.getBoundingClientRect().top-top)<1 && table.getBoundingClientRect().bottom<=top+.5,
             'Кнопка сравнения остаётся под таблицей');
          fit('#receive-team');fit('#skill-grid');fit('#skill-page');
          button.click();
          ok(table.hidden && getComputedStyle(pick('#skill-grid section')).visibility==='visible','Возврат к личным навыкам');
          verify(p);
        }
        pick('#book-moves').click();
        const rows=list('#move-list>div'),sets=repertoire(p);
        ok(!pick('#move-grid').hidden && pick('#skill-grid').hidden &&
           rows.length===3 && pick('#skill-name').textContent===p.name &&
           rows.every(r=>sets[r.dataset.slot]===r.dataset.move &&
             r.querySelector('b').textContent===MOVES[r.dataset.move][0]),'Финты '+p.name);
        ok(list('#move-common b').every((b,i)=>b.textContent===MOVES[standard[i]][0]) &&
           list('#move-common b').length===5,'Базовые финты '+p.name);
        fit('#move-grid');
        fit('#skill-page');
        if(i===0 && t.data.bench?.length) {
          const button=pick('#move-toggle');
          ok(!button.hidden,'Доступны запасные');
          button.click();
          const subs=list('#move-bench tbody tr');
          ok(!pick('#move-bench').hidden && pick('#move-standards').hidden &&
             subs.length===t.data.bench.length && t.data.bench.every((sub,j)=>{
               const sets=repertoire(sub), cells=subs[j].cells;
               return cells[0].textContent===sub.number+' '+sub.name &&
                  ['side','back','sprint'].every((slot,k)=>cells[k+1].textContent===MOVES[sets[slot]][0]);
             }),'Личные приёмы запасных');
          fit('#move-bench');
          fit('#skill-page');
          button.click();
          ok(pick('#move-bench').hidden && !pick('#move-standards').hidden,'Возврат к общим финтам');
        }
        if(i===1) {
          key('ArrowRight');
          ok(!pick('#move-grid').hidden && pick('#skill-name').textContent===squad[2].name,'Листание финтов');
          key('ArrowLeft');
        }
        count++;
        pick('#book-scheme').click();
      }
      key('ArrowRight');
      key('Enter');
      verify(squad[0]);
      key('ArrowLeft');
      verify(squad.at(-1));
      pick('#skill-next').click();
      verify(squad[0]);
      pick('#book-cards').click();
      ok(pick('#album-detail b').textContent===squad[0].name && pick('#album-team').textContent===t.data.name,
        'Из досье в правильный альбом');
      pick('.album-rank').click();
      verify(squad[0]);
      pick('#book-scheme').click();
    }
    key('ArrowDown');
    ok(pick('#dossier-team span:nth-child(2)').textContent===match.teams[0].data.name,'Команда по стрелке');
    key('Escape');
    ok(pick('#match-book').hidden,'Выход по Esc');
    ok(match.state==='intro' && match.clock===clock && poses()===before,'До игры время и позиции должны сохраниться');
    return {count,ratings:count*Object.keys(SKILLS).length,teams:match.teams.map(t=>formation(t.style.tactics))};
  } finally {
    if (!pick('#match-book').hidden) pick('#book-back').click();
  }
}

// Сравниваем обе стороны на реальном шаге матча с заданной схемой углового.
export function checkPlayStyles({match:m,ball,goals,CONFIG:C}) {
  ok(m.state==='intro','Нужна обложка до стартового свистка');
  const [home,away]=m.teams, prev=matchRandom.next, result=[];
  const goal=C.field.length/2, line=C.field.width/2, dt=1/60;
  const start=(team,type,x,z)=>{
    matchRandom.next=sequence(38);
    m.kickoff(0);
    goals.reset();
    Object.assign(m,{state:'play',opening:5,introCam:null,clock:30,stoppage:0});
    // Контратаку заканчивает сейв на угловой. Исходно игроки ещё в движении.
    const s=team.side;
    for(const t of m.teams) for(const p of t.players) {
      const slot=t.style.tactics.shape[p.homeIdx];
      if(!slot) { p.reset(-t.side*(goal-1),0,t.side*Math.PI/2); continue; }
      const u=t===team ? Math.min(goal-7,26+slot[0]) : goal-6-slot[2];
      p.reset(s*u,(t===team?slot[1]:slot[3])*t.side,t.side*Math.PI/2);
    }
    ball.mesh.position.set(x,C.ball.radius,z);
    matchRandom.next=()=>0;
    m.beginRestart(type,team,x,z);
    matchRandom.next=sequence(38);
    return m.restart;
  };
  const play=()=>{
    for(let i=0;i<460 && m.state==='restart';i++) {
      m.input.update(dt);
      m.update(dt);
      if (m.state!=='restart') break;
      ball.update(dt);
      goals.update(dt,m.allPlayers);
    }
    ok(m.state==='play' && ball.vel.length()>8,'Мяч не введён в игру');
  };
  try {
    m.chooseTeam(-1);
    ok(home.leader.number===8 && away.leader.number===7,'Лидеры команд');
    for(const [team,flank,server,runner] of [[away,1,17,10],[away,-1,6,10],[home,1,18,5],[home,-1,10,5]]) {
      const s=team.side;
      const r=start(team,'corner',s*(goal-.35),flank*s*(line-.35));
      ok(r.taker.number===server && r.routine.id==='near-flick','Подающий и схема '+server);
      const w=spotToWorld(r.routine.aim,s,r.z,goal);
      const player=team.players.find(p=>p.number===runner), slot=team.boxRuns.get(player);
      ok(slot && Math.hypot(slot.x-w.x,slot.z-w.z)<.1,'Ближняя штанга №'+runner);
      play();
      const pos=player.group.position;
      if (team===away) ok(team.receiver===player,'Угловой с фланга '+flank+' достался не свободному №10');
      result.push({server,runner,selected:team.receiver?.number,dist:Math.round(Math.hypot(pos.x-w.x,pos.z-w.z)*10)/10,
        land:team.receiveTarget,foot:r.taker.lastKick?.foot});
    }
    const r=start(home,'free',home.side*(goal-28),1);
    ok(r.taker.number===6,'Дальний штрафной');
    play();
    ok(r.taker.lastKick?.foot==='L' && m.shotBy===r.taker,'Удар №6 левой с разбега');
    result.push({kick:r.taker.number,foot:r.taker.lastKick.foot});
    return result;
  } finally {
    matchRandom.next=prev;
  }
}
