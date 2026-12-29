import test from 'node:test';
import assert from 'node:assert/strict';
import { playOn } from '../src/advantage.js';

for(const side of [1,-1]) {
  function attack(x=24,z=0) {
    const team={side,players:[],opponents:[]};
    const put=(list,x,z)=>{const p={team,group:{position:{x:side*x,z}}};list.push(p);return p;};
    const victim=put(team.players,14,0),mate=put(team.players,x,z);
    const m={ball:{mesh:{position:{x:side*16,z:0,y:.11}},vel:{x:side*13,y:.2,z:0}},possession:team};
    return {m,victim,mate,marker:(x,z)=>put(team.opponents,x,z)};
  }
  test('Сбитый отдал пас. Судья видит партнёра по ходу мяча '+side,()=>{
    const {m,victim,mate,marker}=attack();
    assert.equal(playOn(m,victim),'pass');
    m.offside={beyond:[mate]};
    assert.equal(playOn(m,victim),null);
    m.offside=null;
    const rival=marker(20,0);
    assert.equal(playOn(m,victim),null);
    rival.downT=.9;
    assert.equal(playOn(m,victim),'pass');
    mate.tackleT=.15;
    assert.equal(playOn(m,victim),null);
  });
  test('Потеря мяча и свободный партнёр вне радиуса приёма '+side,()=>{
    const {m,victim,mate}=attack(20,12);
    assert.equal(playOn(m,victim),null);
    m.ball.vel.x=0;
    assert.equal(playOn(m,victim),null);
    m.toucher=mate;
    assert.equal(playOn(m,victim),null);
    mate.group.position.z=0;
    mate.group.position.x=side*16.3;
    assert.equal(playOn(m,victim),'pass');
  });
  test('На ударе игра продолжается, если мяч действительно летит к воротам '+side,()=>{
    const {m,victim}=attack(7,20);
    m.shotBy=victim;m.ball.mesh.position.x=side*31;
    m.ball.vel.x=side*22;
    assert.equal(playOn(m,victim),'shot');
    m.ball.vel.x*=-1;
    assert.equal(playOn(m,victim),null);
  });
}
