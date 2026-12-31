// Проверяем рисунок и поведение объектива без рендера и часов браузера.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {trafficMap,width,height} from './pitch-traffic.js';
import {SLIDE} from '../src/pitch-damage.js';
import {CONFIG} from '../src/config.js';
import {roofPlan} from '../src/daylight.js';
import {mow} from '../src/turf.js';
import {PitchIris, shadedShare} from '../src/pitch-camera.js';

const F=CONFIG.field, T=CONFIG.atmosphere.pitchTexture;
const roof=roofPlan();
const light={plan:roof, shade:1, state:{x:-1.22,z:1.2,sun:1,flood:0}};
const view=(z,y=23)=>{
  const dy=y-CONFIG.camera.lookHeight,h=Math.hypot(dy,50-z);
  const e=Array(16).fill(0);
  e[9]=dy/h;e[10]=(50-z)/h;
  return {position:{x:0,y,z:50},matrixWorld:{elements:e},projectionMatrix:{elements:[0,0,0,0,0,4.8]}};
};

test('Покос в матче совпадает с обеими вратарскими, штрафными и центром',()=>{
  assert.equal(T.defaultPattern,'stadium18');
  const pattern=T.patterns.find(p=>p.id===T.defaultPattern);
  assert.deepEqual(T.patterns.map(p=>p.id).sort(),['arcs-80','classic','stadium18','wide-98']);
  const spans=[];
  let points,rotated=false;
  mow({
    canvas:{width:1680,height:1088},save(){},restore(){},scale(){},translate(){},closePath(){},
    beginPath(){points=[]},lineTo(x,z){points.push([x,z])},rotate(){rotated=true},
    fill(){
      const x=points.map(p=>p[0]);
      if(!rotated&&Math.max(...x)-Math.min(...x)>5)
        spans.push([Math.min(...x),Math.max(...x)]);
    },
  },pattern,16);
  const bounds=[0,5.5,11,F.boxDepth,22,28.1,34.2,40.3,46.4,F.length/2];
  bounds.push(...bounds.slice(0,-1).reverse().map(x=>F.length-x));
  assert.equal(spans.length,18);
  spans.forEach(([a,b],i)=>{
    assert.ok(Math.abs(a+F.length/2-bounds[i])<.05);
    assert.ok(Math.abs(b+F.length/2-bounds[i+1])<.05);
  });
});

test('Следы прошлой игры сохраняют масштаб, стороны поля и направление подката',()=>{
  const png=readFileSync(new URL('../textures/stadium/pitch-traffic.png',import.meta.url));
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)], [width,height]);
  const trace=(x,z,dir)=>[x,z,1,.094,0,dir,SLIDE,.8];
  const data=trafficMap([trace(-10,-15,1),trace(10,15,-1),trace(-F.length/2,-F.width/2,1)]);
  const at=(x,z)=>{
    const i=Math.floor((.5+x/F.length)*width),j=Math.floor((.5+z/F.width)*height);
    return data.subarray(4*(i+j*width),4*(i+j*width+1));
  };
  const a=at(-10,-15),b=at(10,15);
  assert.ok(a[0]>0 && a[1]>0 && a[2]>128 && b[2]<128);
  assert.deepEqual([...at(-10,15)],[0,0,128,255]);
  assert.ok(at(-F.length/2,-F.width/2)[0]>0);
  assert.deepEqual([...at(F.length/2-.01,-F.width/2)],[0,0,128,255]);
});

test('Замер по видимой зоне поля плавный, зависит от крыши и направления солнца',()=>{
  const shade=(z,plan=roof,sun=light.state)=>shadedShare(plan,sun,0,z,5);
  assert.ok(shade(-15)<.05);
  assert.ok(shade(28)>.85);
  assert.ok(shade(28)>shade(28,roof,{x:0,z:-1.4})+.7);
  const open=roofPlan({...CONFIG.atmosphere.roof,sides:[[0,0],[0,0],[0,0],[0,0]]});
  assert.ok(shade(26)>shade(26,open)+.65);
  for(let i=0;i<300;i++){
    const z=i/10;
    assert.ok(Math.abs(shade(z+.1)-shade(z))<.025);
  }
});

