// Проверки сценария эфира без сети, рендера и звука.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Commentary, missCall, scoreCall } from '../src/commentary.js';
import { sequence } from '../src/match-random.js';

function game() {
  const log=[], mic={
    ready:true, opening:true, now:0, stops:0,
    name(p){return p?.name && 'name/'+p.name},
    speak(key){log.push(key); return .75},
    stop(){this.stops++},
  };
  const teams=[1,-1].map((side,i)=>{
    const team={side,seqPasses:0,keeper:{isKeeper:true,ai:{},gk:{}},players:[]};
    const p={team,name:'player'+i,group:{position:{x:side*31,z:2}},vel:{x:0,z:0}};
    team.players.push(p); team.keeper.team=team;
    return team;
  });
  const m={
    teams, score:[0,0],clock:45, state:'play',stateTimer:1, possession:teams[0],
    ball:{mesh:{position:{x:31,y:.12,z:1}},vel:{x:18,y:0,z:0}},
    stats:{shot:[0,0],save:[0,0],block:[0,0],pass:[0,0],cross:[0,0]},
    touchLog:[],lastTouch:null,
  };
  const c=new Commentary(mic,sequence(61));
  function run(s) {
    for(let i=0;i<Math.round(60*s);i++) {mic.now+=1/60;m.stateTimer+=1/60;c.step(m,1/60)}
  }
  const p=teams[0].players[0];
  function shot(){m.shotBy=m.lastTouch=m.kickedBy=p; m.stats.shot[0]++;m.touchLog=[{p}];}
  function save(outcome,rel){m.shotBy=null;m.lastTouch=teams[1].keeper;m.stats.save[1]++;teams[1].keeper.gk.last={outcome,rel}}
  function goal(){m.state='goalpause';m.stateTimer=0;m.score[0]++;m._scorerIdx=0;m._scorerPlayer=p;}
  run(.1);
  return {mic,m,log,c,run,shot,save,goal,p};
}

test('Счёт читается в британском порядке, без случайного выдуманного счёта',()=>{
  assert.equal(scoreCall([1,2]),'s21');
  assert.equal(scoreCall([3,0]),'s30');
  assert.equal(scoreCall([0,0]),'s00');
  assert.equal(scoreCall([5,3]),null);
});
test('Сторона ворот, высота и зазор определяют промах',()=>{
  for (const side of [-1,1]) {
    const p={x:53*side,y:.17,z:3.77};
    assert.equal(missCall(p,side),'narrow');
    assert.equal(missCall(p,-side),null);
    assert.equal(missCall({...p,z:.7,y:2.62},side),'overNear');
    assert.equal(missCall({...p,z:7},side),'wide');
    assert.equal(missCall({...p,z:.4,y:4},side),'over');
  }
});
test('Спокойная ловля, трудный сейв и вынос кулаками звучат по-разному',()=>{
  for(const [r,call] of [[.1,'hold'],[.94,'save']]){
    const {run,shot,save,log}=game();
    shot();run(.12);save('catch',r);run(1.4);
    assert.ok(log.includes(call),log.join());
    assert.equal(log.filter(k=>['save','hold','parry'].includes(k)).length,1);
  }
  const {m,run,log}=game();m.teams[1].keeper.gk.last={outcome:'parry',rel:.9};run(1);
  assert.deepEqual(log,[]);
});
test('После сложной ловли диктор успевает назвать вратаря, при добивании оставляет эфир игре',()=>{
  const {m,run,shot,save,log}=game();
  m.teams[1].keeper.name='Keeper';
  shot();run(.86);save('catch',.96);run(3);
  assert.deepEqual(log,['shot','name/Keeper','save']);
  shot();run(.86);save('catch',.96);run(2);
  assert.equal(log.filter(k=>k==='name/Keeper').length,1);
  const parry=game();
  parry.m.teams[1].keeper.name='Keeper';
  parry.shot();parry.run(.12);parry.save('parry',.9);parry.run(2);
  assert.ok(!parry.log.includes('name/Keeper'));
});

