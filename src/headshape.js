// Форма черепа — ЛИЧНАЯ у каждого игрока, при ОДНОЙ общей геометрии.
//
// ЗАЧЕМ. Рост, сложение, тон кожи, причёска и лицо уже разные (см. squad в
// data/packs/*/teams/*.json), а череп у всех двадцати двух — один. На плане
// повтора (голова ~43 пикселя) это заметно: фигуры отличаются цветом и
// размером, но не КОСТЯКОМ. Крупная форма головы — то немногое, что читается
// на таком размере, потому что мелкие черты лица там уже не различить.
//
// ПОЧЕМУ МОРФЫ, А НЕ ГЕОМЕТРИЯ НА ИГРОКА. Геометрия у всех 22 фигур ОДНА:
// SkeletonUtils.clone делит её по ссылке (см. комментарий в player.js). А веса
// морфов живут в МЕШЕ, у каждого клона свои. Значит личная форма достаётся
// без копирования сетки на каждого игрока. Формы хранятся один раз на всю
// игру, с одной шейдерной программой (число морфов входит в ключ
// программы, но берётся из ОБЩЕЙ геометрии, то есть у всех совпадает).
//
// ПОЧЕМУ СЧИТАЕМ В JS, А НЕ ПЕЧЁМ В GLB. `export_morph=False` стоит в ТРЁХ
// экспортёрах (build-player-mesh.py, rebuild-player-clips.py,
// add-mixamo-clips.py), а шейп-ключей нет ни в одной подписи приёмки. Запеки
// морфы в glb — и следующая же пересборка стёрла бы их МОЛЧА, а оба
// приёмочных скрипта отрапортовали бы «расхождений нет». Здесь они строятся
// из позиций вершин после загрузки, и пересборка модели им не страшна.
//
// ГЛАВНОЕ ОГРАНИЧЕНИЕ — ПРИЧЁСКА. Шапка волос (src/hair.js) строится по
// СТАТИЧНОМУ профилю черепа, и зазор между черепом и шапкой у самой линии
// роста волос всего 1.2 мм у стрижки `thin` (там толщина набирается всего на
// 12% от st.grow). Морф в 9% сдвинет череп на 6-7 мм и протыкает шапку
// насквозь — ровно «повязка на голове» из фидбека 27.07.2026. Поэтому морфы
// формы черепа — ЧИСТЫЕ АНИЗОТРОПНЫЕ МАСШТАБЫ вокруг высоты кости головы, а
// не произвольные смещения: тогда шапке достаточно тех же множителей в
// scale, и она повторяет череп ТОЧНО, без пересборки геометрии и без раздутия
// кэша стрижек. Челюсть, профиль носа, скулы и мимика ограничены нижней
// и средней частью лица. Ни одна из этих форм не доходит до причёски.
import * as THREE from 'three';
import { carveJaw } from './jawline.js';
import { prepareSkin } from './skin-light.js';

export const HEADSHAPE = {
  // Размах каждой формы, доля размера. Влияние идёт от −1 до +1, поэтому
  // «узкий» и «широкий» череп — это ОДИН морф с разным знаком, а не два.
  amp: {
    wide: 0.090,   // ширина черепа: ±9% от полуширины (±7 мм на скулах)
    long: 0.058,   // вытянутость по высоте: ±5.8%
    jaw: 0.165,    // ширина угла челюсти с затуханием к центру
    profile: 0.007, // м, рельеф переносицы и кончика носа
    cheek: 0.0055,  // м, выступ скул
    shout: 0.027,    // м, раскрытие между губами при полном ходе челюсти
  },
  // Высота кости mixamorigHead в осях модели. Вокруг НЕЁ идёт растяжение по
  // высоте — тогда шапка волос, у которой локальный ноль ровно здесь,
  // повторяет его собственным scale.y без всяких поправок.
  boneY: 1.6209,
  // Челюсть работает только НИЖЕ волос: полный вес до jawFull, ноль выше
  // jawTop. Самая низкая линия роста волос среди стрижек — 1.656 (`long`,
  // затылок), поэтому потолок стоит заведомо ниже неё.
  jawFull: 1.600,
  jawTop: 1.648,
  // Насколько сильно разводит фигуры хеш фамилии, когда в составе форма не задана.
  spread: 0.85,
};

const ORDER = ['wide', 'long', 'jaw', 'profile', 'cheek', 'wing', 'orbit', 'lips', 'chin', 'mouth', 'asymmetry'];

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Детерминированный «кубик» −1..1 по фамилии и номеру канала. */
function roll(seed, k) {
  const h = Math.imul(seed ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b) >>> 0;
  return h / 2147483648 - 1;
}

function clamp1(v) {
  return Math.max(-1, Math.min(1, v));
}

