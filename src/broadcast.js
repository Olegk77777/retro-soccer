// Объектив и графика выбираются по размеру стекла. Никакого влияния на шаг симуляции.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const radians = Math.PI / 180;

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
    scene.add(this.pointer, this.receiver);
    this.clip = new THREE.Vector3();
    this.offset = new THREE.Vector3();
    this.last = null;
  }

  resize(w, h) {
    const C = CONFIG.camera,
      G = C.glass,
      aspect = w / h;
    this.height = h;
    this.narrow = clamp((G.narrowAspect - aspect) / 0.62, 0, 1);
    const scale = Math.sqrt(G.wideAspect / Math.max(aspect, G.wideAspect)) + 0.31 * this.narrow;
    this.fov = clamp(
      (2 * Math.atan(Math.tan((C.fov * radians) / 2) * scale)) / radians,
      G.minFov,
      G.maxFov
    );
  }

  target(match, camera, look, pos, want, fx, fz, cutscene) {
    const C = CONFIG.camera,
      G = C.glass;
    // Узкий экран не может отдать столько же пространства направлению атаки.
    want.set(
      fx * THREE.MathUtils.lerp(G.followX, G.narrowX, this.narrow),
      C.lookHeight,
      fz * THREE.MathUtils.lerp(C.followZ, G.narrowZ, this.narrow)
    );
    const r = match?.restart;
    const spot =
      r?.direct && r.axis?.dist <= CONFIG.restart.free.wallRange && r.phase !== 'dead' ? r : null;
    const fov = cutscene ? C.fov : this.fov;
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

  finish(match, camera, look, ball, lock, mate = match?.passTarget()) {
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
  }

  placeFlag(a, p, camera, size) {
    const G = CONFIG.camera.glass;
    a.position.copy(p.group.position);
    a.position.y += CONFIG.player.height * CONFIG.player.modelScale * (p.tall || 1) + G.flagOffset;
    const pixelsPerMetre =
      (this.height * 0.5 * camera.projectionMatrix.elements[5]) / camera.position.distanceTo(a.position);
    const width = clamp(size / pixelsPerMetre, 0.32, 1.24);
    a.scale.set(width, width * G.flagHeight, 1);
  }
}
