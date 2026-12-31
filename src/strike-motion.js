// Замах и проводка полевого игрока поверх шага. Все координаты, кроме
// зафиксированной на газоне опоры, относятся к текущей системе скелета.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import { CONFIG } from './config.js';
import { runUpDistance } from './free-kick.js';
import { insideFoot } from './inside-foot.js';

const { clamp, lerp } = MathUtils;
const smooth = x => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x));
const E = new Euler(), Q = new Quaternion(), V = new Vector3();
const rotate = (bone, x, y, z) => bone.multiply(Q.setFromEuler(E.set(x, y, z, 'YXZ')));
const foot = () => ({ pos: new Vector3(), pitch: 0, turn: 0, valid: false });

export function groundShot(p, kind) {
  return kind === 'instep' || kind === 'shot' || kind === 'side' || kind === 'chip' ||
    (kind === 'setpiece' && p.team.match.restart?.direct) ||
    (kind === 'toe' && p.team.match.shotBy === p);
}

export class StrikeMotion {
  constructor() {
    this.origin = new Vector3();
    this.pelvis = new Quaternion();
    this.spine = new Quaternion();
    this.chest = new Quaternion();
    this.neck = new Quaternion();
    this.impact = new Vector3();
    this.plant = new Vector3();
    this.boot = new Vector3();
    this.last = { boot: new Vector3(), plant: new Vector3(), pitch: 0, turn: 0, coil: 0, arm: 0 };
    this.feet = [foot(), foot()];
    this.previous = [foot(), foot()];
    this.reset();
  }

  reset() {
    this.weight = this.time = this.side = this.sway = this.run = this.busy = this.mix = 0;
    this.ready = false;
    this.direct = this.passing = this.timed = false;
    for (const f of [...this.feet, ...this.previous]) f.valid = false;
  }

  // Клип, подкат или падение ставили ноги без нас. Прежний след остался там,
  // откуда игрок уже убежал, тянуть к нему стопу нельзя.
  lose() {
    this.feet[0].valid = this.feet[1].valid = this.previous[0].valid = this.previous[1].valid = false;
  }

  // Компьютер у ворот почти всегда бьёт на ближайшем решении и знает, когда
  // оно придёт. Бутса успевает уйти назад, мяч из-за замаха не ждёт.
  due(p, facing) {
    const A = CONFIG.ai, C = CONFIG.player.stride.strike;
    const pos = p.group.position, wait = p.ai?.decideCd;
    if (!(wait > 0) || wait > C.runUp || facing < .5 || Math.abs(pos.z) > A.shootMaxZ) return 0;
    const range = A.shootRange * p.mods.shoot;
    return range - Math.hypot(p.team.attackGoalX - pos.x, pos.z) > C.sure * (range - A.shootBest) ? wait : 0;
  }

