// Одинаковые ограничения шага и длины касания для обеих команд и человека.
import { CONFIG } from './config.js';
import { turnGrip } from './player-grip.js';

// Игрок и мяч ориентируются на один темп ближнего контроля.
export function closePace(p) {
  const P = CONFIG.player;
  return P.speed * P.dribbleSpeedFactor * P.feint.close.speedK * (p.fitness?.pace(0) ?? 1);
}

// На границе свободного коридора остаётся полный темп, рядом
// с защитником набираем короткий шаг. Медленная ходьба не ускоряется.
function trafficPace(speed, free) {
  const {contain, carry} = CONFIG.player.ground;
  if (free >= carry.space || speed <= carry.traffic) return speed;
  const t = Math.max(0, (free - contain) / (carry.space - contain));
  const top = Math.max(speed, CONFIG.player.speed);
  return Math.min(speed, carry.traffic + (top - carry.traffic) * t*t*(3 - 2*t));
}

// Насколько скорость уже мешает остановиться и повернуть, 0…1.
export function inertia(speed) {
  const {share, from, to} = CONFIG.player.ground.mass;
  const t = share && Math.min(1, Math.max(0, (speed - from) / (to - from)));
  return share*t*t*(3 - 2*t);
}

// В повороте сначала гасим старый импульс. Лимит на ДЛИНУ изменения
// скорости (диагональ не быстрее). Небольшие доводки остаются отзывчивыми.
export function drive(p, vx, vz, dt, urgent, sprint = false) {
  const C = CONFIG.player.ground;
  // Под опекой касание короче. Тот же запас места задаёт скорость
  // подхода к нему и для ИИ, и для человека. Разгон и торможение ниже
  // остаются общими. Соперник сзади не мешает убежать.
  // Уже сыгранный длинный толчок сначала надо догнать.
  if (!urgent && !sprint && p.keptTouch && p.isToucher && p.touchPeriod !== C.carry.period &&
      !p.chargeRun && !p.pendingStrike) {
    const R = C.carry, speed = Math.hypot(vx, vz);
    if (speed > R.traffic) {
      const free = room(p, vx/speed, vz/speed, R.space);
      const k = trafficPace(speed, free) / speed;
      vx *= k;
      vz *= k;
    }
  }
  const v = p.vel, s = Math.hypot(v.x, v.z);
  // Пока удар ещё летит, на отпущенном стике делаем шаг по инерции.
  // Разворот, отскок назад или касание вратаря сразу возвращают обычное
  // торможение. Исход удара неизвестен, у человека и ИИ правило общее.
  if(!urgent && !vx && !vz && s>.6 && p.team?.match?.shotBy===p) {
    const m=p.team.match, b=m.ball;
    if(m.state==='play' && !m.shootout && b.strikeAge<C.afterShot &&
       v.x*b.vel.x+v.z*b.vel.z>0 &&
       Math.abs(p.group.position.x)+s*s/(2*C.brake)+.85 < CONFIG.field.length/2) {
      const keep=.92*(1-(b.strikeAge/C.afterShot)**4);
      vx=v.x*keep;vz=v.z*keep;
    }
  }
  const dx = vx - v.x, dz = vz - v.z;
  const grip = CONFIG.weather.wet || p.slip ? turnGrip(p,s,vx,vz,dt,urgent) : 1;
  const braking = v.x * dx + v.z * dz < 0;
  const accel = braking ? C.brake * (p.ability?.turn ?? 1) :
    (C.accel - Math.min(1, s / C.top) * C.cost) * (p.fitness?.acceleration ?? 1);
  const k = Math.min(
    1 - Math.exp(-(urgent ? CONFIG.player.approach.accel : CONFIG.player.accel) * dt),
    (accel * grip * dt * (urgent ? C.burst : 1)) / Math.max(0.001, Math.hypot(dx, dz))
  );
  let x = dx * k, z = dz * k;
  // Весит только бег. У человека срочный шаг без рывка — это приём и замах,
  // им точность нужнее. У ИИ срочным отмечен любой рывок.
  const run = sprint || !urgent || p.team?.match?.controlled !== p;
  const load = braking && run ? inertia(s) : 0;
  if (load) {
    // Вдоль бега и поперёк него предел свой, поэтому поворот на полном ходу
    // выходит дугой, а не изломом.
    const M = C.mass, ux = v.x / s, uz = v.z / s;
    const turn = (p.ability?.turn ?? 1) * grip * dt * (urgent ? C.burst : 1);
    const along = x*ux + z*uz, side = z*ux - x*uz;
    const most = (C.brake + (M.brake - C.brake)*load) * turn, wide = (C.brake + (M.side - C.brake)*load) * turn;
    const a = Math.max(-most, Math.min(most, along)), b = Math.max(-wide, Math.min(wide, side));
    x = ux*a - uz*b;
    z = uz*a + ux*b;
  }
  v.x += x;
  v.z += z;
}

