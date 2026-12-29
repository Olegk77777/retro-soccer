// Прогонять в новой вкладке с обложки. Бросок с разных высот на
// неподвижного игрока, обычный шаг матча, расстояния по видимым костям.
import { Vector3 } from 'three';
import { matchRandom,sequence } from '../src/match-random.js';
import { flightPath } from '../src/ai/steering.js';

export function checkCushions({match:m,input,ball,goals,CONFIG:C}) {
  const before=matchRandom.next, suspended=input.suspended, dt=1/60;
  const home=m.teams[0], p=home.players[9], b=ball.mesh.position, s=p.steps;
  if(m.state!=='intro' || !s)throw Error('Нужен стартовый экран и все модели');
  const at=o=>o.getWorldPosition(new Vector3()), results={}, errors=[];
  const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  function step() {
    input.update(dt);m.update(dt);
  }
  function fly(){ball.update(dt);goals.update(dt,m.allPlayers)}
  const cases=[
    ['foot',.46,.52],['thigh',.96,.44],['chest',1.49,.34],['head',1.92,.28],
    ['left',1.48,.34],['right',1.48,.34],['close',1.48,.34],
    ['box',1.48,.34],['outside',1.48,.34],['high',2.85,.25],
    ['shot',1.48,.34],['pass',1.48,.34],
  ];
  try {
    input.suspended=false;
    for(const [name,y,d] of cases) {
      matchRandom.next=sequence(38);
      input.clear();m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:5,introCam:null,clock:30,stoppage:0,score:[0,0]});
      for(const t of m.teams)for(const [i,q] of t.players.entries())
        q.reset(-t.side*(i?32+i:50),i?-29+i*5.6:0,t.side*Math.PI/2);
      const x=name==='box'?42:14;
      if(name==='box')for(const [i,o] of m.teams[1].players.entries())o.reset(-30,20+i*.6,0);
      p.reset(x,0,Math.PI/2);
      m.setControlled(p,4);m.possession=home;
      for(let n=0;n<14;n++)p._updateAnim(dt,0);
      const pos=p.group.position;
      const assigned=['left','right','close','box'].includes(name);
      const side=name==='left'?-1:1;
      const t=name==='thigh'||name==='head'?14:15, speed=12;
      // Точка первого пересечения получается из реальной дуги с сопротивлением.
      b.set(0,6,0);ball.vel.set(-speed,-.2,0);ball.spin=0;
      let dx,dy;
      flightPath(ball,(X,Y,Z,at)=>{dx=X;dy=Y-6;return at>=t*dt-1e-6},.35,dt);
      b.set(x+d-dx,y-dy,name==='outside'?1.57:side*(y<1.15?.15:.02));
      m.contact(home.players[6]);
      m.toucher=null;m.switchCd=3;
      if(assigned)Object.assign(home,{receiver:p,receiveTimer:2,receiveTarget:{x,z:0},receiveSpace:false});
      if(name==='close')key('ShiftLeft',true);
      if(name==='shot')key('KeyD',true);
      if(name==='pass')key('KeyS',true);
      let part=null, seen=0, prep=0, w=0, h=-1, drift=0, gap=Infinity, head=0, toes=0, floor=99;
      let out=null, arm=0,knee=0,travel=0,atBody=false,shot=false,replay=false, count=0;
      const r=m.replay;
      for(let j=0;j<=Math.ceil(C.replay.minSeconds*r.rate);j++) {
        r.elapsed+=1/r.rate;
        r.record(1/r.rate,0);
      }
      let recorded=null, replayError=Infinity;
      let neck=at(s.head), old=s.limbs.map(l=>at(l.toe));
      for(let n=0;n<54;n++) {
        if(n===9 && ['left','right'].includes(name))key(side>0?'ArrowDown':'ArrowUp',true);
        if(n===16 && name==='shot')key('KeyD',false);
        if(n===16 && name==='pass')key('KeyS',false);
        if(n===19 && name==='close')key('ShiftLeft',false);
        const prev=b.clone();
        step();
        const t0=m.replay.elapsed;
        const boots=s.limbs.map(l=>at(l.toe)), top=at(s.head);
        if(n<=26) {
          head=Math.max(head,top.distanceTo(neck));
          toes=Math.max(toes,...boots.map((v,i)=>v.distanceTo(old[i])));
          floor=Math.min(floor,...boots.map(v=>v.y));
          neck=top;old=boots;
          if(p.airPose && !p.airPose.hit)prep++;
          if(h<0) {
            arm=Math.max(arm,...s.limbs.map(l=>at(l.hand).y));
            knee=Math.max(knee,...s.limbs.map(l=>at(l.lower).y));
          }
        }
        if(p.aerialStrike || m.shotBy===p || m.kickedBy===p)shot=true;
        if(p.airPose?.hit && s.receivedAt===t0 && m.lastTouch===p)count++;
        if(!atBody && m.lastTouch===p && !shot && p.lastTrapPart) {
          atBody=true;part=p.lastTrapPart;h=n;
          const limb=part==='head'?[s.head]:part==='chest'?[s.chest,s.mid]:
            s.limbs.map(l=>part==='thigh'?l.lower:l.toe);
          gap=Math.min(...limb.map(o=>at(o).distanceTo(b)));
          drift=b.distanceTo(prev); out=ball.vel.toArray();
          replay=s.receivedAt===t0;
          recorded={n:r.count-1+r.acc*r.rate,b:b.clone(),head:top,boots};
          seen=b.y;w=p.airPose?.weight || 0;
        }
        if(h>=0 && n===h+12)travel=Math.hypot(b.x-pos.x,b.z-pos.z);
        fly();
      }
      if(recorded) {
        r.markGoal(m.allPlayers.indexOf(p));
        if(!r.start(0))throw Error('Не запустился повтор приёма');
        try {
          r.pos=recorded.n;
          r._showFrame(0);
          replayError=Math.max(b.distanceTo(recorded.b),at(s.head).distanceTo(recorded.head),
            ...s.limbs.map((l,i)=>at(l.toe).distanceTo(recorded.boots[i])));
        } finally {r.stop();}
      }
      const row=results[name]={part,h,prep,seen,w,drift,gap,head,toes,floor,out,arm,knee,travel,replay,shot,count,replayError};
      const fail=msg=>errors.push(name+' '+msg+' '+JSON.stringify(row));
      if(name==='outside' || name==='high'){if(atBody || prep)fail('реакция на недосягаемую подачу');continue;}
      if(name==='shot' || name==='pass'){if(!shot || atBody)fail('потеря команды в касание');continue;}
      if(part!==(['left','right','close','box'].includes(name)?'chest':name))fail('часть тела');
      if(!replay || replayError>.001 || count!==1 || drift>.001 || h<12 || h>18 || prep<4)fail('такт встречи');
      if(gap>(part==='foot' ? .225 : part==='thigh' ? .27 : .39) || floor<-.026 || toes>.36 || head>.19)fail('поза');
      if(name==='thigh' && knee<.74 || part==='chest' && arm<1.13)fail('нет амортизации');
      if((name==='left'||name==='right') && !(out?.[2]*side>1))fail('выход по стику');
      if(name==='close' && (p.feint || Math.hypot(out?.[0],out?.[2])>2.08))fail('мягкая обработка');
    }
  } finally { input.clear();input.suspended=suspended;matchRandom.next=before; }
  if(errors.length)throw Error(errors.join('\n'));
  return results;
}
