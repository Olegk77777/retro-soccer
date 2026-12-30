import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {crossFlight,crossTarget,switchWing} from '../src/ai/loft.js';
import {NEUTRAL} from '../src/skills.js';
import {findThird, wallTarget, receiveAngle, continuation, liveLink} from '../src/ai/combination.js';
import {trapOutlet, observeEntry, wingShift} from '../src/ai/tactics.js';
import {flickFor} from '../src/touch.js';
import {requestSupport, releaseSupport, checkSupport, supportAim} from '../src/ai/request.js';
import {readPass} from '../src/ai/cover.js';
import {supportAngles} from '../src/ai/shape.js';
import {cutbackChance,boxTargets,keepWing} from '../src/ai/finish.js';

function play(s) {
  const make=(x,z,vx=0,vz=0)=>({
    group:{position:{x:x*s,z:z*s}},vel:{x:s*vx,z:s*vz},facing:{x:s,z:0},
    ability:{...NEUTRAL,trap:.8},fitness:{reserve:1,pace:()=>1},downT:0,tackleT:0,runCd:0,kickCooldown:0
  });
  const a=make(4,-8),b=make(11,0),c=make(17,8,3),marker=make(13,-2);
  const ball={mesh:{position:{x:10.55*s,z:-.45*s,y:CONFIG.ball.radius}},vel:{x:7*s,z:7*s,y:0}};
  const m={state:'play',opening:12,ball,toucher:b,lastTouch:a};
  const t={match:m,side:s,players:[a,b,c],attackers:[a,b,c],opponents:[marker,make(33,-14),make(51,0)],
    attacking:true,passComplete:()=>1,attackGoalX:52.5*s,_passWait:{from:a,mate:b},line:33,plan:'auto'};
  for(const p of t.players)p.team=t;
  m.possession=t;
  t.thirdMan=c;
  t.link={via:b,runner:c,kind:'third',target:{x:26*s,z:8*s},until:13,origin:4*s};
  const pass={mate:b,target:b.group.position,kind:'feet',flight:.72};
  return {t,m,a,b,c,marker,pass,ball,make};
}

