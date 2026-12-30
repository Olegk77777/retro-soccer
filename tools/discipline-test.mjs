// Судья принимает одинаковое решение за обе команды и в обоих таймах.
import test from 'node:test';
import assert from 'node:assert/strict';
import { verdict, MatchBook } from '../src/discipline.js';
import { assignLines } from '../src/lineup.js';
import { Series } from '../src/penalties.js';

const player=(x,z)=>({group:{position:{x,z}},facing:{x:1,z:0}});
function breakaway(side=1) {
  const p=player(32*side,1);
  const v=player(33*side,1);
  v.team={side};
  p.team={players:[{...player(side*50,0),isKeeper:true},p,player(25*side,3)]};
  const hit={speed:4,back:false,angle:0,straight:.72,played:false,
    speedX:5*side,speedZ:0,owned:true,height:.15,gap:.74};
  return {p,v,hit};
}

for(const s of [1,-1]) {
  test('Лишение явного момента требует контроля, курса к воротам и отсутствия страховки '+s,()=>{
    const {p,v,hit}=breakaway(s);
    const decide=extra=>verdict(p,v,{...hit,...extra})?.reason;
    assert.equal(decide({}),'chance');
    for(const opt of [{owned:false},{speedX:-5*s},{speedX:0,speedZ:6},{height:2.2},{gap:3.5}])
      assert.notEqual(decide(opt),'chance');
    p.team.players.push(player(41*s,1));
    assert.notEqual(decide({}),'chance');
    p.team.players.at(-1).group.position.z=18;
    assert.equal(decide({}),'chance');
    v.group.position.z=27;
    assert.notEqual(decide({}),'chance');
  });
}
test('Обычный фол, запоздалый подкат, рискованный и опасный сзади',()=>{
  const {p,v,hit}=breakaway();
  hit.owned=false;
  assert.equal(verdict(p,v,hit),null);
  assert.equal(verdict(p,v,{...hit,gap:4.2,speed:5.2,straight:.82}).kind,'yellow');
  const back={...hit,back:true,angle:.98,straight:.89,speed:5};
  assert.equal(verdict(p,v,back).kind,'yellow');
  assert.equal(verdict(p,v,{...back,speed:7}).kind,'red');
  assert.notEqual(verdict(p,v,{...back,speed:7,straight:.12})?.kind,'red');
});
test('Отложенная карточка, вторая жёлтая и сброс на реванше',()=>{
  const {p,v,hit}=breakaway();
  const book=new MatchBook();
  const late={...hit,gap:4.2,owned:false,speed:5.4,straight:.82};
  const m={roster:[p,v],teams:[p.team,v.team],replay:{elapsed:12},clock:450,fixture:{period:1}};
  book.reset(m);
  assert.equal(book.note(m,p,v,late).kind,'yellow');
  assert.equal(p.cautions,0);
  assert.equal(book.pending.length,1);
  assert.equal(book.issue(m).kind,'yellow');
  assert.equal(p.cautions,1);
  assert.equal(book.pending.length,0);
  book.note(m,p,v,late);
  assert.equal(book.issue(m).kind,'second');
  assert.equal(p.cautions,2);
  assert.equal(p.sentOff,true);
  assert.equal(book.history.length,2);
  book.reset(m);
  assert.equal(p.sentOff,false);assert.equal(p.cautions,0);
  assert.equal(book.history.length,0);
});
test('Систематические нарушения дают предупреждение один раз',()=>{
  const {p,v,hit}=breakaway();
  hit.owned=false;
  const book=new MatchBook(),m={roster:[p,v],teams:[p.team,v.team],replay:{elapsed:12},clock:450,fixture:{period:1}};
  book.reset(m);
  for(let i=0;i<3;i++) book.note(m,p,v,hit);
  assert.equal(book.issue(m).reason,'repeat');
  assert.equal(book.note(m,p,v,hit),null);
  assert.equal(p.cautions,1);
});

test('Потеря любого из четырёх полевых не даёт удалённым выйти к центру, в защиту или к точке',()=>{
  const t={style:{tactics:{kickoff:[9,10],setPieces:{penalty:9}}}};
  const roster=t.roster=Array.from({length:11},(_,i)=>({homeIdx:i,team:t,isKeeper:i===0,number:i+1}));
  const series=new Series(0);
  for(const ids of [[1],[2],[9],[10],[3,4],[9,10],[1,2,3,4],[3,7,9,10]]) {
    for(const p of roster)p.sentOff=ids.includes(p.homeIdx);
    t.players=roster.filter(p=>!p.sentOff);
    assignLines(t);
    assert.equal(new Set(t.kickPair).size,2);
    assert.equal(t.backs.length,4);
    assert([...t.kickPair,...t.backs,...t.attackers].every(p=>p && !p.sentOff && !p.isKeeper));
    const order=new Set();
    for(let j=0;j<t.players.length;j++) {
      series.shots.length=2*j;
      const who=series.taker(t.players);
      assert(who&&!who.sentOff);
      order.add(who);
    }
    assert.equal(order.size,t.players.length);
    assert.equal([...order].at(-1),roster[0]);
  }
});

test('Жёсткая игра корпусом и опасный подкат сзади различаются. Срыв выхода остаётся удалением',()=>{
  const {p,v,hit}=breakaway();
  const charge={...hit,shoulder:true,angle:.95,back:true,straight:.85,speed:6.9};
  assert.equal(verdict(p,v,{...charge,owned:false}).kind,'yellow');
  assert.equal(verdict(p,v,charge).reason,'chance');
  assert.equal(verdict(p,v,{...charge,shoulder:false}).reason,'danger');
});
