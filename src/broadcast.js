// Объектив и графика выбираются по размеру стекла. Никакого влияния на шаг симуляции.
import * as THREE from 'three';
import { passError } from './ai/tactics.js';
import { CONFIG } from './config.js';
import { StandCamera } from './stand-camera.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const radians = Math.PI / 180;

// Вертикальному стеклу нужен запас по ширине на поворот головы.
// У остальных камер угол обзора остаётся прежним.
export function filmFov(shot,aspect) {
  if(!shot?.fov) return CONFIG.camera.fov;
  const scale=Math.max(1,(shot.minAspect??.61)/aspect);
  return 2*Math.atan(Math.tan(shot.fov*radians*.5)*scale)/radians;
}

function makePointer(preview = false) {
  // Тёмная подложка оставляет стрелку различимой на белой разметке.
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.beginPath();
  ctx.moveTo(8, 7);
  ctx.lineTo(88, 7);
  ctx.lineTo(48, 56);
  ctx.closePath();
  ctx.strokeStyle = '#211902';
  ctx.lineJoin = 'round';
  ctx.lineWidth = preview ? 16 : 8;
  ctx.stroke();
  if (preview) {
    ctx.strokeStyle = '#fffde4';
    ctx.lineWidth = 10;
    ctx.stroke();
  } else {
    ctx.fillStyle = '#ffcb33';
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false });
  const arrow = new THREE.Sprite(mat);
  arrow.visible = false;
  arrow.renderOrder = 5;
  return arrow;
}

export class Broadcast {
  constructor(scene) {
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.back = new THREE.Vector3();
    this.pointer = makePointer();
    this.receiver = makePointer(true);
    // Место заброса до удара. Кольцо обычного полёта живёт у мяча
    // отдельно, после удара оно строится по фактической траектории.
    this.lobMark=new THREE.Mesh(new THREE.RingGeometry(.53,.695,32),
      new THREE.MeshBasicMaterial({color:0xffda6a,transparent:true,opacity:.88,depthWrite:false}));
    this.lobMark.rotation.x=-Math.PI/2;
    this.lobMark.visible=false;
    scene.add(this.pointer, this.receiver, this.lobMark);
    this.risk = 0;
    this.warn = new THREE.Color(CONFIG.camera.glass.risk.color);
    this.clip = new THREE.Vector3();
    this.offset = new THREE.Vector3();
    this.last = null;
    this.mode = 'stand';
    this.stand = null;
    this.zoomSpeed=0;
    this.tele = 0;
    this.newAngle = false;
    this.frustum = new THREE.Frustum();
    this.projection = new THREE.Matrix4();
    this.bounds = new THREE.Sphere(new THREE.Vector3(), 2.8);
    this.outOfView = [];
  }

