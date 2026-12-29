// Подачи с обоих флангов через обычную кнопку навеса. На обложке
// в новой вкладке с загруженными игроками. Проверяется и смена курсора.
import {matchRandom,sequence} from '../src/match-random.js';

export function checkFlanks({match:m,input,ball,goals,CONFIG:C}) {
  const old=matchRandom.next, human=m.teams.indexOf(m.humanTeam);
  const {suspended}=input, dt=1/60, b=ball.mesh.position;
  const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  const rows=[], errors=[];
  try {
    input.suspended=false;
    for(const id of [0,1])for(const wing of [-1,1])for(const wind of [6,14,21]) {
      matchRandom.next=sequence(38);
      input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const team=m.teams[id],s=team.side,opp=m.otherTeam(team);
      const from=team.players[wing===s?4:1],runner=team.players[9];
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-30-i*.7),22,0);
      opp.keeper.reset(s*51,-.1,-s*Math.PI/2);
      opp.players[1].reset(s*48,wing*28,-s*Math.PI/2);
      from.reset(s*36,wing*26,s*Math.PI/2);
      runner.reset(s*38,wing*1.6,s*Math.PI/2);
      b.set(s*36.54,C.ball.radius,wing*26);ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(from,.6);m.contact(from);m.toucher=from;
      from.isToucher=from.keptTouch=true;
      m.possession=team;team.attacking=true;
      key('KeyA',true);
      let sent=-1,control=false,got=-1,prep=0,peak=0,height=0,part=null,drift=0;
      let gap=Infinity,tail=Infinity;
      for(let n=0;n<195;n++){
        if(n===wind)key('KeyA',false);
        const at=b.clone();
        input.update(dt);m.update(dt);
        if(sent<0 && ball.vel.y>3) {
          sent=n;control=team.receiver===runner && m.controlled===runner;
        }
        if(sent>=0){
          const pos=runner.group.position,dist=Math.hypot(b.x-pos.x,b.z-pos.z);
          if(runner.airPose && !runner.airPose.hit)prep++;
          peak=Math.max(peak,b.y);
          gap=Math.min(gap,dist);
          if(got<0 && m.lastTouch===runner) {
            got=n;part=runner.lastTrapPart;height=b.y;drift=b.distanceTo(at);
          }
          if(got>=0 && n>=got+22) {tail=dist;break;}
        }
        ball.update(dt);goals.update(dt,m.allPlayers);
        if(m.state!=='play')break;
      }
      const row={id,wing,wind,sent,control,got,prep,peak,height,part,gap,drift,tail};
      rows.push(row);
      if(sent<0 || !control || got<=sent || prep<3 || peak<2.5 || !part ||
         drift>.001 || tail>1.7) errors.push(JSON.stringify(row));
    }
  } finally {
    input.clear();input.suspended=suspended;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
  if(errors.length)throw Error(errors.join('\n'));
  return rows;
}
