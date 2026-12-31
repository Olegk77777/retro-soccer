// Мяч под прессингом, дирижёр, ритм обороны, ширина блока и замысел атаки.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CONFIG} from '../src/config.js';
import {NEUTRAL} from '../src/skills.js';
import {keepBall,sideOn} from '../src/ai/keep.js';
import {newRhythm,pressRhythm,waiting} from '../src/ai/rhythm.js';
import {newDirector,direct,playmaker} from '../src/ai/director.js';
import {newIdea,planAttack,weigh,ideaFactor,ideaSpent,chaseSecond,secondBall,KINDS} from '../src/ai/idea.js';
import {attackingPoint,defendingPoint} from '../src/ai/patterns.js';
import {dropCost,reception} from '../src/ai/shape.js';
import {longBall} from '../src/ai/loft.js';

const AI=CONFIG.ai;
const styles=JSON.parse(readFileSync(new URL('../data/styles.json',import.meta.url))).styles;
const off=(node,key,run)=>{const was=node[key];node[key]=0;try{run();}finally{node[key]=was;}};

function player(s,x,z,extra={}) {
  return {group:{position:{x:s*x,z:s*z}},vel:{x:0,z:0},facing:{x:s,z:0},ai:{},downT:0,tackleT:0,
    ability:{...NEUTRAL,traits:{},duel:{read:1,leap:1,nod:1},longPass:1},mods:{},
    fitness:{reserve:1,pace:()=>1,acceleration:1},...extra};
}
// Команда s атакует свои +x. Соперник стоит зеркально.
function pitch(s,mine,theirs,extra={}) {
  const ball={mesh:{position:{x:0,y:CONFIG.ball.radius,z:0}},vel:{x:0,y:0,z:0}};
  const m={state:'play',opening:10,ball,toucher:null,controlled:null,replay:{elapsed:50},lastTouch:null};
  const make=(side,players,opponents)=>{
    const t={match:m,side,players,opponents,plan:'auto',phase:'PROGRESS',attacking:false,recovery:0,
      defence:AI.defence,style:{pressK:1,patience:1,crossBias:1,widthK:1,spaceK:1,counterK:1.15,directness:1,
        compactK:1,tactics:{flank:0,shape:{}}},rhythm:newRhythm(),director:newDirector(),idea:newIdea(),
      boxRuns:new Map(),marks:new Map(),airGuards:new Map(),line:30,attackGoalX:52.5*side,ownGoalX:-52.5*side,
      get fieldPlayers() {return players.filter(p=>!p.isKeeper);}};
    players.forEach(p=>{p.team=t;});
    return t;
  };
  const a=make(s,mine,theirs), b=make(-s,theirs,mine);
  Object.assign(a,{attacking:true},extra);
  m.teams=[a,b];
  m.possession=a;
  return {a,b,m,ball};
}

