// Силовой удар с лёта. Время берём у клипа, высоту и сторону — у того же
// замыкания, которое ждёт мяч. Отпускание кнопки лишь фиксирует силу.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { CONFIG } from './config.js';

const { clamp, lerp }=MathUtils;
const smooth=u=>MathUtils.smoothstep(u,0,1);
const q=new Quaternion(), e=new Euler(), toe=new Vector3();
const swing=(bone,w,x,y,z)=>bone.quaternion.slerp(q.setFromEuler(e.set(x,y,z,'YXZ')),w);

const down=new Vector3(0,-1,0), xAxis=new Vector3(1,0,0), yAxis=new Vector3(0,1,0);
const shoe=new Vector3(), dir=new Vector3(), flexion=new Quaternion(), hinge=new Quaternion();
const flip=new Quaternion(0,0,1,0);

export class VolleyMotion {
  constructor(strike,side) {
    this.strike=strike;
    this.side=side;
    this.high=strike.clipName==='knee_l' || strike.clipName==='knee_r';
    this.spot=new Vector3();
    this.plant=new Vector3();
    this.hit=new Vector3();
    this.contact=new Vector3();
    this.ballAtHit=new Vector3();
    this.point=new Vector3();
    this.exit=new Vector3();
    this.anchor=new Vector3();
    this.w=this.arm=0;
    this.age=-1;
  }

  // Только для состоявшегося удара. Между проверкой касания и отрисовкой
  // игрок успевает сдвинуться или повернуться. На этот шаг фиксируем
  // бутсу на ближней поверхности мяча в координатах поля.
  finish(ball) {
    const b=ball.mesh.position;
    const gap=this.ready ? this.contact.subVectors(this.point,b).length() : 0;
    if (gap>.001) this.contact.multiplyScalar(CONFIG.ball.radius*.87/gap);
    else this.contact.copy(ball.vel).normalize().multiplyScalar(-CONFIG.ball.radius*.87);
    this.contact.add(b);
    this.ballAtHit.copy(b);
    this.exit.copy(ball.vel).setY(0).normalize();
    this.struck=true;
  }

  // До встречи с мячом ногой управляет клип. Как только исход решён,
  // разгибание и приземление идут по игровому времени. Даже у очень
  // быстрой подачи не возвращаемся в хвост старого вратарского удара.
  advance(p,dt) {
    const clip=p.oneShot && p.currentName===this.strike.clipName;
    if (p.downT>0 || p.tackleT>0 || p.diveT>0 || p.steps.kick ||
        (p.oneShot && !clip) || (p.aerialStrike && p.aerialStrike!==this.strike)) return false;
    if (p.aerialStrike===this.strike) return !!clip;
    if (this.age<0) {
      if (!this.w) return false;
      this.age=0;
      this.release=this.w;
    } else this.age+=dt;
    if (clip && this.age>=.10) p.endOneShot(0);
    return this.age<.315;
  }

