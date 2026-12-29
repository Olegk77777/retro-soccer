// Непрерывные столкновения с рамой, вход в створ и контакт с полотном.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { buildGoalFrame } from './goal-frame.js';
import { GoalNet } from './goal-net.js';
import { ballPost, ballNet, crowdGasp } from './sfx.js';

function earliestCylinderHit(p, v, maxTime, axis, a0, a1, c1, c2, radius, kind) {
  // Каркас осевой: для стойки решаем квадратное уравнение в XZ,
  // для перекладины — в XY. Так получаем момент удара внутри кадра, а не после.
  const q1 = p[c1] - a0[c1];
  const q2 = p[c2] - a0[c2];
  const u1 = v[c1];
  const u2 = v[c2];
  const qa = u1 * u1 + u2 * u2;
  if (qa < 1e-10) return null;
  const qb = 2 * (q1 * u1 + q2 * u2);
  const qc = q1 * q1 + q2 * q2 - radius * radius;
  if (qc <= 0) {
    const along = p[axis];
    const minAlong = Math.min(a0[axis], a1[axis]) - 1e-6;
    const maxAlong = Math.max(a0[axis], a1[axis]) + 1e-6;
    if (along < minAlong || along > maxAlong) return null;
    const normal = new THREE.Vector3();
    normal[c1] = q1;
    normal[c2] = q2;
    if (normal.lengthSq() < 1e-10) return null;
    normal.normalize();
    return v.dot(normal) < 0 ? { time: 0, normal, kind } : null;
  }
  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return null;

  const root = (-qb - Math.sqrt(disc)) / (2 * qa);
  if (root < -1e-7 || root > maxTime) return null;
  const time = Math.max(0, root);
  const along = p[axis] + v[axis] * time;
  const minAlong = Math.min(a0[axis], a1[axis]) - 1e-6;
  const maxAlong = Math.max(a0[axis], a1[axis]) + 1e-6;
  if (along < minAlong || along > maxAlong) return null;

  const normal = new THREE.Vector3();
  normal[c1] = p[c1] + v[c1] * time - a0[c1];
  normal[c2] = p[c2] + v[c2] * time - a0[c2];
  if (normal.lengthSq() < 1e-10) return null;
  normal.normalize();
  if (v.dot(normal) >= 0) return null;
  return { time, normal, kind };
}

// Расстояние от отрезка движения центра до одной внутренней кромки
// проёма. Для стойки это проекция XZ, для перекладины XY. Учитываются
// оба конца и ближайшая точка между ними, даже если удар занял полкадра.
function clipsEdge(x0, x1, v0, v1, r) {
  const dx = x1 - x0, dv = v1 - v0;
  const den = dx * dx + dv * dv;
  const t = den > 0 ? THREE.MathUtils.clamp(-(x0 * dx + v0 * dv) / den, 0, 1) : 0;
  const x = x0 + dx * t, v = v0 + dv * t;
  return x * x + v * v < (r - 1e-6) ** 2;
}

export class GoalSystem {
  constructor(scene) {
    this.panels = [];
    this.frames = [];
    this.netPlanes = [];
    this.build(scene);
  }

  build(scene) {
    const G = CONFIG.goal;
    const half = G.width/2 + G.postRadius, height = G.height + G.postRadius;
    this.supports = [];
    this.nets = [];
    for (const dir of [-1,1]) {
      const line = dir*CONFIG.field.length/2;
      const net = new GoalNet(scene,dir);
      this.supports.push(...buildGoalFrame(scene,dir,net.panels[0]));
      for (const z of [-half,half]) {
        this.frames.push({
          type:'post', a0:new THREE.Vector3(line,0,z), a1:new THREE.Vector3(line,height,z),
        });
      }
      this.frames.push({
        type:'crossbar', a0:new THREE.Vector3(line,height,-half), a1:new THREE.Vector3(line,height,half),
      });

      this.nets.push(net);
      this.panels.push(...net.panels);
      for (const panel of net.panels) {
        const {axis,normal:outward,sign} = panel;
        const value = [line+dir*G.depth,height,sign*half][axis];
        const inside = (p,pad=0) => {
          const x = (p.x-line)*dir;
          return (axis===0 || (x>=G.postRadius && x<=G.depth+pad)) &&
            (axis===1 || (p.y>=-pad && p.y<=height+pad)) &&
            (axis===2 || Math.abs(p.z)<=half+pad);
        };
        this.netPlanes.push({axis,value,outward,panel,inside});
      }
    }
  }

