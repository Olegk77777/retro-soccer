import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { passTime,passPower,rollLambda } from '../src/ai/steering.js';
import { rainBed, impact } from '../src/field-sound.js';

test('передача по сырому газону скользит дальше, прицел и отскок возвращаются без перезагрузки',()=>{
  const W=CONFIG.weather, B=CONFIG.ball;
  const pass=()=>({power:passPower(17,6), time:passTime(17,20), roll:B.rollFriction, bounce:B.bounce});
  const dry=pass();
  try {
    W.wet=true;
    const wet=pass();
    assert.ok(wet.power<dry.power && wet.time<dry.time);
    assert.ok(wet.roll>dry.roll && wet.bounce<dry.bounce);
    assert.equal(rollLambda(),CONFIG.player.ground.drag);
    for(const dist of [4,12,22]) {
      const v=passPower(dist,5);
      const t=passTime(dist,v);
      const arrival=v*B.rollFriction**(60*t);
      assert.ok(Math.abs(arrival-5)<1e-8);
    }
  } finally {W.wet=false;}
  assert.deepEqual(pass(),dry);
});
test('дождь на крыше повторяем, стерео отличается, всплеск затухает',()=>{
  for(const rate of [44100,48000]){
    const left=rainBed(rate,0),right=rainBed(rate,1);
    assert.equal(left.length,right.length);
    assert.deepEqual(left,rainBed(rate,0));
    assert.notDeepEqual(left,right);
    let sum=0,square=0,peak=0;
    for(const s of left) {
      sum+=s;square+=s*s;peak=Math.max(peak,Math.abs(s));
    }
    assert.ok(peak<1 && Math.abs(sum/left.length)<.002);
    const rms=Math.sqrt(square/left.length);
    assert.ok(rms>.025 && rms<.22);
    assert.ok(Math.abs(left.at(-1)-left[0])<rms*2);
    const water=impact(rate,'splash',1);
    assert.ok(Math.abs(water[0])<1e-6 && Math.abs(water.at(-1))<1e-6);
  }
});
