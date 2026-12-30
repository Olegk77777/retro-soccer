// Проверяем весь путь от первой афиши до финала, в том числе результаты
// сезона 1998/99. Порядок матчей в парах см. исследование 26.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCup,currentGame,recordGame,restoreCup,saveData,standings,podium,stagesFor,winner} from '../src/cup.js';
import {runnersUp,aggregate,tieLead} from '../src/europe.js';
import {Fixture} from '../src/fixture.js';

const ids='zag ams por pir trn ist bil tro grz msk mad mil bro mun mcr bcn ath kyv lan lon ksr lis ein hel'.split(' ');
const teams=ids.map(id=>({id,attack:85,middle:83,keeper:86,spot:81,defence:79}));
function win(cup){
  recordGame(cup,{score:currentGame(cup).a===cup.player?[2,0]:[0,2]});
}

test('Лига корон · 6 групп, 72 разные пары с учётом поля, исторические результаты дают те же восемь клубов',()=>{
  const cup=createCup(teams,'kyv',42);
  assert.equal(cup.version,3);
  assert.deepEqual(cup.groups.flat(),ids);
  assert.equal(stagesFor(cup).length,11);
  const pairs=new Set();
  for(const games of cup.rounds) {
    assert.equal(games.length,12);
    assert.equal(new Set(games.flatMap(g=>[g.a,g.b])).size,24);
    for(const {a,b} of games)pairs.add(a+b);
  }
  assert.equal(pairs.size,72);
  assert.equal(cup.rounds[0].find(g=>g.a==='mad').city,'Севилья');
  assert.equal(cup.rounds[3].find(g=>g.a==='grz').date,'5 ноября');
  assert.equal(cup.rounds[4].find(g=>g.a==='ist').date,'2 декабря');
  for(const group of cup.groups)for(const a of group)for(const b of group)if(a!==b)assert.ok(pairs.has(a+b));
  // Счёт по порядку пар в каждом туре (две встречи в каждой группе).
  const history=[
    '00 22 21 20 10 30 20 31 01 21 11 30',
    '22 11 21 11 30 00 30 11 11 21 20 10',
    '02 20 21 10 21 61 11 15 00 31 02 21',
    '21 33 22 20 10 26 12 50 20 33 02 11',
    '21 11 11 21 11 10 31 10 21 01 13 13',
    '10 21 21 00 20 12 22 31 21 13 52 22'
  ];
  for(const [group,line] of history.entries()) {
    const games=cup.rounds.flat().filter(g=>g.group===group);
    line.split(' ').forEach((s,i)=>games[i].score=[+s[0],+s[1]]);
  }
  assert.deepEqual(cup.groups.map((_,i)=>standings(cup,i)[0].id),['pir','trn','mil','mun','kyv','ksr']);
  assert.deepEqual(runnersUp(cup).slice(0,2).map(t=>t.id),['mad','mcr']);
  assert.deepEqual(cup.groups.map((_,i)=>standings(cup,i).map(t=>t.points)),
    [[11,8,7,7],[8,8,8,6],[13,12,8,1],[11,10,8,3],[11,8,8,6],[13,8,7,5]]);
});

test('Лига корон · личные встречи и выездные мячи важнее общей разницы в группе',()=>{
  const cup=createCup(teams,'zag',50);
  for(const g of cup.rounds.flat().filter(g=>!g.group)){
    const [a,b]=[g.a,g.b];
    g.score=a==='zag' && b==='ams'?[1,0]:a==='ams' && b==='zag'?[2,1]:
      a==='ams'?[5,0]:b==='ams'?[0,5]:a==='zag'?[1,0]:b==='zag'?[0,1]:[0,0];
  }
  assert.deepEqual(standings(cup,0).map(t=>t.id).slice(0,2),['zag','ams']);
});
test('Лига корон · у вторых мест важны голы в гостях, затем рейтинги страны и клуба',()=>{
  const cup=createCup(teams,'pir',1998);
  for(const game of cup.rounds.flat())game.score=[0,0];
  assert.deepEqual(runnersUp(cup).map(r=>r.id),['bcn','mad','bil','ein','lon','por']);
  // У каждого второго по 12 очков и 5:2. У Амстердама три гостевых гола, у остальных два.
  for(const m of cup.rounds.flat()){
    const ids=cup.groups[m.group], i=ids.indexOf(m.a), j=ids.indexOf(m.b);
    m.score=i<j?[1,0]:[0,1];
    if(m.group===0 && i===2 && j===1)m.score=[0,2];
    if(m.group!==0 && i===1 && j===2)m.score=[2,0];
  }
  const seconds=runnersUp(cup);
  assert.ok(seconds.every(t=>t.points===12 && t.for===5 && t.against===2));
  assert.deepEqual(seconds.slice(0,2).map(t=>t.id),['ams','mun']);
});

