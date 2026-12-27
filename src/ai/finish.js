// Перед ударом проверяем оба угла. Для оценки доступны только текущие
// позиции и движение соперника. После удара траектория не корректируется.
import { matchRandom } from '../match-random.js';
import { CONFIG } from '../config.js';

export function shootingLanes(origin, goal, opponents) {
  const C = CONFIG.ai.finish;
  const dx = goal - origin.x;
  const view = { left: Infinity, right: Infinity, keeper: 0, pressed: false, blocked: false };
  const speed = Math.min(
    CONFIG.ai.shotPowerMax,
    CONFIG.ai.shotPowerBase + Math.hypot(dx, origin.z) * CONFIG.ai.shotPowerPerM
  );
  for (const o of opponents) {
    if (o.downT > 0 || o.tackleT > 0) continue;
    const p = o.group.position;
    if (o.isKeeper) {
      view.keeper = p.z + o.vel.z * C.keeperStep;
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