  // При удержании время отпускания неизвестно. Пятка сначала поднимается,
  // потом колено выходит вперёд, оставляя короткое разгибание на любой такт.
  // У штрафного, пенальти и у компьютера момент касания известен заранее.
  prepare(p, dt, speed, steps) {
    const m = p.team.match, r = m.restart;
    const C = CONFIG.player.stride.strike;
    const direct = r?.direct && r.phase === 'approach' && r.taker === p && !r.kick?.pass;
    const s = Math.sin(p.group.rotation.y), c = Math.cos(p.group.rotation.y);
    const owns = m.state === 'play' && !p.feint && !p.oneShot && !p.aerialStrike &&
      p.kickCooldown <= 0 && (p.isToucher || (p.strikeContactLock && !m.toucher));
    const human = m.controlled === p;
    const left = direct ? CONFIG.restart.free.runTime - r.t : human || !owns ? 0 : this.due(p, p.team.side * s);
    const shot = direct ? left < C.runUp : !human ? left > 0 : owns &&
      (m.input.shot.held || (this.weight > 0 && m.input.shot.consumePeek() !== null));
    const timed = direct || !human;
    // Перед решением ИИ лишь подбирает ногу под мяч. Не запрашиваем
    // адресата повторно, не меняем решение о ведении или об ударе.
    const pass = !shot && owns && (human
      ? m.input.pass.held || m.input.through.held || (this.passing &&
        (m.input.pass.consumePeek() !== null || m.input.through.consumePeek() !== null))
      : p.ai?.decideCd > 0 && p.ai.decideCd < CONFIG.player.stride.ready);
    if (!shot && !pass) {
      if (!this.weight) return;
      this.weight = Math.max(0, this.weight - dt / C.plant);
      if (!this.weight) {
        this.time = this.side = 0;
        this.direct = this.passing = false;
      }
      return;
    }
    const ball = m.ball.mesh.position, pos = p.group.position, scale = p.model.scale;
    const dx = ball.x - pos.x, dz = ball.z - pos.z;
    // Координаты игрока на разбеге матч применяет после aiUpdate.
    let x = direct ? 0 : (dx * c - dz * s) / scale.x;
    let z = direct ? runUpDistance(r.t) / scale.z : (dx * s + dz * c) / scale.z;
    const run = direct ? 0 : smooth((speed - 1) / 5);
    const was = this.weight;
    if (this.passing !== pass) {
      this.passing = pass;
      this.time = 0;
      // Пока нога занесена, её не меняем: переходит только цель стопы.
      if (was > .04) this.mix = 1;
      else this.side = 0;
    }
    this.timed = timed && !direct;
    if (this.timed) {
      // Мяч на ведении то ближе, то дальше. Замах целится в середину хода,
      // иначе каждое касание дёргало бы бедро и плечи.
      const k = this.time ? Math.min(1, dt / C.enter) : 1;
      this.ballX = x = lerp(this.ballX || 0, x, k);
      this.ballZ = z = lerp(this.ballZ || 0, z, k);
    }
    if (pass) {
      this.preparePass(p, steps, dt, x, z, run, s, c, human);
      this.ease(was, dt);
      return;
    }
    if (!this.side) {
      // На развороте к воротам учитываем, с какой стороны мяч окажется
      // после поворота. На рывке короткий удар можно сделать маховой ногой.
      const goalX = p.team.side * CONFIG.field.length / 2 - pos.x;
      const lateral = run > .35 || direct || p.team.side * s > .84 ? x :
        (-dx * pos.z - dz * goalX) / Math.max(1, Math.hypot(goalX, pos.z));
      if (Math.abs(lateral) > (timed ? .14 : .055)) this.side = Math.sign(lateral);
      else if (run > .4) {
        const l = steps.limbs[0].toe.getWorldPosition(V).distanceTo(ball);
        const r = steps.limbs[1].toe.getWorldPosition(V).distanceTo(ball);
        // Когда время есть, бьёт нога, которая сейчас сзади.
        this.side = l < r !== timed ? 1 : -1;
      } else this.side = p.kickFoot(m.ball) === 'L' ? 1 : -1;
    }
    this.time += dt;
    const side = this.side;
    const u = timed ? (C.runUp - left) / (C.runUp - .06) : this.time / (C.plant - .039 * run);
    this.weight = smooth(u);
    // Сначала нога широко уходит назад, потом немного возвращается и ждёт
    // отпускания взведённой. От этой точки до мяча один такт на скорости
    // бутсы в сильном ударе, около 19 м/с. Дальше она не долетит.
    // Корпус при долгом удержании дышит. На разбеге точный момент уже известен.
    const load = smooth((this.time - .05) / .108);
    const drive = smooth((this.time - .134) / .153);
    const whip = timed ? smooth(1 - left / C.whip) : smooth((this.time - .15) / .155);
    const chip = !timed && m.input.shot.mod;
    // На рывке нога занята шагом. Если такт удара известен, её можно занести.
    const busy = direct || human ? run : C.busy * run;
    this.sway = timed ? 0 : smooth((this.time - .3) / .35) * Math.sin((this.time - .3) * C.sway);
    const pull = direct ? 1 - whip : timed ? 1.38 - (1.38 - C.set) * whip : (.46 + C.cock * load - (C.cock + .46 - C.set) * whip + .02 * this.sway)*(chip ? .64 : 1);
    this.coil = (direct ? pull : timed ? 1 - .4 * whip : (.54 + .42 * load - .33 * drive + .07 * this.sway)*(chip ? .64 : 1)) * (1 - .47 * run);
    this.arm = timed ? 1 : .49 + .43 * smooth(this.time / .455);
    this.lunge = direct ? smooth((C.runUp - left) / .16) : 0;
    const stanceX = side * clamp(x * side - C.width, -.221, -.105);
    // При повороте спиной к воротам мяч проходит сбоку под игроком.
    // Оставляем опору перед ним, пока бедро разворачивается к воротам.
    const pivot = smooth((Math.abs(x) - .165) / .12) * smooth((.22 - z) / .23);
    const stanceZ = clamp(z - C.depth + .145 * run + .158 * pivot, -.48, direct ? .505 : .33);
    this.plant.set(stanceX, .085 + (direct ? .105 * smooth((left - .055) / .13) : .041 * Math.sin(Math.PI * this.weight)), stanceZ);
    const forward = clamp(z - .248, -.59, .64);
    const back = (timed ? C.far : .253) - .157 * busy;
    const height = direct ? .415 : (timed ? C.high : .192) - .102 * busy;
    this.trail = direct ? 0 : clamp(.255 - z, 0, .54) * (.46 + .42 * run) -
      clamp(z - .42, 0, .48) * .52 * run;
    this.direct = direct;
    if (direct) {
      this.spotX = r.x - r.axis.x * z * scale.z;
      this.spotZ = r.z - r.axis.z * z * scale.z;
    }
    this.run = run;
    this.busy = busy;
    this.ballX = x;
    this.around = direct ? 0 : smooth((.42 - z) / .31) * smooth((.28 - Math.abs(x)) / .13);
    this.lead = clamp(z - .273, -.645, .48);
    this.boot.set(
      lerp(clamp(x - side * .028, -.4, .4), side * .135, .42 * pull * (1 - .74 * busy)),
      .137 + height * pull,
      direct ? lerp(-.455, .229, whip) : clamp(forward - back * pull + .037 * (drive-whip) * (1-run), -.644, .185 + .335 * run)
    );
    this.pitch = .15 + (direct ? 1.01 : .49 - .28 * busy) * pull;
    this.turn = side * (.12 + .21 * (1 - pull)) + .35 * clamp(x, -.36, .36);
    if (!direct) this.ease(was, dt);
  }

