// Надбавка уровня достаётся только сопернику живого человека, и у каждого
// её числа один источник.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {CONFIG as C} from '../src/config.js';
import {CoachPlan} from '../src/ai/coach-plan.js';
import {Memory} from '../src/ai/memory.js';

const load=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8'));
const fetchGame=globalThis.fetch, warn=console.warn, warned=[];
let Team,D;
try {
  globalThis.fetch=async url=>({ok:true,json:()=>load(url.split('?')[0])});
  D=await import('../src/difficulty.js');
  ({Team}=await import('../src/ai/team.js'));
} finally {
  globalThis.fetch=fetchGame;
}

// Геттеры берём у настоящей команды, остальное ей для них не нужно.
function pair(human=0) {
  const match={}, teams=[0,1].map(()=>Object.assign(Object.create(Team.prototype),{match}));
  match.teams=teams;
  match.humanTeam=teams[human]||null;
  return {match,teams};
}

test('команда человека, зритель и матч компьютеров живут на общих числах',()=>{
  for(const level of D.LEVELS) {
    D.applyDifficulty(level.id);
    const {match,teams:[us,them]}=pair();
    assert.equal(us.ai,C.ai);
    assert.equal(us.air,C.player.aerial.ai);
    if(level.foe)assert.notEqual(them.ai,C.ai,level.id);
    for(const nobody of [null,{players:[],fieldPlayers:[]}]) {
      match.humanTeam=nobody;
      for(const t of [us,them]) {
        assert.equal(t.ai,C.ai);
        assert.equal(t.defence,C.ai.defence);
        assert.equal(t.air,C.player.aerial.ai);
      }
    }
    // Сторону сменили посреди матча
    match.humanTeam=them;
    assert.equal(them.ai,C.ai);
    if(level.foe)assert.equal(us.ai,D.foeLayer().ai);
  }
});

test('в «Школе» соперник не меняет план и не привыкает к приёму, в эпизоде играет как в матче',()=>{
  D.applyDifficulty('pro');
  const {match,teams:[us,them]}=pair();
  Object.assign(match,{clock:86*60,score:[0,1],state:'restart',possession:null,otherTeam:t=>t===us ? them : us});
  for(const t of [us,them])Object.assign(t,{plan:'auto',coach:new CoachPlan(),memory:new Memory(),
    marks:new Map(),roster:[],players:[],style:{pressK:1}});
  const played=()=>{them.coach.reset();them.memory.reset();them.plan='auto';them.readPlan();return [them.plan,them.memory.power];};
  assert.deepEqual(played(),['block',1],'обычный матч');
  match.drill={spec:{once:true}};
  assert.deepEqual(played(),['block',1],'эпизод матча');
  match.drill={spec:{once:false}};
  assert.deepEqual(played(),['auto',0],'«Школа»');
  // Человеку его план не навязывают ни там, ни там
  us.plan='press';us.readPlan();
  assert.deepEqual([us.plan,us.memory.power],['press',0]);
});

test('каждое число надбавки известно настройкам и действует, уровень меняется на ходу',()=>{
  console.warn=(...a)=>warned.push(a.join(' '));
  try {
    for(const level of [...D.LEVELS,...D.LEVELS]) {
      D.applyDifficulty(level.id);
      const them=pair().teams[1];
      for(const [path,value] of Object.entries(level.foe||{})) {
        const keys=path.split('.'), air=keys[0]==='player';
        const got=keys.slice(air?3:1).reduce((o,k)=>o[k],air?them.air:them.ai);
        assert.equal(got,value,level.id+' '+path);
      }
      assert.ok(!level.foe || Object.isFrozen(them.ai));
    }
  } finally {
    console.warn=warn;
  }
  assert.deepEqual(warned,[]);
});

test('остальные числа накладка берёт из живых настроек, выключатель убирает её целиком',()=>{
  D.applyDifficulty('pro');
  const them=pair().teams[1], was=C.ai.carryHold;
  try {
    C.ai.carryHold=.123;
    assert.equal(them.ai.carryHold,.123);
    C.ai.foeLayer=false;
    assert.equal(them.ai,C.ai);
  } finally {
    C.ai.carryHold=was;
    C.ai.foeLayer=true;
  }
});

