// Без браузера. Каждая сборная атакует в обе стороны с двух флангов.
// Используем настоящие расстановки и настройки сложности.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {CONFIG as C} from '../src/config.js';

const load=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8'));
const folder='data/packs/retro-legends/teams/';
const teams=readdirSync(new URL('../'+folder,import.meta.url))
  .filter(f=>f.endsWith('.json')).map(f=>load(folder+f));
const fetchGame=globalThis.fetch;
let Team,applyDifficulty;
try {
  globalThis.fetch=async url=>({ok:true,json:()=>load(url.split('?')[0])});
  ({Team}=await import('../src/ai/team.js'));
  ({applyDifficulty}=await import('../src/difficulty.js'));
} finally {
  globalThis.fetch=fetchGame;
}

function attack(data,rival,side,wing,mode) {
  const match={state:'play',otherTeam(t){return t===team?opp:team}};
  const place=(p,x,z)=>{p.group.position={x:x*side,z:z*side}};
  function squad(d,s) {
    const players=d.squad.map((look,i)=>({
      look,number:look.number,group:{position:{x:-(24+i)*side,z:19*s}},vel:{x:0,z:0},
      downT:0,tackleT:0,runCd:0,fitness:{reserve:1,pace:()=>1,setAbility(){}}
    }));
    return new Team(match,s,d,players);
  }
  const team=squad(data,side),opp=squad(rival,-side);
  const via=team.attackers.find(p=>p.outlet && !p.fullBack)||team.attackers.find(p=>!p.fullBack);
  const carrier=team.attackers.find(p=>p!==via && !p.fullBack);
  const fb=team.fullbacks[wing<0?0:1];
  match.teams=side>0?[team,opp]:[opp,team];
  match.toucher=carrier;
  match.possession=team;
  team.attacking=true;
  team.line=48;
  place(team.keeper,-50,0);
  place(opp.keeper,50,0);
  place(carrier,48,16*wing);
  place(via,40,2*wing);
  if(fb)place(fb,mode==='distant'?-10:mode==='close'?46:43,17*wing);
  if(mode==='marked')place(opp.fieldPlayers[0],39,3*wing);
  const ball={mesh:{position:{x:48*side,z:15.54*wing*side,y:C.ball.radius}}};
  team.tryOverlap();
  team.tryDecoy(ball);
  team.updateBoxRuns(ball);
  const label=[data.style,side,wing,mode].join(' ');
  const joined=!!team.overlapper;
  if(joined)assert.equal(team.overlapper.number,fb?.number,label);
  if(mode==='distant')assert.ok(!joined,label+' Далёкий защитник не успевает');
  if(mode==='close' && fb)assert.ok(joined,label+' Соседний защитник успевает');
  assert.equal(team.decoy===via,mode==='marked' && joined,label+' Опека перед воротами');
  for(const p of team.boxRuns.keys())assert.ok(p.group.position.x*side>0,label+' Игрок с другой половины');
  return [joined,team.decoy?.number,...Array.from(team.boxRuns.keys(),p=>p.number)];
}

for(const level of ['rookie','amateur','pro'])test('У лицевой сохраняется прострел и страховка · '+level,()=>{
  applyDifficulty(level);
  for(const [i,t] of teams.entries())for(const wing of [-1,1]) {
    const other=teams[(i+1)%teams.length];
    for(const mode of ['distant','near','marked','close']) {
      const a=attack(t,other,1,wing,mode),b=attack(t,other,-1,wing,mode);
      assert.deepEqual(a,b,t.style+' Симметрия после смены сторон');
    }
  }
});
