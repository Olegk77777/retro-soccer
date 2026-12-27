// Запускается в тестовой вкладке с уже загруженной игрой, до свистка.
// Игрок проходит прямую, затем движется приставным шагом. Измеряем,
// сколько относительно земли проезжает шип под подушечкой стопы.
import * as THREE from 'three';
import { CONFIG } from '../src/config.js';

export function checkStride(match) {
  const p = match.teams[0].players[8];
  if (!p?.mixer || match.state !== 'intro') throw Error('Нужна свежая вкладка с загруженной моделью');
  const feet = ['Left', 'Right'].map((name) => ({
    bone: p.model.getObjectByName('mixamorig' + name + 'ToeBase'),
    prev: new THREE.Vector3(),
    at: new THREE.Vector3(),
  }));
  const results = [];
  p.rot = p.group.rotation.y = 0;
  p.group.position.set(0, 0, 0);
  const dt = 1 / 60;
  for (const [vx, vz] of [
    [0, 0],
    [0, 1.5],
    [0, 4.7],
    [0, 7.8],
    [-2.8, 0],
    [0, -3.2],
  ]) {
    p.vel.set(vx, 0, vz);
    const speed = p.vel.length();
    let count = 0,
      sum = 0,
      lowest = 1,
      highest = -1,
      airborne = 0,
      peak = 0;
    for (let i = 0; i < 240; i++) {
      p.group.position.addScaledVector(p.vel, dt);
      p._updateAnim(dt, speed);
      let ground = false;
      for (const { bone, prev, at } of feet) {
        bone.getWorldPosition(at);
        if (i >= 60) {
          if (prev.y < 0.035 && at.y < 0.035) {
            count++;
            sum += Math.hypot(at.x - prev.x, at.z - prev.z);
          }
          ground ||= at.y < 0.045;
          lowest = Math.min(lowest, at.y);
          highest = Math.max(highest, at.y);
          peak = Math.max(peak, at.distanceTo(prev));
        }
        prev.copy(at);
      }
      if (i >= 60 && !ground) airborne++;
    }
    if (!Number.isFinite(peak) || !count || sum / count > 0.018)
      throw Error('Нет опоры при скорости ' + speed);
    const cm = (x) => Math.round(x * 1000) / 10;
    results.push({
      vx,
      vz,
      slide: cm(sum / count),
      min: cm(lowest),
      max: cm(highest),
      peak: cm(peak),
      contact: count,
      air: Math.round((100 * airborne) / 180),
    });
  }
  return results;
}

// Короткий пас, удар с хода, край досягаемости и неудобный пас назад.
// Измеряем настоящий носок ботинка на скелете в кадре контакта с мячом.
export function checkKickContact(match) {
  if (match.state !== 'intro') throw Error('Нужна отдельная вкладка до стартового свистка');
  const p = match.teams[0].players[8],
    b = match.ball;
  const at = new THREE.Vector3();
  const cases = [
    [0, 0.49, 0, 0, 1],
    [0.12, 0.76, 4.7, 0.3, 1],
    [-0.38, 0.66, 5.6, -0.4, 1],
    [0.95, 0.15, 5, 0.85, 1],
    [-0.96, 0.05, 6.7, -1, 0],
    [0, 1.04, 6.7, 0, 1],
    [-0.4, 0.91, 5.8, 1, -0.45],
    [0.36, 0.85, 3.1, 0, -1],
    [0.81, -0.5, 4.8, 0.9, -1],
    [-1, 0.08, 8.3, 1, 0],
    [0.84, -0.59, 3.4, -0.2, 1],
    [0.37, 0.2, 3.91, 0.74, 0.68],
    [-0.02, 0.18, 2.54, -0.9, 0.45],
  ];
  const report = [];
  for (const [x, z, speed, aimX, aimZ] of cases) {
    p.reset(0, 0, 0);
    p.vel.set(0, 0, speed);
    p.locoPhase = 0.25;
    b.mesh.position.set(x, CONFIG.ball.radius, z);
    b.vel.set(aimX * 12, 0, aimZ * 12);
    for (let n = 0; n < 16; n++) p._updateAnim(1 / 60, speed);
    const limbs = p.steps.limbs;
    const before = limbs.map((l) => [l.foot, l.arm, l.fore].map((j) => j.quaternion.clone()));
    const foot = p.kickFoot(b);
    p.steps.strike(p, 'pass', foot);
    const kick = p.steps.kick;
    if (!kick) throw Error('Контакт пропущен');
    const leg = p.steps.limbs[kick.side === 1 ? 0 : 1],
      support = p.steps.limbs[kick.side === 1 ? 1 : 0];
    leg.toe.getWorldPosition(at);
    const hit = at.distanceTo(b.mesh.position);
    support.toe.getWorldPosition(at);
    const degrees = (i, j, joint) =>
      Math.round((before[i][j].angleTo(joint.quaternion) * 180) / Math.PI);
    const boot = degrees(limbs.indexOf(leg), 0, leg.foot);
    const arms = Math.max(...limbs.flatMap((l, i) => [degrees(i, 1, l.arm), degrees(i, 2, l.fore)]));
    report.push({ x, z, hit: Math.round(100 * hit), plant: Math.round(100 * at.y), boot, arms });
    if (!Number.isFinite(hit + at.y) || hit > 0.21 || at.y > 0.09 || at.y < -0.035)
      throw Error('Стопа не встретила мяч или нет опоры ' + JSON.stringify(report.at(-1)));
  }
  const snap = report.find((r) => r.boot > 57 || r.arms > 23);
  if (snap) throw Error('Резкий поворот стопы или рук при контакте ' + JSON.stringify(snap));
  return report;
}

