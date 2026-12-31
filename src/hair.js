// Посадка по профилю головы. Локальные +Y к макушке, +Z к носу.
// Порядок в кадре — микшер, корпус и голова, физика волос, выбор камеры.
// В повторе и между кадрами движок подставляет записанные положения узлов.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { HairMotion, groomKind } from './hair-motion.js';
import { combGeometry } from './hair-groom.js';
import { Comb, hairSurface, hairShadow } from './hair-light.js';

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
  [1.715, 0.0762, 0.0942, 0.003],
  [1.728, 0.0768, 0.094, 0.0031],
  [1.742, 0.0762, 0.0911, 0.0034],
  [1.755, 0.074, 0.0873, 0.0041],
  [1.768, 0.0705, 0.0825, 0.005],
  [1.78, 0.065, 0.0755, 0.006],
  [1.79, 0.058, 0.067, 0.0065],
  [1.799, 0.0495, 0.056, 0.007],
  [1.806, 0.0405, 0.045, 0.0075],
  [1.811, 0.032, 0.035, 0.008],
  [1.815, 0.0215, 0.023, 0.008],
  [1.817, 0.012, 0.013, 0.008],
];
const HEAD_BONE_Z = 1.6209;   // высота кости mixamorig:Head в рест-позе

const HAIR={segments:88};
const STYLES={
  none:null,
  buzz:{lowFront:1.751,lowBack:1.651,grow:.0019,lift:.0014},
  thin:{lowFront:1.756,lowBack:1.650,grow:.007,lift:.001},
  short:{lowFront:1.739,lowBack:1.639,grow:.014,lift:.011},
  afro:{lowFront:1.733,lowBack:1.638,grow:.036,lift:.030},
  long:{lowFront:1.740,lowBack:1.634,grow:.018,lift:.012},
};

// Под машинку. Причёски нет, край роста виден щетиной на коже.
const SHAVED={lowFront:1.745,lowBack:1.651};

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

function ease(lo, hi, v) {
  const t = THREE.MathUtils.clamp((v-lo)/(hi-lo), 0, 1);
  return t*t*(3-2*t);
}

export function haircut(look) {
  return (look?.number || 0)%8;
}

// Отступ самой стрижки от края роста: лоб, бок, затылок, в метрах. Между
// ними волос короче пяти миллиметров. Его рисует кожа, поверх лежат нити.
const TAPER={buzz:[.003,.006,.014],thin:[.004,.009,.024],short:[.003,.008,.020],
  afro:[.003,.005,.010],long:[.002,.004,.006]};

/**
 * Край волос над данным углом головы, 0 — середина лба, π — затылок.
 * Ухо стоит между 1,42 и 1,86 рад, его верх на 1,708 м. Бачок кончается у
 * середины уха, над раковиной и за ней остаётся полоска чистой кожи.
 * С признаком cap возвращает нижний край стрижки, без бачка и с отступом.
 */
