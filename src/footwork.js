// Шаги строятся в метрах до поворота и масштабирования всей фигуры.
// Ось +Z направлена вперёд, +X — влево для самого футболиста.
// Кости в GLB измерены в сантиметрах. Направление к следующему суставу — +Y.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { KeeperPose, clearTurf } from './keeper-pose.js';
import { reachFor, touchIn } from './ground.js';
import { FieldBalance, Support } from './balance.js';
import { StrikeMotion, groundShot } from './strike-motion.js';
import { FirstTouch } from './inside-foot.js';
import { Dribble } from './dribble.js';
import { ReceiveMotion } from './receive-motion.js';
import { FeintMotion, wrongFoot } from './feint-motion.js';
import { duelPose, Header } from './duel-motion.js';
import { VolleyMotion } from './volley-motion.js';
import { gaitOf } from './gait.js';

const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const smooth = (v) => ((v = clamp(v, 0, 1)), v * v * (3 - 2 * v));
const xAxis = new THREE.Vector3(1, 0, 0);
const shinFrame = new THREE.Quaternion(0, 0, 1, 0);
const dir = new THREE.Vector3(),
  axis = new THREE.Vector3(),
  pole = new THREE.Vector3();
const knee = new THREE.Vector3(),
  ankle = new THREE.Vector3(),
  root = new THREE.Vector3();
const hip = new THREE.Vector3(),
  target = new THREE.Vector3();
const shoe = new THREE.Vector3(),
  contact = new THREE.Vector3(),
  planted = new THREE.Vector3();
const basis = new THREE.Matrix4(),
  euler = new THREE.Euler();
const q = new THREE.Quaternion(),
  parent = new THREE.Quaternion(),
  dest = new THREE.Quaternion();
const body = new THREE.Quaternion(),
  thigh = new THREE.Quaternion(),
  calf = new THREE.Quaternion();

// Вдоль голени или бедра. Обе кости поворачиваются в одной плоскости.
function align(out, direction) {
  pole.crossVectors(axis, direction);
  return out.setFromRotationMatrix(basis.makeBasis(axis, direction, pole));
}

function legIK(leg, ankle, footPitch, turn, weight, flex, crouch, roll = 0, open = 0, relax = 0, hinge = 0) {
  const { upper, lower, foot, toe, a, b, side } = leg;
  hip.copy(upper.position).multiplyScalar(0.01).applyQuaternion(body).add(root);
  dir.subVectors(ankle, hip);
  // Около полного выпрямления даже миллиметр превращается в заметный
  // рывок колена. Плавно приближаемся к границе досягаемости с двух сторон.
  const C = CONFIG.player.stride;
  const limit = a + b - C.slack;
  const gap = (limit - dir.length()) / flex;
  const length = Math.max(Math.abs(a - b) + 0.005, limit - flex * Math.log1p(Math.exp(gap)));
  dir.normalize();
  // В пасе щёчкой нога раскрывается из бедра. Голеностопу остаётся
  // только часть угла между бегом и направлением паса.
  pole.set((0.11 + 0.94 * crouch + Math.abs(roll) * 0.57) * side + Math.sin(open), 0, Math.cos(open));
  if (hinge) {
    // При проходе стопы выше колена продольная ось игрока почти
    // параллельна ноге. Переносим плоскость сгиба вместе с бедром.
    target.set(0,-1,0).applyQuaternion(body);
    q.setFromUnitVectors(target,dir);
    const out=clamp(.08*side+.63*open,-.44,.44);
    target.set(Math.sin(out),0,Math.cos(out)).applyQuaternion(body).applyQuaternion(q);
    pole.lerp(target,hinge);
  }
  axis.crossVectors(dir, pole).normalize();
  pole.crossVectors(axis, dir);
  const along = (length * length + a * a - b * b) / (2 * length);
  const bend = Math.sqrt(Math.max(0, a * a - along * along));
  if (roll) {
    clearTurf(pole, dir, hip.y + dir.y * along, bend, 0.105, leg.kneePole);
    leg.kneePole.copy(pole);
    axis.crossVectors(dir, pole).normalize();
  } else if (leg.kneePole) leg.kneePole.set(0, 0, 0);
  knee.copy(dir).multiplyScalar(along).addScaledVector(pole, bend);
  // Не растягиваем бедро, даже когда игровой мяч уже ушёл за пределы шага.
  target.copy(dir).multiplyScalar(length).sub(knee).normalize();
  align(thigh, knee.normalize());
  align(calf, target);
  upper.quaternion.slerp(q.copy(body).invert().multiply(thigh), weight);
  lower.quaternion.slerp(q.copy(thigh).invert().multiply(calf), weight);

  // Пока пятка идёт под бедро, голеностоп расслаблен. Направление
  // носка следует за уже решённой голенью. Шипы должны выйти из травы
  // до начала поворота, перед постановкой управление возвращаем шагу.
  if (relax>0) {
    const height=hip.y+dir.y*length;
    const follow=clamp(Math.atan2(-target.z,-target.y)+.047,0,1.79);
    footPitch+=Math.max(0,follow-footPitch)*relax*smooth((height-.169)/.147);
  }
  leg.swingPitch=footPitch;
  dest.setFromEuler(euler.set(footPitch, turn, roll, roll ? 'ZXY' : 'YXZ'));
  q.copy(calf).invert().multiply(dest);
  if (hinge) {
    // Носок продолжает линию голени. Небольшой поворот голеностопа
    // допускает удар щёчкой, остальной разворот принимает таз.
    dest.copy(shinFrame).multiply(q);
    euler.setFromQuaternion(dest,'YXZ');
    euler.x=clamp(euler.x,-.34,.83);
    euler.y=clamp(euler.y,-.39,.39);
    euler.z=clamp(euler.z,-.24,.24);
    dest.setFromEuler(euler).premultiply(shinFrame);
    q.slerp(dest,hinge);
  }
  foot.quaternion.slerp(q.multiply(leg.flat), weight);
  toe.quaternion.slerp(leg.toeFlat, weight);
  return length;
}

// При переносе ноги скорость в момент отрыва и постановки равна скорости
// газона в системе игрока. В середине переноса пятка поднимается за спиной.
function stepPath(phase, support, stride) {
  const half = support * 0.5;
  if (Math.abs(phase) <= half) return -phase * stride;
  const t = ((phase < 0 ? phase + 1 : phase) - half) / (1 - support);
  return stride * (smooth(t) - support * 0.5 - t * (1 - support));
}

// Вынос колена опережает середину маха. На обоих концах скорость нулевая.
const unfoldEarly = u => Math.sin(Math.PI*Math.min(1,u*1.35))**2;

function localRotation(bone, model) {
  const out = new THREE.Quaternion();
  for (let o = bone; o && o !== model; o = o.parent) out.premultiply(o.quaternion);
  return out.normalize();
}

function armPose(leg, model, swing, run, guard, keeper, height, spread, brace, extend, foreSwing, throwing) {
  // Ориентируем плечо и предплечье от позы привязки. При торможении руки
  // расходятся, у бегущего локоть вынесен за спину, у защитника — вбок.
  const { arm, fore, hand, side } = leg;
  parent.identity();
  for (let o = arm.parent; o && o !== model; o = o.parent) parent.premultiply(o.quaternion);
  axis.copy(xAxis).multiplyScalar(side);
  if (keeper)
    dir.set(side*(.35+.47*keeper+.87*spread),-.95+.33*height+.12*spread,
      .09+.51*keeper+.34*height+.62*swing-.28*spread);
  else if (leg.support)
    dir.set(side * (.16 + .08 * run + .33 * guard + spread + .26 * extend),
      -1 + .19 * run + .33 * brace + .57 * extend, -.07 - .32 * run + swing + .21 * brace);
  else dir.set(side * (0.22 + 0.25 * guard + 0.07 * run), -1 + 0.19 * run, -0.13 - 0.44 * run + swing);
  dir.normalize();
  thigh.setFromUnitVectors(axis, dir).multiply(leg.restArm);
  arm.quaternion.copy(parent).invert().multiply(thigh);
  target.copy(dir);
  if (keeper) dir.set(side*(.23-.44*keeper+1.06*spread),
    -.78+.75*keeper+.71*height+.27*swing+.22*spread,1-.46*spread);
  else if (leg.support) {
    // Локоть проходит за корпусом. На замахе назад кисть остаётся снаружи
    // шорт, на выносе идёт к середине груди, при опеке раскрывается вбок.
    dir.set(side * (.08 - .31 * run - .19 * swing + .21 * guard + .56 * spread + .63 * extend),
      -1 + (throwing ? .89:.79)*run + (throwing ? .84:1.01)*swing + .32*brace + .28*extend,
      (throwing ? .28+.62*run+.25*swing : .21+.59*run+.21*swing) + .31*guard);
  }
  else
    dir.set(
      -side * (0.015 + 0.46 * run + 0.18 * swing),
      -0.94 + 0.74 * run + 1.18 * swing,
      0.19 + 0.72 * run + 0.38 * swing + 0.2 * guard
    );
  dir.normalize();
  // Инерция предплечья в плоскости движения. В переносе локоть
  // уже проходит мимо корпуса, когда кисть ещё меняет направление.
  if (foreSwing) dir.applyAxisAngle(xAxis,-foreSwing);
  calf.setFromUnitVectors(target, dir).multiply(thigh).multiply(leg.restFore);
  if (leg.support && !throwing) {
    // При выносе кисти к груди большой палец приподнят, ладонь
    // поворачивается внутрь. Угол ищем вокруг оси предплечья,
    // оставляя часть естественного скручивания на взмахе.
    axis.copy(leg.palm).applyQuaternion(calf);
    const turn = Math.atan2(side*(axis.y*dir.z-axis.z*dir.y), -side*axis.x);
    const release = (1-smooth((Math.abs(dir.x)-.46)/.42))*(1-.68*clamp(guard,0,1));
    const twist = clamp(turn,-.92,.92)*(.27+.43*run)*release*
      (1-smooth((Math.abs(turn)-1.61)/(Math.PI-1.61)));
    calf.premultiply(q.setFromAxisAngle(dir,twist));
  }
  fore.quaternion.copy(thigh).invert().multiply(calf);
  hand.quaternion.copy(leg.restHand);
}

// Направления плеча и предплечья задаём отдельно, в осях футболиста.
// При сильном наклоне ладонь остаётся наверху, локоть не распрямляется в линию.
function strikeArm(leg, model, support, strength, across, weight) {
  if (weight<=0) return;
  const {side,arm,fore,hand}=leg;
  parent.identity();
  for (let o=arm.parent;o && o!==model;o=o.parent) parent.premultiply(o.quaternion);
  const w=strength, u=across;
  if (support) {
    dir.set(side*(.75-.18*u),-.56+1.36*w-1.34*u,.42-.91*u);
    target.set(side*(.39+.24*u),-.39+1.62*w-1.82*u,.53-.35*u);
  } else {
    dir.set(side*(.41+.22*w-.43*u),-.89+.40*w-.14*u,-.63+1.28*u);
    target.set(side*(.26+.18*w-1.13*u),-.63+.28*w+.85*u,.11+.57*u);
  }
  dir.normalize();
  target.normalize();
  thigh.setFromUnitVectors(axis.copy(xAxis).multiplyScalar(side),dir).multiply(leg.restArm);
  calf.setFromUnitVectors(dir,target).multiply(thigh).multiply(leg.restFore);
  arm.quaternion.slerp(q.copy(parent).invert().multiply(thigh),weight);
  fore.quaternion.slerp(q.copy(thigh).invert().multiply(calf),weight);
  hand.quaternion.slerp(q.setFromEuler(euler.set(.13*side,.17*side,.09)).multiply(leg.restHand),weight);
}

export class Footwork {
  constructor(p, keeper=p.isKeeper) {
    this.balance = !keeper && p.team ? new FieldBalance() : null;
    this.motion = this.balance ? new StrikeMotion() : null;
    this.feint = this.balance ? new FeintMotion() : null;
    this.receive = this.balance ? new ReceiveMotion() : null;
    this.dribble = this.balance ? new Dribble() : null;
    this.first = this.balance ? new FirstTouch() : null;
    const bone = (n) => p.model.getObjectByName('mixamorig' + n);
    this.hips = bone('Hips');
    this.spine = bone('Spine');
    this.mid = bone('Spine1');
    this.midRest = this.mid.quaternion.clone();
    this.chest = bone('Spine2');
    this.head = bone('Head');
    this.neck = bone('Neck');
    this.rootQ = localRotation(this.hips.parent, p.model);
    this.up = this.rootQ.clone().invert();
    this.limbs = ['Left', 'Right'].map((name, i) => {
      const part = (n) => bone(name + n);
      const upper = part('UpLeg'),
        lower = part('Leg'),
        foot = part('Foot'),
        toe = part('ToeBase');
      const arm = part('Arm'),
        fore = part('ForeArm'),
        hand = part('Hand');
      const shoulder = part('Shoulder');
      return {
        upper,
        lower,
        foot,
        toe,
        arm,
        fore,
        hand,
        shoulder,
        restShoulder: shoulder.quaternion.clone(),
        side: i ? -1 : 1,
        support: this.balance ? new Support() : null,
        plant: keeper ? new Support() : null,
        a: lower.position.length() * 0.01,
        b: foot.position.length() * 0.01,
        flat: localRotation(foot, p.model),
        toeFlat: toe.quaternion.clone(),
        ox: 0, oz: 0, went: 0, // вынос стопы в осях поля и пройденная часть переноса
        early: 0, tip: 0, // на сколько циклов нога оторвалась раньше срока и подъём на носок
        ball: toe.position.clone().multiplyScalar(.01).applyQuaternion(localRotation(foot, p.model)).z,
        toeAxis: xAxis.clone().applyQuaternion(localRotation(foot, p.model).invert()),
        restArm: localRotation(arm, p.model),
        restFore: fore.quaternion.clone(),
        palm: new THREE.Vector3(0,-1,0).applyQuaternion(localRotation(fore,p.model).invert()),
        beforeArm: new THREE.Quaternion(),
        beforeFore: new THREE.Quaternion(),
        restHand: hand.quaternion.clone(),
        elbowPole: keeper ? new THREE.Vector3() : null,
        kneePole: keeper ? new THREE.Vector3() : null,
        saveArm: keeper ? new THREE.Quaternion() : null,
        saveFore: keeper ? new THREE.Quaternion() : null,
      };
    });
    this.keeper = keeper ? new KeeperPose() : null;
    this.offset = p.animPhase * TAU;
    this.manner = gaitOf(this.balance ? p.look : null, p.ability);
    // Разный вынос плеча и характер возврата пятки при общей частоте шага.
    this.recovery = .131 + .018 * Math.sin(this.offset);
    this.strokeLead = .42 + .053 * Math.cos(this.offset);
    this.relaxedSide = Math.sin(this.offset) < 0 ? -1 : 1;
    this.reset();
  }

