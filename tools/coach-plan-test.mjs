// План компьютера на матч: счёт, минута, силы, удаление и отказ от прессинга.
import test from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {CoachPlan} from '../src/ai/coach-plan.js';
import {scene as pair} from './coach-scene.mjs';

const scene=options=>({...pair(options),coach:new CoachPlan()});

function play(s,minute,score,stop=true) {
  const {match,them,coach}=s;
  match.clock=minute*60;match.score=score;match.state=stop?'restart':'play';
  coach.think(them);
  match.state='play';
  return them.plan;
}

test('план следует счёту, минуте и силам и держится не меньше шести минут',()=>{
  const s=scene({press:1.1}),{match,them,coach}=s;
  assert.equal(play(s,.5,[0,0],false),'press','начало матча у прессингующей сборной');
  assert.equal(play(s,5,[0,0]),'press');
  assert.equal(play(s,13,[0,0]),'auto');
  assert.equal(play(s,56,[1,0]),'press');
  assert.equal(play(s,58,[1,2]),'press','решение держим');
  assert.equal(play(s,70,[1,2]),'block');
  assert.equal(play(s,72,[2,2]),'block');
  assert.equal(play(s,77,[2,2]),'auto');
  assert.equal(coach.swaps,CONFIG.ai.coach.swaps);
  assert.equal(play(s,86,[3,2]),'auto','больше четырёх раз не меняем');
  assert.deepEqual(match.notes,['СОПЕРНИК ПРЕССИНГУЕТ','СОПЕРНИК ПРЕССИНГУЕТ','СОПЕРНИК ЗАКРЫЛСЯ']);
  const calm=scene({press:.8});
  assert.equal(play(calm,.5,[0,0]),'auto');
  for(const p of calm.them.players)p.fitness.condition=.4;
  assert.equal(play(calm,60,[1,0]),'auto','без сил не прессингуют');
});

test('в игре план меняется только со сменой владения',()=>{
  const s=scene({press:.8}),{match,them,us,coach}=s;
  match.possession=us;
  play(s,60,[0,0],false);
  assert.equal(play(s,61,[1,0],false),'auto');
  match.possession=them;
  assert.equal(play(s,61,[1,0],false),'press');
});

test('прессинг отменяют четыре прохода подряд или два мяча за спину',()=>{
  for(const [depth,n] of [[25,4],[12,2]]) {
    const s=scene({press:.8}),{match,them,us,coach}=s,p=us.players[9];
    play(s,56,[1,0]);
    them.defLineX=them.ownGoalX+them.side*(depth===25 ? 20 : 30);
    for(let i=0;i<n;i++) {
      assert.equal(them.plan,'press');
      match.possession=us;match.toucher=p;
      p.group.position.x=them.ownGoalX+them.side*depth;
      play(s,63+i*.1,[1,0],false);
      match.possession=them;match.toucher=null;
      play(s,63+i*.1,[1,0],false);
    }
    assert.equal(them.plan,'auto',depth+' м');
    assert.equal(play(s,70,[1,0]),'auto','отдых после неудачи');
    assert.equal(play(s,79,[1,0]),'press');
  }
});

test('вдесятером держат счёт: лишний форвард садится в середину',()=>{
  const s=scene({press:.8}),{them,coach}=s;
  const off=them.roster[6];
  off.sentOff=true;them.players=them.roster.filter(p=>p!==off);
  assert.equal(play(s,30,[0,0]),'block');
  coach.think(them);
  const duty=them.players.map(p=>p.duty);
  assert.ok(duty.includes(6) && duty.includes(10) && !duty.includes(9),duty.join());
  assert.equal(them.roster[9].outlet,false,'назад сел менее опасный из двух');
  // Пропустили и отыгрываемся: линии собираются как были
  assert.equal(play(s,75,[1,0]),'press');
  assert.equal(them.roster[9].duty,9);
  assert.equal(them.roster[9].outlet,true);
});

test('выключатель оставляет обычную игру, команду человека план не трогает',()=>{
  const C=CONFIG.ai.coach,was=C.swaps,s=scene({press:1.2});
  try {
    C.swaps=0;
    for(const m of [.5,20,60,80])assert.equal(play(s,m,[1,0]),'auto');
  } finally { C.swaps=was; }
  assert.equal(play(s,.5,[0,0]),'press');
  // Человек пересел за соперника: выбранный за него план снимается
  s.match.humanTeam=s.them;
  assert.equal(play(s,2,[0,0]),'auto');
  s.them.plan='block';
  assert.equal(play(s,60,[1,0]),'block','свой выбор на паузе остаётся');
});

test('во втором матче пары план считает сумму двух игр',()=>{
  const s=scene({press:.8});
  s.match.cup={first:[0,2]};               // первая игра 0:2 в порядке её хозяев
  assert.equal(play(s,75,[0,0]),'press');  // соперник уступает по сумме
});
