// Пластика верхового приёма поверх текущего шага. Точка — центр
// летящего мяча в координатах газона. Опора и мах решаются до legIK.
import { Euler, Quaternion, Vector3, MathUtils } from 'three';
const {lerp,clamp}=MathUtils, q=new Quaternion(), e=new Euler(), dest=new Vector3();
const smooth=t=>MathUtils.smoothstep(t,0,1);
function pose(bone,w,x,y=0,z=0) {
  bone.quaternion.slerp(q.setFromEuler(e.set(x,y,z,'YXZ')),w);
}

export class ReceiveMotion {
  constructor() {
    this.anchor=new Vector3();
  }
  body(p,steps,root,body,s,c) {
    const a=p.airPose, pos=p.group.position, scale=p.model.scale;
    const w=a.weight, t=a.hit?a.age:-a.lead;
    const foot=a.part==='foot', thigh=a.part==='thigh', chest=a.part==='chest';
    const leg=foot||thigh, side=a.side;
    const dx=a.x-pos.x,dz=a.z-pos.z;
    // Бедро и стопа уступают по ходу мяча. После контакта держим
    // относительное положение, чтобы не тянуть ногу обратно за спину.
    if(!a.hit || this.pose!==a || !this.contacted) {
      this.bx=clamp((dx*c-dz*s)/scale.x,-.29,.29);
      this.bz=clamp((dx*s+dz*c)/scale.z,-.04,.53);
      this.by=a.y/scale.y;
    }
    if(this.pose!==a)this.planted=false;
    this.pose=a;this.contacted=a.hit;
    const sink=smooth((t+.028)/.152);
    const lift=smooth((t+.195)/.165);
    const turn=a.exit*smooth((t+.093)/.235);
    const bend=chest?clamp((1.335-this.by)*.62,0,.158):0;
    const fold=leg ? .065 : chest ? bend : .048;
    const shift=leg ? -side*.057 : clamp(this.bx*.6,-.112,.112);
    const height=.984-fold-.082*sink+(leg ? .024*lift : 0);
    root.x=lerp(root.x,shift+.051*turn,w);
    root.z=lerp(root.z,(leg?-.02:clamp(this.bz-.252,-.085,.136))-.052*sink,w);
    root.y=lerp(root.y,height,w);
    const roll=leg?side*.095:-.32*shift;
    body.slerp(q.setFromEuler(e.set(.018,.166*turn+(leg?side*.064:0),.53*roll,'YXZ')),w);
    if(chest) {
      // Приподнятая грудь встречает подачу, затем уходит назад и вниз.
      pose(steps.spine,w,.034-.231*sink,.11*turn,roll);
      pose(steps.chest,w,-.087+.16*sink,.43*this.bx+.19*turn,-.18*turn);
      pose(steps.neck,w,-.175+.48*sink,-.14*turn);
      pose(steps.head,w,.09+.14*sink);
    } else if(leg) {
      pose(steps.spine,w,(foot ? .174 : .081)+.105*sink,-.135*side,roll);
      pose(steps.chest,w,.018,.14*side+.2*turn,-.062*side);
      pose(steps.neck,w,.15+.115*lift,-.13*side);
      pose(steps.head,w,.118+.094*sink);
    } else {
      // Лоб принимает мяч на вершине выпрямления. После кивка мягко
      // сгибаются оба колена, взгляд следует за отскоком к газону.
      const nod=smooth((t+.055)/.129);
      pose(steps.spine,w,-.058+.24*nod,.17*turn,roll);
      pose(steps.chest,w,.025+.126*nod,.46*this.bx);
      pose(steps.neck,w,-.237+.46*nod,-.12*turn);
      pose(steps.head,w,-.091+.32*nod);
    }
    this.w=w;this.sink=sink;this.lift=lift;this.turnOut=turn;
    this.leg=leg;this.side=side;
    this.spread=chest ? 1.07 : leg ? .66 : .84;
  }

  foot(p,joint,ankle,pitch,turn,s,c) {
    const a=this.pose, side=joint.side;
    const pos=p.group.position,scale=p.model.scale;
    let w=this.w, down=0, yaw=side*.13;
    if(this.leg && side===this.side) {
      const outside=clamp(side*this.bx,.077,.29);
      if(a.part==='thigh') {
        // Высота колена задаёт дугу голени. Голеностоп остаётся
        // под коленом, носок опущен, колено смотрит на подачу.
        const height=clamp(this.by-.205,.47,.928);
        const lift=clamp(height-joint.b*.82,.176,.587);
        dest.set(side*outside,lift-.139*this.sink,
          clamp(this.bz-.182,.12,.33)-.133*this.sink);
        down=clamp((dest.y-.098)*1.94,0,.72);
        yaw=side*.23;
      } else {
        dest.set(side*outside,clamp(this.by-.063-.128*this.sink,.094,.52),
          clamp(this.bz-.136,.065,.424)-.128*this.sink);
        down=-.12*(1-this.sink);
        yaw=side*(.21+.14*this.lift-.16*this.sink);
      }
      dest.x+=this.turnOut*.092;
      w*=this.lift;
    } else {
      const hold=side!==this.side;
      dest.set(side*(this.leg ? .173 : .216),.085,hold?-.07:.117);
      if(hold && w>.13) {
        if(!this.planted) {
          this.anchor.set(pos.x+dest.x*c*scale.x+dest.z*s*scale.z,0,
            pos.z-dest.x*s*scale.x+dest.z*c*scale.z);
          this.planted=true;
        }
        const dx=this.anchor.x-pos.x,dz=this.anchor.z-pos.z;
        dest.x=side*clamp(side*(dx*c-dz*s)/scale.x,.082,.292);
        dest.z=clamp((dx*s+dz*c)/scale.z,-.29,.24);
      }
      // На бегу сохраняем перестановку ног под корпусом.
      const running=smooth((Math.hypot(p.vel.x,p.vel.z)-1)/5);
      w*=1-running*(this.leg ? .49 : .79);
    }
    ankle.lerp(dest,w);
    this.pitch=lerp(pitch,down,w);
    this.turn=lerp(turn,yaw,w);
    ankle.y=Math.max(ankle.y,.085+.174*Math.max(0,Math.sin(this.pitch)));
    this.hold=w;
  }
}
