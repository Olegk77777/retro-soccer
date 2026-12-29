// Мяч мог уйти чисто даже при сильном столкновении. Силу падения
// определяем отдельно от решения судьи и без случайных чисел матча.
import {CONFIG} from './config.js';

const F=CONFIG.player.fall,T=CONFIG.player.tackle;
export function impact(face,dir,approach,gap,speed,clean,number) {
  const straight=approach/Math.max(.01,gap);
  const cross=face.x*dir.z-face.z*dir.x;
  const side=Math.abs(cross)>.08 ? Math.sign(cross) : number%2 ? 1 : -1;
  const power=Math.min(1,speed/F.speed);
  const brush=clean && straight+.17*power<F.brush && gap>T.bodyReach*.62;
  const duration=brush ? 0 : (clean?T.victimClean:T.victimDown)+F.settle*power;
  return {side,duration,power,rough:!clean};
}

export function fallTimes(duration,hit,getup) {
  const rollRate=hit.rough?F.heavyRoll:1;
  const roll=F.dropGround/F.dropRate+(F.rollEnd-F.dropGround)/rollRate;
  const riseRate=hit.rough?F.hardRise:F.riseRate;
  const rise=getup/riseRate;
  const pause=Math.max(F.minRest,duration-roll-rise);
  return {rollRate,roll,pause,riseRate,rise,duration:roll+pause+rise};
}
