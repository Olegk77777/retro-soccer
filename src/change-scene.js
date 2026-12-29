// Короткий план у средней линии. Цифры на щите и плашка в эфире
// берут номера из фактической пары, включая вратарей.
import {CanvasTexture,SRGBColorSpace,Mesh,BoxGeometry,MeshBasicMaterial,MeshStandardMaterial,Matrix4,Quaternion,Vector3,MathUtils} from 'three';
import {CONFIG} from './config.js';
import {reachWrist} from './keeper-pose.js';
import {pointArm} from './gestures.js';
import {Official} from './officials.js';
import {paintFlag} from './telecast.js';
import {crowdApplause} from './sfx.js';

const {smoothstep}=MathUtils;
const C=CONFIG.match.changes, line=CONFIG.field.width/2;
const near=new Vector3(),far=new Vector3();
const fingers=new Vector3(),inside=new Vector3(),across=new Vector3(),goal=new Vector3();
const basis=new Matrix4(),q=new Quaternion(),pose=new Quaternion();

// Палец смотрит по оси Y кисти. Нормаль ладони задаём отдельно,
// чтобы при касании игроки встречались внутренними сторонами кистей.
function palm(p,arm,k,overhead=false) {
  fingers.normalize();
  inside.normalize();
  across.crossVectors(fingers,inside).normalize();
  inside.crossVectors(across,fingers);
  reachWrist(p,arm,goal,k,overhead);
  pose.setFromRotationMatrix(basis.makeBasis(across,fingers,inside));
  arm.hand.quaternion.slerp(pose.premultiply(arm.fore.getWorldQuaternion(q).invert()),k);
}

const digits=['1111110','0110000','1101101','1111001','0110011','1011011','1011111','1110000','1111111','1111011'];
const bars=[[3,0,5,2],[9,2,2,6],[9,10,2,6],[3,16,5,2],[0,10,2,6],[0,2,2,6],[3,8,5,2]];

function lights(board,outgoing,incoming) {
  const map=board.material[4].map, ctx=map.image.getContext('2d');
  ctx.fillStyle='#0b1214';ctx.fillRect(0,0,640,280);
  ctx.strokeStyle='#606768';ctx.lineWidth=4;ctx.strokeRect(9,9,622,262);
  ctx.strokeStyle='#232d32';ctx.strokeRect(22,22,596,236);
  ctx.fillStyle='#303537';ctx.fillRect(318,24,4,232);
  for(const x of [18,622])for(const y of [18,262]){
    ctx.fillStyle='#c2c7bf';ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();
  }
  for(const [n,number] of [outgoing,incoming].entries()) {
    const label=String(number);
    ctx.shadowColor=n?'#12fa61':'#ff2519';
    for(const [j,ch] of [...label].entries()) {
      for(const [i,[left,top,w,h]] of bars.entries()){
        const lit=digits[ch]?.[i]==='1';
        ctx.fillStyle=lit?(n?'#47ff84':'#ff4841'):'#252d2c';
        ctx.shadowBlur=lit?9:0;
        for(let x=0;x<w;x++)for(let y=0;y<h;y++) {
          ctx.beginPath();
          ctx.arc(49+n*302+(label.length===1?67.5:0)+j*135-(ch==='1'?45:0)+(left+x)*10.5,46+(top+y)*11,4.45,0,Math.PI*2);
          ctx.fill();
        }
      }
    }
  }
  ctx.shadowBlur=0;
  map.needsUpdate=true;
}

export class ChangeScene {
  constructor(m) {
    this.m=m;
    this.cam=this.item=this.cast=null;
    this.el=document.getElementById('switch-call');
    this.el.addEventListener('pointerdown',e=>e.stopPropagation());
    this.el.onclick=()=>{this.skip=true;};
  }

  equip() {
    this.fourth=new Official(this.m.scene,CONFIG.officials.refereeColor);
    this.ref=this.fourth.body;
    const c=document.createElement('canvas');
    c.width=640;c.height=280;
    const map=new CanvasTexture(c);
    map.colorSpace=SRGBColorSpace;
    const face=new MeshBasicMaterial({map,toneMapped:false});
    const shell=new MeshStandardMaterial({color:0x171b20,roughness:.6});
    const board=new Mesh(new BoxGeometry(.88,.385,.058),[shell,shell,shell,shell,face,shell]);
    board.name='Щит четвёртого арбитра';
    this.board=board;
    this.m.scene.add(board);
  }

  clear() {
    if(!this.item)return;
    this.m.controlledMarker.visible=this.wasMarker;
    this.ref.group.visible=this.board.visible=false;
    this.el.hidden=true;
    this.cast=this.item=this.cam=null;
    document.body.classList.remove('substitution');
  }

