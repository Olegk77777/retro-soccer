// Короткие монофонические образцы для Web Audio. Моделируем удар по оболочке,
// собственные частоты предмета и шорох контакта. В матче каждый вариант
// строится только при первом обращении. Порядок игры не расходует случайность ИИ.
import { sequence } from './match-random.js';
import { CONFIG } from './config.js';

const circle = 2 * Math.PI;

// Материал задают резонансы [Гц, амплитуда, время затухания в мс, спад тона]
// и полосы трения [низ, верх, амплитуда, затухание в мс, задержка в мс].
// Короткий верх кожи приходит раньше удара в воздух внутри мяча.
const materials = {
  kick: [.19, [[133,1,18,.32],[222,.42,13,.13],[397,.32,10],[685,.23,9]],
    [[480,4150,1.63,7],[125,1350,1.54,15,3],[1730,6800,.26,13,10]]],
  pass: [.145, [[144,.87,14,.18],[279,.42,10],[481,.3,9],[760,.2,6]],
    [[280,2760,1.63,7],[1000,5240,.56,5,3],[150,670,.44,14,7]]],
  touch: [.105, [[158,.76,10,.17],[319,.29,6],[460,.18,5]],
    [[240,1650,1.45,6],[1250,3600,.69,5]]],
  trap: [.135, [[127,.84,13,.2],[235,.37,10],[476,.17,7]],
    [[280,1800,1.11,8],[810,3250,.47,9,5],[260,850,.38,14,14]]],
  head: [.13, [[148,.94,17,.22],[232,.66,11],[364,.4,10]],
    [[120,1250,.86,9],[500,2200,.22,6]]],
  bounce: [.145, [[111,1,21,.23],[197,.47,14],[367,.21,8]],
    [[90,880,.68,10],[340,1650,.54,7,4]]],
  post: [.81, [[125,.91,31,.18],[206,.65,85],[417,.44,122],[689,.47,88],
    [1143,.37,73],[1654,.19,54],[2490,.18,30]],
    [[140,3550,1.26,12],[1230,6350,.87,7],[250,900,.58,33,8]]],
  board: [.38, [[91,1,49,.18],[177,.55,39],[306,.36,31],[513,.2,19]],
    [[125,1980,1.07,12],[360,2740,.9,12,26],[160,840,.5,34,57]]],
  net: [.42, [[136,.68,25,.28],[326,.19,21],[511,.12,19]],
    [[240,2250,.88,21],[1950,6100,.38,22,9],[520,4370,.73,37,28],
     [750,3250,.4,15,66],[1030,5050,.19,33,112],[170,900,.38,51,42]]],
  catch: [.2, [[149,.82,16,.33],[301,.46,9]],
    [[250,2040,1.12,8],[1230,4820,.85,9,6],[160,790,1.16,17,27]]],
  parry: [.16, [[169,.87,16,.19],[327,.39,10],[577,.27,9]],
    [[200,2110,1.21,9],[1100,6140,1.75,8],[520,3750,.83,13,9]]],
  // Ладони расходятся по швам мяча. Без низкой ноты бутсы.
  throw: [.22, [], [[240,1850,.68,26],[1460,5300,.32,23,6],
    [620,3100,.73,16,19],[320,1300,.38,27,37]]],
  block: [.155, [[118,.9,16,.23],[256,.47,12],[325,.19,7]],
    [[150,1150,1,10],[480,2710,.59,9,4]]],
  stud: [.125, [], [[670,3800,.95,11],[1780,6300,.33,13,7],[220,970,.8,15,12]]],
  splash: [.262, [], [[160,920,1.27,29],[650,4200,1.14,26,3],
    [1080,8480,.69,42,15],[780,3900,.74,41,38],[1880,5250,.3,26,94]]],
  // Низкий глухой толчок и два коротких шороха ткани при расхождении.
  shoulder: [.24, [[84,.71,18,.34],[151,.42,12,.15]],
    [[120,950,.9,20],[600,4660,.46,16,6],[340,2900,.48,27,27],[540,3020,.14,25,66]]],
  slide: [.53, [[99,.46,35,.16]], [[120,1350,.86,31],[960,5440,.72,58,7],
    [290,2860,1.05,70,39],[1500,6900,.41,65,83],[210,1480,.58,66,146]]],
};

