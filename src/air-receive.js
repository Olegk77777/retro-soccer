// Прогноз отвечает за подстройку шага. Решение о касании принимает
// отдельная проверка текущего мяча после перемещения игрока.
import { CONFIG } from './config.js';
import { flightPath } from './ai/steering.js';

const P=CONFIG.player, T=P.trap;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const smooth=x=>{const v=clamp(x,0,1);return v*v*(3-2*v)};
const partAt=(y,h)=>y<=T.parts.foot.maxY*h?'foot':y<=T.parts.thigh.maxY*h?'thigh':
  y<=T.parts.chest.maxY*h?'chest':'head';

// Границы считаются от плоскости груди и поднятой ноги, с запасом
// в один шаг полёта. Внутрь этой области мяч не переставляем.
export function airPoint(p,b) {
  const h=p.tall||1, part=partAt(b.y,h), section=T.parts[part];
  const pos=p.group.position, fx=Math.sin(p.rot), fz=Math.cos(p.rot);
  const dx=b.x-pos.x, dz=b.z-pos.z;
  const along=dx*fx+dz*fz, across=dx*fz-dz*fx;
  const reach=section.ahead*h, foot=part==='foot'||part==='thigh';
  const width=section.span*h;
  const gap=along-reach, lateral=Math.max(0,Math.abs(across)-(foot ? .20 : .06)*h);
  const reachable=b.y<=T.bodyTopY*h && b.y>=T.bodyLowY &&
    along>=(foot?-.022:-.13) && Math.abs(across)<=width &&
    Math.hypot(Math.max(0,gap),lateral)<=T.edge &&
    Math.hypot(dx,dz)<=Math.hypot(width,reach+T.edge);
  return {part,reachable,x:b.x,y:b.y,z:b.z,along,across,
    horiz:Math.hypot(gap,across),dist:Math.hypot(gap,lateral)};
}

export function approaching(p,ball,c) {
  if(!c.reachable || ball.vel.y>1 || ball.mesh.position.y<T.minAir ||
     ball.vel.length()<T.minSpeed) return false;
  const pos=p.group.position;
  // Уже прошедший мимо мяч не тянем обратно за спиной.
  const receding=(c.x-pos.x)*(ball.vel.x-p.vel.x)+(c.z-pos.z)*(ball.vel.z-p.vel.z);
  return receding<1.05 || c.along>.24 && p.team?.receiveSpace && receding<4;
}

