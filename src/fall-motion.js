// Снос в подкате. Анимация trip уже содержит перекат через плечо.
// В оставшееся время переносим вес с предплечья на ладонь и на колено.
// Все поправки становятся частью обычной позы для записи и перемотки.
import * as THREE from 'three';
import {CONFIG} from './config.js';
import {clearTurf} from './keeper-pose.js';

const F=CONFIG.player.fall;
const {smoothstep:ease,clamp}=THREE.MathUtils;
const y=new THREE.Vector3(0,1,0), along=new THREE.Vector3(),across=new THREE.Vector3();
const hip=new THREE.Vector3(),point=new THREE.Vector3(),axis=new THREE.Vector3();
const parent=new THREE.Quaternion(),turn=new THREE.Quaternion();
const root=new THREE.Vector3(),end=new THREE.Vector3(),elbow=new THREE.Vector3();
const dir=new THREE.Vector3(),pole=new THREE.Vector3(),rest=new THREE.Vector3();
const basis=new THREE.Matrix4(),orient=new THREE.Quaternion();
const hold=new THREE.Vector3(),lean=new THREE.Vector3();

function rotate(node,normal,angle) {
  node.parent.getWorldQuaternion(parent).invert();
  axis.copy(normal).applyQuaternion(parent);
  node.quaternion.premultiply(turn.setFromAxisAngle(axis,angle));
}

function heading(k) {
  k.hips.getWorldPosition(hip);
  k.head.getWorldPosition(along).sub(hip);
  along.y=0;
  along.normalize();
  across.crossVectors(y,along);
}

// У исходного клипа в конце переката грудь уже развёрнута на бок.
// Совмещаем продольные оси фигур до инерционного смешивания суставов.
export function fallPose(p) {
  const k=p.steps,f=p.fall;
  if(p._fallPhase==='drop') {
    // Грудь идёт за задетой ногой, подбородок подбирается перед
    // перекатом. Удар плечом гасит наклон уже после касания поля.
    const t=f.age;
    const curl=ease(t,.19,.47)*(1-ease(t,F.dropGround,F.dropGround+.29));
    if(!curl)return;
    const tuck=(.09+.095*f.power)*curl;
    k.spine.rotateX(.52*tuck);
    k.neck.rotateX(.68*tuck);
    k.head.rotateX(.47*tuck);
    k.chest.rotateZ(f.side*.48*tuck);
    return;
  }
  const t=f.age-f.roll, rise=Math.max(0,f.rise-p.downT);
  const lead=ease(t,0,.38);
  const weight=lead*(1-ease(rise,0,.46));
  rotate(k.hips,y,-f.side*F.yaw*(1-ease(rise,.06,f.rise*.85)));
  if(weight<=0)return;
  heading(k);
  // На выдохе голова опускается, затем игрок ищет мяч взглядом.
  const breath=Math.cos(2*Math.PI*(t-.3)/1.27);
  const look=ease(t,Math.max(.25,f.pause-.45),f.pause);
  rotate(k.spine,across,(.19+.05*breath-.13*look)*weight);
  rotate(k.chest,along,f.side*(.14+.07*breath)*weight);
  rotate(k.neck,y,f.side*(.28-.51*look)*weight);
  rotate(k.head,across,(.18+.09*breath-.32*look)*weight);
  const top=k.limbs[f.side>0?0:1];
  // Отдача голени после переката, без смещения опорного колена.
  const pulse=Math.sin(Math.PI*ease(t,.19,f.pause));
  top.lower.rotateX(-(.16+.32*f.power)*pulse*weight);
}

function directChild(node,child,world) {
  node.parent.getWorldQuaternion(parent).invert();
  dir.copy(world).applyQuaternion(parent).normalize();
  rest.copy(child.position).applyQuaternion(node.quaternion).normalize();
  node.quaternion.premultiply(turn.setFromUnitVectors(rest,dir));
}

