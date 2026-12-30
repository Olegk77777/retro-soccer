import { prepare } from './warmup.js';
// Номера на груди, спине и шортах плюс фамилия поверх атласа формы.
//
// Зачем. На трансляции 98-го номер на спине виден почти в каждом крупном плане
// и в каждом повторе. Без него фигура читается манекеном в цветной майке.
// Это дешевле любой другой детали: ноль треугольников, одна текстура.
//
// КАК ЭТО РАБОТАЕТ. Атлас формы (textures/kits/*.png) рисуется скриптом
// tools/paint-kit-textures.py в 512×512, а его координаты по-прежнему заданы
// в исторической сетке 64 (README там же): один пиксель сетки = 8 текселей.
// Базовый холст совпадает с атласом. Для крупного плана есть один общий
// холст 1024×1024, где номер и фамилия заново печатаются шрифтом эфира.
//
// История: до 24.08.2026 атлас был 64×64 и увеличивался тут вчетверо без
// сглаживания («плоская майка и резко отпечатанный номер»), потом 256×256.
// 512 понадобились ПАРАДНОМУ плану (заставка, камера в 2.94 м): бутса там
// занимает 146–217 пикселей, а её зона атласа на 256 — всего 64 текселя.
//
// Лицензионный слой не трогаем: и номер, и фамилия берутся из squad, значит
// пак retro-legends подменит надписи сам, без единой правки кода.
import * as THREE from 'three';

export const KITNUM = {
  scale: 8,            // текселей на пиксель сетки 64 (атлас 512×512)
  // Границы в координатах АТЛАСА (0,0 — низ слева, как в textures/kits/README.md).
  // Зона спины — (32,32)-(64,64).
  // Номер занимает середину спины: верх — под лопатками, низ — выше пояса.
  // Пересчёт в метры: y атласа 41…55 это высота 1.12…1.36 на фигуре ростом 1.8.
  numTop: 51.8,          // верх номера
  numBottom: 36.2,       // низ номера
  // Фамилия идёт НАД номером, но ниже линии плеч: выше её закрывают рукав и
  // воротник, и на модели остаётся только номер.
  nameTop: 56.9,
  nameBottom: 53.5,
  centerX: 48,         // середина зоны спины
};

// Базовые картинки формы грузятся один раз на путь, а не на игрока.
const imgCache = new Map();
function loadImage(path) {
  if (imgCache.has(path)) return imgCache.get(path);
  const p = new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error(`Форма не загрузилась: ${path}`));
    // Та же версия атласа, что у обработчика ткани. Старая выкройка
    // в кэше показывала на новом рукаве прямоугольную тень.
    const version=new URL(import.meta.url).search;
    im.src = version && path.startsWith('./textures/') && !path.includes('?') ? path+version : path;
  });
  imgCache.set(path, p);
  return p;
}

// Узкий Oswald остался на ткани. После смены шрифта эфира он больше
// не встречается в разметке. fonts.ready сам не начнёт его загрузку.
// До измерения номера и фамилии явно запрашиваем цифры и кириллицу.
let fontsReady = null;
function whenFonts() {
  if (!fontsReady) {
    fontsReady = document.fonts?.load
      ? Promise.all([
          document.fonts.load('700 64px Oswald', '10'),
          document.fonts.load('500 32px Oswald', 'АБВ'),
        ]).catch(() => null)
      : Promise.resolve();
  }
  return fontsReady;
}

const texCache = new Map();
const prints = new WeakMap();

/** Цвет номера: белый на тёмной форме, тёмный на светлой. Берём пробу с самой
 *  зоны спины, а не с «основного цвета команды» — у вратаря он другой. */
function pickInkColor(ctx, x, y, size) {
  const s = ctx.canvas.width / 64;
  const d = ctx.getImageData(x*s, (64-y)*s, size*s, size*s).data;
  let lum = 0;
  for (let i = 0; i < d.length; i += 4) {
    lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  }
  lum /= d.length / 4;
  return lum > 128
    ? { ink: '#1b1d22', edge: 'rgba(255,255,255,0.55)' }
    : { ink: '#f2efe6', edge: 'rgba(0,0,0,0.45)' };
}