for(const s of [1,-1]) {
  const lane=()=>({dx:s,dz:0,toGoal:50,wide:false,openRoad:false,free:3,road:3});

  test('Соперник закрыл дорогу: владелец уходит в свободную сторону и не меняет её на каждом такте '+s,()=>{
    const p=player(s,0,0), foes=[player(s,2.6,-.9),player(s,3.4,-4.2)];
    pitch(s,[p],foes);
    const way=lane();
    assert.equal(keepBall(p,way,3),'away');
    // Впереди и слева заняты, свободна правая сторона и назад.
    assert.ok(way.dz*s>.4);
    const first={...way}, again=lane();
    foes[0].group.position.z+=s*.8;
    assert.equal(keepBall(p,again,2.8),'away');
    assert.deepEqual([again.dx,again.dz],[first.dx,first.dz]);
  });
  test('Окружили: мяч закрыт корпусом от ближнего, у ворот и на контратаке играем прямо '+s,()=>{
    const p=player(s,0,0);
    const foes=[[2,0],[-1.6,2],[-1.6,-2],[0,2.6],[0,-2.6],[2,2.4],[2,-2.4]].map(([x,z])=>player(s,x,z));
    const {a}=pitch(s,[p],foes);
    foes[0].group.position.x=s*1.1;
    const way=lane();
    assert.equal(keepBall(p,way,1.1),'shield');
    assert.ok(way.dx*s<-.5);
    for(const change of [{toGoal:20},{wide:true},{openRoad:true}])
      assert.equal(keepBall(p,{...lane(),...change},1.1),null);
    a.phase='COUNTER';
    assert.equal(keepBall(p,lane(),1.1),null);
    a.phase='PROGRESS';
    off(AI.keep,'near',()=>{
      const same=lane();
      assert.equal(keepBall(p,same,1.1),null);
      assert.deepEqual(same,lane());
    });
  });

  test('Соперник у плеча: владелец упирается боком, спину под толчок не подставляет '+s,()=>{
    const p=player(s,0,0,{rot:0}), foe=player(s,.98,0);
    pitch(s,[p],[foe]);
    const way=lane();
    assert.equal(keepBall(p,way,.98),'shield');
    assert.ok(way.dx*s<-.9);
    const turn=sideOn(p,way), back=Math.sin(turn)*way.dx+Math.cos(turn)*way.dz;
    assert.ok(back<CONFIG.player.challenge.backCos && back>0);
    // Вплотную обычный курс отклоняется назад. Свобода там не отменяет стойку.
    assert.equal(keepBall(p,{...lane(),dx:-s,free:Infinity},.7),'shield');
    assert.equal(keepBall(p,{...lane(),free:Infinity},.98),null);
  });

  test('Команда ждёт в строю, бросается по поводу вдвоём и возвращается '+s,()=>{
    const foe=player(s,2,4), chaser=player(s,6,4), cover=player(s,10,2), help=player(s,4,12,{});
    const {a,b,m,ball}=pitch(s,[foe,player(s,-12,0)],[chaser,cover,help]);
    b.chaser=chaser; b.coverer=cover;
    m.toucher=foe; ball.mesh.position.x=s*2.5; ball.mesh.position.z=s*4;
    pressRhythm(b,ball);
    assert.equal(b.rhythm.mode,'recover');
    assert.ok(waiting(b));
    m.replay.elapsed+=3;
    pressRhythm(b,ball);
    assert.equal(b.rhythm.mode,'hold');
    m.replay.elapsed+=.5;
    pressRhythm(b,ball);
    assert.equal(b.rhythm.mode,'hold');
    // Мяч отскочил от ноги: первый и второй выходят, страхующий остаётся.
    ball.mesh.position.x=s*3.6;
    pressRhythm(b,ball);
    assert.equal(b.rhythm.mode,'jump');
    assert.equal(b.rhythm.second,help);
    ball.mesh.position.x=s*2.5;
    m.replay.elapsed+=AI.defence.rhythm.jump+.1;
    pressRhythm(b,ball);
    assert.equal(b.rhythm.mode,'recover');
    // У своих ворот и без мяча у соперника ритма нет, прошлый эпизод забыт.
    ball.mesh.position.x=s*30;
    b.rhythm.late=m.replay.elapsed;
    pressRhythm(b,ball);
    assert.equal(b.rhythm.mode,null);
    assert.ok(b.rhythm.late<0);
    ball.mesh.position.x=s*2.5;
    off(AI.defence.rhythm,'gap',()=>{pressRhythm(b,ball);assert.equal(b.rhythm.mode,null);assert.ok(!waiting(b));});
    assert.ok(a.rhythm.mode===null);
  });
  test('На мяч вторым идёт свободный: опекун и вышедший на подачу остаются при своём '+s,()=>{
    const foe=player(s,2,4), out=player(s,-6,8), first=player(s,6,4), near=player(s,2,9), next=player(s,-1,12);
    const {b,m,ball}=pitch(s,[foe,out],[first,near,next]);
    b.chaser=first; m.toucher=foe; ball.mesh.position.x=s*2.5; ball.mesh.position.z=s*4;
    const jump=()=>{b.rhythm=newRhythm();b.rhythm.mode='jump';b.rhythm.until=1e9;pressRhythm(b,ball);return b.rhythm.second;};
    assert.equal(jump(),near);
    b.marks.set(near,out);
    assert.equal(jump(),next);
    b.marks.clear(); b.airGuards.set(near,{x:0,z:0});
    assert.equal(jump(),next);
  });
  test('Прессинг ждёт меньше обычного, низкий блок почти не выходит '+s,()=>{
    const R=AI.defence.rhythm;
    assert.ok(R.press.wait<R.auto.wait && R.auto.wait<R.block.wait);
    assert.ok(R.press.score<R.auto.score && R.auto.score<R.block.score);
    const foe=player(s,2,4), chaser=player(s,6,4);
    const {b,m,ball}=pitch(s,[foe],[chaser,player(s,4,10)]);
    b.chaser=chaser; m.toucher=foe; ball.mesh.position.x=s*2.5; ball.mesh.position.z=s*4;
    const jumps=plan=>{ b.plan=plan; b.rhythm=newRhythm(); m.replay.elapsed=50; let n=0;
      for(let i=0;i<120;i++){m.replay.elapsed+=.2;pressRhythm(b,ball);if(b.rhythm.mode==='jump')n++;} return n; };
    const press=jumps('press'), auto=jumps('auto'), block=jumps('block');
    assert.ok(press>auto && auto>block && block===0);
  });

  test('Дирижёр встаёт за спину опорника, где его видно, и держит точку '+s,()=>{
    const star=player(s,4,-6,{look:{skills:{vision:98,shortPass:97,control:96,dribble:95},profile:{position:'AM'}}});
    const plain=player(s,-4,9,{look:{skills:{vision:80,shortPass:80,control:80,dribble:80},profile:{position:'CM'}}});
    const owner=player(s,-10,0), dm=player(s,0,0);
    const {a,m,ball}=pitch(s,[owner,star,plain],[dm,player(s,20,-8,{inDefence:true}),player(s,20,8,{inDefence:true})]);
    m.toucher=owner; ball.mesh.position.x=-s*10;
    assert.equal(playmaker(a),star);
    direct(a,ball);
    const r=a.director;
    assert.equal(r.p,star);
    const look=reception(a.opponents,ball.mesh.position,r,.9,{free:0,traffic:0});
    assert.ok(look.free>4 && look.traffic>.8);
    const was=[r.x,r.z];
    m.replay.elapsed+=.4;
    direct(a,ball);
    assert.deepEqual([r.x,r.z],was);
    for(const change of [{phase:'COUNTER'},{attacking:false},{receiver:star}]) {
      const keep={phase:a.phase,attacking:a.attacking,receiver:a.receiver};
      Object.assign(a,change); direct(a,ball); assert.equal(a.director.p,null); Object.assign(a,keep);
      direct(a,ball); assert.equal(a.director.p,star);
    }
    m.controlled=star; direct(a,ball); assert.equal(a.director.p,null); m.controlled=null;
    off(AI.director,'hold',()=>{direct(a,ball);assert.equal(a.director.p,null);});
  });

  test('Форвард остаётся у чужой линии, пока атака строится '+s,()=>{
    const st=player(s,20,0,{outlet:true}), deep=player(s,20,0,{outlet:true}), mid=player(s,5,0);
    deep.ability.traits={drop:true};
    assert.ok(dropCost(st,-20)>dropCost(deep,-20) && dropCost(deep,-20)>0);
    assert.equal(dropCost(st,AI.drop.to+1),0);
    assert.equal(dropCost(mid,-20),0);
    off(AI.drop,'cost',()=>assert.equal(dropCost(st,-20),0));
  });

  test('Замысел выбирают раз в владение, повтор слабеет, у добавки есть потолок '+s,()=>{
    const owner=player(s,-8,0);
    const foes=[-12,-6,0,6,12].flatMap(z=>[player(s,14,z),player(s,4,z)]);
    const {a,m,ball}=pitch(s,[owner,player(s,6,0),player(s,10,20)],foes);
    m.toucher=owner; ball.mesh.position.x=-s*8;
    planAttack(a,ball);
    const kind=a.idea.kind;
    assert.ok(KINDS.includes(kind));
    m.replay.elapsed+=2; planAttack(a,ball); assert.equal(a.idea.kind,kind);
    const free=[...weigh(a,ball)];
    a.idea.last='centre';
    const tired=[...weigh(a,ball)];
    assert.ok(tired[0]<free[0]*.7 && tired.slice(1).every((v,i)=>v===free[i+1]));
    // Высокая линия зовёт за спину, фланговая сборная — в ширину.
    a.idea.last=null;
    for(const o of foes)o.group.position.x-=s*12;
    assert.ok(weigh(a,ball)[3]>free[3]);
    a.style.tactics.flank=.4;
    assert.ok(weigh(a,ball)[1]>free[1]);
    // Через центр — это через полузащиту, а не сразу в форварда.
    a.idea.kind='centre'; a.idea.left=1;
    assert.equal(ideaFactor(a,{x:-s*8,z:0},{x:s*2,z:3},{kind:'feet',mate:{outlet:false}}),AI.idea.boost.centre);
    assert.equal(ideaFactor(a,{x:-s*8,z:0},{x:s*2,z:3},{kind:'feet',mate:{outlet:true}}),1);
    // Потолок: после своих передач добавки нет ни у кого.
    a.idea.kind='wing'; a.idea.left=AI.idea.limit.wing;
    const from={x:-s*8,z:0}, wide={x:s*2,z:22}, middle={x:s*2,z:3};
    assert.equal(ideaFactor(a,from,wide,{kind:'feet'}),AI.idea.boost.wing);
    assert.equal(ideaFactor(a,from,middle,{kind:'feet'}),1);
    for(let i=0;i<AI.idea.limit.wing;i++)ideaSpent(a,from,{kind:'feet',target:wide});
    assert.equal(ideaFactor(a,from,wide,{kind:'feet'}),1);
    a.attacking=false; planAttack(a,ball); assert.equal(a.idea.kind,null); assert.equal(a.idea.last,'wing');
    a.attacking=true;
    off(AI.idea,'life',()=>{planAttack(a,ball);assert.equal(a.idea.kind,null);
      assert.equal(ideaFactor(a,from,wide,{kind:'feet'}),1);});
  });

  test('Длинная на форварда: из своей половины, по офсайду, с двумя игроками на подборе '+s,()=>{
    const back=player(s,-24,-4,{kickFoot:()=>1,dominantFoot:1}), st=player(s,14,2,{outlet:true});
    const near=player(s,2,6), far=player(s,12,-9), def=player(s,-20,10,{inDefence:true});
    const {a,m,ball}=pitch(s,[back,st,near,far,def],[player(s,17,3),player(s,18,-8)]);
    m.toucher=back; Object.assign(ball.mesh.position,{x:-s*23.4,z:-s*4});
    const pass=longBall(a,back,st,ball.mesh.position,30);
    assert.ok(pass && pass.kind==='long' && pass.lift>3 && pass.gain>30);
    assert.equal(longBall(a,back,st,ball.mesh.position,10),null);
    assert.equal(longBall(a,back,near,ball.mesh.position,30),null);
    chaseSecond(a,back,pass,{x:pass.target.x,z:pass.target.z,t:1.8});
    const spot={x:0,z:0};
    assert.ok(a.idea.near && a.idea.far && a.idea.near!==a.idea.far && a.idea.near!==def && a.idea.far!==def);
    secondBall(a,a.idea.near,spot); assert.ok((pass.target.x-spot.x)*s>5);
    secondBall(a,a.idea.far,spot); assert.ok((spot.x-pass.target.x)*s>5);
    assert.equal(secondBall(a,st,spot),null);
    ball.mesh.position.x=s*10;
    assert.equal(longBall(a,back,st,ball.mesh.position,30),null);
  });
}

