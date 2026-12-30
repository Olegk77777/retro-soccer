// Один движущийся рисунок на поле, людях и в конусах света. Расчёт в
// метрах стадиона, поэтому свет остаётся на месте при панораме камеры.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { lightSources } from './daylight.js';
import { sunRig, roofGLSL } from './canopy.js';
import { environmentGLSL, ballGLSL } from './material-light.js';
import { filmGLSL, loadRelief, waterRig } from './wet-grass.js';
import { chalkGLSL, mowerGLSL, turfGrain } from './turf.js';
import { airRig, airState } from './stadium-air.js';
import { sunlightTime } from './solar-cycle.js';
import { matchClimate, snowCover } from './conditions.js';
import { trackRig, snowGLSL } from './winter.js';
import { damageRig, marksGLSL } from './ground-marks.js';
import { LightScore } from './light-score.js';
import { floodRig, floodGLSL, buildFloodMap } from './floodlight.js';

// Волокна, наклон и плотность травы. Карта замыкается по обоим краям.
// Собственный генератор не вмешивается в случайный выбор передач.
function turf() {
  const n=512,map=turfGrain(n);
  const texture = new THREE.DataTexture(map, n, n, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

let blades;
export const lightRig = {
  ...sunRig,
  ...floodRig,
  uWet: { value:0 },
  uWetTime: {value:0},
  uSky:airRig.uSky,
  uWinter:airRig.uWinter,
  uAir:airRig.uAir,
  uDiffuse: {value:new THREE.Vector3(1,1,1)},
  uTurfDay: { value:new THREE.Vector3() },
  uTurfShade: { value:new THREE.Vector3() },
  uSector: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  uFire: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  uDrift: { value: new THREE.Vector3() },
  uReflection: { value: CONFIG.atmosphere.live.reflection },
  uFlashes: { value: new THREE.Vector4() },   // вспышки у четырёх сторон чаши
  uLamps: { value: 0 },                       // горят ли мачты, в непогоду и днём
};
export const windPattern = /* glsl */ `
  uniform vec3 uDrift;
  float cloud(vec2 p) {
    vec2 a=p*vec2(.083,.126)-uDrift.xy;
    float n=sin(a.x+.6*sin(a.y))*.55 + sin(dot(a,vec2(-.62,1.11)))*.30
          + sin(dot(a,vec2(1.85,1.36))+.92*sin(a.x))*.15;
    return (n*.5+.5)*uDrift.z;
  }
`;
const surface =
  roofGLSL + windPattern +
  /* glsl */ `
  uniform vec3 uTurfDay, uTurfShade, uDiffuse;
  uniform float uWet,uWetTime;
  uniform vec3 uWinter;
  uniform vec4 uFlashes;
  uniform float uLamps;
  uniform vec3 uSky[4];
  uniform vec4 uAir;
  uniform vec3 uSector[2], uFire[2];
  varying vec3 vStadium;
  vec3 spill(vec3 point) {
    vec3 light=vec3(0.);
    for(int i=0;i<2;i++){
      vec3 d=point-uSector[i];
      light+=uFire[i]*exp2(-dot(d,d)*.0028);
    }
    return light;
  }
`+floodGLSL+environmentGLSL+/* glsl */`
  // Прижатый ворс растягивает отражение вдоль своей оси. Влажные места
  // ловят полосы неба, стебли на границе покоса бликуют с разной стороны.
  float grassFlash(vec3 L,vec3 R,vec2 nap,float fibre) {
    vec3 offset=L-R;
    float along=dot(offset.xz,nap);
    float across=dot(offset.xz,vec2(nap.y,-nap.x));
    float d=3.7*along*along+7.6*across*across+5.8*offset.y*offset.y;
    float flash=exp2(-d);
    return flash*(.124+fibre*.136+flash*flash*flash*(.35+.47*fibre));
  }
  vec3 wetLight(vec3 point,float grain,float lean,vec2 nap,float water,float lay,float sunLight,vec4 lamp){
    vec3 V=normalize(cameraPosition-point);
    vec2 slope=vec2(grain*.19,lean*.26)+nap*(.083*lay+.026*grain);
    vec3 R=reflect(-V,normalize(vec3(slope.x,1.,slope.y)));
    float grazing=1.-clamp(V.y,0.,1.);
    float sheen=.21+.79*grazing*grazing;
    float fibre=clamp(.5+grain*1.49+lean*.49,.08,1.08);
    vec3 sky=stadiumRadiance(point,R,.74);
    vec3 light=sky*(.03+.075*fibre)+vec3(.004,.006,.008);
    if(uDay>.5){
      vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
      vec3 hue=mix(vec3(.96,.96,.95),vec3(1.,.75,.48),uAir.y);
      light+=hue*grassFlash(sun,R,nap,fibre)*sunLight*1.42;
    }
    if(uLamps>0.) {
      // Мокрое поле — тысячи маленьких зеркал с разным наклоном. От каждой
      // мачты к камере тянется рваная дорожка: узкое яркое ядро и широкая
      // слабая кайма. Вдоль взгляда она длиннее, чем поперёк.
      vec3 flood=vec3(.006,.010,.017);
      for(int i=0;i<4;i++){
        vec3 H=normalize(normalize(uFloods[i]-point)+V);
        vec2 s=H.xz/max(.12,H.y)-slope*.16;
        float r=dot(s,s), graze=1.-clamp(dot(V,H),0.,1.);
        float f=.05+.95*graze*graze*graze*graze*graze;
        flood+=uMastTint[i]*lamp[i]*f*(exp(-r*230.)*(2.+9.*fibre*fibre)
          +exp(-r*30.)*(.34+fibre)+exp(-r*6.)*.10)*(.34+.9*water)*2.6;
      }
      light+=flood*uLamps;
    }
    return light*sheen*(.19+water*1.44)*(.47+.76*fibre);
  }
  // Свет мачт на горизонтальной поверхности без травы. Дым перед
  // лампами медленно меняет его на несколько процентов.
  vec3 nightLight(vec2 p,vec4 lamp) {
    return (uNightFill+mastSum(lamp))*(1.-cloud(p)*.13);
  }
`;

// К уже занятому onBeforeCompile добавляем код изнутри (ветер формы,
// контровик и волна зрителей остаются на месте).
export function surfaceLight(shader, kind) {
  if(!floodRig.uFloodMap.value) buildFloodMap();
  Object.assign(shader.uniforms, lightRig);
  shader.vertexShader =
    'varying vec3 vStadium;\n' +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n vStadium=(modelMatrix*vec4(transformed,1.)).xyz;'
    );
  if(kind==='pitch'||kind==='apron') {
    shader.uniforms.uTurf = { value: (blades ??= turf()) };
    shader.fragmentShader='uniform sampler2D uTurf;\n'+shader.fragmentShader;
  }
  if (kind === 'pitch') {
    loadRelief();
    Object.assign(shader.uniforms,waterRig,trackRig,damageRig);
    shader.vertexShader='varying vec4 vWaterClip;\n'+shader.vertexShader.replace(
      '#include <project_vertex>','#include <project_vertex>\n vWaterClip=gl_Position;');
    const F=CONFIG.field;
    shader.uniforms.uLine={value:CONFIG.atmosphere.pitchTexture.line};
    shader.uniforms.uPitch={value:new THREE.Vector4(F.length/2,F.width/2,F.boxDepth,F.boxHalfWidth)};
    shader.uniforms.uBlades = { value: CONFIG.atmosphere.pitchTexture.grain };
    shader.fragmentShader = mowerGLSL+chalkGLSL+marksGLSL+filmGLSL+snowGLSL+'uniform float uBlades;\n' + shader.fragmentShader;
    // Длина и направление перемещения одной точки травы за выдержку.
    // Камера неподвижна — берём прежнюю область пикселя. При перебросе
    // мяча она удлиняется вдоль панорамы. Разметка рисуется отдельно.
    shader.fragmentShader=`
      uniform sampler2D uTraffic;
      uniform mat4 uOldView;
      uniform vec3 uShutter;
      vec4 fibreSample(sampler2D src,vec2 uv,mat2 beam){
        #ifdef GRASS_TIPS
          return texture2D(src,uv);
        #else
          if(uShutter.z==0.)return texture2D(src,uv);
          mat2 grads=mat2(dFdx(uv),dFdy(uv))*beam;
          return textureGrad(src,uv,grads[0],grads[1]);
        #endif
      }
    `+shader.fragmentShader.replace('#include <map_fragment>',`
      vec2 travel=vec2(0.);
      mat2 smear=mat2(1.);
      #ifdef GRASS_TIPS
        // Геометрия ближних стеблей исчезает до высоты общего плана.
        const float high=0.;
      #else
        float high=float(uMowing==0.)*smoothstep(4.8,13.,cameraPosition.y)*(1.-uWinter.x);
        if(uShutter.z>0.) {
          vec4 lastView=uOldView*vec4(vStadium,1.);
          travel=(vWaterClip.xy/max(.001,vWaterClip.w)-lastView.xy/max(.001,lastView.w))*uShutter.xy;
          travel*=uShutter.z*smoothstep(6.,15.,cameraPosition.y)*(1.-uWinter.x);
          float limit=max(.001,uShutter.y*.014);
          travel*=min(1.,limit/max(.001,length(travel)));
          smear+=outerProduct(travel,travel)/(1.+sqrt(1.+dot(travel,travel)));
        }
      #endif
      #ifdef USE_MAP
        diffuseColor*=fibreSample(map,vMapUv,smear);
      #endif
    `);
  }
  // Только прямой свет скрывается за крышей. Небо и отражение от газона
  // остаются даже на тёмной половине. Мяч сохраняет яркость на дальнем плане.
  if(kind==='ball') {
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      if(uWinter.x>.0)diffuseColor.rgb*=vec3(.93,.107,.021);`)
      .replace('#include <emissivemap_fragment>',`
      #include <emissivemap_fragment>
      if(uWinter.x>.0)totalEmissiveRadiance*=vec3(1.16,.129,.022);`);
  }
  if (kind==='player' || kind==='ball') {
    // В сумерках мачты и солнце работают вместе. Сохраняем вклад ламп
    // до расчёта направленного света, чтобы кровля не гасила прожекторы.
    // У каждой мачты на поле своё пятно, поэтому при беге меняется и
    // яркость фигуры, и сторона, с которой падает основной свет.
    const lamps='vec4 pools=mastPools(vStadium.xz);\n'+THREE.ShaderChunk.lights_fragment_begin
      .replace('getPointLightInfo( pointLight, geometryPosition, directLight );',
        'getPointLightInfo( pointLight, geometryPosition, directLight );\n directLight.color*=pools[ i ];')
      .replace('#if ( NUM_DIR_LIGHTS > 0 )', 'vec3 lamps=reflectedLight.directDiffuse, lampGlints=reflectedLight.directSpecular;\n#if ( NUM_DIR_LIGHTS > 0 )');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <lights_fragment_begin>',lamps+`
      float solarKey=uDay>.5 ? daylight(vStadium) : 0.;
      if (uDay>.5) {
        reflectedLight.directDiffuse=mix(lamps,reflectedLight.directDiffuse,solarKey);
        reflectedLight.directSpecular=mix(lampGlints,reflectedLight.directSpecular,solarKey);
        totalEmissiveRadiance*=mix(${kind==='ball' ? '.74' : '.16'},1.,uFlood);
      }
      irradiance*=mix(1.,.46+.54*dot(pools,vec4(.25)),uFlood);`);
  }
  const body = {
    crowd:`
      if(uDay>.5) {
        vec3 cloth=pow(max(outgoingLight,vec3(.0)),vec3(.85));
        vec3 seats=(cloth+vec3(.008,.009,.012))*mix(vec3(.32,.43,.63)*uDiffuse,vec3(1.22,1.09,.91),daylight(vStadium));
        outgoingLight=mix(seats,outgoingLight,uFlood);
      }
      float level=smoothstep(0.,15.,vStadium.y);
      if(uFlood>0.) {
        // Нижние ряды видны в отсвете поля и в краю луча от дальних мачт.
        // Верхний ярус освещают редкие светильники под карнизом.
        vec2 way=vec2(max(0.,abs(vStadium.x)-uBowlSize.x),abs(vStadium.z));
        vec3 inward=normalize(vec3(-sign(vStadium.x)*way.x,.42*length(way),-vStadium.z));
        vec3 wash=vec3(0.);
        for(int i=0;i<4;i++)
          wash+=uMastTint[i]*uMastLevel[i]*max(0.,dot(inward,normalize(uFloods[i]-vStadium)));
        float along=way.x>0. ? uBowlSize.x+58.*atan(way.x,way.y) : abs(vStadium.x);
        float lamp=.5+.5*cos(along*.4833);
        float under=smoothstep(4.,13.5,vStadium.y)*(.16+.84*lamp*lamp);
        vec3 night=vec3(.16,.19,.26)+wash*(.20+1.55*exp(-.17*max(0.,vStadium.y-1.2)))
          +vec3(1.12,.93,.68)*under*1.35;
        // Вспышки репортёров и зрителей на миг освещают соседей по сектору.
        vec4 side=vec4(max(0.,-inward.z),max(0.,inward.z),max(0.,-inward.x),max(0.,inward.x));
        night+=vec3(1.,.97,.93)*dot(side,uFlashes)*(1.4-level);
        outgoingLight*=mix(vec3(1.-.50*level),night,uFlood);
      } else outgoingLight*=1.-.50*level;
      vec2 sector=vec2(vStadium.x+vStadium.z*.74,vStadium.z-vStadium.x*.74);
      float local=texture2D(uCloudMap,sector*.012).r;
      outgoingLight*=.64+local*.64;
      outgoingLight+=spill(vStadium)*(.15+diffuseColor.rgb);`,
    crew:`
      if (vFogDepth<9.) discard;
      outgoingLight*=mix(mix(vec3(.42,.52,.71)*uDiffuse,vec3(1.23,1.14,.98),daylight(vStadium)),nightLight(vStadium.xz,mastPools(vStadium.xz)*uMastLevel)*vec3(.60,.585,.56),uFlood);
      outgoingLight+=spill(vStadium)*.28;`,
    print:`
      vec3 paint=mix(vec3(.31,.40,.57)*uDiffuse,vec3(1.04,.99,.90),daylight(vStadium));
      if(uFlood>0.) {
        // Щит вертикальный. Его освещают мачты с противоположной стороны.
        vec3 N=normalize(cross(dFdx(vStadium),dFdy(vStadium)));
        if(dot(N,cameraPosition-vStadium)<0.)N=-N;
        vec4 lamp=mastPools(vStadium.xz)*uMastLevel;
        vec3 night=uNightFill*.8;
        for(int i=0;i<4;i++)
          night+=uMastTint[i]*lamp[i]*max(0.,dot(N,normalize(uFloods[i]-vStadium)))*1.9;
        paint=mix(paint,night,uFlood);
      }
      outgoingLight*=paint;`,
    net:'diffuseColor.a*=daylight(vStadium);',
    ball:ballGLSL,
    player:`
      outgoingLight*=mix(1.,skyLight(vStadium),.72*(1.-solarKey));
      if(uDay>.5) {
        // Забежал под тень крыши — гаснет вместе с травой. Под сплошными
        // тучами прямого солнца нет, и делить поле на две части нечем.
        outgoingLight*=mix(mix(vec3(.54,.59,.71),vec3(1.),max(solarKey,1.-uFront.w)),vec3(1.),uFlood);
        // У травы заполняющий свет зеленее, верх плеч и макушка видят небо.
        float up=dot(normal,viewMatrix[1].xyz);
        vec3 bounce=mix(vec3(.091,.135,.062),vec3(.08,.112,.16),smoothstep(-.84,.43,up));
        outgoingLight+=(1.-uFlood)*(1.-solarKey)*(diffuseColor.rgb*(bounce+.061)+
          sqrt(max(diffuseColor.rgb,vec3(0.)))*.044);
      }
      if(uWinter.x>.0) {
        float up=dot(normal,viewMatrix[1].xyz);
        outgoingLight+=vec3(.109,.139,.153)*diffuseColor.rgb*(.53-.47*up);
        #ifdef KIT_SURFACE
          vec2 q=vec2(vCut.x+.62*vCut.z,vCut.y-.52*vCut.x+.33*vCut.z);
          float frost=texture2D(uCloudMap,q*vec2(8.41,14.2)+uMud.z).r;
          float grit=texture2D(uCloudMap,q*vec2(27.,35.)).r;
          float hem=(1.-smoothstep(.021,.096,vCut.y))*(.81+.19*up);
          float dust=smoothstep(.48,.96,up)*smoothstep(1.31,1.48,vCut.y)*.22;
          float cap=smoothstep(.533,.748,.51*frost+.49*grit)*(.67*hem+dust);
          outgoingLight=mix(outgoingLight,vec3(.38,.43,.47),cap);
        #endif
      }
      outgoingLight+=spill(vStadium)*(.09+diffuseColor.rgb);`,
    apron:`
      float verge=smoothstep(.0,.048,outgoingLight.g-outgoingLight.r);
      float clump=texture2D(uTurf,vStadium.xz*vec2(.035,.047)).a-.5;
      float grain=texture2D(uTurf,vStadium.xz*.75).r-.46;
      outgoingLight*=1.+verge*(.44*clump+1.1*grain);
      float edgeTone=dot(outgoingLight,vec3(.24,.65,.11));
      outgoingLight=mix(outgoingLight,vec3(edgeTone),.16*verge);
      vec3 tint=mix(vec3(1.04),uTurfDay*.94,verge);
      float apronSun=daylight(vStadium);
      vec3 apron=tint*mix(uTurfShade*uDiffuse*skyLight(vStadium),vec3(1.),apronSun);
      vec4 lamp=vec4(0.);
      if(uFlood>0.) {
        lamp=mastPools(vStadium.xz)*uMastLevel*floodOpen(vStadium.xz)*boardOpen(vStadium.xz);
        outgoingLight*=mix(apron,nightLight(vStadium.xz,lamp)*mix(vec3(.96,.82,.66),vec3(1.,.98,.70),verge),uFlood);
      } else outgoingLight*=apron;
      if(uWet>.5) outgoingLight=outgoingLight*.72+wetLight(vStadium,grain,clump,vec2(0.,1.),.56,0.,apronSun,lamp)*mix(1.2,.62,verge);
      if(uWinter.x>.0) {
        float outside=texture2D(uCanopy,.5+vStadium.xz*uCanopyScale).r;
        float dust=smoothstep(.18,.63,uWinter.x+grain*.46+clump*.31);
        vec3 ice=mix(vec3(.38,.441,.487),vec3(.31,.346,.384),uFlood);
        outgoingLight=mix(outgoingLight,ice,dust*.88*outside*(.82+.17*grain));
      }
      outgoingLight+=spill(vStadium)*(.08+diffuseColor.rgb);`,
    pitch:`
      vec2 p=vStadium.xz;
      float dist=distance(cameraPosition,vStadium);
      vec4 soil=texture2D(uRelief,.5+p/(2.*uPitch.xy));
      vec2 warp=soil.ba-.5;
      // По мере удаления короткий срез уходит в средний тон. Издали
      // видны отдельные куртины и плотность травы, без увеличенных лезвий.
      vec4 blade=fibreSample(uTurf,p*.93+.016*warp,smear);
      vec4 crown=fibreSample(uTurf,mat2(.25,.093,-.107,.294)*p+warp*.009,smear);
      vec4 sod=fibreSample(uTurf,mat2(.048,.024,-.028,.058)*p+.005*warp,smear);
      vec4 bed=texture2D(uTurf,mat2(.021,-.009,.012,.027)*p+.38-warp*.002);
      float fine=blade.r-.46;
      float clump=crown.a-.5, rough=sod.a-.5, tuft=bed.a-.5;
      float nearGrass=1.-smoothstep(4.,19.,dist);
      float grazing=1.-smoothstep(.08,.47,cameraPosition.y/max(.1,dist));
      float blades=(fine*1.82+clump*.84+(blade.g-.5)*.54)*nearGrass
        +rough*.33+tuft*.15+(crown.b-.5)*.38;
      vec2 view=(cameraPosition.xz-p)/max(.01,dist);
      vec2 nap;
      float laySign=swath(p,uPitch.x,.16*rough+.09*clump,nap);
      float sweep=dot(view,view);
      // В зазорах под стеблями остаётся рельеф. При малом угле луч
      // проходит несколько пучков. Их тени перекрываются и гасят блеск.
      #ifndef GRASS_TIPS
        float cover=nearGrass*grazing;
        vec2 q=mat2(.083,-.132,.132,.083)*p;
        vec2 dx=dFdx(q),dy=dFdy(q);
        if(cover>.001) {
          vec2 along=mat2(.083,-.132,.132,.083)*view;
          vec4 roots=textureGrad(uTurf,q,dx,dy);
          vec4 ends=textureGrad(uTurf,q+along*(.012+.025*roots.b),dx,dy);
          blades+=cover*(.83*(roots.r-.46)+1.14*(ends.a-.5)+.61*(ends.b-.5)-.06);
        }
      #else
        blades*=.58;
      #endif
      float facing=dot(nap,view);
      // Там, где чаще разворачиваются, ворс уже не лежит по катку.
      float scuff=smoothstep(.12,.54,soil.g+.21*rough+.15*tuft)*uWear;
      // Сверху лучше видны следы валика, с трибуны — наклон листа.
      // У обратной трибуны отблеск должен ещё перекрыть исходный тон полосы.
      float toward=facing+.097*(1.-sweep)+.76*min(0.,facing);
      float glint=toward*laySign*(.113+.023*soil.b+.11*(bed.b-.5))*(1.-.86*scuff);
      float darkPatch=.88-.77*soil.b;
      // Дистанцию описываем в метрах на строку, под ногами ветка отключена.
      float footprint=max(length(dFdx(p)),length(dFdy(p)));
      float plane=smoothstep(.023,.13,footprint);
      float reach=smoothstep(28.,88.,dist);
      float visual=mix(reach,plane,.36);
      float trackSpeed=smoothstep(.45,3.1,length(travel));
      float scale=high*(.37+.62*visual);
      blades*=1.-.26*trackSpeed;
      float canopy=.5-soil.b;
      // Мельчайшие изменения длины и цвета заметны только внизу картинки.
      float warmth=sod.b-.5;
      float dryX=smoothstep(.075,.36,canopy+.34*warmth+.18*(bed.b-.5));
      blades*=1.-.925*scale;
      glint*=1.+high*(.18-.37*visual+.19*warmth);

      // Примятый ворс рассеивает отражение катка. Редкие развороты видны как
      // крошечные срезы дёрна. Область следа привязана к координатам поля.
      vec3 prior=vec3(0.,0.,.5);
      if(high>0. && uWear>0.)prior=fibreSample(uTraffic,.5+(p+.16*warp)/(2.*uPitch.xy),smear).rgb;
      float playWear=high*min(1.,uWear*1.52)*(1.-.44*uWet);
      float pressed=min(1.,prior.r*1.10*playWear);
      float stud=smoothstep(.076,.94,prior.g+.087*rough)*playWear;
      glint*=1.-.39*pressed;
      float young=bed.b-.5;
      float straw=clamp(.20+.35*rough+.20*tuft-.51*young+.35*darkPatch,0.,1.);
      vec3 grass=outgoingLight;
      float grey=dot(grass,vec3(.24,.65,.11));
      grass=mix(grass,vec3(grey),.165+.10*uWet+.06*uAir.y+.037*uFlood);
      grass*=mix(vec3(.88,.96,.96),vec3(1.21,1.05,.78),straw);
      outgoingLight=grass*(.855+.245*darkPatch+.13*(sod.b-.5)+.12*young);
      // Остаток предыдущего поперечного покоса. Видны только короткие
      // участки там, где сохранился старый наклон травы.
      float crossCut=sin((p.y+.16*soil.b+uPitch.y)*.5544);
      float oldNap=(smoothstep(-.16,.16,crossCut)-.5)*(.018+.084*soil.b)*step(0.,uMowing)*(1.-.72*high);
      outgoingLight*=1.-glint+sweep*.05+oldNap*(1.-scuff);
      outgoingLight*=mix(1.067,.898,smoothstep(32.,82.,dist));
      outgoingLight*=mix(vec3(1.),vec3(1.13,.78,.70),scuff);
      // Скользящий взгляд открывает светлую изнанку. С другой стороны
      // того же прохода видны тёмные промежутки у корней.
      outgoingLight+=vec3(.012,.017,.011)*sweep*sweep*(1.-.40*facing*laySign)*(1.+rough);
      // Оттенок и блеск меняются поперёк нескольких проходов косилки.
      // В разворотах прошлой игры ворс разбивает границы полос.
      if(high>0.) {
        float flats=texture2D(uTurf,mat2(.0041,.0011,-.00093,.0032)*p+vec2(.74,.18)+warp*.0028).b-.5;
        float lawn=texture2D(uTurf,mat2(.0063,-.0036,.0031,.0105)*p+vec2(.67,.58)-warp*.0024).b-.5;
        float lane=texture2D(uTurf,p*vec2(.066,.0067)+vec2(.96,.11)+warp*.0019).b-.5;
        float shortGrass=laySign*facing;
        vec3 hue=vec3(.807,1.018,.996)+vec3(.069,.011,-.078)*dryX;
        float moss=.47*flats+.39*lawn+.30*canopy;
        hue+=moss*vec3(.147,.061,-.051);
        hue*=1.+.109*flats+.079*lawn+.105*lane;
        hue*=1.-(.004+.048*flats+.078*lawn+.079*canopy)*shortGrass*(1.-scuff);
        float crossBand=smoothstep(-.103,.103,sin((p.y+.049*soil.b+.059*lane)*.51131))-.5;
        hue*=1.+crossBand*(.044+.102*flats+.045*canopy)*(1.-.51*scuff);
        outgoingLight*=mix(vec3(1.),hue,high*(1.-.34*uWet-.42*uFlood));
        float napBack=playWear*view.y*(prior.b-128./255.)*step(.001,prior.r);
        outgoingLight*=1.+napBack*(.164+.247*rough);
        outgoingLight*=mix(vec3(1.),vec3(1.082,.963,.914),pressed);
        float tip=clamp(.56+rough*1.37+.86*tuft+.93*(soil.b-.5),0.,1.);
        outgoingLight*=mix(vec3(1.),mix(vec3(.84,.62,.54),vec3(1.36,1.13,.89),tip),stud);
        outgoingLight*=1.-.06*pressed*crossBand;
      }

      // На истёртых склонах проступают корни и глина. Вода собирается
      // ниже, а соседняя трава темнеет постепенно по мере увлажнения.
      float scrape=smoothstep(.38,.85,soil.g+(rough+fine*.64+clump)*.18);
      float bare=scrape*mix(.07,.88,uWear)*(.74+.26*uWet);
      vec3 clay=mix(vec3(.159,.111,.055),vec3(.092,.061,.038),soil.b);
      outgoingLight=mix(outgoingLight,clay*(.95+rough+.58*fine),bare);
      // Частые опоры сначала меняют направление ворса. Когда рвутся
      // корни, проступает грунт. В борозде пятки он виден уже с первого срыва.
      vec2 damage=turfLoad(p,soil,2.*uPitch.xy);
      float laid=0., torn=0.;
      if(uMarked>.5) {
        // На масштабе кадра остаётся светлая солома. Лишь в местах,
        // где шипы много раз прошли по раскисшей кочке, видна сама почва.
        float gaps=texture2D(uTurf,mat2(.011,.014,-.012,.016)*p+.083*warp).a-.5;
        float fleck=1.29*clump+.58*fine+1.68*tuft+1.38*rough+1.24*gaps;
        float fragile=.93*soil.g+.38*soil.b+1.04*(soil.a-.5)+fleck;
        float pressure=damage.r*(.71+.4*uWear);
        laid=smoothstep(.086,.795,pressure+.17*damage.g);
        float roots=smoothstep(.25,.69,pressure*(.27+fragile)+damage.g*.58);
        float furrow=smoothstep(.103,.75,damage.g*(.91+.49*fleck+.49*(soil.a-.5)));
        torn=max(roots*mix(.55,.89,soil.b),furrow);
        // Волокна на краю срыва вскрываются раньше тёмного слоя.
        // При скользящем свете видна светлая изнанка травы вперемешку с корнями.
        float yellow=clamp(.54+1.52*gaps+.75*rough+.84*tuft+1.18*clump,0.,1.);
        float broken=smoothstep(.022,.20,damage.g)*(.54+.46*yellow);
        float hay=clamp((.78*laid+.77*broken)*yellow,0.,1.);
        outgoingLight*=1.+glint*laid;
        outgoingLight*=mix(vec3(1.),vec3(1.082,.853,.817),laid);
        outgoingLight=mix(outgoingLight,vec3(.248,.238,.114)*(1.+tuft+.46*clump),hay);
        vec3 mud=mix(vec3(.172,.116,.073),vec3(.089,.061,.039),soil.b);
        mud*=clamp(.94+.74*rough+.78*tuft+1.22*clump+.54*fine,.4,1.56);
        mud*=1.-.34*furrow;
        mud+=vec3(.126,.088,.047)*max(.0,clump*2.+fine+rough-.12);
        // Боковой свет цепляет приподнятую кромку, в самой колее темнее.
        if(nearGrass>.01 && damage.g>.015) {
          vec2 dir=normalize(uRoof.xy+vec2(-.56,.28));
          float lip=turfLoad(p+.067*dir,soil,2.*uPitch.xy).g-damage.g;
          mud*=1.+nearGrass*lip*.79;
        }
        outgoingLight=mix(outgoingLight,mud,torn);
        outgoingLight*=1.-.31*broken*(1.-yellow);
      }
      float white=chalk(p,clump+fine*.84+rough*.51)*(1.-.12*laid-.29*torn);
      // Краска покрывает концы. В просветах и на срывах видны корни.
      white*=clamp(.953+.17*rough+nearGrass*(.27*clump+.28*fine),.52,1.);
      #ifdef GRASS_TIPS
        white*=.45+.55*smoothstep(.0,.68,vLeaf.z);
      #endif
      white*=1.-high*(.025+.186*scuff+.046*visual-.11*warmth);
      white*=1.-.055*pressed-.13*stud;
      vec3 chalkColor=vec3(.70,.73,.69)*(.91+.23*clump);
      outgoingLight=mix(outgoingLight,chalkColor,white);
      outgoingLight*=max(.12,1.+blades*uBlades*(1.-.71*torn));
      if(uWinter.x>.0)outgoingLight=snowOnGrass(outgoingLight,p,soil,white,fine,rough,tuft,clump);
      vec3 lit;
      // На плоскости поля трава, блик и лужа видят одну тень крыши.
      // Считаем пять проб тени и облака один раз на пиксель.
      float skyFactor=skyLight(vStadium);
      float sun=0.;
      if(uDay>.5) {
        sun=daylight(vStadium);
        vec3 tint=mix(uTurfDay,vec3(1.12,1.13,1.08),white);
        // Примятые стебли ловят солнце только против света. Граница
        // крыши пересекает и известь, и блик, и саму фактуру дёрна.
        vec3 ray=normalize(vec3(uRoof.x,1.,uRoof.y));
        float back=clamp(-dot(ray.xz,view),0.,1.);
        float lean=laySign*dot(ray.xz,nap);
        float flash=max(.0,fine+rough*.48+clump*.62);
        float tips=(.038+.34*back*back)*(.61-.14*lean+rough*.59+tuft*.58+flash*flash*4.);
        // Когда смотрим вдоль солнечных лучей, стебли заслоняют
        // собственные тени. Светлое пятно смещается вместе с ракурсом.
        float faceSun=max(.0,dot(ray,(cameraPosition-vStadium)/max(.01,dist)));
        float gleam=faceSun*faceSun;
        gleam*=gleam;
        gleam*=gleam;
        float cut=(.64+.5*soil.b-.28*glint+.82*rough+.78*clump)*(1.-bare);
        tips+=.41*gleam*cut;
        // Небольшой изгиб травы вокруг следов даёт боковой свет на солнце.
        float slope=dot(ray.xz,vec2(sod.b-.5,crown.b-.5));
        outgoingLight*=1.+sun*(1.-white)*(.24*slope-.018*lean);
        vec3 sky=mix(uTurfShade*uDiffuse,vec3(.35,.43,.57)*uDiffuse,white);
        sky+=vec3(.042,.034,.06)*(darkPatch-.31);
        sky*=skyFactor;
        lit=tint*mix(sky,vec3(1.03,1.,.96),sun);
        outgoingLight+=vec3(.133,.179,.084)*tips*sun*(1.-white)*(1.-torn);
      } else lit=vec3(0.);
      vec4 lamp=vec4(0.), clear=vec4(0.);
      vec3 whiteNight=vec3(0.), sheen=vec3(0.);
      if(uLamps>0.) {
        clear=uMastLevel*floodOpen(p);
        lamp=mastPools(p)*clear;
        whiteNight=nightLight(p,lamp);
        // Ворс наклонён, поэтому полоса ярче у той мачты, к которой
        // повёрнуты стебли. Напротив камеры блестят их гладкие спинки.
        vec3 V=(cameraPosition-vStadium)/max(.01,dist);
        vec2 slope=nap*(.085*laySign+.07*(sod.b-.5))+vec2(crown.b-.5,clump)*.13;
        vec3 R=reflect(-V,normalize(vec3(slope.x,1.,slope.y)));
        float fibre=clamp(.43+rough*.75+tuft*.6+fine*1.25*nearGrass,.05,1.1);
        vec3 key=uNightFill;
        for(int i=0;i<4;i++) {
          vec3 L=normalize(uFloods[i]-vStadium);
          vec3 c=uMastTint[i]*lamp[i];
          key+=c*(1.+.26*laySign*dot(L.xz,nap)*(1.-scuff));
          sheen+=c*grassFlash(L,R,nap,fibre);
        }
        key*=vec3(1.08,1.02,.66)*(1.-cloud(p)*.13);
        lit=mix(lit,mix(key,whiteNight,white),uFlood);
        // Под тучами и на закате мачты добавляют к дневному свету немного:
        // видны их пятна и слабый крест теней, но время суток то же.
        float early=max(0.,uLamps-uFlood);
        lit+=(key-uNightFill)*.26*early;
        // На мокрой и сухой траве держится последний розовый свет неба.
        lit+=vec3(.62,.38,.46)*(.12*uAir.w);
        sheen*=(uFlood+.4*early)*uNightKey.x*(1.-white)*(1.-.8*torn)*(1.-.45*scuff)*(1.-.62*uWet);
        if(uNightKey.y>.0) {
          // Капли на концах травинок. Поле под низким углом сереет и блестит,
          // а там, где пробежали и проехали, роса сбита и след темнее.
          float dewy=uNightKey.y*(1.-white)*(1.-bare)*(1.-min(1.,1.6*damage.r+3.*damage.g));
          vec3 all=mastSum(lamp);
          float low=1.-clamp(V.y,0.,1.);
          low*=low; low*=low;
          sheen*=1.+.85*dewy;
          sheen+=all*vec3(.030,.040,.043)*dewy*low*(.8+fibre);
          float close=1.-smoothstep(3.5,12.,dist);
          if(close>.0) {
            vec2 seat=p*170.;
            vec3 dice=fract(vec3(floor(seat).xyx)*vec3(.1031,.1030,.0973));
            dice+=dot(dice,dice.yxz+33.33);
            dice=fract((dice.xxy+dice.yzz)*dice.zyx);
            // У каждой капли свой наклон, поэтому при движении камеры
            // загораются то одни, то другие.
            float turn=fract(dice.x*7.+dot(V.xz,vec2(23.,31.))+V.y*17.);
            float bead=smoothstep(.86,1.,dice.y)*smoothstep(.88,1.,turn)*(1.-smoothstep(.12,.42,length(fract(seat)-.5)));
            sheen+=all*bead*close*dewy*2.6;
          }
        }
      }
      if(uWet>.5) {
        vec3 damp=mix(vec3(.80,.84,.72),vec3(.52,.58,.48),soil.b);
        outgoingLight*=mix(damp,vec3(.91),white);
      }
      if(uWinter.x>.0) {
        // Рассеянный свет облаков. Тени на снегу чуть холоднее, чем на траве.
        vec3 overcast=vec3(.86,.94,1.0)*skyFactor+(whiteNight-uNightFill)*.22*max(0.,uLamps-uFlood);
        lit=mix(lit,mix(overcast,whiteNight*vec3(.60,.66,.73)+vec3(.015,.03,.065),uFlood),.92);
        sheen*=1.-.8*min(1.,uWinter.x);
      }
      outgoingLight=outgoingLight*lit+sheen*(.55+outgoingLight*3.);
      if(high>0.) {
        float shade=(1.-sun)*(1.-uFlood);
        vec3 cool=vec3(.008,.011,.008)*shade;
        float banding=visual*sun*(1.-uWet);
        vec3 veil=vec3(.005,.008,.012)*banding;
        outgoingLight+=high*(cool+veil)*(1.-white);
      }

      if(uWet>.5) {
        float streak=texture2D(uTurf,mat2(.012,.036,-.007,.092)*p+.72+.12*warp).r-.46;
        float film=clamp(.48*soil.b+.44*soil.r+.21*soil.a-.025,0.,1.);
        float lay=laySign*(1.-.52*bare)*(1.-laid);
        float fibre=rough+fine*.83+streak*.7+.19*(soil.a-.5);
        vec3 bounce=wetLight(vStadium,fibre,clump+tuft+streak,nap,film,lay,sun,lamp);
        outgoingLight+=bounce*(1.-.84*white)*(1.-.32*torn-.07*laid);
        #ifndef GRASS_TIPS
          outgoingLight=rainFilm(outgoingLight,p,soil,rough,clump,fine,white,dist,torn,sun,skyFactor,clear);
        #endif
      }
      outgoingLight+=spill(vStadium)*(.08+diffuseColor.rgb);`,
  }[kind];
  shader.fragmentShader =
    surface +
    shader.fragmentShader.replace('#include <opaque_fragment>', body + '\n#include <opaque_fragment>');
}

export function pitchLight(shader) {
  Object.assign(shader.uniforms,this.map.userData.optics);
  shader.uniforms.uMowing=this.map.userData.mowing;
  shader.uniforms.uWear=this.map.userData.wear;
  surfaceLight(shader, 'pitch');
}

export function apronLight(shader) { surfaceLight(shader,'apron'); }
export function ballLight(shader) {
  surfaceLight(shader,'ball');
  shader.uniforms.uDent=this.userData.dent;
  // Упругий мяч прижимается вдоль нормали контакта. Жёсткий радиус
  // коллайдера, положение центра и UV панелей остаются в системе матча.
  shader.vertexShader='uniform vec3 uDent;\n'+shader.vertexShader
    .replace('#include <beginnormal_vertex>', `
      #include <beginnormal_vertex>
      float dent=length(uDent);
      vec3 axis=vec3(0.);
      if (dent>.00001) {
        axis=normalize(uDent*mat3(modelMatrix));
        objectNormal+=axis*dot(axis,objectNormal)*dent*1.53;
      }`)
    .replace('#include <begin_vertex>', `
      #include <begin_vertex>
      transformed=transformed*(1.+.4*dent)-axis*dot(transformed,axis)*1.4*dent;`);
}
export function paintLight(shader) { surfaceLight(shader,'print'); }

export class StadiumLight {
  constructor(scene, masts, lamps, sky, rim, mode) {
    this.data = scene.userData;
    this.daylight=new THREE.DirectionalLight(0xffffff,0);
    scene.add(this.daylight);
    this.nightSky=sky.color.clone();
    this.nightGround=sky.groundColor.clone();
    this.fog = scene.fog;
    this.lamps = lamps;
    this.sky = sky;
    this.rim = rim;
    this.score = new LightScore(CONFIG.atmosphere.live);
    this.weights = CONFIG.atmosphere.light.weights.slice();
    this.haze = scene.fog.color.clone();
    this.exposure = 1;
    this.warm = 0;
    this.skyMode='variable';
    this.grade=[1,1,1,1];
    this.levels=[0,1];
    this.lit=[1,1,1,1];
    this.lamp=1;
    this.tint=new THREE.Color();
    masts.forEach((m,i)=>floodRig.uFloods.value[i].set(m.x,m.y,m.z));
    const F=CONFIG.field,B=CONFIG.boards;
    floodRig.uBoardWall.value.set(F.length/2+B.marginX,F.width/2+B.marginZ,B.visualHeight||B.height);
    this.select(mode);
  }

  select(id) {
    const A=CONFIG.atmosphere;
    const {wet,mode}=CONFIG.weather;
    if(!Object.prototype.hasOwnProperty.call(A.lighting.modes,id) || (id===this.mode && mode===this.weather)) return;
    this.weather=mode;
    this.wet=wet;
    lightRig.uWet.value=wet ? 1 : 0;
    const v=this.profile=A.lighting.modes[id];
    this.mode=id;
    this.sources=lightSources(id);
    this.sun=v.sun ? this.sources[0] : null;
    this.data.midges.points.visible=!v.sun && mode==='dry';
  }

  get plan() { return this.data.bowl.plan; }
  get shade() { return lightRig.uRoof.value.w; }

  setShade(value) {
    lightRig.uRoof.value.w=value;
  }

  update(dt, match) {
    const { live: C, light: L, haze, floods: NF } = CONFIG.atmosphere;
    const data = this.data;
    const goal = match?.state === 'goalpause' || match?.state === 'celebration';
    const id = goal
      ? 'goal'
      : match?.state === 'intro'
        ? 'intro'
        : match?.state === 'replay'
          ? 'replay'
          : 'play';
    // Металлогалогенные лампы разгораются не разом. Мачты выходят на
    // полную силу одна за другой, пока команды стоят в центре.
    this.warm=id==='intro'?this.warm+dt:id==='play'||goal?9:this.warm;
    const v = this.score.update(dt, id),
      t = this.score.time;
    data.flagTime.value=t;
    lightRig.uDrift.value.set(t * C.wind[0], t * C.wind[1], v.smoke);
    const A=CONFIG.atmosphere, N=A.lighting.modes.night;
    const p=this.profile.sun ? this.profile : A.lighting.modes.evening;
    const elapsed=sunlightTime(match),snow=this.weather==='snow',foggy=this.weather==='fog';
    const state=this.state=matchClimate(this.mode,elapsed,this.skyMode,this.weather);
    const hour=match?.replay;
    const clock=hour ? (hour.playing?hour.playTime:hour.elapsed) : 0;
    airRig.uWinter.value.set(snow?snowCover(elapsed):0,foggy?1:0,clock);
    if(foggy && match?.ball) {
      const ball=match.ball.mesh;
      airRig.uFogBall.value.copy(ball.position).setW(ball.visible?CONFIG.ball.radius*ball.scale.x:0);
    } else airRig.uFogBall.value.w=0;
    const {x,z,cover,sun,seconds,warm,flood,dark,dusk}=state;
    const mix=(a,b)=>a+(b-a)*flood, exposed=(a,b)=>a+(b-a)*dark;
    // Прожекторы включают и днём, когда ливень, снег или туман съедают свет.
    const gloom=this.wet?.72:foggy?.62:snow?.58:0;
    let lamps=0;
    for(let i=0;i<4;i++)lamps+=.25*(this.lit[i]=Math.max(gloom?1:0,THREE.MathUtils.smoothstep(dusk,.27+.024*i,.325+.024*i)));
    lamps=lightRig.uLamps.value=Math.max(flood,gloom?gloom+.18*Math.min(1,3*dusk):.8*lamps);
    // Доля дневного света, на фоне которого горит лампа.
    const seen=flood+.62*(lamps-flood);
    const day=flood<1;
    this.flood=lightRig.uFlood.value=flood;
    // До розыгрыша свет стоит, а рябь в лужах следует за дождём.
    lightRig.uWetTime.value=clock;
    this.sun=day?this.sources[0]:null;
    lightRig.uDay.value=day?1:0;
    const wind=A.wind;
    lightRig.uFront.value.set(wind.x*seconds,wind.z*seconds,cover,sun);
    lightRig.uRoof.value.setX(x).setY(z);
    const cloud=Math.max(this.wet ? .61 : 0,cover);
    // У материалов без собственной маски крыши прямой свет тоже должен
    // погаснуть к закату, до переключения на одни прожекторы.
    this.daylight.intensity=p.direct*(1-.33*warm)*THREE.MathUtils.smoothstep(sun,0,.02);
    if(day) {
      this.sun.x=x;
      this.sun.z=z;
      this.daylight.position.set(x,1,z);
      this.daylight.color.set(this.wet?0xd5e4ee:p.tint).lerp(this.tint.set(0xffad61),warm*.44);
      lightRig.uTurfDay.value.fromArray(p.turf);
      lightRig.uTurfShade.value.fromArray(p.shade);
      data.shadows.solar.power.value=p.shadow;
    }
    const diffuse=1+.56*cloud;
    lightRig.uDiffuse.value.set(diffuse,diffuse,1+cloud*.37);
    this.rim.uRimColor.value.set(p.tint).lerp(this.tint.set(A.rim.color ?? L.mastColor),flood);
    this.sky.color.set(p.sky).lerp(this.tint.set(0xd5e3ef),cloud).lerp(this.nightSky,flood);
    this.sky.groundColor.set(p.ground).lerp(this.nightGround,flood);
    if(snow)this.sky.groundColor.lerp(this.tint.set(0xbccbd6),.50);
    this.sky.intensity=mix(p.ambient*(1+.23*cloud),L.hemiIntensity*v.sky);
    const iris=p.exposure*(1+.10*cloud);
    this.exposure=exposed(iris,v.exposure);
    for(let i=0;i<4;i++) this.grade[i]=exposed(p.grade[i],N.grade[i]);
    for(let i=0;i<2;i++) this.levels[i]=snow||foggy ? [0,.97][i] : exposed(p.levels[i],N.levels[i]);
    this.grade[0]*=1-.09*cloud*(1-flood)-(this.wet ? .09 : 0);
    this.grade[1]-=.026*cloud*(1-flood);
    this.fog.near=this.wet?mix(32,20):mix(p.near,haze.near);
    this.fog.far=this.wet?mix(262,232)/v.haze:mix(p.far-28*cloud,haze.far/v.haze);
    this.haze.set(this.wet?0xaebdc7:p.fog).lerp(this.tint.set(0x99aac2),.55*cloud);
    this.fog.color.copy(this.haze).lerp(this.tint.set(this.wet?0x48546f:haze.color),flood)
      .multiplyScalar(mix(1,v.air));
    if(snow||foggy) {
      // Основной слой воздуха считается по глубине в проходе телевизора.
      // Обычную дымку отодвигаем за поле, не удваивая её на фигурах.
      this.fog.near=68;
      this.fog.far=foggy?214:197;
      this.fog.color.set(0xb2bdc5).lerp(this.tint.set(0x566783),flood);
      this.grade[0]*=foggy?1.13:1.12;
      // Белое поле под тёплым светофильтром розовеет.
      if(snow) { this.grade[1]=1.12; this.grade[2]*=.25; }
    }
    airState(p,state,this.wet);
    // Луна за матч проходит несколько градусов вместе с часами неба.
    const moon=airRig.uMoon.value, turn=-2.52+.00011*elapsed;
    moon.set(Math.sin(turn)*.92,.40+.00002*elapsed,Math.cos(turn)*.92,
      this.weather==='dry'?THREE.MathUtils.smoothstep(flood,.55,1):0);
    airRig.uLampAir.value=NF.air*v.air*seen*(foggy?3.6:snow?2.1:this.wet?1.5:1);
    this.lamp=seen;
    this.glare=NF.glare*v.glow;
    data.midges.points.visible=flood>.86 && this.weather==='dry';
    data.flashes.material.uniforms.uGain.value=A.flashes.gain*mix(.14,1);
    for(const stand of data.flashes.stands) {
      const m=stand.material;
      const k=mix(p.crowd,A.stands.exposure);
      if(m.userData.baseDim!==k) {
        m.color.multiplyScalar(k/m.userData.baseDim);
        m.userData.baseDim=k;
      }
    }
    for(const u of data.airUniforms || []) {
      u.uFogNear.value=this.fog.near;
      u.uFogFar.value=this.fog.far;
      if(u.uFireGain) u.uFireGain.value=mix(.24,1);
      if(u.uFogColor) u.uFogColor.value.copy(this.fog.color);
    }
    floodRig.uNightFill.value.fromArray(NF.fill).multiplyScalar(v.sky/C.base.sky);
    // Роса ложится в сухую ночь ко второму тайму и держится до конца.
    const dew=this.weather==='dry'?NF.dew*flood*THREE.MathUtils.smoothstep(elapsed,95,310):0;
    floodRig.uNightKey.value.set(NF.sheen,dew,NF.shade,0);
    for (let i=0;i<this.lamps.length;i++) {
      const start=.5+.5*THREE.MathUtils.smoothstep(this.warm,.35+.55*i,2.1+.55*i);
      const m=this.lamps[i], weight=L.weights[i]*v[C.channels[i]]*start*this.lit[i];
      this.weights[i]=weight*(flood+.26*(lamps-flood));
      this.rim.uRimW.value[i]=weight;
      m.intensity=L.mastIntensity*this.weights[i]*C.focus;
      // Холодная металлогалогенная лампа первые секунды светит розовым.
      m.color.set(C.tint[i]).lerp(this.tint.set(0xff9d86),.7*(1-this.lit[i]));
      // Роль мачты для фигур и для газона разная. Траву все четыре
      // освещают почти поровну, поэтому крест теней виден у каждого.
      const role=NF.level[i]*weight/(L.weights[i]*C.base[C.channels[i]]);
      floodRig.uMastLevel.value.setComponent(i,role);
      const hue=floodRig.uMastTint.value[i].fromArray(NF.tint[i]), cold=1-this.lit[i];
      hue.set(hue.x*(1+.25*cold),hue.y*(1-.18*cold),hue.z*(1-.30*cold));
      data.glass[i].color.set(0x7b8287).lerp(this.tint.copy(m.color).multiplyScalar(NF.lamp*v.glow*(.7+.3*weight)),seen*this.lit[i]);
    }

    // Свет от реальных файеров. Берём те же возраст, цвет и дрожание,
    // что рисует Flares. Два сектора, постоянное число источников.
    const spots = lightRig.uSector.value,
      fires = lightRig.uFire.value;
    for (let i = 0; i < 2; i++) {
      spots[i].set(0, 0, 0);
      fires[i].set(0, 0, 0);
    }
    let a = 0,
      b = 0;
    for (const f of data.flares.flares) {
      if (f.age < 0 || !f.power) continue;
      const i = f.x < 0 ? 0 : 1,
        w = Math.min(1.6, f.power);
      if (i) b += w;
      else a += w;
      const s = spots[i],
        c = fires[i];
      s.x += f.x * w;
      s.y += f.y * w;
      s.z += f.z * w;
      c.x += f.r * w;
      c.y += f.g * w;
      c.z += f.b * w;
    }
    if (a > 0) spots[0].divideScalar(a);
    if (b > 0) spots[1].divideScalar(b);
    for (const c of fires) c.multiplyScalar(C.spill*mix(.22,1));
  }
}
