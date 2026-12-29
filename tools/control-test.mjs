import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { StickTurn, MoveInput, repertoire, standard, choices, autoLane, MOVES, suggestMoves, validMoves } from '../src/moves.js';
import { CONFIG } from '../src/config.js';

const v=deg=>({x:Math.cos(deg*Math.PI/180),z:Math.sin(deg*Math.PI/180)});
const step=(s,a,dt=1/60,sprint=false)=>s.sample(dt,a==null ? 0:v(a).x,a==null ? 0:v(a).z,sprint);
function prime(s,dt=1/60,angle=0) {
  for(let i=0;i<.19/dt;i++) assert.equal(step(s,angle,dt),null);
}
test('Плавный поворот, диагональ, первый наклон стика и дрожание у центра не вызывают финт',()=>{
  for(const hz of [30,60,120]) {
    const dt=1/hz, s=new StickTurn();
    prime(s,dt);
    for(let i=1;i<=hz;i++)assert.equal(step(s,240*i/hz,dt),null);
    s.reset();
    prime(s,dt);
    assert.equal(step(s,45,dt),null);
    for(let i=0;i<hz;i++)assert.equal(s.sample(dt,i%2?.33:-.13,.1),null);
    assert.equal(step(s,180,dt),null);
    s.reset();
    assert.equal(step(s,0,dt),null);
    assert.equal(step(s,90,dt),null);
  }
});

test('Смена направления со стика и стрелок с коротким переходом через центр распознаётся один раз',()=>{
  for(const hz of [30,60,120])for(const start of [0,93,179,-127]){
    const dt=1/hz, s=new StickTurn();
    prime(s,dt,start);
    assert.equal(step(s,start+45,dt),null);
    assert.equal(step(s,start+90,dt).slot,'side');
    assert.equal(step(s,start-90,dt),null);
    s.reset();prime(s,dt,start);
    step(s,null,dt);
    const back=step(s,start+177,dt);
    assert.equal(back.slot,'back');
    assert.ok(back.course.x*v(start).x+back.course.z*v(start).z>.999);
    s.reset();prime(s,dt,start);
    assert.equal(step(s,start-92,dt,true).slot,'sprint');
    s.reset();prime(s,dt);
    for(let i=0;i<.17/dt;i++)step(s,null,dt);
    assert.equal(step(s,90,dt),null);
  }
});
test('У всех 22 футболистов и их псевдонимов есть стандартные и персональные приёмы',()=>{
  const sets=new Set(), all=new Set(standard);
  const read=(side,id)=>JSON.parse(readFileSync(new URL('../data/packs/'+id+'/teams/'+side+'.json',import.meta.url))).squad;
  for(const side of ['home','away']) {
    const aliases=read(side,'retro-legends');
    for(const [i,p] of read(side,'wc98-real').entries()){
      const m=repertoire(p);
      assert.deepEqual(m,p.profile.moves);
      assert.deepEqual(m,repertoire(aliases[i]));
      assert.deepEqual(Object.keys(m),['side','back','sprint']);
      assert.equal(new Set([...standard,...Object.values(m)]).size,8);
      for (const [k,move] of Object.entries(m)) {
        assert.ok(choices[k].includes(move) && MOVES[move] && CONFIG.player.feint[move]);
        all.add(move);
      }
      sets.add(Object.values(m).join());
    }
  }
  assert.equal(sets.size,22);
  assert.deepEqual([...all].sort(),Object.keys(MOVES).sort());
  assert.ok(standard.every(k=>CONFIG.player.feint[k]));
  assert.ok(suggestMoves({profile:{position:'CB'},skills:{dribble:70}}).back);
});
test('У запасных обеих сборных свои сочетания, отличные от первой одиннадцатки',()=>{
  const read=file=>JSON.parse(readFileSync(new URL('../data/packs/retro-legends/'+file+'.json',import.meta.url)));
  const bench=read('reserves'), sets=new Set();
  for(const side of ['home','away']) {
    assert.equal(bench[side].length,7);
    for(const p of [...read('teams/'+side).squad,...bench[side]]) {
      const moves=p.profile.moves;
      assert.ok(validMoves(moves),p.name);
      assert.equal(new Set([...standard,...Object.values(moves)]).size,8);
      const key=Object.keys(choices).map(k=>moves[k]).join();
      assert.ok(!sets.has(key),p.name);
      sets.add(key);
    }
  }
  assert.equal(sets.size,36);
});
test('Автофинт возможен только при видимой угрозе и свободном выходе. Не вмешивается у бровки и в своей трети',()=>{
  const defender=(x,z,vx=-2,vz=0)=>({group:{position:{x,z}},vel:{x:vx,z:vz}});
  const player=()=>({group:{position:{x:7,z:0}},team:{side:1,opponents:[defender(9.1,.32)]},vel:{x:5,z:0},
    look:{skills:{dribble:91,control:94}},ability:{feint:.84}});
  const p=player();
  assert.equal(autoLane(p,v(0)),-1);
  p.team.opponents.push(defender(9,-.62));
  assert.equal(autoLane(p,v(0)),0);
  p.team.opponents=[defender(9.1,.25,4)];
  assert.equal(autoLane(p,v(0)),0);
  p.team.opponents=[defender(9.1,1.9)];
  assert.equal(autoLane(p,v(0)),0);
  for(const [x,z] of [[-30,0],[9,33.7],[42,3]]) {
    const q=player();q.group.position={x,z};q.team.opponents=[defender(x+2,z+.2)];
    assert.equal(autoLane(q,v(0)),0);
  }
});

