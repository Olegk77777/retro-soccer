// Мяч мог уйти чисто даже при сильном столкновении. Силу падения
// определяем отдельно от решения судьи и без случайных чисел матча.
import {CONFIG} from './config.js';

const F=CONFIG.player.fall,T=CONFIG.player.tackle;

// До выбивания проверяем путь ноги к мячу. Соперник может закрывать мяч,
// хотя сам защитник ещё не доехал до него. После отскока путь не пересчитываем.
export function slideContact(pos,dir,players,ball) {
  let victim=null,nearest=T.bodyReach,blocked=false;
  const bx=ball ? ball.x-pos.x : 0,bz=ball ? ball.z-pos.z : 0;
  const distance=Math.hypot(bx,bz);
  for(const o of players) {
    if(o.downT>0 || (o.isKeeper && o.ai?.holding))continue;
    const p=o.group.position,x=p.x-pos.x,z=p.z-pos.z;
    if(x*dir.x+z*dir.z<0)continue;
    const gap=Math.hypot(x,z);
    if(gap<=nearest && Math.abs(x*dir.z-z*dir.x)<=T.bodyWidth) {
      nearest=gap;
      victim=o;
    }
    if(gap<distance && x*bx+z*bz>0 && Math.abs(x*bz-z*bx)<T.screen*distance)
      blocked=true;
  }
  return {victim,blocked};
}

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
