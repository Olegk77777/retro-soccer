// Два паса в открытой игре. До приёма партнёры могут готовить рывок
// и раскрывать корпус. Решение о втором пасе принимаем у мяча заново.
import {CONFIG} from '../config.js';
import {legalDepth} from '../line.js';
import {arrival, leadForRun, routeValue} from './shape.js';
import {passPower, passTime} from './steering.js';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const at=p=>p.group.position;
const available=p=>p && !p.sentOff && !p.isKeeper && !(p.downT>0 || p.tackleT>0 ||
  p.slideRecover || p.duel || p.fall || p.aerialStrike || p.feint);

function bounds(t,x,z) {
  const F=CONFIG.field, pad=CONFIG.ai.combo.link.edge;
  return {x:t.side*Math.min(t.side*x,F.length/2-pad),z:clamp(z,pad-F.width/2,F.width/2-pad)};
}

// Просвет на отрезке и место под приём с небольшим упреждением.
// Здесь сравниваем направления рывков. Перехват при самом пасе
// считается отдельно, по скорости мяча и живой позиции защитников.
export function corridor(t,a,b) {
  const C=CONFIG.ai.combo.link;
  const dx=b.x-a.x,dz=b.z-a.z,d2=dx*dx+dz*dz;
  let lane=C.space,free=C.space;
  for(const o of t.opponents) {
    if(o.downT>0 || o.tackleT>0)continue;
    const x=at(o).x+o.vel.x*C.sight-a.x,z=at(o).z+o.vel.z*C.sight-a.z;
    const q=(x*dx+z*dz)/(d2||1);
    if(q>0 && q<1)lane=Math.min(lane,Math.hypot(x-q*dx,z-q*dz));
    free=Math.min(free,Math.hypot(x-dx,z-dz));
  }
  return {lane,free};
}

// Не бежим прямо сквозь игрока, которого хотим обыграть стенкой.
// Сравниваем путь самого пасующего и обратную диагональ.
export function wallTarget(t,a,b,depth) {
  const C=CONFIG.ai.combo.link, start=at(a);
  const toward=Math.sign((b ? at(b).z : 0)-start.z)||t.side;
  const x=start.x+t.side*depth;
  let best, value=-Infinity;
  for(const offset of [0,-toward,toward]) {
    const target=bounds(t,x,start.z+offset*C.bend);
    const path=corridor(t,start,target);
    const back=b ? corridor(t,at(b),target) : path;
    const score=Math.min(path.lane,back.lane)+Math.min(path.free,back.free)*C.freed-
      Math.abs(offset)*C.balance;
    if(score>value){value=score;best=target;}
  }
  return best;
}

export function findThird(t,a,pass,room) {
  const {thirdMan:T,link:C}=CONFIG.ai.combo;
  const b=pass.mate, pivot=pass.target, start=at(a);
  if(!available(a) || !available(b) || t.match.state!=='play' ||
    pass.kind!=='feet' || Math.hypot(pivot.x-start.x,pivot.z-start.z)>T.maxFirstPass)return null;
  const u=pivot.x-start.x,v=pivot.z-start.z;
  // Под давлением важна быстрая скидка. Диспетчер и связующий
  // ищут третьего заранее, даже если никто пока не вышел на них.
  if(!b.ability.traits.creator && !b.ability.traits.link &&
    !t.opponents.some(o=>!o.isKeeper && !(o.downT>0) &&
      Math.min(Math.hypot(at(o).x-pivot.x,at(o).z-pivot.z),
        Math.hypot(at(o).x-start.x,at(o).z-start.z))<T.markerDist))return null;
  const limit=legalDepth(t.opponents,t.side,pivot.x);
  let best=null, high=-Infinity;
  for(const p of t.players) {
    if(!available(p) || p===a || p===b || p===t.decoy || p===t.shortRunner ||
       p===t.match.controlled || p.fitness?.reserve<CONFIG.player.fitness.freshRun)continue;
    const run=p===t.runner ? t.runnerTarget : p===t.overlapper ? t.overlapTarget :
      p===t.thirdMan ? t.thirdManTarget : null;
    if(!run && (!room || p.runCd>0 || !t.attackers.includes(p) || p.ability.traits.screen))continue;
    const pos=at(p);
    if(pos.x*t.side>limit)continue;
    const dx=pos.x-pivot.x,dz=pos.z-pivot.z,length=Math.hypot(dx,dz);
    if(length<CONFIG.ai.passMin || length>C.range ||
       (u*dx+v*dz)<-C.skip*length*Math.hypot(u,v))continue;
    // Разводим нападающих по сторонам от защитника. Уже начатый
    // забег сохраняет свою цель и не занимает ещё одно место.
    const angle=T.turnDeg*Math.PI/180;
    for(const dir of run ? [0] : [0,-1,1]) {
      const target=run || bounds(t,pos.x+t.side*T.runAhead*Math.cos(dir*angle),
        pos.z+dir*T.runAhead*Math.sin(angle));
      const rx=target.x-pos.x,rz=target.z-pos.z;
      const k=Math.min(1,C.ahead/(Math.hypot(rx,rz)||1));
      const meet={x:pos.x+rx*k,z:pos.z+rz*k};
      const gain=t.side*(meet.x-start.x);
      if(gain<C.minGain || t.side*(meet.x-pivot.x)<-C.room)continue;
      const {free,lane}=corridor(t,pivot,meet);
      if(free<C.free || lane<C.lane)continue;
      const value=Math.min(C.progress,gain)/C.progress+Math.min(free,lane)/C.space+
        (run?C.freed:0)+(p.ability.move||0)*C.balance-length/C.range*C.freed;
      if(value>high){
        high=value;
        best={kind:'third',runner:p,via:b,target,origin:start.x,existing:!!run,
          until:t.match.opening+T.armTtl};
      }
    }
  }
  return best;
}

