import { surfaceLight, lightRig, windPattern } from './stadium-light.js';
// Ночная атмосфера трансляции: свет четырёх мачт и то, что он делает с кадром.
// Три вещи, которые продают «футбол по телевизору в 1998-м»:
//   1) газон освещён НЕРАВНОМЕРНО — под мачтами пятна, по краям темнее;
//   2) на трибунах постоянно щёлкают фотоаппараты;
//   3) под каждым игроком не одна тень, а веер из четырёх — по одной на мачту.
// Всё считается от ОДНИХ координат мачт (CONFIG.atmosphere.masts), поэтому
// свет, гало и тени всегда согласованы между собой.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { SunShadows } from './sun-shadows.js';
import { lightSources } from './daylight.js';

// Четыре мачты по углам стадиона. Единственный источник правды о том,
// откуда светит: столбы, гало, пятна на газоне и тени берут это.
export function mastPositions() {
  return lightSources('night');
}

// Мягкое круглое пятно с крестовым бликом — текстура гало ламп.
// Крест «звезды» — типичная засветка ТВ-оптики на ярком источнике.
function createHaloTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,250,225,1)');
  g.addColorStop(0.18, 'rgba(255,244,205,0.55)');
  g.addColorStop(0.5, 'rgba(210,225,255,0.14)');
  g.addColorStop(1, 'rgba(160,190,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);

  // Крест бликов: горизонталь заметнее вертикали, как на ТВ-оптике
  ctx.globalCompositeOperation = 'lighter';
  const beam = (w, hh) => {
    const bg = ctx.createLinearGradient(64 - w / 2, 0, 64 + w / 2, 0);
    bg.addColorStop(0, 'rgba(255,248,220,0)');
    bg.addColorStop(0.5, 'rgba(255,248,220,0.5)');
    bg.addColorStop(1, 'rgba(255,248,220,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(64 - w / 2, 64 - hh / 2, w, hh);
  };
  beam(112, 4);
  ctx.save();
  ctx.translate(64, 64);
  ctx.rotate(Math.PI / 2);
  ctx.translate(-64, -64);
  beam(46, 3);   // вертикаль заметно короче: иначе луч режет весь кадр
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Гало вокруг ламп: спрайты всегда лицом к камере, аддитивно — как ореол
// вокруг яркого источника на кинескопе.
export function buildFloodlightHalos(scene) {
  const H = CONFIG.atmosphere.halo;
  const tex = createHaloTexture();
  scene.userData.halos=[];
  for (const m of mastPositions()) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      opacity: H.opacity,
    });
    // Лампа мачты — источник, а не светлое пятно: её яркость уходит выше
    // единицы, поэтому у неё есть ореол, а у белой разметки его почти нет.
    mat.color.setRGB(H.gain, H.gain * 0.985, H.gain * 0.95);
    scene.userData.halos.push(mat);
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(m.x, m.y, m.z);
    // Перед стеклом, чтобы при боковом ракурсе корпус не обрезал ореол.
    sprite.position.multiplyScalar(1 - .92 / sprite.position.length());
    sprite.scale.set(H.size, H.size, 1);
    scene.userData.nightLights.push(sprite);
    scene.add(sprite);
  }
}

// --- Конусы света под лампами --------------------------------------------