test('Отбитый удар, добивание, автор, счёт, один разбор на все ракурсы',()=>{
  const {m,run,log,shot,save,goal}=game();
  shot();run(.18);save('parry',.86);run(1.2);shot();run(.23);goal();run(1.9);
  m.state='celebration';run(5.2);
  m.state='replay';m.stateTimer=0;run(15);
  assert.equal(log.filter(k=>k==='rebound').length,1,log.join());
  assert.ok(log.includes('name/player0') && log.includes('s10'),log.join());
  assert.equal(log.filter(k=>k.startsWith('replay')).join(),'replayLoose');
});
test('Штанга и перекладина не превращаются в повторный гол',()=>{
  for (const kind of ['post','crossbar']) {
    const {m,run,log,shot}=game();shot();run(.08);m.ball.frameImpact={kind};run(3);
    assert.equal(log.filter(k=>k===(kind==='post'?'post':'bar')).length,1,log.join());
    assert.ok(!log.includes('goal'));
  }
});
test('Гол сразу после штанги важнее двух почти одновременных криков',()=>{
  const {m,run,log,shot,goal}=game();shot();run(.05);m.ball.frameImpact={kind:'post'};run(.05);goal();run(1);
  assert.deepEqual(log,['frameIn']);
});
test('Свисток фиксирует офсайд, ранний розыгрыш сбрасывает запоздавший вызов',()=>{
  const {m,run,log}=game();m.state='restart';m.restart={type:'offside'};run(1.5);
  assert.deepEqual(log,['offside']);
  m.state='play';m.restart=null;run(1);m.state='restart';m.restart={type:'throwin'};run(.05);
  m.state='play';m.restart=null;run(2);
  assert.ok(!log.includes('throw'));
});
test('Пауза, пропуск повтора и тихий старт не копят очередь голоса',()=>{
  const {c,m,mic,run,log,shot,goal}=game();mic.ready=false;shot();run(.1);goal();run(2);
  m.state='celebration';run(2);mic.ready=true;run(3);assert.deepEqual(log,[]);
  m.state='replay';run(.1);c.quiet();m.state='kickoff';run(2);
  assert.deepEqual(log,[]);
});
test('После финального свистка остаётся только итог, следующий матч начинается с чистого листа',()=>{
  const {m,run,log}=game();m.state='fulltime';m.stateTimer=0;run(10);
  assert.equal(log[0],'full');assert.ok(log.includes('goalless'),log.join());
  m.clock=0;m.state='intro';m.stateTimer=0;m.introPhase='ball';run(2);
  assert.equal(log.at(-1),'welcome');
});

