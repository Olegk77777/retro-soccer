import { yieldUI } from './warmup.js';
// Сцена стадиона: газон с разметкой, ворота, трибуны, прожекторы.
// Геометрия — из примитивов, а крупные цветовые карты дают фактуру 1998-го.
// Если PNG не загрузился, canvas-заглушка остаётся: белого/чёрного экрана нет.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { PACK } from './pack.js';
import { GoalSystem } from './goal.js';
import {
  mastPositions,
  CameraFlashes, GroundShadows, Midges, CrowdWave,
} from './atmosphere.js';
import { Flares } from './flares.js';
import { Scoreboard } from './scoreboard.js';
import { Confetti } from './confetti.js';
import { CornerFlags } from './corners.js';
import { NearGrass } from './turf-blades.js';
import { gradeTurf, mow } from './turf.js';
import { terraceArtwork, buildTouchline } from './terraces.js';
import { Supporters } from './supporters.js';
import { wetView } from './reflections.js';
import { skyDome } from './stadium-air.js';
import { buildCanopy } from './canopy.js';
import { StadiumLight, pitchLight, apronLight, paintLight } from './stadium-light.js';
import { initRim, addRim, rimRig } from './rimlight.js';

const STADIUM_TEXTURES = Object.freeze({
  pitchBalanced: './textures/stadium/pitch-balanced-98.webp',
  traffic: './textures/stadium/pitch-traffic.png',
  pitchWorn: './textures/stadium/pitch-worn-98.webp',
  grass: './textures/stadium/grass-98.webp',
  // Щиты — часть атрибутики: их назначает пак (src/pack.js). null = остаются
  // процедурные щиты с выдуманными марками эпохи, нарисованные ниже на canvas.
  boards: PACK.textures.boards,
});

