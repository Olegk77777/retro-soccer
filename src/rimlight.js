import { surfaceLight } from './stadium-light.js';
import { eyeShader } from './gaze.js';
import { sleeveShader } from './sleeves.js';
// Контровой свет от мачт: светящаяся кайма по плечам, макушке и краю бедра
// у фигуры, между которой и камерой оказалась дальняя лампа.
//
// ЗАЧЕМ. Модели у нас гранёные и небогатые, и объём им даёт не детализация, а
// свет. Контровик отрывает фигуру от тёмной трибуны и рисует её границу —
// ровно тот приём, на котором держится читаемость персонажей в RDR 2 (разбор:
// База-знаний/Исследования/18-Свет-и-атмосфера.md §1.2, §3.2).
//
// СВЕТ, А НЕ ОБВОДКА — главное различие, которое нельзя терять.
// Мультяшный контур получается, когда яркость зависит ТОЛЬКО от угла между
// нормалью и камерой: тогда светится весь силуэт по кругу и всегда. У нас в
// формулу входит ещё и лампа, причём дважды: грань должна быть повёрнута К
// НЕЙ (ndl), и сама лампа должна стоять ЗА объектом относительно камеры (back).
// Поэтому кайма живёт на одной-двух сторонах, переезжает при развороте игрока
// и гаснет, когда он бежит лицом к камере под ближней мачтой. Френель здесь не
// самостоятельное слагаемое, а ВЕС при вкладе реального источника — приём из
// доклада Valve про шейдинг в Source: выключил лампу, и кайма исчезла.
//
// ЗАМЕР, НА КОТОРОМ ВСЁ ДЕРЖИТСЯ (наша геометрия, игрок в центре поля).
// Мачты в (±68.5, 28.5, ±50), рабочая ТВ-камера в (0, 27, 55). Множитель
// «лампа за спиной» -dot(L,V): у ОБЕИХ дальних мачт 0.379, у обеих ближних 0.
// Отсюда два следствия, оба обязательные:
//   1) веса мачт РАЗНЫЕ (CONFIG.atmosphere.light.weights) — при равных кайма
//      симметрична на обоих плечах, то есть является обводкой ПО ПОСТРОЕНИЮ;
//   2) степень при back не выше 1.5 — 0.379² = 0.144, эффект просто пропадёт.
//
// ГДЕ СЧИТАЕМ. В пространстве ВИДА, потому что там же считает весь Lambert:
// позиция фрагмента равна -vViewPosition, значит вектор на лампу берётся
// сложением, и ни одного нового varying не нужно. Мачты переводит в это
// пространство процессор — четыре умножения вектора на матрицу за кадр на всю
// сцену, а не на игрока.
//
// ВРЕЗКА — сразу после <lights_fragment_end>: там уже посчитаны normal,
// vViewPosition и diffuseColor, но ещё не собран outgoingLight и НЕ ПРИМЕНЁН
// ТУМАН. Последнее важно: кайма обязана добавляться ДО тумана, тогда дальний
// игрок теряет её в дымке сам собой. Вставка после <fog_fragment> дала бы
// игроков, светящихся сквозь дымку, — видно только на дальней бровке, в
// отладке пропускается легко.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { mastPositions } from './atmosphere.js';

// ОДИН объект юниформов на все материалы сцены.
// Личных чисел в контровике нет вообще: сила, резкость и цвет общие, а разница
// между формой, кожей и железом задаётся одним множителем uRimScale, который
// живёт в userData материала. Благодаря этому текст патча у всех совпадает,
// и число шейдерных программ не растёт.
export const rimRig = {
  uRimSun: { value: new THREE.Vector4(0,1,0,.89) },
  uRimMast: { value: [
    new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(),
  ] },
  uRimW: { value: [1, 1, 1, 1] },
  uRimColor: { value: new THREE.Color(0xfff2d0) },
  // x — сила, y — степень френеля, z — степень «лампа за спиной», w — доля альбедо
  uRim: { value: new THREE.Vector4(0.9, 2.8, 1.2, 0.35) },
  uRimMax: { value: 1.0 },
};

