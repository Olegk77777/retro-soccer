// Перед ударом проверяем оба угла. Для оценки доступны только текущие
// позиции и движение соперника. После удара траектория не корректируется.
import { matchRandom } from '../match-random.js';
import { CONFIG } from '../config.js';

// Ещё на подлёте низкой передачи раскрываем корпус вполоборота.
// При мяче строго за спиной сторону определяет фланг.
export function openChest(pos,b,goal) {
  const C=CONFIG.ai.finish;
  const yaw=Math.atan2(goal-pos.x,-pos.z);
  const rel=Math.atan2(b.x-pos.x,b.z-pos.z)-yaw;
  const angle=Math.atan2(Math.sin(rel),Math.cos(rel));
  const side=Math.abs(angle)>Math.PI-.03 ? Math.sign((goal-pos.x)*pos.z)||1 : Math.sign(angle);
  return yaw+side*Math.min(C.receiveAngle,Math.abs(angle)*.65);
}

export function readyToFinish(face,b,goal) {
  const x=goal-b.x;
  return x*face.x-b.z*face.z>=Math.hypot(x,b.z)*Math.cos(CONFIG.ai.finish.ready);
}

export function shootingLanes(origin, goal, opponents) {
  const C = CONFIG.ai.finish;
  const dx = goal - origin.x;
  const view = { left: Infinity, right: Infinity, keeper: 0, keeperOut: 0, pressed: false, blocked: false };
  const speed = Math.min(
    CONFIG.ai.shotPowerMax,
    CONFIG.ai.shotPowerBase + Math.hypot(dx, origin.z) * CONFIG.ai.shotPowerPerM
  );
  for (const o of opponents) {
    if (o.downT > 0 || o.tackleT > 0) continue;
    const p = o.group.position;
    if (o.isKeeper) {
      view.keeper = p.z + o.vel.z * C.keeperStep;
      view.keeperOut = (goal - p.x) * Math.sign(dx);
      continue;
    }
    const rx = p.x - origin.x;
    const t = Math.min(C.observe, Math.abs(rx) / speed);
    const x = rx + o.vel.x * t,
      z = p.z - origin.z + o.vel.z * t;
    if (x * dx <= 0 || Math.abs(x) > Math.abs(dx)) continue;
    const dist = Math.hypot(x, z);
    if (dist < CONFIG.ai.shotBlockMin) view.pressed = true;
    for (const side of [-1, 1]) {
      const dz = side * C.aimZ - origin.z;
      const gap = Math.abs(x * dz - z * dx) / Math.max(0.01, Math.hypot(dx, dz));
      if (side < 0) view.left = Math.min(view.left, gap);
      else view.right = Math.min(view.right, gap);
    }
  }
  view.blocked = Math.max(view.left, view.right) < CONFIG.ai.shotBlockWidth;
  return view;
}

// Форвард прошёл последнего полевого. Без помех можно подойти ещё
// на пару шагов. Под давлением сзади пауза отдаст мяч защитнику,
// а вышедшего вратаря проще перебросить издали.
export function breakawayShot(distance,view,opponent) {
  const C=CONFIG.ai.carry.clear;
  const ramp=x=>Math.max(0,Math.min(1,x));
  const chase=ramp((C.chase-opponent)/C.chaseSpan);
  const close=ramp((view.keeperOut-C.out)/C.outSpan);
  const room=C.patient+(C.early-C.patient)*Math.max(chase,close);
  const t=ramp(1-(distance-C.clearTo)/room);
  return C.shootK+(1-C.shootK)*t*t*(3-2*t);
}

export function aimSide(view, random = matchRandom.next) {
  const A = CONFIG.ai,
    C = A.finish;
  if (Math.min(view.left, view.right) < A.shotBlockWidth && Math.abs(view.left - view.right) > C.gap)
    return view.left > view.right ? -1 : 1;
  if (Math.abs(view.keeper) < C.center) return random() < 0.5 ? -1 : 1;
  return Math.sign(view.keeper) * (random() < A.shotNearSide ? 1 : -1);
}

