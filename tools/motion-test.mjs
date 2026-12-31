import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

// В игре three подставляет карта импортов страницы.
registerHooks({ resolve(id, ctx, next) {
  return id === 'three' ? { url: new URL('../vendor/three.module.js', import.meta.url).href, shortCircuit: true }
    : next(id, ctx);
} });
const { CONFIG } = await import('../src/config.js');
const { swingAt, passBall } = await import('../src/backswing.js');
const { gaitOf } = await import('../src/gait.js');
const { Footwork } = await import('../src/footwork.js');
const { Header } = await import('../src/duel-motion.js');
const { StrikeMotion } = await import('../src/strike-motion.js');
const { FirstTouch } = await import('../src/inside-foot.js');
const { Vector3 } = await import('three');

test('замах в записи: бедро уходит назад, голень складывается и догоняет мяч', () => {
  const { keys, time } = CONFIG.replay.backswing;
  let back = 9, knee = 0, last = null, jump = 0;
  for (let t = time; t >= -1e-9; t -= 1 / 240) {
    const [hip, bend] = swingAt(keys, Math.max(0, t));
    if (hip < back) back = hip;
    knee = Math.max(knee, bend);
    if (last) jump = Math.max(jump, Math.abs(hip - last[0]), Math.abs(bend - last[1]));
    last = [hip, bend];
  }
  assert.ok(back < -.42 && back > -.56, 'бедро ' + back);
  assert.ok(knee > 1.75 && knee < 2.05, 'колено ' + knee);
  assert.ok(jump < .09, 'рывок между подкадрами ' + jump);
  for (const [t, hip, bend] of keys) {
    const at = swingAt(keys, t);
    assert.ok(Math.abs(at[0] - hip) < 1e-9 && Math.abs(at[1] - bend) < 1e-9, 'ключ ' + t);
  }
});

test('опора в записи обходит мяч, который катится мимо', () => {
  const { gap } = CONFIG.replay.backswing, ball = [0, .15, 0];
  const near = (at, turn) => {
    let least = 9;
    for (let k = -.03; k <= .2001; k += .005)
      least = Math.min(least, Math.hypot(at.x + Math.sin(turn) * k, at.y - ball[1], at.z + Math.cos(turn) * k));
    return least;
  };
  for (const turn of [0, .6, -2.1]) for (let a = 0; a < 6.3; a += .35) for (const d of [0, .05, .12, .3]) {
    const from = new Vector3(d * Math.sin(a), .06, d * Math.cos(a)), was = near(from, turn);
    const at = passBall(from.clone(), turn, ball, gap);
    if (was >= gap) assert.ok(at.equals(from), 'мяч далеко, а бутса сдвинулась');
    else assert.ok(near(at, turn) > gap - .012, `бутса в мяче: ${near(at, turn)} при ${turn} ${a} ${d}`);
    assert.ok(at.distanceTo(from) < gap + .01 && at.y === from.y);
  }
  // Летящая выше мяча бутса никого не задевает.
  assert.ok(passBall(new Vector3(0, .4, 0), 0, ball, gap).equals(new Vector3(0, .4, 0)));
});

test('после клипа или падения шаг не помнит, где бутсы стояли до него', () => {
  const m = new StrikeMotion(), p = { group: { position: new Vector3(), rotation: { y: 0 } }, model: { scale: new Vector3(1, 1, 1) } };
  const leg = { side: 1 }, down = new Vector3(0, -1, 0);
  for (let i = 0; i < 2; i++) m.record(p, leg, new Vector3(0, .9, 0), down, .8, 0, 0, 0, 1);
  assert.ok(m.feet[0].valid && m.previous[0].valid);
  m.lose();
  assert.ok([...m.feet, ...m.previous].every(f => !f.valid));
});

