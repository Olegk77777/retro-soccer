// Стойка, приём низом, подъём к груди и ввод мяча.
// Все цели заданы в локальных метрах игрока. Клип вратаря задаёт момент
// выпуска, а в боковом броске движение рук и корпуса ведёт траектория мяча.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { diveSpan, reachAtHeight } from './ai/save.js';

const clamp = THREE.MathUtils.clamp;
const ease = (t) => THREE.MathUtils.smoothstep(t, 0, 1);
const from = new THREE.Vector3(),
  aim = new THREE.Vector3();
const dir = new THREE.Vector3(),
  plane = new THREE.Vector3(),
  elbow = new THREE.Vector3();
const upper = new THREE.Quaternion(),
  lower = new THREE.Quaternion(),
  shoulder = new THREE.Quaternion();
const dest = new THREE.Quaternion(),
  q = new THREE.Quaternion(),
  twist = new THREE.Euler();

const vertical = new THREE.Vector3(),
  tangent = new THREE.Vector3();
const palm = new THREE.Vector3(), inward = new THREE.Vector3();
const wrist = new THREE.Vector3(),
  restElbow = new THREE.Vector3();

// У колена или локтя есть окружность допустимых положений вокруг оси
// конечности. Находим на ней ближайшую точку над газоном без растяжения костей.
export function clearTurf(pole, axis, y, bend, height, previous = null) {
  const moving = previous && previous.lengthSq() > 0.5;
  if ((!moving && y + pole.y * bend >= height) || bend < 1e-5) return;
  vertical.set(0, 1, 0).addScaledVector(axis, -axis.y);
  const radius = vertical.length();
  if (radius < 1e-5) return;
  vertical.multiplyScalar(1 / radius);
  tangent.crossVectors(axis, vertical);
  const k = clamp((height - y) / (radius * bend), -1, 1);
  const limit = Math.acos(k);
  const phase = (vec) => Math.atan2(vec.dot(tangent), vec.dot(vertical));
  let angle = clamp(phase(pole), -limit, limit);
  if (moving) {
    // При подъёме две позы с коленом на траве могут разделять 140°.
    // Переходим по верхней дуге, не перебрасывая колено на другую сторону.
    const old = phase(previous);
    let delta = angle - old;
    if (k <= -1) delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    angle = old + clamp(delta, -0.29, 0.29);
    if (k > -1) angle = clamp(angle, -limit, limit);
  }
  pole.copy(vertical).multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle));
}