  update(dt, players = null) {
    if (players) this.updateBodies(players, dt);
    for (const net of this.nets) net.update(dt);
  }

  reset() {
    for (const net of this.nets) net.reset();
    this.bodyTouch = new WeakMap();
  }

  /**
   * ТЕЛО В СЕТКЕ (правило с 30.07.2026). До этого игроки проходили сквозь
   * полотно как призраки: вбежавший за мячом нападающий вылетал за ворота
   * насквозь, а упавший вратарь лежал наполовину снаружи. Сетка — натянутое
   * полотно: она человека ДЕРЖИТ, а он её ТЯНЕТ, и оба это показывают.
   *
   * Барьер ДВУСТОРОННИЙ и определяет сторону по знаку: в какую сторону от
   * полотна центр тела, туда и выталкивает. Иначе игрок, обегающий ворота
   * сзади, влетал бы внутрь коробки, а выйти уже не мог.
   *
   * Податливость обязательна (bodyGive): жёсткая стенка на месте сетки
   * выглядела бы стеклом и, главное, ломала бы вымеренную геометрию броска
   * вратаря — он ложится в полотно и должен его РАСТЯНУТЬ, а не отскочить.
   */
  updateBodies(players, dt) {
    const N = CONFIG.goal.net;
    const R = N.bodyRadius;
    const G = CONFIG.goal;
    const line = CONFIG.field.length / 2;
    if (!this.bodyTouch) this.bodyTouch = new WeakMap();

    for (const player of players) {
      const pos = player.group.position;
      // Грубый отсев: сетка живёт от лицевой линии и на глубину ворот.
      // Двадцать полевых игроков в центре поля не стоят ни одной проверки.
      if (Math.abs(pos.x) < line - R) { this.bodyTouch.delete(player); continue; }
      let touched = null;

      for (const plane of this.netPlanes) {
        // Крышу пропускаем: до перекладины не достаёт ни один игрок, даже в прыжке,
        // и вертикальная проверка «цилиндром» для неё бессмысленна.
        if (plane.axis === 1) continue;
        const axis = plane.axis;
        const outSign = plane.outward.getComponent(axis);
        if (Math.abs(pos.getComponent(axis)-plane.value)>R+.2) continue;
        const point = pos.clone();
        // Точка прогиба — по КОРПУСУ, а не по ногам: полотно тянет грудь и
        // плечи. У лежащего вратаря группа опущена, и точка опускается с ней.
        point.y = THREE.MathUtils.clamp(pos.y + 0.95, 0.35, G.height + G.postRadius * 2 - 0.25);
        if (!plane.inside(point, 0)) continue;
        const signed = plane.panel.distance(point);
        if (Math.abs(signed) >= R) continue;
        const pushSign = signed >= 0 ? 1 : -1;
        point.addScaledVector(plane.outward,-signed);

        const pen = R - Math.abs(signed);
        const panel = plane.panel;
        touched = panel;
        // Первое касание — короткий рывок волны по полотну. Дальше только
        // прогиб: человек не бьёт по сетке, он в неё упирается.
        if (this.bodyTouch.get(player) !== panel) {
          const speed = player.vel ? player.vel.getComponent(axis) * outSign : 0;
          panel.excite(point, speed, N.bodyExcite, N.bodyPress);
        }
        panel.press(point, pen * N.bodyDepth * -pushSign, dt, N.bodyPress);

        // Полотно тянется на bodyGive и на этом ДЕРЖИТ. Коррекция полная, а не
        // долей за кадр: мягкость даёт сама податливость, а «доля за кадр» на
        // скорости бега просто не успевает (замер — игрок уходил за ворота на
        // 13.6 м). Мягко и надёжно — разные вещи, и здесь нужна вторая.
        const over = pen - N.bodyGive;
        if (over > 0) {
          pos.setComponent(axis, pos.getComponent(axis) + outSign * pushSign * over);
        }
        // Скорость «в полотно» отдаётся назад малой долей: капрон под нагрузкой
        // работает как слабая пружина — влетевшего он останавливает и слегка
        // отталкивает, но батутом не становится.
        if (player.vel) {
          const v = player.vel.getComponent(axis);
          if (v * outSign * pushSign < 0) player.vel.setComponent(axis, -v * N.bodyBounce);
        }
      }
      if (touched) this.bodyTouch.set(player, touched);
      else this.bodyTouch.delete(player);
    }
  }

