// Границы таймов, табло и независимость автора удара от стороны поля.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, goalMinute } from '../src/telecast.js';
import { Fixture, endOfPeriod, shotFlight, stoppageTime } from '../src/fixture.js';
import { shotLaunch } from '../src/free-kick.js';
import { CONFIG } from '../src/config.js';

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

// Мяч уже в полёте: цель на лицевой чужих ворот, высота прихода и скорость.
function flying(s,x,z,aimZ,power,height=1) {
  const goalX=s*CONFIG.field.length/2, y=CONFIG.ball.radius;
  const dx=goalX-s*x, dz=(aimZ-z)*s;
  const l=shotLaunch(dx,dz,power,0,height,y);
  return {goalX,ball:{mesh:{position:{x:s*x,y,z:z*s}},vel:{x:l.x*power,y:l.lift,z:l.z*power},spin:0}};
}

test('удар определяет полёт мяча, выбивание в протокол не попадает',()=>{
  for(const s of [1,-1]) {
    const at=(...a)=>{const f=flying(s,...a),{shot,target}=shotFlight(f.ball,f.goalX);return {shot,target};};
    assert.deepEqual(at(38,4,1.5,24),{shot:true,target:true},'из штрафной в створ');
    assert.deepEqual(at(30,-6,-8.7,25),{shot:true,target:false},'мимо на пять метров — тоже удар');
    assert.deepEqual(at(33,0,0,24,4),{shot:true,target:false},'выше перекладины');
    assert.equal(at(2,0,1,40).shot,true,'с центра поля в створ');
    // Вынос от своих ворот: вперёд, вбок и к флажку
    const clear=(x,z,vx,vz)=>shotFlight({mesh:{position:{x:s*x,y:.11,z:z*s}},
      vel:{x:s*vx,y:7,z:vz*s},spin:0},s*CONFIG.field.length/2);
    for(const q of [[-42,3,22,6],[-38,-9,14,-19],[-20,18,20,9]])
      assert.ok(!clear(...q).shot && !clear(...q).target,q.join());
    assert.equal(clear(30,20,2,20).shot,false,'с фланга за боковую');
    assert.equal(clear(35,0,-15,4).shot,false,'назад от чужих ворот');
  }
});

test('в створ идут удары по прогнозу, отбитые и забитые, блок не идёт',()=>{
  const f=new Fixture(), a={side:1}, b={side:-1}, p={team:a,number:9,name:'ИГРОК'};
  const m={teams:[a,b],clock:600,ball:{mesh:{position:{x:36,z:2}}}};
  const add=(target,result)=>{f.shot(m,p,target);if(result)f.result(0,result);};
  add(true);add(false);
  assert.equal(f.onTarget(0),1);
  add(true,'saved');add(true,'blocked');
  assert.equal(f.onTarget(0),2);
  // Летел мимо, но рикошет занёс мяч в ворота
  add(false,'goal');
  assert.equal(f.onTarget(0),3);
  assert.equal(f.onTarget(1),0);
});

test('выбивание становится ударом, если влетело или досталось вратарю',()=>{
  const f=new Fixture(), a={side:1}, b={side:-1}, p={team:a,number:4,name:'ИГРОК'};
  const m={teams:[a,b],clock:600,ball:{mesh:{position:{x:-30,z:2}}},stats:{shot:[0,0],clear:[0,0]}};
  const clear=()=>{f.shot(m,p,false,true);m.stats.clear[0]++;};
  clear();
  f.result(0,'blocked');
  f.result(1,'goal');                 // срезал в свои ворота: удара не было
  assert.deepEqual([f.shots.length,m.stats],[0,{shot:[0,0],clear:[1,0]}]);
  clear();
  f.result(0,'saved');
  f.result(0,'saved');                // повторное касание вратаря
  assert.deepEqual([f.shots.length,f.onTarget(0),m.stats],[1,1,{shot:[1,0],clear:[1,0]}]);
  clear();
  f.goal(m,0,p);
  assert.deepEqual([f.shots.length,f.onTarget(0),m.stats],[2,2,{shot:[2,0],clear:[1,0]}]);
  assert.equal(f.shots[1].result,'goal');
});
