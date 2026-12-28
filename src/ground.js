// Одинаковые ограничения шага и длины касания для обеих команд и человека.
import { CONFIG } from './config.js';

// В повороте сначала гасим старый импульс. Лимит на ДЛИНУ изменения
// скорости (диагональ не быстрее). Небольшие доводки остаются отзывчивыми.
export function drive(p, vx, vz, dt, urgent) {
  const C = CONFIG.player.ground;
  const v = p.vel,
    dx = vx - v.x,
    dz = vz - v.z;
  const s = Math.hypot(v.x, v.z);
  const braking = v.x * dx + v.z * dz < 0;
  const accel = braking ? C.brake : C.accel - Math.min(1, s / C.top) * C.cost;
  const k = Math.min(
    1 - Math.exp(-(urgent ? CONFIG.player.approach.accel : CONFIG.player.accel) * dt),
    (accel * dt * (urgent ? C.burst : 1)) / Math.max(0.001, Math.hypot(dx, dz))
  );
  v.x += dx * k;
  v.z += dz * k;
}

// Помощь правому большому пальцу. На ходу целимся чуть впереди мяча,
// перед контактом тормозим. Левый стик разрешает закрыть линию передачи
// и в любой момент начать отход к своим воротам.
export function pressMove(pos, ball, stick) {
  const c = CONFIG.touch.press;
  const b = ball.mesh.position;
  let x = b.x - pos.x, z = b.z - pos.z;
  const t = Math.min(c.lead, Math.hypot(x,z) * c.lookAhead);
  x += ball.vel.x * t;
  z += ball.vel.z * t;
  const d = Math.hypot(x,z);
  if (x * stick.x + z * stick.z < c.retreat * d) return stick;
  const k = Math.min(1, Math.max(0, (d - c.standOff) / c.brake)) / (d || 1);
  x = x * k + stick.x * c.steer;
  z = z * k + stick.z * c.steer;
  const scale = Math.max(1, Math.hypot(x,z));
  return {x: x / scale, z: z / scale};
}

export function reachFor(p, ball, roll = 1) {
  const C = CONFIG.player.ground;
  const rel = Math.hypot(ball.vel.x * roll - p.vel.x, ball.vel.z * roll - p.vel.z);
  return CONFIG.player.controlRadius - C.fastLoss * Math.min(1, Math.max(0, (rel - C.fast) / C.span));
}

// Время до следующего толчка общее для физики и подведения стопы.
// После разворота пауза короче, но ноге всё равно нужно вернуться.
export function touchIn(p, ball, dx, dz) {
  if (!p.keptTouch || p.touchCd <= 0) return 0;
  const C = CONFIG.player.ground;
  const rx = ball.mesh.position.x - p.group.position.x,
    rz = ball.mesh.position.z - p.group.position.z;
  const gap = Math.hypot(rx, rz),
    speed = Math.hypot(p.vel.x, p.vel.z);
  const next = Math.max(0, p.touchCd - (p.touchPeriod || C.step) + C.recoverTouch);
  const rel = Math.hypot(ball.vel.x - p.vel.x, ball.vel.z - p.vel.z);
  if (rel > C.fast || gap < C.inside || (speed < 1 && rel > 1.5)) return next;
  if (rx * dx + rz * dz < 0.56 * gap || (speed < 3 && gap > 0.87))
    return Math.max(next, p.touchCd - C.turnStep);
  return p.touchCd;
}

