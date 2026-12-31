// Для заброса низовая линия может быть закрыта. Перекинуть игрока
// можно только если дуга уже набрала высоту и успеет её сохранить.
import {CONFIG} from '../config.js';
import {legalDepth} from '../line.js';
import {loftPower,freeSpace} from './steering.js';
import {arrival,leadForRun} from './shape.js';

const L=CONFIG.player.lob;
const C=CONFIG.ai.passModel.over;
const unit=x=>Math.max(0,Math.min(1,x));

// Подающий видит линию в момент замаха. Вне игры определяем по
// текущим ногам адресата, а свободное место — там, куда он выбегает.
export function crossTarget(from,b) {
  const t=from.team,s=t.side,F=CONFIG.field,H=CONFIG.ai.attack.cross;
  const D=H.delivery, line=legalDepth(t.opponents,s,b.x)+CONFIG.match.lineTolerance;
  let best=null,score=-Infinity;
  for(const m of t.players) {
    if(m===from || m.isKeeper || m.downT>0 || m.tackleT>0 ||
       m.fall || m.slideRecover || m.aerialStrike || m.diveT>0)continue;
    const p=m.group.position;
    if(s*p.x<F.length/2-F.boxDepth || s*p.x>line || Math.abs(p.z)>F.boxHalfWidth)continue;
    const lead=Math.min(D.lead,D.maxLead/Math.max(.1,Math.hypot(m.vel.x,m.vel.z)));
    const x=s*Math.min(F.length/2-1,s*(p.x+lead*m.vel.x)),z=p.z+lead*m.vel.z;
    if(Math.hypot(x-b.x,z-b.z)<H.minDist)continue;
    const a=m.ability.duel;
    const skill=(a.read+a.leap+a.nod)/3;
    const value=freeSpace(x,z,t.opponents)+D.skill*skill-D.centre*Math.abs(z)/F.boxHalfWidth;
    if(value>score) {score=value;best={x,z,mate:m};}
  }
  return best;
}

function deliveryArc(b,d,angle,height,cap) {
  const arc={startY:b.y,clear:L.clear,peak:b.y,up:d,down:d};
  const theta=angle*Math.PI/180;
  arc.power=loftPower(d,theta,height,L.powerFloor,cap,arc);
  if(!arc.flight || Math.abs(arc.distance-d)>.01)return null;
  arc.lift=arc.power*Math.tan(theta);
  return arc;
}

// У лицевой сначала ищем низовую передачу. Если дальняя штанга
// недоступна с такой дугой, поднимаем мяч. Решение принимается до
// касания. Погрешность техники добавится в обычном Player.sendBall.
export function crossFlight(b,target,side) {
  const H=CONFIG.ai.attack.cross,X=CONFIG.cross;
  const dx=target.x-b.x,dz=target.z-b.z,d=Math.hypot(dx,dz);
  if(d<H.minDist)return null;
  const deep=side*b.x>CONFIG.field.length/2-H.deepX;
  for(const angle of deep ? [H.lowAngle,H.angle,X.high.angle] : [H.angle,X.high.angle]) {
    const low=angle===H.lowAngle;
    const height=low ? X.longPass.height.foot : H.delivery.head;
    const arc=deliveryArc(b,d,angle,height,low?X.low.powerMax:X.mid.powerMax);
    if(arc)return {dir:{x:dx/d,z:dz/d},power:arc.power,lift:arc.lift,
      height,time:arc.flight,distance:arc.distance};
  }
  return null;
}