  // Компьютер меняет решение на ходу: удар сменяется пасом, замах отменяется.
  // Нога и руки переходят за свой срок, а не за один такт.
  ease(was, dt) {
    const C = CONFIG.player.stride.strike, L = this.last;
    if (this.timed || this.mix) this.weight = clamp(this.weight, was - dt / C.plant, was + dt / C.enter);
    if (this.mix) {
      this.mix = Math.max(0, this.mix - dt / C.plant);
      this.boot.lerp(L.boot, this.mix);
      this.plant.lerp(L.plant, this.mix);
      for (const k of ['pitch', 'turn', 'coil', 'arm']) this[k] = lerp(this[k], L[k], this.mix);
    }
    L.boot.copy(this.boot);
    L.plant.copy(this.plant);
    for (const k of ['pitch', 'turn', 'coil', 'arm']) L[k] = this[k];
  }

  // На S и W подъём короткий. Сколько бы ни держали кнопку, носок остаётся
  // у мяча. На скорости подводим его из текущего шага, не останавливая бег.
  preparePass(p, steps, dt, x, z, run, s, c, human) {
    const C = CONFIG.player.stride.inside, m = p.team.match;
    if (!this.side) {
      if (human && Math.abs(x) > .048) this.side = Math.sign(x);
      else if (human && steps.first.w > .5) this.side = steps.first.side;
      else this.side = p.kickFoot(m.ball) === 'L' ? 1 : -1;
    }
    const side = this.side;
    this.time += dt;
    // У компьютера есть время на полный шаг. У человека быстрый перевод
    // пальца с рывка на пас может занять всего несколько кадров.
    const stepTime = human ? C.plant - .023 * run : C.plant;
    this.weight = smooth(this.time / stepTime);
    const wish = m.input.move;
    const aim = human && wish.x * wish.x + wish.z * wish.z > .06 ?
      clamp(Math.atan2(wish.x * c - wish.z * s, wish.x * s + wish.z * c), -.58, .58) : 0;
    const pull = (1 - .49 * run) * (human ? .58 + .42 * smooth(this.time / .19) : .44);
    this.run = this.busy = run;
    this.coil = .54 * pull;
    this.arm = .39 * pull;
    this.lunge = this.around = this.trail = 0;
    this.direct = false;
    this.plant.set(-side * clamp(.20 - side * x * .4, .115, .223),
      .085 + .034 * Math.sin(this.weight * Math.PI), clamp(z - .27, -.21, .226));
    this.pitch = -.043;
    this.turn = insideFoot(this.boot, steps.limbs[side === 1 ? 0 : 1], p.model.scale,
      x, z, m.ball.mesh.position.y, aim, this.pitch, C.open - .18);
    this.lead = this.boot.z;
    this.boot.x += side * .029 * pull;
    this.boot.z -= .082 * pull;
    this.boot.y += .011 * pull;
  }

