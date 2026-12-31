import {cupPortrait} from './strips.js';
import {afterPicker} from './warmup.js';
// Первый экран работает без WebGL, модели футболиста и даже без ответа
// сервера о составе. Матч подхватывает уже сделанный выбор при подключении.
import {el,active,pressed,symbols,icon,label,stepFocus,stepValue,spatialFocus,focusable,cycle,slideCursor} from './menu-ui.js';
import {mountDisplay,appleTouch} from './display.js';
import {mountMenuPad} from './menu-pad.js';
import {mountSettings} from './settings.js';
import {paintFlag} from './telecast.js';
import {primeAudio,denyAudio} from './audioctx.js';
import {mountTraining} from './drills-view.js';

const gate=el('sound-gate'),wait=el('kick-wait');
const quick=el('quick-menu'),pens=el('pens-menu');
const launch=el('sg-yes'),sound=el('sg-sound'),back=el('kick-back');
const column=gate.querySelector('.menu-column');
const query=new URLSearchParams(location.search);
const sides=['home','away','watch'];
let previous='home',pending,trigger,owner,begin,failed=false,requested='';

// Пункты главного экрана сверху вниз. Новый раздел добавляется одной строкой,
// кнопку для него меню соберёт само. Пояснение видно в нижней строке экрана.
const sections=[
  {id:'sg-match',name:'Выбор команд',about:'Сборные чемпионата мира и клубы Лиги корон',open:()=>competition('friendly')},
  {id:'sg-cup',name:'Турниры',about:'Группы, плей-офф и таблицы. Результат сохраняется после матча',open:()=>competition('cup')},
  {id:'sg-training',name:'Тренировка',about:'Восемь приёмов, восемь концовок матча и серия пенальти. За каждое упражнение медаль',open:()=>lobby.training.open()},
  {id:'sg-roster',name:'Составы и альбом',about:'Наклейки, навыки, тактика и личные финты',open:b=>request('showRoster',b)},
];

export const lobby={
  query,
  get open(){return !gate.classList.contains('hide');},
  get touch(){return this.input?.touch.enabled ?? (matchMedia('(pointer:coarse)').matches||appleTouch(navigator));},
  get device(){return document.body.classList.contains('menu-pad')?'pad':this.touch?'touch':'keys';},
  get side(){return sides.indexOf(gate.dataset.side);},
  get series(){return active(el('sg-penalties'));},
  // Стадион под меню виден только без раздела во весь экран.
  get scene(){return this.open && !this.album?.open && !this.settings.opened() && el('competitions').hidden && !this.training.opened;},
  panel(){return [wait,el('competitions'),el('training'),quick,pens].find(node=>!node.hidden)||gate;},
  sound(on){pressed(sound,on);sound.title=on?'Выключить звук':'Включить звук';},
  storageWarning(){el('save-note').textContent='До закрытия вкладки';},
  progress(text,n){
    el('air-loading').textContent=text;
    if(pending==='play')el('kick-stage').textContent=text;
    if(n!=null)gate.style.setProperty('--loaded',n+'%');
  },
  ready(start){
    begin=start;
    gate.classList.add('ready');
    this.progress('Матч готов',100);
    performance.mark('match-ready');
    if(pending==='play')runPending();
  },
  navigate(key,backwards=false){
    const panel=this.panel(),starter=panel===gate?launch:panel===wait?back:panel.querySelector('.primary');
    if(panel===el('competitions'))return this.cup.view.navigate(key,backwards);
    if(panel===el('training'))return this.training.navigate(key,backwards);
    if(key==='Tab')stepFocus(panel,backwards);
    else if(key==='Escape'){
      if(panel===wait)back.click();
      else if(panel===gate)launch.focus();
      else closePage();
    } else if(key==='Enter'||key===' '){
      const current=document.activeElement;
      (panel.contains(current)&&current.matches('button')?current:starter).click();
    } else if(key.startsWith('Arrow')){
      if(panel===gate)moveOnCover(key);
      else spatialFocus(panel,key,starter);
    }
  },
};

// --- Выбранный пункт ---
slideCursor(column,launch,()=>lobby.device==='touch');
function note(text='') {el('cover-note').textContent=text;}
const explain=e=>note(e.target.closest('[data-about]')?.dataset.about);
column.addEventListener('focusin',explain);
// Обложка всегда во весь экран, поэтому выбор корпуса подтверждаем словами.
// Safari не ставит фокус по нажатию, оттуда же слушаем и само нажатие.
for(const type of ['focusin','click'])el('screen-mode').addEventListener(type,explain);