test('походка узнаётся: у игрока всегда одна, у команды разная, в пределах манеры', () => {
  const G = CONFIG.player.stride.manner, look = (name, height = 181, build = 1) => ({ name, height, build });
  assert.deepEqual(gaitOf(look('РОЛАНДО'), { speed: 1 }), gaitOf(look('РОЛАНДО'), { speed: 1 }));
  assert.deepEqual(gaitOf(null, null), { ability: null, arms: 1, elbow: 0, hands: 0, roll: 1, knee: 1, lean: 0, chin: 0, width: 0, toes: 0 });
  const team = 'АБВГДЕЖЗИКЛМНОПРСТУФ'.split('').map((c, i) => gaitOf(look(c + 'ОВ', 168 + i * 1.5, .9 + i * .012), { speed: 1 }));
  for (const key of ['arms', 'knee', 'roll', 'elbow', 'hands', 'lean', 'chin', 'width', 'toes']) {
    const all = team.map(g => g[key]), mid = ['arms', 'knee', 'roll'].includes(key) ? 1 : 0;
    assert.ok(all.every(v => Math.abs(v - mid) <= G[key] + 1e-9), key);
    assert.ok(Math.max(...all) - Math.min(...all) > G[key] * .8, 'все одинаковы: ' + key);
  }
  const heavy = [], light = [];
  for (let i = 0; i < 40; i++) {
    heavy.push(gaitOf(look('З' + i, 192, 1.12), { speed: 1 }));
    light.push(gaitOf(look('З' + i, 170, .92), { speed: 1 }));
  }
  const mean = (list, key) => list.reduce((s, g) => s + g[key], 0) / list.length;
  assert.ok(mean(heavy, 'elbow') > mean(light, 'elbow') + .03 && mean(heavy, 'knee') < mean(light, 'knee') - .03);
});

test('под приём бегущий меняет частоту шага: к мячу приходит летящая нога', () => {
  const N = CONFIG.player.stride.inside;
  for (const dueX of [-.35, 0, .35]) for (let phase = 0; phase < 1; phase += .05) {
    const steps = { due: .45, dueSide: 0, dueX, first: { w: 0, side: 0 }, pace: 1.7, steer: 0 };
    const more = Footwork.prototype.stepTo.call(steps, phase), side = steps.dueSide;
    assert.ok(more >= N.beat[0] && more <= N.beat[1], 'частота ' + more);
    if (dueX) assert.equal(side, Math.sign(dueX), 'дальняя нога');
    // Доля цикла от середины маха рабочей ноги.
    const at = phase + (1.7 + more) * .45 + (side === 1 ? .5 : 1) - N.late;
    const off = Math.abs(at - Math.round(at));
    assert.ok(off < (dueX ? .23 : .1), `мяч ${dueX} фаза ${phase.toFixed(2)}: промах ${off}`);
    // Пока до мяча меньше settle секунд, частота больше не дёргается.
    assert.equal(Footwork.prototype.stepTo.call({ ...steps, due: N.settle / 2, steer: .4 }, phase), .4);
  }
});

test('удар головой на бегу: поза приходит к касанию вместе с клипом, сорванный удар не прыгает', () => {
  const W = CONFIG.player.aerial.contest.whip, dt = 1 / 60;
  const setup = () => {
    const strike = { t: 0, hitAt: .5, clipHit: .967 };
    const p = {
      vel: new Vector3(4, 0, 0), rot: 0, steps: { phase: .1, kick: null }, downT: 0, tackleT: 0, diveT: 0, jumpT: 0,
      oneShot: { time: strike.clipHit - .5, timeScale: 1 }, currentName: 'header', aerialStrike: strike,
      endOneShot() { this.oneShot = null; },
    };
    return { p, strike, head: new Header(p, strike) };
  };
  const step = ({ p, strike, head }) => {
    strike.t += dt;
    const live = head.advance(p, dt);
    if (p.oneShot) p.oneShot.time += dt * p.oneShot.timeScale;
    return live;
  };
  const hit = setup();
  let last = -9;
  while (hit.strike.hitAt - hit.strike.t > dt * 1.5) {
    assert.ok(step(hit));
    assert.ok(hit.head.t > last && hit.head.t <= -W.meet + 1e-9, 'фаза до касания ' + hit.head.t);
    last = hit.head.t;
  }
  hit.p.aerialStrike = null;
  hit.head.finish(hit.p, { vel: new Vector3(0, 0, 16) });
  assert.ok(hit.head.advance(hit.p, dt) && hit.p.oneShot === null);
  assert.ok(hit.head.t - last < 2.6 * dt, 'поза перескочила касание ' + (hit.head.t - last));
  let after = 0;
  while (hit.head.advance(hit.p, dt)) assert.ok(++after < 60);
  assert.ok(after * dt > .2, 'приземление обрезано');

  // Клип ускорился и дошёл до касания раньше прогноза: поза идёт за ним.
  const early = setup();
  early.p.oneShot.time = early.strike.clipHit - .1;
  early.head.advance(early.p, dt);
  assert.ok(Math.abs(early.head.t + W.meet + .1 - dt) < 1e-9);

  const off = setup();
  for (let i = 0; i < 9; i++) step(off);
  off.p.aerialStrike = null;
  let left = 0;
  while (off.head.advance(off.p, dt)) assert.ok(++left < 20 && off.head.t + off.head.takeoff < 0, 'прыжок без мяча');
});

