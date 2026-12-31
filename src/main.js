// Точка входа: собирает сцену, мяч, CRT-пайплайн, управление и игровой цикл.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { PACK } from './pack.js';
import { mountFixtureControls } from './match-report.js';
import { lobby } from './lobby.js';
import { el,spatialFocus,stepFocus } from './menu-ui.js';
import { printPortrait } from './stickers.js';
import { yieldUI } from './warmup.js';
import { pitchData } from './puddles.js';
import { paintFlag } from './telecast.js';
import { Rain } from './rain.js';
import { Winter } from './winter.js';
import { InstantReplay } from './instant-replay.js';
import { Divots } from './divots.js';
import { buildStadium } from './scene.js';
import { Ball } from './ball.js';
import { Broadcast } from './broadcast.js';
import { FrameBlend } from './frame-blend.js';
import { CoverScene } from './cover-scene.js';
import { Coach } from './coach.js';
import { Drill } from './drills.js';
import { Match } from './match.js';
import { Input } from './input.js';
import { CRTPipeline } from './crt.js';
import { screenRect, invalidateScreenRect } from './tvset.js';
import { updateRim } from './rimlight.js';
import { prepareWater } from './reflections.js';
import { BallTrail } from './ball-trail.js';
import { updateEyes } from './gaze.js';
import { updateRainSound, updateCrowd, trackFieldSounds, setFieldVolume, previewField } from './sfx.js';
import { Commentary } from './commentary.js';
import { Voice } from './voice.js';
import { loadCrowd, setCrowdVolume } from './crowd.js';
import { Radar } from './radar.js';
import { pictureSize, sceneSamples, FramePace, FrameRate } from './resolution.js';
import { forceAudio, denyAudio, onAudioUnlock } from './audioctx.js';

await yieldUI();
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil:true }); // ступеньки = стиль PS1
renderer.setPixelRatio(1); // Физический размер буфера уже посчитан в pictureSize.

const roof=lobby.prefs.roof();
const scene=await buildStadium(el('set-light').value,roof);
const stadium=scene.userData.light;
// Заставка зажигает файеры в конструкторе, поэтому проверяем уровень заранее.
const pyro=+el('set-pyro').value/100;
scene.userData.flares?.setLevel(pyro);
scene.userData.confetti?.setLevel(pyro);
lobby.progress('Готовим выход команд',35);
await yieldUI();

const goals = scene.userData.goals;
const ball = new Ball(scene, goals);
await yieldUI();
const broadcast = new Broadcast(scene);
const trail = scene.userData.trail = new BallTrail(scene);
const divots = scene.userData.divots = new Divots(scene,renderer);
ball.pitchDamage=divots.damage;
const rain = scene.userData.rain = new Rain(scene,divots.damage);
const winter = scene.userData.winter = new Winter(scene,renderer);
const input = new Input();
input.suspended=true;
const crt = new CRTPipeline(renderer);
const voice = new Voice(PACK);
const commentary = new Commentary(voice);

const match=new Match(scene,ball,goals,input,PACK.teams);
match.replay.rain=rain;
match.replay.winter=winter;
trackFieldSounds(match.replay);

const camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 16 / 9, 0.5, 400);
// Сразу ставим камеру на позицию ТВ-оператора (lerp в цикле — только для слежения за мячом)
camera.position.set(0, CONFIG.camera.height, CONFIG.camera.distance);
camera.lookAt(0, 1, 0);
if(match) match.switchView=camera;

// --- Жучок телеканала в левом верхнем углу ---
// Картинку назначает ПАК атрибутики: у своей сборки реальный УТ-1, у публичной
// вымышленный УГ-1 (правило лицензионного слоя — брендов в коде нет).
// Пак без логотипа — блок молча не показывается.
const channelLogo = document.getElementById('channel-logo');
if (channelLogo && PACK.textures.channelLogo) {
  channelLogo.addEventListener('load', () => channelLogo.classList.add('show'));
  channelLogo.addEventListener('error', () => {
    console.warn('Не загрузился логотип канала:', PACK.textures.channelLogo);
  });
  channelLogo.src = PACK.textures.channelLogo;
}

const radar=new Radar(el('radar'));
const settingsPanel=el('settings'),album=lobby.album;
const audioTap=el('audio-tap');
let gateOpen=true,audioTimer;

function closeGate(sound) {
  if(!gateOpen)return;
  const drill=lobby.training.pick;
  match.cup=drill?null:lobby.cup?.begin();
  lobby.prefs.mix(sound);
  if(sound) {
    // С геймпада браузер иногда ждёт касания. Подсказка гаснет,
    // только когда ожил общий звуковой контекст.
    audioTimer=setTimeout(()=>{audioTap.hidden=false;},950);
    onAudioUnlock(()=>{clearTimeout(audioTimer);audioTap.hidden=true;});
    forceAudio();
  } else denyAudio();
  gateOpen=false;
  input.clear();
  input.suspended=false;
  el('sound-gate').classList.add('hide');
  document.body.classList.remove('front');
  document.activeElement?.blur();
  el('set-duration').disabled=true;
  lobby.prefs.applyConditions();
  if(drill)lobby.training.begin();
  else if(lobby.series)match.startShootout(true);
  lobby.relayout();
  crt.cut();
  lastFrame=performance.now();
}

