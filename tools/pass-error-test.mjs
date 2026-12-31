// Ошибка обычного паса: опека, разворот корпуса, усталость и хладнокровие.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {passError,passRush,slipPass} from '../src/ai/tactics.js';
import {matchRandom,sequence} from '../src/match-random.js';

// Пасующий в центре поля, соперник в gap метрах сбоку, пас вдоль оси x.
function passer({gap=9,turn=0,load=0,calm=1,level=1,human=false}={}) {
  const match={state:'play'};
  const team={match,ai:{...CONFIG.ai,passError:{...CONFIG.ai.passError,level}}};
  const at=(x,z)=>({position:{x,z}});
  team.opponents=[{downT:0,group:at(0,gap)},{downT:0,group:at(40,0)}];
  match.humanTeam=human ? team : null;
  const p={team,rot:Math.PI/2+turn,vel:{x:2,z:0},group:at(0,0),
    ability:{pressure:calm},fitness:{load}};
  return {p,match,near:team.opponents[0],err:passError(p,1,0)};
}

test('пас портят опека, разворот и усталость, хладнокровный ошибается меньше',()=>{
  const e=o=>passer(o).err,E=CONFIG.ai.passError;
  assert.equal(e(),0);
  assert.ok(Math.abs(e({gap:1})-E.base*E.rush)<1e-9);
  assert.ok(e({gap:2})>0 && e({gap:2})<e({gap:1}));
  assert.equal(e({gap:3.3}),0);
  assert.ok(e({gap:1,turn:Math.PI/2})>e({gap:1}));
  assert.ok(Math.abs(e({gap:1,turn:1})-e({gap:1,turn:-1}))<1e-12);
  assert.ok(e({gap:1,load:1})>e({gap:1}));
  assert.ok(e({gap:1,calm:.8})<e({gap:1}) && e({gap:1})<e({gap:1,calm:1.2}));
});

test('человеку 60 % ошибки, уровень множит, вратарь и лежачий не прижимают',()=>{
  const E=CONFIG.ai.passError,base=passer({gap:1}).err;
  assert.ok(Math.abs(passer({gap:1,human:true}).err-base*E.human)<1e-12);
  assert.ok(Math.abs(passer({gap:1,level:1.35}).err-base*1.35)<1e-12);
  const {p,near}=passer({gap:1});
  near.downT=1;
  assert.equal(passRush(p),0);
  near.downT=0;near.isKeeper=true;
  assert.equal(passRush(p),0);
});

test('срыв редкий, но заметный: и мимо, и слабее, у человека мягче',()=>{
  const E=CONFIG.ai.passError,roll={vel:{x:4,z:1}};
  const kicks=human=>{
    matchRandom.next=sequence(38);
    const {p}=passer({gap:1,human}),out=[];
    for(let i=0;i<4000;i++) {
      const dir={x:1,z:0},power=slipPass(p,roll,dir);
      assert.ok(Math.abs(Math.hypot(dir.x,dir.z)-1)<1e-9);
      assert.ok(power<=1 && power>=1-E.power*E.cap-1e-9);
      out.push([Math.abs(Math.atan2(dir.z,dir.x)),Math.sign(dir.z),power]);
    }
    return out;
  };
  const share=(a,f)=>a.filter(f).length/a.length;
  const ai=kicks(false),man=kicks(true);
  // На 14 метрах партнёр успевает к мячу в 1,2 м от себя и редко к двум с половиной
  assert.ok(share(ai,k=>k[0]*14<1.2)>.55);
  assert.ok(share(ai,k=>k[0]*14>2.5)>.1 && share(ai,k=>k[0]*14>2.5)<.3);
  assert.ok(Math.abs(share(ai,k=>k[1]>0)-.5)<.03,'в обе стороны поровну');
  assert.ok(Math.max(...ai.map(k=>k[0]))<=E.cap+1e-9);
  assert.ok(Math.max(...man.map(k=>k[0]))<=E.cap*E.human+1e-9);
  assert.ok(share(man,k=>k[0]*14>2.5)<share(ai,k=>k[0]*14>2.5)/2);
});

test('стандарт, передача в касание и выключатель ничего не добавляют',()=>{
  const {p,match}=passer({gap:1}),roll={vel:{x:4,z:1}};
  matchRandom.next=sequence(38);
  const next=matchRandom.next();
  matchRandom.next=sequence(38);
  const clean=ball=>{
    const dir={x:.6,z:.8};
    assert.equal(slipPass(p,ball,dir),1);
    assert.deepEqual(dir,{x:.6,z:.8});
  };
  clean({vel:{x:-9,z:0}}); // мяч приходит на скорости — цена касания уже есть
  match.state='restart';clean(roll);
  match.state='play';
  p.team.ai.passError.base=0;clean(roll);
  assert.equal(matchRandom.next(),next,'случайность не тронута');
});
