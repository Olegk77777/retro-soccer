// Точка входа: собирает сцену, мяч, CRT-пайплайн, управление и игровой цикл.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { displayChoice, pictureSize } from './resolution.js';
import { PACK } from './pack.js';
import { mountFixtureControls } from './match-report.js';
import { mountDisplay } from './display.js';
import { mountMenuPad } from './menu-pad.js';
import { mountAlbum, stepFocus } from './album.js';
import { Rain } from './rain.js';
import { Winter } from './winter.js';
import { chooseConditions, randomConditions } from './conditions.js';
import { InstantReplay } from './instant-replay.js';
import { Divots } from './divots.js';
import { lightingChoice } from './daylight.js';
import { buildStadium } from './scene.js';
import { Ball } from './ball.js';
import { Broadcast } from './broadcast.js';
import { FrameBlend } from './frame-blend.js';
import { Match } from './match.js';
import { Input } from './input.js';
import { CRTPipeline } from './crt.js';
import { Knob, screenRect, invalidateScreenRect } from './tvset.js';
import { updateRim } from './rimlight.js';
import { updateEyes } from './gaze.js';
import { updateRainSound, updateCrowd, trackFieldSounds, setFieldVolume, previewField } from './sfx.js';
import { Commentary } from './commentary.js';
import { Voice } from './voice.js';
import { loadCrowd, setCrowdVolume } from './crowd.js';
import { Radar } from './radar.js';
import { forceAudio, denyAudio, onAudioUnlock } from './audioctx.js';
import {
  LEVELS, DEFAULT_LEVEL, applyDifficulty, askedLevel, currentLevel,
} from './difficulty.js';

// Стенд модели тоже импортирует Player. Банк трибун нужен только матчу.
loadCrowd();

const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil:true }); // ступеньки = стиль PS1
renderer.setPixelRatio(1); // Физический размер буфера уже посчитан в pictureSize.

const viewOptions = new URLSearchParams(location.search);
const requestedLight = viewOptions.get('light');
const skySelect=document.getElementById('set-sky'), roofSelect=document.getElementById('set-roof');
const roofs=await fetch('./data/stadiums.json?v=fall125')
  .then(r=>r.json()).catch(()=>({arc:{...CONFIG.atmosphere.roof,label:'АРКА'}}));
for(const [id,profile] of Object.entries(roofs))roofSelect.add(new Option(profile.label,id));
loadOption(roofSelect,'roof');
loadOption(skySelect,'sky');
const scene=buildStadium(lightingChoice(requestedLight,localStorage.getItem('f98.light')),roofs[roofSelect.value]);

// Уровень пиротехники читаем ЗДЕСЬ, а не вместе с остальными настройками
// ниже: заставка матча зажигает файеры прямо в конструкторе Match, который
// создаётся через десяток строк. Прочитай позже — и «выкл» успеет только
// погасить уже зажжённое, вместе с прозвучавшим шипением.
// Number(null) === 0, а 0 — это законное значение «выкл», поэтому проверять
// надо СЫРУЮ строку. Ровно на этом уже горел износ газона: пустой
// localStorage читался как выбранный ноль.
const savedPyroRaw = localStorage.getItem('f98.pyro');
const savedPyro = Number(savedPyroRaw);
const pyroLevel = (savedPyroRaw !== null && Number.isFinite(savedPyro)
  && savedPyro >= 0 && savedPyro <= 150) ? savedPyro : 100;
if (scene.userData.flares) scene.userData.flares.setLevel(pyroLevel / 100);
if (scene.userData.confetti) scene.userData.confetti.setLevel(pyroLevel / 100);

// УРОВЕНЬ СЛОЖНОСТИ читаем тоже ДО создания матча. Технически он мог бы
// применяться и позже (CONFIG нигде не кэшируется — и AI, и вратарь, и физика
// берут поля внутри методов на каждом кадре), но расстановка снимается в
// конструкторе Match, а заставка идёт уже по выбранному уровню. Это бесплатно
// и снимает целый класс будущих «а это поле, оказывается, читалось раньше».
// Ключ хранит СТРОКОВЫЙ id, а не индекс: Number(null) === 0, и уровень с
// индексом 0 был бы неотличим от «ключа нет» (эта грабля в проекте уже дважды
// стреляла — износ газона и пиротехника).
const savedLevel = localStorage.getItem('f98.difficulty');
applyDifficulty(askedLevel() ||
  (LEVELS.some((l) => l.id === savedLevel) ? savedLevel : DEFAULT_LEVEL));

const goals = scene.userData.goals;
const ball = new Ball(scene, goals);
const broadcast = new Broadcast(scene);
const divots = scene.userData.divots = new Divots(scene,renderer);
const rain = scene.userData.rain = new Rain(scene,divots.damage);
const winter = scene.userData.winter = new Winter(scene,renderer);
const input = new Input();
const crt = new CRTPipeline(renderer);
const voice = new Voice(PACK);
const commentary = new Commentary(voice);

// Матч 11×11: команды приходят из пака атрибутики (см. src/pack.js).
// Пак уже загружен к этому моменту — модуль ждёт его на верхнем уровне.
let match = null;
if (PACK.teams) {
  match = new Match(scene, ball, goals, input, PACK.teams);
  match.replay.rain=rain;
  match.replay.winter=winter;
  trackFieldSounds(match.replay);
} else {
  console.error('Пак без составов: матч не запущен.');
}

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

// ===== Панель телевизора =====
// Настройки картинки живут на КОРПУСЕ, а не в меню: канал, яркость, контраст
// и цвет — аналоговые ручки, чёткость и износ газона — клавиши. В меню
// осталось только то, чего на телевизоре 98-го быть не могло (геймплей,
// камера, справочник управления).

const remember = (key, value) => {
  try { localStorage.setItem(key, String(value)); } catch (e) { /* приватный режим */ }
};