// Сначала строим треугольник плечо–локоть–кисть,
// затем переводим две его стороны в повороты костей текущей фигуры.
function reach(p, leg, target, weight, bank, grip, overhead=false) {
  const { arm, fore, hand, restHand, side } = leg;
  arm.getWorldPosition(from);
  p.model.worldToLocal(from);
  if (weight < 1) {
    hand.getWorldPosition(wrist);
    fore.getWorldPosition(restElbow);
    p.model.worldToLocal(restElbow).sub(from).normalize();
    target.lerp(p.model.worldToLocal(wrist), 1 - weight);
  }
  target.y = Math.max(0.1, target.y);
  dir.subVectors(target, from);
  const a = fore.position.length() * 0.01,
    b = hand.position.length() * 0.01;
  const d = clamp(dir.length(), Math.abs(a - b) + 0.04, a + b - 0.004);
  const along = (d * d + a * a - b * b) / (2 * d);
  dir.normalize();
  plane.set(
    side * 0.72 * Math.cos(bank) + 0.55 * Math.sin(bank),
    side * 0.72 * Math.sin(bank) - 0.55 * Math.cos(bank),
    -0.75
  );
  if(overhead)plane.set(side*.35,-.53,.84);
  if (p.jumpT>0 && !bank) plane.set(side*.89,-.82,.08);
  if (weight < 1) plane.lerp(restElbow, 1 - weight);
  plane.addScaledVector(dir, -plane.dot(dir)).normalize();
  if (leg.stretching && bank) {
    // Опорный локоть продолжает уже выбранную сторону сгиба.
    restElbow.copy(leg.elbowPole).addScaledVector(dir, -leg.elbowPole.dot(dir));
    plane.lerp(restElbow, 0.8).normalize();
  }
  const bend = Math.sqrt(Math.max(0, a * a - along * along));
  clearTurf(plane, dir, from.y + dir.y * along, bend, 0.085);
  leg.elbowPole.copy(plane);
  elbow.copy(dir).multiplyScalar(along).addScaledVector(plane, bend);
  shoulder.identity();
  for (let node = arm.parent; node && node !== p.model; node = node.parent)
    shoulder.premultiply(node.quaternion);
  // Продолжаем вращение с прошлого кадра. Если строить его каждый раз из
  // Т-позы, при проходе за плечо рука может провернуться на пол-оборота.
  dest.copy(shoulder).multiply(arm.quaternion);
  const relax = leg.stretching ? (1 - weight) ** 2 : 1;
  leg.saveArm.slerp(dest, relax);
  leg.saveFore.slerp(dest.multiply(fore.quaternion), relax);
  dir.multiplyScalar(d).sub(elbow).normalize();
  from.set(0, 1, 0).applyQuaternion(leg.saveArm);
  upper.setFromUnitVectors(from, elbow.normalize()).multiply(leg.saveArm);
  from.set(0, 1, 0).applyQuaternion(leg.saveFore);
  lower.setFromUnitVectors(from, dir).multiply(leg.saveFore);
  // Закрываем мяч мягкими накладками. Доворот предплечья вокруг
  // собственной оси не сдвигает ни запястье, ни локоть.
  if (grip > 0) {
    palm.set(0,0,1).applyQuaternion(restHand).applyQuaternion(lower);
    const turn = Math.atan2(dir.dot(plane.crossVectors(palm,inward)),
      palm.dot(inward)-palm.dot(dir)*inward.dot(dir));
    lower.premultiply(q.setFromAxisAngle(dir, turn * grip));
  }
  arm.quaternion.copy(q.copy(shoulder).invert().multiply(upper));
  fore.quaternion.copy(q.copy(upper).invert().multiply(lower));
  hand.quaternion.copy(restHand);
  // Небольшое разгибание в запястье, когда подхваченный мяч прижат
  // к груди. Иначе пальцы уходили внутрь и пересекали обшивку.
  if (grip > 0) {
    plane.copy(inward).applyQuaternion(q.copy(lower).invert());
    palm.set(0,0,1).applyQuaternion(restHand);
    const angle=Math.asin(clamp(dir.dot(inward),-1,1));
    const curl=clamp(angle*.70,-.36,.36);
    plane.crossVectors(palm,plane);
    if(plane.lengthSq()>1e-6)
      hand.quaternion.premultiply(q.setFromAxisAngle(plane.normalize(),Math.abs(curl)*grip));
  }
  leg.saveArm.copy(upper);
  leg.saveFore.copy(lower);
  leg.stretching = true;
}

// Касание ладонью у бровки. Тот же треугольник костей, что при ловле.
// При первом таком жесте заводим рабочие векторы только для нужной руки.
export function reachWrist(p,leg,world,weight,overhead=false) {
  if(!leg.elbowPole) {
    leg.elbowPole=new THREE.Vector3();
    leg.saveArm=new THREE.Quaternion();
    leg.saveFore=new THREE.Quaternion();
  }
  leg.stretching=false;
  reach(p,leg,p.model.worldToLocal(aim.copy(world)),weight,0,0,overhead);
  leg.stretching=false;
}

export class KeeperPose {
  constructor() {
    this.center = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.origin = null;
    this.block = null;
    this.dive = null;
    this.gather = 0;
    this.low = 0;
    this.after = 0;
    this.response = 0;
    this.action = null;
    this.clock = null;
    this.center.set(0, CONFIG.ai.keeper.holdY, 0.4);
  }

  // Направление выбирает голкипер. Поза никак не меняет решение судьи,
  // точку столкновения или допустимый радиус перчаток.
  beginDive(p) {
    const side = Math.sign(p.diveDir.x * Math.cos(p.rot) - p.diveDir.z * Math.sin(p.rot)) || 1;
    this.dive = { side, t: 0, eta: p.diveDur, hit: null, point: new THREE.Vector3() };
    this.action = null;
    this.origin = null;
    this.block = null;
    this.low = 0;
  }

  meet(p, ball, t) {
    const d = this.dive;
    if (!d) {
      if (p.diveT > 0 || p.downT > 0) return;
      aim.copy(ball.mesh.position).addScaledVector(ball.vel, t);
      this.block = { point: aim.clone(), age: 0 };
      return;
    }
    d.meeting = ball.mesh.position.clone().addScaledVector(ball.vel,t);
  }

