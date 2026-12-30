import {cupPortrait} from './strips.js';
import {afterPicker} from './warmup.js';
// Первый экран работает без WebGL, модели футболиста и даже без ответа
// сервера о составе. Матч подхватывает уже сделанный выбор при подключении.
import {el,active,pressed,icon,label,stepFocus,spatialFocus,focusable,cycle} from './menu-ui.js';
import {mountDisplay,appleTouch} from './display.js';
import {mountMenuPad} from './menu-pad.js';
import {mountSettings} from './settings.js';
import {paintFlag} from './telecast.js';
import {primeAudio,denyAudio} from './audioctx.js';

const gate=el('sound-gate'),quick=el('quick-menu'),wait=el('kick-wait');
const launch=el('sg-yes'),sound=el('sg-sound'),back=el('kick-back');
const query=new URLSearchParams(location.search);
const sides=['home','away','watch'];
let previous='home',pending,trigger,begin,failed=false;
export const lobby={
  query,
  get open(){return !gate.classList.contains('hide');},
  get touch(){return this.input?.touch.enabled ?? (matchMedia('(pointer:coarse)').matches||appleTouch(navigator));},
  get device(){return document.body.classList.contains('menu-pad')?'pad':this.touch?'touch':'keys';},
  get side(){return sides.indexOf(gate.dataset.side);},
  get series(){return active(el('sg-penalties'));},
  panel(){return !wait.hidden ? wait : !el('competitions').hidden ? el('competitions') : !quick.hidden ? quick : gate;},
  sound(on){pressed(sound,on);sound.title=on?'Выключить звук':'Включить звук';},
  storageWarning(){el('save-note').textContent='До закрытия вкладки';},
  progress(text,n){
    const status=el('air-loading');
    status.textContent=text;
    if(pending==='play')el('kick-stage').textContent=text;
    if(n!=null)wait.style.setProperty('--loaded',n+'%');
  },
  ready(start){
    begin=start;
    gate.classList.add('ready');
    this.progress('Матч готов',100);
    performance.mark('match-ready');
    if(pending==='play')runPending();
  },
  navigate(key,backwards=false){
    const panel=this.panel(),starter=panel===gate?launch:panel===wait?back:el('quick-close');
    if(panel===el('competitions'))return this.cup.view.navigate(key,backwards);
    if(key==='Tab')stepFocus(panel,backwards);
    else if(key==='Escape'){
      if(panel===wait)back.click();
      else if(panel===quick)closeQuick();
      else launch.focus();
    } else if(key==='Enter'||key===' '){
      const current=document.activeElement;
      (panel.contains(current)&&current.matches('button')?current:starter).click();
    } else if(key.startsWith('Arrow')){
      if(panel===gate)moveOnCover(key);
      else spatialFocus(panel,key,starter);
    }
  },
};

// На афише номер команды, эмблема и кнопка старта имеют разную ширину.
// Ход по строкам сохраняется при смене языка, режима и ширины окна.
function moveOnCover(key) {
  const [home,away,watch]=el('side-modes').children;
  const header=focusable(gate.querySelector('.cover-top'));
  const pair=focusable(el('cover-pair')), options=focusable(gate.querySelector('.match-options'));
  const rows=[header,...[home,away].filter(b=>!b.disabled).map(b=>[b]),[watch],options,[launch],[el('sg-guide')]];
  if(!el('sg-pair').hidden)header.push(el('sg-pair'));
  if(pair.length)rows.splice(pair[0].getBoundingClientRect().y<home.getBoundingClientRect().y?1:6,0,pair);
  const b=document.activeElement;
  const row=rows.find(r=>r.includes(b))||rows.find(r=>r[0]===launch);
  const dir=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
  if(key==='ArrowLeft'||key==='ArrowRight') {
    if(row[0]===launch)return options[dir<0?0:options.length-1].focus();
    return cycle(row,row.indexOf(b),dir).focus();
  }
  const next=cycle(rows,rows.indexOf(row),dir);
  if(next===options)return (lobby.series?options[0]:options[1]).focus();
  (next.find(active)||next[0]).focus();
}

