import { test } from 'node:test';
import assert from 'node:assert/strict';
import { throughWindow } from '../src/ai/shape.js';

for(const side of [-1,1]) {
  test('Пас на свободного перед воротами и риск перехвата '+side,()=>{
    const t={side},b={x:side*25,z:5};
    const good=throughWindow(t,b,side*40,-3,1.06,.69,3.4);
    assert.ok(good>1.2);
    assert.equal(throughWindow(t,b,side*40,-3,1.06,.21,3.4),1);
    assert.equal(throughWindow(t,b,side*40,-3,1.06,.69,.6),1);
    assert.equal(throughWindow(t,b,side*32,-3,1.06,.69,3.4),1);
    assert.equal(throughWindow(t,b,side*40,-3,1.95,.69,3.4),1);
    assert.equal(throughWindow(t,b,side*40,-22,1.06,.69,3.4),1);
  });
}
