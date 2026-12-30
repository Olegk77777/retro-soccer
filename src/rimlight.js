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
  uniform vec2 uSkin, uFinish; // глянец эмали и матовая ладонь перчатки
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
    #ifdef LONG_SLEEVES
      gloss*=1.+nailLight*skinClose;
    #endif
    #ifdef FACE_DETAIL
      gloss=vFace.w<-.5 ? 0. : clamp(.11+1.38*faceTexel.a,.13,1.26);
      response.y*=.73;
      response*=1.-max(eye,inner);
    #endif
    // Френель: чем сильнее грань отвернулась от камеры, тем ближе она к силуэту.
    // Здесь он только ВЕС, самостоятельного свечения не даёт.
    float rimEdge = pow( 1.0 - clamp( dot( geometryNormal, geometryViewDir ), 0.0, 1.0 ), uRim.y );
    // Главный блик разный у кожи, впитывающей ткани и окрашенной стали.
    // По умолчанию остаётся мягкий отсвет для флажков и мелких деталей.
    float focus=1.-smoothstep(6.,21.,length(vViewPosition));
    float skinMask=step(.01,response.x);
    float polished=uFinish.x+.33*uFinish.y;
    float cloth=0.;
    float film=(.13+skinMask*.32+.70*polished)*uWet;
    float soak=uWet*(.08+.023*skinMask+.10*uFinish.y);
    float grain=1.;
    #ifdef KIT_SURFACE
      polished=boot*(1.-.72*scuff);
      cloth=fabric;
      grain=weaveLight;
      film=uWet*(.095*sock+.37*fabric*dampCloth+.90*polished);
      soak=uWet*(.105*boot+.23*sock+.34*fabric*dampCloth);
    #endif
    #ifdef FACE_DETAIL
      film*=.92*gloss*(1.-max(eye,inner))*(1.-.72*socket);
      soak*=1.-max(eye,inner);
    #endif
    #ifdef HAIR_FIBRE
      film=.055*uWet;
      soak=.0;
    #endif
    float rimSum = 0.0;
    vec3 coat=vec3(0.);
    float hardness=1.+2.25*polished+film*(.82+2.72*polished);
    float satin=0.;
    #ifdef KIT_SURFACE
      // Ось петель трикотажа поворачивается вместе с рукавом и плечом.
      vec2 warpSlope=abs(vCut.x)>.22 && vCut.y>1. ? vec2(dFdx(vCut.x),dFdy(vCut.x)) :
        vec2(dFdx(vCut.y),dFdy(vCut.y));
      vec3 yarn=sy*warpSlope.x-sx*warpSlope.y;
      yarn*=inversesqrt(dot(yarn,yarn)+1.e-15);
    #endif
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
      float weight=i==0 ? uRimSun.w*solarKey : uRimW[mast]*uFlood*pools[mast];
      if(weight<=0.) continue;
      vec3 rimL=i==0 ? uRimSun.xyz : normalize(uRimMast[mast]+vViewPosition);
      float rimN = max( dot( geometryNormal, rimL ), 0.0 );        // грань повёрнута К лампе
      float rimB = clamp( -dot( rimL, geometryViewDir ), 0.0, 1.0 ); // лампа ЗА объектом
      // Широкий блик от той же лампы на мокрой форме и коже.
      vec3 h = normalize(rimL + geometryViewDir);
      float reflection=pow(max(0.,dot(geometryNormal,h)),22.+12.*response.x);
      spec += weight*rimN*reflection;
      if(focus>.0) {
        float clear=pow(reflection,hardness);
        vec3 hue=i==0 ? uRimColor : lampTint(mast);
        coat+=hue*weight*rimN*clear;
        #ifdef KIT_SURFACE
          float across=dot(yarn,h);
          satin+=weight*rimN*exp2(-10.*across*across)*sqrt(reflection);
        #endif
      }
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
    #ifdef LONG_SLEEVES
      if(!covered) reflectedLight.directDiffuse+=vec3(.94,.965,1.)*skinClose*
        (.057+.08*nailLight+.08*uWet)*spec;
    #endif
    #if NUM_POINT_LIGHTS > 0
      // Сначала влажное волокно поглощает часть рассеянного света.
      // Затем плёнка воды отражает небо и прямые источники поверх цвета.
      reflectedLight.directDiffuse*=1.-soak;
      reflectedLight.indirectDiffuse*=1.-soak;
      totalEmissiveRadiance*=1.-soak;
      if(focus>.0) {
        vec3 ray=inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix);
        float blur=clamp(.68-.44*polished-.21*film,.06,.82);
        vec3 sky=stadiumRadiance(vStadium,ray,blur);
        float facing=clamp(dot(geometryNormal,geometryViewDir),0.,1.);
        float grazes=pow(1.-facing,3.5);
        // Под навесом сверху по-прежнему светло. Чем ближе бровка,
        // тем сильнее видимая часть неба смещается к центру стадиона.
        vec3 worldN=inverseTransformDirection(geometryNormal,viewMatrix);
        vec3 skyAxis=normalize(vec3(-.019*vStadium.x,1.,-.024*vStadium.z)
          +.87*normalize(vec3(uRoof.x,.27,uRoof.y)));
        float facingSky=clamp(.46+.65*dot(worldN,skyAxis),0.,1.);
        float opening=pow(max(0.,dot(ray,skyAxis)),4.);
        float fill=focus*(1.-uFlood)*(.91-.64*solarKey);
        float surface=clamp(skinMask*.48+cloth+polished+uFinish.y*.45,.0,1.);
        float balance=.52+.73*facingSky+.14*worldN.y;
        reflectedLight.indirectDiffuse*=mix(1.,balance,fill*surface);
        // Широкий полосовой отблеск огибает шов. Мокрая ткань
        // в глубине складки поглощает больше света, чем на гребне.
        float velvet=cloth*(.16+.52*film)*grazes;
        float coatSky=opening*(.023*cloth+.084*film+.054*polished);
        reflectedLight.indirectDiffuse+=fill*grain*gloss*facingSky*
          (velvet*(.58+.42*diffuseColor.rgb)+coatSky)*vec3(.78,.89,1.);
        float wetGlint=film*(.095+.54*polished+.094*skinMask);
        float skyShare=.027*cloth+.062*polished+.049*film+grazes*(.16*film+.22*polished);
        #ifdef KIT_SURFACE
          vec3 yarnTint=mix(vec3(1.),diffuseColor.rgb,.45);
          reflectedLight.directDiffuse+=focus*fabric*yarnTint*grain*(.059+.085*film)*satin;
          reflectedLight.directDiffuse+=focus*max(0.,droplets.y-.30*droplets.x)*(.16+.42*sky);
          skyShare*=1.-.86*scuff;
        #endif
        #ifdef KIT_SURFACE
          // Скользящий свет под подошвой перекрывает трава.
          float seam=boot*focus*(1.-smoothstep(.012,.095,vStadium.y));
          reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(.44,.58,.39),seam);
          reflectedLight.directDiffuse*=1.-.39*seam;
          skyShare*=1.-.77*seam;
          coat*=1.-.70*seam;
        #endif
        float strength=focus*grain*gloss;
        reflectedLight.directDiffuse+=strength*coat*(.19*polished+wetGlint);
        reflectedLight.indirectDiffuse+=strength*sky*skyShare;
        if(uFinish.x>.5) {
          // Нижняя кромка эмали темнеет у стакана стойки.
          vec2 coord=vec2(vStadium.z+.67*vStadium.x,vStadium.y+.49*vStadium.x)*116.;
          vec3 bead=beads(coord,length(fwidth(coord)))*uWet;
          float line=pow(max(0.,dot(ray,skyAxis)),12.);
          float rust=1.-smoothstep(.018,.19,vStadium.y);
          reflectedLight.directDiffuse*=1.-.17*bead.z;
          reflectedLight.indirectDiffuse+=focus*(.11*line*(1.-uFlood)
            +max(0.,bead.y-.31*bead.x)*.43)*vec3(.78,.92,1.);
          reflectedLight.directDiffuse*=mix(vec3(1.),vec3(.64,.60,.53),rust*uWet);
          reflectedLight.indirectDiffuse+=focus*sky*.067;
        }
      }
    #endif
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
      // Мачта за головой не подсвечивает контур языка и зубов.
      rimSum*=step(-.5,vFace.w)*(1.-max(.96*eye,inner))*(1.-.79*socket)*(1.-.87*ear);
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
  shader.uniforms.uFinish = { value:new THREE.Vector2() };
  const R = CONFIG.atmosphere.rim;
  shader.uniforms.uSkin = { value: new THREE.Vector2(skin ? R.skinBounce : 0, skin ? R.skinGloss : 1) };
}

// Одна ССЫЛКА на все материалы без других патчей. Отдельная стрелочная функция
// на каждый материал дала бы разный текст, а значит и разные программы.
function patchRimOnly(shader) {
  injectRim(shader, this.userData.rimScale ?? 1, this.name === 'head' || this.name === 'skin');
  shader.uniforms.uFinish.value.set(this.userData.enamel?1:0,this.userData.latex?1:0);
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