// Помощь правому большому пальцу. На ходу целимся чуть впереди мяча,
// перед контактом тормозим. Левый стик разрешает закрыть линию передачи
// и в любой момент начать отход к своим воротам.
export function pressMove(pos, ball, stick) {
  const c = CONFIG.touch.press;
  const b = ball.mesh.position;
  let x = b.x - pos.x, z = b.z - pos.z;
  const t = Math.min(c.lead, Math.hypot(x,z) * c.lookAhead);
  x += ball.vel.x * t;
  z += ball.vel.z * t;
  const d = Math.hypot(x,z);
  if (x * stick.x + z * stick.z < c.retreat * d) return stick;
  const k = Math.min(1, Math.max(0, (d - c.standOff) / c.brake)) / (d || 1);
  x = x * k + stick.x * c.steer;
  z = z * k + stick.z * c.steer;
  const scale = Math.max(1, Math.hypot(x,z));
  return {x: x / scale, z: z / scale};
}

export function reachFor(p, ball, roll = 1) {
  const C = CONFIG.player.ground;
  const rel = Math.hypot(ball.vel.x * roll - p.vel.x, ball.vel.z * roll - p.vel.z);
  return CONFIG.player.controlRadius - C.fastLoss * Math.min(1, Math.max(0, (rel - C.fast) / C.span));
}

// Время до следующего толчка общее для физики и подведения стопы.
// После разворота пауза короче, но ноге всё равно нужно вернуться.
export function touchIn(p, ball, dx, dz) {
  if (!p.keptTouch || p.touchCd <= 0) return 0;
  const C = CONFIG.player.ground;
  const rx = ball.mesh.position.x - p.group.position.x,
    rz = ball.mesh.position.z - p.group.position.z;
  const gap = Math.hypot(rx, rz),
    speed = Math.hypot(p.vel.x, p.vel.z);
  const next = Math.max(0, p.touchCd - (p.touchPeriod || C.step) + C.recoverTouch);
  const rel = Math.hypot(ball.vel.x - p.vel.x, ball.vel.z - p.vel.z);
  // На длинном прокате новый курс или торможение вызывают ближнее
  // касание. Пока стопа возвращается, мяч сохраняет полученный импульс.
  const aligned = (rx * dx + rz * dz) / Math.max(.01, gap * Math.hypot(dx, dz));
  if (p.touchPeriod === CONFIG.player.sprintTouchInterval && p.team?.match?.controlled === p) {
    const input = p.team.match.input;
    if (input?.feintHeld || (input && Math.hypot(input.move.x, input.move.z) < CONFIG.player.approach.intentDeadZone)) return next;
  }
  if (p.touchPeriod === C.carry.period || p.touchPeriod === CONFIG.player.sprintTouchInterval) {
    if (aligned < .89 || speed < p.touchSpeed - .18 || gap < C.inside) return next;
  }
  if (rel > C.fast || gap < C.inside || (speed < 1 && rel > 1.5)) return next;
  if (aligned < 0.56 || (speed < 3 && gap > 0.87))
    return Math.max(next, p.touchCd - C.turnStep);
  return p.touchCd;
}

