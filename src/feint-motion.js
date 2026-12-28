// Короткая перестановка ног поверх шага. У поля +X направлен к воротам,
// у фигуры локальный +X — влево. Сторону обмана сохраняем на поле.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';

const { clamp, lerp } = MathUtils;
const smooth = u => MathUtils.smoothstep(u,0,1);
const pulse = (t,a,b,c,d) => smooth((t-a)/(b-a))*(1-smooth((t-c)/(d-c)));
const e = new Euler(), q = new Quaternion(), boot = new Vector3();
function pose(bone,x,y,z,w) {
  bone.quaternion.slerp(q.setFromEuler(e.set(x,y,z,'YXZ')),w);
}

export class FeintMotion {
  constructor() {
    this.anchor = new Vector3();
  }

  // Плечо опережает таз, затем опора принимает вес и выталкивает игрока.
  // Бег под движением идёт непрерывно, в том числе при смене решения.
  body(p,steps,root,body,s,c) {
    const f=p.feint, u=(f.dur-f.t)/f.dur;
    const cut=f.kind==='croq', spin=f.kind==='roul', dummy=f.kind==='fake';
    const past=f.kind==='past', step=f.kind==='step';
    const side=cut ? f.side : dummy ? -f.foot : spin ? -f.side :
      Math.sign(f.fake.x*f.course.z-f.fake.z*f.course.x) || -f.side;
    const w=pulse(u,0,past ? .15 : .26,past ? .39 : .65,past ? .67 : 1);
    const change=smooth((u-(step ? .36 : .22))/(spin ? .54 : cut ? .54 : .49));
    const bluff=1-change;
    const kick=dummy ? pulse(u,0,.28,.36,.68) : 0;
    const across=f.go.x*f.course.z-f.go.z*f.course.x;
    const send=spin ? -.59*side : past && !f.via ? -.46*side :
      !past && Math.abs(across)>.3 ? Math.sign(across) : -side;
    // Направление бега принимается сразу. Плечи при новом вводе
    // догоняют его за несколько кадров без скачка через всю стойку.
    this.exit=this.move===f ? lerp(this.exit,send,.33) : send;
    this.move=f;
    const shift=lerp(side,this.exit,change)*(spin ? .58 : dummy ? .76 : cut ? .81 : 1);
    const press=pulse(u,.03,.29,.43,.79);
    const twist=spin ? .39*side*Math.sin(u*Math.PI*2) : -.18*shift-.37*side*kick;
    const pitch=.139+.093*press+.081*change-.12*kick;
    const roll=-(.27+.081*bluff)*shift;
    root.x=lerp(root.x,(spin ? .045 : .104)*shift,w);
    root.z=lerp(root.z,.028*change-.033*bluff,w);
    root.y=lerp(root.y,.927-.092*press-.034*kick,w);
    body.slerp(q.setFromEuler(e.set(.045,twist,-.045*shift,'YXZ')),w);
    pose(steps.spine,pitch,.22*shift,roll*.72,w);
    pose(steps.chest,.05,.25*shift+.22*side*kick,roll*.28,w);
    pose(steps.neck,-pitch*.66,-.23*shift,-roll*.64,w);
    const b=p.team.match.ball.mesh.position, a=p.group.position;
    this.bx=((b.x-a.x)*c-(b.z-a.z)*s)/p.model.scale.x;
    this.bz=((b.z-a.z)*c+(b.x-a.x)*s)/p.model.scale.z;
    this.u=u;
    this.w=w;
    this.side=side;
    this.drive=shift;
    this.swing=kick;
    this.open=press;
  }