  reset() {
    this.volley = this.header = null;
    this.balance?.reset();
    this.motion?.reset();
    this.first?.reset();
    this.dribble?.reset();
    this.advancedAt = this.receivedAt = null;
    this.dt = 0;
    this.t = 0;
    this.effort = this.breath = this.underBall = 0;
    this.goalLift = 0;
    this.carry = 0;
    this.defence = 0;
    this.brake = 0;
    this.kick = null;
    this.atCenter=0;
    this.wind = 0;
    this.windSide = -1;
    this.prepared = 0;
    this.keeper?.reset();
    for (const leg of this.limbs) {
      leg.stretching = false;
      leg.support?.reset();
      leg.plant?.reset();
      leg.kneePole?.set(0, 0, 0);
    }
    this.ready = 0;
    this.height = 0;
    this.phase = 0;
    this.pace = this.hz = 1;
    for (const leg of this.limbs) leg.ox = leg.oz = leg.went = leg.early = leg.tip = 0;
    this.share = .59;  // доля цикла, пока одна бутса стоит на газоне
    this.finish = false;
    this.steer = 0;
    this.drop = this.overX = this.overZ = 0;
    this.seat = null; // м, высота таза в шаге, и её скорость
    this.heave = 0;
    this.own = this.balance ? 1 : 0;
    this.bent = this.armSwing = this.armCut = this.armCross = 0;
    this.move = 0;
    this.vx = this.vz = this.wx = this.wz = 0;
    this.speed = 0;
    this.age = 1;
    this.side = 0;
    this.meet = 0;
    this.meetSide = 0;
    this.due = -1; // с до мяча, под который подстраивается шаг
    this.dueSide = this.dueX = 0;
    this.cushion = 0;
    this.mx = this.mz = this.tx = this.tz = 0;
    this.time = 0.2;
  }

  // До первого касания считаем время входа в круг досягаемости в системе
  // игрока. При ведении известно время следующего шага. В обоих случаях
  // подготовка меняет только позу. Состояние матча и скорость мяча не трогаем.
  prepareTouch(p, match) {
    const prev = this.meet, due = this.due;
    this.meet = 0;
    this.due = -1;
    if (
      !match ||
      match.state !== 'play' ||
      this.keeper ||
      this.kick ||
      p.feint ||
      p.tackleT > 0 ||
      p.downT > 0 ||
      p.aerialStrike
    )
      return;
    const b = match.ball,
      bp = b.mesh.position;
    if(this.first && !this.first.taken && !p.keptTouch && !p.pendingStrike &&
        match.lastTouch===p && (this.first.dropping || p.airPose?.hit && !p.airPose.run)) {
      this.first.readDrop(p,this,b);
      return;
    }
    if (
      p.kickCooldown > 0 ||
      bp.y > CONFIG.ball.radius * 2.2 ||
      (match.shotBy && Math.hypot(b.vel.x, b.vel.z) >= CONFIG.player.block.speed)
    )
      return;
    if (this.dribble?.active) {
      this.dribble.read(p, this, b, bp.x - p.group.position.x, bp.z - p.group.position.z, prev);
      return;
    }
    const own = p.isToucher;
    // Первый приём уже ведёт touch(). До следующего толчка не назначаем
    // другую ногу этому же мячу второй раз.
    if (own && !p.keptTouch && this.age < this.time) return;
    if (
      !own &&
      (match.toucher?.team === p.team ||
        (p.team.receiver !== p && p.team.chaser !== p && match.controlled !== p))
    )
      return;
    const vx = b.vel.x - p.vel.x,
      vz = b.vel.z - p.vel.z;
    const rx = bp.x - p.group.position.x,
      rz = bp.z - p.group.position.z;
    const C = CONFIG.player.stride;
    let t = 0;
    if (!own) {
      const rate = rx * vx + rz * vz;
      if (rate >= 0) return;
      const v2 = vx * vx + vz * vz;
      const radius = reachFor(p, b);
      const det = rate * rate - v2 * (rx * rx + rz * rz - radius * radius);
      if (det < 0) return;
      t = Math.max(0, (-rate - Math.sqrt(det)) / v2);
    } else if (p.keptTouch) {
      if (Math.hypot(p.vel.x, p.vel.z) < 0.4 && Math.hypot(vx, vz) < 1.5) return;
      const wish = match.controlled === p ? match.input.move : p.ai?.dribDir;
      const heading = wish && Math.hypot(wish.x, wish.z) > 0.25 ? wish : p.facing;
      t = touchIn(p, b, heading.x, heading.z);
    }
    // Защитник на сближении сохраняет шаг отбора. Его стопа участвует
    // в расчёте подката, пока соперник контролирует мяч.
    // В перехвате уже вытянута нога. Когда владение переключилось,
    // не меняем её на позу нового адресата в последнем кадре.
    const delivery = own ? this.first?.ready || prev < .08 :
      !match.toucher && match.possession === p.team;
    const receive = this.first && delivery && !p.keptTouch && Math.hypot(b.vel.x, b.vel.z) > 2.5;
    const lead = receive ? C.inside.read : C.receiveLead;
    const count = receive && !own ? C.inside.count : lead;
    if (t > count) return;
    const x = rx + vx * t,
      z = rz + vz * t;
    if (x * x + z * z > 1.23 * 1.23) return;
    const s = Math.sin(p.rot),
      c = Math.cos(p.rot);
    this.mx = (x * c - z * s) / p.model.scale.x;
    this.mz = (x * s + z * c) / p.model.scale.z;
    if (count > lead && this.speed > C.inside.walk[0]) {
      if (due < 0) this.dueSide = 0;
      this.due = t;
      this.dueX = this.mx;
    }
    if (t > lead) return;
    // Не перебрасываем мяч с ноги на ногу от сантиметрового дрожания цели.
    if (prev < 0.08 || (this.mx * this.meetSide < -0.28 && prev < 0.46)) {
      this.meetSide =
        this.due >= 0 && this.dueSide
          ? this.dueSide
          : Math.abs(this.mx) > (this.first?.taken ? .042 : .115)
          ? Math.sign(this.mx)
          : this.first?.taken ? this.first.side
          // Нога, едва оторвавшаяся сзади, до мяча за это время не долетит.
          : Math.sin(TAU * (this.phase + t * this.hz - .08)) < 0
            ? 1
            : -1;
      // Сразу после финта ближняя к мячу нога может остаться далеко за
      // спиной. Тогда мяч встречает та, что уже летит вперёд.
      if (receive && this.speed > C.inside.walk[1] && Math.abs(this.mx) < C.inside.near) {
        const way = side => {
          const f = this.motion.feet[side === 1 ? 0 : 1], o = p.group.position;
          return f.valid ? Math.hypot(o.x + p.vel.x*t + x - f.pos.x, o.z + p.vel.z*t + z - f.pos.z) : 0;
        };
        const most = (C.quickFoot + 1.04*this.speed) * Math.max(t,this.dt), far = way(this.meetSide);
        if (far > most && way(-this.meetSide) < .7*far) this.meetSide = -this.meetSide;
      }
    }
    if (receive && !this.first.taken)
      this.first.read(p, this, t, this.mx, this.mz, s, c);
    this.meet = smooth(1 - t / lead);
  }

  // Контакт вычислен физикой мяча. Ближайшая к нему нога разворачивается
  // внутренней стороной. Правило не меняет сам полёт или радиус отбора.
  touch(p, ball, foot, soft, trapSpeed = null) {
    const bp = ball.mesh.position,
      pos = p.group.position;
    const s = Math.sin(p.rot),
      c = Math.cos(p.rot);
    const x = bp.x - pos.x,
      z = bp.z - pos.z;
    this.tx = (x * c - z * s) / p.model.scale.x;
    this.tz = (x * s + z * c) / p.model.scale.z;
    this.side = this.meet > 0.46 ? this.meetSide : Math.abs(this.tx) > 0.14 ? Math.sign(this.tx) : foot;
    if (this.dribble?.active && !soft && trapSpeed === null) {
      if (this.dribble.planning) this.side = this.meetSide;
      this.dribble.touch(p, this, ball);
    } else if (!p.keptTouch || trapSpeed !== null) {
      this.receivedAt = p.team?.match.replay?.elapsed;
      this.first?.take(this, bp.y, trapSpeed);
    }
    this.cushion = this.meet;
    this.meet = 0;
    this.age = 0;
    this.time = soft ? CONFIG.player.stride.trap : CONFIG.player.stride.brush;
    this.soft = soft;
  }

  // Клип выбирает характер удара. Положение стопы зависит от координат
  // мяча на игровом шаге и направления запуска, а не от длины ног донора.
  strike(p, kind, foot, heel = null) {
    const b = p.team?.match.ball;
    if (
      !b ||
      this.keeper ||
      p.feint ||
      p.aerialStrike ||
      p.tackleT > 0 ||
      p.downT > 0 ||
      p.diveT > 0 ||
      b.mesh.position.y > CONFIG.player.kickMaxBallY
    )
      return;
    const C = CONFIG.player.stride;
    const pos = p.group.position,
      scale = p.model.scale;
    const x = b.mesh.position.x - pos.x,
      z = b.mesh.position.z - pos.z;
    if (Math.hypot(x, z) > CONFIG.player.ground.poke + 0.13) return;
    let side = foot === 'L' ? 1 : -1;
    const quick = kind === 'toe',
      short = kind === 'pass' || kind === 'through';
    const strong = clamp(Math.hypot(b.vel.x, b.vel.z) / CONFIG.shot.powerMax, 0.2, 1);
    const yaw = p.group.rotation.y,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    const aim = heel ? heel.aim : quick ? Math.atan2(x, z) : Math.atan2(b.vel.x, b.vel.z);
    const atX = (x * c - z * s) / scale.x,
      atZ = (x * s + z * c) / scale.z;
    const shot = this.motion && groundShot(p, kind);
    const pass = this.motion && short && b.vel.y <= 1.3;
    const done = this.advancedAt === p.team.match.replay?.elapsed;
    const held = pass && p.team.match.controlled === p;
    // Занесённую ногу в такт касания не меняем и у компьютера, и для пятки.
    const wound = (pass || heel) && this.motion?.weight > .5;
    const prepared = held && this.meet > .5 && !this.motion.weight ? this.meetSide :
      (shot || held || wound) && this.motion.select(p, side, atX, done);
    if (prepared) side = prepared;
    else if (heel || Math.abs(atX) < C.choice) {
      const cost = (leg) => {
        leg.toe.getWorldPosition(target);
        return (
          target.distanceTo(b.mesh.position) +
          Math.max(0, -atX * leg.side) * 1.4 +
          (leg.side === side ? 0 : 0.082) +
          (this.windSide === leg.side ? 0 : this.wind * 0.11)
        );
      };
      const [left, right] = this.limbs;
      side = cost(left) < cost(right) ? 1 : -1;
    } else side = Math.sign(atX);
    if (p.lastKick) p.lastKick.foot = side > 0 ? 'L' : 'R';
    // Вторая нога уже несёт вес. Сохраняем точку опоры, пока до мяча
    // хватает длины шага. На выпаде переносим её ближе к линии удара.
    for (const leg of this.limbs) {
      // Сохраняем направление относительно груди. В первом кадре
      // удара ключица заново выходит из исходной позы.
      leg.beforeArm.copy(leg.shoulder.quaternion).multiply(leg.arm.quaternion);
      leg.beforeFore.copy(leg.fore.quaternion);
    }
    this.kick = {
      action: p.oneShot,
      t: 0,
      side,
      aim,
      x: b.mesh.position.x,
      y: b.mesh.position.y,
      z: b.mesh.position.z,
      inside: short || kind === 'side',
      chip: kind === 'chip',
      jab: quick,
      // Разбег штрафного уже показал свой замах, у пятки замаха назад нет.
      ready: !!this.motion?.direct || !!heel,
      heel,
      pace: strong,
      shot, pass,
    };
    if (shot || pass) {
      // Кнопка обрабатывается после шага позы, а на разбеге и у ИИ
      // мяч может уйти до него. Контакт занимает один такт.
      this.kick.preStep = !done;
      this.motion.begin(p, this, this.kick, atX, atZ, quick);
    } else {
      // Стопа уже раскрыта под пас щёчкой. Пятка разворачивает её из этого положения.
      const last = heel && (done ? this.motion.previous : this.motion.feet)[side > 0 ? 0 : 1];
      if (last?.valid) {
        heel.from = last.pos.clone();
        heel.pitch = last.pitch;
        heel.turn = clamp(Math.sin(last.turn - yaw), -.95, .95);
      }
      // Игрок мог после подготовки низового паса отправить мяч верхом.
      // После такого клипа нельзя возвращаться в замах уже без мяча.
      this.motion?.reset();
      this.limbs[side > 0 ? 1 : 0].foot.getWorldPosition(target).sub(pos);
      const previousX = (target.x * c - target.z * s) / scale.x;
      const previousZ = (target.x * s + target.z * c) / scale.z;
      const weight = smooth((target.y - 0.08) / 0.28);
      const stance = clamp(atX * 0.38 - side * 0.2, -0.21, 0.21);
      const reach = clamp(atZ - 0.32, -0.23, 0.27);
      const footX = clamp(previousX + (stance - previousX) * weight, stance - 0.13, stance + 0.09);
      const footZ = clamp(
        previousZ + (reach - previousZ) * weight,
        Math.max(reach - 0.28, -0.31),
        Math.min(reach + 0.24, 0.345)
      );
      this.kick.px = pos.x + footX * scale.x * c + footZ * scale.z * s;
      this.kick.pz = pos.z - footX * scale.x * s + footZ * scale.z * c;
      this.kick.life = heel ? C.heelFollow : quick ? C.pokeFollow : short ? C.passFollow : C.follow;
      this.kick.height = heel ? .19 : quick ? .08 : short ? .15 + .17 * strong : .33 + .34 * strong;
    }
    this.age = 1;
    this.wind = 0;
    this.first?.reset();
    this.dribble?.reset();
    // Запуск с клавиши бывает после обновления бега. Ставим носок
    // к мячу в этом же кадре, затем уводим его в сопровождение удара.
    this.apply(p);
    if ((shot || pass) && done) p.updatePose(0, this.speed);
    if (done) this.liftShoulders();
  }

