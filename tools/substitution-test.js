// До стартового свистка в отдельной вкладке. Время и разметка эпизода
// должны оставаться неизменными на смене исполнителя стандарта.
import {Vector3,Quaternion} from 'three';
import {ReviewView} from '../src/review-view.js';
import {matchRandom,sequence} from '../src/match-random.js';
export async function checkSubstitutions({match:m,input,ball:b,camera,camLook,crt,goals:g}=window.DBG) {
  const checks=[],dt=1/60,paused=input.suspended,random=matchRandom.next,side=m.teams.indexOf(m.humanTeam);
  const ok=(v,name)=>{if(!v) throw Error(name+' / '+[m.state,m.restart?.type,m.restart?.phase,m.changes?.item?.on.name]);checks.push(name);};
  function greeting(scene) {
    // Сравниваем ладони, а не запястья. У перчатки есть толщина.
    const palm=p=>{
      const hand=p.steps.limbs[0].hand;
      return new Vector3(0,.065,p.isKeeper?.042:.021)
        .applyQuaternion(hand.getWorldQuaternion(new Quaternion())).add(hand.getWorldPosition(new Vector3()));
    };
    const {off,on}=scene.item;
    const gap=palm(off).distanceTo(palm(on));
    ok(scene.contact>.999 && gap<.018,'Встреча ладоней '+off.name+' / '+on.name+' '+Math.round(gap*1000)+' мм');
    const edge=m.changes.board;
    for(const arm of scene.ref.steps.limbs) {
      const wrist=edge.worldToLocal(arm.hand.getWorldPosition(new Vector3()));
      ok(Math.abs(wrist.x-arm.side*.34)<.035 && Math.abs(wrist.y+.213)<.03,'Табло над кистями '+arm.side+' '+wrist.toArray());
    }
  }
  const roll=(until,limit=360)=>{
    for(let i=0;i<limit&&!until();i++) {
      input.update(dt);m.update(dt);
      if(m.interval || m.state==='replay' || m.state==='celebration' || m.inCut)continue;
      const f=b.update(dt);g.update(dt,m.allPlayers);if(f==='goal')m.onGoal();
    }
    return until();
  };
  try{
    matchRandom.next=sequence(147);input.suspended=false;
    for(const i of [0,1]){
      m.score=[0,0];m.clock=0;m.chooseTeam(i);m.kickoff(i);m.clock=1150;
      const t=m.teams[i],bench=t.bench,r=m.replay,original=t.roster;
      const [first,partner]=t.kickPair,sub=bench.pool.at(-1);
      m.state='play';m.restart=m.introCam=null;m.setControlled(first,0);
      first.fitness.condition=.41;first.cautions=1;
      for(let n=0;n<52;n++){r.elapsed+=dt;r.record(dt,i)}
      r.highlights.cue({kind:'goal',rank:4,at:r.elapsed});r.highlights.flush(r);
      const clip=r.highlights.clips[0];
      ok(bench.add(first,sub),'Заявка нападающего '+i);
      roll(()=>false,4);
      ok(t.players.includes(first) && !m.changes.cam,'Игра не прервалась '+i);
      m.beginRestart('throwin',t,first.group.position.x,33.88);
      const next=m.restart;
      next.taker=first;
      ok(roll(()=>!!m.changes.cam),'Остановка и бровка '+i);
      const clock=m.clock;
      await m.changes.item.on.modelReady;
      await m.changes.ref.modelReady;
      roll(()=>false,66);
      const fresh=m.changes.item.on;
      m.changes.draw(false);
      greeting(m.changes);
      ok(m.clock===clock && first.group.visible && fresh.group.visible && m.changes.board.visible,'Две фигуры у линии и табло '+i);
      ok(roll(()=>!m.changes.cam),'Выход завершён '+i);
      ok(!first.group.visible && fresh.group.visible && t.players.length===11 && m.allPlayers.length===22,'Состав и видимость '+i);
      ok(next.taker===fresh && !t.players.includes(first) && m.controlled!==first && fresh.team===t &&
         t.kickPair[0]===fresh && t.kickPair[1]===partner,'Исполнитель, управление и пара '+i);
      ok(!fresh.cautions && fresh.fitness.condition>.99 && fresh.look.skills===sub.skills,'Новые силы и навыки без старой карточки '+i);
      ok(r.players.includes(fresh) && !r.players.includes(first) && clip.tape.players.includes(first),'Разные составы в повторе и на поле '+i);
      const film=new ReviewView(m,crt);
      film.prepare(clip.tape);film.seek(4);
      try {
        film.show(camera,camLook,0);
        ok(first.group.visible && !fresh.group.visible,'До замены видно прежнего '+i);
      } finally {film.restore();}
      ok(fresh.group.visible && !first.group.visible,'Возвращён новый '+i);
      m.clock=2180;m.kickoff(i);
      ok(t.kickPair.every(p=>p.group.position.length()<2),'Вдвоём на центре после гола '+i);
      m.endPeriod(true);
      const keeper=t.keeper, mid=original[5];
      ok(bench.add(mid,bench.pool[4]) && bench.add(keeper,bench.pool[0]),'Двойная на перерыве '+i);
      m.nextPeriod();
      ok(roll(()=>!!m.changes.cam),'Выход к второму тайму '+i);
      ok(roll(()=>m.changes.item?.off===keeper,200) && m.clock===2700,'Непрерывный план второго выхода '+i);
      await m.changes.item.on.modelReady;
      roll(()=>false,66);
      m.changes.draw(false);
      greeting(m.changes);
      ok(roll(()=>!m.changes.cam,200),'Обе замены до розыгрыша '+i);
      await Promise.all(t.players.map(p=>p.modelReady));
      ok(m.clock===2700 && t.keeper!==keeper && t.keeper.gloves?.length===2 && !t.players.includes(mid),'Вратарь с перчатками и новый полузащитник '+i);
      ok(!bench.left && bench.history.length===3 && !bench.add(partner,bench.pool[1]),'Нет четвёртой замены '+i);
      const active=new Set(m.teams.flatMap(t=>t.players));
      ok(r.players.slice(0,22).every(p=>active.has(p)) && m.allPlayers.every(p=>active.has(p) && p.group.visible),'Ровно 22 участника '+i);
      m.chooseTeam(-1);
      roll(()=>false,540);
      ok(m.clock>2700 && r.count>0 && m.allPlayers.every(p=>Number.isFinite(p.group.position.x)),'Доигрывание без остановки '+i);
      m.fullTime();m.nextPeriod();
      ok(bench.left===3 && !bench.history.length && !fresh.group.visible && original.every(p=>t.players.includes(p) && p.group.visible),'Новый матч со стартовым составом '+i);
    }
  } finally {
    m.score=[0,0];m.clock=0;m.chooseTeam(side);m.kickoff(0);
    input.clear();input.suspended=paused;matchRandom.next=random;
  }
  return checks;
}