// Возвращаем кисть и локоть на поверхность, сохраняя длину обеих
// частей руки. Направление сгиба берём из позы, не из направления бега.
function support(arm,fore,hand,height,jointHeight,weight=0,plant=0,knee=false) {
  hand.getWorldPosition(end);
  fore.getWorldPosition(elbow);
  if(!weight && !plant && end.y>=height && elbow.y>=jointHeight)return;
  arm.getWorldPosition(root);
  const a=root.distanceTo(elbow),b=elbow.distanceTo(end);
  axis.subVectors(end,root).normalize();
  end.y=Math.max(end.y,height);
  if(weight || plant)end.lerp(hold,weight || plant);
  dir.subVectors(end,root);
  const d=clamp(dir.length(),Math.abs(a-b)+.008,a+b-.001);
  dir.normalize();
  const x=(d*d+a*a-b*b)/(2*d), h=Math.sqrt(Math.max(0,a*a-x*x));
  pole.subVectors(elbow,root);
  // Поворачиваем всю плоскость локтя вместе с запястьем. При одной
  // проекции локоть может перескочить через линию плечо — кисть.
  if(!weight) pole.applyQuaternion(turn.setFromUnitVectors(axis,dir));
  if(weight)pole.lerp(lean,weight);
  pole.addScaledVector(dir,-pole.dot(dir));
  if(knee) {
    // На прямой ноге плоскость сгиба по трём точкам не определена.
    // В эти несколько кадров берём направление коленной чашечки
    // от бедра. При сгибании возвращаем направление исходной позы.
    arm.getWorldQuaternion(parent);
    rest.set(0,0,1).applyQuaternion(parent);
    rest.addScaledVector(dir,-rest.dot(dir)).normalize();
    const blend=ease(pole.dot(rest),.012,.126);
    pole.normalize().lerp(rest,1-blend);
  }
  pole.normalize();
  clearTurf(pole,dir,root.y+x*dir.y,h,jointHeight);
  end.copy(dir).multiplyScalar(d);
  elbow.copy(dir).multiplyScalar(x).addScaledVector(pole,h);
  directChild(arm,fore,elbow);
  end.sub(elbow);
  directChild(fore,hand,end);
}

// Во время смены опорной ноги клипы бега и подножки могут
// выпрямить обе ноги сразу. Не поднимаем при этом всего игрока.
function boot({upper,lower,foot,toe},entry,rise) {
  toe.getWorldPosition(point);
  foot.getWorldPosition(root);
  // При зацепе носок может смотреть почти отвесно. Разворот вектора
  // стопы у этой оси заставлял шипы перескакивать на другую сторону.
  // Подбираем колено и поднимаем голеностоп, сохраняя угол самой бутсы.
  const sole=ease(root.y-point.y,.08,.19);
  const heel=.102,tip=.012+.04*entry+.023*sole;
  const lift=Math.max(heel-root.y,tip-point.y);
  if(lift<=0)return;
  if (rise > .19) {
    // При вставании колено уже держит тело. Перекатываем носок
    // вокруг щиколотки, чтобы не увести опору вслед за стопой.
    if(root.y<heel)support(upper,lower,foot,heel,.084);
    toe.getWorldPosition(point);
    foot.getWorldPosition(root);
    if(point.y<tip) {
      dir.subVectors(point,root);
      const len=dir.length(), d=Math.hypot(dir.x,dir.z);
      const h=clamp(tip-root.y,-len,len);
      if(d>.0001) {
        dir.multiplyScalar(Math.sqrt(Math.max(0,len*len-h*h))/d);
        dir.y=h;
        directChild(foot,toe,dir);
      }
    }
  } else {
    // Рост и ширина модели масштабируются по-разному. Общую ориентацию
    // бутсы берём относительно таза, без масштаба из мировой матрицы.
    orient.multiplyQuaternions(upper.quaternion,lower.quaternion).multiply(foot.quaternion);
    support(upper,lower,foot,root.y+lift,.084,0,0,true);
    parent.multiplyQuaternions(upper.quaternion,lower.quaternion).invert();
    foot.quaternion.multiplyQuaternions(parent,orient).normalize();
  }
}

function brace({arm,fore,hand,side,restArm,restFore,restHand},weight,f,rise) {
  // Одна рука уже под плечом, вторая возвращается с ушибленного бедра.
  // Когда ладонь принимает вес, оставляем точку опоры в координатах поля.
  const upper=side===f.side, key=upper?'topPalm':'basePalm';
  const release=upper ? .285 : .34;
  const height=hand.getWorldPosition(point).y;
  let plant=0, lift=0;
  if(!weight && rise>-.06 && rise<.79) {
    if(!f[key] && rise<.15 && height<.13)f[key]={pos:point.clone().setY(.047),start:rise};
    if(f[key]) {
      const {pos,start}=f[key];
      const push=ease(rise,release,release+.296);
      plant=ease(rise,start,start+.082)*(1-push);
      lift=.184*ease(rise,release-.017,release+.173)*(1-ease(rise,.59,.79));
      hold.copy(pos);hold.y+=lift;
    }
  }
  support(arm,fore,hand,.054+lift,.079,weight,plant);
  const blend=(1-ease(hand.getWorldPosition(point).y,.074,.185))*(1-weight);
  if(weight)hand.quaternion.slerp(restHand,weight);
  if(!blend)return;
  hand.getWorldPosition(end);
  end.sub(fore.getWorldPosition(elbow));
  // Плоскость кисти параллельна газону. Большой палец смотрит внутрь.
  end.y=0;
  end.addScaledVector(along,.19).normalize().multiplyScalar(side);
  axis.crossVectors(end,y);
  hand.parent.getWorldQuaternion(parent).invert();
  orient.setFromRotationMatrix(basis.makeBasis(end,y,axis))
    .multiply(restArm).multiply(restFore).multiply(restHand);
  hand.quaternion.slerp(orient.premultiply(parent),blend);
}

