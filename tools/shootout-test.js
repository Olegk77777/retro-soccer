// От обложки до следующего розыгрыша, с теми же часами, бросками,
// контактом с перчатками и воротами, что используются в матче.
export function checkShootout({match:m,ball,goals,input,CONFIG:C}=window.DBG) {
  const dt=1/60, checks=[], el=id=>document.getElementById(id);
  const ok=(a,t)=>{if(!a)throw Error(t);checks.push(t);};
  const step=()=>{
    input.update(dt);
    m.update(dt);
    if(m.interval) return;
    const event=ball.update(dt);
    goals.update(dt,m.allPlayers);
    if(event==='goal') m.onGoal();
  };
  const finish=()=>{
    let n=0;
    for(;n<27000 && m.shootout;n++) {
      const g=m.shootout;
      if(m.controlled===g.taker && m.restart?.phase==='ready') {
        input.keys.add('ArrowLeft');
        if(m.restart.t<.33)input.keys.add('KeyD');
        else input.keys.delete('KeyD');
      } else input.keys.clear();
      step();
    }
    return m.state==='fulltime' && m.fixture.series?.winner!=null;
  };
  const stats=()=>JSON.stringify([m.stats,m.clock,m.stoppage,m.score,m.fixture.goals,m.fixture.shots,m._possFrames]);
  el('sg-penalties').click();
  el('side-modes').querySelector('[value="away"]').click();
  if(el('sg-sound').getAttribute('aria-pressed')==='true')el('sg-sound').click();
  el('sg-yes').click();
  const a=m.shootout;
  ok(a && a.practice && a.team===1 && a.taker===m.controlled && a.taker.team===m.teams[1] &&
    a.keeper===m.teams[0].keeper,'Вторая сборная начинает тренировку');
  const first=stats();
  input.keys.add('ArrowLeft');
  input.keys.add('KeyD');
  for(let i=0;i<20;i++)step();
  input.keys.delete('KeyD');
  step();
  input.keys.clear();
  ok(m.restart?.phase==='approach' && m.restart.kick.dir.z<-.16,'Выбор левого угла со спины');
  for(let i=0;i<48 && m.restart;i++)step();
  ok(m.state==='play' && m.shotBy===a.taker && ball.vel.x>20 && ball.vel.z<0 && !a.result,
    'Мяч ушёл только после разбега');
  for(let i=0;i<300 && !a.result;i++)step();
  ok(a.result && a.series.shots.length===1 && a.series.score[1]===Number(ball.goalScored),
    'Итог определяется физикой');
  if(a.result==='goal')m.onGoal();
  ok(a.series.shots.length===1,'Одна запись на один удар');
  for(let i=0;i<240 && a.team===1;i++)step();
  ok(a.team===0 && a.keeper===m.controlled && a.keeper.team.side===-1 &&
    Math.abs(ball.mesh.position.x-C.field.length/2+C.restart.free.spot)<.01,'В те же ворота бьёт соперник');
  input.keys.add('ArrowRight');
  for(let i=0;i<240 && a.keeper.diveT<=0;i++)step();
  input.keys.clear();
  ok(a.keeper.diveT>0 && a.keeper.diveDir.z>0,'Ручной прыжок вправо');
  ok(finish() && m.fixture.series.shots.length>=6,'Игра до победы');
  ok(first===stats() && m.teams[0].side===1 && m.teams[1].side===-1,'Удары серии отделены от статистики');
  ok(!m.shootout && el('penalty-tv').hidden && !el('series-result').hidden &&
    el('report-penalties').hidden && el('report-next').textContent==='ЕЩЁ СЕРИЯ','Итоги со списком исполнителей');
  el('report-next').click();
  ok(m.shootout?.team===0 && !m.shootout.series.shots.length && m.fixture.series==null,'Чистый реванш с другой очерёдностью');
  ok(finish(),'Ответная серия закончена');
  m.fixture.practice=false;
  m.nextPeriod();
  m.kickoff(m.fixture.changeEnds(m));
  m.score=[1,1];
  m.fixture.shot(m,m.teams[0].players[7]);
  m.clock=91*60;
  m.endPeriod(false);
  const prev=stats();
  ok(!el('report-penalties').hidden,'Ничью можно оставить или разыграть');
  el('report-penalties').click();
  ok(!m.shootout.practice && m.controlled.team===m.humanTeam && m.shootout.series.score.join()==='0,0',
    'Начали серию после 90 минут с нуля');
  ok(finish() && prev===stats() && m.teams[0].side===-1 && m.teams[1].side===1,
    'Счёт матча и стороны второго тайма не изменились');
  ok(el('st-score').textContent==='1:1' && el('report-penalties').hidden && !el('series-result').hidden,
    'Счёт встречи выведен отдельно');
  el('report-next').click();
  ok(!m.fixture.series && m.state==='intro' && m.controlled.team===m.humanTeam && m.score.join()==='0,0',
    'Возврат в обычный матч');
  m.score=[0,1];m.endPeriod(false);
  ok(el('report-penalties').hidden,'Победа в матче исключает серию');
  m.chooseTeam(-1);
  m.startShootout(true);
  ok(!m.controlled && m.shootout && finish(),'Полная серия в зрительском режиме');
  return checks;
}
