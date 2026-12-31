// Шаг полёта мяча и прогнозы на нём. node --test tools/ball-air-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { airStep, bounceTurn, dipTo } from '../src/ball-air.js';
import { predictLanding, flightPath, loftPower, passPower, passTime } from '../src/ai/steering.js';
import { launchHeight, shotLaunch } from '../src/free-kick.js';

const B = CONFIG.ball, dt = 1/60;
const fake = (vel, spin = 0, top = 0) => ({ mesh: { position: { x: 0, y: B.radius, z: 0 } }, vel, spin, top });
const fly = (vel, spin = 0, top = 0, stop = p => p.y < B.radius) => {
  const v = { ...vel }, turn = { spin, top }, p = { x: 0, y: B.radius, z: 0, t: 0, peak: 0 };
  while (p.t < 6) {
    airStep(v, turn, dt);
    p.x += v.x*dt; p.y += v.y*dt; p.z += v.z*dt; p.t += dt;
    p.peak = Math.max(p.peak, p.y);
    if (stop(p)) break;
  }
  return { ...p, v, turn };
};

test('Без наката полёт прежний до последнего бита, с изгибом и без него', () => {
  for (const spin of [0, 1.25, -4.5]) for (const [x, y, z] of [[31, 5, -7], [-12, 11, 3], [24, .4, 0]]) {
    const v = { x, y, z }, turn = { spin, top: 0 };
    let vx = x, vy = y, vz = z, s = spin;
    for (let i = 0; i < 150; i++) {
      airStep(v, turn, dt);
      vy += B.gravity*dt;
      const d = Math.min(B.dragK*Math.sqrt(vx*vx+vy*vy+vz*vz)*dt, .5);
      vx *= 1-d; vy *= 1-d; vz *= 1-d;
      if (Math.abs(s) > .01) {
        const a = -vz*s*B.magnus*dt, b = vx*s*B.magnus*dt;
        vx += a; vz += b;
        s *= Math.pow(B.spinDecay, dt*60);
      }
      assert.deepEqual([v.x, v.y, v.z, turn.spin], [vx, vy, vz, s]);
    }
  }
});

test('Накат сверху опускает мяч раньше, подрезка держит его в воздухе. Скорость вращение не прибавляет', () => {
  for (const z of [0, 9]) {
    const strike = { x: 27, y: 8, z }, [dip, plain, hang] = [1.5, 0, -1.5].map(top => fly(strike, 0, top));
    assert.ok(dip.x < plain.x-1.5 && hang.x > plain.x+1.5, [dip.x, plain.x, hang.x].join(' '));
    assert.ok(dip.peak < plain.peak && hang.peak > plain.peak);
    assert.ok(Math.abs(dip.z/dip.x-z/27) < 1e-9, 'накат не уводит вбок');
  }
  const v = { x: 30, y: 2, z: 4 }, plain = { ...v };
  airStep(v, { spin: 0, top: 3 }, dt);
  airStep(plain, { spin: 0, top: 0 }, dt);
  const speed = q => Math.hypot(q.x, q.y, q.z);
  assert.ok(Math.abs(speed(v)-speed(plain)) < .02);
});

test('Отскок: накат толкает мяч вперёд, подрезка придерживает и не разворачивает', () => {
  const mode = CONFIG.weather.mode;
  try {
    const after = (top, m) => {
      CONFIG.weather.mode = m;
      const v = { x: 12, y: 3, z: 5 }, turn = { spin: 0, top };
      bounceTurn(v, turn);
      assert.ok(Math.abs(v.z/v.x-5/12) < 1e-9 && Math.abs(turn.top) < Math.abs(top) || !top);
      return Math.hypot(v.x, v.z);
    };
    assert.equal(after(0, 'dry'), 13);
    assert.ok(after(1.5, 'dry') > 13.2 && after(-1.5, 'dry') < 12.8);
    assert.ok(after(1.5, 'rain')-13 < after(1.5, 'dry')-13, 'на мокром проскальзывает');
    const slow = { x: .2, y: 1, z: 0 };
    bounceTurn(slow, { spin: 0, top: -4 });
    assert.ok(slow.x >= 0);
  } finally { CONFIG.weather.mode = mode; }
});

