// Решения команды. Одна система координат вдоль атаки для обоих ворот.
import { CONFIG } from '../config.js';
import { legalDepth } from '../line.js';
import { passPower, passTime } from './steering.js';

const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Партнёр успевает встретить пас лицом к воротам между центральными
// защитниками. Сравниваем только прошедшие общую проверку перехвата.
export function throughWindow(t,b,x,z,flight,route,gap) {
  const C=CONFIG.ai.attack.offBall.box;
  const inside=CONFIG.field.length/2-t.side*x;
  if(inside>C.edge || Math.abs(z)>C.half || flight>C.maxTime ||
    gap<C.room || route<C.release || (t.side*(x-b.x)<3 && Math.abs(b.z)-Math.abs(z)<5)) return 1;
  const depth=clamp((C.edge+2-inside)*.18,0,1);
  const lane=clamp((route-C.release)*3.8,0,1);
  const room=clamp((gap-C.room)*.58,0,1);
  return 1+C.bonus*depth*lane*room*(1-.55*Math.abs(z)/C.half);
}

// Обычная опека линии замедляет форварда заранее. Когда есть адресный
// рывок и партнёр приготовился отдать пас, даём сохранить импульс.
// Пасующий может передумать. Одно открывание даёт ровно одну попытку.
export function timedRun(p,ball,move) {
  const t=p.team,m=t.match,s=t.side,b=t.line-s*p.group.position.x;
  const cfg=CONFIG.ai.attack.runs, r=cfg.break;
  const target=t.runner===p ? t.runnerTarget : t.thirdMan===p ? t.thirdManTarget :
    t.overlapper===p ? t.overlapTarget : null;
  if(!target || t.line<r.from || b< -r.over || b>r.headroom || move.x*s<=0) return null;
  const f=m.toucher,old=p.ai.break;
  if(old?.target===target) {
    if(f!==old.owner || m.opening>old.until) return null;
  } else {
    if(b<r.minGap || !f || f.team!==t || f.isKeeper || f===p ||
       s*target.x-t.line<r.gain || s*move.x<r.angle) return null;
    const dx=p.group.position.x-ball.x,dz=p.group.position.z-ball.z;
    const range=Math.hypot(dx,dz);
    if(s*dx<r.depth || range>r.far) return null;
    if(m.controlled===f) {
      const key=m.input.through;
      if(!key.held || key.charge01<cfg.armFrom ||
         (key.aim && key.aim.x*dx+key.aim.z*dz<r.look*range)) return null;
    } else {
      if(!f.ai?.onBall || f.kickCooldown>r.prepare || f.ai.decideCd>r.prepare ||
        f.facing.x*dx+f.facing.z*dz<r.look*range) return null;
    }
    // При хорошем чтении игры форвард ждёт, пока нога ближе к мячу.
    const sense=(p.ability?.move || 0)/CONFIG.player.skills.opening;
    if((f.ai?.decideCd || 0)>r.prepare*(1-.19*sense) && m.controlled!==f)return null;
    // Ищем просвет сбоку от защитника. Выбор фиксируется до конца
    // рывка, иначе два соседних опекуна заставляли бы вилять на бегу.
    const z=move.z*(1-r.lane)+leadChannel(t,p).z*r.lane;
    const dir={x:s*Math.sqrt(1-z*z),z};
    const x=p.group.position.x+dir.x*r.lead, y=p.group.position.z+z*r.lead;
    const speed=CONFIG.player.speed*CONFIG.player.sprintFactor*CONFIG.ai.speedFactor;
    const reach=arrival(p,dir.x*r.lead,z*r.lead,speed);
    for(const q of t.opponents) {
      if(q.downT>0 || q.tackleT>0) continue;
      if(arrival(q,x-q.group.position.x,y-q.group.position.z,speed)<reach-r.margin)return null;
    }
    p.ai.break={target,owner:f,until:m.opening+r.time,dir};
  }
  return p.ai.break.dir;
}