test('Быстрый поворот по дуге считывается и на 120 Гц, хотя каждый шаг стика мал',()=>{
  for(const hz of [30,60,90,120]) {
    const dt=1/hz, s=new StickTurn();
    prime(s,dt);
    const frames=Math.round(.097*hz);
    const turns=[];
    for(let i=1;i<=frames;i++) {
      const move=step(s,90*i/frames,dt);
      if(move)turns.push(move);
    }
    assert.equal(turns.length,1,hz+' Гц');
    assert.equal(turns[0].slot,'side');
    assert.ok(turns[0].course.x>.98);
    s.reset();prime(s,dt);
    const slow=Math.round(.26*hz);
    for(let i=1;i<=slow;i++)assert.equal(step(s,90*i/slow,dt),null);
  }
});

function possession() {
  const input={move:v(0),sprint:false};
  const ball={mesh:{position:{x:6.78,z:0,y:CONFIG.ball.radius}}};
  const rival={group:{position:{x:8.25,z:.24}},vel:{x:-2.5,z:0}};
  const team={side:1,opponents:[rival]};
  const p={team,group:{position:{x:6,z:0}},vel:{x:6,z:0},
    look:{profile:{moves:{side:'hook',back:'shield',sprint:'double'}},skills:{dribble:91,control:90}},
    isToucher:true,keptTouch:true};
  team.match={controlled:p,lastTouch:p,toucher:p,possession:team,state:'play'};
  const turn=new MoveInput();
  const next=()=>turn.read(p,input,ball,1/60);
  return {next,p,input,ball,team,rival};
}
test('У автофинта независимые запреты по владению, таймеру, приёму мяча и командам человека',()=>{
  for(const lock of ['done','time','stopped','pass','aim','trap','new','disabled','saves']){
    const {p,team,input,next}=possession();
    if(lock==='done')team.autoDone=true;
    if(lock==='time')team.autoDelay=4;
    if(lock==='stopped')team.match.state='restart';
    if(lock==='pass')input.strikeCommitted=true;
    if(lock==='aim')input.comboHeld=true;
    if(lock==='trap')team.receiver=p;
    if(lock==='new')p.keptTouch=false;
    if(lock==='disabled')input.autoMoves=false;
    if(lock==='saves')p.isKeeper=true;
    for(let i=0;i<30;i++)assert.equal(next(),null,lock);
  }
  const {next,team}=possession();
  team.autoDelay=1;
  for(let i=0;i<20;i++)assert.equal(next(),null);
  team.autoDelay=0;
  assert.equal(next().source,'auto');
});
test('Финт на длинном толчке ждёт сближения до зоны удара и не переходит к новому владельцу',()=>{
  for(const mode of ['wait','stop','lost','turn','pass','time','loose']){
    const {p,next,ball,input,rival,team}=possession();
    input.sprint=true;
    input.autoMoves=false;
    for(let i=0;i<11;i++)assert.equal(next(),null);
    ball.mesh.position.x=7.22;
    input.move=v(90);
    assert.equal(next(),null);
    if(mode==='stop')input.sprint=false;
    if(mode==='lost')team.match.lastTouch=rival;
    if(mode==='turn')input.move=v(0);
    if(mode==='pass')input.strikeCommitted=true;
    if(mode==='loose')p.isToucher=false;
    for(let i=0;i<(mode==='time'?30:10);i++)assert.equal(next(),null);
    team.match.lastTouch=p;p.isToucher=true;
    input.sprint=true;input.strikeCommitted=false;
    ball.mesh.position.x=6.76;
    const req=next();
    if(mode==='wait')assert.equal(req?.kind,'double');
    else assert.equal(req,null,mode);
  }
});
test('При импорте неполной или повторяющейся тройки доступен рабочий набор по роли',()=>{
  for (const moves of [undefined,{side:'heel'},{side:'hook',back:'hook',sprint:'body'}]) {
    const look={profile:{position:'FB',moves,traits:['overlap']}};
    assert.equal(validMoves(moves),false);
    assert.deepEqual(repertoire(look),{side:'hook',back:'drag',sprint:'outside'});
  }
});
