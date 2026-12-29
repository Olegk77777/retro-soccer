// Локоть сгибается в системе плеча. Ладонь поворачивается за счёт
// предплечья. Направление жеста задаётся относительно фигуры игрока,
// поэтому доворот груди или наклон при беге не перекидывает руку за спину.
import { Quaternion,Vector3,MathUtils } from 'three';
import { CONFIG } from './config.js';

const parent=new Quaternion(), upper=new Quaternion(), lower=new Quaternion(), turn=new Quaternion();
const across=new Vector3(1,0,0), vertical=new Vector3(0,1,0);
const axis=new Vector3(), upDir=new Vector3();
const {smoothstep}=MathUtils;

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

function regret(p,g,t) {
  const time=CONFIG.signals.regret;
  if(t>=time || p.team.match.state!=='restart' || p.downT>0) {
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