test('Средний блок держит ширину доски, у своей штрафной сжимается, низкий план остаётся прежним',()=>{
  for(const s of [1,-1]) for(const style of styles) {
    const shape=style.tactics?.shape;
    if(!shape)continue;
    const team={side:s,plan:'auto',defLineX:-18*s,defence:AI.defence,
      style:{tactics:style.tactics,compactK:style.set.compact}};
    const width=(plan,x)=>{ team.plan=plan; const z=[];
      for(const k of Object.keys(shape)) if(+k)z.push(defendingPoint(team,{duty:+k,inDefence:!shape[k][2],ability:{traits:{}}},{x:s*x,z:0}).z);
      return Math.max(...z)-Math.min(...z); };
    const mid=width('auto',0), deep=width('auto',-40), low=width('block',0);
    assert.ok(mid>=30 && mid<=39.5,style.id+' '+mid);
    assert.ok(deep<mid && low<deep+1e-9,style.id);
    off(AI.defence.wide,'gain',()=>assert.equal(width('auto',0),deep));
  }
});
test('Остов: центральные идут за мячом и расходятся, крайние стоят шире и выше',()=>{
  for(const s of [1,-1]) for(const id of ['france98','brazil98']) {
    const style=styles.find(v=>v.id===id);
    const team={side:s,plan:'auto',phase:'BUILD',style:{tactics:style.tactics,widthK:1}};
    const at=(duty,extra)=>attackingPoint(team,{duty,ability:{traits:{},move:0},...extra},{x:-8*s,z:0});
    const a=at(2,{centreBack:true}),b=at(3,{centreBack:true}),l=at(1,{fullBack:true}),r=at(4,{fullBack:true});
    for(const c of [a,b])assert.ok(-8-c.x*s>=8 && -8-c.x*s<=17,id);
    assert.ok(Math.abs(a.z-b.z)>=20 && Math.abs(a.z-b.z)<=30);
    for(const f of [l,r]) assert.ok(Math.min(Math.abs(f.z-a.z),Math.abs(f.z-b.z))>2 && (f.x-a.x)*s>1);
    const near=a.x;
    off(AI.skeleton,'behind',()=>assert.ok((near-at(2,{centreBack:true}).x)*s>1));
    team.plan='block';
    assert.ok((near-at(2,{centreBack:true}).x)*s>1);
  }
});