  findFrameHit(p, v, maxTime, ballRadius) {
    const G = CONFIG.goal;
    const effectiveRadius = ballRadius + G.postRadius;
    let best = null;
    for (const frame of this.frames) {
      const hit = frame.type === 'post'
        ? earliestCylinderHit(p, v, maxTime, 'y', frame.a0, frame.a1, 'x', 'z', effectiveRadius, frame.type)
        : earliestCylinderHit(p, v, maxTime, 'z', frame.a0, frame.a1, 'x', 'y', effectiveRadius, frame.type);
      if (hit && (!best || hit.time < best.time)) best = hit;
    }
    return best;
  }

  findNetHit(p,v,maxTime,radius) {
    const G = CONFIG.goal, line = CONFIG.field.length/2;
    if (Math.abs(p.x)+Math.abs(v.x)*maxTime < line+G.postRadius) return null;
    const point = new THREE.Vector3();
    let best = null;
    for (const plane of this.netPlanes) {
      const {panel,axis,value} = plane;
      if (p.x*panel.net.dir<0) continue;
      const speed = v.getComponent(axis);
      // Отбираем только близкие участки. Точный момент ищем по провисанию
      // между узлами, иначе удар в середину верха начинается на 20 см позже.
      if (Math.abs(p.getComponent(axis)-value)>radius+.3+Math.abs(speed)*maxTime) continue;
      const start = panel.distance(p);
      const side = start<=0 ? 1 : -1;
      const end = panel.distance(point.copy(p).addScaledVector(v,maxTime));
      if ((end-start)*side<=1e-9 || end*side < -radius) continue;
      let time = 0;
      if (start*side < -radius) {
        let lo = 0, hi = maxTime;
        for (let i=0;i<10;i++) {
          const t = .5*(lo+hi);
          if (panel.distance(point.copy(p).addScaledVector(v,t))*side < -radius) lo=t;
          else hi=t;
        }
        time = hi;
      }
      if (best && best.time<=time) continue;
      point.copy(p).addScaledVector(v,time);
      // Снаружи у стыка есть запас на радиус мяча. Изнутри такой запас
      // позволял соседней стенке затянуть промах в ворота через угол.
      if (!plane.inside(point,side<0 ? radius : 0)) continue;
      best = {kind:'net',time,plane,panel,side};
    }
    return best;
  }

  // Проверяем каждый прямой участок до и после рикошета. Пока мяч
  // пересекает линию, сечение сферы растёт от точки до большого круга,
  // потом снова сужается до точки. При косом входе часть мяча уже может
  // быть за стойкой. Измерять полный диаметр там второй раз нельзя.
  trackNetEntry(ball, from, to) {
    const line = CONFIG.field.length / 2;
    const R = CONFIG.ball.radius;
    const dir = Math.sign(to.x + from.x) || 1;
    const a = from.x * dir - line, b = to.x * dir - line;
    if (a <= -R || b <= -R) {
      ball.inGoalNet = 0;
      ball.cutFrame = false;
    }
    if (b <= -R || (a > R && b > R)) return false;

    const G = CONFIG.goal, half = G.width / 2;
    // Вся боковая поверхность должна пройти между внутренними кромками.
    if (clipsEdge(a, b, from.z - half, to.z - half, R) ||
        clipsEdge(a, b, from.z + half, to.z + half, R) ||
        clipsEdge(a, b, from.y - G.height, to.y - G.height, R)) {
      ball.cutFrame = true;
      ball.inGoalNet = 0;
    }
    if (a <= 0 && b > 0) {
      const t = -a / (b - a);
      const z = THREE.MathUtils.lerp(from.z, to.z, t);
      // Ball.update применит отскок от газона после проверки ворот.
      const y = Math.max(R, THREE.MathUtils.lerp(from.y, to.y, t));
      ball.inGoalNet = !ball.cutFrame && Math.abs(z) + R <= half + 1e-6 &&
        y + R <= G.height + 1e-6 ? dir : 0;
    } else if (a > 0 && b <= 0) {
      ball.inGoalNet = 0;
    }
    // Последняя точка сферы ушла за линию после входа из поля.
    return ball.inGoalNet === dir && a <= R && b > R;
  }

