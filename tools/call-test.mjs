import test from 'node:test';
import assert from 'node:assert/strict';
import { callCandidate, invitePass } from '../src/pass-call.js';

function setup(side) {
  const field=(x,z)=>({group:{position:{x:side*x,z}},vel:{x:side*3,z:0},rot:side*Math.PI/2});
  const carrier=field(12,2),run=field(22,-3),back=field(42,0),cb=field(26,0);
  const t={side,players:[carrier,run],opponents:[back,cb],line:26,
    runner:run,boxRuns:new Map(),attacking:true};
  for(const p of t.players) p.team=t;
  const m={state:'play',possession:t,toucher:carrier,replay:{elapsed:2},
    ball:{mesh:{position:carrier.group.position}}};
  t.match=m;
  return {m,t,run,back,cb,field,carrier};
}

for(const side of [-1,1]) {
  test('Открытый партнёр просит мяч. Опекун, перехват, офсайд и ложный рывок отменяют жест '+side,()=>{
    const {m,t,run,cb,carrier}=setup(side);
    assert.equal(callCandidate(t,carrier),run);
    cb.group.position={x:side*22,z:-2.6};
    assert.equal(callCandidate(t,carrier),null);
    cb.group.position={x:side*17,z:-.5};
    assert.equal(callCandidate(t,carrier),null);
    cb.group.position={x:side*18,z:15};
    assert.equal(callCandidate(t,carrier),null);
    cb.group.position.x=side*26;
    t.decoy=run;
    assert.equal(callCandidate(t,carrier),null);
    t.decoy=null;
    invitePass(m);
    assert.ok(run.gesture && run.gesture.side===-side);
    const action=run.gesture;
    m.replay.elapsed+=.2;
    invitePass(m);
    assert.equal(run.gesture,action);
  });
}

test('При передаче, переходе мяча и остановке команда не зовёт пас',()=>{
  const {m,t,run}=setup(1);
  t.receiver=run;invitePass(m);
  assert.ok(!run.gesture);
  t.receiver=null;m.possession=null;invitePass(m);
  assert.ok(!run.gesture);
  m.possession=t;m.state='restart';invitePass(m);
  assert.ok(!run.gesture);
});