// Один Image на файл: текстуры грузятся и для поля, и для окружения асинхронно,
// но один и тот же PNG дважды качать незачем.
const imageCache = new Map();
const textureClones = new WeakMap();
function loadTextureImage(path) {
  if (!imageCache.has(path)) {
    imageCache.set(path, new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Не загрузилась текстура: ${path}`));
      img.src = path;
    }));
  }
  return imageCache.get(path);
}

function configureColorTexture(tex, { wrap = false, anisotropy = 4 } = {}) {
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  if (wrap) {
    tex.wrapS = THREE.MirroredRepeatWrapping;
    tex.wrapT = THREE.MirroredRepeatWrapping;
  }
  return tex;
}

function markTextureDirty(tex) {
  tex.needsUpdate = true;
  for (const clone of textureClones.get(tex) || []) clone.needsUpdate = true;
}

// Чередуем обычную и зеркальную плитку: даже если края AI-текстуры не идеальны,
// стыки совпадают пиксель-в-пиксель и не рисуют клетку на поле.
function drawMirroredTiles(ctx, img, width, height, tileSize) {
  for (let y = 0, iy = 0; y < height; y += tileSize, iy++) {
    for (let x = 0, ix = 0; x < width; x += tileSize, ix++) {
      const flipX = ix % 2 === 1;
      const flipY = iy % 2 === 1;
      ctx.save();
      ctx.translate(x + (flipX ? tileSize : 0), y + (flipY ? tileSize : 0));
      ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
      ctx.drawImage(img, 0, 0, tileSize, tileSize);
      ctx.restore();
    }
  }
}

// Текстура газона: три степени износа плавно смешиваются на canvas.
// 0% — прежняя ухоженная плитка; 50% — умеренная карта всего поля;
// 100% — сильно вытоптанная. Разметка остаётся кодом: так её размеры всегда
// точны, а на дальней камере линии не мигают.
function createPitchTexture() {
  const F = CONFIG.field;
  const scale = 16; // пикселей на метр
  const w = F.length * scale;
  const h = F.width * scale;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d',{willReadFrequently:true});
  const layers = { clean: null, balanced: null, worn: null };
  let wear = Math.max(0, Math.min(1, CONFIG.atmosphere.pitchWear.default));
  const patternConfig = CONFIG.atmosphere.pitchTexture;
  const findPattern = (id) => patternConfig.patterns.find((item) => item.id === id);
  let pattern = (findPattern(patternConfig.defaultPattern) || patternConfig.patterns[0]).id;

  // Каждую исходную карту заранее приводим к одной яркости. Старая плитка
  // темнее полноразмерных карт и требует той же подсветки, что была у неё
  // до появления ползунка; иначе ползунок менял бы не износ, а экспозицию.
  const buildLayer = async (img, kind) => {
    const layer = document.createElement('canvas');
    layer.width = w;
    layer.height = h;
    const lctx = layer.getContext('2d');
    lctx.imageSmoothingEnabled = true;
    if (kind === 'clean') drawMirroredTiles(lctx, img, w, h, 18*scale);
    else lctx.drawImage(img, 0, 0, w, h);

    await gradeTurf(lctx,kind,scale);
    return layer;
  };

  const drawWearBase = () => {
    const clean = layers.clean || layers.balanced || layers.worn;
    const balanced = layers.balanced || clean || layers.worn;
    const worn = layers.worn || balanced || clean;
    if (!clean && !balanced && !worn) return false;

    let from;
    let to;
    let mix;
    if (wear <= 0.5) {
      from = clean;
      to = balanced;
      mix = wear * 2;
    } else {
      from = balanced;
      to = worn;
      mix = (wear - 0.5) * 2;
    }

    const first = from || to;
    const second = to || from;
    ctx.globalAlpha = 1;
    ctx.drawImage(first, 0, 0);
    if (second && second !== first && mix > 0) {
      ctx.globalAlpha = mix;
      ctx.drawImage(second, 0, 0);
      ctx.globalAlpha = 1;
    }
    return true;
  };

  const paint = () => {
    ctx.clearRect(0, 0, w, h);

    if(!drawWearBase()) {
      ctx.fillStyle='rgb('+patternConfig.green.join(',')+')';
      ctx.fillRect(0,0,w,h);
    }
    mow(ctx,findPattern(pattern),scale);
    // Известь рисует шейдер в метрах поверх всех карт.
  };

  paint();
  const tex = configureColorTexture(new THREE.CanvasTexture(c));
  tex.magFilter=THREE.LinearFilter;
  // Кольца задают отрицательный шаг. При нуле ширина прохода
  // меняется по разметке. Общий ключ у покрытия и объёмных стеблей.
  function width() {
    const p=findPattern(pattern);
    if(p.kind==='stadium')return 0;
    return p.kind==='rings' ? -p.bandMeters : F.length/p.tones.length;
  }
  // Контакты прошлого матча хранятся в метрах от левой дальней
  // угловой отметки. RGB описывает нагрузку, срез и наклон, без гаммы.
  const traffic={value:null};
  loadTextureImage(STADIUM_TEXTURES.traffic).then(img=>{
    const map=new THREE.Texture(img);
    map.flipY=false;
    map.anisotropy=4;
    map.needsUpdate=true;
    traffic.value=map;
  }).catch(e=>console.warn(e.message));

  const last=new THREE.Matrix4(),view=new THREE.Matrix4(),shutter=new THREE.Vector3();
  tex.userData.optics={uOldView:{value:last},uShutter:{value:shutter},uTraffic:traffic};
  tex.userData.pan=(camera,size,dt)=>{
    last.copy(view);
    view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    // После склейки первый кадр не наследует скорость предыдущей камеры.
    // На неподвижном кадре и у земли пропускаем расчёт в каждом пикселе.
    const moving=dt>.0001 && dt<.08 && tex.userData.mowing.value===0 &&
      camera.position.y>6 && !last.equals(view);
    shutter.set(size.x*.5,size.y*.5,moving ? Math.min(.85,CONFIG.render.iris.shutter/dt) : 0);
  };
  tex.userData.mowing={value:width()};
  tex.userData.wear={value:wear};
  tex.userData.setWear = (value) => {
    wear = Math.max(0, Math.min(1, Number(value) || 0));
    tex.userData.wear.value=wear;
    paint();
    markTextureDirty(tex);
    // Обещание нужно проверкам: карта сильного износа приходит не сразу.
    return wear>.5 ? need('worn') : Promise.resolve();
  };
  tex.userData.getWear = () => wear;
  tex.userData.setPattern = (value) => {
    const next = findPattern(String(value));
    if (!next || next.id === pattern) return;
    pattern = next.id;
    tex.userData.mowing.value=width();
    paint();
    markTextureDirty(tex);
  };
  tex.userData.getPattern = () => pattern;

  // Вытоптанную карту просим, только когда ползунок износа ушёл за середину.
  const sources = {
    clean: STADIUM_TEXTURES.grass,
    balanced: STADIUM_TEXTURES.pitchBalanced,
    worn: STADIUM_TEXTURES.pitchWorn,
  };
  const asked = {};
  function need(kind) {
    return asked[kind] ??= loadTextureImage(sources[kind])
      .then(async (img) => {
        layers[kind] = await buildLayer(img, kind);
        paint();
        markTextureDirty(tex);
      })
      .catch((e) => console.warn(e.message));
  }
  need('clean');
  need('balanced');
  if(wear>.5) need('worn');
  return tex;
}

// Общая карта пола за бровкой: тёмная трава + олимпийская дорожка в одном
// непрозрачном canvas. Так нет второго draw call, прозрачной сортировки и
// z-fighting; асинхронная загрузка травы каждый раз перерисовывает весь слой.
function createApronTexture() {
  const F = CONFIG.field;
  const T = CONFIG.track;
  const apronW = F.length + 150;
  const apronD = F.width + 130;
  const pxPerM = 4;
  const c = document.createElement('canvas');
  c.width = apronW * pxPerM;
  c.height = apronD * pxPerM;
  const ctx = c.getContext('2d');
  const m = (v) => v * pxPerM;
  const cx = c.width / 2;
  const cz = c.height / 2;
  const laneOuter = T.innerRadius + T.lanes * T.laneWidth;
  const fullOuter = laneOuter + T.shoulder;

  // Замкнутый «стадион»: две прямые и две полуокружности.
  const ovalSubpath = (radius) => {
    const h = m(T.straightHalf);
    const r = m(radius);
    ctx.moveTo(cx - h, cz - r);
    ctx.lineTo(cx + h, cz - r);
    ctx.arc(cx + h, cz, r, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(cx - h, cz + r);
    ctx.arc(cx - h, cz, r, Math.PI / 2, Math.PI * 1.5);
    ctx.closePath();
  };

  const fillBand = (outer, inner, color) => {
    ctx.beginPath();
    ovalSubpath(outer);
    ovalSubpath(inner);
    ctx.fillStyle = color;
    ctx.fill('evenodd');
  };

  const paint = async (grass = null) => {
    ctx.clearRect(0, 0, c.width, c.height);
    if (grass) {
      drawMirroredTiles(ctx, grass, c.width, c.height, m(18));
      await gradeTurf(ctx,'clean',pxPerM);
    } else {
      ctx.fillStyle = 'rgb('+CONFIG.atmosphere.pitchTexture.green.join(',')+')';
      ctx.fillRect(0, 0, c.width, c.height);
      // Детерминированные тёмные/светлые точки — фолбэк тоже не однотонный.
      for (let i = 0; i < 4200; i++) {
        const x = (i * 73) % c.width;
        const y = (i * 151 + (i >> 4) * 19) % c.height;
        ctx.fillStyle = i % 2 ? 'rgba(180,190,145,0.035)' : 'rgba(0,0,0,0.045)';
        ctx.fillRect(x, y, 2, 2);
      }
    }

    // Сначала тёмный внешний ран-аут до основания трибун, затем восемь полос.
    fillBand(fullOuter, laneOuter, T.shoulderColor);
    fillBand(laneOuter, T.innerRadius, T.color);

    // Широкие слабые пятна износа: резина матовая, но не шумит в 480p.
    ctx.save();
    ctx.beginPath();
    ovalSubpath(laneOuter);
    ovalSubpath(T.innerRadius);
    ctx.clip('evenodd');
    for (let i = 0; i < 90; i++) {
      const x = (i * 113 + 47) % c.width;
      const y = (i * 197 + 83) % c.height;
      ctx.fillStyle = i % 3 ? 'rgba(255,210,205,0.025)' : 'rgba(40,0,10,0.035)';
      ctx.beginPath();
      ctx.ellipse(x, y, 5 + (i % 11), 2 + (i % 4), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Кремовые разделители: выцветшая краска конца 90-х, не ярче поля/рекламы.
    ctx.strokeStyle = T.lineColor;
    ctx.globalAlpha = 0.88;
    ctx.lineWidth = Math.max(1, m(T.lineWidth));
    for (let lane = 0; lane <= T.lanes; lane++) {
      ctx.beginPath();
      ovalSubpath(T.innerRadius + lane * T.laneWidth);
      ctx.stroke();
    }

    // Финишная черта на дальней прямой делает покрытие именно дорожкой.
    const finishX = cx + m(10);
    ctx.globalAlpha = 0.82;
    ctx.lineWidth = Math.max(1.2, m(T.lineWidth) * 1.35);
    ctx.beginPath();
    ctx.moveTo(finishX, cz - m(T.innerRadius));
    ctx.lineTo(finishX, cz - m(laneOuter));
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  paint();

  const tex = configureColorTexture(new THREE.CanvasTexture(c), { anisotropy: 4 });
  tex.magFilter = THREE.LinearFilter; // дуги гладкие, а не ступенчатые
  loadTextureImage(STADIUM_TEXTURES.grass)
    .then(async (img) => { await paint(img); markTextureDirty(tex); })
    .catch((e) => console.warn(e.message));
  return tex;
}

// Текстура толпы: тысячи МЕЛКИХ фигур. Крупные лица превращали дальнюю трибуну
// в стену великанов — в кадре зритель был почти одного роста с футболистом.
function createCrowdTexture() {
  const tex = configureColorTexture(new THREE.CanvasTexture(terraceArtwork(PACK.teams)), { anisotropy: 4 });
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function buildStands(scene) {
  const T = CONFIG.track;
  const S = CONFIG.atmosphere.stands;
  const crowd = createCrowdTexture();

  const standH = S.height;
  const tilt = S.tilt;
  const a = Math.abs(tilt);
  // Трибуна — видимое наклонное полотно, а не закрытый бокс. Невидимые торцы,
  // задник и низ прежнего бокса давали по шесть draw call на сектор и сами же
  // выглядывали в стыках чёрными полосами. Плоскость рисуется одним вызовом.
  const standY = -0.02 + (standH / 2) * Math.cos(a);
  const faceInset = (standH / 2) * Math.sin(a);
  const trackOuter = T.innerRadius + T.lanes * T.laneWidth + T.shoulder;
  const bowlRadius = trackOuter - S.trackInset;
  const stands = [];
  let texturePhase = 0;

  // boundary — точка НИЖНЕГО ряда; inward — единичный вектор к полю.
  // Центр полотна уходит наружу на faceInset, поэтому геометрия не залезает
  // на дорожку. Соседние хорды слегка перекрываются и закрывают тёмные торцы.
  const addSection = (boundaryX, boundaryZ, inwardX, inwardZ, rawLen) => {
    const len = rawLen + S.seamOverlap;
    const phase = texturePhase;
    const tex = crowd.clone();
    tex.needsUpdate = true;
    tex.repeat.set(len / S.textureWorldWidth, 1);
    tex.offset.set(phase / S.textureWorldWidth, 0);
    texturePhase += rawLen;

    // Свет уже «запечён» в изображении; Basic не гасит наклонный сектор.
    // Экспозиция трибуны: камера выставлена ПО ПОЛЮ, а зрительские секторы
    // светят в 5–10 раз слабее газона — значит в эфире они обязаны уходить
    // в нижнюю треть яркости. Базовый уровень запоминаем в userData: вспышки
    // фотокамер после гола пишут color АБСОЛЮТНО и иначе сотрут затемнение.
    const standMat = new THREE.MeshBasicMaterial({
      map: tex,
      side: THREE.DoubleSide,
    });
    standMat.color.setScalar(S.exposure);
    standMat.userData.baseDim = S.exposure;
    const stand = new THREE.Mesh(new THREE.PlaneGeometry(len, standH), standMat);
    stand.rotation.order = 'YXZ';
    stand.rotation.y = Math.atan2(inwardX, inwardZ);
    stand.rotation.x = tilt;
    stand.position.set(
      boundaryX - inwardX * faceInset,
      standY,
      boundaryZ - inwardZ * faceInset,
    );
    scene.add(stand);
    stands.push(stand);
  };

  // Две прямые и две многогранные полуокружности повторяют олимпийский овал.
  // Прежние четыре прямоугольника сходились торцами и раскрывали в углах
  // чёрные щели. Теперь у чаши нет открытых углов.
  const straightLen = T.straightHalf * 2;
  addSection(0, -bowlRadius, 0, 1, straightLen);

  const step = Math.PI / S.curveSegments;
  const chord = 2 * bowlRadius * Math.sin(step / 2);
  const addCap = (centerX, fromAngle) => {
    for (let i = 0; i < S.curveSegments; i++) {
      const angle = fromAngle + (i + 0.5) * step;
      const outwardX = Math.cos(angle);
      const outwardZ = Math.sin(angle);
      addSection(
        centerX + bowlRadius * outwardX,
        bowlRadius * outwardZ,
        -outwardX,
        -outwardZ,
        chord,
      );
    }
  };

  addCap(T.straightHalf, -Math.PI / 2);
  addSection(0, bowlRadius, 0, -1, straightLen);
  addCap(-T.straightHalf, Math.PI / 2);

  return stands;
}

// У каждой лампы есть рефлектор и тёмная рама. Все четыре мачты
// используют одну карту, яркость по-прежнему задаёт StadiumLight.
function reflectorPanel() {
  const c=document.createElement('canvas');
  c.width=384;
  c.height=256;
  const g=c.getContext('2d');
  g.fillStyle='#18202c';
  g.fillRect(0,0,c.width,c.height);
  for(let j=0;j<4;j++) for(let i=0;i<6;i++) {
    const x=32+i*64, y=32+j*64;
    g.strokeStyle='#6d7276';
    g.lineWidth=2.5;
    g.strokeRect(x-30,y-30,60,60);
    const lamp=g.createRadialGradient(x-3,y-3,5,x,y,28);
    lamp.addColorStop(0,'#ffffff');
    lamp.addColorStop(.54,'#f9f8f4');
    lamp.addColorStop(.77,'#cecfce');
    lamp.addColorStop(.94,'#697480');
    lamp.addColorStop(1,'#acb8ba');
    g.fillStyle=lamp;
    g.beginPath();
    g.arc(x,y,28,0,2*Math.PI);
    g.fill();
  }
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  return map;
}

function buildFloodlights(scene) {
  // Столбам мачт кайма нужна не меньше, чем фигурам: серая труба на фоне
  // чёрного неба без неё вообще не читается как объём.
  const poleMat = addRim(
    new THREE.MeshLambertMaterial({ color: 0x555c66 }),
    CONFIG.atmosphere.rim.gearScale,
  );
  scene.userData.glass=[];
  const panel=reflectorPanel();
  const lampGeo = new THREE.PlaneGeometry(4.5, 3);
  const unit=new THREE.BoxGeometry(4.67,3.17,.65);

  // Мачты стоят там, где их видят карта света и тени игроков —
  // координаты приходят из одного места (CONFIG.atmosphere.masts).
  for (const m of mastPositions()) {
    const poleGeo = new THREE.CylinderGeometry(0.35, 0.5, m.y - 0.5, 6);
    const pole = new THREE.Mesh(poleGeo, poleMat);
    // Опора упирается в тыльную часть наклонного кожуха. Центр оптики
    // остаётся на общей координате для лампы, света на поле и теней.
    const rear = 1 + .94 / Math.hypot(m.x, m.z);
    pole.position.set(m.x * rear, (m.y - .5) / 2, m.z * rear);
    scene.add(pole);
    const lampMat = new THREE.MeshBasicMaterial({map:panel,fog:false});
    scene.userData.glass.push(lampMat);
    const lamp = new THREE.Mesh(lampGeo, lampMat);
    lamp.position.set(m.x, m.y, m.z);
    lamp.lookAt(0, 0, 0);
    const housing=new THREE.Mesh(unit,poleMat);
    housing.position.z=-.337;
    lamp.add(housing);
    scene.add(lamp);
    scene.userData.bowl.add(pole);
    scene.userData.bowl.add(housing);
  }
}

// Надписи и графика щитов принадлежат активному паку.
function createBoardTexture() {
  const c = document.createElement('canvas');
  const ads = PACK.textures.panels || [];
  c.width = ads.length > 6 ? 4096 : 3072;
  c.height = 88;
  const ctx = c.getContext('2d');
  const secW = c.width / (ads.length || 1);
  ctx.fillStyle = '#747570';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // До загрузки печатной ленты (или при ошибке картинки) на каждом
  // месте остаётся надпись того же цвета, размера и из того же пака.
  ads.forEach(([bg, fg, text], i) => {
    ctx.save();
    ctx.translate(secW*(i+.5), c.height*.5);
    ctx.fillStyle = bg;
    ctx.fillRect(-secW/2-1, -44, secW+2, 88);
    ctx.fillStyle = fg;
    ctx.font = 'bold 73px Arial';
    ctx.scale(secW*.86/Math.max(1,ctx.measureText(text).width),1);
    ctx.fillText(text, 0, 4);
    ctx.restore();
  });
  function finishPrint() {
    // Стык листов, узкий блик на верхней кромке и тень у газона.
    for (let i=0; i<ads.length; i++) {
      ctx.fillStyle='rgba(11,14,17,.52)';
      ctx.fillRect(i*secW,0,2,c.height);
      ctx.fillStyle='rgba(255,249,226,.35)';
      ctx.fillRect(i*secW+2,0,1,c.height);
    }
    const ink=ctx.createLinearGradient(0,0,0,c.height);
    ink.addColorStop(0,'rgba(235,236,236,.44)');
    ink.addColorStop(.055,'rgba(0,0,0,.0)');
    ink.addColorStop(.85,'rgba(0,0,0,.025)');
    ink.addColorStop(1,'rgba(0,0,0,.32)');
    ctx.fillStyle=ink;
    ctx.fillRect(0,0,c.width,c.height);
  }
  finishPrint();
  const tex = configureColorTexture(new THREE.CanvasTexture(c), { anisotropy: 8 });
  // Для тонкой полосы щитов trilinear смешивал два mip-уровня и снова мыл
  // буквы. Берём один ближайший mip, но внутри него оставляем linear — резче,
  // без пиксельного мерцания при движении ТВ-камеры.
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  textureClones.set(tex, []);
  if (STADIUM_TEXTURES.boards) {
    loadTextureImage(STADIUM_TEXTURES.boards)
      .then((img) => {
        ctx.drawImage(img, 0, 0, c.width, c.height);
        if (ads.length) finishPrint();
        markTextureDirty(tex);
      })
      .catch((e) => console.warn(e.message));
  }
  return tex;
}

function buildBoards(scene) {
  const F = CONFIG.field;
  const BD = CONFIG.boards;
  const base = createBoardTexture();
  const bx = F.length / 2 + BD.marginX; // позиция торцевых щитов по X
  const bz = F.width / 2 + BD.marginZ;  // боковых по Z
  const visualH = BD.visualHeight || BD.height;
  const count = PACK.textures.panels?.length;

  // Один щит: физическая высота остаётся в BD.height, визуальная слегка
  // преувеличена для читаемости с ТВ-камеры (тот же принцип, что у мяча/сетки).
  const board = (len, horizontal) => {
    const tex = base.clone();
    tex.needsUpdate = true;
    // На каждой стороне целое число щитов, чтобы угол не резал слова.
    // За воротами начинаем с другого места ленты.
    tex.repeat.set(count ? Math.round(len / 8) / count : len / 48, 1);
    if (count && !horizontal) tex.offset.x = Math.floor(count/2)/count;
    textureClones.get(base).push(tex);
    // Печатные щиты стоят прямо под прожекторами; Basic сохраняет их крупные цвета
    // после CRT и стоит дешевле освещаемого материала.
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    mat.onBeforeCompile=paintLight;
    const dark = new THREE.MeshLambertMaterial({ color: 0x1a1a1a });
    const geo = new THREE.BoxGeometry(len, visualH, 0.25);
    // текстура — на широкие грани (±Z бокса), торцы тёмные
    const m = new THREE.Mesh(geo, [dark, dark, dark, dark, mat, mat]);
    m.name = 'pitch-boards';
    if (!horizontal) m.rotation.y = Math.PI / 2;
    return m;
  };

  // Северный и южный (вдоль длины поля)
  for (const z of [-bz, bz]) {
    const b = board(F.length + BD.marginX * 2, true);
    b.position.set(0, visualH / 2, z);
    scene.add(b);
  }
  // Западный и восточный (за воротами)
  for (const x of [-bx, bx]) {
    const b = board(F.width + BD.marginZ * 2, false);
    b.position.set(x, visualH / 2, 0);
    scene.add(b);
  }
}

export async function buildStadium(mode=CONFIG.atmosphere.lighting.default,roof=CONFIG.atmosphere.roof) {
  const F = CONFIG.field;
  const scene = new THREE.Scene();
  skyDome(scene);
  scene.userData.canopy=buildCanopy(scene,roof);
  // Дальнюю трибуну видно и на общем плане. Ближние части, которые
  // закрыли бы игру, отсекает материал крыши, их тень остаётся на поле.
  scene.onBeforeRender=(renderer,_scene,camera)=>{
    const {bowl,light,shadows}=scene.userData;
    bowl.update(renderer,light.sun);
    shadows.night.render(renderer);
    wetView(renderer,camera,scene);
  };
  // Дымка. Прежние 130 м начинались ДАЛЬШЕ всего, что видно с ТВ-камеры
  // (дальняя трибуна — метров 120), поэтому воздушной перспективы не было
  // вовсе: дальняя половина поля читалась так же контрастно, как ближняя,
  // и кадр выглядел макетом. Теперь дымка стартует сразу за дальней бровкой.
  const HZ = CONFIG.atmosphere.haze;
  scene.fog = new THREE.Fog(HZ.color, HZ.near, HZ.far);

  // Свет на дёрне и разметке вычисляет один шейдер, включая сумерки.
  await yieldUI();
  const pitchTexture = createPitchTexture();
  scene.userData.pitchTexture=pitchTexture;
  await yieldUI();
  scene.userData.grass=new NearGrass(scene,pitchTexture);
  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(F.length, F.width),
    new THREE.MeshBasicMaterial({ map: pitchTexture }),
  );
  pitch.rotation.x = -Math.PI / 2;
  scene.add(pitch);
  scene.userData.setPitchWear = (value) => pitchTexture.userData.setWear(value);
  scene.userData.getPitchWear = () => pitchTexture.userData.getWear();
  scene.userData.setPitchPattern = (value) => pitchTexture.userData.setPattern(value);
  scene.userData.getPitchPattern = () => pitchTexture.userData.getPattern();

  // Газон-отбивка вокруг разметки: большой, чтобы низ кадра при наклоне камеры
  // к ближней бровке всегда был травой, а не чёрной пустотой. Дальний край
  // растворяется в тумане (fog) — жёсткой границы не видно.
  await yieldUI();
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(F.length + 150, F.width + 130),
    new THREE.MeshBasicMaterial({ map: createApronTexture() }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.02;
  scene.add(apron);
  pitch.material.onBeforeCompile=pitchLight;
  apron.material.onBeforeCompile=apronLight;

  await yieldUI();
  scene.userData.goals = new GoalSystem(scene);
  // Угловые флажки: четыре в углах поля, живут на ветру и гнутся от игроков
  scene.userData.corners = new CornerFlags(scene);
  buildBoards(scene);
  await yieldUI();
  const stands = buildStands(scene);
  for(const stand of stands) scene.userData.bowl.add(stand);
  buildTouchline(scene, stands, PACK.teams);
  buildFloodlights(scene);
  scene.userData.scoreboard=new Scoreboard(scene,PACK.teams);
  // В отражение не попадают сам газон, экранные метки, дождь и тени на земле.
  const reflectionParts=scene.children.filter(o=>o!==pitch && o!==apron && o!==scene.userData.grass.mesh);

  // Живой стадион: щелчки фотоаппаратов на трибунах, тени под
  // игроками и пиротехника фанатских секторов. Обновляются раз в кадр
  // из main.js, зажигаются событиями матча.
  scene.userData.flashes = new CameraFlashes(scene, stands);
  scene.userData.shadows = new GroundShadows(scene);
  scene.userData.flares = new Flares(scene, stands);
  scene.userData.midges = new Midges(scene);
  scene.userData.wave = new CrowdWave(stands);
  await yieldUI();
  scene.userData.supporters=new Supporters(scene,stands,PACK.teams);
  // Бумага берёт фанатские секторы у пиротехники — сектор у них общий
  scene.userData.confetti = new Confetti(scene, scene.userData.flares);

  // Свет. Раньше тут стояли два выдуманных источника из (-40,60,30) и
  // (40,40,-30), не связанных с мачтами ничем. Теперь лампы стоят В МАЧТАХ:
  // от одних и тех же координат считаются столбы, лучи, пятна на газоне,
  // тени и контровая кайма — расходиться им нельзя.
  await yieldUI();
  const LT = CONFIG.atmosphere.light;
  const lamps=[], masts=mastPositions();
  masts.forEach((m, i) => {
    // distance = 0, decay = 0: затухание ровно 1.0, то есть яркость постоянная,
    // а личным у каждой лампы остаётся НАПРАВЛЕНИЕ — ради него всё и делается.
    // Распределение по полю задаёт карта мачт, общая для ткани и травы.
    const lamp = new THREE.PointLight(
      LT.mastColor, LT.mastIntensity * (LT.weights[i] ?? 1), 0, 0,
    );
    lamp.position.set(m.x, m.y, m.z);
    lamps.push(lamp);
    scene.add(lamp);
  });

  // Небо и отражение от газона. Верх берём из ДЫМКИ, низ — пипеткой из готовой
  // текстуры газона: если задать их независимыми числами, фигура и воздух
  // вокруг неё окажутся разного цвета, и игрок прочитается наклейкой.
  const hemiSky = new THREE.Color(LT.hemiSky ?? HZ.color);
  const hemiGround = LT.hemiGround !== null && LT.hemiGround !== undefined
    ? new THREE.Color(LT.hemiGround)
    : samplePitchColor(pitchTexture).multiplyScalar(LT.hemiGroundMul);
  const sky=new THREE.HemisphereLight(hemiSky,hemiGround,LT.hemiIntensity);
  scene.add(sky);

  initRim();
  const live=new StadiumLight(scene,masts,lamps,sky,rimRig,mode);
  scene.userData.light=live;
  scene.userData.reflectionParts=[...reflectionParts,...lamps,sky,live.daylight];
  live.update(0,null);

  return scene;
}

/**
 * Пипетка по текстуре газона: средний цвет травы для нижней полусферы ambient.
 * Читаем из САМОЙ текстуры, а не пересчитываем формулу пятен второй раз —
 * иначе при правке рисунка газона цвет отражённого света молча разъедется
 * (та же грабля, что с профилем черепа, продублированным в hair.js).
 */
function samplePitchColor(tex) {
  const fallback = new THREE.Color(0x2f4a24);
  const canvas = tex && tex.image;
  if (!canvas || !canvas.getContext) return fallback;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    // Четыре точки в стороне от разметки и от центрального круга
    const pts = [[0.22, 0.28], [0.22, 0.72], [0.78, 0.28], [0.78, 0.72]];
    let r = 0; let g = 0; let b = 0;
    for (const [u, v] of pts) {
      const d = ctx.getImageData((canvas.width * u) | 0, (canvas.height * v) | 0, 1, 1).data;
      r += d[0]; g += d[1]; b += d[2];
    }
    const n = pts.length * 255;
    // Текстура нарисована в sRGB, а свет считается в линейном
    return new THREE.Color().setRGB(r / n, g / n, b / n, THREE.SRGBColorSpace);
  } catch (e) {
    console.warn('Пипетка по газону не сработала, ambient снизу по умолчанию:', e);
    return fallback;
  }
}