/** Плавная ступенька 0..1 (нулевая производная на концах — без излома). */
function smooth(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Личная форма черепа: −1…+1 по каждой оси.
 *
 * Приоритет у ДАННЫХ: если в составе задан `head`, берём его. Иначе выводим
 * из хеша фамилии. У игроков с портретами форма подобрана по разметке
 * скул, глаз, носа и рта. Сохраняем её при смене фамилии и пака.
 */
export function headShapeOf(look) {
  const out = {};
  const given = look && look.head;
  const seed = hash((look && look.name) || 'без имени');
  ORDER.forEach((key, i) => {
    out[key] = given && typeof given[key] === 'number'
      ? clamp1(given[key])
      : clamp1(roll(seed, i + 11) * HEADSHAPE.spread);
  });
  // Рост и полнота тела уже заданы в model.scale. Компенсируем
  // часть поперечного масштаба на голове. Тот же размер забирают волосы.
  if (given?.wide == null) out.wide = clamp1(out.wide*.74+.28-((look?.build||1)-1)*1.72);
  if (given?.long == null) out.long = clamp1(out.long*.52-.75);
  if (given?.profile == null) out.profile*=.77;
  if (given?.orbit == null) out.orbit*=.81;
  if (given?.lips == null) out.lips=clamp1(.27+out.lips*.8-out.cheek*.37);
  return out;
}

// Три подробности на всю команду. Полная сетка нужна портрету, средняя
// повтору и празднованию, дальняя эфиру. Вершины собираются в клетки, от каждой
// остаётся одна, настоящая: на ней те же развёртка, метки и формы, поэтому при
// наезде камеры лицо не сдвигается. Перенумерованы они плотно: у three.js текстура
// форм выделяется по числу вершин, даже если индекс берёт лишь часть.
const levels = new WeakMap();
const TAU=2*Math.PI, FIELD_SHAPES=4;

function thin(close, key, shapes) {
  const p=close.attributes.position, count=p.count;
  const cells=new Map(), cell=new Int32Array(count).fill(-1);
  for(let i=0;i<count;i++) {
    const k=key(i);
    if(k===null) continue;
    let c=cells.get(k);
    if(c===undefined) cells.set(k,c=cells.size);
    cell[i]=c;
  }
  // На шве развёртки вершины лежат парами. Середины клеток с двух сторон
  // совпадают, значит и выбор один и тот же, щели между половинами лица нет.
  const size=cells.size, sum=new Float64Array(size*4), best=new Float64Array(size).fill(Infinity), keep=new Uint32Array(size);
  for(let i=0;i<count;i++) {
    const c=4*cell[i];
    if(c<0) continue;
    sum[c]+=p.getX(i); sum[c+1]+=p.getY(i); sum[c+2]+=p.getZ(i); sum[c+3]++;
  }
  for(let i=0;i<count;i++) {
    const c=cell[i];
    if(c<0) continue;
    const n=sum[4*c+3], d=(p.getX(i)-sum[4*c]/n)**2+(p.getY(i)-sum[4*c+1]/n)**2+(p.getZ(i)-sum[4*c+2]/n)**2;
    if(d<best[c]-1e-12) { best[c]=d; keep[c]=i; }
  }
  const index=[], src=close.index.array;
  for(let i=0;i<src.length;i+=3) {
    const a=cell[src[i]], b=cell[src[i+1]], c=cell[src[i+2]];
    if(a!==b && b!==c && c!==a && Math.min(a,b,c)>=0) index.push(a,b,c);
  }
  const pick=from=>{
    const stride=from.itemSize, data=new from.array.constructor(size*stride);
    for(let i=0;i<size;i++) for(let j=0;j<stride;j++) data[i*stride+j]=from.array[keep[i]*stride+j];
    const attr=new THREE.BufferAttribute(data,stride,from.normalized);
    attr.name=from.name;
    return attr;
  };
  const geo=new THREE.BufferGeometry();
  for(const [name,attr] of Object.entries(close.attributes)) geo.setAttribute(name,pick(attr));
  geo.setIndex(index);
  geo.morphTargetsRelative=true;
  for(const [name,attrs] of Object.entries(close.morphAttributes)) geo.morphAttributes[name]=attrs.slice(0,shapes).map(pick);
  return geo;
}

export function headLevels(close) {
  const {uv,uv1,position:p,normal:n}=close.attributes;
  // Развёртка начинается посередине лица и там же кончается. Две крайние
  // колонки всегда отдельные, иначе между половинами лица останется щель.
  const angle=i=>{const u=uv.getX(i);return (u<1 ? u-.5 : u-1.5)*TAU;};
  const column=(i,step)=>{const u=uv.getX(i);return u<.5001 ? 'L' : u>1.4999 ? 'R' : Math.round((u-.5)*TAU/step);};
  // Донышко макушки — отдельный лист, его кольцо повторяет верхний ряд кожи.
  const crown=i=>uv1.getX(i)===0 ? (p.getY(i)>1.8175 ? 'apex/' : 'ring/') : uv1.getX(i)>8 && uv.getY(i)<.004 && 'top/';
  // Нижний край шеи остаётся на месте, а дно под воротом не нужно вовсе.
  const throat=(i,row,step)=>p.getY(i)>1.4925 ? 'neck/'+row+'/'+column(i,step) : uv.getY(i)<1.33 ? null : 'hem/'+column(i,step);
  // Две стороны раковины почти касаются, поэтому клетки у них разные.
  const shell=(i,step)=>'ear/'+Math.round(p.getX(i)/step)+'/'+Math.round(p.getY(i)/step)+'/'+Math.round(p.getZ(i)/step)+(p.getX(i)*n.getX(i)>0);
  // Наружу смотрит грань или внутрь рта: зубы и дёсны изнутри не видны.
  const facing=i=>p.getX(i)*n.getX(i)+(p.getZ(i)-.045)*n.getZ(i);

  // Повтор: точка экрана от двух до семи миллиметров. Мелкие клетки только у
  // век, губ и носа, остальное держит силуэт.
  const mid=thin(close,i=>{
    const tag=uv1.getX(i), v=uv.getY(i), x=1000*p.getX(i), y=1000*p.getY(i), z=1000*p.getZ(i);
    if(tag<0) return throat(i,Math.round(y/9),.16);
    if(crown(i)) return crown(i)+column(i,.14);
    if(tag<3) return shell(i,.004);
    // Ресницы, край губ и полость рта целиком: стоит проредить любой из них, и
    // зубы видны сквозь губу или спрятаны за щекой.
    if(tag<9.995 || (tag>=12 && tag<14)) return 'edge/'+i;
    if(tag<12) {
      const h=126.5-241*v, round=Math.abs(angle(i))*88;
      const [wide,tall]=Math.abs(h-2)<15 && round>16 && round<68 ? [2.1,1.3] : h>-78 && h<-46 && round<46 ? [2.6,1.7] :
        h>-48 && h<4 && round<30 ? [2.6,2.5] : h<28 && round<105 ? [5.6,5.2] : [14,11];
      return wide+'/'+column(i,wide/88)+'/'+Math.round(h/tall);
    }
    if(tag>=22 && tag<23) return 'tongue/'+Math.round(x/4)+'/'+Math.round(y/4)+'/'+Math.round(z/4);
    if(facing(i)<-.004) return null;
    const place='/'+tag+(facing(i)>.016)+Math.round(x/3)+'/'+Math.round(z/3)+'/';
    return tag<22 ? 'tooth'+place+Math.round((uv.getX(i)-.5)*35)+'/'+Math.round(3*uv1.getY(i)) : 'gum'+place+Math.round(3*uv1.getY(i));
  });

  // Эфир: точка от семи миллиметров. Остаются силуэт, линии глаз и рта. Ресниц и
  // полости рта нет, из форм только ширина, высота, челюсть и крик.
  const far=thin(close,i=>{
    const tag=uv1.getX(i), u=uv.getX(i), v=uv.getY(i);
    if((tag>=3 && tag<8) || tag>=12) return null;
    // В горловине достаточно трёх сечений. Выше остаются ряды, которые
    // движутся за подбородком.
    if(tag<0) return throat(i,tag===-1 ? Math.round(45*(p.getY(i)-1.492)) : Math.round(-tag*6),TAU/29);
    if(crown(i)) return crown(i)+column(i,TAU/42);
    if(tag<3) return shell(i,.0082);
    if(v>=.9999) return 'edge/'+i;
    const y=1.815-.241*v, a=Math.min(u-.5,1.5-u);
    const row=Math.abs(y-1.6885)<.0035 ? 'e' : Math.abs(y-1.6265)<.0016 ? 'm' :
      (y>1.6885?'b':y>1.6265?'a':'j')+Math.round(110*(y-1.575));
    return row+'/'+(a<.16 ? column(i,TAU/69) : Math.round((u-.5)*42)+99);
  },FIELD_SHAPES);
  return {close,mid,far};
}

// Границы с запасом в обе стороны: на медленном наезде сетка не мигает.
export function chooseHead(mesh, range) {
  const set=levels.get(mesh.geometry);
  if(!set) return;
  if(range<4.3 || (range<4.8 && mesh.geometry===set.close)) mesh.geometry=set.close;
  else if(range<13 || (range<15 && mesh.geometry!==set.far)) mesh.geometry=set.mid;
  else mesh.geometry=set.far;
}

// У дальней сетки форм меньше, для видеокарты это другая программа. Скрытый
// двойник первого лица собирает её вместе со всеми, до первого кадра.
let twin;
export function primeHead(mesh) {
  const set=levels.get(mesh?.geometry);
  if(twin || !set) return;
  twin=mesh.clone();
  twin.geometry=set.close;
  twin.visible=false;
  mesh.parent.add(twin);
}


// Нормали тоже участвуют в мимике. Оставлять исходные при разном
// рельефе носа и скул означало бы неподвижный блик на движущемся лице.
//
// На стыке лица с шеей и на шве развёртки вершины лежат парами. Если в покое
// их нормали равны, поверхность там гладкая, и поправку пара получает общую.
// Иначе у каждого личного черепа на затылке видна косая черта. Форма обычно
// трогает малую часть головы, поэтому считаем только задетые треугольники.
export function shapeNormals(geo, shapes) {
  const p=geo.attributes.position.array, count=p.length/3, index=geo.index.array;
  const n=geo.attributes.normal, twin=new Uint32Array(count), seen=new Map();
  for(let i=0;i<count;i++) {
    const j=i*3;
    let key=Math.imul(Math.round(p[j]*1e6),73856093)^Math.imul(Math.round(p[j+1]*1e6),19349663)^Math.imul(Math.round(p[j+2]*1e6),83492791);
    twin[i]=i;
    for(;;key=key+1|0) {
      const k=seen.get(key);
      if(k===undefined) { seen.set(key,i); break; }
      if(p[k*3]===p[j] && p[k*3+1]===p[j+1] && p[k*3+2]===p[j+2] &&
        n.getX(k)*n.getX(i)+n.getY(k)*n.getY(i)+n.getZ(k)*n.getZ(i)>.995) { twin[i]=k; break; }
    }
  }
  const cross=(v,t,out)=>{
    const a=index[t]*3, b=index[t+1]*3, c=index[t+2]*3;
    const x=v[c]-v[b], y=v[c+1]-v[b+1], z=v[c+2]-v[b+2];
    const u=v[a]-v[b], w=v[a+1]-v[b+1], q=v[a+2]-v[b+2];
    out[0]=y*q-z*w; out[1]=z*u-x*q; out[2]=x*w-y*u;
  };
  const face=new Float32Array(index.length), sum=new Float32Array(count*3), f=[0,0,0];
  for(let t=0;t<index.length;t+=3) {
    cross(p,t,f);
    for(let k=0;k<3;k++) {
      face[t+k]=f[k];
      for(let v=0;v<3;v++) sum[twin[index[t+v]]*3+k]+=f[k];
    }
  }
  const moved=new Float32Array(count*3), add=new Float32Array(count*3), hit=new Uint8Array(count);
  return shapes.map(shape=>{
    const d=shape.array, delta=new Float32Array(count*3);
    add.fill(0); hit.fill(0);
    for(let i=0;i<moved.length;i++) moved[i]=p[i]+d[i];
    for(let t=0;t<index.length;t+=3) {
      let still=true;
      for(let v=0;v<3 && still;v++) { const j=index[t+v]*3; still=!d[j] && !d[j+1] && !d[j+2]; }
      if(still) continue;
      cross(moved,t,f);
      for(let v=0;v<3;v++) {
        const i=twin[index[t+v]];
        hit[i]=1;
        for(let k=0;k<3;k++) add[i*3+k]+=f[k]-face[t+k];
      }
    }
    for(let i=0;i<count;i++) {
      const j=twin[i]*3;
      if(!hit[twin[i]]) continue;
      const x=sum[j], y=sum[j+1], z=sum[j+2], u=x+add[j], v=y+add[j+1], w=z+add[j+2];
      const a=1/(Math.hypot(x,y,z)||1), b=1/(Math.hypot(u,v,w)||1);
      delta[i*3]=u*b-x*a; delta[i*3+1]=v*b-y*a; delta[i*3+2]=w*b-z*a;
    }
    const attr=new THREE.BufferAttribute(delta,3);
    attr.name=shape.name;
    return attr;
  });
}

/**
 * Пристроить морфы формы черепа к ЗАГРУЖЕННОЙ модели. Вызывать ОДИН раз на
 * общий gltf, до создания клонов: морф-атрибуты живут в геометрии (одни на
 * всех), а веса — в меше (свои у каждого клона), и `Mesh.copy` копирует веса
 * только если они уже есть у источника.
 */
export function buildHeadMorphs(gltf) {
  if (!gltf || !gltf.scene) return gltf;
  if (gltf.userData && gltf.userData.headMorphs) return gltf;

  let head = null;
  gltf.scene.traverse((o) => {
    if (o.isMesh && o.material && o.material.name === 'head') head = o;
  });
  if (!head) {
    console.warn('headshape: меш головы не найден — форма черепа выключена');
    return gltf;
  }

  const geo = head.geometry;
  geo.userData.rest = carveJaw(geo);
  prepareSkin(geo);
  const pos = geo.getAttribute('position');
  const n = pos.count;
  const A = HEADSHAPE.amp;

  // Центр по глубине берём У САМОЙ ГЕОМЕТРИИ, а не константой: голова
  // смещена по Y (лицо впереди, затылок глубже), и масштабирование вокруг
  // нуля увело бы её вперёд целиком вместо утолщения челюсти.
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const zc = (bb.min.z + bb.max.z) * 0.5;

  const wide = new Float32Array(n * 3);
  const long = new Float32Array(n * 3);
  const jaw = new Float32Array(n * 3);
  const profile = new Float32Array(n * 3);
  const cheek = new Float32Array(n * 3);
  const shout = new Float32Array(n * 3);
  const press = new Float32Array(n*3);
  const smileLift = new Float32Array(n*3);

  const wing = new Float32Array(n*3);
  const orbit = new Float32Array(n*3);
  const lips = new Float32Array(n*3);
  const mandible = new Float32Array(n*3);
  const muzzle = new Float32Array(n*3);
  const uneven = new Float32Array(n*3);
  const anatomy = new Float32Array(n*3);
  const mimics = new Float32Array(n*3);
  const oral = new Float32Array(n*3);
  const jawOpen = new Float32Array(n*3);
  const pucker = new Float32Array(n*3);
  const upperLip = new Float32Array(n*3);
  const lowerLip = new Float32Array(n*3);
  const tongue = new Float32Array(n*3);
  const uv1 = geo.attributes.uv1;
  const uv = geo.attributes.uv;
  const bell = x=>Math.exp(-x*x);
  // В профиль нижняя дуга вращается вокруг точки под ухом и немного
  // выезжает вперёд. Веса между стойкой и этой крайней позой линейные.
  const sin=Math.sin(.251), cos=Math.cos(.251)-1;
  const jawEdge=new Map();
  const throat=[];

  for (let i=0; i<n; i++) {
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    const ax=Math.abs(x);
    const region=uv1?.getX(i) || 0;
    anatomy[i*3]=region>=12 ? -1 : region>8 ? region-10 : 0;
    anatomy[i*3+1]=region>=3 && region<12 ? 1-uv1.getY(i) : 0;
    const j=i*3;
    if(region<0) {
      throat.push(i);
      mimics[j+1]=uv1.getY(i)-1;
      continue;
    }
    if(region>8 && region<12) {
      const u=uv.getX(i);
      const edge=jawEdge.get(u);
      if(edge==null || uv.getY(i)>uv.getY(edge)) jawEdge.set(u,i);
    }
    wide[j]=x*A.wide;
    long[j+1]=(y-HEADSHAPE.boneY)*A.long;
    // Угол челюсти кончается под мочкой. Дальше к затылку форма гаснет, иначе
    // под волосами проступает косая складка вдоль стыка головы и шеи.
    const rear=1-smooth((Math.atan2(ax,z+.0082)-1.42)/.56);
    const low=rear*(1-smooth((y-HEADSHAPE.jawFull)/(HEADSHAPE.jawTop-HEADSHAPE.jawFull)));
    const chin=smooth((z-.022)/.055);
    jaw[j]=x*A.jaw*low*(1-.32*chin)*.69;
    jaw[j+2]=(z-zc)*.046*low;
    // Метки второго UV из build_cavity и build_dentition. У резцов
    // верхней дуги нет веса нижней челюсти даже при полном открытии.
    if(region>=12) {
      oral[j]=region;
      oral[j+1]=ax;
      oral[j+2]=1-uv1.getY(i);
    }
    const drop=-.0015+cos*(y-1.662)-sin*(z+.010);
    const retreat=.0039+sin*(y-1.662)+cos*(z+.010);
    if(region>=20) {
      const mobile=region===20 || region===23 ? 0 : 1;
      const root=region===22 ? smooth((z-.036)/.045):1;
      jaw[j]=jaw[j+2]=0;
      anatomy[j+2]=mobile*(.20+.64*root);
      // Расстояние между зубами сохраняется при движении губ.
      muzzle[j]=.048*x;
      muzzle[j+1]=.0029;
      uneven[j]=-.00125;
      uneven[j+1]=.00059*x/.026;
      if(region===22) {
        tongue[j+1]=.0064*root;
        tongue[j+2]=.00165*root;
      } else if(region<22) {
        const edge=uv1.getY(i);
        // Небольшой наклон и разная степень стирания у каждого
        // игрока. У десны поправка сходит на нет.
        const upper=region===20;
        const u=(uv.getX(i)-.5)/.043;
        const centre=x-u*(upper?.0041:.0028);
        lips[j+1]=(.00047+.00031*Math.sin(414*x))*edge;
        lips[j+2]=.00046*Math.cos(363*x)*edge;
        uneven[j+1]+=edge*(.00061*Math.sin(266*centre)+u*.00017);
        cheek[j+1]=edge*.00052*Math.cos(447*centre+.52);
        mandible[j+2]=edge*.00063*Math.sin(279*centre-.81);
        profile[j+2]=.00038*edge*edge*u;
        // Моляры попадают в тень за углом рта, включая ракурс снизу.
        oral[j+1]=Math.max(0,(region===20?.091:.086)-z);
      } else {
        // От шейки до нёба и дна полости освещение убывает и
        // по глубине за резцами, и по расстоянию от их края.
        const upper=region===23;
        oral[j+1]=Math.max(ax,1.37*((upper?.091:.086)-z));
        oral[j+2]=smooth((Math.abs(y-1.6265)-(upper?.005:.0075))/.010);
      }
      const lever=mobile*(.17+.83*root);
      jawOpen[j+1]=shout[j+1]=drop*lever;
      jawOpen[j+2]=shout[j+2]=retreat*mobile*(.38+.62*root);
      continue;
    }
    // Ушная раковина использует отрицательную часть не занятого на ней
    // канала брови. Ноль лежит на гребне, максимум в глубине завитка.
    if(region>=1 && region<3) { mimics[j]=1-region;continue; }
    if (z<.014 || y>=1.734) continue;
    const front=smooth((z-.014)/.042)*smooth((1.734-y)/.014);
    const tip=front*bell(ax/.018)*bell((y-1.66)/.023);
    profile[j+2]=A.profile*tip;
    profile[j+1]=-tip*.0030;
    profile[j+2]+=.0023*front*bell(ax/.012)*bell((y-1.677)/.009);
    const bone=front*bell((ax-.049)/.024)*bell((y-1.661)/.022);
    cheek[j]=Math.sign(x)*bone*A.cheek*.57;
    cheek[j+2]=bone*A.cheek*.69;
    const hollow=front*bell((ax-.045)/.021)*bell((y-1.631)/.019);
    cheek[j+2]-=.00136*hollow;
    cheek[j]-=Math.sign(x)*.00111*hollow;
    // Ширина крыльев, высота наружного уголка глаза и объём губ
    // меняются независимо от длины носа, подбородка и ширины головы.
    const nostril=front*bell((ax-.0155)/.0125)*bell((y-1.655)/.014);
    mimics[j]=front*bell((ax-.021)/.016)*bell((y-1.706)/.010);
    mimics[j+1]=front*bell((ax-.046)/.016)*bell((y-1.707)/.012);
    // На реснице свободный канал крыла носа хранит номер ряда и
    // расстояние до корня. Остальные морфы общие с примыкающим веком.
    mimics[j+2]=region>=3 && region<8 ? 3-region : nostril;
    wing[j]=Math.sign(x)*.00315*nostril;
    wing[j+2]=.0013*nostril;
    const eye=front*bell((ax-.037)/.023)*bell((y-1.689)/.017);
    orbit[j+1]=.0032*eye*(ax-.031)/.022;
    orbit[j+2]=-.0025*eye;
    orbit[j]=Math.sign(x)*.00249*eye;
    orbit[j+1]+=.00076*front*bell((ax-.031)/.015)*bell((y-1.697)/.0056);
    const byUv=1.815-.241*uv.getY(i);
    const line=byUv-1.6265;
    const mouth=front*bell(ax/.027)*bell(line/.011);
    lips[j+1]=.39*line*mouth;
    lips[j+2]=.0027*mouth;
    lips[j]=.101*x*mouth;
    // Нижняя треть лица. При более длинной челюсти вперёд выходит
    // середина подбородка. Разрез рта и его ширина задаются отдельно.
    const centre=front*bell(ax/.031)*bell((y-1.593)/.020);
    mandible[j]=.096*x*centre;
    mandible[j+1]=-.0052*front*smooth((1.627-y)/.046);
    mandible[j+2]=.0069*centre-.0018*front*bell(ax/.006)*bell((y-1.593)/.008);
    const broad=front*bell(ax/.041)*bell(line/.016);
    const cornerline=front*bell((ax-.026)/.011)*bell(line/.012);
    muzzle[j]=.155*x*broad;
    muzzle[j+1]=.0032*broad+.0014*cornerline;
    muzzle[j+2]=-.0013*cornerline;
    // Эту асимметрию хорошо видно анфас. Одна бровь выше другой,
    // кончик носа и середина губ чуть смещены относительно друг друга.
    // На поверхности век и губ смещаем оба края вместе. Щелей нет.
    const sign=Math.sign(x);
    const brow=front*bell((ax-.036)/.025)*bell((y-1.707)/.012);
    uneven[j]=.00195*tip-.00165*mouth;
    uneven[j+1]=sign*(.00263*brow+.00061*eye+.00148*cornerline-.0011*bone);
    uneven[j+2]=sign*(.00153*bone-.0011*cornerline);
    // Смыкание идёт по поверхности рта. У нижних рядов высота
    // выбирается по развёртке, чтобы не перекашивать уголки.
    const part=1-smooth((line+.00064)/.00128);
    const angle=Math.abs(uv.getX(i)%1-.5)*2*Math.PI;
    const lip=front*Math.pow(Math.max(0,1-(angle/.38)**2),.63);
    const jawline=front*smooth((1.636-y)/.020)*smooth((.077-ax)/.05);
    const curveX=Math.hypot(ax,.0075);
    const corner=front*bell((curveX-.028)/.014)*bell(line/.015);
    const seal=1-smooth((angle-.217)/.171);
    const jawBlend=smooth((-line-.003)/.025);
    const lower=THREE.MathUtils.lerp(lip*part,jawline,jawBlend);
    anatomy[j+2]=lower;
    // Чистые формы для работы с лицом. На крике работают ещё и
    // щёки. Эти ключи можно двигать по одному, без движения головы.
    // В отличие от зубов, нижняя губа тянется дальше вниз. Оба края
    // сходятся у уголка, там же к коже щеки передаётся тяга челюсти.
    const pull=front*(.0021+.0066*bell((ax-.027)/.015))*bell(line/.021);
    // Слизистая заворачивается внутрь губы. При натяжении в уголке
    // видна её боковая стенка, в сомкнутом рту губы сходятся как прежде.
    const roll=region>=12 && region<13 ?
      smooth((region-12)/.17)*(1-smooth((region-12.17)/.41)) : 0;
    jawOpen[j]=-sign*.00391*roll*smooth((ax-.009)/.016);
    jawOpen[j+1]=THREE.MathUtils.lerp(-A.shout*lip*part-pull,drop*jawline,jawBlend)
      +.00174*roll*lip*(2*part-1);
    jawOpen[j+2]=THREE.MathUtils.lerp(-.0086*lip*part-.00122*corner,retreat*jawline,jawBlend);
    const lipEdge=front*bell(ax/.029)*bell(line/.013);
    pucker[j]=-.26*x*lipEdge;
    pucker[j+2]=.0072*lipEdge;
    pucker[j+1]=-.16*line*lipEdge;
    const liftLip=front*bell((ax-.008)/.016)*bell(line/.008)*seal;
    upperLip[j+1]=.0046*(1-part)*liftLip;
    upperLip[j+2]=.0013*(1-part)*liftLip;
    lowerLip[j+1]=-.0041*part*liftLip;
    lowerLip[j+2]=-.0015*part*liftLip;
    // Челюсть уходит внутрь по дуге. Уголки рта остаются на щеках,
    // верхняя губа приподнимается под носом, сокращается нижнее веко.
    const smile=front*bell((curveX-.014)/.021)*bell((line-.003)/.0107);
    const squint=front*bell((ax-.031)/.02)*bell((y-1.681)/.012);
    const stretch=bell((line+.005)/.009);
    shout[j]=jawOpen[j]-sign*(corner*.00068+stretch*lip*ax*.068);
    shout[j+1]=jawOpen[j+1]+.00525*smile*(1-part)*seal+.0023*bone+.00168*squint;
    shout[j+2]=jawOpen[j+2]+bone*.0017-.00155*smile+.0010*squint;
    // При улыбке приподнимаются скулы, углы губ уходят к ушам.
    // Рядом с крылом носа собирается складка. От нижней челюсти
    // эта форма не зависит, поэтому она заметна и между возгласами.
    const foldX=.020+smooth((1.657-y)/.043)*.017;
    const fold=front*bell((ax-foldX)/.0037)*bell((y-1.64)/.022);
    const upperCheek=front*bell((ax-.04)/.027)*bell((y-1.664)/.017);
    // При возгласе крылья носа расходятся, щека поднимается над
    // складкой. Это отдельная работа мышц, в нейтральном jawOpen её нет.
    shout[j]+=sign*(.00131*nostril+.00083*upperCheek);
    shout[j+1]+=.00123*nostril+.00134*upperCheek-.00139*mimics[j];
    shout[j+2]+=.00168*upperCheek-.0017*fold+.00098*nostril;
    smileLift[j]=sign*(.0045*corner+.00134*upperCheek+.00125*nostril);
    smileLift[j+1]=.0066*corner+.0007*smile+.0031*upperCheek+.0011*squint;
    smileLift[j+2]=-.0042*corner+.0024*upperCheek-.00192*fold+.0012*nostril;
    // Работают межбровье, крыло носа, жевательная мышца и кайма губ.
    // Эта же форма даёт собственные нормали при скользящем свете.
    const browHead=mimics[j];
    const masseter=front*bell((ax-.057)/.019)*bell((y-1.617)/.025);
    press[j]=sign*(-.00255*browHead+.002*masseter+.0011*nostril+.00075*corner);
    press[j+1]=-.0028*browHead-.00069*brow+.00087*squint-.00153*corner-.28*mouth*line;
    press[j+2]=.00153*browHead-.00223*mouth+.002*masseter+.00065*nostril;
  }

  // Одна продольная линия у челюсти и шеи. От верхней точки к
  // воротнику затухают и личные пропорции, и движение при крике.
  // Положение костей отдельно задают веса, записанные в модель.
  for(const i of throat) {
    const u=uv.getX(i), edge=jawEdge.get(u), w=-1-uv1.getX(i);
    if(edge==null) continue;
    const j=i*3,k=edge*3;
    // На крике подбородок отходит к самому кадыку. Если нижние ряды
    // стоят, кожа под ним выворачивается наизнанку. Гортань опускается
    // вместе с челюстью, а назад уходит только край у подбородка.
    const front=1-smooth((Math.abs(u%1-.5)-.10)/.16);
    const sag=w+(1-w)*.27*front*smooth((pos.getY(i)-1.530)/.026);
    const back=THREE.MathUtils.lerp(w,w**2.5,front);
    for(const shape of [shout,jawOpen]){
      shape[j]=shape[k]*w;
      shape[j+1]=shape[k+1]*sag;
      shape[j+2]=shape[k+2]*back;
    }
    if(!w) continue;
    for(const shape of [wide,long,jaw,cheek,lips,mandible,muzzle,uneven,press,smileLift]){
      shape[j]=shape[k]*w;
      shape[j+1]=shape[k+1]*w;
      shape[j+2]=shape[k+2]*w;
    }
    anatomy[j+2]=anatomy[k+2]*w;
  }
  geo.setAttribute('anatomy',new THREE.BufferAttribute(anatomy,3));
  geo.setAttribute('mimics',new THREE.BufferAttribute(mimics,3));
  geo.setAttribute('oral',new THREE.BufferAttribute(oral,3));
  // Относительные морфы: в атрибутах лежат СМЕЩЕНИЯ, а не готовые позиции.
  geo.morphTargetsRelative = true;
  const mk = (arr, name) => {
    const a = new THREE.BufferAttribute(arr, 3);
    a.name = name;
    return a;
  };
  geo.morphAttributes.position = [
    // Первые FIELD_SHAPES форм остаются и у дальней сетки.
    mk(wide, 'wide'), mk(long, 'long'), mk(jaw, 'jaw'), mk(shout, 'shout'),
    mk(profile, 'profile'), mk(cheek, 'cheek'), mk(wing, 'wing'),
    mk(orbit, 'orbit'), mk(lips, 'lips'), mk(mandible, 'chin'),
    mk(muzzle, 'mouth'), mk(uneven, 'asymmetry'),
    mk(press,'press'), mk(smileLift,'smile'),
    mk(jawOpen,'jawOpen'), mk(pucker,'mouthPucker'), mk(upperLip,'mouthUpperUp'),
    mk(lowerLip,'mouthLowerDown'), mk(tongue,'tongueUp'),
  ];
  geo.morphAttributes.normal=shapeNormals(geo,geo.morphAttributes.position);
  if (uv1 && geo.index) {
    const set=headLevels(geo);
    for(const level of Object.values(set)) levels.set(level,set);
  }
  head.updateMorphTargets();

  if (!gltf.userData) gltf.userData = {};
  gltf.userData.headMorphs = true;
  return gltf;
}

/**
 * Назначить форму черепа клону и вернуть множители для причёски.
 *
 * Возвращает {x, y, z} — во столько раз череп раздался по осям КОСТИ ГОЛОВЫ
 * (у неё +X влево, +Y вверх вдоль кости, +Z вперёд в лицо — замерено 27.07).
 * Эти же числа обязана взять шапка волос, иначе череп её проткнёт.
 */
export function applyHeadShape(model, look, fit=1) {
  const s = headShapeOf(look);
  const A = HEADSHAPE.amp;
  s.wide=clamp1(((1+A.wide*s.wide)*fit-1)/A.wide);
  const scale = { x: 1 + A.wide * s.wide, y: 1 + A.long * s.long, z: 1 };
  if (!model) return scale;

  let found = false;
  model.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.name !== 'head') return;
    if (!o.morphTargetInfluences) o.updateMorphTargets();
    const d = o.morphTargetDictionary;
    if (!d || !o.morphTargetInfluences) return;
    ORDER.forEach((key) => {
      const i = d[key];
      if (i !== undefined) o.morphTargetInfluences[i] = s[key];
    });
    found = true;
  });
  if (!found) return { x: 1, y: 1, z: 1 };
  return scale;
}