// Указание правым стиком относится к картинке на телевизоре.
// При смене ворот или переходе на верхнюю камеру оси не переворачиваем.
// Среди игроков на одном луче лучше тот, до которого меньше шагов.
export function directedSwitch(players,from,dir,camera=null) {
  const sw=CONFIG.ai.switch, at=from.group.position;
  const base=camera ? at.clone().project(camera) : null;
  const length=Math.hypot(dir.x,dir.z);
  if(length===0) return null;
  let best=null, value=-Infinity;
  for(const p of players) {
    if(p===from || p.isKeeper || p.downT>0 || p.tackleT>0 || p.slideRecover || p.ai?.feint)continue;
    const pos=p.group.position;
    let dx=pos.x-at.x,dz=pos.z-at.z, penalty=0;
    const metres=Math.hypot(dx,dz);
    if(camera) {
      const point=pos.clone().project(camera);
      if(point.z>1 || point.z< -1)continue;
      dx=(point.x-base.x)*camera.aspect;
      dz=base.y-point.y;
      if(Math.abs(point.x)>1 || Math.abs(point.y)>1) penalty=sw.outside;
    }
    const span=Math.hypot(dx,dz);
    if(span<1e-5) continue;
    const alignment=(dir.x*dx+dir.z*dz)/(span*length);
    const score=alignment-metres*sw.distance-penalty;
    if(alignment>=sw.cone && score>value) { best=p;value=score; }
  }
  return best;
}

// Стоимость в метрах бега. Футболист, мимо которого уже проходит мяч,
// уступает тому, кто перерезает траекторию впереди.
export function chaseCost(p, ball) {
  // Ошибка чтения финта влияет только на компьютерного защитника.
  // Человек сам выбирает сторону и сохраняет контроль над борьбой.
  if (p.downT > 0 || p.tackleT > 0 || p.slideRecover || (p.ai?.feint && p.team?.match?.controlled !== p))
    return Infinity;
  const pos = p.group.position,
    bp = ball.mesh.position,
    T = CONFIG.ai.shape;
  const dx = bp.x - pos.x,
    dz = bp.z - pos.z;
  const v = ball.vel;
  const d = Math.hypot(dx, dz);
  const t = clamp(d / (CONFIG.player.speed + Math.hypot(v.x, v.z) * 0.45), 0, T.switchLead);
  const lead = t * (1 - 0.32 * t);
  const run = Math.hypot(dx + v.x * lead - p.vel.x * t * 0.32, dz + v.z * lead - p.vel.z * t * 0.32);
  return run * 0.83 / (p.fitness?.pace(1) ?? 1) + d * 0.17 + Math.max(0, p.kickCooldown || 0) * CONFIG.player.speed;
}

// Цена в метрах за то, что форвард уходит от чужих защитников к мячу. Пока
// атака строится, накоротке открывается полузащита. За центром цена тает.
export function dropCost(p, depth) {
  const D = CONFIG.ai.drop;
  if (!(D.cost > 0) || !p.outlet) return 0;
  return D.cost * clamp((D.to - depth) / D.fade, 0, 1) * (p.ability?.traits.drop ? D.free : 1);
}

