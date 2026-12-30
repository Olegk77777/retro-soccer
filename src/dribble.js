// Ведение поверх обычного шага. Здесь нет записи в физику мяча или в команды.
// +X у футболиста слева, +Z впереди. Координаты ступней в метрах скелета.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { CONFIG } from './config.js';
import { nextRoll } from './puddles.js';
import { touchIn, sprintCut, sprintTouchIn } from './ground.js';

const { clamp, lerp } = MathUtils;
const smooth = x => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const E = new Euler(), Q = new Quaternion(), V = new Vector3(), old = new Vector3();
const rotate = (bone, x, y, z) => bone.multiply(Q.setFromEuler(E.set(x, y, z, 'YXZ')));
const bootDistance = (f, b) => Math.hypot(f.pos.x - b.x + .23 * Math.sin(f.turn),
  f.pos.z - b.z + .23 * Math.cos(f.turn), f.pos.y - b.y);

// Мяч после проброса может уже выйти из радиуса владения. Подводим
// ногу только к моменту, когда бегущий действительно успевает его догнать.
function pursuit(p, b, rx, rz, dt, foot) {
  const P = CONFIG.player, A = P.approach;
  const a = p.ballApproach;
  const cut = sprintCut(p, p.team.match.input.move);
  const wait = sprintTouchIn(p, cut, dt);
  const damping = Math.pow(CONFIG.ball.rollFriction, 60 * dt);
  let travel = 0, roll = 1, armed = a?.contactArmed, pooled = false;
  for (let i = 0; i * dt <= .54; i++) {
    const t = i * dt;
    const x = rx + b.vel.x * travel - p.vel.x * t;
    const z = rz + b.vel.z * travel - p.vel.z * t;
    const d = Math.hypot(x, z);
    if (d > A.departRadius) armed = true;
    const controlled = p.isToucher || Math.hypot(x + p.vel.x * dt, z + p.vel.z * dt) < P.controlRadius;
    if (controlled && t >= wait && d <= (cut && !a ? P.stickyRadius : A.contactRadius)) {
      const rate = x * (b.vel.x * roll - p.vel.x) + z * (b.vel.z * roll - p.vel.z);
      if (!a || armed || (a.age + t >= A.settleTime && rate <= d * A.settleSpeed)) {
        if(pooled) foot.poolTravel=travel;
        return t;
      }
    }
    const loss=nextRoll(b,travel,roll,dt,damping);
    if(loss<damping)pooled=true;
    roll *= loss;
    travel += roll * dt;
  }
  return Infinity;
}

export class Dribble {
  constructor() {
    this.boot = new Vector3();
    this.ball = new Vector3();
    this.reset();
  }

  reset() {
    this.active = this.planning = this.brushed = this.chasing = false;
    this.side = this.load = this.bend = this.drive = this.adjust = 0;
    this.exitX = this.exitZ = this.w = this.arm = 0;
    this.aim = this.target = 0;
    this.release = CONFIG.player.stride.dribble.release;
  }

