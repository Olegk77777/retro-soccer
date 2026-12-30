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
test('шум дождя ровный в обоих каналах, без отдельных звонких капель',()=>{
  for(const rate of [44100,48000]){
    const left=rainBed(rate,0),right=rainBed(rate,1);
    assert.equal(left.length,right.length);
    assert.deepEqual(left,rainBed(rate,0));
    assert.notDeepEqual(left,right);
    for(const channel of [left,right]) {
      // Акцент капли длится несколько миллисекунд. Сравниваем самые
      // громкие 10 мс с уровнем всей петли, в том числе через стык.
      const span=rate/100;
      let sum=0,square=0,peak=0,maxPower=0;
      let windowPower=channel.subarray(-span).reduce((total,s)=>total+s*s,0);
      for(let i=0;i<channel.length;i++) {
        const s=channel[i], prev=channel[(i+channel.length-span)%channel.length];
        sum+=s;square+=s*s;peak=Math.max(peak,Math.abs(s));
        windowPower+=s*s-prev*prev;
        maxPower=Math.max(maxPower,windowPower);
      }
      assert.ok(peak<1 && Math.abs(sum/channel.length)<.002);
      const rms=Math.sqrt(square/channel.length);
      assert.ok(rms>.025 && rms<.22);
      assert.ok(Math.abs(channel.at(-1)-channel[0])<rms*2);
      assert.ok(Math.sqrt(maxPower/span)<rms*1.25,'В фоне дождя выделяется отдельная капля');
    }
  }
});
test('всплеск при контакте с водой затухает',()=>{
  for(const rate of [44100,48000]){
    const water=impact(rate,'splash',1);
    assert.ok(Math.abs(water[0])<1e-6 && Math.abs(water.at(-1))<1e-6);
  }
});