export function hairline(style,variant,angle,cap=false) {
  const st=style==='none' ? SHAVED : STYLES[style] || STYLES.short, mix=THREE.MathUtils.lerp;
  // Развёртка идёт от −π до π, а секции купола от 0 до 2π.
  // Приводим угол к одной стороне пробора, включая отдельные пряди.
  angle=Math.atan2(Math.sin(angle),Math.cos(angle));
  const a=Math.abs(angle), cut=style==='short', tight=style==='thin'||style==='buzz'||style==='none';
  const height=cut ? [.012,-.002,.008,.002,.004,-.005,.014,.006][variant] :
    style==='afro' ? (variant%2 ? .008:.004) : style==='long' ? (variant===1?.018:.009) : .009;
  // Залысины над углами лба: у каждого своя глубина.
  const bay=tight ? [.005,.009,.013,.006,.010,.003,.008,.012][variant] : cut ? .003+.002*Math.sin(variant) : .004;
  const corner=bay*Math.exp(-((a-.67-.043*Math.sin(variant+2*angle))**2)/.054);
  const part=cut && [1,3,5].includes(variant);
  const sidePart=part ? Math.sin(variant)*.59 : style==='long' ? .32 : 0;
  // Отклоняем чёлку относительно пробора. У очень коротких стрижек
  // линия выше и ровнее, у длинных оставляем небольшие залысины.
  const fore=angle-sidePart;
  const fringe=(part ? .0051 : .0027)*Math.cos((part ? 3.6 : 6)*fore+variant)
    +(cut && variant===5 ? .0055*ease(.42,0,Math.abs(fore-.18)) : 0);
  const sweep=part ? Math.sign(sidePart)*angle : 0;
  const fall=part ? ease(-.33,.55,sweep)*[0,.009,0,.005,0,.015][variant] : 0;
  const recede=(tight ? .005 : cut && variant===6 ? .008 : .003)
    *ease(.24,.72,a)*(.97+.29*Math.sin(variant+angle*2.));
  const brow=st.lowFront+height+corner+recede-(tight ? .33:.71)*fringe-fall
    +(part?.007+.003*Math.cos(5*fore):cut?.001:0);
  // От угла лба линия уходит вниз и назад к бачку, потом огибает ухо.
  const temple=1.7135+.25*height, arch=1.7145-.09*(a-1.64)**2;
  const burn=1.681+[0,-.005,.007,-.003,.004,-.008,.010,.001][variant];
  let side=mix(temple,arch,ease(1.22,1.46,a));
  if(!cap) side-=(side-burn)*ease(1.12,1.21,a)*(1-ease(1.395,1.465,a));
  const nape=st.lowBack+.5*height-.0022*Math.cos(5*a+variant);
  const behind=mix(1.672,nape,ease(2.05,2.75,a));
  const line=mix(mix(brow,side,ease(.50,1.10,a)),behind,cap ? ease(1.84,2.32,a) : ease(1.87,2.05,a));
  if(!cap) return line;
  const [front,flank,back]=TAPER[style] || TAPER.short;
  return line+mix(mix(front,flank,ease(.62,1.05,a)),back,ease(1.95,2.6,a))
    +(style==='buzz'?.38:1)*(.00106*Math.sin(17*angle+variant)+.00079*Math.cos(37*angle-variant));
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
  const atlas=document.createElement('canvas');
  atlas.width=2048;atlas.height=1024;
  const tex=atlas.getContext('2d');
  // В углу за круглой развёрткой головы остаётся место для ворса.
  // Делаем бесшовный образец с запасом для сглаживания на границе.
  // Красный канал несёт толщину завитка, зелёный и синий — наклон.
  const pile=document.createElement('canvas');
  pile.width=pile.height=144;
  const under=pile.getContext('2d');
  under.fillStyle='#278080';
  under.fillRect(0,0,144,144);
  for(let i=0;i<138;i++){
    const x=8+128*rnd(),y=8+128*rnd(),a=6.283*rnd();
    const r=3.5+9*rnd(),e=.38+.5*rnd(),turn=2.1+4*rnd();
    const tone=55+139*rnd();
    for(let j=0;j<7;j++){
      const radius=r*(.78+.48*rnd()),start=rnd()*1.9;
      const val=j?Math.round(tone*(.51+.72*rnd())):22;
      under.lineWidth=j?.53+rnd():6;
      under.globalAlpha=j?.68:.83;
      const dx=x+2.2*rnd(),dy=y+2.2*rnd();
      for(let u=dx-128;u<165;u+=128)for(let v=dy-128;v<165;v+=128){
        if(u<-18||v<-18)continue;
        for(let k=0;k<8;k++){
          const t=start+k*turn/8,angle=a+Math.atan2(e*Math.cos(t),-Math.sin(t));
          const bright=Math.round(val*(.83+.17*Math.cos(t*2-1)));
          under.strokeStyle='rgb('+bright+','+Math.round(127+115*Math.sin(angle))+','+Math.round(127+115*Math.cos(angle))+')';
          under.beginPath();
          under.ellipse(u,v,radius,radius*e,a,t,t+turn/8+.04);
          under.stroke();
        }
      }
    }
  }
  function crown(){
    tex.drawImage(c,0,0,1024,1024);
    tex.drawImage(pile,0,880);
    tex.fillStyle='#808080';
    tex.fillRect(0,0,30,32);
  }
  crown();
  // Базовый рисунок на время загрузки, мягкие края у каждой пряди.
  for(let i=0;i<16;i++){
    const x=1024+i%8*128,y=(i>>3)*512;
    const fade=tex.createLinearGradient(x,y,x+128,y);
    for(const [at,a] of [[0,0],[.18,.72],[.5,.95],[.82,.72],[1,0]]){
      fade.addColorStop(at,'rgba(122,122,122,'+a+')');
    }
    tex.fillStyle=fade;tex.fillRect(x,y,128,512);
  }
  strands=new THREE.CanvasTexture(atlas);
  strands.anisotropy=4;
  // Сразу доступна процедурная основа. В неё же загружается карта
  // волокон, одна на все стрижки. Не меняем материал после компиляции.
  const radial=new THREE.ImageLoader().loadAsync('./textures/faces/strands.jpg?v=contact155').then(img=>{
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
      a[i+3]=255*ease(-.022,.062,root);
    }
    g.putImageData(pixels,0,0);
    crown();
    strands.needsUpdate=true;
  }).catch(()=>console.warn('Нет карты макушки, оставляем базовые пряди'));
  const locks=new THREE.ImageLoader().loadAsync('./textures/faces/locks.png?v=whistle160').then(img=>{
    tex.clearRect(1024,0,1024,1024);
    tex.drawImage(img,1024,0,1024,1024);
    strands.needsUpdate=true;
  }).catch(()=>console.warn('Нет отдельных прядей, оставляем базовую карту'));
  strands.userData.ready=Promise.all([radial,locks]);
  return strands;
}

