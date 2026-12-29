// Границы таймов, табло и независимость автора удара от стороны поля.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, goalMinute } from '../src/telecast.js';
import { Fixture, endOfPeriod, stoppageTime } from '../src/fixture.js';

test('добавленную минуту первого тайма не путаем с началом второго', () => {
  assert.equal(clockText(2700,1),'45:00');
  assert.equal(clockText(2700.5,1),'45+1′');
  assert.equal(goalMinute(2760.1,1),'45+2′');
  assert.equal(clockText(2700.5,2),'45:00');
  assert.equal(goalMinute(2700.5,2),'46′');
  assert.equal(clockText(5461,2),'90+2′');
  assert.equal(clockText(5461,1),'90+2′');
});

test('добавка объявлена один раз, пенальти доигрывается, пауза не идёт в часы', () => {
  const f=new Fixture();
  const m={clock:2699.75,stoppage:60,state:'play',teams:[]};
  assert.equal(f.advance(m,1/60),false);
  assert.equal(f.added,60);
  m.stoppage+=50;
  m.clock=2759.75;
  assert.equal(f.advance(m,1/60),true);
  m.state='restart';
  m.restart={type:'penalty'};
  assert.equal(f.advance(m,1/60),false);
  m.state='play';
  m.restart=null;
  m._penaltyFlight=.1;
  assert.equal(f.advance(m,1/60),false);
  m._penaltyFlight=0;
  assert.equal(f.advance(m,1/60),true);
  assert.ok(stoppageTime(1,600) < stoppageTime(2,600));
  assert.equal(endOfPeriod(2),5400);
});

test('меняем ворота и точки поддержки, розыгрыш второй команды не зависит от гола', () => {
  const teams=[1,-1].map(side=>({side,_spots:[{x:side*18,z:2}]}));
  const f=new Fixture(),m={teams,clock:0,stoppage:0,kickoffTeam:0};
  f.reset(m,1);
  m.kickoffTeam=0; m.clock=2760; m.stoppage=60; f.added=60;
  assert.equal(f.changeEnds(m),0);
  assert.deepEqual(teams.map(t=>t.side),[-1,1]);
  assert.deepEqual(teams.map(t=>t._spots[0].x),[-18,18]);
  assert.equal(m.clock,2700);
  assert.equal(m.stoppage,0);
  assert.equal(f.added,null);
  f.reset(m,0);
  assert.deepEqual(teams.map(t=>t.side),[1,-1]);
  assert.deepEqual(teams.map(t=>t._spots[0].x),[18,-18]);
  assert.equal(f.period,1);
});

test('точки ударов с двух сторон сводятся к одним воротам, добивание отдельно', () => {
  const f=new Fixture(), a={side:1}, b={side:-1};
  const p={team:a,number:11,name:'ИГРОК'};
  const m={teams:[a,b],shotBy:p,clock:2701,ball:{mesh:{position:{x:40,z:5}}},touchLog:[]};
  f.shot(m,p);
  f.result(0,'saved');
  f.period=2; a.side=-1; m.ball.mesh.position={x:-40,z:-5};
  f.shot(m,p);
  f.goal(m,0,p);
  assert.deepEqual(f.shots.map(s=>[s.x,s.z,s.minute,s.result]),[
    [40,5,'45+1′','saved'],[40,5,'46′','goal']
  ]);
  assert.equal(f.goals.length,1);
  f.reset(m,0);
  assert.equal(f.goals.length+f.shots.length,0);
});
