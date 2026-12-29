// Для заброса низовая линия может быть закрыта. Перекинуть игрока
// можно только если дуга уже набрала высоту и успеет её сохранить.
import {CONFIG} from '../config.js';
import {loftPower} from './steering.js';
import {arrival,leadForRun} from './shape.js';

const L=CONFIG.player.lob;
const C=CONFIG.ai.passModel.over;
const unit=x=>Math.max(0,Math.min(1,x));

export function spaceArc(dist,degrees,limit=L.powerMax) {
  const theta=degrees*Math.PI/180;
  const arc={clear:L.clear,peak:0,up:dist,down:dist};
  arc.power=loftPower(dist,theta,CONFIG.ball.radius,L.powerFloor,Math.min(limit,L.powerMax),arc);
  if(Math.abs(arc.distance-dist)>.01 || arc.power>limit) return null;
  arc.lift=arc.power*Math.tan(theta);
  if(!arc.meet) {arc.meet=dist;arc.at=arc.flight;}
  return arc;
}

// Короткий коридор до набора высоты и второй перед приземлением.
// Игрок под серединой высокой дуги ещё может добежать до места приёма.
// Этот спор с адресатом оценивается отдельно.
export function airRoute(b,dir,arc,opponents) {
  let safe=1,cut=false;
  for(const o of opponents) {
    if(o.isKeeper || o.downT>0 || o.tackleT>0) continue;
    const p=o.group.position;
    const along=(p.x-b.x)*dir.x+(p.z-b.z)*dir.z;
    if(along<=0 || along>arc.distance) continue;
    const lead=Math.min(L.drift,along/arc.power);
    const x=p.x+o.vel.x*lead-b.x, z=p.z+o.vel.z*lead-b.z;
    const u=x*dir.x+z*dir.z;
    const across=Math.abs(z*dir.x-x*dir.z);
    if(across>L.clearLane || u<0 || u>arc.distance) continue;
    cut=true;
    const margin=Math.max(0,Math.min(u-arc.up,arc.down-u));
    const reach=Math.hypot(across,margin);
    safe=Math.min(safe,unit((reach-L.lane*.42)/(L.lane*1.24)));
  }
  return {safe,cut};
}

export function lobRoute(from,dir,distance,degrees,limit,opponents,clear) {
  // Когда между ногами защитника и адресатом мало пространства,
  // повышаем угол, сохраняя точку и потолок силы с полоски.
  let arc=spaceArc(distance,degrees,limit);
  if(!arc && clear && distance>22)arc=spaceArc(distance,L.angleFar,limit);
  let safety=arc ? airRoute(from,dir,arc,opponents).safe : 0;
  if(!clear && distance>=8 && distance<=24 && safety<.76) {
    const angle=L.anglePop-(L.anglePop-36)*unit((distance-12)/12);
    const higher=spaceArc(distance,angle,limit);
    if(higher) {
      const test=airRoute(from,dir,higher,opponents).safe;
      if(test>safety+.08) { arc=higher;safety=test; }
    }
  }
  if(arc)arc.safety=safety;
  return arc;
}

// Отдаём за спину, пока адресат сам по эту сторону линии. Альтернативу
// низом и возврат мяча выбирает общая модель Team.choosePass.
export function loftForRunner(t,from,mate,b,legal) {
  const s=t.side, p=mate.group.position;
  if(t.match.state!=='play' || mate.isKeeper || s*b.x<C.start || p.x*s>legal ||
     legal-p.x*s>C.line || s*mate.vel.x<C.run || Math.abs(p.z)>C.wing) return null;
  const gap=s*(p.x-b.x);
  if(gap<C.min || gap>C.max) return null;
  const vz=mate.vel.z*.61-p.z*.112;
  const len=Math.hypot(mate.vel.x,vz);
  const nx=mate.vel.x/len, nz=vz/len;
  // Сначала отсекаем недоступные коридоры. Точная дуга нужна только
  // для форварда на ходу за одним из перекрывших низ защитников.
  const angle=C.near+(C.angle-C.near)*unit((gap-C.min)/(C.max-C.min));
  const run=Math.min(C.lead,leadForRun(mate,nx,nz,Math.sqrt((gap+C.lead)*.126)));
  const target={x:p.x+run*nx,z:p.z+run*nz};
  if(target.x*s<legal+C.door || Math.abs(t.attackGoalX-target.x)<L.keeperKeep ||
    Math.abs(target.z)>C.wing) return null;
  const dx=target.x-b.x,dz=target.z-b.z,d=Math.hypot(dx,dz);
  const dir={x:dx/d,z:dz/d};
  const f=from.facing;
  if(dir.x*f.x+dir.z*f.z<C.straight) return null;
  const arc=spaceArc(d,angle);
  if(!arc || arc.peak<L.clear)return null;
  const {safe,cut}=airRoute(b,dir,arc,t.opponents);
  if(!cut || safe<C.route) return null;
  const x=b.x+dir.x*arc.meet,z=b.z+dir.z*arc.meet;
  const speed=CONFIG.player.speed*CONFIG.player.sprintFactor*CONFIG.ai.speedFactor;
  const meet=arrival(mate,x-p.x,z-p.z,speed);
  if(meet>arc.at+C.margin) return null;
  let first=Infinity;
  for(const o of t.opponents) {
    if(o.downT>0 || o.tackleT>0) continue;
    const pos=o.group.position;
    const eta=arrival(o,x-pos.x,z-pos.z,speed);
    if(o.isKeeper && eta<arc.at+L.keeperLead)return null;
    first=Math.min(first,eta);
  }
  const race=first-Math.max(meet,arc.at-C.margin);
  if(race < -C.extra) return null;
  const quality=(.68+.55*unit((race+C.extra)*1.84))*safe;
  const central=unit(1-Math.abs(z)/C.wing);
  const threat=unit((target.x*s-legal)/C.line)+unit((C.atGoal-Math.abs(t.attackGoalX-x))/6);
  const skill=from.ability?.traits;
  const style=skill?.creator || skill?.launch ? 1.14 : 1;
  return {mate,dir,target,space:true,lob:true,kind:'lob',
    flight:arc.flight,power:arc.power,lift:arc.lift,
    score:C.value*quality*style*(.71+.24*central+.21*threat),
    route:quality,gain:s*dx};
}
