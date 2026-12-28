// Что видит трибуна. Координаты по ходу атаки, а не по модулю:
// вынос кипера из своей штрафной не должен звучать как выход один на один.
import { CONFIG } from './config.js';

const unit = x => Math.min(1, Math.max(0, x));

export function attackHeat(m) {
  const { mesh:{position:p}, vel } = m.ball;
  const team = m.shotBy?.team || m.possession;
  if (!team) return 0;
  const M = CONFIG.match;
  const x = team.side * p.x;
  const ahead = team.side * vel.x;
  const approach = unit((x / (CONFIG.field.length/2) - M.crowdFrom) / (.9 - M.crowdFrom));
  const central = 1 - unit((Math.abs(p.z) - CONFIG.goal.width) / 22);
  const forward = unit(ahead / 13);
  const retreat = unit(-ahead / 10);
  const late = unit((m.clock / (60 * M.gameMinutes) - .74) / .26);
  const tight = Math.abs(m.score[0] - m.score[1]) <= 1;
  const urgency = tight ? late * (.06 + .15 * approach) : 0;
  const shot = m.shotBy && ahead > 0 ? .48 * unit(x / 29) : 0;
  return unit(.06 + .12 * forward + urgency + shot +
    approach * (.4 + .35 * central + .12 * forward - .31 * retreat));
}

// Мяч уже за линией. Считаем расстояние до ближайшей кромки проёма.
// Проверять до обнуления shotBy и переноса мяча к точке ввода.
export function missStrength(m) {
  if (!m.shotBy) return 0;
  const {x,y,z} = m.ball.mesh.position;
  if (m.shotBy.team.side * x <= CONFIG.field.length/2) return 0;
  const gap = Math.hypot(Math.max(0, Math.abs(z) - CONFIG.goal.width/2),
    Math.max(0, y - CONFIG.goal.height));
  return gap > 0 ? unit(1 - gap / CONFIG.audio.events.missRange) : 0;
}

export function restartHeat(type,x,side) {
  if (type === 'corner') return .48;
  if (type === 'penalty') return .19; // трибуна замирает до удара
  if (type === 'free') return .12 + .49 * unit((x*side - 13) / 19);
  return type === 'throwin' ? .14 : .06;
}

// Направленные микрофоны на ближней бровке и по одному за воротами.
// В моно ощущение расстояния даёт отношение атаки к отражениям.
export function micLevel(x,z) {
  const line = unit(.5 + z / CONFIG.field.width);
  const mouth = 1 - unit(Math.hypot(CONFIG.field.length/2 - Math.abs(x), z) / 21);
  return .68 + .39 * line + .24 * mouth;
}
