// Живой стадион из записей (ElevenLabs Sound Effects, банк audio/crowd/).
//
// До 30.07.2026 зал синтезировался розовым шумом прямо в WebAudio. Синтез
// честно давал «шум», но не давал ГОЛОСОВ: отфильтрованный шум одинаков в
// любую секунду, а настоящая трибуна всё время что-то делает — гудит,
// охает, хлопает, дудит. Теперь фон играют записи, а игра ими дирижирует.
//
// Устройство слоями (все крутятся в одном такте, слышимость решает гейн):
//   base        — ровный гул, крутится весь матч;
//   murmur_high — тот же зал взвинченный, подмешивается на атаках;
//   horns/drums — фанатский сектор, приходит ВОЛНАМИ в спокойные минуты;
//   события     — гол, «ах» на сейве, аплодисменты, свист — разово поверх.
//
// Смена настроения — это КРОССФЕЙД ДВУХ ЗАПИСЕЙ, а не фильтр на одной:
// у взвинченного зала другой не только объём, но и состав звука (крики,
// хлопки), и подъёмом среза такого не получишь.
//
// Весь звук идёт через тракт телевизора (моно, узкая полоса, компрессия) —
// та же мысль, что у CRT-прохода в картинке: стилизация маскирует бедность
// материала. Восемь клипов не могут звучать как настоящий стадион, но
// восемь клипов ЧЕРЕЗ ДИНАМИК ТЕЛЕВИЗОРА 98-го — вполне.

import { CONFIG } from './config.js';
import { audioCtx, audioLive, onAudioUnlock, tvOutput } from './audioctx.js';

const DIR = 'audio/crowd/';

// loop — вечная петля (ElevenLabs сшил её концы), у остальных одиночный запуск.
// early — грузится первой волной: без этих двух зала нет вообще.
const BANK = {
  base: { file: 'base.mp3', loop: true, early: true },
  murmur_high: { file: 'murmur_high.mp3', loop: true, early: true },
  horns: { file: 'horns.mp3', loop: true },
  drums_chant: { file: 'drums_chant.mp3', loop: true },
  goal_roar: { file: 'goal_roar.mp3' },
  near_miss: { file: 'near_miss.mp3' },
  applause: { file: 'applause.mp3' },
  whistles: { file: 'whistles.mp3' },
};

const buffers = {};        // имя → AudioBuffer
let lift = null;            // подъём из начала murmur_high, отделённый от непрерывной петли
let mix = null;            // узлы микшера, пока звук не разрешён — null
let started = false;       // петли фона уже запущены
let loading = false;
let earlyLoaded = false;
let intensity = 0;         // 0..1, куда ведёт игра
let ultras = null;         // состояние волны фанатского сектора
let muted = false;
let ticks = 0;             // кадров пришло из главного цикла (диагностика)
const fired = {};          // сколько раз сыграно каждое событие (приёмка)

// ===== Загрузка =====

// Сколько каналов держать в памяти. Тракт телевизора всё равно сводит звук
// в моно, а decodeAudioData отдаёт стерео в частоте контекста: банк из
// восьми клипов занимал 61 МБ, из них ровно половина — второй канал,
// который выбрасывался на первом же узле. Сводим сами, при подготовке.
function readers(buf) {
  const mono = CONFIG.audio.tv.mono;
  const n = buf.numberOfChannels;
  const chans = Array.from({length:n}, (_,ch) => buf.getChannelData(ch));
  if (!mono || n === 1) {
    return { count: n, at: (ch, i) => chans[ch][i] };
  }
  return {
    count: 1,
    at: (_ch, i) => { let s = 0; for (const c of chans) s += c[i]; return s / n; },
  };
}