audioTap.onclick=forceAudio;
for(const name of ['pointerdown','pointerup','touchstart','touchend'])
  audioTap.addEventListener(name,e=>e.stopPropagation(),{passive:true});
window.addEventListener('keydown',e=>{
  if(e.code==='Space' && !audioTap.hidden && !paused && !lobby.settings.opened()){
    e.stopImmediatePropagation();
    e.preventDefault();
    forceAudio();
  }
},true);

// --- Шкала замаха ---
const powerEl = document.getElementById('power');
const powerFill = document.getElementById('power-fill');
powerEl.style.setProperty('--chip',CONFIG.shot.chip.sweet*100+'%');
const powerPlace = new THREE.Vector3();

// Рисуем фон паузы ещё раз при повороте, смене ракурса или выходе из повтора.
let still=false;
// --- Размер стекла ---
// Считаем от ЭКРАНА ТЕЛЕВИЗОРА, а не от окна: вокруг него теперь корпус
// с панелью ручек, и окно заметно шире кадра (src/tvset.js → screenRect).
let displayDensity;
let cover=null,menuFrame=false,menuEdge=0,coverTime=0,coverWait=0,coverLook='',coverAge=0;
const menuColumn=document.querySelector('.menu-column');
const stillMenu=matchMedia('(prefers-reduced-motion: reduce)');
const pace=new FramePace();
const fpsCounter=el('fps-counter'),fpsValue=el('fps-value'),fpsWorst=el('fps-worst');
let fps=null;
function resetFPS(){
  fps?.reset();
  fpsCounter.hidden=true;
}
function showFPS(enabled){
  resetFPS();
  fps=enabled ? new FrameRate() : null;
}
const keySharp=el('key-sharp');
const resolution=el('set-sharp');
const actualPixels=el('actual-pixels');
const gl=renderer.getContext();
const pixelLimit=Math.min(renderer.capabilities.maxTextureSize,
  gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
function resize() {
  still=false;
  displayDensity=window.devicePixelRatio||1;
  const r = screenRect();
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  const height=Number(resolution.value);
  const measure=lines=>pictureSize(r.width,r.height,{
    height:lines,density:displayDensity,touch:input.touch.enabled,limit:pixelLimit,
    limited:!height && pace.limited,scale:pace.scale,
  });
  let pixels=measure(height);
  // Под меню хватает площади кадра 1080p. Размер вывода не меняем.
  const menuLines=Math.round(CONFIG.cover.height*Math.sqrt(16/9*h/w));
  if(gateOpen)menuEdge=(menuColumn.getBoundingClientRect().right-r.left)/w;
  if(menuFrame && pixels.h>menuLines){
    const {outW,outH}=pixels;
    pixels={...measure(menuLines),outW,outH};
  }
  if(canvas.width!==pixels.outW || canvas.height!==pixels.outH)
    renderer.setSize(pixels.outW,pixels.outH,false);
  camera.aspect = w / h;
  match?.frameLineups(camera.aspect);
  broadcast.resize(w,h);
  camera.updateProjectionMatrix();
  crt.resize(w,h,pixels);
  crt.smooth(sceneSamples(pixels.h,input.touch.enabled,!height && pace.limited));
  // Вспышки трибун и мошкара используют размер кадра, а кнопки — размер окна.
  scene.userData.flashes?.setRenderHeight(pixels.h);
  scene.userData.midges?.setRenderHeight(pixels.h);
  scene.userData.shadows?.night.resize(pixels.h);
  keySharp.querySelector('b').textContent=height===2160?'4K':height?height+'p':'АВТО';
  const sceneSize=pixels.w+' × '+pixels.h;
  const output=gl.drawingBufferWidth+' × '+gl.drawingBufferHeight;
  const signal=crt.scaleSignal?' · ТВ '+crt.signal.width+' × '+crt.signal.height:'';
  actualPixels.textContent=sceneSize===output?'Кадр '+sceneSize:'Сцена '+sceneSize+signal+'\nВывод '+output;
  keySharp.title=actualPixels.textContent.replace('\n',' · ');
}
// screenRect кэширует прямоугольник и сбрасывает кэш по своему слушателю
// resize; наш обработчик обязан идти ПОСЛЕ него, иначе прочитаем старый размер.
window.addEventListener('resize', () => requestAnimationFrame(resize));
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
// У Safari в том числе при запуске с экрана «Домой» размеры CSS
// и физического окна могут разойтись на несколько кадров при повороте.
if(window.ResizeObserver) {
  const screenObserver=new ResizeObserver(()=>{
    invalidateScreenRect();
    resize();
    input.touch.layout.apply();
  });
  screenObserver.observe(document.getElementById('tv-screen'));
}
resize();

// --- Потеря WebGL-контекста (грабля iOS — см. База-знаний) ---
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  console.warn('WebGL-контекст потерян — ждём восстановления');
});