// При срезке на рывке мяч подбирают коротким касанием.
// Как только нога вернулась, не надо ждать ещё одного полного толчка.
export function sprintCut(p, move) {
  const dir = p.dribbleDir;
  if (!dir || !p.keptTouch) return false;
  const len = Math.hypot(move.x, move.z);
  return len > CONFIG.player.approach.intentDeadZone &&
    dir.x * move.x + dir.z * move.z < .87 * len;
}

// Мяч сбоку от курса ведения или позади игрока.
export function wideOf(p, ball) {
  const dir = p.dribbleDir;
  if (!dir) return false;
  const x = ball.mesh.position.x - p.group.position.x, z = ball.mesh.position.z - p.group.position.z;
  return Math.abs(x * dir.z - z * dir.x) > x * dir.x + z * dir.z;
}

export function sprintTouchIn(p, cut, dt = 0) {
  const C = CONFIG.player.ground;
  const foot = p.keptTouch ? Math.max(0, C.recoverTouch - (p.touchPeriod - p.touchCd)) : 0;
  return cut ? foot : Math.max(foot, p.dribbleTouchCd - dt);
}

// Доля полного торможения или поворота, при которой бутса после возврата
// ещё достанет до мяча. Единица разрешает манёвр в полную силу.
export function turnShare(p, ball, move, time, dt) {
  const C = CONFIG.player.ground, reach = CONFIG.player.stickyRadius - C.margin;
  const v = p.vel, b = ball.mesh.position, o = p.group.position;
  // Нога касается мяча только на целом такте. К этому моменту игрок
  // успевает сделать на один шаг больше, чем мяч.
  time = Math.ceil(time / dt - 1e-6) * dt;
  const roll = -Math.expm1(-C.drag * time) / C.drag;
  const x = b.x - o.x + ball.vel.x * roll - v.x * (time + dt);
  const z = b.z - o.z + ball.vel.z * roll - v.z * (time + dt);
  const {x: dx, z: dz} = turnStep(p, move, C.brake * (p.ability?.turn ?? 1) * time);
  const gap = Math.hypot(x, z), full = Math.hypot(x - dx * time / 2, z - dz * time / 2);
  return full <= reach ? 1 : gap >= reach ? 0 : (reach - gap) / (full - gap);
}

// Изменение скорости к новому курсу, не больше заданного.
export function turnStep(p, move, most) {
  const v = p.vel, s = Math.hypot(v.x, v.z);
  const x = move.x * s - v.x, z = move.z * s - v.z;
  const k = Math.min(1, most / Math.max(.01, Math.hypot(x, z)));
  return {x: x * k, z: z * k};
}

// Скорость, с которой мяч катится ровно до следующей встречи с бегущим.
export function rollPush(speed, time) {
  const x = CONFIG.player.ground.drag * time;
  return speed * x / -Math.expm1(-x);
}

// Защитник рядом или впереди заставляет вести мяч коротким шагом.
export function room(p, dx, dz, range) {
  let nearest = range * range;
  const pos = p.group.position;
  for (const q of p.team?.opponents ?? []) {
    if (q.downT > 0 || q.tackleT > 0) continue;
    const x = q.group.position.x - pos.x, z = q.group.position.z - pos.z;
    const d2 = x*x + z*z;
    if (d2 < nearest && x * dx + z * dz > -1.2) nearest = d2;
  }
  return Math.sqrt(nearest);
}