function updateAction() {
  const watch=gate.dataset.side==='watch';
  launch.querySelector('span').textContent=failed?'Загрузить заново':lobby.series
    ? (watch?'Смотреть серию':'Начать серию') : (watch?'Смотреть матч':'Начать матч');
  el('sg-duration').hidden=lobby.series;
  el('sg-series').hidden=!lobby.series;
  lobby.guideTopic=lobby.series?'set':'attack';
}
function side(id) {
  if(id!=='watch')previous=id;
  gate.dataset.side=id;
  for(const b of el('side-modes').children){
    pressed(b,b.value===id);
    if(b.value!=='watch')b.querySelector('span').lastChild.textContent=b.value===id?'Вы':'Играть';
  }
  lobby.game?.match.chooseTeam(lobby.side);
  updateAction();
}
function mode(series) {
  pressed(el('sg-penalties'),series);
  pressed(el('sg-match'),!series);
  updateAction();
}
function teams(pack) {
  if(!pack.teams)throw Error('Нет составов для матча');
  el('sg-venue').textContent=pack.venue;
  if(pack.pair && query.has('pair')) {
    for(const [i,id] of pack.pair.entries()){
      const photo=gate.querySelector('.runner.'+sides[i]);
      photo.classList.remove('arrived');
      photo.src=cupPortrait(id,pack.teams[i],i)+new URL(import.meta.url).search;
    }
  }
  // Оставляем место под плашку «Вы» и соседнюю кнопку зрителя при повороте экрана.
  const longest=Math.max(...pack.teams.map(t=>t.name.length));
  el('side-modes').dataset.width=longest>13?'wide':longest>8?'medium':'normal';
  el('sg-teams').textContent=pack.teams.map(team=>team.name).join(' — ');
  el('kick-pair').textContent=el('sg-teams').textContent;
  for(const [i,team] of pack.teams.entries()) {
    const b=el('side-modes').children[i];
    b.querySelector('b').textContent=team.name;
    b.setAttribute('aria-label','Играть за '+(team.club?'клуб ':'сборную ')+team.name);
    paintFlag(b.querySelector('i'),team);
  }
}