  advance(p, dt, speed) {
    const C = CONFIG.player.stride;
    this.dt = dt;
    this.t += dt;
    // После рывка дыхание восстанавливается медленнее, чем останавливаются ноги.
    const loadRate = Math.max(smooth((speed-1.4)/6.1), .66*(p.fitness?.load || 0));
    this.effort += (loadRate-this.effort)*(1-Math.exp(-dt*(loadRate>this.effort ? 1.75 : .49)));
    this.age += dt;
    if (this.first?.taken) {
      this.first.age += dt;
      if (this.first.age >= C.inside.release) this.first.reset();
    }
    if (this.kick) {
      this.kick.t += dt;
      if (
        (p.oneShot && p.oneShot !== this.kick.action) ||
        (!p.oneShot && !p.fadingOneShot && this.kick.t >= this.kick.life)
      )
        this.kick = null;
    }
    const match = p.team?.match;
    this.advancedAt = match?.replay?.elapsed;
    if (this.balance && match) {
      // У высокой подачи сначала укорачивается вынос пятки и сгибаются
      // колени. К началу короткого замаха стопа уже под корпусом.
      const b=match.ball.mesh.position, o=p.group.position;
      const radius=CONFIG.player.aerial.prepareRadius;
      const height=smooth((b.y-CONFIG.ball.radius-.025)/.22);
      const range=height ? smooth((radius+4.8-Math.hypot(b.x-o.x,b.z-o.z))/3.5) : 0;
      const wait = match.state==='play' ? range*height : 0;
      this.underBall+=clamp(wait-this.underBall,-dt*5,dt*11);
    }
    let load = 0,
      prepare = 0;
    if (match && this.keeper) {
      const b = match.ball.mesh.position,
        pos = p.group.position;
      const d = Math.hypot(pos.x - b.x, pos.z - b.z);
      const readiness = p.gk?.shotLive && d < 24 ? 1 : 0.12 + 0.55 * smooth((28 - d) / 22);
      const height = clamp((b.y - 0.85) * 1.25, -1, 1) * smooth((12 - d) / 9);
      const react = 1 - Math.exp(-dt * C.response);
      this.ready += (readiness - this.ready) * react;
      this.height += (height - this.height) * react;
    }
    if (match && p.isToucher && !p.oneShot && !this.keeper && !p.aerialStrike && p.kickCooldown <= 0) {
      const i = match.input;
      if (match.controlled === p) {
        if (i.shot.held || i.pass.held || i.through.held || i._cross?.prevHeld) {
          load = i.shot.held ? 1 : 0.72;
        }
      } else if (p.ai?.decideCd < C.ready && p.ai?.decideCd > 0) {
        load = 0.78;
        prepare = smooth(1 - p.ai.decideCd / C.ready);
      }
      if (load > 0 && this.wind < 0.15) this.windSide = p.kickFoot(match.ball) === 'L' ? 1 : -1;
    }
    // До свистка обе бутсы стоят на газоне. Удержание замаха здесь
    // оставляло носок одной ноги в воздухе на все время ожидания.
    const waiting=(match?.state==='intro' || match?.state==='kickoff') &&
      !p.isKeeper && speed<.12 && match.teams[match.kickoffTeam]?.kickPair?.includes(p);
    this.atCenter+=((waiting?1:0)-this.atCenter)*(1-Math.exp(-dt*14));
    const r = match?.restart;
    if (r?.direct && r.phase === 'approach' && r.taker === p && r.kick?.pass) {
      const u = r.t / CONFIG.restart.free.runTime;
      load = clamp((u - 0.5) * 3, 0, 1);
      prepare = smooth((u - 0.8) * 5);
      if (load > 0 && this.wind < 0.15) this.windSide = p.kickFoot(match.ball) === 'L' ? 1 : -1;
    }
    // При отмене замаха рука и стопа отпускают одну и ту же позу.
    // Мгновенный сброс упреждения выворачивал локоть в первом кадре.
    this.prepared = this.balance ? Math.max(prepare, this.prepared - dt*C.withdraw) : prepare;
    this.wind += (load - this.wind) * (1 - Math.exp((-dt * 3) / C.charge));
    if (this.motion && match && !this.kick) {
      this.motion.prepare(p, dt, speed, this);
      if (this.motion.weight) {
        this.wind = this.motion.weight;
        this.windSide = this.motion.side;
      }
    }
    const f = 1 - Math.exp(-dt * C.response);
    const guarding = this.keeper ? 1 : p.guarding ? 1-smooth((speed-3.1)/3.4) : 0;
    const k = smooth((speed - 1.35) / 4.8);
    const brake = clamp((this.speed - speed) / Math.max(0.01, dt * C.decel), 0, 1);
    this.speed = speed;
    // Торможение нарастает за десятую долю секунды. С полной силой в первом
    // же такте оно дёргало таз, бедро и голень разом.
    this.brake += Math.min((brake - this.brake) * f, dt*C.momentum.onset);
    const s = Math.sin(p.rot),
      c = Math.cos(p.rot);
    if (this.balance && dt > 0) this.balance.update(p, dt, speed, s, c);
    // При развороте на месте делаем маленькие переступания. Угловая
    // скорость не прибавляется к скорости игрока на поле.
    this.dribble?.advance(p, this, s, c);
    const pivot = Math.abs(this.balance?.pivot || 0);
    const shuffle = smooth(Math.abs(this.balance?.cut || 0)*1.65) * this.defence;
    const pivotStep=this.balance?.pivotStep || 0;
    const strain=this.balance?.load || 0;
    const start=smooth((this.balance?.go || 0)*1.5)*smooth((speed-.15)/.35);
    const move = Math.max(smooth(speed / .88),pivot*.78,shuffle,pivotStep,start);
    // Начатый шаг доводим до земли, даже если скорость уже догорела.
    // Когда встали обе ноги, цикл замирает, и стопы больше не висят.
    const slow = this.balance && speed<1 && pivotStep<.12 && shuffle<.12 && pivot<.12 && start<.05;
    const hang = Math.max(Math.abs(((p.locoPhase+.5)%1)-.5),Math.abs(p.locoPhase%1-.5))>this.share*.5;
    this.finish = slow && hang && this.move>.12;
    const settled = slow && !hang;
    this.move += ((this.finish ? 1 : move)-this.move)*f;
    this.carry += ((p.isToucher ? 1 : 0) - this.carry) * f;
    this.defence += (guarding - this.defence) * f;
    if (this.balance) {
      // Бутса стоит на поле, пока её след в позе бежит ровно со скоростью
      // тела. Сглаженная скорость на разгоне отставала почти на 1 м/с.
      const ex=p.vel.x-this.wx, ez=p.vel.z-this.wz, e=Math.hypot(ex,ez);
      const k=e>0 ? Math.max(f,Math.min(1,C.momentum.track*dt/e)) : 0;
      this.wx+=ex*k;
      this.wz+=ez*k;
      this.vx=this.wx*c-this.wz*s;
      this.vz=this.wx*s+this.wz*c;
    } else {
      this.vx += (p.vel.x * c - p.vel.z * s - this.vx) * f;
      this.vz += (p.vel.x * s + p.vel.z * c - this.vz) * f;
    }
    const side = Math.abs(this.vx) / Math.max(this.balance ? 1.6 : .2, speed);
    const back = clamp(-this.vz / Math.max(0.2, speed), 0, 1);
    const hz =
      C.walk +
      (C.run - C.walk) * k +
      C.sprint * smooth((speed - 5.4) / 3.4) +
      C.shorter * this.carry +
      C.posture.shuffle * (this.balance?.mark || 0) +
      C.shuffle * clamp(side + back + pivot*(1-k), 0, 1);
    if (this.balance) {
      // Шаги под мячом подстраиваются под реальный период касаний,
      // включая округление до игрового такта. Меняем частоту без сброса фазы.
      const G=CONFIG.player.ground;
      let beat=hz*p.animRate;
      // Полный цикл на дорожке занимает ~22 кадра при 3 м/с и ~14,7
      // при 9 м/с (29,97 к/с, S1 и S3, PLOS ONE e0115637). Оставляем
      // разброс между игроками. При ведении ритм снова задаёт мяч.
      const freeRun=smooth((speed-1.65)/1.35)*(1-clamp(back+side,0,1))*(1-this.carry)*(1-this.defence);
      const pace=clamp((speed-3)/6,0,1);
      const cycles=1.36+pace*(.68+.28*(1-pace));
      beat+=(cycles-beat)*.88*freeRun;
      if (this.dribble.active && !this.dribble.chasing &&
          (p.touchPeriod===G.closeStep || p.touchPeriod===G.step)) {
        const tight=p.touchPeriod===G.closeStep;
        const follow=smooth((speed-.8)/(tight ? 1.4:3.25))*(1-this.dribble.load);
        const ticks=dt>0 ? Math.ceil(p.touchPeriod/dt)*dt : p.touchPeriod;
        beat+=(.5/ticks-beat)*follow;
      }
      const pivotRate=clamp(Math.abs(this.balance.turn)/(2*C.posture.pivotStep),1.38,2.56);
      beat+=(pivotRate-beat)*pivotStep;
      this.hz += (beat-this.hz)*f;
    }
    else this.hz = hz * p.animRate;
    // Под нагрузкой опора короче и меняется чаще. Иначе тело успевает уйти
    // дальше, чем достаёт нога, и бутса едет за ним по траве.
    const M=C.momentum;
    this.pace = this.hz + (this.dribble?.adjust || 0) + .23 * (this.dribble?.load || 0) +
      M.quick*strain*Math.min(1,speed/.8)*Math.max(0,1-speed/8.5)*(1-this.carry)*(1-this.meet);
    let phase=p.locoPhase;
    // С места первой уходит свободная нога, а не та, чья очередь по часам.
    // Пока фигура стоит, фаза не видна, поэтому ставим её сразу на отрыв.
    if (this.balance && start>.02 && this.still) {
      const left=p.vel.x*c-p.vel.z*s-.35*(p.vel.x*s+p.vel.z*c)>0;
      phase=(left ? 0 : .5)+.27;
    }
    this.still = this.move<.16 && start<=.02;
    // После удара с лёта первой приземляется бьющая нога. Фазу ставим в кадре
    // контакта, пока ногами управляет удар. К концу позы шаг начнётся с неё.
    if (this.volley?.age===0 && this.volley.release>.9)
      phase=(this.volley.side===1 ? 1 : .5)-.06+1-.83*this.pace*.315;
    // Удар, приём и финт ставят корпус сами. Наклон разгона уступает им
    // за восьмую долю секунды, без щелчка головой в кадре касания.
    const free = this.balance && !this.kick && !p.feint && !this.volley && !this.header && !p.airPose?.weight &&
      !p.aerialStrike && !(p.jumpT>0)
      ? (1-this.wind)*(1-this.meet)*(1-(this.first?.w || 0))*(1-.55*this.carry) : 0;
    this.own += clamp(free-this.own,-8*dt,8*dt);
    // Последнюю опору ставим ровно к концу торможения. До неё успевает
    // целое число шагов, поэтому слегка меняем их частоту, а не длину позы.
    const land=(1-this.carry)*(this.balance?.stop || 0), left=this.balance?.land ?? -1;
    let steer=this.finish ? Math.max(0,M.last-this.pace) : 0;
    if (land>.1 && left>.034) {
      let best=0;
      for (const side of [1,-1]) {
        if (this.balance.side && side===this.balance.side) continue;
        const at=(side===1 ? 1 : .5)-this.share*.5;
        for (let gap=((at-phase)%1+1)%1;gap/left<M.hurry[1]+.6;gap++)
          if (!best || Math.abs(gap/left-M.quickStop)<Math.abs(best-M.quickStop)) best=gap/left;
      }
      if (best) steer=(clamp(best,M.hurry[0],M.hurry[1])-this.pace)*land;
    }
    if (this.due>=0) steer=this.stepTo(phase);
    // От частоты зависит и длина шага. Скачок частоты дёргал бы обе ноги.
    this.steer+=clamp(steer-this.steer,-M.rush*dt,M.rush*dt);
    this.pace+=this.steer;
    this.phase = (phase + this.pace * dt * (settled ? 0 : this.move)) % 1;
    const before = this.meet;
    this.prepareTouch(p, match);
    // Соперник перехватил передачу или цель появилась прямо у бутсы.
    // Ограничиваем только движение навстречу. Реальный удар по-прежнему
    // выставляется сразу по точке контакта в strike().
    if (this.balance && !this.kick && !p.oneShot) {
      this.meet = clamp(this.meet, before - dt*C.withdraw, before + dt*C.reachRate);
    }
    if (this.first?.ready && !this.first.taken && !this.meet) this.first.reset();
    return this.phase;
  }