// На обложке. Два действия подтверждают состав только к остановке.
export function checkBenchMenu({match:m}=window.DBG) {
  const el=id=>document.getElementById(id);
  const click=id=>el(id).click(), pick=(id,i)=>el(id).children[i].click();
  const checks=[];
  const ok=(v,s)=>{if(!v)throw Error(s);checks.push(s);};
  const open=()=>{click('pause-plan');click('plan-subs');};
  const t=m.teams[0], b=t.bench;
  if(el('sg-sound').getAttribute('aria-pressed')==='true')click('sg-sound');
  click('sg-yes');
  m.kickoff(0);m.clock=1900;m.state='play';
  click('scoreboard');open();
  ok(!el('bench-sheet').hidden && el('sub-field').children.length===11 && el('sub-pool').children.length===7,'11 и 7');
  pick('sub-field',0);
  ok(!el('sub-pool').children[0].disabled && el('sub-pool').children[2].disabled,'Для вратаря только вратарь');
  pick('sub-field',9);
  ok(el('sub-pool').children[0].disabled && !el('sub-pool').children[6].disabled,'Для нападающего только полевой');
  pick('sub-pool',6);
  ok(el('sub-order').children.length===1 && !b.pending.length,'Черновик заявки');
  click('sub-cancel');
  ok(el('bench-sheet').hidden && !el('tactics').hidden && b.left===3,'Отмена вернула схему');
  click('plan-subs');
  for(const [p,q] of [[9,6],[4,2],[0,0]]){pick('sub-field',p);pick('sub-pool',q);}
  ok(el('sub-order').children.length===3 && [...el('sub-field').children].every(b=>b.disabled),'Не больше трёх');
  pick('sub-order',1);
  click('sub-confirm');
  ok(el('tactics').hidden && !el('pause-card').hidden && b.pending.length===2 && b.left===1,'В заявке две замены');
  ok(t.keeper===b.starters[0] && t.roster[9]===b.starters[9],'Оба ещё на поле');
  open();pick('sub-order',0);
  click('sub-cancel');
  ok(b.pending.length===2,'Отмена правок сохранила прежнюю очередь');
  click('plan-subs');pick('sub-order',1);click('sub-confirm');
  ok(b.pending.length===1 && b.pending[0].on===b.pool[6],'Подтверждение сняло вторую замену');
  click('pause-resume');
  m.endPeriod(true);click('report-plan');click('plan-subs');
  ok(!el('bench-sheet').hidden && el('sub-order').children.length===1,'Заявка видна в перерыве');
  click('sub-confirm');
  ok(el('stats-card').classList.contains('show') && m.interval,'Сохраняем перерыв');
  click('report-next');m.update(1/60);
  ok(m.changes.cam && m.clock===2700,'Замена до второго тайма');
  for(let i=0;i<181&&m.changes.cam;i++)m.update(1/60);
  m.showStatsCard();
  ok(el('goal-log').textContent.includes(b.pool[6].name) && el('goal-log').textContent.includes(b.starters[9].name),'Участники в протоколе');
  return checks;
}