test('Под фланг партнёры заранее бегут в штрафную, даже когда мяч у самой бровки',async()=>{
  const read=file=>JSON.parse(readFileSync(new URL('../'+file.split('?')[0],import.meta.url),'utf8'));
  const fetchGame=globalThis.fetch;
  let Team;
  try {
    globalThis.fetch=async url=>({ok:true,json:()=>read(url)});
    ({Team}=await import('../src/ai/team.js'));
  } finally { globalThis.fetch=fetchGame; }
  const data=read('data/packs/retro-legends/teams/home.json');
  for(const s of [1,-1]) {
    const match={state:'play',teams:[],otherTeam:t=>match.teams.find(o=>o!==t)};
    const squad=side=>new Team(match,side,data,data.squad.map((look,i)=>({
      look,number:look.number,group:{position:{x:side*(20-i),z:side*(i*4-20)}},vel:{x:0,z:0},
      downT:0,tackleT:0,runCd:0,fitness:{reserve:1,pace:()=>1,setAbility(){}}})));
    const a=squad(s), b=squad(-s);
    match.teams=[a,b];
    a.attacking=true; a.line=40; match.toucher=a.fullbacks[0];
    const u=CONFIG.field.length/2-AI.attack.offBall.box.fromGoal-AI.idea.early+1;
    const ball={mesh:{position:{x:s*u,y:.11,z:s*31.5}}};
    a.updateBoxRuns(ball);
    assert.equal(a.boxRuns.size,0);
    a.idea.kind='wing';
    a.updateBoxRuns(ball);
    assert.ok(a.boxRuns.size>=2);
    off(AI.idea,'early',()=>{a.updateBoxRuns(ball);assert.equal(a.boxRuns.size,0);});
  }
});