  // К приёму подходят мелкими шагами. Подбираем такую частоту, чтобы одна
  // нога встретила мяч в середине маха, а вторая в это время стояла.
  stepTo(phase) {
    const N=CONFIG.player.stride.inside, left=this.due, was=this.dueSide, chosen=this.first.w>0 && this.first.side;
    if (left<N.settle) return this.steer;
    let best=0, price=Infinity;
    for (const side of [1,-1]) {
      if (chosen && side!==chosen) continue;
      const wrong=(was && side!==was ? N.swap : 0)+N.reach*Math.max(0,-side*this.dueX-.08);
      for (let gap=(((side===1 ? .5 : 0)+N.late-phase)%1+1)%1;gap/left<this.pace+N.beat[1]+1;gap++) {
        const more=gap/left-this.pace, set=clamp(more,N.beat[0],N.beat[1]);
        const cost=Math.abs(set)+N.miss*Math.abs(more-set)*left+wrong;
        if (cost<price) { price=cost; best=set; this.dueSide=side; }
      }
    }
    return best;
  }

  // Тело не проваливается за один такт. Качание шага проходит целиком,
  // растягивается только резкая смена стойки.
  carryHips(y) {
    const M = CONFIG.player.stride.momentum, dt = this.dt;
    if (this.seat === null || !dt) this.seat = this.seat ?? y;
    else {
      const gap = y-this.seat, top = Math.min(M.heave,Math.sqrt(2*M.pull*Math.abs(gap)));
      this.heave += clamp(clamp(gap/dt,-top,top)-this.heave,-M.pull*dt,M.pull*dt);
      this.seat += this.heave*dt;
    }
    return this.seat;
  }

  // После остановки вес переходит на обе ноги. Таз уходит к середине
  // опоры и встаёт не выше, чем позволяют расставленные стопы.
  settleOver(p, weight, s, c) {
    const scale = p.model.scale, pos = p.group.position, C = CONFIG.player.stride;
    const [left, right] = this.limbs;
    let x = 0, z = 0;
    if (weight && left.support.fixed && right.support.fixed) {
      for (const leg of this.limbs) {
        const at = leg.support;
        x += .5*(at.x-leg.ball*scale.z*Math.sin(at.angle)-pos.x);
        z += .5*(at.z-leg.ball*scale.z*Math.cos(at.angle)-pos.z);
      }
      const far = Math.min(1,C.momentum.over/Math.max(.001,Math.hypot(x,z)));
      x *= far*weight;
      z *= far*weight;
    }
    const k = 1-Math.exp(-this.dt*C.momentum.shiftRate);
    this.overX += (x-this.overX)*k;
    this.overZ += (z-this.overZ)*k;
    root.x += (this.overX*c-this.overZ*s)/scale.x;
    root.z += (this.overX*s+this.overZ*c)/scale.z;
    let high = 0;
    if (weight) for (const leg of this.limbs) {
      const at = leg.support;
      if (!at.fixed) continue;
      const dx = at.x-leg.ball*scale.z*Math.sin(at.angle)-pos.x;
      const dz = at.z-leg.ball*scale.z*Math.cos(at.angle)-pos.z;
      hip.copy(leg.upper.position).multiplyScalar(.01).applyQuaternion(body).add(root);
      const d = Math.hypot((dx*c-dz*s)/scale.x-hip.x,(dx*s+dz*c)/scale.z-hip.z);
      const span = leg.a+leg.b-C.slack-.4*C.flex;
      high = Math.max(high,hip.y-.085-Math.sqrt(Math.max(.1,span*span-d*d)));
    }
    this.drop += (Math.min(high,.2)*weight-this.drop)*(1-Math.exp(-this.dt*18));
    root.y -= this.drop;
  }

  startVolley(strike,side) {
    this.volley=new VolleyMotion(strike,side);
  }

  // Поднятая рука увлекает ключицу. Измеряем угол относительно груди,
  // чтобы наклон корпуса не поднимал плечо сам по себе. При переносе
  // сустава сохраняем направление руки, включая локоть и ладонь.
  liftShoulders() {
    for (const {shoulder, arm, side, restShoulder} of this.limbs) {
      parent.copy(shoulder.quaternion).multiply(arm.quaternion);
      const height = dir.set(0,1,0).applyQuaternion(parent).y;
      if (height <= -.56) continue;
      const weight = smooth((height + .56) / 1.44);
      // Предел отсчитываем от исходной ключицы. После смены клипа в
      // текущей позе уже может быть подъём с прошлого кадра.
      q.setFromEuler(euler.set(0, -side*.06, side*.61)).multiply(restShoulder);
      shoulder.quaternion.slerp(q,weight);
      arm.quaternion.copy(shoulder.quaternion).invert().multiply(parent);
    }
  }

  startHeader(p,strike) {
    this.header=new Header(p,strike);
  }

  applyDuel(p) {
    duelPose(p,p.duel || this.header,this,root,body,ankle,legIK);
  }

  applyVolley(p) {
    const v=this.volley;
    if (!v.pose(p,this,root,body)) return;
    for (const leg of this.limbs) {
      const support=leg.side!==v.side;
      if (support) {
        const toe=-v.side*.14+.55*v.turn+v.pivot;
        legIK(leg,v.plant,.34*v.sweep*v.force,toe,v.w,.012,0,0,toe*.69,0,1);
      } else v.kickLeg(leg,root,body);
      leg.shoulder.quaternion.slerp(leg.restShoulder,v.w);
      strikeArm(leg,p.model,support,.22+.78*v.force,v.across,v.w*v.arm);
    }
  }

