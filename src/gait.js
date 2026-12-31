// У каждого своя походка. Частоту шага и время опоры задаёт скорость, они у
// всех общие. Отсюда берётся манера: руки, плечи, подъём колена, наклон
// корпуса, голова и след стопы. Источник — рост, сложение, скорость игрока
// и его имя, поэтому в каждом матче он бежит одинаково.
import { CONFIG } from './config.js';

const unit = v => Math.max(-1, Math.min(1, v));

// Детерминированный кубик −1…1 по имени. Чаще даёт заметную черту, чем
// середину: на общем плане лёгкие отличия не видны.
function dice(name, k) {
  let h = 2166136261 ^ Math.imul(k + 1, 0x9e3779b1);
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  const d = ((h ^ (h >>> 13)) >>> 0) / 2147483648 - 1;
  return Math.sign(d) * Math.abs(d) ** .6;
}

export function gaitOf(look, ability) {
  // Вратарь и судьи ходят по-своему, их манеру этот слой не меняет.
  if (!look) return { ability, arms: 1, elbow: 0, hands: 0, roll: 1, knee: 1, lean: 0, chin: 0, width: 0, toes: 0 };
  const G = CONFIG.player.stride.manner, name = look.name || '';
  const tall = ((look.height || CONFIG.player.baseHeightCm) - CONFIG.player.baseHeightCm) / 14;
  const heavy = unit((((look.build || 1) - 1) / .1) * .7 + .4 * tall);
  const fast = unit(((ability?.speed ?? 1) - 1) / CONFIG.player.skills.pace);
  const mix = (own, k, share = .55) => unit(own * (1 - share) * 1.4 + dice(name, k) * share * 1.2);
  return {
    ability,
    // Тяжёлый держит локти шире и колено ниже, быстрый работает размашисто.
    arms: 1 + G.arms * mix(fast - .4 * heavy, 0),
    elbow: G.elbow * mix(heavy, 1),
    knee: 1 + G.knee * mix(.6 * fast - .8 * heavy, 2),
    lean: G.lean * mix(fast - .3 * tall, 3),
    width: G.width * mix(heavy, 4),
    // Остальное — привычка: кисти у груди или у пояса, раскачка плеч,
    // поднятый или опущенный подбородок, носки прямо или врозь.
    hands: G.hands * mix(-heavy, 5, .85),
    roll: 1 + G.roll * mix(heavy, 6, .8),
    chin: G.chin * mix(-fast, 7, .85),
    toes: G.toes * mix(heavy, 8, .85),
  };
}
