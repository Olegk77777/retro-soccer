// Тренировка целиком: экран, все шестнадцать упражнений, перезапуск, итог,
// возврат на обложку. На свежей обложке после загрузки игроков:
// await (await import('./tools/drills-test.js')).checkDrills(DBG)
import {lobby} from '../src/lobby.js';
import {el,active} from '../src/menu-ui.js';
import {matchRandom,sequence} from '../src/match-random.js';
import {playDrill,holdLoop} from './drills-bot.js';
import {measure} from './menu-size-test.js';

export async function checkDrills({match:m,input,ball,goals,camera}=window.DBG) {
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
      for(let i=0;i<30;i++)step();
      ok(g.waiting && g.spent===0 && el('drill-line').className==='brief' && el('drill-line').querySelector('kbd'),d.name+': мир ждёт, кнопки показаны');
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
      ok(m.state==='intro' && m.clock===0 && !m.score.some(Boolean) && names()===roster && m.roster.every(p=>p.group.visible && !p.sentOff),d.name+': после выхода всё как было');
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

    // Зритель на время упражнения играет сам, потом снова смотрит.
    el('side-modes').querySelector('[value=watch]').click();
    el('sg-training').click();
    await soon();
    rows()[0].click();
    ok(!m.watching && m.drill,'Зритель может потренироваться');
    m.drill.finish();
    el('drill-back').click();
    await soon();
    ok(m.watching,'И снова становится зрителем');
    lobby.navigate('Escape');
    el('side-modes').querySelector('[value=home]').click();

    // Совет после матча с неточными передачами.
    el('sg-yes').click();
    ok(!m.drill && m.humanTeam===m.teams[0],'Обычный матч идёт без упражнения');
    m._markStats();
    m.stats.pass[0]+=30;m.stats.passOk[0]+=6;m.stats.won[0]+=20;
    m.endPeriod(false);
    ok(!el('report-drill').hidden && el('report-drill').value==='feet','Протокол советует пас: '+el('report-drill').textContent);
    ok(!measure().length,'Строка протокола читается: '+measure().join(', '));
    el('report-drill').click();
    ok(m.drill?.spec.id==='feet' && m.state==='play','Совет сразу открывает упражнение');
    m.drill.finish();
    el('drill-back').click();
    await soon();
    lobby.navigate('Escape');
    ok(!m.hud.statsCard.classList.contains('show') && m.clock===0,'Протокол закрыт');

    ok(cups.map(store).join()===before,'Турниры не изменились');
    ok(store('f98.conditions')+store('f98.light')+store('f98.weather')===conditions,'Условия остались прежними');
    ok(!document.body.classList.contains('drill') && el('drill-tv').hidden && el('drill-line').hidden,'Плашки убраны');
    return {checks:checks.length,restart:slow.map(t=>+t.toFixed(1))};
  } finally {
    matchRandom.next=seed;
    release();
    if(saved===null)localStorage.removeItem('f98.drills');else localStorage.setItem('f98.drills',saved);
    if(!quiet)el('sg-sound').click();
    input.clear();
  }
}