// При срезке нельзя провести мяч по прямой сквозь опорную ногу.
// В системе игрока направляем толчок по касательной, сохраняя модуль
// относительной скорости. После отрыва на мяч действует только поле.
export function cutAround(p, velocity, rx, rz, dx, dz) {
  const gap = Math.hypot(rx, rz);
  if (gap < .01) return;
  const ex = rx / gap, ez = rz / gap;
  const x = velocity.x - p.vel.x, z = velocity.z - p.vel.z;
  const closing = -x * ex - z * ez;
  if (closing <= 0) return;
  const speed = Math.hypot(x, z);
  const across = x * ez - z * ex;
  // За время сближения игрок и сам успеет сместиться в сторону мяча.
  const C = CONFIG.player.ground;
  const time = Math.min(C.recoverTouch, gap / speed);
  const sine = Math.min(.92, (C.carry.clearance + .49 * C.brake * time * time) / gap);
  if (Math.abs(across) >= speed * sine || gap * closing > .21 * speed * speed) return;
  // Срезая поперёк корпуса, выбираем сторону по новому курсу.
  // При развороте на 180° сохраняем сторону подхода к мячу.
  const aim = dx * ez - dz * ex;
  const sign = Math.abs(aim) > .55 ? Math.sign(aim)
    : Math.abs(across) > .2 ? Math.sign(across) : (p.touchFoot || 1);
  const side = speed * sine * sign, approach = speed * Math.sqrt(1 - sine * sine);
  velocity.x = p.vel.x - approach * ex + side * ez;
  velocity.z = p.vel.z - approach * ez - side * ex;
}

// Короткое окно для подработки падающего мяча. Догоняние и касание
// пользуются одной границей, чтобы бутса успела до отскока от газона.
export function atBoot(p,ball,gap) {
  // У вратаря выпуск из рук под ноги со своим отскоком.
  const D=CONFIG.player.ground.drop;
  return !p.isKeeper && !p.keptTouch && gap<D.reach && ball.mesh.position.y<=CONFIG.ball.radius*2.2 &&
    Math.abs(ball.vel.y)>D.speed;
}

