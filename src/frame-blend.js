// Матч шагает по 1/60 с игрового времени. Между двумя шагами на экране
// показываем промежуточную позу. При темпе 95 % это убирает пропуски
// даже на мониторе 60 Гц. Мяч и игроки используют одну долю шага.
import * as THREE from 'three';

const pos = new THREE.Vector3();
const rot = new THREE.Quaternion();

class Body {
  constructor(player) {
    this.p = player;
    this.origin = new THREE.Vector3();
    this.start = new THREE.Quaternion();
    this.end = new THREE.Vector3();
    this.angles = new THREE.Euler();
    this.shadow = new THREE.Vector3();
    this.joints = [];
    this.visible = false;
  }

  capture() {
    const root = this.p.group;
    this.origin.copy(root.position);
    this.start.copy(root.quaternion);
    this.fabric=this.p.cloth;
    this.fabric?.capture();
    const rig = this.p.poseBlend?.bones;
    if (rig && rig !== this.rig) {
      this.rig = rig;
      const view=rig.filter(j=>j.matrixAutoUpdate);
      if (this.p.hair?.tail) view.push(this.p.hair.tail);
      this.joints = view.map((joint) => ({
          joint,
          v: new THREE.Vector3(),
          q: new THREE.Quaternion(),
        }));
    }
    for (const { joint, v, q } of this.joints) {
      v.copy(joint.position);
      q.copy(joint.quaternion);
    }
  }

  show(k) {
    const root = this.p.group;
    // После расстановки на стандарт новые позиции не связаны с прежним бегом.
    this.visible = root.visible && root.position.distanceToSquared(this.origin) < 1;
    if (!this.visible) return;
    this.fabric?.show(k);
    this.end.copy(root.position);
    this.angles.copy(root.rotation);
    this.shadow.copy(this.p.shadow.position);
    root.position.lerpVectors(this.origin, this.end, k);
    root.quaternion.copy(rot.slerpQuaternions(this.start, root.quaternion, k));
    this.p.shadow.position.x = root.position.x;
    this.p.shadow.position.z = root.position.z;
    // В скелете подменяем только локальную матрицу на время отрисовки.
    // Веса, углы и история движений аниматора остаются в игровом времени.
    for (const { joint, v, q } of this.joints) {
      pos.lerpVectors(v, joint.position, k);
      rot.slerpQuaternions(q, joint.quaternion, k);
      joint.matrixAutoUpdate = false;
      joint.matrix.compose(pos, rot, joint.scale);
      joint.matrixWorldNeedsUpdate = true;
    }
  }

  restore() {
    if (!this.visible) return;
    const p = this.p;
    this.fabric?.restore();
    p.group.position.copy(this.end);
    // Возвращаем исходное представление углов, включая разворот за 90°.
    p.group.rotation.copy(this.angles);
    p.shadow.position.copy(this.shadow);
    for (const { joint } of this.joints) joint.matrixAutoUpdate = true;
  }
}

export class FrameBlend {
  constructor(match) {
    this.m = match;
    const officials = match.officials;
    this.players = [
      ...match.allPlayers,
      officials.referee.body,
      ...officials.lines.map((l) => l.body),
    ].map((p) => new Body(p));
    this.ball = new THREE.Vector3();
    this.spin = new THREE.Quaternion();
    this.ballEnd = new THREE.Vector3();
    this.spinEnd = new THREE.Quaternion();
    this.nets = (match.ball.goals?.panels || []).map(panel => ({
      panel, start: new Float32Array(panel.positions.length),
      end: new Float32Array(panel.positions.length), moving: false,
    }));
    this.marker = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), mix: 1 };
  }

  capture() {
    const m = this.m,
      b = m.ball.mesh;
    this.state = m.state;
    this.segment = m.replay.seg;
    this.ball.copy(b.position);
    this.spin.copy(b.quaternion);
    // Пишем видимые вершины. Во время повтора пружины уже спят.
    for (const n of this.nets) {
      n.moving = n.panel.deformed;
      if (n.moving) n.start.set(n.panel.positions);
    }
    for (const p of this.players) p.capture();
    this.cut = m.replay.cam || m.celebration.cam || m.introCam;
    if (this.cut) {
      this.eye.copy(this.cut.pos);
      this.look.copy(this.cut.look);
      this.mix = this.cut.mix ?? 1;
    }
  }

  show(k) {
    const m = this.m,
      b = m.ball.mesh;
    this.active = this.state === m.state && this.segment === m.replay.seg &&
      b.position.distanceToSquared(this.ball) < 1;
    if (!this.active) return;
    this.alpha = k;
    this.ballEnd.copy(b.position);
    this.spinEnd.copy(b.quaternion);
    b.position.lerpVectors(this.ball, this.ballEnd, k);
    b.quaternion.slerpQuaternions(this.spin, this.spinEnd, k);
    for (const {panel,start,end,moving} of this.nets) {
      if (!moving && !panel.deformed) continue;
      const from = moving ? start : panel.rest;
      end.set(panel.positions);
      for (let i=0; i<end.length; i++) panel.positions[i] = from[i]+(end[i]-from[i])*k;
      panel.positionsChanged();
    }
    m.ball.updateShadow();
    for (const p of this.players) p.show(k);
    const star = m.controlledMarker.position;
    this.marker.copy(star);
    if (m.controlled) {
      star.x = m.controlled.group.position.x;
      star.z = m.controlled.group.position.z;
    }
  }

  camera(c, cutDistance) {
    if (!this.active || c !== this.cut || this.eye.distanceToSquared(c.pos) > cutDistance ** 2) return c;
    this.cam.pos.lerpVectors(this.eye, c.pos, this.alpha);
    this.cam.look.lerpVectors(this.look, c.look, this.alpha);
    this.cam.mix = THREE.MathUtils.lerp(this.mix, c.mix ?? 1, this.alpha);
    return this.cam;
  }

  restore() {
    if (!this.active) return;
    const m = this.m,
      b = m.ball.mesh;
    m.controlledMarker.position.copy(this.marker);
    b.position.copy(this.ballEnd);
    b.quaternion.copy(this.spinEnd);
    for (const {panel,end,moving} of this.nets) {
      if (!moving && !panel.deformed) continue;
      panel.positions.set(end);
      panel.positionsChanged();
    }
    m.ball.updateShadow();
    for (const p of this.players) p.restore();
    this.active = false;
  }
}