  apply(p) {
    const kick = this.kick;
    const keeper = this.keeper;
    if (keeper) keeper.update(p, this.dt || 1 / 60);
    const hands = keeper && (keeper.action || p.ai?.holding);
    // При ожидании навеса продолжаем шаг до настоящего старта клипа, а под
    // ударом с лёта до самого маха: в начале того клипа игрок стоит на месте.
    // Возвращаем шаг с первого кадра выхода, чтобы поправка перехода
    // видела одну и ту же целевую анимацию на протяжении всего стыка.
    if (
      !keeper?.dive &&
      ((!kick && !hands && p.oneShot && !this.volley && !this.header) ||
        p.tackleT > 0 ||
        p.diveT > 0 ||
        (p.isKeeper && p.jumpT > 0) ||
        p.downT > 0)
    ) {
      for (const leg of this.limbs) {
        leg.support?.reset();
        leg.plant?.reset();
        leg.early = leg.tip = 0;
      }
      this.motion?.lose();
      this.seat = null;
      this.heave = this.overX = this.overZ = this.drop = 0;
      return;
    }
    const C = CONFIG.player.stride,
      scale = p.model.scale;
    const balance = this.balance;
    const mark = balance?.mark || 0, shield = balance?.shield || 0;
    const cut = balance?.cut || 0, push = balance?.push || 0;
    const openBody = balance?.open || 0;
    const M = C.momentum, own = this.own;
    const ahead = own*(balance?.ahead || 0), aside = own*(balance?.aside || 0);
    const stop = own*(balance?.stop || 0), sit = own*(balance?.sit || 0);
    const travel = Math.hypot(this.vx, this.vz);
    // Ноги уже упёрлись, корпус ещё летит вперёд и складывается над ними.
    const fold = sit*(1-smooth((travel-.5)/4.4));
    // Руки и колено работают в полную силу с первого шага, скорость
    // догоняет их через полсекунды.
    const burst = own*(balance?.burst || 0);
    const speed = travel + M.burst*burst*(1-smooth(travel/8));
    const rush = smooth((speed - 1.25) / 5.6);
    const run = smooth((speed - 1.35) / 3.3);
    const divisor = Math.max(balance ? 1.45 : 0.12, travel);
    const cross = clamp(Math.abs(this.vx) / divisor, 0, 1);
    const back = clamp(-this.vz / divisor, 0, 1);
    const guard = clamp(this.defence + 0.58 * cross + 0.28 * back + this.brake * 0.32, 0, 1);
    // При ударе повторный вызов apply в том же такте не сдвигает руки.
    const followArms = balance && (!kick || kick.t > 0);
    if (followArms) balance.guard += (guard-balance.guard)*(1-Math.exp(-this.dt*C.posture.response));
    const elbows = balance ? balance.guard : guard;
    // В развороте с мячом нет отдельного клипа. Продолжаем тот же шаг,
    // разгружаем внутреннюю ногу и вытягиваем руки для равновесия.
    const feint = p.feint && !kick ? this.feint : null;
    const absorb = p.airPose?.weight && !kick && !feint && !this.volley ? this.receive : null;
    const spin = feint && p.feint.spin ? Math.sin(Math.PI*p.feint.t/p.feint.dur)**2 : 0;
    const pivotStep=balance?.pivotStep || 0;
    const moving = this.move;
    const standing = kick ? 0 : this.atCenter*(1-moving);
    // В свободной стойке вес опирается преимущественно на одну ногу.
    // При опеке, обработке мяча или замахе колени снова пружинят.
    // Перед аутом игрок идёт за мячом и собирает руки к броску.
    // Кисти ведут мяч в момент перехода к клипу. Изолируем здесь
    // свободный взмах плеч и боковое покачивание на выдохе.
    const restart=p.team?.match?.restart;
    const throwing=restart?.type==='throwin' && restart.taker===p;
    const loose=1-this.underBall;
    // Качества игрока приходят из состава позже модели.
    if (balance && this.manner.ability !== p.ability) this.manner = gaitOf(p.look, p.ability);
    const manner = this.manner, G = C.manner;
    // Уставший бежит ниже: руки короче, бутса скребёт траву, плечи впереди.
    const worn = balance ? (p.fitness?.load || 0)*moving : 0;
    const free = balance && !throwing ? loose*(1-guard)*(1-mark)*(1-.78*this.carry)*(1-this.wind)
      * (1-this.meet)*(1-this.brake) : 0;
    const rest = free*(1-moving);
    const tired = rest * (p.fitness?.load || 0);
    const settle = rest*(.58*this.relaxedSide+.42*Math.sin(this.t*1.49+this.offset));
    const walk = moving*(1-run)*free;
    const straight = balance && !throwing ? loose*(1-cross)*(1-back)*(1-.72*mark) : 0;
    const t = this.phase;
    const breath = this.breath = Math.sin(this.t * 3.25 + this.offset);
    // На ходьбе таз и плечи почти не крутятся, на рывке работают вовсю.
    const quicker = smooth((travel-1.4)/2.4), full = smooth((travel-4.6)/3.6);
    const hipTurn = balance ? G.hips[0]+(G.hips[1]-G.hips[0])*quicker+(G.hips[2]-G.hips[1])*full : .135;
    const chestTurn = balance ? (G.chest[0]+(G.chest[1]-G.chest[0])*quicker+(G.chest[2]-G.chest[1])*full+hipTurn)/.31*manner.roll : 1;
    const stance = Math.cos(TAU * t),
      swing = Math.sin(TAU * t);
    // Левое бедро начинает поворот, затем идут грудь и свободная рука.
    // Небольшое отставание меняет знак вместе с опорой, угол не фильтруем.
    const gait = straight*moving*(1-this.wind)*(1-pivotStep)*(1-spin);
    const followHip = gait*(Math.sin(TAU*t-.28)-swing);
    const swayHip = gait*(Math.cos(TAU*t-.21)-stance);
    // В свободном беге таз идёт над опорой. На частых касаниях,
    // торможении и при развороте игроку нужна более низкая стойка.
    const upright = gait*(1-guard)*(1-this.brake)*(1-.19*this.carry)
      * smooth((speed-1.7-.93*this.carry)/(1.4+.45*this.carry));
    const jog = upright*(1-run);
    const running = upright*run;
    const pushOff = running*(1-.26*this.carry);
    const sprint = smooth((speed-3.2)/5.75);
    const freeStride = running*(1-this.carry);
    const stepLoad = gait*(.13+.12*run)-.14*upright;
    const bob = -Math.cos(2 * TAU * t-stepLoad) * moving;
    const weight = Math.abs(cut);
    const pressure = Math.abs(shield);
    const lower = C.posture.sit * mark + .032 * weight + .022 * pressure;
    const tilt = C.posture.lean * mark + .096 * pressure;
    const turnIn = .18 * cut + .31 * shield - .38 * openBody;
    const balanceTurn=(balance?.pivot || 0) * (1-spin) * (1-mark) * (1-this.wind);
    // Сжатие приходится на проход над бутсой. К отрыву пятки
    // распрямляем бедро, вес уходит вперёд вместе с тазом.
    const rise = running*(.05+.002*bob) + jog*(G.bob*bob-.01) + .027*upright*this.carry;
    const hipY =
      C.stand -
      0.039 * run -
      0.018 * this.carry -
      C.bend * guard -
      0.032 * this.brake +
      bob * (0.014 + 0.018 * run - .01*run*straight - .035*walk) +
      free*(.042 - .013*run) + gait*(.019*this.carry+.006*run) +
      0.0035 * breath + .007*standing - lower - .052*pivotStep;
    const sway =
      (0.021 - 0.014 * run) * stance * moving +
      (.016-.007*run)*(gait*stance+swayHip) + .024*stance*moving*pivotStep +
      0.012 * Math.sin(this.offset + this.t * 1.81) * (1 - moving);
    root.set(
      sway + .034*settle + C.posture.shift*cut*mark + M.shift*Math.sin(aside) - .041*shield,
      hipY + rise - M.dip*burst*(1-.6*sit) - M.squat*sit - this.ready * 0.062 + this.height * 0.033,
      -0.022 - 0.027 * guard - 0.026 * this.ready - .052*mark + M.shift*Math.sin(ahead) - M.back*sit
        + .018*(gait-upright)*Math.sin(2*TAU*t-.42)
        + upright*(.023+.018*run+.01*Math.sin(2*TAU*t+.36))
    );
    if (followArms) root.y = this.carryHips(root.y);
    else if (this.seat !== null) root.y = this.seat;
    body.setFromEuler(
      euler.set(0.035 + 0.036 * run - .018*rest + M.pelvis*ahead + .3*M.fold*fold, hipTurn * swing * moving + turnIn*.55 - .083*settle - .13*balanceTurn,
        -0.038 * stance * moving - M.pelvis*aside + .042*settle - .031*gait*stance, 'YXZ')
    );
    // Плечи противовращаются тазу. Голова остаётся на линии взгляда.
    this.spine.quaternion.setFromEuler(
      euler.set(
        0.048 + .106*pivotStep + 0.15 * rush - .113*running + .086*jog - .036*rest + .16*tired + 0.094 * guard - 0.05 * this.brake + 0.17 * this.ready - 0.16 * this.height + tilt + (1-M.pelvis)*ahead + .7*M.fold*fold - .017*gait*bob
          + run*(manner.lean + G.stoop*worn),
        -0.14 * chestTurn * swing * moving - turnIn*.53 - .104*followHip + .15*balanceTurn,
        -0.045 * cross * Math.sign(this.vx) - (1-M.pelvis)*aside + .12*shield
      )
    );
    this.chest.quaternion.setFromEuler(
      euler.set((.012+.025*tired) * breath+.023*standing, -0.17 * chestTurn * swing * moving + .23 * openBody - .27 * shield + .039*settle - .14*followHip + .089*balanceTurn,
        0.05 * stance * moving + .05 * cut - .056*settle + .036*(stance*gait+swayHip))
    );
    this.neck.quaternion.setFromEuler(
      euler.set(
        -0.053 - .072*pivotStep - 0.143 * rush + .10*running - .077*jog + .056*rest - .048*tired - .027*standing - 0.07 * guard - 0.17 * this.ready + 0.12 * this.height - .91 * tilt - .8*ahead - .85*M.fold*fold - .8*run*(manner.lean + G.stoop*worn),
        (balance ? .5*(.31*chestTurn-hipTurn) : .08) * swing * moving - .14 * openBody + .21 * shield + .16*followHip + .072*balanceTurn,
        .72 * aside - .09 * shield
      )
    );
    this.head.quaternion.setFromEuler(
      euler.set(0.012 * breath + manner.chin*moving, 0.083 * swing * moving + 0.042 * Math.sin(this.t * 2.6 + this.offset), .033*settle)
    );
    // Во время замаха таз разворачивается, затем плечи гасят вращение.
    // Переход к бегу идёт по той же фазе шага, которая шла до удара.
    const guided = kick?.shot || kick?.pass;
    const loading = !absorb && !feint && !kick && this.motion?.weight > 0;
    // На скорости оставляем опору шага даже при удержании удара.
    const runningLoad = loading && !this.motion.passing && this.motion.run > .35;
    // Компьютер знает такт удара. Опорная нога доделывает свой шаг на поле.
    const ownStep = loading && this.motion.timed;
    const elapsed = kick ? Math.max(0, kick.t - (guided && !kick.preStep ? 0 : 1 / 60)) : 0;
    const progress = kick ? clamp(elapsed / kick.life, 0, 1) : 0;
    const power = kick ? 1 - smooth((progress - 0.3) / 0.7) : 0;
    const follow = kick
      ? Math.sin(Math.min(1, elapsed / Math.min(C.swing, kick.life * 0.64)) * Math.PI * 0.5)
      : 0;
    const wind = feint || absorb ? 0 : loading ? this.motion.weight : this.wind * (1 - 0.45 * rush * (1 - this.prepared));
    const touch =
      (1 - smooth(this.age / this.time)) *
      (this.cushion + (1 - this.cushion) * smooth(this.age / 0.043));
    // После груди корпус ещё распрямляется, а бутса уже встречает мяч.
    const first = !kick && this.first?.ready && (!absorb || this.first.dropping || this.first.taken) ? this.first : null;
    const dribble = first && this.age >= first.age ? 0 : touch;
    const reaching = this.meet > dribble;
    // У компьютера замах забирает ногу у ведения постепенно, по своему весу.
    // Человек может отпустить кнопку в любой такт, опора нужна ему сразу.
    const brush = !absorb && !feint && !first && !kick && !spin && (!loading || ownStep) &&
      (this.dribble?.active || this.dribble?.brushed || this.dribble?.load > .01) ? this.dribble : null;
    const grip = absorb || feint || brush || (first && !first.taken) ? 0 : (1 - power) * (1 - wind * 0.8) * Math.max(this.meet, dribble);
    const working = reaching ? this.meetSide : this.side;
    // Одна и та же бутса часто сразу подталкивает принятый мяч.
    // В перекрытии движений переносим цель плавно между двумя точками.
    const sameFoot = this.meet > 0 && dribble > 0 && this.meetSide === this.side;
    const next = sameFoot ? smooth(this.meet / (this.meet + dribble)) : 0;
    const gx = sameFoot ? THREE.MathUtils.lerp(this.tx, this.mx, next) : reaching ? this.mx : this.tx,
      gz = sameFoot ? THREE.MathUtils.lerp(this.tz, this.mz, next) : reaching ? this.mz : this.tz;
    let receiveTurn = 0;
    if (grip > 0) {
      const d = Math.max(0.12, Math.hypot(gx, gz));
      const reach = grip * smooth((d - 0.48) / 0.51);
      const load = reach * C.receiveReach;
      root.x += (load * gx) / d;
      root.z += (load * gz) / d;
      root.y -= 0.117 * reach;
      const side = clamp((gx * working) / 0.39, 0, 1);
      receiveTurn = working * (0.34 + 0.64 * side);
      const leg = this.limbs[working === 1 ? 0 : 1];
      dest.setFromEuler(euler.set(0.055, receiveTurn, 0, 'YXZ')).multiply(leg.flat);
      shoe.copy(leg.toe.position).multiplyScalar(0.01).applyQuaternion(dest);
      const rim = 1 - (CONFIG.ball.radius * 0.84) / d;
      target.set(clamp(gx * rim - shoe.x, -0.78, 0.78), 0.115, clamp(gz * rim - shoe.z, -0.59, 0.76));
      if (!reaching && this.soft) target.z -= 0.056 * smooth(this.age / this.time);
      this.rx = target.x;
      this.rz = target.z;
    }
    const shift = power * (kick?.side || 0);
    const torsion = guided || loading ? 0 : shift * (0.12 + 0.28 * follow) - wind * this.windSide * 0.22;
    const yaw = p.group.rotation.y,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    let kickTurn = 0,
      kickPitch = 0;
    if (guided && power > 0) {
      this.motion.follow(p, this, kick, elapsed, power, root, body);
      contact.copy(this.motion.boot);
      planted.copy(this.motion.plant);
      kickTurn = this.motion.turn;
      kickPitch = this.motion.pitch;
    } else if (power > 0) {
      const sx = kick.px - p.group.position.x,
        sz = kick.pz - p.group.position.z;
      planted.set(
        clamp((sx * c - sz * s) / scale.x, -0.38, 0.38),
        0.085,
        clamp((sx * s + sz * c) / scale.z, -0.43, 0.35)
      );
      // В точке удара к задней полусфере мяча подводим именно носок.
      // Мах продолжается по направлению запуска, даже при пасе поперёк.
      const vx = kick.x - p.group.position.x,
        vz = kick.z - p.group.position.z;
      const angle = Math.atan2(Math.sin(kick.aim - yaw), Math.cos(kick.aim - yaw));
      const dirX = Math.sin(angle),
        dirZ = Math.cos(angle);
      const ahead = follow * (0.17 + 0.35 * kick.pace);
      // Когда пас идёт поперёк корпуса или назад, до дальней стороны
      // мяча физически не дотянуться. Подцепляем его ближним краем стопы.
      const bx = vx * c - vz * s,
        bz = vx * s + vz * c;
      const d = Math.hypot(bx, bz) || 0.001;
      const wide = smooth((d - 0.46) / 0.45);
      const rim = CONFIG.ball.radius * 0.82;
      const forward = clamp(angle, -1.12, 1.12) + (kick.inside ? 0.61 : 0.08) * kick.side;
      const reach = clamp(Math.atan2(bx, bz), -1.36, 1.36);
      const desired = forward + (reach - forward) * wide * (1 - 0.58 * follow);
      const spread = C.openBoot + 0.41 * wide + 0.42 * follow;
      kickTurn = clamp(desired, -spread, spread);
      kickPitch = (kick.inside ? 0.05 : 0.2) + 0.25 * follow;
      const leg = this.limbs[kick.side > 0 ? 0 : 1];
      dest.setFromEuler(euler.set(kickPitch, kickTurn, 0, 'YXZ')).multiply(leg.flat);
      shoe.copy(leg.toe.position).multiplyScalar(0.01).applyQuaternion(dest);
      contact.set(
        clamp(
          (bx + dirX * ahead - rim * (dirX * (1 - wide) + (bx / d) * wide)) / scale.x - shoe.x,
          -0.85,
          0.85
        ),
        clamp((kick.y - 0.036) / scale.y - shoe.y + kick.height * follow, 0.105, 0.95),
        clamp(
          (bz + dirZ * ahead - rim * (dirZ * (1 - wide) + (bz / d) * wide)) / scale.z - shoe.z,
          -0.76,
          0.87
        )
      );
      if (kick.heel) {
        // Нога уже вынесена за мяч и идёт назад. Встречает его пятка,
        // носок смотрит от цели, затем колено складывается.
        const away = Math.atan2(Math.sin(angle + Math.PI), Math.cos(angle + Math.PI));
        const swing = .3 * follow - rim, over = kick.heel.over ? .17 * (1 - follow) : 0;
        const behind = -.42 * Math.hypot(shoe.x, shoe.z);
        const flip = kick.heel.turn === undefined ? 1 : smooth(elapsed / C.heelTurn);
        kickTurn = THREE.MathUtils.lerp(kick.heel.turn || 0, clamp(away, -.86, .86), flip);
        kickPitch = THREE.MathUtils.lerp(kick.heel.pitch || 0, -.08 + .86 * follow, flip);
        contact.set(
          clamp((bx + dirX * swing) / scale.x - behind * Math.sin(kickTurn), -.7, .7),
          clamp((kick.y + over) / scale.y + .045 + kick.height * follow * follow, .1, .7),
          clamp((bz + dirZ * swing) / scale.z - behind * Math.cos(kickTurn), -.62, .84)
        );
        // Мяч уже отлетает, стопа за два такта догоняет свою дугу.
        const late = kick.heel.from ? C.heelLate * (1 - smooth(elapsed / .034)) : 0;
        if (late) {
          const hx = kick.heel.from.x - p.group.position.x, hz = kick.heel.from.z - p.group.position.z;
          contact.lerp(target.set((hx * c - hz * s) / scale.x, kick.heel.from.y / scale.y, (hx * s + hz * c) / scale.z), late);
        }
      }
      const gap = Math.hypot(contact.x - planted.x, contact.z - planted.z);
      const lunge = smooth((gap - 0.52) / 0.43) * (1 - follow);
      const lungeWeight = 0.2 + 0.28 * lunge;
      // Пяткой отдают на ходу: вторая нога и таз продолжают свой шаг.
      const rest = kick.heel ? 0 : power;
      root.x += rest * (planted.x * (0.46 - 0.09 * lunge) + lungeWeight * contact.x - root.x);
      root.y += rest * (C.stand - 0.082 + follow * 0.065 - 0.089 * lunge - root.y);
      root.z += rest * (clamp(lungeWeight * contact.z + 0.4 * planted.z, -0.37, 0.38) - root.z);
    }
    if (loading) this.motion.load(this, root, body);
    else if (!guided) {
      root.x -= this.windSide * 0.054 * wind;
      root.y -= wind * 0.038;
      body.multiply(q.setFromEuler(euler.set(0, -torsion, -0.05 * shift)));
    }
    if (first) first.pose(p, this, 1 - wind, root, body);
    if (brush) brush.pose(p, this, root, body, 1 - wind);
    if (absorb) absorb.body(p,this,root,body,s,c);
    if (feint) feint.body(p,this,root,body,s,c);
    // Подлом опоры. Таз уходит вниз и назад, плечи запаздывают,
    // вторая нога подхватывает вес. Приём и удар сохраняют свою опору.
    const slip=!kick && !feint && !absorb && !first?.w && !loading ? p.slip : null;
    const skid=CONFIG.weather.slip.skid;
    const sink=slip ? smooth(slip.age/skid)*slip.strength*
      (1-smooth((slip.age-skid)/(CONFIG.weather.slip.balance-skid))) : 0;
    if(slip) {
      const lean=sink*slip.side;
      root.y-=.164*sink;
      root.x-=.052*lean;
      root.z-=.064*sink;
      body.multiply(q.setFromEuler(euler.set(-.21*sink,-.23*lean,.14*lean)));
      this.spine.quaternion.multiply(q.setFromEuler(euler.set(-.16*sink,.27*lean,.19*lean)));
      this.neck.quaternion.multiply(q.setFromEuler(euler.set(.17*sink,0,-.18*lean)));
    }
    const bite = balance && !feint && !kick && !p.isToucher && p.ai?.feint && p.team.match.controlled!==p
      ? wrongFoot(p.ai.feint,s,c,this,root) : 0;
    if(keeper) {
      keeper.stance(root,body,this.spine,this.neck);
      if (keeper.dive) keeper.diveBody(root,body,this.spine,this.neck,this.chest);
      else if (keeper.gather) keeper.bend(root,this.spine,this.neck,this.chest);
    }
    if (balance) this.settleOver(p,travel<1.6 && !kick && !feint && !absorb ? own*(1-smooth(travel/1.6)) : 0,s,c);
    this.hips.position.copy(root).applyQuaternion(this.up).multiplyScalar(100);
    this.hips.quaternion.copy(this.up).multiply(body);
    this.mid.quaternion.copy(this.midRest);
    if (!guided) this.chest.quaternion.multiply(q.setFromEuler(euler.set(0.09 * power, torsion, 0.08 * shift)));
    if(keeper?.dive)keeper.followDive(p,this.head,this.dt||1/60);
    // Выбивание носком может сразу перейти в пас. Опору и корпус берём
    // с последнего шага выбивания, пока ещё не началась новая проводка.
    if (!guided) this.motion?.remember(this, root, body);
    // На первом и последнем шаге фаза идёт медленнее. Длина хода
    // по траве считается при той же частоте, что прошла за этот такт.
    const beat = this.pace * (balance ? Math.max(.61,moving) : 1);
    const strideX = this.vx / (scale.x * beat);
    const strideZ = this.vz / (scale.z * beat);
    const pivotArc = balance ? clamp(balance.arc/beat,-3.4,3.4)*moving*
      (pivotStep+.28*(1-pivotStep)*(1-mark)*(1-spin)*(1-this.wind)) : 0;
    // В опеке ставим ведущую ногу с упреждением по боковому ускорению.
    // Иначе после разворота она приземляется там, куда игрок уже не идёт.
    const lead = mark * (balance?.sideLoad || 0) * C.posture.sideAccel * C.posture.lead / (scale.x * this.pace);
    // Доля опоры зависит от настоящего хода. На первом толчке нога стоит
    // дольше, чем на полной скорости, хотя руки уже работают как в рывке.
    const contactRun = burst ? smooth((travel + M.spring*burst - 1.35) / 3.3) : run;
    // На торможении опора дольше и короче по траве: стопа упирается
    // впереди и уходит вверх, едва таз её миновал.
    // Растёт доля опоры постепенно. Иначе нога, которая уже летит к земле,
    // при начале торможения проскакивала остаток пути за один такт.
    const need = Math.min(
      0.59 - 0.35 * contactRun*(1-.45*stop) - .076*pivotStep + run*straight*(.063-.071*rush),
      (0.67+.088*straight*run+.02*running-.17*stop) / Math.max(0.1, Math.abs(strideZ)),
      (0.39+.11*stop) / Math.max(0.1, Math.abs(strideX))
    );
    if (!balance) this.share = need;
    else {
      // Вставшая нога несёт вес, поэтому сократить её опору задним числом нельзя.
      let landed = 0;
      for (const leg of this.limbs) {
        const at = ((t+leg.early+(leg.side===1 ? .5 : 1))%1)-.5;
        if (at<0 && -at<=this.share*.5) landed = -2*at;
      }
      this.share += clamp(Math.max(need,landed)-this.share,-M.shareDrop*this.dt,M.shareRate*this.dt);
    }
    const support = this.share;
    const wing = 0.103 + 0.067 * (1 - moving) - .026*rest + 0.092 * guard + 0.079 * cross + 0.068 * this.ready
      + manner.width*moving + .041*pivotStep + .033*standing + .029*mark + .024*pressure - .053*mark*cross;
    // Локоть сгибается за полтора десятых секунды, остаётся согнутым чуть
    // дольше самого рывка. Без запаса кисть щёлкала на каждой доводке.
    const bent = clamp(THREE.MathUtils.lerp(.4*run+.6*rush,1,.91*upright),0,1);
    const reachOut = .63*rush + upright*(.065+.015*rush);
    if (balance) {
      if (followArms) {
        this.bent += (bent-this.bent)*(1-Math.exp(-this.dt*(bent>this.bent ? 22 : 8)));
        this.armSwing += (reachOut-this.armSwing)*(1-Math.exp(-this.dt*(reachOut>this.armSwing ? 24 : 12)));
        // Руки ловят равновесие вслед за тазом. На развороте корпуса доля
        // бокового хода меняется за три такта, рука так быстро не ходит.
        const slow=1-Math.exp(-this.dt*11);
        this.armCut += (cut-this.armCut)*slow;
        this.armCross += (cross-this.armCross)*slow;
      }
    } else { this.bent=bent; this.armSwing=reachOut; this.armCross=cross; }
    // У ведущего мяч короче возврат пятки и компактнее работа локтей.
    const forward = balance ? rush * (1-cross) * (1-back) : 0;
    const leadArm=throwing ? -.23*run : (.12+this.strokeLead*run)*straight-.19*pushOff;
    const reachArm=throwing ? 1+.065*Math.cos(this.offset) : manner.arms*(1-G.wornArms*worn);
    const swingArm = balance
      ? (Math.sin(TAU*t+leadArm) + .064*gait*Math.sin(2*TAU*t-.28))
        * (1-.55*mark) * reachArm * (1-.22*this.carry)*(1-.48*pivotStep)
      : swing;
    const braceSide = first?.w ? first.side * first.w : brush ? brush.arm : working * grip;
    if (followArms) balance.arm += (braceSide - balance.arm) * (1-Math.exp(-this.dt*16));
    // Чем медленнее ход при полной нагрузке, тем короче перенос ноги.
    const low = own*(balance?.load || 0)*(1-smooth((travel-1.5)/5.5))*(1-.6*stop);
    // На скорости нога и так тянется далеко вперёд, запас вбок меньше.
    const outer = M.wide*(1-.55*smooth((travel-2)/4));
    const counterweight = this.armCut - .75*shield + .37*(balance?.arm || 0);
    for (const leg of this.limbs) {
      const side = leg.side;
      const ph = ((t + leg.early + (side === 1 ? 0.5 : 1)) % 1) - 0.5;
      const u = clamp(((ph < 0 ? ph + 1 : ph) - support * 0.5) / (1 - support), 0, 1);
      const air = Math.abs(ph) < support * 0.5 ? 0 : Math.sin(u * Math.PI) ** 2;
      // Вторая половина маха. Это sin²(2πu) через уже вычисленную высоту дуги.
      const unfold = u>.5 ? 4*air*(1-air) : 0;
      const stride = stepPath(ph, support, 1);
      const lift =
        (0.105 + 0.23 * rush * (1 - cross) * (1 - back) * (1 - .5*stop) + 0.026 * cross + 0.058 * back) *
        (1 + 0.47 * Math.cos(Math.PI * u)) * manner.knee * (1 - G.wornFeet * worn);
      const reach = 0.04 * (1 - moving) * side+standing*(.029+side*.013);
      const dx = stride * (strideX + lead*smooth((stride+.075)/.28)),
        dz = stride * strideZ;
      // При приёме опорная нога остаётся в шаге, вторая уступает мячу.
      let toeBend = 0;
      let pitch = (0.2 + 0.89 * rush) * air * moving * (1.2 - u) * (1 - 0.82 * back) * (1 - 0.8 * cross);
      let turn = side * (0.055 + manner.toes*moving + 0.11 * guard + (.04-side*.068)*standing);
      ankle.set(side * wing + dx, 0.085 + air * lift * moving, dz + reach);
      if (leg.support) {
        // Вынос стопы выбираем за время переноса. На опоре он неизменен,
        // поэтому бутса остаётся там, куда приземлилась.
        if (Math.abs(ph)>support*.5) {
          const far = own*THREE.MathUtils.lerp(M.place*balance.sit,side===balance.outer ? outer : -M.near,balance.wide);
          const went = smooth(u/.72), k = leg.went<1 ? clamp((went-leg.went)/(1-leg.went),0,1) : 1;
          const ex = far*balance.px-leg.ox, ez = far*balance.pz-leg.oz;
          const w = Math.min(k,M.placeRate*this.dt/Math.max(.001,Math.hypot(ex,ez)));
          leg.ox += ex*w;
          leg.oz += ez*w;
          leg.went = went;
        } else leg.went = 0;
        ankle.x += leg.ox*c-leg.oz*s;
        ankle.z += leg.ox*s+leg.oz*c;
        // Стопы стоят уступом, защитник может уйти в обе стороны.
        if (mark > 0) {
          const placement = .232 + .217 * Math.tanh((side*ankle.x-.232)/.217);
          ankle.x += (side*placement - ankle.x) * mark;
        }
        ankle.z += side * (.093 * mark + .06 * openBody) - .059 * push;
        ankle.y += .018 * mark * moving * air;
        turn += .11 * side * mark;
        if(pivotArc) {
          const a=stride*pivotArc;
          ankle.x+=side*wing*(Math.cos(a)-1);
          ankle.z-=side*wing*Math.sin(a);
          turn-=1.14*Math.sin(TAU*ph)*pivotArc/TAU;
          const liftOff=air*(1+.92*(1-air));
          ankle.y+=moving*pivotStep*(liftOff*C.posture.pivotLift-air*lift);
        }
        // Ставим стопу ближе под корпус до фиксации точки на поле.
        ankle.z-=.022*pushOff*(1-air);
        const grounded = Math.abs(ph) <= support*.5;
        // Под нагрузкой нога кончается раньше шага. Дальше, чем она достаёт,
        // стопу не ставим: бутса повисала бы над травой.
        const strain = own*(balance?.load || 0)**2, span = leg.a+leg.b-C.slack-.6*C.flex;
        if (strain) {
          hip.copy(leg.upper.position).multiplyScalar(.01).applyQuaternion(body).add(root);
          const tall = hip.y-ankle.y, hx = ankle.x-hip.x, hz = ankle.z-hip.z;
          const room = Math.sqrt(Math.max(.02,span*span-tall*tall)), far = Math.hypot(hx,hz);
          const w = strain*M.soften*Math.log1p(Math.exp((far-room)/M.soften))/Math.max(.05,far);
          ankle.x -= hx*w;
          ankle.z -= hz*w;
        }
        // Вода из-под шипов летит только при постановке стопы.
        leg.onGrass = grounded && air===0;
        if (loading) ankle.z -= this.motion.trail * wind * this.motion.run;
        if ((kick && !(kick.heel && side !== kick.side)) || this.goalLift || feint || absorb || (wind > .95 && !ownStep && (!loading || this.motion.run < .35)) ||
            (working === side && (brush ? brush.w : grip) > .87))
          leg.support.reset();
        else if(!brush && (!runningLoad || ownStep)) turn = leg.support.place(p, ankle, s, c, turn, grounded ? 0 : u, side*mark,pivotStep,leg.ball);

        // Отталкивание через носок. До отрыва поворачиваем ботинок вокруг
        // передних шипов, затем пятка идёт вверх за спиной и под бедро.
        const toeRise=C.support.roll*(forward*(1+.31*loose)+straight*(.84*walk+.49*run))+(.078+.035*sprint)*pushOff+.42*jog;
        let roll = toeRise * (grounded
          ? smooth(.38 + ph*1.24/support + .22*pushOff*(2*ph/support-1))
          : 1-smooth(u/.32));
        shoe.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(leg.flat);
        // Тело обогнало опору. Сначала нога встаёт на носок, а когда и этого
        // мало, отрывается раньше срока. Вторая идёт своим ходом.
        if (grounded) {
          const hx = ankle.x-hip.x, hz = ankle.z-hip.z;
          const lag = strain && leg.support.fixed ? -(hx*this.vx+hz*this.vz)/Math.max(.6,travel) : 0;
          const over = lag>0 ? Math.hypot(hx,ankle.y-hip.y,hz)-span : -1;
          const tip = strain*M.tiptoe*smooth((over+M.heelFrom)/(M.heelFrom+.03))*smooth((lag-M.lag[0])/M.lag[1]);
          if (followArms) leg.tip += clamp(tip-leg.tip,-M.tipRate*this.dt,M.tipRate*this.dt);
          if (followArms) leg.early += Math.min(support*.5-ph+.004,
            strain*M.leave*this.dt*smooth((over-.8*shoe.z*Math.sin(leg.tip)+.02)/.05));
        } else if (followArms) {
          leg.early = Math.max(0,leg.early-.2*this.pace*this.dt);
          if (u>.4) leg.tip = 0;
        }
        roll = Math.max(roll,leg.tip*(grounded ? 1 : 1-smooth(u/.4)));
        if (roll > 0) {
          const dz = shoe.z*(1-Math.cos(roll)) - shoe.y*Math.sin(roll);
          ankle.y += shoe.y*(1-Math.cos(roll)) + shoe.z*Math.sin(roll);
          ankle.z += dz*Math.cos(turn);
          ankle.x += dz*Math.sin(turn);
          pitch += roll;
          // Сгиб бутсы в плюсне. Пока пятка уходит вверх, передние шипы
          // остаются на траве. При отрыве носок разгибается за пяткой.
          toeBend = loose*roll*.96*(grounded ? 1 : 1-smooth(u/(.18+.065*freeStride)));
        }
        // Пятка подбирается сразу после толчка, затем стопа идёт
        // под бедром. Ускоряем только возврат, длительность опоры та же.
        // При ходьбе колено ведёт стопу, перед касанием носок приподнят.
        // Покачивание вокруг пятки заканчивается ещё на ранней опоре.
        const heel = walk * (1-run) * (grounded ? 1-smooth((ph/support+.5)/.29) : smooth((u-.63)/.37));
        pitch-=.16*heel;
        ankle.y+=.011*heel;
        const rollUp = straight*run;
        if (air > 0 && rollUp > 0) {
          const folded = Math.sin(Math.PI*(u + this.recovery*4*u*(1-u)))**2;
          // На быстром отталкивании пятка ещё за тазом. Даём бедру
          // начать возврат до того, как голень подтянется к шортам.
          const trail=Math.sin(Math.PI*Math.min(1,u/.445))**2;
          const pace=smooth((speed-3.2)/5.3);
          ankle.y += rollUp * moving * ((folded-air)*lift*.71-.045*pace*trail);
          ankle.z -= rollUp * folded*(.056 + .023*rush);
          pitch += rollUp * ((folded-air)*.69 - .19*air*smooth((u-.43)/.26));
          if (upright) {
            // По боковой съёмке сначала поднимается пятка, затем колено
            // ведёт голень под бедром. В конце маха бутса раскрывается
            // вперёд. У каждой дуги нулевая скорость на обоих концах.
            const heel = Math.sin(Math.PI*Math.min(1,u/.59))**2;
            // На спринте голень дольше остаётся под бедром. Без сдвига
            // этих двух фаз обе ноги выпрямлялись одновременно в полёте.
            const delay = sprint*(1-.4*this.carry);
            const fold = Math.sin(Math.PI*clamp((u-.17-.085*delay)/(.68+.035*delay),0,1))**2;
            const highKnee = Math.sin(Math.PI*clamp((u-.326-.09*delay)/(.56+.02*delay),0,1))**2;
            // В трусце пятка дольше остаётся сзади, пока опорная
            // стопа несёт вес. Колено не подбрасываем как на рывке.
            const drive = pushOff*(.34+.66*sprint);
            ankle.z += drive*((.044+.01*delay)*unfold-(.095+.106*delay)*fold)
              - jog*(.12*heel+.27*highKnee+.153*unfold+.22*fold);
            ankle.y += drive*(.045*air+(.101+.114*delay)*highKnee+(.025+.027*delay)*trail+.074*heel)
              + jog*(.183*heel+.122*air+.054*trail+.045*unfold);
            pitch += drive*(.11*fold-.16*delay*highKnee)+jog*(.61*heel+.33*fold);
          }
        }
        ankle.y += forward * air * (C.support.heel * (1 + Math.cos(Math.PI*u)) - .054*this.carry);
        if(air>0 && gait>0) {
          // Стопа быстро складывается за тазом и проходит под коленом,
          // затем голень раскрывается. На концах дуги скорость опоры сохраняется.
          const pass=gait*air*(1-.85*this.carry)*(1-.63*rush);
          ankle.z+=pass*((.038+.058*run)*(u-.42)*3.6+.024*run);
          ankle.y+=pass*(.029+.045*run)*smooth((u-.32)/.36);
        }
        // На частых шагах под нагрузкой пятка не успевает к шортам. Стопа
        // идёт низко над травой, колено сразу выходит вперёд.
        if(air>0 && low>0) {
          const sweep=low*(1-.55*smooth((u-.3)/.4));
          ankle.y-=.56*sweep*Math.max(0,ankle.y-.1);
          ankle.z+=.13*low*burst*unfoldEarly(u);
          pitch*=1-.45*sweep;
        }
      }
      if(slip && side===slip.side && slip.age<2*skid){
        // Бутсу несёт по прежнему курсу даже при повороте таза.
        // Передаём новую цель голеностопа до решения колена.
        const u=slip.age/skid;
        const w=1-smooth(u-1);
        const travel=slip.speed*slip.age*(.89-.14*u);
        const ox=slip.x+slip.dx*travel-p.group.position.x;
        const oz=slip.z+slip.dz*travel-p.group.position.z;
        // След держит подушечка стопы, голеностоп стоит позади неё.
        const lead=clamp((ox*s+oz*c)/scale.z-leg.ball*Math.cos(.24),-.32,.34);
        const spread=side*clamp(side*(ox*c-oz*s)/scale.x-leg.ball*Math.sin(.24)+.16*smooth(u),.07,.36);
        ankle.lerp(target.set(spread,.085,lead),w);
        pitch+=(.016-pitch)*w;
        turn+=(side*.24-turn)*w;
        toeBend*=1-w;
        if(w>.5){leg.onGrass=true;leg.support.reset();}
      }
      // В верхней точке прыжка колени согнуты, обычный бег в воздухе затихает.
      if (this.goalLift) {
        ankle.y += (0.3 - ankle.y) * this.goalLift;
        ankle.z += (side * 0.29 - ankle.z) * this.goalLift;
        pitch += (0.6 - side * 0.3 - pitch) * this.goalLift;
      }
      if (grip > 0 && working === side) {
        ankle.lerp(target.set(this.rx, 0.115, this.rz), grip);
        turn += (receiveTurn - turn) * grip;
        pitch += (0.055 - pitch) * grip;
      }
      if (brush) {
        brush.foot(p, this, leg, ankle, pitch, turn, s, c, 1 - wind);
        pitch = brush.pitch;
        turn = brush.turn;
      }
      if (absorb) {
        absorb.foot(p,leg,ankle,pitch,turn,s,c);
        pitch=absorb.pitch;
        turn=absorb.turn;
      }
      if (first?.w) {
        const catchBall = side === first.side;
        const w = catchBall ? first.w : first.support;
        ankle.lerp(catchBall ? first.boot : first.plant, w);
        pitch += ((catchBall ? first.pitch : 0) - pitch) * w;
        turn += ((catchBall ? first.turn : first.supportTurn) - turn) * w;
        first.clear(p, this, leg, ankle, pitch, turn);
      }
      if (feint) {
        feint.foot(p,leg,ankle,pitch,turn,s,c);
        pitch=feint.pitch;
        turn=feint.turn;
      }
      if (bite*side>0) ankle.x+=.103*bite*air;
      if (ownStep && side !== this.windSide) {
        const w = wind * (1 - smooth(this.motion.run / .35));
        ankle.lerp(this.motion.plant, w);
        pitch *= 1 - w;
        turn += (side * .11 - turn) * w;
      } else if (loading) {
        const foot = side === this.windSide;
        const run = foot ? this.motion.busy : this.motion.run;
        // Долгое удержание на рывке не должно заморозить цикл бега.
        const stay = this.motion.passing ? (foot ? .085 : .54) : (foot ? .62 : .87);
        const w = wind * (1 - run * stay) * (runningLoad && !ownStep ? .29+.71*smooth(air/.37) : 1);
        ankle.lerp(foot ? this.motion.boot : this.motion.plant, w);
        pitch += ((foot ? this.motion.pitch : 0) - pitch) * w;
        turn += ((foot ? this.motion.turn : side * .11) - turn) * w;
        // Перед ударом на скорости шаг становится ниже и короче.
        const low = wind * run;
        // Подбираем стопу, когда мяч уже близко. Иначе носок обгоняет
        // мяч и в момент удара приходится резко отдёргивать ногу назад.
        const shorten = Math.max(0, ankle.z - this.motion.lead) * wind * Math.min(1, this.motion.run * 1.56);
        ankle.z -= .77 * shorten;
        ankle.x *= 1 - .08 * low;
        ankle.y += (.108 - ankle.y) * .615 * low + .025 * smooth(shorten / .21);
        pitch *= 1 - .46 * low;
        // На выходе из ведения подбираем пятку опоры ещё в замахе.
        if (!foot && !this.motion.passing) {
          const plant = .58 * low;
          ankle.y += (.091 - ankle.y) * plant;
          pitch *= 1 - plant;
        }
        // На скорости не срезаем дугу свободной ноги до самой травы.
        // Подбор пятки переходит в опору в конце шага.
        if (runningLoad) {
          ankle.y += low*air*(.102-.041*u);
          ankle.y += (.087-ankle.y)*low*(1-smooth(air/.1));
          pitch *= 1-low*(1-smooth(air/.1));
        }
        // Обходим мяч в замахе. В кадре контакта уже работают координаты удара.
        if (this.motion.around) {
          const gap = side * (ankle.x - this.motion.ballX);
          ankle.x += side * clamp(.105 - gap, 0, .146) * wind * this.motion.around;
        }
      } else if (wind > 0.01) {
        const incoming = p.team.match.ball.mesh.position;
        const bx = incoming.x - p.group.position.x,
          bz = incoming.z - p.group.position.z;
        const x = (bx * c - bz * s) / scale.x,
          z = (bx * s + bz * c) / scale.z;
        const lead = this.prepared;
        if (side === this.windSide) {
          const ahead = clamp(z - 0.33, -0.28, 0.51);
          const back = clamp(z - 0.59, -0.33, 0.1);
          ankle.lerp(
            target.set(
              side * 0.17 + clamp(x - side * 0.17, -0.27, 0.27) * lead,
              0.225 - 0.1 * lead,
              back + (ahead - back) * lead
            ),
            wind
          );
          pitch += (0.66 - 0.52 * lead - pitch) * wind;
          turn += side * 0.35 * lead * wind;
        } else
          ankle.lerp(
            target.set(side * 0.15 + clamp(x * 0.2, -0.2, 0.2), 0.085, clamp(z - 0.37, -0.19, 0.19)),
            wind
          );
      }
      // Мяч могла получить другая нога, замах мог начаться посреди шага.
      // Стопа идёт к новой цели с живой скоростью, а не прыгает к ней.
      if (balance && !kick && !feint && !first?.w && this.dt && (loading ? ownStep : grip > 0 || brush)) {
        const was = this.motion.feet[side === 1 ? 0 : 1];
        if (was.valid) {
          const x = was.pos.x-p.group.position.x, z = was.pos.z-p.group.position.z;
          target.set((x*c-z*s)/scale.x,was.pos.y/scale.y,(x*s+z*c)/scale.z);
          const far = target.distanceTo(ankle), most = (C.quickFoot+1.04*travel)*this.dt/scale.x;
          if (far > most) ankle.lerp(target,1-most/far);
        }
      }
      if (brush || (runningLoad && !ownStep)) {
        // Фиксируем ту точку, куда реально опустилась бутса после касания.
        // При новом подводе к мячу стопа опять свободна.
        if (brush && (brush.open>.42 || slip || (wind>.6 && !(loading && side!==this.windSide)))) {
          leg.support.reset();
          leg.onGrass=false;
        } else {
          // Держим шип под носком. Высвобождая пятку, голеностоп
          // уже ушёл вперёд относительно этой неподвижной точки.
          const roll=clamp(pitch,0,.54);
          shoe.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(leg.flat);
          const dz=shoe.z*(1-Math.cos(roll))-shoe.y*Math.sin(roll);
          ankle.x-=dz*Math.sin(turn);
          ankle.z-=dz*Math.cos(turn);
          turn=leg.support.place(p,ankle,s,c,turn,Math.abs(ph)<=support*.5 ? 0:u,side*mark,pivotStep,leg.ball);
          ankle.x+=dz*Math.sin(turn);
          ankle.z+=dz*Math.cos(turn);
        }
        if (brush) brush.clear(p,leg,ankle,pitch,turn,1-wind);
      }
      if (power > 0 && !(kick.heel && side !== kick.side)) {
        const hit = side === kick.side;
        ankle.lerp(hit ? contact : planted, power);
        pitch += ((hit ? kickPitch : guided ? this.motion.plantPitch : 0) - pitch) * power;
        turn += ((hit ? kickTurn : guided ? this.motion.plantTurn : side * .165) - turn) * power;
      }
      let bank = 0;
      if (keeper?.dive) {
        bank = keeper.diveLeg(p, leg, ankle);
        // В полёте носки оттянуты по линии ног.
        pitch += (CONFIG.ai.keeper.pose.dive.toe*keeper.dive.toe - pitch) * keeper.dive.weight;
        turn *= 1 - keeper.dive.weight;
        leg.plant.reset();
      } else if (keeper) {
        const ready=keeper.set*(1-keeper.gather);
        const wide=keeper.spread*(1-keeper.gather);
        // На приставном шаге скользит только свободная стопа. При
        // сближении раскрываем носки, не даём ногам перекреститься.
        ankle.x=side*Math.max(.078,side*ankle.x+.048*ready+.183*wide);
        ankle.z+=side*(.046*ready+.084*wide);
        ankle.y-=air*moving*.046*ready;
        turn+=side*(.12*ready+.19*wide);
        // Под нагрузкой бутса держит след. Перед ловлей мягко
        // отпускаем его, иначе стопа перескакивает на ширину стойки.
        const press=smooth(ready/.26)*smooth(moving/.48)*(1-smooth(wide/.31))*
          (1-smooth(keeper.gather/.72));
        if(press>.001 && !hands) {
          target.copy(ankle);
          const planted=leg.plant.place(p,ankle,s,c,turn,u,side);
          ankle.lerp(target,1-press);
          turn+=(planted-turn)*press;
        } else leg.plant.reset();
        if(keeper.gather)keeper.leg(leg,ankle,scale);
      }
      // Приём может ещё идти, когда началась подготовка следующего паса.
      // Сумма весов сохраняет раскрытое колено на стыке двух движений.
      const receiving = first?.w && side === first.side ? first.w : 0;
      const sending = loading && this.motion.passing && side === this.windSide ? wind : 0;
      const opening = Math.min(1, receiving + sending);
      const near = brush ? brush.open : side === working ? grip : 0;
      const open = turn * (power && side === kick.side
        ? power * (kick.pass ? C.inside.knee : C.kneeTurn)
        : feint ? .71*feint.hold : opening * C.inside.knee + (1-opening) * near * C.kneeTurn);
      const flex = balance ? .58 + .65 * run - free*(.33+.18*run) : .34 + .66 * run;
      const fix = loading && side !== this.windSide ? wind : guided && side !== kick.side ? power : 0;
      const plantedForPass=first?.w ? (side===first.side ? first.w : first.support) : 0;
      const held = Math.max(power,wind,absorb?.hold || 0,feint?.hold || 0,this.goalLift,plantedForPass,brush?.open || 0,working===side ? grip : 0);
      const relax = air>0 && leg.support
        ? straight*moving*(.23+.53*run)*(1-held)*(brush ? .68 : 1)*(1-spin)*smooth(u/.235)*(1-smooth((u-.504)/.22))
        : 0;
      const hinge=feint ? feint.hold*smooth((ankle.y-.085)/.145) :
        kick?.shot ? power : loading && !this.motion.passing ? wind : 0;
      const groundWeight=runningLoad || (kick?.shot && side!==kick.side)
        ? smooth((ankle.y-.092)/.074) : 1;
      // Над серединой опоры нога выпрямляется. Перед отрывом пятки
      // и во время приземления оставляем запас сгиба. Так колено
      // плавно меняет направление, а цель бутсы остаётся на месте.
      const edge = smooth(2*Math.abs(ph)/support);
      const yieldKnee = (1-held)*((.68*straight*run+.63*jog*(1-this.carry))*Math.cbrt(air)
        + 1.16*freeStride*sprint*unfold);
      const extension = (.083*jog+.26*running-.47*freeStride*sprint*edge)*(1-held)*(1-air);
      const length = legIK(leg, ankle, pitch, turn, 1, C.flex * (flex + (.44 - flex) * fix + yieldKnee - extension),
        keeper ? keeper.low+.2*keeper.spread*(1-keeper.gather) : 0, bank, open, relax, hinge*groundWeight);
      this.motion?.record(p, leg, hip, dir, length, leg.swingPitch, turn, s, c);
      if (toeBend > 0) {
        leg.toe.quaternion.premultiply(q.setFromAxisAngle(leg.toeAxis,-toeBend*(1-held)));
      }
      if (!this.keeper || this.ready > 0) {
        leg.shoulder.quaternion.copy(leg.restShoulder);
        const cadence = side*Math.sin(TAU*t+.28*run);
        const flow = moving*straight*(1-elbows)*(1-power)*(1-wind)*(1-Math.abs(shield))*(1-spin);
        // При переходе с шага на трусцу бегун уже сгибает локоть.
        const foreSwing = flow*((1-run-jog)*(.051+.204*cadence) -
          (run+jog)*(.147+.094*rush)*smooth(-cadence) + manner.hands*run);
        // Лопатка ведёт плечо за грудной клеткой и немного поднимается
        // в верхней точке взмаха. Поза вратаря остаётся за его ригом.
        if (leg.support && !throwing) {
          const glide=flow*cadence;
          leg.shoulder.quaternion.premultiply(q.setFromEuler(euler.set(
            0, -side*glide*(.073+.066*run),
            side*(.049*glide+.028*run*flow+.015*breath-.056*rest)
          )));
        }
        let stroke =
          side * swingArm * moving * (0.33 + this.armSwing) * (1 + M.pump * burst) * (1 - 0.56 * this.armCross) * (1 - power * 0.72) +
          side * (shift * (0.47 - 0.84 * follow) - this.windSide * wind * 0.48)
          - side * (.26*this.armCut + .17*shield + .14*openBody + .18*balanceTurn)
          + rest*(.033*Math.sin(this.t*2.08+this.offset+side)+side*.084*settle);
        let counter = elbows + M.arms*sit + pivotStep*(.42-.27*side*balanceTurn);
        if (!loading && !guided)
          counter += spin * 1.35 + wind * 0.65 + power * (side === kick?.side ? 0.55 : 2.45);
        let extend = pivotStep*(.18-.12*side*balanceTurn);
        if (brush) {
          const outer = Math.max(0, -side * brush.drive);
          stroke -= side * (.16 * brush.bend + .08 * brush.arm);
          counter += .46 * outer + .18 * brush.load;
          extend += .24 * outer;
        }
        if (first?.w) {
          const other = side !== first.side;
          stroke += ((other ? .31 : -.22) - stroke) * first.w * .6;
          counter += first.w * (other ? .78 : .34);
          if (other) extend = .27 * first.w;
        }
        if (loading || guided) {
          const other = side !== (guided ? kick.side : this.windSide);
          const w = guided ? power : wind * (1 - .57 * this.motion.run);
          const across = guided ? smooth(elapsed / (kick.pass ? C.inside.shoulders : C.strike.shoulders)) : 0;
          const amount = guided ? this.motion.force : this.motion.arm;
          // Рука ещё держит равновесие на приёме, пока вторая нога
          // готовит пас. Вес приёма уже уменьшен на долю замаха.
          if (other) extend += w * amount * (1 - .78 * across);
          stroke += ((other ? .48 - .92 * across : -.44 + 1.08 * across) * amount - stroke) * w;
          counter += w * amount * (other ? 2.55 - 1.22 * across : .64 + .35 * across);
        }
        if (feint) {
          const lift=Math.max(0,-side*feint.drive);
          const lead=side===feint.side;
          const strokeTo=side*feint.drive*.32+(lead ? .53 : -.54)*feint.swing;
          stroke+=feint.w*(strokeTo-stroke);
          counter+=feint.w*(.31+.38*feint.open+.68*lift);
          extend+=feint.w*(.15+.42*lift+(lead ? .45*feint.swing : 0));
        }
        if (absorb) {
          const {w,spread,turnOut,sink}=absorb;
          const opposite=absorb.leg && side!==absorb.side;
          stroke=THREE.MathUtils.lerp(stroke,(opposite?.31:-.084)+sink*.29-side*turnOut*.34,w);
          counter+=w*(spread+.21*sink);
          extend+=w*(spread+.24*(opposite?1:0)-.16*sink);
        }
        if(slip){
          const same=side===slip.side;
          stroke+=((same?-.45:.68)-stroke)*sink;
          counter+=sink*(same?1.26:.78);
          extend+=sink*(same?1.08:.71);
        }
        const brace = Math.max(0, -side * counterweight);
        armPose(
          leg,
          p.model,
          keeper ? stroke*(.12+.8*rush)+side*.046*breath-.11*keeper.dip : stroke,
          clamp(this.bent + 0.28 * elbows + (kick?.pass ? .21 : .5) * power, 0, 1),
          counter,
          this.ready,
          this.height,
          keeper ? keeper.spread+.095*keeper.set+.12*keeper.shift*side :
          .46*brace + .13*mark + .16*pressure + .12*this.brake + rest*(.018+.023*side*settle) + manner.elbow*moving*run*(1-power)*(1-wind),
          brace,
          extend, foreSwing, throwing
        );
        if (leg.support) {
          // На смене направления сначала возвращается локоть, за ним
          // кисть. На приёме кисть успокаивается ещё до касания.
          const lag = Math.sin(TAU*t-.39+this.strokeLead*run);
          const drive = moving*side*lag*(.44+.56*run)*(1-.74*power);
          leg.hand.quaternion.multiply(q.setFromEuler(euler.set(
            side*(.102*drive-.101*rest),
            side*(.061 + .137*run-.078*drive+.08*rest),
            .072*drive-side*.038*breath
          )));
        }
        // Контакт ногой происходит точно в момент команды. Руки доводят
        // противовес по инерции, начиная с реального положения перед ударом.
        if ((guided && kick.shot) || (loading && !this.motion.passing)) {
          const force=guided ? smooth((kick.pace-.72)/.28) : smooth((this.motion.arm-.55)/.36);
          const carry=guided ? smooth((elapsed+.024)/.30) : 0;
          const active=guided ? power : wind;
          const raise=guided ? .72 : .58+.17*smooth((this.motion.time-.217)/.41);
          strikeArm(leg,p.model,side!==(guided ? kick.side : this.windSide),
            raise,carry,active*force*.89);
        }
        if (kick && elapsed < C.balance) {
          const carry = 1 - smooth(elapsed / C.balance);
          leg.arm.quaternion.slerp(q.copy(leg.shoulder.quaternion).invert().multiply(leg.beforeArm), carry);
          leg.fore.quaternion.slerp(leg.beforeFore, carry);
        }
      }
    }
  }

