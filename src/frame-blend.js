// Матч шагает по 1/60 с игрового времени. Между двумя шагами на экране
// показываем промежуточную позу. При темпе 95 % это убирает пропуски
// даже на мониторе 60 Гц. Мяч и игроки используют одну долю шага.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const pos = new THREE.Vector3();
const rot = new THREE.Quaternion();

export class BodyBlend {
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
    this.hair=this.p.hair?.motion;
    this.hair?.capture();
    const rig = this.p.poseBlend?.bones;
    if (rig && rig !== this.rig) {
      this.rig = rig;
      const view=rig.filter(j=>j.matrixAutoUpdate);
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
    this.hair?.show(k);
    this.savePosition();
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

  savePosition() {
    this.end.copy(this.p.group.position);
    this.angles.copy(this.p.group.rotation);
    this.shadow.copy(this.p.shadow.position);
  }

  // Снимаем построение с теми же моделями и живой позой. Состояние
  // футболиста на поле не сбрасываем, ноги и цель передачи не меняем.
  stand(x, z, yaw) {
    const p = this.p;
    this.visible = true;
    this.savePosition();
    p.group.position.set(x, this.end.y, z);
    p.group.rotation.y = yaw;
    p.shadow.position.set(x, this.shadow.y, z);
  }

  restorePosition() {
    if (!this.visible) return;
    const p = this.p;
    p.group.position.copy(this.end);
    // Возвращаем исходное представление углов, включая разворот за 90°.
    p.group.rotation.copy(this.angles);
    p.shadow.position.copy(this.shadow);
  }

  restore() {
    if (!this.visible) return;
    this.fabric?.restore();
    this.hair?.restore();
    this.restorePosition();
    for (const { joint } of this.joints) joint.matrixAutoUpdate = true;
  }
}

export class FrameBlend {
  constructor(match) {
    this.m = match;
    this.bodies=new WeakMap();
    this.selectPlayers();
    this.ball = new THREE.Vector3();
    this.spin = new THREE.Quaternion();
    this.dent = new THREE.Vector3();
    this.dentEnd = new THREE.Vector3();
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

  selectPlayers() {
    const m=this.m, cast=m.changes?.cast || m.roster || m.allPlayers;
    if(this.cast===cast) return;
    this.cast=cast;
    this.players=[...cast,m.officials.referee.body,...m.officials.lines.map(l=>l.body)].map(p=>{
      if(!this.bodies.has(p)) this.bodies.set(p,new BodyBlend(p));
      return this.bodies.get(p);
    });
  }

  capture() {
    this.selectPlayers();
    const m = this.m,
      b = m.ball.mesh;
    this.state = m.state;
    this.segment = m.replay.seg;
    this.ball.copy(b.position);
    this.sequence = m.ball.seq;
    this.flightContact = m.ball.flightContact;
    this.spin.copy(b.quaternion);
    this.dent.copy(m.ball.dent);
    // Пишем видимые вершины. Во время повтора пружины уже спят.
    for (const n of this.nets) {
      n.moving = n.panel.deformed;
      if (n.moving) n.start.set(n.panel.positions);
    }
    for (const p of this.players) p.capture();
    this.card=m.inCut;
    this.cut = m.replay.cam || m.celebration.cam || this.card || m.introCam;
    if (this.cut) {
      this.eye.copy(this.cut.pos);
      this.look.copy(this.cut.look);
      this.mix = this.cut.mix ?? 1;
    }
  }

  show(k) {
    const m = this.m,
      b = m.ball.mesh;
    // После встречи с бутсой физика успевает увести мяч на полметра.
    // Внутри шага удара показываем два отрезка через ту же точку, что
    // записал повтор. По прямой между краями шага мяч мог миновать ногу.
    const volley = m.state === 'play' && this.sequence !== m.ball.seq && m.shotBy?.steps?.volley;
    const contact = m.ball.flightContact!==this.flightContact && m.ball.flightContact;
    const hit = contact ? contact.point : volley?.struck && volley.age === 0 && volley.ballAtHit;
    const at = contact ? contact.at : .5;
    // При голе положение и фаза шага непрерывны с обеих сторон свистка.
    const goal = (this.state==='play' && m.state==='goalpause') ||
      (this.state==='goalpause' && m.state==='celebration');
    this.active = (this.state === m.state || goal) && this.segment === m.replay.seg &&
      this.card===m.inCut && this.cast===(m.changes?.cast || m.roster || m.allPlayers) &&
      (hit ? hit.distanceToSquared(this.ball) < 1 && b.position.distanceToSquared(hit) < 1
           : b.position.distanceToSquared(this.ball) < 1);
    if (!this.active) return;
    this.alpha = k;
    this.ballEnd.copy(b.position);
    this.spinEnd.copy(b.quaternion);
    this.dentEnd.copy(m.ball.dent);
    m.ball.dent.lerpVectors(this.dent,this.dentEnd,k);
    if (!hit) b.position.lerpVectors(this.ball, this.ballEnd, k);
    else if (k < at) b.position.lerpVectors(this.ball, hit, k / at);
    else b.position.lerpVectors(hit, this.ballEnd, (k-at)/(1-at));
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

  // Перед общей фотографией у каждой команды шесть сзади, пятеро
  // в просветах ближнего ряда. Арбитры ждут у боковой линии вне кадра.
  lineUp() {
    this.selectPlayers();
    this.presenting = true;
    const layout = CONFIG.intro.lineups;
    const n = this.m.teams[0].players.length;
    const back = Math.ceil(n / 2);
    for (let i = 0; i < this.m.allPlayers.length; i++) {
      const slot = i % n;
      const far = slot < back;
      const col = far ? slot : slot - back + .5;
      // Ближний ряд немного уже, чтобы головы попали в просветы при перспективе.
      const row = far ? layout.back : layout.front;
      const x = (i < n ? -1 : 1) * (row.x + col * row.step);
      const z = row.z + .06 * Math.sin(i * 4);
      this.players[i].stand(x, z, -.019 * x + .10 * Math.cos(i * 3));
    }
    for (let i = this.m.allPlayers.length; i < this.players.length; i++)
      this.players[i].stand(i - this.m.allPlayers.length, CONFIG.field.width / 2, Math.PI);
  }

  restore() {
    if (this.presenting) {
      for (const body of this.players) body.restorePosition();
      this.presenting = false;
      return;
    }
    if (!this.active) return;
    const m = this.m,
      b = m.ball.mesh;
    m.controlledMarker.position.copy(this.marker);
    b.position.copy(this.ballEnd);
    b.quaternion.copy(this.spinEnd);
    m.ball.dent.copy(this.dentEnd);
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