// Толщина «воздуха» вдоль луча зрения, посчитанная по нормали конуса: в
// середине видимой стенки луч смотрит на камеру (N·V→1) и проходит сквозь
// максимум дымки, у силуэта N перпендикулярна взгляду (N·V→0) — там прозрачно.
// Это даёт мягкий объёмный столб без единого лишнего пикселя расчёта.
const SHAFT_VERT = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  varying vec2 vBeamXZ;
  varying float vT;           // 0 у лампы → 1 у нижнего среза
  uniform float uLength;
  void main() {
    vNormalV = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewDir = normalize(-mv.xyz);
    vBeamXZ=(modelMatrix*vec4(position,1.)).xz;
    vT = clamp(-position.y / uLength, 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SHAFT_FRAG = /* glsl */ `
  precision mediump float;
  varying vec3 vNormalV;
  varying vec3 vViewDir;
  varying float vT;
  ${windPattern}
  varying vec2 vBeamXZ;
  uniform vec3 uBeamColor;
  uniform float uOpacity;
  uniform float uFade;
  uniform float uEdge;
  void main() {
    float thickness = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), uEdge);
    // Луч ОБЯЗАН погаснуть в воздухе: дошедший до газона конус упирается в
    // него резким срезом и сразу читается как мультик, а не как свет.
    float fall = pow(1.0 - vT, uFade) * smoothstep(0.0, 0.07, vT);
    float a = uOpacity * thickness * fall*(.72+1.45*cloud(vBeamXZ));
    if (a <= 0.002) discard;
    // Цвет на альфу НЕ умножаем: аддитивный бленд three.js — это
    // src.rgb * src.a + dst, множитель уже внутри. Домножишь сам — получишь
    // квадрат прозрачности, и луч исчезнет (проверено 27.07.2026).
    gl_FragColor = vec4(uBeamColor, a);
  }
`;

export function buildLightShafts(scene) {
  const S = CONFIG.atmosphere.shafts;
  if (!S.enabled) return;
  // 48 сегментов, а не 22: на гранях конуса |N·V| меняется скачком, и при
  // заметной яркости грубая сетка читается спицами колеса.
  scene.userData.shafts=[];
  const geo = new THREE.ConeGeometry(S.radius, S.length, 48, 1, true);
  geo.translate(0, -S.length / 2, 0); // вершина конуса — ровно в лампе
  const down = new THREE.Vector3(0, -1, 0);
  const aim = new THREE.Vector3();

  for (const m of mastPositions()) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: SHAFT_VERT,
      fragmentShader: SHAFT_FRAG,
      uniforms: {
        uLength: { value: S.length },
        uBeamColor: { value:new THREE.Color() }, uDrift: lightRig.uDrift,
        uOpacity: { value: S.opacity },
        uFade: { value: S.fade },
        uEdge: { value: S.edge },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    scene.userData.shafts.push(mat.uniforms);
    const cone = new THREE.Mesh(geo, mat);
    cone.position.set(m.x, m.y, m.z);
    // Лампа бьёт внутрь стадиона, а не строго вниз — иначе четыре столба
    // стоят по углам сами по себе и поле между ними остаётся без причины
    aim.set(-m.x * 0.65, -m.y, -m.z * 0.65).normalize();
    cone.quaternion.setFromUnitVectors(down, aim);
    scene.userData.nightLights.push(cone);
    scene.add(cone);
  }
}

// --- Вспышки фотокамер на трибунах ---------------------------------------

const FLASH_VERT = /* glsl */ `
  attribute float aAlpha;
  varying float vAlpha;
  uniform float uScale;   // пиксель-на-метр на дистанции 1 м (из fov и высоты рендера)
  uniform float uSize;    // видимый размер вспышки в метрах
  void main() {
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = max(1.5, uSize * uScale / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const FLASH_FRAG = /* glsl */ `
  precision mediump float;
  varying float vAlpha;
  uniform float uGain;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = min(1.0, dot(d, d) * 4.0);
    float a = vAlpha * (1.0 - r) * (1.0 - r);   // мягкое ядро, быстрый спад
    if (a <= 0.003) discard;
    // Ксеноновая вспышка — НАСТОЯЩИЙ источник, а не белая краска: её яркость
    // уходит ВЫШЕ единицы (uGain), и дальше тонмаппинг сводит её мягким
    // плечом, а порог halation отличает её от белой футболки. Пока всё в
    // кадре упиралось в 1.0, ореол рождался у разметки наравне с лампой.
    gl_FragColor = vec4(vec3(1.0, 0.97, 0.92) * uGain, a);
  }
`;

export class CameraFlashes {
  // stands — наклонные полотна секторов. Вспышки садятся на ту сторону каждого
  // сектора, что смотрит на поле: щёлкают ведь оттуда, где сидят люди.
  constructor(scene, stands) {
    const A = CONFIG.atmosphere.flashes;
    this.cfg = A;
    this.stands = stands || [];
    this.burst = 0;      // всплеск после гола: щёлкают все разом
    this.mood = 0;       // подсветка секторов: трибуна «встаёт» на голе
    this.spots = collectStandSpots(stands, 600);

    const n = Math.min(A.count, Math.max(1, this.spots.length));
    const pos = new Float32Array(n * 3);
    const alpha = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    // Точки живут на трибунах и никуда не уезжают — рамка отсечения не нужна
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);

    // Масштаб точки: сколько пикселей занимает метр на дистанции 1 м.
    // Считается из fov камеры и высоты внутреннего рендера — если поменяем
    // targetHeight, вспышки останутся того же физического размера.
    const uScale = pixelsPerMeter(CONFIG.render.targetHeight);

    this.material = new THREE.ShaderMaterial({
      vertexShader: FLASH_VERT,
      fragmentShader: FLASH_FRAG,
      uniforms: {
        uScale: { value: uScale },
        uSize: { value: A.size },
        uGain: { value: A.gain },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);

    // Каждая вспышка живёт своим циклом: горит life секунд, потом ждёт
    // случайную паузу. Средний темп по стадиону = A.rate вспышек/сек.
    this.life = new Float32Array(n);
    this.wait = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      this.wait[i] = this._nextPause(n) * Math.random(); // разводим старт по фазе
      this._place(i);
    }
    this.count = n;
  }

  // Размер вспышки задан в МЕТРАХ, а gl_PointSize считается в пикселях
  // буфера. Сменили чёткость картинки — пересчитываем, иначе на 720p
  // вспышки станут вдвое крупнее прежних.
  setRenderHeight(h) {
    this.material.uniforms.uScale.value = pixelsPerMeter(h);
  }

  _nextPause(n) {
    const A = this.cfg;
    const rate = A.rate * (1 + this.burst * (A.burstRate - 1));
    return (n / Math.max(0.1, rate)) * (0.35 + Math.random() * 1.3);
  }

  // Гол: трибуна вскакивает — щёлкают все разом, сектора светлеют
  cheer() {
    this.burst = 1;
    this.mood = 1;
  }

  _place(i) {
    if (!this.spots.length) return;
    const s = this.spots[(Math.random() * this.spots.length) | 0];
    const p = this.points.geometry.attributes.position.array;
    p[i * 3] = s.x;
    p[i * 3 + 1] = s.y;
    p[i * 3 + 2] = s.z;
  }

  update(dt) {
    if (!this.count) return;
    const A = this.cfg;

    // Реакция трибун после гола: всплеск щелчков и подсветка секторов
    // спадают за несколько секунд — зал успокаивается не мгновенно
    if (this.burst > 0) this.burst = Math.max(0, this.burst - dt / A.burstTime);
    if (this.mood > 0) {
      this.mood = Math.max(0, this.mood - dt / A.burstTime);
      const lift = 1 + this.mood * A.moodLift;
      for (const s of this.stands) {
        const mats = Array.isArray(s.material) ? s.material : [s.material];
        for (const m of mats) {
          // ВАЖНО: запись АБСОЛЮТНАЯ, поэтому базовую экспозицию сектора надо
          // вернуть множителем. Без этого первый же гол стёр бы затемнение
          // трибун навсегда: когда mood затухнет, lift станет ровно 1.0, и
          // сектора останутся яркими до конца матча.
          if (m.map) m.color.setScalar((m.userData.baseDim ?? 1) * lift);
        }
      }
    }

    const alpha = this.points.geometry.attributes.aAlpha;
    for (let i = 0; i < this.count; i++) {
      if (this.life[i] > 0) {
        this.life[i] -= dt;
        const k = Math.max(0, this.life[i] / A.life);
        alpha.array[i] = k * k; // резкий пик и быстрый спад — это фотовспышка
      } else {
        alpha.array[i] = 0;
        this.wait[i] -= dt;
        if (this.wait[i] <= 0) {
          this._place(i);
          this.life[i] = A.life;
          this.wait[i] = this._nextPause(this.count);
        }
      }
    }
    alpha.needsUpdate = true;
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

// Точки на «лицевой» стороне каждого сектора: берём сторону полотна, чья
// нормаль в мире смотрит к центру поля, и раскидываем по ней сетку мест.
function collectStandSpots(stands, want) {
  const A = CONFIG.atmosphere.flashes;
  const spots = [];
  if (!stands || !stands.length) return spots;
  // После замыкания чаши сектора имеют разную длину. Одинаковое число точек
  // на короткой хорде и длинной прямой собирало бы вспышки в яркие «гнёзда».
  const totalWidth = stands.reduce(
    (sum, stand) => sum + (stand.geometry.parameters.width || 0),
    0,
  );
  const normal = new THREE.Vector3();
  const toCenter = new THREE.Vector3();
  const local = new THREE.Vector3();

  for (const stand of stands) {
    stand.updateMatrixWorld(true);
    const par = stand.geometry.parameters;
    const perStand = Math.max(1, Math.ceil(want * par.width / totalWidth));
    normal.set(0, 0, 1).transformDirection(stand.matrixWorld);
    toCenter.set(-stand.position.x, 0, -stand.position.z).normalize();
    const face = normal.dot(toCenter) >= 0 ? 1 : -1;

    for (let i = 0; i < perStand; i++) {
      const u = Math.random() - 0.5;
      const v = A.minRow + Math.random() * (A.maxRow - A.minRow) - 0.5;
      local.set(u * par.width, v * par.height, face * 0.15);
      stand.localToWorld(local);
      spots.push({ x: local.x, y: local.y, z: local.z });
    }
  }
  return spots;
}

// --- Волна на трибунах ----------------------------------------------------

// «Мексиканская волна» без единого нового треугольника: по секторам бежит
// фронт, в котором толпа СДВИГАЕТСЯ ВВЕРХ по текстуре и светлеет — ровно то,
// что видно с телекамеры, когда ряд встаёт с поднятыми руками.
//
// Патчим готовый MeshBasicMaterial секторов (`onBeforeCompile`), поэтому
// действуют две грабли из cloth.js: (1) функция подстановки должна быть ОДНОЙ И
// ТОЙ ЖЕ ссылкой — three.js кэширует программы по ТЕКСТУ функции, и разные
// замыкания дали бы по программе на сектор; (2) всё личное живёт в
// юниформах, а здесь личного нет вовсе — объект юниформов один на всю чашу.
const waveUniforms = {
  uWavePhase: { value: 0 },     // где сейчас фронт, рад (угол вокруг центра поля)
  uWaveAmp: { value: 0 },       // сила, 0 = волны нет
  uWaveWidth: { value: 0.5 },
  uWaveLift: { value: 0.05 },
  uWaveBright: { value: 0.5 },
  uWaveSkew: { value: 0.25 },
};

function patchWaveShader(shader) {
  surfaceLight(shader,'crowd');
  Object.assign(shader.uniforms, waveUniforms);

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWavePos;')
    .replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvWavePos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vWavePos;
      uniform float uWavePhase;
      uniform float uWaveAmp;
      uniform float uWaveWidth;
      uniform float uWaveLift;
      uniform float uWaveBright;
      uniform float uWaveSkew;`)
    // Сектор не знает, где он стоит в чаше, — зато знает свои МИРОВЫЕ
    // координаты. Угол вокруг центра поля и есть положение вдоль трибун,
    // одинаково честное и для прямых, и для хорд виража.
    .replace('#include <map_fragment>', `
      float wAng = atan(vWavePos.z, vWavePos.x);
      // Верхние ряды встают чуть позже нижних — волна получает наклон
      float wD = wAng - uWavePhase + (vMapUv.y - 0.5) * uWaveSkew;
      wD = mod(wD + 3.14159265, 6.28318531) - 3.14159265;
      // Профиль АСИММЕТРИЧНЫЙ: перед фронтом ряд вскакивает почти мгновенно,
      // за фронтом опускается долго. Симметричный колокол читается пятном
      // света, ползущим по трибуне, а не волной.
      float wave = uWaveAmp * (wD > 0.0
        ? smoothstep(uWaveWidth * 0.3, 0.0, wD)
        : smoothstep(uWaveWidth, 0.0, -wD));
      // Сдвиг карты вверх = толпа поднялась; яркость = освещённые лица и руки
      vec4 sampledDiffuseColor = texture2D(map, vMapUv - vec2(0.0, wave * uWaveLift));
      diffuseColor *= sampledDiffuseColor;
      diffuseColor.rgb *= 1.0 + wave * uWaveBright;`);
}

