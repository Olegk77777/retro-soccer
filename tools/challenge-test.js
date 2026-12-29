// Проверяем сближение в полном матче, затем замеряем колени, плечи
// и кисти обеих фигур при параллельном беге без смены камеры.
import {Vector3} from 'three';
import {separateBodies} from '../src/ground.js';
import {closeQuarters,meetChallenge} from '../src/challenge.js';
import {sequence,matchRandom} from '../src/match-random.js';

export function checkChallenge({match:m,ball,input,goals,CONFIG:C}=window.DBG) {
  const dt=1/60, rows=[], r=m.replay, seed=matchRandom.next;
  const at=bone=>bone.getWorldPosition(new Vector3());
  const check=(v,name)=>{if(!v)throw Error(name);};
  const suspended=input.suspended,team=m.teams.indexOf(m.humanTeam);
  try {
    for (const s of [1,-1]) for(const mode of ['key','touch','run','escape']) {
      matchRandom.next=sequence(38);
      m.chooseTeam(s>0?0:1);m.kickoff(0);m.state='play';m.opening=6;m.introCam=null;
      const a=m.humanTeam.players[4],b=m.otherTeam(a.team).players[10];
      for(const q of m.allPlayers) if(q!==a&&q!==b) q.reset(-q.team.side*36,24-q.homeIdx);
      const live=mode==='key'||mode==='touch';
      const gap=live ? .98 : 1.34;
      a.reset(-gap*s,0,0);b.reset(0,0,0);
      m.controlled=a;m.toucher=b;m.possession=b.team;m.switchCd=1;
      a.isToucher=false;b.isToucher=b.keptTouch=true;
      b.ai={onBall:true,decideCd:1,dribDir:{x:0,z:1}};
      ball.mesh.position.set(0,C.ball.radius,.46);
      input.suspended=false;input.clear();
      r.stop();
      let hit=0,jump=0,fwd=0,near=10,rep=0,head=10,peak=0,side=0;
      let last=null;
      const frames=[];
      if(!live) {
        for(let i=0;i<32;i++) {
          for(const p of [a,b]) p.aiUpdate(dt,{x:0,z:.6});
          ball.mesh.position.z=b.group.position.z+.49;
        }
        check(a.tryChallenge(ball),'Шаг по кнопке');
      }
      for(let i=1;i<=44;i++) {
        if(live) {
          if(mode==='key') {
            if(i===1)input.keys.add('KeyS');else input.keys.clear();
          }
          input.update(dt);
          if(mode==='touch' && i===2)input.touch.duel='shoulder';
          m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers);
          if(a.brace?.impact && !hit) {hit=i;side=a.brace.impact;}
        } else {
          r.elapsed+=dt;
          input.move.x=0;input.move.z=.61;
          b.aiUpdate(dt,{x:0,z:.57});
          a.update(dt,input,ball);
          separateBodies([a,b],closeQuarters);
          if(!hit&&i<22) {
            ball.mesh.position.z=b.group.position.z+.49;
            ball.mesh.position.x=b.group.position.x;
            ball.vel.copy(b.vel);
          }
          if(mode==='escape' && i===10) ball.strike({x:0,z:1},18,0,0,'pass');
          const impact=meetChallenge(m);
          if(impact) {hit=i;side=impact.power;}
          r.record(dt,1);
          if(hit)ball.update(dt);
        }
        const gapNow=a.group.position.distanceTo(b.group.position);
        const chest=at(a.steps.chest),other=at(b.steps.chest);
        if(!live) {
          const arms=[a,b].map(p=>p.steps.limbs.map(l=>at(l.hand)));
          for(const h of arms[0]) near=Math.min(near,h.distanceTo(other));
          for(const h of arms[1]) near=Math.min(near,h.distanceTo(chest));
          head=Math.min(head,at(a.steps.head).distanceTo(at(b.steps.head)));
          if(last)jump=Math.max(jump,last.distanceTo(chest));
          last=chest;
          if(!hit) fwd=Math.max(fwd,Math.abs(a.rot));
          peak=Math.max(peak,a.brace?.weight||0);
          if(!(i%2))frames.push(arms.flat());
        }
        if(i===hit) check(gapNow<=C.player.challenge.reach+.001,'Сближение плеч до толчка');
        if(live && hit>0) break;
      }
      const info=()=>[mode,s,hit,side,fwd,head,near,jump,peak,rep].join(' ');
      if(mode==='escape') check(!hit && !a.challenge,'Пас ушёл раньше '+info());
      else check(hit>2 && hit<=23 && side>0,'Контакт был '+info());
      if(!live) {
        for(const i of [1,5,7,9,11,13,16,19]) {
          r._showFrame(0,{pos:i,to:r.count-1});
          const hands=[a,b].flatMap(p=>p.steps.limbs.map(l=>at(l.hand)));
          for(const [k,h] of hands.entries())rep=Math.max(rep,h.distanceTo(frames[i][k]));
        }
        check(rep<.0012,'Кисти обеих фигур в повторе '+info());
        check(jump<.17 && near>.18 && head>.22 && peak>.65,'Устойчивость корпуса '+info());
        if(hit)check(fwd<.43,'Держит курс '+info());
      }
      rows.push({mode,s,hit,side,fwd,head,near,jump,peak,rep});
    }
    return rows;
  } finally {
    matchRandom.next=seed;
    input.clear();input.suspended=suspended;
    m.chooseTeam(team);m.kickoff(0);
  }
}