// Сначала строим дугу с трением и вращением. Перебираем только нисходящий
// отрезок. Важнее успеть к мячу, чем попасть в любимую высоту приёма.
export function airRead(p,ball,assigned) {
  const b=ball.mesh.position, v=ball.vel, pos=p.group.position;
  if(p.kickCooldown>0 || p.feint || p.aerialStrike || p.tackleT>0 || p.downT>0 ||
     p.slideRecover || p.diveT>0 || p.jumpT>0 || p.isKeeper || p.team?.match?.lastTouch===p ||
     (b.y<T.minAir && v.y<2.6)) return null;
  const dx=b.x-pos.x,dz=b.z-pos.z;
  const horizontal=Math.hypot(v.x,v.z);
  if(!assigned && (v.y>1 || Math.hypot(dx,dz)>1.3+horizontal*T.prepare))return null;
  const h=p.tall||1, speed=P.speed*P.sprintFactor*(p.fitness?.pace(1) || 1);
  const rolling=assigned && p.team?.receiveSpace && horizontal>1 && v.x*p.team.side>0;
  const ux=horizontal>1?v.x/horizontal:0, uz=horizontal>1?v.z/horizontal:0;
  const preferred=assigned && p.team?.receiveTarget?.height;
  const targetY=preferred || (rolling?T.runHeight:T.catchHeight)*h;
  let best=null,cost=Infinity,prevY=b.y;
  function see(x,y,z,t) {
    const down=y<=prevY+.002;
    prevY=y;
    if(!down || y>T.bodyTopY*h)return false;
    if(y<T.minAir)return true;
    const part=partAt(y,h), foot=part==='foot'||part==='thigh';
    const vx=x-pos.x,vz=z-pos.z, gap=Math.hypot(vx,vz);
    // На забросе принимаем вполоборота по ходу. На встречной подаче
    // раскрываем грудь к подающему, пока ноги ещё гасят скорость.
    let fx=-ux,fz=-uz;
    if(horizontal<=1) {fx=Math.sin(p.rot);fz=Math.cos(p.rot);}
    else if(rolling) {
      const side=uz*(pos.x-b.x)-ux*(pos.z-b.z);
      const k=Math.sign(Math.abs(side)>.08 ? side : p.look?.profile?.foot==='L'?1:-1);
      fx=.46*ux-.888*k*uz; fz=.46*uz+.888*k*ux;
    }
    // На диагональном забросе мяч догоняет бегущего со спины.
    // Ставим корпус ближе к линии полёта, чтобы мяч успел пройти
    // от плеча к ближнему бедру. Доступность по-прежнему даёт airPoint.
    const reach=(rolling ? T.runOffset : T.parts[part].ahead)*h;
    const side=foot && !rolling ? clamp((vx*fz-vz*fx)*.77,-.21,.21) : 0;
    const tx=x-reach*fx-side*fz, tz=z-reach*fz+side*fx;
    const ahead=Math.min(t,.082);
    const ax=tx-pos.x-p.vel.x*ahead, az=tz-pos.z-p.vel.z*ahead;
    const need=Math.hypot(ax,az);
    // Неадресованный мяч оцениваем по реальному ходу. Игрок не бросает
    // свой маршрут и не выставляет ногу под чужую подачу в полутора метрах.
    const margin=assigned ? need-speed*Math.max(0,t-ahead*.51) :
      Math.hypot(tx-pos.x-p.vel.x*t,tz-pos.z-p.vel.z*t);
    const price=assigned ? Math.max(0,margin-.064)*3.2+.10*need+Math.abs(y-targetY)*.37 :
      margin+.09*gap;
    if(price<cost) {
      cost=price;
      // При встречной подаче до точки добегаем с запасом для опоры.
      // На забросе под рывок сохраняем скорость до самого касания.
      const runTime=t-ahead-(rolling ? 0 : T.plant);
      const k=1/Math.max(need,.001,Math.max(.082,runTime)*speed);
      best={x,y,z,part,t,tx,tz,face:Math.atan2(fx,fz),
        move:{x:ax*k,z:az*k},speed,margin,rolling};
    }
    return false;
  }
  if(v.y<=0)see(b.x,b.y,b.z,0);
  flightPath(ball,see,assigned?T.horizon:T.prepare,1/60);
  if(!best || (!assigned && best.margin>.41))return null;
  if(!rolling && assigned && best.t<T.prepare && (best.part==='chest'||best.part==='head')) {
    // К дальней штанге нападающий иногда успевает только боком.
    // Поворачиваем плечи к мячу с учётом торможения, сохраняя радиус
    // контакта и цель бега. Чем ближе подача, тем точнее подстройка.
    const speed=Math.hypot(p.vel.x,p.vel.z);
    const coast=Math.min(best.t,speed/(2*P.ground.brake*P.ground.burst));
    const dx=best.x-pos.x-p.vel.x*coast,dz=best.z-pos.z-p.vel.z*coast;
    const fx=Math.sin(best.face),fz=Math.cos(best.face);
    const across=dx*fz-dz*fx,front=dx*fx+dz*fz;
    const side=clamp(Math.atan2(across,Math.max(front,.29)),-.86,.86);
    best.face+=side*smooth((T.prepare-best.t)/.16);
  }
  return best;
}

// Скидка с лёта. Из нисходящей части дуги выбираем один такт, в котором
// колено или лоб успеют к мячу. Курс следующего паса на постановку ног
// не влияет. Проверка по кости остаётся в updateAerialStrike.
export function firstTimePoint(p,ball,horizon) {
  const A=P.aerial,S=A.sync,dt=1/60,pos=p.group.position,h=p.tall||1;
  const v=ball.vel,len=Math.hypot(v.x,v.z);
  const mx=len>.5?-v.x/len:Math.sin(p.rot), mz=len>.5?-v.z/len:Math.cos(p.rot);
  const speed=P.speed*P.sprintFactor*p.fitness.pace(1);
  const side=p.volleyClip(S.kneeHitY)==='knee_l'?1:-1;
  let best=null,score=Infinity,last=ball.mesh.position.y;
  flightPath(ball,(x,y,z,t)=>{
    const falling=y<last;
    last=y;
    if(!falling || t<S.leadMin || y>A.maxY)return false;
    if(y<S.kneeFrom)return true;
    const head=y>=A.headerY;
    const height=(head?S.headHitY:S.kneeHitY)*h;
    const ahead=(head?S.headAhead:S.bootAhead)*h;
    const lateral=head?0:side*.16*h;
    const tx=x-mx*ahead-mz*lateral,tz=z-mz*ahead+mx*lateral;
    const coast=Math.min(t-dt,1/P.approach.accel-dt);
    const need=Math.hypot(tx-pos.x-p.vel.x*coast,tz-pos.z-p.vel.z*coast);
    const margin=need-speed*(t-dt-coast);
    const cost=Math.max(0,margin)*4+need*.14+Math.abs(y-height);
    if(margin<S.contactRadius && cost<score) {
      best={x,y,z,t,tx,tz,mx,mz};
      score=cost;
    }
    return false;
  },horizon,dt);
  return best;
}

