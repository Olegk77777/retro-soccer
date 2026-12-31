// Пролёт до плоскости ворот с обеих сторон. После удара задаём только
// силы из модели мяча. Точки прицела в вычислениях полёта больше нет.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { shotLaunch } from '../src/free-kick.js';

function fly(x, start, speed, spin, strike) {
  let top=strike.top;
  const B=CONFIG.ball,dt=1/60;
  let sx=0,y=start,z=0, vx=strike.x*speed, vz=strike.z*speed, vy=strike.lift;
  let midpoint=0;
  for(let i=0;i<240;i++) {
    vy+=B.gravity*dt;
    const w=1-B.dragK*Math.sqrt(vx*vx+vy*vy+vz*vz)*dt;
    const a=Math.abs(spin)>.01 ? spin*B.magnus*dt : 0;
    [vx,vz]=[w*(vx-a*vz),w*(vz+a*vx)]; vy*=w;
    // Накат поворачивает скорость вниз в вертикальной плоскости полёта.
    const flat=Math.hypot(vx,vz),dip=top*B.magnus*dt,k=1+vy*dip/flat;
    vy-=flat*dip; vx*=k; vz*=k; top*=B.spinDecay;
    spin*=B.spinDecay;
    const t=Math.min(dt,(x-sx)/vx);
    sx+=vx*t; y+=vy*t; z+=vz*t;
    if(t<dt || Math.abs(x-sx)<1e-6) return {y,z,midpoint};
    if(Math.abs(sx/x-.5)<.025) midpoint=z;
  }
  throw Error('Мяч не долетел');
}

for(const s of [-1,1]) test('Прицел учитывает воздушную дугу и обе ноги, створ '+s,()=>{
  for(const d of [7,14,22,28]) for(const spin of [-5,-1.25,0,1.25]) for(const top of [0,CONFIG.shot.top,2.2]) {
    const s0=.17, x=s*d, speed=19+.33*d, z=2.73, y=1.17;
    const v=shotLaunch(x,z,speed,spin,y,s0,top);
    const hit=fly(x,s0,speed,spin,v);
    assert.ok(Math.abs(hit.y-y)<.026,JSON.stringify({d,spin,v,hit}));
    assert.ok(Math.abs(hit.z-z)<.025,JSON.stringify({d,spin,v,hit}));
    assert.ok(Math.abs(Math.hypot(v.x,v.z)-1)<1e-10);
    if(d>20&&spin) assert.ok(s*spin*(hit.midpoint-z/2)<-.06);
  }
});