// Мяч свободно катится до следующего контакта. В расчёт входит затухание
// скорости на траве. При развороте и остановке мяч остаётся у опорной ноги.
export function playTouch(p, ball, dx, dz, close) {
  const P = CONFIG.player,
    C = P.ground;
  const bp = ball.mesh.position,
    pos = p.group.position,
    v = p.vel;
  const rx = bp.x - pos.x,
    rz = bp.z - pos.z;
  const speed = Math.hypot(v.x, v.z),
    gap = Math.hypot(rx, rz);
  const first = !p.keptTouch;
  const rel = Math.hypot(ball.vel.x - v.x, ball.vel.z - v.z);
  if (
    p.kickCooldown > 0 ||
    bp.y > CONFIG.ball.radius * 2.2 ||
    gap > P.stickyRadius ||
    touchIn(p, ball, dx, dz) > 0
  )
    return false;
  if (speed < 0.4 && !first && gap < 0.86 && gap > 0.22 && rel < 2.6) {
    ball.vel.x = ball.vel.z = 0;
    return false;
  }
  if (p.team?.match?.contact?.(p) === false) return false;
  const len = Math.hypot(dx, dz);
  if (len < 0.01) {
    dx = Math.sin(p.rot);
    dz = Math.cos(p.rot);
  } else {
    dx /= len;
    dz /= len;
  }
  const fwd = (v.x * dx + v.z * dz) / Math.max(0.1, speed);
  const ahead = rx * dx + rz * dz;
  const turn = (ahead < 0 && fwd < 0.7) || (speed > 1 && fwd < 0.45);
  // Встречая передачу, подставляем внутреннюю сторону стопы, затем
  // выходим на рабочий шаг. Мяч за спиной нельзя протянуть сквозь себя.
  const cushioning = first && rel > C.fast;
  const period = close ? C.closeStep : turn ? C.turnStep : C.step;
  const lead = close
    ? P.feint.close.ahead
    : C.stop + (P.dribbleAhead - C.stop) * Math.min(1, speed / P.speed);
  const side = ahead < -0.12 ? Math.sign(rx * dz - rz * dx || 1) * C.hook : 0;
  const sideStep = side || (p.touchFoot === 1 ? -1 : 1) * C.offset;
  const carrySpeed = speed * (cushioning ? 0.48 : turn ? 0.33 : 1);
  const starting = speed < 3 && speed > 0.45 && !turn && !cushioning;
  const next = (turn && side ? 0 : lead) + (carrySpeed + (starting ? 0.82 : 0)) * period;
  const travel = -Math.expm1(-C.drag * period) / C.drag;
  let vx = (dx * next + dz * sideStep - rx) / travel;
  let vz = (dz * next - dx * sideStep - rz) / travel;
  const limit = Math.min(1, (carrySpeed + C.nudge) / Math.max(0.01, Math.hypot(vx, vz)));
  vx *= limit;
  vz *= limit;
  if (cushioning) {
    const spill = Math.min(0.38, Math.max(0, rel - C.cleanSpeed) * (close ? 0.006 : 0.014));
    vx += ball.vel.x * spill;
    vz += ball.vel.z * spill;
    // Полевой игрок гасит низовой пас ногой и подседом. Отклонение
    // всей фигуры вокруг пяток здесь сдвигало и бутсы, и голову за такт.
    if (!p.steps?.balance) p.trapCushion = Math.max(p.trapCushion || 0, C.trapTime);
  }
  ball.onTouch?.(Math.hypot(vx-ball.vel.x,vz-ball.vel.z),cushioning);
  ball.vel.x = vx;
  ball.vel.z = vz;
  ball.spin = 0;
  ball.afterTouch = 0;
  p.touchFoot = sideStep > 0 ? 1 : -1;
  p.steps?.touch(p, ball, p.touchFoot, cushioning);
  p.touchCd = p.touchPeriod = period;
  p.keptTouch = true;
  return true;
}

// Подработка под удар спиной к воротам. Переводим мяч на внешнюю
// сторону стопы и даём ему свободно прокатиться до следующего касания.
// За это время мяч могут выбить, а самого нападающего оттеснить.
export function setForTurn(p, ball, gx, gz) {
  const C = CONFIG.player.ground,
    S = CONFIG.shot;
  const pos = p.group.position,
    b = ball.mesh.position;
  const x = b.x - pos.x,
    z = b.z - pos.z;
  const side = x * gz - z * gx;
  const back = x * gx + z * gz;
  const fast = Math.hypot(ball.vel.x - p.vel.x, ball.vel.z - p.vel.z) > C.fast;
  // После приёма ещё идёт таймер ведения. Запускаем подработку сразу,
  // повторный толчок исключает уже набранная скорость к цели.
  const rolling = ball.vel.x * gx + ball.vel.z * gz;
  if (!fast && (back >= -C.inside || rolling > C.inside / S.turnSettle)) return;
  if (p.team.match.contact(p) === false) return;
  const foot = Math.sign(side) || 1;
  const span = -Math.expm1(-C.drag * S.turnSettle) / C.drag;
  const dx = gz * foot * C.hook - x,
    dz = -gx * foot * C.hook - z;
  const k = Math.min(
    1 / span,
    (C.nudge + Math.hypot(p.vel.x, p.vel.z)) / Math.max(0.01, Math.hypot(dx, dz))
  );
  ball.onTouch?.(Math.hypot(dx*k-ball.vel.x,dz*k-ball.vel.z),true);
  ball.vel.x = dx * k;
  ball.vel.z = dz * k;
  ball.spin = 0;
  ball.afterTouch = 0;
  p.steps?.touch(p, ball, foot, true);
  p.touchCd = p.touchPeriod = S.turnSettle;
  p.keptTouch = true;
}

