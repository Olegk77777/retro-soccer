import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {boxCross,highPass,runOnPass} from '../src/ai/high-pass.js';
import {flightPath} from '../src/ai/steering.js';

function scene(s,x,z) {
  const player=(x,z)=>({group:{position:{x:s*x,z}},vel:{x:0,z:0},facing:{x:s,z:0}});
  const from=player(x,z),b={x:s*x,y:CONFIG.ball.radius,z};
  const team=from.team={side:s,players:[from],opponents:[player(51,0),player(46,20)],match:{state:'play'}};
  const add=(x,z)=>{const p=player(x,z);team.players.push(p);return p;};
  return {from,team,b,add,player};
}
const {high,mid}=CONFIG.cross;
test('На свободном навесе учитываем разбег и офсайд, сохраняем курс мяча',()=>{
  for(const s of [-1,1]) {
    const {from,b,team,add}=scene(s,0,0);
    const ball={mesh:{position:b},vel:{x:s*15,y:8.5,z:0},spin:1};
    const before=structuredClone(ball);
    const runner=add(10,6),other=add(10,-6),beyond=add(14,1);
    runner.vel={x:5*s,z:-5};
    other.vel={x:-5*s,z:-5};
    team.match.offside={team,beyond:[beyond]};
    const pass=runOnPass(from,ball);
    assert.equal(pass.mate,runner);
    assert.ok(pass.space && pass.lob && pass.target.x*s>10);
    assert.deepEqual(ball,before);
    runner.downT=.4;
    assert.equal(runOnPass(from,ball),null);
    runner.downT=0;
    b.x=45*s;
    runner.group.position.x=48*s;
    assert.equal(runOnPass(from,ball),null);
  }
});

for(const s of [-1,1]) {
  test('Пас поперёк, назад и подача в штрафную различаются при обоих направлениях атаки '+s,()=>{
    const {from,add,team,b}=scene(s,-30,22);
    from.facing.x=-s;
    assert.equal(boxCross(from,null),false);
    const inside=add(-30,9),far=add(-30,-22);
    assert.equal(highPass(from,b,high,.18,{x:0,z:-1}).mate,inside);
    assert.equal(highPass(from,b,high,.97,{x:0,z:-1}).mate,far);
    from.group.position.x=s*31;
    assert.ok(boxCross(from,null));
    assert.ok(boxCross(from,{x:s,z:0}));
    assert.equal(boxCross(from,{x:-s,z:0}),false);
    team.match.restart={type:'corner'};
    assert.ok(boxCross(from,{x:-s,z:0}));
  });
  test('У лицевой отличаем подачу назад в штрафную от перевода через поле '+s,()=>{
    const {from,b,add}=scene(s,48,24);
    const aim={x:-s/Math.sqrt(5),z:-2/Math.sqrt(5)};
    const striker=add(40,8),wing=add(26,-20);
    const short=highPass(from,b,high,.3,aim);
    const long=highPass(from,b,high,1,aim);
    assert.equal(short.mate,striker);
    assert.equal(long.mate,wing);
    assert.ok(boxCross(from,aim,short));
    assert.equal(boxCross(from,aim,long),false);
  });
  test('Автовыбор пропускает упавших, вратаря и офсайд и предпочитает открытого партнёра '+s,()=>{
    const {from,team,b,add,player}=scene(s,11,0);
    const first=add(32,0),open=add(31,4),off=add(38,0),gk=add(31,-1);
    gk.isKeeper=true;
    team.opponents=[player(51,0),player(32.3,0)];
    const pick=()=>highPass(from,b,high,.45,{x:s,z:0})?.mate;
    assert.equal(pick(),open);
    open.downT=1;
    assert.equal(pick(),first);
    first.slideRecover=true;
    assert.equal(pick(),undefined);
    off.group.position.x=32*s;
    assert.equal(pick(),off);
  });
  test('Пас верхом с вращением приходит на высоту приёма в точку на поле '+s,()=>{
    for(const d of [3.25,4,6.5,9,12,18,25,32,40,47,54.9])for(const type of [high,mid]) {
      const {from,b,add}=scene(s,-32,0);
      const mate=add(d-32,0);
      const q=highPass(from,b,type,.8,{x:s,z:0});
      assert.equal(q.mate,mate);
      const ball={mesh:{position:b},vel:{x:q.dir.x*q.power,y:q.lift,z:q.dir.z*q.power},spin:q.spin};
      let error=Infinity,peak=0;
      flightPath(ball,(x,y,z,t)=>{
        peak=Math.max(y,peak);
        if(t<q.flight-.04)return false;
        error=Math.min(error,Math.hypot(q.target.x-x,q.target.z-z,q.height-y));
        return t>q.flight+.04;
      },3,1/60);
      assert.ok(peak>q.height && q.flight<2.7 && error<.23,JSON.stringify({d,peak,error,t:q.flight}));
    }
  });
}
test('Помощник навеса учитывает настройку и не уводит свайп к игроку в стороне',()=>{
  const assist=CONFIG.ai.humanPass.assist,level=assist.level;
  try {
    const {from,b,add}=scene(1,-10,0);
    const aim={x:1,z:0},send=()=>highPass(from,b,high,.45,aim,'R',null,true);
    const mate=add(10,7);
    assist.level=.1;
    assert.equal(send(),null);
    assist.level=.3;
    assert.equal(send()?.mate,mate);
    mate.group.position.z=15;
    assert.equal(send(),null);
    assert.equal(highPass(from,b,high,.45,aim)?.mate,mate);
    mate.group.position.z=0;
    assert.equal(send()?.mate,mate);
  } finally {assist.level=level;}
});

