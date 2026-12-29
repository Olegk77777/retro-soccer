import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { PitchDamage, FOOT, SLIDE, STRIKE, LAND } from '../src/pitch-damage.js';
import { matchRandom } from '../src/match-random.js';

const soft={x:.91,y:.36,z:.14}, grass={x:.45,y:0,z:0};
const boot=(d,t,run=7,ground=soft,turn=.2)=>d.foot(t,.1,-.6,run,0,ground,turn,false);
test('Один шаг вратаря на каждое возвращение носка, без дрожания в стойке',()=>{
  const d=new PitchDamage(), leg={};
  assert.equal(d.plant(leg,.2,.02),true);
  for(let i=0;i<100;i++)assert.equal(d.plant(leg,.21+i/60,.024+.011*Math.sin(i)),false);
  assert.equal(d.plant(leg,2,.121),false);
  assert.equal(d.plant(leg,2.12,.018),true);
  assert.equal(d.plant(leg,2.15,.112),false);
  assert.equal(d.plant(leg,2.17,.018),false);
  assert.equal(d.plant({},2.17,.015),true);
});
test('Граница поля, опора, рывок и срыв дернины при повороте',()=>{
  const d=new PitchDamage();
  boot(d,1,0);
  d.cut(1,54,0,1,0,1,STRIKE);
  d.cut(1,0,35,1,0,1,SLIDE);
  assert.equal(d.count,0);
  boot(d,2,1,grass,0);boot(d,3,7,soft,1);
  assert.equal(d.count,2);
  assert.equal(d.data[6],FOOT);
  assert.ok(d.data[3]<d.data[11] && d.data[7]<d.data[15]);
  assert.equal(d.data[4],-1);
  d.cut(4,51,1,0,0,.9,LAND);
  assert.equal(d.count,3);
  assert.ok(d.data.subarray(0,24).every(Number.isFinite));
});
test('Журнал живёт весь матч. Перемотка не пишет новые следы и скрывает будущие',()=>{
  const d=new PitchDamage();
  for(let i=0;i<70000;i++)boot(d,Math.floor(i/3)/30);
  const first=d.data.slice(0,8);
  assert.equal(d.endAt(-1),0);
  assert.equal(d.endAt(2000),70000);
  assert.equal(d.endAt(1/30),6);
  assert.equal(d.endAt(1/30-.001),3);
  assert.equal(d.endAt(212),19083);
  assert.equal(d.count,70000);
  assert.deepEqual(d.data.slice(0,8),first);
  d.reset();
  assert.equal(d.endAt(2000),0);
  assert.equal(d.count,0);
});
test('Износ учитывает длину тайма, один и тот же матч не зависит от частоты показа',()=>{
  const C=CONFIG.match, minutes=C.realMinutes, next=matchRandom.next;
  const run=(mins,fps)=>{
    C.realMinutes=mins;
    const d=new PitchDamage();
    let load=0;
    for(let i=0;i<mins*3;i++){
      boot(d,i*.27,5.4);
      load+=d.data[i*8+3];
      for(let n=0;n<fps;n++)d.endAt(i*.27+.27*n/fps);
    }
    return {load,events:d.data.slice(0,d.count*8)};
  };
  try{
    matchRandom.next=()=>{throw Error('Затронута случайность футбола');};
    const a=run(4,30),b=run(16,30);
    assert.deepEqual(a,run(4,90));
    assert.ok(Math.abs(a.load/b.load-1)<.18);
  }finally{C.realMinutes=minutes;matchRandom.next=next;}
});
