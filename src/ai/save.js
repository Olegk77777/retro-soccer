// При контакте с передней частью ладони мяч возвращается в поле.
// С краю скользит в сторону. Навык позволяет направить отскок к бровке.
import { CONFIG } from '../config.js';
import { loftPower } from './steering.js';

// Общий предел для рук в физике и в позе. Высота отсчитывается от
// поднятого корпуса вратаря. По мере отрыва раскрывается размах рук.
export function reachAtHeight(span, y) {
  return span * Math.max(0.25, 1 - CONFIG.ai.keeper.reachHighCost * Math.max(0, y - 1));
}

export function diveSpan(time) {
  const K = CONFIG.ai.keeper;
  const u = Math.max(0, Math.min(1, time / K.pushOff));
  return K.bodyReach + (K.handReach + K.diveHandBonus - K.bodyReach) * u * u * (3 - 2 * u);
}

// Время до ближайшей точки траектории относительно движущегося
// корпуса. Одна плоскость встречи для контакта и для наведения рук.
export function closestTime(rx,rz,vx,vz) {
  const vv=vx*vx+vz*vz;
  return vv>1e-6 ? -(rx*vx+rz*vz)/vv : 0;
}

export function gloveNormal(velocity, ctx, into, side, skill) {
  const K = CONFIG.ai.keeper;
  const speed = Math.hypot(velocity.x, velocity.z) || 1;
  const length = Math.hypot(1, K.parryOutZ);
  // Нормаль проходит между направлением на источник и направлением
  // желаемого выхода. Если поставить её прямо вдоль выхода, мяч проскочит.
  const x = into / length - velocity.x / speed;
  const z = (side * K.parryOutZ) / length - velocity.z / speed;
  const aim = K.parryAim * skill;
  const k = aim / (Math.hypot(x, z) || 1);
  const nx = ctx.nx * (1 - aim) + x * k;
  const nz = ctx.nz * (1 - aim) + z * k;
  const ny = K.parryUp * (ctx.high - K.parryUpFrom);
  const norm = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / norm, y: ny / norm, z: nz / norm };
}

const unit = n => Math.max(0, Math.min(1, n));

export function inOwnBox(team,x,z) {
  const depth=(x-team.ownGoalX)*team.side;
  return depth>=-CONFIG.ball.radius && depth<=CONFIG.field.boxDepth && Math.abs(z)<=CONFIG.field.boxHalfWidth;
}

// Биссектриса угла удара делит створ в отношении расстояний до штанг.
// У лицевой надо ещё сделать шаг к ближней, не забегая за линию.
export function keeperArc(team, b, depth) {
  const K=CONFIG.ai.keeper, C=K.angle, half=CONFIG.goal.width/2;
  const x=Math.max(0,(b.x-team.ownGoalX)*team.side), z=b.z;
  const minus=Math.hypot(x,z+half), plus=Math.hypot(x,z-half);
  const axis=half*(minus-plus)/(minus+plus);
  const d=Math.hypot(x,z-axis)||1;
  const slice=unit((Math.abs(z)-half)/half)*unit(1-x/(Math.abs(z)+.01));
  const advance=Math.min(depth+slice*C.narrow,Math.max(0,d-C.cushion));
  const lateral=axis+(z-axis)*advance/d;
  return {
    x:team.ownGoalX+team.side*Math.max(C.post,x*advance/d),
    z:Math.max(-K.maxZ,Math.min(K.maxZ,lateral)),
  };
}

// Прикрывает лишь тот, кто находится между мячом и воротами.
// Возвращаем точку торможения. Дистанция до форварда сама по себе
// не повод падать, пока он ведёт мяч и может изменить направление.
export function breakaway(k,b,engaged) {
  const K=CONFIG.ai.keeper, C=K.close, team=k.team;
  const x=(b.x-team.ownGoalX)*team.side, d=Math.hypot(x,b.z);
  if (x<=0 || d>K.rushRange*k.ability.rush+(engaged?C.brake:0) ||
      Math.abs(b.z)>=Math.min(K.rushMaxZ,x*1.25+C.corridor)) return null;
  for(const p of team.players) {
    if(p===k || p.downT>0 || p.tackleT>0 || p.fall || p.sentOff)continue;
    const q=p.group.position, dx=(b.x-q.x)*team.side, dz=b.z-q.z;
    const along=(dx*x+dz*b.z)/d, side=Math.abs(dx*b.z-dz*x)/d;
    if(along>-.12 && along<K.rushGap && side<C.corridor*(engaged ? .78 : 1))return null;
  }
  const bold=k.ability.rush*(k.ability.traits.sweep ? 1.06 : 1);
  const set=Math.min(d-K.rushStop,d*(1-K.rushCoverK)*bold);
  const here=(k.group.position.x-team.ownGoalX)*team.side;
  const depth=Math.min(K.rushMaxDepth,Math.max(K.depthNear,set,here));
  return keeperArc(team,b,depth);
}

// Если удар пришёл в корпус, ещё есть выбор, в какую сторону
// поставить кисти. На краю створа нельзя отбить поперёк своих ворот.
export function parrySide(team,b,side) {
  const C=CONFIG.ai.keeper.parry;
  if(Math.abs(b.z)>C.central)return side;
  let pressure=0;
  for(const o of team.opponents) {
    if(o.downT>0 || o.sentOff)continue;
    const p=o.group.position;
    const x=(p.x-b.x)*team.side-C.deep, z=p.z-b.z;
    pressure+=Math.sign(z)*unit(1-Math.hypot(x,Math.abs(z)-C.wide)/C.space);
  }
  return Math.abs(pressure)>.25 ? -Math.sign(pressure) : side;
}