// При перекате опора переходит с плеча на бок и наружную грань бутсы.
// Отбираем по одной точке внешней формы в ячейке 4 см. Кисти и локти
// ставим отдельно после перемещения таза. Геометрия общая на весь крой.
const probes=new WeakMap();
function underside(mesh) {
  if(!mesh)return Infinity;
  const g=mesh.geometry;
  let ids=probes.get(g);
  if(!ids) {
    const {position,skinIndex}=g.attributes;
    const seen=new Set(), bones=mesh.skeleton.bones.map(b=>!/Hand|Arm/.test(b.name));
    ids=[];
    for(const i of g.index.array) {
      if(!bones[skinIndex.getX(i)])continue;
      const id=(Math.round(position.getX(i)*25)*128+Math.round(position.getY(i)*25))*128+
        Math.round(position.getZ(i)*25);
      if(!seen.has(id)){ids.push(i);seen.add(id);}
    }
    probes.set(g,ids);
  }
  let low=Infinity;
  for(const i of ids)low=Math.min(low,mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld).y);
  return low;
}

function onGrass(p) {
  const w=ease(p.fall.age,.46,.57)*ease(p.downT,.08,.32);
  if(!w)return;
  p.group.updateMatrixWorld(true);
  const ground=Math.min(underside(p.kitMesh),underside(p.skinMesh));
  if(!Number.isFinite(ground))return;
  const k=p.steps.hips;
  k.getWorldPosition(point);
  point.y-=clamp(ground+.003,-.075,.052)*w;
  k.position.copy(k.parent.worldToLocal(point));
}

// Перенос веса на ведущее колено. В исходной записи таз успевал
// подняться выше затылка. Поднимаем взгляд и грудь вслед за опорой,
// не уводя колени вместе с наклоном таза.
function pushUp(k,rise) {
  const effort=ease(rise,.17,.615)*(1-ease(rise,.78,.97));
  if(!effort)return;
  heading(k);
  k.head.getWorldPosition(point).sub(hip);
  const pitch=Math.atan2(point.y,Math.hypot(point.x,point.z));
  const aim=.244+.34*ease(rise,.26,.795)+.38*ease(rise,.59,.91);
  const lift=effort*Math.max(0,aim-pitch);
  rotate(k.hips,across,-.44*lift);
  for (const leg of k.limbs)rotate(leg.upper,across,.44*lift);
  rotate(k.spine,across,-.46*lift);
  rotate(k.mid,across,-.24*lift);
  rotate(k.neck,across,-.23*lift);
}

export function fallSupport(p) {
  const k=p.steps,f=p.fall;
  const rise=1-p.downT/f.rise;
  if(rise>.17)pushUp(k,rise);
  if(f.age<.43 || rise>.19) {
    const entry=ease(f.age,.03,.175)*(1-ease(rise,.72,.98));
    for(const limb of k.limbs)boot(limb,entry,rise);
  }
  if(f.age<F.dropGround-.19)return;
  onGrass(p);
  if(p.downT<.24)return;
  heading(k);
  const t=f.age-f.roll;
  const wince=f.rough ? ease(t,.03,.45)*(1-ease(t,f.pause-.52,f.pause-.04)) : 0;
  for(const limb of k.limbs) {
    const weight=limb.side===f.side ? wince : 0;
    if(weight) {
      // Сначала локоть выходит наружу. Кисть проходит дугой над бедром
      // и ненадолго ложится чуть выше колена, вторая рука держит вес.
      limb.lower.getWorldPosition(hold).lerp(limb.upper.getWorldPosition(point),.4);
      hold.addScaledVector(across,.052*limb.side);
      hold.y+=.11+.12*(1-weight);
      lean.copy(across).multiplyScalar(.29*limb.side).addScaledVector(along,-.055);
      lean.y=-.031;
    }
    brace(limb,weight,f,rise);
  }
}
