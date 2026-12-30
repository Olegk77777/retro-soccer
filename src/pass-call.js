// Сигнал от открывающегося игрока. Ничего не меняет в выборе паса,
// порядке решений и генераторе случайных чисел матча.
import { CONFIG } from './config.js';
import { legalDepth } from './line.js';

function runPriority(t,p) {
  if(p===t.request?.p)return 6;
  if(p===t.thirdMan || t.boxRuns.has(p)) return 4;
  if(p===t.runner || p===t.overlapper) return 3;
  if(p===t.shortRunner) return 2;
  return 0;
}

export function callCandidate(t,carrier) {
  const C=CONFIG.signals;
  const a=carrier.group.position, now=t.match.replay.elapsed;
  const line=legalDepth(t.opponents,t.side,t.match.ball.mesh.position.x);
  let best=null, score=-Infinity;
  for(const p of t.players) {
    if(p===carrier || p===t.decoy || p.isKeeper || p.downT>0 || p.tackleT>0 ||
       p.oneShot || p.feint || p.aerialStrike || p.gesture || now<p.callAfter) continue;
    const priority=runPriority(t,p);
    if(!priority) continue;
    const b=p.group.position, dx=b.x-a.x, dz=b.z-a.z;
    if(t.side*b.x>line || t.side*dx < -C.behind) continue;
    const d=Math.hypot(dx,dz);
    if(d<C.near || d>C.range) continue;
    let free=Infinity, gap=Infinity;
    for(const q of t.opponents) {
      if(q.downT>0) continue;
      const op=q.group.position;
      const x=op.x+C.predict*q.vel.x-a.x, z=op.z+C.predict*q.vel.z-a.z;
      free=Math.min(free,Math.hypot(x-dx,z-dz),Math.hypot(b.x-op.x,b.z-op.z));
      const along=(dx*x+dz*z)/d;
      if(along>C.lane && along<d) gap=Math.min(gap,Math.abs(dx*z-dz*x)/d);
    }
    if(free<C.space || gap<C.lane) continue;
    const value=priority+Math.min(free,6)*.13+Math.min(gap,5)*.21;
    if(value>score) { score=value; best=p; }
  }
  return best;
}

export function invitePass(m) {
  const carrier=m.toucher, t=carrier?.team, now=m.replay.elapsed;
  if(!t || m.state!=='play' || m.possession!==t || !t.attacking ||
      t.receiver || carrier.isKeeper || now<t.checkCall) return;
  const C=CONFIG.signals;
  const p=callCandidate(t,carrier);
  t.checkCall=now+(p ? C.gap : C.retry);
  if(!p) return;
  const a=carrier.group.position,b=p.group.position;
  const side=Math.sign(Math.cos(p.rot)*(a.x-b.x)-Math.sin(p.rot)*(a.z-b.z)) || 1;
  p.gesture={kind:p===t.shortRunner?'short':'run',side,start:now,carrier};
  p.callAfter=now+C.personal;
}
