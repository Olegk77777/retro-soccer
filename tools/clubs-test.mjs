import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {clubGroups} from '../data/europe98.js';
import {clubPack} from './club-pack.mjs';
import {cupPortrait,difference,dressTeams} from '../src/strips.js';

const file=path=>new URL('../'+path,import.meta.url);
const read=path=>JSON.parse(readFileSync(file('data/packs/retro-legends/'+path+'.json')));
const {cup,clubs}=read('pack');
const rosters=Object.fromEntries(cup.teams.map(t=>[t.file,read('teams/'+t.file)]));
const {catalog,squads}=clubPack(cup,rosters,read('reserves'));

test('24 клуба · заявки воспроизводимы, все 432 имени разные, озвучены 264 игрока основы и 60 запасных',()=>{
  const names=new Set(), voiced=new Set();
  const starters=new Set(Object.values(rosters).flatMap(t=>t.squad.map(p=>p.name)));
  for(const {name,file:path,cues} of read('commentary-en').players){
    assert.ok(existsSync(file(path.split('?')[0])) && cues.some(c=>c.cue==='name/'+name && c.duration>0),name);
    voiced.add(name);
  }
  assert.deepEqual(clubs,catalog);
  assert.deepEqual(clubs.map(t=>t.id),clubGroups.flat());
  assert.equal(new Set([...cup.teams,...clubs].map(t=>t.id)).size,56);
  assert.equal(new Set(clubs.map(t=>t.short)).size,24);
  for(const t of clubs){
    const team=read(t.file);
    assert.deepEqual(team,squads[t.id]);
    assert.equal(team.squad.length,11);
    assert.equal(team.bench.length,7);
    assert.ok(team.bench.some(p=>p.profile.position==='GK'));
    assert.equal(team.squad[0].profile.position,'GK');
    assert.ok(team.squad.every(p=>voiced.has(p.name)),t.name);
    assert.equal(team.squad.find(p=>p.number===team.cover).name,t.star);
    assert.ok(existsSync(file(t.flag)));
    const all=team.squad.concat(team.bench);
    assert.equal(new Set(all.map(p=>p.number)).size,18);
    for(const p of all){
      names.add(p.name);
      assert.equal(voiced.has(p.name),starters.has(p.name),t.name+' · '+p.name);
      assert.ok(!p.study && Object.keys(p.skills).length===28 && p.profile);
    }
  }
  assert.equal(names.size,432);
  assert.equal([...names].filter(n=>voiced.has(n)).length,264+60);
});
test('Все 552 клубные пары · контраст футболок, привязка афиши к стороне и комплекту',()=>{
  let count=0;
  for(const a of clubs)for(const b of clubs)if(a!==b){
    const pair=[a,b], teams=pair.map(t=>structuredClone(squads[t.id]));
    dressTeams(teams,pair,cup.keepers);
    const colors=teams.flatMap(t=>[t.colors.primary,t.colors.gk]);
    for(let i=1;i<4;i++)for(let j=0;j<i;j++)assert.ok(difference(colors[i],colors[j])>=(i===2&&j===0?153:130),a.id+b.id);
    teams.forEach((team,i)=>{
      for(const path of [cupPortrait(pair[i].id,team,i),team.kits.home,team.kits.goalkeeper,pair[i].portrait])
        assert.ok(existsSync(file(path)),path);
    });
    count++;
  }
  assert.equal(count,552);
});
