// Живая обложка. Герои пары стоят у центрального круга, камера чуть
// покачивается. Матч при этом стоит. Места, позы и часы подменяются только
// на время кадра, restore возвращает всё до следующего шага.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { twinName } from './mirror.js';

const UP=new THREE.Vector3(0,1,0), FRONT=new THREE.Vector3(0,0,1);
const ahead=new THREE.Vector3(), to=new THREE.Vector3(), spot=new THREE.Vector3(), size=new THREE.Vector3();
const turn=new THREE.Quaternion(), rest=new THREE.Quaternion(), world=new THREE.Quaternion();
const flip=new THREE.Matrix4().makeScale(-1,1,1);
const base=new THREE.Matrix4(), rig=new THREE.Matrix4(), goal=new THREE.Matrix4();
const hip=new THREE.Vector3(), knee=new THREE.Vector3(), foot=new THREE.Vector3(), axis=new THREE.Vector3();
const {smoothstep}=THREE.MathUtils;

// Всё, что кинескоп добавляет к чистому кадру. Без выпуклости стекла
// не нужен и запас растра по краям.
const TUBE=['uScanline','uNoise','uCurvature','uOverscan','uVignette','uJitter','uDotCrawl','uInterlace','uPersist','uMatte','uSmear'];
const LENS=[...TUBE,'uBloom','uExposure'];

// Клип стойки читаем напрямую, мимо аниматора игрока. Иначе минута в меню
// сдвинула бы фазу стойки, с которой футболист начнёт матч.
class Stance {
  constructor(player,mirrored) {
    this.p=player;
    const clip=player.actions.idle.getClip();
    this.length=clip.duration;
    this.tracks=[];
    // Шею, голову и грудь поворачиваем сами, их тоже надо вернуть на место.
    const joints=new Map(),keep=joint=>{
      if(joint && !joints.has(joint))joints.set(joint,{joint,v:new THREE.Vector3(),q:new THREE.Quaternion(),moves:false,plays:false});
      return joint;
    };
    const find=name=>keep(player.model.getObjectByName('mixamorig'+name));
    [this.neck,this.head,this.chest,this.left,this.right,this.hips,this.waist]=
      ['Neck','Head','Spine1','LeftArm','RightArm','Hips','Spine'].map(find);
    // Опорная нога правая, свободная левая. У зеркального героя наоборот.
    this.legs=['Right','Left'].map(side=>({bones:['UpLeg','Leg','Foot'].map(name=>find(side+name)),
      at:new THREE.Vector3(),q:new THREE.Quaternion()}));
    this.stands=this.legs.every(leg=>leg.bones.every(Boolean));
    for(const track of clip.tracks){
      const dot=track.name.lastIndexOf('.'),key=track.name.slice(dot+1);
      const joint=player.model.getObjectByName(track.name.slice(0,dot));
      if(!joint || key==='scale')continue;
      this.tracks.push({joint,key,at:track.createInterpolant()});
      const own=joints.get(keep(joint));
      own.plays=true;
      if(key==='position')own.moves=true;
    }
    this.joints=[...joints.values()];
    this.place=new THREE.Vector3();
    this.angles=new THREE.Euler();
    this.shade=new THREE.Vector3();
    this.sight=new THREE.Vector3();
    if(mirrored){
      // Родители идут раньше детей. Кость без своей дорожки только
      // продолжает цепочку.
      this.bones=[];
      const known=new Map();
      player.model.getObjectByName('mixamorigHips').traverse(joint=>{
        if(!joint.isBone && !joints.has(joint))return;
        const bone={joint,moves:joints.get(joint)?.moves,parent:known.get(joint.parent),
          seen:new THREE.Matrix4(),built:new THREE.Matrix4()};
        known.set(joint,bone);
        this.bones.push(bone);
      });
      for(const bone of this.bones)if(joints.get(bone.joint)?.plays)
        bone.twin=this.bones.find(b=>b.joint.name===twinName(bone.joint.name));
    }
  }

  // at задаёт место в клипе, breath наклон груди, head и eyes поворот
  // головы и глаз в сторону от объектива.
  show(x,z,yaw,at,breath,eye,head,eyes) {
    const {p}=this,root=p.group,C=CONFIG.cover;
    this.place.copy(root.position);
    this.angles.copy(root.rotation);
    this.shade.copy(p.shadow.position);
    this.aim=p.scanTarget;
    root.position.set(x,0,z);
    root.rotation.set(0,yaw,0);
    p.shadow.position.set(x,this.shade.y,z);
    for(const {joint,v,q} of this.joints){v.copy(joint.position);q.copy(joint.quaternion);}
    for(const {joint,key,at:value} of this.tracks)joint[key].fromArray(value.evaluate(at%this.length));
    this.chest?.rotateX(breath);
    root.updateMatrixWorld(true);
    if(this.stands)this.settle(C.weight);
    this.lower(this.left,-C.arms[0]);
    this.lower(this.right,C.arms[1]);
    if(this.bones)this.mirror();
    // Подбородок держим чуть выше объектива, глаза смотрят прямо в него.
    this.face(this.neck,this.look(eye,head,C.chin),C.attention*.45);
    this.face(this.head,this.look(eye,head,C.chin),C.attention);
    this.sight.copy(this.look(eye,eyes,0));
    p.scanTarget=this.sight;
  }