  updateDive(p, dt, ball) {
    const K = CONFIG.ai.keeper,
      C = K.pose.dive,
      d = this.dive;
    const b = ball.mesh.position,
      v = ball.vel,
      pos = p.group.position;
    d.t += dt;
    if (d.meeting) {
      // После шага вратарь уже пролетел несколько сантиметров.
      // Переводим точку из мира в новую позу только теперь.
      d.hit = d.t;
      d.point.copy(p.model.worldToLocal(d.meeting)).multiply(p.model.scale);
      d.point.y = Math.max(CONFIG.ball.radius, d.point.y);
      d.meeting=null;
    }
    if (d.hit == null && d.t <= d.eta + dt) {
      // До входа в плоскость перчаток учитываем движение и мяча, и корпуса.
      const time = clamp(
        ((b.x - pos.x) * p.team.side - K.gloveDepth) / Math.max(1, -v.x * p.team.side),
        0,
        p.diveT
      );
      d.eta = Math.min(p.diveDur, d.t + time);
      const x = -(b.z - pos.z + (v.z - p.vel.z) * time) * Math.sin(p.rot);
      const y = Math.max(CONFIG.ball.radius, b.y + time * (v.y + 0.5 * CONFIG.ball.gravity * time));
      const height = y - pos.y;
      // Предел касается поверхности мяча. Оставляем место для самого мяча
      // и наружной перчатки. Только реальный контакт (meet) смыкает руки.
      const edge = reachAtHeight(diveSpan(d.eta), height);
      const reach = edge - CONFIG.ball.radius - C.glove - K.pose.grip * ease(height / 1.8);
      d.point.set(d.side * clamp(x * d.side, 0.24, Math.max(0.24, reach)), height, K.gloveDepth);
    }
    const impact = d.hit ?? d.eta;
    const rise = p.downT > 0 ? clamp(1 - p.downT / Math.max(0.01, p.downDur), 0, 1) : 0;
    const stand = ease((rise - C.grounded) / (1 - C.grounded));
    const takeoff = ease(d.t / Math.max(K.pushOff, impact));
    const land = ease((d.t - impact) / C.settle);
    const pull = ease((d.t - impact) / C.pull);
    const h = ease((d.point.y - 0.16) / 1.77);
    // Сначала опираемся на предплечье и подбираем ноги. Затем поднимаем таз.
    d.roll = ease((rise - 0.06) / 0.49);
    d.bank = -d.side * ((1.45 - 1.03 * h) * (1 - land) + (1.39 - 0.72 * d.roll) * land);
    d.y = (0.32 + 0.66 * h) * (1 - land) + (C.ground + 0.23 * d.roll) * land;
    d.weight = takeoff * (1 - stand);
    d.land = land;
    d.rise = stand;
    this.center.copy(d.point);
    const hold = !!p.ai?.holding;
    d.brace = hold ? 0 : pull;
    this.center.lerp(aim.set(d.side * (0.39 - 0.2 * d.roll), 0.36 + 0.27 * d.roll, 0.4), pull);
    this.center.lerp(aim.set(0, K.holdY, 0.4), stand);
    this.gather = hold ? takeoff : d.weight;
  }

  diveBody(root, body, spine, neck, chest) {
    const d = this.dive,
      w = d.weight;
    // Таз следует за грудью. Боком погасить скорость можно лишь после
    // вытягивания рук, при подъёме колени вновь подбираются под центр тяжести.
    root.lerp(aim.set(-0.055 * d.side, d.y, -0.045), w);
    body.slerp(q.setFromEuler(twist.set(0.09, 0.12 * d.side, d.bank, 'ZXY')), w);
    spine.quaternion.slerp(q.setFromEuler(twist.set(0.13 + 0.24 * d.roll, 0.035 * d.side, 0)), w);
    chest.quaternion.slerp(q.setFromEuler(twist.set(0.08, 0.12 * d.side, 0)), w);
    neck.quaternion.slerp(q.setFromEuler(twist.set(-0.08, 0.21 * d.side, 0.19 * d.side)), w);
  }

