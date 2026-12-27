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
  // 512×256 оставляет ~170 текселей лицу, хватает на веки и губы крупного плана.
  // С мипами 23 RGBA-текстуры занимают около 15.3 МиБ.
  w: 512,
  h: 256,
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
  eyeGap: 0.070,      // доля оборота от центра до зрачка (замер: asin(3.2/7.7))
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
  const g = c.getContext('2d');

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
  const eyeW = WU(0.029 + roll(seed, 2) * 0.005);
  const eyeH = HV(0.035 + 0.008 * roll(seed, 7));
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
    blob(X(uc + s * gap), Y(FACE.vEye + 0.012), eyeW * 1.7, eyeH * 2.1,
         deep, 0.28);
  }

  // 5. Узкий глаз под верхним веком. Белок тёплый и затемнённый, радужка
  // обрезается веками: полного белого овала и круглой «пуговицы» здесь нет.
  for (const s of [-1, 1]) {
    const ex = X(uc + s * gap);
    const ey = Y(FACE.vEye), ew = eyeW * 0.86, eh = eyeH * (shout ? 0.6 : 0.685);
    g.save();
    g.beginPath();
    g.moveTo(ex - ew, ey + eh * 0.10);
    g.bezierCurveTo(ex - ew * 0.48, ey - eh, ex + ew * 0.45, ey - eh, ex + ew, ey);
    g.bezierCurveTo(ex + ew * 0.40, ey + eh * 0.70, ex - ew * 0.45, ey + eh * 0.70, ex - ew, ey + eh * 0.10);
    g.closePath();
    g.fillStyle = css(mix(skin, [201, 191, 173], 0.38));
    g.fill();
    g.clip();
    g.fillStyle = css(mix(hairCol, [61, 44, 30], 0.50));
    g.beginPath(); g.ellipse(ex, ey, eh * 0.92, eh * 1.08, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#171511';
    g.beginPath(); g.arc(ex, ey, eh * 0.43, 0, Math.PI * 2); g.fill();
    blob(ex - eh * 0.23, ey - eh * 0.30, eh * 0.16, eh * 0.16, [226, 214, 190], 0.55);
    g.restore();
    g.strokeStyle = css(mix(skin, [36, 22, 18], 0.72));
    g.lineWidth = HV(0.0055);
    g.beginPath(); g.moveTo(ex - ew, ey);
    g.bezierCurveTo(ex - ew * 0.48, ey - eh, ex + ew * 0.45, ey - eh, ex + ew, ey); g.stroke();
    blob(ex, ey - eh * 1.65, ew * 1.08, eh * 0.55, deep, 0.30);
    blob(ex, ey + eh * 1.12, ew * 0.86, eh * 0.40, lite, 0.38);
  }

  // 6. Брови. На общем плане именно они держат выражение: глаза схлопываются в
  //    точку, а бровь остаётся пятном. Пятно, а не штрих: жёсткий
  //    параллелограмм читался наличником.
  const browCol = mix(hairCol, skin, 0.15);
  for (const s of [-1, 1]) {
    const bx = X(uc + s * gap);
    blob(bx + s * WU(0.004), Y(FACE.vBrow), eyeW * 0.95, browT * 0.62,
         browCol, 0.89, -s * 0.115, 0.56);
    blob(bx - s * WU(0.022), Y(FACE.vBrow - 0.008), eyeW * 0.5, browT * 0.45,
         browCol, 0.60, 0, 0.4);
  }

  // 7. Нос. Гребень даёт ГЕОМЕТРИЯ (окно NOSE в сборщике, полуширина 24°),
  //    текстура добавляет только тень крыла и ноздрю. Тень стоит на u
  //    0.525…0.545, то есть 9°…16° от центра: на прежних 3.6°…9° она легла бы
  //    ровно на гребень нового носа и работала бы наоборот.
  for (const s of [-1, 1]) {
    blob(X(uc + s * 0.036), Y(FACE.vNose + 0.045), WU(0.014), HV(0.085),
         deep, 0.26);
    blob(X(uc + s * 0.026), Y(FACE.vNose - 0.004), WU(0.011), HV(0.016),
         deep, 0.53);                                   // ноздря
  }
  blob(X(uc), Y(FACE.vNose + 0.012), WU(0.020), HV(0.028), glow, 0.30);  // кончик

  // 8. Рот: тёмная щель между губами, светлая нижняя губа, тень под ней.
  const mw = WU(0.052 + roll(seed, 4) * 0.014);
  const mx = X(uc), my = Y(FACE.vMouth);
  const lip = mix(skin, [131, 60, 56], 0.47);
  blob(mx, my - HV(0.007), mw, HV(0.021), lip, 0.65);
  blob(mx, my + HV(0.018), mw * 0.90, HV(0.020), mix(lip, lite, 0.25), 0.70);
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
  for (const u of [0.25, 0.75]) {
    blob(X(u), Y(vEar), WU(0.030), HV(0.115), deep, 0.34);
    blob(X(u), Y(vEar), WU(0.016), HV(0.060), deep, 0.42);
    blob(X(u), Y(vEar + 0.055), WU(0.026), HV(0.030), lite, 0.30);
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
    blob(X(uc+side*.105), Y(.365), WU(.050), HV(.055), [180,68,45], .055);
    blob(X(uc+side*.094), Y(.384), WU(.028), HV(.023), glow, .095);
    blob(X(uc+side*.036), Y(.477), WU(.008), HV(.044), deep, .18);
    blob(X(uc+side*.046), Y(.231), WU(.013), HV(.067), deep, .12, -side*.50);
  }
  const tex = new THREE.CanvasTexture(c);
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
