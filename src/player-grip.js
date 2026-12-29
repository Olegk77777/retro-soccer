// Короткая потеря опоры без падения и без блокировки управления.
// Мяч, команды и свисток остаются у обычной логики футбола.
import { CONFIG } from './config.js';
import { footing } from './puddles.js';

const S=CONFIG.weather.slip, F=CONFIG.field;
const unit=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{const u=unit(x);return u*u*(3-2*u);};

export function canSlip(p) {
  const m=p.team?.match;
  return CONFIG.weather.wet && m?.state==='play' && !m.inCut && !!m.replay && !m.replay.playing &&
    !p.isKeeper && !p.fall && !p.slideRecover && !p.feint && !p.challenge &&
    !p.oneShot && !p.aerialStrike && !p.airPose?.weight && !p.pendingStrike &&
    !(p.downT>0 || p.diveT>0 || p.tackleT>0 || p.jumpT>0 || p.group.position.y>.025);
}

// Своя проба на конкретном игровом такте. Ни частота показа, ни число
// прогнозов ИИ не меняют следующее решение игрока или точность удара.
function gripTest(p,m) {
  const id=(p.homeIdx+1)+(p.team===m.teams[1]?16:0);
  let h=Math.imul(Math.round(m.replay.elapsed*60),0x9e3779b1)^Math.imul(id,0x85ebca6b);
  h=Math.imul(h^(h>>>16),0x7feb352d);
  h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/4294967296;
}

function plant(p,speed,vx,vz,urgent) {
  const m=p.team.match, target=Math.hypot(vx,vz);
  const dot=(p.vel.x*vx+p.vel.z*vz)/Math.max(.01,speed*target);
  // До выпрямления курса не бросаем жребий снова на каждом кадре разворота.
  if(speed<S.resetSpeed || dot>S.resetCos)p.testedTurn=false;
  if(p.testedTurn || speed<S.speed || target<S.target || dot>S.cos ||
    m.replay.elapsed<p.gripUntil || p.steps?.wind>.35 || p.steps?.kick)return;
  if(m.controlled===p){
    const stick=m.input.move;
    if(Math.hypot(stick.x,stick.z)<S.stick || stick.x*p.vel.x+stick.z*p.vel.z>speed*S.cos)return;
  }
  const leg=p.steps?.limbs?.find(l=>l.onGrass && l.support?.fixed);
  if(!leg)return;
  const {x,z}=leg.support;
  const pos=p.group.position;
  // Нога далеко позади таза уже заканчивает толчок. Риск появляется
  // на следующей нагруженной опоре, если поворот всё ещё резкий.
  if((x-pos.x)*p.vel.x+(z-pos.z)*p.vel.z<-S.behind*speed)return;
  p.testedTurn=true;
  if(Math.abs(x)>F.length*.5 || Math.abs(z)>F.width*.5)return;
  const ground=footing(m.ball,x,z,{});
  const turn=unit((S.cos-dot)/(S.cos+1)), pace=unit((speed-S.speed)/S.paceRange);
  const load=(S.paceFloor+(1-S.paceFloor)*pace)*(S.turnFloor+(1-S.turnFloor)*turn);
  const soft=unit(ground.mud+S.water*ground.depth);
  const balance=(1+S.fatigue*(p.fitness?.load||0))/(p.ability?.turn??1);
  const duel=p.isToucher || p.team.chaser===p || p.guarding;
  const risk=S.chance*load*(1+S.soft*soft)*balance*(duel ? S.duel : urgent ? S.urgent : S.ordinary);
  if(gripTest(p,m)>=risk)return;
  p.gripUntil=m.replay.elapsed+S.cooldown;
  p.slip={age:0,x,z,speed,side:leg.side,dx:p.vel.x/speed,dz:p.vel.z/speed,
    strength:unit(S.strength+S.effort*load+S.sink*soft)};
}

export function turnGrip(p,speed,vx,vz,dt,urgent) {
  if(!canSlip(p)) {
    p.slip=null;
    p.testedTurn=false;
    return 1;
  }
  if(!p.slip)plant(p,speed,vx,vz,urgent);
  const slip=p.slip;
  if(!slip)return 1;
  slip.age+=dt;
  const release=smooth((slip.age-S.skid)/S.recover);
  if(slip.age>=S.balance)p.slip=null;
  return 1-(1-S.grip)*slip.strength*(1-release);
}