// На обеих сторонах бутсы одна развёртка в профиль. Зона над носком
// свободна и задаёт цвет отдельных объёмных шнурков.
export function paintBoot(g, number) {
  const s=g.canvas.width/64;
  const wine=number === 9 || number === 17;
  g.save();
  g.translate(16*s, 64*s);
  g.scale(16*s, -16*s);
  g.beginPath();
  g.rect(0,0,1,1);
  g.clip();
  const leather=g.createLinearGradient(0,0,.16,1);
  leather.addColorStop(0, wine?'#220f16':'#121119');
  leather.addColorStop(.46, wine?'#601b2d':'#2a2831');
  leather.addColorStop(.72, wine?'#491422':'#1c1a24');
  leather.addColorStop(1, wine?'#2c0d1a':'#10101a');
  g.fillStyle=leather;
  g.fillRect(0,0,1,1);
  g.fillStyle=wine?'#34131d':'#131116';
  g.fillRect(0,0,1,.135);
  g.fillStyle=wine?'#8e484c':'#a79886';
  g.fillRect(.01,.132,.98,.021);
  g.strokeStyle=wine?'#873947':'#524c4e';
  g.lineWidth=.0067;
  for(const x of [.02,.12,.22,.325,.35]) {
    g.beginPath();
    g.moveTo(x+.013,.165);
    g.bezierCurveTo(x+.048,.29,x-.02,.424,x+.06,.645);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(.33,.54);
  g.bezierCurveTo(.47,.35,.57,.24,.77,.40);
  g.quadraticCurveTo(.84,.48,1,.47);
  g.moveTo(.755,.16);
  g.lineTo(.822,.77);
  g.lineTo(1,.76);
  g.stroke();
  // В цвет кожи бутсы идут шнурки. Шов усиления и ряды проколов
  // остаются видны с близкой камеры без знака производителя.
  g.beginPath();
  g.moveTo(.42,.43);
  g.bezierCurveTo(.48,.345,.70,.59,.81,.495);
  g.bezierCurveTo(.68,.485,.57,.56,.42,.43);
  g.fillStyle=wine?'#903548':'#46414a';
  g.fill();
  g.strokeStyle=wine?'#a75355':'#8e8080';
  g.setLineDash([.010,.012]);
  g.lineWidth=.006;
  g.beginPath();
  g.moveTo(.34,.578);
  g.bezierCurveTo(.48,.383,.57,.28,.788,.443);
  g.stroke();
  g.fillStyle=wine?'#a54b57':'#a8a0a2';
  g.fillRect(.02,.77,.14,.16);
  g.restore();
}

function draw(canvas, img, look) {
  const S = canvas.width, s = S / 64;
  const u = img.width / 64;
  const g = canvas.getContext('2d',{willReadFrequently:true});
  // На общем плане ткань переносим 1:1. При увеличении сглаживаем
  // только основу. Цифры, имена и шнуровку рисуем в новом разрешении.
  g.imageSmoothingEnabled = S > img.width;
  g.clearRect(0, 0, S, S);
  g.drawImage(img, 0, 0, S, S);
  // На новой сетке у воротника своя полоса в атласе. Верхние 3,4%
  // старой окантовки растянулись бы по плечам пёстрыми клиньями.
  g.drawImage(img,0,1.25*u,img.width,.5*u,0,0,S,1.25*s);
  // Кант продолжается под рукой. Боковое полотнище занимает в атласе
  // половину высоты переднего. Цвет и строчка берутся с самой футболки.
  g.drawImage(img,8*u,30*u,16*u,2*u,16*s,46.875*s,16*s,1.125*s);

  paintBoot(g, look?.number);
  copyShortsPanel(g);
  const num = look && look.number;
  if (num === undefined || num === null) return;

  // Атласная координата → пиксель холста. Строка 0 холста — это ВЕРХ атласа
  // (y = 64): PNG хранится сверху вниз, а текстура читается с flipY = false.
  const cy = (atlasY) => (64 - atlasY) * s;
  const cx = (atlasX) => atlasX * s;

  const { ink, edge } = pickInkColor(g, 40, 50, 8);
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  const numH = (KITNUM.numTop - KITNUM.numBottom) * s;
  // Толщина должна соответствовать начертанию из whenFonts.
  g.font = `700 ${Math.round(numH)}px Oswald, "Arial Narrow", sans-serif`;
  const nx = cx(KITNUM.centerX);
  const ny = cy((KITNUM.numTop + KITNUM.numBottom) / 2);
  // Тонкая обводка: на пёстрой форме голая цифра теряется, а толстая читается
  // современной наклейкой. Полпикселя атласа — ровно как печатали в 90-х.
  g.lineWidth = Math.max(1, s * 0.5);
  g.strokeStyle = edge;
  // Участок спины наклонён и сужается к плечам. Компенсируем ширину
  // печати на изогнутом полотне, оставляя запас для двух цифр.
  g.save();
  g.translate(nx, ny);
  g.scale(Math.min(1.29, 23*s/g.measureText(String(num)).width), 1);
  g.strokeText(String(num), 0, 0);
  g.fillStyle = ink;
  g.fillText(String(num), 0, 0);
  g.restore();

  // На форме сборных эпохи маленькая цифра ещё и на животе. Только одна
  // штанина использует свободный прямоугольник снизу (см. Z_LEG_NUM).
  // Её UV смотрит в другую сторону. Компенсируем отражение при печати.
  for (const [x, y, h, aspect, color] of [
    [16, 45.7, 9.6, 1.18, pickInkColor(g, 13, 49, 6)],
    [46.1, 3.3, 5.1, -1.65, pickInkColor(g, 44, 21, 4)],
  ]) {
    g.save();
    g.translate(cx(x), cy(y));
    g.scale(aspect, 1);
    g.font = `700 ${Math.round(h*s)}px Oswald, "Arial Narrow", sans-serif`;
    g.lineWidth = Math.max(1, h*s*.037);
    g.strokeStyle = color.edge;
    g.fillStyle = color.ink;
    g.strokeText(String(num), 0, 0);
    g.fillText(String(num), 0, 0);
    g.restore();
  }

  const name = look.name;
  if (name) {
    const nameH = (KITNUM.nameTop - KITNUM.nameBottom) * s;
    g.font = `500 ${Math.round(nameH)}px Oswald, "Arial Narrow", sans-serif`;
    g.fillStyle = ink;
    // Фамилию сжимаем по ширине зоны: длинная («ДЖОРКАЕФФ») иначе вылезет
    // на бока футболки, где развёртка идёт уже другой зоной.
    const maxW = 26 * s;
    g.save();
    const w = g.measureText(name).width;
    if (w > maxW) {
      g.translate(nx, 0);
      g.scale(maxW / w, 1);
      g.translate(-nx, 0);
    }
    g.fillText(name, nx, cy((KITNUM.nameTop + KITNUM.nameBottom) / 2));
    g.restore();
  }
}

export function copyShortsPanel(ctx) {
  const s = ctx.canvas.width/64;
  ctx.drawImage(ctx.canvas, 32*s,40*s,32*s,8*s, 32*s,56*s,32*s,8*s);
}

function kitCanvas(S) {
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;                       // как у исходного атласа
  // УВЕЛИЧЕНИЕ — ЛИНЕЙНОЕ (03.09.2026). NearestFilter имел смысл, пока атлас
  // был пиксель-артом 64×64; нарисованный со сглаживанием атлас он только
  // рубит на квадраты — на плане заставки при 1.4 экранных пикселя на тексель
  // это читалось лесенкой по шнуровке и канту подошвы. Ретро даёт кинескоп.
  tex.magFilter = THREE.LinearFilter;
  // Минификация — с мипами. Причина в номере: он мелкий и контрастный, и без
  // мипов на общем плане начинает мерцать на каждом шаге игрока. Сама форма
  // от мипов не страдает: фактура ткани сама сходит в ровный тон на дистанции,
  // где её и не должно быть видно.
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  // Анизотропия: с ТВ-камеры газон и ноги видны под острым углом, и обычный
  // мип размывает гетры и шорты в кисель. three.js сам зажмёт число до
  // потолка драйвера.
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// На весь матч один увеличенный атлас. До повторной печати возвращаем
// прежнему владельцу его собственный номер. Смена комплекта в студии
// могла уже заменить обе текстуры, тогда оставляем новый выбор.
let closePrint, owner, original;
export function focusKit(mat) {
  if(owner && owner.map===closePrint) {
    if(owner===mat)return;
    owner.map=owner.emissiveMap=original;
  }
  owner=null;
  const source=prints.get(mat?.map);
  if(!source || mat.map!==mat.emissiveMap || !mat.map.generateMipmaps)return;
  closePrint??=kitCanvas(128*KITNUM.scale);
  if(original!==mat.map) {
    draw(closePrint.image,source.img,source.look);
    closePrint.needsUpdate=true;
    original=mat.map;
  }
  owner=mat;
  mat.map=mat.emissiveMap=closePrint;
}

// Обещание printed срабатывает после загрузки PNG и шрифтов.
export function kitTextureWithNumber(path, look) {
  const key = `${path}#${look?.number}#${look?.name || ''}`;
  if (texCache.has(key)) return texCache.get(key);
  const tex=kitCanvas(64*KITNUM.scale);
  texCache.set(key, tex);

  tex.userData.printed = Promise.all([loadImage(path), whenFonts()])
    .then(([img]) => prepare(()=>{
      draw(tex.image,img,look);
      prints.set(tex,{img,look});
      tex.needsUpdate = true;
    }))
    .catch((e) => console.error('Номер на форме не нарисовался:', e));

  return tex;
}
