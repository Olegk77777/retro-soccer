import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timedRun} from '../src/ai/shape.js';

function play(s=1) {
  const f={group:{position:{x:s*16,z:3}},facing:{x:s,z:0},ai:{decideCd:.13,onBall:true}};
  const m={opening:6,toucher:f},t={match:m,line:34,side:s,opponents:[]};
  const p={team:t,ai:{},group:{position:{x:s*32,z:4}},ability:{move:.7},vel:{x:4*s,z:0}};
  t.runner=p;t.runnerTarget={x:s*41,z:1};f.team=t;
  return {p,t,m,f,b:{x:16*s,z:3},dir:{x:.95*s,z:-.22}};
}
for(const s of [1,-1]){
  test('Уход в коридор под движение пасующего '+s,()=>{
    const {p,f,b,dir}=play(s);
    f.facing.x=-s;
    assert.equal(timedRun(p,b,dir),null);
    f.facing.x=s;
    f.ai.decideCd=.7;
    assert.equal(timedRun(p,b,dir),null);
    f.ai.decideCd=.14;
    const v=timedRun(p,b,dir);
    assert.ok(v.x*s>.85 && v.z<0);
    assert.ok(Math.hypot(v.x,v.z)<=1.0001);
  });
  test('Партнёр затянул с пасом, возвращаемся перед линией '+s,()=>{
    const {p,m,b,dir}=play(s);
    assert.ok(timedRun(p,b,dir));
    p.group.position.x=s*35.4;
    assert.equal(timedRun(p,b,dir),null);
    p.group.position.x=s*33;m.opening+=.9;
    assert.equal(timedRun(p,b,dir),null);
  });
  test('Можно показать забегание рукой и открыть передачу человеку '+s,()=>{
    const {p,m,f,b,dir}=play(s);
    m.controlled=f;m.input={through:{held:false,charge01:.43}};
    assert.equal(timedRun(p,b,dir),null);
    m.input.through.held=true;
    assert.ok(timedRun(p,b,dir));
  });
  test('Встречающий защитник выигрывает мяч на пути рывка '+s,()=>{
    const {p,t,b,dir}=play(s);
    t.opponents=[{group:{position:{x:34*s,z:3.8}},vel:{x:s*6,z:0}}];
    assert.equal(timedRun(p,b,dir),null);
  });
  test('За спину на своей половине не уходим '+s,()=>{
    const {p,t,b,dir}=play(s);t.line=5;
    assert.equal(timedRun(p,b,dir),null);
  });
}
