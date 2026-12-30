// node --test tools/light-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { lightSources, lightingChoice, roofPlan, roofPoint } from '../src/daylight.js';

const { lighting, roof } = CONFIG.atmosphere;
test('свет из ссылки, ручной выбор и чистый запуск', () => {
  assert.equal(lightingChoice('day','night'), 'day');
  assert.equal(lightingChoice(null,'night'), 'night');
  assert.equal(lightingChoice('toString','evening'), 'evening');
  assert.equal(lightingChoice('bad','__proto__'), lighting.default);
});
test('ночью горят четыре мачты, днём работает только солнце', () => {
  const lamps = lightSources('night');
  assert.equal(lamps.length,4);
  assert.equal(new Set(lamps.map(l=>l.x+','+l.z)).size,4);
  for (const l of lamps) assert.equal(l.y,CONFIG.atmosphere.masts.height);
  for(const id of ['day','evening']) {
    const [sun,...rest] = lightSources(id);
    assert.equal(sun.kind,'sun');
    assert.equal(rest.length,0);
    assert.ok(sun.y > 0);
    // Точка на теле и её тень на траве должны «видеть» одно отверстие в крыше.
    for(const y of [0,.11,1.82,7,18]) {
      const sx = -sun.x/sun.y, sz = -sun.z/sun.y;
      const a = roofPoint(sun,8,y,4), b = roofPoint(sun,8+sx*y,0,4+sz*y);
      assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<1e-10);
    }
  }
});
test('геометрия козырька покрывает овальную чашу без разрывов', () => {
  const plan=roofPlan();
  for (let i=0;i<plan.length;i++) {
    const p=plan[i], q=plan[(i+1)%plan.length];
    assert.ok(Math.hypot(p.x-q.x,p.z-q.z)<10);
    const r=Math.hypot(Math.max(0,Math.abs(p.x)-CONFIG.track.straightHalf),p.z);
    assert.ok(r>=roof.radius-1e-6 && r<=roof.outer-(roof.outer-roof.radius-roof.bow)*roof.sides[p.part][0]+1e-6);
    assert.ok(Math.hypot(p.outerX,p.outerZ)>Math.hypot(p.x,p.z));
  }
  // У центральной трибуны теперь есть арка. Днём тень заходит на
  // ближнюю половину, вечером пересекает центральный круг.
  const edge=plan.filter(p=>p.z>0 && Math.abs(p.x)<30);
  const cut=id=>Math.min(...edge.map(p=>p.z-p.y*lightSources(id)[0].z));
  assert.ok(cut('day')>9.15 && cut('day')<CONFIG.field.width*.5);
  assert.ok(Math.abs(cut('evening'))<4);
});

import {grassFibre, gradeTurf, strikeTrace, turfGrain} from '../src/turf.js';
test('трава воспроизводится без случайности матча и сохраняет полутона', () => {
  const a=grassFibre(128);
  assert.deepEqual(a,grassFibre(128));
  const mean=a.reduce((n,b)=>n+b,0)/a.length;
  assert.ok(mean>90 && mean<160);
  assert.ok(a.filter(x=>x>210).length>100);
  assert.ok(a.filter(x=>x<60).length>100);
});

test('оттенки зелени меняются участками, сохраняют средний тон и не зависят от запуска', async () => {
  const ground=async ()=>{
    const canvas={width:336,height:224}, data=new Uint8ClampedArray(canvas.width*canvas.height*4).fill(128);
    await gradeTurf({canvas,getImageData:()=>({data}),putImageData(){}},'clean',8);
    return data;
  };
  const a=await ground(), colors=new Set();
  assert.deepEqual(a,await ground());
  let green=0, slope=0;
  for (let i=0;i<a.length;i+=4) {
    colors.add(a[i]-a[i+2]);
    green+=a[i+1];
    if(i%(336*4)) slope+=Math.abs(a[i+1]-a[i-3]);
    assert.equal(a[i+3],128);
  }
  assert.ok(colors.size>=12);
  assert.ok(Math.abs(green*4/a.length-CONFIG.atmosphere.pitchTexture.green[1])<2);
  assert.ok(slope*4/a.length<2);
});

test('След от удара остаётся за мячом только при контакте с газоном',()=>{
  const kick=(v,y=CONFIG.ball.radius,x=3,z=-2)=>strikeTrace({x,y,z},{x:v,z:0});
  assert.equal(kick(5),null);
  assert.equal(kick(23,.49),null);
  assert.equal(kick(35,.14,CONFIG.field.length*.5+1),null);
  const right=kick(28), left=kick(-28);
  assert.ok(right.x<3 && left.x>3 && right.z===left.z);
  assert.equal(right.strength,left.strength);
  assert.ok(right.strength>kick(18).strength);
  assert.ok(kick(50).strength<=1);
});

test('микрорельеф травы бесшовный, на расстоянии сохраняются пятна роста без направленных штрихов', () => {
  const n=256, map=turfGrain(n);
  assert.equal(map.length,n*n*4);
  assert.deepEqual(map,turfGrain(n));
  // Проверяем стык с соседней плиткой по обеим осям, а не только
  // совпадение средних. При заливке случайными числами этот тест не пройдёт.
  function change(channel,dx,dy,edge=false) {
    let sum=0,count=0;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
      if(edge && (dx?x:y)!==n-1)continue;
      const index=(x,y)=>4*((y%n)*n+x%n)+channel;
      sum+=Math.abs(map[index(x,y)]-map[index(x+dx,y+dy)]);
      count++;
    }
    return sum/count;
  }
  for(const c of [2,3]) {
    const x=change(c,1,0),y=change(c,0,1);
    assert.ok(x/y>.8 && x/y<1.25);
    assert.ok(change(c,1,0,true)<x*1.5 && change(c,0,1,true)<y*1.5);
    assert.ok(change(c,19,9)>x*1.5);
  }
  assert.ok(change(2,1,0)<change(3,1,0)*.6);
});
