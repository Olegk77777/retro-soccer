// Бросаем один и тот же мяч по целой траве, по вытоптанной полосе и поперёк борозды.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { PitchDamage, FOOT, SLIDE, STRIKE } from '../src/pitch-damage.js';
import { rollingLoss } from '../src/puddles.js';
import { flightPath, predictGoalPlane } from '../src/ai/steering.js';
import { drive } from '../src/ground.js';
import { matchRandom } from '../src/match-random.js';

const dt=1/60, B=CONFIG.ball, W=CONFIG.weather;
function rain(f) {
  const mode=W.mode,random=matchRandom.next;
  try {
    W.mode='rain';
    matchRandom.next=()=>{throw Error('Газон не должен менять жеребьёвку футбольных решений');};
    f();
  } finally {W.mode=mode;matchRandom.next=random;}
}
function pass(x=11,speed=15) {
  return {mesh:{position:{x,z:0,y:B.radius}},vel:{x:speed,y:0,z:0},spin:0,
    pitchDamage:new PitchDamage(),getPitchWear:()=>.5};
}
function path(b,seconds=.43,step=dt) {
  const points=[];
  flightPath(b,(x,y,z,t,v)=>{points.push({x,y,z,t,v});},seconds,step);
  return points;
}
function trample(d,x=13) {
  for(let i=0;i<26;i++)d.write(d.count,x,0,1,0,.14,FOOT,.22);
}

test('Повторные опоры замедляют пас только под собой. Сброс возвращает исходную траекторию',()=>rain(()=>{
  const b=pass(), d=b.pitchDamage, clean=path(b);
  trample(d,25);
  assert.deepEqual(path(b),clean);
  trample(d);
  const dirty=path(b);
  assert.ok(dirty.at(-1).x<clean.at(-1).x-.08);
  assert.ok(dirty.at(-1).v<clean.at(-1).v*.97);
  assert.equal(d.endAt(0),1);
  assert.deepEqual(path(b),dirty);
  d.reset();
  assert.deepEqual(path(b),clean);
}));

test('Кромка подката даёт один небольшой подскок с обеих сторон, без прибавки скорости',()=>rain(()=>{
  for(const dir of [1,-1]){
    const b=pass(13-2*dir,dir*17), d=b.pitchDamage;
    const clear=path(b);
    d.cut(1,13,0,0,1,.95,SLIDE);
    const ball=path(b);
    const top=Math.max(...ball.map(p=>p.y))-B.radius;
    assert.ok(top>.017 && top<.075,top);
    assert.equal(ball.filter((p,i)=>p.y>B.radius && (!i||ball[i-1].y===B.radius)).length,1);
    assert.equal(ball.at(-1).y,B.radius);
    assert.ok(ball.at(-1).v<=clear.at(-1).v+.02);
    const plane=13+.67*dir, goal=predictGoalPlane(b,plane,1,dir);
    const i=ball.findIndex(p=>(p.x-plane)*dir>=0),a=ball[i-1],c=ball[i];
    const k=(plane-a.x)/(c.x-a.x);
    assert.ok(Math.abs(goal.t-(a.t+k*dt))<1e-7 && Math.abs(goal.y-(a.y+(c.y-a.y)*k))<1e-7);
    assert.deepEqual(path(b),ball);
    assert.equal(d.count,1);
  }
}));

test('Медленный докат, собственный срез за мячом и полёт над кочкой не подбрасывают мяч',()=>rain(()=>{
  const b=pass(12.7,2.5), d=b.pitchDamage;
  d.cut(1,13,0,0,-1,.96,SLIDE);
  assert.ok(path(b).every(p=>p.y===B.radius));
  b.mesh.position.x=11;b.vel.x=24;b.mesh.position.y=1.25;b.vel.y=2;
  const high=path(b);
  d.reset();
  assert.deepEqual(path(b),high);
  b.mesh.position.y=B.radius;b.vel.y=0;
  d.cut(1,10.87,0,1,0,.9,STRIKE);
  assert.ok(path(b).every(p=>p.y===B.radius));
  const hit={};
  assert.equal(rollingLoss(b,11,0,0,0,dt,1,hit),1);
  assert.equal(hit.lift,0);
}));

test('Грязь смягчает приземление. На сухом поле, в снег и туман следы не влияют',()=>rain(()=>{
  const b=pass(12.96,.5);
  b.mesh.position.y=B.radius+.23;b.vel.y=-4;
  const plain=path(b,.19);
  trample(b.pitchDamage);
  const mud=path(b,.19);
  assert.ok(mud.at(-1).y<plain.at(-1).y-.012);
  for(const mode of ['dry','snow','fog']) {
    W.mode=mode;
    const ref=path(b);
    b.pitchDamage.reset();
    assert.deepEqual(path(b),ref);
    trample(b.pitchDamage);
  }
}));

