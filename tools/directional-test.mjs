// Без трёхмерной сцены проверяем приоритет и расстояние на газоне.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {directedSwitch} from '../src/ai/shape.js';

const player=(x,z,flags={})=>({group:{position:{x,z}}, ...flags});
const centre=player(0,0),east={x:1,z:0};
test('Защитник выбирается в сторону жеста, включая диагональ',()=>{
  for(let i=0;i<8;i++) {
    const x=Math.cos(i*Math.PI/4),z=Math.sin(i*Math.PI/4);
    const pick=player(12*x,12*z),near=player(-2*x,-2*z);
    assert.equal(directedSwitch([centre,near,pick],centre,{x,z}),pick);
    assert.equal(directedSwitch([centre,near],centre,{x,z}),null);
  }
});
test('На одной линии выбираем ближнего доступного партнёра',()=>{
  const target=player(9,.45);
  const any=[player(2,0,{isKeeper:true}),player(2,0,{downT:.4}),
    player(4,0,{tackleT:.3}),player(6,0,{slideRecover:true}),
    player(7,0,{ai:{feint:{t:.4}}}),player(22,0),target];
  assert.equal(directedSwitch(any,centre,east),target);
});
test('Точная сторона важнее соседнего, стоящего наискосок',()=>{
  const wanted=player(15,-1),other=player(4,4);
  assert.equal(directedSwitch([other,wanted],centre,east),wanted);
  assert.equal(directedSwitch([other,wanted],centre,{x:.2,z:.23}),other);
});
test('Вне сектора выбор остаётся прежним',()=>{
  assert.equal(directedSwitch([player(2,6),centre],centre,east),null);
  assert.equal(directedSwitch([player(2,6),centre],centre,{x:0,z:0}),null);
});