// Вода на траве и частые короткие капли на навесе над микрофоном.
// Записываем хвосты по кругу и связываем края шумовой дорожки.
export function rainBed(rate,channel) {
  const rand=sequence(319498+431*channel);
  const n=Math.floor(rate*5.83), join=Math.floor(rate*.08);
  const data=new Float32Array(n+join);
  let slow=0,fast=0;
  for(let i=0;i<data.length;i++) {
    const white=2*rand()-1;
    slow+=.04*(white-slow);
    fast+=.53*(white-fast);
    data[i]=.17*(fast-slow)+.23*slow;
  }
  for(let i=0;i<join;i++) {
    const t=i*Math.PI/(2*join);
    data[i]=data[n+i]*Math.cos(t)+data[i]*Math.sin(t);
  }
  for(let m=0;m<1410;m++) {
    const at=Math.floor(n*rand()), hz=840+rand()*3680;
    const vol=.024+rand()**4*.19;
    const decay=Math.exp(-1/((.0018+rand()*.006)*rate));
    let level=vol;
    for(let i=0;level>.001;i++) {
      data[(at+i)%n]+=level*Math.sin(i*circle*hz/rate)*(.38+.62*rand());
      level*=decay;
    }
  }
  return data.slice(0,n);
}

function finish(out) {
  let peak = .001;
  for (let i=0; i<out.length; i++) {
    out[i] *= Math.min(1,i/23,(out.length-1-i)/130);
    peak = Math.max(peak,Math.abs(out[i]));
  }
  for (let i=0; i<out.length; i++) out[i] *= .98/peak;
  return out;
}

export function impact(rate, type, variant) {
  const [seconds, tones, bands] = materials[type];
  const rand = sequence(70721 + 923 * variant + type.charCodeAt(0));
  const out = new Float32Array(Math.ceil(rate*seconds));
  for (const [freq,amp,ms,fall=0] of tones) {
    const w = circle * freq * (.974 + .052 * rand()) / rate;
    const decay = Math.exp(-1000/(ms*rate)), relax = Math.exp(-88/rate);
    let phase=0, drop=fall, level=amp;
    for (let i=0; i<out.length && level>.0001; i++) {
      phase += w * (1+drop);
      drop *= relax;
      out[i] += level * Math.sin(phase);
      level *= decay;
    }
  }
  for (const [lo,hi,amp,ms,delay=0] of bands) {
    const a=1-Math.exp(-circle*lo/rate), b=1-Math.exp(-circle*hi/rate);
    const start=Math.round(delay*(.86+.28*rand())*rate/1000);
    const decay=Math.exp(-1000/(ms*rate));
    let high=0, low=0, level=amp;
    for (let i=start; i<out.length && level>.0001; i++) {
      high += b*(2*rand()-1-high);
      low += a*(high-low);
      out[i] += level*(high-low)*Math.min(1,(i-start)/42);
      level *= decay;
    }
  }
  return finish(out);
}

// Горошина не отбивает ровные доли. На входе и выходе струи слышен воздух,
// на полке меняются давление, частота трели и расстройка двух камер.
export function whistle(rate, seconds, variant) {
  const rand=sequence(9182+variant*79);
  const out=new Float32Array(Math.round(seconds*rate));
  const pitch=3060+rand()*260;
  let a=0,b=0,pea=0,wind=0;
  for (let i=0; i<out.length; i++) {
    const t=i/rate, left=seconds-t;
    const breath=Math.min(1,t/.033,left/.083);
    const pressure=breath*(1-.078*t/seconds+.017*Math.sin(26*t));
    wind += .32*(2*rand()-1-wind);
    pea += circle*(29+10*pressure+4*Math.sin(41*t)+6*wind)/rate;
    const pulse=.76+.21*Math.sin(pea)+.09*Math.cos(2.17*pea);
    const f=pitch*(.883+.12*pressure+.005*Math.sin(pea)+.016*wind);
    a += circle*f/rate;
    b += circle*(f*1.087+19*Math.sin(t*17))/rate;
    const sound=.67*Math.sin(a)+.37*Math.sin(b)+.115*Math.sin(2*a);
    out[i]=breath*(sound*pulse*pressure+.27*wind+.08*(2*rand()-1));
  }
  return finish(out);
}

export function signals(cue) {
  if (typeof cue === 'number') return [[0,cue,1]];
  return CONFIG.audio.field.signals[cue];
}

// Одна импульсная характеристика чаши на всё поле. Первые отражения от
// ярусов различимы, поздние сливаются в короткий рассеянный хвост.
export function stands(rate) {
  const A=CONFIG.audio.field;
  const out=new Float32Array(Math.round(rate*A.tail));
  const rand=sequence(4981);
  for (const [delay,level] of A.reflections) out[Math.round(delay*rate)]=level;
  let lp=0;
  for (let i=Math.floor(rate*.065);i<out.length;i++) {
    const t=i/rate-.065;
    lp += .37*(2*rand()-1-lp);
    out[i] += lp * Math.min(1,t/.042) * Math.exp(-t*6.7)*.015*Math.sqrt(48000/rate);
  }
  return out;
}
