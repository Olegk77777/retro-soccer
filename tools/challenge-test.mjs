import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {askChallenge,challengeStep,meetChallenge,closeQuarters} from '../src/challenge.js';
import {separateBodies} from '../src/ground.js';

const C=CONFIG.player.challenge;
function duel(gap=.65,side=1) {
  const ball={seq:2,mesh:{position:{x:0,y:.15,z:.3}},vel:{x:0,y:0,z:1}};
  const m={ball,replay:{elapsed:4},state:'play'};
  const player=x=>({team:{match:m},vel:{x:0,z:1},group:{position:{x,y:0,z:0}},
    ability:{mass:1},facing:{x:0,z:1},kickCooldown:0,challengeCd:0});
  const a=m.controlled=player(-gap*side),b=m.toucher=player(0);
  m.otherTeam=()=>({players:[b]});
  b.isToucher=true;
  return {a,b,ball,m};
}
test('Дистанция команды не равна дистанции навала',()=>{
  const {m,ball,a,b}=duel(1.66);
  const before=JSON.stringify([ball,b.vel,a.vel]);
  assert.ok(askChallenge(a,ball));
  assert.equal(meetChallenge(m),null);
  assert.ok(challengeStep(a,{x:0,z:0}).x>.8);
  assert.equal(JSON.stringify([ball,b.vel,a.vel]),before);
  m.replay.elapsed+=.6;
  assert.equal(meetChallenge(m),null);
  assert.equal(a.challenge,null);
  assert.equal(JSON.stringify([ball,b.vel,a.vel]),before);
});
test('Заявку можно отменить отступлением. Дальний соперник, упавший и вратарь недоступны',()=>{
  const {a,b,ball}=duel(1.3);
  assert.ok(askChallenge(a,ball));
  assert.equal(challengeStep(a,{x:-1,z:0}),null);
  assert.equal(a.challenge,null);
  for(const c of [{downT:1},{tackleT:1},{isKeeper:true},{}]) {
    const d=duel(Object.keys(c).length ? .6 : 1.71);
    Object.assign(d.b,c);
    assert.ok(!askChallenge(d.a,d.ball));
  }
});
for(const side of [-1,1]) test('Борьба бок о бок даёт один толчок, мяч свободен · '+side,()=>{
  const {a,b,m,ball}=duel(.63,side);
  assert.ok(askChallenge(a,ball));
  const prev={...ball.mesh.position};
  const hit=meetChallenge(m);
  assert.ok(hit?.power>.4 && b.vel.x*side>1 && ball.vel.x*side>1 && b.kickCooldown>0);
  assert.deepEqual(ball.mesh.position,prev);
  assert.ok(!a.challenge && !askChallenge(a,ball));
  assert.equal(meetChallenge(m),null);
  assert.ok(!b.hasBall && !b.keptTouch && !b.controlling);
});
test('Вес, угол и разбег учитываются при столкновении',()=>{
  function push(mass,speed) {
    const {a,m,b,ball}=duel(.6);
    a.ability.mass=mass;a.vel.x=speed;
    askChallenge(a,ball);meetChallenge(m);
    return b.vel.x;
  }
  assert.ok(push(1.15,4)>push(.91,4) && push(1,4)>push(1,0));
  const {a,b,m,ball}=duel(.61);b.facing={x:1,z:0};
  const backup=JSON.stringify([ball,b.vel]);
  askChallenge(a,ball);meetChallenge(m);
  assert.equal(JSON.stringify([ball,b.vel]),backup);
  assert.ok(a.challengeCd>C.cooldown);
});
test('Ушедший пас, смена владельца и пауза снимают заказ',()=>{
  for(const invalidate of [d=>d.m.toucher=null,d=>d.m.state='restart',d=>d.ball.seq++,
      d=>d.b.downT=1,d=>d.a.tackleT=.3,d=>d.b.isToucher=false]){
    const d=duel(.6);
    askChallenge(d.a,d.ball);
    invalidate(d);
    assert.equal(meetChallenge(d.m),null);
    assert.ok(!d.a.challenge && !d.b.kickCooldown);
  }
});
test('В борьбе под навесом никто не задевает мяч руками',()=>{
  const {m,a,b,ball}=duel(.63);
  ball.mesh.position.y=3.1;m.toucher=null;b.isToucher=false;
  assert.ok(askChallenge(a,ball));
  const before=JSON.stringify(ball);
  assert.ok(meetChallenge(m));
  assert.ok(b.vel.x>0 && !b.kickCooldown);
  assert.equal(JSON.stringify(ball),before);
});
test('Плотная опека у обеих команд меняет стойку без второго импульса и сдвига соперника',()=>{
  const {a,b}=duel(.585);
  const same=duel(.585);
  separateBodies([a,b],closeQuarters);
  separateBodies([same.a,same.b]);
  assert.deepEqual([a.group,b.group,a.vel,b.vel],[same.a.group,same.b.group,same.a.vel,same.b.vel]);
  assert.ok(a.brace && b.brace && a.brace.x*b.brace.x<0);
});

test('После выпуска из рук вратаря с мячом можно теснить на общих условиях',()=>{
  const {a,b,ball}=duel();
  b.isKeeper=true;
  assert.equal(askChallenge(a,ball),false);
  b.atFeet=true;
  assert.equal(askChallenge(a,ball),true);
});