// --- Игровой цикл ---
const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3(0, 1, 0);
const camLookTarget = new THREE.Vector3();
let lastFrame=performance.now(), stadiumTime=0, accumulator=0;
const playStep=1/60;
const motion = match ? new FrameBlend(match) : null;
const board=document.getElementById('scoreboard');
const pauseCard=document.getElementById('pause-card');
const review=match ? new InstantReplay(match,crt,stepFocus) : null;
let paused=false, startWasDown=false, againWasDown=false, lastInterval=false;
// Под рукой именно те кнопки, с которых поставили матч на паузу.
const fixtureControls=mountFixtureControls(match,pauseCard,stepFocus,home);
const menuPad=lobby.pad;
const pauseSheet=pauseCard.querySelector('.pause-sheet'),leave=el('leave-game');
for(const [i,id] of ['home','away'].entries()){
  const team=match.teams[i].data;
  paintFlag(el('ps-'+id+'-mark'),team);
  el('ps-'+id).textContent=team.name;
}

function confirmExit(show) {
  pauseSheet.hidden=show;
  leave.hidden=!show;
  el(show?'leave-back':'pause-exit').focus({preventScroll:true});
}
el('pause-exit').onclick=()=>match.drill?home():confirmExit(true);
el('pause-again').onclick=()=>{
  togglePause();
  lobby.training.again();
};
el('leave-back').onclick=()=>confirmExit(false);
el('leave-confirm').onclick=home;

function home() {
  if(gateOpen)return;
  gateOpen=true;
  if(pace.limited) { pace.reset(); resize(); } else pace.reset();
  clearTimeout(audioTimer);
  audioTap.hidden=true;
  commentary.reset();
  denyAudio();
  input.clear();
  input.suspended=true;
  paused=false;
  pauseCard.hidden=leave.hidden=skipIntro.hidden=true;
  pauseSheet.hidden=false;
  document.body.classList.remove('paused','pad-edit');
  document.body.classList.add('front');
  el('sound-gate').classList.remove('hide');
  el('set-duration').disabled=false;
  lobby.prefs.unmix();
  const cup=match.cup;
  match.cup=null;
  match.returnToCover();
  camInit=false;
  accumulator=0;
  lobby.guideTopic=lobby.series?'set':'attack';
  lobby.relayout();
  // Зритель на время упражнения играл сам.
  if(lobby.training.home())match.chooseTeam(lobby.side);
  else el('sg-yes').focus({preventScroll:true});
  cup?.home();
}

function tryAgain() {
  if(match.drill && !gateOpen && !paused && !lobby.settings.opened())lobby.training.again();
}
function togglePause() {
  if(!leave.hidden)return confirmExit(false);
  if(review.active)return review.close();
  if(fixtureControls.plan.opened())return fixtureControls.plan.close(true);
  if(gateOpen || album.open || match.interval || match.drill?.result || lobby.settings.opened())return;
  if(match.hud.statsCard.classList.contains('show'))return el('report-next').click();
  document.body.classList.remove('pad-edit');
  if(!paused) {
    review.button.hidden=!review.available;
    el('pause-clock').textContent=match.drill?'Тренировка':match.shootout?'Серия пенальти':
      match.fixture.period+'-й тайм  ·  '+match.hud.time.textContent;
    el('ps-score').textContent=(match.shootout?.series.score || match.score).join(' : ');
    fixtureControls.brief();
    match.shootout?.view.cancel();
    lobby.guideTopic=match.shootout || match.restart ? 'set' :
      match.possession && match.possession!==match.humanTeam ? 'defend' : 'attack';
  }
  commentary.quiet();
  paused=!paused;
  input.suspended=paused;
  document.body.classList.toggle('paused',paused);
  pauseCard.hidden=!paused;
  if(paused)el('pause-resume').focus({preventScroll:true});
  else document.activeElement?.blur();
  input.clear();
}
document.getElementById('touch-pause').addEventListener('click', () => togglePause('touch'));
// Касание титра действует как первый ПАС. Оно не попадает в стик
// и не ставит второй удар в очередь при смене плана.
document.getElementById('lineups-skip').addEventListener('click', () => {
  if (match?.showingLineups && !gateOpen && !paused && !settingsPanel.classList.contains('show'))
    match.skipLineups = true;
});
const skipIntro=el('intro-skip');
skipIntro.onclick=()=>{ if(!skipIntro.hidden)match.skipLineups=true; };
document.getElementById('touch-edit').addEventListener('click', e => {
  e.stopPropagation();
  document.body.classList.add('pad-edit');
  input.touch.layout.apply();
});
document.getElementById('pad-done').addEventListener('click', () => {
  document.body.classList.remove('pad-edit');
});
board.addEventListener('pointerdown',e=>e.stopPropagation());
board.addEventListener('click',togglePause);
pauseCard.addEventListener('pointerdown',e=>e.stopPropagation());
document.getElementById('pause-resume').addEventListener('click',togglePause);
window.addEventListener('keydown',e=>{
  if(document.body.classList.contains('pad-edit')) {
    if(e.key==='Escape'){e.preventDefault();el('pad-done').click();}
    return;
  }
  if(e.key==='Escape'||e.code==='KeyP') {
    e.stopImmediatePropagation();
    e.preventDefault();
    if(!e.repeat)togglePause();
    return;
  }
  if(!paused && !e.repeat && !skipIntro.hidden && (e.key===' '||e.key==='Enter'))return skipIntro.click();
  if(e.code==='KeyT' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey)tryAgain();
  if(!paused || pauseCard.hidden || e.ctrlKey || e.metaKey || e.altKey)return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const back=el(leave.hidden?'pause-resume':'leave-back');
  if(e.key==='Tab')stepFocus(pauseCard,e.shiftKey);
  else if(e.key.startsWith('Arrow'))spatialFocus(pauseCard,e.key,back);
  else if(!e.repeat && (e.key==='Enter'||e.key===' ')){
    (pauseCard.contains(document.activeElement)?document.activeElement:back).click();
  }
},true);
document.addEventListener('visibilitychange',()=>{
  resetFPS();
  lastFrame=performance.now();
  if(document.hidden) commentary.quiet();
  if(document.hidden && !paused && match?.state==='play') togglePause();
});

