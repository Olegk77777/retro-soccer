import test from 'node:test';
import assert from 'node:assert/strict';
import { LensRain } from '../src/lens-rain.js';
import { matchRandom } from '../src/match-random.js';

test('За шесть минут дождя капли редкие, оставляют центр свободным и стекают вниз',t=>{
  const game=t.mock.method(matchRandom,'next');
  const lens=new LensRain(1988);
  let last=-100, previous=0, hits=0, frames=0, held=0, active=false;
  const sides=new Set();
  for(let i=0;i<360*60;i++) {
    const time=i/60;
    lens.update(time,16/9);
    const [x,y,r,alpha]=lens.head;
    if(!alpha) {
      if(active)assert.ok(previous>1,'капля вышла за нижний край');
      active=false;
      continue;
    }
    if(!active) {
      assert.ok(time-last>19);
      assert.ok(y<.29);
      hits++;
      last=time;
      active=true;
    } else {
      assert.ok(y>=previous && y-previous<.023);
      if(y===previous && y>.32 && y<.92)held++;
    }
    frames++;
    sides.add(x<.5);
    previous=y;
    assert.ok(Math.abs(x-.5)>.22 && x>.08 && x<.92);
    assert.ok(r>0 && r<.024 && alpha>0 && alpha<=1);
  }
  assert.ok(hits>=9 && hits<=12 && frames<360*60*.16);
  assert.ok(held>60 && sides.size===2);
  assert.equal(game.mock.calls.length,0);
});

test('Положение на стекле определяется временем кадра и не зависит от частоты экрана',()=>{
  const lens=new LensRain(44);
  const at=(t,aspect=16/9)=>{
    lens.update(t,aspect);
    return [...lens.head,...lens.track];
  };
  const frame=at(6.75);
  assert.ok(frame[3]>0);
  assert.deepEqual(at(6.75),frame);
  at(112.5);
  assert.deepEqual(at(6.75),frame);
  const vertical=at(6.75,9/16);
  assert.equal(vertical[1],frame[1]);
  assert.ok(vertical[2]<frame[2]);
  assert.equal(at(-1)[3],0);
  assert.equal(at(0)[3],0);
  assert.equal(at(18)[3],0);
});