export function liveLink(t) {
  const l=t.link, m=t.match;
  return !!(l && m.state==='play' && !m.shotBy && m.possession===t &&
    m.opening<=l.until && available(l.runner) && available(l.via) &&
    l.runner!==m.controlled && t.players.includes(l.runner) && t.players.includes(l.via) &&
    (t.runner===l.runner || t.thirdMan===l.runner || t.overlapper===l.runner || t._thirdArm===l));
}

export function receiveAngle(p,b,link) {
  const pos=at(p), q=at(link.runner);
  const incoming=Math.atan2(b.x-pos.x,b.z-pos.z);
  const out=Math.atan2(q.x-pos.x,q.z-pos.z);
  return incoming+Math.atan2(Math.sin(out-incoming),Math.cos(out-incoming))*CONFIG.ai.combo.link.lean;
}

// В момент касания заново проверяем фактическое положение, видимый
// коридор и гонку к выходу. Отказ оставляет обычное решение с мячом.
export function continuation(t,via,first=false) {
  const l=t.link,m=t.match;
  if(!l || l.via!==via || m.controlled===via || m.toucher!==via ||
    !liveLink(t) || via.kickCooldown>0 || via.ai?.feint)return null;
  const C=CONFIG.ai.combo.link, A=CONFIG.ai, P=CONFIG.player;
  const ball=m.ball,b=ball.mesh.position,pos=at(via),runner=l.runner,q=at(runner);
  if(b.y>CONFIG.ball.radius*2.2 || Math.hypot(pos.x-b.x,pos.z-b.z)>P.stickyRadius ||
    runner.kickCooldown>C.wait || t.side*q.x>legalDepth(t.opponents,t.side,b.x)+CONFIG.match.lineTolerance)return null;
  if(first) {
    const v=Math.hypot(ball.vel.x-via.vel.x,ball.vel.z-via.vel.z);
    if(t._passWait?.mate!==via || via.keptTouch || l.received ||
       v<P.firstTime.groundRel || v>C.fast*via.ability.shortPass ||
       Math.hypot(t.attackGoalX-b.x,b.z)<A.shootBest)return null;
  } else if(!l.received || m.lastTouch!==via)return null;
  const dx=l.target.x-q.x,dz=l.target.z-q.z,run=Math.hypot(dx,dz)||1;
  const ux=dx/run,uz=dz/run, dist=Math.hypot(q.x-b.x,q.z-b.z);
  const time=passTime(dist,passPower(dist,A.passArriveDriven));
  const lead=Math.min(run,leadForRun(runner,ux,uz,time)*C.targetLead);
  const target=bounds(t,q.x+ux*lead,q.z+uz*lead);
  const x=target.x-b.x,z=target.z-b.z,d=Math.hypot(x,z);
  const gain=t.side*x, progress=t.side*(target.x-l.origin);
  if(d<A.passMin || d>C.range || progress<C.minGain || gain< -C.room)return null;
  const dir={x:x/d,z:z/d}, f=via.facing;
  if(first && (f.x*dir.x+f.z*dir.z<C.open ||
     (via.ability.trap<C.ready && !via.ability.traits.link && !via.ability.traits.creator)))return null;
  const power=clamp(passPower(d,A.passArriveDriven),A.passSpeedMin,A.passSpeedMax);
  const flight=passTime(d,power);
  if(!Number.isFinite(flight))return null;
  const safety=t.passComplete(b.x,b.z,target.x,target.z,power,t.opponents);
  if(safety<C.minSafety || (first && corridor(t,b,target).lane<C.lane))return null;
  const top=P.speed*P.sprintFactor*A.speedFactor;
  for(const o of t.opponents) {
    if(o.downT>0 || o.tackleT>0)continue;
    const tx=target.x-at(o).x,tz=target.z-at(o).z;
    if(Math.hypot(tx,tz)<C.free || arrival(o,tx,tz,top)<flight-C.race)return null;
  }
  const space=lead>A.passModel.minLead,kind=space?'through':'feet';
  const route=routeValue(t,via,runner,target,flight,kind,false);
  if(route<C.minRoute)return null;
  const score=C.offer*route*safety*via.ability.shortPass;
  return {mate:runner,kind,dir,space,route,target,power,flight,score,gain,lift:P.pass.lift,combination:l.kind};
}
