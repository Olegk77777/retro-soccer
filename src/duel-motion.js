// Совместная борьба за мяч поверх рабочего шага. Оси в системе
// футболиста, +X влево, +Z вперёд. В полёте опора ног выключена.
import {Vector3,Quaternion,Euler,MathUtils} from 'three';
import {CONFIG} from './config.js';
import {Support} from './balance.js';

const {smoothstep,clamp}=MathUtils;
const q=new Quaternion(),e=new Euler(),sideAxis=new Vector3(),arm=new Quaternion(),
  fore=new Quaternion(),parent=new Quaternion(),u=new Vector3(),v=new Vector3();

// Удар головой без соперника. Прыжок, дуга и кивок те же, что в борьбе.
// Клип играет невидимо: по его кадру арбитр замыканий находит точку встречи,
// и к этому мигу мы подводим лоб.
export class Header {
  constructor(p,strike) {
    this.strike=strike;
    this.point=new Vector3();
    this.aim=new Vector3();
    this.shift=new Vector3();
    // Толкается нога, которая стоит на земле, вторая уходит коленом вперёд.
    this.inside=Math.cos(2*Math.PI*p.steps.phase)>0 ? -1 : 1;
    this.drive=clamp(.34+p.vel.length()/11,0,.95);
    this.edge=this.press=0;
    const W=CONFIG.player.aerial.contest.whip;
    this.takeoff=this.landing=W.hop; // с до верхней точки и до земли
    this.size=W.low;
    this.live=1;
    this.t=-1;
  }

  mark(p) {
    if(p.aerialStrike!==this.strike)return;
    p.steps.head.getWorldPosition(this.point);
    this.ready=true;
    // В такт касания мяч подтянется к этой точке, но не дойдёт до неё.
    const ball=p.team?.match?.ball;
    this.aim.copy(this.point);
    if(ball)this.aim.add(u.subVectors(ball.mesh.position,this.point).clampLength(0,CONFIG.player.aerial.contest.whip.short));
  }

  finish(p,ball) {
    const turn=Math.atan2(ball.vel.x,ball.vel.z)-p.rot;
    this.turn=Math.atan2(Math.sin(turn),Math.cos(turn));
    this.t=this.contact=-CONFIG.player.aerial.contest.whip.meet;
    this.result='won';
  }

  advance(p,dt) {
    if(p.downT>0 || p.tackleT>0 || p.diveT>0 || p.duel || p.steps.kick ||
      (p.oneShot && p.currentName!=='header'))return false;
    const C=CONFIG.player.aerial, W=C.contest.whip, s=this.strike;
    if(p.jumpT>0 && this.t<0) {
      const ease=Math.min(1,dt*C.sync.servo);
      this.takeoff+=Math.max(0,p.jumpRise-this.takeoff)*ease;
      this.landing=p.jumpFall;
      this.size+=(clamp(p.jumpHeight/C.jumpHeight,W.low,1)-this.size)*ease;
    }
    if(p.aerialStrike===s) {
      // Касание назначает прогноз или кадр клипа, что наступит раньше.
      // Микшер в этом такте ещё не шагнул.
      const clip=p.oneShot, frame=clip ? (s.clipHit-clip.time)/Math.max(.1,clip.timeScale)-dt : 1;
      const left=Math.min(s.hitAt-s.t,frame);
      this.t=-W.meet-Math.max(0,left);
      return true;
    }
    p.endOneShot(0);
    this.t+=dt;
    // Мяч забрали раньше толчка: возвращаемся к бегу, а не прыгаем за пустотой.
    if(!this.result && this.t+this.takeoff<0)this.live-=dt/W.hop;
    return this.live>0 && this.t<this.landing+C.contest.recovery;
  }

