import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {skillsFor, rate, attachSkills, shotError, shotPrice, passFactor, passSkill, execution, dayForm,
  SKILLS, TRAITS, NEUTRAL, guidance, WEIGHTS} from '../src/skills.js';
import {stir, settle, moodOf, roar} from '../src/momentum.js';
import {assignLines} from '../src/lineup.js';
import {Fitness} from '../src/fitness.js';
import {separateBodies} from '../src/ground.js';
import {leadForRun} from '../src/ai/shape.js';
import {markingPoint} from '../src/ai/cover.js';
import {CONFIG} from '../src/config.js';

const read = file => JSON.parse(readFileSync(new URL('../data/'+file,import.meta.url)));
const roster=(side,pack='wc98-real')=>read('packs/'+pack+'/teams/'+side+'.json').squad;
const make=look=>{
  const p={look,fitness:new Fitness(),vel:{x:0,z:0},group:{position:{x:0,z:0}}};
  attachSkills(p,true);
  return p;
};

test('Обе заявки • каждый футболист исследован и имеет индивидуальные оценки и игровую роль',()=>{
  const titles=new Set(),cards=new Set();
  for(const side of ['home','away']){
    const anon=roster(side,'retro-legends');
    for(const [i,p] of roster(side).entries()){
      const {profile:f,skills:s}=p;
      assert.deepEqual(anon[i].profile,f);
      assert.deepEqual(anon[i].skills,s);
      assert.ok(f.detail && f.style && f.traits.length);
      assert.ok(f.traits.every(t=>Object.hasOwn(TRAITS,t)));
      assert.equal(i===0,f.position==='GK');
      assert.deepEqual(Object.keys(s),Object.keys(SKILLS));
      for (const n of Object.values(s)) assert.ok(Number.isInteger(n) && n>=1 && n<=100,p.name);
      titles.add(f.style);
      cards.add(JSON.stringify(s));
      assert.ok(rate(s,f.position)>=1 && rate(s,f.position)<=100);
    }
  }
  assert.equal(titles.size,22);
  assert.equal(cards.size,22);
});
test('Нейтраль, границы и выключение навыков не меняют сохранённый состав',()=>{
  assert.equal(skillsFor({}),NEUTRAL);
  const p=make(roster('home')[9]);
  assert.ok(p.fitness.pace(1)>1);
  attachSkills(p,false);
  assert.equal(p.ability,NEUTRAL);
  assert.equal(p.fitness.pace(1),1);
  assert.equal(p.fitness.acceleration,1);
  assert.equal(p.look.skills.speed,roster('home')[9].skills.speed);
  for(const n of [1,100]) {
    const a=make({skills:{speed:n,acceleration:n}});
    assert.ok(Math.abs(a.fitness.pace(1)-1)<=.06001);
  }
});
test('Опережение, запас рывка и борьба за мяч используют силу именно этого игрока',()=>{
  const a=make({skills:{strength:99,speed:96,acceleration:98,stamina:95}});
  const b=make({skills:{strength:48,speed:62,acceleration:61,stamina:48}});
  assert.ok(leadForRun(a,1,0,1.1)>leadForRun(b,1,0,1.1));
  for(const p of [a,b]) for(let i=0;i<180;i++) p.fitness.step(1/60,8.5,1);
  assert.ok(a.fitness.reserve>b.fitness.reserve);
  b.group.position.x=.1;
  separateBodies([a,b]);
  assert.ok(Math.abs(a.group.position.x)<b.group.position.x-.1);
});
test('Ошибки удара, выбор дистанции опеки и склонность к передачам зависят от разных навыков',()=>{
  const strong=make({skills:{finishing:97,longShot:41,heading:97,marking:97,shortPass:92,longPass:51}});
  const weak=make({skills:{finishing:43,longShot:97,heading:49,marking:39,shortPass:54,longPass:99}});
  assert.ok(shotError(strong,9)<shotError(weak,9));
  assert.ok(shotError(strong,29)>shotError(weak,29));
  assert.ok(shotError(strong,8,true)<shotError(weak,8,true));
  assert.ok(passFactor(strong,8)>passFactor(weak,8));
  assert.ok(passFactor(strong,34)<passFactor(weak,34));
  const team={defence:CONFIG.ai.defence,side:1,ownGoalX:-52.5};
  const target=make({}), ball={mesh:{position:{x:0,z:8}}};
  const mark=p=>markingPoint(team,p,target,ball);
  assert.ok(mark(strong).x>mark(weak).x);
});