test('Игрок без подтверждённого касания не получает чужой гол',()=>{
  const {m,run,log,goal}=game();
  m.touchLog=[{p:m.teams[0].players[0]},{p:m.teams[1].players[0]}];
  goal();run(6);
  assert.ok(!log.some(k=>k.startsWith('name/')));
  assert.ok(log.includes('s10'));
});
test('Пропущенный после касания перчатки мяч не становится успешным сейвом',()=>{
  const {m,run,log,shot,goal}=game();
  shot();run(.23);
  m.shotBy=null;m.lastTouch=m.teams[1].keeper;m.lastTouch.gk.last={outcome:'touch',rel:1};
  run(.13);goal();run(2);m.state='replay';run(5);
  assert.ok(!log.includes('save') && !log.includes('parry'),log.join());
  assert.ok(log.includes('replayGlove'));
});
test('Вратарь одной и другой команды выигрывает борьбу без путаницы сторон',()=>{
  for(const i of [0,1]){
    const {m,run,log}=game();
    m.stats.save[i]++;m.teams[i].keeper.gk.last={outcome:'catch',rel:.05};
    m.teams[1-i].keeper.gk.last={outcome:'parry',rel:1};
    m.lastTouch=m.teams[i].players[0];run(.5);
    assert.deepEqual(log,['hold']);
  }
});
test('В конце матча различаются сравнявший счёт и выводящий вперёд голы',()=>{
  for(const [score,key] of [[[0,1],'lateLevel'],[[1,1],'lateLead'],[[0,2],'reply']]){
    const {m,run,log,goal}=game();m.score=score;m.clock=89*60;goal();run(.7);
    assert.deepEqual(log,[key]);
  }
});
test('Пенальти и штрафной у ворот получают собственное продолжение',()=>{
  for(const [type,key] of [['penalty','waitPen'],['free','danger']]){
    const {m,run,log}=game();m.state='restart';m.restart={type,team:m.teams[0],x:39,z:-1};run(4);
    assert.deepEqual(log,[type,key]);
  }
});
test('Счёт и победитель зависят от порядка команд',()=>{
  for(const [score,key] of [[[0,1],'win1'],[[3,1],'win0'],[[2,2],'drawTeam']]){
    const {m,mic,run,log}=game();mic.fixture='teams';m.score=score;m.state='fulltime';run(10);
    assert.deepEqual(log,['full',scoreCall(score),key,'bye']);
  }
});
test('Один и тот же гол не переигрывается на каждой смене камеры',()=>{
  const {m,run,log,goal}=game();goal();run(7);
  m.state='replay'; m.stateTimer=0;m.replay={goalFrame:250,pos:12,rate:30,segmentNumber:1};
  run(4);m.replay.pos=244;run(3);m.replay.segmentNumber++;run(5);
  m.replay.segmentNumber++;m.replay.seg={target:'scorer'};run(5);
  assert.equal(log.filter(k=>k==='replay').length,1);
  assert.equal(log.filter(k=>k==='s10').length,1);
});

test('Все 352 игрока основы сборных получают отдельную запись своей фамилии',async()=>{
  const {readFileSync,statSync}=await import('node:fs');
  const root=new URL('../',import.meta.url);
  const load=path=>JSON.parse(readFileSync(new URL(path,root),'utf8'));
  const doc=load('data/commentary.json');
  assert.equal(doc.language,'en-GB');
  const id='retro-legends', pack=load(doc.packs[id]);
  const teams=['home','away'].map(side=>load('data/packs/'+id+'/teams/'+side+'.json'));
  assert.equal(pack.pack,id);
  assert.deepEqual(pack.teams,teams.map(t=>t.name));
  const catalog=load('data/packs/'+id+'/pack.json').cup.teams;
  const names=new Map(pack.players.map(p=>[p.name,p]));
  const starters=32*11;
  assert.equal(catalog.length,32);
  assert.equal(pack.players.length,starters);
  assert.equal(names.size,starters);
  assert.equal(new Set(pack.players.map(p=>p.file.split('?')[0])).size,starters);
  for(const t of catalog){
    const {squad}=load('data/packs/'+id+'/teams/'+t.file+'.json');
    assert.equal(squad.length,11,t.country);
    assert.ok(names.has(t.star),t.country);
    for(const p of squad){
      const r=names.get(p.name);
      assert.ok(r,t.country+' · '+p.name);
      assert.ok(r.cues.some(c=>c.cue==='name/'+p.name),p.name);
      // В первых двух банках остались номера старой заявки. Ключом служит имя.
      if(t.file==='home'||t.file==='away')continue;
      const file='en-'+t.file+'-'+String(p.number).padStart(2,'0')+'.mp3';
      assert.ok(r.file.includes('/'+file),file);
    }
  }
  for(const p of teams.flatMap(t=>t.squad)){
    const record=pack.players.find(x=>x.name===p.name);
    assert.ok(record,p.name);
    const keys=new Set(record.cues.map(c=>c.cue));
    assert.deepEqual(keys,new Set(['name/'+p.name,'shout/'+p.name]));
  }
  for(const bank of doc.banks)
    assert.ok(bank.cues.every(l=>!l.cue.includes('/')));
  for(const bank of [...doc.banks,pack.fixture,...pack.players]) {
    assert.ok(statSync(new URL(bank.file,root)).size>1000);
    let last=0;
    for (const line of bank.cues) {
      assert.ok(line.at>last && line.duration>.20 && line.text.length>0,line.text);
      assert.ok(!/[А-Яа-яЁё\[\]]/.test(line.text),line.text);
      last=line.at+line.duration;
    }
  }
  const cues=new Set(doc.banks.flatMap(b=>b.cues.map(c=>c.cue)));
  for (let h=0; h<=4; h++) for (let a=0; a<=4; a++){
    const score=scoreCall([h,a]);
    if(score) assert.ok(cues.has(score),score);
  }
});