/**
 * Одна стрижка на всех, кто её носит. Движение и цвет у каждого свои.
 *
 * Купол с подложкой готов сразу, общему плану его хватает. Тысячи отдельных
 * прядей растут потом кусками по миллисекунде, иначе команда из полутора
 * десятков причёсок держала бы обложку больше полусекунды. Сетки остаются
 * теми же объектами, в них меняется только наполнение.
 */
export class Cut {
  constructor(style,variant,kind) {
    this.near=new THREE.BufferGeometry();
    this.far=new THREE.BufferGeometry();
    this.filaments=new THREE.BufferGeometry();
    // Программа видеокарты зависит от того, есть ли у сетки нормали. С пустыми
    // буферами она собирается сразу та, что понадобится готовым волоскам.
    for(const name of ['position','normal']) this.filaments.setAttribute(name,new THREE.BufferAttribute(new Int8Array(0),3,true));
    this.steps=growHair(this,style,variant,kind);
    this.steps.next();
    this.ready=new Promise(done=>{this.done=done;});
  }
  // До заданного времени по часам страницы. Без срока — сразу до конца.
  grow(until=Infinity) {
    while(this.steps) {
      if(!this.steps.next().done) { if(performance.now()>until) return; }
      else { this.steps=null; this.done(); }
    }
  }
}

// Пока страница ждёт сеть и видеокарту, у неё есть свободные миллисекунды.
// В Safari такого сигнала нет, там берём понемногу по таймеру.
const waiting=[];
let booked=false;
function tend(deadline) {
  booked=false;
  const spare=deadline?.didTimeout===false ? deadline.timeRemaining() : 0;
  // Скрытую вкладку никто не видит, в ней дробить работу незачем.
  waiting[0].grow(globalThis.document?.hidden ? Infinity : performance.now()+Math.min(9,Math.max(4,spare)));
  while(waiting.length && !waiting[0].steps) waiting.shift();
  book();
}
function book() {
  if(booked || !waiting.length) return;
  booked=true;
  if(globalThis.requestIdleCallback) requestIdleCallback(tend,{timeout:250});
  else setTimeout(tend,16);
}

const cuts=new Map();
function cutFor(style,variant,kind) {
  const key=kind+'|'+variant;
  let cut=cuts.get(key);
  if(!cut) {
    cuts.set(key,cut=new Cut(style,variant,kind));
    waiting.push(cut);
    book();
  }
  return cut;
}

/** Готовая стрижка целиком, без ожидания. */
export function capGeometry(style,variant,kind) {
  const cut=new Cut(style,variant,kind);
  cut.grow();
  return cut;
}

// Сетку стрижки храним сжатой. Её делят все, кто так пострижен, в том числе
// на дальней камере: у неё свой список граней по тем же вершинам.
function dress(cut,attributes,index,field) {
  // Прежние буферы на видеокарте освобождаются вместе с куполом.
  cut.near.dispose();
  cut.far.dispose();
  for(const [name,attr] of Object.entries(attributes)) {
    cut.near.setAttribute(name,attr);
    cut.far.setAttribute(name,attr);
  }
  cut.near.setIndex(index);
  cut.far.setIndex(field);
  cut.far.setDrawRange(0,field.length);
}

