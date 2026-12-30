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

// Соперник увёл пас за такт до приёма. Проверяем возврат по обеим ногам
// в сцене, где обычный тест приёма заканчивался бы в момент касания.
export async function checkIntercepted(match) {
  if (match.state !== 'intro') throw Error('Нужна новая вкладка до свистка');
  const { reachFor } = await import('../src/ground.js');
  const p=match.teams[0].players[8], ball=match.ball;
  const at=new THREE.Vector3(), results=[];
  match.state='play';
  match.controlled=null;
  for (const angle of [-80,-30,0,30,80]) {
    p.reset(0,0,0);
    p.rot=p.group.rotation.y=0;
    p.locoPhase=.16;
    p.isToucher=false;
    p.team.receiver=p;
    match.toucher=null;
    const a=angle*Math.PI/180, s=Math.sin(a), c=Math.cos(a);
    const legs=p.steps.limbs;
    const prev=legs.map(l=>l.foot.quaternion.clone());
    const toes=legs.map(l=>l.toe.getWorldPosition(new THREE.Vector3()));
    let ready=0, turn=0, travel=0;
    ball.vel.set(-13.2*s,0,-13.2*c);
    const gap=reachFor(p,ball)-.045;
    for (let i=-22;i<=14;i++) {
      if (i===0) {
        match.toucher=match.teams[1].players[4];
        p.team.receiver=null;
        ball.vel.set(9*s,0,9*c);
      }
      const d=gap+i*(i<0 ? -.22 : .15);
      ball.mesh.position.set(s*d,CONFIG.ball.radius,c*d);
      p._updateAnim(1/60,0);
      if (i===-1) ready=p.steps.meet;
      legs.forEach((l,j)=>{
        l.toe.getWorldPosition(at);
        if (i>=0) {
          turn=Math.max(turn,prev[j].angleTo(l.foot.quaternion)*180/Math.PI);
          travel=Math.max(travel,100*at.distanceTo(toes[j]));
        }
        toes[j].copy(at);
        prev[j].copy(l.foot.quaternion);
      });
    }
    results.push({ angle, turn:Math.round(turn), cm:Math.round(travel) });
    if (!(ready>.7 && p.steps.meet===0 && turn<15 && travel<14))
      throw Error('Рывок после перехвата ' + JSON.stringify(results.at(-1)));
  }
  return results;
}

