// Щёчка у мяча. Поза строится в метрах в системе игрока (+Z вперёд).
// Передача и встреча мяча используют одну и ту же колодку бутсы.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { CONFIG } from './config.js';
import { nextRoll } from './puddles.js';
import { reachFor } from './ground.js';

const { clamp, lerp } = MathUtils;
const smooth = x => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const E = new Euler(), Q = new Quaternion(), V = new Vector3();

// Цель для голеностопа. При обычном пасе мяч касается внутреннего края
// под подъёмом. При выпаде в сторону достать мяч можно лишь передом бутсы.
export function insideFoot(out, leg, scale, x, z, y, aim, pitch, open, receiving = false) {
  const side = leg.side, dist = Math.hypot(x, z);
  const reach = smooth((dist - .47) / .32);
  const wide = smooth((Math.abs(x) - .22) / .34);
  const toward = Math.atan2(x, z);
  const stretch = Math.max(wide, reach, smooth((.02 - z) / .27));
  const turn = lerp(clamp(side * open + aim, -1.32, 1.32),
    clamp(toward, -.94, .94), stretch);
  Q.setFromEuler(E.set(pitch, turn, 0, 'YXZ')).multiply(leg.flat);
  V.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(Q);
  const normal = Math.atan2(V.x, V.z) - side * Math.PI / 2;
  const radius = CONFIG.ball.radius + lerp(.034, .011, stretch);
  // Поперёк корпуса точка удара сдвигается на ближнюю четверть сферы.
  const edge = lerp(.80, 1, stretch);
  out.set(
    x - radius * lerp(Math.sin(normal), Math.sin(toward), stretch) / scale.x - V.x * edge,
    Math.max(.12, y / scale.y + .015),
    z - radius * lerp(Math.cos(normal), Math.cos(toward), stretch) / scale.z - V.z * edge
  );
  // Если мяч догнал игрока, принимаем его задней частью бутсы. Колено
  // продолжает смотреть вперёд даже при переходе мяча через ось тела.
  if (z < 0) {
    // При передаче вбок на пределе длины шага достаём мяч носком.
    const back = smooth(-z / .48) * (receiving ? 1 : 1 - wide);
    const heel = lerp((CONFIG.ball.radius + .063) / scale.z, .11, reach);
    out.x = lerp(out.x, .82 * x, back);
    out.z = lerp(out.z, z + heel, back);
    // Далёкий мяч за спиной принимаем боком, носок разворачивается
    // наружу, пока пятка гасит скорость передачи.
    return lerp(turn, side * lerp(.29, receiving ? 1.03 : .68, reach), back);
  }
  return turn;
}

const rotate = (bone, x, y, z) => bone.multiply(Q.setFromEuler(E.set(x, y, z, 'YXZ')));

// Отдельно от коротких толчков при ведении. Принимающий успевает выбрать
// ногу, пока мяч катится. После контакта эта нога немного уступает мячу.
export class FirstTouch {
  constructor() {
    this.boot = new Vector3();
    this.plant = new Vector3();
    this.ball = new Vector3();
    this.reset();
  }

  reset() {
    this.ready = this.taken = this.fixed = this.dropping = false;
    this.age = this.w = this.exit = this.side = this.rise = 0;
  }

  // После груди или бедра стопа начинает выходить до отскока. Прогноз
  // служит только позе. Когда подставлять ногу, решает playTouch.
  readDrop(p,steps,ball) {
    const b=ball.mesh.position, v=ball.vel, pos=p.group.position;
    const g=-CONFIG.ball.gravity, h=CONFIG.ball.radius*2.2;
    const t=Math.max(0,p.kickCooldown,b.y<=h ? 0 :
      (v.y+Math.sqrt(v.y*v.y+2*g*(b.y-h)))/g);
    const lead=CONFIG.player.stride.inside.plant;
    if(t>=lead)return;
    const dx=b.x-pos.x+(v.x-p.vel.x)*t, dz=b.z-pos.z+(v.z-p.vel.z)*t;
    if(Math.hypot(dx,dz)>CONFIG.player.ground.drop.reach)return;
    const c=Math.cos(p.rot),s=Math.sin(p.rot);
    this.x=(dx*c-dz*s)/p.model.scale.x;
    this.z=(dx*s+dz*c)/p.model.scale.z;
    this.y=Math.min(b.y,h+v.y*(steps.dt || 1/60)*.5);
    if(!this.dropping) {
      this.reset();
      this.ready=this.dropping=true;
      this.side=Math.abs(this.x)>.09 ? Math.sign(this.x) : p.airPose.side;
    }
    this.time=t;
    this.speed=Math.hypot(v.x-p.vel.x,v.z-p.vel.z,v.y);
    steps.meetSide=this.side;
    steps.meet=smooth(1-t/lead);
  }