  recordGoalCrossing(ball, from, to) {
    if (ball.goalScored || !this.trackNetEntry(ball, from, to)) return null;
    ball.goalScored = true;
    return 'goal';
  }

  // Удар о полотно не зеркальный. При входе выбирается слабина, затем
  // растёт натяжение. Обратно толкает только оставшаяся упругая часть.
  advanceNetContact(ball,maxTime) {
    const G = CONFIG.goal, N = G.net, R = CONFIG.ball.radius;
    const p = ball.mesh.position, v = ball.vel, before = new THREE.Vector3();
    const c = ball.netContact, net = c.panel.net;
    let used = 0, event = null;
    while (used<maxTime-1e-7) {
      const step = Math.min(1/240,maxTime-used);
      let axes = 0;
      for (const panel of net.panels) {
        // Снаружи мяч держится на исходной стороне. Изнутри в углу
        // одновременно работают две или три части одного полотна.
        if (c.side<0 && panel!==c.panel) continue;
        const depth = panel.distance(p)*c.side+R;
        if (depth<0 && !(panel===c.panel && !c.age)) continue;
        const {axis,sign} = panel;
        const speed = v.getComponent(axis)*sign*c.side;
        if (!c.excited.has(panel)) {
          c.excited.add(panel);
          const point = before.copy(p).addScaledVector(panel.normal,c.side*R);
          // При контакте в конце шага нити не должны обогнать мяч.
          panel.excite(point,speed*c.side,Math.min(1,(maxTime-used)*60));
          ballNet(Math.abs(speed));
        }
        axes |= 1<<axis;
        const x = Math.abs(p.x)-CONFIG.field.length/2-G.postRadius;
        const edge = axis===0 ? p.y : axis===1 ? x : Math.min(p.y,x);
        const stiffness = 1+1.85*Math.max(0,1-edge/.6)**2;
        const stretch = Math.max(depth,0);
        const extra = Math.max(0,stretch-N.physicalMaxStretch/Math.sqrt(stiffness));
        // Часть импульса уносит бегущая по сетке волна. При разгрузке
        // жёсткий ограничитель уже не должен катапультировать мяч в поле.
        const force = speed>0
          ? stiffness*N.ballSpring*stretch + N.hardStopSpring*extra + N.ballDamping*Math.sqrt(stiffness)*speed
          : stiffness*N.returnSpring*stretch + N.returnDamping*speed*Math.abs(speed);
        v.setComponent(axis,v.getComponent(axis)-force*sign*c.side*step);
      }
      // Упавший сверху мяч может лежать в прогибе и после таймаута.
      // Нельзя в этот момент переворачивать контакт и ронять его в ворота.
      const onTop = c.side<0 && c.panel.axis===1 && c.plane.inside(p,R);
      if (!axes || (c.age>=N.contactMaxTime && !onTop) || Math.abs(p.x)<CONFIG.field.length/2) {
        ball.netContact = null;
        break;
      }
      const friction = Math.exp(-N.tangentDamping*step);
      if (!(axes&1)) v.x *= friction;
      if (!(axes&2)) v.y *= friction;
      if (!(axes&4)) v.z *= friction;
      ball.spin *= friction;
      before.copy(p);
      p.addScaledVector(v,step);
      if (this.recordGoalCrossing(ball,before,p)) event='goal';
      c.age += step;
      used += step;
      net.ball = ball;
    }
    return {used,event};
  }