import { attackingPoint, defendingPoint, buildUp, specialist, cornerBias } from '../src/ai/patterns.js';
import { Series } from '../src/penalties.js';
import { aimKick } from '../src/free-kick.js';
const tactics=read('styles.json').styles;
function fixture(side,sign=1){
  const data=read('packs/wc98-real/teams/'+side+'.json');
  const players=data.squad.map((look,i)=>({...make(look),number:look.number,homeIdx:i,mods:{depth:0,width:0}}));
  const team={players,side:sign,defence:CONFIG.ai.defence,plan:'auto',defLineX:-25*sign,
    style:{tactics:tactics.find(s=>s.id===data.style).tactics,widthK:1,compactK:1}};
  assignLines(team);
  return team;
}
test('После перестановки номеров первым бьёт штатный пенальтист, остальные по навыкам, вратарь замыкает',()=>{
  const t=fixture('home');
  t.style={tactics:{setPieces:{penalty:3}}};
  t.players.forEach((p,i)=>{p.team=t;p.isKeeper=i===0;});
  t.players[6].ability=skillsFor({skills:{finishing:100,setPiece:100,composure:100}});
  const series=new Series(),order=[];
  for(let k=0;k<22;k++){
    const next=series.taker(t.players);
    if(k%2===0)order.push(next);
    series.record('saved',next.number);
  }
  assert.equal(order[0],t.players[3]);
  assert.equal(order[1],t.players[6]);
  assert.equal(order.at(-1),t.players[0]);
  assert.equal(new Set(order).size,11);
  assert.equal(series.taker(t.players),order[0]);
});
test('При равной технике с точки важнее хладнокровие, со штрафного остаётся прежняя точность',()=>{
  const attempt=(type,composure)=>{
    const taker=make({skills:{composure,setPiece:90,finishing:90}});
    return aimKick({type,taker,x:41.5,z:0,team:{side:1}},0,.45,()=>.9).dir.z;
  };
  assert.ok(attempt('penalty',96)<attempt('penalty',42));
  assert.equal(attempt('free',96),attempt('free',42));
});
test('Подвижные линии команд и выбор стороны не зависят от смены ворот',()=>{
  for(const sign of [-1,1]){
    const br=fixture('home',sign),fr=fixture('away',sign);
    const b={x:sign*9,z:sign*-7};
    const pos=(t,i)=>attackingPoint(t,t.players[i],b);
    assert.ok(pos(br,1).z*sign<-23 && pos(br,4).z*sign>20);
    assert.ok(pos(br,10).x*sign>pos(br,9).x*sign+4);
    const high=attackingPoint(br,br.players[9],{x:sign*22,z:-sign*7});
    assert.ok(high.x*sign>37,'возврат к защитникам после отхода в глубину');
    assert.ok(pos(fr,5).x*sign < pos(fr,9).x*sign);
    assert.ok(Math.abs(pos(fr,10).z)<6);
    assert.ok(Math.abs(defendingPoint(fr,fr.players[6],b).z)<5);
    assert.ok(defendingPoint(fr,fr.players[8],b).z*sign>0);
    assert.equal(specialist(fr,'corner',sign*52,sign*34).number,17);
    assert.equal(specialist(fr,'corner',sign*52,-sign*34).number,6);
    assert.equal(specialist(br,'free',sign*23,2).number,6);
    assert.equal(specialist(br,'penalty',sign*41.5,0).number,9);
    assert.ok(cornerBias(fr.players[9],{role:'flick'})>cornerBias(fr.players[6],{role:'flick'}));
    br.plan='block';
    assert.ok(pos(br,1).x*sign<0);
  }
});
test('В одинаковой контратаке один тренер предпочитает край, второй — центр',()=>{
  const k=(t,z)=>buildUp(t,t.players[6],t.players[4],{x:10,z},'feet',18);
  const br=fixture('home'),fr=fixture('away');
  br.phase=fr.phase='COUNTER';
  assert.ok(k(br,25)>k(br,6));
  assert.ok(k(fr,25)<k(fr,6));
  const finish=z=>buildUp(br,br.players[4],br.players[9],{x:39,z},'feet',15);
  assert.ok(finish(3)>finish(25),'У ворот нужно найти адресата под удар');
});

