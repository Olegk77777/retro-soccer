// ТВ-тракт: сцена рендерится во внутреннюю текстуру (высота — CONFIG.render
// .targetHeight), затем ОДИН полноэкранный шейдерный проход превращает её в
// телевизионную картинку.
//
// Полноэкранный проход по-прежнему один — это принципиально, каждый лишний
// бьёт по GPU планшета (см. База-знаний). Halation («расплывание» белого в
// стекле экрана) считают три МИКРОпрохода на четверти разрешения: вместе они
// стоят меньше 5% от главного прохода, а без них картинка остаётся плоской.
//
// ГЛАВНОЕ ПРАВИЛО ЭТОГО ФАЙЛА (28.07.2026): сцена приходит сюда в ЛИНЕЙНОМ
// свете и с яркостями ВЫШЕ единицы, а уходит на экран в ДИСПЛЕЙНОМ. Между
// этими двумя пространствами стоит тонмаппинг, и порядок операций менять
// нельзя:
//
//   [линейное] выборки → цветность композита → послесвечение → halation
//              → экспозиция → тонмаппинг
//   [дисплейное] гамма → грейдинг канала → строчность, зерно, виньетка, рамка
//
// До 28.07.2026 тонмаппинга и гаммы тут не было вовсе: линейные значения
// уходили прямо на экран, который читает их как sRGB. Газон с линейных 0.31
// показывался как 0.35 вместо честных 0.60 — картинка была вдвое темнее
// задуманной, 73% кадра сваливалось в две корзины гистограммы из шестнадцати,
// а свет мачт, дымка и полутени тонули в этой каше. Ровно это Олег и назвал
// «ТВ-режим пожирает свет и дымку».
//
// Строчность, зерно и КОМПОЗИТНЫЕ АРТЕФАКТЫ не привязаны к разрешению
// рендера: кинескоп 90-х — это ~480 строк, сколько бы пикселей мы ни рисовали.
// До 1080p всё меряется в «телевизионных пикселях» (uScanRes × аспект), поэтому
// переключение чёткости 240p↔1080p меняет чёткость и НЕ меняет характер ТВ.