  // Последний уже показанный шаг. При отпускании кнопки Footwork.apply
  // может быть вызван дважды за такт, поэтому храним две позиции. Берём
  // результат решения ноги с учётом длины костей без второго обхода скелета.
  record(p, leg, hip, direction, length, pitch, turn, s, c) {
    const i = leg.side === 1 ? 0 : 1;
    const f = this.previous[i];
    this.previous[i] = this.feet[i];
    this.feet[i] = f;
    V.copy(hip).addScaledVector(direction, length).multiply(p.model.scale);
    const pos = p.group.position;
    f.pos.set((this.direct ? this.spotX : pos.x) + V.x * c + V.z * s, V.y,
      (this.direct ? this.spotZ : pos.z) - V.x * s + V.z * c);
    f.pitch = pitch;
    f.turn = turn + p.group.rotation.y;
    f.valid = true;
  }

  // При длинном ведении перед ударом игрок успевает сделать ещё несколько
  // шагов. В этом случае учитываем, какая бутса уже подошла к мячу.
  select(p, side, atX, done) {
    // Пока компьютер заносил ногу, игрок довернулся и мяч ушёл вбок.
    // Вторая нога в это время за спиной, занесённая ещё достаёт.
    const S = CONFIG.player.stride;
    if (Math.abs(atX) > (this.timed && this.weight > .5 ? S.keepLeg : S.choice)) return Math.sign(atX);
    if ((this.passing || this.timed) && this.weight > .1) return this.side;
    if (this.weight < .04) {
      if (p.vel.lengthSq() < 12) return 0;
    } else if (this.run < .37) return this.side;
    const [l, r] = done ? this.previous : this.feet;
    if (!l.valid || !r.valid) return side;
    const b = p.team.match.ball.mesh.position;
    const cost = (foot, other, sign) => {
      const dx = b.x - foot.pos.x - .263 * Math.sin(foot.turn);
      const dz = b.z - foot.pos.z - .263 * Math.cos(foot.turn);
      return Math.hypot(dx, dz, foot.pos.y - .17) + .55 * Math.max(0, other.pos.y - .14)
        + Math.max(0, -atX * sign) + (sign === this.side ? 0 : .068);
    };
    return cost(l, r, 1) < cost(r, l, -1) ? 1 : -1;
  }