test('Прогнозы видят то же вращение, что и мяч', () => {
  for (const top of [-1.6, 0, 1.4]) for (const spin of [0, 2]) {
    const strike = { x: 22, y: 9, z: 6 }, real = fly(strike, spin, top);
    const land = predictLanding(fake(strike, spin, top));
    assert.ok(Math.hypot(land.x-real.x, land.z-real.z) < .8, top+' '+spin+' '+JSON.stringify([land, real]));
    let last = null;
    flightPath(fake(strike, spin, top), (x, y, z, t) => { last = { x, y, z, t }; return t > .9; }, 2, dt);
    const mid = fly(strike, spin, top, p => p.t > .9);
    assert.ok(Math.hypot(last.x-mid.x, last.y-mid.y, last.z-mid.z) < 1e-9);
  }
});

test('Удар, штрафной и подача решают дугу с накатом и приходят в ту же точку', () => {
  for (const top of [-1.6, .8, 1.4, 3]) for (const dist of [9, 18, 27]) {
    const lift = launchHeight(dist, 29, 1.6, .2, top);
    let x = 0, y = .2;
    const v = { x: 29, y: lift, z: 0 }, turn = { spin: 0, top };
    while (x < dist) { airStep(v, turn, dt); const t = Math.min(dt, (dist-x)/v.x); x += v.x*t; y += v.y*t; }
    assert.ok(Math.abs(y-1.6) < .03, [top, dist, y].join(' '));
    const k = shotLaunch(dist, 2, 29, 1.25, 1.6, .2, top);
    assert.ok(Math.abs(Math.hypot(k.x, k.z)-1) < 1e-9 && (top > 0) === (k.lift > shotLaunch(dist, 2, 29, 1.25, 1.6, .2, 0).lift));
    assert.equal(k.top, top);
    const arc = { startY: .2, clear: 2, peak: 0, up: dist, down: dist, top };
    loftPower(dist, .5, 1.7, 4, 45, arc);
    assert.ok(Math.abs(arc.distance-dist) < .01, [top, dist, arc.distance].join(' '));
  }
});

test('Второе нажатие опускает уже летящий удар, не трогая скорость, и не сильнее предела', () => {
  for (const side of [-1, 1]) for (const [dist, lift] of [[16, 7.2], [22, 8.4]]) {
    const ball = fake({ x: side*28, y: lift, z: 3 });
    ball.mesh.position.x = side*(52.5-dist);
    const arrive = top => {
      const v = { ...ball.vel }, turn = { spin: 0, top }, p = { x: ball.mesh.position.x, y: B.radius };
      while ((side*52.5-p.x)*side > 0 && p.y > 0) { airStep(v, turn, dt); p.x += v.x*dt; p.y += v.y*dt; }
      return p.y;
    };
    const before = { ...ball.vel }, top = dipTo(ball, side*52.5, .5);
    assert.deepEqual(ball.vel, before);
    assert.ok(top > .5 && top <= B.top.most);
    assert.ok(arrive(top) < arrive(0)-.45, [dist, top, arrive(0), arrive(top)].join(' '));
    assert.ok(arrive(top) > .3);
  }
});

test('Мяч катится дальше, а пас приходит за прежнее время', () => {
  const mode = CONFIG.weather.mode;
  const roll = v => {
    let x = 0;
    for (; v > CONFIG.ball.stopSpeed; v *= CONFIG.ball.rollFriction) x += v/60;
    return x;
  };
  try {
    CONFIG.weather.mode = 'dry';
    assert.ok(Math.abs(roll(8)-13.6) < .4, roll(8));
    // Время прихода при arrive из помощи человеку. Набрано на прежней, вязкой траве.
    [[10,.78],[15,1.05],[20,1.28],[25,1.47]].forEach(([d,t]) => {
      const got = passTime(d, passPower(d, CONFIG.ai.humanPass.assist.idealArrive));
      assert.ok(Math.abs(got-t) < .035, d+' м за '+got);
    });
    const dry = roll(8);
    CONFIG.weather.mode = 'rain';
    assert.ok(roll(8) > dry);
    CONFIG.weather.mode = 'snow';
    assert.ok(roll(8) < dry);
  } finally {
    CONFIG.weather.mode = mode;
  }
});