  // Правка позы поверх готовых костей. Запись повтора дорабатывает прошлые
  // кадры, когда уже известно, где и когда бутса встретила мяч.
  readHips() {
    body.copy(this.rootQ).multiply(this.hips.quaternion);
    root.copy(this.hips.position).multiplyScalar(.01).applyQuaternion(this.rootQ);
  }

  moveHips(x, y, z, pitch, yaw, roll) {
    this.readHips();
    root.add(target.set(x, y, z));
    body.multiply(q.setFromEuler(euler.set(pitch, yaw, roll, 'YXZ')));
    this.hips.position.copy(root).applyQuaternion(this.up).multiplyScalar(100);
    this.hips.quaternion.copy(this.up).multiply(body);
  }

  // Голеностоп в осях футболиста и курс бутсы.
  ankleAt(leg, out) {
    this.readHips();
    thigh.copy(body).multiply(leg.upper.quaternion);
    calf.copy(thigh).multiply(leg.lower.quaternion);
    out.copy(leg.upper.position).applyQuaternion(body)
      .add(target.copy(leg.lower.position).applyQuaternion(thigh))
      .add(target.copy(leg.foot.position).applyQuaternion(calf));
    return out.multiplyScalar(.01).add(root);
  }

  toeAt(leg, out) {
    this.ankleAt(leg, out);
    q.copy(calf).multiply(leg.foot.quaternion);
    return out.add(target.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(q));
  }