function runner(t,ball=pass()) {
  const m={state:'play',replay:{elapsed:t},ball,teams:[]},team={match:m};
  m.teams.push(team);
  return {team,number:9,homeIdx:5,group:{position:{x:13,y:0,z:0}},vel:{x:8.5,z:0},
    steps:{limbs:[{side:1,onGrass:true,support:{fixed:true,x:13,z:0}}]}};
}
function series(b,change=()=>{},vx=-8,vz=0) {
  let n=0;
  for(let i=1;i<=2400;i++) {
    const p=runner(i*.19,b);
    change(p);
    drive(p,vx,vz,dt,true);
    if(p.slip)n++;
  }
  return n;
}
test('Скользит только опорная бутса в быстром повороте под дождём. В грязи риск выше',()=>rain(()=>{
  const b=pass(), normal=series(b);
  assert.ok(normal>0 && normal<220,normal);
  trample(b.pitchDamage);
  const risky=series(b);
  assert.ok(risky>normal && risky<540,[normal,risky]);
  assert.equal(series(b),risky);
  assert.equal(series(b,()=>{},7,2),0);
  assert.equal(series(b,()=>{},0,0),0);
  for(const f of [p=>p.vel.x=3,p=>p.jumpT=.2,p=>p.isKeeper=true,p=>p.downT=.2,
    p=>p.tackleT=.1,p=>p.steps.limbs[0].onGrass=false,p=>p.team.match.state='restart',
    p=>p.team.match.replay.playing=true,p=>p.team.match.inCut=true])
    assert.equal(series(b,f),0,f.toString());
  for(const mode of ['snow','dry','fog']){W.mode=mode;assert.equal(series(b),0);}
}));

test('Бутса едет по инерции, затем возвращается управление. За один поворот нет второго срыва',()=>rain(()=>{
  let p;
  for(let i=1;i<1800 && !p?.slip;i++){p=runner(i*dt);drive(p,-8,0,dt,true);}
  assert.ok(p.slip && p.vel.x>8.25);
  const first=p.slip;
  for(let i=0;i<70;i++){
    p.team.match.replay.elapsed+=dt;
    drive(p,-8,0,dt,true);
    assert.ok(!p.slip || p.slip===first);
  }
  assert.ok(!p.slip && p.vel.x<-6.5);
}));

test('Быстрый удар пересекает узкую кромку между шагами. Затопленная кочка остаётся под водой',()=>rain(()=>{
  const b=pass(12.61,34),d=b.pitchDamage,hit={};
  d.cut(0,13,0,0,1,1,SLIDE);
  rollingLoss(b,12.61,0,34,0,dt,1,hit);
  assert.ok(hit.lift>0 && hit.lift<1.2 && !hit.depth);
  d.cut(.5,50,-1,0,1,1,SLIDE);
  b.getPitchWear=()=>1;
  const wet=rollingLoss(b,49.61,-1,34,0,dt,1,hit);
  assert.ok(hit.depth>.98 && !hit.lift && wet<1 && wet>.94);
  assert.equal(rollingLoss(b,49.61,-1,34,0,dt,1,null),wet);
}));

test('Срыв только по команде человека. Повторный поворот во время восстановления безопасен',()=>rain(()=>{
  const b=pass();
  function manual(p,x,z) {
    const m=p.team.match;
    m.controlled=p;
    m.input={move:{x,z}};
  }
  assert.equal(series(b,p=>manual(p,0,0)),0);
  assert.equal(series(b,p=>manual(p,1,0)),0);
  assert.equal(series(b,p=>manual(p,-1,0)),series(b));
  let p;
  for(let i=1;i<1800 && !p?.slip;i++){p=runner(i*dt);drive(p,-8,0,dt,true);}
  assert.ok(p.slip);
  const t=p.team.match.replay.elapsed, until=p.gripUntil;
  assert.equal(until,t+W.slip.cooldown);
  for(let j=1;j<W.slip.cooldown/dt;j++){
    p.team.match.replay.elapsed=t+j*dt;
    if(j*dt<=W.slip.balance) {
      drive(p,-8,0,dt,true);
      continue;
    }
    p.vel.x=8.5;
    drive(p,8.5,0,dt,true);
    drive(p,-8,0,dt,true);
    assert.equal(p.slip,null);
  }
}));
