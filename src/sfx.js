// Звук матча: единая точка для match.js.
//
// Поле и арбитр звучат через микрофоны у бровки. Трибуны играют
// записи из audio/crowd/, с резервным гулом при задержке загрузки.
// У судьи, стадиона и поля отдельные регуляторы и общий ограничитель.
//
// Политика автоплея (iOS/Chrome): до первого касания или клавиши звуковой
// контекст спит — тогда playWhistle честно возвращает false, а вызывающий
// может повторить свисток позже (интро добирает его в момент розыгрыша).

import { audioLive, tvOutput } from './audioctx.js';
import { impact, stands, signals, whistle, rainBed } from './field-sound.js';
import { micLevel } from './match-sound.js';
import { CONFIG } from './config.js';
import { crowdGoal, crowdGasp, makeNoiseBuffer } from './crowd.js';
export { setCrowdIntensity, crowdApplause, crowdJeer, updateCrowd, crowdGasp } from './crowd.js';


export function crowdCheer(strength=1) {
  return strength>=.8 ? crowdGoal() : crowdGasp(strength/.8);
}

// ===== Файеры =====

// Шипение файеров на трибуне: пиротехника горит с характерным «пшшш».
// Синтез тот же, что был у толпы, — розовый шум, но полоса высокая и узкая:
// шипение живёт в 2–5 кГц, ниже начинается гул зала и мешает ему.
// Звук ДАЛЁКИЙ (сектор в сотне метров), поэтому громкость скромная, а
// нарастание медленное: пачка файеров разгорается пару секунд.
export function flareHiss(count = 1, seconds = 12) {
  const c = audioLive();
  if (!c) return false;
  const n = Math.max(1, Math.min(10, count));
  const t0 = c.currentTime + 0.05;

  const src = c.createBufferSource();
  src.buffer = makeNoiseBuffer(c, 3);
  src.loop = true;

  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 3100;
  bp.Q.value = 0.9;
  // Розовый шум завален по верхам — поднимаем «песок», иначе выйдет шорох
  const tilt = c.createBiquadFilter();
  tilt.type = 'highshelf';
  tilt.frequency.value = 2600;
  tilt.gain.value = 9;

  const out = c.createGain();
  const peak = 0.012 * Math.sqrt(n);   // вдвое больше факелов ≠ вдвое громче
  out.gain.setValueAtTime(0.0001, t0);
  out.gain.linearRampToValueAtTime(peak, t0 + 1.6);
  out.gain.setValueAtTime(peak, t0 + seconds * 0.6);
  out.gain.setTargetAtTime(0.0001, t0 + seconds * 0.6, seconds * 0.25);

  src.connect(tilt);
  tilt.connect(bp);
  bp.connect(out);
  out.connect(fieldBus().dry); // через полосу телевизора, как весь звук поля
  src.start(t0);
  src.stop(t0 + seconds + 2);
  return true;
}

// ===== Микрофоны у поля и общий отклик чаши =====

let field = null;
let film = null;

export function trackFieldSounds(replay) {
  film = replay;
}

function sample(c,data) {
  const buffer=c.createBuffer(1,data.length,c.sampleRate);
  buffer.getChannelData(0).set(data);
  return buffer;
}

function fieldBus() {
  if (field) return field;
  const c=audioLive(), A=CONFIG.audio;
  const dry=c.createGain(), wet=c.createGain(), ref=c.createGain();
  const hp=c.createBiquadFilter(), lp=c.createBiquadFilter();
  hp.type='highpass';
  hp.frequency.value=A.tv.hp;
  lp.type='lowpass';
  lp.frequency.value=A.tv.lp;
  lp.Q.value=.6;
  dry.gain.value=wet.gain.value=A.field.volume;
  ref.gain.value=A.field.referee;
  dry.connect(hp);
  ref.connect(hp);
  hp.connect(lp);
  lp.connect(tvOutput(c));

  // Общая реверберация не задерживает сухой удар. На дальней бровке
  // прямой звук тише, а отражённый остаётся почти таким же.
  const hall=c.createConvolver(), wall=c.createBiquadFilter();
  hall.normalize=false;
  hall.buffer=sample(c,stands(c.sampleRate));
  wall.type='lowpass';
  wall.frequency.value=A.field.wallHz;
  wet.connect(wall);
  ref.connect(wall);
  wall.connect(hall);
  hall.connect(hp);
  field={dry,wet,ref,buffers:new Map()};
  return field;
}