export class CrowdWave {
  constructor(stands) {
    const W = CONFIG.atmosphere.wave;
    this.cfg = W;
    this.stands = stands || [];
    this.uniforms = waveUniforms;   // общий объект: удобно и для отладки
    this.active = false;
    this.phase = 0;
    this.travelled = 0;     // рад, пройденных этой волной
    this.total = 0;         // сколько всего пройти
    this.wait = W.firstDelay;

    waveUniforms.uWaveWidth.value = W.width;
    waveUniforms.uWaveLift.value = W.lift;
    waveUniforms.uWaveBright.value = W.bright;
    waveUniforms.uWaveSkew.value = W.skew;

    for (const stand of this.stands) {
      const mats = Array.isArray(stand.material) ? stand.material : [stand.material];
      for (const m of mats) {
        if (!m.map) continue;
        m.onBeforeCompile = patchWaveShader;   // ОДНА ссылка на все секторы
        m.needsUpdate = true;
      }
    }
  }

  // Пустить волну. Она обойдёт чашу laps раз и погаснет сама.
  start() {
    const W = this.cfg;
    if (this.active) return;
    this.active = true;
    this.travelled = 0;
    // Стартуем от дальней трибуны — она в кадре почти всегда, и зритель
    // увидит начало волны, а не её случайную середину
    this.phase = -Math.PI / 2 + (Math.random() - 0.5) * 1.2;
    this.total = Math.PI * 2 * (W.laps + Math.random() * W.lapsSpread);
    this.dir = Math.random() < 0.5 ? 1 : -1;
  }