  foot(p,leg,ankle,pitch,turn,s,c) {
    const f=p.feint, side=leg.side, u=this.u;
    const plant=side===this.side;
    const pos=p.group.position, scale=p.model.scale;
    let w=this.w, x=side*.19, y=.085, z=.04, aim=side*.15, down=0;
    let fix=0;
    if (f.kind==='croq') {
      // Внутренней стороной одной стопы к другой. На внешнем краю
      // движения первая нога коротко упирается в газон.
      const sweep=plant ? 1-smooth((u-.235)/.15) : pulse(u,.19,.39,.47,.64);
      aim+=side*.63*sweep;
      x=lerp(side*.275,this.bx+side*.039,sweep);
      z=lerp(plant ? -.04 : .07,this.bz-.12,sweep);
      y+=.046*sweep+.107*(plant ? smooth((u-.6)/.22) : pulse(u,.5,.68,.73,.98));
      if (plant) {
        w=pulse(u,0,.16,.52,.88);
        fix=pulse(u,.36,.43,.52,.69);
      } else {
        fix=pulse(u,0,.10,.16,.30);
        w*=1-smooth((u-.55)/.43);
      }
    } else if (f.kind==='step') {
      if (plant) {
        const around=smooth((u-.11)/.52), lift=pulse(u,0,.19,.32,.65);
        x=lerp(this.bx-side*.10,side*.36,around);
        z=lerp(this.bz-.145,.117,around)+lift*.072;
        y+=.265*lift+.041*(1-around);
        down=-.18*lift;
        aim+=side*(.56*around-.31);
        fix=pulse(u,.59,.66,.72,.91);
      } else {
        fix=pulse(u,0,.18,.39,.62);
        w*=1-smooth((u-.43)/.33);
      }
    } else if (f.kind==='fake') {
      if (plant) fix=pulse(u,0,.17,.44,.64);
      else {
        const stop=pulse(u,.27,.54,.61,.85);
        x=side*(.17+.10*stop);
        y+=.39*this.swing+.081*stop;
        z=-.42*this.swing+Math.min(.31,this.bz-.19)*stop;
        down=1.16*this.swing+.14*stop;
        aim+=side*.51*stop;
      }
    } else if (f.kind==='roul') {
      const sole=plant ? pulse(u,0,.14,.27,.51) : pulse(u,.36,.56,.7,.94);
      x=side*.187+clamp(this.bx-side*.18,-.135,.135)*sole;
      z=lerp(-.073,clamp(this.bz-.11,-.24,.29),sole);
      y+=.234*sole;
      down=-.077*sole;
      aim+=side*.41*sole;
      fix=plant ? pulse(u,.46,.54,.6,.69) : pulse(u,.05,.12,.19,.28);
    } else {
      if (side===f.foot) {
        const tap=1-smooth((u-.11)/.24);
        z=.45*tap-.19*(1-tap);
        x=side*.12+.12*this.side*tap;
        y+=.106*tap;
        down=.25*tap;
      }
      w*=1-smooth((u-.14)/.25);
    }
    // Положение опорной стопы на поле не вращается за тазом.
    if (fix>0) {
      if (this.last!==f || this.planted!==side) {
        this.anchor.set(pos.x+x*c*scale.x+z*s*scale.z,0,pos.z-x*s*scale.x+z*c*scale.z);
        this.yaw=aim+p.group.rotation.y;
        this.last=f;
        this.planted=side;
      }
      const dx=this.anchor.x-pos.x,dz=this.anchor.z-pos.z;
      x=lerp(x,(dx*c-dz*s)/scale.x,fix);
      z=lerp(z,(dx*s+dz*c)/scale.z,fix);
      const delta=this.yaw-p.group.rotation.y-aim;
      aim+=clamp(Math.atan2(Math.sin(delta),Math.cos(delta)),-.51,.51)*fix;
    }
    boot.set(side*clamp(side*x,.035,.39),y,clamp(z,-.43,.46));
    ankle.lerp(boot,w);
    this.pitch=lerp(pitch,down,w);
    this.turn=lerp(turn,aim,w);
    // Держим подошву над сферой при обходе сверху. В крокете стопа
    // встречает бок мяча и не уходит внутрь, даже в конце смены курса.
    const gapX=ankle.x-this.bx, gapZ=ankle.z-this.bz;
    const sx=Math.sin(this.turn),sz=Math.cos(this.turn);
    const a=clamp(-gapX*sx-gapZ*sz,.015,.18);
    const r=.145, dy=ankle.y-.17-a*Math.sin(this.pitch);
    const dx=gapX+sx*a,dz=gapZ+sz*a;
    const space=r*r-dx*dx-dz*dz;
    if (space>dy*dy) {
      if (dy>0 || f.kind==='roul' || f.kind==='step') ankle.y+=Math.sqrt(space)-dy;
      else {
        const k=Math.min(1,Math.sqrt(r*r-dy*dy)/Math.max(.03,Math.hypot(dx,dz))-1);
        ankle.x+=dx*k;
        ankle.z+=dz*k;
      }
    }
    this.hold=w;
  }
}

// Только защитник, который действительно поддался на обман. На первом шаге
// ставит ногу шире, затем возвращает плечи к мячу до конца ускорения ИИ.
export function wrongFoot(bite,s,c,steps,root) {
  const u=1-bite.t/bite.dur;
  const lunge=pulse(u,0,.22,.33,.75);
  const across=(bite.x*c-bite.z*s)*lunge;
  root.x+=.056*across;
  root.y-=.057*lunge;
  steps.spine.quaternion.multiply(q.setFromEuler(e.set(.145*lunge,0,-.21*across)));
  steps.neck.quaternion.multiply(q.setFromEuler(e.set(-.075*lunge,0,.12*across)));
  return across;
}