// Дуга под нагрузкой, остановка, новый старт и смена стороны опеки.
// По прямой обе стопы могут стоять идеально, а в вираже ехать с корпусом.
// Смотрим на настоящий шип и на высоту таза, независимо от расчёта шага.
export function checkCuts(match) {
  const p = match.teams[1].players[5], dt = 1/60;
  if (!p.steps || match.state !== 'intro') throw Error('Нужна новая вкладка до свистка');
  const hips = new THREE.Vector3(), head = hips.clone(), v = hips.clone();
  const prev = p.steps.limbs.map(() => v.clone());
  match.state = 'play';
  match.toucher = null;
  match.controlled = null;
  const report = {};
  const limits = { curve:[.9,2.5], brake:[1.1,5.5], mark:[1,4.5] };
  for (const drill of ['curve', 'brake', 'mark']) {
    const slips = [];
    let minToe = 1, clear = 0, load = 0, lean = 0, narrow = Infinity, wide = 0;
    for (let trial=0; trial<8; trial++) {
      p.reset(0,0,0);
      p.locoPhase = trial/8;
      p.guarding = drill === 'mark';
      for (let i=0; i<180; i++) {
        const a = drill === 'curve' ? 1.16*Math.sin(i*.057) : 0;
        const speed = drill === 'brake' ? Math.max(0,Math.min(6.2,Math.max((75-i)*.36,(i-95)*.24), (180-i)*.32)) : 5.4;
        if (drill === 'mark') p.vel.set(2.35*Math.sin(.095*i),0,0);
        else p.vel.set(speed*Math.sin(a),0,speed*Math.cos(a));
        p.rot = p.group.rotation.y = a;
        p.group.position.addScaledVector(p.vel,dt);
        match.ball.mesh.position.copy(p.group.position);
        match.ball.mesh.position.y = CONFIG.ball.radius;
        match.ball.mesh.position.z += drill === 'mark' ? 1.9 : 6;
        p._updateAnim(dt,p.vel.length());
        p.steps.hips.getWorldPosition(hips);
        p.steps.head.getWorldPosition(head);
        if (i>=36) {
          load += hips.y / p.model.scale.y;
          lean += (head.z-hips.z) / p.model.scale.z;
        }
        let planted = false;
        for(let j=0; j<2; j++) {
          p.steps.limbs[j].toe.getWorldPosition(v);
          if (i>=36) {
            if (v.y < .035 && prev[j].y < .035)
              slips.push(Math.hypot(v.x-prev[j].x,v.z-prev[j].z));
            minToe = Math.min(minToe,v.y);
            planted ||= v.y < .048;
          }
          prev[j].copy(v);
        }
        if (i>=36) {
          if (!planted) clear++;
          if (drill === 'mark') {
            // Защитник смотрит вдоль +Z. Знак разности важен, расстояние
            // по модулю скроет перекрещивание ног на смене стороны.
            narrow = Math.min(narrow,prev[0].x-prev[1].x);
            wide = Math.max(wide,prev[0].x-prev[1].x);
          }
        }
      }
    }
    slips.sort((a,b)=>a-b);
    const cm = x => Math.round(x*1000)/10;
    report[drill] = { contacts:slips.length, mean:cm(slips.reduce((a,b)=>a+b,0)/slips.length),
      p95:cm(slips[Math.floor(slips.length*.95)]), minToe:cm(minToe),
      air:Math.round(100*clear/(8*144)), hips:cm(load/(8*144)), reach:cm(lean/(8*144)) };
    if (drill === 'mark') report.mark.width = [cm(narrow),cm(wide)];
    const [mean,rare] = limits[drill], row = report[drill];
    if (!(row.contacts > 350 && row.mean <= mean && row.p95 <= rare && row.minToe >= -1))
      throw Error('Скольжение или провал опорной ноги ' + drill + ' ' + JSON.stringify(row));
  }
  if (!(report.mark.hips < 87 && report.mark.reach > 14 && report.mark.air <= 5))
    throw Error('Защитник не перенёс вес на переднюю часть стопы ' + JSON.stringify(report.mark));
  if (!(report.mark.width[0] >= 12 && report.mark.width[1] <= 140))
    throw Error('Защитник перекрестил или слишком широко расставил ноги ' + report.mark.width);
  return report;
}

// Игрок поворачивается на месте. Точка опоры должна меняться, даже когда
// линейная скорость равна нулю. Проверяем обе стороны и разные фазы шага.
export function checkPivot(match) {
  if(match.state!=='intro') throw Error('Нужна свежая вкладка до свистка');
  const p=match.teams[0].players[8], dt=1/60, point=new THREE.Vector3();
  match.controlled=match.toucher=null;
  match.state='play';
  match.ball.mesh.position.set(18,CONFIG.ball.radius,0);
  const result=[];
  for(const side of [-1,1]) for(let i=0;i<6;i++) {
    p.reset(0,0,0);
    p.locoPhase=i/6;
    const prev=p.steps.limbs.map(()=>point.clone());
    const height=[0,0];
    let contacts=0, distance=0, gap=0;
    for(let j=-24;j<90;j++) {
      p.rot=p.group.rotation.y=side*Math.PI*THREE.MathUtils.smoothstep(j,0,29);
      p._updateAnim(dt,0);
      p.steps.limbs.forEach((leg,k)=>{
        leg.toe.getWorldPosition(point);
        if(j>=0 && j<36) {
          height[k]=Math.max(height[k],point.y);
          if(Math.max(point.y,prev[k].y)<.035) {
            distance+=Math.hypot(point.x-prev[k].x,point.z-prev[k].z);
            contacts++;
          }
        }
        prev[k].copy(point);
      });
      if(j>=0 && j<36 && Math.min(prev[0].y,prev[1].y)>.05)gap++;
    }
    const mm=distance*1000/Math.max(1,contacts);
    const row={side,i,contacts,mm,height,gap};
    if(!(contacts>=20 && Math.min(...height)>.058 && mm<12 && gap<5 &&
        Math.max(prev[0].y,prev[1].y)<.035 && p.group.position.length()<1e-6))
      throw Error('Поворот на двух скользящих стопах '+JSON.stringify(row));
    result.push(row);
  }
  return result;
}

