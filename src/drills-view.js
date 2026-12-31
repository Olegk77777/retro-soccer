// Экран «Тренировка» и всё, что она показывает поверх поля: задание, счёт
// попытки и итог. Условия берёт из data/drills.json, подписи клавиш — из
// справки. Матч подключается позже, выбрать упражнение можно и до загрузки
// стадиона, поэтому модулей игры здесь нет.
import {el,pressed,icon,slideCursor,spatialFocus,stepFocus} from './menu-ui.js';
import {moves,keycaps} from './guide.js';
import {loadDrills,tiers,count,parseRecords,improve,advise} from './drill-rules.js';

const names=['Без медали','Бронза','Серебро','Золото'];
const devices={touch:1,keys:2,pad:3};
function make(tag,cls,...content) {
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  node.append(...content);
  return node;
}
function medal(n,on=true) {
  const mark=icon('medal');
  mark.setAttribute('class','medal'+(on && n?' m'+n:''));
  return mark;
}
const clock=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');

// Что нажимать. Строки справки, у которых есть подпись для этого устройства.
function keyRows(spec,device) {
  return spec.keys.map(([topic,row,name])=>{
    const caption=moves[topic].find(m=>m[0]===row)?.[devices[device]];
    if(!caption)return '';
    const caps=make('span','caps',keycaps(caption,device));
    return make('div','',make('b','',caption===name?'':name),caps);
  }).filter(Boolean);
}
function tierRows(spec,reached) {
  return tiers(spec).map((text,i)=>{
    const row=make('li',i<reached?'got':'',medal(i+1),make('span','',text),...(i<reached?[icon('check')]:[]));
    row.setAttribute('aria-label',names[i+1]+'. '+text);
    return row;
  });
}

// Схема строится по той же расстановке, что и сцена. Атака идёт вправо,
// в кадр попадает только нужная часть поля.
const NS='http://www.w3.org/2000/svg';
export function board({scenes:[scene],board:look={}}) {
  const home=look.home||scene.home.map(q=>[q[1],q[2]]),away=look.away||scene.away.map(q=>[q[1],q[2]]);
  const lines=look.lines||[],all=[...home,...away,scene.ball,...lines.flatMap(l=>[[l[1],l[2]],[l[3],l[4]]])];
  const xs=all.map(p=>p[0]),zs=all.map(p=>p[1]),mid=a=>(Math.min(...a)+Math.max(...a))/2,span=a=>Math.max(...a)-Math.min(...a);
  const w=Math.max(span(xs)+9,(span(zs)+8)*1.6,36),h=w/1.6;
  const x=Math.max(-56,Math.min(56-w,mid(xs)-w/2)),y=Math.max(-36.5,Math.min(36.5-h,mid(zs)-h/2));
  const svg=document.createElementNS(NS,'svg');
  svg.setAttribute('viewBox',[x,y,w,h].map(v=>v.toFixed(2)).join(' '));
  svg.setAttribute('class','drill-board');
  svg.setAttribute('aria-hidden','true');
  const put=(tag,cls,data)=>{
    const node=document.createElementNS(NS,tag);
    node.setAttribute('class',cls);
    for(const [k,v] of Object.entries(data))node.setAttribute(k,v);
    svg.append(node);
  };
  for(let i=0;i<20;i+=2)put('rect','mown',{x:-55+i*5.5,y:-40,width:5.5,height:80});
  put('path','chalk',{d:'M-52.5-34H52.5V34H-52.5ZM0-34V34M9.15 0A9.15 9.15 0 1 0-9.15 0A9.15 9.15 0 1 0 9.15 0'+
    [1,-1].map(s=>`M${s*52.5}-20.16H${s*36}V20.16H${s*52.5}M${s*52.5}-9.16H${s*47}V9.16H${s*52.5}M${s*36}-7.3A9.15 9.15 0 0 ${s>0?0:1} ${s*36} 7.3`).join('')});
  for(const s of [1,-1])put('rect','net',{x:s>0?52.5:-54.7,y:-3.66,width:2.2,height:7.32});
  const size=w/36;
  for(const [kind,x1,z1,x2,z2] of lines) {
    const d=Math.hypot(x2-x1,z2-z1),u=(x2-x1)/d,v=(z2-z1)/d,q=1.5*size;
    put('path','move '+kind,{d:`M${x1} ${z1}L${x2-u*q*.8} ${z2-v*q*.8}`,'stroke-width':.42*size});
    put('path','tip '+kind,{d:`M${x2} ${z2}l${-u*q-v*q*.55} ${-v*q+u*q*.55}l${v*q*1.1} ${-u*q*1.1}Z`});
  }
  for(const [cls,list] of [['foe',away],['own',home]])
    for(const [px,pz] of list)put('circle',cls,{cx:px,cy:pz,r:1.15*size,'stroke-width':.3*size});
  put('circle','ball',{cx:scene.ball[0],cy:scene.ball[1],r:.62*size,'stroke-width':.24*size});
  return svg;
}

