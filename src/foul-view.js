// Короткий план после свистка. Идёт только при мёртвом мяче, до
// показа карточки и замены. Футболист продолжает своё падение на поле.
import * as THREE from 'three';
import {CONFIG} from './config.js';

const C=CONFIG.player.fall.view;

// Судья уже запомнил место нарушения. До построения стенки мяч
// докатывается сам. Если его прижало к ногам при подножке, освобождаем
// по направлению от корпуса, сохраняя касательную скорость и вращение.
export function releaseAtWhistle(ball,p) {
  const a=p.group.position,b=ball.mesh.position,v=ball.vel;
  const dx=b.x-a.x,dz=b.z-a.z,gap=Math.hypot(dx,dz);
  if(!p.fall || gap>1.04 || b.y>.4 || Math.hypot(v.x,v.z)>5.5)return;
  const x=gap>.01?dx/gap:Math.sin(p.rot),z=gap>.01?dz/gap:Math.cos(p.rot);
  const approach=Math.max(0,p.vel.x*x+p.vel.z*z);
  const push=Math.max(0,1.82+.23*approach-(v.x*x+v.z*z));
  v.x+=push*x;
  v.z+=push*z;
}

function chooseSide(m,p) {
  // Ищем свободный сектор на уровне глаз. Партнёр за спиной допустим,
  // а между объективом и лежащим игроком чужие ноги перекроют действие.
  const o=p.group.position, f=p.fall;
  // К концу переката голова лежит сбоку от таза. Избегаем ракурса,
  // в котором мяч окажется прямо под головой.
  const b=m.ball.mesh.position, pose=f.rot-2.32*f.side;
  const bx=b.x-o.x-.72*Math.sin(pose),bz=b.z-o.z-.72*Math.cos(pose);
  let best=Infinity, angle=0;
  for(let n=0;n<24;n++) {
    const a=n*Math.PI/12,s=Math.sin(a),c=Math.cos(a);
    const x=o.x+C.distance*s,z=o.z+C.distance*c;
    let cost=.44*(1-Math.cos(a-f.rot+f.side*1.2));
    const mid=a+C.travel*.48,cs=Math.cos(mid),sn=Math.sin(mid);
    const gap=Math.hypot(bx*cs-bz*sn,.25+.29*(bx*sn+bz*cs));
    cost+=7*Math.max(0,.56-gap)**2;
    if(Math.abs(x)>CONFIG.field.length*.5+1 || Math.abs(z)>CONFIG.field.width*.5+1)cost+=10;
    for(const q of m.allPlayers) {
      if(q===p)continue;
      const r=q.group.position,u=r.x-o.x,v=r.z-o.z;
      const d=u*s+v*c;
      if(d<-.8 || d>C.distance+.7)continue;
      cost+=Math.max(0,1.55-.11*d-Math.abs(u*c-v*s))**2;
    }
    if(cost<best){best=cost;angle=a;}
  }
  return angle;
}

export function recoverAfterFoul(m,dt) {
  const r=m.restart,p=r.victim;
  if(!p)return false;
  if(!r.recovery) {
    if(!p.fall)return false;
    r.recovery={pos:new THREE.Vector3(),look:new THREE.Vector3(),fov:C.fov,
      minAspect:1.13,angle:chooseSide(m,p),marker:m.controlledMarker.visible,t:0,span:p.downT};
    m.controlledMarker.visible=false;
    m.input.clear();
  }
  const view=r.recovery;
  const skip=m._actionPressed();
  if(!p.fall || ((skip || view.skip) && view.t>C.skip)) {
    r.recovery=r.victim=null;
    m.controlledMarker.visible=view.marker;
    m.input.clear();
    return false;
  }
  view.t+=dt;
  for(const q of m.allPlayers) m.updateFreePlayer(q,dt);
  m.officials.update(dt,m.ball,m.teams);
  m.replay.record(dt,m.teams.indexOf(r.team));
  // В этом плане основной цикл не делает шага физики. Игровые события
  // после свистка исключены, качение, отскок и сетка продолжают жить.
  m.ball.update(dt);
  m.goals.update(dt,m.allPlayers);
  const u=THREE.MathUtils.smoothstep(view.t,0,view.span);
  const rise=1-THREE.MathUtils.smoothstep(p.downT,.06,.8);
  const o=p.group.position, a=view.angle+C.travel*u, d=C.distance-.45*u;
  view.look.set(o.x,.91+.12*(1-u)+.11*rise,o.z);
  view.pos.set(o.x+d*Math.sin(a),C.height-.45*u,o.z+d*Math.cos(a));
  return true;
}
