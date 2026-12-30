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

for(const side of [-1,1]) test('Толчок в спину на скорости даёт один фол в месте контакта · '+side,()=>{
  for(const human of [true,false]) {
    const {m,a,b,ball}=duel(.64,side);
    if(!human) { m.controlled=b; a.team.chaser=a; }
    b.facing={x:side,z:0};
    b.keptTouch=true;
    b.vel={x:side*2,z:0};
    a.vel={x:side*7,z:0};
    ball.mesh.position.x=.52*side;
    const calls=[];
    m.foul=(...args)=>calls.push(args);
    b.startFall=(duration,hit)=>{b.downT=duration;b.fall=hit;};
    assert.ok(askChallenge(a,ball));
    a.brace.shock=2;
    const before={...ball.mesh.position};
    assert.ok(meetChallenge(m,a));
    assert.equal(a.brace.shock,0);
    assert.equal(meetChallenge(m,a),null);
    assert.equal(calls.length,1);
    const [player,victim,hit]=calls[0];
    assert.equal(player,a);
    assert.equal(victim,b);
    assert.ok(hit.owned && !hit.played && hit.back && hit.shoulder);
    assert.equal(hit.speedX,2*side);
    assert.ok(b.downT>0 && b.fall.rough);
    assert.deepEqual(ball.mesh.position,before);
  }
});

test('Владелец сдаёт назад на защитника, слабый упор и честный бег рядом обходятся без фола',()=>{
  for(const [run,carry,back] of [[0,-4,true],[3.1,3,true],[5,5,false]]) {
    const {a,b,ball,m}=duel();
    b.keptTouch=true;
    a.vel.x=run;b.vel.x=carry;
    if(back)b.facing={x:1,z:0};
    m.foul=()=>assert.fail('Нет силового толчка в спину');
    assert.ok(askChallenge(a,ball));
    assert.ok(meetChallenge(m));
    if(back)assert.equal(b.kickCooldown,0);
  }
});

for(const side of [-1,1]) test('Плечо на ходу и немного сзади. За мяч можно побороться · '+side,()=>{
  for(const mode of ['вручную','компьютер','без команды']) for(const angle of [0,.63]) {
    const {m,a,b,ball}=duel(.64,side);
    a.team.chaser=a;
    if(mode==='компьютер')m.controlled=b;
    m.lastTouch=b;
    b.keptTouch=true;
    b.facing={x:side*angle,z:Math.sqrt(1-angle*angle)};
    b.vel={x:3*b.facing.x,z:3*b.facing.z};
    a.vel={x:side*5.7,z:3};
    ball.mesh.position.x=.68*b.facing.x;
    ball.mesh.position.z=.68*b.facing.z;
    m.foul=()=>assert.fail('Толчок в плечо при мяче впереди');
    b.startFall=()=>assert.fail('Игрок должен устоять');
    const ordered=mode!=='без команды';
    if(ordered)assert.ok(askChallenge(a,ball));
    assert.ok(meetChallenge(m,a));
    assert.ok(a.brace.impact>0 && b.brace.impact<0);
    if(ordered)assert.ok(!b.keptTouch && ball.vel.x*side>1 && b.vel.x*side>3*angle);
    else assert.ok(b.keptTouch && ball.vel.x===0 && !b.kickCooldown);
    assert.equal(meetChallenge(m,a),null);
  }
});

test('При догонянии небольшой упор в спину не даёт ни штрафного, ни отбора',()=>{
  for(const ordered of [true,false]) {
    const {m,a,b,ball}=duel();
    a.team.chaser=a;
    m.lastTouch=b;b.keptTouch=true;
    b.facing={x:1,z:0};
    a.vel.x=6.6;b.vel.x=2.8;
    m.foul=()=>assert.fail('Небольшая разница скоростей');
    const before=JSON.stringify([ball,b.vel]);
    if(ordered)assert.ok(askChallenge(a,ball));
    assert.ok(meetChallenge(m));
    assert.ok(b.keptTouch && !b.kickCooldown);
    assert.equal(JSON.stringify([ball,b.vel]),before);
  }
});

test('Можно оттеснять даже при смещении мяча и на быстром параллельном ходу',()=>{
  for(const side of [-1,1])for(const ordered of [true,false]) {
    for(const [speed,offset] of [[5.2,.65],[6.8,.4]]) {
      const {m,a,b,ball}=duel(.64,side);
      a.team.chaser=a;
      m.lastTouch=b;b.keptTouch=true;
      a.vel={x:speed*side,z:4};b.vel.z=4;
      ball.mesh.position.x=offset*side;
      m.foul=()=>assert.fail('Обычный контакт плечом');
      b.startFall=()=>assert.fail('Не должен падать');
      if(ordered)assert.ok(askChallenge(a,ball));
      assert.ok(meetChallenge(m,a));
      assert.ok(a.brace.impact>0 && b.brace.impact<0);
      assert.equal(b.keptTouch,!ordered);
    }
  }
});

