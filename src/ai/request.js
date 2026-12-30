// Владелец мяча просит открыться. Используем обычные назначения команды,
// поэтому на бегущего действуют инерция, усталость и линия офсайда.
import {CONFIG} from '../config.js';
import {legalDepth} from '../line.js';
import {corridor,wallTarget,liveLink} from './combination.js';

const at=p=>p.group.position;
const active=p=>p && !p.sentOff && !p.isKeeper && !p.fall && !p.duel && !p.aerialStrike &&
  !(p.downT>0 || p.tackleT>0 || p.slideRecover || p.jumpT>0);

function ownerHasBall(m,p) {
  return m.state==='play' && !m.watching && active(p) && p===m.controlled && !m.shotBy &&
    p.team===m.humanTeam && m.possession===p.team && m.kickedBy!==p &&
    (m.toucher===p || (!m.toucher && m.lastTouch===p && p.ownEpisodeT>0));
}

export function releaseSupport(t) {
  const r=t.request;
  if(!r)return;
  // Автоматическое задание могло уже сменить ручное.
  if(t.runnerTarget===r.target)t.runner=t.runnerTarget=null;
  if(t.shortTarget===r.target)t.shortRunner=t.shortTarget=null;
  t.request=null;
}

export function checkSupport(t) {
  const r=t.request;
  if(r && (t.match.opening>=r.until || !ownerHasBall(t.match,r.owner) ||
     !active(r.p) || !t.players.includes(r.p) ||
     (r.kind==='run' ? t.runner!==r.p : t.shortRunner!==r.p)))releaseSupport(t);
}

// Показываемся по диагонали с одной из сторон опекуна.
export function nearTarget(t,b,dx,dz,d,limit=CONFIG.ai.combo.request.near) {
  const C=CONFIG.ai.combo.request,F=CONFIG.field,S=CONFIG.ai.attack.offBall.short;
  let best=null,high=-Infinity;
  const range=Math.max(S.minGap,Math.min(limit,d-C.step));
  for(const k of [0,-S.offset,S.offset]) {
    const x=b.x+(dx*range-dz*k)/d,z=b.z+(dz*range+dx*k)/d;
    if(Math.abs(z)>F.width/2-C.edge || Math.abs(x)>F.length/2-C.edge)continue;
    const target={x,z}, {lane,free}=corridor(t,b,target);
    const score=lane+free-Math.abs(k)*C.turn;
    if(score>high){high=score;best=target;}
  }
  return best;
}

// Отпущенный стик сохраняет сектор последнего распоряжения. Прицел
// человека важнее. Сила, выбор точки и риск перехвата остаются обычными.
export function supportAim(owner,type) {
  const t=owner.team,r=t.request,l=t.link;
  let p=null;
  if(r?.owner===owner && type===(r.kind==='run'?'through':'pass'))p=r.p;
  else if(type==='through' && l?.manual && l.via===owner && liveLink(t))p=l.runner;
  if(!active(p) || !t.players.includes(p))return null;
  const a=t.match.ball.mesh.position,b=at(p);
  if(t.side*b.x>legalDepth(t.opponents,t.side,a.x)+CONFIG.match.lineTolerance)return null;
  const x=b.x-a.x,z=b.z-a.z,d=Math.hypot(x,z);
  return d>0 ? {x:x/d,z:z/d} : null;
}

// Ручная команда замещает автоматическое открывание. При нехватке
// мест сначала отменяем отвлечение, затем подключение защитника.
export function makeRoom(t,p) {
  if(t.shortRunner===p)t.shortRunner=t.shortTarget=null;
  if(t.link?.runner===t.runner || t.link?.runner===p || t._thirdArm)t.link=t._thirdArm=null;
  t.runner=t.runnerTarget=null;
  if(t.thirdMan===p)t.thirdMan=t.thirdManTarget=null;
  if(t.overlapper===p)t.overlapper=t.overlapTarget=null;
  if(t.decoy===p)t.decoy=t.decoyTarget=null;
  const max=t.runLimit();
  if(t.decoy && t.runBudget().inSpace>=max)t.decoy=t.decoyTarget=null;
  if(t.overlapper && t.runBudget().inSpace>=max)t.overlapper=t.overlapTarget=null;
  if(t.thirdMan && t.runBudget().inSpace>=max)t.thirdMan=t.thirdManTarget=null;
  t.boxRuns.delete(p);
  t.angles.delete(p);
}

export function requestSupport(m,{kind,aim}) {
  const owner=m.controlled;
  if(!ownerHasBall(m,owner) || (kind!=='run' && kind!=='short'))return null;
  const t=owner.team,b=at(owner),s=t.side;
  const A=CONFIG.ai,C=A.combo.request,deep=kind==='run';
  const line=legalDepth(t.opponents,s,m.ball.mesh.position.x)+CONFIG.match.lineTolerance;
  const length=aim && Math.hypot(aim.x,aim.z);
  let best=null,spot,high=-Infinity;
  for(const p of t.players) {
    if(p===owner || !active(p) || p===t.receiver || p===t.decoy || s*at(p).x>line)continue;
    if(deep && (p.centreBack || p.ability.traits.screen || (p.inDefence && t.plan==='block') ||
        p.fitness?.reserve<CONFIG.player.fitness.freshRun))continue;
    const dx=at(p).x-b.x,dz=at(p).z-b.z,d=Math.hypot(dx,dz);
    if(d<C.min || d>(deep?C.far:A.attack.offBall.short.maxGap))continue;
    const directed=length>C.dead;
    const dot=directed ? (aim.x*dx+aim.z*dz)/(d*length) : s*dx/d;
    if(directed ? dot<C.cone : deep && s*dx< -C.behind)continue;
    const target=deep ? wallTarget(t,p,owner,C.depth) : nearTarget(t,b,dx,dz,d);
    if(!target || (deep && (target.x-at(p).x)*s<C.step))continue;
    const {free,lane}=corridor(t,b,target);
    const score=dot*(directed?C.aim:C.forward)+(free+lane)*C.space-
      Math.abs(C.ideal-d)*C.distance+(p.ability.move||0);
    if(score>high){high=score;best=p;spot=target;}
  }
  if(!best)return null;
  releaseSupport(t);
  if(deep)makeRoom(t,best);
  else {
    if(t.runner===best)t.runner=t.runnerTarget=null;
    if(t.thirdMan===best)t.thirdMan=t.thirdManTarget=null;
    if(t.overlapper===best)t.overlapper=t.overlapTarget=null;
    if(t.link?.runner===best)t.link=t._thirdArm=null;
    t.boxRuns.delete(best);
    t.angles.delete(best);
  }
  const ttl=deep?C.runTime:C.shortTime;
  if(deep){
    t.runner=best;t.runnerTarget=spot;t.runnerTimer=ttl;
  }else{
    t.shortRunner=best;t.shortTarget=spot;t.shortTimer=ttl;
  }
  t.request={p:best,owner,kind,target:spot,until:m.opening+ttl};
  best.runCd=A.attack.offBall.cooldown*(best.mods?.runCdK??1);
  t.checkCall=0;
  return best;
}