// Мяч свободно катится до следующего контакта. В расчёт входит затухание
// скорости на траве. При развороте и остановке мяч остаётся у опорной ноги.
export function playTouch(p, ball, dx, dz, close, sprint = false) {
  const P = CONFIG.player,
    C = P.ground;
  const bp = ball.mesh.position,
    pos = p.group.position,
    v = p.vel;
  const rx = bp.x - pos.x,
    rz = bp.z - pos.z;
  const speed = Math.hypot(v.x, v.z),
    gap = Math.hypot(rx, rz);
  const first = !p.keptTouch;
  const rel = Math.hypot(ball.vel.x - v.x, ball.vel.z - v.z);
  if (
    p.kickCooldown > 0 ||
    bp.y > CONFIG.ball.radius * 2.2 ||
    gap > P.stickyRadius ||
    touchIn(p, ball, dx, dz) > 0
  )
    return false;
  if (speed < 0.4 && !first && gap < 0.86 && gap > 0.22 && rel < 2.6) {
    ball.vel.x = ball.vel.z = 0;
    return false;
  }
  if (p.team?.match?.contact?.(p) === false) return false;
  const len = Math.hypot(dx, dz);
  if (len < 0.01) {
    dx = Math.sin(p.rot);
    dz = Math.cos(p.rot);
  } else {
    dx /= len;
    dz /= len;
  }
  const fwd = (v.x * dx + v.z * dz) / Math.max(0.1, speed);
  const ahead = rx * dx + rz * dz;
  const turn = (ahead < 0 && fwd < 0.7) || (speed > 1 && fwd < 0.45);
  // Встречая передачу, подставляем внутреннюю сторону стопы, затем
  // выходим на рабочий шаг. Мяч за спиной нельзя протянуть сквозь себя.
  // На втором касании после груди или бедра мяч ещё падает либо
  // только пошёл вверх от газона. Гасить его можно у самой ноги.
  const vertical=atBoot(p,ball,gap);
  const cushioning=first && (rel>C.fast || vertical);
  const R = C.carry;
  const human = p.team?.match?.controlled === p;
  const input = human && p.team.match.input;
  const stop = input && Math.hypot(input.move.x, input.move.z) < .25;
  const free = !close && !turn && !stop && speed > R.traffic ? room(p, dx, dz, R.space) : R.space;
  const carry = !first && !close && !turn && !stop && speed >= R.speed &&
    fwd > .976 && ahead > .27 && free >= R.space;
  const cadence = close ? C.closeStep : turn ? C.turnStep : carry ? R.period : C.step;
  const foot = cushioning ? p.ability?.receive?.foot ?? 0 : 0;
  const period = cadence * (1 - C.drop.step * foot);
  // Мяч, успевший уйти вперёд, встречаем мягче. При тесном шаге
  // толкаем чуть дальше. На прямой ведём с одной стороны от корпуса.
  const stride = R.far - (R.far - R.near) * Math.min(1, Math.max(0, (ahead - R.near) / .16));
  const usual = close ? P.feint.close.ahead
    : C.stop + (P.dribbleAhead - C.stop) * Math.min(1, speed / P.speed);
  const vary = !first && !turn && !stop && speed > 1.2 ? Math.min(.056, Math.max(-.056, usual - ahead)) : 0;
  const lead = carry ? stride : (usual + vary) * (turn || close ? (p.ability?.close ?? 1) : 1);
  const side = ahead < -0.12 ? Math.sign(rx * dz - rz * dx || 1) * C.hook : 0;
  const lateral = rx * dz - rz * dx;
  const preferred = Math.abs(lateral) > .045 ? Math.sign(lateral) : p.touchFoot || 1;
  const sideStep = carry ? preferred * R.lane : side || (p.touchFoot === 1 ? -1 : 1) * C.offset;
  let carrySpeed = speed * (cushioning ? 0.48 : turn ? 0.33 : stop ? .41 : 1);
  if (!turn && !stop && !cushioning && (close || (!sprint && free < R.space))) {
    // Пока игрок тормозит, за шаг он проходит примерно полпути на
    // прежней скорости. Мяч замедляем только касанием, затем он катится сам.
    const pace = close ? closePace(p) : trafficPace(speed, free);
    const slow = Math.min(Math.max(0, speed - pace), C.brake * period * (p.ability?.turn ?? 1));
    carrySpeed -= .52 * slow;
  }
  const starting = speed < 3 && speed > 0.45 && !turn && !cushioning;
  const accelerating = speed > (p.touchSpeed || 0) + .31;
  const throttle = input ? Math.min(1, Math.hypot(input.move.x, input.move.z)) : 1;
  const boost = starting && !stop && accelerating ? (human && !close ? R.start * throttle : .82) : 0;
  // Тяжёлые ноги отпускают принятый мяч дальше от бутсы, свой толчок не портят.
  const heavy = first ? (p.fitness?.touch - 1 || 0) * P.fitness.touch.heavy * Math.min(1, rel / C.fast) : 0;
  const next = (turn && side ? 0 : lead + heavy) + (carrySpeed + boost) * period;
  const travel = -Math.expm1(-C.drag * period) / C.drag;
  let vx = (dx * next + dz * sideStep - rx) / travel;
  let vz = (dz * next - dx * sideStep - rz) / travel;
  const limit = Math.min(1, (carrySpeed + C.nudge) / Math.max(0.01, Math.hypot(vx, vz)));
  vx *= limit;
  vz *= limit;
  if (cushioning) {
    const spill = Math.min(0.38, Math.max(0, rel - C.cleanSpeed - C.drop.clean*foot) * (close ? 0.006 : 0.014) * (p.ability?.spill ?? 1));
    vx += ball.vel.x * spill;
    vz += ball.vel.z * spill;
    // Полевой игрок гасит низовой пас ногой и подседом. Отклонение
    // всей фигуры вокруг пяток здесь сдвигало и бутсы, и голову за такт.
    if (!p.steps?.balance) p.trapCushion = Math.max(p.trapCushion || 0, C.trapTime);
  }
  const oldX=ball.vel.x,oldZ=ball.vel.z,oldY=ball.vel.y;
  if(vertical)ball.vel.y=oldY*(close ? C.drop.close : C.drop.keep)*(1-C.drop.control*foot);
  ball.vel.x = vx;
  ball.vel.z = vz;
  if (!first && !stop && (turn || fwd < .91)) cutAround(p, ball.vel, rx, rz, dx, dz);
  ball.onTouch?.(Math.hypot(ball.vel.x-oldX,ball.vel.z-oldZ,vertical ? ball.vel.y-oldY : 0),cushioning);
  ball.spin = 0;
  ball.afterTouch = 0;
  p.touchFoot = sideStep > 0 ? 1 : -1;
  // Время проводки зависит от нового шага. При переходе с рывка
  // на короткий контроль прошлый период уже не подходит.
  p.touchCd = p.touchPeriod = period;
  p.steps?.touch(p, ball, p.touchFoot, cushioning,vertical ? Math.hypot(rel,oldY) : null);
  p.touchSpeed = speed;
  p.keptTouch = true;
  return true;
}