  // Мяч ложится на лоб. Поправку вводим на взлёте, иначе на толчке
  // корпус уходил бы от собственных ног.
  align(p,steps) {
    const C=CONFIG.player.aerial.contest, t=this.t+C.whip.meet;
    if(this.ready && p.aerialStrike===this.strike) {
      steps.head.updateWorldMatrix(true,false);
      steps.head.localToWorld(u.set(0,9.8,0));
      v.copy(this.aim).sub(u);
      const s=Math.sin(p.rot),c=Math.cos(p.rot),r=C.radius+CONFIG.ball.radius,k=p.model.scale;
      this.shift.set((v.x*c-v.z*s)/k.x,(v.y-.4*r)/k.y,(v.x*s+v.z*c-.9*r)/k.z).clampLength(0,C.whip.reach);
    }
    return smoothstep(t,-.15,0)*(1-smoothstep(t,.06,.27));
  }
}

function bend(bone,w,x,y=0,z=0) {
  bone.quaternion.slerp(q.setFromEuler(e.set(x,y,z,'YXZ')),w);
}

// Внутренний локоть прижат к рёбрам. Внешняя рука даёт мах
// и раскрывается для равновесия при падении на одну ногу.
function elbow(leg,p,w,swing,brace,recover) {
  const {side,shoulder}=leg;
  shoulder.quaternion.slerp(leg.restShoulder,w);
  parent.identity();
  for(let o=leg.arm.parent;o && o!==p.model;o=o.parent)parent.premultiply(o.quaternion);
  if(brace) {
    u.set(.115*side,-.92,-.35+.46*swing);
    v.set(-.28*side,-.24+.82*swing,.86);
  } else {
    u.set(side*(.37+.45*swing+.46*recover),-.86+.83*swing+.22*recover,-.47+.34*swing);
    v.set(side*(.16+.36*recover),-.52+1.02*swing-.19*recover,.89-.23*recover);
  }
  u.normalize();v.normalize();
  arm.setFromUnitVectors(sideAxis.set(side,0,0),u).multiply(leg.restArm);
  fore.setFromUnitVectors(u,v).multiply(arm).multiply(leg.restFore);
  leg.arm.quaternion.slerp(q.copy(parent).invert().multiply(arm),w);
  leg.fore.quaternion.slerp(q.copy(arm).invert().multiply(fore),w);
  leg.hand.quaternion.slerp(q.setFromEuler(e.set(.14*side,.11*side,.06)).multiply(leg.restHand),w);
}

