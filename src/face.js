// Базовая карта головы, волос, ушей и блеска плюс отдельная UV-карта кожи.
// Вторая карта загружается независимо. В ней нет зрачков и открытого рта.
// Процедурная основа остаётся у судей, у старых составов и при сбое сети.
//
// Геометрия даёт веки, скулы, нос и объём губ. Шейдер gaze.js рисует
// взгляд. На коже остаются брови, ресницы, линия рта и щетина. На эфирном плане эти детали собираются
// в полутон, на повторе и стенде сохраняют форму без квадратных текселей.
//
// РАЗВЁРТКА ГОЛОВЫ (задана там же, build_head). Цилиндрическая:
//   u — угол вокруг головы, 0.5 РОВНО ПО ЦЕНТРУ ЛИЦА, дальше по кругу;
//       шов уходит на затылок и закрывается
//       RepeatWrapping — поэтому текстура обязана быть бесшовной по краям,
//       то есть слева и справа у неё ровный тон кожи.
//   v — высота: 0 подбородок, 1 макушка.
// Уши используют ту же цилиндрическую проекцию, центры по u = 0.25 / 0.75.
//
// Внешность в data/packs/*/teams/*.json → squad: skin, hair, hairColor, beard, face, iris.
// Форма подогнана под портрет. head.lids хранит долю прикрытия каждого
// века в покое. Для старых составов остаются отличия по хешу фамилии.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { hairline, haircut } from './hair.js';
import { hairTint } from './hair-light.js';

// Какую часть головы закрывает карта портрета: полуразмах по углу, верх и низ
// в миллиметрах от линии глаз. Совпадает со SPAN в tools/bake-faces.mjs.
export const PRINT={angle:1.75, top:75, bottom:-118};

export const FACE = {
  // Цилиндрическая развёртка: большая часть ширины уходит на виски и затылок.
  // 768×384 для профиля без UV. Когда загружены отдельные губы и брови,
  // основной слой обслуживает уши, виски и блеск, ему хватает 512×256.
  w: 768,
  h: 384,
  // Высоты в долях развёртки (v): 0 — подбородок, 1 — макушка
  // Доли высоты головы. Сверены с HEAD в tools/build-player-mesh.py:
  // подбородок 1.574, глаза 1.6885, макушка 1.815.
  vMouth: .0525/.241,
  vNose: 0.307,
  vEye: .1145/.241,
  vBrow: .535,
  vHair: 0.725,       // линия волос
  vTemple: 0.56,
  // Полуширина лица в долях оборота: ±60° = ±1/6
  uFace: 1 / 6,
  eyeGap: .425/(Math.PI*2),      // доля оборота от центра до зрачка (замер: asin(3.2/7.7))
};

// --- мелкая утварь -----------------------------------------------------------
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Детерминированный «кубик» 0..1 по фамилии и номеру канала. */
function roll(seed, k) {
  let h=seed ^ Math.imul(k+1,0x9e3779b1);
  h=Math.imul(h^(h>>>16),0x85ebca6b);
  h=Math.imul(h^(h>>>13),0xc2b2ae35);
  return ((h^(h>>>16))>>>0)/4294967296;
}

