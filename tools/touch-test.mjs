// Механика планшета без браузера. Запуск из корня — node --test tools/touch-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { stickMotion, buttonHit, flickFor, clampPad, isIPad } from '../src/touch.js';
import { pressMove } from '../src/ground.js';

test('Планшет Apple узнаётся в мобильном и настольном режимах Safari', () => {
  assert.ok(isIPad({ platform: 'iPad', userAgent: 'Mozilla/5.0 (iPad; CPU OS 16)' }));
  assert.ok(isIPad({ platform: '', userAgent: 'Mozilla/5.0 (iPad; CPU OS 18)' }));
  assert.ok(isIPad({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 }));
  assert.ok(!isIPad({ platform: 'MacIntel', maxTouchPoints: 0 }));
  assert.ok(!isIPad({ platform: 'iPhone', userAgent: 'iPhone', maxTouchPoints: 5 }));
  assert.ok(!isIPad({ platform: 'Linux armv8l', userAgent: 'Android', maxTouchPoints: 10 }));
  assert.ok(!isIPad({ platform: 'Win32', maxTouchPoints: 10 }));
});

test('Стик отсекает дрожание и сохраняет промежуточную скорость', () => {
  const s = { ox: 100, oy: 120, radius: 50 };
  stickMotion(s, 103, 119, false);
  assert.equal(Math.hypot(s.x, s.y), 0);
  stickMotion(s, 125, 120, false);
  assert.ok(s.x > .35 && s.x < .85);
  assert.equal(s.y, 0);
  stickMotion(s, 150, 70, false);
  assert.ok(Math.abs(s.x - Math.SQRT1_2) < 1e-6);
  assert.equal(s.y, -s.x);
});

test('Плавающий стик догоняет палец и не требует возвращаться через пол-экрана', () => {
  const s = { ox: 100, oy: 110, radius: 44 };
  stickMotion(s, 320, 110, true);
  assert.equal(s.x, 1);
  assert.equal(s.ox, 276);
  stickMotion(s, 238, 110, true);
  assert.ok(s.x < -.75);
  stickMotion(s, 130, 72, false);
  assert.equal(s.ox, 276);
  assert.ok(Math.hypot(s.x, s.y) <= 1.000001);
});

test('Палец немного мимо круга выбирает ближайшую кнопку. В центре и на поле нет команды', () => {
  const buttons = [{x: 150, y: 240, r: 44}, {x: 220, y: 170, r: 44}];
  assert.equal(buttonHit(buttons, 183, 205), buttons[0]);
  assert.equal(buttonHit(buttons, 191, 207), buttons[1]);
  assert.equal(buttonHit(buttons, 150, 170), null);
  assert.equal(buttonHit(buttons, 89, 75), null);
});

test('Скольжение с рывка на удар не превращается в финт. Жест вверх зависит от кнопки', () => {
  assert.equal(flickFor('sprint', -54, -53, 86), null);
  assert.equal(flickFor('sprint', 0, -54, 86), 'feint');
  assert.equal(flickFor('pass', 1, -44, 86), 'cross');
  assert.equal(flickFor('through', -5, -40, 86), 'lob');
  assert.equal(flickFor('mark', 8, -48, 86), 'keeper');
  assert.equal(flickFor('pass', 9, -18, 86), null);
  assert.equal(flickFor('pass', 0, -26, 56), 'cross');
  assert.equal(flickFor('press', 0, -120, 86), null);
});

test('ПАС отличает дрожание от короткого смахивания по кругу при любом размере кнопок', () => {
  for(const size of [46,56,80,92,120])for(let n=0;n<16;n++) {
    const x=Math.cos(n*Math.PI/8),y=Math.sin(n*Math.PI/8);
    assert.equal(flickFor('pass',x*10,y*10,size),null);
    assert.equal(flickFor('pass',x*22,y*22,size),'cross');
  }
  assert.equal(flickFor('through',22,0,80),null);
  assert.equal(flickFor('through',60,0,80),'wall');
  assert.equal(flickFor('mark',0,60,80),null);
});

test('Обе руки остаются на своей стороне при повороте и смене размера', () => {
  for (const [w,h,r] of [[1024,768,113],[1180,820,143],[844,390,84],[375,740,72]]) {
    // Координаты отсчитываются от своего угла, в пикселях стекла.
    const p = clampPad(-100, h+100, r, w, h);
    assert.ok(p.x >= r && p.y <= h-r);
    const q = clampPad(w, 0, r, w, h);
    assert.ok(q.x+r <= w/2 && q.y >= r);
  }
});

test('Прессинг бежит к мячу с упреждением, замедляется вблизи и даёт отступить стиком', () => {
  const ball = {mesh:{ position:{x:8, z:0}}, vel:{x:0,z:4}};
  const p = {x:0,z:0}, idle={x:0,z:0};
  const chase = pressMove(p, ball, idle);
  assert.ok(chase.x > .88 && chase.z > 0);
  assert.ok(Math.hypot(chase.x, chase.z) <= 1.00001);
  const retreat = pressMove(p, ball, {x:-1,z:0});
  assert.ok(retreat.x < -.8);
  ball.mesh.position.x = .7;
  ball.vel.z = 0;
  const near = pressMove(p, ball, idle);
  assert.ok(near.x >= 0 && near.x < .4);
});