export function duelPose(p,d,steps,root,body,ankle,legIK) {
  const t=d.t,side=d.inside;
  if(d.withdraw)return;
  // У пары в борьбе эти сроки держит сам прыжок игрока.
  const launch=t+(d.takeoff??p.jumpRise),land=t-(d.landing??p.jumpFall);
  const w=smoothstep(launch,-.19,-.032)*(1-smoothstep(land,.054,CONFIG.player.aerial.contest.recovery))*(d.live??1);
  if(w<=0)return;
  // С низким мячом обходимся подскоком: меньше присед, ноги ближе к земле.
  const size=d.size??1;
  const push=smoothstep(launch,-.075,.023);
  const air=smoothstep(launch,-.02,.125)*(1-smoothstep(land,-.184,-.014));
  const sink=smoothstep(land,-.025,.067)*(1-smoothstep(land,.074,.20))*size;
  const impact=d.result ? smoothstep(t-d.contact,0,.123) : 0;
  const lost=d.result==='lost' ? smoothstep(t-d.contact,.002,.088) : 0;
  const win=d.result==='won' ? impact : 0;
  const nod=smoothstep(t,-.087,.025)*(1-.82*lost)*(1-.61*smoothstep(t,.123,.336));
  const load=(1-push)*(.4+.6*size);
  const ready=smoothstep(launch,-.04,.12)*(1-nod);
  // Удар головой бьёт всё тело. В верхней точке грудь раскрыта, пятки сзади,
  // затем корпус складывается, а ноги идут мячу навстречу.
  const C=CONFIG.player.aerial.contest.whip;
  const snap=smoothstep(t,-.07,.045)*(1-.7*lost)*(1-.7*smoothstep(t,.13,.31));
  const arch=smoothstep(launch,-.03,.09)*(1-smoothstep(t,-.07,.045));
  const spine=C.fold*snap-C.arch*arch, chest=C.close*snap-C.open*arch;
  const drive=Math.min(1,d.drive+(d.braced ? .12 : 0));
  const swing=smoothstep(launch,-.11,.13-.064*drive)*(1-smoothstep(t,-.14+.11*drive,.09+.057*drive))*(1-.45*snap);
  const follow=clamp(d.turn||0,-1.75,1.75)*impact;
  const look=smoothstep(t,.08,.28);
  // Уступивший подбирает подбородок и уходит от встречного кивка.
  const lean=side*(.065*load+air*(.097+.03*d.edge)-(.084+.064*d.press)*lost);
  const turn=side*(.13*load-.10*ready+.16*win-.18*lost)+.23*follow;
  const recoil=lost*(1-.64*look);
  root.set(side*(.021*d.press-.068*lost),.969-.128*load-.164*sink+.022*push,
    -.041*load-.057*sink-.04*recoil);
  // Лоб остаётся на прежнем пути, вместо него ходит таз. Иначе прогиб
  // решал бы, кто первым достал мяч.
  root.z-=C.waist*spine+C.neck*(spine+chest);
  root.y+=C.rise*arch*arch;
  body.setFromEuler(e.set(.048+.067*load,-.62*turn,-.31*lean,'YXZ'));
  steps.hips.position.lerp(u.copy(root).applyQuaternion(steps.up).multiplyScalar(100),w);
  steps.hips.quaternion.slerp(q.copy(steps.up).multiply(body),w);
  bend(steps.spine,w,.126*load-(.062+.05*drive)*ready+.11*nod+.164*sink-.106*recoil+spine,turn,-.66*lean);
  steps.mid.quaternion.slerp(steps.midRest,w);
  bend(steps.chest,w,-.069*ready+.117*nod+.081*win-.035*recoil+chest,.8*turn+.14*follow,-.56*lean);
  bend(steps.neck,w,-.253-.089*load+.386*nod+.091*win+.17*sink+.13*lost-.8*(spine+chest),-.21*side+.29*turn+.22*follow,-.26*lean);
  bend(steps.head,w,-.125+.31*nod+.11*win+.18*look,-.112*side+.27*turn+.29*follow);
  if(d.align) {
    root.addScaledVector(d.shift,d.align(p,steps));
    steps.hips.position.lerp(u.copy(root).applyQuaternion(steps.up).multiplyScalar(100),w);
  }
  const hang=air*(.3+.7*size);
  for(const leg of steps.limbs) {
    const lead=leg.side!==side;
    const knee=lead ? hang*(.46+.64*drive) : hang*(.64-.28*drive);
    const step=lead ? .08+.072*drive : -.14;
    ankle.set(leg.side*(.135+.04*sink+.031*air),
      .085+knee*(lead ? .316 : .283),
      step+(lead ? -.215+.313*drive : -.27)*hang+(lead ? -.04 : .032)*sink);
    ankle.y+=hang*(C.heel*arch*(lead ? 1-.5*drive : 1)-.05*snap);
    ankle.z+=hang*(C.kick*snap-C.back*arch);
    // Сначала землю встречает маховая нога. Пока колено
    // амортизирует удар, бутса держит свою точку на газоне.
    const plant=lead ? land : land-.048;
    const lift=lead ? launch+.045 : launch;
    const firm=lift<=0 || plant>=0;
    ankle.y+=.078*(1-smoothstep(plant,-.092,.004))*smoothstep(launch,-.018,.026)*(lead ? 0 : 1);
    let toe=leg.side*.107;
    if(w>.4) {
      leg.support?.reset();
      if(!d.feet)d.feet=[new Support(),new Support()];
      const foot=d.feet[lead?0:1];
      leg.onGrass=firm;
      if(firm)toe=foot.place(p,ankle,Math.sin(p.rot),Math.cos(p.rot),toe,0,leg.side);
      else foot.reset();
    }
    legIK(leg,ankle,(lead ? .39 : .73)*hang,toe,w,.014,.07,0,leg.side*.06);
    elbow(leg,p,w,swing*(lead ? .58+.42*drive : 1),!lead,sink+.71*lost);
  }
}