// Выход из обороны — две линии паса, одна из них назад.
// Оценка выполняется за всю команду на такте тренера. Новый адресат
// не вытесняет прежнего, пока у прежнего открыта линия передачи.
export function supportAngles(team, carrier, ball, target = null) {
  const plan = new Map(),
    C = CONFIG.ai.shape,
    F = CONFIG.field;
  const s = team.side,
    pos0 = carrier.group.position,
    opp = team.opponents;
  const k = target ? Math.min(1, C.earlyRun / Math.max(0.01, distance(target, pos0))) : 0;
  const b = target ? { x: pos0.x + (target.x - pos0.x) * k, z: pos0.z + (target.z - pos0.z) * k } : pos0;
  const ceiling = legalDepth(opp, s, ball.mesh.position.x) - C.holdLine;
  const candidates = [];
  for (const p of team.fieldPlayers) {
    if (
      p === carrier ||
      p === team.match.controlled ||
      p === team.receiver ||
      p === team.runner || p === team.shortRunner ||
      p === team.thirdMan ||
      p === team.overlapper ||
      p === team.decoy ||
      p === team.director?.p ||
      team.boxRuns.has(p) ||
      p.downT > 0 ||
      p.tackleT > 0
    )
      continue;
    const pos = p.group.position;
    if (distance(pos, b) > C.supportFar * 1.85) continue;
    const back = p.centreBack ?? (p.homeIdx === 2 || p.homeIdx === 3);
    const existing = team.angles?.get(p);
    const stay = dropCost(p, b.x * s);
    // Точки в полупространстве, на фланге, за мячом. Не вытаскиваем
    // обоих центральных защитников из страховки ради короткого паса.
    for (const sign of [-1, 1]) {
      for (const angle of [-0.85, -0.48, 0.12, 0.65, 0.9]) {
        if (back && (angle > 0 || b.x * s > 8)) continue;
        if ((p.outlet ?? p.homeIdx >= 9) && angle < 0 && b.x * s < 14 && !p.ability?.traits.drop) continue;
        if (p.ability?.traits.screen && angle>.12 && b.x*s>0) continue;
        if (p.ability?.traits.drop && p.ability.traits.burst && b.x*s>10 && angle<0) continue;
        const radius = angle > 0 ? C.supportFar : C.supportNear;
        const u = angle * radius,
          v = sign * Math.sqrt(radius * radius - u * u);
        const x = b.x + s * u,
          z = b.z + v;
        if (x * s > ceiling || Math.abs(x) > F.length / 2 - 2 || Math.abs(z) > F.width / 2 - 1.8)
          continue;
        const run = Math.hypot(pos.x - x, pos.z - z);
        if (run > C.supportFar) continue;
        let space = 10,
          lane = 8;
        for (const o of opp) {
          const q = o.group.position;
          space = Math.min(space, Math.hypot(q.x - x, q.z - z));
          const a = ((q.x - b.x) * s * u + (q.z - b.z) * v) / (radius * radius);
          if (a > 0.12 && a < 0.98)
            lane = Math.min(lane, Math.hypot(q.x - b.x - a * s * u, q.z - b.z - a * v));
        }
        const score =
          Math.min(C.crowd, space) * 0.59 +
          Math.min(lane, 4) * 0.91 -
          (run + stay) * 0.54 + (p.ability?.move ?? 0)*.56 +
          (existing ? Math.max(0, 1.8 - distance(existing, { x, z }) * 0.27) : 0);
        candidates.push({ p, x, z, score, u: u / radius, v: v / radius });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  // Уже вызванный игрок занимает один из двух углов треугольника.
  // Ещё один партнёр остаётся по другую сторону от линии мяча.
  if(team.shortRunner && team.shortTarget && team.shortRunner!==carrier) {
    const x=(team.shortTarget.x-b.x)*s,z=team.shortTarget.z-b.z,d=Math.hypot(x,z);
    const other=candidates.find(c=>(x<=0 ? c.u>0 : c.u<0) && c.u*x+c.v*z<d*C.minAngle);
    if(other)plan.set(other.p,{x:other.x,z:other.z});
    return plan;
  }
  const pivot = candidates.find((c) => c.u < 0);
  if (pivot) plan.set(pivot.p, { x: pivot.x, z: pivot.z });
  const outlet = candidates.find(
    (c) => c.u > 0 && (!pivot || (c.p !== pivot.p && c.u * pivot.u + c.v * pivot.v < C.minAngle))
  );
  if (outlet) plan.set(outlet.p, { x: outlet.x, z: outlet.z });
  return plan;
}

// Положение блока относительно мяча. Два центральных сохраняют глубину,
// дальний крайний сужается и страхует, два центральных полузащитника
// играют на разной высоте. Ширина и предпочтения позиций — из пака.
export function attackBase(team, p, b, base) {
  const C = CONFIG.ai.shape,
    s = team.side,
    i = p.duty??p.homeIdx,
    depth = b.x * s;
  const wing = i === 5 || i === 8,
    full = i === 1 || i === 4,
    back = i === 2 || i === 3;
  const near = b.z * base.z >= 0;
  const rest = clamp(depth * 0.78 - 22, -43, 8);
  let x = rest,
    z = (base.z * CONFIG.field.width) / 2;
  if (back) {
    x += near ? 1.6 : -1.6;
    z = z * 1.34 + b.z * 0.25;
  } else if (full) {
    const go = near && !(team.overlapper && team.overlapper !== p);
    x = go ? depth * 0.72 - 5 + p.mods.depth * 0.55 : rest + 5;
    z = go ? Math.sign(z) * 26 * team.style.widthK : z * C.width + b.z * 0.19;
  } else if (wing) {
    x = depth * 0.72 + (near ? 10 : 14) + p.mods.depth * 0.45;
    z = (z + Math.sign(z) * p.mods.width * 0.65) * team.style.widthK + b.z * 0.15;
  } else if (i < 9) {
    x = depth * 0.77 + (near ? -6 : 3) + p.mods.depth * 0.48;
    z = z * 1.18 + b.z * 0.33;
  } else {
    x = Math.max(depth + (near ? 10 : 17), depth * 0.66 + 14) + p.mods.depth * 0.55;
    z = z * (near ? 1.65 : 1.2) + b.z * 0.32;
  }
  return { x: s * x, z };
}

// Сколько партнёр действительно пробежит до прихода низового мяча.
// Завершаем торможение при развороте и только затем набираем скорость.
// Проекция нужна для рывка из поперечного движения в свободную зону.
export function leadForRun(player, ux, uz, flight) {
  const P = CONFIG.player,
    A = CONFIG.ai,
    C = A.passModel;
  const top = P.speed * P.sprintFactor * A.speedFactor * (player.fitness?.pace(1) ?? 1);
  const v = player.vel;
  const start = clamp(v.x * ux + v.z * uz, -top, top);
  const across = Math.abs(v.x * uz - v.z * ux);
  const brake = Math.max(0, -start) / P.ground.brake;
  const t = Math.max(0, flight - C.runDelay - brake - across / (2 * P.ground.brake));
  const v0 = Math.max(0, start);
  const a = (P.ground.accel - P.ground.cost * 0.5) * (player.fitness?.acceleration ?? 1);
  const ramp = Math.min(t, (top - v0) / a);
  const run = v0 * ramp + 0.5 * a * ramp * ramp + top * (t - ramp) + Math.min(0, start) * brake * 0.5;
  return clamp(run, 0, C.spaceAhead);
}

// Поперечный шаг в стороне от опекуна оставляет место для приёма
// перед собой. На бровке сохраняем коридор внутри поля.
export function leadChannel(team, mate) {
  const C = CONFIG.ai.passModel,
    p = mate.group.position,
    s = team.side;
  let nearest = C.guardRange,
    direction = -Math.sign(p.z) * 0.22;
  for (const o of team.opponents) {
    if (o.downT > 0 || o.isKeeper || o.tackleT > 0) continue;
    const q = o.group.position;
    const ahead = (q.x + o.vel.x * C.guardLook - p.x) * s;
    if (ahead < -0.8) continue;
    const dz = q.z + o.vel.z * C.guardLook - p.z;
    const dist = Math.hypot(ahead - C.guardAhead, dz);
    if (dist >= nearest) continue;
    nearest = dist;
    direction = (-Math.sign(dz) || Math.sign(p.z) || 1) * C.channelWidth;
  }
  if (Math.abs(p.z) > CONFIG.field.width / 2 - C.channelEdge)
    direction = -Math.sign(p.z) * C.channelWidth;
  const k = 1 / Math.hypot(1, direction);
  return { x: s * k, z: direction * k };
}

// Время до точки приёма с учётом текущей скорости вдоль будущего рывка.
export function arrival(player, dx, dz, top) {
  top *= player.fitness?.pace(1) ?? 1;
  const d = Math.hypot(dx, dz);
  const along = (player.vel.x * dx + player.vel.z * dz) / Math.max(0.05, d);
  const a = (CONFIG.player.ground.accel - CONFIG.player.ground.cost * 0.5) * (player.fitness?.acceleration ?? 1);
  const gain = top - clamp(along, -top, top);
  return d / top + (gain * gain) / (2 * a * top);
}

// Свобода адресата в точке и чистота линии к ней. Одна мерка у пасующего
// и у партнёра, который ищет место под передачу.
const _spot = { free: 0, traffic: 0 };
export function reception(opponents, b, target, flight, out) {
  const dx = target.x - b.x, dz = target.z - b.z, len = Math.hypot(dx, dz);
  let free = 12, traffic = 1;
  for (const o of opponents) {
    if (o.downT > 0 || o.tackleT > 0) continue;
    const q = o.group.position;
    const t = Math.min(CONFIG.ai.shape.pressureLead, flight);
    const ox = q.x + o.vel.x * t,
      oz = q.z + o.vel.z * t;
    free = Math.min(free, Math.hypot(ox - target.x, oz - target.z));
    const a = ((ox - b.x) * dx + (oz - b.z) * dz) / (len * len);
    if (a < 0.05 || a > 0.97) continue;
    const margin = Math.hypot(ox - b.x - a * dx, oz - b.z - a * dz) - 0.5 - a * flight * 2.25;
    traffic = Math.min(traffic, clamp(0.54 + margin * 0.31, 0.09, 1));
  }
  out.free = free;
  out.traffic = traffic;
  return out;
}

// Передача стоит того, когда она действительно выводит партнёра из-под
// давления. Важны время до накрытия, линия полёта и возможность продолжить.
export function routeValue(team, from, mate, target, flight, kind, underPressure) {
  const b = team.match.ball.mesh.position,
    m = mate.group.position;
  const dx = target.x - b.x,
    dz = target.z - b.z,
    len = Math.hypot(dx, dz);
  const progress = dx * team.side;
  const lead = distance(target, m);
  const C = CONFIG.ai.shape;
  if (lead > flight * CONFIG.player.speed * CONFIG.player.sprintFactor * (mate.fitness?.pace(1) ?? 1) + 0.55) return 0;
  const moving = mate.vel.x * (target.x - m.x) + mate.vel.z * (target.z - m.z);
  const { free, traffic } = reception(team.opponents, b, target, flight, _spot);
  let first = Infinity;
  const top = CONFIG.player.speed * CONFIG.player.sprintFactor * CONFIG.ai.speedFactor;
  if (kind !== 'feet') for (const o of team.opponents) {
    if (o.downT > 0 || o.tackleT > 0) continue;
    const q = o.group.position;
    first = Math.min(first, arrival(o, target.x - q.x, target.z - q.z, top));
  }

  const behind = progress < -3;
  const escape = underPressure && behind;
  const direct = team.phase === 'COUNTER' || team.phase === 'DIRECT';
  const quick = kind === 'feet' && len < 18;
  const same = team.lastPasser === mate && team.passAge < 2 && mate !== team.runner;
  const forwardRun = kind !== 'feet' && moving > 2 && progress > 4;
  let value = traffic * clamp(free / 4, 0.25, 1) * clamp(1.45 - flight * 0.4, 0.45, 1.17);
  if (kind !== 'feet') {
    // Кто успеет первым, пока мяч катится на ход? Опекун в пяти метрах
    // может оказаться ближе к будущей точке встречи, чем адресат.
    const theirLead =
      first - Math.max(arrival(mate, target.x - m.x, target.z - m.z, top), flight - C.raceGrace);
    value *= clamp(0.82 + theirLead * C.raceWeight, 0.24, 1.15);
  }
  if (quick) value *= 1.21;
  if (escape) value *= 1.17;
  if (progress > 3) value *= 1 + Math.min(0.42, progress * 0.045);
  if (behind && !underPressure) value *= 0.61;
  if (same && !underPressure) value *= 0.26;
  if (kind !== 'feet' && !forwardRun) value *= 0.54;
  if (forwardRun && direct) value *= 1.28;
  return value;
}

// Проверяем коридор в момент, когда мяч дойдёт до соперника. Игрок,
// который бежит поперёк курса, может закрыть свободную сейчас линию.
function opening(bp, dx, dz, dist, speed, opponents) {
  const nx = dx / dist,
    nz = dz / dist;
  let clearance = 3;
  for (const o of opponents) {
    if (o.downT > 0 || o.tackleT > 0) continue;
    const p = o.group.position;
    const along = (p.x - bp.x) * nx + (p.z - bp.z) * nz;
    if (along < 0.36 || along > dist + 2) continue;
    const t = Math.min(CONFIG.ai.shape.pressureLead, passTime(along, speed));
    const x = p.x - bp.x + o.vel.x * t,
      z = p.z - bp.z + o.vel.z * t;
    const at = clamp(x * nx + z * nz, 0, dist);
    clearance = Math.min(clearance, Math.hypot(x - nx * at, z - nz * at));
  }
  return clamp((clearance - 0.62) / 2.38, 0, 1);
}

// Адресат S. Сначала ищем прямой пас в ноги. Если путь перекрыт, можно
// отдать под дальнюю ногу или ближнему по диагонали в том же секторе.
export function feetPass(team, player, ball, aim, power, charge) {
  const A = CONFIG.ai.humanPass,
    H = A.assist,
    P = CONFIG.player;
  const bp = ball.mesh.position,
    f = aim || player.facing;
  const idealRange = A.shortRange + Math.max(0, charge - 0.15) * A.longRange;
  const core = H.coneBase - H.level * H.coneWiden - A.shortWiden;
  const cone = aim ? Math.max(0.18, core - H.level * A.relief) : -0.62;
  const opponents = team.opponents;
  const limit = legalDepth(opponents, team.side, bp.x) + CONFIG.match.lineTolerance;
  let best = null;
  for (const mate of team.players) {
    if (mate === player || mate.downT > 0 || mate.tackleT > 0 || mate.slideRecover) continue;
    const q = mate.group.position;
    if (q.x * team.side > limit && team.match.state === 'play') continue;
    const d = distance(q, bp);
    if (d < A.minDist * 0.72 || d > Math.min(A.maxDist, idealRange + 15)) continue;
    const nx = (q.x - bp.x) / d,
      nz = (q.z - bp.z) / d;
    const cos = nx * f.x + nz * f.z;
    if (cos < cone || (mate.isKeeper && (!aim || cos < 0.92))) continue;
    const lead = Math.min(0.57, d / passPower(d, H.idealArrive)) * A.lead;
    const shift = mate.isKeeper ? 0 : Math.min(A.stepAside, d * 0.13);
    for (const step of [0, shift, -shift]) {
      const x = q.x + mate.vel.x * lead - nz * step,
        z = q.z + mate.vel.z * lead + nx * step;
      if (Math.abs(x) > CONFIG.field.length / 2 - 0.6 || Math.abs(z) > CONFIG.field.width / 2 - 0.6)
        continue;
      const dx = x - bp.x,
        dz = z - bp.z,
        dist = Math.hypot(dx, dz);
      if (dist < 1.25) continue;
      const alignment = (dx * f.x + dz * f.z) / dist;
      if (aim && alignment < cone - 0.08) continue;
      const ideal = passPower(dist, H.idealArrive + Math.min(1, charge) * A.zip);
      const out = clamp(
        power + (ideal - power) * Math.min(1, 0.42 + H.level * H.powerPull),
        Math.min(10, ideal),
        P.pass.powerMax * 1.23
      );
      const flight = passTime(dist, out);
      if (!Number.isFinite(flight)) continue;
      const safety = team.passComplete(bp.x, bp.z, x, z, out, opponents);
      const lane = opening(bp, dx, dz, dist, out, opponents);
      const score =
        (aim ? 16 * alignment - 4 * Math.max(0, core - cos) : 3 * cos) +
        H.laneWeight * (safety * 0.66 + lane * 0.34) -
        Math.abs(d - idealRange) * 0.36 +
        team.side * dx * 0.065 -
        Math.abs(step) * 0.86;
      if (!best || score > best.score)
        best = {
          mate,
          score,
          target: { x, z },
          flight,
          power: out,
          dir: { x: dx / dist, z: dz / dist },
          kind: 'feet',
          lift: P.pass.lift,
        };
      if (!shift || (!step && safety > 0.92 && lane > 0.75)) break;
    }
  }
  return best;
}
