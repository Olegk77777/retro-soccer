// Ночной свет без видеокарты: карта четырёх мачт и область карты теней.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {PerspectiveCamera} from '../vendor/three.core.js';
import {CONFIG as C} from '../src/config.js';

registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {floodPhotometry,floodRig,FloodShadows}=await import('../src/floodlight.js');
const W=88,H=70,map=floodPhotometry(W,H),box=[154,122];
const at=(x,z)=>{
  const i=Math.floor((x/box[0]+.5)*W),j=Math.floor((z/box[1]+.5)*H);
  return Array.from(map.subarray(4*(j*W+i),4*(j*W+i)+4));
};
const level=C.atmosphere.floods.level, total=v=>v.reduce((s,e,i)=>s+e*level[i],0);

test('Каждая мачта светит на всё поле и нигде не даёт пересвета у своей опоры',()=>{
  assert.ok(map.every(e=>Number.isFinite(e) && e>0 && e<4));
  for(let k=0;k<4;k++) {
    let sum=0,n=0;
    for(let j=0;j<H;j++)for(let i=0;i<W;i++) {
      const x=((i+.5)/W-.5)*box[0],z=((j+.5)/H-.5)*box[1];
      if(Math.abs(x)<=C.field.length/2 && Math.abs(z)<=C.field.width/2) { sum+=map[4*(j*W+i)+k];n++; }
    }
    assert.ok(sum/n>.8 && sum/n<=1.001,'мачта '+k+': '+sum/n);
  }
});

test('Поле освещено пятнами, но мяч виден в любом углу',()=>{
  const X=C.field.length/2-1,Z=C.field.width/2-1,spots=[];
  for(let x=-X;x<=X;x+=X/9)for(let z=-Z;z<=Z;z+=Z/7)spots.push(total(at(x,z)));
  const lo=Math.min(...spots),hi=Math.max(...spots),mean=spots.reduce((a,b)=>a+b)/spots.length;
  assert.ok(hi/lo>1.35,'ровный свет выглядит плоским: '+hi/lo);
  // На экране 0,45 освещённости — это около 0,7 яркости средней части.
  assert.ok(lo/mean>.44,'тёмный угол: '+lo/mean);
});

test('У обеих команд почти одинаковый свет перед воротами',()=>{
  // Порядок мачт (−X,−Z), (−X,+Z), (+X,−Z), (+X,+Z).
  for(const [x,z] of [[31,12],[7,-25],[48,3]]) {
    const [a,b]=[at(x,z),at(-x,z)];
    [2,3,0,1].forEach((k,i)=>assert.ok(Math.abs(a[i]-b[k])<.1,a+' / '+b));
    assert.ok(Math.abs(total(a)-total(b))<.12,total(a)+' / '+total(b));
  }
});

test('Карта теней накрывает видимое поле у высокой и у низкой камеры',()=>{
  const box=floodRig.uShadeBox.value, inside=(x,z)=>Math.max(Math.abs((x-box.x)*box.z),Math.abs((z-box.y)*box.w))<=.88;
  const fit=(pos,look,fov)=>{
    const cam=new PerspectiveCamera(fov,16/9,.1,400);
    cam.position.set(...pos); cam.lookAt(...look); cam.updateMatrixWorld();
    const self={target:{width:2048,height:1536},uniforms:{uRegion:{value:{set(){}}},uTexel:{value:0}}};
    return FloodShadows.prototype.fit.call(self,cam) && self.uniforms.uTexel.value;
  };
  assert.ok(fit([0,27,55],[8,0,0],25)); assert.ok(inside(8,0));
  const near=fit([2,1.2,6],[0,1,0],28); assert.ok(inside(0,0));
  assert.ok(near<.05,'вблизи тень резче пяти сантиметров: '+near);
  assert.equal(fit([0,20,0],[0,60,-60],30),false,'в небе карта не нужна');
});