// Короткая передача в центр под удар. Перекрытый пас, заброс и мяч
// партнёру с таким же острым углом не стоят потери хорошего момента.
export function squareChance(pass, b, goal) {
  const C = CONFIG.ai.finish;
  if (!pass || pass.route < C.route || pass.flight > C.wait) return false;
  const t = pass.target;
  const dist = Math.hypot(goal - t.x, t.z);
  if (dist > C.box || Math.abs(t.z) > C.channel) return false;
  return Math.hypot(goal - b.x, b.z) - dist > C.gain || Math.abs(b.z) - Math.abs(t.z) > C.cutback;
}

export function atByline(b,goal) {
  const C=CONFIG.ai.attack.cross.pullback;
  return Math.abs(b.z)>=C.wide && Math.abs(goal-b.x)<=C.deep;
}

// У лицевой защитник обычно бежит к своим воротам. Возврат за его
// спину ценен, только если второму игроку действительно есть куда бить.
export function cutbackChance(t,b,target,flight,route,safety) {
  const A=CONFIG.ai,C=A.attack.cross.pullback;
  if(!atByline(b,t.attackGoalX) ||
      (b.x-target.x)*t.side<C.back || Math.abs(target.z)>A.finish.channel ||
      Math.hypot(t.attackGoalX-target.x,target.z)>A.finish.box ||
      flight>C.wait || route<C.route || safety<C.safe)return false;
  const view=shootingLanes(target,t.attackGoalX,t.opponents);
  return !view.blocked && !view.pressed;
}

// У фланга передний нападающий тянет защитника к ближней штанге,
// следующий отстаёт под прострел. В центре сохраняем обычный порядок.
export function boxTargets(b,goal,count,line=Math.abs(goal)) {
  const A=CONFIG.ai.attack,C=A.cross.pullback,B=A.offBall.box;
  const s=Math.sign(goal),wing=Math.sign(b.z)||1;
  const trailer={x:goal-s*B.trailer.x,z:B.trailer.z};
  const centre={x:goal-s*B.golden.x,z:B.golden.z};
  const near={x:goal-s*B.nearPost.x,z:wing*B.nearPost.z,post:true};
  const far={x:goal-s*B.farPost.x,z:wing*B.farPost.z};
  if(Math.abs(b.z)<=A.cross.flankZExit || Math.abs(goal-b.x)>A.cross.finalThird)
    return [trailer,centre,near,far].slice(0,count);

  // При высокой линии все четверо упирались в одну поперечную
  // полосу. До подачи растягиваем защиту по ширине. С продвижением
  // мяча нападающие сходятся к штангам, второй темп остаётся сзади.
  const limit=Math.max(line,b.x*s)-CONFIG.ai.shape.holdLine;
  const front=Math.min(s*near.x,limit);
  const width=C.spread*Math.min(1,(s*near.x-front)/C.support);
  const behind=Math.min(Math.abs(goal)-C.support,front-C.stagger);
  const next=Math.min(s*trailer.x,behind-C.stagger);
  return [
    {x:s*front,z:near.z+wing*width,post:true},
    {x:s*behind,z:-wing*C.shade,late:true},
    {x:s*Math.min(s*far.x,limit),z:far.z-wing*width},
    {x:s*next,z:wing*C.outlet}
  ].slice(0,count);
}

// Время для ранней подачи наступает раньше у навесчика, когда его
// партнёр уже вышел к воротам. В других случаях можно пройти к лицевой.
export function keepWing(p,pressure,lane,pass) {
  const t=p.team,b=p.group.position,C=CONFIG.ai.attack.cross.pullback;
  const depth=Math.abs(t.attackGoalX-b.x);
  if(pressure<C.close || lane.free<C.clear || lane.dx*t.side<C.angle ||
    Math.abs(b.z)<C.wide || depth>C.start || depth<C.stop ||
    pass?.cutback || pass?.combination || !t.boxRuns.size)return false;
  if(pass && squareChance(pass,b,t.attackGoalX))return false;
  for(const mate of t.boxRuns.keys()) {
    const q=mate.group.position,a=mate.ability.traits;
    if(mate===p || mate.fall || mate.downT>0 || mate.tackleT>0 || t.side*q.x>t.line ||
       Math.abs(q.z)>C.wide || Math.abs(t.attackGoalX-q.x)>C.deep)continue;
    if((a.target || a.post || a.poach) && (p.ability.traits.cross ||
       (!p.ability.traits.burst && depth<C.early)))return false;
  }
  return true;
}