test('Камера в тени открывается плавно, на свету восстанавливается быстрее',()=>{
  const m=new PitchIris();
  const bright=view(-15),dark=view(27);
  const read=(c,t,cut=false)=>m.update(c,light,null,t,cut);
  assert.equal(read(bright,0,true),1);
  const first=read(dark,1/60);
  assert.ok(first>1&&first<1.05);
  assert.equal(read(dark,0),first);
  const steps=Array.from({length:90},()=>read(dark,1/60));
  const high=steps.at(-1);
  assert.ok(high>1.20&&high<1.50);
  assert.ok(steps.every((v,i)=>i===0||v>=steps[i-1]));
  assert.ok(high-read(bright,1/60)>first-1);
  assert.equal(read(bright,0,true),1);
  const soft=m.update(dark,{...light,shade:.5},null,0,true);
  assert.ok(Math.abs(soft**2-read(dark,0,true))<1e-8);
});

test('Поправка не зависит от частоты кадров, склейка сбрасывает адаптацию',()=>{
  const expose=fps=>{
    const m=new PitchIris();
    m.update(view(-15),light,null,0,true);
    for(let i=0;i<fps/2;i++)m.update(view(24),light,{x:3,z:28},1/fps,false);
    return m.gain;
  };
  for(const fps of [24,30,50,120])assert.ok(Math.abs(expose(fps)-expose(60))<1e-8);
  const m=new PitchIris(),c=view(25);
  const a=m.update(c,light,null,.016,true);
  m.update(view(0),light,null,.016,true);
  assert.equal(m.update(c,light,null,.016,true),a);
  assert.equal(m.update(view(-12),light,null,-1,false),1);
});

test('Ручной режим, отсутствие тени, ночной и крупный планы сохраняют исходный свет',()=>{
  const m=new PitchIris(),c=view(25);
  const reset=()=>assert.ok(m.update(c,light,null,0,true)>1.2);
  for(const l of [null,{...light,shade:0},{...light,state:{...light.state,sun:0}},
    {...light,state:{...light.state,flood:1}},{...light,state:{...light.state,sun:.06}}]){
    reset();assert.equal(m.update(c,l,null,1/60,false),1);
  }
  reset();assert.equal(m.update(view(25,1.7),light,null,.016,true),1);
  reset();m.auto=false;assert.equal(m.update(c,light,null,.016,false),1);
});

test('Крупный план в тени крыши открывает диафрагму по герою',()=>{
  // Камера на высоте глаз, герой в пяти метрах. Направление взгляда вдоль Z.
  const shot=(z,toward=1,y=1.6)=>{
    const e=Array(16).fill(0);e[10]=toward;
    return {position:{x:0,y,z:z+toward*5},matrixWorld:{elements:e},projectionMatrix:{elements:[0,0,0,0,0,4.8]}};
  };
  const read=(c,l=light,focus=5)=>new PitchIris().update(c,l,null,0,true,focus);
  const shade=read(shot(28)), lit=read(shot(-20)), back=read(shot(-20,-1));
  assert.ok(shade>1.6&&shade<2,'в тени '+shade);
  assert.equal(lit,1);
  assert.ok(back>1.1&&back<shade,'против солнца '+back);
  assert.equal(read(shot(28),light,0),1,'обычная игра с низкой камеры без поправки');
  assert.equal(read(shot(28),{...light,state:{...light.state,flood:1}}),1,'под прожекторами');
  // На высокой точке правит замер общего плана, двойной поправки нет.
  assert.ok(read(shot(28,1,14))<=shade);
});

test('При навесе замер не уходит в небо вместе с мячом и не охотится за мячом вне кадра',()=>{
  const m=new PitchIris(),c=view(12);
  const measure=ball=>m.update(c,light,ball,0,true);
  assert.ok(measure({x:0,y:0,z:20})>measure({x:0,y:0,z:8}));
  assert.equal(measure({x:0,y:.11,z:18}),measure({x:0,y:9,z:18}));
  assert.ok(Math.abs(measure({x:0,z:100})-measure(null))<.05);
});
