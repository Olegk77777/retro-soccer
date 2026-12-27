// Все глубины — вдоль атаки. Кипер участвует наравне с защитниками.
import { CONFIG } from './config.js';

export function legalDepth(defenders, side, ballX) {
  let first = -Infinity,
    second = -Infinity;
  for (const p of defenders) {
    const d = p.group.position.x * side;
    if (d >= first) {
      second = first;
      first = d;
    } else if (d > second) second = d;
  }
  return Math.max(0, second, side * ballX);
}

// Прямой приём после трёх видов стандарта разрешён. На обычной передаче
// отмечаем всех, включая возможного получателя добивания после отскока.
export function takeSnapshot(kicker, ballX, restart) {
  if (!kicker?.team || ['throwin', 'goalkick', 'corner'].includes(restart)) return null;
  const t = kicker.team;
  const d = legalDepth(t.opponents, t.side, ballX) + CONFIG.match.lineTolerance;
  const beyond = t.players.filter((p) => p !== kicker && p.group.position.x * t.side > d);
  return beyond.length ? { team: t, beyond } : null;
}

export function flagged(snapshot, player) {
  return !!snapshot && snapshot.beyond.includes(player);
}