  // Таз начинает смещаться при смене команды. Плечи и внешняя рука
  // запаздывают, а стопа меняет направление только на касании.
  advance(p, steps, s, c) {
    const dt = steps.dt, C = CONFIG.player.stride.dribble;
    const m = p.team.match, app = p.ballApproach;
    // Добегание кончается после движения, а владельца выбирают до него.
    // На стыке тех же двух шагов нельзя принять свой проброс за новый пас.
    this.chasing = (app?.kind === 'dribble' || (this.chasing && p.ownEpisodeT > 0)) &&
      m.lastTouch === p && (!m.toucher || m.toucher === p) && !p.keptTouch &&
      !steps.kick && !p.pendingStrike && m.controlled === p;
    this.planning = false;
    if (this.brushed && steps.age >= this.release) this.brushed = false;
    this.active = m.state === 'play' && !steps.kick && !p.oneShot && !p.feint &&
      !p.pendingStrike && p.kickCooldown <= 0 && p.downT <= 0 && p.tackleT <= 0 &&
      !p.aerialStrike && (p.keptTouch || this.chasing) && !steps.first.ready &&
      m.ball.mesh.position.y <= CONFIG.ball.radius * 2.2;
    if (!this.active && !this.brushed && Math.abs(this.adjust) + this.load + Math.abs(this.drive) + Math.abs(this.bend) < .001) {
      this.side = this.adjust = this.load = this.drive = this.bend = this.target = 0;
      return;
    }
    let load = 0, bend = 0;
    if (this.active) {
      const move = m.controlled === p ? m.input.move : p.ai?.dribDir;
      const l = move && Math.hypot(move.x, move.z);
      const dx = l > .25 ? move.x / l : p.facing.x;
      const dz = l > .25 ? move.z / l : p.facing.z;
      this.dx = dx;
      this.dz = dz;
      this.aim = Math.atan2(dx * c - dz * s, dx * s + dz * c);
      const speed = Math.max(.2, steps.speed);
      const turn = clamp(1 - (p.vel.x * dx + p.vel.z * dz) / speed, 0, 1);
      const lateral = (dx * p.vel.z - dz * p.vel.x) / speed;
      const moving = smooth((speed - .4) / 2.6);
      const near = this.chasing && !p.isToucher ? .36 : 1;
      bend = clamp((.88 * lateral + .45 * steps.balance.sideLoad) * moving, -1, 1) * near;
      load = Math.max(turn, Math.abs(bend) * .8, steps.brake * .72) * moving * near;
    }
    this.load += (load - this.load) * (1 - Math.exp(-dt / (load > this.load ? C.set : .107)));
    this.bend += (bend - this.bend) * (1 - Math.exp(-dt / C.set));
    this.drive += (this.bend - this.drive) * (1 - Math.exp(-dt / .073));
    this.adjust += (this.target - this.adjust) * (1 - Math.exp(-dt / .06));
    this.target = 0;
  }

  read(p, steps, b, rx, rz, previous) {
    const P = CONFIG.player, C = P.stride.dribble, dt = steps.dt || 1 / 60;
    if (steps.speed < .4 && Math.hypot(b.vel.x, b.vel.z) < 1.5) return;
    const m = p.team.match;
    const fast = m.controlled === p && m.input.sprint && !m.input.feintHeld &&
      steps.speed > P.sprintTouchMinSpeed;
    this.poolTravel=null;
    const t = fast || p.ballApproach ? pursuit(p, b, rx, rz, dt, this) :
      touchIn(p, b, this.dx, this.dz);
    if (!Number.isFinite(t)) return;
    const loss = P.ground.drag;
    const travel = this.poolTravel ?? -Math.expm1(-loss*t) / loss;
    const x = rx + b.vel.x * travel - p.vel.x * t;
    const z = rz + b.vel.z * travel - p.vel.z * t;
    if (Math.hypot(x, z) > P.stickyRadius + .12) return;
    const s = Math.sin(p.rot), c = Math.cos(p.rot);
    const side = (x * c - z * s) / p.model.scale.x;
    const forward = (x * s + z * c) / p.model.scale.z;
    const phase = steps.phase + t * steps.hz * steps.move;
    // Чуть удлинить шаг или переступить. Плавно сводим фазу выноса
    // с моментом толчка без перемотки цикла и без паузы в управлении.
    const short = t < .077 && previous < .13;
    // В узком ведении нога касается мяча, пока вторая под тазом.
    // Оставляем время опустить бутсу перед следующим переносом веса.
    const compact=p.touchPeriod===P.ground.closeStep;
    const contact=compact ? C.contact : C.runContact;
    const lead=compact ? C.quickLead : C.lead;
    const swing = Math.cos(2 * Math.PI * (phase - contact)) >= 0 ? 1 : -1;
    if (!this.side || (t > lead && previous < .12) || short) {
      this.side = Math.abs(side) > (compact ? .18:.12) && t > .085 ? Math.sign(side) : swing;
      if (short) {
        const [left, right] = steps.motion.feet;
        if (left.valid && right.valid) {
          const bp = b.mesh.position;
          this.side = bootDistance(left, bp) < bootDistance(right, bp) ? 1 : -1;
        }
      }
    }
    const aim = this.side === 1 ? contact : contact-.5;
    const diff = aim - phase;
    this.target = clamp((diff - Math.round(diff)) / Math.max(t, .23), -.46, .39) * smooth(t / .077);
    if (t > lead) return;
    this.planning = true;
    steps.mx = side;
    steps.mz = forward;
    steps.meetSide = this.side;
    steps.meet = smooth(1 - t / lead);
  }