// Подработка под удар спиной к воротам. Переводим мяч на внешнюю
// сторону стопы и даём ему свободно прокатиться до следующего касания.
// За это время мяч могут выбить, а самого нападающего оттеснить.
export function setForTurn(p, ball, gx, gz) {
  const C = CONFIG.player.ground,
    S = CONFIG.shot;
  const pos = p.group.position,
    b = ball.mesh.position;
  const x = b.x - pos.x,
    z = b.z - pos.z;
  const side = x * gz - z * gx;
  const back = x * gx + z * gz;
  const fast = Math.hypot(ball.vel.x - p.vel.x, ball.vel.z - p.vel.z) > C.fast;
  // После приёма ещё идёт таймер ведения. Запускаем подработку сразу,
  // повторный толчок исключает уже набранная скорость к цели.
  const rolling = ball.vel.x * gx + ball.vel.z * gz;
  if (!fast && (back >= -C.inside || rolling > C.inside / S.turnSettle)) return;
  if (p.team.match.contact(p) === false) return;
  const foot = Math.sign(side) || 1;
  const span = -Math.expm1(-C.drag * S.turnSettle) / C.drag;
  const dx = gz * foot * C.hook - x,
    dz = -gx * foot * C.hook - z;
  const k = Math.min(
    1 / span,
    (C.nudge + Math.hypot(p.vel.x, p.vel.z)) / Math.max(0.01, Math.hypot(dx, dz))
  );
  ball.onTouch?.(Math.hypot(dx*k-ball.vel.x,dz*k-ball.vel.z),true);
  ball.vel.x = dx * k;
  ball.vel.z = dz * k;
  ball.spin = 0;
  ball.afterTouch = 0;
  p.steps?.touch(p, ball, foot, true);
  p.touchCd = p.touchPeriod = S.turnSettle;
  p.keptTouch = true;
}

