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
