import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { chipArc, openChip } from '../src/chip.js';
import { flickFor } from '../src/touch.js';

// Независимо проводим мяч до плоскости створа теми же мелкими шагами,
// что и в Ball.update. После касания скорость задана раз и навсегда.
function trace(d,goal,h=CONFIG.ball.radius) {
  const B=CONFIG.ball;
  let {power:v,lift:w}=goal;
  let x=0,y=h,apex=h,atKeeper=0;
  while(x<d && y>=B.radius && v>.1) {
    w+=B.gravity/60;
    const k=1-Math.min(B.dragK*Math.hypot(v,w)/60,.5);
    v*=k; w*=k;
    const dt=Math.min((d-x)/v,1/60);
    y+=dt*w; x+=dt*v;
    if(x<d-4.5) atKeeper=y;
    apex=Math.max(apex,y);
    if(d-x<1e-5) break;
  }
  return {x,y,apex,atKeeper};
}

test('Парашют идёт над вышедшим вратарём и опускается под перекладину',()=>{
  for (const d of [9,12,16,20,23]) for (const h of [CONFIG.ball.radius,.42]) {
    const path=trace(d,chipArc(d,.5,h),h);
    assert.ok(path.atKeeper>2.48 && path.y>.36 && path.y<1.8,JSON.stringify({d,h,path}));
    assert.ok(path.apex<5.7 && path.apex>2.7);
  }
});

test('Короткий тычок падает до линии, передержка перелетает ворота, с центра не добить',()=>{
  for (const d of [11,16,21]) {
    assert.ok(trace(d,chipArc(d,.15)).x<d-1);
    assert.ok(trace(d,chipArc(d,1.2)).y>CONFIG.goal.height+CONFIG.ball.radius);
  }
  assert.ok(trace(48,chipArc(48,1.3)).x<36);
});

test('Форвард различает далеко вышедшего вратаря, острый угол, плотную опеку и обе стороны',()=>{
  for(const s of [-1,1]) {
    const pos={x:s*38,z:2},keeper={x:s*46,z:1};
    const goal=52.5*s;
    assert.equal(openChip(pos,goal,keeper,false),true);
    assert.equal(openChip(pos,goal,{x:51*s,z:0},false),false);
    assert.equal(openChip(pos,goal,{x:39*s,z:0},false),false);
    assert.equal(openChip({...pos,z:17},goal,keeper,false),false);
    assert.equal(openChip(pos,goal,keeper,true),false);
  }
});

test('Короткий жест вверх по УДАРУ оставляет место для длинного рисунка и ложного удара',()=>{
  assert.equal(flickFor('shot',4,-47,88),'chip');
  assert.equal(flickFor('shot',4,47,88),null);
  assert.equal(flickFor('shot',-75,-47,88),null);
  assert.equal(flickFor('shot',4,-80,88),null);
});
