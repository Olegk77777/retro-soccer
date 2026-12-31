import test from 'node:test';
import assert from 'node:assert/strict';

// Плашка состоит из четырёх частей. Документ нужен модулю только для неё.
class Node {
  constructor(){this.children=[];this.hidden=true;this.textContent='';this.className='';this.listeners={};this.value='1';
    this.classList={add:n=>this.marks.add(n),remove:n=>this.marks.delete(n)};this.marks=new Set();}
  addEventListener(type,fn){this.listeners[type]=fn;}
  replaceChildren(...n){this.children=n;}
  append(...n){this.children.push(...n);}
}
const nodes={coach:new Node(),'set-coach':new Node(),hint:new Node(),key:new Node()};
nodes.coach.children=[new Node(),new Node(),new Node(),new Node()];
globalThis.document={getElementById:id=>nodes[id],createElement:()=>new Node(),createDocumentFragment:()=>new Node(),querySelector:()=>nodes.key};

const {Coach,steps}=await import('../src/coach.js');
const {moves}=await import('../src/guide.js');
const {CONFIG}=await import('../src/config.js');
const C=CONFIG.coach,dt=1/60;

function game() {
  const store={};
  const menu={flags:{coach:true},prefs:{get:k=>store[k]??null,remember:(k,v)=>{if(v===null)delete store[k];else store[k]=v;}}};
  const at=(x,z)=>({group:{position:{x,z}},team:null,isKeeper:false});
  const home={side:1,fieldPlayers:[at(0,0),at(-6,3)]},away={side:-1,fieldPlayers:[at(20,0),at(25,8)]};
  for(const t of [home,away])for(const p of t.fieldPlayers)p.team=t;
  const input={pass:{held:false},shot:{held:false},touch:{enabled:false,action:null,hand:null},crossPreview:null,sprint:false,
    padConnected:false,keys:new Set(),_padMove:{x:0,z:0},
    get device(){return this.touch.enabled?'touch':'keys';}};
  const m={state:'play',teams:[home,away],humanTeam:home,possession:home,controlled:home.fieldPlayers[0],toucher:home.fieldPlayers[0],
    ball:{mesh:{position:{x:0,z:0}}},input,switchCd:0,watching:false};
  nodes.coach.hidden=true;
  const coach=new Coach(menu);
  const run=seconds=>{for(let t=0;t<seconds;t+=dt)coach.step(m,dt);};
  return {m,home,away,input,coach,menu,store,run,shown:()=>nodes.coach.hidden?null:coach.active.id};
}