  update(dt) {
    const W = this.cfg;
    if (!this.active) {
      this.wait -= dt;
      if (this.wait <= 0) {
        this.wait = W.period * (0.7 + Math.random() * 0.6);
        this.start();
      }
      return;
    }

    const step = W.speed * dt;
    this.phase += step * this.dir;
    this.travelled += step;
    if (this.travelled >= this.total) {
      this.active = false;
      waveUniforms.uWaveAmp.value = 0;
      return;
    }
    // Первый круг волна набирает силу, последний — рассыпается: так она и
    // ведёт себя на настоящей трибуне, пока сектор за сектором не выдохнется
    const rise = Math.min(1, this.travelled / W.fade);
    const fall = Math.min(1, (this.total - this.travelled) / W.fade);
    waveUniforms.uWaveAmp.value = Math.min(rise, fall);
    waveUniforms.uWavePhase.value = this.phase;
  }
}

// --- Мошкара в лучах прожекторов -----------------------------------------

// Ночной стадион под лампами всегда в мошкаре: у каждой лампы висит облако
// мерцающих точек. Примета вечернего эфира не хуже фотовспышек.
//
// Движение считает ШЕЙДЕР, а не процессор: у каждой мошки свои фазы и
// радиусы, положение — три синусоиды от общего времени. Буфер заливается
// ОДИН раз при сборке, в кадре меняется единственный юниформ. Двести с
// лишним точек не стоят процессору ничего.
const MIDGE_VERT = /* glsl */ `
  attribute vec3 aOrbit;    // радиусы блуждания по осям, м
  attribute vec3 aRate;     // частоты по осям, рад/с
  attribute vec3 aPhase;    // фазы по осям
  attribute float aSeed;
  varying float vAlpha;
  uniform float uTime;
  uniform float uScale;     // пиксель-на-метр на дистанции 1 м
  uniform float uSize;      // видимый размер мошки в метрах
  uniform float uFlicker;
  void main() {
    vec3 wob = vec3(
      sin(uTime * aRate.x + aPhase.x),
      sin(uTime * aRate.y + aPhase.y),
      cos(uTime * aRate.z + aPhase.z)
    ) * aOrbit;
    vec4 mv = modelViewMatrix * vec4(position + wob, 1.0);
    // Мошка мерцает, когда поворачивается к свету крылом: быстрая
    // несимметричная пульсация, у каждой своя.
    float f = sin(uTime * uFlicker + aSeed * 6.283);
    vAlpha = 0.25 + 0.75 * f * f;
    gl_PointSize = max(1.0, uSize * uScale / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const MIDGE_FRAG = /* glsl */ `
  precision mediump float;
  varying float vAlpha;
  uniform float uOpacity;
  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float a = uOpacity * vAlpha * (1.0 - min(1.0, dot(d, d) * 4.0));
    if (a <= 0.004) discard;
    gl_FragColor = vec4(1.0, 0.95, 0.82, a);
  }