for(const s of [1,-1]) {
  test('Скидка по движению, касание только по низкому мячу у ноги '+s,()=>{
    const {t,m,b,c,ball}=play(s);
    const pass=continuation(t,b,true);
    assert.equal(pass?.mate,c);
    assert.ok(s*pass.target.x>17 && pass.flight>0 && pass.space);
    assert.ok(Math.abs(Math.hypot(pass.dir.x,pass.dir.z)-1)<1e-6);
    assert.ok(Number.isFinite(receiveAngle(b,ball.mesh.position,t.link)));
    b.facing={x:-s,z:0};
    assert.equal(continuation(t,b,true),null);
    b.facing={x:s,z:0};
    ball.mesh.position.y=.57;
    assert.equal(continuation(t,b,true),null);
    ball.mesh.position.y=CONFIG.ball.radius;
    ball.mesh.position.x=8*s;
    assert.equal(continuation(t,b,true),null);
    ball.mesh.position.x=10.55*s;
    m.controlled=b;
    assert.equal(continuation(t,b,true),null);
  });
  test('Выход перекрыли, защитник ближе, партнёр в офсайде или уже упал '+s,()=>{
    for(const fail of ['lane','race','line','down','touch','off','time','change','lost','restart','goal','shot']) {
      const {t,m,b,c,a,make}=play(s);
      if(fail==='lane')t.passComplete=()=>0;
      if(fail==='race')t.opponents.push(make(18,8,3));
      if(fail==='line')t.opponents[1].group.position.x=s*15;
      if(fail==='down')c.downT=.25;
      if(fail==='touch')t._passWait={from:a,mate:c};
      if(fail==='off')c.sentOff=true;
      if(fail==='time')m.opening=14;
      if(fail==='change')t.players.pop();
      if(fail==='lost')m.possession={};
      if(fail==='restart')m.state='restart';
      if(fail==='goal')m.state='goalpause';
      if(fail==='shot')m.shotBy=a;
      assert.equal(continuation(t,b,true),null,fail);
    }
  });
  test('Третий открывается вне тени опекуна, бюджет и опорника сохраняем '+s,()=>{
    const {t,a,b,c,make,pass}=play(s);
    const other=make(13,-4);
    t.players.push(other); t.attackers.push(other);
    t.thirdMan=null;t.link=null;
    const route=findThird(t,a,pass,true);
    assert.equal(route?.runner,c);
    assert.equal(route?.via,b);
    assert.ok(s*(route.target.x-c.group.position.x)>0);
    assert.equal(findThird(t,a,pass,false),null);
    t.runner=c;t.runnerTarget=route.target;
    assert.equal(findThird(t,a,pass,false)?.runner,c);
    t.runner=null;c.ability={...NEUTRAL,traits:{screen:true}};
    assert.equal(findThird(t,a,pass,true),null);
    c.ability=NEUTRAL;c.fitness.reserve=0;
    assert.equal(findThird(t,a,pass,true),null);
    c.fitness.reserve=1;t.match.controlled=c;
    assert.equal(findThird(t,a,pass,true),null);
  });
  test('Стенка уходит от соперника и остаётся в пределах поля '+s,()=>{
    const {t,a,b,make}=play(s);
    t.opponents=[make(8,-7.8),make(32,20),make(51,0)];
    const p=wallTarget(t,a,b,13);
    assert.ok(p.x*s>10 && Math.abs(p.z-a.group.position.z)>2);
    a.group.position.z=32*s;
    const w=wallTarget(t,a,b,16);
    assert.ok(Math.abs(w.z)<CONFIG.field.width/2-1);
  });
  test('Своя комбинация не подменяет команду человека и не переживает свисток '+s,()=>{
    const {t,m,b,c}=play(s);
    assert.ok(liveLink(t));
    m.controlled=c;
    assert.equal(liveLink(t),false);
    m.controlled=b;
    assert.ok(liveLink(t));
    m.state='restart';
    assert.equal(liveLink(t),false);
  });
  test('Прессинг у бровки перекрывает выход в центр, низкий блок не выдёргивается '+s,()=>{
    const {t,m,make}=play(s);
    const owner=make(9,29),inside=make(4,17),chaser=make(6,28),helper=make(4,21);
    m.possession=owner.team={};m.toucher=owner;
    Object.assign(t,{attacking:false,opponents:[owner,inside],players:[chaser,helper],
      marks:new Map(),airGuards:new Map(),recovery:0,chaser});
    const lane=trapOutlet(t);
    assert.equal(lane?.to,inside);
    assert.equal(lane.p,helper);
    assert.equal(lane.owner,owner);
    for(const plan of ['block','auto']){
      t.plan=plan;
      if(plan==='auto')owner.group.position.z=5*s;
      assert.equal(trapOutlet(t),null);
    }
  });
}
test('Стенка с кнопки «На ход» отделена от заброса, обычного касания и удара',()=>{
  assert.equal(flickFor('through',52,3,80),'wall');
  assert.equal(flickFor('through',-8,-42,80),'lob');
  for(const [action,dx,dy] of [['through',20,2],['through',45,-44],['shot',-55,0]])
    assert.equal(flickFor(action,dx,dy,80),null);
});

for(const s of [1,-1]) {
  test('Свободный диспетчер видит третий ход, открытый выход к воротам оставляет себе '+s,()=>{
    const {t,b,c,a,pass,marker,ball}=play(s);
    marker.group.position.z=-23*s;
    b.ability={...b.ability,traits:{creator:true}};
    assert.equal(findThird(t,a,pass,true)?.runner,c);
    t.attackGoalX=21*s;
    assert.equal(continuation(t,b,true),null);
    t.attackGoalX=52.5*s;
    ball.vel={x:24*s,z:12*s};
    assert.equal(continuation(t,b,true),null);
  });
}