  diveLeg(leg, ankle) {
    const d = this.dive,
      w = d.weight;
    const inside = leg.side === d.side;
    const bend = inside ? 0.76 : 0.93 - 0.21 * d.land;
    const bank = d.bank;
    aim.set(
      -0.055 * d.side + Math.sin(bank) * bend + leg.side * 0.17 * Math.cos(bank),
      Math.max(0.09, d.y - Math.cos(bank) * bend + leg.side * 0.17 * Math.sin(bank)),
      inside ? 0.045 : -0.32 + 0.35 * d.land
    );
    aim.lerp(from.set(d.side * (inside ? 0.08 : -0.32), 0.09, inside ? -0.32 : 0.34), d.roll);
    ankle.lerp(aim, w);
    return bank * w * (1 - 0.66 * d.roll);
  }

  update(p, dt) {
    const m = p.team?.match,
      ai = p.ai;
    if (!m) return;
    const K = CONFIG.ai.keeper,
      C = K.pose,
      ball = m.ball;
    const b = ball.mesh.position,
      pos = p.group.position;
    const normal = p.diveT <= 0 && p.downT <= 0;
    const held = !!ai?.holding;
    const high = p.currentName==='gk_catch_hi' ? K.claimHandY*p.tall : 0;
    if (this.dive) {
      if (p.diveT > 0 || p.downT > 0) {
        this.updateDive(p, dt, ball);
        return;
      }
      this.dive = null;
      this.origin = null;
    }
    if (!normal) {
      this.gather = 0;
      this.low = 0;
      this.action = null;
      return;
    }
    if (held && !ai.holdAge) {
      // За шаг ловли корпус разворачивается в поле. Старые локальные
      // координаты увели бы руки и мяч вместе с этим разворотом.
      this.origin = p.model.worldToLocal(b.clone()).multiply(p.model.scale);
      this.origin.y = Math.max(this.origin.y, CONFIG.ball.radius);
    }
    if (held) this.block = null;
    if (this.block) {
      // После контакта гасим скорость рук по траектории удара.
      const u = this.block.age / C.recover;
      if (!this.block.age) {
        const point = this.block.point;
        p.model.worldToLocal(point).multiply(p.model.scale);
        point.x = clamp(point.x, -0.84, 0.84);
        point.y = clamp(point.y, CONFIG.ball.radius, high || 2.07);
        point.z = clamp(point.z, 0.12, 0.72);
      }
      this.center.copy(this.block.point);
      this.center.z -= 0.12 * Math.sin(Math.PI * u);
      this.gather = 1 - ease(u);
      this.low = this.gather * ease((K.holdY - this.center.y) / 0.9);
      this.block.age += dt;
      if (this.block.age >= C.recover) this.block = null;
      return;
    }
    if (held && ai.act) {
      this.action = ai.act;
      this.clock = p.oneShot;
      this.after = 0;
    } else if (this.action) {
      this.after += dt;
      // До полного затухания клипа не возвращаем его поверх уже завершённого
      // движения рук. Новый клип (например, прыжок) может прервать его сразу.
      if (!this.clock || (p.oneShot || p.fadingOneShot) !== this.clock) this.action = null;
    }
    if (this.action) {
      const punt = this.action.type === 'punt';
      const clip = punt ? K.puntClip : K.throwClip;
      this.u = clamp(
        ((p.oneShot?.time ?? clip.release) - clip.start) / (clip.release - clip.start),
        0,
        1
      );
      this.gather = 1 - ease(this.after / C.follow);
      this.low = 0;
      if (punt) {
        // Мяч сходит с ладони и падает на подъём правой ноги.
        const drop = clamp((this.u - 0.16) / 0.84, 0, 1);
        this.center.set(
          -0.16 * ease(this.u * 2.3),
          K.holdY - C.drop * drop * drop,
          0.4 + 0.28 * ease(this.u)
        );
      } else {
        // Правая рука проходит дугу из-за плеча. Левая страхует баланс.
        const swing = ease(this.u / 0.64),
          release = ease((this.u - 0.56) / 0.44);
        this.center.set(
          -0.54 * swing + 0.29 * release,
          K.holdY + 0.82 * swing - 0.24 * release,
          0.4 - 0.72 * swing + 0.94 * release
        );
      }
    } else if (held) {
      const start = this.origin;
      const u = ease((ai.holdAge - C.absorb) / C.raise);
      const t = ease(ai.holdAge / C.absorb);
      this.center.set(0, K.holdY, 0.4);
      if (start) {
        this.center.lerp(
          aim.set(
            clamp(start.x, -.58, .58) * (1 - t * .62),
            start.y,
            clamp(start.z, .15, .7) * (1 - t) + .4 * t
          ),
          1 - u
        );
      }
      this.gather = 1;
      this.low = ease((K.holdY - this.center.y) / 0.9);
    } else {
      // Оцениваем точку попадания за несколько десятых секунды.
      // На замах без полёта и пас своего защитника рук не выставляем.
      const dx = b.x - pos.x,
        dz = b.z - pos.z;
      let ready = 0;
      // Сначала замечаем удар, затем выносим руки. Без этой задержки
      // перчатки уже перехватывали мяч, на который кипер не успел среагировать.
      this.response = p.gk?.reactLeft > 0 ? 0 : Math.min(K.pushOff, this.response + dt);
      if (
        Math.abs(dx) < C.near &&
        Math.abs(dz) < C.near &&
        m.kickedBy?.team !== p.team &&
        m.state === 'play' &&
        (!p.oneShot || p.jumpT > 0)
      ) {
        const vx = ball.vel.x - p.vel.x,
          vz = ball.vel.z - p.vel.z;
        const speed = Math.hypot(vx, vz);
        const time = -(dx * vx + dz * vz) / Math.max(0.01, speed * speed);
        const front = time - K.gloveDepth / Math.max(0.1, speed);
        const gap = Math.hypot(dx + time * vx, dz + time * vz);
        if (speed > 0.9 && time > 0 && front < C.prepare && gap < C.span) {
          const t = Math.max(0, front);
          const y = Math.max(
            CONFIG.ball.radius,
            b.y - pos.y + t * ball.vel.y + CONFIG.ball.gravity * 0.5 * t * t
          );
          const x = (dx + vx * t) * Math.cos(p.rot) - (dz + vz * t) * Math.sin(p.rot);
          ready = ease(1.22 - t / C.prepare) * (1 - ease((gap - 0.69) / (C.span - 0.69)));
          const reacting = ease(this.response / K.pushOff);
          const reach = reachAtHeight(K.handReach, y) - CONFIG.ball.radius - C.grip - C.dive.glove;
          const side = Math.max(0, Math.min(0.54, reach));
          this.center.set(
            reacting * clamp(x, -side, side),
            K.holdY + (Math.min(high || 1.99, y) - K.holdY) * reacting,
            K.gloveDepth - 0.1 * (1 - reacting)
          );
        }
      }
      this.gather = ready > 0 ? ready : Math.max(0, this.gather - dt / C.recover);
      this.low = this.gather * ease((K.holdY - this.center.y) / 0.9);
    }
  }