test('Лига корон · жеребьёвка, смена полей, отдельные сохранения и одно место в финале для каждого из 24 клубов',()=>{
  for(const [seed,id] of ids.entries()) {
    let cup=createCup(teams,id,seed);
    for(let i=0;i<11;i++) {
      assert.equal(cup.round,i);
      if(i===6){
        const second=runnersUp(cup).slice(0,2).map(t=>t.id);
        const q=cup.rounds[i];
        assert.equal(q.length,4);
        assert.equal(new Set(q.flatMap(m=>[m.a,m.b])).size,8);
        assert.ok(q.every(m=>!second.includes(m.b)&&!cup.groups.some(g=>g.includes(m.a)&&g.includes(m.b))));
      }
      if(i===7||i===9)for(const [k,m] of cup.rounds[i].entries()){
        const before=cup.rounds[i-1][k];
        assert.deepEqual([m.a,m.b,m.first],[before.b,before.a,before.score]);
      }
      if(i===10)assert.equal(currentGame(cup).city,'Барселона');
      win(cup);
      const data=JSON.parse(JSON.stringify(saveData(cup)));
      assert.equal(restoreCup(teams,{...data,version:2}),null);
      const copy=restoreCup([...teams].reverse(),data);
      assert.deepEqual(copy,cup);
      cup=copy;
    }
    assert.equal(podium(cup)[0],id);
    assert.equal(podium(cup).length,2);
    assert.equal(cup.rounds.flat().length,85);
    assert.ok(cup.rounds.flat().every(m=>m.score && (!m.first||winner(m))));
  }
});
test('Лига корон · выездной гол, 105-я минута и серия при ненулевой разнице ответной встречи',()=>{
  const first=[2,1];
  assert.deepEqual(aggregate(first,[1,0]),[2,2]);
  assert.equal(tieLead(first,[1,0]),1);
  assert.equal(tieLead(first,[2,1]),0);
  assert.equal(tieLead(first,[3,2]),-1);
  assert.equal(tieLead(first,[1,1]),-1);
  const f=new Fixture();
  f.period=2;
  assert.ok(f.intervalAfter(true,[2,1],first));
  assert.ok(!f.intervalAfter(true,[1,1],first));
  f.period=3;
  assert.ok(f.intervalAfter(true,[3,1],first));
  f.period=4;
  assert.ok(!f.intervalAfter(true,[2,1],first));
  const cup=createCup(teams,'mcr',19);
  for(let i=0;i<6;i++)win(cup);
  assert.throws(()=>recordGame(cup,{score:[1,1],pens:[5,4]}));
  recordGame(cup,{score:first});
  assert.throws(()=>recordGame(cup,{score:[2,1]}));
  assert.throws(()=>recordGame(cup,{score:[1,0],golden:true}));
  assert.throws(()=>recordGame(cup,{score:[1,1],pens:[4,3]}));
  const m=currentGame(cup);
  recordGame(cup,{score:[2,1],pens:m.a===cup.player?[4,3]:[3,4]});
  assert.equal(winner(m),'mcr');
  recordGame(cup,{score:[0,0]});
  const semi=currentGame(cup);
  recordGame(cup,{score:[0,0],pens:semi.a===cup.player?[4,2]:[2,4]});
  const final=currentGame(cup);
  recordGame(cup,{score:[1,0],golden:true});
  assert.equal(podium(cup)[0],final.a);
  assert.ok(final.golden);
});
test('Лига корон · вылет в группе доигрывает сетку, техническое поражение в ответном матче не даёт пройти',()=>{
  const cup=createCup(teams,'kyv',1998);
  for(let i=0;i<6;i++)recordGame(cup,{score:currentGame(cup).a==='kyv'?[0,3]:[3,0]});
  assert.equal(cup.results.length,6);
  assert.equal(currentGame(cup),null);
  assert.equal(cup.rounds.flat().length,85);
  assert.ok(!podium(cup).includes('kyv'));
  assert.deepEqual(restoreCup(teams,saveData(cup)),cup);
  const corrupt={...saveData(cup),results:[{score:[0,0],forfeit:true}]};
  assert.equal(restoreCup(teams,corrupt),null);
  assert.equal(winner({a:'zag',b:'pir',first:[0,5],score:[0,3],forfeit:true}),'pir');
});
