// Тренировка целиком: экран, все шестнадцать упражнений, перезапуск, итог,
// возврат на обложку. На свежей обложке после загрузки игроков:
// await (await import('./tools/drills-test.js')).checkDrills(DBG)
import {lobby} from '../src/lobby.js';
import {el,active} from '../src/menu-ui.js';
import {matchRandom,sequence} from '../src/match-random.js';
import {playDrill,holdLoop} from './drills-bot.js';
import {measure} from './menu-size-test.js';

const sideButton=id=>el('side-modes').querySelector(`[value=${id}]`);
const sideNow=()=>el('side-modes').querySelector('[aria-pressed=true]').value;
// Повторное нажатие «Смотрю» возвращает прежнюю сторону, поэтому сверяемся.
function chooseSide(id) {
  if(sideNow()!==id)sideButton(id).click();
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
  try {
    el('sg-training').click();
    await T.ready();
    await soon();
    const book=T.book;
    ok(T.opened && rows().length===8 && document.activeElement===rows()[0],'Раздел открывается на первом упражнении');
    ok(!measure().length,'Буквы и кнопки экрана читаются: '+measure().join(', '));
    // Стрелки ходят по списку, карточка следует за выбором.
    lobby.navigate('ArrowDown');
    ok(el('drill-name').textContent===book.drills[1].name && el('drill-view').querySelector('.ball'),'Карточка меняется вместе со строкой');
    lobby.navigate('ArrowRight');
    ok(document.activeElement===el('drill-start'),'Вправо — к главной кнопке');
    lobby.navigate('ArrowLeft');
    ok(document.activeElement.dataset.id===book.drills[1].id,'Влево — обратно в список');
    el('sg-penalties').click();
    ok(el('training').hidden && !el('pens-menu').hidden && lobby.series,'Серия пенальти открывается отсюда же');
    lobby.navigate('Escape');
    ok(!el('training').hidden && el('pens-menu').hidden && !lobby.series,'Из серии возвращаемся к тренировке');
    el('sg-penalties').click();
    el('pens-start').click();
    ok(m.shootout && !m.drill && !lobby.open,'Серия начинается из тренировки');
    for(const id of ['touch-pause','pause-exit','leave-confirm'])el(id).click();
    ok(!m.shootout && T.opened && document.activeElement===el('sg-penalties'),'После серии выбор остаётся на ней');

    const slow=[];
    for(const d of book.drills){
      if(el('training').dataset.section!==d.section)el('training').querySelector(`[data-section=${d.section}]`).click();
      const line=rows().find(b=>b.dataset.id===d.id);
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
      ok(m.state==='intro' && m.clock===0 && !m.score.some(Boolean) && names()===roster && m.roster.every(p=>p.group.visible && !p.sentOff && p.fitness.condition===1),d.name+': после выхода всё как было');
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
    lobby.fixture.choose(el('drill-over'),'Escape');
    await soon();
    const total=Object.values(JSON.parse(store('f98.drills'))).reduce((n,v)=>n+v[0],0);
    ok(rows()[0].querySelector('.m2') && parseInt(el('drill-total').textContent.trim())===total,'Медаль видна в списке, всего '+total);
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
  const row=()=>document.activeElement?.dataset.id;
  const key=(code,down)=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,key:code,bubbles:true}));
  const finger=(node,type)=>node.dispatchEvent(new PointerEvent(type,{pointerId:7,pointerType:'touch',bubbles:true,cancelable:true,isPrimary:true}));
  const tap=node=>{finger(node,'pointerdown');finger(node,'pointerup');node.click();};
  const quiet=!active(el('sg-sound'));
  if(!quiet)el('sg-sound').click();
  try {
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[null,pad]});
    await frame();
    for(let i=0;document.activeElement!==el('sg-training') && i<20;i++)await press(13);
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
    for(let i=0;document.activeElement!==el('pause-again') && i<8;i++)await press(13);
    await press(0);
    ok(el('pause-card').hidden && m.drill.waiting,'Повтор с паузы');
    key('KeyT',true);key('KeyT',false);
    ok(m.drill.waiting,'T до начала ничего не портит');
    m.drill.waiting=false;
    m.drill.finish();
    await frame();
    ok(!el('drill-over').hidden && document.activeElement===el('drill-retry'),'Итог ждёт на «Ещё раз»');
    await press(13);
    ok(document.activeElement===el('drill-next'),'Вниз — «Дальше»');
    await press(0);
    ok(m.drill.spec.id!==id && m.drill.waiting && el('drill-over').hidden,'Следующее упражнение');
    m.drill.waiting=false;
    m.drill.finish();
    await frame();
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
    tap(other);
    ok(!lobby.open && m.drill.spec.id===other.dataset.id,'Второе запускает');
    key('ArrowRight',true);
    await until(()=>m.drill.spent>.1 || m.drill.serve,'Игра пошла');
    key('ArrowRight',false);
    if(document.body.classList.contains('touch')){
      ok(el('drill-again').getClientRects().length && document.elementFromPoint(...(r=>[r.left+r.width/2,r.top+r.height/2])(el('drill-again').getBoundingClientRect()))?.closest('#drill-again'),'Кнопка повтора под пальцем');
      tap(el('drill-again'));
    } else {key('KeyT',true);key('KeyT',false);}
    ok(m.drill.waiting && m.drill.spent===0,'Начато заново');
    el('touch-pause').click();
    el('pause-exit').click();
    await until(()=>lobby.open && !m.drill && row()===other.dataset.id,'Выход с паузы — к списку');
    lobby.navigate('Escape');
    return checks;
  } finally {
    if(original)Object.defineProperty(navigator,'getGamepads',original);
    else delete navigator.getGamepads;
    if(saved===null)localStorage.removeItem('f98.drills');else localStorage.setItem('f98.drills',saved);
    if(!quiet)el('sg-sound').click();
    input.clear();
  }
}