  bend(root, spine, neck, chest) {
    const w = this.low;
    const act = this.action;
    const pull = act ? Math.sin(this.u * Math.PI) * this.gather : 0;
    const lean = w * ease((Math.hypot(this.center.x,this.center.z)-.50)/.38);
    const shift = lean * clamp(this.center.x/.51,-1,1);
    root.x += .13 * shift;
    root.y -= w * .322 + lean * .082;
    root.z -= w * .13 - .13 * lean;
    spine.quaternion.multiply(q.setFromEuler(twist.set(.62*w+.22*lean-.12*pull,-.34*pull,-.24*shift)));
    neck.quaternion.multiply(q.setFromEuler(twist.set(-0.46 * w, 0.34 * pull, 0)));
    chest.quaternion.multiply(q.setFromEuler(twist.set(0.09 * w, 0, 0.075 * pull)));
  }

  leg(leg, ankle, sole) {
    if (this.low > 0) ankle.lerp(aim.set(leg.side * 0.37, 0.085, leg.side * 0.132 - 0.03), this.low);
    if (!this.action || this.action.type !== 'punt') return;
    const u = this.u,
      w = this.gather;
    if (leg.side === 1) {
      ankle.lerp(aim.set(0.19, 0.085, 0.13), w);
      return;
    }
    const back = Math.sin(Math.PI * ease(u / 0.99));
    const swing = ease((u - 0.41) / 0.59);
    const after = ease(this.after / 0.2);
    aim.set(
      -0.16,
      0.09 + 0.29 * back + 0.47 * swing + 0.18 * after,
      0.06 - 0.48 * back + 0.46 * swing + 0.14 * after
    );
    ankle.lerp(aim.divide(sole), w);
  }

