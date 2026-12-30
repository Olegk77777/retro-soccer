// Рывок с мячом: сила толчка, ранний манёвр и остановка. node --test tools/sprint-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { rollPush, turnShare, turnStep, touchIn } from '../src/ground.js';

const P = CONFIG.player, dt = 1/60;
const body = (vx = 8.6, vz = 0) => ({group:{position:{x:0,z:0}}, vel:{x:vx,z:vz}, keptTouch:true, ability:{turn:1}});
const ball = (x, vx) => ({mesh:{position:{x,y:.15,z:0}}, vel:{x:vx,z:0}});
const damp = () => Math.exp(-P.ground.drag*dt);

test('Толчок на рывке возвращает мяч к ноге через заданное время на любом покрытии', () => {
  const before = CONFIG.weather.mode;
  try {
    for (const mode of ['dry', 'rain', 'snow', 'fog']) for (const time of [P.sprintTouchTime, P.knock.time]) {
      CONFIG.weather.mode = mode;
      let v = rollPush(8.6, time), gap = 0, far = 0;
      const step = 1/2400;
      for (let t = 0; t < time; t += step) {
        gap += (v - 8.6)*step;
        v *= Math.exp(-P.ground.drag*step);
        far = Math.max(far, gap);
      }
      assert.ok(Math.abs(gap) < .02, mode+' '+time+' '+gap);
      assert.ok(time === P.knock.time ? far > .7 : far < .25, 'вынос '+far);
    }
  } finally { CONFIG.weather.mode = before; }
});

test('Ранний поворот не отпускает мяч от бутсы ни в одной фазе касания', () => {
  for (const stop of [true, false]) for (let wait = 0; wait <= P.ground.recoverTouch; wait += dt/2) for (const x of [.6, .75, .9, 1]) {
    const p = body(), b = ball(x, 9.9), move = stop ? {x:0,z:0} : {x:Math.SQRT1_2,z:-Math.SQRT1_2};
    let left = wait, moved = false;
    for (let n = 0; n < 20; n++) {
      const share = turnShare(p, b, move, left, dt);
      assert.ok(share >= 0 && share <= 1);
      if (share > 0) {
        const d = turnStep(p, move, P.ground.brake*share*dt);
        p.vel.x += d.x; p.vel.z += d.z;
        moved = true;
      }
      p.group.position.x += p.vel.x*dt; p.group.position.z += p.vel.z*dt;
      left -= dt;
      const o = p.group.position, m = b.mesh.position;
      if (left <= 1e-6) {
        if (moved) assert.ok(Math.hypot(m.x-o.x, m.z-o.z) <= P.stickyRadius, [stop, wait, x].join(' '));
        break;
      }
      b.vel.x *= damp(); m.x += b.vel.x*dt;
    }
  }
});

test('После возврата ноги манёвр начинается в полную силу, дальний мяч сначала догоняют', () => {
  const stop = {x:0,z:0};
  assert.equal(turnShare(body(), ball(1, 9), stop, 0, dt), 1);
  assert.equal(turnShare(body(), ball(1.6, 9), stop, 0, dt), 0);
  const partial = turnShare(body(), ball(1.02, 9.9), stop, .1, dt);
  assert.ok(partial > 0 && partial < 1, String(partial));
});

test('Отпущенный стик сокращает ожидание касания, прямая его не сокращает', () => {
  const p = {...body(), touchPeriod:P.sprintTouchInterval, touchCd:P.sprintTouchInterval-.12, touchSpeed:8.6};
  const m = {controlled:p, input:{move:{x:0,z:0}}};
  p.team = {match:m};
  assert.equal(touchIn(p, ball(.8, 9), 1, 0), 0);
  m.input.move = {x:1,z:0};
  assert.ok(touchIn(p, ball(.8, 9), 1, 0) > .1);
  m.input.move = {x:0,z:1};
  assert.equal(touchIn(p, ball(.8, 9), 0, 1), 0);
});