test('Страховка двух подключений и помощь крайнему меняют глубину по ходу атаки',()=>{
  for(const sign of [1,-1]) {
    const br=fixture('home',sign),fr=fixture('away',sign);
    const high={x:sign*24,z:-sign*20};
    const zone=attackingPoint(br,br.players[6],high);
    const cb=attackingPoint(br,br.players[2],high);
    const advance=attackingPoint(br,br.players[7],high);
    assert.ok(Math.abs(zone.x-cb.x)<12 && (zone.x-cb.x)*sign>3);
    assert.ok((advance.x-zone.x)*sign>8);
    const cover=z=>defendingPoint(fr,fr.players[7],{x:-sign*18,z:z*sign});
    assert.ok((cover(-23).x-cover(23).x)*sign>3);
    assert.ok(cover(23).z*sign>18);
    assert.equal(cover(-23).x,cover(1).x);
  }
});

test('Каждый из 28 навыков меняет свой расчёт. Амплуа сохраняет обе границы шкалы',()=>{
  for(const n of [1,100]) {
    const scores=Object.fromEntries(Object.keys(SKILLS).map(k=>[k,n]));
    for(const pos of Object.keys(WEIGHTS)) assert.equal(rate(scores,pos),n);
  }
  const changed=new Set();
  const factors=scores=>{
    const {traits,receive,duel,...scalar}=skillsFor({skills:scores});
    return {...scalar,...receive,...Object.fromEntries(Object.entries(duel).map(([k,v])=>['duel-'+k,v]))};
  };
  for(const skill of Object.keys(SKILLS)) {
    const low=factors({[skill]:1}), high=factors({[skill]:100});
    const keys=Object.keys(high).filter(k=>high[k]!==low[k]);
    assert.ok(keys.length>=1,skill);
    assert.ok(keys.every(k=>Number.isFinite(high[k]) && Number.isFinite(low[k])));
    changed.add(keys.join(','));
  }
  assert.equal(changed.size,28);
});

test('Капитан подсказывает ближнему партнёру и не ускоряет самого себя или игрока на другом краю',()=>{
  const captain=make({skills:{leadership:99}}), mate=make({});
  const team={leader:captain};
  captain.team=mate.team=team;
  const at=d=>{ mate.group.position.x=d;return guidance(mate); };
  assert.equal(guidance(captain),0);
  assert.ok(at(1)>at(6) && at(6)>0);
  assert.equal(at(48),0);
  captain.downT=.6;
  assert.equal(at(2),0);
});

test('У основы и скамейки своя техника приёма каждой частью тела, включая нейтральный режим',()=>{
  for(const side of ['home','away']) {
    const players=[...roster(side,'retro-legends'),...read('packs/retro-legends/reserves.json')[side]];
    assert.equal(players.length,18);
    const grades=players.map(p=>skillsFor(p).receive);
    for(const part of ['foot','thigh','chest','head']) {
      assert.equal(NEUTRAL.receive[part],0);
      const values=grades.map(g=>g[part]);
      assert.ok(values.every(n=>n>=-1 && n<=1));
      assert.ok(Math.max(...values)-Math.min(...values)>.8);
    }
    assert.ok(grades.some(g=>g.foot>g.chest) && grades.some(g=>g.foot<g.chest));
  }
  const player=make(roster('home')[9]);
  attachSkills(player,false);
  assert.deepEqual(player.ability.receive,NEUTRAL.receive);
});

test('Удар • рывок, мяч на ходу, корпус, опека и передержка прибавляют свою ошибку, прощение слабеет',()=>{
  const calm={dist:18,charge:.5}, base=shotPrice(calm);
  assert.equal(base.help,1);
  for(const worse of [{sprint:1},{ball:9},{angle:45},{pressure:.6},{charge:1.2}])
    assert.ok(shotPrice({...calm,...worse}).error>base.error+.4,JSON.stringify(worse));
  for(const worse of [{sprint:1},{pressure:.6},{dist:26}])
    assert.ok(shotPrice({...calm,...worse}).help<.75,JSON.stringify(worse));
  // Замах внутри шкалы бесплатный, платить начинаем за передержку.
  assert.equal(shotPrice({...calm,charge:.7}).error,base.error);
  // Одно и то же решение вблизи обходится дешевле, чем издали.
  const cost=dist=>shotPrice({dist,charge:.5,sprint:1}).error-shotPrice({dist,charge:.5}).error;
  assert.ok(cost(9)<cost(18)*.6 && cost(25)>cost(18)*1.3);
  // Рисунок пальцем не платит за дистанцию второй раз, но за рывок платит.
  assert.equal(shotPrice({dist:25,drawn:true}).error,0);
  assert.ok(shotPrice({dist:25,drawn:true,sprint:1}).error>1);
});