// Парные контакты решаются после шага обеих команд. Двигаем обоих,
// гасим только встречную скорость, касательная остаётся для обхода.
export function separateBodies(players,nearby=null) {
  const gap = CONFIG.ai.shape.contest;
  const range=nearby ? CONFIG.player.challenge.brace : gap;
  for (let i = 0; i < players.length; i++) {
    const a = players[i],
      u = a.group.position;
    if (a.downT > 0 || a.tackleT > 0 || a.diveT > 0 || a.isKeeper || a.aerialStrike) continue;
    for (let j = 0; j < i; j++) {
      const b = players[j],
        v = b.group.position;
      if (
        Math.abs(u.x - v.x) >= range ||
        Math.abs(u.z - v.z) >= range ||
        b.downT > 0 ||
        b.tackleT > 0 ||
        b.diveT > 0 ||
        b.isKeeper ||
        b.aerialStrike || (a.duel && b.duel)
      )
        continue;
      const d = Math.hypot(u.x - v.x, u.z - v.z);
      if (nearby && !a.duel && !b.duel && d>.001 && d<range) nearby(a,b,(v.x-u.x)/d,(v.z-u.z)/d,d);
      if (d >= gap) continue;
      const x = d ? (u.x - v.x) / d : 1,
        z = d ? (u.z - v.z) / d : 0;
      const share = a.keptTouch ? 0.42 : b.keptTouch ? 0.58 : 0.5;
      const am=a.ability?.mass ?? 1, bm=b.ability?.mass ?? 1;
      // Пара уже обменялась импульсом. Выбегающий к ней третий
      // огибает прыгунов, не сдвигая лоб с места встречи с мячом.
      const k = a.duel ? 0 : b.duel ? 1 : share*bm / (share*bm + (1-share)*am);
      const push = Math.min(0.1, (gap - d) * 0.68);
      u.x += x * push * k;
      u.z += z * push * k;
      v.x -= x * push * (1 - k);
      v.z -= z * push * (1 - k);
      const normal = Math.min(0, (a.vel.x - b.vel.x) * x + (a.vel.z - b.vel.z) * z);
      a.vel.x -= x * normal * k;
      a.vel.z -= z * normal * k;
      b.vel.x += x * normal * (1 - k);
      b.vel.z += z * normal * (1 - k);
    }
  }
}

// Сечение игрока на высоте мяча. Проверяем весь отрезок до следующего
// шага, иначе сильный удар может за один кадр миновать голень.
export function shotBlock(players, striker, ball, dt) {
  const b = ball.mesh.position,
    v = ball.vel,
    C = CONFIG.player.block;
  if (!striker || b.y > C.height + 1 || Math.hypot(v.x, v.z) < C.speed) return null;
  let first = null;
  for (const p of players) {
    if (p.isKeeper || p === striker || p.tackleT > 0 || p.downT > 0 || p.aerialStrike || p.duel) continue;
    const pos = p.group.position;
    const x = b.x - pos.x,
      z = b.z - pos.z;
    const dx = v.x - p.vel.x,
      dz = v.z - p.vel.z;
    const r = x * dx + z * dz,
      vv = dx * dx + dz * dz;
    if (r >= 0 || vv < 0.01) continue;
    const y = b.y + v.y * Math.min(dt, -r / vv) - (pos.y || 0);
    if (y < -0.05 || y > C.height) continue;
    const radius = CONFIG.ball.radius + (y > C.neck ? C.head : y < C.waist ? C.leg : C.body);
    const disc = r * r - vv * (x * x + z * z - radius * radius);
    if (disc < 0) continue;
    const t = Math.max(0, (-r - Math.sqrt(disc)) / vv);
    if (t > dt || (first && t >= first.time)) continue;
    const len = Math.hypot(x + dx * t, z + dz * t) || 1;
    first = { p, kind: 'player', time: t, nx: (x + dx * t) / len, nz: (z + dz * t) / len, y };
  }
  return first;
}

// После подставленной ноги летит отскок. Сам факт блока не означает
// контролируемый приём или новую линию офсайда.
export function rebound(ball, hit) {
  const C = CONFIG.player.block,
    v = ball.vel,
    u = hit.p.vel;
  const impulse = (1 + C.restitution) * ((v.x - u.x) * hit.nx + (v.z - u.z) * hit.nz);
  v.x = (v.x - hit.nx * impulse) * C.damping;
  v.z = (v.z - hit.nz * impulse) * C.damping;
  v.y = v.y * 0.24 + (hit.y < C.waist ? 1 : -0.5) * Math.min(3, Math.abs(impulse) * 0.1);
  ball.spin *= 0.25;
  ball.afterTouch = 0;
  ball.seq = (ball.seq || 0) + 1;
  ball.strikeAge = 0;
  hit.p.kickCooldown = Math.max(hit.p.kickCooldown, C.recover);
}