export function setFieldVolume(key,level) {
  const v=CONFIG.audio.field[key]=Math.max(0,Math.min(1,level));
  if (!field) return;
  const buses=key==='referee' ? [field.ref] : [field.dry,field.wet];
  for (const bus of buses) bus.gain.setTargetAtTime(v,bus.context.currentTime,.025);
}

const lastAt = new Map();
const takes = new Map();
const A=CONFIG.audio.field;
const unit=x=>Math.min(1,Math.max(0,x));

// При повторе сохраняем тембр и положение микрофона в момент контакта.
// В кольцо идут четыре числа/признака, без узлов Web Audio и без буферов.
function playImpact(level,{type,take,rate,mic},delay=0) {
  const c=audioLive();
  if (!c) return;
  const {dry,wet,buffers}=fieldBus();
  const key=type+take;
  if (!buffers.has(key)) buffers.set(key,sample(c,impact(c.sampleRate,type,take)));
  const src=c.createBufferSource();
  src.buffer=buffers.get(key);
  src.playbackRate.value=rate;
  const direct=c.createGain(), room=c.createGain();
  const volume=level*(film?.playing ? A.replayGain : 1);
  direct.gain.value=volume*mic;
  room.gain.value=volume*A.room*(type==='post' ? 1.42 : 1);
  src.connect(direct);
  src.connect(room);
  direct.connect(dry);
  room.connect(wet);
  src.start(c.currentTime+delay);
}

function contact(type,level,cd,group=type,position=film?.ball?.mesh.position) {
  const c=audioLive();
  if (!c || film?.playing || level<=0) return false;
  const t=c.currentTime;
  if (t-(lastAt.get(group) ?? -Infinity)<cd) return false;
  lastAt.set(group,t);
  const take=((takes.get(type) ?? -1)+1)%3;
  takes.set(type,take);
  const mic=position ? micLevel(position.x,position.z) : 1;
  const detail={type,take,rate:.947+Math.random()*.106,mic};
  film?.sounds.write(film.elapsed,playImpact,level,detail);
  playImpact(level,detail);
  return true;
}

// Настильная передача, удар подъёмом и верховое замыкание.
export function ballKick(k,kind) {
  const v=unit(k);
  if (v<A.kickMin) return false;
  if (kind==='throw') return contact('throw',A.release*(.34+.66*v),A.gloveCd);
  const type=kind || (v<A.driveFrom ? 'pass' : 'kick');
  return contact(type,A.kick*(.16+.84*v)*(type==='head' ? .76 : type==='pass' ? .86 : 1),A.kickCd,'kick');
}

// Импульс подработки — изменение скорости, в том числе при остановке
// быстрого паса. Мелкие коррекции владения под ногами остаются тихими.
export function ballTouch(delta,cushion,part) {
  if (delta<A.touchMin) return false;
  const v=unit(delta/A.kickRef);
  const type=part==='head' ? 'head' : part==='chest'||part==='thigh' ? 'block' : cushion ? 'trap' : 'touch';
  const gain=type==='block' ? .72 : cushion ? 1 : .78;
  return contact(type,A.touch*(.18+.82*Math.sqrt(v))*gain,A.touchCd,'touch');
}

export function ballBlock(speed) {
  return contact('block',A.block*(.37+.63*unit(speed/A.kickRef)),A.kickCd);
}

