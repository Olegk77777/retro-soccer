// Независимая проверка сетки реальными результатами из отчёта ЧМ-98.
// Эти счета не импортируются в игру.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCup, currentGame, recordGame, restoreCup, saveData, standings, podium, winner, stagesFor} from '../src/cup.js';

const ids='bra sco mar nor ita chi cmr aut fra rsa ksa den esp nga par bul ned bel kor mex ger usa yug irn rou col eng tun arg jpn jam cro'.split(' ');
const roster=ids.map((id,i)=>({id,attack:94-i%12,middle:90-i%13,defence:90-i%14,keeper:92-i%15,spot:85}));
const goals=(m,id,win=true)=> (m.a===id)===win?[3,1]:[1,3];

test('Франция 98 · восемь исходных групп, те же соперники, дни и города при любом выборе и посеве',()=>{
  const first=createCup(roster,'sco',0);
  assert.deepEqual(first.groups.flat(),ids);
  assert.equal(first.groups.length,8);
  assert.deepEqual(stagesFor(first).slice(3),['1/8 финала','Четвертьфинал','Полуфинал','Финал']);
  const other=createCup([...roster].reverse(),'mar',999);
  assert.deepEqual(first.rounds,other.rounds);
  assert.deepEqual(first.groups,other.groups);
  const pairs=new Set();
  first.rounds.forEach((games,i)=>{
    assert.equal(games.length,16);
    assert.equal(new Set(games.flatMap(g=>[g.a,g.b])).size,32);
    for(const g of games){
      assert.ok(g.day>=[10,16,23][i] && g.day<=[15,22,26][i] && g.city);
      assert.ok(first.groups[g.group].includes(g.a) && first.groups[g.group].includes(g.b));
      pairs.add([g.a,g.b].sort().join('-'));
    }
  });
  assert.equal(pairs.size,48);
  assert.equal(currentGame(first).city,'Сен-Дени');
  assert.equal(currentGame(first).a,'bra');
  assert.equal(currentGame(other).b,'nor');
  assert.deepEqual(standings(first,0).map(row=>row.id),ids.slice(0,4));
  assert.throws(()=>createCup(roster.slice(1),'ita',5));
  assert.throws(()=>createCup([...roster.slice(1),{...roster[0],id:'missing'}],'ita',5));
});

test('Реальные 64 результата приводят к тем же 16 парам плей-офф и пьедесталу',()=>{
  const c=createCup(roster,'fra',98);
  const results=[
    'bra21sco mar22nor ita22chi cmr11aut ksa01den fra30rsa par00bul esp23nga kor13mex ned00bel yug10irn ger20usa eng20tun rou10col arg10jpn jam13cro',
    'sco11nor bra30mar chi11aut ita30cmr rsa11den fra40ksa nga10bul esp00par bel22mex ned50kor ger22yug usa12irn col10tun rou21eng jpn01cro arg50jam',
    'sco03mar bra12nor ita21aut chi11cmr fra21den rsa22ksa esp61bul nga13par bel11kor ned22mex ger20irn usa01yug rou11tun col02eng jpn12jam arg10cro',
    'bra41chi ita10nor nga14den fra10par ger21mex ned21yug arg22eng42 rou01cro',
    'ita00fra34 bra32den ned21arg ger03cro',
    'bra11ned42 fra21cro',
    'ned12cro bra03fra',
  ];
  for(const [i,s] of results.entries()){
    const row=s.split(' ');
    assert.equal(c.rounds[i].length,row.length);
    const ours=currentGame(c);
    let own;
    for(const item of row){
      const [,a,x,y,b,px,py]=item.match(/^([a-z]{3})(\d)(\d)([a-z]{3})(?:(\d)(\d))?$/);
      const game=c.rounds[i].find(m=>m.a===a && m.b===b);
      assert.ok(game,'Нет пары '+item);
      const score={score:[+x,+y]};
      if(px)score.pens=[+px,+py];
      if(item==='fra10par')score.golden=true;
      if(game===ours)own=score;
      else Object.assign(game,score);
    }
    recordGame(c,own);
    if(i===2){
      const best=c.groups.map((_,j)=>standings(c,j).slice(0,2).map(t=>t.id).join(' '));
      assert.deepEqual(best,['bra nor','ita chi','fra den','nga par','ned mex','ger yug','rou eng','arg cro']);
    }
    if(i===5)assert.deepEqual(podium(c),[]);
  }
  assert.equal(c.rounds.flat().length,64);
  assert.deepEqual(podium(c),['fra','bra','cro']);
  assert.equal(c.rounds[6][1].day,12);
  assert.equal(c.rounds[6][1].city,'Сен-Дени');
  assert.equal(c.rounds[6][0].day,11);
  assert.equal(c.rounds[6][0].city,'Париж');
});