// Разовая ссылка может показать другой ракурс и экипировку. Личный
// выбор меняется только при ручном переключении в самой игре.
function loadOption(select,name) {
  const valid=value=>[...select.options].some(o=>o.value===value);
  const id=[viewOptions.get(name),localStorage.getItem('f98.'+name)].find(valid);
  if(id!=null) select.value=id;
}
function saveOption(name,value) {
  remember('f98.'+name,value);
  if (!viewOptions.has(name)) return;
  viewOptions.delete(name);
  const url=new URL(location.href);
  url.searchParams.delete(name);
  history.replaceState(history.state,'',url);
}

// В заставке сразу видны все варианты света. В настройках матч на паузе,
// поэтому смена времени не съедает разбег и не прерывает передачу.
const stadium=scene.userData.light;
stadium.skyMode=skySelect.value;
roofSelect.addEventListener('change',()=>{
  scene.userData.setRoof(roofs[roofSelect.value]);
  saveOption('roof',roofSelect.value);
  crt.cut();
});
skySelect.addEventListener('change',()=>{
  stadium.skyMode=skySelect.value;
  saveOption('sky',skySelect.value);
  crt.cut();
});
const selector=document.getElementById('set-light');
const shade=document.getElementById('set-shade');
const buttons=document.getElementById('light-modes');
const weather=document.getElementById('set-weather'), weatherButtons=document.getElementById('weather-modes');
const randomButton=document.getElementById('random-conditions'), conditions=document.getElementById('set-conditions');
const currentPair=()=>({light:stadium.mode,weather:CONFIG.weather.mode});

// Для поля и просмотра из альбома действует один комплект. Выбор
// конкретного рукава сохраняет силу при жеребьёвке и смене погоды.
const kitSelect=document.getElementById('set-kit');
loadOption(kitSelect,'kit');
function fieldKit() {
  const kit=kitSelect.value==='auto' ? (CONFIG.weather.mode==='snow'?'winter':'short') : kitSelect.value;
  match?.changes.dress(kit);
}
kitSelect.addEventListener('change',()=>{
  fieldKit();
  saveOption('kit',kitSelect.value);
  crt.cut();
});

function presentConditions(pair,random) {
  const W=CONFIG.weather;
  W.mode=pair.weather;
  rain.set(W.wet);
  winter.set(pair.weather==='snow');
  fieldKit();
  stadium.select(pair.light);
  selector.value=stadium.mode;
  weather.value=W.mode;
  for(const b of buttons.children)b.setAttribute('aria-pressed',String(b.value===stadium.mode));
  for(const b of weatherButtons.children)b.setAttribute('aria-pressed',String(b.value===W.mode));
  shade.disabled=skySelect.disabled=!stadium.profile.sun;
  conditions.value=random?'random':'manual';
  randomButton.setAttribute('aria-pressed',String(random));
  const label=selector.selectedOptions[0].text+' · '+weather.selectedOptions[0].text;
  randomButton.title=random ? label+' · Нажми, чтобы закрепить' : 'Случайное время суток и погода на каждый матч';
  if(random)remember('f98.lastConditions',pair.light+' '+pair.weather);
  crt.cut();
}

// Сохраняем личный выбор только по команде пользователя. Пара из ссылки
// действует один раз. После отключения жеребьёвки остаётся видимая пара.
function setConditions(pair,random=false) {
  const wasRandom=randomButton.getAttribute('aria-pressed')==='true';
  const previous=currentPair();
  presentConditions(pair,random);
  saveOption('conditions',conditions.value);
  if(random||wasRandom||pair.light!==previous.light)saveOption('light',pair.light);
  if(random||wasRandom||pair.weather!==previous.weather)saveOption('weather',pair.weather);
}
function shuffle(enabled) {
  setConditions(enabled ? chooseConditions(currentPair()) : currentPair(),enabled);
}
for(const [id,mode] of Object.entries(CONFIG.atmosphere.lighting.modes)) {
  selector.add(new Option(mode.label,id));
  const b=document.createElement('button');
  b.type='button';
  b.value=id;
  b.textContent=mode.label;
  b.addEventListener('click',()=>setConditions({...currentPair(),light:id}));
  buttons.appendChild(b);
}
for(const b of weatherButtons.children)b.addEventListener('click',()=>{
  const id=b.value==='rain' && CONFIG.weather.wet && conditions.value==='manual' ? 'dry' : b.value;
  setConditions({...currentPair(),weather:id});
});
randomButton.addEventListener('click',()=>shuffle(conditions.value!=='random'));
conditions.addEventListener('change',()=>shuffle(conditions.value==='random'));
weather.addEventListener('change',()=>setConditions({...currentPair(),weather:weather.value}));
selector.addEventListener('change',()=>setConditions({...currentPair(),light:selector.value}));
document.getElementById('sg-teams').textContent=PACK.teams?.map(t=>t.name).join(' — ') || PACK.title;
document.getElementById('sg-venue').textContent=PACK.venue;
loadOption(weather,'weather');
if(randomConditions(viewOptions,localStorage.getItem('f98.conditions'))) {
  const [light,sky]=(localStorage.getItem('f98.lastConditions')||'').split(' ');
  presentConditions(chooseConditions({light,weather:sky}),true);
} else presentConditions({light:stadium.mode,weather:weather.value},false);
if(match)match.onRematch=()=>{
  rain.reset();
  winter.reset();
  if(conditions.value==='random')presentConditions(chooseConditions(currentPair()),true);
};
loadOption(shade,'shade');
stadium.setShade(Number(shade.value));
shade.addEventListener('change',()=>{
  stadium.setShade(Number(shade.value));
  saveOption('shade',shade.value);
  crt.cut();
});