// Ряды собираются по видимой раскладке. Меню и титр с командами — два
// столбца, на вертикальном экране они идут друг за другом.
const middle=(node,axis)=>{const r=node.getBoundingClientRect();return axis==='x'?r.left+r.width/2:r.top+r.height/2;};
function lines(selector) {
  const rows=[];
  for(const node of focusable(gate.querySelector(selector))){
    const y=middle(node,'y'),row=rows.find(r=>Math.abs(r.y-y)<14);
    if(row)row.push(node);
    else rows.push(Object.assign([node],{y}));
  }
  return rows.sort((a,b)=>a.y-b.y).map(row=>row.sort((a,b)=>middle(a,'x')-middle(b,'x')));
}
let lastMenu=launch;
function moveOnCover(key) {
  const head=lines('.cover-top'),menu=lines('.menu-column'),match=lines('.fixture'),foot=lines('.cover-bottom');
  const stacked=middle(match[0][0],'y')<middle(launch,'y');
  const b=gate.contains(document.activeElement)?document.activeElement:launch;
  const inMatch=match.some(row=>row.includes(b));
  const chain=stacked?[...head,...match,...menu,...foot]:[...head,...(inMatch?match:menu),...foot];
  const row=chain.find(r=>r.includes(b))||menu[0];
  if(menu.some(r=>r.includes(b)))lastMenu=b;
  const dir=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
  if(key==='ArrowLeft'||key==='ArrowRight'){
    const next=row[row.indexOf(b)+dir];
    if(next)return next.focus();
    if(!stacked && !inMatch && dir>0 && menu.includes(row))
      return (match.flat().find(n=>n.closest('#side-modes') && active(n))||match[0][0]).focus();
    if(!stacked && inMatch && dir<0)return lastMenu.focus();
    return cycle(row,row.indexOf(b),dir).focus();
  }
  const next=cycle(chain,chain.indexOf(row),dir);
  const x=middle(b,'x');
  (next.find(n=>active(n) && n.closest('#side-modes')) ||
    [...next].sort((m,n)=>Math.abs(middle(m,'x')-x)-Math.abs(middle(n,'x')-x))[0]).focus();
}

// --- Подразделы в колонке ---
function openPage(page,button,first) {
  closePage();
  if(page===pens)lobby.training.tuck(true);
  owner=button;
  column.classList.add('away');
  button.setAttribute('aria-expanded','true');
  note();
  page.hidden=false;
  page.querySelector('.page-body').scrollTop=0;
  first?.focus({preventScroll:true});
}
function closePage() {
  const page=[quick,pens].find(node=>!node.hidden);
  if(!page)return;
  page.hidden=true;
  column.classList.remove('away');
  owner.setAttribute('aria-expanded','false');
  if(page===pens)mode(false);
  // Серию открывают и по ссылке, минуя экран тренировки.
  if(page===pens && !lobby.training.tuck(false))owner=el('sg-training');
  owner.focus({preventScroll:true});
}

