import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { chooseConditions, randomConditions, matchClimate, snowCover } from '../src/conditions.js';

const times=Object.keys(CONFIG.atmosphere.lighting.modes);
const weather=['dry','rain','snow','fog'];
test('все шестнадцать сочетаний доступны, при следующей жеребьёвке нет точного повтора',()=>{
  const seen=new Set();
  for(let i=0;i<16;i++) {
    const pick=chooseConditions(null,()=>(i+.4)/16);
    assert.ok(times.includes(pick.light) && weather.includes(pick.weather));
    seen.add(JSON.stringify(pick));
    const next=new Set();
    for(let j=0;j<15;j++) {
      const a=chooseConditions(pick,()=>(j+.4)/15);
      assert.notDeepEqual(a,pick);
      next.add(JSON.stringify(a));
    }
    assert.equal(next.size,15);
  }
  assert.equal(seen.size,16);
});
test('разовая ссылка с указанными условиями имеет приоритет над настройкой',()=>{
  for(const [q,saved,want] of [['','random',true],['','manual',false],['light=night','random',false],
    ['weather=snow','random',false],['conditions=random',null,true],['weather=random',null,true],
    ['conditions=manual','random',false],['light=random&weather=random','manual',true]]) {
    assert.equal(randomConditions(new URLSearchParams(q),saved),want);
  }
});
test('снег на траве нарастает с ходом игры, при перемотке совпадает, мяч тормозит сильнее',()=>{
  const W=CONFIG.weather;
  const minutes=CONFIG.match.realMinutes;
  const start=snowCover(0),middle=snowCover(minutes*30),end=snowCover(minutes*60);
  assert.ok(start>.25 && end>middle && middle>start && end<=1);
  assert.equal(snowCover(minutes*30),middle);
  assert.equal(snowCover(-5),start);
  const old=W.mode;
  try {
    W.mode='snow';
    assert.equal(W.wet,false);
    assert.ok(CONFIG.ball.rollFriction<W.dry.roll && CONFIG.ball.bounce<W.dry.bounce);
    W.mode='fog';
    assert.equal(CONFIG.ball.rollFriction,W.dry.roll);
    W.wet=true;
    assert.equal(W.mode,'rain');
    assert.equal(CONFIG.ball.bounce,W.rain.bounce);
  }finally{W.mode=old}
});
test('снег и густой туман гасят солнце и сохраняют ход времени и включение мачт',()=>{
  for(const mode of weather)for(const light of times)for(const sky of ['clear','variable','fixed','overcast']){
    const a=matchClimate(light,0,sky,mode),b=matchClimate(light,CONFIG.match.realMinutes*60,sky,mode);
    if(mode==='snow'||mode==='fog')assert.ok(a.sun<.16 && b.sun<.16);
    if(light==='evening'&&sky!=='fixed')assert.equal(b.flood,1);
    if(sky==='fixed')assert.deepEqual(a,b);
    assert.ok(Number.isFinite(a.cover + a.warm + a.flood));
  }
});