// Размер сцены и выхода меняются одновременно. Настройка на корпусе
// и выбор в меню управляют одним значением, в ссылке режим временный.
let displayDensity;
const keySharp=document.getElementById('key-sharp');
const resolution=document.getElementById('set-resolution');
const actualPixels=document.getElementById('actual-pixels');
const gl=renderer.getContext();
const pixelLimit=Math.min(renderer.capabilities.maxTextureSize,
  gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
for(const [value,title] of CONFIG.render.heights) resolution.add(new Option(title,String(value)));
resolution.value=String(displayChoice(viewOptions.get('resolution'),localStorage.getItem('f98.renderHeight')));
function applyQuality() {
  remember('f98.renderHeight',resolution.value);
  if(viewOptions.has('resolution')) {
    viewOptions.delete('resolution');
    const url=new URL(location.href);
    url.searchParams.delete('resolution');
    history.replaceState(history.state,'',url);
  }
  resize();
}
resolution.addEventListener('change',applyQuality);
keySharp.addEventListener('click',()=>{
  resolution.selectedIndex=(resolution.selectedIndex+1)%resolution.options.length;
  applyQuality();
});

// --- Клавиша ГАЗОН. Износ поля пятью ступенями ---
const keyPitch = document.getElementById('key-pitch');
const WEARS = [0, 25, 50, 75, 100];
let wearIdx = 2;
const wearSelect = document.getElementById('set-wear');
for(const n of WEARS) wearSelect.add(new Option(n+'%',String(n)));
wearSelect.addEventListener('change',()=>applyPitchWear(Number(wearSelect.value),true));
const angleSelect = document.getElementById('set-angle');
loadOption(angleSelect,'angle');
broadcast.setAngle(angleSelect.value);
angleSelect.addEventListener('change',()=>{
  broadcast.setAngle(angleSelect.value);
  saveOption('angle',angleSelect.value);
  crt.cut();
});

function wearLabel(v) {
  if (v === 50) return 'середина';
  if (v <= 15) return 'ухожен';
  if (v <= 35) return 'лёгкий';
  if (v <= 65) return 'умерен.';
  if (v <= 85) return 'поношен';
  return 'вытоптан';
}

function applyPitchWear(value, save = false) {
  const v = WEARS.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a), WEARS[2]);
  wearIdx = WEARS.indexOf(v);
  wearSelect.value = String(v);
  keyPitch.querySelector('b').textContent = `${v}% ${wearLabel(v)}`;
  scene.userData.setPitchWear(v / 100);
  if (save) remember('f98.pitchWear', v);
}

// Number(null) === 0, поэтому проверять надо СЫРУЮ строку: без этого пустой
// localStorage читался как «износ 0%» и поле стартовало ухоженным.
const savedWearRaw = localStorage.getItem('f98.pitchWear');
const savedWear = Number(savedWearRaw);
applyPitchWear(savedWearRaw !== null && Number.isFinite(savedWear) &&
  savedWear >= 0 && savedWear <= 100
  ? savedWear : CONFIG.atmosphere.pitchWear.default * 100);
keyPitch.addEventListener('click', () => {
  applyPitchWear(WEARS[(wearIdx + 1) % WEARS.length], true);
});

// --- Рисунок покоса: отдельная настройка, не связанная с износом ---
// Варианты и подписи живут в CONFIG вместе с самим рисунком: добавить третий
// можно без дублирования идентификаторов между сценой и меню.
const pitchPatternSelect = document.getElementById('set-pitch-pattern');
const PITCH_PATTERNS = CONFIG.atmosphere.pitchTexture.patterns;
for (const pattern of PITCH_PATTERNS) {
  const option = document.createElement('option');
  option.value = pattern.id;
  option.textContent = pattern.label;
  pitchPatternSelect.appendChild(option);
}

function applyPitchPattern(value, save = false) {
  const pattern = PITCH_PATTERNS.find((item) => item.id === value)
    || PITCH_PATTERNS.find((item) => item.id === CONFIG.atmosphere.pitchTexture.defaultPattern)
    || PITCH_PATTERNS[0];
  pitchPatternSelect.value = pattern.id;
  scene.userData.setPitchPattern(pattern.id);
  if (save) remember('f98.pitchPattern', pattern.id);
}

applyPitchPattern(localStorage.getItem('f98.pitchPattern'));
pitchPatternSelect.addEventListener('change', () => {
  applyPitchPattern(pitchPatternSelect.value, true);
});

// --- Радар: мини-карта внизу кадра (src/radar.js) ---
// Ключ читается через !== null, а не Number(getItem()): у отсутствующего
// ключа getItem даёт null, и наивное чтение выключало бы радар на чистом
// браузере — та самая грабля ползунка зала.
const radar = new Radar(document.getElementById('radar'));
const radarSelect = document.getElementById('set-radar');
{
  const saved = localStorage.getItem('f98.radar');
  const on = saved !== null ? saved === '1' : true; // по умолчанию ВКЛ
  radar.setEnabled(on);
  radarSelect.value = on ? '1' : '0';
}
radarSelect.addEventListener('change', () => {
  const on = radarSelect.value === '1';
  radar.setEnabled(on);
  remember('f98.radar', on ? '1' : '0');
});

for (const [name,key] of [['stick-moves','stickMoves'],['auto-moves','autoMoves']]) {
  const select=document.getElementById('set-'+name);
  input[key]=localStorage.getItem('f98.'+key)!=='0';
  select.value=input[key]?'1':'0';
  select.addEventListener('change',()=>{
    input[key]=select.value==='1';
    input.turn.reset();
    remember('f98.'+key,select.value);
  });
}

// --- Ручки картинки: множители ПОВЕРХ пресета ---
// Пресет задаёт характер канала, ручка правит его под свою комнату — ровно
// как на настоящем телевизоре. Смена канала ручки не сбрасывает.
//
// СБРОС ПРИ ПЕРЕБАЗИРОВКЕ ГРЕЙДИНГА. Когда положение ручек впечатывают в
// каналы (28.07.2026: ЯРКОСТЬ −1, КОНТРАСТ −2, ЦВЕТ +1 стали нулём), у всех,
// кто эти ручки уже покрутил, в localStorage лежит старая поправка — и она
// НАЛОЖИТСЯ на новую базу, удвоив эффект. Поэтому у базы есть версия: сменилась
// — ручки один раз возвращаются в ноль. Правишь brightness/contrast/saturation
// пресетов вслед за ручками — обязательно меняй и эту строку.
const GRADE_BASE = '2026-07-28';
if (localStorage.getItem('f98.gradeBase') !== GRADE_BASE) {
  for (const key of ['gain', 'contrast', 'color']) localStorage.removeItem(`f98.knob.${key}`);
  remember('f98.gradeBase', GRADE_BASE);
}

