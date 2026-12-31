// Замысел атаки. В начале владения команда решает, чем пройдёт: через центр,
// флангом под откат, диагональю, за спину или длинной на форварда. Замысел
// смещает оценку передач и места партнёров. Выбор паса остаётся за моделью.
import { CONFIG } from '../config.js';
import { matchRandom } from '../match-random.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const KINDS = ['centre', 'wing', 'diagonal', 'behind', 'long'];
const weight = new Float32Array(KINDS.length);

export const newIdea = () => ({
  kind: null, last: null, until: 0, left: 0,
  // Двое на подбор после длинной: перед падением и за ним
  near: null, far: null, x: 0, z: 0, land: 0,
});

const has = (team, trait) => team.fieldPlayers.some((p) => p.ability?.traits[trait]);

// Характер сборной × слабость соперника. Линия высоко — за спину, блок узкий —
// в ширину, у мяча толпа — на другой край.
export function weigh(team, ball, out = weight) {
  const S = team.style, W = CONFIG.ai.idea, s = team.side, b = ball.mesh.position;
  const flank = S.tactics?.flank ?? 0;
  let left = 99, right = -99, crowd = 0, line = -99;
  for (const o of team.opponents) {
    if (o.isKeeper) continue;
    const q = o.group.position;
    left = Math.min(left, q.z);
    right = Math.max(right, q.z);
    line = Math.max(line, s * q.x);
    if (Math.hypot(q.x - b.x, q.z - b.z) < W.crowd) crowd++;
  }
  const high = clamp((CONFIG.field.length / 2 - line - W.line) / 10, -1, 1);
  const narrow = clamp((W.width - (right - left)) / 10, -1, 1);
  const busy = clamp((crowd - 2) / 3, 0, 1);
  const edge = clamp((Math.abs(b.z) - 6) / 10, 0, 1);
  out[0] = (1 - 1.1 * flank + .5 * (S.patience - 1) + (has(team, 'creator') ? .2 : 0)) *
    (1 - .3 * narrow) * (1 - .3 * busy);
  out[1] = (.75 + 1.3 * flank + .6 * (S.crossBias - 1)) * (1 + .25 * narrow) * (.8 + .5 * edge);
  out[2] = (.45 + 1.2 * (S.widthK - 1) + .8 * Math.max(0, flank) + (has(team, 'switch') ? .25 : 0)) *
    (1 + .35 * narrow) * (.4 + edge) * (1 + .5 * busy);
  out[3] = (.75 + 2 * (S.spaceK - 1) + .4 * (S.counterK - 1.15)) * (1 + .55 * high) *
    clamp((s * b.x - W.deep) / 10, 0, 1);
  // Длинная имеет смысл только из своей половины.
  out[4] = (.2 + 1.3 * (S.directness - 1) + (has(team, 'target') ? .25 : 0)) *
    (1 + .3 * high) * (1 + .6 * busy) * clamp((W.long.from - s * b.x) / 8, 0, 1);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(.04, out[i]) * (KINDS[i] === team.idea.last ? W.repeat : 1);
  }
  return out;
}

// Мяч ушёл оттуда, где замысел имел смысл: длинную бьют из своей половины,
// заброс не бросают от своей штрафной.
const fits = (kind, u, W) =>
  kind === 'long' ? u < W.long.from + 4 : kind !== 'behind' || u > W.deep - 4;

function choose(r, kind, now, W) {
  r.kind = kind;
  r.until = now + W.life;
  r.left = W.limit[kind];
}

function close(r) {
  if (r.kind) r.last = r.kind;
  r.kind = null;
}

// Раз в владение. Через life секунд атака выдохлась — пробуем другое.
export function planAttack(team, ball) {
  const W = CONFIG.ai.idea, r = team.idea, m = team.match, now = m.replay.elapsed;
  if (r.near && now > r.land + W.second.stay) r.near = r.far = null;
  if (!(W.life > 0) || !team.attacking || m.state !== 'play') {
    close(r);
    r.near = r.far = null;
    return;
  }
  // На контратаке думать некогда: её ведёт фаза.
  if (team.phase === 'COUNTER' || m.toucher?.team !== team) return;
  // Прижали у своих ворот, короткого паса нет — выбора тоже нет.
  if (team.phase === 'DIRECT') {
    if (r.kind !== 'long') {
      close(r);
      choose(r, 'long', now, W);
    }
    return;
  }
  if (r.kind && now < r.until && fits(r.kind, team.side * ball.mesh.position.x, W)) return;
  close(r);
  const w = weigh(team, ball);
  let sum = 0;
  for (const v of w) sum += v;
  let pick = matchRandom.next() * sum, i = 0;
  while (i < w.length - 1 && (pick -= w[i]) > 0) i++;
  choose(r, KINDS[i], now, W);
}

// Семейство передачи: какому замыслу она служит.
export function serves(kind, from, target, pass, side) {
  const wide = Math.abs(target.z), gain = side * (target.x - from.x);
  // Через центр значит через полузащиту: сразу в форварда — это уже другое.
  if (kind === 'centre') return pass.kind !== 'switch' && !pass.lob && !pass.mate?.outlet &&
    wide < 13 && gain > 3;
  if (kind === 'wing') return !!pass.cutback || (wide > 17 && gain > -2 && pass.kind !== 'switch');
  if (kind === 'diagonal') return pass.kind === 'switch' || !!pass.wide;
  if (kind === 'behind') return pass.kind === 'lob' || !!pass.behind;
  return pass.kind === 'long';
}

// Потолок на замысел: после limit передач своего семейства добавка снята.
export function ideaFactor(team, from, target, pass) {
  const W = CONFIG.ai.idea, r = team.idea;
  if (!r.kind || r.left <= 0) return 1;
  return serves(r.kind, from, target, pass, team.side) ? W.boost[r.kind] : 1;
}

export function ideaSpent(team, from, pass) {
  const r = team.idea;
  if (r.kind && r.left > 0 && serves(r.kind, from, pass.target, pass, team.side)) r.left--;
}

// Длинная ушла: двое ближних занимают места до падения мяча. Один берёт
// скидку перед форвардом, второй — проскок ему за спину.
export function chaseSecond(team, from, pass, land) {
  const W = CONFIG.ai.idea.second, r = team.idea, s = team.side;
  r.near = r.far = null;
  r.x = land.x;
  r.z = land.z;
  r.land = team.match.replay.elapsed + land.t;
  for (const front of [false, true]) {
    let best = null, least = W.reach;
    const x = land.x + s * (front ? W.far : -W.near), z = land.z * .85;
    for (const p of team.fieldPlayers) {
      if (p === from || p === pass.mate || p === r.near || p.inDefence || p.downT > 0 || p.tackleT > 0 ||
          p === team.match.controlled) continue;
      const q = p.group.position, d = Math.hypot(q.x - x, q.z - z);
      if (d < least) {
        least = d;
        best = p;
      }
    }
    if (front) r.far = best;
    else r.near = best;
  }
}

export function secondBall(team, p, out) {
  const r = team.idea;
  if (p !== r.near && p !== r.far) return null;
  const W = CONFIG.ai.idea.second;
  out.x = r.x + team.side * (p === r.far ? W.far : -W.near);
  out.z = r.z * .85;
  return out;
}
