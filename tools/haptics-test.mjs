import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { Haptics } from '../src/haptics.js';

const H = CONFIG.haptics;
// Подставные моторы: геймпад с двумя моторами и телефон.
function rig(hand, pads = 1) {
  const pad = [], phone = [];
  const actuator = { playEffect(type, o) { assert.equal(type, 'dual-rumble'); pad.push(o); return Promise.reject(Error('занят')); } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    getGamepads: () => [null, ...Array(pads).fill({ connected: true, vibrationActuator: actuator })],
    vibrate: ms => phone.push(ms),
  } });
  return { pad, phone, haptics: new Haptics({ hand }) };
}

test('геймпад дрожит обоими моторами, телефон по-своему, клавиатура молчит', () => {
  const { pad, phone, haptics } = rig('pad');
  assert.ok(haptics.pulse('shot', 1, 0));
  assert.deepEqual(pad[0], { duration: H.moves.shot.ms, strongMagnitude: H.moves.shot.strong, weakMagnitude: H.moves.shot.weak });
  assert.equal(phone.length, 0);
  const hand = rig('touch');
  assert.ok(hand.haptics.pulse('goal', 1, 0));
  assert.deepEqual([hand.pad.length, hand.phone], [0, [H.moves.goal.buzz]]);
  assert.equal(hand.haptics.pulse('over', 1, 5000), false); // замах палец чувствует и без мотора
  assert.equal(rig('keys').haptics.pulse('goal', 1, 0), false);
});

test('сильный толчок перебивает слабый, слабый сильного не обрывает', () => {
  const { pad, haptics } = rig('pad');
  assert.ok(haptics.pulse('pass', 1, 0));
  assert.equal(haptics.pulse('pass', 1, 20), false);
  assert.ok(haptics.pulse('post', 1, 20));
  assert.equal(haptics.pulse('pass', 1, 40), false);
  assert.equal(haptics.pulse('shoulder', 1, 100), false);
  assert.ok(haptics.pulse('goal', 1, 120));
  assert.ok(haptics.pulse('pass', 1, 120+H.moves.goal.ms+H.gap));
  assert.equal(pad.length, 4);
});

test('настройка выключает и смягчает, отсутствие мотора не мешает игре', () => {
  const old = H.level;
  try {
    H.level = 0;
    assert.equal(rig('pad').haptics.pulse('goal', 1, 0), false);
    H.level = .5;
    const { pad, haptics } = rig('pad');
    haptics.pulse('goal', 1, 0);
    assert.equal(pad[0].strongMagnitude, H.moves.goal.strong/2);
  } finally { H.level = old; }
  assert.ok(rig('pad', 0).haptics.pulse('goal', 1, 0));
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  assert.ok(new Haptics({ hand: 'touch' }).pulse('goal', 1, 0));
});