const knobs = {};
const KNOBS = [
  ['gain', 'knob-gain', 0.70, 1.35],
  ['contrast', 'knob-contrast', 0.72, 1.32],
  ['color', 'knob-color', 0.00, 1.70],
];
for (const [key, id, min, max] of KNOBS) {
  const saved = Number(localStorage.getItem(`f98.knob.${key}`));
  knobs[key] = new Knob(document.getElementById(id), {
    min, max, def: 1, value: Number.isFinite(saved) && saved > 0 ? saved : 1,
    // На шкале телевизора не проценты, а отклонение от нуля-середины
    format: (v) => {
      const n = Math.round((v - 1) * 20);
      return n === 0 ? '0' : (n > 0 ? `+${n}` : String(n));
    },
    onChange: (v) => {
      crt.setKnobs({ [key]: v });
      remember(`f98.knob.${key}`, v.toFixed(3));
    },
  });
}
crt.setKnobs({ gain: knobs.gain.value, contrast: knobs.contrast.value, color: knobs.color.value });

// --- Ручка КАНАЛ: перебор ТВ-пресетов ---
// Стартовая картинка — чистый RGB («оригинал»): пусть игрок сам решит, когда
// накинуть эфирный шум или VHS. Какой пресет стартовый — решают ДАННЫЕ
// (tv-presets.json → "default"), а выбор игрока переживает перезапуск.
// Пресеты с "hidden": true остаются в файле, но в переборе не участвуют.
let presets = [];
let channelKnob = null;

fetch('./data/tv-presets.json')
  .then((r) => r.json())
  .then((data) => {
    presets = data.presets.filter((p) => !p.hidden);
    if (!presets.length) throw new Error('в tv-presets.json не осталось видимых пресетов');
    const saved = localStorage.getItem('f98.tvPreset');
    const savedIdx = presets.findIndex((p) => p.id === saved);
    const defIdx = presets.findIndex((p) => p.id === data.default);
    const start = savedIdx >= 0 ? savedIdx : Math.max(0, defIdx);
    channelKnob = new Knob(document.getElementById('knob-channel'), {
      min: 0, max: presets.length - 1, step: 1, def: Math.max(0, defIdx), value: start,
      format: (i) => presets[i].name,
      onChange: (i) => {
        crt.setPreset(presets[i]);
        remember('f98.tvPreset', presets[i].id);
      },
    });
    crt.setPreset(presets[start]);
  })
  .catch((e) => console.error('Не удалось загрузить ТВ-пресеты:', e));

// Браузер меняет размер не во всех режимах. После смены стекла
// одним шагом обновляем кадр, границы касаний и положение кнопок.
mountDisplay(input,()=>{
  invalidateScreenRect();
  resize();
  input.touch.layout.apply();
},()=>{
  if(!paused && !review?.active && !gateOpen && !album?.open && !match?.interval &&
      !match?.hud.statsCard.classList.contains('show')) togglePause('touch');
});

// --- Клавиша НАСТРОЙКИ: меню на стекле ---
const settingsPanel = document.getElementById('settings');
const settingsKey = document.getElementById('key-menu');
const settingsClose = document.getElementById('settings-close');
let settingsReturn;
function openSettings(e) {
  e.stopPropagation();
  if (album?.open || review?.active || document.body.classList.contains('pad-edit')) return;
  commentary.quiet();
  settingsReturn = e.currentTarget;
  settingsPanel.classList.add('show');
  settingsPanel.scrollTop = 0;
  settingsClose.focus({preventScroll:true});
}
for (const id of ['sg-settings', 'pause-settings'])
  document.getElementById(id).addEventListener('click',openSettings);
settingsKey.addEventListener('click', (e) => {
  e.stopPropagation();
  if (settingsPanel.classList.contains('show')) settingsClose.click();
  else openSettings(e);
});
settingsClose.addEventListener('click', (e) => {
  e.stopPropagation();
  voice.stop();
  settingsPanel.classList.remove('show','quick','audio-only');
  settingsPanel.querySelector('h2').textContent = 'Настройки';
  settingsReturn?.focus({preventScroll:true});
  settingsReturn = null;
});
for (const done of settingsPanel.querySelectorAll('#stadium-done,#sound-done'))
  done.addEventListener('click',()=>settingsClose.click());
window.addEventListener('keydown',e=>{
  if (!settingsPanel.classList.contains('show')) return;
  // У селекторов и ползунков остаются их родные стрелки и пробел.
  e.stopImmediatePropagation();
  if (e.key === 'Tab') {
    e.preventDefault();
    stepFocus(settingsPanel, e.shiftKey);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    settingsClose.click();
  } else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('h3')) {
    e.preventDefault();
    if (!e.repeat) e.target.click();
  }
},true);

// --- Складные разделы меню ---
// Разметку собираем КОДОМ: каждый <h3> забирает под себя всё до следующего
// <h3>. Так новый раздел не требует ни строчки вёрстки — написал заголовок,
// и он уже складывается. Стартовое состояние берётся из data-open (длинный
// справочник управления свёрнут), выбор игрока переживает перезапуск.
const foldBtn = document.getElementById('settings-fold');
const sections = [];
for (const head of [...settingsPanel.querySelectorAll('h3')]) {
  const body = document.createElement('div');
  body.className = 'sect';
  let node = head.nextSibling;
  while (node && !(node.nodeType === 1 && node.tagName === 'H3')) {
    const next = node.nextSibling;
    body.appendChild(node);
    node = next;
  }
  head.after(body);
  const key = `f98.fold.${head.dataset.key || head.textContent.trim()}`;
  const saved = localStorage.getItem(key);
  const open = saved !== null ? saved === '1' : head.dataset.open !== '0';
  head.classList.toggle('folded', !open);
  head.tabIndex = 0;
  head.setAttribute('role','button');
  head.addEventListener('click', () => {
    head.classList.toggle('folded');
    remember(key, head.classList.contains('folded') ? '0' : '1');
    syncFoldBtn();
  });
  sections.push({ head, key });
}

function syncFoldBtn() {
  for (const {head} of sections) head.setAttribute('aria-expanded', !head.classList.contains('folded'));
  const anyOpen = sections.some((s) => !s.head.classList.contains('folded'));
  foldBtn.textContent = anyOpen ? 'ЗАКРЫТЬ РАЗДЕЛЫ' : 'ОТКРЫТЬ РАЗДЕЛЫ';
}

foldBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const fold = sections.some((s) => !s.head.classList.contains('folded'));
  for (const s of sections) {
    s.head.classList.toggle('folded', fold);
    remember(s.key, fold ? '0' : '1');
  }
  syncFoldBtn();
  settingsPanel.scrollTop = 0;
});
syncFoldBtn();

// Темп игры: множитель хода игрового времени (Game Speed из PES).
// Пишем прямо в живой CONFIG — frame() читает его каждый кадр, поэтому
// ползунок меняет темп на ходу, без перезапуска матча.
const tempoSlider = document.getElementById('set-tempo');
const tempoVal = document.getElementById('set-tempo-val');
const TEMPO_LABEL = {
  70: 'очень размеренный', 80: 'размеренный', 90: 'спокойный',
  95: 'чуть спокойнее', 100: 'обычный', 110: 'быстрый',
};
// Ключ с индексом ПОКОЛЕНИЯ, как у GRADE_BASE в грейдинге. Первая редакция
// ставила темп 80 %, и это оказалось слишком вязким; у того, кто уже трогал
// ползунок, в localStorage осталось бы старое число и перекрыло новую базу.
const savedTempo = Number(localStorage.getItem('f98.gameSpeed2'));
if (savedTempo >= 70 && savedTempo <= 110) CONFIG.gameSpeed = savedTempo / 100;
tempoSlider.value = Math.round(CONFIG.gameSpeed * 100);
tempoVal.textContent = TEMPO_LABEL[tempoSlider.value] || `${tempoSlider.value}%`;
tempoSlider.addEventListener('input', () => {
  CONFIG.gameSpeed = Number(tempoSlider.value) / 100;
  tempoVal.textContent = TEMPO_LABEL[tempoSlider.value] || `${tempoSlider.value}%`;
  remember('f98.gameSpeed2', tempoSlider.value);
});

// Отдельные фейдеры пульта. «Без звука» действует на один запуск и не
// стирает личный баланс. Настоящий ноль сохраняется как любой другой уровень.
const soundMixer=document.querySelector('.sound-mix');
const levels = [
  ['voice', CONFIG.audio.commentary.volume, v=>voice.setVolume(v)],
  ['crowd', CONFIG.audio.master, setCrowdVolume],
  ['field', CONFIG.audio.field.volume, v=>setFieldVolume('volume',v)],
  ['ref', CONFIG.audio.field.referee, v=>setFieldVolume('referee',v)],
].map(([name,initial,set])=>{
  const slider=document.getElementById('set-'+name);
  const value=document.getElementById('set-'+name+'-val');
  const key='f98.'+name+'Vol';
  function apply(pct,save=false) {
    slider.value=pct;
    const n=Number(slider.value);
    value.textContent=n ? n+'%' : 'выкл';
    set(n/100);
    if (save) remember(key,n);
  }
  const saved=localStorage.getItem(key);
  apply(saved!==null && +saved>=0 && +saved<=100 ? +saved : initial*100);
  let ready;
  slider.addEventListener('keydown',e=>{
    if (e.code.startsWith('Arrow')) e.stopPropagation();
  });
  slider.addEventListener('input',()=>{
    apply(slider.value,true);
    if (name==='voice' && +slider.value===0) commentary.quiet();
    if (!gateOpen && +slider.value>0) ready=forceAudio();
  });
  // Один пример при отпускании, без вмешательства в матч и запись повтора.
  slider.addEventListener('change',()=>{
    if (name!=='crowd' && +slider.value>0) ready?.then(ok=>{
      if (!ok || gateOpen || !settingsPanel.classList.contains('show')) return;
      if (name==='voice') voice.preview();
      else previewField(name);
    });
  });
  return {slider,initial,apply};
});
function defaultMix() {
  for (const {apply,initial} of levels) apply(initial*100,true);
}
document.getElementById('sound-defaults').addEventListener('click',()=>{
  defaultMix();
  if (!gateOpen) forceAudio();
});

// --- Стартовый вопрос про звук ---
// Разрешение на звук живёт РОВНО ОДИН документ: после F5 браузер снова ждёт
// жеста, и запомнить ответ в localStorage нельзя — жест нужен каждый запуск.
// До этой плашки первым жестом оказывалось нажатие ПАС на розыгрыше, и всю
// ТВ-заставку стадион молчал (фидбек Олега 30.07.2026). Пока вопрос висит,
// ИГРОВОЕ время стоит (frame() отдаёт матчу нулевой dt), а стадион и стекло
// кинескопа живут — то же деление кадра надвое, что у темпа игры.
const soundGate = document.getElementById('sound-gate');
let gateOpen = !!soundGate;

function closeGate() {
  if (!gateOpen) return;
  gateOpen = false;
  soundGate.classList.add('hide');
  document.getElementById('set-duration').disabled = true;
  if(document.getElementById('sg-penalties').getAttribute('aria-pressed')==='true')
    match?.startShootout(true);
  crt.cut();
}