  read(p, steps, t, x, z, s, c) {
    const m = p.team.match, ball = m.ball;
    const wish = m.controlled === p ? m.input.move : p.ai?.dribDir;
    const aim = wish && Math.hypot(wish.x, wish.z) > .25 ?
      clamp(Math.atan2(wish.x * c - wish.z * s, wish.x * s + wish.z * c), -1.4, 1.4) : 0;
    if (!this.ready) {
      this.reset();
      this.ready = true;
      this.side = Math.abs(x) < .14 && Math.abs(aim) > .32 ? -Math.sign(aim) : steps.meetSide;
      this.exit = aim;
    } else {
      // Игрок довернулся, и мяч придёт с другой стороны. Пока стопа
      // не вышла навстречу, рабочую ногу ещё можно сменить.
      const [far, late] = CONFIG.player.stride.inside.change;
      if (!this.taken && this.side * x < -far && this.w < late) this.side = -this.side;
    }
    this.exit += (aim - this.exit) * .26;
    this.speed = Math.hypot(ball.vel.x - p.vel.x, ball.vel.z - p.vel.z);
    steps.meetSide = this.side;
    // Матч проверяет расстояние перед шагом игрока. В позе он уже сделал
    // шаг, а мяч ещё нет. На быстрой передаче разница достигает полуметра.
    // Предсказываем первый целый такт встречи с учётом качения по газону.
    const dt = steps.dt || 1 / 60;
    const returnPass = m.controlled === p && (p.pendingStrike?.type === 'pass' ||
      p.pendingStrike?.type === 'through' ||
      m.input.pass.consumePeek() !== null || m.input.through.consumePeek() !== null);
    if (!p.isToucher && !returnPass) {
      const b = ball.mesh.position, pos = p.group.position;
      const loss = CONFIG.ball.rollFriction;
      let roll = 1, d = 0;
      for (let n = 1; n * dt < t + .07; n++) {
        roll *= nextRoll(ball,d,roll,dt,loss);
        d += roll * dt;
        const rx = b.x - pos.x + ball.vel.x * d - p.vel.x * n * dt;
        const rz = b.z - pos.z + ball.vel.z * d - p.vel.z * n * dt;
        const gap = reachFor(p, ball, roll);
        if (Math.hypot(rx + p.vel.x * dt, rz + p.vel.z * dt) <= gap + .012) {
          x = (rx * c - rz * s) / p.model.scale.x;
          z = (rx * s + rz * c) / p.model.scale.z;
          break;
        }
      }
    } else if (returnPass && !p.isToucher) {
      const b = ball.mesh.position, pos = p.group.position;
      const rx = b.x - pos.x, rz = b.z - pos.z;
      const target = clamp((CONFIG.player.kickRadius - this.speed * dt * .55) / Math.max(.01, Math.hypot(rx, rz)), 0, 1);
      x = (rx * c - rz * s) * target / p.model.scale.x;
      z = (rx * s + rz * c) * target / p.model.scale.z;
    }
    // Когда мяч пересечёт центр фигуры, не меняем рабочую ногу на ходу.
    const follow = p.isToucher || this.w < .12 ? 1 : .38;
    this.x = this.w ? lerp(this.x, x, follow) : x;
    this.z = this.w ? lerp(this.z, z, follow) : z;
    this.y = ball.mesh.position.y;
    this.time = t;
  }

  take(steps, height, trapSpeed) {
    if (!this.ready) {
      if (trapSpeed === null) return;
      // После отскока мяч мог быть выше колена до самого приёма.
      this.ready = true;
      this.side = steps.side;
      this.speed = trapSpeed;
    }
    this.taken = true;
    this.age = 0;
    this.x = steps.tx;
    this.z = steps.tz;
    this.y = height;
    this.contact = this.w;
    this.time = 0;
  }

