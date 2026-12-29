// Виртуальная камера для просмотра на паузе. В одном кольце живут матч,
// автоматический повтор гола и ручная перемотка. Короткий фрагмент
// прошедшего тайма читаем с тем же шагом и той же камерой.
import { CONFIG } from './config.js';
import { filmFov } from './broadcast.js';
import { direct,frameAt } from './replay-director.js';

const RAD=Math.PI/180;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const views=[
  {label:'БРОВКА', bearing:-24, pitch:12, range:11, fov:24},
  {label:'ГАЗОН', bearing:38, pitch:2, range:6, fov:31},
  {label:'С ТОРЦА', bearing:85, pitch:18, range:19, fov:31},
  {label:'СВЕРХУ', bearing:0, pitch:77, range:38, fov:44},
  {label:'ТВ', bearing:0, pitch:0, range:10, tv:true},
  {label:'КИНО',shot:'auto'},
  {label:'ТРИБУНА',shot:'stand'},
  {label:'КРАН',shot:'crane'},
  {label:'С УГЛА',shot:'corner'},
];
const programme=['stand','crane','corner'];
const cinema=views.findIndex(v=>v.shot==='auto');

// Чтение позы в движке ткани и волос при первом вызове запоминает живую
// позу. Сохраняем и её на случай, если открыт уже идущий повтор гола.
function keepMotion(motion,key) {
  if(!motion) return;
  const pose=motion.pose.slice(), flag=motion[key], live=motion.live.slice();
  return ()=>{
    motion.pose.set(pose);
    motion[key]=flag;
    motion.live.set(live);
  };
}

function keepPlayer(p) {
  const visible=p.group.visible;
  const group=p.group.position.clone(), rotation=p.group.rotation.clone(), shade=p.shadow.position.clone();
  const joints=p.poseBlend?.bones.map(b=>[b,b.position.clone(),b.quaternion.clone()]);
  const {cheer,replayEffort,replayFocus,replayReaction}=p;
  const cloth=keepMotion(p.cloth,'rewound'), hair=keepMotion(p.hair?.motion,'inReplay');
  return ()=>{
    p.group.visible=visible;
    p.group.position.copy(group);
    p.group.rotation.copy(rotation);
    p.shadow.position.copy(shade);
    if (p.cheer!==cheer) p.setCheer(cheer);
    p.replayEffort=replayEffort;
    p.replayFocus=replayFocus;
    p.replayReaction=replayReaction;
    if (joints) for(const [bone,pos,q] of joints) {
      bone.position.copy(pos);
      bone.quaternion.copy(q);
    }
    cloth?.();
    hair?.();
  };
}

function keepScene(m,camera,look) {
  const r=m.replay, b=m.ball, {playing,playTime}=r;
  const pos=b.mesh.position.clone(), q=b.mesh.quaternion.clone(), scale=b.mesh.scale.clone();
  const lift=b.mount.position.y, glow=b.mesh.material.emissive.clone(), dent=b.dent.clone();
  const marker=m.controlledMarker.visible, land=b.mark.visible, bump=b.mesh.material.bumpScale;
  const cast=new Set(r.players);
  if(m.changes) for(const p of m.changes.extras()) cast.add(p);
  const players=Array.from(cast,keepPlayer);
  const nets=r.nets.map(({panel:p})=>[p,p.deformed,p.positions.slice()]);
  const {fov}=camera, eye=camera.position.clone(), direction=camera.quaternion.clone(), aim=look.clone();
  return ()=>{
    m.reviewCast=null;
    r.playing=playing;
    r.playTime=playTime;
    b.mesh.position.copy(pos);
    b.mesh.quaternion.copy(q);
    b.mesh.scale.copy(scale);
    b.mount.position.y=lift;
    b.dent.copy(dent);
    b.mesh.material.emissive.copy(glow);
    b.mesh.material.bumpScale=bump;
    m.controlledMarker.visible=marker;
    b.mark.visible=land;
    b.updateShadow(m.scene.userData.light.sun);
    for(const f of players) f();
    for(const [panel,deformed,positions] of nets) {
      if (!panel.deformed && !deformed) continue;
      panel.deformed=deformed;
      panel.positions.set(positions);
      panel.positionsChanged();
    }
    camera.fov=fov;
    camera.position.copy(eye);
    camera.quaternion.copy(direction);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    look.copy(aim);
  };
}

export class ReviewView {
  constructor(match,crt) {
    this.match=match;
    this.r=match.replay;
    this.crt=crt;
    this.active=false;
    this.cues=[];
    this.ballInFrame=this.r.ball.mesh.position.clone();
    this.speeds=[.25,.5,1];
    this.speed=1;
    this.shot={};
  }

  get available() {
    const r=this.match.replay;
    return r.count>=r.rate*.5 || r.highlights.clips.length>0;
  }