if (soundGate) {
  const audioTap=document.getElementById('audio-tap');
  audioTap.addEventListener('click',forceAudio);
  window.addEventListener('keydown',e=>{
    if(e.code==='Space' && !audioTap.hidden && !paused && !settingsPanel.classList.contains('show')) {
      e.stopImmediatePropagation();
      e.preventDefault();
      forceAudio();
    }
  },true);
  // Тап по плашке не должен взводить игровой жест: слушатели управления сидят
  // на window, и без остановки всплытия ответ на вопрос заодно копил бы замах
  // (то же относится к ручкам телевизора).
  for (const ev of ['pointerdown', 'pointerup', 'touchstart', 'touchend']) {
    for (const node of [soundGate,audioTap])
      node.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  }
  document.getElementById('sg-yes').addEventListener('click', (e) => {
    e.stopPropagation();
    if (levels.every(({slider})=>+slider.value===0)) defaultMix();
    // Зовём СИНХРОННО, прямо в обработчике нажатия: любой setTimeout между
    // жестом и resume — и браузер считает жест просроченным
    // При старте с геймпада браузер иногда оставляет resume в ожидании
    // касания. Подсказка исчезает сразу, как только контекст оживает.
    const timeout=setTimeout(()=>{audioTap.hidden=false;},950);
    onAudioUnlock(()=>{clearTimeout(timeout);audioTap.hidden=true;});
    forceAudio();
    closeGate();
  });
  document.getElementById('sg-no').addEventListener('click', (e) => {
    e.stopPropagation();
    denyAudio();                      // глушим контекст целиком: и зал, и свисток
    for (const {apply} of levels) apply(0);
    closeGate();
  });
  // С клавиатуры: Enter/Пробел — со звуком, Esc — без. keydown тоже считается
  // жестом пользователя, поэтому разблокировка отсюда работает так же.
  //
  // Слушатель в фазе ПЕРЕХВАТА и глушит клавишу целиком: слушатели управления
  // (src/input.js) сидят на window и зарегистрированы раньше нашего, поэтому
  // обычный слушатель их уже не остановит — нажатое во время вопроса копилось
  // бы в буфере намерений и разыграло мяч сразу после ответа.
  let tabNavigation=false;
  soundGate.addEventListener('pointerdown',()=>{ tabNavigation=false; });
  window.addEventListener('keydown', (e) => {
    if (album?.open) { album.key(e); return; }
    if (!gateOpen) return;
    e.stopPropagation();
    e.preventDefault();
    if (e.key==='Tab') {
      tabNavigation=true;
      stepFocus(soundGate,e.shiftKey);
    } else if (e.key==='ArrowUp'||e.key==='ArrowDown') {
      album?.stepLevel(e.key==='ArrowDown'?1:-1);
    } else if (e.key==='ArrowRight'||e.key==='ArrowLeft') {
      const i=selector.selectedIndex+(e.key==='ArrowRight'?1:-1);
      const next=buttons.children[(i+buttons.children.length)%buttons.children.length];
      if(buttons.contains(document.activeElement)) next.focus();
      next.click();
    } else if (e.key === 'Enter' || e.key === ' ') {
      const focus=document.activeElement;
      if (tabNavigation && soundGate.contains(focus) && focus.matches('button')) focus.click();
      else document.getElementById('sg-yes').click();
    }
    else if (e.key === 'Escape') document.getElementById('sg-no').click();
  }, true);
}

// Помощь в ударах и пасах: слайдеры 10–30%, живут в CONFIG.shot.assist.level
// и CONFIG.ai.humanPass.assist.level.
//
// У ЭТИХ ДВУХ ПОЛЕЙ ДВА ПИСАТЕЛЯ — уровень сложности и ползунок, — и без
// разведения владельца получается ровно та ловушка, что была с ручками
// грейдинга: человек однажды поставил 30 %, и на «Профессионале» у него
// молча стоит помощь «Новичка», то есть уровень наполовину не работает.
// Разводим «поколением», как GRADE_BASE и f98.gameSpeed2, только поколение
// здесь — ID УРОВНЯ: сохранённые проценты применяются, ТОЛЬКО если человек
// крутил их на этом же уровне. Смена уровня возвращает помощь к уровневой.
const assistSlider = document.getElementById('set-assist');
const assistVal = document.getElementById('set-assist-val');
const passSlider = document.getElementById('set-pass-assist');
const passVal = document.getElementById('set-pass-assist-val');
const assistOwner = localStorage.getItem('f98.assistOwner');
const levelNow = currentLevel();
const mineAssist = levelNow && assistOwner === levelNow.id;

// Одна функция на все входы: у настройки с двумя
// входами они иначе расходятся, и ползунок показывает одно, а игра играет другое
function applyShotAssist(pct, save = false) {
  const v = Math.max(10, Math.min(30, Math.round(pct)));
  CONFIG.shot.assist.level = v / 100;
  assistSlider.value = v;
  assistVal.textContent = v;
  if (save) remember('f98.shotAssist', v);
}

function applyPassAssist(pct, save = false) {
  const v = Math.max(10, Math.min(30, Math.round(pct)));
  CONFIG.ai.humanPass.assist.level = v / 100;
  passSlider.value = v;
  passVal.textContent = v;
  if (save) remember('f98.passAssist', v);
}

const savedAssist = Number(localStorage.getItem('f98.shotAssist'));
applyShotAssist(mineAssist && savedAssist >= 10 && savedAssist <= 30
  ? savedAssist : CONFIG.shot.assist.level * 100);
const savedPass = Number(localStorage.getItem('f98.passAssist'));
applyPassAssist(mineAssist && savedPass >= 10 && savedPass <= 30
  ? savedPass : CONFIG.ai.humanPass.assist.level * 100);

// Тронул ползунок — с этого момента помощь принадлежит человеку, но только
// на ТЕКУЩЕМ уровне: сменит уровень — вернётся уровневая
const claimAssist = () => {
  const l = currentLevel();
  if (l) remember('f98.assistOwner', l.id);
};
assistSlider.addEventListener('input', () => {
  applyShotAssist(Number(assistSlider.value), true);
  claimAssist();
});
passSlider.addEventListener('input', () => {
  applyPassAssist(Number(passSlider.value), true);
  claimAssist();
});

// --- Уровень сложности ---
// Сам уровень уже применён выше (до создания матча) — здесь только контрол.
// Он идёт ПОСЛЕ ползунков помощи нарочно: уровень задаёт помощь в ударах и
// пасах, а ползунки остаются ручной поправкой поверх. На загрузке порядок
// такой: уровень → сохранённое значение ползунка (если человек его трогал);
// при СМЕНЕ уровня ползунки возвращаются к уровневым и это запоминается.
// Иначе получилась бы ровно та ловушка, что была с ручками грейдинга: два
// писателя в одно поле и молча удвоенный эффект.
const diffSelect = document.getElementById('set-difficulty');

// Смена уровня возвращает помощь к уровневой и снимает «владение» человека:
// иначе на новом уровне остались бы старые проценты (см. комментарий выше)
function syncAssistUI() {
  applyShotAssist(CONFIG.shot.assist.level * 100);
  applyPassAssist(CONFIG.ai.humanPass.assist.level * 100);
  try { localStorage.removeItem('f98.assistOwner'); } catch (e) { /* приватный режим */ }
}

