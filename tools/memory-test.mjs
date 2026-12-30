// Память соперника о приёмах человека: ответ с третьего повтора, только по
// сыгранному, и всегда ценой другого места.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {Memory} from '../src/ai/memory.js';
import {matchRandom} from '../src/match-random.js';
import {L,scene as pair} from './coach-scene.mjs';

const scene=options=>({...pair(options),mind:new Memory()});

// Одно владение человека длиной secs секунд с действием внутри.
function attack(s,secs,act) {
  const {match,us,them,mind}=s;
  match.possession=us;
  mind.think(them);
  for(let t=0;t<secs;t+=them.ai.coachTick)mind.think(them);
  act?.();
  match.possession=them;
  match.toucher=null;
  mind.think(them);
}
const behind=s=>()=>s.mind.pass(s.them,{space:true,target:{x:L/2-22,z:5}},s.us.players[6]);
const cross=s=>()=>s.mind.note('cross');

test('ответ начинается с третьего повтора подряд и растёт до полного',()=>{
  const s=scene();
  const r=[];
  for(let i=0;i<8;i++){attack(s,5,behind(s));r.push(s.mind.answer('behind'));}
  assert.equal(r[0],0);assert.equal(r[1],0);
  assert.ok(r[2]>0 && r[2]<.5,r.join());
  assert.ok(r[4]>r[3] && r[3]>r[2] && r[7]===1,r.join());
  // Обрывки владений без приёма привычку не стирают, обычные атаки стирают
  attack(s,1);attack(s,1);
  assert.equal(s.mind.answer('behind'),1);
  for(let i=0;i<3;i++)attack(s,8);
  assert.equal(s.mind.answer('behind'),0);
});

test('кто чередует приёмы, ответа не вызывает',()=>{
  const s=scene();
  for(let i=0;i<24;i++) {
    attack(s,6,[behind(s),cross(s),null][i%3]);
    assert.equal(s.mind.answer('behind')+s.mind.answer('cross'),0,'владение '+i);
  }
  assert.equal(s.them.match.notes.length,0);
});

test('короткий пас и пас в ноги перед линией привычкой не считаются',()=>{
  const s=scene();
  for(let i=0;i<6;i++)attack(s,6,()=>{
    s.mind.pass(s.them,{space:false,target:{x:L/2-20,z:0}},s.us.players[6]);
    s.mind.pass(s.them,{space:true,target:{x:0,z:0}},s.us.players[6]);
  });
  assert.equal(s.mind.trace.behind,0);
});

test('проход засчитан только одному игроку и только вперёд дальше порога',()=>{
  const s=scene(),{mind,match,us,them}=s,p=us.players[9];
  const run=(metres,other)=>attack(s,1,()=>{
    match.possession=us;match.toucher=p;p.group.position.x=0;
    mind.think(them);
    p.group.position.x=metres/2;mind.think(them);
    if(other){mind.touch(them,other);mind.touch(them,p);}
    p.group.position.x=metres;mind.think(them);
  });
  run(13);
  assert.equal(mind.trace.solo,1);
  run(9);run(-20);run(20,us.players[10]);
  assert.equal(mind.trace.solo,1,'короткий проход, отход назад и стенка не в счёт');
});

test('ответ открывает другое место, остальные числа обороны живые',()=>{
  const s=scene(),{mind,them,match}=s,D=them.ai.defence;
  const mid=them.players[6],back=them.players[2],ahead=them.players[9];
  const x=them.defLineX+them.side*12;
  assert.equal(mind.sink(them,mid,x),x);
  for(let i=0;i<8;i++)attack(s,5,behind(s));
  assert.equal(mind.drop,CONFIG.ai.memory.line);
  // Полузащита садится к линии, но сквозь неё не проходит, форварды на месте
  assert.ok(Math.abs(mind.sink(them,mid,x)-(x-them.side*CONFIG.ai.memory.screen))<1e-9);
  const close=them.defLineX+them.side*4;
  assert.ok((mind.sink(them,mid,close)-them.defLineX)*them.side>=CONFIG.ai.memory.screen-1e-9);
  assert.equal(mind.sink(them,back,x),x);
  assert.equal(mind.sink(them,ahead,x),x);
  assert.equal(mind.tuned,null);

  for(let i=0;i<8;i++)attack(s,5,cross(s));
  match.ball.mesh.position.x=-them.side*40;match.ball.mesh.position.z=25;
  mind.think(them);
  const T=mind.tuned;
  assert.equal(Object.getPrototypeOf(T),D);
  assert.ok(T.markDist<D.markDist && T.jockeyDist<D.jockeyDist);
  assert.equal(T.coverDist,D.coverDist);
  assert.equal(T.closeRange,D.closeRange);
  match.ball.mesh.position.z=0;
  mind.think(them);
  assert.equal(mind.tuned.jockeyDist,D.jockeyDist,'в центре выходим как обычно');
});

