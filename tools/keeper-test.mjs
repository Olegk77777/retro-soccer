import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { keeperArc, breakaway, outlet, freeWing, parrySide, shinHit, inOwnBox } from '../src/ai/save.js';

const K=CONFIG.ai.keeper;
function fixture(s) {
  const gx=-s*CONFIG.field.length/2;
  const man=(x,z)=>({group:{position:{x:gx+s*x,z}},vel:{x:0,z:0}});
  const team={ownGoalX:gx,side:s,ai:CONFIG.ai,opponents:[],players:[],passComplete:()=>1};
  const k=Object.assign(man(1.5,0),{team,isKeeper:true,ability:{rush:1,position:0,vision:1,traits:{}}});
  team.players.push(k);
  return {k,team,man,at:(x,z)=>man(x,z).group.position};
}

for (const s of [-1,1]) {
  test('Штрафная '+s+' · линия внутри, за линией нельзя руками',()=>{
    const {team,at}=fixture(s), {boxDepth,boxHalfWidth}=CONFIG.field;
    const edge=at(boxDepth,boxHalfWidth);
    assert.ok(inOwnBox(team,edge.x,edge.z));
    assert.ok(!inOwnBox(team,edge.x+s*.01,0));
    assert.ok(!inOwnBox(team,edge.x,-edge.z-.01));
    assert.ok(!inOwnBox(team,at(-1,0).x,0));
  });
  test('Створ '+s+' · на остром угле прикрыта ближняя штанга, на оси нет смещения',()=>{
    const {team,at}=fixture(s);
    const centre=keeperArc(team,at(11,0),K.depthNear);
    assert.ok(Math.abs(centre.z)<1e-9);
    assert.ok(Math.abs((centre.x-team.ownGoalX)*s-K.depthNear)<1e-6);
    for (const z of [-8,8]) {
      const spot=keeperArc(team,at(3,z),K.depthNear);
      assert.ok(spot.z*Math.sign(z)>2.5 && Math.abs(spot.z)<=K.maxZ);
      assert.ok((spot.x-team.ownGoalX)*s>0);
    }
    for(const x of [0,1,2,20,45])for(const z of [0,3.66,20,32]) {
      const p=keeperArc(team,at(x,z),K.depthFar);
      assert.ok(Number.isFinite(p.z) && (p.x-team.ownGoalX)*s>=0 && Math.abs(p.z)<=K.maxZ);
    }
  });
  test('Выход '+s+' · преследователь за спиной и защитник на пути к воротам',()=>{
    const {k,team,at,man}=fixture(s),b=at(11,0);
    const cover=man(12.5,0);
    team.players.push(cover);
    const open=breakaway(k,b,false);
    assert.ok(open && (open.x-team.ownGoalX)*s>3 && (open.x-team.ownGoalX)*s<=K.rushMaxDepth);
    cover.group.position=at(9,0);
    assert.equal(breakaway(k,b,false),null);
    cover.downT=.6;
    assert.ok(breakaway(k,b,false));
    assert.equal(breakaway(k,at(9,16),false),null);
    assert.equal(breakaway(k,at(26,1),false),null);
    assert.equal(breakaway(k,at(-1,1),false),null);
  });
  test('Первый пас '+s+' · закрытое направление и свободный край',()=>{
    const {k,team,man}=fixture(s);
    const near=man(13,7),far=man(16,-10);
    team.players.push(near,far,man(2,2));
    team.opponents.push(man(12,7));
    assert.equal(outlet(k)?.mate,far);
    team.passComplete=()=>.04;
    assert.equal(outlet(k),null);
    team.passComplete=()=>1;
    far.downT=.6;
    assert.equal(outlet(k),null);
    far.downT=0;far.group.position.z=-33;far.vel.z=-4;
    assert.equal(outlet(k),null);
  });
  test('Первый пас '+s+' · переброс прессинга, свободное место и счёт',()=>{
    const {k,team,man}=fixture(s);
    const near=man(14,5),far=man(29,-7);
    team.players.push(near,far);
    const press=man(12,4);
    team.opponents.push(press);
    const pass=outlet(k);
    assert.ok(pass?.lob && pass.mate===far && pass.dir.x*s>0);
    assert.ok(pass.power<=K.clearPower && pass.lift>K.clearLift && pass.flight>1);
    team.opponents.push(man(26,-7));
    assert.equal(outlet(k),null);
    team.opponents=[man(3.5,-.5),press];
    assert.equal(outlet(k),null);
    team.opponents=[];team.urgency=-1;
    assert.equal(outlet(k)?.mate,near);
    team.urgency=1;
    assert.equal(outlet(k)?.mate,far);
  });
  test('Бросок рукой '+s+' · пологий ближний и плавный подъём к дальнему партнёру',()=>{
    const {k,team,man}=fixture(s),mate=man(11.5,0);
    team.players.push(mate);
    const lifts=[10,14,16,18.5].map(d=>{
      mate.group.position.x=k.group.position.x+s*d;
      const pass=outlet(k);
      assert.equal(pass?.lob,false);
      return pass.lift;
    });
    assert.deepEqual(lifts.slice(0,2),[K.throwLift,K.throwLift]);
    assert.ok(lifts[1]<lifts[2] && lifts[2]<lifts[3]);
  });
  test('Отбой '+s+' · свободная сторона при ударе в корпус и запрет поперёк ворот',()=>{
    const {team,at,man}=fixture(s);
    for(const z of [1,-1]) {
      team.opponents=[man(5,4*z)];
      assert.equal(parrySide(team,at(2,.12*z),z),-z);
      assert.equal(parrySide(team,at(2,2.8*z),z),z);
      const wing=freeWing(team.players[0]);
      assert.ok(wing.z*z<0 && wing.x*s>0 && Math.abs(Math.hypot(wing.x,wing.z)-1)<1e-6);
    }
  });
}

test('Низовой блок · считаем первую встречу с голенью между кадрами',()=>{
  const a={x:0,y:.1,z:.55},b={x:0,y:.54,z:.31},v={x:-32,y:0,z:0};
  const hit=shinHit({x:.30,y:.32,z:.43},v,a,b,.19,1/60);
  assert.ok(Math.abs(hit.t-.11/32)<1e-6);
  assert.ok(hit.nx>.99);
  assert.equal(shinHit({x:.30,y:.32,z:1.08},v,a,b,.19,1/60),null);
  assert.equal(shinHit({x:.30,y:.32,z:.43},v,a,b,.19,.001),null);
  assert.equal(shinHit({x:-.26,y:.32,z:.43},v,a,b,.19,1/60),null);
  const foot=shinHit({x:.25,y:.08,z:.65},v,a,b,.19,1/60);
  assert.ok(foot && foot.nz>0);
});