const _masts = [], _ray=new THREE.Vector3();

/** Читает CONFIG в юниформы. Зовётся один раз при сборке сцены. */
export function initRim() {
  const R = CONFIG.atmosphere.rim;
  const L = CONFIG.atmosphere.light;
  rimRig.uRim.value.set(R.enabled ? R.strength : 0, R.power, R.back, R.tint);
  rimRig.uRimMax.value = R.max;
  rimRig.uRimColor.value.set(R.color ?? L.mastColor);
  const w = L.weights;
  for (let i = 0; i < 4; i++) rimRig.uRimW.value[i] = w[i] ?? 1;
  _masts.length = 0;
  for (const m of mastPositions()) _masts.push(new THREE.Vector3(m.x, m.y, m.z));
}

/**
 * Раз в кадр, ПОСЛЕ camera.lookAt: переводим мачты в пространство вида.
 * Четыре вектора на всю сцену — не на игрока.
 */
export function updateRim(camera,sun=null) {
  if (!_masts.length) return;
  const inv = camera.matrixWorldInverse;
  if(sun) {
    _ray.set(sun.x,sun.y,sun.z).transformDirection(inv);
    const u=rimRig.uRimSun.value;
    u.set(_ray.x,_ray.y,_ray.z,u.w);
  }
  for (let i = 0; i < 4; i++) rimRig.uRimMast.value[i].copy(_masts[i]).applyMatrix4(inv);
}

const RIM_PARS = /* glsl */`
  uniform vec4  uRimSun;         // направление солнца и сила блика
  uniform vec3  uRimMast[ 4 ];   // мачты в пространстве вида
  uniform float uRimW[ 4 ];      // веса мачт (ОБЩИЕ со светом и с тенями)
  uniform vec3  uRimColor;
  uniform vec4  uRim;            // сила, степень френеля, степень back, доля альбедо
  uniform float uReflection;
  uniform vec2 uSkin;
  uniform float uRimMax;
  uniform float uRimScale;       // множитель материала: форма 1, кожа 0.7, железо 0.6
`;