// Сглаженные позиция и скорость мяча ДЛЯ КАМЕРЫ (фидбек Олега 22.07: «дёрганная»).
// Сырые ball.pos/ball.vel скачут на каждом касании/отскоке — камера рвала кадр.
// Низкочастотный фильтр даёт плавную цель слежения и упреждения.
const camBallPos = new THREE.Vector3();
const camBallVel = new THREE.Vector3();
let camInit = false;

// Ловля монтажных склеек для ТВ-прохода (см. конец frame()).
// 4 м за кадр камера в игре не проходит никогда: доводка идёт долей от 60 Гц,
// а цель отстоит от неё на единицы метров. Поворот на 25° (косинус 0.906) —
// тоже заведомо больше, чем даёт панорама за живым мячом.
const CUT_DIST = 4;
const CUT_DOT = 0.906;
const prevCamPos = new THREE.Vector3(0, CONFIG.camera.height, CONFIG.camera.distance);
const prevCamDir = new THREE.Vector3(0, 0, -1);
const camDir = new THREE.Vector3();
let lastIntro=null;
let lastFilm=null;
let lastSegment=null;

// Плавная кривая 0..1 для выхода из ТВ-заставки (копия smooth01 из match.js)
function smooth01(t) {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
}

function frame() {
  // При переносе окна между мониторами размер в CSS может остаться
  // прежним. В Chrome даже событие matchMedia иногда ждёт resize.
  if(displayDensity!==(window.devicePixelRatio||1))resize();
  const now=performance.now();
  let dt=Math.max(0,Math.min(.1,(now-lastFrame)/1000));
  lastFrame=now;
  const pad=Array.from(navigator.getGamepads?.() || []).find(p=>p?.connected);
  const reviewing=review?.active;
  review?.pad(pad,dt);
  menuPad(pad,dt,reviewing);
  const startDown=!!pad?.buttons?.[9]?.pressed;
  if(startDown && !startWasDown && document.getElementById('screen-help').hidden) togglePause('pad');
  startWasDown=startDown;
  // Повторить упражнение: Select на геймпаде, T на клавиатуре.
  const againDown=!!pad?.buttons?.[8]?.pressed;
  if(againDown && !againWasDown)tryAgain();
  againWasDown=againDown;
  const stopped=gateOpen || paused || review?.active || match?.drill?.result || settingsPanel.classList.contains('show');
  if(stopped!==input.suspended) { input.clear(); input.suspended=stopped; }
  const countFPS=fps && !stopped && !document.hidden && !match.interval;
  if(!countFPS && fps?.start!=null)resetFPS();
  // Полный размер кадра в меню нужен только показу картинки в настройках.
  // Остальные разделы буферы не пересоздают.
  if(menuFrame!==(gateOpen && !previewing())){
    menuFrame=!menuFrame;
    resize();
  }
  // На главном экране стадион живёт под меню. Под листом настроек стоит
  // последний кадр, в других разделах стадиона не видно.
  const onCover=gateOpen && lobby.scene;
  const backdrop=gateOpen && lobby.settings.opened() && !previewing();
  const livePicture=onCover || backdrop || previewing();
  if(gateOpen && !livePicture) {
    still=false;
    requestAnimationFrame(frame);
    return;
  }
  if(onCover || backdrop) {
    // Меню хватает 30 кадров, планшет остаётся холодным. Неподвижный кадр
    // рисуем после смены условий и ещё дважды следом. Форма и карты погоды
    // иногда доезжают позже него.
    coverWait+=dt;
    const frozen=backdrop || stillMenu.matches;
    const state=['light','weather','sky','shade','roof','kit','wear','pitch-pattern']
      .map(id=>el('set-'+id).value).join()+canvas.width+'x'+canvas.height+backdrop;
    if(state!==coverLook){coverLook=state;coverAge=0;}
    if(coverWait<(frozen && coverAge ? 1 : 1/CONFIG.cover.rate-.004) || frozen && coverAge>2) {
      requestAnimationFrame(frame);
      return;
    }
    dt=Math.min(.1,coverWait);
    coverWait=0;
    coverAge++;
    if(!frozen)coverTime+=dt;
  }
  // Выход в меню не останавливает опрос геймпада. С тяжёлого кадра в паузе
  // оставляем снимок, пока не нужен показ стадиона, картинки или повтора.
  const freeze=stopped && !livePicture && !review?.active;
  const monitoring=stopped && lobby.settings.opened() && settingsPanel.dataset.view==='sound';
  if(freeze) {
    updateCrowd(0,!monitoring);
    updateRainSound(CONFIG.weather.wet,!monitoring);
    if(still) {
      requestAnimationFrame(frame);
      return;
    }
  }
  // Время меню, загрузки, паузы и крупных планов не характеризует игру.
  // Возвращаем чёткость, пока мяч не в игре: смена буферов даёт один длинный кадр.
  if(!stopped && !document.hidden && resolution.value==='0') {
    if(match.state==='play' && !match.inCut) { if(pace.sample(dt))resize(); }
    else if(pace.rise && match.state!=='replay' && match.state!=='celebration' && pace.raise())resize();
  }
  still=freeze;
  stadiumTime+=dt;
  const t=stadiumTime;
  // Матч всегда получает равные шаги, в точности как автосимуляция.
  // На медленном кадре догоняем часы, после смены вкладки пауза.
  accumulator=stopped?0:accumulator+dt*CONFIG.gameSpeed;
  while(accumulator>=playStep) {
    accumulator-=playStep;
    if (accumulator < playStep) motion?.capture();
    input.update(playStep);
    if (match) {
      match.update(playStep);
      divots.step(match);
      rain.step(match);
    }
    if (match?.state!=='replay' && match?.state!=='celebration' && !match?.interval && !match?.inCut) {
      const event=ball.update(playStep);
      if(match) rain.bounce(match);
      goals.update(playStep,match?.allPlayers);
      if (event==='goal' && match) match.onGoal();
    }
    if (match) {
      winter.step(match);
      if(match.drill) {
        match.drill.step(playStep);
        if(match.drill?.spec.once)commentary.step(match,playStep);
      } else {
        commentary.step(match,playStep);
        coach.step(match,playStep);
      }
    }
  }
  if(match?.drill)lobby.training.tick(stopped?0:dt);
  // Заставку можно пропустить целиком. Перед первым касанием кнопки нет,
  // там ждут паса.
  const film=!gateOpen && match.state==='intro' && match.introPhase!=='wait';
  if(skipIntro.hidden===film)skipIntro.hidden=!film;
  // Атмосфера: веер теней ставится ПОСЛЕ движения игроков, вспышки живут сами
  if (scene.userData.flashes) scene.userData.flashes.update(dt);
  if (scene.userData.flares) scene.userData.flares.update(dt);
  if (stadium.flood>0) scene.userData.midges.update(dt);
  // Флажки полощет ВЕТЕР, а ветер — это стадион, а не футбол: время реальное,
  // как у дыма и волны в футболках. Толчки от игроков приходят событиями.
  if (scene.userData.corners) {
    scene.userData.corners.update(dt, match ? match.allPlayers : null, ball);
  }
  if (scene.userData.wave) scene.userData.wave.update(dt);
  if (scene.userData.confetti) scene.userData.confetti.update(dt);
  // Вираж поёт по РЕАЛЬНОМУ времени: темп игры к дудкам и барабану
  // отношения не имеет — это та же трибуна, что и волна с дымом
  // Пока настраиваем баланс, нужен тот же уровень трибун, что в игре.
  // Часы фанатского сектора при этом остаются на паузе.
  if(!freeze) {
    updateCrowd(stopped ? 0 : dt,stopped);
    updateRainSound(CONFIG.weather.wet,stopped);
  }
  // Адрес передачи выбираем по текущему состоянию игры до подмены поз.
  const preview=match?.passPreview();
  const asked=!stopped && match?.state==='play' && match.humanTeam?.request;
  const receiver=preview?.mate || match?.switchTarget(input.switchPreview) ||
    (asked && !input.strikeCommitted ? asked.p : null);
  broadcast.aimPass(stopped || review?.active ? null : preview);
  if (stopped && motion) motion.state = null;
  try {
    if(review?.active) {
      review.show(camera,camLook,dt);
      stadium.update(dt,match);
      review.refresh();
      drawStadium(t,null,true,null,review.view);
    } else if(onCover || backdrop) {
      stadium.update(dt,match);
      cover.show(camera,camLook,coverTime,crt,stadium,menuEdge,backdrop);
      drawStadium(t,null,true,null,cover);
      el('sound-gate').classList.add('live');
    } else {
      if (!gateOpen && match?.showingLineups) motion.lineUp();
      else motion?.show(accumulator / playStep);
      stadium.update(dt,match);
      drawFrame(dt, t, receiver, stopped ? null : preview);
    }
  } finally {
    broadcast.restoreVisibility();
    review?.restore();
    cover?.restore(camera,crt);
    motion?.restore();
  }
  if(countFPS){
    const rate=fps.sample(now);
    if(rate!==null){
      fpsValue.textContent=String(rate.fps);
      fpsWorst.textContent=rate.worst+' мс';
      fpsCounter.hidden=false;
    }
  }
  requestAnimationFrame(frame);
}

