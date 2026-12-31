// Мяч под прессингом. Соперник рядом и дорога закрыта — владелец уводит мяч
// в свободную сторону. Свободы нет нигде — ненадолго закрывает его корпусом.
import { CONFIG } from '../config.js';

const SIDES = Array.from({ length: 12 }, (_, i) => {
  const a = i * Math.PI / 6;
  return { x: Math.cos(a), z: Math.sin(a) };
});

// Сколько метров останется до ближайшего соперника, если уйти в эту сторону.
// Смотрим первый шаг и конец рывка, бегущих навстречу продлеваем по скорости.
// Возвращает худший из двух моментов, конец рывка лежит отдельно: из двух
// одинаковых первых шагов лучше тот, за которым свободнее.
let ahead = 0;
function room(p, side, K) {
  const pos = p.group.position;
  let first = K.full, last = K.full;
  for (const o of p.team.opponents) {
    if (o.isKeeper || o.downT > 0 || o.tackleT > 0) continue;
    const q = o.group.position, x = q.x - pos.x, z = q.z - pos.z;
    if (x * x + z * z > K.look * K.look) continue;
    const [a, b] = K.times;
    first = Math.min(first, Math.hypot(
      x + o.vel.x * a - side.x * K.speed * a, z + o.vel.z * a - side.z * K.speed * a));
    last = Math.min(last, Math.hypot(
      x + o.vel.x * b - side.x * K.speed * b, z + o.vel.z * b - side.z * K.speed * b));
  }
  ahead = last;
  return Math.min(first, last);
}

// Сколько метров останется через миг, если соперник продолжит бег. Тот, кто
// стоит в строю в четырёх метрах, не мешает, а бегущий с шести уже опасен.
function squeeze(p, K) {
  const pos = p.group.position;
  let least = Infinity;
  for (const o of p.team.opponents) {
    if (o.isKeeper || o.downT > 0 || o.tackleT > 0) continue;
    const q = o.group.position, x = pos.x - q.x, z = pos.z - q.z, d = Math.hypot(x, z);
    if (d > K.near) continue;
    const closing = ((o.vel.x - p.vel.x) * x + (o.vel.z - p.vel.z) * z) / Math.max(d, .1);
    least = Math.min(least, d - Math.max(0, closing) * K.lead);
  }
  return least;
}

// От соперников отворачиваемся тем сильнее, чем они ближе: мяч остаётся
// за корпусом сразу от двоих.
function backTo(p, K, out) {
  const pos = p.group.position;
  out.x = out.z = 0;
  for (const o of p.team.opponents) {
    if (o.isKeeper || o.downT > 0) continue;
    const q = o.group.position, x = pos.x - q.x, z = pos.z - q.z, d = Math.hypot(x, z);
    if (d < .01 || d > K.near) continue;
    const w = 1 / (d * d * d);
    out.x += x * w;
    out.z += z * w;
  }
  const n = Math.hypot(out.x, out.z);
  if (n < 1e-6) return false;
  out.x /= n;
  out.z /= n;
  return true;
}

// Закрывают мяч боком, а не спиной: плечо встречает плечо, и отбор честный.
// Сторону берём ближнюю к тому, как игрок уже стоит.
export function sideOn(p, lane) {
  const away = Math.atan2(lane.dx, lane.dz), d = p.rot - away;
  return away + Math.sign(Math.sin(d) || 1) * CONFIG.ai.keep.side;
}

// Курс владельца. lane приходит с дорогой к воротам и меняется на месте.
// Возвращает 'away', 'shield' или null, если давления нет.
export function keepBall(p, lane, oppD) {
  const K = CONFIG.ai.keep, team = p.team;
  // Преследователь сзади не повод разворачиваться: пока впереди свободно, бежим.
  // Вплотную к сопернику курс отклоняется назад, и такая свобода не в счёт.
  // На фланге в чужой трети тоже идём вперёд: кто закрывает там мяч от
  // бегущего на него человека, перестаёт угрожать воротам.
  if (!(K.near > 0) || oppD > K.near || (lane.free > K.open && lane.dx * team.side > 0) ||
      lane.toGoal < K.goal || lane.wide || lane.openRoad || team.phase === 'COUNTER' ||
      (!(p.ai.keep?.mode && p.ai.keep.t > 0) && squeeze(p, K) > K.close)) {
    if (p.ai.keep) p.ai.keep.mode = null;
    return null;
  }
  const s = p.ai.keep ??= { mode: null, t: 0, x: 0, z: 0 };
  const F = CONFIG.field, pos = p.group.position;
  if (s.mode === 'away' && s.t > 0 && room(p, s, K) > K.tight) {
    lane.dx = s.x;
    lane.dz = s.z;
    return 'away';
  }
  if (s.mode !== 'shield' || s.t <= 0) {
    const was = s.mode ? s : p.ai.dribDir;
    let best = -1e9, free = 0, side = null;
    // Соперник уже у плеча: убегать поздно, мяч закрываем телом.
    if (oppD > K.grip) for (const c of SIDES) {
      const x = pos.x + c.x * K.step, z = pos.z + c.z * K.step;
      if (Math.abs(z) > F.width / 2 - K.line || Math.abs(x) > F.length / 2 - K.line) continue;
      const r = room(p, c, K);
      const v = r + ahead * K.later + (c.x * lane.dx + c.z * lane.dz) * K.forward +
        (was ? (c.x * was.x + c.z * was.z) * K.steady : 0);
      if (v > best) {
        best = v;
        free = r;
        side = c;
      }
    }
    if (side && free >= K.tight) {
      s.mode = 'away';
      s.t = K.hold;
      s.x = lane.dx = side.x;
      s.z = lane.dz = side.z;
      return 'away';
    }
    if (s.mode !== 'shield') {
      s.mode = 'shield';
      s.t = K.shield;
    }
  }
  if (backTo(p, K, s)) {
    lane.dx = s.x;
    lane.dz = s.z;
  }
  return 'shield';
}