  arm(p, leg) {
    const C = CONFIG.ai.keeper.pose;
    const side = leg.side;
    aim.copy(this.center);
    // На крупном плане мячу у травы возвращается натуральный диаметр.
    // Нижняя точка остаётся на траве и центр оказывается ниже.
    const contact=!this.action && !p.ai?.holding && (this.block || this.dive);
    if (contact) {
      const r=CONFIG.ball.radius;
      aim.y-=(r-CONFIG.ball.closeRadius)*(1-ease((aim.y-r)/.26));
    }
    const bank = this.dive ? this.dive.bank * this.dive.weight : 0;
    inward.set(-side*Math.cos(bank),-side*Math.sin(bank),0);
    if (this.dive && inward.y>0) {
      // Нижняя перчатка не может пройти под мячом, лежащим на траве.
      // Обходим его со стороны ворот, сохраняя расстояние до центра.
      const lift=clamp((aim.y-.114)/C.grip,0,1);
      inward.z=inward.y*Math.sqrt(1-lift*lift);
      inward.y*=lift;
    }
    aim.addScaledVector(inward,-C.grip);
    if (contact) {
      // При отбое ребром пальцы выступают перед центром ладони.
      // Оставляем место для их длины со стороны летящего мяча.
      leg.arm.getWorldPosition(from);
      p.model.worldToLocal(from).multiply(p.model.scale);
      const front = Math.max(0,from.subVectors(aim,from).normalize().dot(inward));
      aim.addScaledVector(inward, -.046 * front * front);
    }
    if (this.dive?.brace) {
      const d = this.dive;
      // Нижняя ладонь упирается в траву, вторая уходит вперёд для равновесия.
      const base = side === d.side;
      const x = base ? 0.85 - 0.28 * d.roll : 0.3 - 0.55 * d.roll;
      aim.lerp(from.set(d.side * x, base ? 0.095 : 0.32 + 0.4 * d.roll, base ? 0.3 : 0.6), d.brace);
    }
    if (this.action) {
      const u = this.u;
      if (this.action.type === 'punt') {
        aim.lerp(
          from.set(0.62 * side, 1.1 + 0.19 * side, 0.14 - 0.34 * u * side),
          ease((u - 0.1) / 0.73)
        );
      } else if (side === 1) {
        aim.lerp(from.set(0.58, 1.28, 0.28), ease(u * 3));
      } else {
        aim.x += C.grip * ease(u * 2.6);
        aim.z -= 0.085 * ease(u * 2.8);
        aim.y -= 0.22 * ease(this.after / 0.21);
      }
    }
    // Дальняя рука страхует перед грудью. В высоком прыжке через
    // голову тянется только ближняя к мячу ладонь.
    if (this.dive && !p.ai?.holding && this.dive.side!==side) {
      const reach=ease((this.center.y-.8)/.46) * ease((Math.abs(this.center.x)-.51)/.28);
      aim.x-=this.dive.side*.27*reach;
      aim.z+=.34*reach;
    } else if (!this.dive && !this.action && !p.ai?.holding && this.center.x*side<0) {
      const high = ease((this.center.y-1.22)/.45);
      const across = ease((Math.abs(this.center.x)-.20)/.31);
      aim.lerp(from.set(side*.34,1.27,.53),high*across);
    }
    const grip = this.gather * (1 - (this.dive?.brace || 0)) *
      (this.action ? 1 - ease(this.u*3) : 1);
    reach(p, leg, aim.divide(p.model.scale), this.gather, bank, grip);
  }

  place(p, ball) {
    // Сначала мяч прилетает точно в плоскость перчаток, затем
    // вратарь мягко подхватывает его двумя руками.
    // В броске место контакта хранит сама поза нырка. Сразу притягивать
    // низкий мяч к середине ладоней рано, особенно после торможения в луже.
    const caught = this.origin || this.dive?.hit != null;
    if (!this.action && caught && p.ai?.holding && p.ai.holdAge < CONFIG.ai.keeper.pose.absorb) {
      const mid=p.handsWorldPoint(from);
      if (mid) {
        p.model.localToWorld(aim.copy(this.center).divide(p.model.scale));
        ball.mesh.position.lerpVectors(aim,mid,ease(p.ai.holdAge/CONFIG.ai.keeper.pose.absorb));
        ball.mesh.position.y=Math.max(CONFIG.ball.radius,ball.mesh.position.y);
        return true;
      }
    }
    if (!this.action || !p.ai?.act) return false;
    aim.copy(this.center).divide(p.model.scale);
    p.model.localToWorld(aim);
    ball.mesh.position.copy(aim);
    return true;
  }
}
