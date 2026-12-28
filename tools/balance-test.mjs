// Чистый расчёт опоры. В игре те же проверки по костям — checkCuts / checkStride.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Support, FieldBalance } from '../src/balance.js';

const player = () => ({
  rot: 0, vel: {x:0,z:0}, group:{position:{x:0,z:0}},
  model:{scale:{x:1.23,z:1.23}},
  team:{opponents:[], match:{state:'play',ball:{mesh:{position:{x:0,z:2}}}}},
});

test('шип остаётся на месте при повороте и смещении корпуса',()=>{
  const pose = new Support(), p=player();
  const foot={x:-.14,y:.085,z:.1};
  pose.place(p,foot,0,1,0,0);
  const x=foot.x*1.23,z=foot.z*1.23;
  const a=.14,s=Math.sin(a),c=Math.cos(a);
  p.rot=a;
  p.group.position.x+=.04;
  p.group.position.z+=.06;
  const yaw=pose.place(p,foot,s,c,0,0);
  assert.ok(Math.abs(foot.x*1.23*c+foot.z*1.23*s+.04-x)<1e-6);
  assert.ok(Math.abs(foot.z*1.23*c-foot.x*1.23*s+.06-z)<1e-6);
  assert.ok(Math.abs(a+yaw)<1e-6);
});

test('после разгрузки, телепорта и сброса шаг не тянет к старому следу',()=>{
  const pose=new Support(), p=player();
  const next=(x,u=0)=>{
    const v={x,y:u ? .23 : .085,z:.1};
    pose.place(p,v,0,1,0,u);
    return v.x;
  };
  next(.18);
  p.group.position.x+=.06;
  assert.ok(next(.18)<.18);
  assert.equal(next(.23,.7),.23);
  assert.equal(next(.17),.17);
  p.group.position.z=18;
  assert.equal(next(.24),.24);
  pose.reset();
  assert.equal(next(.15),.15);
});

test('после быстрого разворота носок успевает вернуться по ходу маха',()=>{
  const pose=new Support(), p=player();
  const at=(u)=>pose.place(p,{x:.12,y:u ? .23 : .085,z:0},Math.sin(p.rot),Math.cos(p.rot),0,u);
  at(0);
  for(let i=0;i<4;i++){
    p.rot+=.12;
    at(0);
  }
  assert.ok(pose.yaw<-.25);
  for (let i=0;i<5;i++) at(.35+i*.05);
  assert.ok(Math.abs(pose.yaw)<1e-6);
});

test('смена направления нагружает разные стороны, отпускание гасит импульс',()=>{
  for(const sign of [-1,1]){
    const m=new FieldBalance(),p=player();
    for(let i=0;i<9;i++){
      p.vel.x+=sign*.25;
      m.update(p,1/60,Math.abs(p.vel.x),0,1);
    }
    assert.ok(sign*m.cut>.45 && Math.abs(m.cut)<=1);
    for(let i=0;i<75;i++)m.update(p,1/60,Math.abs(p.vel.x),0,1);
    assert.ok(Math.abs(m.cut)<.001);
    m.reset();
    assert.equal(m.cut,0);
  }
});

test('при опеке защитник садится ниже, при защите мяча реагирует на сторону соперника',()=>{
  const m=new FieldBalance(),p=player();
  p.guarding=true;
  for(let i=0;i<30;i++)m.update(p,1/60,0,0,1);
  assert.ok(m.mark>.8);
  p.guarding=false;
  p.isToucher=true;
  const q=player();
  p.team.opponents.push(q);
  for(const x of [-.8,.8]){
    q.group.position.x=x;
    for(let i=0;i<36;i++)m.update(p,1/60,0,0,1);
    assert.ok(x*m.shield>.35);
  }
  assert.ok(m.mark<.01);
  assert.deepEqual(p.vel,{x:0,z:0});
  assert.deepEqual(p.group.position,{x:0,z:0});
});