function withBall(s) {
  const res=play(s);
  const {m,t,a,b,ball}=res;
  Object.assign(m,{controlled:b,humanTeam:t,lastTouch:b,shotBy:null,kickedBy:null});
  Object.assign(t,{thirdMan:null,link:null,boxRuns:new Map(),angles:new Map(),_passWait:null,
    runLimit:()=>2,runBudget(){return {inSpace:[this.runner,this.decoy,this.overlapper,this.thirdMan].filter(Boolean).length}}});
  ball.vel={x:0,z:0};
  a.centreBack=false;
  return res;
}
for(const s of [1,-1]) {
  test('Забег и приход в ноги по указанию владельца мяча '+s,()=>{
    const {t,b,c,m,ball}=withBall(s);
    const aim={x:.6*s,z:.8*s},old={...ball.mesh.position};
    assert.equal(requestSupport(m,{kind:'run',aim}),c);
    assert.equal(t.runner,c);
    assert.ok(t.runnerTarget.x*s>c.group.position.x*s);
    assert.equal(t.request.owner,b);
    assert.equal(m.controlled,b);
    assert.deepEqual(ball.mesh.position,old);
    assert.deepEqual(ball.vel,{x:0,z:0});
    assert.ok(!t.receiver);
    assert.equal(requestSupport(m,{kind:'short',aim}),c);
    assert.ok(!t.runner);
    assert.equal(t.shortRunner,c);
    assert.ok(Math.hypot(t.shortTarget.x-b.group.position.x,t.shortTarget.z-b.group.position.z)<9);
    m.toucher=null;
    b.ownEpisodeT=1;
    checkSupport(t);
    assert.equal(t.request.p,c);
    releaseSupport(t);
    assert.ok(!t.request && !t.shortRunner);
  });
  test('Прицел, линия офсайда, силы и потеря мяча ограничивают забег '+s,()=>{
    for(const reject of ['opposite','line','cb','reserve','down','keeper','stoppage','spectator','away','shot','sent']) {
      const {t,a,c,m}=withBall(s);
      let aim={x:.6*s,z:.8*s};
      t.players=t.players.filter(p=>p!==a);
      if(reject==='opposite')aim={x:-s,z:0};
      if(reject==='line')c.group.position.x=38*s;
      if(reject==='cb')c.centreBack=true;
      if(reject==='reserve')c.fitness.reserve=0;
      if(reject==='down')c.downT=.3;
      if(reject==='sent')c.sentOff=true;
      if(reject==='keeper')c.isKeeper=true;
      if(reject==='stoppage')m.state='restart';
      if(reject==='spectator')m.watching=true;
      if(reject==='away')m.possession={};
      if(reject==='shot')m.shotBy=m.controlled;
      assert.equal(requestSupport(m,{kind:'run',aim}),null,reject);
      assert.ok(!t.runner && !t.request,reject);
    }
  });
  test('Команда отменяется по свистку, при травме, смене контроля, ударе и потере '+s,()=>{
    for (const end of ['time','switch','possession','whistle','shot','fall','swap','kick']) {
      const {m,t,a,c}=withBall(s);
      const p=requestSupport(m,{kind:'run',aim:null});
      assert.ok(p);
      if(end==='time')m.opening+=6;
      if(end==='switch')m.controlled=a;
      if(end==='possession')m.possession={};
      if(end==='whistle')m.state='restart';
      if(end==='shot')m.shotBy=c;
      if(end==='kick')m.kickedBy=m.controlled;
      if(end==='fall')p.fall={};
      if(end==='swap')t.players=t.players.filter(q=>q!==p);
      checkSupport(t);
      assert.ok(!t.request && !t.runner,end);
    }
  });
}
test('Кнопка «На ход» сохраняет верхний заброс и различает оба сигнала партнёру',()=>{
  assert.equal(flickFor('through',-43,4,82),'run');
  assert.equal(flickFor('through',8,44,82),'short');
  assert.equal(flickFor('through',-2,-40,82),'lob');
  for(const [x,y] of [[-13,8],[-45,47],[26,0]])assert.equal(flickFor('through',x,y,82),null);
});