// Перевод на дальний фланг. Смотрим, где на самом деле собрались
// соперники, успеет ли крайний принять грудью и есть ли время для замаха.
export function switchWing(t,from,mate,b,legal) {
  const A=CONFIG.ai,PM=A.passModel,D=PM.diagonal,H=CONFIG.cross.longPass;
  const p=mate.group.position,s=t.side,end=CONFIG.field.length/2;
  const loose=t.idea?.kind==='diagonal' ? A.idea.loose : null;
  if(t.match.state!=='play' || mate.isKeeper || mate.fall || mate.slideRecover ||
     mate.aerialStrike || mate.duel || s*p.x>legal || p.z*b.z>=0 ||
     Math.abs(p.z)<D.wide || Math.abs(p.z-b.z)<PM.switchMinZ ||
     s*(p.x-b.x)<-D.back-(loose?.back ?? 0) || s*b.x>end-D.finish || s*b.x<-end+D.ownEnd ||
     (t.lastPasser===mate && t.passAge<D.returnTime))return null;
  const lead=Math.min(D.lead,D.step/Math.max(.1,Math.hypot(mate.vel.x,mate.vel.z)));
  const x=p.x+mate.vel.x*lead,z=p.z+mate.vel.z*lead;
  const dx=x-b.x,dz=z-b.z,d=Math.hypot(dx,dz);
  if(d>Math.min(H.range,D.range*(from.mods?.visionK??1)) || Math.abs(z)>CONFIG.field.width/2-1 ||
    Math.abs(x)>end-1 || Math.abs(dz)<PM.switchMinZ)return null;
  const dir={x:dx/d,z:dz/d};
  const open=dir.x*from.facing.x+dir.z*from.facing.z;
  if(open<D.face)return null;
  const top=CONFIG.player.speed*CONFIG.player.sprintFactor*A.speedFactor;
  const free=D.open*(loose?.open ?? 1);
  let first=Infinity,nearest=Infinity,crowd=0,far=0;
  for(const o of t.opponents) {
    if(o.downT>0 || o.tackleT>0 || o.fall)continue;
    const q=o.group.position;
    const to=Math.hypot(x-q.x,z-q.z),here=Math.hypot(b.x-q.x,b.z-q.z);
    if(to<free)return null;
    nearest=Math.min(nearest,here);
    if(here<D.crowd)crowd++;
    if(to<D.crowd)far++;
    first=Math.min(first,arrival(o,x-q.x,z-q.z,top));
  }
  // Не гоняем мяч от бровки до бровки на свободном поле.
  if(!crowd || first<d/H.powerMax+D.ready || (s*dx<D.advance && far>=crowd))return null;
  const last=t.lastDiagonal;
  if(last && last.z*b.z>0 && t.match.opening-last.at<D.returnTime &&
     crowd-last.pressure<D.swing)return null;
  const height=H.height.chest*(mate.tall||1);
  const angle=Math.max(H.angle,CONFIG.cross.high.angle-(H.range-d)*.55);
  const arc=deliveryArc(b,d,angle,height,H.powerMax);
  if(!arc || first<arc.flight+D.ready || arrival(mate,x-p.x,z-p.z,top)>arc.flight)return null;
  const {safe,cut}=airRoute(b,dir,arc,t.opponents);
  if(safe<D.route || (!cut && d<A.passMax && crowd<2))return null;
  const skill=from.ability.traits.switch ? D.skill : 1;
  const room=unit(first-arc.flight),route=safe*(.65+.35*room);
  const quality=from.ability.longPass;
  const score=D.value*route*skill*quality*(1+D.tilt*Math.min(3,crowd-far-1));
  // Разброс силы. Учитываем неудобное положение ноги под мячом,
  // усталость и время на замах. Сам удар произойдёт только после выбора.
  const weak=from.look?.profile?.foot!=='B' && from.dominantFoot &&
    from.kickFoot(t.match.ball)!==from.dominantFoot;
  const E=D.error,pressure=unit(1-nearest/A.passPressure);
  const error=E.base+E.turn*(1-open)+E.rush*pressure+E.tired*(1-(from.fitness?.reserve??1))+
    (weak ? E.foot : 0);
  const weightError=Math.min(E.cap,error*Math.max(.45,1-3*(quality-1)));
  return {mate,target:{x,z},dir,kind:'switch',height,power:arc.power,lift:arc.lift,
    flight:arc.flight,gain:s*dx,route,score,weightError,pressure:far};
}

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
  const s=t.side, p=mate.group.position, plan=t.idea?.kind==='behind' ? CONFIG.ai.idea.loose : null;
  if(t.match.state!=='play' || mate.isKeeper || s*b.x<C.start+(plan?.start ?? 0) || p.x*s>legal ||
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
  const least=C.route*(plan?.route ?? 1);
  if(!cut || safe<least) return null;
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

// Длинная на форварда из своей половины. Он борется за мяч головой или
// грудью, польза — в подборе, поэтому считаем и тех, кто рядом с падением.
export function longBall(t,from,mate,b,legal) {
  const A=CONFIG.ai,D=A.passModel.diagonal,H=CONFIG.cross.longPass,W=A.idea.long;
  const p=mate.group.position,s=t.side,end=CONFIG.field.length/2;
  if(t.match.state!=='play' || !mate.outlet || mate.fall || mate.slideRecover ||
     mate.aerialStrike || mate.duel || s*b.x>W.from || s*p.x>legal ||
     s*(p.x-b.x)<W.min || end-s*p.x<W.goal)return null;
  const lead=Math.min(D.lead,D.step/Math.max(.1,Math.hypot(mate.vel.x,mate.vel.z)));
  const x=p.x+mate.vel.x*lead,z=p.z+mate.vel.z*lead;
  const dx=x-b.x,dz=z-b.z,d=Math.hypot(dx,dz);
  if(d>H.range || Math.abs(z)>W.wing)return null;
  const dir={x:dx/d,z:dz/d};
  const open=dir.x*from.facing.x+dir.z*from.facing.z;
  if(open<D.face)return null;
  const height=W.height*(mate.tall||1);
  const angle=Math.max(H.angle,CONFIG.cross.high.angle-(H.range-d)*.55);
  const arc=deliveryArc(b,d,angle,height,H.powerMax);
  if(!arc)return null;
  const {safe}=airRoute(b,dir,arc,t.opponents);
  if(safe<W.route)return null;
  let ours=0,theirs=0,nearest=Infinity,close=Infinity;
  for(const o of t.opponents) {
    if(o.isKeeper || o.downT>0)continue;
    const q=o.group.position,to=Math.hypot(q.x-x,q.z-z);
    close=Math.min(close,to);
    nearest=Math.min(nearest,Math.hypot(q.x-b.x,q.z-b.z));
    if(to<W.around)theirs++;
  }
  for(const o of t.fieldPlayers) {
    if(o===from || o===mate)continue;
    const q=o.group.position;
    if(Math.hypot(q.x-x,q.z-z)<W.around+4)ours++;
  }
  // Сильный верхом форвард выигрывает первый мяч, остальное решает подбор.
  const a=mate.ability?.duel,skill=a ? (a.read+a.leap+a.nod)/3 : 1;
  const win=Math.max(.2,Math.min(.8,.45+(skill-1)*.9+Math.min(1.5,close)*.12));
  const second=Math.min(1,ours/Math.max(1,theirs));
  const quality=from.ability?.longPass ?? 1;
  const weak=from.look?.profile?.foot!=='B' && from.dominantFoot &&
    from.kickFoot(t.match.ball)!==from.dominantFoot;
  const E=D.error,pressure=unit(1-nearest/A.passPressure);
  const weightError=Math.min(E.cap,(E.base+E.turn*(1-open)+E.rush*pressure+(weak ? E.foot : 0))*
    Math.max(.45,1-3*(quality-1)));
  return {mate,target:{x,z},dir,kind:'long',height,power:arc.power,lift:arc.lift,
    flight:arc.flight,gain:s*dx,route:safe,weightError,
    score:W.value*safe*quality*(win+(1-win)*.55*second)};
}