  touch(p, steps, b) {
    this.chasing = false;
    this.brushed = true;
    const C=CONFIG.player.stride.dribble;
    this.release=p.touchPeriod===CONFIG.player.ground.closeStep ? C.quickRelease:C.release;
    // При неожиданной команде доворот идёт с ближайшей ноги.
    // Первые сантиметры проводки укладываются в начало нового шага.
    this.impulse = Math.max(steps.meet, .78);
    const s = Math.sin(p.rot), c = Math.cos(p.rot);
    this.exitX = b.vel.x * c - b.vel.z * s;
    this.exitZ = b.vel.x * s + b.vel.z * c;
    this.side = 0;
    this.planning = false;
    this.target = 0;
  }

  pose(p, steps, root, body, weight) {
    const C = CONFIG.player.stride.dribble;
    const bend = this.bend * weight, drive = this.drive * weight;
    const load = this.load * weight;
    const reaching = steps.carry * steps.move * weight * smooth((steps.speed - 3.3) / 4.2);
    const reach = this.planning ? steps.meet : 0;
    const carry = this.brushed ? (1 - smooth(steps.age / this.release)) * this.impulse : 0;
    this.arm = (steps.side * carry + steps.meetSide * reach) * weight;
    this.w = Math.max(reach, carry) * weight;
    // При срезке сначала опускается внешнее бедро. На выходе таз
    // уже идёт за мячом, распрямление и движение плеч завершаются позже.
    root.y -= C.lower * load;
    root.x += .045 * drive - .019 * this.arm;
    rotate(body, .025 * load, .13 * (bend - drive) - .048 * this.arm, -.063 * bend);
    rotate(steps.spine.quaternion, .046 * load + .052 * reaching, .1 * bend, -C.lean * drive);
    rotate(steps.chest.quaternion, 0, -.13 * drive, .057 * bend);
    rotate(steps.neck.quaternion, -.052 * load - .042 * reaching, -.086 * bend, .122 * drive);
    const b = p.team.match.ball.mesh.position;
    const dx = b.x - p.group.position.x, dz = b.z - p.group.position.z;
    const s = Math.sin(p.rot), c = Math.cos(p.rot);
    this.ball.set(dx * c - dz * s, b.y, dx * s + dz * c).divide(p.model.scale);
    if (!this.w) return;
    const going = reach > carry;
    const x = going ? steps.mx : steps.tx, z = going ? steps.mz : steps.tz;
    const stretch = smooth((Math.hypot(x,z) - .52) / .35) * this.w;
    root.x += .07 * stretch * clamp(x * 2, -1, 1);
    // На длинном касании в рывке дотягиваемся переносом таза вперёд.
    // При срезке поперёк и при остановке сохраняем глубокую опору.
    const forward = smooth((steps.speed-4)/3)*smooth((z-.2)/.4);
    root.y -= (.072-.035*forward)*stretch;
    root.z += (.084+.035*forward)*stretch*clamp(z*2,-1,1);
  }