// MP3 нельзя зациклить встык: кодер добавляет тишину-задержку в начало
// (~1105 сэмплов) и добивает нулями хвост, и на стыке петли слышен провал.
// Заголовок Xing про это знает, но браузеры чтят его по-разному, поэтому не
// полагаемся на декодер: срезаем по фрейму с каждого края сами и сшиваем
// края коротким кроссфейдом — тем же приёмом, которым сшивался синтетический
// шум до появления записей. Замер: скачок на стыке 7.3 шага сэмпла у сырого
// буфера из декодера против 1.1 после подготовки.
function prepareLoop(ctx, buf) {
  const A = CONFIG.audio.loopTrim;
  const cut = Math.round(A.padSamples);
  const cross = Math.round(ctx.sampleRate * A.crossfade);
  const len = buf.length - cut * 2;
  if (len <= cross * 2) return buf;              // клип короче обрезки — не трогаем

  const src = readers(buf);
  const out = ctx.createBuffer(src.count, len - cross, ctx.sampleRate);
  for (let ch = 0; ch < src.count; ch++) {
    const dst = out.getChannelData(ch);
    for (let i = 0; i < dst.length; i++) dst[i] = src.at(ch, cut + i);
    // Хвост, оставшийся за краем петли, вливаем в её начало по косинусу:
    // равная мощность, иначе на стыке проседает громкость
    for (let i = 0; i < cross; i++) {
      const angle = (i / cross) * Math.PI * .5;
      dst[i] = dst[i] * Math.sin(angle) + src.at(ch, cut + len - cross + i) * Math.cos(angle);
    }
  }
  return out;
}

// У разового клипа хвост трогать нельзя (он и есть спад), режем только
// ведущую тишину декодера — иначе событие приходит с задержкой в 25 мс.
function prepareOneShot(ctx, buf) {
  const cut = Math.round(CONFIG.audio.loopTrim.padSamples);
  if (buf.length <= cut * 2) return buf;
  const src = readers(buf);
  const out = ctx.createBuffer(src.count, buf.length - cut, ctx.sampleRate);
  for (let ch = 0; ch < src.count; ch++) {
    const dst = out.getChannelData(ch);
    for (let i = 0; i < dst.length; i++) dst[i] = src.at(ch, cut + i);
  }
  return out;
}

