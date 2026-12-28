// Отдельная вкладка, «Играть со звуком», затем P до розыгрыша.
// await (await import('./tools/stadium-sound-test.js')).checkMatchSound(DBG)
// Стенд разыгрывает ситуации с настоящим мячом. После проверки закрой вкладку.
import { matchRandom, sequence } from '../src/match-random.js';
import { audioLive } from '../src/audioctx.js';
import { crowdDebug, crowdGoal, crowdGasp } from '../src/crowd.js';

export async function checkMatchSound({match:m,ball:b,CONFIG:C}=window.DBG) {
  const [home,away]=m.teams, tape=m.replay.sounds, saved=matchRandom.next;
  const checks=[];
  const ok=(pass,name)=>{
    if (!pass) throw Error(name);
    checks.push(name);
  };
  const event=(n,type)=>{
    const e=tape.events[n%tape.events.length];
    return tape.end===n+1 && e.detail.type===type && e.level>0 && e.detail.mic>0;
  };
  const count=name=>crowdDebug().fired[name]||0;
  const breathe=()=>new Promise(resolve=>setTimeout(resolve,1000*C.audio.field.gloveCd+85));
  if (!document.body.classList.contains('paused') || !audioLive() || !C.audio.master ||
      crowdDebug().loaded?.length!==8 || !m.allPlayers.every(p=>p.mixer)) {
    throw Error('Нужна пауза в новой вкладке с включённым звуком и загруженными трибунами');
  }
  try {
    matchRandom.next=sequence(37);
    for (const hard of [false,true]) {
      m.kickoff(0);
      m.state='play'; m.introCam=null; m.opening=5; m.clock=120;
      const p=away.keeper, n=tape.end, saves=m.stats.save[1], heard=count('near_miss');
      p.reset(50,0,-Math.PI/2); p.ai={}; p.gk=null;
      if (hard) {
        p.startKeeperDive(0,1,{speed:4.5});
        p.diveT=p.diveDur-.24;
      }
      b.mesh.position.set(49.8,.86,hard ? .72 : .035);
      b.vel.set(hard ? 26 : 5,0,0); b.strikeAge=.9;
      m.lastTouch=m.shotBy=home.players[9]; m.toucher=null; m.possession=home;
      m.update(1/60);
      const kind=hard ? 'parry' : 'catch';
      ok(p.gk.last?.outcome===kind && m.stats.save[1]===saves+1 && event(n,kind),
        hard ? 'Один отбой в прыжке' : 'Одна ловля в корпус');
      ok(count('near_miss')-heard===Number(hard),
        hard ? 'Вздох на сейве в прыжке' : 'Спокойная ловля без вздоха');
      await breathe();
    }
    for (const side of [-1,1]) {
      m.kickoff(0);
      m.beginRestart('throwin',home,0,side*(C.field.width/2-C.restart.lineInset));
      const n=tape.end;
      m._scheduleThrow(m.restart,{x:1,z:0},15);
      ok(tape.end===n,'Замах без звука, сторона '+side);
      m._releaseThrow(m.restart);
      ok(event(n,'throw') && side*b.vel.z<0,'Выпуск из рук, сторона '+side);
      await breathe();
    }
    for (const type of ['throw','punt']) {
      m.kickoff(0);
      const p=home.keeper, n=tape.end;
      p.ai??={};
      p.ai.act={type,dir:{x:1,z:0},power:18,lift:5};
      p.ai.holding=true;
      m._keeperRelease(p);
      ok(event(n,type==='throw' ? 'throw' : 'kick'),'Ввод вратаря '+type);
    }
    const goals=count('goal_roar');
    crowdGoal();
    ok(count('goal_roar')===goals+1 && !crowdGasp(1,'post') &&
      crowdDebug().active.join()==='goal_roar','Гол гасит предыдущие реакции');
    return checks;
  } finally {
    matchRandom.next=saved;
    m.kickoff(0);
  }
}