function drawFrame(dt, t, receiver, preview) {
  radar.draw(match, dt, preview); // мини-карта: 23 точки на 2D-canvas, цена — ноль

  // Шкала замаха видна, пока держится любая кнопка действия.
  // Больше 100% — красная зона: передержка, исполнение уйдёт сильнее задуманного.
  if (input.charging) {
    powerEl.style.display = 'block';
    powerFill.style.width = `${Math.min(input.chargeLevel, 1) * 100}%`;
    powerFill.classList.toggle('over', input.chargeLevel > 1);
    powerEl.classList.toggle('lob',!!(input.through.held && input.through.mod && !input.pass.held &&
      match?.state==='play' && (!match.controlled?.isKeeper || match.controlled.atFeet) && !match.controlled?.aerialStrike));
    powerEl.classList.toggle('chip',!!(input.shot.held && input.shot.mod && match?.state==='play' &&
      (!match.controlled?.isKeeper || match.controlled.atFeet) && !match.controlled?.aerialStrike));
  } else {
    powerEl.style.display = 'none';
  }

  // ТВ-камера «живой оператор» (дух «Как обычно» из FC 25/26, 22.07.2026):
  // стоит на боковой линии, провожает мяч по X и глубине, панорама УПРЕЖДАЕТ
  // полёт мяча, а скорость доводки растёт с темпом эпизода. Подлёты: к дальней
  // бровке (дальний игрок не мельчает) и в финальную треть (атака крупнее).
  const C = CONFIG.camera;

  // Низкочастотный фильтр позиции и скорости мяча: убирает дрожь от касаний
  // и отскоков, из-за которой камера дёргалась (фидбек Олега 22.07).
  const rc = match?.replay?.cam || match?.celebration?.cam || match?.inCut || match?.shootout?.view.camera(camera.aspect);
  // После повтора мяч уже в центре. Сбрасываем также накопленное
  // упреждение, иначе камера пролетает полполя от места гола.
  const backToGame = (lastFilm && !rc) || (lastInterval && !match?.interval);
  lastInterval = !!match?.interval;
  if (!camInit || backToGame) {
    camBallPos.copy(ball.mesh.position);
    camBallVel.copy(ball.vel);
    camInit = true;
  } else {
    // Одна и та же инерция при 30, 60 и 120 кадрах в секунду.
    const posK = 1 - Math.pow(1 - Math.min(1,C.followSmooth/60),dt*60);
    const velK = 1 - Math.pow(1 - Math.min(1,C.leadSmooth/60),dt*60);
    camBallPos.x += (ball.mesh.position.x - camBallPos.x) * posK;
    camBallPos.z += (ball.mesh.position.z - camBallPos.z) * posK;
    camBallVel.x += (ball.vel.x - camBallVel.x) * velK;
    camBallVel.z += (ball.vel.z - camBallVel.z) * velK;
  }
  const bx = camBallPos.x;
  const bz = camBallPos.z;
  const ballSpeed = Math.hypot(camBallVel.x, camBallVel.z);
  // Упреждение: фокус-точка смещена туда, куда мяч летит (по сглаженной скорости)
  const leadX = Math.max(-C.leadMax, Math.min(C.leadMax, camBallVel.x * C.lead));
  const leadZ = Math.max(-C.leadMax * 0.6, Math.min(C.leadMax * 0.6, camBallVel.z * C.lead * 0.6));
  const fx = bx + leadX;
  const fz = bz + leadZ;
  // Приоритет камер: повтор → празднование → ТВ-заставка → живая ТВ-камера.
  // У повтора и празднования камеры свои и уже плавные, поэтому обычное
  // сглаживание тут только смазало бы кадр.
  const ic = match && match.introCam;
  const cutscene=!!rc || !!ic;
  const previousFov = camera.fov;
  broadcast.target(match,camera,camLook,camPos,camLookTarget,fx,fz,cutscene,ballSpeed,dt,bx,bz);
  if (gateOpen && match?.state==='intro') {
    // Дальний план со стороны верхнего сектора. Свет виден ещё до свистка.
    if (broadcast.mode==='aerial') camera.position.set(-2+1.1*Math.sin(t*.09),C.tele.aerial,6.5);
    else camera.position.set(22+2*Math.sin(t*.09),31,52);
    camLook.set(-2,0,3);
  } else if (rc) {
    const view = motion.camera(rc, CUT_DIST);
    if (rc === match?.celebration.cam && view.mix < 1) {
      match.celebration.blendCamera(camera,camLook,view,previousFov);
    } else {
      camera.position.copy(view.pos);
      camLook.copy(view.look);
    }
  } else if (ic) {
    const view = motion.camera(ic, CUT_DIST);
    const k = smooth01(view.mix);
    camera.position.lerpVectors(camPos, view.pos, k);
    camLook.lerpVectors(camLookTarget, view.look, k);
  } else if (broadcast.stand || backToGame || (lastIntro && !lastIntro.fading)) {
    // У «Трибуны» уже сглажены углы. Повторная доводка запоздает за пасом.
    camera.position.copy(camPos);
    camLook.copy(camLookTarget);
  } else {
    // Быстрый эпизод (прострел, дальний перевод) — камера живее, штиль — плавнее
    const follow = C.lerp + (C.lerpFast - C.lerp) * Math.min(1, ballSpeed / C.speedRef);
    const kCam = 1 - Math.pow(1 - Math.min(1,follow),dt*60);
    camera.position.lerp(camPos, kCam);
    camLook.lerp(camLookTarget, kCam);
  }
  camera.lookAt(camLook);
  drawStadium(t,receiver,cutscene,ic,rc);
}

