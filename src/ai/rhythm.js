// Ритм прессинга. Команда ждёт в строю, по событию выпрыгивает на мяч
// вдвоём и возвращается. Режим один на всех, его читает первый защитник.
import { CONFIG } from '../config.js';

export const newRhythm = () => ({
  mode: null, until: 0, fresh: false, owner: null, since: 0, late: -99, second: null, x: 0, z: 0,
});

// Ждём: первый защитник закрывает путь в центр и не бросается.
export const waiting = team => team.rhythm?.mode === 'hold' || team.rhythm?.mode === 'recover';

// Повод для броска. Каждый виден на поле: мяч или тело выдали владельца.
function weakness(team, foe, ball, R, now) {
  const r = team.rhythm, c = team.chaser, s = team.side;
  if (!c || c.ai?.feint || c.fitness?.reserve < R.tired) return 0;
  const a = foe.group.position, q = c.group.position, b = ball.mesh.position;
  if (Math.hypot(a.x - q.x, a.z - q.z) > R.range) return 0;
  const fresh = now - r.since < R.fresh;
  let k = 0;
  // Принял лицом к своим воротам: вперёд ещё не посмотрел.
  if (fresh && foe.facing.x * s > R.back) k += R.turned;
  // Мяч отскочил дальше шага.
  if (Math.hypot(b.x - a.x, b.z - a.z) > R.loose) k += 1;
  // У бровки свободна только половина сторон.
  if (fresh && Math.abs(a.z) > CONFIG.field.width / 2 - R.touchline) k += R.edge;
  // Пас назад полз слишком долго.
  if (fresh && now - r.late < R.fresh + 1) k += 1;
  // Гасит мяч с воздуха.
  if (foe.airPose?.hit || foe.steps?.first?.dropping) k += 1;
  if (foe.fitness?.reserve < R.tired) k += .5;
  return k;
}

// Второй закрывает владельца с другой стороны от первого. Тот, кто ведёт
// соперника или идёт на подачу, остаётся при своём деле.
function sendSecond(team, foe, R) {
  const r = team.rhythm, c = team.chaser;
  r.second = null;
  if (!c) return;
  const o = foe.group.position, q = c.group.position;
  const dx = o.x - q.x, dz = o.z - q.z, d = Math.hypot(dx, dz) || 1;
  r.x = o.x + foe.vel.x * R.lead + dx / d * R.pinch;
  r.z = o.z + foe.vel.z * R.lead + dz / d * R.pinch;
  let least = R.second;
  for (const p of team.fieldPlayers) {
    if (p === c || p === team.coverer || p === team.match.controlled || p.inDefence ||
        team.marks.has(p) || team.airGuards.has(p) || p.downT > 0 || p.tackleT > 0 || p.ai?.feint || p.fitness?.reserve < R.tired) continue;
    const g = p.group.position, run = Math.hypot(r.x - g.x, r.z - g.z);
    if (run < least) {
      least = run;
      r.second = p;
    }
  }
}

// Считается на такте тренера. Время берём из матча, оно же живёт в повторе.
export function pressRhythm(team, ball) {
  const R = team.defence.rhythm, r = team.rhythm, m = team.match, b = ball.mesh.position;
  r.second = null;
  // У своих ворот выжидать нельзя, там остаётся обычная оборона.
  if (!(R.gap > 0) || team.attacking || m.state !== 'play' || team.side * b.x < -R.guard) {
    r.mode = r.owner = null;
    r.late = -99;
    return;
  }
  const now = m.replay.elapsed, plan = R[team.plan] ?? R.auto;
  const foe = m.toucher && m.toucher.team !== team ? m.toucher : null;
  if (!m.toucher && m.kickedBy && m.kickedBy.team !== team && ball.vel.x * team.side > R.away &&
      Math.hypot(ball.vel.x, ball.vel.z) < R.slow) r.late = now;
  if (foe && foe !== r.owner) {
    r.owner = foe;
    r.since = now;
  }
  if (r.mode === null) {
    // Мяч только что потерян: рядом с ним ещё давим, издалека сразу в строй.
    r.fresh = true;
    r.mode = team.recovery > 0 && plan.counter > 0 ? 'jump' : 'recover';
    r.until = now + (r.mode === 'jump' ? plan.counter : plan.settle);
  } else if (now >= r.until) {
    if (r.mode === 'jump') {
      // После потери строй ещё цел, после броска обоих надо дождаться.
      r.mode = 'recover';
      r.until = now + (r.fresh ? plan.settle : plan.recover);
      r.fresh = false;
    } else if (r.mode === 'recover') {
      r.mode = 'hold';
      r.until = now + plan.wait;
    } else if (foe) {
      // Ждать весь матч тоже нельзя. Терпение задаёт план и характер команды.
      r.mode = 'jump';
      r.until = now + R.jump;
    }
  }
  if (r.mode === 'hold' && foe && !foe.isKeeper &&
      weakness(team, foe, ball, R, now) * team.style.pressK >= plan.score) {
    r.mode = 'jump';
    r.until = now + R.jump;
  }
  if (r.mode === 'jump' && foe && !foe.isKeeper) sendSecond(team, foe, R);
}
