// Борьба корпусом. До реального сближения разрешён только обычный шаг
// защитника. Сам контакт решаем после движения обеих команд на поле.
import {CONFIG} from './config.js';
import {impact} from './fall.js';

const C=CONFIG.player.challenge;
const available=p=>p && (!p.isKeeper || p.atFeet) && !(p.downT>0 || p.tackleT>0 || p.diveT>0 || p.aerialStrike || p.duel);
const unit=x=>Math.min(1,Math.max(0,x));

function brace(p,x,z,weight,impact=0) {
  const t=p.team.match.replay.elapsed;
  const b=p.brace ??= {weight:0,lean:0,time:-1,impact:0,hit:-1};
  // Если зажимают двое, сохраняем сторону сильнейшего толчка.
  if(t-b.time<.055 && Math.abs(impact)<Math.abs(b.impact)) return;
  if(t-b.time<.027 && !impact && weight<b.target)return;
  b.time=t;b.x=x;b.z=z;b.target=weight;
  // Свисток может остановить игровые часы уже в этом такте.
  if(impact) {b.hit=t;b.impact=impact;b.shock=0;}
}

// Используем уже найденные движком пары. Ноги, мяч и скорость здесь
// не трогаем. Поднимать локоть перед своим партнёром не нужно.
export function closeQuarters(a,b,x,z,d) {
  if(a.team===b.team || !a.team || !b.team) return;
  const closing=(a.vel.x-b.vel.x)*x+(a.vel.z-b.vel.z)*z;
  const w=unit((C.brace-d)/(C.brace-C.fold))*(.70+.30*unit(closing/C.speed));
  brace(a,x,z,w);
  brace(b,-x,-z,w);
}

export function askChallenge(a,ball) {
  const m=a.team?.match;
  if(m?.state!=='play'||!available(a)||a.isToucher||a.challengeCd>0||a.challenge) return false;
  const u=a.group.position,air=!m.toucher && ball.mesh.position.y>CONFIG.player.kickMaxBallY;
  let target=m.toucher;
  if(air) {
    let best=C.range;
    for(const b of m.otherTeam(a.team).players) {
      if(!available(b)) continue;
      const v=b.group.position,d=Math.hypot(v.x-u.x,v.z-u.z);
      if(d<best) {best=d;target=b;}
    }
  }
  if(!available(target) || target.team===a.team) return false;
  const v=target.group.position, dx=v.x-u.x, dz=v.z-u.z;
  const d=Math.hypot(dx,dz);
  if(d>C.range) return false;
  a.challenge={target,seq:ball.seq,air,start:m.replay.elapsed,ai:a!==m.controlled};
  // В параллельном спринте не крутим игрока лицом к бровке. После
  // касания он всё ещё должен бежать вдоль поля, плечом к сопернику.
  const vRun=Math.hypot(target.vel.x,target.vel.z);
  const f=a.facing;
  if(vRun>C.parallel && target.vel.x*f.x+target.vel.z*f.z>vRun*C.along &&
     Math.abs(dx*f.x+dz*f.z)<.76*d) {
    a.challenge.lane={x:target.vel.x/vRun,z:target.vel.z/vRun};
  }
  a.challengeCd=C.cooldown;
  if(d>.001) {
    brace(a,dx/d,dz/d,.74);
    brace(target,-dx/d,-dz/d,.78);
  }
  return true;
}

function valid(m,a) {
  const r=a.challenge;
  if(!r) return false;
  const pressing=!r.ai || (a!==m.controlled && a.team.chaser===a && !a.ai?.feint &&
    !m.controlled?.challenge && r.target.keptTouch && !(r.target.kickCooldown>0));
  if(pressing && m.state==='play' && available(a) && available(r.target) &&
     m.replay.elapsed-r.start<C.time && !a.isToucher && m.ball.seq===r.seq &&
     (r.air ? !m.toucher && m.ball.mesh.position.y>CONFIG.player.kickMaxBallY :
       m.toucher===r.target && r.target.isToucher)) return true;
  a.challenge=null;
  return false;
}

export function challengeStep(a,stick) {
  if(!valid(a.team.match,a)) return null;
  const b=a.challenge.target, p=a.group.position,v=b.group.position;
  const dx=v.x-p.x+b.vel.x*C.lead, dz=v.z-p.z+b.vel.z*C.lead;
  const d=Math.hypot(dx,dz)||1, x=dx/d,z=dz/d;
  if(stick && stick.x*x+stick.z*z < -C.retreat) {a.challenge=null;return null;}
  brace(a,x,z,.86);
  brace(b,-x,-z,.87);
  const lane=a.challenge.lane;
  if(!lane) return {x,z};
  const proj=x*lane.z-z*lane.x;
  // Соперник с мячом может притормаживать. Лишний вынос вдоль
  // направления бега дал бы толчок уже у него за спиной.
  const offset=(v.x-p.x)*lane.x+(v.z-p.z)*lane.z;
  const desired=b.vel.x*lane.x+b.vel.z*lane.z+offset/C.align;
  const f=Math.min(.94,Math.max(0,desired/CONFIG.player.speed));
  const side=Math.sign(proj)*Math.sqrt(1-f*f);
  return {x:lane.x*f+lane.z*side,z:lane.z*f-lane.x*side,face:Math.atan2(lane.x,lane.z)+proj*.18};
}

