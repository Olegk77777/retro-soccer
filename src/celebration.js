// Празднование гола.
//
// Зачем: без него эпизод обрывался ровно на мяче в сетке — гол «случался», но
// не переживался. Теперь автор бежит к бровке, партнёры догоняют и обступают
// его, пропустившие бредут к центру, а камера идёт низко и близко. Всё это
// пишется в буфер повтора, поэтому потом показывается ещё раз крупным планом.
//
// Игроков ведём вручную через Player.aiUpdate (направление + опции) — обычные
// мозги AI на паузе строят команду к центру, а тут нужен совсем другой рисунок.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { separateBodies } from './ground.js';
import { afterGoal, shoutPause } from './expression.js';

export class Celebration {
  constructor() {
    this.active = false;
    this.t = 0;
    this.cam = null;
    this.scorer = null;
    this._target = new THREE.Vector3();
    this._camWant = new THREE.Vector3();
  }

  // scorer — автор гола (может быть null: тогда празднует вся команда «в поле»),
  // team/other — команды забившая и пропустившая
  start(scorer, team, other) {
    const C = CONFIG.celebration;
    this.active = true;
    this.t = 0;
    this.scorer = scorer;
    this.team = team;
    this.other = other;
    this.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this._camInit = false;

    // Куда бежит автор: к ближней (телевизионной) бровке на своей половине
    // атаки — так празднование гарантированно попадает в кадр
    const gx = team ? team.attackGoalX : 0;
    this._runTarget = {
      x: gx * 0.62,
      z: C.runTo * (scorer && scorer.group.position.z < -8 ? -1 : 1),
    };

    // Кто бежит обнимать: ближайшие к автору партнёры (вратарь остаётся у себя)
    this.joiners = [];
    if (scorer && team) {
      const mates = team.players.filter((p) => p !== scorer && !p.isKeeper);
      mates.sort((a, b) => dist2(a, scorer) - dist2(b, scorer));
      this.joiners = mates.slice(0, C.joinCount);
      // Сохраняем порядок параллельных дорожек, чтобы партнёры не менялись местами в кадре.
      this.joiners.sort((a, b) => a.group.position.x - b.group.position.x);
    }
    // Камера нужна уже на кадре свистка. При первом update на экране
    // был бы один кадр из начала координат. Угол выбираем один раз.
    const preferred = -Math.sign(gx || 1) * 0.51;
    this._angle = preferred;
    if (scorer) {
      const origin = scorer.group.position;
      let best = Infinity;
      for (const offset of C.viewAngles) {
        const angle = preferred + offset;
        const dx = Math.sin(angle), dz = Math.sign(this._runTarget.z) * Math.cos(angle);
        let cost = Math.abs(offset);
        for (const squad of [team, other]) {
          for (const p of squad.players) {
            if (p === scorer) continue;
            const pos = p.group.position;
            const x = pos.x - origin.x, z = pos.z - origin.z;
            const depth = x * dx + z * dz;
            if (depth <= 0 || depth > C.camDist + 0.2) continue;
            // Перед объективом и в центре плана нужен открытый коридор.
            const gap = Math.abs(x * dz - z * dx);
            cost += Math.max(0, 0.82 - gap) * (3 + depth / C.camDist);
          }
        }
        if (cost < best) {
          best = cost;
          this._angle = angle;
        }
      }
    }
    this._updateCam(0);
  }