  pose(p,steps,root,body) {
    const a=this.strike, side=this.side, live=this.age<0;
    const phase=live ? Math.min(0,p.oneShot.time-a.clipHit) : 0;
    const follow=live ? 0 : this.age/.315;
    const w=live ? smooth((phase+.245)/.168) : this.release*(1-smooth((follow-.39)/.61));
    // В точности та же кость и тот же кадр, что используются арбитром
    // замыканий. Снимаем до изменений таза и ног, в мировых координатах.
    const leg=steps.limbs[side===1 ? 0 : 1];
    const spot=this.spot;
    if (live) {
      const src=this.high ? leg.lower : leg.toe;
      src.getWorldPosition(this.point);
      this.ready=true;
      p.group.worldToLocal(spot.copy(this.point)).divide(p.model.scale);
      this.hit.copy(spot);
    } else {
      spot.copy(this.hit);
      if (this.struck) {
        p.group.worldToLocal(toe.copy(this.contact)).divide(p.model.scale);
        spot.lerp(toe,1-smooth(follow/.76));
      }
    }
    if (!w) return false;
    const power=a.charge ?? (a.aiVel ? a.aiVel.length()/CONFIG.shot.powerMax : 1);
    const force=smooth((power-.21)/.82);
    const high=this.high ? 1 : .42;
    const coil=1-smooth((phase+.104)/.135);
    const drive=smooth((phase+.19)/.18);
    const through=smooth(follow/.45), land=smooth((follow-.29)/.65);
    const extend=smooth((phase+.135)/.115);
    const arm=live ? Math.min(this.arm+.21,smooth((phase+.238)/.161))
      : (1-smooth((follow-.29)/.69));
    const sweep=through*(1-land);
    // Пока мяч летит к нам, опорная стопа и таз начинают разворот
    // в сторону удара. Ориентация группы для управления остаётся прежней.
    const yaw=p.group.rotation.y, s=Math.sin(yaw), c=Math.cos(yaw);
    if (this.angle==null) {
      const aim=a.aiVel ? Math.atan2(a.aiVel.x,a.aiVel.z) :
        Math.atan2(p.team.attackGoalX-p.group.position.x,-p.group.position.z);
      this.angle=clamp(Math.atan2(Math.sin(aim-yaw),Math.cos(aim-yaw)),-1.6,1.6);
    }
    const cross=smooth((-side*this.angle-.1)/1.35);
    const prepare=smooth((phase+.20)/.15);
    const lean=side*(.25+.58*force)*(.55+.45*high)*(.49+.51*prepare)*(1-.65*land);
    const pitch=.112+.22*drive-.177*high*force+.18*sweep;
    if (live) this.lastYaw=yaw;
    const diff=this.lastYaw-yaw;
    const turnBack=clamp(Math.atan2(Math.sin(diff),Math.cos(diff)),-1.3,1.3);
    const turn=(side*(.26*coil-.235*drive-.25*through)+.21*this.angle*prepare+
      .63*turnBack*(1-land))*(1-.61*land);
    const weight=.079+.115*high*force;
    // У низкого волея прежний клип поднимал игрока целиком к мячу.
    // Компенсируем подъём тазом и опорной стопой. Бьющая нога сама
    // дотягивается до прежней точки, оставляем лёгкий подскок на выходе.
    this.settle=this.high ? 0 : p.group.position.y/p.model.scale.y*(1-.14*sweep);
    const depth=this.high ? .521+.007*force : .135;
    root.set(-side*weight*(1-.45*land),.929-.04*force-.036*coil+.023*sweep-this.settle,
      -.052-depth*(.56+.44*prepare)+.061*sweep+(depth+.052)*land);
    body.setFromEuler(e.set(-.05-.12*prepare*high,turn,.47*lean,'YXZ'));
    steps.hips.position.lerp(toe.copy(root).applyQuaternion(steps.up).multiplyScalar(100),w);
    steps.hips.quaternion.slerp(q.copy(steps.up).multiply(body),w);
    swing(steps.spine,w,pitch*.67+.085*high*drive,side*(.21-.38*through),.36*lean);
    steps.mid.quaternion.slerp(steps.midRest,w);
    swing(steps.chest,w,pitch*.41,-side*(.33*coil-.24*through),.245*lean);
    swing(steps.neck,w,.13-.64*pitch,-turn*.68,-.72*lean);
    swing(steps.head,w,.065,-.19*side*drive,-.09*lean);
    this.w=w;
    this.force=force;
    this.lift=high;
    this.extend=extend;
    this.prepare=prepare;
    this.cross=cross;
    this.turn=turn;
    this.sweep=sweep;
    // До встречи бедро уже наверху, но стопа ещё снаружи. Подводим
    // её к мячу с ускорением и гасим скорость за точкой касания.
    const left=live ? clamp((a.hitAt-a.t-.004)/.091,0,1) : 0;
    this.open=smooth((phase+.128)/.074)*Math.sin(left*Math.PI/2)*high;
    this.whip=(1-(1-Math.min(1,follow/.43))**2)*(1-land);
    this.land=land;
    this.arm=arm;
    this.across=smooth((follow+.03)/.68);
    // Ставим опорную чуть впереди, пока центр тяжести догоняет её.
    // После контакта пятка отрывается вокруг носка, затем идёт шаг.
    this.plant.set(-side*(.136+.065*force),.085+.091*sweep*force-this.settle,.04-(this.high ? .32 : .10)*(.47+.53*prepare)-.076*through);
    const press=smooth((phase+.112)/.071)*(1-smooth((follow-.15)/.34));
    if (!this.fixed && press>0) {
      this.fixed=true;
      this.yaw=yaw;
      this.anchor.copy(this.plant).multiply(p.model.scale);
      p.group.localToWorld(this.anchor);
      const ahead=Math.min(.079,.20/Math.max(1,p.vel.length()));
      this.anchor.addScaledVector(p.vel,ahead);
    }
    this.out=this.exit.x*s+this.exit.z*c;
    this.acrossGoal=-side*(this.exit.x*c-this.exit.z*s);
    this.pivot=0;
    if (press) {
      const dx=this.anchor.x-p.group.position.x, dz=this.anchor.z-p.group.position.z;
      const angle=this.yaw-yaw;
      this.pivot=clamp(Math.atan2(Math.sin(angle),Math.cos(angle)),-.62,.62)*press;
      this.plant.x=lerp(this.plant.x,(dx*c-dz*s)/p.model.scale.x,press);
      this.plant.z=lerp(this.plant.z,(dx*s+dz*c)/p.model.scale.z,press);
    }
    return true;
  }