// Оцениваем вход до того, как separateBodies погасит встречные скорости.
// Если владелец сам сдаёт назад, одного быстрого сближения недостаточно.
function charge(a,b,x,z,closing,angle,bp) {
  const v=b.group.position,dx=bp.x-v.x,dz=bp.z-v.z;
  const gap=Math.hypot(dx,dz);
  if(!b.keptTouch || bp.y>CONFIG.player.kickMaxBallY || gap>CONFIG.player.controlKeepRadius) return null;
  const into=a.vel.x*x+a.vel.z*z;
  const speed=Math.min(into,closing);
  const back=angle>C.backCos;
  if(speed<(back ? C.rear : C.barge))return null;
  if(!back) {
    // Мяч между игроками на пути защитника — чистый блок.
    if(dx*x+dz*z<=-C.clearance && Math.abs(dx*z-dz*x)<=C.aside)return null;
    if(angle>=-C.backCos && speed<C.sideBarge) {
      // Прижать плечом можно, даже чуть отстав. Смотрим, ушёл ли мяч
      // за дальнюю ногу поперёк корпуса владельца. Прокат вперёд не мешает.
      const f=b.facing,side=Math.sign(x*f.z-z*f.x);
      if(speed<C.across || (dx*f.z-dz*f.x)*side<=C.farSide)return null;
    }
  }
  return {shoulder:true,owned:true,played:false,back,angle,gap,height:bp.y,speed,
    straight:into/Math.hypot(a.vel.x,a.vel.z),speedX:b.vel.x,speedZ:b.vel.z};
}

export function meetChallenge(m,a=m.controlled) {
  const order=a?.challenge;
  const b=order?.target ?? m.toucher;
  if(order) {
    if(!valid(m,a))return null;
  } else {
    // На встречном беге могут столкнуться раньше команды на отбор.
    // Только первый защитник против реально ведущего мяч игрока.
    if(m.state!=='play' || !available(a) || !available(b) || a.team===b.team ||
       a.team.chaser!==a || a.isKeeper || b.isKeeper || a.ai?.feint || a.challengeCd>0 ||
       a.kickCooldown>0 || b.kickCooldown>0 || !b.keptTouch || m.lastTouch!==b ||
       m.kickedBy || m.controlled?.challenge || (a.brace && m.replay.elapsed-a.brace.hit<C.recoil))return null;
  }
  const air=order?.air,p=a.group.position,v=b.group.position;
  const dx=v.x-p.x,dz=v.z-p.z,d=Math.hypot(dx,dz);
  if(d>C.reach || d<.001 || Math.abs(v.y-p.y)>C.height) return null;
  a.challenge=null;
  const x=dx/d,z=dz/d;
  const velocity=(a.vel.x-b.vel.x)*x+(a.vel.z-b.vel.z)*z;
  if(!order && (velocity<C.bump || a.vel.x*x+a.vel.z*z<C.approach))return null;
  const effort=C.rest+(1-C.rest)*unit(velocity/C.speed);
  const face=b.facing,angle=x*face.x+z*face.z;
  const ball=m.ball, bp=ball.mesh.position;
  const foul=!air && charge(a,b,x,z,velocity,angle,bp);
  if(foul) {
    a.challengeCd=C.cooldown;
    a.vel.x*=C.brake;a.vel.z*=C.brake;
    brace(a,x,z,1,-effort);
    b.vel.x+=x*C.pushSelf*effort;b.vel.z+=z*C.pushSelf*effort;
    if(foul.speed>=C.fall) {
      const hit=impact(face,{x,z},d,d,foul.speed,false,b.number);
      b.startFall(hit.duration,hit);
    } else {
      brace(b,-x,-z,1,-effort);
      b.kickCooldown=Math.max(b.kickCooldown,CONFIG.player.tackle.victimTrip);
      b.controlling=b.keptTouch=b.hasBall=false;
      b.ownEpisodeT=0;
    }
    m.foul(a,b,foul);
    return {power:effort,position:v};
  }
  if(!order) {
    // Корпус и руки принимают удар. Обычный блок не отнимает управление
    // и не переписывает скорость мяча. Ноги разводит separateBodies.
    brace(a,x,z,1,effort);
    brace(b,-x,-z,1,-effort);
    return {power:effort,position:v};
  }
  // Слабый упор в спину оставляет мяч у владельца.
  if(angle>C.backCos) {
    a.vel.x*=.25;a.vel.z*=.25;
    a.challengeCd=C.cooldown+C.stumble;
    brace(a,x,z,1,-.78);
    return {power:.42*effort,position:p};
  }
  const power=effort*(a.ability?.mass??1)/(b.ability?.mass??1);
  b.vel.x+=x*C.pushTarget*power;
  b.vel.z+=z*C.pushTarget*power;
  a.vel.x+=x*C.pushSelf*effort;
  a.vel.z+=z*C.pushSelf*effort;
  brace(a,x,z,1,effort);
  brace(b,-x,-z,1,-unit(power));
  if(!air && bp.y<CONFIG.player.kickMaxBallY && Math.hypot(bp.x-v.x,bp.z-v.z)<CONFIG.player.controlKeepRadius) {
    // Теряет касание владелец. Мяч сохраняет часть прежней скорости и
    // уходит по направлению толчка. Завладеть им ещё предстоит.
    ball.vel.x=x*C.looseBall*power+C.carry*ball.vel.x;
    ball.vel.z=z*C.looseBall*power+C.carry*ball.vel.z;
    b.kickCooldown=Math.max(b.kickCooldown,C.targetLock*power);
    b.controlling=b.keptTouch=b.hasBall=false;
    b.ownEpisodeT=0;
  }
  return {power:unit(power),position:v};
}
