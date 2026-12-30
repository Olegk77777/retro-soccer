import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {cupPack} from './cup-pack.mjs';
import {SKILLS,TRAITS} from '../src/skills.js';
import {cupPortrait,difference,dressTeams} from '../src/strips.js';
import {formation} from '../src/lineup.js';

const file=path=>new URL('../'+path,import.meta.url);
const data=path=>JSON.parse(readFileSync(file('data/packs/retro-legends/'+path+'.json'),'utf8'));
const {cup}=data('pack'), reserves=data('reserves');
const rosters=Object.fromEntries(cup.teams.map(t=>[t.file,data('teams/'+t.file)]));
const {styles}=JSON.parse(readFileSync(file('data/styles.json'),'utf8'));

test('Публичный Кубок воспроизводится из проверенных заявок и псевдонимов',()=>{
  const {cup:compiled,squads}=cupPack({home:rosters.home,away:rosters.away});
  assert.deepEqual(compiled,cup);
  assert.equal(Object.keys(squads).length,30);
  for(const [id,team] of Object.entries(squads))assert.deepEqual(team,rosters[id]);
});

test('У 32 сборных свои схемы, 576 разных имён и 576 наборов навыков',()=>{
  assert.equal(cup.teams.length,32);
  assert.equal(new Set(cup.teams.map(t=>rosters[t.file].style)).size,32);
  const names=new Set(),skills=new Set();
  for(const t of cup.teams){
    const team=rosters[t.file], bench=team.bench || reserves[t.file];
    assert.equal(team.name,t.country.toUpperCase());
    assert.equal(t.name,team.name);
    assert.equal(team.squad.length,11);
    assert.equal(bench.length,7);
    const players=[...team.squad,...bench];
    assert.equal(team.squad[0].profile.position,'GK');
    assert.ok(bench.some(p=>p.profile.position==='GK'));
    assert.equal(new Set(players.map(p=>p.number)).size,18);
    assert.equal(team.squad.find(p=>p.number===team.cover).name,t.star);
    assert.ok(existsSync(file(t.flag)),t.flag);
    assert.ok(existsSync(file(t.portrait)),t.portrait);
    const plan=styles.find(s=>s.id===team.style).tactics;
    assert.equal(formation(plan),t.scheme);
    assert.deepEqual(plan.lines.flat().sort((a,b)=>a-b),[1,2,3,4,5,6,7,8,9,10]);
    for(const p of players){
      assert.ok(!p.study && !/^\w+-\d+$/.test(p.name),p.name);
      assert.ok(p.profile.traits.every(trait=>Object.hasOwn(TRAITS,trait)));
      const scores=Object.keys(SKILLS).map(k=>p.skills[k]);
      assert.ok(scores.length===28 && scores.every(n=>Number.isInteger(n) && n>0 && n<=100));
      names.add(p.name);
      skills.add(scores.join(','));
    }
  }
  assert.equal(names.size,576);
  assert.equal(skills.size,576);
});

test('Для всех 992 пар есть форма, два вратаря разных цветов и обе фотографии на афише',()=>{
  let count=0;
  for(const a of cup.teams)for(const b of cup.teams){
    if(a===b)continue;
    const pair=[a,b], teams=pair.map(t=>structuredClone(rosters[t.file]));
    dressTeams(teams,pair,cup.keepers);
    const colors=teams.flatMap(t=>[t.colors.primary,t.colors.gk]);
    assert.equal(new Set(colors).size,4);
    for(let u=0;u<4;u++)for(let v=0;v<u;v++){
      assert.ok(difference(colors[u],colors[v])>=(u===2 && v===0?153:130),a.id+'–'+b.id);
    }
    for(const [i,t] of teams.entries()){
      const portrait=cupPortrait(pair[i].id,t,i);
      for(const path of [portrait,t.kits.home,t.kits.goalkeeper])assert.ok(existsSync(file(path)),path);
    }
    count++;
  }
  assert.equal(count,992);
});

test('Вратарь Парагвая бьёт прямой штрафной с ударной позиции и не отменяет обычных исполнителей',async()=>{
  const {specialist}=await import('../src/ai/patterns.js');
  const {skillsFor}=await import('../src/skills.js');
  const {positionsForKick}=await import('../src/free-kick.js');
  const make=(data,side)=>{
    const players=data.squad.map((p,i)=>({number:p.number,isKeeper:i===0,ability:skillsFor(p),
      group:{position:{x:side*(i-27),z:(i-5)*3}}}));
    return {players,fieldPlayers:players.slice(1),side,keeper:players[0],style:styles.find(s=>s.id===data.style)};
  };
  for(const side of [1,-1]){
    const team=make(rosters.par,side), foe=make(rosters.bul,-side);
    const taker=specialist(team,'free',side*28,3);
    assert.equal(taker,team.keeper);
    const spots=positionsForKick({team,taker,type:'free',x:side*28,z:3},foe);
    assert.equal(spots.size,22);
    const start=spots.get(team.keeper);
    assert.ok(start.x*side>22 && start.x*side<28);
    assert.ok(spots.get(foe.keeper).x*side>50);
    assert.notEqual(specialist(foe,'free',-side*28,3),foe.keeper);
    for(const [type,x,z] of [['corner',52,34],['free',21,9],['free',44,22],['penalty',41.5,0]]){
      const p=specialist(team,type,side*x,z);
      assert.ok(p && !p.isKeeper);
    }
    team.keeper.ability=skillsFor(rosters.par.bench.find(p=>p.profile.position==='GK'));
    assert.ok(!specialist(team,'free',side*28,3).isKeeper);
  }
});
