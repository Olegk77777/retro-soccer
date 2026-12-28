// Ткань в метрах, шаг и направления такие же, как в матче.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Fabric, SAMPLE_SIZE } from '../src/fabric.js';

const step = 1/60;
const tick = (f,n=1) => { while(n--) f.advance(step); };
const hem = (f,row,sector,axis=0) => f.pose[(8*row+sector)*2+axis];

test('при разгоне спинка отстаёт, при резком торможении подаётся грудь', () => {
  const f = new Fabric();
  tick(f);
  f.vz=7.5;
  tick(f);
  const onset=hem(f,2,4);
  tick(f,24);
  assert.ok(onset>0 && onset<hem(f,2,4));
  assert.ok(hem(f,2,4)>.009 && hem(f,2,0)<0);
  f.vz=0;
  tick(f,4);
  assert.ok(hem(f,2,0)>.003);
  assert.ok(hem(f,2,4)<.009);
  tick(f,100);
  assert.ok(f.pose.every(x=>Math.abs(x)<.00008));
});

test('ветер считается со стороны бега, после поворота рисунок смещается', () => {
  const f = new Fabric();
  f.vx=6.7;
  tick(f,60);
  assert.ok(hem(f,2,6)>hem(f,2,2)+.007);
  f.yaw=Math.PI/2;
  tick(f,60);
  assert.ok(hem(f,2,4)>hem(f,2,0)+.007);
  assert.ok(Math.abs(hem(f,2,6)-hem(f,2,2))<.0001);
});

test('согнутое бедро подтягивает свою штанину, локоть собирает свой рукав', () => {
  const f = new Fabric();
  tick(f);
  f.limbs[0].thigh=.86;
  f.limbs[0].bend=.8;
  tick(f,18);
  assert.ok(hem(f,4,0,1)>.012 && hem(f,4,0,1)>hem(f,4,4,1)+.005);
  assert.ok(Math.abs(hem(f,6,0,1))<.0001);
  assert.ok(f.arms[1]>.004 && !f.arms[3]);
  f.limbs[0].thigh=f.limbs[0].bend=0;
  tick(f,75);
  assert.ok(f.pose.every(x=>Math.abs(x)<.00008));
});

test('запись ткани, пауза, промежуточный кадр, перемотка и сброс', () => {
  const f=new Fabric(), buf=new Int8Array(3*SAMPLE_SIZE);
  f.vz=8;
  tick(f,36);
  f.write(buf,SAMPLE_SIZE);
  const before=f.pose.slice();
  f.capture();
  f.vz=0;
  tick(f,6);
  const end=f.pose.slice();
  f.write(buf,2*SAMPLE_SIZE);
  f.show(.25);
  assert.ok(f.pose.every((x,i)=>Math.abs(x-before[i]*.75-end[i]*.25)<1e-7));
  f.restore();
  f.advance(0);
  assert.deepEqual(f.pose,end);
  f.read(buf,SAMPLE_SIZE,2*SAMPLE_SIZE,.4);
  assert.ok(f.pose.every((x,i)=>Math.abs(x-before[i]*.6-end[i]*.4)<=.000126));
  f.read(buf,SAMPLE_SIZE,2*SAMPLE_SIZE,0);
  assert.ok(f.pose.every((x,i)=>Math.abs(x-before[i])<=.000126));
  f.resume();
  assert.deepEqual(f.pose,end);
  f.reset();
  assert.ok(f.pose.every(x=>x===0));
});

test('удар, разворот и падение не продавливают ткань сквозь тело', () => {
  const f = new Fabric();
  for(let j=0;j<750;j++) {
    f.vx=8.8*Math.cos(j*.47);
    f.vz=8.9*Math.sin(j*.14);
    f.yaw=j*.21;
    f.height=(j%70)*.016;
    f.limbs[0].thigh=Math.sin(j*.28);
    f.limbs[1].thigh=-f.limbs[0].thigh;
    tick(f);
    for(let i=0;i<SAMPLE_SIZE;i++) {
      assert.ok(Math.abs(f.pose[i])<=.0315);
      if(i<112 && i%2===0) assert.ok(f.pose[i]>=-.00501);
    }
  }
});

test('В интервале с ударом форма интерполируется к отдельному снимку и обратно',()=>{
  const f=new Fabric(), hit=new Int8Array(SAMPLE_SIZE);
  const data=new Int8Array(2*SAMPLE_SIZE);
  data.fill(24,0,SAMPLE_SIZE);
  data.fill(-12,SAMPLE_SIZE);
  hit.fill(74);
  f.read(data,0,0,.6,hit);
  assert.ok(f.pose.every(x=>Math.abs(x-.0135)<1e-7));
  f.read(hit,0,SAMPLE_SIZE,.5,data);
  assert.ok(f.pose.every(x=>Math.abs(x-.00775)<1e-7));
});

test('при повороте на месте подол запаздывает, гасит ход и спокойно пересекает ±π',()=>{
  const spin=offset=>{
    const f=new Fabric(), trace=[];
    for(let i=0;i<116;i++) {
      const yaw=offset+Math.min(13,i)*.104;
      f.yaw=Math.atan2(Math.sin(yaw),Math.cos(yaw));
      tick(f);
      trace.push([...f.shear]);
    }
    return trace;
  };
  const a=spin(0), b=spin(Math.PI-.4);
  assert.ok(a.every((s,i)=>s.every((x,j)=>Math.abs(x-b[i][j])<1e-6)));
  assert.ok(a[7][1]<-.004 && a[7][1]<a[7][0]);
  assert.ok(a[7][2]<-.001 && a[7][3]<-.001);
  assert.ok(a.slice(14,40).some(v=>v[1]>.0015));
  assert.ok(a.at(-1).every(x=>Math.abs(x)<.00006));
});

test('рукав тянет боковой шов, при наклоне вес полотна уходит на нижнюю сторону',()=>{
  const f=new Fabric();
  f.limbs[0].raise=.93;
  f.downZ=.88;
  tick(f,40);
  assert.ok(hem(f,1,2,1)>hem(f,1,6,1)+.005);
  assert.ok(hem(f,2,0)>hem(f,2,4)+.007);
  assert.ok(hem(f,3,2,1)===hem(f,5,6,1));
  f.downZ=f.limbs[0].raise=0;
  tick(f,100);
  assert.ok(f.pose.every(x=>Math.abs(x)<.00006));
});

test('перестановка игрока и долгий пропуск кадра не раскручивают форму',()=>{
  const f=new Fabric();
  f.vz=8;
  tick(f,3);
  f.reset();
  f.yaw=2.9;
  tick(f,12);
  f.yaw=0;
  f.advance(.7);
  assert.ok(f.pose.every(x=>x===0));
});