function squeeze(Type,list,scale) {
  const out=new Type(list.length);
  for(let i=0;i<out.length;i++) out[i]=Math.round(list[i]*scale);
  return out;
}

function* growHair(cut,style,variant,kind) {
  const st=STYLES[style], n=HAIR.segments;
  const tight=style==='thin'||style==='buzz', curly=style==='afro', long=style==='long';
  const volume=style==='short' ? [.29,.79,.47,.57,.65,.81,.24,.62][variant]
    : curly ? (variant%2 ? .33 : .66) : long ? .30:1;
  const swept=long ? .14 : tight || curly ? 0 : [.0,-1,.29,.89,.18,-.94,0,.16][variant];
  const grain=curly ? .00158 : tight ? .00038 : long ? .00074 : .00134;
  const verts=[],tones=[],idx=[],uv=[],bind=[],fibre=[];
  const tau=Math.PI*2;
  const rows=[-.04,0,.027,.075,.14,.225,.315,.415,.52,.61,.69,.765,.836,.903,.956];
  const rim=Array.from({length:n},(_,j)=>hairline(style,variant,tau*j/n,true));
  // Плотность растёт от края: у лба за сантиметр, на виске и затылке за два.
  // Просвет закрывают короткие волосы, нарисованные на коже.
  function thinning(j,t){
    const a=tau*j/n, b=Math.acos(Math.cos(a)), side=ease(.73,1.3,b);
    const up=(1.818-rim[j])*Math.sin(Math.max(0,t)*Math.PI/2)*1000;
    // На длинных волосах оставляем плотное основание под хвостом.
    if(long)return Math.max(.84*ease(1.56,.65,b)*(1-ease(.0,.138+.018*Math.sin(33*a),t)),
      .95*(1-ease(0,14+3*Math.cos(21*a+variant),up)));
    return (.80+.20*side)*(1-ease(-1,(tight?12:9)+side*13+2*Math.cos(21*a+variant),up));
  }
  // Основание погружено в кожу. Толщина отсчитывается от местной
  // кромки, даже если линия лба высоко на виске.
  function strand(j,t) {
    const a=tau*j/n, low=rim[j];
    const layer=Math.max(0,t);
    const sin=Math.sin(a), cos=Math.cos(a);
    const z=low+(1.818-low)*Math.sin(layer*Math.PI/2);
    const p=profileAt(z), top=ease(1.735,1.818,z)*ease(0,.32,t);
    const crown=1-ease(1.800,1.818,z);
    // У висков и на затылке объём постепенно сходит на нет.
    // Одновременно на коже прорисованы отдельные короткие волосы.
    const side=ease(.71,1.15,Math.acos(cos));
    // Стрижка начинается вровень с кожей и набирает толщину за два-три
    // сантиметра. Иначе нижний край висит над виском козырьком шлема. Если
    // утопить его в кожу, череп обрежет пряди ровной ломаной линией.
    const up=(z-low)*1000, thickness=style==='buzz' ? .0018 : .0034;
    const root=t<0 ? -.005 : long ? -.0006-.0011*side+(.0038+.0011*side)*ease(0,.081,t)
      : .0004+thickness*ease(0,16+16*side,up);
    const band=top*.69+.31*layer;
    const contour=1+(.51*swept*sin+.17*Math.cos(2*a+variant))*crown;
    const wave=.44*Math.sin(11*a+layer*7+variant)+.38*Math.cos(19*a-12*layer)
             + .19*Math.cos(37*a+variant+13*layer);
    const curl=curly ? .47*Math.cos(28*layer+16*a)+.39*Math.cos(21*a-22*layer) : 0;
    const part=ease(.045,0,Math.abs(Math.sin(a-.58*swept+.22*layer)));
    const hairMass=st.grow*volume*contour*ease(0,curly ? .28 : .39,t);
    const growth=hairMass*(.17+.83*ease(1.695,1.782,z))*(1.-.20*side*(1.-top));
    const loft=t<0 ? 0 : (growth+Math.min(1,layer*15)*grain*(wave+curl))*(long?.49:1);
    // На виске и за ухом длина плавно сходит на нет. Высокий зачёс
    // остаётся над лбом, не расширяя затылок под прямым углом.
    const trim=long?0:ease(1.761,1.676,z)*ease(.65,1.64,Math.acos(cos));
    const thick=root+(loft-growth*.59*part*Math.abs(swept))*(1.-.74*trim)*crown-
      (long?.00191*top:.00235*trim*ease(0,.13,t));
    const taper=1-ease(1.817,1.818,z);
    const x=(p[1]+thick)*sin*taper+.011*swept*top;
    const y=z-HEAD_BONE_Z+top*(st.lift*volume*(.78+.22*contour)+(loft-growth)*.78*crown);
    // Начало координат кости на 4–5 мм впереди профиля GLB.
    // Если это пропустить, на затылке кожа режет даже середину стрижки.
    const depth=((p[2]+thick)*cos-p[3])*taper-.008*(1-taper)-.00445-.0024*Math.abs(swept)*top;
    // Под кудрями нет гладкого купола. Рельеф задаём в координатах
    // головы, чтобы не получить звезду из сходящихся на макушке рёбер.
    if(curly){
      const dx=x*297,dy=(y-.095)*275,dz=(depth+.009)*314;
      const roll=.48*Math.sin(dx+.68*dy+variant)*Math.cos(1.17*dz-.86*dy)
        +.32*Math.sin(.71*dz+1.15*dx-dy)+.2*Math.cos(1.45*dx-1.12*dz);
      // На затылке под коротким срезом остаётся плотный слой корней.
      // Глубокие впадины между локонами начинаются выше этого слоя.
      const nape=ease(-.07,-.82,cos)*ease(.0,.15,layer)*ease(.48,.255,layer);
      const tuft=.0026*nape+ease(.04,.24,layer)*(.0032*roll-.0018)*(1.-.82*nape);
      verts.push(x+tuft*x*10,y+tuft*(y-.095)*8.4,depth+tuft*(depth+.009)*8.9);
    }else verts.push(x,y,depth);
    const tilt=a+variant*1.32+(.64*swept+.045)*top+.021*wave;
    const r=.49*(1-layer);
    uv.push(.25+.5*r*Math.sin(tilt),.5+r*Math.cos(tilt));
    bind.push(-1,thinning(j,layer),.125*ease(.18,.83,layer),.34);
    fibre.push(-sin*layer,1-layer,-cos*layer);
    // Под углом пробора видны более тёмные корни. Мелкие прядки
    // у виска прорастают через этот слой до того, как он станет плотным.
    const shade=long ? ease(.012,.27,layer) : ease(2,20+18*side,up);
    const roots=(long ? .55+.45*shade : .66+.34*shade)*(1.-.29*part*Math.abs(swept));
    const ribbon=curly ? .79 : .81+.155*Math.sin(39*tilt+1.4*wave);
    const value=Math.max(.128,(.84+.81*band+.21*wave+.13*curl)*roots*ribbon);
    const base=style==='buzz' ? .52*value+.63*roots+.55*(1.-shade) : long ? .57*value+.29*roots:value*1.05+.23*trim*(1.-shade);
    tones.push(base*1.002,base,base*(.955+.12*(1.-shade)));
  }
  for (let row=0;row<rows.length;row++) {
    for(let j=0;j<n;j++) strand(j,rows[row]);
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
  // Тёмная подложка под прядями, чтобы при повороте головы не было просвета.
  // Там, где стрижка редеет, она уходит под кожу: на коже нарисованы короткие
  // волосы, а край подложки читался чёрной полосой вокруг головы.
  const root0=verts.length/3;
  for(const [i,level] of [0,2,3,4,5].entries()) {
    const deep=[.60,.48,.38,.31,.27][i];
    for(let j=0;j<n;j++) {
      const v=level*n+j, a=tau*j/n;
      const back=level===0 ? .004 : (level===2 ? .0021 : .00125)+.012*thinning(j,rows[level]);
      verts.push(verts[3*v]-back*Math.sin(a),verts[3*v+1]-.00055,verts[3*v+2]-back*Math.cos(a));
      uv.push(.25+.165*Math.sin(a),.5+.33*Math.cos(a));
      bind.push(-1,thinning(j,rows[level]),0,.09);
      fibre.push(0,1,0);
      tones.push(deep,deep*.94,deep*.875);
    }
  }
  for(let i=0;i<4;i++)for(let j=0;j<n;j++){
    const u=root0+i*n+j,v=root0+i*n+(j+1)%n;
    idx.push(u,v,v+n,u,v+n,u+n);
  }
  // Общий план берёт часть тех же вершин. Число рядов у лба выше,
  // чем на гладкой макушке. Подложка у виска закрывает зазор у кожи.
  const field=[],levels=[0,2,4,6,8,9,10,11,12,13,14];
  for(let i=0;i<n;i+=2){
    const j=(i+2)%n;
    for(let k=1;k<levels.length;k++){
      const a=levels[k-1]*n,b=levels[k]*n;
      field.push(a+i,a+j,b+i,a+j,b+j,b+i);
    }
    const l=levels[levels.length-1]*n,b=root0+3*n;
    field.push(l+i,l+j,top,root0+i,root0+j,b+i,root0+j,b+j,b+i);
  }
  orientOutward(verts,field);
  // Локоны растут на уже вычисленной поверхности. Между соседними
  // меридианами интерполируем её координаты. Так не нужно заново считать
  // профиль лба, пробор и высоту кости для каждого шага мелкого завитка.
  function surface(a,t){
    t=Math.min(1,Math.max(0,t));
    const u=((a/tau)%1+1)%1*n,j=Math.floor(u)%n,x=u-Math.floor(u);
    let row=1;
    while(row+1<rows.length && t>rows[row+1])row++;
    const k=row+1;
    const y=(t-rows[row])/((rows[k]??1)-rows[row]);
    const i0=3*(row*n+j),i1=3*(row*n+(j+1)%n);
    const j0=k===rows.length?3*top:i0+3*n;
    const j1=k===rows.length?3*top:i1+3*n;
    const at=d=>(verts[i0+d]*(1-x)+verts[i1+d]*x)*(1-y)+(verts[j0+d]*(1-x)+verts[j1+d]*x)*y;
    return [at(0),at(1),at(2)];
  }
  // Точка на черепе под краем стрижки, высота в метрах мира.
  function skull(a,z,out=0){
    const p=profileAt(z);
    return [(p[1]+out)*Math.sin(a),z-HEAD_BONE_Z,(p[2]+out)*Math.cos(a)-p[3]-.00445];
  }
  const edge=a=>hairline(style,variant,a,true);
  // Оттенки в светлых прядях бывают выше единицы. Половинная точность
  // сохраняет этот диапазон. Для единичных направлений хватает байта.
  const ways={
    position:()=>new THREE.BufferAttribute(squeeze(Int16Array,verts,32767),3,true),
    color:()=>{
      const half=new Uint16Array(tones.length);
      for(let i=0;i<half.length;i++) half[i]=THREE.DataUtils.toHalfFloat(tones[i]);
      return new THREE.Float16BufferAttribute(half,3);
    },
    uv:()=>new THREE.BufferAttribute(squeeze(Uint16Array,uv,65535),2,true),
    // Номер узла целый, остальные три числа — доли.
    binding:()=>{
      const all=squeeze(Int16Array,bind,8192);
      for(let i=0;i<all.length;i+=4) all[i]=bind[i];
      return new THREE.BufferAttribute(all,4);
    },
    fibre:()=>new THREE.BufferAttribute(squeeze(Int8Array,fibre,127),3,true),
  };
  const size=verts.length/3, damp=new Int8Array(size*4);
  for(let i=0;i<size;i++) damp[i*4+3]=curly ? -82 : tight ? 83 : 65;
  const dome=Object.fromEntries(Object.entries(ways).map(([name,make])=>[name,make()]));
  dome.gather=new THREE.BufferAttribute(damp,4,true);
  dress(cut,dome,idx,field);
  cut.near.computeVertexNormals();
  const smooth=squeeze(Int8Array,cut.near.attributes.normal.array,127);
  for(const geo of [cut.near,cut.far]) geo.setAttribute('normal',new THREE.BufferAttribute(smooth,3,true));
  yield;

  const {normals,gather,filaments}=yield* combGeometry({verts,idx,tones,uv,bind,fibre,field,skull,edge},kind,variant,surface);
  const full={};
  for(const [name,make] of Object.entries(ways)) { yield; full[name]=make(); }
  yield;
  const join=(head,tail,width)=>{
    const all=new Int8Array(head.length+tail.length);
    all.set(head); all.set(tail,head.length);
    return new THREE.BufferAttribute(all,width,true);
  };
  full.gather=join(damp,gather,4);
  full.normal=join(smooth,squeeze(Int8Array,normals,127),3);
  yield;
  dress(cut,full,idx,field);
  cut.filaments.dispose();
  for(const [name,attr] of Object.entries(filaments.attributes)) cut.filaments.setAttribute(name,attr);
  cut.filaments.setIndex(filaments.index);
}

const rel=new THREE.Matrix4(),point=new THREE.Vector3();
export class HairRig {
  constructor(model,look,headScale){
    const style=look?.hair||'short',kind=groomKind(look);
    this.bone=model.getObjectByName('mixamorigHead');
    if(!STYLES[style]||!this.bone)return;
    model.updateMatrixWorld(true);
    // Исключаем только масштаб скелета. Рост игрока и личная форма
    // головы должны одинаково влиять на кожу, причёску и её движение.
    rel.copy(model.matrixWorld).invert().multiply(this.bone.matrixWorld);
    const hs=headScale||{x:1,y:1,z:1};
    const scale=point.setFromMatrixScale(rel);
    this.cuts=cutFor(style,haircut(look),kind);
    this.motion=new HairMotion(kind);
    this.comb=new Comb(this.motion);
    const mat=hairSurface(look?.hairColor,strandTexture(),this.comb);
    this.textureReady=Promise.all([mat.map.userData.ready,this.cuts.ready]);
    const cap=this.cap=new THREE.Mesh(this.cuts.near,mat);
    cap.scale.set(hs.x/scale.x,hs.y/scale.y,hs.z/scale.z);
    cap.frustumCulled=false;
    cap.customDepthMaterial=hairShadow(mat);
    this.bone.add(cap);
    const veil=hairSurface(look?.hairColor,mat.map,this.comb,'fringe');
    veil.userData.power=mat.userData.power;
    const edge=this.fringe=new THREE.Mesh(this.cuts.near,veil);
    edge.frustumCulled=false;
    cap.add(edge);
    const tip=hairSurface(look?.hairColor,mat.map,this.comb,'filaments');
    tip.userData.power=mat.userData.power;
    const layer=this.filaments=new THREE.Mesh(this.cuts.filaments,tip);
    layer.frustumCulled=false;
    layer.renderOrder=1;
    layer.onBeforeRender=renderer=>{
      const height=renderer.getRenderTarget()?.height||renderer.domElement.height;
      tip.userData.pixel.value=1.5/Math.max(1,height);
    };
    cap.add(layer);
    if(this.motion.guides.count){
      this.body=new Float32Array(12);
      this.joints=['Neck','Spine2','LeftArm','RightArm'].map(n=>model.getObjectByName('mixamorig'+n));
    }
  }
  reset(){this.motion?.reset()}
  update(dt){
    if(!this.cap)return;
    this.cap.updateWorldMatrix(true,false);
    if(this.body){
      rel.copy(this.cap.matrixWorld).invert();
      for(let i=0;i<this.joints.length;i++){
        const bone=this.joints[i];
        bone.getWorldPosition(point).applyMatrix4(rel).toArray(this.body,i*3);
      }
    }
    this.motion.advance(dt,this.cap.matrixWorld.elements,CONFIG.atmosphere.wind,this.body,CONFIG.weather.wet?1:0);
  }
  render(range){
    if(!this.cap)return;
    // Крупный план раньше срока. Пряди нужны сейчас, доращиваем за один раз.
    if(range<6.3)this.cuts.grow();
    this.comb.close.value=1-ease(3.1,6.3,range);
    this.fringe.visible=this.filaments.visible=this.comb.close.value>0;
    if(range<13)this.cap.geometry=this.cuts.near;
    if(range>15)this.cap.geometry=this.cuts.far;
    this.cap.material.userData.power.value=this.comb.enabled?1:0;
    if(this.comb.enabled)this.comb.upload();
  }
}
