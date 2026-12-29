import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG } from '../src/config.js';
import { sunState, cloudField, sunlightTime } from '../src/solar-cycle.js';
import { roofPlan, roofPoint, lightSources, skyView } from '../src/daylight.js';

const roofs=JSON.parse(readFileSync(new URL('../data/stadiums.json',import.meta.url)));
const duration=CONFIG.match.realMinutes*60;

test('время облаков и солнца возвращается вместе с показанной позой',()=>{
  const replay={elapsed:117,playTime:51,playing:false};
  const m={replay,fixture:{started:12}};
  assert.equal(sunlightTime(m),105);
  const now=sunState('day',sunlightTime(m),'variable',false);
  replay.playing=true;
  assert.equal(sunlightTime(m),39);
  assert.notDeepEqual(sunState('day',sunlightTime(m),'variable',false),now);
  replay.playing=false;
  assert.deepEqual(sunState('day',sunlightTime(m),'variable',false),now);
  assert.equal(sunlightTime(null),0);
});

test('солнце идёт по дуге, мачты плавно подхватывают вечерний матч',()=>{
  const start=sunState('evening',0,'clear',false);
  assert.equal(start.flood,0);
  assert.equal(start.sun,1);
  assert.equal(sunState('night',0,'clear',false).flood,1);
  for(const id of ['morning','day','evening']){
    let before=sunState(id,0,'variable',false);
    for(let t=.25;t<=duration*1.5;t+=.25){
      const state=sunState(id,t,'variable',false);
      for(const k of ['x','z','sun','flood','cover','warm']){
        assert.ok(Number.isFinite(state[k]));
        assert.ok(Math.abs(state[k]-before[k])<.05,k);
      }
      for(const k of ['sun','flood','cover','warm']) assert.ok(state[k]>=0 && state[k]<=1);
      if(id!=='evening')assert.equal(state.flood,0);
      else assert.ok(state.flood>=before.flood);
      before=state;
    }
    assert.ok(Math.abs(before.z-lightSources(id)[0].z)>.3);
    if(id==='evening') assert.equal(before.flood,1);
  }
  const overcast=sunState('day',0,'overcast',false);
  assert.ok(overcast.sun<.1 && overcast.cover>.9);
  assert.ok(sunState('day',0,'clear',true).sun<start.sun);
  assert.deepEqual(sunState('evening',duration,'fixed',false),sunState('evening',0,'fixed',false));
});

test('покров облаков повторяемый и не зависит от порядка рендера',()=>{
  const a=cloudField(128);
  assert.deepEqual(a,cloudField(128));
  assert.equal(a.length,128*128);
  assert.ok(Math.min(...a)<60 && Math.max(...a)>200);
  let jump=0,all=0;
  for(let i=0;i<128;i++) {
    jump+=Math.abs(a[i*128]-a[i*128+127])+Math.abs(a[i]-a[127*128+i]);
    for(let j=1;j<128;j++) all+=Math.abs(a[i*128+j]-a[i*128+j-1]);
  }
  assert.ok(jump/256 < all/(127*128)*2.4);
});

test('каждая крыша имеет свой трёхмерный периметр, высоту и проекцию',()=>{
  const plans=Object.values(roofs).map(roofPlan);
  assert.ok(plans.length>=2);
  const sun=lightSources('evening')[0];
  for(const plan of plans) {
    assert.ok(plan.length>=20);
    assert.ok(Math.max(...plan.map(p=>p.y))-Math.min(...plan.map(p=>p.y))>1);
    for(const p of plan) {
      assert.ok(p.y>16 && p.y<38);
      const a=roofPoint(sun,p.x,p.y,p.z);
      const b=roofPoint(sun,p.x-sun.x*p.y,0,p.z-sun.z*p.y);
      assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<1e-9);
    }
  }
  const front=plans.map(p=>p.filter(v=>v.z>0 && Math.abs(v.x)<10).map(v=>v.z-sun.z*v.y));
  assert.ok(Math.abs(Math.min(...front[0])-Math.min(...front[1]))>4);
});

test('рассеянный свет доходит до бровки с учётом обеих кромок крыши',()=>{
  const S=CONFIG.atmosphere.stands;
  const top=S.height*Math.cos(S.tilt)+3.2;
  const view=(p,x,z)=>skyView(roofPlan(p),x,z,top,p.height+.4);
  for(const p of Object.values(roofs)){
    const mid=view(p,0,0);
    assert.ok(mid>.78 && mid<1);
    assert.ok(view(p,0,33)<mid-.10);
    assert.ok(view(p,0,40)<view(p,0,33));
    assert.ok(Math.abs(view(p,-25,31)-view(p,25,31))<.001);
    const fine={...p,bays:2*p.bays,bendBays:2*p.bendBays};
    assert.ok(Math.abs(view(p,50,32)-view(fine,50,32))<.01);
  }
  assert.ok(view(roofs.stand,52,33)>view(roofs.arc,52,33)+.045);
});
