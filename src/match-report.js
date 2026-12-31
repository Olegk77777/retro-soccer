// Аналитика в стиле телестудии. Карту рисуем один раз при открытии.
import { aggregate,tieLead } from './europe.js';
import { mountPlan } from './game-plan.js';
import { CONFIG } from './config.js';
import { paintFlag } from './telecast.js';
import { showSeries } from './shootout-view.js';
import { slideCursor } from './menu-ui.js';

const el = id => document.getElementById(id);

function drawShots(canvas,match) {
  const c = canvas.getContext('2d');
  const {length:l,width:w} = CONFIG.field;
  c.setTransform(canvas.width/l,0,0,canvas.height/w,canvas.width/2,canvas.height/2);
  c.fillStyle = '#154f50';
  c.fillRect(-l/2,-w/2,l,w);
  c.fillStyle = '#25615a';
  for(let j=0;j<12;j+=2) c.fillRect(-l/2+j*l/12,-w/2,l/12,w);
  c.lineWidth=.4;
  c.strokeStyle='#c0d6b7';
  c.strokeRect(-l/2+.25,-w/2+.25,l-.5,w-.5);
  c.beginPath();
  c.moveTo(0,-w/2);
  c.lineTo(0,w/2);
  c.stroke();
  const circle=(x,y,r)=>{ c.beginPath(); c.arc(x,y,r,0,Math.PI*2); };
  circle(0,0,9.15); c.stroke();
  for(const side of [-1,1]) {
    const x = side*l/2;
    c.strokeRect(x,-20.16,-side*16.5,40.32);
    c.strokeRect(x,-9.16,-side*5.5,18.32);
    c.beginPath();
    const angle=side===1?Math.PI:0;
    c.arc(x-side*11,0,9.15,angle-.92,angle+.92); c.stroke();
    c.fillStyle='#e4f1c9';
    circle(x-side*11,0,.44); c.fill();
    c.fillRect(x,-3.66,-side*.96,7.32);
  }
  // Порядок не зависит от тайма. Левая в титре сборная всегда бьёт вправо.
  // Гол рисуем последним, чтобы добивание не затерялось под другими точками.
  for (const s of [...match.fixture.shots].sort((a,b)=>(a.result==='goal')-(b.result==='goal'))) {
    const sign=s.team ? -1 : 1;
    const x=s.x*sign,z=s.z*sign;
    const goal=s.result==='goal';
    const color=match._teamColors[s.team];
    const mark=()=>{
      if (s.result==='blocked') {
        c.beginPath(); c.rect(x-1.45,z-1.45,2.9,2.9);
      } else circle(x,z,goal?2.18:1.55);
    };
    c.strokeStyle='#07263b'; c.lineWidth=1.15;
    mark(); c.stroke();
    c.fillStyle=color; c.fill();
    c.strokeStyle='#fffde9'; c.lineWidth=goal?.66:.31; c.stroke();
    if(s.result==='saved') { circle(x,z,.82); c.fillStyle='#102252'; c.fill(); }
    if(goal) { circle(x,z,2.97); c.lineWidth=.37; c.stroke(); }
  }
}

// Голы, карточки и замены по порядку. Одна строка событий для паузы и протокола.
function logEvents(m,node) {
  node.replaceChildren();
  const events=[...m.fixture.goals,...m.book.history,...m.teams.flatMap(t=>t.bench.history)];
  node.hidden=!events.length;
  for (const g of events.sort((a,b)=>a.period-b.period || a.clock-b.clock)) {
    const tag=document.createElement('span'),flag=document.createElement('i');
    paintFlag(flag,m.teams[g.team??g.side].data);
    tag.append(flag,g.minute+' '+(g.name||g.player?.name||''));
    if(g.on) {
      const swap=document.createElement('b');
      swap.textContent='→';
      tag.title='Замена';
      tag.append(g.off.name,swap,g.on.name);
    } else if(g.kind) {
      const card=document.createElement('i');
      card.className='foul-mark '+(g.kind==='yellow'?'yellow':'red');
      tag.title=g.kind==='yellow'?'Предупреждение':g.kind==='red'?'Удаление':'Вторая жёлтая';
      if(g.kind==='second')card.classList.add('second');
      card.setAttribute('aria-label',tag.title);
      tag.append(card);
    }
    node.append(tag);
  }
}