async function fetchClip(name) {
  const spec = BANK[name];
  const ctx = audioCtx();
  if (!ctx || buffers[name]) return;
  try {
    const res = await fetch(DIR + spec.file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.arrayBuffer();
    // decodeAudioData работает и на спящем контексте — ждать жеста не надо
    const buf = await ctx.decodeAudioData(raw);
    buffers[name] = spec.loop ? prepareLoop(ctx, buf) : prepareOneShot(ctx, buf);
    if (name==='murmur_high') {
      // В секундах 4,6–9,0 уровень дорожки сам растёт почти на 10 дБ.
      // Сохраняем всплеск отдельно, а в фоновом слое выравниваем его.
      const data=buffers[name].getChannelData(0);
      const start=Math.floor(4*ctx.sampleRate), end=Math.floor(8*ctx.sampleRate);
      lift=ctx.createBuffer(1,end-start,ctx.sampleRate);
      lift.getChannelData(0).set(data.subarray(start,end));
      for (let i=start; i<Math.min(data.length,12*ctx.sampleRate); i++) {
        const t=i/ctx.sampleRate;
        data[i]*=1-.57*Math.min(1,(t-4)/.94,(12-t)/6.3);
      }
    }
  } catch (e) {
    // Один потерянный клип не должен утаскивать за собой весь зал:
    // без него просто не будет своего события, остальное играет
    console.warn(`[crowd] не загрузился ${spec.file}:`, e.message);
  }
}

// Стартует загрузку банка. Фон — первой волной, всё остальное следом:
// на планшете по сотовой сети важно, чтобы гул появился как можно раньше,
// а дудки и аплодисменты подождут.
export function loadCrowd() {
  if (loading) return;
  loading = true;
  const early = Object.keys(BANK).filter((n) => BANK[n].early);
  const rest = Object.keys(BANK).filter((n) => !BANK[n].early);
  Promise.all(early.map(fetchClip))
    .then(() => { earlyLoaded=true; ensureMix(); startBeds(); })
    .then(() => Promise.all(rest.map(fetchClip)))
    .catch((e) => console.warn('[crowd] банк не собрался:', e));
  // Файлы могут доехать раньше первого касания — тогда петли заводит жест
  onAudioUnlock(() => { ensureMix(); startBeds(); });
}

// Есть ли чем играть зал. В отсутствие основной записи включается резерв.
export function crowdReady() {
  return !!buffers.base;
}

// ===== Микшер =====

function ensureMix() {
  const ctx = audioLive();
  if (!ctx || mix) return mix;
  const A = CONFIG.audio;

  const master = ctx.createGain();
  master.gain.value = muted ? 0 : A.master;

  // Тракт телевизора. Компрессор стоит ПЕРЕД полосой намеренно: в вещании
  // сигнал жмут до передатчика, и именно компрессия делает рёв гола
  // «плотным», а не просто громким.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = A.tv.compThreshold;
  comp.ratio.value = A.tv.compRatio;
  comp.attack.value = 0.008;
  comp.release.value = 0.28;

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = A.tv.hp;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = A.tv.lp;
  lp.Q.value = 0.7;

  // Свод в моно без единого лишнего узла: WebAudio сам делает down-mix,
  // когда у входа явно задан один канал. Телевизор 98-го — моно динамик,
  // и стереопанорама в кадре с кинескопом звучит «современно»
  const bus = ctx.createGain();
  if (A.tv.mono) {
    bus.channelCount = 1;
    bus.channelCountMode = 'explicit';
    bus.channelInterpretation = 'speakers';
  }

  bus.connect(comp);
  comp.connect(hp);
  hp.connect(lp);
  lp.connect(master);
  const duck = ctx.createGain();
  master.connect(duck);
  duck.connect(tvOutput(ctx));

  const layer = (v) => { const g = ctx.createGain(); g.gain.value = v; g.connect(bus); return g; };
  mix = {
    ctx, master, bus, lp, duck,
    base: layer(0), hot: layer(0), ultras: layer(0), event: layer(1),
  };
  return mix;
}

// Диктор чуть отодвигает трибуны. Свисток и поле остаются в исходном
// балансе, регулятор зрителя независим. Возврат планируем по часам звука.
export function underVoice(volume, end) {
  if (!mix) return;
  const t=mix.ctx.currentTime, g=mix.duck.gain;
  g.cancelScheduledValues(t);
  g.setTargetAtTime(1-CONFIG.audio.commentary.duck*volume,t,volume ? .043 : .18);
  if (volume) g.setTargetAtTime(1,Math.max(t,end-.045),.24);
}

function playLoop(name, dest, offset = 0) {
  const buf = buffers[name];
  if (!buf || !mix) return null;
  const src = mix.ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.connect(dest);
  src.start(0, offset);
  return src;
}

// Розовый шум (спад ~3 дБ/октаву) — ближе к голосу толпы, чем белый
export function makeNoiseBuffer(c, seconds = 4) {
  const len = Math.floor(c.sampleRate * seconds);
  const fade = Math.floor(c.sampleRate * 0.05);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < len+fade; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.0990460;
    b1 = 0.96300 * b1 + w * 0.2965164;
    b2 = 0.57000 * b2 + w * 1.0526913;
    const v = (b0 + b1 + b2 + w * 0.1848) * 0.22;
    if (i<len) d[i]=v;
    else {
      const j=i-len, a=j/fade*Math.PI*.5;
      d[j]=d[j]*Math.sin(a)+v*Math.cos(a);
    }
  }
  return buf;
}