  // Поворот кости вокруг оси, заданной в мире.
  spin(bone,around,angle) {
    this.bend(bone,turn.setFromAxisAngle(around,angle));
  }
  bend(bone,by) {
    world.setFromRotationMatrix(rig.extractRotation(bone.matrixWorld)).premultiply(by);
    rest.setFromRotationMatrix(rig.extractRotation(bone.parent.matrixWorld)).invert();
    bone.quaternion.multiplyQuaternions(rest,world);
    bone.updateMatrixWorld(true);
  }

  // Вес на одной ноге. Таз сдвинут к опоре и опущен с другой стороны, плечи
  // наклонены навстречу, свободная нога чуть впереди и согнута в колене.
  // Стопы ставит точный расчёт двух звеньев, поэтому по траве они не едут.
  settle(W) {
    const {group}=this.p;
    ahead.copy(FRONT).applyQuaternion(group.quaternion);
    axis.crossVectors(UP,ahead);              // влево от героя
    for(const {bones,at,q} of this.legs) {
      at.setFromMatrixPosition(bones[2].matrixWorld);
      q.setFromRotationMatrix(rig.extractRotation(bones[2].matrixWorld));
    }
    const [,free]=this.legs;
    free.at.addScaledVector(ahead,W.step).addScaledVector(axis,W.open);
    free.q.premultiply(turn.setFromAxisAngle(UP,W.toe));
    spot.setFromMatrixPosition(this.hips.matrixWorld).addScaledVector(axis,-W.shift).addScaledVector(UP,-W.drop);
    this.hips.parent.worldToLocal(spot);
    this.hips.position.copy(spot);
    this.spin(this.hips,ahead,-W.roll);
    this.spin(this.hips,UP,W.yaw);
    this.spin(this.waist,ahead,W.roll*.9);
    this.spin(this.chest,ahead,W.roll*.9);
    this.spin(this.chest,UP,-W.yaw*1.6);
    for(const leg of this.legs)this.plant(leg);
  }
  plant({bones:[upper,lower,ankle],at,q}) {
    hip.setFromMatrixPosition(upper.matrixWorld);
    knee.setFromMatrixPosition(lower.matrixWorld);
    foot.setFromMatrixPosition(ankle.matrixWorld);
    const a=hip.distanceTo(knee),b=knee.distanceTo(foot);
    const now=hip.distanceTo(foot),want=Math.min(hip.distanceTo(at),(a+b)*.9995);
    const inner=d=>Math.acos(THREE.MathUtils.clamp((a*a+b*b-d*d)/(2*a*b),-1,1));
    axis.crossVectors(to.subVectors(knee,hip),spot.subVectors(foot,knee)).normalize();
    this.spin(lower,axis,inner(now)-inner(want));
    foot.setFromMatrixPosition(ankle.matrixWorld).sub(hip).normalize();
    this.bend(upper,turn.setFromUnitVectors(foot,to.subVectors(at,hip).normalize()));
    rest.setFromRotationMatrix(rig.extractRotation(ankle.parent.matrixWorld)).invert();
    ankle.quaternion.multiplyQuaternions(rest,q);
    ankle.updateMatrixWorld(true);
  }

  // В клипе руки на весу, как перед стартом. Перед объективом их опускают
  // к бёдрам, поворачиваем плечо вокруг оси взгляда.
  lower(arm,angle) {
    this.spin(arm,axis.copy(FRONT).applyQuaternion(this.p.group.quaternion),angle);
  }

  // Второй герой стоит зеркально. Вес у него на другой ноге, и ближние
  // друг к другу руки не встречаются в кадре.
  mirror() {
    const {model}=this.p;
    base.copy(model.matrixWorld).invert();
    for(const b of this.bones)b.seen.multiplyMatrices(base,b.joint.matrixWorld);
    for(const b of this.bones){
      const from=b.parent?.built || rig.multiplyMatrices(base,b.joint.parent.matrixWorld);
      if(b.twin){
        goal.copy(from).invert().multiply(flip).multiply(b.twin.seen).multiply(flip).decompose(spot,world,size);
        b.joint.quaternion.copy(world);
        if(b.moves)b.joint.position.copy(spot);
      }
      b.joint.updateMatrix();
      b.built.multiplyMatrices(from,b.joint.matrix);
    }
    model.updateMatrixWorld(true);
  }