export function presentReport(m) {
  const half=m.state==='halftime', end=m.state==='fulltime';
  el('report-title').textContent=m.fixture.abandoned ? 'Матч прерван · меньше семи игроков' : half ? 'Перерыв' : end ? 'Матч окончен' : 'Статистика · '+m.hud.time.textContent;
  el('report-next').textContent=half ? 'ВТОРОЙ ТАЙМ' : end ? 'РЕВАНШ' : 'К ПАУЗЕ';
  el('report-menu').hidden=!end;
  el('report-penalties').hidden=!end || m.fixture.abandoned || !!m.fixture.series || m.score[0]!==m.score[1];
  if(m.cup) {
    el('report-penalties').hidden=true;
    el('report-menu').hidden=true;
    if(half && m.fixture.period>=2) {
      el('report-title').textContent=m.cup.first?'Дополнительное время':'Дополнительное время · Золотой гол';
      el('report-next').textContent=m.fixture.period===2?'ПЕРВЫЕ 15 МИН':'ЕЩЁ 15 МИН';
    }
    if(end) {
      if(m.needsSeries)el('report-title').textContent='Ничья после 120 минут';
      if(m.goldenGoal)el('report-title').textContent='Золотой гол';
      if(m.fixture.abandoned)el('report-title').textContent='Технический результат';
      el('report-next').textContent=m.needsSeries?'СЕРИЯ ПЕНАЛЬТИ':m.cup.league?'ЛИГА КОРОН':'КУБОК МИРА';
    }
  }
  showSeries(m);
  if(m.cup?.first && !m.fixture.abandoned) {
    const total=aggregate(m.cup.first,m.score), lead=tieLead(m.cup.first,m.score);
    const rule=total[0]===total[1] && lead?' · Выездные голы':'';
    const title=end && !m.needsSeries ? 'Проходит '+m.teams[m.fixture.series?.winner ?? (lead>0?0:1)].data.short :
      m.needsSeries?'Пенальти':el('report-title').textContent;
    el('report-title').textContent=title+' · Сумма '+total.join(':')+rule;
  }
  el('report-plan').hidden=!half || m.watching;
  const moments=m.replay.highlights.clips.length;
  el('report-review').hidden=!(half || end) || (!moments && m.replay.count<.5*m.replay.rate);
  el('report-review').textContent=moments?'МОМЕНТЫ':'ПОВТОР';
  m.suggest?.();
  logEvents(m,el('goal-log'));
  const absent=end && m.cup?.absent || [];
  el('report-absent').hidden=!absent.length;
  el('report-absent').textContent=(absent.length>1?'Пропустят':'Пропустит')+' следующий матч: '+absent.join(', ');
  document.querySelectorAll('.shot-labels b').forEach((b,i)=>{
    b.textContent=m.teams[i].data.short;
    b.style.setProperty('--kit',m._teamColors[i]);
  });
  drawShots(el('shot-map'),m);
}

// Четыре главных показателя для паузы. Полная таблица остаётся в протоколе.
function facts(m) {
  const since=(key,i)=>m.stats[key][i]-(m._statsMark?.[key]?.[i]||0);
  // До первого паса доли считать не из чего, в строке остаётся прочерк.
  const [a,b]=m._possFrames,share=a+b?Math.round(100*a/(a+b)):null;
  const exact=i=>since('pass',i)?Math.round(100*since('passOk',i)/since('pass',i)):null;
  return [['Удары',since('shot',0),since('shot',1)],['Владение',share,share===null?null:100-share,'%'],
    ['Точность паса',exact(0),exact(1),'%'],['Нарушения',since('foul',0),since('foul',1)]];
}

export function mountFixtureControls(m,pauseCard,stepFocus,home) {
  const plan=mountPlan(m,pauseCard,stepFocus);
  el('report-penalties').onclick=()=>m.startShootout();
  const card=m.hud.statsCard;
  const taps=()=>m.input.touch.enabled && !document.body.classList.contains('menu-pad');
  slideCursor(el('pause-list'),el('pause-resume'),taps);
  slideCursor(card.querySelector('.report-actions'),el('report-next'),taps);
  const opened=()=>card.classList.contains('show');
  el('pause-report').addEventListener('click',()=>{
    pauseCard.hidden=true;
    m.showStatsCard();
    el('report-next').focus({preventScroll:true});
  });
  el('report-next').addEventListener('click',()=>{
    if(!opened()) return;
    if(m.cup && m.state==='fulltime' && !m.needsSeries)return home();
    if(m.interval) m.nextPeriod();
    else {
      card.classList.remove('show');
      pauseCard.hidden=false;
      el('pause-report').focus({preventScroll:true});
    }
  });
  el('report-menu').addEventListener('click',home);
  window.addEventListener('keydown',e=>{
    if (!opened()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if(e.key==='Tab' || e.key.startsWith('Arrow')) stepFocus(card,e.shiftKey||e.key==='ArrowLeft'||e.key==='ArrowUp');
    else if(!e.repeat && (e.key==='Enter'||e.key===' ')) {
      (card.contains(document.activeElement) ? document.activeElement : el('report-next')).click();
    } else if(!e.repeat && (e.code==='KeyS'||(e.key==='Escape'&&!m.interval))) el('report-next').click();
  },true);
  return {
    plan,
    brief(){
      logEvents(m,el('ps-log'));
      el('ps-stats').replaceChildren(...facts(m).map(([name,a,b,unit=''])=>{
        const row=document.createElement('div'),max=unit?100:Math.max(1,a,b);
        row.className='st-row';
        row.style.setProperty('--a',a/max);
        row.style.setProperty('--b',b/max);
        const say=value=>value===null?'—':value+unit;
        for(const [cls,text] of [['st-a',say(a)],['st-label',name],['st-b',say(b)]]){
          const cell=document.createElement('span');
          cell.className=cls;
          cell.textContent=text;
          row.append(cell);
        }
        return row;
      }));
      const left=m.humanTeam?.bench?.left;
      el('pause-plan').lastChild.textContent=left?'Замен: '+left:'Замен нет';
      const n=m.replay.highlights.clips.length;
      el('pause-review').lastChild.textContent=n?'Моментов: '+n:'Последние секунды';
    },
    panel:()=>plan.opened() ? plan.card : opened() ? card : !pauseCard.hidden ? pauseCard : null,
    choose(box,key) {
      if(key.startsWith('Arrow')) stepFocus(box,key==='ArrowLeft'||key==='ArrowUp');
      else if(key==='Enter') {
        if (box.contains(document.activeElement)) document.activeElement.click();
        else if(box===card) el('report-next').click();
        else if(box===pauseCard) el('pause-resume').click();
      } else if(key==='Escape') {
        if(box===plan.card) plan.close(false);
        else if(box===card && !m.interval) el('report-next').click();
        else if(box===pauseCard) el('pause-resume').click();
      }
    },
  };
}