  pose(p, steps, strength, root, body) {
    const C = CONFIG.player.stride.inside;
    const side = this.side, age = this.age;
    // Сильная стопа чуть раньше уступает передаче и мягче провожает мяч.
    const touch = p.ability?.receive?.foot ?? 0;
    const give = smooth(age / (C.give * (1 - .17 * touch)));
    const moving = smooth((steps.speed - 1) / 5);
    const [slow, fast] = C.walk, run = smooth((steps.speed - slow) / (fast - slow));
    // На бегу стопа летит сама. Ведём её к мячу ровно, без разгона в конце:
    // плавный вход, как у стоящего, удваивал бы скорость маха.
    const approach = lerp(steps.meet, .5 - Math.sin(Math.asin(1 - 2 * steps.meet) / 3), run);
    // Мяч, оказавшийся рядом сразу после финта, застаёт стопу за спиной.
    this.rise = Math.min(approach, this.rise + C.rise * (steps.dt || 1 / 60));
    const w = this.w = strength * (this.taken ? (this.contact + (1 - this.contact) * smooth(age / .052)) *
      (1 - smooth((age - .025) / (C.release - .025))) : this.rise);
    if (!w) return;
    const yaw = p.group.rotation.y, s = Math.sin(yaw), c = Math.cos(yaw);
    const scale = p.model.scale, pos = p.group.position;
    let x = this.x, z = this.z;
    const speed = smooth((this.speed - 4) / 16);
    const b = p.team.match.ball.mesh.position;
    const dx = b.x - pos.x, dz = b.z - pos.z;
    this.ball.set((dx * c - dz * s) / scale.x, b.y / scale.y, (dx * s + dz * c) / scale.z);
    this.radius = CONFIG.ball.radius / scale.x + .041;
    if (this.taken) {
      const shift = (.53 + .31 * give) * (1 - smooth((age - .09) / .13));
      x += clamp(this.ball.x - x, -.22, .22) * shift;
      z += clamp(this.ball.z - z, -.35, .3) * shift;
    }
    const d = Math.max(.1, Math.hypot(x, z));
    const reach = smooth((d - .4) / .49);
    const across = clamp(x / d, -1, 1);
    const back = smooth(-this.z / .48);
    const pace = (1 - give) * speed;
    const hip = .14 * side + .26 * across + .14 * this.exit * give;
    root.x += w * (.145 * reach * across - side * .033 * (1 - reach));
    root.z += w * ((.162 * reach + .023) * z / d - .033 * give);
    root.y -= w * (.045 + .072 * reach + .022 * speed * Math.sin(Math.PI * give));
    rotate(body, .02 * w, hip * w, -.039 * side * w);
    rotate(steps.spine.quaternion, (.056 - .104 * give) * w, -.076 * side * w, .061 * side * w);
    rotate(steps.chest.quaternion, .034 * w, w * (.19 * this.exit - .087 * side * give), -.048 * w * across);
    rotate(steps.neck.quaternion, .08 * w, -w * (.11 * side + .14 * this.exit), -.032 * side * w);
    this.pitch = -.089 - .042 * pace;
    const leg = steps.limbs[side === 1 ? 0 : 1];
    const height = this.taken ? lerp(this.y, Math.min(this.y, b.y), give) : this.y;
    this.turn = insideFoot(this.boot, leg, scale, x, z, height,
      .31 * across, this.pitch, .95 + .11 * speed, true);
    this.boot.z -= (.045 + .027 * touch * speed) * give * (1 - back);
    this.boot.x += .077 * give * side * (1 - back);
    this.turn += give * (.19 * this.exit - .21 * side);

    // Короткая опора в координатах поля. На ходу пятка отпускается
    // перед следующим шагом, пока нога ещё не вытянулась до предела.
    const turn = smooth((Math.abs(this.exit) - .25) / .96);
    const px = -side * (.184 + .026 * moving + .026 * turn);
    const pz = .024 + .096 * moving - .172 * back - .183 * turn;
    if (!this.fixed && this.time < .048) {
      this.fixed = true;
      this.px = pos.x + p.vel.x * this.time + px * scale.x * c + pz * scale.z * s;
      this.pz = pos.z + p.vel.z * this.time - px * scale.x * s + pz * scale.z * c;
      this.angle = yaw - .16 * side;
    }
    this.plant.set(px, .085, pz + Math.min(.21, steps.speed * this.time / scale.z));
    this.supportTurn = -.16 * side;
    if (this.fixed) {
      const dx = this.px - pos.x, dz = this.pz - pos.z;
      this.plant.x = (dx * c - dz * s) / scale.x;
      this.plant.z = (dx * s + dz * c) / scale.z;
      this.supportTurn = clamp(Math.sin(this.angle - yaw), -.63, .63);
    }
    // На бегу опорную ногу ставит сам шаг, иначе она ехала бы под телом.
    this.support = w * (1 - moving * smooth(age / .079)) * (1 - run);
  }

  // Мяч может выйти поперёк опоры. Сравниваем его с ближайшей точкой
  // отрезка от пятки до носка и освобождаем место до решения колена.
  clear(p, steps, leg, ankle, pitch, turn) {
    if (!this.taken) return;
    const b = this.ball;
    const dx = ankle.x - b.x, dz = ankle.z - b.z;
    const angle = turn + leg.side * .19;
    const s = Math.sin(angle), c = Math.cos(angle);
    const along = clamp(-dx * s - dz * c, -.029, .197);
    const x = dx + s * along, z = dz + c * along;
    const y = ankle.y - .04 - Math.sin(pitch) * along - b.y;
    const gap = this.radius ** 2 - y * y;
    const d = Math.hypot(x, z);
    if (d * d < gap) {
      const push = (Math.sqrt(gap) - d) * (1 - smooth((this.age - .16) / .058));
      const k = push / Math.max(.035, d);
      ankle.x += x * k;
      ankle.z += z * k;
    }
    // При втором толчке цель может перейти с одной ноги на другую. Пока
    // первая освобождается, ограничиваем только скорость её возврата.
    const prev = steps.motion.feet[leg.side === 1 ? 0 : 1];
    if (!prev.valid) return;
    const yaw = p.group.rotation.y, c0 = Math.cos(yaw), s0 = Math.sin(yaw);
    V.subVectors(prev.pos, p.group.position);
    const px = V.x * c0 - V.z * s0, pz = V.x * s0 + V.z * c0;
    V.set(px, V.y, pz).divide(p.model.scale);
    const reach = (6.8 + .68 * steps.speed) * steps.dt;
    const travel = V.distanceTo(ankle);
    if (travel > reach) ankle.lerp(V, (1 - reach / travel) * (1 - smooth((this.age - .18) / .04)));
  }
}
