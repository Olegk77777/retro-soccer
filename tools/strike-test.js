// В отдельной вкладке до свистка — (await import('./tools/strike-test.js')).checkShots(DBG).
// Проверяем момент отправки мяча настоящей кнопкой, а позу — по костям после всех слоёв.
import { Vector3 } from 'three';
import { matchRandom, sequence } from '../src/match-random.js';
import { predictGoalPlane } from '../src/ai/steering.js';

export function checkShots({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  const dt = 1 / 60, prev = matchRandom.next, blocked = input.suspended;
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const at = bone => bone.getWorldPosition(new Vector3());
  const tick = () => {
    input.update(dt);
    m.update(dt);
    if(m.inCut)return;
    const event = ball.update(dt);
    goals.update(dt, m.allPlayers);
    if (event === 'goal') m.onGoal();
  };
  const results = [], fail = [];
  try {
    input.suspended = false;
    for (const [name, hold, run = 0, angle = 0] of [
      ['tap', 0], ['toe', 5], ['side', 18], ['drive', 29], ['mirror', 30],
      ['sprint', 9, 28], ['close', 8, 40], ['carry', 22, 24],
      ['turn', 21, 0, -Math.PI], ['penalty', 22], ['chip',16], ['chip-run',15,27], ['hold',22],
    ]) {
      matchRandom.next = sequence(38);
      input.clear();
      m.kickoff(0);
      goals.reset();
      Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
      for (const team of m.teams) for (const [i, p] of team.players.entries())
        p.reset(-team.side * (i ? 26 + i : 50), i ? -27 + i * 4.9 : 0, team.side * Math.PI / 2);
      const [home, away] = m.teams, penalty = name === 'penalty';
      for (const [i, p] of away.fieldPlayers.entries()) p.reset(-16, i * 4 - 18, 0);
      let p = home.players[9];
      const x = penalty ? 43 : run ? 25 : 33;
      p.reset(x, 0, Math.PI / 2 + angle);
      ball.mesh.position.set(x + .58 * Math.cos(angle), C.ball.radius, -.58 * Math.sin(angle));
      m.setControlled(p, .25);
      m.contact(p);
      m.toucher = p;
      if (penalty) {
        const q = away.players[3];
        q.reset(x - .87, 0, Math.PI / 2);
        p.keptTouch = true;
        q.startTackle(1, 0);
        q.tackleT = C.player.tackle.time * .74;
        q.updateTackle(dt, ball);
        if(m.restart?.type!=='penalty')throw Error('Не назначен пенальти');
        // Перед установкой мяча судья может показать карточку за подкат сзади.
        const cards=C.match.discipline;
        const limit=170+Math.ceil((cards.duration+cards.second+(m.restart?.victim?.downT||0))/dt);
        for(let n=0;n<limit && m.restart?.phase!=='ready';++n)tick();
        if(m.restart?.phase!=='ready' || m.inCut)throw Error('Не готов удар после свистка');
        p = m.restart.taker;
      }
      const s = p.steps, r = m.replay;
      // Запись идёт вдвое реже игры. Попадаем и в целый кадр, и точно между ними.
      for (let n = 0; n <= Math.ceil(C.replay.minSeconds * r.rate); n++) {
        r.elapsed += 1 / r.rate;
        r.record(1 / r.rate, 0);
      }
      const frame = () => ({
        feet: s.limbs.map(l => at(l.toe)), heels: s.limbs.map(l => at(l.foot)),
        hands: s.limbs.map(l => at(l.hand).sub(p.group.position)),
        center: at(s.hips).sub(p.group.position), head: at(s.head).sub(p.group.position),
        wind: s.windSide, body: s.chest.quaternion.clone(),
        fabric: p.cloth.pose.slice(), effort: s.effort,
      });
      const frames = [], before = m.stats.shot[0];
      let hit = null, k, sample;
      let space = Infinity;
      for (let n = -hold - run - 24; n < 80; n++) {
        if (run && n === -hold - run) { key('ArrowRight', true); key('KeyE', true); }
        if (n === -hold) {
          if (name === 'mirror') {
            ball.mesh.position.set(x + .55, C.ball.radius, .19);
            ball.vel.set(0, 0, 0);
            p.keptTouch = true;
            p.touchCd = 1;
          }
          if (penalty) key('ArrowUp', true);
          if(name.startsWith('chip')) key('KeyQ',true);
          key('KeyD', true);
          if (run) key('KeyE', false);
        }
        if (n===-3 && name.startsWith('chip')) key('KeyQ',false);
        if (!n) { key('KeyD', false); if (penalty) key('ArrowUp', false); }
        tick();
        const pose = frame();
        frames.push(pose);
        if (hold && n >= -hold && n < 0) {
          for (const toe of pose.feet) space = Math.min(space, toe.distanceTo(ball.mesh.position));
        }
        if (hit === null && m.stats.shot[0] !== before) {
          k = s.kick;
          if (!k || ball.vel.length() < 5) throw Error(name + ' — мяч не ушёл в момент удара');
          hit = n;
          sample = r.count - 1 + r.acc * r.rate;
        }
        if (hit !== null && n === hit + 18) break;
      }
      key('ArrowRight', false);
      if (hit === null) throw Error(name + ' — пропущен удар');
      const a = frames.at(-20), b = frames.at(-19), swing = k.side === 1 ? 0 : 1, plant = 1 - swing;
      const d = b.feet[plant].distanceTo(a.feet[plant]);
      const hip = b.center.distanceTo(a.center), head = b.head.distanceTo(a.head);
      const wrist = Math.max(...b.hands.map((v,i) => v.distanceTo(a.hands[i])));
      const travel = b.feet[swing].distanceTo(a.feet[swing]);
      // Шесть тактов перед отпусканием. Удар уже пошёл вперёд
      // к концу короткого замаха, при долгом удержании нога готова.
      const approach = a.feet[swing].x - frames.at(-26).feet[swing].x;
      const gap = b.feet[swing].distanceTo(new Vector3(k.x, k.y, k.z));
      const peak = Math.max(...frames.slice(-18).map(f => f.feet[swing].y));
      const heel = Math.max(...frames.slice(-30, -19).map(f => f.heels[swing].y));
      const turn = Math.max(...frames.slice(-18).map(f => b.body.angleTo(f.body)));
      const check = (ok, what) => { if (!ok) fail.push(name + ' — ' + what); };
      check(hit === (penalty ? Math.ceil(C.restart.free.runTime / dt) : 0), 'задержка ' + hit);
      check(space >= C.ball.radius, 'носок внутри мяча при замахе ' + space);
      check(!hold || run || a.wind === k.side, 'смена ноги при отпускании');
      if (['side','hold','drive','mirror'].includes(name))
        check(travel < .345, 'скачок бутсы к мячу ' + travel); // 20 м/с, быстрее не бьёт и нога на видео
      if (name === 'side') check(approach > .075, 'нога запоздала с разгоном ' + approach);
      if (name === 'mirror') check(k.side === -1, 'мяч у правой ноги');
      if (run) check(b.feet[swing].x - a.feet[swing].x > -.04, 'обратный мах у мяча');
      if(name.startsWith('chip')) {
        check(k.chip && p.lastStrikeStyle==='chip','потеря модификатора Q до отпускания');
        check(b.feet[swing].y<k.y-.04,'носок прошёл над мячом');
        check(peak>.20 && peak<.58,'амплитуда подсечки '+peak);
      }
      check(gap < .205, 'промах мимо мяча ' + gap);
      check(d < (run ? .15 : .065), 'скачок опоры ' + d);
      check(hip < (run ? .11 : .065) && head < (run ? .14 : .09), 'рывок корпуса ' + hip + ' / ' + head);
      if (!run && !penalty && hold>=18) check(wrist < .10, 'рывок руки при отпускании удара ' + wrist);
      check(b.feet[plant].y < .07 && b.feet[plant].y > -.022, 'высота опоры ' + b.feet[plant].y);
      if (hold >= 18 && !run) {
        check(heel > (penalty ? .36 : .18), 'нет замаха ' + heel);
        check(peak > .40 && turn > .12, 'нет выноса ноги или доворота плеч');
      }
      r.markGoal(m.allPlayers.indexOf(p));
      if (!r.start(0)) throw Error(name + ' — не стартовал повтор');
      const contact = new Vector3(k.x, k.y, k.z);
      let replayError = 0, fabricError = 0;
      for (const offset of [0, 1, 0]) {
        r.pos = sample + offset;
        r._showFrame(0);
        if (offset) continue;
        const f = frame();
        // Промежуточный удар пишется в собственный снимок между
        // общими кадрами. Обе штанины должны прийти из того же снимка.
        for (let i=0;i<f.fabric.length;i++) {
          fabricError=Math.max(fabricError,Math.abs(f.fabric[i]-b.fabric[i]));
        }
        check(Math.abs(p.replayEffort-b.effort)<1e-6,'дыхание');
        replayError = Math.max(replayError, ball.mesh.position.distanceTo(contact),
          ...f.feet.map((v,i) => v.distanceTo(b.feet[i])), f.head.distanceTo(b.head),
          ...f.hands.map((v,i) => v.distanceTo(b.hands[i])));
      }
      check(fabricError < .000126, 'расхождение ткани при ударе '+fabricError);
      check(replayError < .001, 'расхождение повтора в точке удара ' + replayError);
      r.stop();
      results.push({ name, hit, side: k.side, gap, d, hip, head, wrist, heel, peak, turn, travel, approach, sample, replayError, fabricError });
    }
  } finally {
    input.clear();
    input.suspended = blocked;
    matchRandom.next = prev;
  }
  if (fail.length) throw Error(fail.join('\n'));
  return results;
}

// Цена удара — (await import('./tools/strike-test.js')).checkShotPrice(DBG).
// Команду отдаёт настоящая кнопка, исход той же команды разыгрываем 400 раз.
export function checkShotPrice({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  const dt = 1/60, prev = matchRandom.next, blocked = input.suspended, N = 400;
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const tick = n => { while (n-- > 0) {
    input.update(dt); m.update(dt);
    if (!m.inCut) ball.update(dt);
    goals.update(dt, m.allPlayers);
  } };
  const [home, away] = m.teams, post = C.goal.width/2-C.ball.radius, bar = C.goal.height-C.ball.radius;
  const play = (i, range, hold, mode) => {
    matchRandom.next = sequence(38);
    input.clear(); m.kickoff(0); goals.reset();
    Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
    // Обе команды далеко за спиной: рядом только тот, кого поставили сами.
    for (const team of m.teams) for (const [j, p] of team.players.entries())
      p.reset(team === away && !j ? 50 : -32-j, j ? -29+j*5.6 : 0, Math.PI/2);
    const run = mode === 'sprint', x = C.field.length/2-range-(run ? 4.6+hold*.12 : 0), p = home.players[i];
    p.reset(x, -3, Math.PI/2);
    ball.mesh.position.set(x+.56, C.ball.radius, -3);
    ball.vel.set(0, 0, 0);
    m.setControlled(p, .25); m.contact(p); m.toucher = p;
    if (mode === 'pressed') away.players[2].reset(x-1.1, -3, Math.PI/2);
    tick(12);
    if (run) { key('ArrowRight', true); key('KeyE', true); tick(32); }
    key('KeyD', true); key('ArrowDown', true); tick(hold);
    const own = Object.hasOwn(p, 'shoot') ? p.shoot : null, shoot = p.shoot;
    let hits = 0, speed = 0, z = 0, count = 0;
    p.shoot = function(charge, inp, b, gesture, opts) {
      const cd = this.kickCooldown, random = matchRandom.next;
      matchRandom.next = Math.random;
      for (; count < N; count++) {
        const r = this.constructor.prototype.shoot.call(this, charge, inp, b, gesture, { ...opts, compute: true });
        const at = predictGoalPlane({ mesh: b.mesh, vel: r.vel, spin: r.spin, top: r.top }, C.field.length/2, 4, 1);
        speed += r.vel.length()/N;
        if (!at) continue;
        z += Math.abs(at.z)/N;
        if (Math.abs(at.z) < post && at.y < bar) hits++;
      }
      matchRandom.next = random;
      this.kickCooldown = cd;
      return shoot.call(this, charge, inp, b, gesture, opts);
    };
    key('KeyD', false);
    tick(1);
    if (own) p.shoot = own; else delete p.shoot;
    for (const code of ['ArrowDown', 'ArrowRight', 'KeyE']) key(code, false);
    if (!count) throw Error('Нет удара в такт отпускания: '+[i, range, hold, mode]);
    return { share: hits/N, speed, z };
  };
  const rows = {}, fail = [], form = C.player.form.enabled;
  try {
    input.suspended = false;
    // Форма дня здесь ни при чём: пределы считаны без неё.
    C.player.form.enabled = false;
    m.drawDay(1);
    // Нападающий, полузащитник и защитник: личная точность усредняется.
    for (const [name, range, mode, lo, hi] of [
      ['стоя', 18, 'still', .68, .86], ['с рывка', 18, 'sprint', .42, .68],
      ['под опекой', 18, 'pressed', .45, .72], ['25 м', 25, 'still', .35, .62],
    ]) {
      const parts = [9, 6, 4].flatMap(i => [18, 28].map(hold => play(i, range, hold, mode).share));
      const share = rows[name] = parts.reduce((a, b) => a+b)/parts.length;
      if (share < lo || share > hi) fail.push(name+' — в створ '+share.toFixed(2));
      // У нападающего с места без помех цена заметно ниже, чем у защитника.
      if (mode === 'still' && range === 18) {
        rows.striker = (parts[0]+parts[1])/2;
        if (rows.striker < .74 || rows.striker > .9) fail.push('нападающий стоя — в створ '+rows.striker.toFixed(2));
      }
    }
    const tap = play(9, 18, 4, 'still'), held = play(9, 18, 18, 'still');
    Object.assign(rows, { tap, held });
    if (tap.speed > held.speed-2 || tap.z > held.z-.5) fail.push('тычок бьёт как удар с замахом');
  } finally {
    C.player.form.enabled = form;
    m.drawDay();
    input.clear();
    input.suspended = blocked;
    matchRandom.next = prev;
  }
  if (fail.length) throw Error(fail.join('\n')+'\n'+JSON.stringify(rows));
  return rows;
}

// Закрученный и низкий удары — (await import('./tools/strike-test.js')).checkShotKinds(DBG).
// Оба заказа не задерживают отпускание. Лишний замах или финт после них не остаётся.
export function checkShotKinds({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  const dt = 1/60, S = C.shot, prev = matchRandom.next, blocked = input.suspended;
  const old = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const touch = input.touch, finger = { pointerId: 7, clientX: 850, clientY: 400, timeStamp: 1 };
  const shot = (device, on) => {
    if (device === 'keys') key('KeyD', on);
    else if (device === 'pad') pad.buttons[1] = { pressed: on, value: +on };
    else if (on) {
      const hit = { el: touch.buttons.find(q => q.dataset.attack === 'shot'), x: 850, y: 400, r: 40 };
      touch.hand = { id: 7, buttons: [hit], size: 80 };
      touch.startAction(hit, finger);
    } else touch.up(finger, false);
  };
  const feint = (device, on) => device === 'keys' ? key('ShiftLeft', on) : pad.buttons[6] = { pressed: on, value: +on };
  const tick = n => { while (n-- > 0) {
    input.update(dt); m.update(dt); ball.update(dt); goals.update(dt, m.allPlayers);
  } };
  const [home, away] = m.teams, edge = C.field.length/2, fail = [], rows = {};
  const setup = (range = 18, gap = .56, roll = 0) => {
    matchRandom.next = sequence(38);
    input.clear();
    for (const b of pad.buttons) b.pressed = b.value = 0;
    m.kickoff(0); goals.reset();
    Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
    for (const team of m.teams) for (const [j, p] of team.players.entries())
      p.reset(team === away && !j ? 50 : -32-j, j ? -29+j*5.6 : 0, Math.PI/2);
    const p = home.players[9], x = edge-range;
    p.reset(x, -1, Math.PI/2);
    ball.mesh.position.set(x+gap, C.ball.radius, -1);
    ball.vel.set(roll, 0, 0);
    m.setControlled(p, .25);
    if (!roll) { m.contact(p); m.toucher = p; }
    tick(roll ? 1 : 12);
    return p;
  };
  // Полёт без вмешательства до линии ворот: высота, снос от прямой в середине пути.
  const arrive = () => {
    const from = ball.mesh.position.clone(), path = [];
    const at = predictGoalPlane(ball, edge, 4, 1);
    const copy = { mesh: { position: from }, vel: ball.vel.clone(), spin: ball.spin, top: ball.top };
    for (let x = from.x+1; x < edge; x += 1) { const q = predictGoalPlane(copy, x, 4, 1); if (q) path.push([x, q.z]); }
    const mid = path[path.length >> 1];
    const off = mid[1]-(from.z+(at.z-from.z)*(mid[0]-from.x)/(edge-from.x));
    return at && { ...at, off, bow: Math.abs(off) };
  };
  const hold = 22;
  const strike = (device, during = () => {}) => {
    const p = setup(), before = m.stats.shot[0];
    shot(device, true);
    for (let i = 0; i < hold; i++) { during(i, p); tick(1); }
    shot(device, false);
    tick(1);
    if (m.stats.shot[0] !== before+1) return null;
    return { p, speed: ball.vel.length(), spin: ball.spin, top: ball.top, ...arrive() };
  };
  const check = (ok, what) => { if (!ok) fail.push(what); };
  try {
    input.suspended = false;
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    for (const device of ['keys', 'pad', 'touch']) {
      const plain = strike(device);
      check(plain, device+' — обычный удар не ушёл в такт отпускания');
      if (device !== 'touch') {
        // Финт нажат и отпущен внутри замаха.
        const bent = strike(device, i => { if (i === 8) feint(device, true); if (i === 13) feint(device, false); });
        check(bent, device+' — закрученный не ушёл в такт отпускания');
        rows[device+' curled'] = { speed: bent.speed/plain.speed, bow: bent.bow, plainBow: plain.bow, z: bent.z };
        check(Math.abs(bent.speed/plain.speed-S.curled.power) < .03, device+' — сила закрученного '+bent.speed/plain.speed);
        check(bent.bow > plain.bow*2 && bent.bow > .5, device+' — дуга '+bent.bow);
        tick(40);
        check(!bent.p.feint && !input._feintQueued, device+' — после закрученного сработал финт');
        // Финт, зажатый до отпускания, остаётся ложным ударом.
        const fake = strike(device, i => { if (i === 8) feint(device, true); });
        check(!fake, device+' — ложный удар отправил мяч');
        feint(device, false);
      }
      // Второе нажатие через шесть тактов: мяч уже летит.
      const p = strike(device).p;
      tick(5);
      const v = ball.vel.clone(), high = arrive().y;
      shot(device, true);
      input.update(dt); m.update(dt);
      const turn = Math.abs(Math.atan2(v.z, v.x)-Math.atan2(ball.vel.z, ball.vel.x));
      const down = arrive().y;
      rows[device+' low'] = { high, down, top: ball.top };
      check(ball.vel.length() === v.length() && turn < 1e-9, device+' — второе нажатие изменило скорость');
      check(down < high-.45 || down < .7, device+' — мяч не прижат '+high+' → '+down);
      ball.update(dt);
      tick(6);
      check(!input.shot.held, device+' — второе нажатие начало новый замах');
      shot(device, false);
      tick(2);
      check(!p.pendingStrike && input.shot.consumePeek() === null, device+' — лишний удар после второго нажатия');
      // После паузы кнопка снова обычная.
      tick(20);
      shot(device, true); tick(3);
      check(input.shot.held, device+' — новый замах не начался');
      shot(device, false); tick(1);
    }
    // Дуга пальцем от кнопки УДАР. Мяч повторяет её изгиб и приходит туда, куда показал палец.
    for (const side of [1, -1, 0]) {
      setup();
      matchRandom.next = () => .5;
      const dx = 160, dy = 24, z = -1+(edge-ball.mesh.position.x)*dy/dx, before = m.stats.shot[0];
      shot('touch', true);
      for (let i = 1; i <= 12; i++) {
        const t = i/12, off = side*28*4*t*(1-t);
        touch.move({ ...finger, clientX: 850+dx*t, clientY: 400+dy*t+off, timeStamp: 1+i*16 });
        tick(1);
      }
      touch.up({ ...finger, clientX: 850+dx, clientY: 400+dy, timeStamp: 193 }, false);
      tick(1);
      const at = m.stats.shot[0] === before+1 && arrive(), name = 'палец '+(side ? side > 0 ? 'дугой вправо' : 'дугой влево' : 'прямо');
      rows[name] = at && { z: at.z, want: z, off: at.off, speed: ball.vel.length(), spin: ball.spin };
      check(at && Math.abs(at.z-z) < .6, name+' — мяч ушёл мимо показанной точки '+JSON.stringify(rows[name]));
      check(at && (side ? at.off*side > .2 : at.bow < .2), name+' — изгиб не повторяет палец '+JSON.stringify(rows[name]));
    }
    // Стрелка, которой целились, мяч дальше не ведёт. Новое нажатие докручивает.
    const bend = (plan, aimed = true) => {
      setup();
      away.keeper.reset(-40, 20, Math.PI/2);
      shot('keys', true); key('ArrowDown', aimed); tick(20); shot('keys', false); tick(1);
      let z = 0;
      for (let i = 0; i < 70 && ball.mesh.position.x < edge-.6; i++) {
        if (plan[i] !== undefined) key('ArrowDown', plan[i]);
        tick(1);
        z = ball.mesh.position.z;
      }
      key('ArrowDown', false);
      return z;
    };
    const free = bend({ 0: false }), kept = bend({}), again = bend({ 3: false, 6: true });
    rows.aim = { free, kept, again };
    check(Math.abs(kept-free) < .05, 'удержанная стрелка увела мяч '+(kept-free));
    check(again-free > .3, 'нет докрутки новым нажатием '+(again-free));
    // Удар без прицела стрелку не держит, поэтому докручивает уже первое нажатие.
    const calm = bend({}, false), late = bend({ 3: true }, false);
    rows.calm = { calm, late };
    check(late-calm > .3, 'после удара без прицела нет докрутки '+(late-calm));
    // Чужой удар на стрелки не отзывается.
    setup();
    const foe = away.players[9];
    foe.reset(0, 6, -Math.PI/2);
    ball.mesh.position.set(-.5, C.ball.radius, 6);
    foe.aiKick(ball, { x: -1, z: 0 }, 26, 5, 0, 'instep');
    key('ArrowDown', true); tick(14); key('ArrowDown', false);
    rows.foe = ball.spin;
    check(ball.spin === 0 && ball.mesh.position.x < -4, 'стик гнёт удар соперника '+ball.spin);
    // Мяч ещё катится к ноге: заказ меняется целиком, вместе с силой и высотой.
    const roll = low => {
      const p = setup(18, 3.4, -8), before = m.stats.shot[0];
      matchRandom.next = () => .5; // без ошибки исполнения: сравниваем сами заказы
      shot('keys', true); tick(8); shot('keys', false); tick(3);
      if (m.stats.shot[0] !== before) throw Error('Мяч ушёл раньше второго нажатия');
      if (low) { shot('keys', true); tick(2); shot('keys', false); }
      for (let i = 0; i < 60 && m.stats.shot[0] === before; i++) tick(1);
      if (m.stats.shot[0] === before) throw Error('Удар по катящемуся мячу не вышел');
      return { speed: ball.vel.length(), top: ball.top, ...arrive(), p };
    };
    const usual = roll(false), ground = roll(true);
    rows.rolling = { usual: [usual.speed, usual.y], low: [ground.speed, ground.y] };
    check(ground.speed > usual.speed*1.03 && ground.y < usual.y*.75, 'низкий по катящемуся мячу '+JSON.stringify(rows.rolling));
  } finally {
    if (old) Object.defineProperty(navigator, 'getGamepads', old); else delete navigator.getGamepads;
    input.clear();
    input.suspended = blocked;
    matchRandom.next = prev;
  }
  if (fail.length) throw Error(fail.join('\n')+'\n'+JSON.stringify(rows));
  return rows;
}
