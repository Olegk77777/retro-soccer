// Причёски: геометрия кодом плюс пружина для длинных волос.
//
// ПОЧЕМУ КОДОМ, А НЕ В МОДЕЛИ. Внешность у нас — данные (CLAUDE.md): стиль и
// цвет приходят из squad в data/packs/*/teams/*.json. Держать в glb пять
// вариантов шапки и прятать четыре — платить памятью и усложнять пересборку
// модели ради того, что строится тридцатью строками. К тому же голова у всех
// одна, а значит и посадка волос считается один раз.
//
// ПОЧЕМУ ПРУЖИНА, А НЕ КОСТИ. Добавить кости в риг Mixamo можно, но тогда все
// 25 клипов надо пересобирать, а в них новых костей нет — хвост будет стоять
// колом. Пружина на подвесе даёт то же самое (хвост отстаёт при разгоне и
// догоняет при остановке), не трогая ни одного клипа.
//
// ПОРЯДОК В КАДРЕ КРИТИЧЕН: updateLoco → mixer.update → updatePose → updateHair.
// Раньше нельзя — микшер и слой «живой корпус» перепишут поворот головы, и
// волосы поедут относительно черепа.
//
// ОСИ КОСТИ ГОЛОВЫ (замерены по риггу, а не угаданы):
//   локальный +Y — ВВЕРХ вдоль кости,
//   локальный +Z — ВПЕРЁД, в лицо,
//   локальный +X — влево.
// Первый заход считал перёд за −Z, и вся причёска встала задом наперёд:
// высокий край линии роста волос уехал на затылок, низкий налез на лоб —
// на экране это читалось повязкой на голове (фидбек Олега 27.07.2026).
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { addRim } from './rimlight.js';

// Профиль головы, СВЕРЕННЫЙ с tools/build-player-mesh.py → HEAD.
// (мировая высота в метрах, полуширина по X, полуглубина по Y, сдвиг по Y).
// Меняешь голову там — правь и здесь, иначе шапка сползёт с черепа.
// Сверку делает САМ СБОРЩИК (check_hair_profile): расхождение читается
// «повязкой на голове», а этот дефект в проекте уже дважды чинили глазами.
const HEAD_PROFILE = [
  [1.574, 0.021, 0.023, -0.047],
  [1.578, 0.031, 0.03, -0.048],
  [1.585, 0.042, 0.04, -0.043],
  [1.594, 0.051, 0.052, -0.032],
  [1.604, 0.056, 0.059, -0.023],
  [1.611, 0.059, 0.064, -0.0175],
  [1.621, 0.062, 0.071, -0.012],
  [1.628, 0.0645, 0.076, -0.0085],
  [1.639, 0.0675, 0.0815, -0.005],
  [1.649, 0.07, 0.085, -0.003],
  [1.662, 0.073, 0.089, -0.001],
  [1.675, 0.076, 0.0915, 0.0],
  [1.687, 0.076, 0.093, 0.001],
  [1.701, 0.0755, 0.0945, 0.0026],
  [1.715, 0.0765, 0.094, 0.0035],
  [1.728, 0.077, 0.093, 0.004],
  [1.742, 0.077, 0.0915, 0.003],
  [1.755, 0.0745, 0.088, 0.004],
  [1.768, 0.0705, 0.0825, 0.005],
  [1.78, 0.065, 0.0755, 0.006],
  [1.79, 0.058, 0.067, 0.0065],
  [1.799, 0.0495, 0.056, 0.007],
  [1.806, 0.0405, 0.045, 0.0075],
  [1.811, 0.032, 0.035, 0.008],
  [1.815, 0.0215, 0.023, 0.008],
];
const HEAD_BONE_Z = 1.6209;   // высота кости mixamorig:Head в рест-позе

export const HAIR = {
  // Пружина хвоста. freq — как часто он качается, damp — сколько раз перейдёт
  // через покой после остановки. Рабочая точка: 2–4 перехода. Один — палка,
  // шесть — резиновый шланг.
  freq: 1.75,        // Гц
  damp: 0.32,        // безразмерное затухание ζ
  gravity: 2.6,      // м/с², приведённая: полное g кладёт хвост вертикально
  maxTilt: 0.85,     // рад: дальше хвост не отклоняется (иначе уходит в череп)
  step: 0.008,       // с: шаг интегрирования, дальше дробим кадр на подшаги
  dtMax: 0.10,       // с: провал кадра длиннее просто пропускаем
  teleport: 1.5,     // м за кадр: больше — это смена ракурса повтора, не бег
  // Через каждые 4,5° край виска остаётся плавным на крупном плане.
  segments: 80,
};