// Слабый резерв на время загрузки. Он проходит через ту же ручку громкости,
// что и записи. Когда основной фон приходит, гасим и останавливаем источник.
function startBeds() {
  if (!mix || started) return;
  const c=mix.ctx, now=c.currentTime;
  if (!earlyLoaded || !buffers.base) {
    if (!mix.reserve) {
      const src=c.createBufferSource(), lp=c.createBiquadFilter();
      src.buffer=makeNoiseBuffer(c);
      src.loop=true;
      lp.type='lowpass';
      lp.frequency.value=925;
      const level=c.createGain();
      level.gain.value=0;
      level.gain.setTargetAtTime(.13,now,.42);
      src.connect(lp);
      lp.connect(level);
      level.connect(mix.bus);
      src.start();
      mix.reserve={src,lp,level};
    }
    return;
  }
  if (mix.reserve) {
    mix.reserve.level.gain.setTargetAtTime(0,now,.23);
    mix.reserve.src.stop(now+1.4);
    mix.reserve=null;
  }
  playLoop('base',mix.base,Math.random()*buffers.base.duration);
  if (buffers.murmur_high) {
    const hot=playLoop('murmur_high',mix.hot,buffers.murmur_high.duration*range(.33,.85));
    // Сдвиг скорости разводит циклы двух тридцатисекундных дорожек.
    hot.playbackRate.value=.988;
  }
  started=true;
  applyIntensity(true);
}

const E=CONFIG.audio.events, A=CONFIG.audio.crowd;
let lastHeat=-1, lastLift=-Infinity, lastGasp=-Infinity, lastClap=-Infinity;
let goalAt=-Infinity, paused=false;
const active=new Map();
const range=(a,b)=>a+Math.random()*(b-a);

function applyIntensity(force=false) {
  if (!mix) return;
  const t=mix.ctx.currentTime;
  const since=t-goalAt;
  // Пропуск повтора и переход к центру не обрывают послевкусие гола.
  const afterglow=Math.exp(-Math.max(0,since-E.goalHold)/E.goalTail);
  const k=Math.max(intensity,afterglow*E.goalHot);
  if (!force && Math.abs(k-lastHeat)<.012) return;
  const tau=k>lastHeat ? A.rise : A.settle;
  if (started) {
    mix.base.gain.setTargetAtTime(A.base*(1-A.baseDuck*Math.min(1,k)),t,tau);
    mix.hot.gain.setTargetAtTime(A.hot*Math.pow(k,A.hotCurve),t,tau);
    mix.lp.frequency.setTargetAtTime(CONFIG.audio.tv.lp*(1+A.brighten*Math.min(1,k)),t,tau);
    if (ultras?.on) mix.ultras.gain.setTargetAtTime(ultras.level*(1-.8*k),t,Math.max(tau,.48));
  }
  if (mix.reserve) {
    mix.reserve.level.gain.setTargetAtTime(.13+.20*k,t,tau);
    mix.reserve.lp.frequency.setTargetAtTime(925+1100*k,t,tau);
  }
  // В записи возбуждённого сектора есть настоящий подъём около 4,6 с.
  // Подводим его к острому эпизоду. Отбой и гол могут прервать этот слой.
  if (!paused && k>=A.liftAt && lastHeat<A.liftAt && since>E.goalTail &&
      t-lastLift>A.liftCd && t-lastGasp>2) {
    if (fire('lift',A.lift,{offset:range(.07,.42),attack:.46,hold:.75,fade:1.65})) lastLift=t;
  }
  lastHeat=k;
}

export function setCrowdIntensity(x) {
  intensity=Math.max(0,Math.min(1,x));
}

function hush(name,fade=.13) {
  const clip=active.get(name);
  if (!clip) return;
  const t=mix.ctx.currentTime, gain=clip.level.gain;
  active.delete(name);
  // При добивании отложенные хлопки за сейв ещё не начались.
  if (t<=clip.start) {
    clip.src.stop(t);
    return;
  }
  if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(t);
  else {
    const current=gain.value;
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(current,t);
  }
  gain.linearRampToValueAtTime(0,t+fade);
  clip.src.stop(t+fade+.02);
}