  // Считаем цель для носка. В длину второго звена входит и бутса.
  // Поэтому ось колена и положение стопы согласованы даже у пояса.
  kickLeg(leg,root,body) {
    const {side,force:F,lift:high,land,extend:reach,whip,open,w}=this;
    dir.copy(this.spot);
    dir.x+=side*((.145+.25*F)*open-(.11+.37*F+.13*this.acrossGoal)*whip);
    dir.y+=(.128+.19*(1-high)+.042*F)*this.sweep-.174*open;
    dir.z+=(.127+.135*this.out)*whip-.061*open;
    dir.lerp(toe.set(side*.14,.012-this.settle,.295),land);

    // В плоскости сгиба ноль направлен вниз. Сначала совмещаем ось
    // бутсы с голенью, затем вытягиваем носок вдоль удара.
    const pitch=(.45+.31*F)*(.69+.31*reach)*(1-land);
    shoe.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(leg.flat);
    q.setFromAxisAngle(yAxis,-Math.atan2(shoe.x,shoe.z));
    flexion.setFromAxisAngle(xAxis,pitch).multiply(q);
    shoe.applyQuaternion(flexion);
    const offset=Math.atan2(shoe.z,leg.b-shoe.y);
    const upper=leg.a, lower=Math.hypot(leg.b-shoe.y,shoe.z);
    dir.sub(root).applyQuaternion(q.copy(body).invert());
    dir.addScaledVector(leg.upper.position,-.01);
    const length=dir.length();
    const through=whip*(1-land);
    const d=clamp(lerp(length,upper+lower-.008,through*(.62+.35*F)),.52,upper+lower-.006);
    const thigh=Math.acos(clamp((d*d+upper*upper-lower*lower)/(2*upper*d),-1,1));
    const knee=Math.acos(clamp((d*d-upper*upper-lower*lower)/(2*upper*lower),-1,1))+offset;
    // Вместе с тазом переносим привычную ось сгиба на направление
    // выноса ноги. Угол в колене один, голень вбок не вращается.
    const spread=side*(.17+.23*high+.24*F*high+.025*this.cross)*(1-land);
    hinge.setFromUnitVectors(down,dir.normalize())
      .multiply(q.setFromAxisAngle(yAxis,spread))
      .multiply(q.setFromAxisAngle(xAxis,-thigh));
    q.setFromEuler(e.set(-.24-.54*this.prepare,side*.24,side*(.19+.28*this.prepare),'YXZ'));
    leg.upper.quaternion.slerp(q.slerp(hinge,reach).multiply(flip),w);
    leg.lower.quaternion.slerp(q.setFromAxisAngle(xAxis,-lerp(1.71,knee,reach)),w);
    leg.foot.quaternion.slerp(q.copy(flip).multiply(flexion).multiply(leg.flat),w);
    leg.toe.quaternion.slerp(leg.toeFlat,w);
  }
}