// Стили. lowFront/lowBack — мировая высота нижнего края волос спереди и сзади
// (спереди линия выше: это и есть линия роста волос). grow — насколько шапка
// толще черепа. lift — приподнятая макушка (копна).
// ТОЛЩИНА ВОЛОС. Первый заход давал 9 мм — это не причёска, а купальная
// шапочка: на общем плане она читается тёмным пятном, натянутым на череп.
// Настоящая короткая стрижка добавляет 2 см и имеет ВИДИМЫЙ край.
const STYLES = {
  none: null,
  thin: { lowFront: 1.756, lowBack: 1.650, grow: 0.007, lift: 0.001 },
  short: { lowFront: 1.739, lowBack: 1.639, grow: 0.014, lift: 0.011 },
  afro: { lowFront: 1.733, lowBack: 1.638, grow: 0.036, lift: 0.030 },
  long: {
    lowFront: 1.740, lowBack: 1.634, grow: 0.020, lift: 0.014,
    // Хвост: подвес на затылке, длина и толщина в метрах
    // Замер показал, что при длине 14.5 см хвост сливался с шапкой и в
    // кадре не читался вовсе. 19 см — это как раз «собрал в хвост».
    tail: { z: 1.690, y: 0.098, len: 0.195, w: 0.062, thick: 0.046 },
  },
};

// Повтор заранее резервирует место только под длинные стрижки.
// В момент создания матча сама трёхмерная модель ещё может грузиться.
export function hasTail(look) {
  return !!STYLES[look?.hair]?.tail;
}

