// Командный план влияет на высоту линии, риск паса и свободные
// рывки через уже существующую оценку счёта и оставшегося времени.
import { CONFIG } from '../config.js';

export function intent(plan, late) {
  const k = CONFIG.ai.plan.weight;
  if (plan === 'press') return k + (1 - k) * late;
  if (plan === 'block') return -k + (1 - k) * late;
  return late;
}

// Пока первый игрок давит на мяч, второй запирает ближний выход
// через центр. Его цель лежит на линии передачи, идти в отбор не нужно.
export function trapOutlet(t) {
  const m=t.match, s=t.side, owner=m.toucher;
  // Против розыгрыша из глубины прикрываем опорника даже после
  // окончания контрпрессинга. Низкий блок всегда имеет приоритет.
  const centre=t.style?.tactics?.pressCentre && t.plan==='auto' &&
    owner && s*owner.group.position.x>0;
  if (t.attacking || m.state!=='play' || !owner || owner.team===t ||
      !t.chaser || (!centre && (t.recovery<=0 || (t.plan!=='press' && !(t.urgency>.6))))) return null;
  const C=CONFIG.ai.plan, b=owner.group.position;
  if (s*b.x < -C.retreat) return null;
  let best=null, cost=Infinity;
  for (const to of t.opponents) {
    if (to===owner || to.downT>0 || to.isKeeper) continue;
    const a=to.group.position;
    const dx=a.x+to.vel.x*C.look-b.x, dz=a.z+to.vel.z*C.look-b.z;
    const d=Math.hypot(dx,dz);
    if (d<C.min || d>C.max || s*dx>C.back) continue;
    if(centre && Math.abs(a.z)>13) continue;
    const u=1-C.close/d, x=b.x+dx*u, z=b.z+dz*u;
    for (const p of t.players) {
      if (p.isKeeper || (p.inDefence ?? p.homeIdx<5) || p===t.coverer || p===t.chaser || p===m.controlled ||
          p.downT>0 || p.tackleT>0 || p.fitness?.reserve<C.fresh ||
          t.marks.has(p) || t.airGuards.has(p)) continue;
      const pos=p.group.position;
      const travel=Math.hypot(x-pos.x,z-pos.z);
      if (travel>C.radius) continue;
      const rank=travel + Math.abs(z)*(centre ? .56 : .23) + d*.18 + s*dx*.22 -
        (t.trap?.p===p && t.trap.to===to ? C.keep : 0);
      if (rank<cost) {
        cost=rank;
        best={p,to,x,z,centre};
      }
    }
  }
  return best;
}
