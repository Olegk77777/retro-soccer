// Командный план влияет на высоту линии, риск паса и свободные
// рывки через уже существующую оценку счёта и оставшегося времени.
import { CONFIG } from '../config.js';

export function intent(plan, late) {
  const k = CONFIG.ai.plan.weight;
  if (plan === 'press') return k + (1 - k) * late;
  if (plan === 'block') return -k + (1 - k) * late;
  return late;
}

// Один вход с мячом за владение. Записываем относительную сторону
// атаки, чтобы после перерыва правый фланг остался правым.
export function observeEntry(t,p) {
  if(p.team===t) {t.wingSeen=false;return;}
  if(t.wingSeen || t.match.state!=='play' || t.match.shootout || t.match.restart || p.team?._setPieceT>0)return;
  const W=CONFIG.ai.plan.wing,b=t.match.ball.mesh.position;
  if(-t.side*b.x<W.entry)return;
  t.wingSeen=true;
  const edge=Math.abs(b.z)>W.wide ? -t.side*Math.sign(b.z) : 0;
  t.wingRead=Math.max(-W.cap,Math.min(W.cap,t.wingRead*W.memory+edge));
}

// Уступаем немного места на дальней стороне. В своей штрафной,
// при переводе и в низком блоке важнее обычная страховка.
export function wingShift(t,p,b) {
  const W=CONFIG.ai.plan.wing;
  if(!t.wingRead || t.plan==='block' || t.match.state!=='play' || t.attacking)return 0;
  const signal=(Math.abs(t.wingRead)-W.threshold)/(W.cap-W.threshold);
  if(signal<=0)return 0;
  const side=-t.side*Math.sign(t.wingRead),x=-t.side*b.x;
  const k=Math.min(1,(x-W.start)/W.fade,(W.stop-x)/W.fade,(W.wide+b.z*side)/W.fade);
  return k>0 ? side*signal*k*(p.inDefence ? W.back : W.shift) : 0;
}

// Пока первый игрок давит на мяч, второй запирает ближний выход
// через центр. Его цель лежит на линии передачи, идти в отбор не нужно.
export function trapOutlet(t) {
  const m=t.match, s=t.side, owner=m.toucher;
  if(t.attacking || t.plan==='block' || m.state!=='play' || !owner || owner.team===t ||
     !t.chaser || (owner.isKeeper && !owner.atFeet))return null;
  const C=CONFIG.ai.plan, R=C.trap, b=owner.group.position;
  if(s*b.x < -C.retreat)return null;
  // Вдвоём давим при видимом поводе. У бровки хозяин мяча ограничен
  // линией, после паса назад может ещё смотреть в сторону своих ворот.
  const at=t.chaser.group.position;
  const close=Math.hypot(at.x-b.x,at.z-b.z)<R.active &&
    !(t.chaser.fitness?.reserve<C.fresh || t.chaser.downT>0 || t.chaser.ai?.feint);
  const flank=close && Math.abs(b.z)>CONFIG.field.width/2-R.flank;
  const prev=owner.team?.lastPasser;
  const back=close && prev && prev!==owner && m.lastTouch===owner &&
    owner.team.passAge<R.window && s*(b.x-prev.group.position.x)>R.back &&
    (owner.facing.x*s>R.face || owner.vel.x*s>R.retreat);
  const centre=t.style?.tactics?.pressCentre && t.plan==='auto' && s*b.x>0;
  const counter=t.recovery>0 && (t.plan==='press' || t.urgency>.6);
  if(!centre && !counter && !flank && !back)return null;
  let best=null, cost=Infinity;
  for (const to of t.opponents) {
    if (to===owner || to.downT>0 || to.isKeeper) continue;
    const a=to.group.position;
    const dx=a.x+to.vel.x*C.look-b.x, dz=a.z+to.vel.z*C.look-b.z;
    const d=Math.hypot(dx,dz);
    if (d<C.min || d>C.max || s*dx>C.back) continue;
    if(flank && Math.abs(a.z)>Math.abs(b.z)-R.inside)continue;
    if(!flank && centre && Math.abs(a.z)>13)continue;
    if((flank || back) && [...t.marks.values()].includes(to))continue;
    const u=1-C.close/d, x=b.x+dx*u, z=b.z+dz*u;
    for (const p of t.players) {
      if (p.isKeeper || (p.inDefence ?? p.homeIdx<5) || p===t.coverer || p===t.chaser || p===m.controlled ||
          p.downT>0 || p.tackleT>0 || p.slideRecover || p.ai?.feint || p.fitness?.reserve<C.fresh ||
          t.marks.has(p) || t.airGuards.has(p)) continue;
      const pos=p.group.position;
      const travel=Math.hypot(x-pos.x,z-pos.z);
      if (travel>C.radius || ((flank || back) && (travel>R.travel*(p.ability?.read??1) ||
          Math.hypot(at.x-x,at.z-z)<R.margin))) continue;
      const rank=travel + Math.abs(z)*(centre ? .56 : .23) + d*.18 + s*dx*.22 -
        (t.trap?.p===p && t.trap.to===to ? C.keep : 0);
      if (rank<cost) {
        cost=rank;
        best={p,to,x,z,owner,centre,trigger:flank||!!back};
      }
    }
  }
  return best;
}