function drawStadium(t,receiver,cutscene,ic,rc) {
  // Мачты в пространство вида — ПОСЛЕ lookAt, иначе кайма отстанет на кадр и
  // на облёте камеры повтора будет «плавать». Четыре вектора на всю сцену,
  // а не на игрока: сам контровик считается в шейдере (src/rimlight.js).
  camera.updateMatrixWorld();
  broadcast.finish(match,camera,camLook,ball,cutscene || !!broadcast.last,receiver);
  if (match?.shootout && !review.active) match.shootout.view.draw(camera);
  // Сила видна там же, где игрок принимает решение. У ближней бровки
  // поднимаем шкалу над головой, оставляя середину под мини-карту.
  if (input.charging && match?.controlled) {
    const p=match.controlled.group.position;
    powerPlace.copy(p).project(camera);
    const x=50+50*powerPlace.x;
    let y=50-50*powerPlace.y+2.8;
    if (y>92 || (Math.abs(x-50)<15 && y>76)) {
      powerPlace.set(p.x,p.y+2.85,p.z).project(camera);
      y=50-50*powerPlace.y-1;
    }
    powerEl.style.left=Math.max(13,Math.min(87,x))+'%';
    powerEl.style.top=Math.max(11,Math.min(91,y))+'%';
  }
  // Под высоким мячом остаётся одно пятно по лучу солнца. При контакте
  // добавляется мягкое затемнение непосредственно под кожей мяча.
  ball.updateShadow(stadium.sun);
  if (match) {
    const r=match.replay;
    divots.show(r.playing ? r.playTime : r.elapsed,camera,crt.height);
    match.officials.flags.update(divots.time.value);
    match.discipline.draw(review.active);
    match.changes.draw(review.active);
    scene.userData.cameraCrew.update(ball.mesh.position,divots.time.value);
    scene.userData.scoreboard.update(match,t);
    scene.userData.flashes.show(divots.time.value);
    trail.update(ball,divots.time.value,r.playing || review?.active);
    scene.userData.supporters.update(camera,match,divots.time.value,crt.height);
    const tape=review?.active ? review.r : r;
    rain.update(camera,crt.height,divots.time.value,gateOpen ? t : null,tape.showers);
    winter.update(camera,crt.height,divots.time.value,gateOpen ? t : null,tape.tracks);
  }
  scene.userData.grass.update(camera,crt.height,match);
  updateRim(camera,stadium.sun);
  scene.userData.shadows.update(camera,stadium.sun,ball);
  if(match) updateEyes(match,camera);

  // СКЛЕЙКА. У ТВ-прохода есть буфер истории (послесвечение люминофора и
  // чересстрочность), и на монтажном стыке — смене ракурса повтора, старте
  // празднования, прыжке на стандарт — он потянул бы старый план через новый
  // наплывом. Ловим прыжок здесь, по самой камере, а не расставляем вызовы по
  // match.js и replay.js: так ни один будущий ракурс не забудут подключить.
  // Порог с запасом: в игре камера едет доводкой и за кадр проходит меньше
  // метра, повтор же прыгает на десятки.
  // Направление считаем ДО проверки, а не внутри неё: при `||` короткое
  // замыкание пропустило бы getWorldDirection на кадре, где сработал порог по
  // расстоянию, и в prevCamDir уехало бы позавчерашнее значение.
  camera.getWorldDirection(camDir);
  const jump = camera.position.distanceToSquared(prevCamPos) > CUT_DIST * CUT_DIST
    || camDir.dot(prevCamDir) < CUT_DOT;
  const segment=match?.replay?.seg ?? null;
  if (jump || lastIntro!==ic || lastFilm!==rc || lastSegment!==segment) crt.cut();
  lastSegment=segment;
  lastIntro=ic;
  lastFilm=rc;
  prevCamPos.copy(camera.position);
  prevCamDir.copy(camDir);

  broadcast.cull(camera,scene.userData.shadows.casters);
  if (NO_CRT) renderer.render(scene, camera);
  else crt.render(scene, camera, t, cutscene ? camera.position.distanceTo(camLook) : 0,
    cutscene ? null : ball.mesh.position);
}