test('Встречный блок без кнопки по-прежнему виден при небольшой скорости защитника',()=>{
  const {m,a,b}=duel();
  a.team.chaser=a;
  m.lastTouch=b;b.keptTouch=true;
  a.vel.x=1.9;b.vel.x=-2;
  m.foul=()=>assert.fail('Чистый блок');
  assert.ok(meetChallenge(m));
  assert.ok(a.brace.impact>0 && b.brace.impact<0 && b.keptTouch);
});

test('Снос поперёк хода с разбега или удар через корпус по дальней ноге остаётся фолом',()=>{
  for(const [speed,offset] of [[7.2,0],[5.7,.46]]) {
    const {m,a,b,ball}=duel();
    b.keptTouch=true;
    a.vel.x=speed;
    ball.mesh.position.x=offset;
    ball.mesh.position.z=.58;
    const calls=[];
    m.foul=(p,v,h)=>calls.push(h);
    b.startFall=duration=>b.downT=duration;
    assert.ok(askChallenge(a,ball));
    assert.ok(meetChallenge(m));
    assert.equal(calls.length,1);
    assert.ok(calls[0].shoulder && !calls[0].back && b.downT>0);
  }
});

test('Смена опекуна, ручное переключение, обман и пас отменяют шаг компьютера',()=>{
  for(const change of [d=>d.a.team.chaser=null,d=>d.m.controlled=d.a,
      d=>d.a.ai={feint:{}},d=>d.ball.seq++,d=>d.b.keptTouch=false]) {
    const d=duel();
    d.a.team.chaser=d.a;d.m.controlled=d.b;d.b.keptTouch=true;
    assert.ok(askChallenge(d.a,d.ball));
    change(d);
    assert.equal(meetChallenge(d.m,d.a),null);
    assert.ok(!d.a.challenge && !d.b.kickCooldown);
  }
});

test('Встречный рывок. Чистый блок оставляет мяч в игре, наскок мимо мяча даёт штрафной',()=>{
  for(const far of [false,true]) {
    const {a,b,ball,m}=duel(.61);
    a.team.chaser=a;
    m.lastTouch=b;b.keptTouch=true;
    a.vel.x=4.6;b.vel.x=-3.5;
    b.facing={x:-1,z:0};
    ball.mesh.position.x=far ? .22 : -.4;
    ball.mesh.position.z=far ? .36 : 0;
    let calls=0;
    m.foul=()=>calls++;
    b.startFall=(duration)=>b.downT=duration;
    const before=JSON.stringify(ball);
    assert.ok(meetChallenge(m,a));
    assert.equal(calls,far?1:0);
    assert.equal(meetChallenge(m,a),null);
    assert.equal(JSON.stringify(ball),before);
    if(!far)assert.ok(b.keptTouch && !b.kickCooldown);
  }
});

test('При толчке без падения судья видит исходный ход, мяч не получает удар защитника',()=>{
  const {m,a,b,ball}=duel(.66);
  b.facing={x:1,z:0};
  b.keptTouch=b.controlling=b.hasBall=true;
  a.vel.x=5.3;b.vel.x=1;
  const calls=[];
  m.foul=(...args)=>calls.push(args);
  const before=JSON.stringify(ball);
  assert.ok(askChallenge(a,ball));
  assert.ok(meetChallenge(m));
  assert.equal(meetChallenge(m),null);
  assert.equal(calls.length,1);
  assert.equal(calls[0][2].speedX,1);
  assert.equal(calls[0][2].speed,4.3);
  assert.equal(JSON.stringify(ball),before);
  assert.ok(!b.fall && b.kickCooldown>0 && !b.keptTouch && !b.controlling && !b.hasBall);
  assert.ok(a.brace.impact<0 && b.brace.impact<0);
});

test('Второй защитник, ушедшая передача и опека вратаря не вызывают автоматический толчок',()=>{
  for(const change of [d=>d.a.team.chaser=null,d=>d.b.keptTouch=false,d=>d.m.kickedBy=d.b,
      d=>d.a.ai={feint:{}},d=>d.a.kickCooldown=.2,d=>d.b.kickCooldown=.1,
      d=>d.b.isKeeper=d.b.atFeet=true,d=>d.b.duel={},d=>d.m.controlled={challenge:{}},
      d=>d.b.group.position.x=.19]) {
    const d=duel();
    d.a.team.chaser=d.a;d.m.lastTouch=d.b;d.b.keptTouch=true;
    d.a.vel.x=6.2;d.b.facing={x:1,z:0};
    change(d);
    assert.equal(meetChallenge(d.m,d.a),null);
    assert.ok(!d.a.brace && !d.b.brace && d.a.vel.x===6.2);
  }
});
