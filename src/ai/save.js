// При контакте с передней частью ладони мяч возвращается в поле.
// С краю скользит в сторону. Навык позволяет направить отскок к бровке.
import { CONFIG } from '../config.js';

// Общий предел для рук в физике и в позе. Высота отсчитывается от
// поднятого корпуса вратаря. По мере отрыва раскрывается размах рук.
export function reachAtHeight(span, y) {
  return span * Math.max(0.25, 1 - CONFIG.ai.keeper.reachHighCost * Math.max(0, y - 1));
}

export function diveSpan(time) {
  const K = CONFIG.ai.keeper;
  const u = Math.max(0, Math.min(1, time / K.pushOff));
  return K.bodyReach + (K.handReach + K.diveHandBonus - K.bodyReach) * u * u * (3 - 2 * u);
}

export function gloveNormal(velocity, ctx, into, side, skill) {
  const K = CONFIG.ai.keeper;
  const speed = Math.hypot(velocity.x, velocity.z) || 1;
  const length = Math.hypot(1, K.parryOutZ);
  // Нормаль проходит между направлением на источник и направлением
  // желаемого выхода. Если поставить её прямо вдоль выхода, мяч проскочит.
  const x = into / length - velocity.x / speed;
  const z = (side * K.parryOutZ) / length - velocity.z / speed;
  const aim = K.parryAim * skill;
  const k = aim / (Math.hypot(x, z) || 1);
  const nx = ctx.nx * (1 - aim) + x * k;
  const nz = ctx.nz * (1 - aim) + z * k;
  const ny = K.parryUp * (ctx.high - K.parryUpFrom);
  const norm = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / norm, y: ny / norm, z: nz / norm };
}