function updateAction() {
  const watch=gate.dataset.side==='watch';
  launch.querySelector('strong').textContent=failed?'Загрузить заново':watch?'Смотреть':'Играть';
  el('pens-start').textContent=watch?'Смотреть серию':'Начать серию';
  lobby.guideTopic=lobby.series?'set':'attack';
}
function side(id) {
  if(id!=='watch')previous=id;
  gate.dataset.side=id;
  const list=[...el('side-modes').children];
  for(const b of list){
    pressed(b,b.value===id);
    if(b.value!=='watch')b.querySelector('span').textContent=b.value===id?'Вы':b.disabled||id==='watch'?'':'Соперник';
  }
  const own=list[sides.indexOf(id)],tile=el('pens-side');
  tile.querySelector('strong').textContent=id==='watch'?'Смотрю':own.querySelector('b').textContent;
  pips(tile,3,sides.indexOf(id));
  lobby.game?.match.chooseTeam(lobby.side);
  updateAction();
}
function mode(series) {
  if(series===lobby.series)return;
  pressed(el('sg-penalties'),series);
  pressed(el('sg-match'),!series);
  updateAction();
  if(series)openPage(pens,el('sg-penalties'),el('pens-start'));
  else if(!pens.hidden)closePage();
}
function teams(pack) {
  if(!pack.teams)throw Error('Нет составов для матча');
  el('sg-venue').textContent=pack.venue;
  if(pack.pair && query.has('pair')) {
    for(const [i,id] of pack.pair.entries())
      gate.querySelector('.runner.'+sides[i]).src=cupPortrait(id,pack.teams[i],i)+new URL(import.meta.url).search;
  }
  document.body.classList.remove('new-pair');
  // Длинное название уменьшаем, чтобы рядом осталось место для метки «Вы».
  const longest=Math.max(...pack.teams.map(t=>t.name.length));
  gate.dataset.names=longest>13?'wide':longest>11?'long':longest>8?'medium':'normal';
  el('sg-teams').textContent=el('kick-pair').textContent=pack.teams.map(team=>team.name).join(' — ');
  const flags=launch.querySelectorAll('.play-pair i');
  for(const [i,team] of pack.teams.entries()) {
    const b=el('side-modes').children[i];
    b.querySelector('b').textContent=team.name;
    b.style.setProperty('--kit',team.colors.primary);
    b.setAttribute('aria-label','Играть за '+(team.club?'клуб ':'сборную ')+team.name);
    paintFlag(b.querySelector('i'),team);
    paintFlag(flags[i],team);
  }
  fitPair();
  side(gate.dataset.side);
}
// Пара в главной кнопке всегда читается целиком. «Саудовская Аравия —
// Нидерланды» вдвое длиннее «Чили — Иран», поэтому размер буквы считаем
// по месту. Шрифт и ширина кнопки могут измениться позже текста.
function fitPair() {
  const names=el('sg-teams'),line=names.parentNode;
  line.style.fontSize='';
  const need=names.scrollWidth,room=names.clientWidth;
  if(need>room)line.style.fontSize=Math.max(12,parseFloat(getComputedStyle(line).fontSize)*room/need*.985).toFixed(2)+'px';
}
new ResizeObserver(fitPair).observe(launch);
document.fonts?.addEventListener?.('loadingdone',fitPair);

// --- Параметры матча ---
const groups={level:'difficulty',duration:'duration',light:'light',weather:'weather'};
const hints={rookie:'Новичок. Больше времени на решение',amateur:'Любитель. Соперник быстрее вступает в отбор',pro:'Профессионал. Плотная опека и быстрый розыгрыш'};
function pips(tile,count,index) {
  tile.querySelector('.pips').replaceChildren(...Array.from({length:count},(_,i)=>{
    const dot=document.createElement('i');
    dot.classList.toggle('lit',i===index);
    return dot;
  }));
}
function refresh() {
  lobby.settings.sync();
  const random=el('set-conditions').value==='random';
  for(const [id,name] of Object.entries(groups)){
    const select=el('set-'+name);
    const hidden=random && (id==='light' || id==='weather');
    for(const b of el(id+'-modes').children)pressed(b,!hidden && select.value===b.value);
  }
  const level=el('set-difficulty'),time=el('set-duration'),weather=el('set-weather'),light=el('set-light');
  for(const id of ['sg-level','pens-level']){
    el(id).querySelector('strong').textContent=level.value==='pro'?'Профи':label(level);
    pips(el(id),level.length,level.selectedIndex);
  }
  el('sg-duration').querySelector('strong').textContent='2 × '+label(time);
  pips(el('sg-duration'),time.length,time.selectedIndex);
  const summary=random?'Случайно':label(light)+' · '+label(weather);
  const button=el('sg-weather');
  button.dataset.random=String(random);
  button.querySelector('span').textContent=random?'':label(light);
  button.querySelector('strong').textContent=random?summary:label(weather);
  button.setAttribute('aria-label',random?summary:'Условия · '+summary);
  button.title=summary;
  button.firstElementChild.querySelector('use').setAttribute('href','#i-'+(random?'random':symbols[weather.value==='dry'?light.value:weather.value]));
  gate.dataset.weather=random?'random':weather.value;
  gate.dataset.light=random?'random':light.value;
}
function mountChoices() {
  for(const [id,name] of Object.entries(groups)){
    const list=el(id+'-modes'),select=el('set-'+name);
    for(const {text,value} of select.options) {
      const b=document.createElement('button');
      b.value=value;
      if(symbols[value])b.append(icon(symbols[value]));
      if(value==='rain')b.id='rain-toggle';
      b.append(id==='duration'?'2 × '+text:text);
      if(hints[value])b.title=hints[value];
      b.onclick=()=>{
        // Повторное нажатие снимает осадки или туман только при ручном выборе.
        const off=id==='weather' && select.value===value && el('set-conditions').value==='manual';
        select.value=off?'dry':value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
      };
      list.append(b);
    }
    if(id==='level'||id==='duration')select.addEventListener('change',refresh);
  }
  // Уровень и время меняются прямо на плитке, без отдельного окна.
  for(const id of ['sg-level','pens-level'])el(id).onclick=()=>{
    stepValue(el('set-difficulty'),1);
    note(hints[el('set-difficulty').value]);
  };
  el('sg-duration').onclick=()=>{
    stepValue(el('set-duration'),1);
    note('Матч идёт '+el('set-duration').value+' минут без перерыва');
  };
  el('sg-level').dataset.about='Сложность соперника. Нажатие меняет уровень';
  el('sg-duration').dataset.about='Длина одного тайма. Нажатие меняет время';
  lobby.refresh=refresh;
  refresh();
  el('quick-wait').hidden=true;
  for(const node of quick.querySelectorAll('.page-body,.primary'))node.hidden=false;
  if(!quick.hidden)showConditions();
}
function showConditions() {
  openPage(quick,el('sg-weather'),el('conditions-modes').querySelector('[aria-pressed=true]')||el('quick-close'));
}

