// Командный план влияет на высоту линии, риск паса и свободные
// рывки через уже существующую оценку счёта и оставшегося времени.
import { CONFIG } from '../config.js';
import { matchRandom } from '../match-random.js';

export function intent(plan, late) {
  const k = CONFIG.ai.plan.weight;
  if (plan === 'press') return k + (1 - k) * late;
  if (plan === 'block') return -k + (1 - k) * late;
  return late;
}

// Один вход с мячом за владение. Записываем относительную сторону
// атаки, чтобы после перерыва правый фланг остался правым.
export function observeEntry(t,p) {
  t.memory?.touch(t,p);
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

// Насколько плотно прижали владельца: 0 — свободен, 1 — соперник вплотную.
export function passRush(p) {
  const E=p.team.ai.passError, a=p.group.position;
  let near=E.far;
  for(const o of p.team.opponents) {
    if(o.isKeeper || o.downT>0)continue;
    const b=o.group.position;
    near=Math.min(near,Math.hypot(b.x-a.x,b.z-a.z));
  }
  return Math.min(1,(E.far-near)/(E.far-E.near));
}

// Погрешность обычного паса в радианах. Касание берёт её как размах срыва,
// выбор адресата теряет на ней вероятность. Поэтому прижатый и усталый сам
// ищет простой пас, а техничный видит и трудный.
export function passError(p,x,z,rush) {
  const E=p.team.ai.passError;
  if(!(E.base>0))return 0;
  const twist=1-(Math.sin(p.rot)*x+Math.cos(p.rot)*z)/(Math.hypot(x,z)||1);
  const k=(rush ?? passRush(p))*(E.rush+E.twist*twist)+E.turn*twist+E.tired*(p.fitness?.load ?? 0);
  return E.base*k*E.level*(p.ability?.pressure ?? 1)*share(p,E);
}

const share=(p,E)=>p.team===p.team.match.humanTeam ? E.human : 1;

// Срыв одного касания: поворачивает удар и возвращает долю силы. Равный
// разброс только подрагивал бы: до метра с небольшим партнёр успевает всегда.
// На стандарте соперник стоит далеко, а передача в одно касание уже
// заплатила свою цену (Player.firstTimeCost).
export function slipPass(p,ball,dir) {
  if(p.team?.match.state!=='play' || Math.hypot(ball.vel.x-p.vel.x,ball.vel.z-p.vel.z)>=
      CONFIG.player.firstTime.groundRel) return 1;
  const strain=passError(p,dir.x,dir.z);
  if(!(strain>0))return 1;
  const E=p.team.ai.passError, cap=E.cap*share(p,E);
  const a=slip(E,strain,cap), c=Math.cos(a), s=Math.sin(a), x=dir.x;
  dir.x=x*c-dir.z*s;
  dir.z=x*s+dir.z*c;
  return 1-E.power*Math.abs(slip(E,strain,cap));
}

function slip(E,strain,cap) {
  const u=matchRandom.next()*2-1;
  return Math.max(-cap,Math.min(cap,strain*u*(E.even+(E.worst-E.even)*u*u)));
}
