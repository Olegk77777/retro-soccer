import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { depthAt, rollingLoss, waterLanding } from '../src/puddles.js';
import { KitDirt } from '../src/kit-dirt.js';
import { flightPath, predictGoalPlane } from '../src/ai/steering.js';

const W=CONFIG.weather, old=W.mode;
function wet(fn) {try{W.mode='rain';fn();}finally{W.mode=old;}}
function kick(x,z,speed=16,wear=.5){
  return {mesh:{position:{x,z,y:CONFIG.ball.radius}},vel:{x:speed,y:0,z:0},spin:0,getPitchWear:()=>wear};
}

test('Рельеф воды есть у обоих ворот и в центральном круге. На отметке мяч стоит свободно',()=>{
  assert.ok(depthAt(50,-1,.5)>.6);
  assert.ok(depthAt(-51,-1,.5)>.55);
  assert.ok(depthAt(-.8,1.22,.5)>.18);
  assert.ok(depthAt(0,0,.5)<.035);
  assert.equal(depthAt(13,0,.5),0);
  assert.equal(depthAt(55,2,1),0);
  for(let x=-51;x<52;x+=.327)for(let z=-33;z<33;z+=2.13) {
    const a=depthAt(x,z,0),b=depthAt(x,z,.5),c=depthAt(x,z,1);
    assert.ok(a>=0&&b>=a&&c>=b&&c<=1);
  }
});

test('Вода съедает часть скорости только в дождь. Удар под углом теряет высоту',()=>{
  try{
    for(const mode of ['dry','fog','snow','rain']){
      W.mode=mode;
      const b=kick(50,-1), roll=CONFIG.ball.rollFriction;
      const incident=rollingLoss(b,50,-1,16,0,1/60,roll);
      const impact=waterLanding(b,50,-1,6);
      if(mode==='rain'){
        assert.ok(incident<roll && incident>.96);
        assert.ok(impact>0 && impact<=1);
      }else{
        assert.equal(incident,roll);assert.equal(impact,0);
      }
      assert.equal(rollingLoss(b,13,0,16,0,1/60,roll),roll);
      assert.equal(waterLanding(b,13,0,5),0);
    }
  }finally{W.mode=old;}
});

test('Сопротивление зависит от пройденного пути, а не от частоты экрана',()=>wet(()=>{
  function run(dt,x,z,v,n){
    const b=kick(x,z,v),base=CONFIG.ball.rollFriction**(dt*60);
    let clear=v;
    for(let i=0;i<n;i++){
      clear*=base;
      v*=rollingLoss(b,x,z,v,0,dt,base);
      x+=v*dt;
    }
    return 1-v/clear;
  }
  const a=run(1/60,47,-1.1,23,15);
  assert.ok(a>.036 && a<.175,a);
  assert.ok(Math.abs(run(1/120,47,-1.1,23,30)-a)<.008);
  assert.ok(Math.abs(run(1/30,47,-1.1,23,7)-a)<.018);
  assert.ok(run(1/60,-3,1.2,16,18)>.015);
  assert.equal(run(1/60,11,0,16,18),0);
}));

test('Вратарь прогнозирует воду на пути низкого удара, навес над ней летит свободно',()=>wet(()=>{
  const b=kick(46,-1.1,22),roll=CONFIG.ball.rollFriction;
  const v=predictGoalPlane(b,52);
  let point;
  flightPath(b,(x,y,z,t,s)=>{if(x>=52){point={x,t,s};return true;}},1,1/60);
  assert.ok(point && Math.abs(point.t-v.t)<=1/60 && Math.abs(point.s-v.speed)<.05);
  assert.ok(v.speed<22*roll**(point.t*60)*.97);
  b.mesh.position.y=2;b.vel.y=2;
  const wetShot=predictGoalPlane(b,52);
  W.mode='dry';
  assert.deepEqual(predictGoalPlane(b,52),wetShot);
}));

test('На форме разные стороны и разные игроки. След переживает остановку и возврат по ленте',()=>{
  const dirt=new KitDirt(),a=new Float32Array(12),b=new Float32Array(12);
  dirt.step(a,1,1,.9,.84);
  dirt.show(1.1);
  const start=a.slice();
  assert.ok(a[0]>a[1]&&a[2]>a[3]&&a[0]>a[2]);
  dirt.show(.8);assert.ok(a.every(v=>!v));
  for(let i=0;i<110;i++)dirt.step(a,2+i/5,i%2?1:-1,.92,.93);
  dirt.show(30);
  assert.ok(a[0]>start[0]&&a[2]>start[2]);
  assert.ok(b.every(v=>!v));
  const mid=a.slice();
  dirt.slide(a,31,-.9,.04,-.8,.14,.85,.93,.76);
  dirt.show(32);
  assert.ok(a[5]>a[4] && a[9]>a[8]);
  const fallen=a.slice();
  dirt.show(210);assert.deepEqual(a,fallen);
  dirt.show(30);assert.deepEqual(a,mid);
  const tape=dirt.excerpt(29,34);
  for(let i=0;i<560;i++)dirt.step(a,41+.2*i,1,.85,.91);
  dirt.show(30,tape);assert.deepEqual(a,mid);
  dirt.show(31.1,tape);assert.deepEqual(a,fallen);
  dirt.show(220);assert.ok(a[0]>mid[0] && a.every(q=>q>=0&&q<=1));
  dirt.reset();assert.ok(a.every(q=>!q));
  dirt.show(31.1,tape);assert.deepEqual(a,fallen);
  dirt.show(44);assert.ok(a.every(q=>!q));
});