  prepare(tape=this.match.replay,angle=0) {
    const r=this.r=tape;
    this.active=true;
    this.play=true;
    this.from=0;
    this.to=r.count-1;
    this.pos=tape===this.match.replay
      ? Math.max(0,r.goalFrame>=0 ? r.goalFrame-2.3*r.rate : this.to-5*r.rate) : 0;
    this.side=r.data[r._at(this.to)]<0 ? -1 : 1;
    this.cues=[];
    // Между свистком и вводом в игру записи нет. На этой границе
    // нужен монтажный стык без пролёта через всё поле.
    this.starts=new Int32Array(r.count);
    this.ends=new Int32Array(r.count);
    for(let i=1;i<=this.to;i++) {
      const j=r._at(i)/r.stride;
      this.starts[i]=r.sampleTime[j]-r.sampleTime[r._at(i-1)/r.stride]>2/r.rate ? i : this.starts[i-1];
      const beat=r.beats[j];
      if(beat && this.starts[i]!==i) this.cues.push(i-1+beat);
    }
    this.ends[this.to]=this.to;
    for(let i=this.to-1;i>=0;i--) this.ends[i]=this.starts[i+1]===i+1 ? i : this.ends[i+1];
    this.angle(angle);
  }

  angle(index) {
    this.index=(index+views.length)%views.length;
    this.view=views[this.index];
    this.pan=null;
    const {bearing=0,pitch=0,range=22}=this.view;
    this.yaw=bearing*RAD*this.side;
    this.elevation=pitch*RAD;
    this.distance=range;
    this.station=null;
    this.swipe=0;
    if(this.view.tv) {
      const rig=this.match.scene.userData.cameraCrew;
      this.cameraAt(rig.select(this.r));
    } else this.crt.cut();
  }

  cameraAt(number) {
    const cams=this.match.scene.userData.cameraCrew.cameras;
    this.channel=(number+cams.length)%cams.length;
    this.station=cams[this.channel];
    this.crt.cut();
  }

  orbit(dx,dy) {
    if(this.view.tv) {
      this.swipe+=dx;
      if(Math.abs(this.swipe)>.2) {
        this.cameraAt(this.channel+Math.sign(this.swipe));
        this.swipe=0;
      }
      return;
    }
    this.yaw-=dx*4;
    this.elevation=clamp(this.elevation+dy*2.5,this.view.shot?-.88:-.12,1.55);
  }

  zoom(k) { this.distance=clamp(this.distance*k,2.2,49); }

  // Используется и для одиночного шага в 1/60 с, и для перехода на
  // внеочередной кадр касания, который обычный ползунок мог бы пропустить.
  seek(where) {
    this.pos=clamp(where,this.from,this.to);
    this.play=false;
    this.crt.cut();
  }

  // В отчёте зритель сначала видит комбинацию. Если он сам выбрал
  // ракурс, сохраняем его при переходе к следующему эпизоду.
  startAngle() {return this.fromReport?cinema:0;}

  playbackRate() {
    if(this.speed<this.speeds.length)return this.speeds[this.speed];
    const peak=this.r.goalFrame;
    if(peak<0)return 1;
    const time=(this.pos-peak)/this.r.rate;
    const k=clamp(Math.min((time+1.2)/.78,(1.1-time)/.78),0,1);
    return 1-.53*k*k*(3-2*k);
  }

  // В каждый момент берём одну и ту же точку пути, в том числе при
  // произвольном переходе ползунком. Перестраиваем только при смене
  // сцены или размеров окна, а не при каждом движении пальца.
  wide(camera,look,start,end) {
    const aspect=camera.aspect, top=this.headroom??.73,bottom=this.clearance??.57;
    if(!this.pan || this.pan.first!==start || this.pan.aspect!==aspect ||
       this.pan.top!==top || this.pan.bottom!==bottom) {
      const style=this.view.shot==='auto'?programme[(this.item||0)%programme.length]:this.view.shot;
      this.pan=direct(this.r,{first:start,last:end,aspect,top,bottom,style});
      Object.assign(this.pan,{aspect,top,bottom,style});
    }
    const f=frameAt(this.pan,this.pos,this.shot),eye=camera.position;
    look.set(f.x,f.y,f.z);
    eye.set(f.ex,f.ey,f.ez);
    const zoom=this.distance/22;
    if(this.yaw || this.elevation) {
      const x=f.ex-f.x,y=f.ey-f.y,z=f.ez-f.z,d=Math.hypot(x,y,z);
      const yaw=Math.atan2(x,z)+this.yaw,angle=clamp(Math.asin(y/d)+this.elevation,.13,1.51);
      const radius=d*Math.cos(angle);
      eye.set(f.x+radius*Math.sin(yaw),f.y+d*Math.sin(angle),f.z+radius*Math.cos(yaw));
      eye.y=Math.max(eye.y,3,.78*(Math.abs(eye.x)-CONFIG.field.length/2),.78*(Math.abs(eye.z)-CONFIG.field.width/2));
    }
    if(zoom<1 || this.yaw || this.elevation) {
      const follow=clamp(Math.max(1-zoom,.52*Math.abs(this.yaw),Math.abs(this.elevation)),0,1);
      look.lerp(this.r.ball.mesh.position,follow);
    }
    camera.fov=Math.atan(f.lens*zoom)*2/RAD;
    camera.updateProjectionMatrix();
    camera.lookAt(look);
    camera.updateMatrixWorld();
  }