  // У отдельных частей анимированной модели границы от позы покоя.
  // Проверяем фигуру целиком, с запасом на прыжок вратаря и вытянутые руки.
  // Тени к этому моменту уже посчитаны, в том числе за краем кадра.
  cull(camera, casters) {
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection);
    for (const {player} of casters) {
      if (!player?.model?.visible || !player.group.visible) continue;
      this.bounds.center.copy(player.group.position);
      this.bounds.center.y += .93;
      if (this.frustum.intersectsSphere(this.bounds)) continue;
      this.outOfView.push(player.model);
      player.model.visible = false;
    }
  }

  restoreVisibility() {
    for (const model of this.outOfView) model.visible = true;
    this.outOfView.length = 0;
  }

  resize(w, h) {
    const C = CONFIG.camera,
      G = C.glass,
      aspect = w / h;
    // При повороте телефона сразу строим новый кадр по текущему мячу.
    if (this.aspect !== aspect) this.stand = null;
    this.aspect = aspect;
    this.height = h;
    this.narrow = clamp((G.narrowAspect - aspect) / 0.62, 0, 1);
    const scale = Math.sqrt(G.wideAspect / Math.max(aspect, G.wideAspect)) + 0.31 * this.narrow;
    this.fov = clamp(
      (2 * Math.atan(Math.tan((C.fov * radians) / 2) * scale)) / radians,
      G.minFov,
      G.maxFov
    );
  }

  setAngle(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.stand = null;
    this.newAngle = true;
  }

  target(match, camera, look, pos, want, fx, fz, cutscene, speed = 0, dt = 1/60, bx=fx, bz=fz) {
    const C = CONFIG.camera,
      G = C.glass;
    const r = match?.restart;
    const spot =
      r?.direct && !r.series && r.axis?.dist <= CONFIG.restart.free.wallRange && r.phase !== 'dead' ? r : null;
    const T = C.tele;
    const live = !cutscene && !spot && !(this.last && match?._penaltyFlight > .5);
    // У заставки, повтора и близкого стандарта свой ракурс. Состояние
    // панорамы не переносим через склейку или перерыв между таймами.
    if (this.mode==='stand' && (live || match?.introCam?.fading) &&
        match?.possession && !match.shootout && !match.interval) {
      this.last=null;
      this.newAngle=false;
      this.stand ??= new StandCamera();
      const fov=this.stand.frame(match,camera.aspect,dt,pos,want);
      camera.fov=match.introCam?.fading
        ? THREE.MathUtils.lerp(fov,C.fov,THREE.MathUtils.smoothstep(match.introCam.mix,0,1))
        : fov;
      camera.updateProjectionMatrix();
      return;
    }
    this.stand=null;
    const F=CONFIG.field;
    const far01 = Math.min(1, Math.max(0, -bz / (F.width / 2)));
    const atk01 = Math.min(1, Math.max(0,
      (Math.abs(bx) - F.length * C.attackFrom) / (F.length * C.attackSpan)));
    pos.set(
      fx * C.followFactor,
      C.height - C.farLower * far01 - C.attackLower * atk01,
      C.distance - C.farApproach * far01 - C.attackApproach * atk01,
    );
    // Узкий экран не может отдать столько же пространства направлению атаки.
    want.set(
      fx * THREE.MathUtils.lerp(G.followX, G.narrowX, this.narrow),
      C.lookHeight,
      fz * THREE.MathUtils.lerp(C.followZ, G.narrowZ, this.narrow)
    );
    // Смотрим на сглаженную скорость мяча. У ближней бровки и на забросе
    // отпускаем зум раньше, чем игрок добежит до края телевизионного кадра.
    const room = (1 - THREE.MathUtils.smoothstep(speed, T.lowSpeed, T.highSpeed))
      * (1 - THREE.MathUtils.smoothstep(fz, T.nearStart, T.nearEnd)) * (1 - this.narrow*.84);
    const demand = live && this.mode === 'tv' ? room : 0;
    if(this.newAngle || !live) {
      this.tele=demand;
      this.zoomSpeed=0;
    } else {
      // Объектив разгоняется и тормозит без рывка при смене владения.
      // На длинной передаче открываем план быстрее, чем на ведении сужаем.
      const rate=demand>this.tele ? T.zoomIn : T.zoomOut;
      const diff=this.tele-demand;
      const displacement=(this.zoomSpeed+rate*diff)*dt;
      const decay=Math.exp(-rate*dt);
      this.tele=clamp(demand+(diff+displacement)*decay,0,1);
      this.zoomSpeed=(this.zoomSpeed-rate*displacement)*decay;
    }
    const film=match?.replay?.cam || match?.celebration?.cam || match?.inCut || match?.introCam || match?.shootout?.view.cam;
    let fov = cutscene ? filmFov(film,camera.aspect) : this.fov;
    if(match?.shootout && film===match.shootout.view.cam) fov=film.fov;
    if (match?.introCam?.fading) {
      const k=THREE.MathUtils.smoothstep(match.introCam.mix,0,1);
      fov=THREE.MathUtils.lerp(this.fov,C.fov,k);
    }
    if ((live || match?.introCam?.fading) && this.mode === 'aerial') {
      want.set(fx*.925, 0, fz*.94);
      pos.set(want.x, T.aerial, want.z+3.5);
    } else if (this.tele > .0001) {
      pos.y -= this.tele * T.lower;
      pos.z -= this.tele * T.closer;
      fov *= 1 - (1-T.zoom) * this.tele;
      want.y -= this.tele*.57;
    }
    if (live && this.mode!=='aerial') {
      this.fitBox(camera.aspect,fov,pos,want,bx,bz,fz);
    }
    if (this.newAngle && live) {
      camera.position.copy(pos);
      look.copy(want);
      this.newAngle = false;
    }
    if (Math.abs(camera.fov - fov) > 0.001) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    if (spot) {
      this.fitKick(r, camera, pos, want);
      // Склейка прячет расстановку игроков. Стороны экрана сохраняются.
      if (this.last !== spot) {
        camera.position.copy(pos);
        look.copy(want);
      }
    }
    if (!spot && this.last && match?._penaltyFlight > 0.5) {
      pos.copy(camera.position);
      want.copy(look);
    } else this.last = spot;
  }

  // У штрафной зритель должен видеть, откуда бьют и куда. На широком
  // стекле достаточно панорамы. На узком отступаем вдоль луча ровно
  // настолько, чтобы в кадр вошли игрок и четыре угла створа.
  fitBox(aspect,fov,pos,want,bx,bz,fz) {
    const C=CONFIG.camera.box;
    const goal=CONFIG.field.length*.5, side=Math.sign(bx);
    const depth=goal-Math.abs(bx);
    const w=(1-THREE.MathUtils.smoothstep(depth,C.ready,C.from))*
      (1-THREE.MathUtils.smoothstep(Math.abs(bz),C.flank,C.wide));
    if (!w) return;
    const look=this.clip.set(side*(goal-Math.max(C.near,depth*C.centre)),want.y,fz*C.focus);
    const back=this.back.subVectors(pos,look);
    const base=back.length();
    back.normalize();
    const right=this.right.set(back.z,0,-back.x).normalize();
    const up=this.up.crossVectors(back,right);
    const tan=Math.tan(fov*radians*.5);
    let span=base;
    for(let i=0;i<6;i++) {
      const v=this.offset.set(
        i<2 ? bx-C.cover*side : side*goal,
        i%2 ? CONFIG.goal.height : 0,
        i<2 ? bz : (i>=4 ? 1 : -1)*CONFIG.goal.width*.5
      ).sub(look);
      const y=v.dot(up);
      span=Math.max(span,v.dot(back)+Math.max(
        Math.abs(v.dot(right))/(tan*aspect*C.margin),
        Math.abs(y)/(tan*(y<0 ? C.bottom : C.top))));
    }
    want.lerp(look,w);
    pos.addScaledVector(back,Math.min(C.maxPull,span-base)*w);
  }

  // Впишем и разбег, и обе штанги, включая верх перекладины. Четыре
  // граничные точки задают минимальный отъезд вдоль луча камеры.
  fitKick(r, camera, pos, want) {
    const C = CONFIG.camera.spot,
      side = r.team.side,
      pen = r.type === 'penalty';
    const goal = (side * CONFIG.field.length) / 2;
    const startX = r.x - r.axis.x * CONFIG.restart.free.stand;
    const startZ = r.z - r.axis.z * CONFIG.restart.free.stand;
    want.set((goal + startX) * 0.5, 1, startZ * 0.5);
    const back = this.back
      .set(-side * (pen ? C.back : C.freeBack), pen ? C.height : C.freeHeight, C.distance)
      .normalize();
    const right = this.right.set(back.z, 0, -back.x).normalize();
    const up = this.up.crossVectors(back, right);
    const tan = Math.tan(camera.fov * radians * 0.5);
    let depth = 0;
    for (let i = 0; i < 6; i++) {
      const v = this.offset
        .set(
          i < 2 ? startX : goal,
          i % 2 ? CONFIG.goal.height : 0,
          i < 2 ? startZ : (i >= 4 ? 1 : -1) * CONFIG.goal.width * 0.5
        )
        .sub(want);
      depth = Math.max(
        depth,
        v.dot(back) +
          Math.max(
            Math.abs(v.dot(right)) / (tan * camera.aspect * C.width),
            Math.abs(v.dot(up)) / (tan * C.vertical)
          )
      );
    }
    pos.copy(want).addScaledVector(back, depth + C.margin);
  }

  aimPass(pass) {
    this.lobMark.visible=!!(pass?.lob && pass.target);
    if(this.lobMark.visible)this.lobMark.position.set(pass.target.x,.041,pass.target.z);
  }

  finish(match, camera, look, ball, lock, mate = match?.passTarget()) {
    if(lock || !mate)this.lobMark.visible=false;
    const G = CONFIG.camera.glass;
    if (!lock) {
      // Ограничитель срабатывает на резком переводе или у углового флага.
      // Внутри поля зрения оператор не гоняется за каждым касанием.
      const q = this.clip.copy(ball.mesh.position).project(camera);
      const dx = q.x - clamp(q.x, -G.safeX, G.safeX),
        dy = q.y - clamp(q.y, -G.safeY, G.safeY);
      if ((dx || dy) && q.z < 1) {
        const d = look.distanceTo(camera.position) / camera.projectionMatrix.elements[5];
        look.add(this.offset.set(dx * d * camera.aspect, dy * d, 0).applyQuaternion(camera.quaternion));
        camera.lookAt(look);
        camera.updateMatrixWorld();
      }
    }
    ball.forCamera(camera, this.height);
    const a = this.pointer,
      p = match?.controlled;
    a.visible =
      !!p &&
      !lock &&
      match.controlledMarker.visible &&
      (match.state === 'play' || match.state === 'kickoff' || match.state === 'restart');
    this.receiver.visible = false;
    if (!a.visible) return;
    this.placeFlag(a, p, camera, G.flagWidth);
    if (!mate) return;
    this.receiver.visible = true;
    this.placeFlag(this.receiver, mate, camera, G.receiverWidth);
    // Прижали, корпус не развёрнут, ноги тяжёлые: пас может сорваться.
    // Метка адресата рыжеет до того, как кнопка нажата.
    const from = p.group.position, to = mate.group.position;
    const strain = match.state === 'play' ? passError(p, to.x - from.x, to.z - from.z) : 0;
    this.risk += (THREE.MathUtils.smoothstep(strain, G.risk.from, G.risk.to) - this.risk) * 0.2;
    this.receiver.material.color.setScalar(1).lerp(this.warn, this.risk);
  }

  placeFlag(a, p, camera, size) {
    const G = CONFIG.camera.glass;
    a.position.copy(p.group.position);
    a.position.y += CONFIG.player.height * CONFIG.player.modelScale * (p.tall || 1) + G.flagOffset;
    const pixelsPerMetre =
      (this.height * 0.5 * camera.projectionMatrix.elements[5]) / camera.position.distanceTo(a.position);
    const width = clamp(size / pixelsPerMetre, 0.32, 1.24);
    if (this.mode === 'aerial') a.position.z -= width*1.02;
    a.scale.set(width, width * G.flagHeight, 1);
  }
}
