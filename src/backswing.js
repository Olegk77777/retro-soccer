// Настоящий замах в записи. В игре мяч уходит в такт команды, поэтому нога не
// успевает отойти назад. Но для уже записанных кадров момент касания известен:
// опора встаёт у мяча, бедро уходит за корпус, голень складывается и догоняет.
// Переписываем только позу бьющего. Мяч, время, путь по полю и само касание
// остаются прежними.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { CONFIG } from './config.js';

const { clamp, lerp } = MathUtils;
const smooth = x => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const V = new Vector3(), foot = new Vector3(), spot = new Vector3();
const Q = new Quaternion(), T = new Quaternion();
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

// Ключи идут от начала замаха к мячу: секунды до касания, бедро, колено.
export function swingAt(keys, left, out = []) {
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] > left) i++;
  const a = keys[i], b = keys[i + 1];
  const u = clamp((a[0] - left) / (a[0] - b[0]), 0, 1);
  // Скорость на стыках берём по соседним ключам, иначе бедро идёт рывками.
  const p = keys[i - 1] || a, n = keys[i + 2] || b, u2 = u * u, u3 = u2 * u;
  for (let j = 1; j < 3; j++) {
    const ma = (b[j] - p[j]) / (p[0] - b[0] || 1) * (a[0] - b[0]);
    const mb = (n[j] - a[j]) / (a[0] - n[0] || 1) * (a[0] - b[0]);
    out[j - 1] = (2 * u3 - 3 * u2 + 1) * a[j] + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * b[j] + (u3 - u2) * mb;
  }
  return out;
}

const copy = bones => bones.map(b => ({ q: b.quaternion.clone(), p: b.position.clone() }));

export class Backswing {
  constructor() {
    this.angles = [0, 0];
  }

  // Снимок касания только что сделан, в костях стоит его поза.
  // tape умеет перебрать прошлые кадры: each(limit, frame => …).
  rewrite(tape, p, from) {
    const S = p.steps, kick = S.kick, C = CONFIG.replay.backswing;
    const time = Math.min(C.time, from);
    if (time < C.least) return 0;
    const bones = p.poseBlend.bones, hit = copy(bones);
    const at = new Map(bones.map((b, i) => [b, hit[i]]));
    const leg = S.limbs[kick.side === 1 ? 0 : 1], stand = S.limbs[kick.side === 1 ? 1 : 0];
    const side = kick.side, scale = p.model.scale;
    const force = (kick.pass ? lerp(.3, .55, smooth((kick.pace - .2) / .4)) :
      kick.jab ? .5 : kick.chip ? .62 : lerp(.78, 1, smooth((kick.pace - .3) / .5))) *
      (.55 + .45 * smooth(time / C.time));
    // Куда встала опорная бутса в кадре касания. Это точка поля.
    const g = p.group.position, yaw = p.group.rotation.y;
    S.ankleAt(stand, V).multiply(scale);
    const px = g.x + V.x * Math.cos(yaw) + V.z * Math.sin(yaw);
    const pz = g.z - V.x * Math.sin(yaw) + V.z * Math.cos(yaw);
    const py = V.y / scale.y, turn = yaw + S.footYaw(stand);
    const speed = Math.hypot(p.vel.x, p.vel.z);
    // Раньше нога до мяча не дотянется, поэтому на бегу опора короче.
    const land = clamp(C.reach / Math.max(.1, speed), C.landLast, C.land);
    let count = 0;
    tape.each(time, frame => {
      const left = frame.left;
      if (!frame.load()) return;
      const enter = smooth((time - left) / C.enter);
      const arc = force * smooth((time - left) / (time - C.peak)) * smooth(left / C.close);
      const near = smooth(1 - left / C.whip);
      const old = copy(bones);
      const s = Math.sin(frame.yaw), c = Math.cos(frame.yaw);
      S.ankleAt(stand, foot).multiply(scale);
      foot.set(frame.x + foot.x * c + foot.z * s, foot.y / scale.y, frame.z - foot.x * s + foot.z * c);

      // Таз и корпус приходят в позу касания заранее. Поверх неё — натянутая
      // дуга: бедро отстаёт, грудь раскрыта в другую сторону, плечи сзади.
      for (const b of [S.hips, S.spine, S.mid, S.chest, S.neck, S.head]) {
        b.quaternion.copy(at.get(b).q);
        b.position.copy(at.get(b).p);
      }
      const twist = (bone, x, y, z) => {
        if (z) bone.quaternion.multiply(Q.setFromAxisAngle(Z, z * arc));
        if (y) bone.quaternion.multiply(Q.setFromAxisAngle(Y, y * arc));
        if (x) bone.quaternion.multiply(Q.setFromAxisAngle(X, x * arc));
      };
      S.moveHips(-side * .02 * arc, -C.sink * arc, -C.behind * arc,
        C.tilt * arc, C.pelvis * arc * side, C.side * arc * side);
      twist(S.spine, -C.arch * .55, -side * C.coil * .45, 0);
      twist(S.chest, -C.arch * .45, -side * C.coil * .55, 0);
      twist(S.neck, C.arch * .8, side * C.coil * .55, 0);
      for (const limb of S.limbs) for (const b of [limb.shoulder, limb.arm, limb.fore, limb.hand])
        b.quaternion.copy(at.get(b).q);
      S.openArm(p.model, stand, C.arm * arc);

      // Бьющая нога: бедро назад, пятка к тазу, потом хлёст голени.
      const [hip, bend] = swingAt(C.keys, left, this.angles).map((v, i) => lerp(C.calm[i], v, force));
      for (let i = 0, knee = bend; i < 3; i++) {
        S.swingLeg(leg, hip, knee, side * C.open * smooth(left / .1), C.point);
        const low = C.clear - S.toeAt(leg, V).y;
        if (low <= 0) break;
        knee += 2.3 * low; // носок не чертит по траве, лишнее забирает колено
      }
      for (const b of [leg.upper, leg.lower, leg.foot, leg.toe]) b.quaternion.slerp(at.get(b).q, near);

      // До касания травы вторая нога летит к своей точке, потом стоит.
      const fly = smooth((time - left) / Math.max(.001, time - land));
      const far = Math.hypot(px - foot.x, pz - foot.z);
      spot.set(lerp(foot.x, px, fly) - frame.x, 0, lerp(foot.z, pz, fly) - frame.z);
      const y = lerp(foot.y, lerp(.085, py, 1 - smooth(left / .05)), fly) + C.lift * Math.sin(Math.PI * fly) * smooth(far / .4);
      V.set((spot.x * c - spot.z * s) / scale.x, y, (spot.x * s + spot.z * c) / scale.z);
      S.plantLeg(stand, V, -.22 * Math.sin(Math.PI * fly) * smooth(far / .4), turn - frame.yaw);

      if (enter < 1) bones.forEach((b, i) => {
        T.copy(b.quaternion);
        V.copy(b.position);
        b.quaternion.copy(old[i].q).slerp(T, enter);
        b.position.copy(old[i].p).lerp(V, enter);
      });
      frame.save();
      count++;
    });
    bones.forEach((b, i) => {
      b.quaternion.copy(hit[i].q);
      b.position.copy(hit[i].p);
    });
    return count;
  }
}
