// Локоть сгибается в системе плеча. Ладонь поворачивается за счёт
// предплечья. Направление жеста задаётся относительно фигуры игрока,
// поэтому доворот груди или наклон при беге не перекидывает руку за спину.
import { Quaternion,Vector3,MathUtils } from 'three';
import { CONFIG } from './config.js';

const parent=new Quaternion(), upper=new Quaternion(), lower=new Quaternion(), turn=new Quaternion();
const across=new Vector3(1,0,0), vertical=new Vector3(0,1,0);
const axis=new Vector3(), upDir=new Vector3();
const {smoothstep,lerp}=MathUtils;

export function pointArm(p,leg,x,y,z,open,bend,roll,weight) {
  if(weight<=0) return;
  const {arm,fore,side}=leg;
  parent.identity();
  for(let o=arm.parent;o && o!==p.model;o=o.parent) parent.premultiply(o.quaternion);
  axis.set(side,0,0);
  upDir.set(x,y,z);
  upper.setFromUnitVectors(axis,upDir.normalize())
    .multiply(turn.setFromAxisAngle(across,-open)).multiply(leg.restArm);
  arm.quaternion.slerp(parent.invert().multiply(upper),weight);
  lower.copy(leg.restArm).invert()
    .multiply(turn.setFromAxisAngle(vertical,-side*bend))
    .multiply(turn.setFromAxisAngle(across,-roll))
    .multiply(leg.restArm).multiply(leg.restFore);
  fore.quaternion.slerp(lower,weight);
  leg.hand.quaternion.slerp(leg.restHand,weight);
}

// В тесноте игрок закрывает внутренний локоть и выставляет дальнюю
// руку для равновесия. Опорный шаг продолжает вести Footwork. Направление
// контакта хранится на поле, смена курса не переворачивает отдачу.
export function shoulderPose(p,dt) {
  const C=CONFIG.player.challenge, b=p.brace, m=p.team.match;
  const t=m.replay.elapsed;
  if(!p.steps?.balance || p.downT>0||p.tackleT>0||p.aerialStrike||p.oneShot||p.cheer) {
    p.brace=null;
    return;
  }
  const age=t-b.time, speed=1-Math.exp(-dt*C.load);
  // При свистке контакт заканчивается, но локоть не распрямляется
  // скачком. В остановленном матче отсчитываем остаток отдачи по шагу.
  const load=m.state==='play' && age<.041;
  const shock=m.state==='play' ? t-b.hit : (b.shock??t-b.hit)+dt;
  b.shock=shock;
  const hit=b.impact*smoothstep(shock,0,C.rise)*(1-smoothstep(shock,C.rise,C.recoil));
  if(shock>C.recoil) b.impact=0;
  b.weight+=((load?b.target:0)-b.weight)*(load?speed:1-Math.exp(-dt*C.recover));
  if(!load && b.weight<.025 && !hit) {p.brace=null;return;}
  if(p.feint || p.steps.kick || p.steps.volley) return;
  const s=Math.sin(p.rot),c=Math.cos(p.rot);
  const across=b.x*c-b.z*s, front=b.x*s+b.z*c;
  b.lean+=(across-b.lean)*speed;
  const power=b.weight, kick=Math.abs(hit);
  const weight=Math.min(1,power+.62*kick), sideways=Math.abs(b.lean);
  // Шаг уже переносит вес по ускорению. На входе гасим лишний
  // завал от виража, оставляя заданный угол плеча над опорой.
  const ride=Math.max(0,Math.sign(b.lean)*p.steps.balance.cut);
  const roll=-(.071*power+.162*hit)*b.lean-weight*p.leanZ*.67+.19*b.lean*ride*weight;
  const pitch=.026*power+.12*front*hit-weight*p.leanX*.62;
  p._applyBone(p._spineBone,0,pitch,roll);
  p._applyBone(p._chestBone,-b.lean*(power*.23+.095*hit),.034*power,.43*roll);
  p._applyBone(p._headBoneLook,b.lean*.16*power,-pitch*.44,-roll*.72);
  for(const l of p.steps.limbs) {
    // Соперник пересекает ось корпуса. Сначала отпускаем один локоть,
    // затем закрываем другой, не перекидывая кисти через грудь за кадр.
    const inside=smoothstep(l.side*b.lean,-.62,.62);
    const guard=weight*(.66+.34*sideways);
    pointArm(p,l,l.side*lerp(.42+.41*kick,.044,inside),
      lerp(-.75+.52*kick,-.94,inside),lerp(.05-.48*front,-.075,inside),
      lerp(.26,-.53,inside),lerp(.85-.44*kick,1.86,inside),lerp(-.16,-.51,inside),
      lerp(guard*.93,1-(1-guard)**3,inside));
  }
}

function regret(p,g,t) {
  const time=CONFIG.signals.regret;
  const m=p.team.match;
  if(t>=time || (m.state!=='restart' && !m.shootout?.result) || p.downT>0) {
    p.gesture=null;
    p.goalReaction=0;
    return;
  }
  const k=smoothstep(t,0,.34)*(1-smoothstep(t,.79,time));
  p.goalReaction=-g.strength*k;
  if(p.oneShot || !p.steps?.balance) return;
  const a=k*g.strength;
  p._applyBone(p._headBoneLook,Math.sin(t*12)*.18*a,.28*a);
  // На промахе в сантиметрах от штанги на миг разводит руки, а затем
  // роняет их. Второе плечо включается с запаздыванием.
  for(const leg of p.steps.limbs) {
    const weight=a*smoothstep(t,leg.side===g.side ? .06 : .17,.42);
    pointArm(p,leg,.76*leg.side,-.23-.35*t,.38,.37,.74,1.17,weight);
  }
}