// Считаем ПОСЛЕ <lights_fragment_end> и пользуемся тем, что там уже готово:
// geometryNormal (= normal) и geometryViewDir (= normalize(vViewPosition), с
// корректной веткой для ортокамеры) объявлены в <lights_fragment_begin>. Своя
// нормализация была бы лишней работой на каждый фрагмент.
// Прибавляем в reflectedLight.directDiffuse, а НЕ в outgoingLight: последняя
// собирается ниже по тексту и в этой точке ещё не существует. Заодно это и
// правильнее по смыслу — контровик прямой свет, а <aomap_fragment> трогает
// только НЕПРЯМОЙ (правило «затенение окружающим светом не умножает прямой»).
const RIM_BODY = /* glsl */`
  if ( uRim.x * uRimScale > 0.0 ) {
    vec2 response=uSkin;
    #ifdef LONG_SLEEVES
      if(covered) response=vec2(0.,1.);
    #endif
    float gloss=1.;
    #ifdef FACE_DETAIL
      gloss=vFace.w<-.5 ? 0. : clamp(.11+1.38*faceTexel.a,.13,1.26);
      response.y*=.73;
      response*=1.-max(eye,inner);
    #endif
    // Френель: чем сильнее грань отвернулась от камеры, тем ближе она к силуэту.
    // Здесь он только ВЕС, самостоятельного свечения не даёт.
    float rimEdge = pow( 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 ), uRim.y );
    float rimSum = 0.0;
    float spec = 0.0;
    #ifdef FACE_DETAIL
      float skinSheen=0.;
      float scatter=0.;
    #endif
    float bounce = 0.0;
    // Один солнечный луч и четыре мачты. В сумерках на одном плече
    // видны оба источника, а в тени крыши остаются только лампы.
    for (int i=0;i<5;i++) {
      if(i>0 && uFlood<=0.) break;
      int mast=max(0,i-1);
      float weight=i==0 ? uRimSun.w*solarKey : uRimW[mast]*uFlood;
      if(weight<=0.) continue;
      vec3 rimL=i==0 ? uRimSun.xyz : normalize(uRimMast[mast]+vViewPosition);
      float rimN = max( dot( geometryNormal, rimL ), 0.0 );        // грань повёрнута К лампе
      float rimB = clamp( -dot( rimL, geometryViewDir ), 0.0, 1.0 ); // лампа ЗА объектом
      // Широкий блик от той же лампы на мокрой форме и коже.
      vec3 h = normalize(rimL + geometryViewDir);
      float reflection=pow(max(0.,dot(geometryNormal,h)),22.+12.*response.x);
      spec += weight*rimN*reflection;
      #ifdef FACE_DETAIL
        // Матовый блик и более узкий отблеск влажной кожи идут
        // от одного источника. В тени трибуны гаснут одновременно.
        skinSheen+=weight*rimN*reflection*reflection*reflection;
        scatter+=weight*max(0.,.56-abs(dot(geometryNormal,rimL)+.06));
      #endif
      bounce += weight*max(0.,.49+dot(geometryNormal,rimL))*.33;
      rimSum += weight * rimN * pow( rimB, uRim.z );
    }
    reflectedLight.directDiffuse += (vec3(uReflection)+response.x*vec3(1.,.73,.57)) *
      bounce*diffuseColor.rgb + uReflection*response.y*spec*gloss*mix(vec3(.32),diffuseColor.rgb,.42);
    if (uWet>.5) {
      float bead=(.047+.19*response.y)*spec*gloss;
      reflectedLight.directDiffuse*=.88;
      reflectedLight.directDiffuse+=vec3(.74,.9,1.)*(bead+.026*rimEdge*gloss);
    }
    #ifdef FACE_DETAIL
      float sheen=gloss*close*(1.-max(eye,inner))*(1.-.75*socket);
      float damp=.72*uAct.w+.25*smoothstep(.0009,.005,uExpression.x);
      reflectedLight.directDiffuse+=vec3(.94,.97,1.)*sheen*(.036*spec+
        (.23+.13*damp)*skinSheen);
      #if NUM_POINT_LIGHTS > 0
        // В эфире полутон лица сжимается в ТВ-проходе. Стены чаши
        // возвращают рассеянный свет и в теневую сторону. Его направление
        // и цвет берём от реального неба и газона, сохраняя контактные тени.
        vec3 ambientSkin=sqrt(max(vec3(0.),reflectedLight.indirectDiffuse));
        float facingUp=inverseTransformDirection(geometryNormal,viewMatrix).y;
        float returnLight=.35+.65*smoothstep(-.76,.38,facingUp);
        returnLight*=close*(1.-max(eye,inner))*step(-.5,vFace.w);
        returnLight*=1.-smoothstep(.36,.70,diffuseColor.r);
        vec3 skyTint=mix(vec3(.175,.259,.304),vec3(.10,.191,.276),1.-uFlood);
        reflectedLight.indirectDiffuse+=ambientSkin*returnLight*skyTint;
      #endif
      // Красноватый полутон в тонкой коже уха и на крыльях носа.
      float temple=bell((abs(uv.x-.5)-.257)/.032)*bell((height-1.679)/.034);
      float wing=bell(arc+.84)*bell((height-1.655)/.009);
      reflectedLight.directDiffuse+=vec3(.115,.024,.014)*scatter*close*(temple+.47*wing);
    #endif
    // На коже остаётся широкое отражение неба, даже если солнце за спиной.
    // Оно сильнее видно на смуглой коже и исчезает на полностью чёрном цвете.
    if (response.x > .0 && uDay > .5) {
      vec3 base = sqrt(max(diffuseColor.rgb, vec3(0.)));
      vec3 n=inverseTransformDirection(geometryNormal,viewMatrix);
      float sky = clamp(n.y*.7+.5, .0, 1.);
      vec3 reflected=inverseTransformDirection(reflect(-geometryViewDir, geometryNormal),viewMatrix);
      float skySpec=pow(max(0.,reflected.y+.04),3.);
      // Открытый участок неба напротив солнца. При повороте головы
      // отражение скользит по скулам и гаснет под надбровными дугами.
      vec3 windowDir=normalize(vec3(-uRoof.x,.47,-uRoof.y));
      float openSky=max(0.,dot(n,windowDir));
      float shine=pow(max(0.,dot(reflected,windowDir)),8.);
      #ifdef FACE_DETAIL
        float exposure=step(-.5,vFace.w)-.94*max(eye,inner)-.24*socket;
        exposure=max(.02,exposure);
      #else
        float exposure=1.;
      #endif
      reflectedLight.indirectDiffuse += (1.-uFlood)*exposure*((.041+.19*sky) * base * vec3(.97,.94,1.05)
        + (.075*skySpec+.061*shine)*gloss*vec3(.85,.91,1.)
        + .19*openSky*sky*base*vec3(1.24,.91,.86));
    }
    rimSum = min( rimSum * rimEdge * uRim.x * uRimScale, uRimMax );
    #ifdef FACE_DETAIL
      rimSum*=step(-.5,vFace.w)*(1.-.96*max(eye,inner))*(1.-.79*socket)*(1.-.87*ear);
    #endif
    // Кайма НЕ белая: цвет лампы плюс доля собственного цвета ткани. Чистый
    // белый на тёмной форме читается неоном, а двадцать две белые обводки
    // превращают кадр в комикс.
    reflectedLight.directDiffuse += rimSum * uRimColor * mix( vec3( 1.0 ), diffuseColor.rgb, uRim.w );
  }
`;