  // Поза клипа садится быстрее, чем складывается нога, и бутса уходит под
  // газон. Добираем колено ровно на недостающую высоту, носок не поворачиваем.
  liftSoles(floor, only = null) {
    for (const leg of this.limbs) {
      if (only && leg !== only) continue;
      this.toeAt(leg, hip);
      const deep = floor - hip.y;
      if (deep <= 0) continue;
      const fold = Math.sin(Math.acos(Math.min(1, Math.abs(leg.lower.quaternion.w))));
      const bend = Math.min(1.1, deep / (leg.a * Math.max(.3, fold)));
      leg.lower.quaternion.multiply(q.setFromAxisAngle(xAxis, -bend));
      q.setFromAxisAngle(xAxis, bend * .5);
      leg.upper.quaternion.multiply(q);
      leg.foot.quaternion.premultiply(q);
    }
  }

  footYaw(leg) {
    this.ankleAt(leg, hip);
    q.copy(leg.flat).invert().premultiply(leg.foot.quaternion).premultiply(calf);
    dir.set(0, 0, 1).applyQuaternion(q);
    return Math.atan2(dir.x, dir.z);
  }

  plantLeg(leg, ankle, pitch, turn) {
    this.readHips();
    legIK(leg, ankle, pitch, turn, 1, CONFIG.player.stride.flex * .58, 0);
    leg.toe.quaternion.copy(leg.toeFlat);
  }

  // Нога по углам бедра и колена. Вертикаль берём от поля, поворот — от таза.
  swingLeg(leg, hipAngle, kneeAngle, out, point) {
    this.readHips();
    dir.set(0, 0, 1).applyQuaternion(body);
    dest.setFromEuler(euler.set(0, Math.atan2(dir.x, dir.z), out, 'YXZ'));
    axis.set(-1, 0, 0).applyQuaternion(dest);
    const shin = hipAngle - kneeAngle;
    align(thigh, dir.set(0, -Math.cos(hipAngle), Math.sin(hipAngle)).applyQuaternion(dest));
    align(calf, dir.set(0, -Math.cos(shin), Math.sin(shin)).applyQuaternion(dest));
    leg.upper.quaternion.copy(body).invert().multiply(thigh);
    leg.lower.quaternion.copy(thigh).invert().multiply(calf);
    leg.foot.quaternion.copy(shinFrame).invert().multiply(q.setFromAxisAngle(xAxis, point)).multiply(leg.flat);
    leg.toe.quaternion.copy(leg.toeFlat);
  }

  openArm(model, leg, weight) {
    strikeArm(leg, model, true, .72, 0, weight);
  }
}