// Вратарь на линии разводит руки и переносит вес. При разбеге опускает
// кисти, к касанию их полностью ведёт постановка рук на сейве.
// Поднялся после подката, отступил от соперника и повернулся к судье.
export function appeal(p,t) {
  if(!p.steps || p.oneShot)return;
  const look=smoothstep(t,.38,.76)*(1-smoothstep(t,1.12,1.71));
  const lift=smoothstep(t,1.24,1.83)*(1-smoothstep(t,2.09,2.73));
  p._applyBone(p._headBoneLook,Math.sin(6*t)*lift*.16,.38*look);
  p._applyBone(p._chestBone,.091*lift,.15*look);
  for(const leg of p.steps.limbs) {
    const strength=leg.side>0 ? lift : .64*lift;
    pointArm(p,leg,leg.side*.7,-.45,.49,.63,.61,-.9,strength);
  }
  if(lift)p.steps.liftShoulders();
}

export function spotReady(p,r) {
  if(!p.steps || !r || r.type!=='penalty' || r.phase==='dead' || p.oneShot) return;
  const C=CONFIG.match.penalties.waitMotion;
  const w=r.phase==='ready' ? smoothstep(r.t,0,C.open) : 1-smoothstep(r.t,0,C.relax);
  if(!w) return;
  const t=p.team.match.replay.elapsed*C.rate;
  if(p===r.taker) {
    p._applyBone(p._chestBone,.04*Math.cos(t*.55)*w,-.025*w);
    p._applyBone(p._headBoneLook,.07*Math.sin(t*.69)*w,.22*w*smoothstep(Math.sin(t*.51),.18,1));
  } else if(p.isKeeper && p.team!==r.team) {
    const shift=Math.sin(t);
    p._applyBone(p._chestBone,.093*w*shift,.075*w);
    for(const l of p.steps.limbs) {
      const rise=Math.sin(t*1.3+l.side*.38);
      pointArm(p,l,.83*l.side,-.22+rise*.27,.4,.25,.41,-.25,w*.88);
    }
  }
}

// В центре партнёр показывает, куда ему покатить. Первый отвечает
// кивком. Пауза между сигналами длиннее самого жеста.
export function centreReady(p,t) {
  const m=p.team.match,first=p.team.kickPair[0]===p;
  const time=t%5.8, side=p.team.side;
  const go=smoothstep(time,.05,.42)*(1-smoothstep(time,.92,1.38));
  const nod=smoothstep(time,.48,.68)*(1-smoothstep(time,.68,.98));
  const take=p.steps.atCenter;
  if(first) {
    p._applyBone(p._headBoneLook,side*.41*go,-.13*go+.19*nod);
    p._applyBone(p._chestBone,side*.085*go,.055*nod);
  } else {
    p._applyBone(p._headBoneLook,-side*.22*go,.125*nod);
    p._applyBone(p._chestBone,side*.18*go,.095*go,.051*go*side);
  }
  for(const leg of p.steps.limbs) {
    const arm=leg.side;
    const show=!first && arm===side ? go : 0;
    const ease=Math.sin(m.replay.elapsed*1.83+arm+(first ? 1.7:0));
    pointArm(p,leg,arm*(.18+.29*show),-.96+.27*show,.027*ease+.55*show,
      .24+.22*show,.27+.07*ease+.16*show,.11+.62*show,take*(.65+.35*show));
  }
}

export function playerGesture(p) {
  const g=p.gesture;
  if(!g || !p.steps) return;
  const m=p.team.match, t=m.replay.elapsed-g.start, C=CONFIG.signals;
  if(g.kind==='regret') return regret(p,g,t);
  if(t>=C.duration || p.cheer || p.tackleT>0 || p.downT>0 || p.diveT>0 || p.oneShot ||
      p.aerialStrike || p.steps.kick || p.feint || m.state!=='play') {
    p.gesture=null;
    return;
  }
  if(g.end==null && (p.team.receiver || p.isToucher || m.possession!==p.team ||
      m.toucher && m.toucher!==g.carrier || p.group.position.x*p.team.side>p.team.line)) g.end=t;
  const fade=g.end!=null ? smoothstep(t,g.end,g.end+C.vanish) : 0;
  if(fade>=1) { p.gesture=null;return; }
  const w=smoothstep(t,.036,C.raise)*(1-smoothstep(t,C.release,C.duration))*(1-fade);
  const leg=p.steps.limbs[g.side>0 ? 0 : 1];
  const short=g.kind==='short', side=g.side;
  const tip=smoothstep(t,C.raise,C.release);
  const pulse=Math.sin((t-.19)*11);
  // Сначала смотрит через плечо на мяч, затем показывает свободную
  // зону. Партнёр, который пришёл ближе, показывает на газон перед собой.
  const scan=smoothstep(t,0,.115)*(1-smoothstep(t,C.scan,C.release+.11))*(1-fade);
  p._applyBone(p._headBoneLook,side*C.turn*scan,-.047*scan);
  p._applyBone(p._chestBone,side*.14*scan,0);
  if(short) pointArm(p,leg,.56*side,-.63,.58,.39,.35+.13*pulse,.83,w);
  else pointArm(p,leg,side*(.61-.28*tip),.63+.13*pulse-.44*tip,.32+.58*tip,
    .84,.25+.12*pulse,.97,w);
}
