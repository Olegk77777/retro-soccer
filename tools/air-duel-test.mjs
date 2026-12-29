import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONFIG} from '../src/config.js';
import {skillsFor,NEUTRAL,duelRating} from '../src/skills.js';
import {headerFlight,contender,selectPair,headBid,firstHead,headSweep} from '../src/air-duel.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/packs/retro-legends/'+name+'.json',import.meta.url)));
const home=read('teams/home').squad,away=read('teams/away').squad;
const make=(look,x,z=0)=>({look,tall:look.height/180,ability:skillsFor(look),fitness:{load:0,pace:()=>1},
  group:{position:{x,y:0,z}},vel:{x:0,z:0},kickCooldown:0,downT:0,tackleT:0,diveT:0,jumpT:0});
const ball=(y=4.1,vy=-1.9)=>({mesh:{position:{x:0,y,z:-5}},vel:{x:0,y:vy,z:14},spin:0});
const spot={x:0,y:2.3,z:0,t:.52,ux:0,uz:1};

test('Борьба за верх • 36 оценок не зависят от фамилии, номера и порядка состава',()=>{
  const bench=read('reserves');
  const profiles=new Set();
  for(const p of [...home,...away,...bench.home,...bench.away]) {
    const n=duelRating(p);
    assert.ok(Number.isInteger(n)&&n>=1&&n<=100,p.name);
    assert.equal(n,duelRating({skills:p.skills,height:p.height,profile:{position:p.profile.position}}));
    profiles.add(JSON.stringify([skillsFor(p).duel,p.height]));
  }
  assert.equal(profiles.size,36);
  const keeper=home[0], hands=score=>duelRating({...keeper,skills:{...keeper.skills,handling:score,rushing:score}});
  assert.ok(hands(95)>hands(55));
  assert.equal(duelRating(keeper),duelRating({...keeper,skills:{...keeper.skills,heading:1}}));
  assert.ok(duelRating(away[2])>duelRating(home[8])+12);
  assert.deepEqual(skillsFor({skills:{}}).duel,NEUTRAL.duel);
  assert.equal(duelRating({skills:{}}),CONFIG.player.skills.reference);
});

test('Полёт • встречаем на спуске, с вращением и без изменения мяча',()=>{
  const b=ball(), before=structuredClone(b);
  const h=headerFlight(b);
  assert.ok(h && h.t>.25 && h.t<.5 && Math.abs(h.x)<1e-8);
  assert.deepEqual(b,before);
  b.spin=6;
  const right=headerFlight(b);
  b.spin=-6;
  const left=headerFlight(b);
  assert.ok(Math.abs(left.x+right.x)<1e-6 && Math.abs(right.x)>.005);
  assert.equal(headerFlight(ball(1.7,-3)),null);
  assert.equal(headerFlight(ball(5.5,6)),null);
});

test('Досягаемость • старт перед соперником, усталость, прыжок и рост работают независимо',()=>{
  const a=make(away[2],-.8), b=make(away[2],-.8);
  const good=contender(a,spot),late=contender(make(away[2],-3.4),spot);
  assert.ok(good.space>late.space);
  a.fitness.load=1;
  const tired=contender(a,spot);
  assert.ok(tired.rise<good.rise && tired.space<good.space);
  b.tall-=.1;
  assert.ok(contender(b,spot).reach<good.reach-.13);
  b.tall=a.tall;b.ability=NEUTRAL;
  assert.ok(contender(b,spot).rise<good.rise);
  assert.equal(contender(make(away[2],-10),spot),null);
});

test('Два соперника • нет борьбы с одноклубником, вратарём, упавшим и игроком в подкате',()=>{
  const a=make(home[9],-.98), b=make(away[3],1), c=make(home[4],-3.3);
  const t={players:[c,a],side:1,receiver:a},u={players:[b],side:-1};
  a.team=c.team=t;b.team=u;
  const m={teams:[t,u],possession:t,ball:ball(),state:'play'};
  const players=()=>selectPair(m,spot)?.map(q=>q.p);
  assert.deepEqual(players(),[a,b]);
  t.players.reverse();m.teams.reverse();
  assert.deepEqual(players(),[a,b]);
  for(const key of ['downT','tackleT','diveT','isKeeper','slideRecover','kickCooldown','fall']) {
    b[key]=1;assert.equal(players(),undefined,key);b[key]=0;
  }
  b.modelReady=Promise.resolve();assert.equal(players(),undefined);
  b.steps={};assert.deepEqual(players(),[a,b]);
  m.shotBy=a;assert.equal(players(),undefined);m.shotBy=null;
  u.players=[];assert.equal(players(),undefined);
});

test('Встреча • за пределами головы нет касания, порядок обхода команд не определяет победителя',()=>{
  const a=make(away[2],.1), b=make(home[8],-.1);
  const h={x:0,y:2.3,z:0};
  const bid=(p,x,t=0)=>headBid(p,headSweep({...h,x},{...h,z:-.26},{x:0,y:0,z:22},1/60),t,0);
  const strong=bid(a,.19),weak=bid(b,-.19);
  assert.equal(firstHead(strong,weak)?.p,a);
  assert.equal(firstHead(weak,strong)?.p,a);
  assert.equal(bid(a,.6),null);
  assert.equal(firstHead(null,null),null);
  assert.equal(firstHead(null,weak)?.p,b);
  assert.equal(firstHead(bid(a,.21,.10),bid(b,-.14))?.p,b);
  assert.equal(firstHead(bid(a,.20),bid(b,-.20))?.p,a);
});

test('Скользящее касание • на быстром мяче точка встречи лежит на поверхности, до центра головы',()=>{
  const dt=1/60,v={x:0,y:0,z:32}, b={x:0,y:2.32,z:-.35};
  const h={x:0,y:2.32,z:0},R=CONFIG.player.aerial.contest.radius+CONFIG.ball.closeRadius;
  const hit=headSweep(h,b,v,dt);
  assert.ok(hit.t>0 && hit.t<dt);
  assert.ok(Math.abs(b.z+v.z*hit.t+R)<1e-6);
  assert.equal(headSweep({...h,x:R+.01},b,v,dt),null);
  assert.equal(headSweep(h,b,{...v,z:-32},dt),null);
  assert.equal(headSweep(h,b,v,.001),null);
  assert.ok(headSweep({...h,x:.18},b,v,dt).t>hit.t);
  const before={...h,z:.10},cross=headSweep(h,b,v,dt,before);
  assert.ok(cross.t>hit.t);
  assert.ok(Math.abs(before.z*(1-cross.t/dt)-b.z-v.z*cross.t-R)<1e-6);
});
