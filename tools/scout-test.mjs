import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditTeam, researchBrief, estimate } from './scout.mjs';
import { formation, boardSlots } from '../src/lineup.js';
import { rate, SKILLS } from '../src/skills.js';

const data=file=>JSON.parse(readFileSync(new URL('../data/'+file,import.meta.url)));
const get=(side,pack='wc98-real')=>data('packs/'+pack+'/teams/'+side+'.json');

test('Источники относятся к разбору. Публичные игроки наследуют профиль, рабочую ногу и числа',()=>{
  for(const side of ['home','away']) {
    const original=get(side), publicTeam=get(side,'retro-legends');
    assert.deepEqual(auditTeam(original),[]);
    assert.ok(!publicTeam.study && !publicTeam._состав);
    for(const [i,p] of original.squad.entries()) {
      const alias=publicTeam.squad[i];
      assert.ok(alias.name!==p.name && !alias.study);
      assert.deepEqual(alias.profile,p.profile);
      assert.deepEqual(alias.skills,p.skills);
    }
  }
});

test('Проверка отсекает потерю источника, черновик, 101 балл и опечатки в ролях',()=>{
  const team=get('home');
  delete team.study.sources.report;
  const p=team.squad[1];
  p.study.confidence='draft';
  p.profile.traits.push('speek');
  p.profile.foot='?';
  p.skills.shortPass=101;
  p.skills.vision=0;
  p.skills.stamina=90.7;
  p.skills.spee=90;
  delete p.skills.marking;
  const out=auditTeam(team).join(' ');
  for(const key of ['источники','черты','нога','shortPass','vision','stamina','spee','marking'])
    assert.ok(out.includes(key),key);
});

test('Каждая линия имеет свои места. Исполнитель углового не может замкнуть собственный навес',()=>{
  const team=get('away'), styles=data('styles.json').styles;
  const t=styles.find(s=>s.id===team.style).tactics;
  assert.equal(formation(t),'4–3–2–1');
  const slots=boardSlots(t);
  assert.equal(slots.length,11);
  assert.equal(new Set(slots.map(p=>p.x+','+p.y)).size,11);
  assert.ok(slots[9].y<slots[8].y && slots[10].x>slots[8].x && slots[10].y===50);
  t.lines[0][0]=3;
  t.setPieces.near=t.setPieces.right;
  t.shape[2][1]=40;
  const out=auditTeam(team,styles).join(' ');
  for(const key of ['по одному','подать угловой','координаты'])assert.ok(out.includes(key),key);
});

test('Новая команда получает список для поиска и предварительный расчёт без подмены наблюдений',()=>{
  const refs=['home','away'].flatMap(side=>get(side).squad);
  const p={name:'НОВИЧОК',profile:{position:'FB',traits:['overlap','cross']},skills:{crossing:92}};
  const team={name:'НОВАЯ СБОРНАЯ',study:{period:'1996'},squad:[p]};
  assert.ok(researchBrief(team).some(q=>q.includes(p.name) && q.includes('1996')));
  assert.equal(estimate(p,refs),null);
  p.study={level:74,basis:'Чаще подключается справа, подаёт на дальнюю',sources:['match']};
  const result=estimate(p,refs);
  assert.equal(result.confidence,'draft');
  assert.equal(result.peers.length,4);
  assert.equal(result.skills.crossing,92);
  assert.equal(rate(result.skills,'FB'),74);
  assert.deepEqual(p.skills,{crossing:92});
  assert.deepEqual(Object.keys(result.skills),Object.keys(SKILLS));
  assert.ok(Object.values(result.skills).every(n=>Number.isInteger(n)&&n>=1&&n<=100));
  assert.equal(estimate(p,[]),null);
});