// Боковые записи S1 и S3 (Arellano и др., PLOS ONE, 2015).
// Частоту считаем по полным циклам. Колено и толчок — по ногам
// после всех поправок, чтобы подъём таза не оторвал бутсы от газона.
export function checkRunForm(match) {
  if(match.state!=='intro') throw Error('Нужна свежая вкладка до свистка');
  match.controlled=match.toucher=null;
  match.state='play';
  match.ball.mesh.position.set(25,CONFIG.ball.radius,0);
  const dt=1/60, deg=180/Math.PI, result=[];
  const hip=new THREE.Vector3(), knee=hip.clone(), ankle=hip.clone(), toe=hip.clone();
  for(const slot of [8,9]) for(const speed of [3,5.9,9]) {
    const p=match.teams[0].players[slot];
    p.reset(0,-16,0);
    p.locoPhase=.17;
    p.guarding=false;
    p.vel.set(0,0,speed);
    let steps=0, loaded=0, high=0, low=2, bend=0, back=0, lift=0, pass=0, drive=0;
    // Резкий обрыв маха виден по изменению угла, пройденного за кадр.
    const previous=p.steps.limbs.map(()=>({turn:new THREE.Quaternion(),spin:0,toe:toe.clone()}));
    let kneeDelta=0, contacts=0, drift=0;
    for(let n=-45;n<180;n++) {
      const phase=p.steps.phase;
      p.group.position.addScaledVector(p.vel,dt);
      p._updateAnim(dt,speed);
      if(n<0) continue;
      steps+=2*((p.steps.phase-phase+1)%1);
      for(const [i,leg] of p.steps.limbs.entries()) {
        const last=previous[i];
        const angle=leg.lower.quaternion.angleTo(last.turn)*deg;
        if(n>1) kneeDelta=Math.max(kneeDelta,Math.abs(angle-last.spin));
        last.turn.copy(leg.lower.quaternion);
        last.spin=angle;
        leg.upper.getWorldPosition(hip);
        leg.lower.getWorldPosition(knee);
        leg.foot.getWorldPosition(ankle);
        leg.toe.getWorldPosition(toe);
        // Обе точки замера должны лежать в опоре, без подлёта к газону.
        if(n>0 && Math.max(toe.y,last.toe.y)<.018) {
          contacts++;
          drift+=Math.hypot(toe.x-last.toe.x,toe.z-last.toe.z);
        }
        last.toe.copy(toe);
        const thigh=Math.atan2(knee.z-hip.z,hip.y-knee.y)*deg;
        const shin=Math.atan2(ankle.z-knee.z,knee.y-ankle.y)*deg;
        high=Math.max(high,hip.y);
        low=Math.min(low,hip.y);
        lift=Math.max(lift,thigh);
        back=Math.min(back,thigh);
        if(toe.y<.035) {
          loaded++;
          if(Math.abs(ankle.z-hip.z)<.095) pass++;
          if(ankle.z<hip.z-.26 && thigh<0) drive++;
          bend=Math.max(bend,thigh-shin);
        }
      }
    }
    const rate=steps/(180*dt), rise=(high-low)/p.model.scale.y;
    const slideMm=1000*drift/Math.max(1,contacts);
    const row={slot,speed,rate,loaded,bend,back,lift,pass,drive,rise,kneeDelta,contacts,slideMm};
    if(!(contacts>=12 && slideMm<2.5)) throw Error('Скольжение опорной стопы '+JSON.stringify(row));
    if(!(kneeDelta<10)) throw Error('Рывок голени при беге '+JSON.stringify(row));
    const target=speed===3 ? 2.72 : speed===9 ? 4.08 : 3.5;
    if(!(Math.abs(rate-target)<.16 && loaded>48 && pass>6 && drive>4 &&
        bend>20 && bend<50 && back < -13 && lift>(speed===9 ? 65 : 39) &&
        rise>.024 && rise<.10))
      throw Error('Высота таза, частота или разгибание опорной ноги '+JSON.stringify(row));
    result.push(row);
  }
  return result;
}
