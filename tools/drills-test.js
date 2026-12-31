// Тренировка целиком: экран, все шестнадцать упражнений, перезапуск, итог,
// возврат на обложку. На свежей обложке после загрузки игроков:
// await (await import('./tools/drills-test.js')).checkDrills(DBG)
import {lobby} from '../src/lobby.js';
import {el,active} from '../src/menu-ui.js';
import {matchRandom,sequence} from '../src/match-random.js';
import {Drill} from '../src/drills.js';
import {applyDifficulty,currentLevel} from '../src/difficulty.js';
import {playDrill,holdLoop} from './drills-bot.js';
import {measure} from './menu-size-test.js';

const sideButton=id=>el('side-modes').querySelector(`[value=${id}]`);
const sideNow=()=>el('side-modes').querySelector('[aria-pressed=true]').value;
// Повторное нажатие «Смотрю» возвращает прежнюю сторону, поэтому сверяемся.
function chooseSide(id) {
  if(sideNow()!==id)sideButton(id).click();
}

// Спорные минуты учёта: гол после сейва, свисток, карточка, долгий аут.
// Вызывает checkDrills, пока главный цикл стоит.
function checkCalls({match:m,input,ball,goals,CONFIG:C},book,ok) {
  const dt=1/60,said=[];
  const own=()=>m.humanTeam,foe=()=>m.otherTeam(own()),idx=()=>m.teams.indexOf(own());
  const step=()=>{
    input.update(dt);
    m.update(dt);
    if(!m.interval && !m.inCut && m.state!=='celebration' && m.state!=='replay'){
      const goal=ball.update(dt)==='goal';
      goals.update(dt,m.allPlayers);
      if(goal)m.onGoal();
    }
    m.drill.step(dt);
  };
  const until=(test,limit=60*20)=>{for(let i=0;i<limit && !test();i++)step();return test();};
  const start=id=>{
    said.length=0;
    input.clear();
    m.drill=new Drill(m,book.drills.find(d=>d.id===id),book.rules,{event:n=>said.push(n)});
    m.drill.waiting=false;
    for(let i=0;i<12;i++)step();
    return m.drill;
  };
  // Удар с близкого расстояния мимо всех. Соперники убраны с дороги.
  const shoot=(team,z,record=true)=>{
    const k=team.side,p=team.players.find(q=>!q.isKeeper);
    for(const q of m._all)if(q!==p)q.reset(-20*k,(q.homeIdx-5)*5,0);
    p.reset(42*k,z,k*Math.PI/2);
    m._placeBall(42.9*k,z);
    if(record){m.contact(p);p.recordShot();}
    ball.vel.set(24*k,.6,0);
  };

  let d=start('corners');
  shoot(own(),.4);
  until(()=>d.ended);
  ok(d.facts.points===1 && said.at(-1).text==='Гол' && said.at(-1).mood==='good','Гол не в угол назван голом: '+said.at(-1).text);
  d=start('corners');
  shoot(own(),3);
  until(()=>d.ended);
  ok(d.facts.points===2 && said.at(-1).name==='corner','Гол в угол стоит двух очков');
  // Удар на последнем мгновении попытки ещё летит, его не обрываем.
  d=start('corners');
  shoot(own(),.4);
  d.age=d.spec.limit;
  until(()=>d.ended);
  ok(d.ended==='goal','Удар перед концом попытки засчитан');
  d=start('corners');
  d.age=d.spec.limit;
  step();
  ok(d.ended==='late' && said.at(-1)?.text===d.spec.say.late && said.at(-1).mood==='bad','Промедление объяснено словами: '+said.at(-1)?.text);

  // Вратарь остановил мяч в out метрах от своей линии.
  const save=out=>{
    const k=own().side;
    own().keeper.reset((out-C.field.length/2)*k,0,k*Math.PI/2);
    m.stats.save[idx()]++;
    step();
  };
  d=start('keeper');
  save(3);
  ok(d.ended==='stop' && d.facts.points===0 && said.at(-1).text===d.spec.say.stop && !said.at(-1).mood,'У ворот вратарь спасает и без вызова: '+said.at(-1).text);
  d=start('keeper');
  save(13);
  ok(d.facts.points===1 && said.at(-1).name==='claim' && said.at(-1).mood==='good','Мяч, снятый вдали от ворот, приносит очко');
  // Отбил, но мяч всё же закатился.
  shoot(foe(),0,false);
  until(()=>d.facts.conceded);
  ok(d.facts.points===0 && d.facts.claim===0 && d.facts.stop===0 && d.ended==='conceded','Гол отменяет и выход, и сейв');
  d=start('last');
  save(3);
  shoot(foe(),0);
  until(()=>d.facts.conceded,120);
  until(()=>d.result);
  ok(m.score[1-idx()]===1 && d.result.facts.diff===0 && d.result.medal===0,'В эпизоде добивание меняет и табло, и итог');

  // Один гол — один удар в створ, и до розыгрыша с центра, и после него.
  d=start('comeback');
  shoot(own(),.4);
  until(()=>d.facts.goal);
  d.spent=0;
  until(()=>{
    if(m.state==='kickoff' && !input.keys.size)input.keys.add('KeyS');
    else input.keys.clear();
    return m.state==='play' && d.spent>.5;
  });
  ok(d.facts.goal===1 && d.facts.target===1,'Гол считается одним ударом в створ: '+d.facts.target);
  // По свистку играть уже нечего.
  d.spent=d.spec.time;
  m.shotBy=own()._passWait=null;
  for(let i=0;i<3;i++)step();
  ok(d.result,'Финальный свисток сразу даёт итог');

  // Аут не помогает тянуть время, карточка его не отнимает.
  d=start('ten');
  m.lastTouch=foe().players.at(-1);
  m.beginRestart('throwin',own(),0,33.6);
  const [spent,clock]=[d.spent,m.clock];
  for(let i=0;i<60*6;i++)step();
  ok(m.state==='restart' && d.spent-spent<.05 && m.clock-clock<5,'Пока аут не введён, время стоит');
  d=start('ten');
  const by=own().players.find(q=>q.homeIdx===6),v=foe().kickPair[0],k=v.team.side;
  by.reset(14.07*k,3,k*Math.PI/2);
  v.reset(15*k,3,k*Math.PI/2);
  m._placeBall(16*k,3);
  m.lastTouch=m.kickedBy=m.toucher=v;
  v.startFall(.9);
  const was=d.spent,team=own().players.length;
  m.foul(by,v,{back:true,angle:.99,straight:.91,played:false,speed:7.04,speedX:3,speedZ:0,owned:false,gap:.8,height:.15});
  let film=0;
  until(()=>{film+=!!m.inCut;return m.restart?.phase==='ready';});
  ok(film>60 && d.spent-was<.1,'Сцена с карточкой времени не съедает: '+(d.spent-was).toFixed(2)+' с');
  ok(by.sentOff && own().players.length===team-1,'Удалённый покидает поле и в эпизоде');
  d.restart();
  ok(!by.sentOff && by.group.visible && own().players.length===team && !by.cautions,'Заново — снова в прежнем составе');

  // Мяч достался без записи в счётчике: владение сменилось раньше касания.
  d=start('tackle');
  const mine=m.controlled;
  for(let i=0;i<20 && !d.ended;i++){
    m._placeBall(mine.group.position.x+.4*own().side,mine.group.position.z);
    m.possession=own();
    step();
  }
  ok(d.facts.won===1 && d.facts.points===1,'Мяч, оставшийся в ногах, — тоже отбор');
  m.returnToCover();
  input.clear();
}

