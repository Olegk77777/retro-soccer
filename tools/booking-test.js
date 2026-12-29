// Свежая обложка, все модели загружены. Защита, нападающий,
// преимущество и матч в меньшинстве с последующей серией.
import {ReviewView} from '../src/review-view.js';
import {matchRandom,sequence} from '../src/match-random.js';
export function checkBookings({match:m,ball:b,goals:g,input,crt,camera,camLook,CONFIG:C}=window.DBG) {
  const saved=matchRandom.next,side=m.teams.indexOf(m.humanTeam),paused=input.suspended;
  const checks=[],ok=(x,t)=>{if(!x)throw Error(t+' / '+[m.state,m.restart?.type,m.restart?.phase,
    m.book?.pending.length,m.book?.history.length,m.allPlayers.length]);checks.push(t);};
  const dt=1/60;
  function step() {
    input.update(dt);m.update(dt);
    if(m.interval || m.state==='replay' || m.state==='celebration' || m.discipline.cam) return;
    const goal=b.update(dt);
    g.update(dt,m.allPlayers);
    if(goal==='goal')m.onGoal();
  }
  function advance(condition,limit=450) {
    for(let i=0;i<limit&&!condition();i++)step();
    return condition();
  }
  const hard={back:true,angle:.99,straight:.91,played:false,speed:7.04,speedX:3,speedZ:0,owned:false,gap:.8,height:.15};
  const late={...hard,back:false,speed:5,gap:4};
  function foul(p,detail,depth=15,pass=false) {
    const victim=m.otherTeam(p.team).kickPair[0],s=victim.team.side;
    m.state='play';m.restart=m.introCam=null;m.advantage=null;
    m.clock=Math.max(312,m.clock);
    p.reset((depth-.93)*s,3,s*Math.PI/2);
    victim.reset(depth*s,3,s*Math.PI/2);
    b.reset();b.mesh.position.set((depth+1)*s,C.ball.radius,3);
    if(pass) {
      for(const [i,q] of m.allPlayers.entries()) if(q!==p && q!==victim) q.reset(-i*s,22-i*.6,0);
      victim.team.kickPair[1].reset((depth+10)*s,3,0);
      b.vel.x=14*s;
    }
    m.lastTouch=m.kickedBy=victim;
    m.toucher=victim;victim.startFall(.9);
    m.foul(p,victim,detail);
  }
  const ready=()=>m.restart?.phase==='ready';
  try {
    matchRandom.next=sequence(98);input.suspended=false;
    for(const i of [0,1]) {
      m.clock=0;m.chooseTeam(i);m.kickoff(i);m.clock=610;
      const t=m.teams[i],p=t.kickPair[0],q=t.roster[3];
      const reel=m.replay, film=new ReviewView(m,crt);
      for(let n=0;n<48;n++){reel.elapsed+=dt;reel.record(dt,i);}
      reel.highlights.cue({kind:'save',at:reel.elapsed,rank:1});
      reel.highlights.flush(reel);
      const clip=reel.highlights.clips[0];
      ok(clip && clip.tape.players.includes(p),'Записана игра полными составами '+i);
      foul(p,late,16,true);
      ok(m.advantage&&m.book.pending.length===1&&!p.cautions,'Судья ждёт свистка '+i);
      m.recallFoul();
      ok(advance(()=>m.discipline.cam!=null),'Склейка на арбитра '+i);
      const at=m.clock;
      for(let n=0;n<51;n++)step();
      m.discipline.draw(false);
      ok(m.discipline.mesh.visible && m.discipline.entry.kind==='yellow' && m.clock===at,'Жёлтая в руке, часы стоят '+i);
      ok(m.discipline.mesh.position.y>1.86,'Карточка выше головы '+i);
      ok(advance(ready)&&p.cautions===1&&!p.sentOff,'Первое предупреждение '+i);
      m.state='play';m.restart=null;m.setControlled(p,0);
      foul(p,late);
      ok(advance(()=>m.discipline.entry?.kind==='second'),'Вторая жёлтая '+i);
      ok(advance(()=>m.discipline.red),'Переход на красную '+i);
      ok(advance(ready)&&p.sentOff&&t.players.length===10&&m.allPlayers.length===21,'Десять на поле '+i);
      ok(m.controlled!==p && !p.group.visible && !t.kickPair.includes(p),'Управление и стартовая пара '+i);
      ok(!t.attackers.includes(p)&&!m.otherTeam(t).opponents.includes(p),'Не участвует в AI '+i);
      ok(m.book.history.length===2,'Два решения '+i);
      film.prepare(clip.tape);
      film.seek(4);
      try {
        film.show(camera,camLook,0);
        ok(p.group.visible && reel.playing,'В записи до удаления на поле 22 '+i);
      } finally {film.restore();}
      ok(!p.group.visible && !reel.playing && !t.players.includes(p),'Возврат к десяти '+i);
      ok(m.stats.red[i]-m._statsMark.red[i]===1&&m.stats.yellow[i]-m._statsMark.yellow[i]===2,'Обе жёлтые и одна красная в статистике '+i);
      foul(q,hard,39);
      ok(m.restart?.type==='penalty'&&advance(ready)&&q.sentOff,'Удаление и пенальти '+i);
      ok(t.backs.length===4 && !t.backs.includes(q) && new Set(t.players.map(x=>x.duty)).size===9,
        'Страховка защитника '+i);
      m.clock=1800;m.kickoff(i);
      ok(t.kickPair.length===2&&t.kickPair.every(y=>y.group.position.length()<2 && !y.sentOff),'Розыгрыш в меньшинстве '+i);
      m.endPeriod(true);m.nextPeriod();
      ok(!p.group.visible&&!q.group.visible&&t.players.length===9,'После перерыва '+i);
      m.chooseTeam(-1);
      for(let n=0;n<920;n++)step();
      ok(m.clock>2700 && m.allPlayers.every(x=>Number.isFinite(x.group.position.x)),'Игра в меньшинстве '+i);
      m.score=[0,0];m.fullTime();m.startShootout(false,i);
      ok(m.shootout && !m.shootout.taker.sentOff,'Серия только для оставшихся '+i);
      ok(advance(()=>!m.shootout,11000) && m.fixture.series.winner!=null,'Серия до победы '+i);
      m.nextPeriod();
      ok(m.allPlayers.length===22 && !m.book.history.length && !p.cautions && p.group.visible && q.group.visible,
        'Реванш полными составами '+i);
    }
    m.chooseTeam(0);
    const team=m.teams[0];
    for(let n=0;n<5;n++) {
      foul(team.players.at(-1),hard);
      if(n===0) {
        ok(advance(()=>!!m.discipline.entry),'В кадре прямая красная');
        input.touch.skip=true;
        step();
        ok(advance(ready,40),'Раннее нажатие пропуска сохранено');
      }
      ok(advance(()=>m.interval || ready()),'Завершён показ удаления '+(n+1));
      if(n===3) ok(!m.interval && team.players.length===7 && team.kickPair.length===2,
        'При семи ещё можно развести вдвоём');
    }
    ok(team.players.length===6 && m.fixture.abandoned && m.state==='fulltime','Меньше семи, матч прерван');
    m.startShootout(false,1);
    ok(!m.shootout,'Нет серии после остановки');
    m.nextPeriod();
    ok(!m.fixture.abandoned && team.players.length===11 && m.allPlayers.length===22,'В новом матче все вернулись');
  } finally {
    if(m.shootout) {m.shootout.view.close();m.shootout=null;}
    m.score=[0,0];m.clock=0;m.chooseTeam(side);m.kickoff(0);
    matchRandom.next=saved;input.clear();input.suspended=paused;
  }
  return checks;
}
