// Дирижёр атаки. Лучший разыгрывающий ищет окно за спиной опорника
// соперника и ждёт там пас, а не стоит на своём месте в схеме.
import { CONFIG } from '../config.js';
import { reception } from './shape.js';
import { passTime, passPower } from './steering.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const BONUS = { AM: 12, CM: 12, DM: 6, ST: 0 };

// Пробы вдоль атаки и поперёк поля, в метрах: вокруг опорника соперника,
// у мяча, если между линиями места нет, и рядом с собой.
const BEHIND = [[5, 0], [4, -7], [4, 7], [9, -4], [9, 4], [1, -11], [1, 11]];
const BESIDE = [[-3, -10], [-3, 10], [5, -10], [5, 10]];
const NEAR = [[0, 0], [5, 0], [-5, 0], [0, -5], [0, 5]];

export const newDirector = () => ({ p: null, x: 0, z: 0, until: 0, next: 0 });

// Кому доверяют игру: видение, пас и мяч в ногах. Пока он на поле, выбор
// один и тот же, поэтому рисунок команды узнаётся.
export function playmaker(team) {
  let best = null, value = -1;
  for (const p of team.fieldPlayers) {
    const skills = p.look?.skills, bonus = BONUS[p.look?.profile?.position];
    if (!skills || bonus === undefined || p.inDefence) continue;
    const v = skills.vision + skills.shortPass + skills.control + skills.dribble + bonus +
      (p.ability.traits.creator ? 40 : 0);
    if (v > value) {
      value = v;
      best = p;
    }
  }
  return best;
}

// Опорник, за спину которого надо встать: между мячом и воротами, рядом
// с прямой дорогой, не из последней линии.
function shield(team, b) {
  let best = null, cost = Infinity;
  for (const o of team.opponents) {
    if (o.isKeeper || o.inDefence || o.downT > 0) continue;
    const q = o.group.position, ahead = team.side * (q.x - b.x);
    if (ahead < 1 || ahead > 26) continue;
    const c = ahead + Math.abs(q.z - b.z * .7) * .6;
    if (c < cost) {
      cost = c;
      best = q;
    }
  }
  return best;
}

// Место оценивает та же мерка, по которой партнёр потом выберет передачу:
// свобода, чистая линия, продвижение. Далеко бежать к нему незачем.
const _to = { x: 0, z: 0 }, _look = { free: 0, traffic: 0 };
function worth(team, p, b, x, z, D) {
  const s = team.side, d = Math.hypot(x - b.x, z - b.z), gain = s * (x - b.x);
  if (d < D.near || d > D.far || Math.abs(z) > CONFIG.field.width / 2 - 5 ||
      s * x > team.line - 1.5) return -Infinity;
  const flight = passTime(d, passPower(d, CONFIG.ai.passArriveNormal));
  if (!Number.isFinite(flight)) return -Infinity;
  _to.x = x;
  _to.z = z;
  const { free, traffic } = reception(team.opponents, b, _to, flight, _look);
  let v = traffic * clamp(free / D.free, .2, 1) * clamp(1.45 - flight * .4, .45, 1.17);
  v *= gain > 0 ? 1 + Math.min(gain, 12) * D.forward : 1 + Math.max(gain, -12) * D.back;
  v *= 1.2 - Math.max(0, d - D.short) * D.long;
  let mates = 6;
  for (const o of team.fieldPlayers) {
    if (o === p) continue;
    const q = o.group.position;
    mates = Math.min(mates, Math.hypot(q.x - x, q.z - z));
  }
  const at = p.group.position, run = Math.hypot(at.x - x, at.z - z);
  return v + mates * D.mates - run * D.run - Math.max(0, Math.abs(z) - D.wide) * D.edge;
}

export function direct(team, ball) {
  const D = CONFIG.ai.director, r = team.director, m = team.match;
  const now = m.replay.elapsed, b = ball.mesh.position, u = team.side * b.x;
  const p = D.hold > 0 && team.attacking && m.state === 'play' && team.phase !== 'COUNTER' &&
    u < D.until ? playmaker(team) : null;
  // У мяча, на рывке или под управлением человека он играет сам.
  if (!p || p === m.controlled || p === m.toucher || p === team.receiver || p === team.runner ||
      p === team.thirdMan || p === team.overlapper || team.boxRuns.has(p) || p.downT > 0) {
    r.p = null;
    return;
  }
  const kept = r.p === p ? worth(team, p, b, r.x, r.z, D) : -Infinity;
  if (r.p === p && now < r.until && kept > D.bad) return;
  if (r.p === p && now < r.next && kept > -Infinity) return;
  r.next = now + D.every;
  const o = shield(team, b), s = team.side;
  let best = kept + D.keep, x = r.x, z = r.z;
  const probe = (px, pz, cost) => {
    const v = worth(team, p, b, px, pz, D) - cost;
    if (v > best) {
      best = v;
      x = px;
      z = pz;
    }
  };
  if (o) for (const [dx, dz] of BEHIND) probe(o.x + s * dx, o.z + dz, 0);
  for (const [dx, dz] of BESIDE) probe(b.x + s * dx, b.z + dz, D.drop);
  const at = p.group.position;
  for (const [dx, dz] of NEAR) probe(at.x + s * dx, at.z + dz, 0);
  if (best === -Infinity) {
    r.p = null;
    return;
  }
  if (r.p !== p || Math.hypot(x - r.x, z - r.z) > 1) r.until = now + D.hold;
  r.p = p;
  r.x = x;
  r.z = z;
}