test('Удержание выше шкалы оставляет риск перелёта. У боковой упреждение остаётся в поле',()=>{
  const {from,b,add}=scene(1,0,0);
  const q=add(0,33);q.vel.z=7;
  const solve=charge=>highPass(from,b,high,charge,{x:0,z:1});
  assert.ok(solve(1).target.z<=33.4);
  assert.ok(solve(1.24).power>solve(1).power);
  assert.equal(highPass(from,b,high,.5,{x:0,z:-1}),null);
});

test('При ударе с отскока учитываются высота старта и крутка каждой ноги',()=>{
  for(const foot of ['R','L'])for(const type of [high,mid])for(const d of [8,20.5,55]) {
    const {from,b,add}=scene(1,-33,0);
    const mate=add(d-33,0);
    b.y=.45;mate.vel.x=3;
    const p=highPass(from,b,type,.84,{x:1,z:0},foot);
    const ball={mesh:{position:b},vel:{x:p.dir.x*p.power,y:p.lift,z:p.dir.z*p.power},spin:p.spin};
    let prev=b,error=Infinity;
    flightPath(ball,(x,y,z)=>{
      if(y<=p.height && prev.y>=p.height && y<prev.y) {
        const k=(prev.y-p.height)/(prev.y-y);
        error=Math.hypot(p.target.x-prev.x-k*(x-prev.x),p.target.z-prev.z-k*(z-prev.z));
        return true;
      }
      prev={x,y,z};
    },3,1/60);
    assert.ok(error<.005,JSON.stringify({d,foot,error}));
  }
});

test('За время замаха адресат остаётся выбранным, пока может принять мяч',()=>{
  const {from,b,add}=scene(1,-14,0);
  const a=add(7,0),b2=add(7,2);
  const send=choice=>highPass(from,b,high,.43,{x:1,z:0},'R',choice);
  const choice=send().mate;
  assert.equal(choice,a);
  a.group.position.z=2;b2.group.position.z=0;
  assert.equal(send().mate,b2);
  assert.equal(send(choice).mate,a);
  a.downT=.6;
  assert.equal(send(choice).mate,b2);
  a.downT=0;
  a.group.position.x=49;
  assert.equal(send(choice).mate,b2);
});

test('С одного фланга можно выбрать ближайшего и игрока у противоположной бровки',()=>{
  const {from,b,add}=scene(1,-26,31);
  const near=add(-26,27),middle=add(-26,10),far=add(-26,-30);
  const pick=charge=>highPass(from,b,high,charge,{x:0,z:-1});
  assert.equal(pick(.15).mate,near);
  assert.equal(pick(.42).mate,middle);
  const q=pick(1);
  assert.equal(q.mate,far);
  assert.ok(q.target.z<-21 && q.target.z>-30 && q.power<=CONFIG.cross.longPass.powerMax);
  assert.ok(Math.hypot(q.target.x-b.x,q.target.z-b.z)<=55.001);
  assert.ok(Number.isFinite(q.flight+q.dir.x+q.dir.z) && q.flight<CONFIG.player.trap.horizon);
});

test('Свободный пас прилетает быстрее свечи, закрытый поднимается над соперником',()=>{
  const {from,b,add,team,player}=scene(1,-15,0);
  add(6,0);
  const send=()=>highPass(from,b,high,.43,{x:1,z:0});
  const free=send();
  assert.ok(free.flight<1.1);
  team.opponents.push(player(-10,0));
  const over=send();
  assert.ok(over.lift>free.lift && over.flight>free.flight);
  assert.deepEqual(over.target,free.target);
});