import * as THREE from 'three';
import { airRig, mistGLSL } from './stadium-air.js';
import { CONFIG } from './config.js';
import { PitchIris } from './pitch-camera.js';
import { LensRain, lensRainGLSL } from './lens-rain.js';
import { pictureSize, signalDetail } from './resolution.js';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Яркая часть кадра с мягким порогом. Заодно уменьшение вчетверо: берём
// четыре билинейных отсчёта, поэтому усредняем сразу 16 исходных пикселей.
// Считается в ЛИНЕЙНОМ HDR — именно поэтому лампы и файеры со значениями
// больше единицы дают настоящий ореол, а не плоское белое пятно.
const BRIGHT_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel;        // размер пикселя ИСХОДНОГО буфера
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  void main() {
    vec3 c = texture2D(tDiffuse, vUv + uTexel * vec2(-1.0, -1.0)).rgb
           + texture2D(tDiffuse, vUv + uTexel * vec2( 1.0, -1.0)).rgb
           + texture2D(tDiffuse, vUv + uTexel * vec2(-1.0,  1.0)).rgb
           + texture2D(tDiffuse, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
    c *= 0.25;

    float luma = max(c.r, max(c.g, c.b));
    // Мягкое колено вместо ступеньки: иначе на границе порога видна «фольга»
    float soft = clamp(luma - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 0.0001);
    float w = max(soft, luma - uThreshold) / max(luma, 0.0001);
    gl_FragColor = vec4(c * w, 1.0);
  }
`;

// Разделимое гауссово размытие: 9 отсчётов, шаг задаётся uDir.
const BLUR_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D tDiffuse;
  uniform vec2 uDir;          // шаг в UV: (texel.x*r, 0) или (0, texel.y*r)
  varying vec2 vUv;

  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb * 0.2270270;
    c += (texture2D(tDiffuse, vUv + uDir * 1.3846153).rgb
        + texture2D(tDiffuse, vUv - uDir * 1.3846153).rgb) * 0.3162162;
    c += (texture2D(tDiffuse, vUv + uDir * 3.2307692).rgb
        + texture2D(tDiffuse, vUv - uDir * 3.2307692).rgb) * 0.0702702;
    gl_FragColor = vec4(c, 1.0);
  }
`;

// highp обязателен: фаза точечного бега считается от uv.x * (число ТВ-пикселей
// в строке) и доходит до восьмисот. В mediump (fp16) шаг у таких чисел — треть
// единицы, и вместо тонкой сетки поднесущей получается рваная грязь.
const FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;   // сцена: ЛИНЕЙНАЯ, значения могут быть > 1
  uniform sampler2D tPrev;      // сцена ПРЕДЫДУЩЕГО кадра (поля и послесвечение)
  uniform sampler2D tBloom;
  uniform float uTime;
  uniform float uField;         // 0/1 — чётность поля, меняется каждый кадр
  uniform vec2  uTexel;         // пиксель буфера сцены в UV
  uniform vec2 uFine;           // шаг в пикселях рендера и доля поправки для 4К
  uniform float uAspect;        // ширина/высота кадра: ТВ-пиксель квадратный
  uniform float uScanRes;       // сколько строк рисует «кинескоп» (НЕ высота рендера)
  uniform float uGrainRes;      // крупность зерна (тоже своя, не от разрешения)
  uniform float uCurvature;     // кривизна кинескопа
  uniform float uOverscan;      // насколько растр выходит за видимую часть стекла
  uniform float uIris;
  uniform vec4 uGrade;
  uniform sampler2D tDepth;
  uniform float uTele;
  uniform vec4 uLens;   // ближайшая плоскость, дальняя, наводка, радиус в долях высоты
  ${mistGLSL}
  ${lensRainGLSL}
  uniform float uExposure;      // экспозиция ПЕРЕД тонмаппингом
  uniform float uGamma;         // гамма кинескопа (sRGB ≈ 2.2, ТВ 90-х чуть выше)
  uniform float uChroma;        // ширина размытия цветности, ТВ-пиксели
  uniform float uChromaLag;     // отставание цветности от яркости, ТВ-пиксели
  uniform float uDetail;        // подчёркивание яркостных краёв (детализация камеры)
  uniform float uDotCrawl;      // точечный бег на цветных краях
  uniform float uPersist;       // послесвечение люминофора (доля прошлого кадра)
  uniform float uInterlace;     // сила чересстрочной «гребёнки»
  uniform float uHistory;       // 0 на кадре ПОСЛЕ СКЛЕЙКИ: старый план не тянется
  uniform float uScanline;      // сила полос развёртки
  uniform float uNoise;         // зерно
  uniform float uSaturation;
  uniform float uBrightness;
  uniform vec3  uTint;          // цветовой оттенок «канала»
  uniform float uVignette;
  uniform float uJitter;        // VHS-дрожание строк
  uniform float uBloom;         // сила halation
  uniform float uContrast;      // S-контраст вокруг средних тонов
  uniform float uLift;          // подъём чёрного: стекло кинескопа не бывает чёрным
  uniform float uToe;           // подъём ТЁМНЫХ УЧАСТКОВ (тени мягче, не «дыры»)
  uniform float uWarmth;        // раздел тонов: света теплее, тени холоднее
  uniform float uMatte;         // матовая рамка эфирной записи (доля высоты)
  uniform float uGain;          // живая ручка «яркость» на корпусе ТВ
  uniform float uContrastKnob;  // живая ручка «контраст»
  uniform float uColorKnob;     // живая ручка «цвет»
  varying vec2 vUv;

  // Веса яркости — Rec.601: это те самые коэффициенты, по которым аналоговое
  // ТВ разбирало цвет на яркость и цветность. Брать Rec.709 тут не за что.
  const vec3 LUMA = vec3(0.299, 0.587, 0.114);

  float rand(vec2 co) {
    return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453);
  }

  // Тонмаппинг Khronos PBR Neutral (он же NeutralToneMapping в three.js).
  // Выбран сознательно: ACES обесцвечивает света и превращает тёплый свет
  // мачт в белое пятно, а этот сжимает только верхушку и оставляет лампам,
  // файерам и жёлтой форме их цвет.
  // Относительная расфокусировка фона по реальному расстоянию до объекта.
  // Положительна только за плоскостью резкости, лицо и мяч никогда не размываем.
  float defocus(vec2 uv) {
    float depth=texture2D(tDepth,uv).x;
    return uTele*(1.-uLens.z*mix(1./uLens.x,1./uLens.y,depth));
  }
  vec3 telephoto(vec2 uv,vec3 signal){
    float d=defocus(uv);
    float spread=smoothstep(.115,.91,d);
    if(spread<.025) return signal;
    vec2 radius=vec2(1./uAspect,1.)*spread*uLens.w;
    vec3 color=signal*.55;
    float total=.55;
    // Выборки на спирали. У кромки рукава игнорируем ближние пиксели.
    vec2 dir=vec2(1.,0.);
    for(int i=0;i<12;i++){
      vec2 at=uv+dir*sqrt((float(i)+.5)/12.)*radius;
      float w=smoothstep(.04,.25,defocus(at));
      color+=texture2D(tDiffuse,at).rgb*w;
      total+=w;
      dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
    }
    return mix(signal,color/total,smoothstep(.1,.5,d));
  }

  vec3 tonemapNeutral(vec3 c) {
    const float START = 0.76;      // 0.8 - 0.04
    const float DESAT = 0.15;
    float x = min(c.r, min(c.g, c.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    c -= offset;
    float peak = max(c.r, max(c.g, c.b));
    if (peak < START) return c;
    float d = 1.0 - START;
    float newPeak = 1.0 - d * d / (peak + d - START);
    c *= newPeak / peak;
    float g = 1.0 - 1.0 / (DESAT * (peak - newPeak) + 1.0);
    return mix(c, vec3(newPeak), g);
  }

  void main() {
    // Кривизна: выпуклый экран кинескопа.
    // ОВЕРСКАН обязателен: без него выпуклость оставляет чёрные поля внутри
    // рамки корпуса, и картинка читается как «экран меньше стекла». Настоящий
    // кинескоп работал наоборот — растр был ЧУТЬ БОЛЬШЕ видимой части, и
    // самые края кадра просто не показывались.
    vec2 cc = vUv * 2.0 - 1.0;
    cc /= 1.0 + uCurvature * uOverscan;
    cc *= 1.0 + uCurvature * dot(cc, cc);
    vec2 uv = cc * 0.5 + 0.5;

    // За пределами «стекла» — чёрная рамка
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    // VHS: редкие горизонтальные срывы строк
    float lineId = floor(uv.y * uScanRes);
    float glitch = step(1.0 - uJitter * 0.006, rand(vec2(lineId, floor(uTime * 13.0))));
    uv.x += glitch * (rand(vec2(lineId, uTime)) - 0.5) * 0.08;

    // ================= ЛИНЕЙНОЕ ПРОСТРАНСТВО =================

    // «Телевизионный пиксель» — квадратный и не зависит от разрешения рендера,
    // ровно как строчность. Ниже пикселя буфера опускаться незачем: на 240p
    // размывать нечего.
    float tvPx = max(1.0 / (uScanRes * uAspect), uTexel.x);
    tvPx=mix(tvPx,uFine.x*uTexel.x,uFine.y);

    // Композитный сигнал: ЯРКОСТЬ широкополосная, ЦВЕТНОСТЬ — нет. У NTSC
    // яркость идёт до 4.2 МГц, а цветоразностные — 1.3 и 0.4 МГц, то есть
    // цвет размазан по строке в три-десять раз сильнее. Плюс цветность
    // физически ЗАПАЗДЫВАЕТ (линия задержки), и цвет уезжает вправо от своего
    // предмета — это тот самый красный шлейф от футболок в записи 90-х.
    //
    // Ради этого и затевалось: размытая цветность съедает ступеньки на
    // цветных краях низкополигональных фигур, а резкая яркость оставляет
    // разметку и блики острыми. Ровно так работала телекамера.
    //
    // Семь выборок по строке дают сразу три вещи: резкую яркость (центральная
    // выборка), размытую и сдвинутую цветность (несимметричное окно) и
    // симметрично размытую яркость для подчёркивания краёв.
    float chroW = max(uChroma, 0.6);
    float tapStep = max(1.0, chroW / 3.0);   // шаг выборок в ТВ-пикселях
    vec3 cur0 = vec3(0.0);
    vec3 sL = vec3(0.0);                     // соседи слева и справа: из них
    vec3 sR = vec3(0.0);                     // считается ПЕРЕПАД цветности
    vec3 chAcc = vec3(0.0);
    float yAcc = 0.0;
    float wcSum = 0.0;
    float wySum = 0.0;
    for (int i = -3; i <= 3; i++) {
      float pos = float(i) * tapStep;        // смещение в ТВ-пикселях
      vec3 s = texture2D(tDiffuse, vec2(uv.x + pos * tvPx, uv.y)).rgb;
      if (i == 0) cur0 = s;
      if (i == -1) sL = s;
      if (i == 1) sR = s;
      // ЗНАК ЗДЕСЬ ПРОВЕРЕН ЗАМЕРОМ, а не выведен рассуждением. Чтобы цвет
      // УЕХАЛ ВПРАВО (композитная линия задержки), пиксель обязан брать
      // цветность СЛЕВА от себя, то есть окно весов смещается в минус.
      // С «интуитивным» плюсом получалось наоборот: при lag +8 корреляция
      // яркостных и цветовых перепадов давала цветность на 18 пикселей
      // ЛЕВЕЕ яркости — цвет забегал вперёд предмета, чего в природе нет.
      float wc = max(0.0, 1.0 - abs(pos + uChromaLag) / chroW);
      float wy = max(0.0, 1.0 - abs(pos) / (tapStep * 1.7));
      chAcc += s * wc;
      wcSum += wc;
      yAcc += dot(s, LUMA) * wy;
      wySum += wy;
    }
    chAcc /= max(wcSum, 1e-4);
    yAcc /= max(wySum, 1e-4);

    // Послесвечение люминофора и ЧЕРЕССТРОЧНОСТЬ. В кадре эфира живут два
    // поля, снятые в разные моменты; на движении это даёт мягкую «гребёнку»,
    // на статике не меняет ничего. Мешается только ЯРКОСТЬ (её структуру глаз
    // и отслеживает) — цветность остаётся от текущего кадра, иначе размытие
    // по строке наполовину вернулось бы к резкому.
    // Побочный и главный подарок: временнóе смешение гасит дрожь ступенек на
    // разметке и мелкий шаг анимации — то самое «маскирует несовершенство».
    // uHistory обнуляет всё это на кадре после СКЛЕЙКИ (смена ракурса повтора,
    // старт празднования, смена разрешения). Без него старый план тянулся бы
    // через новый несколько кадров, и резкий монтажный стык эфира превращался
    // бы в наплыв — приём из другой эпохи и из другого жанра.
    vec3 prev = texture2D(tPrev, uv).rgb;
    float odd = mod(lineId + uField, 2.0);
    float mixPrev = clamp((uPersist + uInterlace * odd) * uHistory, 0.0, 0.9);
    // Если в точке уже снова трава, белая форма из старого поля не
    // должна проявляться поверх неё. Используем готовые соседние отсчёты
    // приёмника. Небольшой перепад оставляем для сглаживания тонких линий.
    float currentY = dot(cur0, LUMA);
    float deltaY = dot(prev, LUMA) - currentY;
    float detail = abs(dot(sL - sR, LUMA));
    float rangeY = .007 + .085 * currentY + .22 * min(.27, detail);
    float y0 = currentY + clamp(deltaY, -rangeY, rangeY) * mixPrev;
    // Детализация телекамеры (aperture correction): вещательные камеры
    // подчёркивали яркостные перепады, отсюда узкая светлая кайма у разметки.
    // Нам это нужно вдвойне — размытие цветности иначе съело бы и чёткость.
    // Не обводим белую разметку и номера тёмным ореолом.
    float correction=y0-yAcc, limit=.05*y0+.001;
    float y=y0+uDetail*mix(correction,clamp(correction,-limit,limit),uFine.y);
    vec3 col = max(chAcc + (y - dot(chAcc, LUMA)), vec3(0.0));

    // Точечный бег: яркость и цветность делили один провод, и остаток
    // поднесущей пролезал в яркость мелкой шахматкой, ПОЛЗУЩЕЙ вбок.
    // Три числа здесь выведены из физики NTSC, а не подобраны, и первая
    // редакция ошиблась во всех трёх.
    //
    // 1) ЧАСТОТА. Поднесущая укладывается в активную строку 188.3 раза
    //    (3.579545 МГц × 52.6 мкс), то есть на нашей сетке 853 ТВ-пикселя
    //    период равен 4.53 ТВ-пикселя = 0.2207 цикла на пиксель. Стояло 0.5 —
    //    это РОВНО частота Найквиста, cos(πn) = (−1)^n: шахматка размером в
    //    пиксель, которая не ползёт, а мерцает на месте и на апскейле даёт муар.
    // 2) ФАЗА ПО ПОЛЮ. Поднесущая кратна ПОЛОВИНЕ строчной частоты, поэтому за
    //    поле фаза уходит на 0.75 цикла, то есть на −90°: последовательность
    //    ЧЕТЫРЁХполевая, и вот от неё берётся медленное ползание. Стояло 0.5 —
    //    двухполевая, шахматка просто мигала инверсией.
    // 3) НА ЧЁМ ОНО ЖИВЁТ. Артефакт рождается на ЦВЕТОВЫХ ПЕРЕХОДАХ, значит
    //    множитель — горизонтальный ПЕРЕПАД цветности, а не её модуль. С
    //    модулем шахматка ложилась на всю насыщенную заливку, и мелко дрожал
    //    весь зелёный газон. Перепад берётся из уже выбранных соседей — даром.
    vec3 cL = sL - vec3(dot(sL, LUMA));
    vec3 cR = sR - vec3(dot(sR, LUMA));
    float chromaEdge = length(cR - cL);
    float phase = uv.x * uScanRes * uAspect * 0.2207 + lineId * 0.5 + uField * 0.25;
    col = max(col + uDotCrawl * chromaEdge * cos(6.2831853 * phase), vec3(0.0));

    // На диагональных ступеньках есть перепад в обоих направлениях.
    // Смешиваем только угловой пиксель. У прямой линии и мелкой фактуры
    // сохраняем исходную резкость, второго прохода по кадру нет.
    if(uFine.y>0.) {
      vec2 dy=vec2(0.,uTexel.y), dx=vec2(uTexel.x,0.);
      vec3 top=texture2D(tDiffuse,uv+dy).rgb, bot=texture2D(tDiffuse,uv-dy).rgb;
      vec3 lft=texture2D(tDiffuse,uv-dx).rgb, rgt=texture2D(tDiffuse,uv+dx).rgb;
      vec2 edge=abs(vec2(dot(lft-rgt,LUMA),dot(top-bot,LUMA)));
      float corner=min(edge.x,edge.y)/max(.03,currentY);
      col=mix(col,.25*(lft+rgt+top+bot),.29*uFine.y*smoothstep(.17,.7,corner));
    }

    // Halation: свет от ярких мест растекается в стекле экрана. Ореол чуть
    // теплее источника — так ведёт себя люминофор. Считается ДО тонмаппинга:
    // после него лампе уже нечем светиться, она сжата в единицу.
    if(uLens.w>.0) col=telephoto(uv,col);
    col += texture2D(tBloom, uv).rgb * uBloom * vec3(1.06, 1.0, 0.92);

    // Экспозиция и сведение HDR в диапазон экрана.
    col = mist(col,uv);
    if(uBead.w>0.) col=wetLens(col,uv);
    col = tonemapNeutral(col * uExposure * uIris);

    // ================= ДИСПЛЕЙНОЕ ПРОСТРАНСТВО =================
    // С этой строки 0.5 — это настоящий средний серый, и весь грейдинг ниже
    // наконец означает то, что написано в его названии.
    col = pow(max(col, vec3(0.0)), vec3(1.0 / uGamma));

    // Насыщенность и оттенок канала. Ручки корпуса (uGain/uColorKnob) —
    // множители ПОВЕРХ пресета: пресет задаёт характер канала, ручка правит
    // его под свою комнату, ровно как на настоящем телевизоре.
    float luma = dot(col, LUMA);
    col = mix(vec3(luma), col, uSaturation * uColorKnob * uGrade.x) * uTint * uBrightness * uGain;

    // Контраст вокруг средних тонов: главный рычаг «сочности»
    col = (col - 0.5) * uContrast * uContrastKnob * uGrade.y + 0.5;

    // Подъём ТЁМНЫХ УЧАСТКОВ. uLift поднимает весь кадр (свечение стекла),
    // а это — только тени: полутени игроков и дальние углы перестают быть
    // чёрными дырами, света при этом не трогаются вовсе.
    float dk = 1.0 - smoothstep(0.0, 0.44, dot(col, LUMA));
    col += uToe * mix(.47,1.,uGrade.w) * dk * vec3(0.84, 0.92, 1.12);   // и уводит их в стадионную синеву

    // Разделение тонов: света уходят в тёплый, тени — в синеву стадионной ночи
    float l2 = clamp(dot(col, LUMA), 0.0, 1.0);
    float hi = smoothstep(0.28, 0.92, l2);
    float split = uWarmth * uGrade.z;
    vec3 warm = vec3(1.0 + split * 0.5, 1.0, 1.0 - split * 0.42);
    vec3 cool = vec3(1.0 - split * 0.30, 1.0 - split * 0.08, 1.0 + split * 0.44);
    col *= mix(cool, warm, hi);

    // Полосы развёртки — структура самого экрана, поэтому ПОСЛЕ грейдинга
    float s = sin(uv.y * uScanRes * 3.14159);
    col *= 1.0 - uScanline * s * s;

    // Зерно
    col += (rand(uv * uGrainRes + vec2(uTime * 60.0)) - 0.5) * uNoise;

    // Виньетка по углам
    float vig = 1.0 - uVignette * uGrade.w * dot(cc, cc) * 0.7;
    col *= vig;

    // Подъём чёрного: стекло кинескопа всегда чуть светится и отражает комнату
    col = max(col, vec3(0.0)) * (1.0 - uLift) + vec3(uLift * 0.85, uLift * 0.88, uLift);

    // Матовая рамка: у переписанного с эфира куска всегда есть чёрное поле по
    // краям — оно и есть первый признак «это запись, а не игра». Толщина
    // задана в долях ВЫСОТЫ, по горизонтали делится на аспект, иначе рамка
    // выходит разной толщины сверху и сбоку.
    if (uMatte > 0.0) {
      vec2 d = min(vUv, 1.0 - vUv) - vec2(uMatte / uAspect, uMatte);
      col *= smoothstep(0.0, 0.0025, min(d.x, d.y));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Общая заготовка микропрохода: полноэкранный треугольник-квад + материал
function makeQuad(material) {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  return scene;
}

export class CRTPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.iris = new PitchIris();
    this.lensRain = new LensRain();
    this.height = CONFIG.render.targetHeight;
    this.size = new THREE.Vector2(320, 240);

    // HDR-буфер сцены. Половинная точность даёт две вещи, без которых ТВ-режим
    // не может не портить картинку:
    //   1) яркости ВЫШЕ единицы — лампам, файерам и бликам есть куда светить,
    //      и тонмаппинг сводит их мягко, а не срезает в плоское белое;
    //   2) тени без бандинга — в 8 битах ЛИНЕЙНОЙ шкалы соседние коды 1/255
    //      расходятся в дисплейном пространстве на 6%, и дымка над газоном
    //      расслаивалась кольцами.
    // Если железо не тянет — падаем на прежний байтовый буфер, всё остальное
    // продолжает работать.
    const gl = renderer.getContext();
    const canHDR = CONFIG.render.hdr !== false && !!(
      gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float')
    );
    this.hdr = canHDR;
    const sceneOpts = {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: true,
      type: canHDR ? THREE.HalfFloatType : THREE.UnsignedByteType,
    };

    // Пинг-понг: сцена пишется по очереди в два буфера, и второй в этот
    // момент держит ПРЕДЫДУЩИЙ кадр. Так послесвечение и чересстрочность
    // достаются нам без единого лишнего полноэкранного прохода — только
    // одна лишняя выборка в главном шейдере.
    this.targets = [
      new THREE.WebGLRenderTarget(320, 240, sceneOpts),
      new THREE.WebGLRenderTarget(320, 240, { ...sceneOpts }),
    ];
    // Одни и те же 24 бита глубины и 8 бит маски для объектива и теней.
    for (const target of this.targets) {
      const depth=new THREE.DepthTexture(320,240,THREE.UnsignedInt248Type);
      depth.format=THREE.DepthStencilFormat;
      target.depthTexture=depth;
    }
    this.ping = 0;
    this.target = this.targets[0];   // текущий буфер сцены (для отладки и замеров)

    // Буферы halation: живут на 1/downscale от главного. Фильтр линейный —
    // размытие обязано «размазывать», а не тиражировать пиксели.
    const rtOpts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      type: canHDR ? THREE.HalfFloatType : THREE.UnsignedByteType,
    };
    this.bloomA = new THREE.WebGLRenderTarget(80, 60, rtOpts);
    this.bloomB = new THREE.WebGLRenderTarget(80, 60, { ...rtOpts });
    // Значение по умолчанию под стартовые 80×60: render() до первого resize()
    // не должен падать на undefined (отладочные стенды рендерят без ресайза).
    this._bloomTexel = new THREE.Vector2(1 / 80, 1 / 60);

    const B = CONFIG.render.bloom;
    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: {
        tDiffuse: { value: this.targets[0].texture },
        uTexel: { value: new THREE.Vector2(1 / 320, 1 / 240) },
        uThreshold: { value: B.threshold },
        uKnee: { value: B.knee },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uDir: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
    });

    const R = CONFIG.render;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tDiffuse: { value: this.targets[0].texture },
        tPrev: { value: this.targets[1].texture },
        tBloom: { value: this.bloomA.texture },
        uTime: { value: 0 },
        uField: { value: 0 },
        uTexel: { value: new THREE.Vector2(1 / 320, 1 / 240) },
        uFine: { value: new THREE.Vector2(1,0) },
        uAspect: { value: 16 / 9 },
        uScanRes: { value: R.scanLines },
        uGrainRes: { value: R.grainRes },
        uCurvature: { value: 0.1 },
        uOverscan: { value: R.overscan },
        ...airRig,
        uToWorld: {value:new THREE.Matrix4()},
        uEye: {value:new THREE.Vector3()},
        uIris: { value: 1 },
        uBead: { value:this.lensRain.head },
        uTrack: { value:this.lensRain.track },
        uGrade: { value:new THREE.Vector4(1,1,1,1) },
        tDepth: { value:this.targets[0].depthTexture },
        uLens: { value:new THREE.Vector4() },
        uTele: { value:1 },
        uExposure: { value: R.exposure },
        uGamma: { value: R.gamma },
        uChroma: { value: 2.6 },
        uChromaLag: { value: 1.1 },
        uDetail: { value: 0.3 },
        uDotCrawl: { value: 0.03 },
        uPersist: { value: 0.2 },
        uInterlace: { value: 0.12 },
        uHistory: { value: 0 },
        uScanline: { value: 0.3 },
        uNoise: { value: 0.05 },
        uSaturation: { value: 1.0 },
        uBrightness: { value: 1.0 },
        uTint: { value: new THREE.Vector3(1, 1, 1) },
        uVignette: { value: 0.35 },
        uJitter: { value: 0 },
        uBloom: { value: B.enabled ? B.strength : 0 },
        uContrast: { value: 1.0 },
        uLift: { value: 0.0 },
        uToe: { value: 0.0 },
        uWarmth: { value: 0.0 },
        uMatte: { value: 0.0 },
        // Ручки корпуса ТВ: нейтраль = 1.0, пресет их не трогает
        uGain: { value: 1.0 },
        uContrastKnob: { value: 1.0 },
        uColorKnob: { value: 1.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.brightScene = makeQuad(this.brightMat);
    this.blurScene = makeQuad(this.blurMat);
    this.quadScene = makeQuad(this.material);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);


    this._preset = null;
    // Сколько ближайших кадров рисовать БЕЗ буфера истории. Два, а не один:
    // после склейки истории нет ни у текущего кадра, ни у следующего, который
    // прочитает буфер, заполненный ещё старым планом.
    this._cut = 2;
  }

  // Склейка: следующий кадр рисуется без послесвечения. Зовётся на смене
  // ракурса повтора, старте празднования и любом прыжке камеры (main.js ловит
  // их сам по смещению) — иначе старый план тянется через новый наплывом.
  // Смена разрешения тоже склейка: setSize уничтожает буферы, и в них до
  // первой отрисовки лежит мусор.
  cut() { this._cut = 2; }

  // Пересчитать размер внутреннего рендера под аспект окна
  resize(width,height,size=pictureSize(width,height,{height:this.height})) {
    const {w,h}=size;
    // Если на планшете не хватило времени на полный кадр, считаем
    // телевизионный сигнал в прежнем размере стекла. На родную сетку
    // дисплея переносим уже готовое изображение, без второго грейдинга.
    this.scaleSignal=size.outH>h && h>=CONFIG.render.normal;
    if(this.scaleSignal) {
      const scale=Math.min(1,h/height);
      const x=Math.max(1,Math.round(width*scale)), y=Math.max(1,Math.round(height*scale));
      if(!this.signal) {
        this.signal=new THREE.WebGLRenderTarget(x,y,{depthBuffer:false});
        this.screenScene=makeQuad(new THREE.ShaderMaterial({
          uniforms:{picture:{value:this.signal.texture}},vertexShader:VERT,
          fragmentShader:`uniform sampler2D picture;
            varying vec2 vUv;
            void main(){gl_FragColor=texture2D(picture,vUv);}`,
          depthTest:false,depthWrite:false,
        }));
      } else this.signal.setSize(x,y);
    } else this.signal?.dispose();
    if(w===this.size.x && h===this.size.y && this.height===h)return;
    this.height=CONFIG.render.targetHeight=h;
    this.size.set(w, h);

    // Ступеньки PS1 держим только на низких разрешениях. На 720p+ NEAREST
    // при апскейле в некратное разрешение даёт рваные строки, и полосы
    // развёртки начинают «дышать» при движении камеры.
    // Менять фильтр можно ТОЛЬКО сразу после setSize: он уже уничтожил старый
    // буфер, и текстура создастся заново с новыми параметрами. Ставить
    // needsUpdate на текстуру рендер-таргета нельзя — three попробует залить
    // её как обычную картинку и порвёт привязку к фреймбуферу.
    const filter = h > 480 ? THREE.LinearFilter : THREE.NearestFilter;
    for (const t of this.targets) {
      t.setSize(w, h);
      t.texture.magFilter = filter;
      t.texture.minFilter = filter;
    }

    const u = this.material.uniforms;
    u.uTexel.value.set(1 / w, 1 / h);
    u.uAspect.value = w / h;
    this._signal();
    this.brightMat.uniforms.uTexel.value.set(1 / w, 1 / h);

    const k = Math.max(2, CONFIG.render.bloom.downscale);
    const bw = Math.max(8, Math.round(w / k));
    const bh = Math.max(8, Math.round(h / k));
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
    this._bloomTexel = new THREE.Vector2(1 / bw, 1 / bh);
    this.cut();   // setSize уничтожил буферы: в истории сейчас мусор
  }

  _signal() {
    const u=this.material.uniforms,p=this._preset;
    const {pitch,amount}=signalDetail(this.height,p?.id);
    const rgb=p?.id==='rgb';
    u.uFine.value.set(pitch,amount);
    u.uChroma.value=THREE.MathUtils.lerp(p?.chroma??CONFIG.render.chroma,rgb?1.19:2.6,amount);
    u.uChromaLag.value=THREE.MathUtils.lerp(p?.chromaLag??CONFIG.render.chromaLag,rgb ? .06 : .8,amount);
  }

  // Применить ТВ-пресет (объект из data/tv-presets.json).
  // Все поля необязательные: пресет без нового поля берёт значение по
  // умолчанию из CONFIG.render и выглядит как раньше.
  setPreset(p) {
    this._preset = p;
    const u = this.material.uniforms;
    const B = CONFIG.render.bloom;
    const R = CONFIG.render;
    u.uCurvature.value = p.curvature ?? 0;
    u.uScanline.value = p.scanline ?? 0;
    u.uNoise.value = p.noise ?? 0;
    u.uSaturation.value = p.saturation ?? 1;
    u.uBrightness.value = p.brightness ?? 1;
    u.uVignette.value = p.vignette ?? 0;
    u.uJitter.value = p.jitter ?? 0;
    const t = p.tint || [1, 1, 1];
    u.uTint.value.set(t[0], t[1], t[2]);
    u.uBloom.value = B.enabled ? (p.bloom ?? B.strength) : 0;
    u.uContrast.value = p.contrast ?? 1.0;
    u.uLift.value = p.lift ?? 0.0;
    u.uToe.value = p.toe ?? 0.0;
    u.uWarmth.value = p.warmth ?? 0.0;
    // Экспозиция канала — множитель к общей: «канал» может быть посветлее
    // или потемнее, но общая точка съёмки задана один раз в CONFIG.
    u.uExposure.value = R.exposure * (p.exposure ?? 1.0);
    u.uGamma.value = p.gamma ?? R.gamma;
    this._signal();
    u.uDetail.value = p.detail ?? R.detail;
    u.uDotCrawl.value = p.dotCrawl ?? 0.0;
    u.uPersist.value = p.persist ?? R.persist;
    u.uInterlace.value = p.interlace ?? R.interlace;
    u.uMatte.value = p.matte ?? 0.0;
  }

  // Живые ручки корпуса телевизора. Множители ПОВЕРХ пресета: смена канала
  // их не сбрасывает, как и на настоящем ТВ.
  setKnobs({ gain, contrast, color } = {}) {
    const u = this.material.uniforms;
    if (gain !== undefined) u.uGain.value = gain;
    if (contrast !== undefined) u.uContrastKnob.value = contrast;
    if (color !== undefined) u.uColorKnob.value = color;
  }

  // Три микропрохода на 1/downscale: яркая часть → размытие по X → по Y.
  // Результат остаётся в bloomA, откуда его читает главный проход.
  _renderBloom() {
    const B = CONFIG.render.bloom;
    if (!B.enabled || this.material.uniforms.uBloom.value <= 0) return;
    const r = this.renderer;
    const t = this._bloomTexel;

    r.setRenderTarget(this.bloomA);
    r.render(this.brightScene, this.quadCam);

    this.blurMat.uniforms.tDiffuse.value = this.bloomA.texture;
    this.blurMat.uniforms.uDir.value.set(t.x * B.radius, 0);
    r.setRenderTarget(this.bloomB);
    r.render(this.blurScene, this.quadCam);

    this.blurMat.uniforms.tDiffuse.value = this.bloomB.texture;
    this.blurMat.uniforms.uDir.value.set(0, t.y * B.radius);
    r.setRenderTarget(this.bloomA);
    r.render(this.blurScene, this.quadCam);
  }

  render(scene, camera, time, focus = 0, ball = null) {
    const cur = this.targets[this.ping];
    const prev = this.targets[1 - this.ping];
    this.target = cur;

    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uToWorld.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    if(scene.userData.light?.profile) u.uGrade.value.fromArray(scene.userData.light.grade ?? scene.userData.light.profile.grade);
    // На 120 Гц новая пара полей не возникает дважды за 1/60 секунды.
    const dt = this._lastTime == null ? 0 : time - this._lastTime;
    this._lastTime = time;
    const {light,pitchTexture,rain}=scene.userData;
    // У повторов и перебивок свои камеры. Пауза останавливает часы поля.
    const live=ball && !focus && CONFIG.weather.wet && rain?.lensStart!=null;
    this.lensRain.update(live ? rain.clock.value-rain.lensStart : -1,u.uAspect.value);
    // Повтор можно листать в обе стороны. Свет его кадра определяется
    // показанным ракурсом, в игре даём камере время на адаптацию.
    const cut=this._cut>0 || focus>0 || dt<0;
    u.uIris.value=(light?.exposure ?? 1)*this.iris.update(camera,light,ball,dt,cut);
    pitchTexture?.userData.pan(camera,this.size,cut?0:dt);
    if (dt > 0) {
      this._fieldClock = (this._fieldClock || 0) + Math.min(1, dt * 60);
      u.uField.value = Math.floor(this._fieldClock + 1e-5) % 2;
    }
    const lens=CONFIG.render.lens;
    // Длиннофокусная камера на бровке даёт крупный план и с сорока
    // метров. Плоскость фокуса остаётся на настоящем расстоянии.
    const close=focus*Math.min(1,Math.tan(camera.fov*Math.PI/360)/.265);
    const open=focus>0 && this.height>=lens.minimum
      ? 1-THREE.MathUtils.smoothstep(close,lens.start,lens.end) : 0;
    u.tDepth.value=cur.depthTexture;
    u.uTele.value=Math.min(3.4,Math.max(1,focus/17));
    u.uLens.value.set(camera.near,camera.far,focus,lens.radius*open);
    u.tDiffuse.value = cur.texture;
    u.tPrev.value = prev.texture;
    // Люминофор затухает по часам. При редких кадрах старая фигура
    // отстоит от новой уже на десятки пикселей.
    u.uHistory.value = this._cut > 0 || dt < 0 ? 0 : Math.exp(-Math.max(0, dt * 60 - 1) * .97);
    if (this._cut > 0) this._cut--;
    this.brightMat.uniforms.tDiffuse.value = cur.texture;

    this.renderer.setRenderTarget(cur);
    this.renderer.render(scene, camera);
    this._renderBloom();
    this.renderer.setRenderTarget(this.scaleSignal?this.signal:null);
    this.renderer.render(this.quadScene, this.quadCam);
    if(this.scaleSignal) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.screenScene,this.quadCam);
    }

    this.ping ^= 1;
  }
}