// Парные контакты решаются после шага обеих команд. Двигаем обоих,
// гасим только встречную скорость, касательная остаётся для обхода.
export function separateBodies(players) {
  const gap = CONFIG.ai.shape.contest;
  for (let i = 0; i < players.length; i++) {
    const a = players[i],
      u = a.group.position;
    if (a.downT > 0 || a.tackleT > 0 || a.diveT > 0 || a.isKeeper || a.aerialStrike) continue;
    for (let j = 0; j < i; j++) {
      const b = players[j],
        v = b.group.position;
      if (
        Math.abs(u.x - v.x) >= gap ||
        Math.abs(u.z - v.z) >= gap ||
        b.downT > 0 ||
        b.tackleT > 0 ||
        b.diveT > 0 ||
        b.isKeeper ||
        b.aerialStrike
      )
        continue;
      const d = Math.hypot(u.x - v.x, u.z - v.z);
      if (d >= gap) continue;
      const x = d ? (u.x - v.x) / d : 1,
        z = d ? (u.z - v.z) / d : 0;
      const k = a.keptTouch ? 0.42 : b.keptTouch ? 0.58 : 0.5;
      const push = Math.min(0.1, (gap - d) * 0.68);
      u.x += x * push * k;
      u.z += z * push * k;
      v.x -= x * push * (1 - k);
      v.z -= z * push * (1 - k);
      const normal = Math.min(0, (a.vel.x - b.vel.x) * x + (a.vel.z - b.vel.z) * z);
      a.vel.x -= x * normal * k;
      a.vel.z -= z * normal * k;
      b.vel.x += x * normal * (1 - k);
      b.vel.z += z * normal * (1 - k);
    }
  }
}

// Сечение игрока на высоте мяча. Проверяем весь отрезок до следующего
// шага, иначе сильный удар может за один кадр миновать голень.
export function shotBlock(players, striker, ball, dt) {
  const b = ball.mesh.position,
    v = ball.vel,
    C = CONFIG.player.block;
  if (!striker || b.y > C.height + 1 || Math.hypot(v.x, v.z) < C.speed) return null;
  let first = null;
  for (const p of players) {
    if (p.isKeeper || p === striker || p.tackleT > 0 || p.downT > 0 || p.aerialStrike) continue;
    const pos = p.group.position;
    const x = b.x - pos.x,
      z = b.z - pos.z;
    const dx = v.x - p.vel.x,
      dz = v.z - p.vel.z;
    const r = x * dx + z * dz,
      vv = dx * dx + dz * dz;
    if (r >= 0 || vv < 0.01) continue;
    const y = b.y + v.y * Math.min(dt, -r / vv) - (pos.y || 0);
    if (y < -0.05 || y > C.height) continue;
    const radius = CONFIG.ball.radius + (y > C.neck ? C.head : y < C.waist ? C.leg : C.body);
    const disc = r * r - vv * (x * x + z * z - radius * radius);
    if (disc < 0) continue;
    const t = Math.max(0, (-r - Math.sqrt(disc)) / vv);
    if (t > dt || (first && t >= first.time)) continue;
    const len = Math.hypot(x + dx * t, z + dz * t) || 1;
    first = { p, kind: 'player', time: t, nx: (x + dx * t) / len, nz: (z + dz * t) / len, y };
  }
  return first;
}

// После подставленной ноги летит отскок. Сам факт блока не означает
// контролируемый приём или новую линию офсайда.
export function rebound(ball, hit) {
  const C = CONFIG.player.block,
    v = ball.vel,
    u = hit.p.vel;
  const impulse = (1 + C.restitution) * ((v.x - u.x) * hit.nx + (v.z - u.z) * hit.nz);
  v.x = (v.x - hit.nx * impulse) * C.damping;
  v.z = (v.z - hit.nz * impulse) * C.damping;
  v.y = v.y * 0.24 + (hit.y < C.waist ? 1 : -0.5) * Math.min(3, Math.abs(impulse) * 0.1);
  ball.spin *= 0.25;
  ball.afterTouch = 0;
  ball.seq = (ball.seq || 0) + 1;
  ball.strikeAge = 0;
  hit.p.kickCooldown = Math.max(hit.p.kickCooldown, C.recover);
}