  load(steps, root, body) {
    const C = CONFIG.player.stride.strike;
    const w = this.weight, side = this.side, arc = this.coil;
    const over = this.lunge;
    const plant = this.passing || this.direct ? 0 : (1-this.run) * w *
      (1-smooth((this.time-.143)/.205));
    const lift = w * smooth((this.arm - .55) / .36);
    // Под замах переносим вес на опору. Если мяч под корпусом,
    // заранее открываем бедро бьющей ноги, сохраняя взгляд на мяче.
    const open = this.passing ? 0 : w * (.06 + .185 * arc + .15 * this.around);
    root.x = lerp(root.x, .32 * this.plant.x - .018 * side, w) - .03 * side * lift;
    root.y = lerp(root.y, .936 - .026 * over - .02 * smooth(-this.boot.z / .54), w);
    root.z = lerp(root.z, .12 * this.plant.z + .075 * this.boot.z + .027 * over - this.trail, w);
    // Мягкое сгибание опорного колена. Вес подаётся к мячу до выноса.
    root.y -= .036 * plant;
    root.z -= .043 * plant;
    rotate(body, 0, side * (w * (.03 + .185 * arc) + open), -.038 * w * side);
    // Пока нога сзади, грудь раскрыта и плечи чуть за тазом. На бегу
    // игрок перед ударом выпрямляется, наклон разгона мячу не поможет.
    const back = this.passing ? 0 : C.arch * arc * (1 - .5 * this.run) + C.rise * this.run * smooth(this.time / .22);
    rotate(steps.spine.quaternion, w * (.118 - .04 * arc - .09 * over - back), side * (.09 * w - .36 * open), .12 * w * side);
    rotate(steps.chest.quaternion, .04 * w, w * side * (.125 * arc - .045), .081 * side * w);
    rotate(steps.spine.quaternion, -.042*lift, 0, side*.135*lift);
    rotate(steps.chest.quaternion, 0, 0, side*.084*lift);
    rotate(steps.neck.quaternion, w*(.062+.8*back), -side*(.24*w*arc+.54*open), -side*(.065*w+.15*lift));
  }

  // Сохраняем позу до слоя взгляда. Его Player добавит один раз и при ударе.
  remember(steps, root, body) {
    this.origin.copy(root);
    this.pelvis.copy(body);
    this.spine.copy(steps.spine.quaternion);
    this.chest.copy(steps.chest.quaternion);
    this.neck.copy(steps.neck.quaternion);
    this.ready = true;
  }

