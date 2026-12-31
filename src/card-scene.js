// Короткая перебивка при остановке. Арбитр и игрок остаются на поле.
// Решение, карточка в руке и плашка в эфире читают одну запись протокола.
import * as THREE from 'three';
import {CONFIG} from './config.js';
import {pointArm} from './gestures.js';
import {paintFlag} from './telecast.js';

const C=CONFIG.match.discipline;
const {smoothstep,clamp}=THREE.MathUtils;
const still={x:0,z:0};
const reasons={
  danger:'Опасный подкат сзади',chance:'Срыв выхода один на один',
  late:'Запоздалый подкат',rear:'Подкат сзади',reckless:'Грубая игра',repeat:'Систематические нарушения',
};

export class CardScene {
  constructor(match) {
    this.m=match;
    this.ref=match.officials.referee;
    this.mesh=new THREE.Mesh(new THREE.BoxGeometry(.103,.146,.003),
      new THREE.MeshBasicMaterial({color:0xffdd0d,toneMapped:false}));
    this.mesh.name='Карточка судьи';
    this.mesh.visible=false;
    match.scene.add(this.mesh);
    this.el=document.getElementById('ref-call');
    this.el.onclick=()=>{this.skip=true;};
    this.hand=new THREE.Vector3();
    this.dir=new THREE.Vector3();
    this.mark=new THREE.Vector3();
    this.eyes=new THREE.Vector3();
    this.cam=this.entry=null;
  }

  clear() {
    this.entry=this.cam=null;
    this.ref.body.scanTarget=null;
    this.mesh.visible=false;
    this.el.hidden=true;
    document.body.classList.remove('booking');
  }

  // Сначала выбираем сторону, с которой ничья спина не перекроет руку.
  start(entry) {
    const m=this.m, ref=this.ref,p=entry.player;
    const {length:L,width:W}=CONFIG.field;
    this.entry=entry;
    this.skip=this.red=false;
    this.t=0;
    const pos=p.group.position;
    const x=clamp(pos.x,3-L/2,L/2-3), z=clamp(pos.z,3-W/2,W/2-3);
    let best=Infinity,angle=0;
    for(let n=0;n<16;n++) {
      const a=n*Math.PI/8,s=Math.sin(a),c=Math.cos(a);
      let cost=.09*(1-c);
      for(const q of m.allPlayers) {
        if(q===p) continue;
        const dx=q.group.position.x-x,dz=q.group.position.z-z;
        const depth=dx*s+dz*c,across=dx*c-dz*s+.68;
        const nearRef=Math.hypot(depth,across+.68);
        cost+=30*Math.max(0,(q.downT>0 ? 2.12 : 1.17)-nearRef);
        if(depth>-1 && depth<4.7)
          cost+=Math.max(0,1.96-.26*depth-Math.abs(across))**2;
      }
      if(cost<best){best=cost;angle=a;}
    }
    const s=Math.sin(angle),c=Math.cos(angle);
    this.angle=angle;
    const a=x-.68*c,b=z+.68*s;
    this.base=new THREE.Vector3(a,1.47,b);
    this.cam={pos:new THREE.Vector3(),look:this.base.clone(),fov:32,minAspect:1.04};
    m.officials.clear();
    ref.face=angle+1.09;
    ref.body.reset(a-.68*c,b+.68*s,ref.face);
    ref.vel.set(0,0,0);
    ref.place(a-.68*c,b+.68*s);
    ref.body.group.rotation.y=ref.face;
    ref.body.scanTarget=this.mark.set(x,1.69,z);
    ref.target.copy(ref.body.group.position);
    p.reset(x,z,angle-1.08);
    p.scanTarget=this.eyes.copy(ref.body.group.position);
    this.eyes.y=1.7;
    this.face=angle-1.08;
    this.time=C.duration+(entry.kind==='second'?C.second:0);
    this.wasMarker=m.controlledMarker.visible;
    m.controlledMarker.visible=false;
    m.input.clear();
    const [flag,name]=this.el.children;
    paintFlag(flag,m.teams[entry.side].data);
    name.textContent=entry.minute+'  '+(p.number??'')+'  '+(p.name||m.teams[entry.side].data.name);
    this.el.hidden=false;
    this.caption(entry.kind==='red');
    document.body.classList.add('booking');
  }