export async function checkDrills({match:m,input,ball,goals}=window.DBG) {
  const dt=1/60,checks=[],T=lobby.training;
  const ok=(a,t)=>{if(!a)throw Error(t);checks.push(t);};
  const press=(code,down)=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,key:code.startsWith('Key')?code.slice(3).toLowerCase():code}));
  const step=()=>{
    input.update(dt);
    m.update(dt);
    if(!m.interval && !m.inCut && m.state!=='celebration' && m.state!=='replay'){
      if(ball.update(dt)==='goal')m.onGoal();
      goals.update(dt,m.allPlayers);
    }
    m.drill?.step(dt);
    if(m.drill)T.tick(dt);
  };
  const store=k=>localStorage.getItem(k),cups=['football98.cup.1','football98.league.1'];
  const saved=store('f98.drills'),before=cups.map(store).join();
  const names=()=>m.teams.map(t=>t.players.map(p=>p.look?.name||p.homeIdx).join()).join('|');
  const roster=names(),conditions=store('f98.conditions')+store('f98.light')+store('f98.weather');
  const quiet=!active(el('sg-sound'));
  if(!quiet)el('sg-sound').click();
  const side=sideNow();
  chooseSide('home');
  localStorage.removeItem('f98.drills');
  const seed=matchRandom.next,release=holdLoop();
  matchRandom.next=sequence(38);
  const rows=()=>[...el('drill-list').querySelectorAll('[data-id]')];
  // Экран берёт данные обещанием, список готов со следующего такта.
  const soon=()=>new Promise(r=>setTimeout(r));
  // Сразу после свистка итог нажатий не принимает.
  const rest=()=>new Promise(r=>setTimeout(r,1000*T.book.rules.guard+40));
  try {
    el('sg-training').click();
    await T.ready();
    await soon();
    const book=T.book;
    // Выбор стоит на первом упражнении без медали, а медали у каждого свои.
    ok(T.opened && rows().length===8 && rows().includes(document.activeElement),'Раздел открывается на списке упражнений');
    rows()[0].focus();
    ok(!measure().length,'Буквы и кнопки экрана читаются: '+measure().join(', '));
    // Стрелки ходят по списку, карточка следует за выбором.
    lobby.navigate('ArrowDown');
    ok(el('drill-name').textContent===book.drills[1].name && el('drill-view').querySelector('.ball'),'Карточка меняется вместе со строкой');
    lobby.navigate('ArrowRight');
    ok(document.activeElement===el('drill-start'),'Вправо — к главной кнопке');
    // Подсветка держится за выбранное упражнение, пока выбор стоит на кнопке.
    const list=el('drill-list'),lit=()=>list.querySelector('.on')?.dataset.id;
    ok(lit()===book.drills[1].id,'У главной кнопки подсвечено выбранное упражнение: '+lit());
    lobby.navigate('ArrowLeft');
    ok(document.activeElement.dataset.id===book.drills[1].id,'Влево — обратно в список');
    document.querySelector('#training [data-section=match]').click();
    const episode=document.activeElement.dataset.id;
    lobby.navigate('ArrowRight');
    ok(episode && lit()===episode,'То же в эпизодах: '+episode+', '+lit());
    document.querySelector('#training [data-section=school]').click();
    // На телефоне список длиннее экрана, жёлтая полоса едет вместе со строкой.
    list.style.maxHeight='150px';
    for(let i=0;i<6;i++)lobby.navigate('ArrowDown');
    lobby.navigate('ArrowUp');
    const under=parseFloat(list.querySelector('.cursor').style.getPropertyValue('--y'))-document.activeElement.offsetTop;
    ok(list.scrollTop>100 && Math.abs(under)<2,'Курсор остаётся на строке после прокрутки: '+under);
    list.style.maxHeight='';
    el('sg-penalties').click();
    ok(el('training').hidden && !el('pens-menu').hidden && lobby.series,'Серия пенальти открывается отсюда же');
    lobby.navigate('Escape');
    ok(!el('training').hidden && el('pens-menu').hidden && !lobby.series,'Из серии возвращаемся к тренировке');
    el('sg-penalties').click();
    el('pens-start').click();
    ok(m.shootout && !m.drill && !lobby.open,'Серия начинается из тренировки');
    for(const id of ['touch-pause','pause-exit','leave-confirm'])el(id).click();
    ok(!m.shootout && T.opened && document.activeElement===el('sg-penalties'),'После серии выбор остаётся на ней');
    // Упражнение выбрали, пока стадион грузился, и передумали.
    T.pick=book.drills[0];
    el('kick-back').click();
    el('sg-yes').click();
    ok(!m.drill && !lobby.open,'Отменённый запуск не подменяет матч');
    for(const id of ['touch-pause','pause-exit','leave-confirm'])el(id).click();
    ok(T.opened,'Выход из матча возвращает к открытому разделу');

    const slow=[];
    for(const d of book.drills){
      if(el('training').dataset.section!==d.section)el('training').querySelector(`[data-section=${d.section}]`).click();
      const line=rows().find(b=>b.dataset.id===d.id);
      line.focus();
      const edge=el('drill-card').getBoundingClientRect().right-8;
      ok([...el('drill-keys').querySelectorAll('b,kbd,.caps')].every(n=>n.getBoundingClientRect().right<=edge),d.name+': кнопки помещаются в карточку');
      line.click();
      const g=m.drill,s=d.scenes[0],k=m.humanTeam.side;
      ok(!lobby.open && g?.spec.id===d.id && document.body.dataset.drill===d.section,d.name+' начинается с одного нажатия');
      const b=ball.mesh.position;
      ok(Math.hypot(b.x-s.ball[0]*k,b.z-s.ball[1]*k)<.6,d.name+': мяч на своём месте');
      ok(m.controlled && !m.controlled.sentOff && !m.controlled.isKeeper,d.name+': есть кем играть');
      const [own,foe]=[m.humanTeam,m.otherTeam(m.humanTeam)];
      const need=s.full?[11-(s.off?.[0].length||0),11-(s.off?.[1].length||0)]:[new Set([0,...s.home.map(q=>q[0])]).size,new Set([0,...s.away.map(q=>q[0])]).size];
      ok(own.players.length===need[0] && foe.players.length===need[1],d.name+': лишних на поле нет');
      ok(m.roster.every(p=>p.group.visible===!p.sentOff),d.name+': остальные не видны');
      ok(m.score[m.teams.indexOf(own)]===(d.score?.[0]||0) && m.score[m.teams.indexOf(foe)]===(d.score?.[1]||0) && Math.abs(m.clock-d.minute*60)<1,d.name+': счёт и минута');
      ok((own===m.teams[0]?m.hud.home:m.hud.away).dataset.out===(s.off?.[0].length?String(s.off[0].length):undefined),d.name+': метка удаления на табло');
      ok(m._all.every(p=>p.fitness.condition===(d.legs?.[p.team===own?0:1]??1)),d.name+': запас сил');
      for(let i=0;i<30;i++)step();
      ok(g.waiting && g.spent===0 && el('drill-line').classList.contains('brief') && el('drill-line').querySelector('kbd'),d.name+': мир ждёт, кнопки показаны');
      press('ArrowRight',true);
      for(let i=0;i<75;i++)step();
      press('ArrowRight',false);
      ok(g.serve || g.spent>.5,d.name+': время пошло с первого движения');
      const t=performance.now();
      T.again();
      slow.push(performance.now()-t);
      ok(m.drill===g && g.waiting && g.spent===0 && g.facts.points===0 && !g.result && Math.hypot(ball.mesh.position.x-s.ball[0]*k,ball.mesh.position.z-s.ball[1]*k)<.6,d.name+': начинается заново без загрузки');
      // До конца времени доживаем без игрока.
      press('ArrowUp',true);
      step();
      press('ArrowUp',false);
      if(g.serve){g.serve=null;m._finishRestart();}
      g.spent=d.time-.05;
      for(let i=0;i<60*14 && !g.result;i++)step();
      ok(g.result && !el('drill-over').hidden && document.activeElement===el('drill-retry'),d.name+': есть итог');
      if(d===book.drills[0] || d===book.drills[8])ok(!measure().length,'Буквы и кнопки итога читаются: '+measure().join(', '));
      el('drill-back').click();
      await soon();
      ok(lobby.open && T.opened && !m.drill && document.activeElement?.dataset.id===d.id,d.name+': возврат к списку');
      ok(m.state==='intro' && m.clock===0 && !m.score.some(Boolean) && names()===roster && m.roster.every(p=>p.group.visible && !p.sentOff && p.fitness.condition===1) && !m.hud.home.dataset.out,d.name+': после выхода всё как было');
    }
    slow.sort((a,b)=>a-b);
    ok(slow[slow.length>>1]<120,'Перезапуск без ожидания, '+slow[slow.length>>1].toFixed(0)+' мс');

    // Засчитывается настоящая игра. Ученик жмёт те же клавиши.
    el('training').querySelector('[data-section=school]').click();
    for(const [id,key] of [['feet','pass'],['corners','shot'],['tackle','won']]){
      const r=await playDrill(window.DBG,id,{seed:38,level:1});
      ok(r.facts[key]>0 && r.points>0,'«'+id+'» считает очки: '+r.points);
      m.returnToCover();
    }
    checkCalls(window.DBG,book,ok);

    // Рекорд пишет сам экран.
    rows()[0].click();
    m.drill.facts.points=m.drill.facts.pass=m.drill.spec.medals[1];
    m.drill.waiting=false;
    m.drill.finish();
    const [medal,points]=JSON.parse(store('f98.drills')).feet;
    ok(medal===2 && points===m.drill.spec.medals[1] && el('drill-verdict').textContent==='Серебро','Медаль сохранена');
    el('drill-next').click();
    ok(m.drill.spec===book.drills[1] && el('drill-over').hidden && m.drill.waiting,'Дальше ведёт к следующему');
    m.drill.finish();
    lobby.fixture.choose(el('drill-over'),'Enter');
    ok(!el('drill-over').hidden,'Нажатие в момент свистка итог не закрывает');
    await rest();
    lobby.fixture.choose(el('drill-over'),'Escape');
    await soon();
    const total=Object.values(JSON.parse(store('f98.drills'))).reduce((n,v)=>n+v[0],0);
    ok(rows()[0].querySelector('.m2') && parseInt(el('drill-total').textContent.trim())===total,'Медаль видна в списке, всего '+total);
    // «Дальше» ведёт из «Школы» в «Эпизоды», список обязан перейти следом.
    rows()[7].click();
    m.drill.finish();
    el('drill-next').click();
    const beyond=m.drill.spec;
    m.drill.finish();
    el('drill-back').click();
    await soon();
    ok(beyond.section==='match' && el('training').dataset.section==='match' && document.activeElement.dataset.id===beyond.id && el('drill-name').textContent===beyond.name,'После «Дальше» список открыт на том же эпизоде');
    // Хранилище закрыто или его дополнила вторая вкладка: медаль не пропадает.
    const {get}=lobby.prefs;
    lobby.prefs.get=()=>null;
    const line=rows()[2],id=line.dataset.id;
    line.click();
    m.drill.facts.goal=m.drill.facts.target=1;
    m.drill.finish();
    el('drill-back').click();
    await soon();
    lobby.prefs.get=get;
    ok(document.activeElement.dataset.id===id && document.activeElement.querySelector('.m2,.m3'),'Без хранилища медаль остаётся до закрытия вкладки');
    el('training').querySelector('[data-section=school]').click();
    const mine=JSON.parse(store('f98.drills'));
    localStorage.setItem('f98.drills',JSON.stringify({...mine,volley:[3,20],through:[7,-4],dribble:'?'}));
    rows()[0].click();
    m.drill.facts.points=m.drill.spec.medals[2];
    m.drill.finish();
    el('drill-back').click();
    await soon();
    ok(rows()[3].querySelector('.m3') && rows()[0].querySelector('.m3') && JSON.parse(store('f98.drills')).volley[0]===3,'Медали второй вкладки остаются рядом со своими');
    ok(rows()[1].querySelector('.m3') && rows().every(b=>!b.getAttribute('aria-label').includes('undefined')),'Чужая запись не портит список');
    lobby.navigate('Escape');
    ok(!T.opened && document.activeElement===el('sg-training'),'Назад ведёт на обложку');

    // За гостей всё то же самое, только в другую сторону.
    chooseSide('away');
    el('sg-training').click();
    await soon();
    rows()[0].click();
    const from=book.drills[0].scenes[0].ball,at=ball.mesh.position;
    ok(m.humanTeam===m.teams[1] && Math.hypot(at.x-from[0]*m.humanTeam.side,at.z-from[1]*m.humanTeam.side)<.6 && m.controlled.team===m.teams[1],'Гости тренируются на своей половине');
    m.drill.finish();
    el('drill-back').click();
    await soon();
    lobby.navigate('Escape');

    // Зритель на время упражнения играет сам, потом снова смотрит.
    chooseSide('watch');
    el('sg-training').click();
    await soon();
    rows()[0].click();
    ok(!m.watching && m.drill,'Зритель может потренироваться');
    m.drill.finish();
    el('drill-back').click();
    await soon();
    ok(m.watching,'И снова становится зрителем');
    lobby.navigate('Escape');
    chooseSide('home');

    // Совет после матча с неточными передачами. Из турнира он тоже ведёт на
    // поле, таблица к этому времени уже записала счёт.
    for(const cup of [false,true]) {
      let writes=0;
      el('sg-yes').click();
      ok(!m.drill && m.humanTeam===m.teams[0],'Обычный матч идёт без упражнения');
      if(cup)m.cup={finish:()=>writes++,home:()=>lobby.cup.show('cup')};
      m._markStats();
      m.stats.pass[0]+=30;m.stats.passOk[0]+=6;m.stats.won[0]+=20;
      m.endPeriod(false);
      ok(!el('report-drill').hidden && el('report-drill').value==='feet','Протокол советует пас: '+el('report-drill').textContent);
      ok(!measure().length,'Строка протокола читается: '+measure().join(', '));
      el('report-drill').click();
      ok(m.drill?.spec.id==='feet' && m.state==='play' && !m.cup && writes===+cup && !lobby.open && el('competitions').hidden,'Совет сразу открывает упражнение');
      m.drill.finish();
      el('drill-back').click();
      await soon();
      ok(T.opened && el('competitions').hidden,'После совета — список упражнений');
      lobby.navigate('Escape');
      ok(!m.hud.statsCard.classList.contains('show') && m.clock===0,'Протокол закрыт');
    }

    ok(cups.map(store).join()===before,'Турниры не изменились');
    ok(store('f98.conditions')+store('f98.light')+store('f98.weather')===conditions,'Условия остались прежними');
    ok(!document.body.classList.contains('drill') && el('drill-tv').hidden && el('drill-line').hidden,'Плашки убраны');
    return {checks:checks.length,restart:slow.map(t=>+t.toFixed(1))};
  } finally {
    matchRandom.next=seed;
    release();
    if(saved===null)localStorage.removeItem('f98.drills');else localStorage.setItem('f98.drills',saved);
    if(!quiet)el('sg-sound').click();
    if(lobby.open)chooseSide(side);
    input.clear();
  }
}