function request(action,button) {
  if(pending || !lobby.open)return;
  const play=action==='play';
  if(failed && play)return location.reload();
  if(failed && !lobby.album)return launch.focus();
  pending=action;
  trigger=button;
  if(play?begin:lobby.album)return runPending();
  if(play && active(sound))primeAudio();
  const drill=lobby.training.pick;
  el('kick-title').textContent=!play?'Загружаем составы':drill?.name || (lobby.series?'Серия пенальти':'Выходим на поле');
  el('kick-stage').textContent=play?el('air-loading').textContent:'Готовим карточки игроков';
  const tip=el('kick-tip');
  tip.hidden=!play;
  const taps=lobby.device==='touch',pad=lobby.device==='pad';
  if(play)tip.textContent=drill?drill.goal:lobby.side===2?'Обе команды сыграют сами. Открой паузу, чтобы посмотреть статистику и повторы.':
    lobby.series ? (taps?'Удерживай палец в воротах для удара. В защите коснись нужного угла.':
      pad?'Выбери угол стиком и удерживай B для удара.':'Выбери угол стрелками и удерживай D для удара.'):
    taps?'Для первого паса нажми «Пас». Во время рывка можно скользнуть пальцем на «Удар».':
      pad?'Начни с паса на A. Для сильного удара удерживай B.':'Начни с паса на S. Для сильного удара удерживай D.';
  wait.hidden=false;
  back.focus({preventScroll:true});
}
function runPending() {
  const action=pending;
  pending=null;
  wait.hidden=true;
  if(action==='play'){
    begin(active(sound));
    closePage();
    el('match-wipe')?.remove();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
      const wipe=document.createElement('div');
      wipe.id='match-wipe';
      wipe.setAttribute('aria-hidden','true');
      wipe.append(gate.querySelector('.cover-title').cloneNode());
      wipe.addEventListener('animationend',()=>wipe.remove(),{once:true});
      gate.after(wipe);
    }
  }
  else {
    trigger.focus({preventScroll:true});
    lobby.album[action]();
  }
}
function fail(error){
  console.error('Не удалось подготовить матч',error);
  failed=true;
  if(pending)back.click();
  for(const id of ['quick-wait','settings-wait'])el(id).textContent='Нет данных. Обнови страницу.';
  gate.classList.add('failed');
  updateAction();
  lobby.progress(/WebGL.*context/i.test(error?.message)?'Нужен WebGL 2':'Не удалось загрузить матч');
}
function competition(page) {
  if(lobby.cup)lobby.cup.show(page);
  else requested=page;
}