  show(camera,look,dt) {
    const r=this.r;
    this.undo??=keepScene(this.match,camera,look);
    this.drawing=true;
    if(this.play) {
      this.pos=Math.min(this.to,this.pos+dt*r.rate*this.playbackRate());
      if(this.pos===this.to) this.play=false;
    }
    // Свет, лица и движение трибун в любом режиме смотрят на часы матча.
    this.match.replay.playing=true;
    if(this.match.changes) {
      // На одной позиции в разных таймах могли играть разные люди.
      // Скрываем также обе фигуры у бровки при входе из паузы замены.
      const current=this.match.replay.players;
      const cast=this.match.reviewCast=r.players;
      if(this.match.changes.cam) for(const p of this.match.changes.cast) p.group.visible=false;
      for(let i=0;i<current.length;i++) {
        if(current[i]!==cast[i]) current[i].group.visible=false;
        cast[i].group.visible=true;
      }
    }
    r.ball.mark.visible=false;
    this.match.controlledMarker.visible=false;
    const current=Math.floor(this.pos);
    const end=this.ends[current], start=this.starts[current];
    r._showFrame(0,{pos:Math.min(end,this.pos),to:end});
    this.match.replay.playTime=r.playTime;
    if(this.section!==start) this.crt.cut();
    this.section=start;
    if(this.view.shot)return this.wide(camera,look,start,end);

    // Симметричное окно вокруг мяча гасит дрожание при ведении.
    // Результат не зависит от скорости и направления перемотки.
    const ball=r.ball.mesh.position;
    const width=this.index===3 ? 12 : this.view.tv ? 7 : 5;
    let x=0,z=0,y=0,sum=0;
    for(let i=Math.max(start,current-width);i<=Math.min(end,current+width+1);i++) {
      const w=Math.max(0,1-Math.abs(i-this.pos)/(width+1)), at=r._at(i);
      x+=w*r.data[at];
      y+=w*r.data[at+1];
      z+=w*r.data[at+2];
      sum+=w;
    }
    // На треноге двигается объектив. Размер футболиста в кадре
    // задаём полем зрения, сама камера остаётся на площадке оператора.
    const tv=this.station;
    if(tv) camera.position.set(tv.cx,tv.cy,tv.cz);
    let d=this.distance, fov=filmFov(this.view,camera.aspect);
    const half=tv ? .21*Math.max(4.5,d)*Math.max(1,.68/camera.aspect)
      : d*Math.tan(fov*RAD*.5);
    const margin=half*Math.min(1,camera.aspect)*.26;
    look.set(ball.x+clamp(x/sum-ball.x,-margin,margin),
      ball.y+clamp(Math.max(this.index===1 ? .72 : .97,y/sum+.15)-ball.y,-.3*half,.43*half),
      ball.z+clamp(z/sum-ball.z,-margin,margin));
    if(tv) {
      d=camera.position.distanceTo(look);
      fov=Math.atan2(half,d)*2/RAD;
    } else {
      const radius=d*Math.cos(this.elevation);
      const fx=CONFIG.field.length/2, fz=CONFIG.field.width/2;
      const cx=look.x+radius*Math.sin(this.yaw), cz=look.z+radius*Math.cos(this.yaw);
      // Огибаем рекламные щиты, ограждение и нижний ярус трибун.
      const outside=Math.max(Math.abs(cx)-fx,Math.abs(cz)-fz,0);
      const cy=Math.max(.32,look.y+d*Math.sin(this.elevation),.82*(outside-1.2));
      camera.position.set(cx,cy,cz);
    }
    camera.fov=fov;
    camera.updateProjectionMatrix();
    camera.lookAt(look);
    camera.updateMatrixWorld();
    // Крупное приближение на телефоне. Нижняя граница кадра проходит
    // по верху пульта, с запасом в один радиус мяча и просвет над шкалой.
    const disc=this.ballInFrame.copy(ball);
    disc.y+=r.ball.mount.position.y;
    disc.applyMatrix4(camera.matrixWorldInverse);
    const radiusY=CONFIG.ball.radius*r.ball.mesh.scale.y;
    const slope=Math.tan(fov*RAD*.5);
    const limit=-slope*(this.clearance ?? .78);
    const bottom=(disc.y-radiusY)/-disc.z;
    if (bottom<limit) {
      camera.rotateX(Math.atan(bottom)-Math.atan(limit));
      camera.updateMatrixWorld();
      camera.getWorldDirection(look).multiplyScalar(d).add(camera.position);
    }
  }

  restore() {
    if(this.drawing) this.undo();
    this.drawing=false;
  }
}