const groups={level:'difficulty',duration:'duration',light:'light',weather:'weather'};
const hints={rookie:'Больше времени на решение',amateur:'Соперник быстрее вступает в отбор',pro:'Плотная опека и быстрый розыгрыш'};
const symbols={morning:'sunset',day:'sun',evening:'sunset',night:'moon',dry:'sun',rain:'rain',snow:'snow',fog:'fog'};
function refresh() {
  const random=el('set-conditions').value==='random';
  for(const [id,name] of Object.entries(groups)){
    const select=el('set-'+name);
    const hidden=random && (id==='light' || id==='weather');
    for(const b of el(id+'-modes').children)pressed(b,!hidden && select.value===b.value);
  }
  const level=el('set-difficulty'),weather=el('set-weather'),light=el('set-light');
  const summary=random?'Случайно':label(light)+' · '+label(weather);
  el('sg-level').querySelector('strong').textContent=level.value==='pro'?'Профи':label(level);
  el('sg-duration').querySelector('strong').textContent='2 × '+label(el('set-duration'));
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
    const modal=id==='level'||id==='duration';
    const list=el(id+'-modes'),select=el('set-'+name);
    for(const {text,value} of select.options) {
      const b=document.createElement('button');
      b.value=value;
      if(!modal)b.append(icon(symbols[value]));
      if(value==='rain')b.id='rain-toggle';
      const words=document.createElement('span');
      words.textContent=id==='duration'?'2 × '+text:text;
      if(id==='duration'||hints[value]) {
        const note=document.createElement('small');
        note.textContent=id==='duration'?value+' мин за матч':hints[value];
        words.append(note);
      }
      b.append(words);
      if(modal)b.append(icon('check'));
      b.onclick=()=>{
        // Повторное нажатие снимает осадки или туман только при ручном выборе.
        const off=id==='weather' && select.value===value && el('set-conditions').value==='manual';
        select.value=off?'dry':value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
        if(modal)closeQuick();
      };
      list.append(b);
    }
    if(modal)select.addEventListener('change',refresh);
  }
  lobby.refresh=refresh;
  refresh();
  if(!quick.hidden)showQuick(trigger);
}
function showQuick(button) {
  trigger=button;
  button.setAttribute('aria-expanded','true');
  const key=button.dataset.quick;
  el('quick-title').textContent={level:'Сложность',duration:'Длина тайма',weather:'Условия матча'}[key];
  const group=el((key==='weather'?'conditions':key)+'-modes');
  for(const id of ['level-modes','duration-modes','conditions-modes'])el(id).hidden=!lobby.prefs || el(id)!==group;
  el('quick-wait').hidden=!!lobby.prefs;
  quick.hidden=false;
  quick.firstElementChild.scrollTop=0;
  (group.querySelector('[aria-pressed=true]')||el('quick-close')).focus({preventScroll:true});
}
function closeQuick() {
  if(quick.hidden)return;
  quick.hidden=true;
  trigger.setAttribute('aria-expanded','false');
  trigger.focus({preventScroll:true});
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
  el('kick-title').textContent=!play?'Загружаем составы':lobby.series?'Серия пенальти':'Выходим на поле';
  el('kick-stage').textContent=play?el('air-loading').textContent:'Готовим карточки игроков';
  const tip=el('kick-tip');
  tip.hidden=!play;
  const taps=lobby.device==='touch',pad=lobby.device==='pad';
  if(play)tip.textContent=lobby.side===2?'Обе команды сыграют сами. Открой паузу, чтобы посмотреть статистику и повторы.':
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

mountDisplay(lobby);
lobby.settings=mountSettings(lobby);
lobby.pad=mountMenuPad(lobby);
lobby.sound(query.get('sound')!=='0');
side(sides.includes(query.get('side'))?query.get('side'):'home');
mode(query.get('mode')==='pens');
for(const button of el('side-modes').children)
  button.onclick=()=>side(button.value==='watch' && active(button)?previous:button.value);
for(const b of gate.querySelectorAll('[data-quick]'))b.onclick=()=>showQuick(b);
el('quick-close').onclick=el('quick-done').onclick=closeQuick;
quick.onclick=e=>{if(e.target===quick)closeQuick();};
let requestedCup='';
el('sg-cup').onclick=()=>{requestedCup='cup';};
el('sg-pair').onclick=()=>{requestedCup='friendly';};
el('sg-match').onclick=()=>{requestedCup='friendly';};
el('sg-penalties').onclick=()=>mode(true);
el('sg-roster').onclick=e=>request('showRoster',e.currentTarget);
el('sg-album').onclick=e=>request('showCards',e.currentTarget);
sound.onclick=()=>lobby.sound(!active(sound));
launch.onclick=()=>request('play',launch);
back.onclick=()=>{
  if(pending==='play')denyAudio();
  wait.hidden=true;
  pending=null;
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

const art=gate.querySelector('.squad-art');
for(const photo of art.querySelectorAll('img')){
  const show=()=>photo.classList.add('arrived');
  photo.addEventListener('load',show);
  if(photo.complete)show();
}
const parallax=matchMedia('(hover:hover) and (prefers-reduced-motion:no-preference)');
gate.addEventListener('pointermove',e=>{
  if(!parallax.matches || e.pointerType!=='mouse' || lobby.panel()!==gate)return;
  const x=e.clientX/innerWidth-.5,y=e.clientY/innerHeight-.5;
  art.style.transform='translate3d('+(-x*1.5)+'%,'+(-y*1.4)+'%,0)';
},{passive:true});
gate.addEventListener('pointerleave',()=>{art.style.transform='';});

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
performance.mark('menu-ready');
gate.dispatchEvent(new Event('menu-ready'));

const prefs=import('./preferences.js').then(({preferences})=>{
  lobby.prefs=preferences(lobby);
  mountChoices();
  lobby.settings.ready();
  performance.mark('options-ready');
});
const pack=Promise.all([import('./pack.js'),import('./competition.js')]).then(([{PACK},{mountCompetition}])=>{
  teams(PACK);
  if(PACK.catalog) {
    lobby.cup=mountCompetition(lobby,PACK,{side,mode});
    if(requestedCup && !pending)lobby.cup.show(requestedCup);
  } else {
    el('sg-pair').hidden=el('sg-cup').hidden=true;
    el('sg-match').onclick=()=>mode(false);
  }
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