// Мягкость контакта не меняет границы тела. Считаем её один раз
// по скорости сближения, прижиму соперника и тому, пришлось ли тянуться.
export function cushion(p,ball,c,press,technical) {
  const skill=p.ability?.receive?.[c.part] ?? 0;
  const v=ball.vel, E=T.err;
  const speed=Math.hypot(v.x-p.vel.x,v.z-p.vel.z,v.y*.62);
  const stretch=clamp(c.dist/T.edge,0,1);
  const load=clamp((speed-6)/15,0,1);
  const strain=.48*load+.32*press+.2*stretch;
  const spill=(1-skill*T.rebound)*(.8+.58*strain);
  const settle=(1-skill*T.recovery)*(.94+.23*strain);
  const error=(E.base+E.relAdd*Math.min(1,speed/E.relRef)+E.pressAdd*press+E.stretchAdd*stretch)*
    (1-E.skillK*skill);
  const give=clamp(.79+.23*skill+.27*load+(technical ? .16 : 0),.58,1.36);
  return {spill,settle,error,give};
}

// Время до касания берём с траектории. Время уступающего движения
// отсчитываем от реального удара, даже при поздней смене игрока.
export function shapeReceive(p,spot,hit=false,aim=null,give=1) {
  if(!spot)return;
  const skill=p.ability?.receive?.[spot.part] ?? 0;
  const prepare=T.prepare+T.anticipation*skill;
  if(!hit && (spot.t>prepare || spot.margin>.48))return;
  const old=p.airPose;
  if(!hit && old?.hit)return;
  const pos=p.group.position, sx=Math.sin(p.rot),sz=Math.cos(p.rot);
  const cross=(spot.x-pos.x)*sz-(spot.z-pos.z)*sx;
  // Выбираем рабочую ногу по будущему развороту, пока мяч ещё
  // в полёте. С началом подъёма менять сторону уже поздно.
  const lateral=spot.face==null ? cross :
    (spot.x-spot.tx)*Math.cos(spot.face)-(spot.z-spot.tz)*Math.sin(spot.face);
  const side=old?.side || (Math.abs(lateral)>.065 ? Math.sign(lateral) : p.dominantFoot==='L'?1:-1);
  const pose=p.airPose=old || {weight:0,side};
  pose.hit=hit;pose.ready=true;pose.age=0;
  pose.prepare=prepare;pose.give=give;
  pose.part=spot.part;pose.x=spot.x;pose.y=spot.y;pose.z=spot.z;
  pose.lead=spot.t||0;
  pose.exit=aim ? aim.x*sz-aim.z*sx : 0;
  if(hit) {
    pose.weight=Math.max(.52,pose.weight);
    if(p.steps) {
      p.steps.receivedAt=p.team?.match.replay?.elapsed;
      p.steps.first?.reset();
      p.steps.dribble?.reset();
    }
  }
}

export function advanceReceive(p,dt) {
  const a=p.airPose;
  if(!a)return;
  if(p.downT>0 || p.diveT>0 || p.tackleT>0 || p.feint || p.aerialStrike ||
     p.steps?.volley || p.steps?.kick) {p.airPose=null;return;}
  if(!a.ready)a.age+=dt;
  const w=a.hit ? 1-smooth((a.age-.048)/T.follow) :
    a.ready ? smooth((a.prepare-a.lead)/(a.prepare-.042)) : 0;
  a.weight+=clamp(w-a.weight,-dt*11,dt*12);
  a.ready=false;
  if(a.weight<=0 && a.age>0)p.airPose=null;
}