for(const s of [1,-1]) {
  test('Защитник читает видимый пас только после удара, изменение чужого плана не видно '+s,()=>{
    const {t,m,b,c,make,ball}=play(s);
    ball.strikeAge=0;
    ball.vel={x:12*s,z:12*s,y:0};
    const p=make(8,-3);
    p.team={side:-s,ownGoalX:52.5*s,opponents:[b,c],defence:CONFIG.ai.defence};
    assert.equal(readPass(p,ball),null);
    ball.strikeAge=.25;
    const guess=readPass(p,ball);
    assert.ok(guess && guess.x*s>13 && guess.z*s>3);
    m.possession.receiver=b;
    m.possession.receiveTarget={x:30*s,z:-26*s};
    assert.deepEqual(readPass(p,ball),guess);
    ball.vel={x:12*s,z:-7*s};
    assert.equal(readPass(p,ball),null);
    ball.vel={x:12*s,z:12*s};
    c.downT=.6;
    assert.equal(readPass(p,ball),null);
  });
  test('Пас от лицевой назад имеет смысл, если есть удар и коридор остаётся чистым '+s,()=>{
    const {t,make}=play(s);
    const b={x:48*s,z:-16*s},goal=t.attackGoalX;
    const target={x:40*s,z:-2*s};
    t.opponents=[make(28,7),make(52,0)];
    t.opponents[1].isKeeper=true;
    assert.ok(cutbackChance(t,b,target,.81,.77,.96));
    assert.equal(cutbackChance(t,b,target,.81,.77,.12),false);
    assert.equal(cutbackChance(t,b,target,.81,.07,.96),false);
    assert.equal(cutbackChance(t,b,target,2.4,.77,.96),false);
    assert.equal(cutbackChance(t,b,{x:goal,z:-12*s},.81,.77,.96),false);
    t.opponents.push(make(42,-2));
    assert.equal(cutbackChance(t,b,target,.81,.77,.96),false);
    const slots=boxTargets(b,goal,3);
    assert.ok(slots[0].z*s<0 && slots[1].x*s<slots[0].x*s && slots[2].z*s>0);
    assert.equal(boxTargets({x:23*s,z:0},goal,2).length,2);
  });
}

test('Занятый забегающим игроком угол поддержки оставляет линию для второго паса',()=>{
  for(const side of [1,-1])for(const sign of [1,-1]){
    const {t,m,b,c,make}=withBall(side);
    t.fieldPlayers=[b,c,make(2,-9),make(19,-9),make(20,10)];
    t.shortRunner=c;t.shortTarget={x:(11+sign*5)*side,z:5*side};
    const options=supportAngles(t,b,m.ball);
    assert.ok(!options.has(c));
    assert.equal(options.size,1);
    const alternate=options.values().next().value;
    assert.ok((alternate.x-b.group.position.x)*side*sign<0);
  }
});
test('Фланг с открытой дорожкой, ранняя подача на высокого и выход из-под давления',()=>{
  const {t,b,c}=withBall(1);
  const lane={free:9,dx:1};
  b.group.position={x:31,z:19};
  t.boxRuns.set(c,{x:42,z:-1.8});
  assert.ok(keepWing(b,5,lane,null));
  assert.equal(keepWing(b,1.3,lane,null),false);
  assert.equal(keepWing(b,5,{...lane,free:1},null),false);
  assert.equal(keepWing(b,5,lane,{cutback:true}),false);
  c.group.position={x:42,z:0};
  c.ability={...c.ability,traits:{target:true}};
  b.ability={...b.ability,traits:{cross:true}};
  assert.ok(keepWing(b,5,lane,null),'Адресат ещё за линией');
  t.line=45;
  assert.equal(keepWing(b,5,lane,null),false);
});