mountDisplay(lobby);
lobby.settings=mountSettings(lobby);
lobby.pad=mountMenuPad(lobby);
lobby.training=mountTraining(lobby,{note,play:button=>request('play',button)});
lobby.sound(query.get('sound')!=='0');
gate.classList.toggle('taps',lobby.touch);
for(const {id,name,about,open} of sections){
  let b=el(id);
  if(!b){
    b=document.createElement('button');
    b.id=id;
    b.append(document.createElement('b'));
    b.firstChild.textContent=name;
    el('sg-settings').before(b);
  }
  b.dataset.about=about;
  b.onclick=()=>open(b);
}
el('sg-settings').dataset.about='Звук, изображение, помощь и управление';
el('sg-penalties').onclick=()=>mode(true);
side(sides.includes(query.get('side'))?query.get('side'):'home');
for(const button of el('side-modes').children)
  button.onclick=()=>side(button.value==='watch' && active(button)?previous:button.value);
el('pens-side').onclick=()=>{
  const list=[...el('side-modes').children].filter(b=>!b.disabled);
  side(cycle(list,list.findIndex(active),1).value);
};
for(const node of quick.querySelectorAll('.page-body,.primary'))node.hidden=true;
el('sg-weather').onclick=showConditions;
el('sg-weather').dataset.about='Время суток и погода. Стадион меняется сразу';
for(const id of ['quick-close','quick-done','pens-close'])el(id).onclick=closePage;
el('sg-pair').onclick=()=>competition('friendly');
el('pens-start').onclick=launch.onclick=()=>request('play',launch);
sound.onclick=()=>lobby.sound(!active(sound));
back.onclick=()=>{
  if(pending==='play')denyAudio();
  wait.hidden=true;
  pending=lobby.training.pick=null;
  trigger.focus({preventScroll:true});
};
for(const ev of ['pointerdown','pointerup','touchstart','touchend'])
  gate.addEventListener(ev,e=>e.stopPropagation(),{passive:true});
window.addEventListener('keydown',e=>{
  if(lobby.album?.open)return lobby.album.key(e);
  if(!lobby.open || !e.key || e.metaKey || e.ctrlKey || e.altKey)return;
  e.stopImmediatePropagation();
  e.preventDefault();
  if(!e.repeat || e.key.startsWith('Arrow') || e.key.startsWith('Page'))lobby.navigate(e.key,e.shiftKey);
},true);

// Один опрос контроллера на кадр. После сборки это делает цикл матча.
let last=performance.now();
function earlyPad(now) {
  if(begin)return;
  const pad=Array.from(navigator.getGamepads?.()||[]).find(p=>p?.connected);
  lobby.pad(pad,Math.min(.1,(now-last)/1000),false);
  last=now;
  requestAnimationFrame(earlyPad);
}
requestAnimationFrame(earlyPad);
gate.removeAttribute('aria-busy');
if(query.get('mode')==='pens')mode(true);
else if(lobby.device!=='touch')launch.focus({preventScroll:true});
// Команды выбраны на прошлой странице, матч начинается без второго нажатия.
// Отметку сразу убираем, обновление страницы вернёт на обложку.
if(query.has('start')){
  const url=new URL(location.href);
  url.searchParams.delete('start');
  history.replaceState(null,'',url);
  request('play',launch);
}
performance.mark('menu-ready');
gate.dispatchEvent(new Event('menu-ready'));

const prefs=import('./preferences.js').then(({preferences})=>{
  lobby.prefs=preferences(lobby);
  lobby.training.refresh();
  mountChoices();
  lobby.settings.ready();
  performance.mark('options-ready');
});
const pack=Promise.all([import('./pack.js'),import('./competition.js')]).then(([{PACK},{mountCompetition}])=>{
  teams(PACK);
  if(PACK.catalog) {
    lobby.cup=mountCompetition(lobby,PACK,{side,mode});
    if(requested && !pending)lobby.cup.show(requested);
  } else el('sg-pair').hidden=el('sg-match').hidden=el('sg-cup').hidden=true;
});
const album=Promise.all([pack,import('./album.js')]).then(([,module])=>{
  lobby.album=module.mountAlbum(lobby);
  if(pending && pending!=='play')runPending();
});
// За составами и настройками идут сотни запросов движка. На медленном
// соединении не даём им занять все каналы до получения данных меню.
Promise.all([prefs,album]).then(async()=>{
  performance.mark('teams-ready');
  if(!pending)await afterPicker(el('competitions'));
  lobby.progress('Готовим стадион',15);
  const model=document.createElement('link');
  model.rel='preload';
  model.as='fetch';
  model.crossOrigin='anonymous';
  // У меню и модели разные версии. Адрес сверяем с загрузчиком в player.js.
  model.href='./models/player.glb?v=whistle160';
  document.head.append(model);
  return import('./main.js');
}).catch(fail);