/**
 * Дописывает контровик в уже разобранный шейдер. Зовётся ИЗНУТРИ функции
 * onBeforeCompile — своей у материала может быть только одна (см. addRim).
 */
export function injectRim(shader, scale, skin=false) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + RIM_PARS)
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + RIM_BODY);
  surfaceLight(shader,'player');
  Object.assign(shader.uniforms, rimRig);
  shader.uniforms.uRimScale = { value: scale };
  const R = CONFIG.atmosphere.rim;
  shader.uniforms.uSkin = { value: new THREE.Vector2(skin ? R.skinBounce : 0, skin ? R.skinGloss : 1) };
}

// Одна ССЫЛКА на все материалы без других патчей. Отдельная стрелочная функция
// на каждый материал дала бы разный текст, а значит и разные программы.
function patchRimOnly(shader) {
  injectRim(shader, this.userData.rimScale ?? 1, this.name === 'head' || this.name === 'skin');
  if (this.userData.gaze) eyeShader(shader,this);
  if (this.userData.sleeve) sleeveShader(shader,this);
}

/**
 * Вешает контровик на материал.
 *
 * ГЛАВНАЯ ГРАБЛЯ. onBeforeCompile у материала РОВНО ОДИН, и у формы он уже
 * занят ветром ткани (src/cloth.js). Второе присваивание молча выключит
 * первое — без ошибки в консоли. Поэтому материалы с уже занятым слотом
 * дописывают вызов injectRim ВНУТРЬ своей функции, а сюда не приходят.
 *
 * Ключ кэша программ у three.js по умолчанию — ТЕКСТ функции onBeforeCompile
 * (Material.customProgramCacheKey в vendor/three.core.js). Здесь ссылка одна на
 * всех, поэтому ключ совпадает и число программ не растёт. Проверка приёмки:
 * renderer.info.programs.length до и после правки одинаков.
 *
 * @param mat   материал (MeshLambertMaterial — Basic контровик не поддерживает,
 *              у него нет ни нормали, ни vViewPosition)
 * @param scale множитель силы для этого вида поверхности
 */
export function addRim(mat, scale = 1) {
  if (!mat || !mat.isMeshLambertMaterial) return mat;
  mat.userData.rimScale = scale;
  mat.onBeforeCompile = patchRimOnly;
  return mat;
}