  begin(p, steps, kick, atX, atZ, quick) {
    const C = CONFIG.player.stride.strike;
    const { side, pace, inside } = kick;
    const leg = steps.limbs[side === 1 ? 0 : 1];
    const support = steps.limbs[side === 1 ? 1 : 0];
    const pos = p.group.position, yaw = p.group.rotation.y;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // Мяч выпущен, опора продолжает держать ту же точку поля. В случае
    // удара с ходу опускаем пятку под игроком, без приставного шага вбок.
    const prev = (kick.preStep ? this.feet : this.previous)[support.side === 1 ? 0 : 1];
    const valid = prev.valid && prev.pos.distanceToSquared(pos) < 1.9;
    if (valid) V.copy(prev.pos);
    else support.foot.getWorldPosition(V);
    V.sub(pos);
    const x = clamp((V.x * c - V.z * s) / p.model.scale.x, -.46, .46);
    const z = clamp((V.x * s + V.z * c) / p.model.scale.z, -1.12, .55);
    this.inAir = smooth((V.y / p.model.scale.y - .106) / .21);
    this.fromY = clamp(V.y / p.model.scale.y, .085, .5);
    this.landing = clamp(z - this.origin.z + .085, -.273, .27);
    this.fromPitch = valid ? prev.pitch : 0;
    this.fromTurn = valid ? clamp(Math.sin(prev.turn - yaw), -.75, .75) : -side * .11;
    kick.px = pos.x + x * p.model.scale.x * c + z * p.model.scale.z * s;
    kick.pz = pos.z - x * p.model.scale.x * s + z * p.model.scale.z * c;
    kick.life = quick ? C.jab : C.recover;
    this.jab = quick;
    this.run = smooth((p.vel.length() - 1.4) / 5.1);
    this.yaw = yaw;
    this.force = quick ? .22 : .37 + .63 * pace;
    this.high = clamp(p.team.match.ball.vel.y / 12, 0, 1);
    this.angle = clamp(Math.atan2(Math.sin(kick.aim - yaw), Math.cos(kick.aim - yaw)), -.98, .98);
    const dist = Math.hypot(atX, atZ);
    if (kick.pass) {
      const stride = CONFIG.player.stride;
      this.force = .23 + .31 * pace;
      kick.life = stride.passFollow + .044 * pace;
      this.pitchAt = -.074;
      this.turnAt = insideFoot(this.impact, leg, p.model.scale, atX, atZ, kick.y,
        this.angle, this.pitchAt, stride.inside.open);
      // Быстрый пас на пределе досягаемости иногда приходится на полёт
      // обеих ног. Ставим вторую ближе к тазу и дотягиваемся до мяча.
      const lunge = smooth((dist - .58) / .28);
      if (lunge) {
        this.impact.y += .022 * lunge;
        this.origin.x += lunge * .058 * atX / dist;
        this.origin.y -= lunge * .058;
        this.origin.z += lunge * .058 * atZ / dist;
        // Когда таз высоко, мяч сбоку за спиной может остаться дальше
        // длины ноги. Доводим вес к бутсе на недостающие сантиметры.
        V.copy(leg.upper.position).multiplyScalar(.01).applyQuaternion(this.pelvis)
          .add(this.origin).sub(this.impact);
        const span = V.length();
        const shortfall = span - (leg.a + leg.b - stride.slack);
        if (shortfall > 0) this.origin.addScaledVector(V, -lunge * Math.min(.045,shortfall) / span);
      }
      // Без подготовки опора нужна сразу. После замаха нога, которая ещё
      // летит, приземляется своим ходом: рывок на землю за такт виден.
      if (this.inAir && this.weight < .5) {
        this.fromY = Math.min(.115, this.fromY);
        this.fromPitch *= 1 - this.inAir;
        const dx = lerp(x, -side * .145, this.inAir);
        const dz = lerp(z, this.origin.z + this.landing, this.inAir);
        kick.px = pos.x + dx * p.model.scale.x * c + dz * p.model.scale.z * s;
        kick.pz = pos.z - dx * p.model.scale.x * s + dz * p.model.scale.z * c;
      }
      this.weight = this.time = this.side = 0;
      this.passing = false;
      return;
    }
    // Удар с ходу без замаха: пятка уже опускается к газону. Исходную
    // горизонтальную точку сохраняем до отрыва опорной ноги.
    if (this.run && this.inAir && this.weight < .5) this.fromY = Math.min(this.fromY, .128 + .04 * this.fromPitch);
    const reach = smooth((dist - .38) / .32);
    const toward = Math.atan2(atX, atZ);
    this.pitchAt = kick.chip ? .028 : quick ? .085 : inside ? .10 : .165;
    if(kick.chip) {
      kick.life=C.jab+.055;
      this.force=.32;
    }
    this.turnAt = clamp(lerp(this.angle + side * (inside ? .44 : .075),
      clamp(toward, -1.1, 1.1), reach * smooth((atZ + .38) / .4)), -.94, .94);
    // Сначала находим носок в точке касания сферы, затем голеностоп.
    Q.setFromEuler(E.set(this.pitchAt, this.turnAt, 0, 'YXZ')).multiply(leg.flat);
    V.copy(leg.toe.position).multiplyScalar(.01).applyQuaternion(Q);
    const rim = CONFIG.ball.radius * (kick.chip ? .68 : .82);
    this.impact.set(
      atX - lerp(Math.sin(this.angle), Math.sin(toward), reach) * rim / p.model.scale.x,
      (kick.y - (kick.chip ? .098 : quick ? .062 : .055)) / p.model.scale.y,
      atZ - lerp(Math.cos(this.angle), Math.cos(toward), reach) * rim / p.model.scale.z
    ).sub(V);
    this.weight = this.time = this.side = 0;
    this.direct = false;
  }