if (diffSelect) {
  for (const level of LEVELS) {
    const opt = document.createElement('option');
    opt.value = level.id;
    opt.textContent = level.name;
    diffSelect.appendChild(opt);
  }
  const showLevel = (level) => {
    if (!level) return;
    diffSelect.value = level.id;
  };
  showLevel(currentLevel());
  diffSelect.addEventListener('change', () => {
    const level = applyDifficulty(diffSelect.value);
    remember('f98.difficulty', diffSelect.value);
    showLevel(level);
    syncAssistUI();
  });
}

const album = match ? mountAlbum(renderer,match,LEVELS,diffSelect) : null;
soundGate?.removeAttribute('aria-busy');

// Пиротехника: множитель бюджета файеров. 0 — выкл (дым — самая дорогая
// часть кадра на планшете), 100% — как задумано, 150% — вовсю.
// Само значение уже прочитано и применено выше, до создания матча.
const pyroSlider = document.getElementById('set-pyro');
const pyroVal = document.getElementById('set-pyro-val');
const PYRO_LABEL = { 0: 'выкл', 50: 'редко', 100: 'как в эфире', 150: 'вовсю' };

function applyPyro(v, save = false) {
  pyroSlider.value = v;
  pyroVal.textContent = PYRO_LABEL[v] || `${v}%`;
  if (scene.userData.flares) scene.userData.flares.setLevel(v / 100);
  // Серпантин — часть того же зрелища, что и файеры: одна ручка на оба
  if (scene.userData.confetti) scene.userData.confetti.setLevel(v / 100);
  if (save) remember('f98.pyro', v);
}

applyPyro(pyroLevel);
pyroSlider.addEventListener('input', () => applyPyro(Number(pyroSlider.value), true));

// Настройка камеры: подлёт к дальней бровке (пишем прямо в живой CONFIG)
const farSlider = document.getElementById('set-far');
const farVal = document.getElementById('set-far-val');
farSlider.value = CONFIG.camera.farApproach;
farVal.textContent = CONFIG.camera.farApproach;
farSlider.addEventListener('input', () => {
  CONFIG.camera.farApproach = Number(farSlider.value);
  farVal.textContent = farSlider.value;
});

// --- Шкала замаха ---
const powerEl = document.getElementById('power');
const powerFill = document.getElementById('power-fill');
powerEl.style.setProperty('--chip',CONFIG.shot.chip.sweet*100+'%');
const powerPlace = new THREE.Vector3();