// Проверка между тактами. На середине шага корпус, мяч и шип должны уже
// двигаться. После показа кадра возвращаются точная поза и координаты игры.
export async function checkBetweenFrames(match) {
  const { FrameBlend } = await import('../src/frame-blend.js');
  const p = match.teams[0].players[9],
    b = match.ball,
    toe = p.steps.limbs[0].toe;
  const read = () => [
    ...p.group.position.toArray(),
    ...p.group.rotation.toArray(),
    ...b.mesh.position.toArray(),
    ...b.mesh.quaternion.toArray(),
    ...p.poseBlend.bones.flatMap((j) => [
      ...j.position.toArray(),
      ...j.quaternion.toArray(),
      j.matrixAutoUpdate,
    ]),
  ];
  const v = new THREE.Vector3(),
    at = () => toe.getWorldPosition(v).clone();
  const motion = new FrameBlend(match);
  p.group.position.set(1, 0, 1);
  p.group.rotation.set(0.02, 2.73, 0.01);
  b.mesh.position.set(1, CONFIG.ball.radius, 0);
  motion.capture();
  p.group.position.x += 0.14;
  b.mesh.position.x += 0.4;
  b.mesh.rotateY(1.25);
  toe.position.z += 3;
  const end = at(),
    saved = JSON.stringify(read());
  motion.show(0.5);
  const half = at();
  const good =
    Math.abs(p.group.position.x - 1.07) < 1e-8 &&
    Math.abs(b.mesh.position.x - 1.2) < 1e-8 &&
    half.distanceTo(end) > 0.035 &&
    half.distanceTo(end) < 0.11;
  motion.restore();
  if (!good || saved !== JSON.stringify(read()) || end.distanceTo(at()) > 1e-8)
    throw Error('Нарушена промежуточная поза или изменился игровой кадр');
  motion.capture();
  b.mesh.position.x += 35;
  motion.show(0.4);
  if (b.mesh.position.x < 36) throw Error('Склейка превратилась в полёт мяча');
  motion.restore();
  return { restored: true, step: half.distanceTo(end) };
}

// Низовые передачи с пяти направлений. Снимаем позу именно тогда, когда
// мяч впервые достигает зоны приёма, ещё до изменения его скорости игрой.
export async function checkReceiving(match) {
  if (match.state !== 'intro') throw Error('Нужна новая вкладка до свистка');
  const { reachFor } = await import('../src/ground.js');
  const p = match.teams[0].players[8],
    ball = match.ball;
  const at = new THREE.Vector3(),
    result = [];
  match.state = 'play';
  for (const speed of [7, 14, 23])
    for (const angle of [-85, -40, 0, 40, 85]) {
      p.reset(0, 0, 0);
      p.rot = p.group.rotation.y = 0;
      p.locoPhase = 0.16;
      const a = (angle * Math.PI) / 180;
      ball.vel.set(-Math.sin(a) * speed, 0, -Math.cos(a) * speed);
      const gap = reachFor(p, ball) - 0.045;
      p.team.receiver = p;
      let peak = 0;
      const prev = p.steps.limbs.map((l) => l.foot.quaternion.clone());
      for (let f = 22; f >= 0; f--) {
        ball.mesh.position.set(
          Math.sin(a) * (gap + (f * speed) / 60),
          CONFIG.ball.radius,
          Math.cos(a) * (gap + (f * speed) / 60)
        );
        match.toucher = f === 0 ? p : null;
        p.isToucher = f === 0;
        p._updateAnim(1 / 60, 0);
        p.steps.limbs.forEach((l, i) => {
          if (f < 10) peak = Math.max(peak, prev[i].angleTo(l.foot.quaternion));
          prev[i].copy(l.foot.quaternion);
        });
      }
      const dist = Math.min(
        ...p.steps.limbs.map((l) => l.toe.getWorldPosition(at).distanceTo(ball.mesh.position))
      );
      result.push({
        speed,
        angle,
        cm: Math.round(dist * 100),
        turn: Math.round((peak * 180) / Math.PI),
      });
    }
  const bad = result.find((r) => !Number.isFinite(r.cm + r.turn) || r.cm > 25 || r.turn > 23);
  if (bad) throw Error('Приём далеко от стопы или со скачком ' + JSON.stringify(bad));
  return result;
}

// Повторная выборка одного кадра исходного клипа. Между двумя выборками
// имитируем запись процедурной позы. Она не должна менять сам клип.
export function checkPoseSource(match) {
  if (match.state !== 'intro') throw Error('Нужна новая вкладка до свистка');
  const p = match.teams[0].players[9],
    j = p.steps.limbs[1].fore;
  p.setReplayPose('fallen', 0.15);
  const expected = j.quaternion.clone();
  j.rotateZ(0.55);
  p.setReplayPose('fallen', 0.15);
  const delta = expected.angleTo(j.quaternion);
  p.endReplayPose();
  if (!(delta < 0.001)) throw Error('Старая поза попала в исходный клип, отклонение ' + delta);
  return delta;
}

// Если новый клип продолжает тот же равномерный шаг, переход не должен
// удваивать скорость на втором кадре. Двигаем одну кость на 1 см за такт.
export async function checkConstantTurn() {
  const { PoseBlend } = await import('../src/pose.js');
  const j = new THREE.Bone(),
    blend = new PoseBlend(j);
  let delta = 0;
  for (let f = 0; f < 16; f++) {
    blend.track();
    if (f === 4) blend.begin(0.15);
    j.position.x = f;
    j.rotation.y = 0.07 * f;
    blend.apply();
    delta = Math.max(delta, Math.abs(j.rotation.y - 0.07 * f), Math.abs(j.position.x - f));
  }
  if (!(delta < 1e-6)) throw Error('Двойной перенос при смене клипа ' + delta);
  return delta;
}
