import {test} from 'node:test';
import assert from 'node:assert/strict';
import {airPoint,approaching,airRead,firstTimePoint,shapeReceive,advanceReceive,cushion} from '../src/air-receive.js';
import {CONFIG} from '../src/config.js';
const T=CONFIG.player.trap;

function scene() {
  const p={group:{position:{x:0,z:0}},rot:Math.PI/2,tall:1,vel:{x:0,z:0},team:{side:1,match:{}},dominantFoot:'L'};
  const ball={mesh:{position:{x:.35,y:1.48,z:.04}},spin:0,
    vel:{x:-12,y:-.4,z:0,length(){return Math.hypot(this.x,this.y,this.z)}}};
  return {p,ball,b:ball.mesh.position};
}

test('Рост и разворот влияют на высоту и досягаемость каждой части тела',()=>{
  const {p,ball,b}=scene();
  for(const h of [.91,1,1.09])for(const s of [1,-1]) {
    p.rot=s*Math.PI/2;p.tall=h;
    for(const [part,height] of [['foot',.51],['thigh',.99],['chest',1.49],['head',1.92]]) {
      b.y=height*h;b.x=T.parts[part].ahead*h*s;
      ball.vel.x=-s*12;
      const c=airPoint(p,b);
      assert.equal(c.part,part);
      assert.ok(approaching(p,ball,c));
      ball.vel.x=s*12;
      assert.ok(!approaching(p,ball,c));
      b.x*=-1;
      assert.ok(!airPoint(p,b).reachable);
    }
    b.y=2.13*h;b.x=.29*s;
    assert.ok(!airPoint(p,b).reachable);
    b.y=.2;
    assert.ok(!airPoint(p,b).reachable);
  }
});

test('Игрок подстраивается только под достижимый мяч. Рывок под свой пас сохраняет ход',()=>{
  const {p,ball,b}=scene();
  b.x=3.33;b.y=1.98;b.z=1.56;
  assert.equal(airRead(p,ball,false),null);
  b.x=2;b.z=.03;
  const a=airRead(p,ball,false);
  assert.ok(a && a.t>0 && a.t<T.prepare);
  p.team.match.lastTouch=p;
  assert.equal(airRead(p,ball,true),null);
  p.team.match.lastTouch={};
  p.team.receiveSpace=true;
  ball.vel.x=12;b.x=-3;
  const forward=airRead(p,ball,true);
  assert.ok(forward.rolling && Math.sin(forward.face)>0);
  assert.ok(Math.hypot(forward.move.x,forward.move.z)<=1.00001);
});

test('Для скидки навстречу подаче учитываются рабочая нога, разбег и время до мяча',()=>{
  const {p,ball,b}=scene();
  p.fitness={pace:()=>1};
  p.volleyClip=()=>'knee_l';
  Object.assign(b,{x:3.4,y:1.52,z:0});
  const left=firstTimePoint(p,ball,1);
  p.volleyClip=()=>'knee_r';
  const right=firstTimePoint(p,ball,1);
  assert.ok(left && right && left.t===right.t && left.y<b.y);
  assert.ok(left.mx>.99 && left.tx<left.x && left.tz>0 && right.tz<0);
  assert.equal(firstTimePoint(p,ball,.04),null);
  p.vel.x=-8;
  b.z=6;
  assert.equal(firstTimePoint(p,ball,1),null);
  b.z=0;
  b.y=.4;
  assert.equal(firstTimePoint(p,ball,1),null);
});

test('Верховой приём плавно угасает. Удар и отбор забирают позу сразу',()=>{
  for(const interrupt of ['', 'aerialStrike','tackleT','downT','feint']) {
    const {p,b}=scene();
    const c=airPoint(p,b);
    shapeReceive(p,c,true,{x:0,z:-1});
    advanceReceive(p,1/60);
    assert.ok(p.airPose.hit && p.airPose.weight>.5 && p.airPose.exit>.95);
    if(interrupt)p[interrupt]=1;
    advanceReceive(p,1/60);
    if(!interrupt){
      assert.ok(p.airPose.weight>.5);
      for(let i=0;i<29;i++)advanceReceive(p,1/60);
    }
    assert.equal(p.airPose,null);
  }
});

test('Техничный игрок раньше подстраивается под мяч и мягче гасит сложную подачу',()=>{
  const {p,ball,b}=scene();
  const point=airPoint(p,b);
  const read=(skill,speed,press=0)=>{
    p.ability={receive:{chest:skill}};
    p.airPose=null;
    shapeReceive(p,{...point,t:T.prepare+.015,margin:0});
    ball.vel.x=-speed;
    return {...cushion(p,ball,point,press,false),early:!!p.airPose};
  };
  const a=read(.8,16),z=read(-.4,16);
  assert.ok(a.early && !z.early);
  assert.ok(a.settle<z.settle && a.spill<z.spill && a.error<z.error);
  assert.ok(read(0,8).error<read(0,22).error);
  assert.ok(read(0,15).error<read(0,15,1).error);
  assert.ok(read(.9,15,1).spill>0);
});