// Те же экраны руками: геймпад, клавиатура, палец. Игровой цикл идёт сам.
// На обложке: await (await import('./tools/drills-test.js')).checkDrillInput(DBG)
export async function checkDrillInput({match:m,input}=window.DBG,frame=()=>new Promise(requestAnimationFrame)) {
  const checks=[],ok=(a,k)=>{if(!a)throw Error(k+' · '+(document.activeElement?.id||document.activeElement?.dataset.id));checks.push(k);};
  let level;
  const original=Object.getOwnPropertyDescriptor(navigator,'getGamepads'),saved=localStorage.getItem('f98.drills');
  const pad={axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0})),connected:true};
  const press=async(i,hold=1)=>{
    pad.buttons[i].pressed=true;
    for(let n=0;n<hold;n++)await frame();
    pad.buttons[i].pressed=false;
    await frame();
  };
  const until=async(test,name)=>{
    for(let i=0;!test() && i<400;i++)await frame();
    ok(test(),name);
  };
  const rest=()=>new Promise(r=>setTimeout(r,1000*lobby.training.book.rules.guard+40));
  const row=()=>document.activeElement?.dataset.id;
  const key=(code,down)=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,key:code,bubbles:true}));
  const finger=(node,type)=>node.dispatchEvent(new PointerEvent(type,{pointerId:7,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:true}));
  const tap=node=>{finger(node,'pointerdown');finger(node,'pointerup');node.click();};
  const quiet=!active(el('sg-sound'));
  if(!quiet)el('sg-sound').click();
  try {
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[null,pad]});
    await frame();
    // На низком экране меню встаёт в два столбца, «Тренировка» — слева от «Составов».
    for(let i=0;document.activeElement!==el('sg-training') && i<20;i++)await press(document.activeElement===el('sg-roster')?14:13);
    ok(document.activeElement===el('sg-training'),'Геймпад доходит до тренировки');
    await press(0);
    await until(()=>row(),'A открывает список');
    const first=row();
    await press(13);
    const id=row();
    ok(id && id!==first,'Крестовина выбирает упражнение');
    ok(/[ABXY△○□✕]/.test(el('drill-keys').textContent) && !/\bS\b/.test(el('drill-keys').textContent),'Подписи с геймпада: '+el('drill-keys').textContent);
    await press(0);
    await until(()=>m.drill,'A начинает');
    ok(m.drill.spec.id===id && m.drill.waiting,'Начато выбранное');
    pad.axes[0]=1;
    await until(()=>m.drill.spent>.2 || m.drill.serve,'Стик запускает время');
    pad.axes[0]=0;
    await press(8);
    ok(m.drill.waiting && m.drill.spent===0,'Select начинает заново');
    pad.axes[0]=1;
    await until(()=>m.drill.spent>.1,'И можно играть снова');
    pad.axes[0]=0;
    await press(9);
    ok(!el('pause-card').hidden && !el('drill-brief').hidden && el('pause-again').getClientRects().length,'На паузе есть повтор');
    await press(13);
    ok(document.activeElement===el('pause-again'),'Вниз — «Начать заново»');
    await press(0);
    ok(el('pause-card').hidden && m.drill.waiting,'Повтор с паузы');
    key('KeyT',true);key('KeyT',false);
    ok(m.drill.waiting,'T до начала ничего не портит');
    m.drill.waiting=false;
    m.drill.finish();
    await frame();
    ok(!el('drill-over').hidden && document.activeElement===el('drill-retry'),'Итог ждёт на «Ещё раз»');
    await press(1);
    key('ArrowRight',true);
    window.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowRight',key:'ArrowRight',repeat:true,bubbles:true}));
    key('ArrowRight',false);
    ok(!lobby.open && document.activeElement===el('drill-retry'),'Удар и стрелка, нажатые под свисток, выбор не трогают');
    await rest();
    window.dispatchEvent(new KeyboardEvent('keydown',{code:'ArrowRight',key:'ArrowRight',repeat:true,bubbles:true}));
    ok(document.activeElement===el('drill-retry'),'Зажатая с игры стрелка — тоже');
    await press(13);
    ok(document.activeElement===el('drill-next'),'Вниз — «Дальше»');
    await press(0);
    ok(m.drill.spec.id!==id && m.drill.waiting && el('drill-over').hidden,'Следующее упражнение');
    m.drill.waiting=false;
    m.drill.finish();
    await rest();
    await press(1);
    await until(()=>lobby.open && row(),'B возвращает к списку');
    await press(1);
    await until(()=>document.activeElement===el('sg-training'),'Ещё раз B — на обложку');
    if(original)Object.defineProperty(navigator,'getGamepads',original);
    else delete navigator.getGamepads;

    // Палец: первое касание показывает, второе запускает.
    el('sg-training').click();
    await until(()=>row(),'Список открыт');
    const other=[...el('drill-list').querySelectorAll('[data-id]')].find(b=>b.dataset.id!==row());
    tap(other);
    ok(lobby.open && row()===other.dataset.id,'Первое касание выбирает');
    level=currentLevel().id;
    applyDifficulty('pro');
    tap(other);
    ok(!lobby.open && m.drill.spec.id===other.dataset.id,'Второе запускает');
    ok(currentLevel().id===m.drill.rules.level,'На тренировке соперник одного уровня');
    key('ArrowRight',true);
    await until(()=>m.drill.spent>.1 || m.drill.serve,'Игра пошла');
    key('ArrowRight',false);
    if(document.body.classList.contains('touch')){
      ok(el('drill-again').getClientRects().length && document.elementFromPoint(...(r=>[r.left+r.width/2,r.top+r.height/2])(el('drill-again').getBoundingClientRect()))?.closest('#drill-again'),'Кнопка повтора под пальцем');
      tap(el('drill-again'));
    } else {key('KeyT',true);key('KeyT',false);}
    ok(m.drill.waiting && m.drill.spent===0,'Начато заново');
    // «Дальше» ставит новое упражнение поверх старого, сложность помнит настройка.
    m.drill=new Drill(m,m.drill.spec,m.drill.rules,m.drill.hooks);
    m.drill.restart();
    el('touch-pause').click();
    el('pause-exit').click();
    await until(()=>lobby.open && !m.drill && row()===other.dataset.id,'Выход с паузы — к списку');
    ok(currentLevel().id==='pro','Сложность матча вернулась');
    lobby.navigate('Escape');
    return checks;
  } finally {
    if(level)applyDifficulty(level);
    if(original)Object.defineProperty(navigator,'getGamepads',original);
    else delete navigator.getGamepads;
    if(saved===null)localStorage.removeItem('f98.drills');else localStorage.setItem('f98.drills',saved);
    if(!quiet)el('sg-sound').click();
    input.clear();
  }
}