test('У каждой подсказки есть подпись клавиши для всех трёх устройств',()=>{
  for(const s of steps){
    const row=moves[s.phase][s.row];
    assert.ok(row.slice(1).every(Boolean),s.id);
    assert.ok(s.text && s.more.length<32,s.id);
  }
  assert.deepEqual(new Set(steps.map(s=>s.id)).size,steps.length);
});
test('Подсказка ждёт подходящего момента и гаснет после действия',()=>{
  const g=game();
  g.run(C.after*.8);
  assert.equal(g.shown(),null,'Сразу после смены владения тихо');
  g.run(C.after);
  assert.equal(g.shown(),'pass');
  g.input.pass.held=true;g.run(.1);g.input.pass.held=false;g.run(.05);
  assert.equal(nodes.coach.className,'done');
  g.run(C.praise+.1);
  assert.equal(g.shown(),null);
  assert.equal(g.store.coachSeen,'pass');
  g.run(C.gap*.9);
  assert.equal(g.shown(),null,'Между подсказками есть перерыв');
  g.run(C.gap);
  assert.equal(g.shown(),'sprint','Освоенное не повторяется');
});
test('Действие, сделанное раньше подсказки, больше не подсказываем',()=>{
  const g=game();
  g.m.toucher=null;
  g.run(C.after+.5);
  g.input.pass.held=true;g.run(.1);g.input.pass.held=false;
  g.input.sprint=true;g.run(.8);g.input.sprint=false;
  g.m.toucher=g.m.controlled;
  g.run(C.after+C.gap);
  assert.equal(g.shown(),null);
  assert.equal(g.store.coachSeen,'pass,sprint');
});
test('В обороне подсказан отбор, а потеря мяча убирает чужую подсказку',()=>{
  const g=game();
  g.run(C.after+C.sure+.2);
  assert.equal(g.shown(),'pass');
  g.m.possession=g.away;g.m.toucher=g.away.fieldPlayers[0];g.m.toucher.group.position.x=3;g.m.ball.mesh.position.x=3;
  g.run(C.least+.1);
  assert.equal(g.shown(),null);
  assert.ok(!g.store.coachSeen,'Мелькнувшая подсказка не считается прочитанной');
  g.run(C.gap*2+C.sure+.2);
  assert.equal(g.shown(),'tackle');
  g.input.shot.held=true;g.run(.1);
  assert.equal(nodes.coach.className,'done');
});
test('Отбор подсказан и тогда, когда соперник на бегу отпустил мяч от ноги',()=>{
  const g=game(),rival=g.away.fieldPlayers[0];
  g.m.possession=g.away;g.m.ball.mesh.position.x=3;
  for(let t=0;t<C.after+C.sure+.3;t+=.2){g.m.toucher=g.m.toucher?null:rival;g.run(.2);}
  assert.equal(g.shown(),'tackle');
  const k=game();
  k.m.possession=k.away;k.m.ball.mesh.position.x=3;
  k.m.toucher={...k.away.fieldPlayers[0],isKeeper:true};
  k.run(C.after+C.sure+1);
  assert.equal(k.shown(),null,'У вратаря с мячом отбирать нечего');
});
test('На сенсоре подсказка уходит вместе с кнопкой, которую называла',()=>{
  const g=game();
  g.input.touch.enabled=true;
  g.run(C.after+C.sure+.2);
  assert.equal(g.shown(),'pass');
  assert.ok(nodes.key.marks.has('coach-key'),'Кнопка подсвечена');
  g.m.possession=g.away;g.run(dt);
  assert.equal(g.shown(),null);
  assert.ok(!nodes.key.marks.has('coach-key'));
});
test('На сенсоре имя кнопки не повторяем, жест поясняем',()=>{
  const g=game();
  g.input.touch.enabled=true;
  const name=id=>{g.coach.close();g.coach.open(steps.find(s=>s.id===id),g.input);return nodes.coach.children[1].textContent;};
  assert.deepEqual(['pass','switch','tackle','cross'].map(name),['','','','Навес']);
});
test('В титрах, на стандарте, в серии и у зрителя подсказки молчат',()=>{
  for(const change of [m=>m.state='restart',m=>m.shootout={},m=>m.watching=true,m=>m.inCut={},()=>nodes.hint.textContent='ШТРАФНОЙ']){
    const g=game();
    change(g.m);
    g.run(C.after+C.hold);
    assert.equal(g.shown(),null);
    nodes.hint.textContent='';
  }
});
test('Выключенные подсказки молчат, включение начинает сначала',()=>{
  const g=game();
  g.run(C.after+C.sure+C.hold+.5);
  assert.equal(g.store.coachSeen,'pass','Прочитанная до конца больше не вернётся');
  g.menu.flags.coach=false;nodes['set-coach'].listeners.change();
  g.run(C.gap*3);
  assert.equal(g.shown(),null);
  g.menu.flags.coach=true;nodes['set-coach'].listeners.change();
  assert.equal(g.store.coachSeen,undefined);
  g.run(C.gap*2);
  assert.equal(g.shown(),'pass');
});
test('Подпись берётся у устройства в руках, а не у подключённого',()=>{
  const label=()=>nodes.coach.children[0].children[0];
  const shown=set=>{
    const g=game();
    set(g.input);
    g.run(C.after+C.sure+.2);
    assert.equal(g.shown(),'pass');
    return g.coach.device;
  };
  assert.equal(shown(i=>{i.padConnected=true;i.keys.add('ArrowRight');}),'keys');
  assert.equal(shown(i=>{i.padConnected=true;i._padMove.x=.8;}),'pad');
  assert.equal(shown(i=>{i.touch.enabled=true;i.touch.hand={};}),'touch');
  assert.ok(label(),'подпись на месте');
});
test('Когда всё освоено, модуль ничего не считает',()=>{
  const g=game();
  for(const s of steps)g.coach.learn(s.id);
  g.coach.situation=()=>assert.fail('расчёт больше не нужен');
  g.coach.watch=()=>assert.fail('слежение больше не нужно');
  g.run(C.after+C.sure+C.gap*3);
  assert.equal(g.shown(),null);
});