function smooth(a,b,x) {
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

function parseHex(hex) {
  const n = Number.parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Смешать два цвета в sRGB-байтах. Работаем именно в байтах: canvas живёт
 *  в sRGB, и попытка считать здесь «по-линейному» даёт грязь. */
function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function css(c, alpha = 1) {
  return alpha >= 1
    ? `rgb(${c[0]},${c[1]},${c[2]})`
    : `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

/** Щетина из хеша фамилии, когда у игрока нет поля beard.
 *  Явное значение в составе имеет приоритет, включая чисто выбритое лицо. */
function beardOf(seed) {
  const r = roll(seed, 41);
  if (r < 0.72) return 'none';
  if (r < 0.93) return 'stubble';
  return 'goatee';
}

// --- рисование ---------------------------------------------------------------
const cache = new Map(), skinMaps=new Map();

// Весь стадион пользуется одной картой из четырёх радужек. Центр,
// оттенок и масштаб остаются личными, даже у двух кареглазых игроков.
const irisMap={value:null}, hasIris={value:0};
const pores={value:null}, poreScale={value:0};
const pixels=new THREE.TextureLoader();
let irisReady, grainReady;
function pigment(path,name) {
  return pixels.loadAsync(path).then(tex=>{
    tex.flipY=false;
    tex.colorSpace=THREE.SRGBColorSpace;
    tex.name=name;
    tex.anisotropy=2;
    return tex;
  });
}
function irisTexture() {
  return irisReady ??=pigment('./textures/faces/irises.jpg?v=arena164','iris').then(tex=>{
    irisMap.value=tex;
    hasIris.value=1;
  }).catch(()=>console.warn('Нет карты радужек, оставляем процедурный рисунок'));
}

// Одна нейтральная высотная карта для всех оттенков кожи от лба до
// ключиц. Мип-уровни гасят поры на дальнем плане и на косых гранях.
function microRelief() {
  return grainReady ??=pixels.loadAsync('./textures/faces/pores.jpg?v=arena164').then(tex=>{
    tex.name='skin/pores';
    tex.flipY=false;
    tex.wrapS=tex.wrapT=THREE.MirroredRepeatWrapping;
    pores.value=tex;
    poreScale.value=1;
  }).catch(()=>console.warn('Мелкий рельеф кожи отключён'));
}

export function skinDetail(shader) {
  shader.uniforms.uPores=pores;
  shader.uniforms.uPoreScale=poreScale;
  // Производные положения дают касательные поверхности в пространстве
  // вида. Рельеф поворачивается вместе с головой и не ползёт за камерой.
  shader.fragmentShader=/* glsl */`
    uniform sampler2D uPores;
    uniform float uPoreScale;
    float skinGrain(vec2 coord) {
      return (texture2D(uPores,coord).r-.5804)*uPoreScale;
    }
    vec3 reliefNormal(vec3 N,vec3 P,float layer) {
      vec3 X=dFdx(P), Y=dFdy(P);
      vec3 Tx=cross(Y,N), Ty=cross(N,X);
      float area=dot(X,Tx);
      vec3 slope=(Tx*dFdx(layer)+Ty*dFdy(layer))*sign(area)/max(1.e-10,abs(area));
      return normalize(N-slope*min(1.,.184/max(.001,length(slope))));
    }
  `+shader.fragmentShader;
}

// Одна личная карта на обе позы рта, альбом, матч и все камеры повтора.
// В shader.uniforms попадают те же объекты, в том числе при компиляции
// до окончания загрузки. Скелет и движение от времени ответа не зависят.
function faceSurface(look,base) {
  const id=look.face;
  const key=id+'|'+look.skin;
  if(skinMaps.has(key)) return skinMaps.get(key);
  const {r,g,b}=base.userData.complexion;
  const tone={value:new THREE.Vector4(r/.37626,g/.19462,b/.13014,0)};
  const print={value:null};
  const skin={tone,print,irisMap,hasIris};
  const path='./textures/faces/'+id+'.jpg?v=arena164';
  const ready=id ? pigment(path,'skin/'+id).then(tex=>{
    print.value=tex;
    tone.value.w=1;
    return true;
  }).catch(()=>{
    // Без карты возвращаем нарисованные черты на ту же текстуру.
    console.warn('Нет карты лица '+id+', используем базовую кожу');
    // Холст тот же: размер картинки на видеокарте менять нельзя, а криком и
    // спокойным лицом она одна.
    const g=base.image.getContext('2d');
    g.globalCompositeOperation='copy';
    g.drawImage(faceTexture({...look,face:null}).image,0,0,base.image.width,base.image.height);
    base.needsUpdate=true;
    return false;
  }) : false;
  skin.pigment=Promise.resolve(ready);
  skin.ready=Promise.all([skin.pigment,irisTexture(),microRelief()]).then(([ok])=>ok);
  skinMaps.set(key,skin);
  return skin;
}

// Тон в составе подобран на глаз по снимкам, он темнее и желтее настоящего
// пигмента. По портретам-исходникам у смуглой кожи альбедо выше, а у всякой
// больше красного и синего за счёт крови. Без этой поправки под честным
// светом светлая кожа выходит восковой, а тёмная сливается с тенью. Доли
// зелёного и синего берём не ниже замеренных у живой кожи: телевизионный
// контраст съедает синий, и смуглое лицо становится рыжим.
function skinTone(hex) {
  const c=new THREE.Color(hex), lum=.21*c.r+.72*c.g+.07*c.b;
  const {lift,from,to,blood,green,blue}=CONFIG.player.skinLight.tone;
  const k=1+lift*(1-smooth(from,to,lum));
  c.r*=k*blood[0]; c.g*=k*blood[1]; c.b*=k*blood[2];
  c.g+=.75*Math.max(0,green*c.r-c.g); c.b+=.75*Math.max(0,blue*c.r-c.b);
  c.convertLinearToSRGB();
  return [c.r,c.g,c.b].map(v=>Math.round(255*Math.min(1,v)));
}

// Короткая стрижка вблизи: плитка кожи с лежащими волосками толщиной 0,08 мм.
// Красный канал — густота, с которой волосок появляется, зелёный — его тон.
// Верхним рисуем тот, что появляется раньше: при любой густоте пряди целые.
// Синий — щетина после машинки, доля закрытой кожи. Доля честно усредняется
// на уменьшении, поэтому зерно видно с того же расстояния, что на снимке.
export const NAP={size:24, shorn:.16};
let nap;
export function napTexture() {
  if(nap) return nap;
  const N=384, px=N/NAP.size, count=2300, data=new Uint8Array(N*N*4);
  const gate=new Float32Array(N*N).fill(1), tone=new Float32Array(N*N).fill(.42), shorn=new Float32Array(N*N);
  let state=90187;
  const rnd=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  for(let i=0;i<count;i++) {
    const at=1-i/count, x0=rnd()*N, y0=rnd()*N, length=(3+4.2*rnd())*px;
    // Соседи собираются в прядки: наклон общий на пять миллиметров кожи.
    const swirl=.16*Math.sin(x0/N*6.283*3+2*Math.sin(y0/N*6.283*2))+.10*Math.sin(y0/N*6.283*4+1.7);
    const lean=swirl+(rnd()-.5)*.34, bend=(rnd()-.5)*.5, thick=(.034+.022*rnd())*px, value=.18+.74*rnd()**1.4;
    for(let s=0;s<=length;s++) {
      const t=s/length, x=x0+s*(lean+bend*t), y=y0+s, r=thick*(1-.72*t*t)*Math.min(1,.45+4*t);
      for(let u=Math.floor(x-r-.5);u<=Math.ceil(x+r+.5);u++) {
        const a=Math.max(0,Math.min(1,r+.5-Math.abs(u-x)));
        if(!a) continue;
        const k=((Math.round(y)%N+N)%N)*N+((u%N)+N)%N;
        gate[k]+=(at-gate[k])*a;
        tone[k]+=(value*(.75+.35*t)-tone[k])*a;
        if(at<NAP.shorn) shorn[k]+=(1-shorn[k])*a;
      }
    }
  }
  for(let k=0;k<N*N;k++) data.set([255*gate[k],255*Math.min(1,tone[k]),255*shorn[k],255],4*k);
  nap=new THREE.DataTexture(data,N,N);
  nap.wrapS=nap.wrapT=THREE.RepeatWrapping;
  nap.magFilter=THREE.LinearFilter;
  nap.minFilter=THREE.LinearMipmapLinearFilter;
  nap.generateMipmaps=true;
  nap.anisotropy=4;
  nap.needsUpdate=true;
  return nap;
}

// Поле роста волос: сколько миллиметров от точки кожи до края волос, внутрь со
// знаком плюс, какой ширины там переход к густым волосам и куда они лежат. По
// этим числам шейдер кожи рисует волоски любой чёткости. Хватает клетки в два
// миллиметра: неровность края добавляет сам шейдер.
export const ROOTS={cols:256, rows:88, top:112, bottom:-64, reach:32};
const rootMaps=new Map();
export function growthMap(look,style) {
  const cut=style+'|'+haircut(look);
  if(rootMaps.has(cut)) return rootMaps.get(cut);
  const {cols,rows,top,bottom,reach}=ROOTS, data=new Uint8Array(cols*rows*4);
  // Край по точке на миллиметр. На кругу 540 мм вместе с запасом за шов.
  const round=540, near=reach+2, edge=new Float32Array(round+2*near);
  for(let i=0;i<edge.length;i++) edge[i]=(hairline(style,haircut(look),((i-near+.5)/round-.5)*2*Math.PI)-1.6885)*1000;
  // Под машинкой край размыт сильнее: там его не держит длина волос.
  const [front,temple,nape]=CONFIG.player.hair.root.zone.map(mm=>mm*(style==='none' ? 1.7 : 1));
  for(let c=0;c<cols;c++) {
    const x=(c+.5)/cols*round+near-.5, mid=Math.round(x), a=Math.abs((c+.5)/cols*2*Math.PI-Math.PI);
    const flank=smooth(.75,1.15,a), back=smooth(1.9,2.7,a), side=Math.sign(c+.5-cols/2);
    const zone=front+(temple-front)*flank+(nape-temple)*back;
    // На виске волосок уходит назад, на затылке к середине.
    const lean=side*(.24*flank*(1-back)-.16*back*smooth(3.1,2.7,a));
    const nearby=edge.subarray(mid-near,mid+near), low=Math.min(...nearby), high=Math.max(...nearby);
    for(let r=0;r<rows;r++) {
      const y=top-(r+.5)*(top-bottom)/rows, k=(r*cols+c)*4;
      // Бачок шириной два сантиметра. С широким переходом, как на виске, от него
      // остался бы острый клин. Поэтому по бокам край чёткий, а вниз волосы
      // редеют на полутора сантиметрах: расстояние по высоте там короче.
      const burn=smooth(.98,1.12,a)*(1-smooth(1.50,1.62,a))*smooth(34,25,y), short=(1-.76*burn)**2;
      let best=near*near;
      // Щека и темя дальше предела. Остальные ищут край от своего столбца в обе
      // стороны, пока отрезок ещё может оказаться ближе.
      if(y>low-near && y<high+near) for(let s=0,i=mid;s<near && (s<1 || (s-.5)*(s-.5)<best);i=i>mid ? mid-++s : mid+s+1) {
        // Отрезок между соседними точками края: бачок спускается почти отвесно.
        const px=x-i+1, py=y-edge[i-1], dy=edge[i]-edge[i-1];
        const t=Math.max(0,Math.min(1,(px+short*py*dy)/(1+short*dy*dy))), ex=px-t, ey=py-t*dy;
        best=Math.min(best,ex*ex+short*ey*ey);
      }
      const d=Math.sqrt(best)*(y>edge[mid] ? 1 : -1);
      data[k]=Math.round(255*Math.max(0,Math.min(1,.5+d/(2*reach))));
      data[k+1]=Math.round(4*zone*(1-.58*burn));
      data[k+2]=Math.round(127.5+255*lean);
      data[k+3]=255;
    }
  }
  const map=new THREE.DataTexture(data,cols,rows);
  map.wrapS=THREE.RepeatWrapping;
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  rootMaps.set(cut,map);
  return map;
}

/**
 * Текстура лица под внешность игрока.
 * @param look — объект из squad: { name, skin, hair, hairColor, beard }
 */
export function faceTexture(look = {}, shout = false) {
  const key = [look.name || '', look.skin || '', look.hair || '', look.hairColor || '',
    look.groom || '', look.beard || '', look.number || 0, look.face||'', look.iris||'', look.head?.lids, shout].join('|');
  if (cache.has(key)) return cache.get(key);
  if (shout && look.face) {
    // С портретом рот двигает сетка, рисовать вторую основу незачем. Крик
    // получает свою обёртку над той же картинкой, на видеокарте она одна.
    const calm = faceTexture(look), twin = calm.clone();
    twin.userData = calm.userData;
    cache.set(key, twin);
    return twin;
  }

  const CW = look.face ? 512 : FACE.w;
  const CH = look.face ? 256 : FACE.h;
  const c = document.createElement('canvas');
  c.width = CW;
  c.height = CH;
  const g = c.getContext('2d',{willReadFrequently:true});

  const skin = skinTone(look.skin || '#c49b7c');
  // Яркая краска остаётся на прядях. Под стрижкой видны натуральные
  // корни, тот же пигмент задаёт брови и щетину.
  const colour=parseHex(look.hairColor || '#241812');
  const dye=smooth(12,58,Math.max(colour[1],colour[2])-colour[0]);
  const hairCol=mix(colour,[32,23,20],dye);
  const seed = hash(look.name || 'без имени');

  // Тени и света лица строим ОТ ТОНА КОЖИ, а не фиксированными серыми: на
  // смуглом лице серая тень читается грязью, а затемнение своего же тона — нет.
  const dark = mix(skin, [0, 0, 0], 0.30);
  const deep = mix(skin, [0, 0, 0], 0.52);
  const lite = mix(skin, [255, 245, 230], 0.16);
  const glow = mix(skin, [255, 246, 232], 0.34);

  // Холст в координатах развёртки: X = u·CW, Y = (1 − v)·CH.
  // Текстура грузится с flipY = false, поэтому макушка рисуется СВЕРХУ.
  const X = (u) => u * CW;
  const Y = (v) => (1 - v) * CH;
  const WU = (du) => du * CW;      // длина вдоль оборота
  const HV = (dv) => dv * CH;      // длина вдоль высоты головы

  /** Мягкое пятно радиальным градиентом. Единственный примитив лепки.
   *
   *  ЧЕРТЫ РИСУЮТСЯ ПЯТНАМИ, А НЕ ЛИНИЯМИ, и это замер, а не вкус. Прежние
   *  fillRect давали глазу 4×2 текселя с ЖЁСТКИМ краем: на плане празднования
   *  это 3×1.6 пикселя чёрной палочки, на эфирном — грязь после мипов. У
   *  референса ни одной чёткой линии на лице нет вовсе, всё держится на
   *  полутоновых пятнах, и они переживают любое уменьшение. */
  function blob(cx, cy, rx, ry, col, alpha, rot = 0, core = 0.35) {
    const r = Math.max(rx, ry);
    const rg = g.createRadialGradient(cx, cy, r * core, cx, cy, r);
    rg.addColorStop(0, css(col, alpha));
    rg.addColorStop(1, css(col, 0));
    g.save();
    g.translate(cx, cy);
    g.rotate(rot);
    g.scale(rx / r, ry / r);
    g.translate(-cx, -cy);
    g.fillStyle = rg;
    g.beginPath();
    g.arc(cx, cy, r, 0, 6.2832);
    g.fill();
    g.restore();
  }

  g.fillStyle = css(skin);
  g.fillRect(0, 0, CW, CH);
  const uc = 0.5, mx = X(uc);                      // середина лица
  const vEar = (1.677 - 1.574) / 0.241;            // середина уха по высоте

  // Черты лица рисуем, только когда у игрока нет портретной карты. С картой
  // здесь остаются ровный тон, корни волос и блеск: любое пятно основы
  // умножилось бы на кожу портрета второй раз.
  if (!look.face) {
    // 1. КРУПНАЯ ЛЕПКА. Именно она читается на общем плане, когда глаз и рта уже
    //    не различить, — и именно её в прежней версии почти не было: замер дал
    //    размах p05…p95 всего 21 уровень из 255 (8 % шкалы) при четверти шкалы
    //    у референса. Амплитуды подняты вдвое, цель — размах около 48.
    const gradSide = g.createLinearGradient(0, 0, CW, 0);
    gradSide.addColorStop(0.00, css(dark, 0.85));
    gradSide.addColorStop(0.17, css(dark, 0.55));
    gradSide.addColorStop(0.33, css(skin, 0.0));
    gradSide.addColorStop(0.50, css(lite, 0.40));
    gradSide.addColorStop(0.67, css(skin, 0.0));
    gradSide.addColorStop(0.83, css(dark, 0.55));
    gradSide.addColorStop(1.00, css(dark, 0.85));
    g.fillStyle = gradSide;
    g.fillRect(0, 0, CW, CH);

    const gradV = g.createLinearGradient(0, Y(0), 0, Y(1));
    gradV.addColorStop(0.00, css(dark, 0.70));
    gradV.addColorStop(0.18, css(skin, 0.0));
    gradV.addColorStop(0.62, css(lite, 0.35));
    gradV.addColorStop(1.00, css(dark, 0.30));
    g.fillStyle = gradV;
    g.fillRect(0, 0, CW, CH);

    // Края века, бровь, слёзник. Склера и радужка принадлежат
    // выпуклой части сетки. На карте остаётся кожа под закрытым веком.
    const gap=FACE.eyeGap, half=.188/(Math.PI*2), eyeW=WU(half);
    const eyeH=HV(.019);
    const browCol=mix(hairCol,[36,23,21],hairCol[0]>180?.67:.4);
    const blush=mix(skin,[169,68,62],.35);
    const warm=mix(skin,[123,62,54],.42);
    const cool=mix(skin,[67,58,70],.43);
    const ash=mix(skin,[40,38,44],.56);
    const crease=mix(skin,[45,21,20],.65);
    const browDepth=.41+roll(seed,9)*.35;
    const browWeight=.74+roll(seed,612)*.59;
    const width=1.12+roll(seed,4)*.16;
    blob(X(uc),Y(.624),WU(.117),HV(.158),lite,.195);
    blob(X(uc),Y(.391),WU(.011),HV(.100),glow,.22);
    blob(X(uc),Y(.535),WU(.026),HV(.058),warm,.20);
    blob(X(uc),Y(.502),WU(.025),HV(.047),lite,.52);
    for(const side of [-1,1]) {
      const e=uc+side*gap;
      const pt=(x,v)=>[X(e+side*half*x),Y(FACE.vEye+v)];
      const spot=(x,y,w,h,col,alpha,tilt=0,core=.21)=>
        blob(X(uc+side*x),Y(y),WU(w),HV(h),col,alpha,tilt*side,core);
      // Различаются нижняя плоскость скулы и верхняя плоскость челюсти.
      spot(.116,.286,.044,.095,cool,.29,.43);
      spot(.140,.368,.037,.094,blush,.26,-.81);
      spot(.132,.232,.036,.059,lite,.14,-.42);
      spot(.168,.280,.044,.073,ash,.21,.26);
      spot(.072,.146,.023,.044,warm,.17,-.80);
      spot(.092,.351,.053,.079,blush,.19,.25);
      spot(.105,.398,.046,.058,lite,.29,-.27);
      spot(.149,.480,.035,.095,ash,.24);
      spot(.124,.212,.049,.099,warm,.21);
      spot(.055,.25,.012,.065,deep,.27,.35);
      spot(.060,.271,.011,.051,lite,.34,.39);
      spot(.079,.159,.023,.034,cool,.19,.21);
      spot(.059,.508,.052,.035,ash,.42);
      spot(.073,.492,.039,.039,deep,.43);
      spot(.038,.469,.014,.043,crease,.31,.3);
      spot(.078,.442,.035,.035,warm,.64);
      spot(.067,.436,.037,.025,cool,.54,.10);
      // Тон верхней глазницы и медиального уголка. Внешний край
      // мягко сходит к виску, у переносицы остаётся полутон.
      spot(.047,.506,.027,.041,crease,.34,-.15);
      spot(.072,.526,.041,.022,warm,.35,.1);
      spot(.043,.443,.021,.026,cool,.36,.64);
      spot(.039,.403,.011,.030,blush,.29,.61);
      spot(.101,.411,.034,.043,glow,.16,-.52);
      spot(.103,.465,.013,.012,ash,.22,-.24);
      spot(.05,.410,.019,.024,deep,.20,.42);
      spot(.080,.440,.031,.013,lite,.36,-.11);
      spot(.067,.476,.042,.024,crease,.59,.04);
      spot(.069,.498,.028,.014,warm,.40);
      spot(.071,.502,.020,.009,lite,.23);
      // Внутренняя и наружная дуги разной формы. Тонкий тёмный ряд ресниц.
      for(const [a,h,l,col,op] of [
        [-.015,-.012,.0042,blush,.8],[-.022,-.020,.0039,glow,.19],
        [-.037,-.032,.0033,deep,.31],[.016,.019,.007,[34,17,14],.96],
        [.023,.024,.005,crease,.66],[.033,.041,.0045,crease,.76],
        [.040,.046,.0036,lite,.55],
      ]) {
        g.lineWidth=HV(l);g.strokeStyle=css(col,op);g.lineCap='round';
        g.beginPath();
        g.moveTo(...pt(-.98, -.002+a*.22));
        g.bezierCurveTo(...pt(-.6,a*1.35),...pt(.15,h*1.42),...pt(1.04,.000+a*.21));
        g.stroke();
      }
      for(let j=0;j<31;j++) {
        const x=-.92+j*.065, t=Math.max(0,1-x*x)**.77;
        const y=.019*t+x*.0015;
        g.strokeStyle=css(browCol,.26+roll(seed,j+169)*.38);
        g.lineWidth=.66;
        g.beginPath();g.moveTo(...pt(x,y));
        g.quadraticCurveTo(...pt(x+.05,y-.002),...pt(x+.10,y+.001+.007*roll(seed,300+j)));
        g.stroke();
      }
      spot(.036,FACE.vEye-.003,.005,.006,blush,.82);
      spot(.102,FACE.vEye+.004,.009,.006,ash,.72,-.22);
      spot(.104,FACE.vBrow+.010,.042,.019,lite,.46,.23);
      // Отдельные волоски на нижнем краю, более густая середина брови,
      // редкий хвост и лёгкая асимметрия высоты левой и правой стороны.
      const rise=(.0015+roll(seed,17)*.012);
      const height=(roll(seed,144)-.5)*.018;
      const edge=(x)=>FACE.vBrow+height+rise*Math.sin((x-.18)*4.18)-
        .009*smooth(.65,1,x)+.0028*side*Math.sin(4*x+seed%6)-.006*(shout?1:0)*(1-x);
      const bx=t=>e+side*half*width*(2.20*t-.995);
      for(let j=0;j<56;j++) {
        const t=j/55;
        const mid=.5+.5*Math.sin(t*Math.PI);
        blob(X(bx(t)),Y(edge(t)),eyeW*.14,HV(.0131*mid),browCol,.28*(1-.78*t*t)*(.20+.80*smooth(0,.105,t)));
      }
      for(let j=0;j<255;j++) {
        const t=roll(seed,200+j*3), v=roll(seed,201+j*3), k=roll(seed,202+j*3);
        const dense=(.60+.31*Math.sin(t*Math.PI))*(1.-t*t*.81);
        const y=edge(t)+.032*browWeight*(v-.57)*dense;
        g.lineWidth=(.48+.98*k)*dense;
        g.strokeStyle=css(browCol,browDepth*(1-.4*t*t)*(.24+.76*smooth(0,.07,t)));
        g.beginPath();g.moveTo(X(bx(t)),Y(y));
        g.quadraticCurveTo(X(bx(t+.035)),Y(y+.006*(1.-t)),
          X(bx(t+.033+.073*t)),Y(y+.008*(1-t)-.006*t+.006*(k-.5)));
        g.stroke();
      }
      // Боковая плоскость носа, крыло и подрез ноздри.
      spot(.025,.397,.012,.074,deep,.28,.30);
      spot(.037,.333,.011,.023,lite,.28,.32);
      spot(.048,.318,.004,.020,crease,.59,.17);
      spot(.038,.301,.014,.006,deep,.38,.39);
      spot(.026,.316,.014,.013,crease,.73,-.34);
      spot(.025,.317,.0106,.0092,[23,10,8],.94,-.35,.44);
      spot(.026,.306,.008,.0038,lite,.37,-.31);
      spot(.011,.265,.007,.023,lite,.23,.17);
      spot(.064,.224,.011,.013,crease,.4);
    }
    blob(X(uc),Y(.307),WU(.024),HV(.013),deep,.45);
    blob(X(uc),Y(.351),WU(.017),HV(.012),glow,.24);
    blob(X(uc),Y(.263),WU(.008),HV(.023),deep,.28);
    // Тон губ зависит от кожи. У верхней губы тёмный край, у нижней
    // отражение неба, ниже — мягкая тень, переходящая в подбородок.
    const mw=WU(.395/(2*Math.PI)), my=Y(FACE.vMouth);
    const lip=mix(skin,[156,74,84],.40+.28*roll(seed,97));
    const bottom=mix(lip,[237,158,154],.38);
    const top=mix(lip,[65,32,39],.41);
    blob(mx,my+HV(.061),mw*.81,HV(.025),deep,.35);
    blob(mx,my+HV(.095),mw*.71,HV(.024),lite,.30);
    blob(mx,my,mw*1.13,HV(.052),lip,.64);
    g.save();
    g.translate(mx,my);g.scale(mw,HV(.045));
    const ramp=g.createLinearGradient(0,-1,0,1.08);
    for (const [t,tone,op] of [[0,top,.61],[.37,top,.71],[.48,crease,.84],
      [.56,lip,.96],[.76,bottom,.83],[1,lip,.56]]) ramp.addColorStop(t,css(tone,op));
    g.beginPath();
    g.moveTo(-1.05,.11);
    g.bezierCurveTo(-.58,-.19,-.49,-1.15,0,-.85);
    g.bezierCurveTo(.4,-1.17,.64,-.21,1.05,.11);
    g.bezierCurveTo(.34,1.38,-.44,1.4,-1.05,.11);
    g.fillStyle=ramp;g.fill();
    g.clip();
    for(let j=0; j<58;j++){
      const u=roll(seed,483+j)*2-1;
      g.beginPath();g.moveTo(u,.12);
      g.lineTo(u*1.089,.32+roll(seed,456+j)*.58);
      g.strokeStyle=css(j%2 ? lite : deep,.16);
      g.lineWidth=.014;g.stroke();
    }
    g.restore();
    blob(mx,my,mw,HV(.0052),[49,22,21],.59,.018,.71);
    blob(mx-mw*.096,my+HV(.021),mw*.55,HV(.006),glow,.35);
    blob(mx,my+HV(.076),mw*.79,HV(.034),ash,.29);
    if(shout) blob(mx,my,mw,HV(.009),[42,16,16],.67,.0,.76);
    // 9. Ухо. Развёртка у него та же цилиндрическая, что у черепа (см.
    //    build_ears), значит правое ухо садится на u = 0.25, левое на 0.75.
    //    Рисуем крупно: ободок светлее, раковина темнее — мелочь там всё равно
    //    сожмётся, цилиндрическая проекция сильно сжимает тексели на ободе.
    for (const s of [-1,1]) {
      const u=uc+s*.26;
      const warm=mix(skin,[145,57,38],.42);
      blob(X(u),Y(vEar),WU(.038),HV(.13),warm,.66,-s*.2);
      blob(X(u),Y(vEar+.017),WU(.022),HV(.085),deep,.51,-s*.18);
      blob(X(u-s*.009),Y(vEar-.018),WU(.011),HV(.036),deep,.78,-s*.24);
      blob(X(u+s*.006),Y(vEar+.010),WU(.006),HV(.060),warm,.84,-s*.25);
      blob(X(u+s*.015),Y(vEar+.064),WU(.015),HV(.019),lite,.18);
    }
  }

  const style = look.hair || 'short', beard = look.beard || beardOf(seed);

  if (!look.face) {
    // 11. Щетина. В эфире 98-го небритых было полстадиона, и это самый дешёвый
    //     способ развести лица. Рисуется ШУМОМ по маске челюсти: прежние два
    //     fillRect во всю ширину лица с жёсткими краями читались нарисованной
    //     бородой из мультфильма.
    // На подбородке и вдоль челюсти даже у выбритого лица виден холодный
    // полутон. Ширина и плотность подчиняются тому же описанию внешности.
    const shadow=mix(skin,[36,41,52],.69);
    const density=beard==='none' ? .30 : beard==='goatee' ? .35 : .46;
    for(const s of [-1,1]) {
      blob(X(uc+s*.113),Y(.137),WU(.084),HV(.103),shadow,density,-s*.63);
      blob(X(uc+s*.157),Y(.212),WU(.048),HV(.139),shadow,density*.76,-s*.21);
      blob(X(uc+s*.023),Y(.258),WU(.032),HV(.024),shadow,density*.75,s*.18);
    }
    blob(X(uc),Y(.10),WU(.089),HV(.083),shadow,density*.97);
    blob(X(uc),Y(.151),WU(.036),HV(.019),shadow,.32);
    if (beard !== 'none') {
      const bc = mix(hairCol, skin, 0.30);
      const goatee = beard === 'goatee';
      const full = beard === 'full';
      const half = goatee ? 0.050 : 0.150;
      const vTop = goatee ? FACE.vNose - 0.01 : FACE.vMouth + 0.11;
      // Мелкая прозрачная щетина: крупные пятна прежней версии выглядели грязью.
      // На дальнем плане точки объединяются мипами в лёгкое затемнение.
      const n = goatee ? 500 : 1800;
      for (let i = 0; i < n; i += 1) {
        const r1 = roll(seed, 100 + i * 2);
        const r2 = roll(seed, 101 + i * 2);
        const du = (r1 * 2 - 1) * half;
        // Овал челюсти: чем дальше от центра, тем ниже кончается щетина.
        const edge = 1 - (du / half) ** 2;
        const v = vTop * (0.10 + 0.90 * r2) * (0.45 + 0.55 * edge);
        if (v > vTop) continue;
        blob(X(uc + du), Y(v), WU(0.0015), HV(0.0035), bc,
             (full ? 0.32 : 0.17) * (0.4 + 0.6 * edge), 0, 0.1);
      }
      if (full) {
        blob(X(uc), Y(FACE.vMouth + 0.055), WU(0.055), HV(0.030), bc, 0.40);
      }
    }

    // Мелкие неоднородности на висках и скулах, лёгкая краснота под глазами.
    for (const side of [-1,1]) {
      blob(X(uc+side*.105), Y(.365), WU(.069), HV(.081), [181,63,46], .12);
      blob(X(uc+side*.094), Y(.384), WU(.028), HV(.023), glow, .095);
      blob(X(uc+side*.036), Y(.477), WU(.008), HV(.044), deep, .18);
      blob(X(uc+side*.046), Y(.231), WU(.013), HV(.067), deep, .12, -side*.50);
    }
    // Тонкие мимические складки не идут по прямой на всю ширину лба.
    g.lineWidth=HV(.003);
    for(let i=0;i<3;i++) {
      const y=Y(.59+i*.033);
      const width=WU(.043+roll(seed,720+i)*.046);
      g.strokeStyle=css(deep,.042+roll(seed,19+i)*.042);
      g.beginPath();
      g.moveTo(mx-width,y);
      g.bezierCurveTo(mx-width*.50,y-HV(.018),mx+width*.29,y+HV(.01),mx+width,y-HV(.005));
      g.stroke();
    }
  }

  // Мелкий тон кожи крепится к развёртке и уходит в дальних уровнях текстуры.
  const pix = g.getImageData(0,0,CW,CH);
  // После станка остаётся слабая тень корней, под машинкой настоящая щетина.
  const clean=style==='none' && look.groom==='clean';
  const shaved=style==='none' && !clean;
  const shavedTone=.91+.31*roll(seed,219);
  const hairTone=mix(hairCol,[26,25,36],.37);
  let r = seed || 35;
  for(let k=0;k<pix.data.length;k+=4) {
    r = (Math.imul(r,1664525)+1013904223)>>>0;
    const grain = (r/4294967296-.5)*10.5, tint=look.face ? grain*.3 : grain;
    pix.data[k] += tint; pix.data[k+1] += tint; pix.data[k+2] += tint*.88;
    // Материал непрозрачный. Свободный канал A несёт карту блеска
    // на лбу, переносице и скулах без второй текстуры на каждого игрока.
    const t=k/4, u=Math.abs((t%CW)/CW-.5), v=1-Math.floor(t/CW)/CH;
    const brow=Math.min(1,Math.max(0,1-Math.abs(v-.603)*10-Math.max(0,u-.065)*13));
    const bridge=Math.max(0,1-u*28-Math.abs(v-.355)*4.7);
    const cheek=Math.max(0,1-Math.abs(u-.104)*20-Math.abs(v-.374)*13);
    const ear=Math.max(0,1-Math.abs(u-.26)*14-Math.abs(v-vEar)*3.8);
    const lips=Math.max(0,1-u*20-Math.abs(v-.194)*57);
    const pores=Math.max(0,-grain-2.9);
    const temples=Math.max(0,1-Math.abs(u-.164)*25-Math.abs(v-.62)*6);
    const stain=1-(look.face ? 0 : temples*.064);
    const cheekTone=look.face ? 0 : Math.max(0,1-Math.abs(u-.091)*17-Math.abs(v-.355)*8);
    pix.data[k]=pix.data[k]*stain+cheekTone*(4-pores*2.4);
    pix.data[k+1]*=.09+.91*stain;
    pix.data[k+2]*=.305+.695*stain;
    // Тёплые и холодные пятна размером в несколько миллиметров.
    // Выбритая челюсть сохраняет мелкие точечные устья щетины.
    const beardMask=smooth(.3,.132,v)*smooth(.205,.093,u)*smooth(.018,.081,v);
    const follicle=look.face ? 0 : (pores>1.31 ? pores : 0)*beardMask;
    const patch=look.face ? 0 : (Math.sin((t%CW)*.579+v*54)+Math.sin(v*118-u*130)+Math.sin(u*149+v*91))*
      smooth(.27,.17,u);
    pix.data[k]+=1.2*patch-follicle*8.3;
    pix.data[k+1]-=.35*patch+follicle*5.2;
    pix.data[k+2]+=.42*patch-follicle*3.8;
    // Щетина повторяет изгиб челюсти и оставляет просвет между
    // усами и подбородком. Уголок рта и красная кайма всегда открыты.
    if (!look.face && beard!=='none' && v<.46 && u<.242) {
      const top=.158+1.18*u-.68*u*u+.008*patch;
      const jaw=smooth(top+.024,top-.054,v)*smooth(.242,.152,u);
      const moustache=smooth(.304,.27,v)*smooth(.250,.277,v)*smooth(.071,.034,u)*smooth(.002,.014,u);
      const mouthEdge=Math.hypot(u,(v-.212)*1.22);
      const beardLine=Math.max(.79*moustache,jaw*smooth(.0,.025,v)*smooth(.046,.092,mouthEdge));
      const trim=beard==='goatee' ? smooth(.07,.043,u) : 1;
      const amount=beard==='full' ? .66 : beard==='goatee' ? .38 : .168;
      const f=beardLine*trim*amount*(.59+pores*.73+.104*patch);
      for(let j=0;j<3;j++) pix.data[k+j]+=(hairTone[j]-pix.data[k+j])*f;
    }
    const forehead=Math.max(0,1-Math.abs(v-.653)*8.6-Math.max(0,u-.05)*11);
    const scalp=clean ? smooth(.59,.84,v)*.18 : 0;
    const gloss=Math.max(brow*.67,forehead,bridge,cheek*.88,lips,scalp);
    const shine=Math.max(29,62+grain*2.8-21*ear+gloss*(136+grain*7.7)+patch*2-11*follicle);
    pix.data[k+3]=shine;
  }
  g.putImageData(pix,0,0);
  const tex = new THREE.CanvasTexture(c);
  const light=skin[0]>169 && roll(seed,11)<.45;
  tex.userData.iris=new THREE.Color(look.iris || (light ? '#59665e' : skin[0]<146 ? '#3e291e' : '#583b22'));
  const iris=tex.userData.iris;
  const id=iris.b>.88*iris.g ? 3 : iris.g>.73*iris.r ? 2 : iris.r>.086 ? 1:0;
  // Средний цвет в линейных единицах по кольцу 0.32…0.94 каждого диска.
  const tint=[[.0435,.0115,.0042],[.1112,.0514,.0155],[.1268,.0940,.0427],[.0982,.1036,.0975]][id];
  tex.userData.irisCenter=new THREE.Vector2(id%2*.5+.25,id>=2?.75:.25);
  tex.userData.irisGain=new THREE.Vector3(iris.r/tint[0],iris.g/tint[1],iris.b/tint[2]);
  tex.userData.phase=roll(seed,274);
  // Поле бороды задаётся и при загруженном портрете. У коротких волос
  // плотность и тон фолликулов меняются независимо от оттенка кожи.
  const beardWeight={none:0,stubble:.63,goatee:.84,full:1}[beard] ?? .22;
  tex.userData.roots=growthMap(look,style);
  tex.userData.growth=new THREE.Vector4(
    beardWeight,+(beard==='goatee'),shaved?shavedTone:clean?.56:0,
    .96-.62*hairCol[0]/255);
  // Величины задаются один раз, форма глаза сохраняется и при смене
  // текстуры рта. Ширина радужки, нависание верхнего века, асимметрия.
  const lids=look.head?.lids;
  const rest=lids ? (lids[0]+lids[1])*.5 : .006+.117*roll(seed,224);
  const tilt=lids ? (lids[1]-lids[0])*.5 : .039*(roll(seed,487)*2-1);
  // Короткие волосы на коже: цвет корней и доля закрытой ими кожи.
  const short=hairTint('rgb('+hairCol.join()+')'), {root}=CONFIG.player.hair;
  short.multiplyScalar(short.light ? root.fair : root.dark);
  // Без блика пряди тёмный цвет выглядит рыжее, чем в стрижке. Русый сам
  // тёплый, приглушённый он ложится на висок серой заплатой.
  const grey=.21*short.r+.72*short.g+.07*short.b;
  short.lerp(new THREE.Color(grey,grey,grey),.8*(1-THREE.MathUtils.smoothstep(short.g,.02,.06)));
  tex.userData.hairRoot=new THREE.Vector4(short.r,short.g,short.b,style==='none' ? 0 : style==='afro' ? 2 : 1);
  tex.userData.eyes=new THREE.Vector4(.421+.039*roll(seed,226),rest,tilt,roll(seed,384));
  tex.userData.complexion=new THREE.Color().setRGB(skin[0]/255,skin[1]/255,skin[2]/255,THREE.SRGBColorSpace);
  // flipY = false, как и у атласа формы. Экспортёр glTF переворачивает V
  // (в glTF ось V смотрит вниз), поэтому макушка, лежащая в Blender на v = 1,
  // приезжает в браузер как v = 0 — то есть как ПЕРВАЯ строка картинки.
  // С включённым flipY лицо встаёт вверх ногами: линия волос оказывается
  // под подбородком, и это ровно то, что было видно на стенде.
  tex.flipY = false;
  // Шов развёртки уходит за затылок и закрывается повтором по горизонтали.
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  // МИПМАПЫ ОБЯЗАТЕЛЬНЫ, в отличие от формы. С рабочей ТВ-камеры голова
  // занимает ~7 пикселей: без мипов 128 текселей лица падают в эти 7, и глаза
  // с бровями превращаются в мерцающую кашу при каждом шаге игрока. Крупный
  // план сглаживается линейной фильтрацией — за это отвечает magFilter.
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 1;
  tex.userData.surface=faceSurface(look,tex);
  cache.set(key, tex);
  return tex;
}