  start(off,on,minute) {
    const m=this.m;
    if(!this.ref)this.equip();
    this.item={off,on,minute,at:off.group.position.clone(),angle:off.rot};
    this.cast=[...m.roster,on,this.ref];
    this.cam={pos:new Vector3(),look:new Vector3(),fov:32,minAspect:1.24};
    this.wasMarker=m.controlledMarker.visible;
    m.controlledMarker.visible=false;
    this.t=this.lift=this.contact=0;
    this.skip=false;
    m.input.clear();
    this.fourth.face=Math.PI+.03;
    this.ref.reset(1.35,line+.85,this.fourth.face);
    this.ref.scanTarget=new Vector3(0,1.84,line-6);
    this.ref.group.visible=true;
    on.group.visible=true;
    off.reset(-.95,line-1.58,.1);
    on.reset(.01,line+.88,Math.PI+.18);
    this.lookOff=new Vector3();
    this.lookOn=new Vector3();
    off.scanTarget=this.lookOn;
    on.scanTarget=this.lookOff;
    lights(this.board,off.number,on.number);
    paintFlag(this.el.firstElementChild,off.team.data);
    const name=p=>p.number+'  '+p.name;
    this.el.querySelector('small').textContent=minute+'   Замена';
    this.el.querySelector('.leaves').textContent=name(off);
    this.el.querySelector('.enters').textContent=name(on);
    this.el.setAttribute('aria-label','Замена. Уходит '+name(off)+'. Выходит '+name(on)+'. Пропустить');
    this.el.hidden=false;
    document.body.classList.add('substitution');
    crowdApplause(.42,'catch');
  }

  advance(dt) {
    const t=this.t+=dt;
    if(this.m._actionPressed())this.skip=true;
    if(t>=C.footage || this.skip && t>C.skip)return true;
    const {off,on}=this.item;
    const phase=t/C.footage;
    const across=smoothstep(phase,.14,.48), run=smoothstep(phase,.59,1);
    this.contact=smoothstep(phase,.27,.435)*(1-smoothstep(phase,.461,.557));
    this.lift=smoothstep(phase,0,.29)*(1-smoothstep(phase,.84,1));
    this.fourth._animate(dt,this);
    // Входящий ждёт снаружи, пока партнёр не пересечёт бровку.
    const z1=line-1.58+3.48*phase;
    const z2=line+.88-.58*across-2.03*run;
    this.lookOff.set(-.95+1.1*run,1.58,z1-6*run);
    this.lookOn.set(.01-1.1*run,1.57,z2+6*run);
    this.walk(off,dt,z1,.1+.25*this.contact-.58*run);
    this.walk(on,dt,z2,Math.PI+.18+.15*this.contact+.29*run);
    this.cam.look.set(.14-.34*run,1.47+.02*this.lift,line+.33-.44*run);
    this.cam.pos.set(-.98+1.43*phase,1.4+.11*phase,line-5.65+.37*across-.47*run);
    return false;
  }

  walk(p,dt,z,angle) {
    const pos=p.group.position;
    p.vel.set(0,0,(z-pos.z)/dt);
    pos.z=p.shadow.position.z=z;
    p.rot=p.group.rotation.y=angle;
    p._updateAnim(dt,Math.abs(p.vel.z),{exchange:this});
  }

  greet(p) {
    const arm=p.steps.limbs.find(l=>l.side>0);
    pointArm(p,arm,.24,-.87,.47,-.4,.64,-.69,this.contact);
  }

  touch(p) {
    const k=this.contact;
    if(k<=0)return;
    const s=p===this.item.off?1:-1;
    const arm=p.steps.limbs[0];
    fingers.set(.74*s,-.56,.39*s).normalize();
    inside.set(-.47*s,0,.89*s).normalize();
    goal.set(-.47,1.15,line+.15).addScaledVector(fingers,-.065).addScaledVector(inside,p.isKeeper?-.042:-.021);
    palm(p,arm,k);
  }

  raise(ref) {
    for(const arm of ref.steps.limbs)pointArm(ref,arm,arm.side*.33,1,.24,.55,.38,.32,1);
    ref.steps.liftShoulders();
    for(const arm of ref.steps.limbs) {
      fingers.set(0,1,.14);
      inside.set(0,0,1);
      goal.set(1.35-arm.side*.34,2.13+.11*this.lift+.011*Math.sin(this.t*5+arm.side),line+.57);
      palm(ref,arm,1,true);
    }
  }

  // Обе точки берём после интерполяции, чтобы щит не дрожал между шагами.
  draw(reviewing) {
    if(!this.board)return;
    this.board.visible=!!(this.item && !reviewing && this.ref.steps);
    if(!this.board.visible)return;
    const arms=this.ref.steps.limbs;
    arms[0].hand.getWorldPosition(near);
    arms[1].hand.getWorldPosition(far);
    this.board.position.lerpVectors(near,far,.5);
    this.board.position.y+=.213;
    this.board.position.z+=.06;
    this.board.rotation.set(.035,Math.PI,Math.atan2(near.y-far.y,near.distanceTo(far))*arms[0].side);
  }
}