  // Точка взгляда. В сторону герой смотрит на уровне своих глаз.
  look(eye,angle,lift) {
    this.head.getWorldPosition(spot);
    to.subVectors(eye,spot);
    to.y=(to.y+lift)*(1-Math.min(1,Math.abs(angle)*1.6));
    return to.applyAxisAngle(UP,angle).add(spot);
  }

  // Поворачиваем лицо к цели на долю угла. Остаток движения головы
  // остаётся от клипа, поэтому взгляд живой, без стеклянной неподвижности.
  face(bone,target,weight) {
    bone.getWorldQuaternion(world);
    bone.getWorldPosition(spot);
    ahead.set(0,0,1).applyQuaternion(world);
    to.copy(target).sub(spot).normalize();
    turn.setFromUnitVectors(ahead,to).slerp(rest.identity(),1-weight);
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
    this.cast=match.teams.map((team,i)=>new Stance(
      team.players.find(p=>p.number===team.data.cover)||team.players[team.players.length-1],i===1));
    const stars=this.cast.map(s=>s.p), crew=match.officials;
    this.extras=[...match.roster,crew.referee.body,...crew.lines.map(l=>l.body),match.changes.ref]
      .filter(p=>p && !stars.includes(p));
    this.hidden=[];
  }

  // Кадр зависит только от времени и формы экрана. edge задаёт правый край
  // меню в долях ширины. Под листом настроек (sheet) остаётся правый герой,
  // левого лист закрыл бы до колен. Картинка здесь чистая, строки и шум
  // кинескопа начинаются вместе с матчем.
  show(camera,look,t,crt,light,edge=0,sheet=false) {
    const C=CONFIG.cover,aspect=camera.aspect,V=aspect>1?C.wide:C.tall,m=this.m;
    const U=crt.material.uniforms;
    this.lens=LENS.map(key=>U[key].value);
    for(const key of TUBE)U[key].value=0;
    U.uOverscan.value=2;
    U.uBloom.value*=C.bloom;
    // Снимаем людей, а не поле: под мачтами белая форма иначе выгорает.
    U.uExposure.value*=C.exposure[light.mode] ?? 1;
    // Трибуны за спинами размыты сильнее, чем в эфире. Меню и лица спорят
    // за внимание, пёстрой толпе в этом споре участвовать незачем.
    this.glass=CONFIG.render.lens;
    CONFIG.render.lens=C.lens;
    this.showing=true;
    this.eye.copy(camera.position);
    this.turn.copy(camera.quaternion);
    this.fov=camera.fov;
    this.clock=m.replay.elapsed;
    m.replay.elapsed+=t;
    for(const p of sheet?[...this.extras,this.cast[0].p]:this.extras)if(p.group.visible){
      p.group.visible=false;
      this.hidden.push(p);
    }
    const [px,pz,side]=C.place[light.mode]||C.place.day;
    const cos=Math.cos(side),sin=Math.sin(side);
    const field=(x,z)=>[px+x*cos+z*sin,pz-x*sin+z*cos];
    // Двое стоят посередине свободной от меню части экрана. Если с руками
    // им там тесно, камера отступает.
    const [a,b]=C.heroes,x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
    const w=2*Math.PI*t/C.drift.time;
    const half=Math.tan(V.fov*Math.PI/360),free=V===C.wide?Math.min(edge,.6):0;
    const back=Math.max(V.distance,C.width*V.spread/((1-free)*2*half*aspect));
    const [cx,cz]=field(x+C.drift.x*Math.sin(w),z+back),[ax,az]=field(x,z);
    camera.position.set(cx,V.height+C.drift.y*Math.sin(w*1.37),cz);
    camera.fov=V.fov;
    camera.updateProjectionMatrix();
    look.set(ax,V.aim,az);
    camera.lookAt(look);
    camera.rotateY(Math.atan(free*half*aspect));
    camera.rotateX(-Math.atan(V.up*half));
    camera.updateMatrixWorld();
    const {from,to:till,period,breath}=C.stand,G=C.glance;
    for(const [i,stance] of this.cast.entries()){
      const [hx,hz,yaw]=C.heroes[i], beat=t*C.pace[i];
      // По отрезку клипа ходим туда и обратно, без перехода на краях.
      const at=(from+till)/2+(till-from)/2*Math.sin(2*Math.PI*beat/period+C.phase[i]);
      const since=((t-G.first[i])%G.every[i]+G.every[i])%G.every[i];
      const away=s=>smoothstep(s,0,G.turn)*(1-smoothstep(s,G.hold,G.hold+G.turn));
      stance.show(...field(hx*V.spread,hz),yaw+side,at,breath*Math.sin(beat*1.5+i),camera.position,
        G.side[i]*away(since),G.side[i]*away(since+G.lead));
    }
    look.set(0,0,-back).applyMatrix4(camera.matrixWorld);
  }

  restore(camera,crt) {
    if(!this.showing)return;
    this.showing=false;
    for(const [i,key] of LENS.entries())crt.material.uniforms[key].value=this.lens[i];
    CONFIG.render.lens=this.glass;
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
