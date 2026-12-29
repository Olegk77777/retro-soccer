import test from 'node:test';
import assert from 'node:assert/strict';
import { Fitness } from '../src/fitness.js';
import { CONFIG } from '../src/config.js';
import { leadForRun } from '../src/ai/shape.js';

function run(f,seconds,speed=8.9,boost=1,minutes=6,rate=60) {
  for (let i=0;i<seconds*rate;i++) f.step(1/rate,speed,boost,minutes);
}

test('разгон свежего игрока, длинный спринт, передышка и перерыв',()=>{
  const f=new Fitness();
  run(f,2);
  assert.equal(f.pace(1),1);
  run(f,7);
  assert.ok(f.pace(1)<.9 && f.pace(1)>.75);
  assert.ok(f.pace(0)>.98);
  const condition=f.condition;
  run(f,10,0,0);
  assert.equal(f.reserve,1);
  assert.equal(f.condition,condition);
  run(f,48);
  const before=f.condition;
  f.half();
  assert.ok(f.condition>before && f.condition<1);
  assert.equal(f.reserve,1);
  f.reset();
  assert.deepEqual(f,new Fitness());
});
test('одинаковая нагрузка за игровой тайм в коротком и длинном матче',()=>{
  const a=new Fitness(), b=new Fitness();
  run(a,120,5,0,4,30);
  run(b,480,5,0,16);
  assert.ok(Math.abs(a.condition-b.condition)<.005);
  assert.ok(a.condition>.8 && a.condition<.97);
  assert.equal(a.reserve,1);
  assert.equal(b.reserve,1);
});
test('пас на ход учитывает, что уставший адресат не догонит длинный мяч',()=>{
  const f=new Fitness(), mate={fitness:f,vel:{x:3,z:0}};
  const d=leadForRun(mate,1,0,1);
  run(f,25);
  assert.ok(leadForRun(mate,1,0,1)<d-.5);
});
test('кнопка рывка без движения ничего не тратит, полная нагрузка не выключает футболиста',()=>{
  const f=new Fitness();
  run(f,60,0,1);
  assert.equal(f.condition,1);
  assert.equal(f.reserve,1);
  run(f,370);
  assert.ok(f.condition>=0 && f.reserve===0);
  assert.ok(f.pace(1)*CONFIG.player.sprintFactor>f.pace(0));
  assert.ok(f.acceleration>.77);
  assert.ok(f.load<=1 && f.load>.8);
});