test('без силы память ничего не пишет и не тратит случайность',()=>{
  const s=scene({power:0}),{mind,them,us}=s,next=matchRandom.next;
  for(let i=0;i<8;i++)attack(s,5,()=>{behind(s)();cross(s)();mind.shot(3,8);mind.penalty({x:1,z:.3},1);});
  assert.deepEqual(Object.values(mind.trace),[0,0,0,0,0,0]);
  assert.equal(mind.drop,0);assert.equal(mind.tuned,null);assert.equal(mind.lean(10),0);
  assert.deepEqual(mind.kicks,[0,0,0]);
  // Тот же расклад и тот же расход, что у прежнего выбора вратаря
  try {
    for(const roll of [[.1],[.5,.2],[.5,.8],[.17999],[.18,.49999],[.18,.5]])for(const side of [1,-1]) {
      const old=[...roll],now=[...roll];
      matchRandom.next=()=>old.shift();
      const was=matchRandom.next()<CONFIG.match.penalties.guessCenter ? 0 : matchRandom.next()<.5 ? -1 : 1;
      matchRandom.next=()=>now.shift();
      assert.equal(mind.guess(side),was);
      assert.equal(old.length,now.length);
    }
  } finally { matchRandom.next=next; }
  // Команда человека не учится никогда
  const mine=new Memory();
  us.ai={...CONFIG.ai,memory:{...CONFIG.ai.memory,power:1}};
  mine.think(us);
  assert.equal(mine.power,0);
});

test('вратарь прыгает туда, куда человек уже бил, и после смены ворот',()=>{
  const next=matchRandom.next, share=(mind,side)=>{
    let n=0;const k=[0,0,0];
    // Равномерная сетка вместо случайных чисел даёт точные доли
    for(let i=0;i<50;i++)for(let j=0;j<50;j++){
      const q=[(i+.5)/50,(j+.5)/50];
      matchRandom.next=()=>q.shift();
      k[mind.guess(side)*side+1]++;n++;
    }
    return k.map(v=>v/n);
  };
  try {
    const {mind,them}=scene();
    mind.think(them);
    const fresh=share(mind,1);
    assert.ok(Math.abs(fresh[0]-fresh[2])<.02);
    // Вправо от бьющего: в первом тайме это +z, во втором −z
    mind.penalty({x:1,z:.28},1);
    const one=share(mind,1)[2];
    mind.penalty({x:-1,z:-.28},-1);
    assert.deepEqual(mind.kicks,[0,0,2]);
    const two=share(mind,-1)[2];
    assert.ok(one>fresh[2]+.04 && two>one+.03,[fresh[2],one,two].join());
    for(let i=0;i<9;i++)mind.penalty({x:1,z:.28},1);
    const top=share(mind,1);
    assert.ok(top[2]<=CONFIG.ai.memory.penalty.cap+.03 && top[2]>two,top.join());
    assert.ok(top[0]>.1 && top[1]>.03,'другие углы остаются открытыми и опасными');
  } finally { matchRandom.next=next; }
});

test('вратарь смещается к любимому углу, а любимого адресата ведут лично',()=>{
  const s=scene(),{mind,them,us,match}=s;
  mind.think(them);
  for(let i=0;i<5;i++)mind.shot(-2.5,9);          // дальний угол
  assert.ok(mind.lean(9)<0 && mind.lean(-9)>0);
  assert.equal(mind.lean(1),0);
  mind.shot(2.5,9);mind.shot(2.5,9);mind.shot(2.5,9);
  assert.ok(mind.lean(9)>=0);

  const star=us.players[9];
  star.group.position.x=them.ownGoalX+them.side*24;star.group.position.z=2;
  for(let i=0;i<30;i++){mind.touch(them,us.players[i%5+1]);mind.touch(them,star);}
  mind.think(them);
  assert.equal(mind.star,star);
  assert.ok(match.notes.includes('СОПЕРНИК ОПЕКАЕТ: '+star.name));
  mind.shadow(them);
  const [guard,who]=[...them.marks][0];
  assert.equal(who,star);
  assert.ok(!guard.outlet && !guard.isKeeper);
  // Пока звезда с мячом, её встречает первый защитник, а не опекун
  them.marks.clear();match.toucher=star;mind.shadow(them);
  assert.equal(them.marks.size,0);
});

test('титр говорит о привычке один раз, новый матч всё забывает',()=>{
  const s=scene(),{mind,match,them}=s;
  for(let i=0;i<12;i++)attack(s,5,behind(s));
  assert.deepEqual(match.notes,['СОПЕРНИК ЖДЁТ ПАС ЗА СПИНУ']);
  mind.reset();
  mind.think(them);
  assert.equal(mind.drop+mind.answer('behind')+mind.kicks[2]+mind.balls.reduce((a,b)=>a+b),0);
  assert.equal(mind.star,null);
});
