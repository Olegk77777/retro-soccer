// Живая обложка. Герои пары разминаются у центрального круга, камера чуть
// покачивается. Матч при этом стоит. Места, позы и часы подменяются только
// на время кадра, restore возвращает всё до следующего шага.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const ahead=new THREE.Vector3(), to=new THREE.Vector3(), spot=new THREE.Vector3();
const turn=new THREE.Quaternion(), rest=new THREE.Quaternion(), world=new THREE.Quaternion();

// Всё, что кинескоп добавляет к чистому кадру. Без выпуклости стекла
// не нужен и запас растра по краям.
const TUBE=['uScanline','uNoise','uCurvature','uOverscan','uVignette','uJitter','uDotCrawl','uInterlace','uPersist','uMatte','uSmear'];
const LENS=[...TUBE,'uBloom','uExposure'];

// Клип разминки читаем напрямую, мимо аниматора игрока. Иначе минута в меню
// сдвинула бы фазу стойки, с которой футболист начнёт матч.
class Stance {
  constructor(player) {
    this.p=player;
    const clip=player.actions.idle.getClip();
    this.length=clip.duration;
    this.tracks=[];
    const joints=new Map();
    for(const track of clip.tracks){
      const dot=track.name.lastIndexOf('.'),key=track.name.slice(dot+1);
      const joint=player.model.getObjectByName(track.name.slice(0,dot));
      if(!joint || key==='scale')continue;
      this.tracks.push({joint,key,at:track.createInterpolant()});
      if(!joints.has(joint))joints.set(joint,{joint,v:new THREE.Vector3(),q:new THREE.Quaternion()});
    }
    this.joints=[...joints.values()];
    this.neck=player.model.getObjectByName('mixamorigNeck');
    this.head=player.model.getObjectByName('mixamorigHead');
    this.place=new THREE.Vector3();
    this.angles=new THREE.Euler();
    this.shade=new THREE.Vector3();
  }

  show(x,z,yaw,t,eye,attention) {
    const {p}=this,root=p.group;
    this.place.copy(root.position);
    this.angles.copy(root.rotation);
    this.shade.copy(p.shadow.position);
    this.aim=p.scanTarget;
    root.position.set(x,0,z);
    root.rotation.set(0,yaw,0);
    p.shadow.position.set(x,this.shade.y,z);
    p.scanTarget=eye;
    for(const {joint,v,q} of this.joints){v.copy(joint.position);q.copy(joint.quaternion);}
    for(const {joint,key,at} of this.tracks)joint[key].fromArray(at.evaluate(t%this.length));
    root.updateMatrixWorld(true);
    this.face(this.neck,eye,attention*.45);
    this.face(this.head,eye,attention);
  }

  // Поворачиваем лицо к объективу на долю угла. Остаток движения головы
  // остаётся от клипа, поэтому взгляд живой, без стеклянной неподвижности.
  face(bone,eye,weight) {
    bone.getWorldQuaternion(world);
    bone.getWorldPosition(spot);
    ahead.set(0,0,1).applyQuaternion(world);
    to.subVectors(eye,spot).normalize();
    turn.setFromUnitVectors(ahead,to);
    turn.slerpQuaternions(rest.identity(),turn,weight);
    world.premultiply(turn);
    bone.parent.getWorldQuaternion(rest).invert();
    bone.quaternion.multiplyQuaternions(rest,world);
    bone.updateMatrixWorld(true);
  }

  restore() {
    const {p}=this,root=p.group;
    for(const {joint,v,q} of this.joints){joint.position.copy(v);joint.quaternion.copy(q);}
    root.position.copy(this.place);
    root.rotation.copy(this.angles);
    p.shadow.position.copy(this.shade);
    p.scanTarget=this.aim;
    root.updateMatrixWorld(true);
  }
}

export class CoverScene {
  constructor(match) {
    this.m=match;
    this.eye=new THREE.Vector3();
    this.turn=new THREE.Quaternion();
    this.cast=match.teams.map(team=>new Stance(
      team.players.find(p=>p.number===team.data.cover)||team.players[team.players.length-1]));
    const stars=this.cast.map(s=>s.p), crew=match.officials;
    this.extras=[...match.roster,crew.referee.body,...crew.lines.map(l=>l.body),match.changes.ref]
      .filter(p=>p && !stars.includes(p));
    this.hidden=[];
  }

  // Кадр зависит только от времени и пропорций экрана. Картинка в меню
  // чистая, строки и шум кинескопа начинаются вместе с матчем.
  show(camera,look,t,crt,light) {
    const C=CONFIG.cover,aspect=camera.aspect,V=aspect<1?C.tall:C.wide,m=this.m;
    const U=crt.material.uniforms;
    this.lens=LENS.map(key=>U[key].value);
    for(const key of TUBE)U[key].value=0;
    U.uOverscan.value=2;
    U.uBloom.value*=C.bloom;
    // Снимаем людей, а не поле: под мачтами белая форма иначе выгорает.
    U.uExposure.value*=C.exposure[light.mode] ?? 1;
    this.showing=true;
    this.eye.copy(camera.position);
    this.turn.copy(camera.quaternion);
    this.fov=camera.fov;
    this.clock=m.replay.elapsed;
    m.replay.elapsed+=t;
    for(const p of this.extras)if(p.group.visible){
      p.group.visible=false;
      this.hidden.push(p);
    }
    const [px,pz,side]=C.place[light.mode]||C.place.day;
    const cos=Math.cos(side),sin=Math.sin(side);
    const field=(x,z)=>[px+x*cos+z*sin,pz-x*sin+z*cos];
    // На узком широком экране отступаем, чтобы оба вошли над подписями.
    const [a,b]=C.heroes,x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
    const w=2*Math.PI*t/C.drift.time;
    const back=V.distance*Math.max(1,V.aspect/aspect);
    const [cx,cz]=field(x+C.drift.x*Math.sin(w),z+back),[ax,az]=field(x,z);
    camera.position.set(cx,V.height+C.drift.y*Math.sin(w*1.37),cz);
    camera.fov=V.fov;
    camera.updateProjectionMatrix();
    look.set(ax,V.aim,az);
    camera.lookAt(look);
    const half=Math.tan(V.fov*Math.PI/360);
    camera.rotateY(Math.atan(V.right*half*aspect));
    camera.rotateX(-Math.atan(V.up*half));
    camera.updateMatrixWorld();
    for(const [i,stance] of this.cast.entries()){
      const [hx,hz,yaw]=C.heroes[i];
      stance.show(...field(hx,hz),yaw+side,t*C.pace[i]+C.phase[i],camera.position,
        C.attention*(.5+.5*Math.sin(t*.37+i*2.6))**.5);
    }
    look.set(0,0,-back).applyMatrix4(camera.matrixWorld);
  }

  restore(camera,crt) {
    if(!this.showing)return;
    this.showing=false;
    for(const [i,key] of LENS.entries())crt.material.uniforms[key].value=this.lens[i];
    for(const stance of this.cast)stance.restore();
    for(const p of this.hidden)p.group.visible=true;
    this.hidden.length=0;
    this.m.replay.elapsed=this.clock;
    camera.position.copy(this.eye);
    camera.quaternion.copy(this.turn);
    camera.fov=this.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
