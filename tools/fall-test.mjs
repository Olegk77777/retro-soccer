import test from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {impact,fallTimes,slideContact} from '../src/fall.js';

test('Подкат не проходит сквозь игрока. Открытый мяч спереди и сбоку доступен',()=>{
  for(const s of [-1,1]){
    const p={group:{position:{x:.92*s,z:0}}};
    const scan=(x,z)=>slideContact({x:0,z:0},{x:s,z:0},[p],{x:s*x,z});
    assert.deepEqual(scan(1.27,.08),{victim:p,blocked:true});
    assert.deepEqual(scan(.67,.05),{victim:p,blocked:false});
    assert.deepEqual(scan(1.05,.55),{victim:p,blocked:false});
    p.group.position.x=1.1*s;
    assert.deepEqual(scan(1.38,0),{victim:null,blocked:true});
  }
});

test('При подкате мимо, позади и вне борьбы игрок остаётся на ногах',()=>{
  const p=(x,z)=>({group:{position:{x,z}}});
  const players=[p(.1,.83),p(-.63,.05),{...p(.65,0),downT:1},{...p(.63,0),isKeeper:true,ai:{holding:true}}];
  const scan=()=>slideContact({x:0,z:0},{x:1,z:0},players,null);
  assert.equal(scan().victim,null);
  const nearest=p(.71,.11);
  players.push(p(.9,-.14),nearest);
  assert.equal(scan().victim,nearest);
  players.reverse();
  assert.equal(scan().victim,nearest);
});

const C=CONFIG.player.fall;
const meet=(velocity=5,side=0,glancing=0,clean=true)=>impact(
  {x:1,z:0},{x:-Math.sqrt(1-side*side),z:side},
  .94*Math.sqrt(1-glancing*glancing),.94,5+velocity,clean,9);

test('Падение зависит от контакта ног, а не от того, назначен ли штрафной',()=>{
  assert.ok(meet().duration>3);
  assert.ok(meet(5,0,0,false).duration>meet().duration);
  assert.equal(meet(3,0,.98).duration,0);
  assert.ok(meet(3,0,.98,false).duration>3);
  assert.ok(meet(7).duration>meet(0).duration);
});

test('Направление подката выбирает ведущее плечо с обеих сторон поля',()=>{
  for(const side of [-1,1]) {
    const a=meet(4,side*.8);
    const b=impact({x:-1,z:0},{x:.6,z:-side*.8},.94,.94,9,true,9);
    assert.deepEqual(a,b);
    assert.equal(a.side,side);
  }
});

test('После переката есть отдельная пауза и время на опору даже при коротком запросе',()=>{
  for(const rough of [false,true])for(const speed of [0,3,5,7]) {
    const hit=meet(speed,0,0,!rough);
    const t=fallTimes(hit.duration,hit,1.7);
    assert.ok(C.rollEnd>C.dropGround+.6);
    assert.ok(t.pause>=(rough?1:.72),JSON.stringify(t));
    assert.ok(t.rise>=1.1 && t.rise<=1.6);
    assert.ok(Math.abs(t.roll+t.pause+t.rise-t.duration)<1e-6);
    assert.ok(fallTimes(.55,hit,1.7).pause>=C.minRest-1e-6);
  }
});
