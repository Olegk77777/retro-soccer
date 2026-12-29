// На обложке. Один защитник закрывает пас низом, второй держит линию.
// Сверяем расчёт с полётом реального мяча в двух направлениях атаки.
import {matchRandom,sequence} from '../src/match-random.js';
import {passStrikeKind} from '../src/ai/steering.js';
export function checkLoft({match:m,ball,goals,CONFIG:C}=window.DBG) {
  const dt=1/60, old=matchRandom.next, human=m.teams.indexOf(m.humanTeam), rows=[];
  const check=(v,title)=>{if(!v)throw Error(title+' · '+JSON.stringify(rows));};
  try {
    for(const ai of [false,true]) for(const id of [0,1]) {
      matchRandom.next=sequence(38);
      m.chooseTeam(ai?-1:id);m.kickoff(0);goals.reset();
      m.state='play';m.opening=6;m.introCam=null;
      const t=m.teams[id],s=t.side,opp=m.otherTeam(t);
      const from=t.players[7],runner=t.players[9],stop=opp.players[4];
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-30-i*.7),22,0);
      opp.keeper.reset(s*50,0,-s*Math.PI/2);
      opp.players[1].reset(s*24,13,0);
      stop.reset(s*19,0,-s*Math.PI/2);
      from.reset(s*8.54,0,s*Math.PI/2);
      runner.reset(s*23,0,s*Math.PI/2);runner.vel.x=6.2*s;
      ball.mesh.position.set(s*9,C.ball.radius,0);
      m.toucher=from;from.isToucher=from.keptTouch=true;
      m.possession=t;t.attacking=true;t.line=24;t.lineAge=0;t.decoy=null;
      if(!ai)m.setControlled(from);
      const q=ai?t.choosePass(from,ball):m.resolvePass(from,'lob',20,{x:s,z:0},{charge:.53})?.pass;
      check(q?.lob && q.mate===runner && Math.sign(q.dir.x)===s,'Верхом на рывок · '+ai+' · '+q?.kind);
      check(passStrikeKind(q)==='cross','Мах под мяч');
      check(from.aiKick(ball,q.dir,q.power,q.lift,0,passStrikeKind(q)),'Физический удар');
      const before=m.stats.lob[id],received=m.stats.lobOk[id];
      t.commitPass(q,from);
      check(t.receiver===runner && t.receiveSpace && (ai || m.controlled===runner),'Выбран адресат');
      const flight=q.flight;
      let peak=0,height=0,time=0;
      while(time<3) {
        const b=ball.mesh.position;
        const x=b.x*s;
        ball.update(dt);time+=dt;
        peak=Math.max(peak,b.y);
        if(x<19 && b.x*s>=19)height=b.y;
        if(b.y<=C.ball.radius)break;
      }
      rows.push({s,ai,peak,height,flight,time,travel:s*ball.mesh.position.x-9});
      check(height>C.player.lob.clear && Math.abs(time-flight)<.018,'Перекинули заслон по расчётным часам');
      check(Math.abs(ball.mesh.position.x-q.target.x)<.55,'Дальность');
      t.finishPass(runner);
      check(m.stats.lob[id]===before+1 && m.stats.lobOk[id]===received+1,'Запись в протокол');
    }
    return rows;
  } finally {
    matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
}