for(const s of [1,-1]){
  test('Выбор сектора после команды и ограничение одновременных забеганий '+s,()=>{
    const {m,t,a,b,c,make}=withBall(s);
    t.overlapper=a;t.decoy=make(-5,14);
    requestSupport(m,{kind:'run',aim:{x:.6*s,z:.8*s}});
    assert.equal(t.runner,c);
    assert.equal(t.runBudget().inSpace,2);
    assert.equal(t.overlapper,a);
    assert.ok(!t.decoy);
    const aim=supportAim(b,'through');
    assert.ok(aim.x*s>0 && aim.z*s>0 && Math.abs(Math.hypot(aim.x,aim.z)-1)<1e-6);
    assert.equal(supportAim(b,'pass'),null);
    assert.equal(supportAim(b,'lob'),null);
    assert.equal(supportAim(a,'through'),null);
    c.group.position.x=40*s;
    assert.equal(supportAim(b,'through'),null);
    c.group.position.x=15*s;
    requestSupport(m,{kind:'short',aim:{x:.6*s,z:.8*s}});
    assert.equal(supportAim(b,'through'),null);
    assert.ok(supportAim(b,'pass'));
    c.fall=true;
    assert.equal(supportAim(b,'pass'),null);
  });
}

for(const s of [1,-1])for(const wing of [1,-1]){
  test('Две волны при высокой линии и у лицевой '+s+' '+wing,()=>{
    const goal=52.5*s;
    const high=boxTargets({x:25*s,z:19*wing},goal,4,33);
    const deep=boxTargets({x:47*s,z:19*wing},goal,4,47);
    assert.equal(high.length,4);
    for(const [slots,line] of [[high,33],[deep,47]]) {
      const [near,shot,far,trail]=slots;
      assert.ok(near.z*wing>0 && far.z*wing<0);
      assert.ok(near.x*s<=line && far.x*s<=line);
      assert.ok(s*(near.x-shot.x)>2 && s*(shot.x-trail.x)>2);
      for(let i=0;i<4;i++)for(let j=0;j<i;j++){
        assert.ok(Math.hypot(slots[i].x-slots[j].x,slots[i].z-slots[j].z)>3.5);
      }
    }
    assert.ok(Math.abs(high[0].z)>Math.abs(deep[0].z));
    assert.ok(s*deep[1].x>36 && s*deep[1].x<43);
  });
}

for(const s of [1,-1])for(const edge of [1,-1]) {
  test('Оборона запоминает только разные атаки, фланг меняется со сторонами '+s+' '+edge,()=>{
    const {t,m,ball,a,c,make}=play(s);
    const foe=make(-18,19*edge);
    foe.team={side:-s};
    const b=ball.mesh.position;
    t.wingRead=0;t.wingSeen=false;t.attacking=false;
    const attack=()=>{observeEntry(t,a);observeEntry(t,foe)};
    const shade=()=>wingShift(t,c,{x:0,z:0});
    b.x=-18*s;b.z=19*edge;
    m.state='restart';attack();
    assert.equal(t.wingRead,0);
    m.state='play';b.x=2*s;attack();
    assert.equal(t.wingRead,0);
    b.x=-18*s;
    for(let n=0;n<20;n++)observeEntry(t,foe);
    assert.ok(!shade(),'один проход не даёт перевеса');
    attack();
    const twice=shade()*edge;
    attack();
    assert.ok(twice>0 && shade()*edge>twice);
    const strong=shade();
    for(let n=0;n<12;n++)attack();
    assert.ok(Math.abs(shade())<=CONFIG.ai.plan.wing.shift);
    assert.ok(Math.abs(shade())>=Math.abs(strong));
    assert.ok(!wingShift(t,c,{x:-42*s,z:2}));
    assert.ok(!wingShift(t,c,{x:0,z:-25*edge}));
    t.plan='block';
    assert.ok(!shade());
    t.plan='auto';t.side=-s;
    assert.ok(shade()*edge<0);
    b.x=18*s;attack();
    assert.ok(!shade(),'смена фланга снимает перевес');
    b.z=-19*edge;attack();attack();attack();
    assert.ok(shade()*edge<0);
    b.z=0;attack();attack();
    assert.ok(!shade(),'атаки по центру тоже меняют картину');
  });
}