test('уровень усиливает соперника не только в защите',()=>{
  const foe=id=>D.LEVELS.find(l=>l.id===id).foe;
  for(const id of ['amateur','pro']) {
    const paths=Object.keys(foe(id));
    for(const root of ['ai.attack.','ai.passModel.','ai.keeper.','ai.phase.','ai.defence.','ai.shot'])
      assert.ok(paths.some(p=>p.startsWith(root)),id+' '+root);
  }
  D.applyDifficulty('amateur');
  const mid=D.foeLayer().ai;
  D.applyDifficulty('pro');
  const top=D.foeLayer().ai;
  assert.ok(top.decideInterval<mid.decideInterval && top.shotNoise<mid.shotNoise);
  assert.ok(top.keeper.react<mid.keeper.react);
});

// Прямое чтение CONFIG.ai в другом модуле дало бы сопернику два разных числа.
// Идём по исходнику сверху вниз и помним, какую ветку настроек значит каждое
// короткое имя: в соседних функциях одна буква значит разное.
function reads(src) {
  const found=new Set(), scope=new Map([['CONFIG','']]);
  const full=(name,path)=>scope.has(name) ? (scope.get(name)+'.'+path).replace(/^\./,'') : null;
  const step=/function[^(]*\(([^)]*)\)|(?<![\w.])(\w+)\s*=(?![=>])\s*(?:(\w+)\.([\w.]+))?|(?<![\w.])(\w+)\.([\w.]+)/g;
  for(const [,args,name,from,branch,owner,path] of src.matchAll(step)) {
    if(args!==undefined)for(const arg of args.match(/\w+/g)||[])scope.delete(arg);
    else if(name) {
      const at=from && full(from,branch);
      if(at) { scope.set(name,at); found.add(at); }
      else if(name!=='CONFIG')scope.delete(name);
    } else {
      const at=full(owner,path);
      if(at)found.add(at);
    }
  }
  return found;
}

test('тренировка берёт уровень на время и возвращает выбранный',async()=>{
  const {CONFIG}=await import('../src/config.js');
  const shot=CONFIG.shot.assist,pass=CONFIG.ai.humanPass.assist;
  try {
    D.applyDifficulty('pro');
    [shot.level,pass.level]=[.17,.23];
    D.borrowLevel('rookie');
    assert.equal(D.currentLevel().id,'rookie');
    D.borrowLevel('rookie');
    assert.deepEqual([shot.level,pass.level],[.17,.23]);
    D.borrowLevel();
    assert.equal(D.currentLevel().id,'pro');
    assert.deepEqual([shot.level,pass.level],[.17,.23]);
    // На паузе выбрали новый уровень: после тренировки остаётся он.
    D.borrowLevel('rookie');
    D.applyDifficulty('amateur');
    D.borrowLevel('rookie');
    D.borrowLevel();
    assert.equal(D.currentLevel().id,'amateur');
  } finally {D.applyDifficulty('rookie');}
});

test('поля надбавки нигде не читаются в обход команды',()=>{
  // В player.js это запас на случай броска без времени, его передают всегда.
  // В match.js — погоня за мячом игрока человека, у него числа общие.
  const allowed={'player.js':['ai.keeper.recover'],'match.js':['ai.defence.badTouchDist']};
  const files=['','ai/'].flatMap(dir=>readdirSync(new URL('../src/'+dir,import.meta.url))
    .filter(f=>f.endsWith('.js') && !['config.js','difficulty.js'].includes(f)).map(f=>dir+f));
  const paths=new Set(D.LEVELS.flatMap(l=>Object.keys(l.foe||{})));
  for(const file of files) {
    const direct=reads(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'));
    for(const path of paths)
      if(direct.has(path) && !allowed[file]?.includes(path))
        assert.fail(file+' читает '+path+' мимо team.ai');
  }
});