function profileAt(z) {
  const P = HEAD_PROFILE;
  if (z <= P[0][0]) return P[0];
  for (let i = 1; i < P.length; i += 1) {
    if (z <= P[i][0]) {
      const t = (z - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
      return [z,
        P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t,
        P[i - 1][2] + (P[i][2] - P[i - 1][2]) * t,
        P[i - 1][3] + (P[i][3] - P[i - 1][3]) * t];
    }
  }
  return P[P.length - 1];
}

// Геометрия общая у одинаковых стрижек. Материал кэшируем по цвету волос.
const geoCache = new Map();
const matCache = new Map();


/**
 * Развернуть все треугольники НАРУЖУ от центра объёма.
 *
 * Зачем не следить за порядком обхода руками. Первый заход собирал шапку
 * поясами и веером на макушке, и весь набор оказался вывернут внутрь. Замер:
 * нормаль веера макушки [0, −1, 0], то есть строго ВНИЗ. Материал у нас
 * односторонний (так и надо: двусторонний вдвое дороже и ловит z-fighting),
 * поэтому вывернутые грани просто отсекаются — на экране это лысая макушка
 * при кольце волос вокруг головы, ровно «повязка» из фидбека Олега.
 * Здесь то же самое, что делает recalc_face_normals в Blender: считаем, куда
 * смотрит грань относительно центра, и при несогласии переворачиваем ВЕСЬ
 * набор (у выпуклой шапки и у хвоста ориентация общая).
 */
function orientOutward(verts, idx) {
  let cx = 0, cy = 0, cz = 0;
  const n = verts.length / 3;
  for (let i = 0; i < n; i += 1) {
    cx += verts[i * 3]; cy += verts[i * 3 + 1]; cz += verts[i * 3 + 2];
  }
  cx /= n; cy /= n; cz /= n;
  let vote = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
    const vx = verts[c] - verts[a], vy = verts[c + 1] - verts[a + 1], vz = verts[c + 2] - verts[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const dx = (verts[a] + verts[b] + verts[c]) / 3 - cx;
    const dy = (verts[a + 1] + verts[b + 1] + verts[c + 1]) / 3 - cy;
    const dz = (verts[a + 2] + verts[b + 2] + verts[c + 2]) / 3 - cz;
    vote += Math.sign(nx * dx + ny * dy + nz * dz);
  }
  if (vote < 0) {
    for (let t = 0; t < idx.length; t += 3) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
  }
  return idx;
}

// У головы и подложки на лице один профиль. Угол 0 соответствует середине
// лба. Вокруг уха есть вырез, перед ним бакенбард, за ним линия уходит к шее.
function ease(lo, hi, v) {
  const t = THREE.MathUtils.clamp((v-lo)/(hi-lo), 0, 1);
  return t*t*(3-2*t);
}

// Цвет кожи и геометрия используют одну линию роста.
export function haircut(look) {
  return (look?.number || 0)%8;
}

export function hairline(style,variant,angle) {
  const st=STYLES[style] || STYLES.short;
  // Развёртка идёт от −π до π, а секции купола от 0 до 2π.
  // Приводим угол к одной стороне пробора, включая отдельные пряди.
  angle=Math.atan2(Math.sin(angle),Math.cos(angle));
  const a=Math.abs(angle), tight=style==='thin', cut=style==='short';
  const height=cut ? [.012,-.002,.008,.002,.004,-.005,.014,.006][variant] :
    style==='afro' ? (variant%2 ? .008:.004) : style==='long' ? .012 : .009;
  const corner=(tight ? .007 : cut ? .003+.002*Math.sin(variant) : .004)
    * Math.exp(-((a-.67-.043*Math.sin(variant+2*angle))**2)/.054);
  const part=cut && [1,3,5].includes(variant);
  // Небольшое скругление перед виском. У основания волос
  // ограничиваем ширину, чтобы под ухом не появлялся острый клин.
  const side=Math.abs(a-1.217-.012*Math.sin(variant));
  const fade=1-ease(.047,.205,side);
  const temple=1.708+height*.31-(.017+.007*Math.sin(variant+2))*fade
    +.0019*Math.sin(14*angle+variant)*fade;
  const sidePart=part ? Math.sin(variant)*.59 : style==='long' ? .32 : 0;
  // Отклоняем чёлку относительно пробора. У очень коротких стрижек
  // линия выше и ровнее, у длинных оставляем небольшие залысины.
  const fore=angle-sidePart;
  const fringe=(part ? .0051 : .0027)*Math.cos((part ? 3.6 : 6)*fore+variant)
    +(cut ? .0025:.0012)*Math.cos(9*fore-variant)*ease(.92,.04,a)
    +(cut && variant===5 ? .0055*ease(.42,0,Math.abs(fore-.18)) : 0);
  const sweep=part ? Math.sign(sidePart)*angle : 0;
  const fall=part ? ease(-.33,.55,sweep)*[0,.009,0,.005,0,.015][variant] : 0;
  const recede=(tight ? .005 : cut && variant===6 ? .008 : .003)
    *ease(.24,.72,a)*(.97+.29*Math.sin(variant+angle*2.));
  const brow=st.lowFront+height+corner+recede-(tight ? .37:.71)*fringe-fall;
  const front=THREE.MathUtils.lerp(brow,temple,ease(.46+(tight ? .084:0),1.13,a));
  const neck=st.lowBack+height-.003*Math.cos(7*angle+variant);
  return THREE.MathUtils.lerp(front,neck,ease(1.70,2.08,a))
    +.00106*Math.sin(17*angle+variant)+.00079*Math.cos(37*angle-variant);
}

// Одна карта направления прядей на все цвета и стрижки. Макушка в центре
// круга, у лба и на затылке наружное кольцо, без шва над переносицей.
let strands;
function strandTexture() {
  if (strands) return strands;
  const c=document.createElement('canvas');
  c.width=c.height=768;
  const g=c.getContext('2d',{willReadFrequently:true});
  g.scale(1.5,1.5);
  g.fillStyle='#787878';
  g.fillRect(0,0,512,512);
  g.translate(256,256);
  let state=985;
  const rnd=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
  for(let j=0;j<420;j++) {
    const a=j*.618034*Math.PI*2, bend=(rnd()-.5)*26+7*Math.sin(5*a);
    const root=100+rnd()*176, length=57+104*rnd();
    g.save();
    g.rotate(a);
    for(let i=0;i<9;i++) {
      const dx=7*(rnd()-.5), end=root+rnd()*35, start=Math.max(4,end-length-rnd()*25);
      const shine=rnd()>.55;
      g.strokeStyle=shine ? 'white' : 'black';
      g.lineWidth=i ? .5+1.1*rnd() : 5;
      g.globalAlpha=i ? .12+.48*rnd() : .11;
      g.beginPath();
      g.moveTo(end,dx);
      g.quadraticCurveTo(.5*(start+end),dx+bend,start,dx*.6+bend*.34);
      g.stroke();
    }
    g.restore();
  }
  strands=new THREE.CanvasTexture(c);
  strands.anisotropy=2;
  // Сразу доступна процедурная основа. В неё же загружается карта
  // волокон, одна на все стрижки. Не меняем материал после компиляции.
  strands.userData.ready=new THREE.ImageLoader().loadAsync('./textures/faces/strands.jpg?v=skin102').then(img=>{
    g.resetTransform();
    g.globalAlpha=.86;
    g.drawImage(img,0,0,768,768);
    // Короткие волоски на висках видны сквозь неровную кромку стрижки.
    // Маска живёт во внешнем кольце общей карты и следует за волокнами.
    // У дальнего плана mip-уровни собирают их в плотную массу.
    const pixels=g.getImageData(0,0,768,768), a=pixels.data;
    for(let y=0;y<768;y++)for(let x=0;x<768;x++){
      const i=(y*768+x)*4;
      const luma=a[i];
      a[i]=a[i+1]=a[i+2]=104+(luma-104)*1.41;
      const depth=1.-Math.sqrt((x-383.5)**2+(y-383.5)**2)/376.32;
      if(depth>.156 || depth<-.03) continue;
      const t=Math.atan2(y-383.5,x-383.5)+.19*depth;
      const curl=.004*Math.sin(t*21)+.006*Math.cos(t*39)+.004*Math.sin(t*83);
      const fibre=.027*Math.sin(t*493+1.6*Math.cos(t*73))+.014*Math.sin(t*887+.69);
      const root=depth+curl+fibre+(luma-104)*.00062;
      a[i+3]=255*ease(-.012,.112,root);
    }
    g.putImageData(pixels,0,0);
    strands.needsUpdate=true;
  }).catch(()=>console.warn('Нет карты волос, оставляем базовые пряди'));
  return strands;
}

function capGeometry(style,variant) {
  const st=STYLES[style], n=HAIR.segments;
  const tight=style==='thin', curly=style==='afro', long=style==='long';
  const volume=style==='short' ? [.34,1.03,.51,.59,.65,1.11,.29,.81][variant]
    : curly ? (variant%2 ? .43 : .79) : long ? .64:1;
  const swept=long ? .55 : tight || curly ? 0 : [.0,-1,.29,.89,.18,-.94,0,.16][variant];
  const grain=curly ? .0031 : tight ? .00038 : .00134;
  const verts=[],tones=[],idx=[],uv=[];
  const tau=Math.PI*2;
  const rows=[-.04,0,.027,.075,.14,.225,.315,.415,.52,.61,.69,.765,.836,.903,.956];
  // Основание погружено в кожу. Толщина отсчитывается от местной
  // кромки, даже если линия лба высоко на виске.
  function strand(a,t) {
    const low=hairline(style,variant,a);
    const layer=Math.max(0,t);
    const sin=Math.sin(a), cos=Math.cos(a);
    const z=low+(1.818-low)*Math.sin(layer*Math.PI/2);
    const p=profileAt(z), top=ease(1.735,1.818,z)*ease(0,.32,t);
    const crown=1-ease(1.800,1.818,z);
    // У висков и на затылке объём постепенно сходит на нет.
    // Одновременно на коже прорисованы отдельные короткие волосы.
    const side=ease(.71,1.15,Math.acos(cos));
    const startSide=(long ? .0011 : tight ? .0025 : .0021)*side;
    const root=t<0 ? -.006 : -.00121-startSide+(.00335+startSide)*ease(0,.158,t);
    const band=top*.69+.31*layer;
    const contour=1+.51*swept*sin+.17*Math.cos(2*a+variant)*crown;
    const wave=.44*Math.sin(11*a+layer*7+variant)+.38*Math.cos(19*a-12*layer)
             + .19*Math.cos(37*a+variant+13*layer);
    const curl=curly ? .47*Math.cos(28*layer+16*a)+.39*Math.cos(21*a-22*layer) : 0;
    const part=ease(.045,0,Math.abs(Math.sin(a-.58*swept+.22*layer)));
    const hairMass=st.grow*volume*contour*ease(0,curly ? .28 : .39,t);
    const growth=hairMass*(.17+.83*ease(1.695,1.782,z))*(1.-.20*side*(1.-top));
    const loft=t<0 ? 0 : growth+Math.min(1,layer*15)*grain*(wave+curl);
    const thick=root+(loft-growth*.59*part*Math.abs(swept))*crown;
    const taper=1-ease(1.815,1.818,z);
    const x=(p[1]+thick)*sin*taper+.011*swept*top;
    const y=z-HEAD_BONE_Z+top*(st.lift*volume*(.78+.22*contour)+(loft-growth)*.78);
    const depth=((p[2]+thick)*cos-p[3])*taper-.008*(1-taper)-.009*Math.abs(swept)*top;
    verts.push(x,y,depth);
    const tilt=a+variant*1.32+(.64*swept+.045)*top+.021*wave;
    const r=.49*(1-layer);
    uv.push(.5+r*Math.sin(tilt),.5+r*Math.cos(tilt));
    // Под углом пробора видны более тёмные корни. Мелкие прядки
    // у виска прорастают через этот слой до того, как он станет плотным.
    const shade=ease(.012,.27,layer);
    const roots=(.35+.65*shade)*(1.-.29*part*Math.abs(swept));
    const ribbon=.79+.21*Math.sin(39*tilt+1.4*wave);
    const value=Math.max(.128,(.84+.81*band+.21*wave+.13*curl)*roots*ribbon);
    tones.push(value*1.022,value,value*(.94+.14*(1.-shade)));
  }
  for (let row=0;row<rows.length;row++) {
    for(let j=0;j<n;j++) strand(tau*j/n,rows[row]);
    if (!row) continue;
    const first=(row-1)*n;
    for(let j=0;j<n;j++) {
      const u=first+j,v=first+((j+1)%n);
      idx.push(u,v,v+n,u,v+n,u+n);
    }
  }
  const top=verts.length/3;
  strand(0,1);
  for(let j=0;j<n;j++) idx.push(top-n+j,top-n+(j+1)%n,top);
  orientOutward(verts,idx);
  // Переход от тонкой кромки к коже. Тёмная подложка уходит
  // внутрь черепа. При повороте головы за прядями нет просвета.
  const root0=verts.length/3;
  for(const level of [0,2,3,4,5]) {
    for(let j=0;j<n;j++) {
      const v=level*n+j, a=tau*j/n;
      const back=level===0 ? .004 : level===2 ? .0021 : .00125;
      verts.push(verts[3*v]-back*Math.sin(a),verts[3*v+1]-.00055,verts[3*v+2]-back*Math.cos(a));
      uv.push(.5+.33*Math.sin(a),.5+.33*Math.cos(a));
      tones.push(.265,.249,.232);
    }
  }
  for(let i=0;i<4;i++)for(let j=0;j<n;j++){
    const u=root0+i*n+j,v=root0+i*n+(j+1)%n;
    idx.push(u,v,v+n,u,v+n,u+n);
  }
  const fieldCount=idx.length;

  // Привязка к тому же треугольнику, который виден на экране.
  // Вычисление новой точки на непрерывном профиле давало зазоры в
  // несколько миллиметров на завитках и у макушки при взгляде сбоку.
  function lock(a,t,lift,tint,drop=0) {
    const angle=((a/tau-Math.floor(a/tau))*n)%n;
    const j=Math.floor(angle), x=angle-j;
    let i=1;
    while(i<rows.length-2 && rows[i+1]<t)i++;
    const y=Math.min(1,(t-rows[i])/(rows[i+1]-rows[i]));
    const u=i*n+j,v=i*n+(j+1)%n;
    const from=u, mid=x>y ? v : u+n, to=v+n;
    const first=1-Math.max(x,y), last=Math.min(x,y), middle=Math.abs(x-y);
    for(let k=0;k<3;k++) {
      const p=3*from+k,q=3*mid+k,r=3*to+k;
      verts.push(verts[p]*first+verts[q]*middle+verts[r]*last);
      tones.push((tones[p]*first+tones[q]*middle+tones[r]*last)*tint);
    }
    const tilt=Math.PI*.5*ease(.19,.96,t);
    verts[verts.length-3]+=lift*Math.sin(a)*Math.cos(tilt);
    verts[verts.length-2]+=lift*Math.sin(tilt)-drop;
    verts[verts.length-1]+=lift*Math.cos(a)*Math.cos(tilt);
    for(let k=0;k<2;k++) {
      const at=uv[from*2+k]*first+uv[mid*2+k]*middle+uv[to*2+k]*last;
      uv.push(.5+(at-.5)*.713);
    }
  }
  // На ближнем плане над общей поверхностью видны пряди, собранные
  // в сужающиеся пучки. Они входят в тот же меш и не требуют прозрачности.
  let seed=0x145267+variant;
  const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  const count=tight ? 273 : curly ? 872 : 642;
  for (let j=0;j<count;j++) {
    const a=j*2.3999632;
    const t=j%4===0 ? .023+rand()*.127 : .061+rand()*.72;
    const bend=curly ? (rand()-.5)*.126 : swept*.034+(rand()-.5)*.041;
    const dir=swept*.152+(.5-rand())*.064;
    const span=(tight ? .068 : curly ? .073 : .161)*(.74+rand()*.69);
    const w=(curly ? .021 : tight ? .009 : .010)*(.45+rand()*.84);
    const lift=(tight ? .00081 : curly ? .0023 : .0016)*(.59+rand()*.79);
    const tint=.78+rand()**2*1.53;
    const start=verts.length/3;
    for(let k=0;k<4;k++) {
      const f=k/3;
      const tilt=a+dir*f+bend*Math.sin(f*Math.PI);
      const h=Math.min(.956,t+span*f);
      const point=lift*(Math.sin(f*Math.PI)*1.28-.62);
      const width=w*(k===0 ? .08 : k===3 ? .096 : 1);
      lock(tilt-width,h,point,tint*.73);
      lock(tilt,h,point+(k>0 && k<3 ? lift*.64 : 0),tint);
      lock(tilt+width,h,point,tint*.84);
      if (!k) continue;
      for (let v=start+3*(k-1);v<start+3*(k-1)+2;v++) idx.push(v,v+1,v+4,v,v+4,v+3);
    }
  }
  // Тонкие волоски в переходе от лба к виску. Начало погружено
  // в кожу, над ним перехлёст с основной массой волос. На эфирной
  // сетке этих треугольников нет, кожа сохраняет мягкую подложку.
  for(let j=0;j<510;j++) {
    const a=-1.48+2.96*(j+rand())/510;
    const temple=ease(.69,1.12,Math.abs(a));
    const drift=.073*swept+.028*temple*Math.sign(a)+.064*(rand()-.5);
    const drop=(.00078+rand()**1.3*.0034)*(1.+.54*temple);
    const lift=.00193+temple*.00219+rand()*.00193;
    const width=.00072+.00116*rand();
    const span=.078+.119*rand(), tone=.87+1.23*rand();
    const start=verts.length/3;
    for(let k=0;k<4;k++) {
      const f=k/3, angle=a+drift*f;
      const w=width*(k===0 ? .24 : k===3 ? .15 : 1);
      const h=span*f*(.56+.44*f);
      const root=lift*(k===0 ? -.29 : k===1 ? .69 : k===2 ? .79 : -.39);
      for(const s of [-1,1])lock(angle+s*w,h,root,tone*(1.-.35*f),drop*(1-f));
      const v=start+2*k;
      if(k)idx.push(v-2,v-1,v+1,v-2,v+1,v);
    }
  }
  const near=new THREE.BufferGeometry();
  near.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
  near.setAttribute('color',new THREE.Float32BufferAttribute(tones,3));
  near.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  near.setIndex(idx);
  near.computeVertexNormals();
  // Одинаковые буферы вершин и индексов, разная длина отрисовки.
  const far=new THREE.BufferGeometry();
  for (const [name,a] of Object.entries(near.attributes)) far.setAttribute(name,a);
  far.setIndex(near.index);
  far.setDrawRange(0,fieldCount);
  return {near,far};
}

// Пряди собраны у затылка, после резинки расходятся и сужаются к концу.
// Вершины идут по дуге вдоль направления покоя. Продольные пряди
// читают ту же круговую текстуру, что и основная часть причёски.
function tailGeometry(t) {
  const sides=25, v=[], idx=[], tones=[], uv=[];
  // Доля длины, полнота пучка, свет. Верхние ряды уходят внутрь волос.
  const rings=[[-.067,.34,.62],[-.03,.64,.88],[0,.74,.89],[.036,.63,.65],
    [.042,.595,.21],[.052,.61,.28],[.078,.60,.29],[.084,.55,.23],
    [.103,.69,.76],[.145,.92,.9],[.23,1,.93],[.35,.974,.98],
    [.47,.916,1],[.57,.864,.94],[.70,.738,1.05],[.81,.592,1.04],
    [.898,.455,1.08],[.975,.227,.85],[1,.043,.66]];
  const axis=1/Math.hypot(1,.34);
  for(let k=0;k<rings.length;k++) {
    const [s,fat,shade]=rings[k];
    const tied=s<.095;
    for(let i=0;i<sides;i++) {
      const a=i*Math.PI*2/sides;
      const lock=.64*Math.sin(a*8+2*s)+.37*Math.cos(a*5-4*s);
      const loose=tied ? 0 : ease(.08,.3,s);
      const u=s+lock*ease(.72,1,s)*.048;
      const swing=a-.31*s+.058*Math.sin(s*6+a*2);
      const bulk=fat*(1+.135*lock*loose);
      const d=.5*t.thick*Math.cos(swing)*bulk;
      const bow=Math.sin(Math.max(0,s)*Math.PI);
      const x=.5*t.w*Math.sin(swing)*bulk+.004*bow*Math.cos(s*5);
      const y=-t.len*axis*u-.34*axis*d+.006*bow;
      const z=-t.len*axis*.34*u+axis*d-.017*bow+.016*ease(.043,-.066,s);
      v.push(x,y,z);
      const light=shade*(1+loose*lock*.27);
      tones.push(light,light,light*.97);
      const r=.344-.32*s;
      uv.push(.5+r*Math.sin(a),.5+r*Math.cos(a));
      if(k) {
        const j=(k-1)*sides+i, n=(k-1)*sides+(i+1)%sides;
        idx.push(j,n,n+sides,j,n+sides,j+sides);
      }
    }
  }
  const end=(rings.length-1)*sides;
  for(let k=1;k<sides-1;k++) idx.push(0,k+1,k,end,end+k,end+k+1);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(tones,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(orientOutward(v,idx));
  geo.computeVertexNormals();
  return geo;
}

function material(colorHex) {
  const key = colorHex || '#241812';
  if (matCache.has(key)) return matCache.get(key);
  const col = new THREE.Color(key).multiplyScalar(2.6).add(new THREE.Color(.0041,.0035,.0031));
  // У светлых волос тёмное основание и холодные блики, без жёлтого канта.
  if(col.r>.39)col.multiply(new THREE.Color(.55,.63,.86));
  if(col.r<.076)col.multiply(new THREE.Color(1.44,1.51,1.72));
  const map=strandTexture();
  const m = new THREE.MeshLambertMaterial({
    color: col, map, emissiveMap:map, vertexColors:true, alphaTest:.42,
    // Тот же уровень, что у кожи: без него причёска на вечернем поле
    // проваливается в чёрный силуэт. Число одно на обоих — CONFIG.player.emissive.
    emissive: col.clone().multiplyScalar(CONFIG.player.emissive.skin*(col.r>.12 ? .69:1)),
  });
  // Макушка — то место, где контровик от мачт читается лучше всего.
  addRim(m, CONFIG.atmosphere.rim.hairScale);
  matCache.set(key, m);
  return m;
}

// Временные — свои на каждую роль. Один общий вектор здесь недопустим:
// направление покоя нужно ЖИВЫМ до самого конца шага, а его легко затереть.
const _anchor = new THREE.Vector3();
const _rest = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _qBone = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _mRel = new THREE.Matrix4();

/**
 * Причёска игрока. Живёт на кости головы; хвост качается на пружине.
 * Возвращает null, если стиль «лысый» или кости нет.
 */
export class HairRig {
  /**
   * @param headScale {x,y,z} — во столько раз личный морф раздул череп по
   *   осям кости (см. src/headshape.js). Шапка ОБЯЗАНА повторить эти
   *   множители: она построена по СТАТИЧНОМУ профилю черепа, а зазор у линии
   *   роста волос всего 1.2 мм у стрижки `thin` — расширенный морфом череп
   *   проткнул бы её насквозь, и вышла бы «повязка на голове» (фидбек
   *   27.07.2026). Работает это только потому, что морфы формы черепа —
   *   ЧИСТЫЕ масштабы вокруг высоты кости, а локальный ноль шапки лежит
   *   ровно на ней: значит достаточно перемножить, без пересборки геометрии
   *   и без раздутия кэша стрижек.
   */
  constructor(model, look, headScale) {
    const style = look?.hair || 'short';
    const st = STYLES[style];
    const hs = headScale || { x: 1, y: 1, z: 1 };
    this.bone = model.getObjectByName('mixamorigHead');
    this.tail = null;
    if (!st || !this.bone) return;

    model.updateMatrixWorld(true);
    // Кость Mixamo живёт в своём масштабе (сантиметры), и его надо погасить,
    // иначе геометрия в метрах приедет в сто раз больше.
    //
    // ГАСИМ РОВНО МАСШТАБ АРМАТУРЫ, А НЕ ВЕСЬ МИРОВОЙ. Первый заход снимал
    // масштаб из МИРОВОЙ матрицы кости, а в ней сидят ещё и личные рост со
    // сложением игрока (model.scale = modelScale·tall·wide), — шапка получалась
    // строго в метрах и НЕ росла вместе с фигурой. Замер в игре: у крупного
    // игрока (scale 1.24) макушка головы торчала над куполом шапки на 1 см, а
    // на уровне лба между черепом и шапкой оставалось 0.6 мм при том, что у
    // гранёных колец рассинхрон граней сам по себе больше. Череп протыкал
    // шапку, от неё оставался пояс вокруг головы — ровно «повязка на голове»
    // из фидбека Олега 27.07.2026. Матрица кости ОТНОСИТЕЛЬНО МОДЕЛИ даёт
    // чистый масштаб арматуры (0.01), и причёска дальше масштабируется
    // model.scale заодно с головой — то есть всегда точно по черепу.
    const rel = _mRel.copy(model.matrixWorld).invert().multiply(this.bone.matrixWorld);
    const e = rel.elements;
    const sx = Math.hypot(e[0], e[1], e[2]) || 1;
    const sy = Math.hypot(e[4], e[5], e[6]) || 1;
    const sz = Math.hypot(e[8], e[9], e[10]) || 1;

    const color = (look && look.hairColor) || '#241812';
    const mat = material(color);
    this.textureReady=mat.map.userData.ready;

    const variant = haircut(look);
    const key = style + '|' + variant;
    if (!geoCache.has(key)) geoCache.set(key, capGeometry(style,variant));
    this.cuts=geoCache.get(key);
    const cap = new THREE.Mesh(this.cuts.near, mat);
    cap.scale.set(hs.x / sx, hs.y / sy, hs.z / sz);
    cap.frustumCulled = false;
    this.bone.add(cap);
    this.cap = cap;

    if (st.tail) {
      const tk = `tail|${look && look.hair}`;
      if (!geoCache.has(tk)) geoCache.set(tk, tailGeometry(st.tail));
      const pivot = new THREE.Object3D();
      // Минус: подвес хвоста на ЗАТЫЛКЕ, а +Z кости смотрит в лицо.
      pivot.position.set(0, hs.y * (st.tail.z - HEAD_BONE_Z) / sy,
                         -hs.z * st.tail.y / sz);
      pivot.scale.set(hs.x / sx, hs.y / sy, hs.z / sz);
      const mesh = new THREE.Mesh(geoCache.get(tk), mat);
      mesh.frustumCulled = false;
      pivot.add(mesh);
      this.bone.add(pivot);
      // В покое хвост висит вниз и НАЗАД — как лёг бы под своим весом.
      this.rest = new THREE.Vector3(0, -1, -0.34).normalize();
      this.len = st.tail.len;
      this.tail = pivot;
      this.tip = new THREE.Vector3();
      this.vel = new THREE.Vector3();
      this.ready = false;
    }
  }

  /** Сбрасывать при телепорте: старт матча, вход/выход из повтора, смена
   *  ракурса в серии повторов. Иначе хвост подбрасывает от «скачка» на 45 м. */
  reset() {
    if (this.tail) this.ready = false;
  }

  update(dt) {
    if (!this.tail) return;
    const t = this.tail;
    t.updateWorldMatrix(true, false);
    // Точка подвеса берётся из мировой матрицы подвеса: она зависит от позиции,
    // а не от поворота, поэтому наш же прошлый поворот её не портит.
    const anchor = _anchor.setFromMatrixPosition(t.matrixWorld);
    // Хвост построен в координатах МОДЕЛИ, а пружина считается в МИРЕ: длину
    // берём из масштаба подвеса (ось Y локально идёт вдоль хвоста). Иначе у
    // высокого игрока пружина тянула бы кончик к точке короче самого меша.
    const me = t.matrixWorld.elements;
    const len = this.len * (Math.hypot(me[4], me[5], me[6]) || 1);
    // А вот направление ПОКОЯ обязано считаться от КОСТИ ГОЛОВЫ, а не от
    // подвеса: подвес мы сами вращаем каждый кадр, и «покой», взятый из него,
    // поехал бы следом за хвостом — пружина считала бы себя всегда в покое.
    this.bone.getWorldQuaternion(_qBone);
    const restW = _rest.copy(this.rest).applyQuaternion(_qBone).normalize();
    const restTipX = anchor.x + restW.x * len;
    const restTipY = anchor.y + restW.y * len;
    const restTipZ = anchor.z + restW.z * len;

    if (!this.ready) {
      this.tip.set(restTipX, restTipY, restTipZ);
      this.vel.set(0, 0, 0);
      t.quaternion.identity();
      this.ready = true;
      return;
    }
    // Телепорт (повтор, новый ракурс, начало матча) — не разгон, а разрыв
    if (this.tip.distanceToSquared(anchor) > HAIR.teleport * HAIR.teleport) {
      this.tip.set(restTipX, restTipY, restTipZ);
      this.vel.set(0, 0, 0);
      t.quaternion.identity();
      return;
    }

    const w = Math.PI * 2 * HAIR.freq;
    const k = w * w;
    const c = 2 * HAIR.damp * w;
    let left = Math.min(dt, HAIR.dtMax);
    // Подшаги фиксированной длины: на 30 fps планшета и 60 fps ПК причёска
    // обязана вести себя ОДИНАКОВО, иначе размах уезжает вдвое.
    const steps = Math.max(1, Math.ceil(left / HAIR.step));
    const h = left / steps;
    for (let i = 0; i < steps; i += 1) {
      this.vel.x += (k * (restTipX - this.tip.x) - c * this.vel.x) * h;
      this.vel.y += (k * (restTipY - this.tip.y) - c * this.vel.y - HAIR.gravity) * h;
      this.vel.z += (k * (restTipZ - this.tip.z) - c * this.vel.z) * h;
      this.tip.x += this.vel.x * h;
      this.tip.y += this.vel.y * h;
      this.tip.z += this.vel.z * h;
    }

    // Жёсткая длина: волосы не резиновые
    _dir.set(this.tip.x - anchor.x, this.tip.y - anchor.y, this.tip.z - anchor.z);
    const d = _dir.length() || 1;
    _dir.multiplyScalar(1 / d);

    // Ограничение угла: без него хвост на резком развороте уходит в череп
    const dot = Math.max(-1, Math.min(1, _dir.dot(restW)));
    const ang = Math.acos(dot);
    if (ang > HAIR.maxTilt) {
      _dir.lerp(restW, 1 - HAIR.maxTilt / ang).normalize();
    }
    // При торможении и развороте волосы упираются в шею. В осях головы
    // передняя граница зависит от отклонения пучка мимо плеча.
    _dir.applyQuaternion(_qInv.copy(_qBone).invert()).normalize();
    const limit=-.035+.29*ease(.20,.68,Math.abs(_dir.x));
    if (_dir.z>limit) {
      const stretch=Math.sqrt((1-limit*limit)/Math.max(.00001,1-_dir.z*_dir.z));
      _dir.set(_dir.x*stretch,_dir.y*stretch,limit).normalize();
      this.vel.applyQuaternion(_qInv);
      this.vel.z=Math.min(0,this.vel.z);
      this.vel.applyQuaternion(_qBone);
    }
    t.quaternion.setFromUnitVectors(this.rest, _dir);
    this.tip.copy(_dir.applyQuaternion(_qBone)).multiplyScalar(len).add(anchor);
  }
}