for(const s of [1,-1]) {
  test('Подача к движущемуся партнёру с учётом позиции и опеки '+s,()=>{
    const {t,a,b,c,ball,marker}=play(s);
    const p=ball.mesh.position;
    Object.assign(p,{x:32*s,z:26*s});
    Object.assign(b.group.position,{x:39*s,z:1*s});
    Object.assign(c.group.position,{x:42*s,z:-3*s});
    Object.assign(marker.group.position,{x:39*s,z:1*s});
    t.opponents[1].group.position.x=44*s;
    let target=crossTarget(a,p);
    assert.equal(target.mate,c);
    assert.ok(target.x*s>42 && target.x*s<45);
    c.group.position.x=47*s;
    assert.equal(crossTarget(a,p).mate,b,'вне игры');
    c.group.position.x=42*s;c.fall={};
    assert.equal(crossTarget(a,p).mate,b,'ещё на газоне');
    b.tackleT=.4;
    assert.equal(crossTarget(a,p),null);
  });
  test('Прострел рядом с лицевой, подача в дальнюю часть штрафной '+s,()=>{
    const p={x:44*s,z:28*s,y:CONFIG.ball.radius};
    for(const distance of [11,15,20,25,30,35,40,44]) {
      const t={x:p.x,z:p.z-s*distance}, flight=crossFlight(p,t,s);
      assert.ok(flight && flight.power>0 && flight.power<=CONFIG.cross.low.powerMax);
      assert.ok(Math.abs(flight.dir.x)<1e-7 && flight.dir.z===-s);
      assert.ok(Math.abs(distance-flight.distance)<.01 && flight.time>0);
      if(distance<=20)assert.ok(flight.height<.5);
      if(distance>=25)assert.ok(flight.height>1.3);
    }
    assert.equal(crossFlight(p,{x:p.x,z:23*s},s),null,'слишком близко');
    assert.equal(crossFlight(p,{x:-42*s,z:-27*s},s),null,'недостижимо');
  });
}

for(const s of [1,-1])for(const wing of [-1,1]) {
  test('Диагональ через центр с проверкой обеих сторон '+s+' '+wing,()=>{
    const {a,b,ball,make,t}=play(s);
    const pos=ball.mesh.position;
    Object.assign(pos,{x:-8*s,z:wing*18});
    Object.assign(a.group.position,pos);
    a.facing={x:0,z:-wing};
    b.group.position={x:3*s,z:-wing*22};
    b.vel.x=3*s;
    t.opponents=[make(-4,0),make(-2,15*wing*s),make(27,1),make(50,0)];
    const pass=()=>switchWing(t,a,b,pos,27);
    const high=pass();
    assert.equal(high?.mate,b);
    assert.ok(high.power<=CONFIG.cross.longPass.powerMax && high.lift>5 && high.flight>1);
    assert.ok(high.target.x*s>3 && high.height>1);
    a.ability={...NEUTRAL,traits:{switch:true}};
    assert.ok(pass().score>high.score);
    a.ability={...NEUTRAL,longPass:.89};
    assert.ok(pass().weightError>high.weightError,'техника длинного паса');
    a.ability={...NEUTRAL,longPass:1.1};
    assert.ok(pass().weightError<high.weightError);
    a.ability=NEUTRAL;
    a.fitness.reserve=.3;
    assert.ok(pass().weightError>high.weightError,'усталость');
    a.fitness.reserve=1;
    t.lastDiagonal={at:t.match.opening-2,z:pos.z,pressure:1};
    assert.equal(pass(),null,'блок ещё не переместился вслед за мячом');
    t.opponents.push(make(-9,wing*10*s),make(-12,wing*13*s));
    assert.ok(pass(),'соперник успел сместиться');
    t.opponents.splice(-2);t.lastDiagonal=null;
    a.facing.z=wing;assert.equal(pass(),null,'спиной к адресату');a.facing.z=-wing;
    const close=make(-8,wing*16*s);
    t.opponents.push(close);assert.equal(pass(),null,'накрыт замах');
    close.group.position={x:5*s,z:-wing*21};assert.equal(pass(),null,'опека на приёме');
    t.opponents.pop();
    assert.equal(switchWing(t,a,b,pos,1),null,'вне игры');
    t.lastPasser=b;t.passAge=1;assert.equal(pass(),null,'сразу обратно');
    t.lastPasser=null;b.group.position.z=wing*22;assert.equal(pass(),null,'тот же фланг');
  });
}