  moveBall(ball, dt) {
    const G = CONFIG.goal;
    const p = ball.mesh.position;
    let remaining = dt;
    let event = null;

    if (ball.netContact) {
      const soft = this.advanceNetContact(ball, remaining);
      remaining -= soft.used;
      if (soft.event) event = soft.event;
    }

    for (let iteration = 0; iteration < G.collisionIterations && remaining > 1e-6; iteration++) {
      const frameHit = this.findFrameHit(p, ball.vel, remaining, CONFIG.ball.radius);
      const netHit = this.findNetHit(
        p, ball.vel, remaining, CONFIG.ball.radius,
      );
      let hit = frameHit;
      if (netHit && (!hit || netHit.time < hit.time)) hit = netHit;
      // Голень, штанга и сетка участвуют в одном поиске первого контакта.
      // Удар в упор может встретить блок уже в кадре вылета.
      const player = !event && !ball.goalScored && !ball.inGoalNet &&
        ball.findBlock?.(remaining);
      if (player && (!hit || player.time < hit.time)) hit = player;
      const travel = hit ? hit.time : remaining;
      const before = p.clone();
      p.addScaledVector(ball.vel, travel);

      if (this.recordGoalCrossing(ball, before, p)) event = 'goal';

      remaining -= travel;
      if (!hit) break;

      if (hit.kind === 'player') {
        // Мяч, уже прошедший всей окружностью за линию, нельзя спасти.
        if (!event) ball.onBlock(hit);
        continue;
      }
      if (hit.kind === 'net') {
        const pushDir = hit.panel.normal.clone().multiplyScalar(hit.side);
        const speed = ball.vel.dot(pushDir);
        ball.netContact = { panel:hit.panel, plane:hit.plane, side:hit.side, age:0, excited:new Set() };
        if (speed>G.net.impactMaxSpeed) {
          ball.vel.addScaledVector(pushDir,G.net.impactMaxSpeed-speed);
        }

        const soft = this.advanceNetContact(ball, remaining);
        remaining -= soft.used;
        if (soft.event) event = soft.event;
        continue;
      }

      const vn = ball.vel.dot(hit.normal);
      if (vn < 0) {
        const bounce = G.frameBounce;
        const tangent = G.frameTangent;
        const normalVelocity = hit.normal.clone().multiplyScalar(vn);
        const tangentVelocity = ball.vel.clone().sub(normalVelocity).multiplyScalar(tangent);
        ball.vel.copy(tangentVelocity).addScaledVector(hit.normal, -vn * bounce);
        ball.spin *= 0.78;
        ball.compress?.(hit.normal,-vn/CONFIG.ball.panels.kickSpeed);
        // Штанга — событие эфира: металлический звон плюс «ах» трибуны.
        // Порог по нормальной скорости отсеивает мяч, прикатившийся в стойку.
        if (-vn > 5) {
          ballPost(Math.min(1, -vn / 25));
          if (!ball.goalScored) {
            ball.frameImpact = {kind:hit.kind};
            crowdGasp(.95,'post');
          }
        }
      }

      // Отделяем сферу от поверхности и съедаем крошечный кусок времени,
      // иначе один контакт может повторно ловиться из-за погрешности float.
      before.copy(p);
      p.addScaledVector(hit.normal, G.contactEpsilon);
      const epsilonTime = Math.min(remaining, 1e-5);
      p.addScaledVector(ball.vel, epsilonTime);
      if (this.recordGoalCrossing(ball, before, p)) event = 'goal';
      remaining -= epsilonTime;
    }

    if (remaining > 1e-6) {
      // Финальный доводочный сдвиг кадра тоже обязан проверять линию ворот:
      // без этого мяч, исчерпавший итерации столкновений (рикошет у штанги),
      // пересекал линию «незамеченным» — и вместо гола свистели угловой
      const before = p.clone();
      p.addScaledVector(ball.vel, remaining);
      if (this.recordGoalCrossing(ball, before, p)) event = 'goal';
    }
    return event;
  }
}
