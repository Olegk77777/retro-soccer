import {test} from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { PanelSpin } from '../src/ball-spin.js';

const dt=1/60;
test('Оборот при качении, стрелка вращения совпадает с направлением бега',()=>{
  const s=new PanelSpin(),v={x:5,y:0,z:3};
  for(let i=0;i<50;i++)s.advance(dt,v,true,0);
  assert.ok(Math.abs(s.x*CONFIG.ball.closeRadius-v.z)<1e-4);
  assert.ok(Math.abs(s.z*CONFIG.ball.closeRadius+v.x)<1e-4);
  assert.equal(s.y,0);
  for(let i=0;i<40;i++)s.advance(dt,{x:0,y:0,z:0},true,0);
  assert.ok(Math.hypot(s.x,s.y,s.z)<.01);
});
test('Направление вращения в полёте, подкрутка и смена вращения при отскоке',()=>{
  const a=new PanelSpin(),b=new PanelSpin(),v={x:23,y:9,z:0};
  a.launch(v,3);b.launch(v,-3);
  assert.ok(a.z>0 && b.z>0 && a.y<0 && b.y===-a.y);
  for(let i=0;i<80;i++)a.advance(dt,{x:16,y:-7,z:1},false,2);
  assert.ok(a.z>0);
  a.advance(dt,{x:16,y:3,z:0},false,2,7);
  assert.ok(a.z<0);
  assert.deepEqual(v,{x:23,y:9,z:0});
});
test('Даже при сильном ударе за игровой шаг вращение меньше половины оборота',()=>{
  const s=new PanelSpin();
  for(const speed of [0,1,10,20,30,44]) {
    const v={x:speed,y:0,z:-speed*.15};
    s.launch(v,5);
    for(let i=0;i<60;i++) {
      s.advance(dt,v,true,5);
      assert.ok(Number.isFinite(s.x) && Math.hypot(s.x,s.y,s.z)*dt<Math.PI);
    }
  }
});
