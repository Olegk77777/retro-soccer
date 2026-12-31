import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

// В игре three подставляет карта импортов страницы.
registerHooks({ resolve(id, ctx, next) {
  return id === 'three' ? { url: new URL('../vendor/three.module.js', import.meta.url).href, shortCircuit: true }
    : next(id, ctx);
} });
const { CONFIG } = await import('../src/config.js');
const { swingAt } = await import('../src/backswing.js');
const { gaitOf } = await import('../src/gait.js');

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