test('Войти за каждую из 32 команд, выиграть или сыграть за бронзу, продолжить из сохранения',()=>{
  for(const [i,id] of ids.entries()){
    const bronze=i%2===1;
    let c=createCup(roster,id,i*1234);
    for(let turn=0;turn<7;turn++){
      assert.equal(c.round,turn);
      const m=currentGame(c);
      assert.ok(m);
      if(turn===6)assert.equal(!!m.bronze,bronze);
      const x=goals(m,id,!bronze||turn!==5);
      if(turn===3)recordGame(c,{score:[0,0],pens:x});
      else if(turn===4)recordGame(c,{score:x.map(n=>n===3?2:n),golden:true});
      else recordGame(c,{score:x});
      const data=JSON.parse(JSON.stringify(saveData(c)));
      assert.equal(data.version,2);
      const again=restoreCup(roster.map(t=>({...t,keeper:15})).reverse(),data);
      assert.deepEqual(again,c);
      c=again;
    }
    assert.equal(currentGame(c),null);
    assert.equal(podium(c)[bronze?2:0],id);
    assert.equal(new Set(c.rounds[3].flatMap(m=>[m.a,m.b])).size,16);
    assert.ok(c.rounds.slice(3).flat().every(m=>winner(m)));
    assert.throws(()=>recordGame(c,{score:[1,0]}));
  }
});

test('Третье место в группе и поражение в 1/8 завершают свой путь, остальные играют до финала',()=>{
  for(const turn of [3,4,5]){
    const c=createCup(roster,'jpn',333);
    for(let i=0;i<3;i++){
      const ours=currentGame(c);
      for(const g of c.rounds[i])if(g.group===7 && g!==ours)g.score=g.a==='jam'?[0,2]:[2,0];
      recordGame(c,{score:goals(ours,'jpn',turn>3 || [ours.a,ours.b].includes('jam'))});
    }
    for(let i=3;i<turn;i++)recordGame(c,{score:goals(currentGame(c),'jpn',i!==turn-1)});
    assert.equal(c.results.length,turn);
    assert.equal(c.round,7);
    assert.equal(currentGame(c),null);
    assert.equal(c.rounds.flat().filter(m=>m.score).length,64);
    assert.ok(!podium(c).includes('jpn'));
    if(turn===3)assert.equal(standings(c,7)[2].id,'jpn');
  }
});

test('Старая сетка восстанавливается при расширенном каталоге. Подмена версии сохранения отклоняется',()=>{
  const old=JSON.parse(readFileSync(new URL('../data/packs/retro-legends/pack.json',import.meta.url))).cup.teams.slice(0,12);
  const cup=createCup(old,'cro',1998);
  for(let i=0;i<3;i++)recordGame(cup,{score:currentGame(cup).a==='cro'?[2,0]:[0,2]});
  const snapshot=saveData(cup);
  assert.equal(snapshot.version,1);
  const restored=restoreCup(roster,snapshot);
  assert.deepEqual(currentGame(restored),{a:'cro',b:'fra'});
  for(let i=0;i<3;i++)recordGame(restored,{score:currentGame(restored).a==='cro'?[2,0]:[0,2]});
  assert.deepEqual(podium(restored),['cro','eng','ned']);
  assert.equal(restored.rounds.flat().length,26);
  assert.equal(restoreCup(roster,{...snapshot,version:2}),null);
  const modern=saveData(createCup(roster,'usa',1998));
  assert.equal(restoreCup(roster,{...modern,version:1}),null);
  assert.equal(restoreCup(roster,{...modern,results:Array(8).fill({score:[0,0]})}),null);
});