  // Короткая проводка внешней стороной подъёма. Сразу после касания
  // нога идёт на приземление, мяч продолжает катиться самостоятельно.
  foot(p, steps, leg, ankle, pitch, turn, s, c, weight) {
    const C = CONFIG.player.stride.dribble, side = leg.side;
    const lead = this.planning && side === steps.meetSide ? steps.meet : 0;
    const trail = this.brushed && side === steps.side
      ? (1 - smooth(steps.age / this.release)) * this.impulse : 0;
    const w = Math.max(lead, trail) * weight;
    this.open = w;
    if (w > 0) {
      const scale = p.model.scale;
      const next = lead / (lead + trail);
      const age = Math.min(steps.age, this.release);
      const along = 1 - Math.exp(-age * 19);
      const tx = steps.tx + .034 * this.exitX * along / scale.x;
      const tz = steps.tz + (.033 * this.exitZ * along - steps.speed * age * smooth(age / .091)) / scale.z;
      const x = lerp(tx, steps.mx, next), z = lerp(tz, steps.mz, next);
      const angle = Math.atan2(x, Math.max(.18, z));
      const cut = clamp(lerp(Math.atan2(this.exitX, this.exitZ), this.aim, next), -1, 1);
      const yaw = clamp(.5 * angle + .24 * cut + side * C.angle, -.98, .98);
      const tip = .115 - .06 * Math.abs(cut);
      Q.setFromEuler(E.set(tip, yaw, 0, 'YXZ')).multiply(leg.flat);
      V.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(Q);
      const r = CONFIG.ball.radius + .018;
      const edge = clamp(angle + .17 * side + .18 * cut, -1.42, 1.42);
      this.boot.set(x - V.x - r * Math.sin(edge) / scale.x,
        .145 + .021 * next, z - V.z - r * Math.cos(edge) / scale.z);
      if (z < .06) this.boot.z = lerp(this.boot.z, z + .115, smooth((.06 - z) / .34));
      ankle.lerp(this.boot, w);
      pitch = lerp(pitch, tip, w);
      turn = lerp(turn, yaw, w);
    }
    // Резкая смена курса между двумя шагами может отдать мяч другой
    // ноге. Каждая продолжает движение от своей последней позы на поле.
    const prev = steps.motion.feet[side === 1 ? 0 : 1];
    // После отдачи мяча ещё затухает наклон корпуса. Последняя
    // записанная бутса уже могла остаться за целый клип до этого шага.
    if ((this.active || this.brushed) && prev.valid && steps.dt && weight > .85) {
      const x = prev.pos.x - p.group.position.x, z = prev.pos.z - p.group.position.z;
      const scale = p.model.scale;
      old.set((x * c - z * s) / scale.x, prev.pos.y / scale.y, (x * s + z * c) / scale.z);
      const d = old.distanceTo(ankle);
      const max = (7.7 + (1.04 + .16 * lead) * steps.speed) * steps.dt / scale.x;
      if (d > max) ankle.lerp(old, 1 - max / d);
      // Отклонение опоры войдёт в поворот ниже. Не накапливаем его
      // второй раз, пока игрок разворачивается вслед за передачей.
      if (w > 0) {
        const from = prev.turn - p.rot;
        const delta = Math.atan2(Math.sin(turn - from), Math.cos(turn - from));
        turn = clamp(turn + clamp(delta,-17*steps.dt,17*steps.dt) - delta,-1.04,1.04);
        pitch = clamp(pitch, prev.pitch - .24, prev.pitch + .24);
      }
    }
    this.pitch = pitch;
    this.turn = turn;
  }

  clear(p,leg,ankle,pitch,turn,weight) {
    // Огибаем сферу и свободной ногой. Учитываем отрезок от пятки
    // до носка, чтобы подвод мяча на другую ногу не резал бутсу.
    if (this.active && ankle.distanceToSquared(this.ball) < .32) {
      Q.setFromEuler(E.set(pitch, turn, 0, 'YXZ')).multiply(leg.flat);
      V.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(Q);
      old.subVectors(ankle, this.ball);
      const along = clamp(-old.dot(V) / V.lengthSq(), 0, 1);
      old.addScaledVector(V, along);
      const r = (CONFIG.ball.radius + .032) / p.model.scale.x;
      const gap = Math.hypot(old.x, old.z);
      if (old.lengthSq() < r * r) {
        const k = weight * (Math.sqrt(r*r - old.y*old.y) - gap) / Math.max(.035, gap);
        ankle.x += k * old.x;
        ankle.z += k * old.z;
      }
    }
  }
}