  update(dt, players) {
    if (!this.active) return false;
    const C = CONFIG.celebration;
    this.t += dt;
    for(const p of players) p.goalReaction=afterGoal(this,p,C.time);

    const scorer = this.scorer;
    if (scorer) {
      // Автор бежит к бровке и подпрыгивает на бегу
      const p = scorer.group.position;
      const dx = this._runTarget.x - p.x;
      const dz = this._runTarget.z - p.z;
      const d = Math.hypot(dx, dz);
      const move = d > 1.5 ? { x: dx / d, z: dz / d } : { x: 0, z: 0 };
      // Один толчок и полёт по параболе. Сгибание ног следует той же фазе.
      const travel = Math.sqrt((8 * C.jumpHeight) / Math.abs(CONFIG.ball.gravity));
      const f = THREE.MathUtils.clamp((this.t - C.jumpAt) / travel, 0, 1);
      const jump = 4 * f * (1 - f);
      if (scorer.steps) scorer.steps.goalLift = jump;
      const lift = THREE.MathUtils.smoothstep(this.t, 0, C.cheerIn);
      const relax = THREE.MathUtils.smoothstep(this.t, C.highTime, C.highTime + C.cheerOut);
      scorer.setCheer(lift * (1 - relax) * (0.76 + 0.24 * jump) * shoutPause(this.t));
      scorer.aiUpdate(dt, move, { sprint: d > 6 });
      p.y = jump * C.jumpHeight;
      raiseArms(scorer, this.t);
    }

    // Ближайшие догоняют по дуге со спины. Перед автором остаётся место для камеры.
    this.joiners.forEach((mate, i) => {
      if (!scorer) return;
      const lane = i - (this.joiners.length - 1) * 0.5;
      const tx = scorer.group.position.x + lane * C.joinRadius * 0.78;
      const tz =
        scorer.group.position.z -
        Math.sign(this._runTarget.z) * C.joinRadius * (1.15 - 0.46 * Math.abs(lane));
      const p = mate.group.position;
      const dx = tx - p.x;
      const dz = tz - p.z;
      const d = Math.hypot(dx, dz);
      const move = d > 0.6 ? { x: dx / d, z: dz / d } : { x: 0, z: 0 };
      mate.aiUpdate(dt, move, {
        sprint: d > 8,
        face: d > 0.6 ? null : Math.atan2(scorer.group.position.x - p.x, scorer.group.position.z - p.z),
      });
      p.y = 0;
      raiseArms(mate, this.t - 0.45 - 0.32 * i, lane > 0 ? -1 : 1);
    });

    // Все остальные — трусцой к центру: пропустившие понуро, забившие спокойно
    const busy = new Set(this.joiners);
    for (const p of players) {
      if (p === scorer || busy.has(p)) continue;
      const pos = p.group.position;
      const homeX = p.isKeeper ? p.team.ownGoalX + p.team.side * 2 : p.team ? -p.team.side * 12 : 0;
      const dx = homeX - pos.x;
      const dz = -pos.z * 0.5;
      const d = Math.hypot(dx, dz);
      const move = d > 2 ? { x: (dx / d) * 0.55, z: (dz / d) * 0.55 } : { x: 0, z: 0 };
      p.aiUpdate(dt, move, p.isKeeper ? { face: (p.team.side * Math.PI) / 2 } : {});
      pos.y = 0;
    }

    separateBodies(players);
    this._updateCam(dt);
    return this.t < CONFIG.celebration.time;
  }

  // Живая камера празднования: низкая, близкая, ведёт автора. Тот же принцип,
  // что в повторе, — строится вокруг цели и всегда на неё смотрит.
  _updateCam(dt) {
    const C = CONFIG.celebration;
    // Автора празднования нам обязан дать матч. Если его всё-таки нет,
    // показываем ворота с мячом — но НЕ центр поля: камера, уехавшая в центр,
    // выхватывает случайных бегущих, и празднование пропадает из кадра.
    const target = this.scorer
      ? this.scorer.group.position
      : this._target.set(this.team ? this.team.attackGoalX * 0.9 : 0, 0, 0);
    // Держим выбранную сторону весь план, в том числе при пересечении оси поля.
    const side = Math.sign(this._runTarget.z);
    const A = C.approach;
    const k = THREE.MathUtils.smoothstep(this.t, A.from, A.to);
    const distance = THREE.MathUtils.lerp(C.camDist, A.dist, k);
    this._camWant.set(
      target.x + Math.sin(this._angle) * distance,
      THREE.MathUtils.lerp(C.camHeight, A.height, k),
      target.z + side * distance * Math.cos(this._angle)
    );
    const F = CONFIG.field;
    this._camWant.z = Math.max(-(F.width / 2 + 10), Math.min(F.width / 2 + 10, this._camWant.z));
    this._camWant.x = Math.max(-(F.length / 2 + 8), Math.min(F.length / 2 + 8, this._camWant.x));

    if (!this._camInit) {
      this.cam.pos.copy(this._camWant);
      this._camInit = true;
    } else {
      this.cam.pos.lerp(this._camWant, Math.min(1, C.camEase * dt));
    }
    this.cam.look.set(target.x, target.y * 0.4 + THREE.MathUtils.lerp(1.17, A.focus, k), target.z);
  }