`;

export class Midges {
  constructor(scene) {
    const M = CONFIG.atmosphere.midges;
    this.cfg = M;
    this.time = 0;
    const masts = mastPositions();
    const n = M.perMast * masts.length;

    const pos = new Float32Array(n * 3);
    const orbit = new Float32Array(n * 3);
    const rate = new Float32Array(n * 3);
    const phase = new Float32Array(n * 3);
    const seed = new Float32Array(n);

    let i = 0;
    for (const m of masts) {
      for (let k = 0; k < M.perMast; k++) {
        // Облако вытянуто ВНИЗ от лампы: там же, где виден конус света, и
        // там мошкара ближе к камере, а значит заметнее в кадре.
        const a = Math.random() * Math.PI * 2;
        // Степени, а не равномерность: мошкара вьётся у САМОЙ лампы и редеет
        // книзу. Равномерное облако читается сеткой точек, а не роем.
        const r = M.spread * Math.pow(Math.random(), 0.8);
        pos[i * 3] = m.x + Math.cos(a) * r;
        pos[i * 3 + 1] = m.y - Math.pow(Math.random(), 1.7) * M.drop;
        pos[i * 3 + 2] = m.z + Math.sin(a) * r;
        for (let ax = 0; ax < 3; ax++) {
          orbit[i * 3 + ax] = M.orbit * (0.35 + Math.random());
          rate[i * 3 + ax] = M.rate * (0.5 + Math.random());
          phase[i * 3 + ax] = Math.random() * Math.PI * 2;
        }
        seed[i] = Math.random();
        i++;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 3));
    geo.setAttribute('aRate', new THREE.BufferAttribute(rate, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);

    this.material = new THREE.ShaderMaterial({
      vertexShader: MIDGE_VERT,
      fragmentShader: MIDGE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: pixelsPerMeter(CONFIG.render.targetHeight) },
        uSize: { value: M.size },
        uFlicker: { value: M.flicker },
        uOpacity: { value: M.opacity },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  // Размер задан в МЕТРАХ, а gl_PointSize — в пикселях буфера (та же
  // зависимость, что у вспышек: сменили чёткость — пересчитали).
  setRenderHeight(h) {
    this.material.uniforms.uScale.value = pixelsPerMeter(h);
  }

  update(dt) {
    this.time += dt;
    this.material.uniforms.uTime.value = this.time;
  }
}

// Сколько пикселей буфера занимает метр на дистанции метр: из fov камеры
// и высоты внутреннего рендера. Общая формула для всего, что меряется в
// метрах, а рисуется точками.
function pixelsPerMeter(height) {
  return height / (2 * Math.tan(THREE.MathUtils.degToRad(CONFIG.camera.fov) / 2));
}

// --- Веер теней от четырёх мачт ------------------------------------------

// ВАЖНО (грабля 27.07.2026): three.js читает alphaMap из ЗЕЛЁНОГО канала
// (`diffuseColor.a *= texture2D(alphaMap, uv).g`), а НЕ из альфы картинки.
// Прежняя карта клала градиент в альфу, оставляя RGB белыми — зелёный всегда
// был единицей, и весь мягкий рисунок пропадал: под каждым игроком рисовались
// четыре СПЛОШНЫХ ПРЯМОУГОЛЬНИКА. Маску пишем в RGB, альфу держим на 255.

// Мягкое пятно, вытянутое от ног игрока: под ногами плотное контактное ядро,
// дальше — расходящаяся полутень, которая тает в ноль.
function createShadowAlphaMap() {
  const S = CONFIG.atmosphere.shadows;
  const w = 64;
  const h = 160;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const core = Math.max(0.02, S.core);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);                       // 0 у ног → 1 в конце тени
    // Ядро контакта: почти не расплывается и держит плотность, дальше —
    // полутень, которая и шире, и слабее. Настоящая тень от лампы устроена так.
    const k = Math.max(0, (v - core) / (1 - core));
    const spread = 1 + S.spread * k * k;
    const profile = v < core
      ? 1 - 0.25 * (v / core)                    // лёгкий спад уже внутри ядра
      : 0.75 * Math.pow(1 - k, S.tail);
    const fade=profile*Math.min(1,(v+.032)/.112);
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1) - 0.5) * 2 / spread;
      // Косинусный профиль поперёк: у гауссианы нет резкой границы, поэтому
      // «прямоугольности» не остаётся даже у самого плотного места.
      const across = Math.exp(-S.feather * u * u);
      const a = Math.min(1, across * fade);
      const idx = (y * w + x) * 4;
      const g = Math.round(255 * a);
      img.data[idx] = g;
      img.data[idx + 1] = g;                     // three берёт ИМЕННО этот канал
      img.data[idx + 2] = g;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// Круглое мягкое пятно — тень мяча и любой другой «контакт с газоном».
// Тот же канал-подвох, что и выше: маска живёт в RGB.
export function createBlobAlphaMap(size = 64, falloff = 2.4) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const r = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - r, y - r) / r;
      const a = d >= 1 ? 0 : Math.pow(1 - d * d, falloff);
      const idx = (y * size + x) * 4;
      const g = Math.round(255 * Math.min(1, a));
      img.data[idx] = g;
      img.data[idx + 1] = g;
      img.data[idx + 2] = g;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

export class GroundShadows {
  // Один InstancedMesh на все тени всех игроков: 88 пятен — один draw call.
  constructor(scene, maxCasters = 40) {   // 22 игрока + запас на замены
    const S = CONFIG.atmosphere.shadows;
    this.cfg = S;
    this.masts = mastPositions();
    this.casters = [];
    this.solar = new SunShadows(scene,maxCasters);
    this.maxCasters = maxCasters;

    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);   // кладём на газон
    geo.translate(0, 0, 0.5);    // начало тени — в точке ног, растёт вдоль +Z

    const mat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      alphaMap: createShadowAlphaMap(),
      transparent: true,
      opacity: S.opacity,
      depthWrite: false,
    });

    // На ближнем плане у каждой мачты к полутени добавляются проекции
    // 12 участков скелета. По-прежнему одна отрисовка на все фигуры.
    const contacts=scene.userData.press.flatMap(p=>p.sole);
    // 12 участков фигуры и общая тень на каждую мачту. Под игроком
    // ещё 12 контактов, две подошвы и мягкое пятно между ними.
    const capacity = maxCasters * (13*this.masts.length + 15)+contacts.length;
    this.strength=new THREE.InstancedBufferAttribute(new Float32Array(capacity),1);
    this.strength.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aShadow',this.strength);
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='attribute float aShadow; varying float vShadow;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\n vShadow=aShadow;');
      shader.fragmentShader='varying float vShadow;\n'+shader.fragmentShader.replace(
        '#include <alphamap_fragment>',`if(vShadow<0.) {
          vec2 q=vAlphaMapUv*2.-1.;
          float a=max(0.,1.-dot(q,q));
          diffuseColor.a*=-vShadow*a*a;
        } else {
          #include <alphamap_fragment>
          diffuseColor.a*=vShadow;
        }`);
    };
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this._dummy = new THREE.Object3D();
    this._shoe = new THREE.Vector3();
    this._sole = new THREE.Vector3();
    this._from = new THREE.Vector3();
    this._to = new THREE.Vector3();
    this._parts = new WeakMap();
    // Стопы работников стадиона и кофры неподвижны. Их контактные
    // тени записываем один раз в начало общей таблицы.
    this.staticCount=0;
    for(const c of contacts) {
      const d=this._dummy;
      d.position.set(c.x,.021,c.z);
      d.rotation.set(0,c.yaw,0);
      d.scale.set(c.width,1,c.length);
      d.updateMatrix();
      this.strength.setX(this.staticCount,-c.strength);
      this.mesh.setMatrixAt(this.staticCount++,d.matrix);
    }
  }

  // Возвращает пустышку-«якорь»: игрок двигает её position, остальное наше
  // дело. Object3D — чтобы старый код (scene.add, .position.x) не менялся.
  create(height = CONFIG.player.height) {
    const anchor = new THREE.Object3D();
    anchor.userData.shadowHeight = height;
    if (this.casters.length < this.maxCasters) this.casters.push(anchor);
    return anchor;
  }

  // Не выделяем память заново при движении камеры. Кости мяч не
  // затрагивают, на повторе читаем их прямо из воспроизводимой позы.
  silhouette(rig) {
    let parts=this._parts.get(rig);
    if (!parts) {
      parts=[[rig.hips,rig.neck,.55,1.08],[rig.neck,rig.head,.38,.82]];
      for (const leg of rig.limbs) parts.push(
        [leg.foot,leg.toe,.24,.74],
        [leg.lower,leg.foot,.29,.93],
        [leg.upper,leg.lower,.35,.99],
        [leg.arm,leg.fore,.26,.64],
        [leg.fore,leg.hand,.22,.6]
      );
      this._parts.set(rig,parts);
    }
    return parts;
  }

  project(parts,index,dx,dz,power,contact=false) {
    const a=this._from, b=this._to, d=this._dummy;
    for(const [from,to,width,density] of parts) {
      a.setFromMatrixPosition(from.matrixWorld);
      b.setFromMatrixPosition(to.matrixWorld);
      const height=Math.max(0,(a.y+b.y)*.5);
      const weight=contact ? 1-THREE.MathUtils.smoothstep(height,.12,.49) : 1;
      if(!weight) continue;
      const x=b.x-a.x+(b.y-a.y)*dx, z=b.z-a.z+(b.y-a.y)*dz;
      const angle=Math.atan2(x,z);
      const blur=this.cfg.penumbra*height;
      const w=width+blur;
      const len=Math.hypot(x,z)+w;
      d.position.set(a.x+a.y*dx-.5*w*Math.sin(angle),.021,a.z+a.y*dz-.5*w*Math.cos(angle));
      d.rotation.set(0,angle,0);
      d.scale.set(w,1,len);
      d.updateMatrix();
      this.strength.setX(index,-weight*power*density*width/w);
      this.mesh.setMatrixAt(index++,d.matrix);
    }
    return index;
  }

  update(weights=CONFIG.atmosphere.light.weights,camera=null,sun=null,ball=null) {
    this.ball=ball;
    this.solar.update(sun,this.casters,ball);
    const flood=sun ? lightRig.uFlood.value : 1;
    const S = this.cfg;
    const d = this._dummy;
    const rangeScale=camera ? Math.min(1,1/(.27*camera.projectionMatrix.elements[5])) : 1;
    let i = this.staticCount;
    for (const a of this.casters) {
      const px = a.position.x;
      const pz = a.position.z;
      const hgt = a.userData.shadowHeight || CONFIG.player.height;
      let mast=0;
      const pose=a.player;
      if (pose?.group.visible===false) continue;
      const air=Math.max(0,pose?.group.position.y||0);
      const cameraDist=flood>0 && camera && pose?.steps ? camera.position.distanceTo(pose.group.position)*rangeScale : Infinity;
      const close=1-THREE.MathUtils.smoothstep(cameraDist,S.detailNear,S.detailFar);
      // На общем плане оставляем читаемый силуэт от главной мачты.
      // Остальные три только подсвечивают края. Один буфер, одна отрисовка.
      const key=Math.max(close,S.keyWeight*(1-THREE.MathUtils.smoothstep(cameraDist,S.keyNear,S.keyFar)));
      if(key) pose.group.updateWorldMatrix(true,true);
      let low=0;
      // В отрицательной половине aShadow — контактная тень. Обе стопы
      // и все четыре луча рисуются одной командой. В полёте ядро тает.
      if (pose?.steps && air<S.contactHeight) {
        for (const limb of pose.steps.limbs) {
          const toe=limb.toe.getWorldPosition(this._sole);
          if (toe.y>S.contactHeight) continue;
          const foot=limb.foot.getWorldPosition(this._shoe);
          const angle=Math.atan2(toe.x-foot.x,toe.z-foot.z);
          const shift=-.5*S.contactLength+.035;
          // У стопы, опёртой на шипы, кость носка всё ещё над травой.
          // Узкое ядро под ней расширяется и исчезает при отрыве ноги.
          const raised=THREE.MathUtils.smoothstep(toe.y,.047,S.contactHeight);
          d.position.set((foot.x+toe.x)*.5+Math.sin(angle)*shift,.008,
            (foot.z+toe.z)*.5+Math.cos(angle)*shift);
          d.rotation.set(0,angle,0);
          d.scale.set(S.contactWidth*(1.+.46*raised),1,S.contactLength*(1.+.23*raised));
          d.updateMatrix();
          this.strength.setX(i,-S.contact*(1.-raised));
          this.mesh.setMatrixAt(i++,d.matrix);
        }
        // Носок уже обновил мировые матрицы до самого таза. Живые
        // таймеры подката к позе в записанном повторе отношения не имеют.
        const hips=pose.steps.hips.matrixWorld.elements[13];
        low=1-THREE.MathUtils.smoothstep(hips,.35,.81);
        // При подъёме таз уже высоко, а игрок ещё стоит на руках.
        const chest=hips<1.08 && low<1 ? pose.steps.chest.getWorldPosition(this._from).y : Infinity;
        const prone=Math.max(low,1-THREE.MathUtils.smoothstep(chest,.84,1.16));
        if(prone>0) {
          if(!key) pose.group.updateWorldMatrix(true,true);
          i=this.project(this.silhouette(pose.steps),i,0,0,S.bodyContact*prone,true);
        }
      }
      // В тени трибуны обе ноги всё равно перекрывают часть небосвода.
      // Ширина полутени зависит от расстояния между ногами и высоты прыжка.
      if(pose?.steps && flood<1) {
        const [left,right]=pose.steps.limbs;
        const a=left.foot.getWorldPosition(this._sole),b=right.foot.getWorldPosition(this._shoe);
        const w=Math.min(1.18,Math.hypot(b.x-a.x,b.z-a.z));
        const h=Math.max(0,Math.min(a.y,b.y)-.12);
        const dir=Math.atan2(b.x-a.x,b.z-a.z);
        const len=.98+w*1.26+h*.47;
        d.rotation.set(0,dir,0);
        d.position.set(.5*(a.x+b.x-len*Math.sin(dir)),.019,.5*(a.z+b.z-len*Math.cos(dir)));
        d.scale.set(.96+h*.55,1,len);
        d.updateMatrix();
        this.strength.setX(i,-.68*(1-flood)/(1+2*h+w*.6));
        this.mesh.setMatrixAt(i++,d.matrix);
      }
      if (!flood) continue;
      for (const m of this.masts) {
        const dx = px - m.x;
        const dz = pz - m.z;
        const dist = Math.hypot(dx, dz) || 0.001;
        // Классическая геометрия тени: рост × дистанция / высота лампы
        const len = Math.min(S.maxLength,
          Math.max(S.minLength, (hgt * dist / m.y) * S.lengthScale));
        const jump=air/m.y;
        d.position.set(px+dx*jump, 0.02, pz+dz*jump);
        const shape=mast===0 ? key : close;
        const strength=Math.min(1.17*flood,.17*flood+weights[mast++]);
        this.strength.setX(i,strength*(1-.73*shape)/(1+air*1.7));
        d.rotation.set(0, Math.atan2(dx / dist, dz / dist), 0);
        d.scale.set(S.width + S.widthGrow * len, 1, len*(1-.45*low));
        d.updateMatrix();
        this.mesh.setMatrixAt(i++, d.matrix);
        if(shape) {
          const factor=len/(dist*hgt);
          i=this.project(this.silhouette(pose.steps),i,dx*factor,dz*factor,shape*strength*S.silhouette);
        }
      }
    }
    this.mesh.count = i;
    this.strength.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