// Фрагменты одних и тех же записей звучат по-разному. Время атаки и спада
// задаём в секундах звукового контекста, без таймеров страницы.
function fire(name,gain,{delay=0,offset=0,attack=.08,hold=2,fade=2,rate=range(.965,1.035)}={}) {
  const buf=name==='lift' ? lift : buffers[name];
  if (!mix || !buf || !audioLive() || muted) return false;
  const c=mix.ctx, t=c.currentTime+delay;
  const len=Math.min(hold+fade,(buf.duration-offset)/rate);
  if (len<=attack) return false;
  hush(name);
  const src=c.createBufferSource(), level=c.createGain();
  src.buffer=buf;
  src.playbackRate.value=rate;
  level.gain.value=0;
  level.gain.setValueAtTime(0,t);
  level.gain.linearRampToValueAtTime(gain,t+attack);
  level.gain.setValueAtTime(gain,t+Math.min(hold,len));
  level.gain.linearRampToValueAtTime(0,t+len);
  src.connect(level);
  level.connect(mix.event);
  src.start(t,offset);
  src.stop(t+len+.01);
  active.set(name,{src,level,start:t});
  fired[name]=(fired[name]||0)+1;
  src.onended=()=>{
    level.disconnect();
    if (active.get(name)?.src===src) active.delete(name);
  };
  return true;
}

function stopWave(fade,wait) {
  const t=mix.ctx.currentTime;
  if (ultras?.on) {
    mix.ultras.gain.setTargetAtTime(0,t,fade);
    ultras.src.stop(t+fade*5);
  }
  ultras={on:false,wait,left:0};
}

export function crowdGoal() {
  if (!mix || !audioLive()) return false;
  goalAt=mix.ctx.currentTime;
  // Стойка и рикошет могут предшествовать голу в одном шаге физики.
  for (const name of ['near_miss','whistles','applause','lift']) hush(name);
  stopWave(.09,E.goalUltrasPause);
  intensity=.27;
  applyIntensity(true);
  // У исходника почти полсекунды тихого входа. Оставляем паузу под сетку.
  return fire('goal_roar',E.goal,{offset:.29,attack:.16,hold:5.7,fade:9.4});
}

export function crowdGasp(strength=1,reason='miss') {
  if (!mix || !audioLive()) return false;
  const t=mix.ctx.currentTime;
  if (t-goalAt<4 || t-lastGasp<E.gaspCd) return false;
  const save=reason==='save', post=reason==='post';
  hush('lift',.27);
  const ok=fire('near_miss',E.gasp*strength,{
    delay:post ? .135 : .19, offset:save ? range(1.85,2.18) : post ? .16 : range(.74,1.24),
    attack:post ? .14 : .24, hold:save ? .68 : post ? 1.64 : 1.15, fade:2.45,
    rate:post?range(.94,1):range(.98,1.055),
  });
  if (ok) {
    lastGasp=t;
    if (save) crowdApplause(.65,'save');
  }
  return ok;
}

export function crowdApplause(strength=1,reason='intro') {
  if (!mix || !audioLive()) return false;
  const t=mix.ctx.currentTime;
  if (reason==='end') {
    stopWave(.26,E.goalUltrasPause);
    hush('whistles');
    hush('lift');
  }
  const brief=reason==='catch' || reason==='save';
  if (brief && (t-lastClap<E.clapCd || t-goalAt<5)) return false;
  const ok=fire('applause',E.applause*strength,brief
    ? {delay:reason==='save'?1.05:.26,offset:range(2.4,4.4),attack:.49,hold:1.1,fade:2.3}
    : {delay:reason==='end' ? .4 : 0,attack:.32,hold:3.1,fade:5.6});
  if (ok) lastClap=t;
  return ok;
}

