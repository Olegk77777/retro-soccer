// Подсечка. Оцениваем длину полёта один раз перед контактом, после
// касания ворот и вратаря для мяча нет до реального столкновения.
import { CONFIG } from './config.js';
import { launchHeight } from './free-kick.js';

const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));

export function chipArc(distance,charge,height=CONFIG.ball.radius,error=0) {
  const C=CONFIG.shot.chip;
  // Половина шкалы даёт падение сразу за линией. Тап — свечка
  // поближе. Чем дальше ворота, тем труднее дозировать переброс.
  const target=clamp(distance,C.near,C.limit);
  const range=clamp(target*(1+(charge-C.sweet)*C.weight)+C.long+error,C.min,C.max);
  const time=C.flight+C.hang*range;
  const power=range/time*(1+CONFIG.ball.dragK*range*.64);
  const lift=launchHeight(range,power,CONFIG.ball.radius,height);
  return {power,lift};
}

export function openChip(ball,goal,keeper,pressed) {
  const C=CONFIG.ai.finish;
  if(!keeper || pressed) return false;
  const dx=goal-ball.x, depth=Math.abs(dx);
  const out=(goal-keeper.x)*Math.sign(dx);
  return depth>=C.chipMin && depth<=C.chipMax && Math.abs(ball.z)<depth*C.chipAngle &&
    out>=C.chipOut && out<depth-C.chipGap &&
    Math.abs(keeper.z-ball.z*out/depth)<C.chipWidth;
}
