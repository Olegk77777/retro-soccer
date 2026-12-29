// Реальная подработка. В отдельной вкладке вызови checkFinish(DBG).
import { matchRandom,sequence } from '../src/match-random.js';
import { updateFieldPlayer } from '../src/ai/fieldplayer.js';

export function checkFinish({match:m,ball,CONFIG:C}=window.DBG) {
  const human=m.teams.indexOf(m.humanTeam), old=matchRandom.next, rows=[];
  const check=(ok,detail)=>{if(!ok) throw Error(JSON.stringify(detail));};
  m.chooseTeam(-1);
  const dt=1/60;
  try {
    for(const t of m.teams) for(const setup of ['shot','turn','released','lost','instant','incoming']) {
      matchRandom.next=sequence(234);
      m.kickoff(0);m.state='play';m.introCam=null;m.opening=5;
      const s=t.side, p=t.players[9], other=m.otherTeam(t);
      const marker=other.players[5], runner=t.players[8];
      for(const team of m.teams) for(const [i,q] of team.players.entries())
        q.reset(i ? -s*30+i : -team.side*50, i ? 9+i*1.9 : 0, team.side*Math.PI/2);
      const pass=setup==='instant'||setup==='incoming';
      const face=setup==='shot'||setup==='instant'?s:-s;
      p.reset(s*40,0,face*Math.PI/2);
      p.ai={onBall:true,decideCd:0};
      const b=ball.mesh.position;
      b.set(40*s+(pass?-s:face)*(setup==='incoming'?3.85:.49),C.ball.radius,.06);
      ball.vel.set(pass?s*10:0,0,0);
      t.attacking=true;t.line=49;m.possession=t;
      if(pass) {
        t.receiver=p;t.receiveTarget={x:40*s,z:0};t.receiveTimer=1;
      } else {
        m.toucher=p;p.isToucher=true;p.keptTouch=true;
      }
      if(setup==='released') {
        marker.reset(40*s,1.52,-s*Math.PI/2);
        runner.reset(s*38,-7,s*Math.PI/2);
        // Не зависеть от случайного выбора между равными партнёрами.
        t.choosePass=()=>({dir:{x:-s*.2,z:-.98},power:12,lift:.2,route:.93,
          kind:'feet',flight:.69,gain:-2,mate:runner,target:{x:38*s,z:-7}});
      }
      let turn=false,move=0,frame=0,peak=0;
      try {
        for(;frame<45;frame++) {
          const before=p.rot;
          updateFieldPlayer(p,dt,ball);
          turn ||= p.ai.lastKind==='turn';
          const delta=p.rot-before;
          peak=Math.max(peak,Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta))));
          if(m.shotBy || m.kickedBy) break;
          if(setup==='lost' && frame===2) {
            m.toucher=marker;
            p.isToucher=false;
            marker.isToucher=true;
            m.possession=other;
            m.contact(marker);
            b.set(33*s,C.ball.radius,7);
            ball.vel.set(0,0,0);
            t.attacking=false;
          }
          ball.update(dt);
          move=Math.max(move,Math.abs(b.z-.06));
        }
      } finally {
        if(setup==='released') delete t.choosePass;
      }
      const metric={s,setup,frame,turn,move,peak,part:p.lastKick?.contact,shot:m.shotBy===p,
        kicked:m.kickedBy===p,face:p.facing.x*s,dx:ball.vel.x*s,dz:ball.vel.z};
      rows.push(metric);
      check(peak<=C.player.turnMax*dt+.0001,metric);
      if(setup==='lost') check(!metric.shot && !metric.kicked && turn && m.lastTouch===marker,metric);
      else if(setup==='released') check(!metric.shot && metric.kicked && ball.vel.z< -6,metric);
      else {
        check(metric.shot && metric.dx>12 && metric.part!=='heel' && frame<=29,metric);
        if(setup==='turn') check(turn && move>.05 && frame>=5,metric);
        if(setup==='shot'||setup==='instant') check(frame===0,metric);
      }
    }
    return rows;
  } finally {
    matchRandom.next=old;
    m.kickoff(0);m.chooseTeam(human);
  }
}