  // Пятка опоры перекатывается через носок. При движении освобождаем её
  // раньше, чем бедро успеет выпрямиться до упора и утащить ногу за собой.
  follow(p, steps, kick, t, power, root, body) {
    const C = CONFIG.player.stride.strike;
    const side = kick.side, F = this.force, pass = kick.pass;
    const inside = CONFIG.player.stride.inside;
    const phase = t / kick.life;
    const up = clamp(t / (pass ? inside.swing : this.jab ? .083 : C.extension - .021 * this.run), 0, 1);
    const through = 1 - (1 - up) ** 2;
    const cross = smooth((phase - .14) / .39);
    const down = smooth((phase - .32 + .045 * this.run) / (.55 - .096 * this.run));
    const p0 = p.group.position, yaw = p.group.rotation.y;
    const correction = Math.atan2(Math.sin(this.yaw - yaw), Math.cos(this.yaw - yaw)) *
      (1 - smooth(t / .135));
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const dx = kick.px - p0.x, dz = kick.pz - p0.z;
    const x = (dx * c - dz * s) / p.model.scale.x;
    const z = (dx * s + dz * c) / p.model.scale.z;
    const roll = smooth((t - .022) / .119);
    this.plantPitch = roll * (.26 * F + .46 * this.run);
    this.plantTurn = correction + this.fromTurn - side * .14 * roll;
    const support = steps.limbs[side === 1 ? 1 : 0];
    V.copy(support.toe.position).multiplyScalar(.01).applyQuaternion(support.flat);
    const back = V.z * (1 - Math.cos(this.plantPitch)) - V.y * Math.sin(this.plantPitch);
    this.plant.set(x + back * Math.sin(this.plantTurn),
      .085 + V.y * (1 - Math.cos(this.plantPitch)) + V.z * Math.sin(this.plantPitch),
      z + back * Math.cos(this.plantTurn));

    const twist = smooth(t / (pass ? inside.shoulders : this.jab ? .103 : C.shoulders));
    const transfer = smooth(t / (pass ? .13 : this.jab ? .094 : .154 + .115 * this.run));
    // Под высокий мяч плечи остаются за тазом, низовой удар накрываем грудью.
    const lean = pass ? .122 + .139 * F - .146 * this.high + .075 * this.run :
      C.over + .06 * F - C.lay * this.high + .04 * this.run;
    const shift = side * F;
    V.set(-side * .062 * (1 - cross), .927 + .029 * through - .056 * down,
      (.043 + .106 * F) * (1 - .65 * this.run));
    if (this.ready) V.lerp(this.origin, 1 - transfer);
    root.lerp(V, power);
    Q.setFromEuler(E.set(0, correction, 0));
    root.applyQuaternion(Q);
    const blend = (q, from, x, y, z, u) => {
      Q.setFromEuler(E.set(x, y, z, 'YXZ'));
      if (this.ready) Q.slerp(from, 1 - u);
      q.slerp(Q, power);
    };
    blend(body, this.pelvis, .065, -.43 * shift + (pass ? .35 * this.angle : 0),
      -.088 * shift, smooth(t / (this.jab ? .08 : .125)));
    body.premultiply(Q.setFromEuler(E.set(0, correction, 0)));
    blend(steps.spine.quaternion, this.spine, lean, .13 * shift, .076 * shift, twist);
    blend(steps.chest.quaternion, this.chest, .054 * F, -.18 * shift, -.105 * shift, twist);
    blend(steps.neck.quaternion, this.neck, -.81 * lean, .21 * shift, .091 * shift, twist);

    // Отрыв от земли начинается с пятки. На бегу опорная нога после
    // переката уходит назад и только потом возвращается в цикл шага.
    if (!pass) {
      const lift = power*twist*smooth((kick.pace-.72)/.28);
      rotate(steps.spine.quaternion, .069*lift, 0, side*.21*lift);
      rotate(steps.chest.quaternion, .053*lift, 0, side*.125*lift);
      rotate(steps.neck.quaternion, -.079*lift, 0, -side*.226*lift);
    }
    const land = smooth((t + 1 / 60) / (.043 + .056 * this.inAir));
    const early = this.inAir * land;
    this.plant.z = lerp(this.plant.z, Math.max(this.plant.z, root.z + this.landing - t * 2.4), early);
    const behind = root.z - this.plant.z;
    let off = smooth((behind - .26) / .32) * land;
    if (pass) {
      // При пасе поперёк бега расстояние растёт и вбок. Перекат должен
      // начаться до того, как колено выпрямится от натяжения за пятку.
      const span = Math.hypot(this.plant.x - root.x + side * .145, behind);
      off = smooth((t - .008) / .128) * Math.max(this.run, smooth((span - .23) / .41));
      this.plant.z = lerp(this.plant.z, root.z - .27 * this.run, off);
    } else this.plant.z += Math.max(0, behind - .415) * land;
    this.plant.y = lerp(this.fromY, this.plant.y, land) + off * (.073 + .036 * this.run);
    this.plant.x = lerp(this.plant.x, root.x - side * .145, off);
    this.plantPitch = lerp(this.fromPitch, this.plantPitch + .32 * off, land);

    // Пас щёчкой ведём низко через мяч. Голень остаётся раскрытой до конца
    // проводки. На ходу корпус догоняет бутсу раньше и уже делает новый шаг.
    if (pass) {
      const path = (.151 + .148 * kick.pace) * through * (1 - .47 * this.run);
      const back = smooth((phase - .29) / .53);
      this.boot.copy(this.impact);
      this.boot.x += path * Math.sin(this.angle) - .038 * side * cross;
      this.boot.y += (.07 + .09 * kick.pace) * smooth(up);
      this.boot.z += path * Math.cos(this.angle);
      this.boot.applyQuaternion(Q.setFromEuler(E.set(0, correction, 0)));
      this.boot.lerp(V.set(.142 * side, .085, .219 - .22 * this.run), back);
      this.pitch = lerp(this.pitchAt, -.135, through) * (1 - back);
      this.turn = lerp(this.turnAt + correction - .095 * side * through, side * .11, back);
      return;
    }

    // Подсечка. Движение короче силового, колено остаётся согнутым,
    // носок идёт под кожей снизу вверх и тянется к голени.
    if(kick.chip) {
      const tip=1-(1-clamp(t/.117,0,1))**2;
      const path=tip*(.213-.074*this.run);
      this.boot.copy(this.impact);
      this.boot.y+=tip*(.265+.057*kick.pace);
      this.boot.x+=Math.sin(this.angle)*path;
      this.boot.z+=Math.cos(this.angle)*path;
      this.boot.applyQuaternion(Q.setFromEuler(E.set(0,correction,0)));
      this.boot.lerp(V.set(.144*side,.094,.15-.17*this.run),down);
      this.pitch=lerp(this.pitchAt,-.39,tip)*(1-down);
      this.turn=(lerp(this.turnAt,this.angle+.14*side,tip)+correction)*(1-down);
      return;
    }
    // Длину выноса определяет бедро. Если просто поднимать стопу перед
    // корпусом, колено складывается к животу, как при беге на месте.
    const leg = steps.limbs[side === 1 ? 0 : 1];
    const sweep = this.angle - side * (.04 + .235 * cross) * F;
    const height = this.jab ? .226 : .36 + F * (.32 + .125 * this.high) - .113 * this.run;
    const rise = smooth(up);
    V.copy(leg.upper.position).multiplyScalar(.01).applyQuaternion(body).add(root);
    const h = lerp(this.impact.y, height, rise);
    const reach = leg.a + leg.b - (this.jab ? .073 : .001 + .052 * this.run);
    const radius = Math.sqrt(Math.max(.01, reach * reach - (V.y - h) ** 2));
    const extension = 1 - (1 - up) ** (this.jab ? 2 : 2.64);
    this.boot.copy(this.impact).applyQuaternion(Q.setFromEuler(E.set(0, correction, 0)));
    this.boot.x = lerp(this.boot.x, V.x + Math.sin(sweep + correction) * radius, extension);
    this.boot.y = h;
    this.boot.z = lerp(this.boot.z, V.z + Math.cos(sweep + correction) * radius, extension);
    this.boot.lerp(V.set(.145 * side, .085, .24 - .17 * this.run), down);
    this.pitch = lerp(this.pitchAt, -.12 * F, through) * (1 - down);
    this.turn = (lerp(this.turnAt, sweep + .14 * side, through) + correction) * (1 - down);
  }
}
