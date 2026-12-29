import test from 'node:test';
import assert from 'node:assert/strict';
import { trapOutlet, intent } from '../src/ai/tactics.js';

const player=(x,z,homeIdx=5)=>({group:{position:{x,z}},homeIdx,vel:{x:0,z:0}});
function scenario(side) {
  const owner=player(side*18,11), outlet=player(side*10,5);
  const press=player(side*14,7,9), cover=player(side*11,6,7), helper=player(side*8,3);
  const team={
    plan:'press',recovery:2,side,attacking:false,marks:new Map(),airGuards:new Map(),
    match:{state:'play',toucher:owner}, chaser:press,coverer:cover,
    players:[press,cover,helper,player(side*12,7,2)],opponents:[owner,outlet]
  };
  return {team,helper,outlet};
}
test('при потере страхующий и защитники остаются на месте, полузащитник режет передачу',()=>{
  for(const side of [1,-1]) {
    const {team,helper,outlet}=scenario(side);
    const lane=trapOutlet(team);
    assert.equal(lane.p,helper);
    assert.equal(lane.to,outlet);
    assert.ok(lane.x*side>10 && lane.x*side<18 && lane.z>5 && lane.z<11);
    team.marks.set(helper,outlet);
    assert.equal(trapOutlet(team),null);
    team.marks.clear();
    team.match.controlled=helper;
    assert.equal(trapOutlet(team),null);
  }
});
test('помощь в прессинге заканчивается при смене ситуации',()=>{
  for(const change of [{attacking:true},{plan:'block'},{recovery:0}]) {
    const {team}=scenario(1);
    Object.assign(team,change);
    assert.equal(trapOutlet(team),null);
  }
  const {team,helper}=scenario(1);
  helper.fitness={reserve:.05};
  assert.equal(trapOutlet(team),null);
});
test('ручной план имеет приоритет над счётом, тренер продолжает читать концовку',()=>{
  assert.equal(intent('auto',-.8),-.8);
  assert.ok(intent('press',-1)>.6 && intent('block',1)<-.6);
  assert.ok(intent('press',0)<intent('press',1));
});