// Бросок к защитнику или удар за спины прессингующих. Для второго
// важны свободный выход мяча и запас времени на приём после полёта.
export function outlet(k) {
  const K=CONFIG.ai.keeper, C=K.outlet, team=k.team, p=k.group.position;
  const urgency=team.urgency||0;
  let best=null, score=-Infinity;
  for(const mate of team.players) {
    if(mate===k || mate.sentOff || mate.fall || mate.downT>0 || mate.tackleT>0 ||
        mate.jumpT>0 || mate.aerialStrike || mate.duel)continue;
    const q=mate.group.position;
    const x=q.x+mate.vel.x*C.lead, z=q.z+mate.vel.z*C.lead;
    const dx=x-p.x, dz=z-p.z, length=Math.hypot(dx,dz), ahead=dx*team.side;
    if(ahead<C.forward || length<C.min || length>C.long ||
        Math.abs(z)>CONFIG.field.width/2-C.width)continue;
    const lob=length>C.max*k.ability.vision;
    const room=lob ? C.longSpace : C.space;
    let space=room*2;
    for(const o of team.opponents) {
      if(o.downT>0 || o.sentOff)continue;
      const a=o.group.position;
      if(lob) {
        const rx=a.x-p.x, rz=a.z-p.z, along=(rx*dx+rz*dz)/length;
        if(along>0 && along<C.clear && Math.abs(rx*dz-rz*dx)<1.3*length) {
          space=0;
          break;
        }
      }
      space=Math.min(space,Math.hypot(x-a.x,z-a.z),
        Math.hypot(x-a.x-o.vel.x*C.lead,z-a.z-o.vel.z*C.lead));
    }
    if(space<room)continue;
    const power=Math.min(K.throwPower*C.speed,K.throwPower*.48+length*.67);
    const safe=lob ? 1 : team.passComplete(p.x,p.z,x,z,power,team.opponents);
    if(safe<C.safe)continue;
    const cost=lob ? C.longCost-C.urgency*urgency : 0;
    const value=safe*2 + space/room + ahead/C.max + Math.abs(z)*.025 - cost;
    if(value>score) {
      score=value;
      best={mate,dir:{x:dx/length,z:dz/length},target:{x,z},power,
        kind:lob?'loft':'feet',lob};
    }
  }
  if(!best)return null;
  const distance=Math.hypot(best.target.x-p.x,best.target.z-p.z);
  if(best.lob) {
    // Баллистику считаем один раз для выбранного адресата. Точка
    // выпуска у подъёма бутсы совпадает с позой в gk_dropkick.
    const d=distance-.68;
    const arc={startY:K.holdY-K.pose.drop,clear:C.height,peak:0};
    best.power=loftPower(d,C.angle,C.height,10,K.clearPower,arc);
    best.lift=best.power*Math.tan(C.angle);
    best.height=C.height;
    best.flight=arc.flight;
  } else {
    // Защитник выбегает навстречу. На длинном броске чуть поднимаем
    // дугу, чтобы первый отскок не попадал под его опорную ногу.
    best.lift=K.throwLift+C.extraLift*unit((distance-C.flat)/(C.max-C.flat));
  }
  return best;
}

// При плотной опеке выносим на менее занятый край. Никакого
// повторного розыгрыша случайной стороны во время разворота.
export function freeWing(k) {
  const {side,opponents}=k.team, p=k.group.position;
  let left=0, right=0;
  for(const o of opponents) {
    if(o.downT>0 || o.sentOff)continue;
    const a=o.group.position, x=(a.x-p.x)*side, z=a.z-p.z;
    if(x<0 || x>CONFIG.ai.keeper.outlet.long)continue;
    left+=1/(1+Math.abs(z+x*.55));
    right+=1/(1+Math.abs(z-x*.55));
  }
  const sign=left===right ? Math.sign(p.z||side) : left>right ? 1 : -1;
  const dz=sign*.55, length=Math.hypot(1,dz);
  return {x:side/length,z:dz/length};
}

// Первое пересечение отрезка полёта со скруглённым цилиндром кости.
// Проецируем на плоскость поперёк голени и отдельно проверяем торцы.
export function shinHit(b,v,a,end,r,dt) {
  const dx=end.x-a.x, dy=end.y-a.y, dz=end.z-a.z;
  const ll=dx*dx+dy*dy+dz*dz;
  const sx=b.x-a.x, sy=b.y-a.y, sz=b.z-a.z;
  const u=ll ? (sx*dx+sy*dy+sz*dz)/ll : 0;
  const w=ll ? (v.x*dx+v.y*dy+v.z*dz)/ll : 0;
  let hit=null;
  for(let j=-1;j<=1;j++) {
    const t0=j<0?u:j, slope=j<0?w:0;
    const x=sx-dx*t0, y=sy-dy*t0, z=sz-dz*t0;
    const vx=v.x-dx*slope, vy=v.y-dy*slope, vz=v.z-dz*slope;
    const speed=vx*vx+vy*vy+vz*vz, dot=x*vx+y*vy+z*vz;
    const disc=dot*dot-speed*(x*x+y*y+z*z-r*r);
    if(dot>=0 || disc<0 || speed<1e-9)continue;
    const t=Math.max(0,(-dot-Math.sqrt(disc))/speed);
    if(t>dt || (hit && t>=hit.t))continue;
    const f=u+w*t;
    if(j<0 ? f<0 || f>1 : j===0 ? f>0 : f<1)continue;
    const nx=x+vx*t,ny=y+vy*t,nz=z+vz*t,l=Math.hypot(nx,ny,nz)||1;
    hit={t,nx:nx/l,ny:ny/l,nz:nz/l};
  }
  return hit;
}
