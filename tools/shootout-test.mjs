import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Series, penaltyAim } from '../src/penalties.js';
import { positionsForKick } from '../src/free-kick.js';

for(const first of [0,1]) {
  test('Серию нельзя выиграть раньше времени. Досрочное 3:0, первым бьёт '+first,()=>{
    const s=new Series(first);
    for(let k=0;k<6;k++) {
      assert.equal(s.winner,null);
      assert.equal(s.next,(k+first)%2);
      assert.equal(s.deciding,k===5);
      s.record(k%2?'saved':'goal',k);
    }
    assert.equal(s.winner,first);
    assert.equal(s.score[first],3);
    assert.equal(s.score[1-first],0);
    assert.equal(s.next,null);
    assert.equal(s.record('goal',7),false);
    assert.equal(s.shots.length,6);
  });
  test('При равенстве после 5:5 обязательно дождаться ответного удара '+first,()=>{
    const s=new Series(first);
    for(let k=0;k<10;k++)s.record('goal',k);
    assert.equal(s.winner,null);
    assert.equal(s.round,6);
    s.record('goal',9);
    assert.equal(s.winner,null);
    assert.ok(s.deciding);
    s.record('goal',11);
    s.record('wide',5);
    assert.equal(s.winner,null);
    assert.ok(s.deciding);
    s.record('goal',4);
    assert.equal(s.winner,1-first);
  });
  test('Каждый из 11 исполнителей бьёт до второго круга '+first,()=>{
    const s=new Series(first),list=Array.from({length:11},(_,i)=>({number:i}));
    const seen=[new Set(),new Set()];
    for(let k=0;k<22;k++) {
      const p=s.taker(list);
      seen[s.next].add(p);
      if(k>19)assert.equal(p,list[0]);
      s.record('wide',p.number);
    }
    for(const set of seen)assert.equal(set.size,11);
    assert.equal(s.taker(list),list[9]);
  });
}
test('Перебор всех последовательностей первых 10 попыток',()=>{
  for(let i=0;i<1024;i++) {
    const s=new Series(i%2);
    for(let k=0;k<10 && s.next!==null;k++) {
      assert.equal(s.next,(i+k)%2);
      s.record(i & 1<<k?'goal':'saved',k);
    }
    if(s.winner===null) {
      assert.equal(s.shots.length,10);
      assert.equal(s.score[0],s.score[1]);
    } else {
      const other=1-s.winner;
      const remaining=5-s.shots.filter(a=>a.team===other).length;
      assert.ok(s.score[s.winner]>s.score[other]+remaining);
    }
  }
});
test('Горизонтальное управление серией. Точный центр и обе оси стика',()=>{
  assert.equal(penaltyAim({x:0,z:0}),0);
  assert.equal(penaltyAim({x:-1,z:0}),-1);
  assert.equal(penaltyAim({x:0,z:1}),1);
  assert.equal(penaltyAim({x:.28,z:.03}),.28);
});
test('Перед серией все ждут в центре, в том числе если бить выходит вратарь',()=>{
  const make=side=>{
    const players=Array.from({length:11},(_,i)=>({number:i}));
    return {side,players,fieldPlayers:players.slice(1),keeper:players[0]};
  };
  for(const n of [0,9]) {
    const team=make(1),def=make(-1),taker=team.players[n];
    const spots=positionsForKick({team,taker,type:'penalty',series:true,x:41.5,z:0},def);
    assert.equal(spots.size,22);
    assert.ok(spots.get(taker).x<41.5 && spots.get(taker).x>36);
    assert.ok(spots.get(def.keeper).x>52);
    const seen=[];
    for(const [p,spot] of spots) if(p!==taker && p!==def.keeper && p!==team.keeper) {
      assert.ok(Math.hypot(spot.x,spot.z)<9.15);
      assert.ok(seen.every(q=>Math.hypot(q.x-spot.x,q.z-spot.z)>1));
      seen.push(spot);
    }
  }
});
