import test from 'node:test';
import assert from 'node:assert/strict';
import {createCup, standings, currentGame, recordGame, restoreCup, saveData, winner, podium} from '../src/cup.js';
import {Fixture,endOfPeriod} from '../src/fixture.js';
import {clockText,goalMinute} from '../src/telecast.js';

const teams=Array.from({length:12},(_,i)=>({id:'id'+i,attack:88-i,defence:88,keeper:90,spot:85}));
const goals=(match,id,win=true)=>((match.a===id)===win?[2,0]:[0,2]);
test('Жеребьёвка, три тура, восемь разных четвертьфиналистов, бронза и финал',()=>{
  for(let seed=1;seed<=100;seed++){
    const cup=createCup(teams,teams[seed%12].id,seed);
    assert.equal(new Set(cup.groups.flat()).size,12);
    const opponents=new Set();
    for(let i=0;i<6;i++){
      const m=currentGame(cup);
      assert.ok([m.a,m.b].includes(cup.player));
      if(i<3)opponents.add(m.a===cup.player?m.b:m.a);
      if(i===3){
        const sides=cup.rounds[3].flatMap(x=>[x.a,x.b]);
        assert.equal(new Set(sides).size,8);
        for(const pair of cup.rounds[3])assert.ok(!cup.groups.some(g=>g.includes(pair.a)&&g.includes(pair.b)));
      }
      recordGame(cup,{score:goals(m,cup.player)});
      assert.deepEqual(restoreCup(teams,saveData(cup)),cup);
    }
    assert.equal(opponents.size,3);
    assert.equal(podium(cup)[0],cup.player);
    assert.equal(cup.rounds.flat().length,26);
    assert.equal(new Set(podium(cup)).size,3);
    for(const m of cup.rounds.flat())assert.ok(m.score && (m.group!=null||winner(m)));
    assert.equal(currentGame(cup),null);
  }
});
test('Ничьи дают одно очко. Равенство решают разница и голы, затем личная встреча',()=>{
  const cup=createCup(teams,'id0',77);
  for(const turn of cup.rounds) for(const game of turn) game.score=[0,0];
  const table=standings(cup,0);
  assert.ok(table.every(t=>t.points===3 && t.played===3));
  const [a,b,c,d]=cup.groups[0];
  for(const game of cup.rounds.flat().filter(m=>m.group===0)){
    const pair=[game.a,game.b];
    const best=[[a,b],[b,c],[c,a],[a,d],[b,d]].find(([x,y])=>pair.includes(x)&&pair.includes(y));
    game.score=best?goals(game,best[0]):[0,0];
  }
  assert.deepEqual(standings(cup,0).map(t=>t.id),[a,b,c,d]);
});
test('Серия отдельно от счёта. Проигравшие в полуфинале играют за бронзу',()=>{
  const cup=createCup(teams,'id1',87);
  for(let i=0;i<3;i++) recordGame(cup,{score:goals(currentGame(cup),cup.player)});
  assert.throws(()=>recordGame(cup,{score:[1,1]}));
  assert.throws(()=>recordGame(cup,{score:[1,1],pens:[4,4]}));
  recordGame(cup,{score:[1,1],pens:goals(currentGame(cup),cup.player)});
  recordGame(cup,{score:goals(currentGame(cup),cup.player,false)});
  assert.ok(currentGame(cup).bronze);
  recordGame(cup,{score:goals(currentGame(cup),cup.player)});
  assert.equal(podium(cup)[2],cup.player);
  assert.throws(()=>recordGame(cup,{score:[0,1]}));
});
test('Вылет из группы завершает оставшиеся матчи. Чужое или битое сохранение отклоняется',()=>{
  const cup=createCup(teams,'id0',66);
  for(let i=0;i<3;i++)recordGame(cup,{score:goals(currentGame(cup),cup.player,false)});
  assert.ok(!currentGame(cup) && !podium(cup).includes(cup.player));
  assert.equal(restoreCup(teams,{...saveData(cup),player:'XX'}),null);
  assert.equal(restoreCup(teams,{...saveData(cup),results:[{score:[-1,2]}]}),null);
  assert.equal(restoreCup(teams,null),null);
});
test('После 90 минут меняются ворота дважды, табло показывает время до 120-й',()=>{
  const f=new Fixture(),m={teams:[{side:1},{side:-1}]};
  f.reset(m,0);
  f.changeEnds(m);
  assert.equal(f.changeEnds(m),0);
  assert.equal(m.clock,5400);
  assert.equal(m.teams[0].side,1);
  assert.equal(need(f),true);
  assert.equal(clockText(5525,3),'92:05');
  assert.equal(goalMinute(6320,3),'105+1′');
  assert.equal(f.changeEnds(m),1);
  assert.equal(m.teams[0].side,-1);
  assert.equal(m.clock,6300);
  assert.equal(endOfPeriod(4),7200);
  assert.equal(goalMinute(7210,4),'120+1′');
  assert.equal(need(f),false);
  function need(f){return f.intervalAfter(true,[0,0]);}
});

test('Правка оценок и порядка сборных не меняет сыгранные матчи',()=>{
  const cup=createCup(teams,'id1',2);
  for(let i=0;i<3;i++)recordGame(cup,{score:goals(currentGame(cup),cup.player)});
  const changed=teams.map(t=>({...t,attack:33})).reverse();
  assert.deepEqual(restoreCup(changed,saveData(cup)),cup);
});
