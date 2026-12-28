// Лицо игрока — ТЕКСТУРА, нарисованная кодом из данных состава.
//
// Геометрия даёт глазницы, скулы, нос и объём губ; текстура — веки,
// радужку, линию рта и щетину. На эфирном плане эти детали собираются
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
// Внешность — ДАННЫЕ (data/teams/*.json → squad): skin, hair, hairColor, beard.
// Мелкие отличия (расстановка глаз, толщина бровей, ширина рта) выводятся из
// ХЕША ФАМИЛИИ: 22 лица в кадре не должны быть одним лицом, но и заводить на
// каждую бровь поле в JSON незачем.
import * as THREE from 'three';
import { hairline } from './hair.js';

export const FACE = {
  // Цилиндрическая развёртка: большая часть ширины уходит на виски и затылок.
  // 768×384 оставляет ~256 текселей лицу, хватает на веки и губы крупного плана.
  // С уменьшенными копиями до 25 таких карт занимают 37.5 МиБ.
  w: 768,
  h: 384,
  // Высоты в долях развёртки (v): 0 — подбородок, 1 — макушка
  // Доли высоты головы. Сверены с HEAD в tools/build-player-mesh.py:
  // подбородок 1.574, глаза 1.682, макушка 1.815.
  vMouth: 0.215,
  vNose: 0.307,
  vEye: 0.445,
  vBrow: 0.502,
  vHair: 0.725,       // линия волос
  vTemple: 0.56,
  // Полуширина лица в долях оборота: ±60° = ±1/6
  uFace: 1 / 6,
  eyeGap: 0.065,      // доля оборота от центра до зрачка (замер: asin(3.2/7.7))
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
  const h = Math.imul(seed ^ Math.imul(k + 1, 0x9e3779b1), 0x85ebca6b) >>> 0;
  return h / 4294967296;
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

/** Щетина из хеша фамилии, когда поля нет. В составах `beard` не задан НИ У
 *  ОДНОГО из 44 игроков, а в эфире 98-го небритых было полстадиона. Раздаём
 *  тем же способом, что форму черепа: данные всегда перекрывают. */
function beardOf(seed) {
  const r = roll(seed, 41);
  if (r < 0.72) return 'none';
  if (r < 0.93) return 'stubble';
  return 'goatee';
}

// --- рисование ---------------------------------------------------------------
const cache = new Map();

/**
 * Текстура лица под внешность игрока.
 * @param look — объект из squad: { name, skin, hair, hairColor, beard }
 */
export function faceTexture(look = {}, shout = false) {
  const key = [look.name || '', look.skin || '', look.hair || '', look.hairColor || '',
    look.beard || '', look.number || 0, shout].join('|');
  if (cache.has(key)) return cache.get(key);

  const CW = FACE.w;
  const CH = FACE.h;
  const c = document.createElement('canvas');
  c.width = CW;
  c.height = CH;
  const g = c.getContext('2d',{willReadFrequently:true});

  const skin = parseHex(look.skin || '#c49b7c');
  const hairCol = parseHex(look.hairColor || '#241812');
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

  const uc = 0.5;                                  // центр лица
  const gap = FACE.eyeGap + (roll(seed, 1) - 0.5) * 0.014;
  const eyeW = WU(.033 + roll(seed, 2) * .004);
  const eyeH = HV(.030 + .005 * roll(seed, 7));
  const browT = HV(0.026 + roll(seed, 3) * 0.014);

  // 2. Света: лоб, скулы, спинка носа. Без них лепка идёт только вниз, и лицо
  //    выходит закопчённым — на тёмной коже это особенно заметно.
  blob(X(uc), Y(0.62), WU(0.075), HV(0.13), glow, 0.30);              // лоб
  blob(X(uc), Y(FACE.vEye - 0.03), WU(0.016), HV(0.10), glow, 0.34);  // спинка носа
  for (const s of [-1, 1]) {
    blob(X(uc + s * 0.085), Y(FACE.vNose + 0.075), WU(0.040), HV(0.070),
         glow, 0.18, s * 0.3);                                        // скула
  }

  // 3. Скулы и щёки: тень ПОД скуловой дугой, вытянутая к челюсти.
  for (const s of [-1, 1]) {
    blob(X(uc + s * 0.108), Y(FACE.vNose - 0.03), WU(0.052), HV(0.115),
         deep, 0.15, s * 0.22);
    // Угол челюсти — короткая тень у самого края лица.
    blob(X(uc + s * 0.140), Y(FACE.vMouth - 0.02), WU(0.035), HV(0.075),
         deep, 0.18);
  }
  // Тень под скулой не должна доходить до подбородка: он и так тёмный снизу.
  blob(X(uc), Y(0.06), WU(0.070), HV(0.06), deep, 0.22);

  // 4. Глазницы — тень ЗАМЕТНО шире самих глаз. Без неё глаза читаются
  //    наклейками, а с ней лицо получает объём даже на восьми пикселях.
  for (const s of [-1, 1]) {
    blob(X(uc + s * gap), Y(FACE.vEye + 0.012), eyeW * 1.8, eyeH * 2.4,
         deep, 0.39);
    blob(X(uc+s*gap),Y(FACE.vEye-.060),eyeW*1.14,eyeH*.61,deep,.25,-s*.22);
  }

  // 5. Узкий глаз под верхним веком. Белок тёплый и затемнённый, радужка
  // обрезается веками: полного белого овала и круглой «пуговицы» здесь нет.
  for (const s of [-1, 1]) {
    const ex = X(uc + s * gap);
    const ey = Y(FACE.vEye), ew = eyeW * 0.86, eh = eyeH * (shout ? 0.57 : 0.69);
    g.save();
    g.beginPath();
    g.moveTo(ex - ew, ey + eh * 0.10);
    g.bezierCurveTo(ex - ew * 0.48, ey - eh, ex + ew * 0.45, ey - eh, ex + ew, ey);
    g.bezierCurveTo(ex + ew * 0.40, ey + eh * 0.70, ex - ew * 0.45, ey + eh * 0.70, ex - ew, ey + eh * 0.10);
    g.closePath();
    const white=g.createLinearGradient(ex,ey-eh,ex,ey+eh);
    white.addColorStop(0,css(mix(skin,[76,61,54],.49)));
    white.addColorStop(.57,css(mix(skin,[219,217,211],.65)));
    white.addColorStop(1,css(mix(skin,[162,126,105],.69)));
    g.fillStyle=white;
    g.fill();
    g.clip();
    const iris=g.createRadialGradient(ex,ey,eh*.25,ex,ey,eh);
    iris.addColorStop(0,css(mix(hairCol,[65,40,24],.55)));
    iris.addColorStop(.61,css(mix(hairCol,[102,73,43],.65)));
    iris.addColorStop(.93,'#251a17');
    g.fillStyle=iris;
    g.beginPath(); g.ellipse(ex, ey, eh * 1.04, eh * 1.16, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#171511';
    g.beginPath(); g.arc(ex, ey, eh * 0.55, 0, Math.PI * 2); g.fill();
    blob(ex - eh*.28,ey-eh*.26,eh*.25,eh*.22,[250,247,239],.98);
    blob(ex + eh*.54,ey+eh*.23,eh*.10,eh*.09,[193,216,234],.80);
    g.restore();
    g.strokeStyle = css(mix(skin, [36, 22, 18], 0.72));
    g.lineWidth = HV(0.0055);
    g.beginPath(); g.moveTo(ex - ew, ey);
    g.bezierCurveTo(ex - ew * 0.48, ey - eh, ex + ew * 0.45, ey - eh, ex + ew, ey); g.stroke();
    // Складка века и нижняя орбита повторяют дугу глаза.
    g.lineWidth = HV(.0036);
    g.strokeStyle = css(deep, .64);
    g.beginPath(); g.moveTo(ex - ew, ey - eh*.43);
    g.quadraticCurveTo(ex, ey - eh*2.22, ex+ew, ey-eh*.53); g.stroke();
    blob(ex, ey - eh * 1.65, ew * 1.18, eh * .85, deep, .39);
    blob(ex+s*ew*.05, ey+eh*1.82, ew*1.04, eh*.66, deep, .22, s*.15);
    blob(ex+s*ew*.81, ey+eh*.22, ew*.38, eh*.47, deep, .27);
    blob(ex, ey + eh * 1.12, ew * 0.86, eh * 0.40, lite, 0.38);
  }

  // 6. Брови. На общем плане именно они держат выражение: глаза схлопываются в
  //    точку, а бровь остаётся пятном. Пятно, а не штрих: жёсткий
  //    параллелограмм читался наличником.
  const browCol = mix(hairCol, skin, 0.15);
  for (const s of [-1, 1]) {
    const bx = X(uc + s * gap);
    const by = Y(FACE.vBrow + s*(roll(seed,14)-.5)*.011);
    const arch = .46 + roll(seed, 5)*.8 + s*.095;
    g.save();
    g.translate(bx,by); g.scale(s*eyeW,browT);
    blob(.02,.02,1.46,.68,browCol,.57,-.07);
    // Короткая густая часть у переносицы и тонкий хвост у виска.
    g.fillStyle=css(browCol,.79);
    g.beginPath(); g.moveTo(-1.05,.47);
    g.lineTo(-1.02,-.07);
    g.bezierCurveTo(-.14,-.42,.25,-arch*.69, .88,-.36);
    g.lineTo(1.52,.24);
    g.bezierCurveTo(.49,-.08,.31,.04,-.64,.45);
    g.closePath(); g.fill();
    g.restore();
    g.strokeStyle=css(browCol,.38); g.lineWidth=WU(.001);
    for (let i=0;i<40;i++) {
      const h=i/39, u=2.37*h-1;
      const px=bx+s*eyeW*u, py=by+browT*(.52-.61*Math.sin(h*2.65)+.2*roll(seed,33+i));
      g.beginPath(); g.moveTo(px,py);
      g.lineTo(px+s*eyeW*(.05+h*.20),py-browT*(1-h)*(.5+.24*roll(seed,93+i)));
      g.stroke();
    }
  }

  // 7. Нос. Гребень даёт ГЕОМЕТРИЯ (окно NOSE в сборщике, полуширина 24°),
  //    текстура добавляет только тень крыла и ноздрю. Тень стоит на u
  //    0.525…0.545, то есть 9°…16° от центра: на прежних 3.6°…9° она легла бы
  //    ровно на гребень нового носа и работала бы наоборот.
  for (const s of [-1, 1]) {
    blob(X(uc + s * 0.036), Y(FACE.vNose + 0.045), WU(0.014), HV(0.085),
         deep, 0.26);
    blob(X(uc + s * 0.026), Y(FACE.vNose - 0.004), WU(0.010), HV(0.011),
         deep, 0.85);                                   // ноздря
    blob(X(uc+s*.027),Y(.302),WU(.009),HV(.008),[24,13,9],.62,-s*.27);
    blob(X(uc+s*.045),Y(.285),WU(.006),HV(.038),deep,.21,-s*.48);
  }
  blob(X(uc), Y(FACE.vNose + 0.012), WU(0.020), HV(0.028), glow, 0.30);  // кончик

  // 8. Рот: тёмная щель между губами, светлая нижняя губа, тень под ней.
  const mw = WU(0.052 + roll(seed, 4) * 0.014);
  const mx = X(uc), my = Y(FACE.vMouth);
  const lip = mix(skin, [150, 60, 60], 0.58);
  blob(mx,my-HV(.045),mw*.23,HV(.029),deep,.30);
  for (const side of [-1,1]) {
    blob(mx+side*mw*.9,my+HV(.002),mw*.18,HV(.017),deep,.42);
    blob(mx+side*mw*.2,my-HV(.011),mw*.46,HV(.017),lip,.60,side*.19);
    blob(mx+side*mw*1.03,my-HV(.037),mw*.10,HV(.053),deep,.19,-side*.55);
  }
  blob(mx, my - HV(0.007), mw, HV(0.021), lip, 0.65);
  blob(mx, my + HV(0.018), mw * 0.90, HV(0.020), mix(lip, lite, 0.25), 0.70);
  g.save();
  g.translate(mx,my);
  g.scale(mw,HV(.022));
  g.beginPath();
  g.moveTo(-1,.14);
  g.bezierCurveTo(-.47,-.37,-.39,-1.44,0,-.80);
  g.bezierCurveTo(.33,-1.35,.52,-.39,1,.14);
  g.quadraticCurveTo(0,1.95,-1,.14);
  const tone=g.createLinearGradient(0,-1,0,1);
  tone.addColorStop(0,css(lip,.51));
  tone.addColorStop(.44,css(mix(lip,deep,.76),.69));
  tone.addColorStop(.77,css(lip,.60));
  tone.addColorStop(1,css(lip,.07));
  g.fillStyle=tone;
  g.fill();
  g.restore();
  g.strokeStyle = css(mix(skin, [44, 23, 21], 0.65));
  g.lineWidth = HV(0.0062);
  g.beginPath(); g.moveTo(mx - mw, my + HV(0.004));
  g.bezierCurveTo(mx - mw * 0.45, my - HV(0.005), mx - mw * 0.22, my - HV(0.005), mx, my);
  g.bezierCurveTo(mx + mw * 0.22, my - HV(0.005), mx + mw * 0.45, my - HV(0.005), mx + mw, my + HV(0.004));
  g.stroke();
  blob(mx, my + HV(0.019), mw * 0.56, HV(0.005), lite, 0.36);
  blob(X(uc), Y(FACE.vMouth - 0.048), mw * 0.8, HV(0.022), deep, 0.28);

  if (shout) {
    // Тонкая тёмная полоска растягивается вместе с рядами губ на меше.
    // Под верхней губой виден узкий тёплый блик, нижний край уходит в тень.
    const w = mw * 0.92;
    const h = HV(0.016);
    g.save();
    g.translate(mx, my);
    g.beginPath();
    g.moveTo(-w, -0.3 * h);
    g.bezierCurveTo(-w * 0.47, -1.15 * h, 0.42 * w, -1.12 * h, w, -0.3 * h);
    g.bezierCurveTo(0.54 * w, h * 1.75, -0.52 * w, h * 1.75, -w, -0.3 * h);
    g.fillStyle = css(mix(skin, [38, 24, 20], 0.86));
    g.fill();
    g.clip();
    blob(0, -h * 0.65, w * 0.85, h * 0.36, [199, 177, 147], 0.76, 0, 0.66);
    blob(0, h, w * 0.7, h * 0.8, lip, 0.64);
    g.restore();
  }

  // 9. Ухо. Развёртка у него та же цилиндрическая, что у черепа (см.
  //    build_ears), значит правое ухо садится на u = 0.25, левое на 0.75.
  //    Рисуем крупно: ободок светлее, раковина темнее — мелочь там всё равно
  //    сожмётся, цилиндрическая проекция сильно сжимает тексели на ободе.
  const vEar = (1.669 - 1.574) / 0.241;
  for (const s of [-1,1]) {
    const u=uc+s*.26;
    const warm=mix(skin,[145,57,38],.42);
    blob(X(u),Y(vEar),WU(.038),HV(.13),warm,.66,-s*.2);
    blob(X(u),Y(vEar+.017),WU(.022),HV(.085),deep,.51,-s*.18);
    blob(X(u-s*.009),Y(vEar-.018),WU(.011),HV(.036),deep,.78,-s*.24);
    blob(X(u+s*.006),Y(vEar+.010),WU(.006),HV(.060),warm,.84,-s*.25);
    blob(X(u+s*.015),Y(vEar+.064),WU(.015),HV(.019),lite,.18);
  }

  // Волосы отбрасывают мягкую тень точно вдоль своего края.
  const style = look.hair || 'short';
  if (style !== 'none') {
    const variant = (look.number || 0) % 4;
    for (let k=0; k<CW; k++) {
      const angle=(k/CW-.5)*Math.PI*2;
      const edge=Y((hairline(style,variant,angle)-1.574)/.241);
      g.fillStyle=css(hairCol,.94);
      g.fillRect(k,0,1,edge);
      g.fillStyle=css(hairCol,.38);
      g.fillRect(k,edge,1,2+roll(seed,3200+k)*3);
      g.fillStyle=css(hairCol,.16);
      g.fillRect(k,edge+3,1,3+roll(seed,4000+k)*4);
    }
  }

  // 11. Щетина. В эфире 98-го небритых было полстадиона, и это самый дешёвый
  //     способ развести лица. Рисуется ШУМОМ по маске челюсти: прежние два
  //     fillRect во всю ширину лица с жёсткими краями читались нарисованной
  //     бородой из мультфильма.
  const beard = look.beard || beardOf(seed);
  // На подбородке и вдоль челюсти даже у выбритого лица виден холодный
  // полутон. Ширина и плотность подчиняются тому же описанию внешности.
  const shadow=mix(skin,[36,41,52],.69);
  const density=beard==='none' ? .19 : beard==='goatee' ? .27 : .45;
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
    const y=Y(.57+i*.035);
    const width=WU(.043+roll(seed,720+i)*.046);
    g.strokeStyle=css(deep,.075+roll(seed,19+i)*.086);
    g.beginPath();
    g.moveTo(mx-width,y);
    g.bezierCurveTo(mx-width*.50,y-HV(.018),mx+width*.29,y+HV(.01),mx+width,y-HV(.005));
    g.stroke();
  }
  // Мелкий тон кожи крепится к развёртке и уходит в дальних уровнях текстуры.
  const pix = g.getImageData(0,0,CW,CH);
  let r = seed || 35;
  for(let k=0;k<pix.data.length;k+=4) {
    r = (Math.imul(r,1664525)+1013904223)>>>0;
    const grain = (r/4294967296-.5)*16;
    pix.data[k] += grain; pix.data[k+1] += grain; pix.data[k+2] += grain*.88;
    // Материал непрозрачный. Свободный канал A несёт карту блеска
    // на лбу, переносице и скулах без второй текстуры на каждого игрока.
    const t=k/4, u=Math.abs((t%CW)/CW-.5), v=1-Math.floor(t/CW)/CH;
    const brow=Math.min(1,Math.max(0,1-Math.abs(v-.603)*10-Math.max(0,u-.065)*13));
    const bridge=Math.max(0,1-u*28-Math.abs(v-.355)*4.7);
    const cheek=Math.max(0,1-Math.abs(u-.104)*20-Math.abs(v-.374)*13);
    const ear=Math.max(0,1-Math.abs(u-.26)*14-Math.abs(v-vEar)*3.8);
    pix.data[k+3]=114-120*ear+Math.max(brow*.81,bridge,cheek*.72)*(91+grain*9);
  }
  g.putImageData(pix,0,0);
  const tex = new THREE.CanvasTexture(c);
  tex.userData.socket=new THREE.Vector4(gap,1-FACE.vEye,eyeW*.86/CW,eyeH*.69/CH);
  tex.userData.phase=roll(seed,274);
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
  cache.set(key, tex);
  return tex;
}