// Отладка: ?nocrt в адресе — рендер без CRT-прохода
const NO_CRT = location.search.includes('nocrt');

function previewing() {
  return lobby.settings.opened() && ['stadium','picture'].includes(settingsPanel.dataset.view);
}
lobby.relayout=()=>{
  invalidateScreenRect();
  resize();
  input.touch.layout.apply();
};
lobby.lost=()=>{
  if(!paused && !review.active && !gateOpen && !album.open && !match.interval &&
    !match.hud.statsCard.classList.contains('show'))togglePause();
};
lobby.quiet=()=>commentary.quiet();
lobby.fixture={
  panel:()=>lobby.training.panel() || fixtureControls.panel(),
  choose(root,key){return lobby.training.panel()?lobby.training.choose(key):fixtureControls.choose(root,key);},
};
lobby.review=review;
lobby.input=input;
input.menuButton=lobby.button;
lobby.game={
  input,renderer,match,scene,roof,radar,broadcast,crt,showFPS,
  volume(name,v){
    if(name==='voice') {
      voice.setVolume(v);
      if(!v)commentary.quiet();
    } else if(name==='crowd')setCrowdVolume(v);
    else setFieldVolume(name==='ref'?'referee':'volume',v);
  },
  preview(name){
    if(name==='voice')voice.preview();
    else if(name!=='crowd')previewField(name);
  },
};
lobby.training.attach({
  match,Drill,home,
  // Новая расстановка — новый план. Доводка со старого места читалась бы
  // как рывок камеры через полполя.
  cut(){
    camInit=false;
    broadcast.stand=null;
    broadcast.newAngle=true;
  },
  resume(){input.clear();},
  // Счётчики ударов и сейвов у комментатора догоняют матч молча.
  quiet(){
    commentary.step(match,0);
    commentary.quiet();
  },
});
match.suggest=()=>lobby.training.suggest(match);
el('report-drill').onclick=e=>{
  home();
  // Таблица турнира уже сохранила результат, откроется с обложки.
  lobby.cup?.view.close();
  lobby.training.launch(e.currentTarget.value);
};
lobby.prefs.connect();
match.chooseTeam(lobby.side);
album.attach(lobby.game,printPortrait);

