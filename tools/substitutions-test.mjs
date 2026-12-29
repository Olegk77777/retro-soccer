// Две реальные схемы игры и отдельные вымышленные запасные публичного пака.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Bench,coachChange} from '../src/bench.js';
import {SKILLS,TRAITS,rate} from '../src/skills.js';

const json=f=>JSON.parse(readFileSync(new URL('../data/packs/retro-legends/'+f,import.meta.url),'utf8'));
const lists=json('reserves.json');
function side(key) {
  const data={...json('teams/'+key+'.json'),bench:lists[key]};
  const roster=data.squad.map((look,i)=>({look,number:look.number,duty:i,homeIdx:i,
    isKeeper:i===0,fitness:{condition:1},cautions:0}));
  const team={data,roster,players:roster};
  team.bench=new Bench(team);
  return team;
}

for(const k of ['home','away']){
  test(k+' · отдельные номера и полные навыки семи запасных',()=>{
    const t=side(k),teams=[...t.data.squad,...t.bench.pool];
    assert.equal(t.bench.pool.length,7);
    assert.equal(new Set(teams.map(p=>p.number)).size,18);
    assert.equal(new Set(teams.map(p=>p.name)).size,18);
    assert.equal(t.bench.pool.filter(p=>p.profile.position==='GK').length,1);
    for(const p of t.bench.pool) {
      assert.ok(p.name && p.head && ['R','L','B'].includes(p.profile.foot));
      assert.deepEqual(Object.keys(p.skills).sort(),Object.keys(SKILLS).sort());
      assert.ok(Object.values(p.skills).every(n=>Number.isInteger(n)&&n>0&&n<=100));
      assert.ok(p.profile.traits.every(a=>a in TRAITS),p.name);
      const rating=rate(p.skills,p.profile.position);
      assert.ok(rating>=73 && rating<=91,p.name+' '+rating);
    }
  });
  test(k+' · очередь, отмена, дисквалификация, запрет на обратный выход',()=>{
    const t=side(k),b=t.bench,[gk,back,wide,mid,wing]=b.pool;
    const [goal,a,c,d,e]=t.players;
    assert.equal(b.left,3);
    assert.equal(b.add(a,gk),false);
    assert.equal(b.add(goal,back),false);
    assert.equal(b.add(goal,gk),true);
    assert.equal(b.add(c,back),true);
    assert.equal(b.add(d,back),false);
    assert.equal(b.add(c,wide),false);
    assert.equal(b.add(e,wide),true);
    assert.equal(b.add(a,mid),false);
    b.cancel(goal);
    assert.equal(b.add(a,mid),true);
    e.sentOff=true;
    b.prune();
    assert.equal(b.pending.length,2);
    assert.equal(b.add(e,wing),false);
    const sub={...c,look:back,number:back.number};
    t.players=t.roster.map(p=>p===c?sub:p);
    b.commit(c,sub,'63′');
    assert.equal(b.left,1);
    assert.equal(b.add(d,back),false);
    assert.equal(b.add(d,c.look),false);
    assert.equal(b.add(c,wide),false);
    assert.equal(b.add(sub,wing),true);
    b.reset();
    assert.equal(b.left,3);
    assert.equal(b.history.length+b.pending.length,0);
  });
  test(k+' · решение тренера по позиции, минуте, силам и счёту',()=>{
    const t=side(k), b=t.bench;
    assert.equal(coachChange(t,20,-2),null);
    assert.equal(coachChange(t,63,0),null);
    t.players[5].fitness.condition=.35;
    const change=coachChange(t,64,0);
    assert.equal(change.off,t.players[5]);
    assert.ok(!['GK','CB'].includes(change.on.profile.position));
    t.players[5].sentOff=true;
    assert.notEqual(coachChange(t,80,-1)?.off,t.players[5]);
    for(let i=0;i<3;i++)assert.ok(b.add(t.players[1+i],b.pool[1+i]));
    assert.equal(coachChange(t,82,-1),null);
  });
}
test('При загрузке старого состава замены скрыты',()=>{
  const t=side('home');
  delete t.data.bench;
  t.bench=new Bench(t);
  assert.equal(t.bench.left,0);
  assert.equal(coachChange(t,87,-1),null);
});