// --- Размер стекла ---
// Считаем от ЭКРАНА ТЕЛЕВИЗОРА, а не от окна: вокруг него теперь корпус
// с панелью ручек, и окно заметно шире кадра (src/tvset.js → screenRect).
function resize() {
  displayDensity=window.devicePixelRatio||1;
  const r = screenRect();
  const w = Math.max(1, Math.round(r.width));
  const h = Math.max(1, Math.round(r.height));
  const height=Number(resolution.value);
  const pixels=pictureSize(r.width,r.height,{
    height,density:displayDensity,touch:input.touch.enabled,limit:pixelLimit,
  });
  if(canvas.width!==pixels.outW || canvas.height!==pixels.outH)
    renderer.setSize(pixels.outW,pixels.outH,false);
  camera.aspect = w / h;
  match?.frameLineups(camera.aspect);
  broadcast.resize(w,h);
  camera.updateProjectionMatrix();
  crt.resize(w,h,pixels);
  // Вспышки трибун и мошкара используют размер кадра, а кнопки — размер окна.
  scene.userData.flashes?.setRenderHeight(pixels.h);
  scene.userData.midges?.setRenderHeight(pixels.h);
  keySharp.querySelector('b').textContent=height===2160?'4K':height?height+'p':'АВТО';
  const sceneSize=pixels.w+' × '+pixels.h;
  const output=gl.drawingBufferWidth+' × '+gl.drawingBufferHeight;
  actualPixels.textContent=sceneSize===output?'Кадр '+sceneSize:'Сцена '+sceneSize+' · Вывод '+output;
  keySharp.title=actualPixels.textContent;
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
let paused=false, startWasDown=false, lastInterval=false;
// Под рукой именно те кнопки, с которых поставили матч на паузу.
function pauseGuide(device) {
  const touch=device==='touch', pad=device==='pad';
  pauseCard.classList.toggle('touch-guide', touch);
  const keys=pad ? ['', 'A','Y','B','X'] : ['', 'S','W','D','A'];
  pauseCard.querySelectorAll('#pause-buttons b').forEach((el,i)=>{el.textContent=keys[i]});
  document.getElementById('pause-options').textContent = pad
    ? 'Резкий поворот стика — финт  ·  RT — рывок  ·  LB+Y — заброс'
    : touch ? 'Резкий поворот стика — финт  ·  НА ХОД ↑ — заброс  ·  ПАС ↑ — навес'
    : 'Резкая смена стрелки — финт  ·  E — рывок  ·  Q+W — заброс';
}

function togglePause(device) {
  if(review?.active) { review.close(); return; }
  if (fixtureControls?.plan.opened()) {
    fixtureControls.plan.close(true);
    return;
  }
  if (gateOpen || album?.open || match?.interval || settingsPanel.classList.contains('show')) return;
  if (match?.hud.statsCard.classList.contains('show')) {
    document.getElementById('report-next').click();
    return;
  }
  if (!paused) pauseGuide(typeof device==='string' ? device : input.touch.enabled ? 'touch' : 'keys');
  document.body.classList.remove('pad-edit');
  if (!paused && match) {
    review.button.hidden=!review.available;
    document.getElementById('pause-clock').textContent = match.hud.time.textContent;
    document.getElementById('ps-score').textContent = (match.shootout?.series.score || match.score).join(':');
    if(match.shootout) {
      match.shootout.view.cancel();
      document.getElementById('pause-clock').textContent='СЕРИЯ';
      document.getElementById('pause-options').textContent='Сторона — ← → или стик. Сила — D, B или касание ворот.';
    }
  }
  commentary.quiet();
  paused=!paused;
  document.body.classList.toggle('paused',paused);
  pauseCard.hidden=!paused;
  input.clear();
}
const fixtureControls = match ? mountFixtureControls(match, pauseCard, stepFocus, viewOptions, loadOption, saveOption) : null;
const menuPad=mountMenuPad(input,album,fixtureControls);
for (const key of ['stadium','sound']) {
  document.getElementById('pause-'+key).addEventListener('click',e=>{
    e.stopPropagation();
    settingsPanel.classList.toggle('audio-only',key==='sound');
    settingsPanel.querySelector('h2').textContent = key === 'sound' ? 'Звук матча' : 'Стадион';
    settingsReturn = e.currentTarget;
    settingsPanel.classList.add('quick','show');
    settingsClose.focus({preventScroll:true});
    settingsPanel.scrollTop=0;
  });
}
document.getElementById('touch-pause').addEventListener('click', () => togglePause('touch'));
// Касание титра действует как первый ПАС. Оно не попадает в стик
// и не ставит второй удар в очередь при смене плана.
document.getElementById('lineups-skip').addEventListener('click', () => {
  if (match?.showingLineups && !gateOpen && !paused && !settingsPanel.classList.contains('show'))
    match.skipLineups = true;
});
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
  if (!paused || document.body.classList.contains('pad-edit')) return;
  if (e.key==='Tab' || e.key.startsWith('Arrow')) {
    e.preventDefault();
    stepFocus(pauseCard,e.shiftKey||e.key==='ArrowLeft'||e.key==='ArrowUp');
  } else if (e.key==='Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    togglePause();
  } else if (e.key==='Enter'||e.key===' ') {
    e.preventDefault();
    if (!e.repeat) {
      if (pauseCard.contains(document.activeElement)) document.activeElement.click();
      else togglePause();
    }
  }
},true);
window.addEventListener('keydown',e=>{
  if (e.code==='KeyP' && !e.repeat) togglePause('keys');
});
document.addEventListener('visibilitychange',()=>{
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
  const dt=Math.max(0,Math.min(.1,(now-lastFrame)/1000));
  lastFrame=now;
  const pad=Array.from(navigator.getGamepads?.() || []).find(p=>p?.connected);
  const reviewing=review?.active;
  review?.pad(pad,dt);
  menuPad(pad,dt,reviewing);
  const startDown=!!pad?.buttons?.[9]?.pressed;
  if(startDown && !startWasDown && document.getElementById('screen-help').hidden) togglePause('pad');
  startWasDown=startDown;
  const stopped=gateOpen || paused || review?.active || settingsPanel.classList.contains('show');
  if(stopped!==input.suspended) { input.clear(); input.suspended=stopped; }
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
      commentary.step(match,playStep);
    }
  }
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
  const monitoring=stopped && settingsPanel.classList.contains('show') &&
    (settingsPanel.classList.contains('audio-only') || soundMixer.contains(document.activeElement));
  updateCrowd(stopped ? 0 : dt,stopped && !monitoring);
  updateRainSound(CONFIG.weather.wet,stopped && !monitoring);
  // Адрес передачи выбираем по текущему состоянию игры до подмены поз.
  const preview=match?.passPreview();
  const receiver=preview?.mate || match?.switchTarget(input.switchPreview);
  broadcast.aimPass(stopped || review?.active ? null : preview);
  if (stopped && motion) motion.state = null;
  try {
    if(review?.active) {
      review.show(camera,camLook,dt);
      stadium.update(dt,match);
      review.refresh();
      drawStadium(t,null,true,null,review.view);
    } else {
      if (!gateOpen && match?.showingLineups) motion.lineUp();
      else motion?.show(accumulator / playStep);
      stadium.update(dt,match);
      drawFrame(dt, t, receiver, stopped ? null : preview);
    }
  } finally {
    broadcast.restoreVisibility();
    review?.restore();
    motion?.restore();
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
  broadcast.target(match,camera,camLook,camPos,camLookTarget,fx,fz,cutscene,ballSpeed,dt,bx,bz);
  if (gateOpen && match?.state==='intro') {
    // Дальний план со стороны верхнего сектора. Свет виден ещё до свистка.
    if (broadcast.mode==='aerial') camera.position.set(-2+1.1*Math.sin(t*.09),C.tele.aerial,6.5);
    else camera.position.set(22+2*Math.sin(t*.09),31,52);
    camLook.set(-2,0,3);
  } else if (rc) {
    const view = motion.camera(rc, CUT_DIST);
    camera.position.copy(view.pos);
    camLook.copy(view.look);
  } else if (ic) {
    const view = motion.camera(ic, CUT_DIST);
    const k = smooth01(view.mix);
    camera.position.lerpVectors(camPos, view.pos, k);
    camLook.lerpVectors(camLookTarget, view.look, k);
  } else if (backToGame || (lastIntro && !lastIntro.fading)) {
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
    divots.show(r.playing ? r.playTime : r.elapsed);
    match.officials.flags.update(divots.time.value);
    match.discipline.draw(review.active);
    match.changes.draw(review.active);
    scene.userData.cameraCrew.update(ball.mesh.position,divots.time.value);
    scene.userData.supporters.update(camera,match,divots.time.value,crt.height);
    const tape=review?.active ? review.r : r;
    rain.update(camera,crt.height,divots.time.value,gateOpen ? t : null,tape.showers);
    winter.update(camera,crt.height,divots.time.value,gateOpen ? t : null,tape.tracks);
  }
  scene.userData.grass.update(camera,crt.height,match);
  updateRim(camera,stadium.sun);
  scene.userData.shadows.update(stadium.weights,camera,stadium.sun,ball);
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
  else crt.render(scene, camera, t, cutscene ? camera.position.distanceTo(camLook) : 0);
}

// Отладка: ?nocrt в адресе — рендер без CRT-прохода
const NO_CRT = location.search.includes('nocrt');
window.DBG = { scene, camera, camLook, ball, input, crt, renderer, goals, CONFIG, match, PACK, radar, broadcast, commentary, review };

frame();