test('Составы, крупный план разыгрывающего и свисток идут в порядке эфира',()=>{
  for (const side of [0,1]) {
    const {m,log,run,mic}=game();
    m.kickoffTeam=side;
    // В ряде клубов и сборных с центра начинает другой игрок.
    const team=m.teams[side];
    team.players[9]={name:'partner'+side};
    team.players[10]={name:'forward'+side};
    team.kickPair=[team.players[10],team.players[9]];
    mic.fixture='teams';
    m.state='intro';m.stateTimer=0;m.introPhase='lineups';run(7);
    assert.deepEqual(log,['welcome','teams']);
    m.introPhase='ball';m.introT=0;run(2.1);
    m.introPhase='portrait';m.introT=.21;run(2);
    m.introPhase='pull';run(1.8);
    m.state='play';run(1);
    assert.deepEqual(log,['welcome','teams','name/forward'+side,'start']);
  }
});

test('При пропуске заставки фамилия с крупного плана не опаздывает к розыгрышу',()=>{
  const {m,log,run,mic}=game();
  m.kickoffTeam=0;m.teams[0].players[9]={name:'forward'};
  mic.fixture='teams';m.state='intro';m.introPhase='portrait';m.stateTimer=9.2;
  m.introT=.03;run(.05);
  m.state='play';run(2);
  assert.deepEqual(log,['start']);
});

test('Короткий рикошет от защитника между штангой и добиванием сохраняет сюжет повтора',()=>{
  const {m,c,shot,run,goal,log}=game();
  shot();run(.18);m.ball.frameImpact={kind:'post'};run(.66);
  m.shotBy=null;m.lastTouch=m.teams[1].players[0];run(.05);
  shot();run(.35);
  m.shotBy=null;m.lastTouch=m.teams[1].keeper;m.lastTouch.gk.last={outcome:'touch'};
  run(.25);goal();run(5);m.state='replay';run(6);
  assert.ok(log.includes('post'));
  assert.equal(c.replay,'replayFrame');
  assert.ok(log.includes('replayFrame') && !log.includes('replayLoose'));
  assert.ok(!log.includes('frameIn'));
});

test('Защитник успел забрать мяч или отдать пас — последующий удар самостоятельный',()=>{
  for (const pass of [true,false]) {
    const {m,shot,save,run,c}=game();shot();run(.12);save('parry',.9);run(.5);
    m.lastTouch=m.teams[1].players[0];
    if(pass) m.stats.pass[1]++;
    run(pass?.05:.4);shot();run(.07);
    assert.equal(c.shot.rebound,false);
  }
});

test('Вратарь отразил первый удар, защитник задел мяч перед голом на добивании',()=>{
  const {m,c,shot,save,run,goal}=game();
  m.score=[1,2];shot();run(.2);save('parry',.9);run(.9);
  m.lastTouch=m.teams[1].players[0];run(.02);
  shot();run(.6);goal();run(1);
  assert.equal(c.replay,'replayLoose');
});
