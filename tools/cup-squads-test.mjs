import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {cupPack} from './cup-pack.mjs';
import {SKILLS,TRAITS} from '../src/skills.js';
import {dressTeams} from '../src/strips.js';
import {formation} from '../src/lineup.js';

const file=path=>new URL('../'+path,import.meta.url);
const data=path=>JSON.parse(readFileSync(file('data/packs/retro-legends/'+path+'.json'),'utf8'));
const {cup}=data('pack'), reserves=data('reserves');
const rosters=Object.fromEntries(cup.teams.map(t=>[t.file,data('teams/'+t.file)]));
const {styles}=JSON.parse(readFileSync(file('data/styles.json'),'utf8'));

test('Публичный Кубок воспроизводится из проверенных заявок и псевдонимов',()=>{
  const {cup:compiled,squads}=cupPack({home:rosters.home,away:rosters.away});
  assert.deepEqual(compiled,cup);
  assert.equal(Object.keys(squads).length,10);
  for(const [id,team] of Object.entries(squads))assert.deepEqual(team,rosters[id]);
});

test('У двенадцати сборных свои схемы, 216 разных имён и 216 наборов навыков',()=>{
  assert.equal(cup.teams.length,12);
  assert.equal(new Set(cup.teams.map(t=>rosters[t.file].style)).size,12);
  const names=new Set(),skills=new Set();
  for(const t of cup.teams){
    const team=rosters[t.file], bench=team.bench || reserves[t.file];
    assert.equal(team.squad.length,11);
    assert.equal(bench.length,7);
    const players=[...team.squad,...bench];
    assert.equal(team.squad[0].profile.position,'GK');
    assert.ok(bench.some(p=>p.profile.position==='GK'));
    assert.equal(new Set(players.map(p=>p.number)).size,18);
    assert.equal(team.squad.find(p=>p.number===team.cover).name,t.star);
    assert.ok(existsSync(file(t.flag)),t.flag);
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
  assert.equal(names.size,216);
  assert.equal(skills.size,216);
});

test('Для всех 132 пар есть форма, два вратаря разных цветов и обе фотографии на афише',()=>{
  let count=0;
  for(const a of cup.teams)for(const b of cup.teams){
    if(a===b)continue;
    const pair=[a,b], teams=pair.map(t=>structuredClone(rosters[t.file]));
    dressTeams(teams,pair,cup.keepers);
    assert.equal(new Set(teams.flatMap(t=>[t.colors.primary,t.colors.gk])).size,4);
    for(const [i,t] of teams.entries()){
      const alt=t.kits.home.endsWith('-away.png')?'-alt':'';
      const portrait='./textures/tv/cup-'+pair[i].id+alt+'-'+i+'.webp';
      for(const path of [portrait,t.kits.home,t.kits.goalkeeper])assert.ok(existsSync(file(path)),path);
    }
    count++;
  }
  assert.equal(count,132);
});