test('таз не проваливается за такт: стойка меняется плавно, качание шага проходит целиком', () => {
  const M = CONFIG.player.stride.momentum, dt = 1 / 60;
  const steps = { seat: null, heave: 0, dt }, go = y => Footwork.prototype.carryHips.call(steps, y);
  let low = 9, was = go(1.1), speed = 0;
  for (let n = 0; n < 40; n++) {
    const y = go(.88), v = (y - was) / dt;
    assert.ok(Math.abs(v - speed) <= M.pull * dt + 1e-9, 'ускорение ' + (v - speed) / dt);
    assert.ok(Math.abs(v) <= M.heave + 1e-9, 'скорость ' + v);
    if (n === 11) assert.ok(y < .9, 'сел вовремя ' + y);
    low = Math.min(low, y);
    was = y;
    speed = v;
  }
  assert.ok(low > .86 && Math.abs(was - .88) < .002, `перелёт ${low}, итог ${was}`);
  // Самый частый бег: таз ходит вверх и вниз на каждом шаге.
  let off = 0;
  for (let n = 0; n < 240; n++) {
    const y = .88 + .03 * Math.sin(2 * Math.PI * 4.6 * n * dt);
    off = Math.max(off, Math.abs(go(y) - y));
  }
  assert.ok(off < .009, 'качание шага срезано на ' + off);
});

test('компьютер передумал бить: нога и руки возвращаются за свой срок', () => {
  const C = CONFIG.player.stride.strike, dt = 1 / 60, m = new StrikeMotion();
  m.timed = true;
  m.weight = 1;
  m.boot.set(-.2, .4, -.5);
  m.ease(1, dt);
  // Решение отменено, подготовка паса просит другую точку стопы.
  m.mix = 1;
  for (let was = m.weight, z = m.boot.z; m.mix; was = m.weight, z = m.boot.z) {
    m.weight = 0;
    m.boot.set(-.1, .1, .3);
    m.ease(was, dt);
    assert.ok(was - m.weight <= dt / C.plant + 1e-9, 'вес упал на ' + (was - m.weight));
    assert.ok(m.boot.z - z < .24, 'стопа прыгнула на ' + (m.boot.z - z));
  }
  assert.ok(m.weight < .12 && Math.abs(m.boot.z - .3) < 1e-9);
});

test('в такт касания компьютер бьёт той ногой, которую занёс', () => {
  const m = new StrikeMotion(), p = { vel: { lengthSq: () => 30 } };
  m.timed = m.passing = true;
  m.side = 1;
  m.weight = 1;
  assert.equal(m.select(p, -1, -.3), 1, 'мяч чуть ушёл вбок');
  assert.equal(m.select(p, -1, -.45), -1, 'дотянуться уже нельзя');
  m.weight = .3;
  assert.equal(m.select(p, -1, -.3), -1, 'нога ещё не занесена');
});

test('игрок довернулся: мяч принимает ближняя нога, но не в последний миг', () => {
  const at = { x: 0, y: .15, z: 6 }, ball = { mesh: { position: at }, vel: new Vector3(0, 0, -15) };
  const p = { rot: 0, vel: new Vector3(), isToucher: false, group: { position: { x: 0, y: 0, z: 0 } },
    model: { scale: { x: 1.2, y: 1.2, z: 1.2 } }, team: { match: { ball, controlled: null } } };
  const steps = { dt: 1 / 60, meetSide: 1 }, first = new FirstTouch();
  first.read(p, steps, .24, .05, .7, 0, 1);
  assert.equal(first.side, 1);
  first.w = .1;
  first.read(p, steps, .2, -.2, .7, 0, 1);
  assert.equal(first.side, 1, 'дрожание точки ногу не меняет');
  first.read(p, steps, .18, -.45, .6, 0, 1);
  assert.equal(first.side, -1);
  assert.equal(steps.meetSide, -1);
  first.w = .7;
  first.read(p, steps, .06, .45, .6, 0, 1);
  assert.equal(first.side, -1, 'стопа уже у мяча');
});