export function mountTraining(lobby,{play,note}) {
  const page=el('training'),list=el('drill-list'),card=el('drill-card'),start=el('drill-start');
  const over=el('drill-over'),plate=el('drill-tv'),line=el('drill-line');
  const series=el('sg-penalties');
  let book,loading,section='school',chosen,records={},memory=null,touched=null,move,shown={},tucked=false,game,since=0,stray=false;
  const device=()=>document.body.classList.contains('menu-pad') ? 'pad' : lobby.input?.device || lobby.device;
  const find=id=>book.drills.find(d=>d.id===id);
  const inSection=()=>book.drills.filter(d=>d.section===section);

  // Медали перечитываем каждый раз, их могла добавить другая вкладка. Если
  // хранилище закрыто, помним сами.
  function recall() {
    records=parseRecords(lobby.prefs?.get('drills')??memory);
  }
  function ready() {
    recall();
    return loading??=loadDrills().then(data=>{
      book=data;
      build();
    }).catch(error=>{
      console.error(error);
      loading=null;
      el('drill-wait').textContent='Нет данных. Проверь соединение и открой раздел ещё раз.';
    });
  }
  function build() {
    el('drill-wait').hidden=true;
    card.hidden=false;
    for(const b of page.querySelectorAll('[data-section]'))b.onclick=()=>{pick(b.dataset.section);focusRow();};
    pick(section);
    move=slideCursor(list,list.querySelector('[data-id]'),()=>false);
    // Фокус уходит на «Начать», а упражнение остаётся выбранным.
    list.addEventListener('focusout',()=>move(row()));
  }

  // --- Список и карточка ---
  function pick(id) {
    section=id;
    page.dataset.section=id;
    for(const b of page.querySelectorAll('[data-section]'))pressed(b,b.dataset.section===id);
    for(const row of list.querySelectorAll('[data-id]'))row.remove();
    for(const d of inSection()) {
      const row=make('button','',make('b','',d.name),make('span',''),medal(0));
      row.dataset.id=d.id;
      row.onclick=()=>press(row);
      list.append(row);
    }
    list.append(el('drill-same'));
    const next=inSection().find(d=>d.id===chosen?.id) || inSection().find(d=>!records[d.id]?.[0]) || inSection()[0];
    choose(next);
    marks();
    list.scrollTop=0;
    more();
  }
  function marks() {
    for(const row of list.querySelectorAll('[data-id]')) {
      const d=find(row.dataset.id),[best=0,points=0]=records[d.id]||[];
      row.children[1].textContent=!points || d.once?'':count(points,d.unit);
      row.lastChild.replaceWith(medal(best));
      row.setAttribute('aria-label',d.name+'. '+names[best]);
    }
    const won=book.drills.reduce((n,d)=>n+(records[d.id]?.[0]||0),0);
    el('drill-total').lastChild.textContent=won+' из '+book.drills.length*3;
  }
  function choose(d) {
    chosen=d;
    // Серию пенальти настраивают на своей странице, здесь только вход.
    const pens=!d;
    el('drill-name').textContent=pens?'Серия пенальти':d.name;
    el('drill-goal').textContent=pens?'По пять ударов у каждой команды, затем до первого промаха. Ты и бьёшь, и стоишь в воротах.':d.goal;
    start.firstChild.textContent=pens?'К серии':'Начать';
    const spec=d || {keys:[['set','Серия пенальти','Удар'],['set','Бросок вратаря в серии','Вратарь']]};
    el('drill-keys').replaceChildren(...keyRows(spec,device()));
    el('drill-tiers').replaceChildren(...(pens?[]:tierRows(d,records[d.id]?.[0]||0)));
    el('drill-view').replaceChildren(...(pens?[board({scenes:[{home:[[41,0]],away:[[52,0]],ball:[41.6,0]}],
      board:{lines:[['shot',41.6,0,52.4,-3],['shot',41.6,0,52.4,3]]}})]:[board(d)]));
    for(const row of list.querySelectorAll('button'))row.setAttribute('aria-current',String(row===series?pens:row.dataset.id===d?.id));
  }
  function press(row) {
    // Касание сначала показывает упражнение, второе его запускает. Мышь и
    // стрелки выбирают строку заранее, для них хватает одного нажатия.
    const again=touched===null || touched===row;
    touched=null;
    // Safari сам не переводит фокус на нажатую кнопку, а выбор идёт за ним.
    row.focus({preventScroll:true});
    if(again)start.click();
  }
  const row=()=>chosen?list.querySelector(`[data-id="${chosen.id}"]`):series;
  function focusRow() {
    const node=row();
    node?.focus({preventScroll:true});
    node?.scrollIntoView({block:'nearest'});
    move?.(node);
  }
  list.addEventListener('pointerdown',e=>{
    touched=e.pointerType==='mouse'?null:row();
  },true);
  // Строки ниже края видны наполовину, иначе о них не догадаться.
  const more=()=>list.classList.toggle('more',list.scrollHeight-list.scrollTop-list.clientHeight>8);
  list.addEventListener('scroll',more,{passive:true});
  new ResizeObserver(more).observe(list);
  list.addEventListener('focusin',e=>{
    const b=e.target;
    if(book && b!==row())choose(b===series?null:find(b.dataset.id));
  });

  function open(id) {
    page.hidden=false;
    note();
    // До загрузки списка готова только серия пенальти.
    if(!book)series.focus({preventScroll:true});
    return ready().then(()=>{
      if(!book)return;
      if(id && section!==find(id).section){chosen=find(id);pick(chosen.section);}
      else if(id)choose(find(id));
      else choose(chosen===undefined?inSection().find(d=>!records[d.id]?.[0]) || inSection()[0]:chosen);
      marks();
      if(!page.hidden)focusRow();
    });
  }
  function close() {
    page.hidden=true;
    api.pick=null;
    el('sg-training').focus({preventScroll:true});
  }
  function launch(button=start) {
    if(chosen===null)return series.click();
    if(!chosen)return;
    api.pick=chosen;
    play(button);
  }

  // --- На поле ---
  const drill=()=>game?.match.drill;
  // Задание, пока игрок не начал. Дальше эта же плашка отвечает на успех и ошибку.
  function brief() {
    const d=drill().spec;
    line.className=d.scenes[0].restart?.[0]==='free'?'brief low':'brief';
    const row=make('ul','drill-tiers',...tierRows(d,0));
    line.replaceChildren(make('strong','',d.goal),make('div','drill-ask',...keyRows(d,device())),row,make('small','','Время пойдёт с первого движения'));
    shown.line='brief';
  }
  function keys() {
    line.className='keys';
    line.replaceChildren(...keyRows(drill().spec,device()));
    shown.line='keys';
  }
  function say({text,add,mood}) {
    if(!text)return;
    line.className=mood;
    line.replaceChildren(...(mood?[icon(mood==='good'?'check':'close')]:[]),make('strong','',text),...(add>1?[make('b','','+'+add)]:[]));
    shown.line='note';
    shown.at=0;
  }
  function begin() {
    const {match,Drill,cut,quiet}=game,spec=api.pick;
    if(match.watching)match.chooseTeam(0);
    document.body.classList.add('drill');
    document.body.dataset.drill=spec.section;
    result(false);
    shown={};
    match.drill=new Drill(match,spec,book.rules,{cut,event:say,done});
    plate.hidden=line.hidden=false;
    el('drill-title').textContent=spec.name;
    const [title,goal,caps,ladder]=el('drill-brief').children;
    title.textContent=spec.name;
    goal.textContent=spec.goal;
    caps.replaceChildren(...keyRows(spec,device()));
    ladder.replaceChildren(...tierRows(spec,0));
    el('pause-exit').lastChild.textContent='К тренировкам';
    brief();
    quiet();
    tick(0);
  }
  function tick(dt) {
    const d=drill();
    if(!d || d.result)return;
    const {spec,medal:got,facts:{points}}=d;
    if(d.waiting && shown.line!=='brief')brief();
    else if(!d.waiting && shown.line==='brief')spare();
    else if(shown.line==='note' && (shown.at+=dt)>book.rules.note)spare();
    else if(shown.line==='empty' || shown.line==='hint')hint();
    // Строки собираем, только когда меняется то, что в них написано.
    if(shown.medal!==got) {
      shown.medal=got;
      shown.points=null;
      el('drill-medals').replaceChildren(...[1,2,3].map(n=>medal(n,n<=got)));
    }
    if(shown.points!==points) {
      shown.points=points;
      // В «Школе» важен счёт, в эпизоде — следующая цель.
      const goal=spec.medals[got];
      el('drill-score').textContent=spec.once?tiers(spec)[Math.min(2,got)]:points+(goal?' / '+goal:'');
    }
    const left=Math.ceil(d.left);
    if(!spec.once && shown.left!==left)el('drill-time').textContent=clock(shown.left=left);
  }
  const spare=()=>{
    if(!drill().spec.once)return keys();
    line.className='empty';
    line.replaceChildren();
    shown.line='empty';
    shown.hint='';
  };
  // Начать с центра, пробить или отбить пенальти: в эпизоде это подсказывает
  // сам матч, а место для его строки занято нашей.
  function hint() {
    const {match}=game,text=match._tempHint?match.hud.hint.textContent:'';
    if(shown.hint===text)return;
    if(!text)return spare();
    line.className='hint';
    line.replaceChildren(make('strong','',text));
    shown.line='hint';
    shown.hint=text;
  }
  function done({medal:prize,points}) {
    recall();
    const {spec}=drill(),[old=0,best=0]=records[spec.id]||[];
    const better=improve(records,spec.id,prize,points);
    if(better)lobby.prefs.remember('drills',memory=JSON.stringify(records));
    plate.hidden=line.hidden=true;
    over.dataset.medal=prize;
    el('drill-prize').replaceChildren(medal(prize));
    el('drill-verdict').textContent=names[prize];
    const text=spec.once?spec.name:spec.name+'  ·  '+count(points,spec.unit);
    el('drill-facts').textContent=text;
    el('drill-record').textContent=prize>old?'Новая медаль':spec.once?'':points>best?'Новый рекорд':best?'Рекорд '+best:'';
    el('drill-ladder').replaceChildren(...tierRows(spec,prize));
    const next=follow(spec);
    el('drill-next').lastChild.textContent=next.name;
    result(true);
    el('drill-retry').focus({preventScroll:true});
  }
  function result(show) {
    since=performance.now();
    over.hidden=!show;
    document.body.classList.toggle('drill-done',show);
  }
  function follow(spec) {
    const all=book.drills;
    return all[(all.indexOf(spec)+1)%all.length];
  }
  function again() {
    if(!drill())return;
    result(false);
    plate.hidden=line.hidden=false;
    shown={};
    drill().restart();
    game.resume();
    brief();
    tick(0);
  }
  function stop() {
    document.body.classList.remove('drill');
    delete document.body.dataset.drill;
    plate.hidden=line.hidden=true;
    result(false);
    line.replaceChildren();
    el('pause-exit').lastChild.textContent='В главное меню';
  }

  const api={
    pick:null,
    open,close,ready,begin,tick,again,
    get opened(){return !page.hidden;},
    get book(){return book;},
    panel:()=>over.hidden?null:over,
    // Настройки загрузились позже экрана, медали уже можно показать.
    refresh() {
      recall();
      if(book && !page.hidden){marks();choose(chosen);}
    },
    attach(connection){game=connection;ready();},
    // Серия пенальти открывается в колонке под этим экраном.
    tuck(on) {
      if(on){tucked=!page.hidden;page.hidden=true;return;}
      if(tucked){page.hidden=false;chosen=null;}
      return tucked;
    },
    // Возврат с поля. Обычный матч этот экран не открывает.
    home() {
      const spec=api.pick;
      stop();
      if(spec){api.pick=null;open(spec.id);}
      // Серию пенальти начинали отсюда, экран под ней остался открытым.
      else if(api.opened)series.focus({preventScroll:true});
      else return false;
      return true;
    },
    // Одна строка протокола: самое слабое место матча и упражнение для него.
    suggest(m) {
      const button=el('report-drill'),i=m.teams.indexOf(m.humanTeam);
      const since=(k,n=i)=>m.stats[k][n]-(m._statsMark?.[k]?.[n]||0);
      const shots=m.fixture.shots.filter(s=>s.team===i);
      const tip=book && i>=0 && m.state==='fulltime' && !m.needsSeries && !m.fixture.abandoned && advise(book.advice,{
        passes:since('pass'),pass:since('passOk'),won:since('won'),taken:since('won',1-i),
        shots:shots.length,target:shots.filter(s=>s.result==='goal'||s.result==='saved').length,
      });
      button.hidden=!tip;
      if(!tip)return;
      button.value=tip.drill;
      button.firstChild.textContent=tip.name;
      button.lastChild.textContent=tip.text;
    },
    // Запуск мимо списка, из протокола. Назад оттуда всё равно ведёт список.
    launch(id) {
      chosen=find(id);
      page.hidden=false;
      pick(chosen.section);
      launch();
    },
    navigate(key,backwards) {
      const b=document.activeElement;
      if(key==='Escape')return close();
      if(key==='Tab')return stepFocus(page,backwards);
      if(key==='Enter'||key===' ')return (page.contains(b) && b.matches('button')?b:start).click();
      if(!key.startsWith('Arrow'))return;
      const rows=[...list.querySelectorAll('button')].filter(n=>n.getClientRects().length),i=rows.indexOf(b);
      if(i>=0 && key==='ArrowRight')return start.focus();
      if(b===start && key==='ArrowLeft')return focusRow();
      if(i>=0 && (key==='ArrowDown' && i<rows.length-1 || key==='ArrowUp' && i>0)) {
        const next=rows[i+(key==='ArrowDown'?1:-1)];
        next.focus({preventScroll:true});
        next.scrollIntoView({block:'nearest'});
        return;
      }
      if(i<0 && b!==start && key==='ArrowDown')return focusRow();
      spatialFocus(page,key,start);
    },
    choose(key) {
      if(early())return;
      if(key==='Escape')return el('drill-back').click();
      if(key.startsWith('Arrow'))return stepFocus(over,key==='ArrowUp'||key==='ArrowLeft');
      if(key==='Enter'||key===' ')(over.contains(document.activeElement)?document.activeElement:el('drill-retry')).click();
    },
  };

  el('training-close').onclick=close;
  start.onclick=()=>launch();
  slideCursor(over.querySelector('.rows'),el('drill-retry'),()=>lobby.device==='touch');
  el('drill-retry').onclick=again;
  el('drill-next').onclick=()=>{
    api.pick=chosen=follow(drill().spec);
    begin();
    game.resume();
  };
  el('drill-back').onclick=()=>game.home();
  el('drill-again').onclick=again;
  // Свисток застаёт игрока с кнопкой под пальцем. Нажатие, начатое в этот
  // миг, предназначалось мячу, а не итогу.
  const early=()=>performance.now()-since<1000*book.rules.guard;
  over.addEventListener('pointerdown',()=>{stray=early();},true);
  over.addEventListener('click',e=>{
    if(stray)e.stopPropagation();
    stray=false;
  },true);
  window.addEventListener('keydown',e=>{
    if(over.hidden || e.metaKey || e.ctrlKey || e.altKey)return;
    e.stopImmediatePropagation();
    e.preventDefault();
    // Стрелка ещё зажата с игры. Её повторы увели бы выбор с «Ещё раз».
    if(e.repeat)return;
    if(e.key==='Tab')stepFocus(over,e.shiftKey);
    else if(e.code==='KeyT')again();
    else api.choose(e.key);
  },true);
  return api;
}