test('Усталость портит удар, пас и приём, свежий играет как прежде',()=>{
  const p=make(roster('home')[9]), T=CONFIG.player.fitness.touch;
  assert.equal(execution(p),1);
  const fresh=shotError(p,18);
  for(let i=0;i<60*20;i++)p.fitness.step(1/60,9,1);
  const winded=execution(p);
  assert.ok(winded>1.2 && winded<=1+T.wind+T.legs+1e-9);
  assert.ok(Math.abs(shotError(p,18)/fresh-winded)<1e-9);
  // Дыхание возвращается за передышку, ноги — нет.
  for(let i=0;i<60*12;i++)p.fitness.step(1/60,0,0);
  assert.ok(execution(p)<winded);
  p.fitness.condition=.5;p.fitness.refresh();
  assert.ok(Math.abs(execution(p)-(1+T.legs))<.02);
});

test('Форма дня одна и та же для поля и альбома, крайние ступени редки, выключатель возвращает карточку',()=>{
  const look=roster('home')[9], count=[0,0,0,0,0];
  for(let day=0;day<4000;day++){
    const f=dayForm(day*7919,{...look,number:1+day%22});
    assert.ok(Number.isInteger(f) && Math.abs(f)<=2);
    count[f+2]++;
  }
  const {odds,gain}=CONFIG.player.form;
  for(const [i,n] of count.entries())assert.ok(Math.abs(n/4000-odds[i])<.03,count.join(' '));
  assert.equal(dayForm(1998,look),dayForm(1998,{...look}));
  assert.equal(dayForm(undefined,look),0);
  const best=skillsFor(look,2),usual=skillsFor(look),worst=skillsFor(look,-2);
  assert.deepEqual(usual,skillsFor(look,0));
  assert.ok(best.finish<usual.finish && usual.finish<worst.finish);
  assert.ok(worst.finish/best.finish<1+4*gain);
  assert.ok(best.speed/worst.speed<1.02);
  const p={look,fitness:new Fitness(),team:{day:5}};
  let day=0;
  while(dayForm(day,look)!==2)day++;
  p.team.day=day;
  attachSkills(p,true);
  assert.equal(p.form,2);
  assert.deepEqual(p.ability,best);
  CONFIG.player.form.enabled=false;
  try{attachSkills(p,true);assert.equal(p.form,0);assert.deepEqual(p.ability,usual);}
  finally{CONFIG.player.form.enabled=true;}
});

test('Настрой прибавляет после гола, проходит за минуты и не касается человека',()=>{
  const M=CONFIG.match.momentum, a={},b={};
  const match={otherTeam:t=>t===a?b:a,controlled:null};
  a.match=b.match=match;
  stir(a,'goal');
  assert.equal(a.mood,M.goal);
  assert.equal(b.mood,M.conceded);
  const p=make(roster('home')[8]), q=make(roster('home')[8]);
  p.team=a;q.team=b;
  assert.ok(shotError(p,18)<shotError(q,18) && passFactor(p,10)>passFactor(q,10));
  assert.equal(passSkill(p,10),passSkill(q,10));
  assert.ok(shotError(q,18)/shotError(p,18)<1.06 && roar(a)>1 && roar(b)<1);
  assert.equal(p.fitness.pace(1),q.fitness.pace(1));
  match.controlled=q;
  assert.equal(moodOf(q),0);
  assert.equal(execution(q),1);
  const minute=60*CONFIG.match.realMinutes/CONFIG.match.gameMinutes;
  for(let i=0;i<M.halfLow*60;i++)settle(b,minute/60);
  for(let i=0;i<M.half*60;i++)settle(a,minute/60);
  assert.ok(Math.abs(b.mood-M.conceded/2)<1e-6 && Math.abs(a.mood-M.goal/2)<1e-6);
  for(let i=0;i<9;i++)stir(a,'goal');
  assert.equal(a.mood,1);
  assert.equal(b.mood,-1);
  M.enabled=false;
  try{const c={match};stir(c,'goal');assert.ok(!c.mood);}finally{M.enabled=true;}
});
