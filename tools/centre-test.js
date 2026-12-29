// Отдельная вкладка с открытой обложкой. Первый удар по правилам
// 1997/98 идёт вперёд. Управление получает напарник у той же точки.
import {matchRandom, sequence} from '../src/match-random.js';

export function checkCentre({match:m,ball:b,input,goals}=window.DBG) {
  const checks=[],trace=[],dt=1/60,save=matchRandom.next,was=input.suspended;
  const ok=(v,k)=>{if(!v) throw Error(k+' '+JSON.stringify(trace));checks.push(k);};
  const step=()=>{input.update(dt);m.update(dt);b.update(dt);goals.update(dt,m.allPlayers);};
  const key=down=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code:'KeyS'}));
  try {
    input.suspended=false;
    for (const mode of ['intro','half','goal']) for(const human of [0,1,-1]) {
      matchRandom.next=sequence(1998);
      input.clear();m.clock=0;m.score=[0,0];m.chooseTeam(human);
      m.kickoff(0);
      if(mode==='intro') m.startIntro();
      else if(mode==='half') { m.clock=2700;m.state='halftime';m.nextPeriod(); }
      else {m.clock=450;m.kickoff(1);}
      const team=m.teams[m.kickoffTeam],s=team.side,[a,q]=team.kickPair;
      const name=mode+' / '+human;
      const range=p=>Math.hypot(p.group.position.x,p.group.position.z);
      const mine=m.humanTeam===team;
      if(mode==='intro') {
        for(let i=0;i<1100 && m.introPhase!=='wait';i++)step();
      }
      for(let i=0;i<18;i++)step();
      const pass=m.stats.pass[m.kickoffTeam];
      const seq=b.seq;
      trace.length=0;
      trace.push({name,kick:[a.number,q.number],s,d:[range(a),range(q)]});
      ok(m.allPlayers.filter(p=>range(p)<2).length===2 && range(a)<.9 && range(q)<1.9,
        'Двое у точки '+name);
      ok(m.allPlayers.every(p=>p.group.position.x*p.team.side<=.001) &&
         team.opponents.every(p=>range(p)>=9.15),'Все на своей половине '+name);
      ok(!b.vel.length() && !b.mesh.position.x && !b.mesh.position.z,'Мяч неподвижен '+name);
      if(mine){key(true);step();key(false);}
      for(let i=0;i<130 && b.seq===seq;i++)step();
      trace.push({s:m.state,t:m.stateTimer,x:b.vel.x,z:b.vel.z,log:m.touchLog.map(e=>e.p.number)});
      ok(m.state==='play' && b.vel.x*s>.1 && b.vel.length()<6 &&
        m.touchLog[0]?.p===a,'Первое касание вперёд '+name);
      const elapsed=m.replay.elapsed;
      for(let i=0;i<65 && m.touchLog.length<2;i++)step();
      trace.push({x:b.mesh.position.x,z:b.mesh.position.z,c:m.controlled?.number,
        time:m.replay.elapsed-elapsed,log:m.touchLog.map(e=>e.p.number)});
      ok(m.touchLog[1]?.p===q && m.replay.elapsed-elapsed>.08 &&
         m.replay.elapsed-elapsed<.65,'Второй встречает короткую передачу '+name);
      ok(m.stats.pass[m.kickoffTeam]===pass+1,'Один пас в статистике '+name);
      if(mine) {
        for(let i=0;i<35;i++)step();
        ok(m.controlled===q && m.toucher===q && b.vel.length()<.5,
          'Управление и мяч у второго '+name);
      }
    }
    return checks;
  } finally {key(false);input.clear();input.suspended=was;matchRandom.next=save;}
}