export function crowdJeer(strength=1) {
  return fire('whistles',E.jeer*strength,{offset:.69,delay:.15,attack:.47,hold:1.32,fade:3.15});
}

export function updateCrowd(dt,onBreak=false) {
  ticks++;
  if (!mix || !audioLive()) return;
  if (onBreak!==paused) {
    paused=onBreak;
    mix.bus.gain.setTargetAtTime(paused?A.breakGain:1,mix.ctx.currentTime,.17);
  }
  applyIntensity();
  if (!started || paused || muted) return;
  const U=CONFIG.audio.ultras;
  if (!ultras) ultras={on:false,wait:U.firstGap,left:0};
  if (ultras.on) {
    ultras.left-=dt;
    if (ultras.left<=0) stopWave(U.fadeOut,range(U.minGap,U.maxGap));
    return;
  }
  ultras.wait-=dt;
  if (ultras.wait>0) return;
  if (intensity>U.calmBelow) { ultras.wait=U.retry; return; }
  const pick=Math.random()<U.drumShare?'drums_chant':'horns';
  const src=playLoop(pick,mix.ultras,Math.random()*(buffers[pick]?.duration||0));
  if (!src) { ultras.wait=U.retry; return; }
  const t=mix.ctx.currentTime;
  const level=U.gain*range(.78,1.12)*(pick==='horns'?1.52:1);
  mix.ultras.gain.setValueAtTime(0,t);
  mix.ultras.gain.setTargetAtTime(level*(1-.8*intensity),t,U.fadeIn);
  ultras={src,level,on:true,left:range(U.minLen,U.maxLen),wait:0};
}

// ===== Громкость =====

// Ползунок в меню. 0 — зал молчит совсем. Фон идёт непрерывно.
export function setCrowdVolume(v) {
  CONFIG.audio.master = Math.max(0, Math.min(1, v));
  muted = CONFIG.audio.master <= 0.001;
  if (!mix) return;
  mix.master.gain.setTargetAtTime(muted ? 0 : CONFIG.audio.master, mix.ctx.currentTime, 0.05);
}

// Подготовленный буфер клипа — для стендов. Шов петли проверяется по нему,
// а не по исходному файлу: щёлкает как раз то, что доехало до микшера.
export function crowdBuffer(name) {
  return buffers[name] || null;
}

// Уровень на выходе зала — приёмка микса. У каждого слоя должен быть свой
// числовой эталон, иначе после любой правки тракта громкость молча уедет, а
// на слух это читается расплывчатым «стало тише». Анализатор создаётся
// лениво: в обычной игре его нет вовсе.
let meter = null;
export function crowdPeak() {
  if (!mix) return null;
  if (!meter) {
    meter = mix.ctx.createAnalyser();
    meter.fftSize = 2048;
    mix.master.connect(meter);       // ответвление, звук идёт своим путём
  }
  const d = new Float32Array(meter.fftSize);
  meter.getFloatTimeDomainData(d);
  let peak = 0, sum = 0;
  for (const v of d) { const a = Math.abs(v); if (a > peak) peak = a; sum += v * v; }
  return { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4) };
}

// Для отладки и стендов: чем сейчас звучит зал.
export function crowdDebug() {
  if (!mix) return { ready: crowdReady(), mix: false };
  return {
    ready: crowdReady(),
    loaded: Object.keys(buffers),
    intensity,
    ticks, paused, reserve: !!mix.reserve, active:[...active.keys()],
    fired: { ...fired },                                    // 0 — значит главный цикл не зовёт updateCrowd
    wave: ultras ? { on: ultras.on, wait: +ultras.wait.toFixed(1), left: +ultras.left.toFixed(1) } : null,
    base: +mix.base.gain.value.toFixed(3),
    hot: +mix.hot.gain.value.toFixed(3),
    ultras: +mix.ultras.gain.value.toFixed(3),
    master: +mix.master.gain.value.toFixed(3),
    lp: Math.round(mix.lp.frequency.value),
  };
}
