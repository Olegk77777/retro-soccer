// Стойка, приём низом, подъём к груди и ввод мяча.
// Все цели заданы в локальных метрах игрока. Клип вратаря задаёт момент
// выпуска, а в боковом броске движение рук и корпуса ведёт траектория мяча.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { diveSpan, reachAtHeight, closestTime, inOwnBox } from './ai/save.js';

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
  if (leg.stretching && (bank || (side===-1 && p.ai?.act?.type==='throw'))) {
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
    this.set = this.spread = this.shift = this.dip = 0;
    this.load = 0;
    this.lastShot = -1;
    this.action = null;
    this.clock = null;
    this.center.set(0, CONFIG.ai.keeper.holdY, 0.4);
  }

  // Направление выбирает голкипер. Поза никак не меняет решение судьи,
  // точку столкновения или допустимый радиус перчаток.
  beginDive(p) {
    const face=p.diveFace ?? p.rot;
    const side = Math.sign(p.diveDir.x * Math.cos(face) - p.diveDir.z * Math.sin(face)) || 1;
    this.dive = { side, t:0, eta:p.diveDur, hit:null, point:new THREE.Vector3(),
      low:this.low, gather:this.gather, start:this.center.clone(), stretch:0, balance:0, fly:0, lift:0, toe:0, yaw:0, pitch:0 };
    for (const leg of p.steps.limbs) {
      // Точка отталкивания на газоне. Опорная бутса уходит последней.
      leg.launch=leg.foot.getWorldPosition(leg.launch || new THREE.Vector3());
    }
    this.action = null;
    this.origin = null;
    this.block = null;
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
      // Повторное касание на земле доигрываем из нынешней позы.
      // Плечо уже опустилось, перезапускать полёт нельзя.
      d.hit ??= p.downT>0 ? Math.min(d.t,d.eta) : d.t;
      d.touch=d.t;
      d.point.copy(p.model.worldToLocal(d.meeting)).multiply(p.model.scale);
      d.point.y = Math.max(CONFIG.ball.radius, d.point.y);
      d.meeting=null;
    }
    if (d.hit == null && d.t <= d.eta + dt) {
      // Корпус уже прошёл текущий шаг, а мяч ещё нет. Сводим их
      // к одному моменту. На косом ударе встреча бывает за плоскостью X.
      const rx=b.x-pos.x+p.vel.x*dt, rz=b.z-pos.z+p.vel.z*dt;
      const vx=v.x-p.vel.x, vz=v.z-p.vel.z;
      const near=clamp(closestTime(rx,rz,vx,vz),0,p.diveT+dt);
      const gap=Math.hypot(rx+vx*near,rz+vz*near);
      const height=Math.max(CONFIG.ball.radius,b.y+near*(v.y+.5*CONFIG.ball.gravity*near)-pos.y);
      // Предел касается поверхности мяча. Оставляем место для самого мяча
      // и наружной перчатки. Только реальный контакт (meet) смыкает руки.
      const edge=reachAtHeight(diveSpan(d.t+near),height);
      const depth=K.gloveDepth*Math.sqrt(Math.max(0,1-(gap/edge)**2));
      const time=Math.max(0,near-depth/Math.max(.1,Math.hypot(vx,vz)));
      d.eta=clamp(d.t+time-dt,dt,p.diveDur);
      const safe = edge - CONFIG.ball.radius - C.glove - K.pose.grip * ease(height / 1.8);
      // На краю траектории встреча ближе к плоскости корпуса. На
      // последних сантиметрах руку уже нельзя переносить сквозь мяч.
      const face=p.diveFace ?? p.rot;
      const side=((rx+vx*time)*Math.cos(face)-(rz+vz*time)*Math.sin(face))*d.side;
      const within=ease((edge-gap+.11)/.17);
      const reach=Math.max(.24,safe)+(edge-Math.max(.24,safe))*within;
      const front=K.gloveDepth+(depth-K.gloveDepth)*within;
      aim.set(d.side*clamp(side,.05,reach),height,front);
      if(d.t<=dt)d.point.copy(aim);
      else d.point.lerp(aim,1-Math.exp(-dt*36));
    }
    const impact = d.hit ?? d.eta;
    const rise = p.downT > 0 ? clamp(1 - p.downT / Math.max(0.01, p.downDur), 0, 1) : 0;
    const stand = ease((rise - C.grounded) / (1 - C.grounded));
    const fold=1-ease((d.point.y-.25)/.65);
    // Низкий мяч можно встретить в глубоком приседе. Перчатки успевают
    // первыми, плечо и таз продолжают опускаться уже после отбоя.
    const takeoff = ease(d.t / Math.max(K.pushOff+.073*fold, impact));
    const hands = ease(d.t / Math.max(K.pushOff*.75,impact*.89));
    const flight = Math.max(.001,impact);
    d.push = Math.sin(Math.PI*clamp(d.t/Math.min(.17,flight),0,1));
    d.stride = ease((d.t-.025)/.16);
    const land = ease((d.t - impact) / (C.settle+.066*ease(d.point.y/1.7)+.2*d.lift));
    const pull = ease((d.t - (d.touch ?? impact)) / C.pull);
    const h = ease((d.point.y - 0.16) / 1.77);
    // Сначала опираемся на предплечье и подбираем ноги. Затем поднимаем таз.
    d.roll = ease((rise - 0.06) / 0.49);
    // При коротком сейве колено складывается под корпусом. При дальнем
    // сначала вытягиваются плечо и ведущая рука, затем ноги догоняют таз.
    const stretch=ease((Math.abs(d.point.x)-.3)/.63);
    d.stretch+=(stretch-d.stretch)*(1-Math.exp(-dt*22));
    // На уровне лица вторая рука остаётся перед грудью даже при
    // коротком броске, когда вратарь успел сделать шаг к мячу.
    const high=ease((d.point.y-1.26)/.42);
    const balance=ease((d.point.y-.8)/.46)*ease((Math.abs(d.point.x)-.36+.25*high)/.32);
    d.balance+=(balance-d.balance)*(1-Math.exp(-dt*22));
    d.high=d.stretch*ease((d.point.y-.85)/.52)*(1-land);
    // Толчок и полёт. Сначала вес на ближней ноге, потом таз идёт по дуге
    // выше стойки, а тело ложится вдоль броска. Под низкий мяч не взлетают.
    // Дальность считаем по всему пути: к мячу у головы вратарь тоже летит.
    const far=ease((impact*K.diveSpeed+Math.abs(d.point.x)-C.farFrom)/.75)*ease((d.point.y-C.airFrom)/.5);
    d.fly+=(far-d.fly)*(1-Math.exp(-dt*22));
    const air=clamp((d.t-C.push)/(flight+C.hang),0,1), arc=4*air*(1-air);
    const long=Math.max(d.stretch,d.fly);
    d.lift=C.rise*d.fly*arc;
    d.toe=long*ease((d.t-C.push)/.12)*(1-land);
    // Таз отстаёт от плеч, поэтому рука и бок вытянуты даже к близкому мячу.
    d.back=(.055+.15*d.high+C.behind*d.fly*arc)*(1-land)+.055*land;
    const bank=1.27-.87*h+d.stretch*(.22+.14*h)+C.flat*d.fly*arc;
    // На землю первыми приходят предплечье и плечо, за ними бок и таз.
    const fall=ease(1.35*land);
    d.bank=-d.side*(bank*(1-fall)+(1.39-.72*d.roll)*fall);
    d.y=(.32+.61*h+.05*d.stretch+d.lift)*(1-land)+(C.ground+.23*d.roll)*land;
    this.low=d.low;
    d.weight = takeoff * (1 - stand);
    d.land = land;
    d.rise = stand;
    this.center.copy(d.point);
    if (d.gather && hands<1) this.center.lerp(d.start,(1-hands)*d.gather);
    const hold = !!p.ai?.holding;
    d.brace = hold ? 0 : pull;
    this.center.lerp(aim.set(d.side * (0.39 - 0.2 * d.roll), 0.36 + 0.27 * d.roll, 0.4), pull);
    this.center.lerp(aim.set(0, K.holdY, 0.4), stand);
    const join=d.gather+(1-d.gather)*hands;
    this.gather = hold ? join : join*(1-stand);
  }

  diveBody(root, body, spine, neck, chest) {
    const d = this.dive,
      w = d.weight;
    // Таз следует за грудью. Боком погасить скорость можно лишь после
    // вытягивания рук, при подъёме колени вновь подбираются под центр тяжести.
    if (d.low && w<1 && !d.rise) this.bend(root,spine,neck,chest);
    this.low=d.low*(1-w)*(1-d.rise);
    root.y-=(.055+.05*Math.max(d.stretch,d.fly))*d.push;
    root.x+=.044*d.side*d.push;
    // На верхнем мяче до перчатки сначала доходит плечо. Таз и
    // маховая нога остаются чуть сзади, сохраняя диагональ прыжка.
    root.lerp(aim.set(-d.back*d.side,d.y-.062*d.high,-.045),w);
    body.slerp(q.setFromEuler(twist.set(0.09, 0.12 * d.side, d.bank, 'ZXY')), w);
    spine.quaternion.slerp(q.setFromEuler(twist.set(0.13 + 0.24 * d.roll, 0.035 * d.side, 0)), w);
    chest.quaternion.slerp(q.setFromEuler(twist.set(0.08, 0.12 * d.side, 0)), w);
    neck.quaternion.slerp(q.setFromEuler(twist.set(-0.08, 0.21 * d.side, 0.19 * d.side)), w);
  }

  // В полёте корпус лежит на боку. Поворачиваем только голову,
  // считая направление мяча в уже наклонённой позе. При отскоке
  // за спину взгляд доходит до предела и возвращается с подъёмом.
  followDive(p,head,dt) {
    const d=this.dive, c=CONFIG.player.anim.look;
    if(!c.enabled)return;
    const ball=p.team.match.ball;
    aim.subVectors(ball.mesh.position,head.getWorldPosition(from));
    if(d.hit==null && ball.vel.x*p.team.side<0)
      aim.addScaledVector(ball.vel,clamp(d.eta-d.t,0,.055));
    aim.applyQuaternion(head.getWorldQuaternion(q).invert());
    const flat=Math.hypot(aim.x,aim.z);
    const yaw=Math.atan2(aim.x,Math.max(.08,aim.z));
    const pitch=-Math.atan2(aim.y,Math.max(.12,flat));
    const follow=1-Math.exp(-dt*c.rate*2.7);
    d.yaw+=(clamp(yaw,-c.maxYaw,c.maxYaw)-d.yaw)*follow;
    d.pitch+=(clamp(pitch,-c.maxPitch,c.maxPitch)-d.pitch)*follow;
    const w=1-d.rise;
    head.quaternion.multiply(q.setFromEuler(twist.set(d.pitch*w,d.yaw*w,0,'YXZ')));
  }

  diveLeg(p,leg,ankle) {
    const C = CONFIG.ai.keeper.pose.dive,
      d = this.dive,
      w = d.weight;
    const inside = leg.side === d.side;
    const long = Math.max(d.stretch,d.fly);
    const bend = inside ? .7+.105*long+C.reach*d.toe : .91-.24*d.land;
    const bank = d.bank;
    aim.set(
      -(d.back-.15*d.high) * d.side + Math.sin(bank) * bend + leg.side * 0.17 * Math.cos(bank),
      Math.max(0.09, d.y - Math.cos(bank) * bend + leg.side * 0.17 * Math.sin(bank)),
      inside ? 0.045 : -0.32 + 0.35 * d.land
    );
    aim.lerp(from.set(d.side * (inside ? 0.08 : -0.32), 0.09, inside ? -0.32 : 0.34), d.roll);
    if(!inside)aim.y+=.105*d.stride*(1-d.land);
    // Ноги тяжелее рук и падают последними.
    aim.y+=C.trail*d.lift*4*d.land*(1-d.land);
    // Маховая нога уходит сразу. Ближняя толкает, пока таз не пройдёт над
    // ней, и только тогда отрывается от своего следа.
    const hold=C.leave*long;
    const load=inside ? ease((d.t-hold)/(.16-.04*long)) : ease(d.t/(.2-.05*long));
    if(load<1 && leg.launch) {
      p.model.worldToLocal(from.copy(leg.launch));
      // Опора, шаг и полёт делят один вес. Два последовательных
      // сглаживания запаздывали и резко подтягивали бутсу под таз.
      const flight=Math.min(w,load);
      ankle.multiplyScalar(load-flight).addScaledVector(from,1-load).addScaledVector(aim,flight);
    } else ankle.lerp(aim,w);
    return bank*w*(1-.66*d.roll);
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
    const g=p.gk;
    // Перед ударом вратарь ставит обе стопы. Направление толчка
    // появляется только после реакции. Шаг вправо и влево зеркален.
    const free=normal && !held && !p.oneShot && p.jumpT<=0 && m.state==='play';
    const distance=Math.hypot(b.x-pos.x,b.z-pos.z);
    const rate=1-Math.exp(-dt*14);
    const moving=ease(Math.hypot(p.vel.x,p.vel.z)/5);
    const target=free ? ease((23-distance)/16)*(1-.64*moving) : 0;
    this.set+=(target-this.set)*rate;
    this.spread+=((free ? g?.spread||0 : 0)-this.spread)*rate;
    const across=clamp(p.steps.vx/3,-1,1);
    const transfer=across*.84+Math.sin(p.steps.t*4.3+p.steps.offset)*.16;
    this.shift+=(target*transfer-this.shift)*rate;
    if(free && g?.shotLive && this.lastShot!==ball.seq) {
      this.load=K.pose.settle;
      this.lastShot=ball.seq;
    }
    this.load=Math.max(0,this.load-dt);
    this.dip=Math.sin(Math.PI*this.load/K.pose.settle);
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
        const swing=ease(this.u/.64), step=clamp((this.u-.54)/.46,0,1);
        const release=step*step*(1.56-.56*step);
        // У широкой фигуры кисть огибает плечо по большей дуге.
        // К выпуску возвращаем её в ту же точку, сохраняя курс передачи.
        const width=Math.max(1,p.model.scale.x/CONFIG.player.modelScale);
        const sweep=.54*swing*(width+(1-width)*release);
        const out=Math.sin(Math.PI*swing), over=Math.sin(Math.PI*release);
        this.center.set(
          -sweep+.29*release-.28*out-.15*over,
          K.holdY+.82*swing-.24*release-.10*out+.13*over,
          .4-.72*swing+.94*release+.18*out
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
      const dx = b.x - pos.x + p.vel.x*dt,
        dz = b.z - pos.z + p.vel.z*dt;
      let ready = 0;
      // Сначала замечаем удар, затем выносим руки. Без этой задержки
      // перчатки уже перехватывали мяч, на который кипер не успел среагировать.
      this.response = p.gk?.reactLeft > 0 ? 0 : Math.min(K.pushOff, this.response + dt);
      if (
        Math.abs(dx) < C.near &&
        Math.abs(dz) < C.near &&
        m.kickedBy?.team !== p.team &&
        (K.handleOutsideBox || inOwnBox(p.team,b.x,b.z)) &&
        m.state === 'play' &&
        (!p.oneShot || p.jumpT > 0)
      ) {
        const vx = ball.vel.x - p.vel.x,
          vz = ball.vel.z - p.vel.z;
        const speed = Math.hypot(vx, vz);
        const time = closestTime(dx,dz,vx,vz);
        const gap = Math.hypot(dx + time * vx, dz + time * vz);
        const depth=K.gloveDepth*Math.sqrt(Math.max(0,1-(gap/K.handReach)**2));
        const front = time - depth / Math.max(0.1, speed);
        if (speed > 0.9 && time > 0 && front < C.prepare && gap < C.span) {
          const t = Math.max(0, front);
          const y = Math.max(
            CONFIG.ball.radius,
            b.y - pos.y + t * ball.vel.y + CONFIG.ball.gravity * 0.5 * t * t
          );
          const x = (dx + vx * t) * Math.cos(p.rot) - (dz + vz * t) * Math.sin(p.rot);
          const z = (dx + vx * t) * Math.sin(p.rot) + (dz + vz * t) * Math.cos(p.rot);
          ready = ease(1.22-t/C.prepare)*(1-ease((gap-.84)/(C.span-.84)));
          const available=clamp(this.response+t-dt,dt,K.pushOff);
          const reacting = ease(this.response/available);
          const reach = reachAtHeight(K.handReach, y) - CONFIG.ball.radius - C.grip - C.dive.glove;
          const side = Math.max(0, Math.min(0.54, reach));
          // Низкий быстрый мяч: сначала симметрично опускаемся
          // на обе ноги. В сторону мяча тянемся только после реакции.
          const set=g?.shotLive && g.spread<.1 ? .72*ease((.85-b.y)/.5)*
            ease((.25-t)/.16)*ease((ball.strikeAge-.05)/.1) : 0;
          ready*=Math.max(set,reacting);
          // Не перебрасываем локти за один такт, когда мяч впервые
          // оказывается внутри окна подготовки. Идём от прежней точки.
          aim.set(clamp(x,-side,side)*reacting,Math.min(high||1.99,y),
            K.gloveDepth+(clamp(z,.12,.72)-K.gloveDepth)*reacting);
          const rate=42+42*ease(1-t/K.pushOff);
          this.center.lerp(aim,this.gather>0 ? 1-Math.exp(-dt*rate) : 1);
        }
      }
      this.gather=clamp(ready,this.gather-dt/C.recover,this.gather+dt*C.join);
      this.low = this.gather * ease((K.holdY - this.center.y) / 0.9);
    }
  }

  stance(root,body,spine,neck) {
    const guard=1-this.gather, set=this.set*guard, wide=this.spread*guard;
    const lean=this.shift*guard, dip=this.dip*set;
    root.y-=.071*set+.16*wide+.046*dip;
    root.z-=.044*set+.037*wide;
    root.x+=.057*lean;
    body.multiply(q.setFromEuler(twist.set(.065*set,0,-.061*lean)));
    spine.quaternion.multiply(q.setFromEuler(twist.set(.13*set+.058*dip-.09*wide,0,-.051*lean)));
    neck.quaternion.multiply(q.setFromEuler(twist.set(-.17*set-.045*dip+.084*wide,0,.072*lean)));
  }

  bend(root, spine, neck, chest) {
    const w = this.low;
    const act = this.action;
    const pull = act ? Math.sin(this.u * Math.PI) * this.gather : 0;
    if(act?.type==='throw') {
      // Передача рукой идёт от задней ноги через поворот плеч.
      // В момент выпуска левая стопа уже приняла вес.
      const drive=ease((this.u-.53)/.47)*this.gather;
      root.x+=.102*drive-.06*pull;
      root.z+=.097*drive-.042*pull;
      root.y-=.043*pull;
      spine.quaternion.multiply(q.setFromEuler(twist.set(.23*drive,.36*drive,-.075*drive)));
      neck.quaternion.multiply(q.setFromEuler(twist.set(-.15*drive,-.32*drive,0)));
    }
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
    if (this.action?.type==='throw') {
      const step=ease(this.u/.7);
      if(leg.side===1) {
        aim.set(.19,.085+.078*Math.sin(step*Math.PI),.24);
        ankle.lerp(aim.divide(sole),step*this.gather);
      } else {
        aim.set(-.2,.085,-.17);
        ankle.lerp(aim.divide(sole),ease(this.u/.46)*this.gather);
      }
      return;
    }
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
        const tuck=ease((u-.58)/.42);
        aim.lerp(from.set(.58-.19*tuck,1.28-.19*tuck,.36-.25*tuck),ease(u*3));
      } else {
        // Кисть сначала поддерживает мяч снизу, затем толкает
        // в спину. Запястье остаётся за поверхностью мяча.
        const take=ease(u/.36), send=ease((u-.51)/.49);
        inward.set(1-take,take*(.88-.67*send),take*(.47+.53*send)).normalize();
        // На излёте пальцы остаются за мячом. При перекате через
        // плечо опора переходит от оснований пальцев к ладони.
        const back=ease((u-.46)/.1)*(1-ease((u-.59)/.14));
        const palm=Math.sin(Math.PI*clamp((u-.71)/.29,0,1));
        aim.copy(this.center).addScaledVector(inward,-C.grip-take*(.006+.031*send+.024*back-.024*palm));
        const follow=ease(this.after/.24);
        aim.x+=.28*follow;
        aim.y-=.45*follow;
        aim.z+=.18*follow;
      }
    }
    // Дальняя рука страхует перед грудью. В высоком прыжке через
    // голову тянется только ближняя к мячу ладонь.
    if (this.dive && this.dive.side!==side) {
      // При ловле дальняя кисть обхватывает мяч по мере гашения скорости.
      const free=p.ai?.holding ? 1-ease(p.ai.holdAge/C.absorb) : 1-this.dive.brace;
      aim.lerp(from.set(side*.205,1.31,.53),this.dive.balance*free);
    } else if (!this.dive && !this.action && !p.ai?.holding && this.center.x*side<0) {
      const high = ease((this.center.y-1.22)/.45);
      const across = ease((Math.abs(this.center.x)-.20)/.31);
      aim.lerp(from.set(side*.34,1.27,.53),high*across);
    }
    const carrying=this.action?.type==='throw' && side===-1;
    const grip = this.gather * (1 - (this.dive?.brace || 0)) *
      (carrying ? 1-ease(this.after/.18) : this.action ? 1-ease(this.u*3) : 1);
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