const refs=[match.officials.referee,...match.officials.lines].map(ref=>ref.body);
const squad=match.allPlayers;
let done=0;
lobby.progress('Готовим игроков',40);
await yieldUI();
pitchData();
await Promise.all([...squad,...refs].map(async p=>{
  await p.modelReady;
  if(!p.steps)throw Error('Не удалось собрать модель игрока');
  await p.kitMesh?.material.map.userData.printed;
  if(squad.includes(p)){
    done++;
    if(done%2===0)lobby.progress('Игроки  ·  '+done+' из '+squad.length,40+50*done/squad.length);
  }
}));
loadCrowd();
lobby.progress('Включаем трансляцию',92);
await yieldUI();
// Первый настоящий кадр и подготовка шейдеров до перехода с обложки.
stadium.update(0,match);
renderer.setRenderTarget(crt.target);
scene.userData.shadows.solar.figures.warm(match.roster.find(p=>p.kitMesh && p.hair?.cap) || match.roster[0]);
const shaders=renderer.compileAsync(scene,camera);
renderer.setRenderTarget(null);
await shaders;
await yieldUI();
// Карты формы и лиц отправляем заранее по одной. Иначе часть из них
// приезжала бы на видеокарту в тот кадр, когда игрок впервые входит в план.
for(const {body} of [...match.roster.map(body=>({body})),match.officials.referee,...match.officials.lines]) {
  for(const mesh of [body.kitMesh,body.faceMesh]) {
    const map=mesh?.material.map;
    if(map?.image && map.version>0)renderer.initTexture(map);
  }
  await yieldUI();
}
await prepareWater(renderer,camera,scene,yieldUI);
cover=new CoverScene(match);
const coach=new Coach(lobby);
drawFrame(0,0,null,null);
broadcast.restoreVisibility();
document.body.classList.add('stadium-ready');
await yieldUI();
window.DBG = { scene, camera, camLook, ball, input, crt, renderer, goals, CONFIG, match, PACK, radar, broadcast, commentary, review, coach };
lobby.ready(closeGate);
lastFrame=performance.now();
frame();