  caption(red) {
    this.red=red;
    this.el.dataset.card=red?'red':'yellow';
    this.mesh.material.color.set(red?0xff2312:0xffe527);
    const second=this.entry.kind==='second';
    this.el.lastElementChild.textContent=second ? (red?'Удаление':'Вторая жёлтая') : reasons[this.entry.reason];
    // В турнире карточка может стоить следующей игры.
    const {side,player,kind}=this.entry;
    if((red || !second) && this.m.cup?.misses?.(side,player.number,red?'red':kind)) {
      const miss=document.createElement('small');
      miss.textContent='Пропустит следующий матч';
      this.el.lastElementChild.append(miss);
    }
    this.el.setAttribute('aria-label',(red?'Красная':'Жёлтая')+' карточка. '+this.el.textContent+'. Пропустить');
  }

  step(dt) {
    const m=this.m,book=m.book;
    if(!this.entry) {
      if(!book.pending.length) return false;
      this.start(book.issue(m));
    }
    const entry=this.entry,p=entry.player;
    this.t+=dt;
    const t=this.t;
    if(m._actionPressed()) this.skip=true;
    if(t>=this.time || this.skip && t>C.skip) {
      p.goalReaction=0;
      p.scanTarget=null;
      m.controlledMarker.visible=this.wasMarker;
      this.clear();
      m.input.clear();
      if(p.sentOff) m.dismiss(p);
      if(m.fixture.abandoned) {m.fullTime();return true;}
      const r=m.restart;
      m.officials.signal(r.type,r.team.side,r.x,r.z);
      return book.pending.length>0;
    }
    const second=entry.kind==='second';
    if(second && !this.red && t>=C.second) this.caption(true);
    const local=second&&this.red?t-C.second:t;
    const end=second&&!this.red?C.second:C.duration;
    this.lift=smoothstep(local,.15,.58)*(1-smoothstep(local,end-.54,end-.13));
    this.ref._animate(dt,this);
    // Задний план живёт своим темпом. Сбитый успевает закончить
    // падение и подняться, остальные смотрят, кому покажут карточку.
    for(const q of m.allPlayers) {
      if(q===p) continue;
      const a=q.group.position, dx=this.base.x-a.x, dz=this.base.z-a.z;
      q.aiUpdate(dt,still,dx*dx+dz*dz<16*16 ? {face:Math.atan2(dx,dz)} : {});
    }
    // Небольшое движение несогласия, затем игрок опускает руки.
    const response=smoothstep(t,.38,.88)*(1-smoothstep(t,1.24,1.92));
    this.appeal=response;
    p.goalReaction=-.65*response;
    p.aiUpdate(dt,still,{face:this.face-.09*response,booking:this});
    const d=4.63-.54*smoothstep(t,0,this.time),a=this.angle+.058*Math.sin(1.8*t);
    this.cam.pos.set(this.base.x+d*Math.sin(a),1.28+.07*this.lift,this.base.z+d*Math.cos(a));
    this.cam.look.y=this.base.y+.19*this.lift;
    return true;
  }

  raise(ref) {
    const arm=ref.steps.limbs[0];
    const a=this.lift;
    pointArm(ref,arm,arm.side*(.24+.046*Math.sin(this.t*4)),1,.14,.58,.086,.26,a);
    pointArm(ref,ref.steps.limbs[1],-.18,-.49,1,.46,.21,.35,.52*a);
    ref.steps.liftShoulders();
  }

  react(p) {
    for(const arm of p.steps.limbs) {
      const a=arm.side>0 ? .88 : .68;
      pointArm(p,arm,arm.side*.65,-.53,.64,.55,.79,-.78,this.appeal*a);
    }
    p.steps.head.rotation.y+=.145*this.appeal*Math.sin(12*this.t);
  }

  // После интерполяции костей, ещё до отрисовки. Нижняя кромка остаётся
  // в пальцах в том числе на промежуточных кадрах дисплея 120 Гц.
  draw(reviewing) {
    const rig=this.ref.body.steps;
    this.mesh.visible=!!(this.entry && !reviewing && rig && this.lift>.07);
    if(!this.mesh.visible) return;
    const arm=rig.limbs[0];
    arm.hand.getWorldPosition(this.hand);
    this.dir.setFromMatrixPosition(arm.fore.matrixWorld).sub(this.hand).normalize();
    this.mesh.position.copy(this.hand).addScaledVector(this.dir,-.144);
    this.mesh.rotation.set(-.11,this.angle+.39,.18-.48*(1-this.lift),'YXZ');
  }
}