export function ballBounce(vy) {
  if (Math.abs(vy)<A.bounceMinVy) return false;
  return contact('bounce',A.bounce*(.25+.75*unit(Math.abs(vy)/14)),A.bounceCd);
}

export function ballPost(k=1) {
  return contact('post',A.post*Math.max(.36,unit(k)),A.postCd);
}

export function ballNet(speed) {
  if (speed<A.netMinImpact) return false;
  return contact('net',A.net*(.4+.6*unit(speed/25)),A.netCd);
}

export function ballBoard(speed) {
  if (Math.abs(speed)<A.boardMinV) return false;
  return contact('board',A.board*(.3+.7*unit(Math.abs(speed)/18)),A.boardCd);
}

export function gloveCatch(k=1,parry=false) {
  return contact(parry?'parry':'catch',A.glove*(.38+.62*unit(k)),A.gloveCd,'glove');
}

let rain=null;

export function splashSound(power,position) {
  return contact('splash',A.splash*unit(power),A.splashCd,'splash',position);
}

// Обе дорожки дождя проходят через тот же регулятор, что и микрофоны
// у поля. На паузе выключаем плавно, при просмотре звука слышен пример.
export function updateRainSound(on, paused) {
  if (!on && !rain) return;
  const c=audioLive();
  if (!c) return;
  const enabled=on && !paused;
  if (enabled && !rain) {
    const left=rainBed(c.sampleRate,0), right=rainBed(c.sampleRate,1);
    const buffer=c.createBuffer(2,left.length,c.sampleRate);
    buffer.getChannelData(0).set(left);
    buffer.getChannelData(1).set(right);
    const src=c.createBufferSource(), out=c.createGain();
    src.buffer=buffer;
    src.loop=true;
    out.gain.value=0;
    src.connect(out);
    out.connect(fieldBus().dry);
    src.start();
    rain={src,out,enabled:false};
  }
  if (!rain) return;
  if (rain.enabled!==enabled) {
    rain.enabled=enabled;
    rain.out.gain.setTargetAtTime(enabled ? A.rain : 0,c.currentTime,enabled ? .27 : .07);
  }
  if (!on) {
    const {src,out}=rain;
    src.onended=()=>{src.disconnect();out.disconnect();};
    src.stop(c.currentTime+.46);
    rain=null;
  }
}

export function shoulderSound(power,position) {
  return contact('shoulder',A.shoulder*unit(power),A.shoulderCd,undefined,position);
}

export function turfBrush(strength,slide=false,position) {
  if (strength<.08) return false;
  return contact(slide?'slide':'stud',(slide?A.slide:A.turf)*unit(strength),
    slide?A.slideCd:A.studCd,undefined,position);
}

// Отложенные части двойного и финального сигналов задаёт сам звуковой
// контекст. Они не зависят от частоты кадров и не записываются в повтор.
export function playWhistle(cue='start') {
  const c=audioLive();
  if (!c) return false;
  const {ref}=fieldBus();
  const t=c.currentTime+.012;
  for (const [offset,seconds,pressure] of signals(cue)) {
    const src=c.createBufferSource(), volume=c.createGain();
    src.buffer=sample(c,whistle(c.sampleRate,seconds,Math.floor(Math.random()*1024)));
    volume.gain.value=A.whistle*pressure;
    src.connect(volume);
    volume.connect(ref);
    src.start(t+offset);
  }
  return true;
}

// Пример уровня на паузе. Мимо contact, чтобы пример не попал в повтор.
let lastPreview=-Infinity;
export function previewField(name) {
  const c=audioLive();
  if (!c || c.currentTime-lastPreview<.27) return;
  lastPreview=c.currentTime;
  if (name==='ref') playWhistle('out');
  // Короткая атака должна попасть на уже установившийся уровень ручки.
  else playImpact(A.kick*.9,{type:'kick',take:1,rate:1,mic:.93},.075);
}
