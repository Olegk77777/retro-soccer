// На новой обложке с готовыми моделями. Две разные стороны, смена ворот,
// события по обе стороны перерыва, ручной реванш и эфир без человека.
import { sunlightTime } from '../src/solar-cycle.js';

export function checkFixture({match:m,ball,goals,CONFIG:C}=window.DBG) {
  const el=id=>document.getElementById(id);
  const checks=[];
  const ok=(v,s)=>{ if(!v) throw Error(s); checks.push(s); };
  const step=n=>{
    for(let i=0;i<n;i++){
      m.input.update(1/60);
      m.update(1/60);
      if (!m.interval && !['replay','celebration'].includes(m.state)) {
        const event=ball.update(1/60);
        goals.update(1/60,m.allPlayers);
        if (event==='goal') m.onGoal();
      }
    }
  };
  const [a,b]=m.teams;
  const side=id=>el('side-modes').querySelector('[value="'+id+'"]').click();
  side('away');
  ok(m.controlled?.team===b && !a.players[9].passAssist && !!b.players[9].passAssist,
    'Передачи и управление перешли второй команде');
  if(el('sg-sound').getAttribute('aria-pressed')==='true')el('sg-sound').click();
  el('sg-yes').click();
  // Заставка может длиться дольше матча, пока человек выбирает момент паса.
  m.replay.elapsed+=C.match.realMinutes*60+1;
  step(1);
  ok(m.state==='intro' && sunlightTime(m)===0,'Ожидание первого паса не расходует свет матча');
  el('lineups-skip').click();
  step(16);
  ok(sunlightTime(m)>0 && sunlightTime(m)<.3,'Свет начинает движение с розыгрыша');
  ok(m.state==='play' && m.clock>0 && m.controlled?.team===b, 'Компьютер разыграл с центра');
  const plan=k=>el('tactics').querySelector('button[value="'+k+'"]').click();
  el('scoreboard').click();
  el('pause-plan').click();
  plan('press');
  el('plan-done').click();
  el('pause-resume').click();
  ok(b.plan==='press' && a.plan==='auto' && b.urgency>.6,'План своей команды не меняет соперника');
  const mark=m.stats.pass[1];
  b.bump('pass');
  m.clock=2699.9; m.stoppage=12;
  step(5);
  ok(el('sb-time').textContent==='45+1′', 'Табло первой добавленной минуты');
  m.clock=2759.95;
  step(1);
  const time=m.clock;
  step(60);
  ok(m.state==='halftime' && el('stats-card').classList.contains('show') && m.clock===time,
    'Пока виден перерыв, матч стоит');
  el('report-plan').click();
  plan('block');
  el('plan-done').click();
  const player=b.players[6], f=player.fitness;
  f.condition=.54;
  f.reserve=.15;
  el('report-next').click();
  ok(b.plan==='block' && b.urgency<-.6 && f.reserve===1 && f.condition>.54 && f.condition<1,
    'На перерыв приходится восстановление сил, второй тайм учитывает новую тактику');
  ok(a.side===-1 && b.side===1 && a.keeper.group.position.x>0 && b.keeper.group.position.x<0,
    'Оба вратаря сменили ворота');
  ok(m.kickoffTeam===1 && m.controlled===b.players[9] && m.stats.pass[1]===mark+1,
    'Судья отдал розыгрыш другой стороне, счётчики сохранены');
  ok(m.clock===2700 && m.stoppage===0 && el('sb-time').textContent==='45:00', 'Чистое начало второго тайма');
  const beforePass=sunlightTime(m);
  m.beginIntroKickoff(); step(6);
  ok(sunlightTime(m)>beforePass,'После перерыва солнце продолжает движение');
  ok(m.state==='play' && ball.vel.x*b.side>0 && ball.mesh.position.x*b.side>0,
    'Розыгрыш второго тайма идёт вперёд');
  const striker=b.players[9];
  m.clock=3603; ball.mesh.position.set(42,C.ball.radius,2);
  striker.recordShot();
  m.touchLog.push({p:striker});
  ball.mesh.position.x=53;
  m.onGoal();
  ok(m.score[1]===1 && m.fixture.shots.at(-1).result==='goal' && m.fixture.goals[0].minute==='61′',
    'Гол после смены ворот засчитан нужной сборной');
  const used=f.condition;
  m.kickoff(0);
  ok(b.plan==='block' && f.condition===used,'Гол не обновляет запас сил');
  m.clock=5459.9; m.stoppage=0; m.state='play'; step(5);
  ok(m.state==='fulltime' && m.hud.statsCard.classList.contains('show') &&
    el('goal-log').textContent.includes(striker.name),'Протокол матча с автором гола');
  el('report-next').click();
  ok(m.state==='intro' && m.clock===0 && m.fixture.period===1 && a.side===1 &&
    b.plan==='auto' && f.condition===1 && !m.fixture.shots.length && !m.fixture.goals.length,'Реванш вернул исходные стороны, новый протокол');
  ok(sunlightTime(m)===0,'Реванш начинает свой отсчёт света');
  side('watch');
  m.beginIntroKickoff(); step(300);
  ok(m.state==='play' && !m.controlled && !m.controlledMarker.visible && m.clock>0,'Обе команды играют сами');
  m.clock=2759.9; m.stoppage=0;
  step(Math.ceil(C.match.halftimePause*60)+94);
  ok(m.fixture.period===2 && m.state==='play' && !m.controlled,'Эфир возобновился без ожидания кнопки');
  return {checks};
}
