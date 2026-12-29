import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { attackHeat, missStrength, restartHeat, micLevel } from '../src/match-sound.js';
import { impact, whistle, stands, signals } from '../src/field-sound.js';
import { FieldTrack } from '../src/field-track.js';
import { playTouch } from '../src/ground.js';
import { matchRandom } from '../src/match-random.js';

const goal=CONFIG.field.length/2, post=CONFIG.goal.width/2;
function situation(x,z,vx,side=1,shot=false,minute=25,score=[0,0]) {
  const team={side}, teams=[team,{side:-side}];
  return {ball:{mesh:{position:{x,z}},vel:{x:vx,z:0}},possession:team,shotBy:shot?{team}:null,
    clock:minute*60,score,teams};
}
test('Зал различает контратаку, фланг, откат и удар с той же точки',()=>{
  const close=attackHeat(situation(37,3,12));
  assert.ok(close>.58 && close<.93);
  assert.ok(attackHeat(situation(37,31,4))<close-.19);
  assert.ok(attackHeat(situation(37,3,-15))<close-.2);
  assert.ok(attackHeat(situation(37,3,-15,-1))<.26);
  assert.ok(attackHeat(situation(37,3,24,1,true))>.96);
  assert.ok(attackHeat(situation(3,2,17,1,true))<.7);
  assert.equal(close,attackHeat(situation(-37,-3,-12,-1)));
});
test('Цена атаки в конце равного матча и дистанция до микрофона',()=>{
  const late=attackHeat(situation(32,-2,7,1,false,89));
  assert.ok(late>attackHeat(situation(32,-2,7,1,false,89,[3,0]))+.08);
  assert.ok(micLevel(0,30)>micLevel(0,0));
  assert.ok(micLevel(-goal,1)>micLevel(0,0));
  assert.equal(micLevel(-goal,1),micLevel(goal,1));
});
test('За лицевой реагируем на удар рядом с каркасом, но не на прострел и не на гол',()=>{
  const m=situation(goal+.25,post+.34,20,1,true);
  const ball=m.ball.mesh.position;ball.y=.8;
  assert.ok(missStrength(m)>.7);
  ball.z=post+3;assert.equal(missStrength(m),0);
  ball.z=0;assert.equal(missStrength(m),0);
  ball.y=CONFIG.goal.height+.23;assert.ok(missStrength(m)>.8);
  m.shotBy=null;assert.equal(missStrength(m),0);
  assert.ok(restartHeat('corner',goal,1)>restartHeat('goalkick',goal,-1));
  assert.ok(restartHeat('free',31,1)>restartHeat('free',-31,1));
});
test('Сухие контакты короткие, не обрезаны, различимы и воспроизводимы при повторе',()=>{
  const checks=new Set();
  for (const type of ['kick','pass','touch','trap','head','bounce','post','board','net','catch','parry','throw','block','stud','slide','shoulder']) {
    const a=impact(48000,type,1);
    assert.ok(a.length<48000 && a.length>1800);
    assert.ok(a.every(Number.isFinite));
    assert.ok(Math.abs(a.at(-1))<.001);
    const peak=a.reduce((p,v)=>Math.max(p,Math.abs(v)),0);
    assert.ok(peak>.82 && peak<=1);
    assert.ok(a.slice(0,600).some(v=>Math.abs(v)>.12),type);
    assert.deepEqual(impact(48000,type,1),a);
    assert.notDeepEqual(impact(48000,type,2),a);
    checks.add(a.slice(0,150).join());
  }
  assert.equal(checks.size,16);
});
test('Звук возникает один раз при гашении мяча и молчит при отменённом касании',()=>{
  const p={group:{position:{x:0,z:0}},vel:{x:3,z:0},kickCooldown:0,touchCd:0};
  const log=[];
  const ball={mesh:{position:{x:.53,y:CONFIG.ball.radius,z:0}},vel:{x:-19,z:0},
    onTouch:(delta,trap)=>log.push([delta,trap])};
  assert.ok(playTouch(p,ball,1,0,false));
  assert.deepEqual(log,[[Math.hypot(ball.vel.x+19,ball.vel.z),true]]);
  assert.equal(playTouch(p,ball,1,0,false),false);
  p.touchCd=0;
  p.team={match:{contact:()=>false}};
  assert.equal(playTouch(p,ball,1,0,false),false);
  assert.equal(log.length,1);
});
test('Другой ракурс сохраняет тембр и микрофон. Озвучка не расходует случайность футболистов',t=>{
  const random=t.mock.method(matchRandom,'next');
  const tape=new FieldTrack(4), log=[];
  const sound={type:'throw',take:2,rate:.973,mic:micLevel(13,31)};
  tape.write(2,(level,detail)=>log.push([level,detail]),.12,sound);
  for(let angle=0;angle<2;angle++) {
    tape.seek(1.2);
    tape.through(2.01);
    tape.through(2.03);
  }
  assert.deepEqual(log,[[.12,sound],[.12,sound]]);
  impact(44100,sound.type,sound.take);
  whistle(44100,.43,3);
  stands(44100);
  assert.equal(random.mock.calls.length,0);
});
test('Рефери и хвост стадиона работают и на 44,1 кГц, и на 48 кГц',()=>{
  for(const rate of [44100,48000]) {
    const s=whistle(rate,.46,0), h=stands(rate);
    assert.ok(s.every(v=>Number.isFinite(v)&& Math.abs(v)<=1));
    assert.ok(Math.abs(s.at(-1))<.002 && Math.abs(s[0])<.002);
    assert.ok(h.slice(0,Math.floor(rate*.035)).every(v=>!v));
    assert.ok(h.slice(rate*.36).some(v=>Math.abs(v)>.0001));
    assert.ok(h.reduce((v,x)=>v+x*x,0)<1);
  }
  assert.equal(signals('goal').length,2);
  assert.equal(signals('end').length,3);
  assert.equal(signals('start').length,1);
});
