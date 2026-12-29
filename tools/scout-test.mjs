import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditTeam, researchBrief, estimate, draftTeam, referencePlayers } from './scout.mjs';
import { formation, boardSlots, assignLines } from '../src/lineup.js';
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
  const unverified=refs.map(({study,...r})=>r);
  assert.equal(estimate(p,unverified),null);
  p.profile.traits.push('missing');
  assert.equal(estimate(p,refs),null);
});

test('Схема с тремя защитниками и переставленной заявкой работает без смены индексов в коде',()=>{
  const players=get('home').squad.map(look=>({look}));
  players[5].look.profile.position='CB';
  const t={lines:[[2,5,3],[1,6,7,4],[8,9,10]],kickoff:[8,10],
    shape:data('styles.json').styles.find(t=>t.id==='brazil98').tactics.shape};
  const team={style:{tactics:t},players};
  assignLines(team);
  assert.equal(team.backs.length,3);
  assert.ok(team.backs.every(p=>p.centreBack));
  assert.equal(team.attackers.length,7);
  assert.equal(team.kickPair[0],players[8]);
  assert.equal(team.fullbacks[0],players[1]);
  assert.equal(team.fullbacks[1],players[4]);
  assert.ok(players[8].outlet && !players[7].outlet && !players[1].inDefence);
  assert.equal(formation(t),'3–4–3');
});

test('Черновик тренера переводит номера из протокола в места, назначает стандарты и удерживает задокументированную схему',()=>{
  for(const side of ['home','away']) {
    const t=get(side), original=data('styles.json').styles.find(s=>s.id===t.style);
    const r=draftTeam(t,[]);
    assert.equal(r.confidence,'draft');
    assert.deepEqual(r.style.tactics.lines,original.tactics.lines);
    assert.deepEqual(r.style.tactics.setPieces,original.tactics.setPieces);
    assert.deepEqual(auditTeam(t,[r.style]),[]);
    assert.ok(r.players.every(p=>p.overall>=1 && p.overall<=100));
    assert.ok(r.style.tactics.flank*(side==='home'?1:-1)>0);
    const swapped=structuredClone(t);
    [swapped.squad[1],swapped.squad[6]]=[swapped.squad[6],swapped.squad[1]];
    assert.ok(auditTeam(swapped).some(s=>s.includes('протокол')));
    const plan=draftTeam(swapped,[]).style;
    assert.equal(plan.tactics.lines[0][0],6);
    assert.deepEqual(auditTeam(swapped,[plan]),[]);
  }
});

test('Расчёт учитывает проверенных игроков третьей сборной и исключает псевдонимы, дубли и открытые черновики',()=>{
  const left=get('home'),right=get('away');
  const future=structuredClone(right);
  future.squad[2].name='ТРЕТИЙ ЗАЩИТНИК';
  future.squad[2].study.searchName='Third Defender';
  future.squad[3].name='БЕЗ ИСТОЧНИКА';
  future.squad[3].study.searchName='Unconfirmed';
  future.squad[3].study.sources=['missing'];
  const refs=referencePlayers([left,right,get('home','retro-legends'),future]);
  assert.equal(refs.length,23);
  assert.ok(refs.some(p=>p.name==='ТРЕТИЙ ЗАЩИТНИК'));
  assert.ok(!refs.some(p=>p.name==='БЕЗ ИСТОЧНИКА'));
  future.study.confidence='draft';
  assert.equal(referencePlayers([future]).length,0);
  assert.ok(auditTeam(future).some(msg=>msg.includes('черновик')));
  future.study.confidence='high';
  future.squad[2].study.confidence='draft';
  assert.equal(referencePlayers([future]).length,9);
});
test('Новая заявка получает черновик из подтверждённых аналогов и сохраняет известные числа',()=>{
  const t=get('away'), refs=structuredClone(t.squad);
  const p=t.squad[3];
  p.name='НОВИЧОК';
  p.study.level=81;
  p.skills={heading:92};
  delete p.profile.moves;
  assert.ok(auditTeam(t).some(msg=>msg.includes('финта')));
  delete t.study.plan.setPieces;
  const r=draftTeam(t,refs);
  assert.equal(r.players[3].skills.heading,92);
  assert.equal(r.players[3].overall,81);
  assert.deepEqual(Object.keys(r.players[3].moves),['side','back','sprint']);
  assert.deepEqual(r.players[1].moves,t.squad[1].profile.moves);
  assert.equal(p.profile.moves,undefined);
  assert.ok(r.players[3].peers.length>0);
  assert.ok(r.style.tactics.setPieces.left!==r.style.tactics.setPieces.near);
  assert.ok(r.style.tactics.setPieces.right!==r.style.tactics.setPieces.near);
  assert.deepEqual(p.skills,{heading:92});
  delete t.study.sources.report;
  assert.equal(draftTeam(t,refs).style,null);
  t.study.sources.report='https://example.org/report';
  t.study.plan.lines[0][2]=16;
  assert.equal(draftTeam(t,refs).style,null);
});