  stop() {
    this.active = false;
    this.cam = null;
    for(const team of [this.team,this.other])
      for(const p of team?.players || []) p.goalReaction=0;
    if (this.scorer?.steps) this.scorer.steps.goalLift = 0;
    if (this.scorer) {
      this.scorer.setCheer(0);
      this.scorer.group.position.y = 0;
    }
  }
}

// Направление плеча и предплечья задаём в системе модели, как в footwork.js.
// Поворот позвоночника уже есть в позе бега, поэтому сначала исключаем его.
// Автор раскрывает обе руки, партнёры машут ему одной с разным опозданием.
const parent = new THREE.Quaternion();
const upper = new THREE.Quaternion();
const lower = new THREE.Quaternion();
const axis = new THREE.Vector3();
const upDir = new THREE.Vector3();
const foreDir = new THREE.Vector3();

function raiseArms(p, t, single = 0) {
  if (!p.steps || t <= 0) return;
  const C = CONFIG.celebration;
  const hold = C.highTime + (single ? 0.25 * ((p.look?.number || 0) % 3) : 0);
  const high = 1 - THREE.MathUtils.smoothstep(t, hold, hold + 0.85);
  // Догоняющие постепенно возвращаются к бегу, пока автор делает жест трибуне.
  const k = THREE.MathUtils.smoothstep(t, 0, C.raiseTime) * (single ? high : 1);
  // После прыжка руки расходятся, затем игрок одной рукой приветствует
  // трибуну. Плечо ведёт жест, кисть меняет направление с запаздыванием.
  const end = single ? 0 : THREE.MathUtils.smoothstep(t, C.saluteAt, C.saluteAt + C.saluteEase);
  const lead = p.look?.number % 2 ? 1 : -1;
  for (const leg of p.steps.limbs) {
    const { arm, fore, side } = leg;
    if (single && side !== single) continue;
    const wave = Math.sin(t * C.armWave + side * 1.31) * C.armWaveAmp;
    const up = end && side === lead ? end : 0;
    const weight = k * (side === lead ? 1 : 1 - end);
    const salute = (t - C.saluteAt) * C.armWave;
    parent.identity();
    for (let o = arm.parent; o && o !== p.model; o = o.parent) parent.premultiply(o.quaternion);
    axis.set(side, 0, 0);
    upDir.set(side * (0.86 - 0.4 * high), 0.17 + 0.69 * high, 0.15 + wave).normalize();
    if (up) {
      upDir.x += (side * (0.49 + Math.sin(salute) * 0.09) - upDir.x) * up;
      upDir.y += (0.77 - upDir.y) * up;
      upDir.z += (0.34 - upDir.z) * up;
      upDir.normalize();
    }
    upper.setFromUnitVectors(axis, upDir).multiply(leg.restArm);
    arm.quaternion.slerp(parent.invert().multiply(upper), weight);
    foreDir.set(side * (0.82 - 0.66 * high), 0.15 + 0.84 * high, 0.27 + wave).normalize();
    if (up) {
      foreDir.x += (side * (0.4 * Math.sin(salute - 0.58) - 0.22) - foreDir.x) * up;
      foreDir.y += (0.95 - foreDir.y) * up;
      foreDir.z += (0.26 - foreDir.z) * up;
      foreDir.normalize();
    }
    lower.setFromUnitVectors(upDir, foreDir).multiply(upper).multiply(leg.restFore);
    fore.quaternion.slerp(upper.invert().multiply(lower), weight);
    leg.hand.quaternion.slerp(leg.restHand, weight);
  }
}

function dist2(a, b) {
  const dx = a.group.position.x - b.group.position.x;
  const dz = a.group.position.z - b.group.position.z;
  return dx * dx + dz * dz;
}
