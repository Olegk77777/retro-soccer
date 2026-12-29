// Один движущийся рисунок на поле, людях и в конусах света. Расчёт в
// метрах стадиона, поэтому свет остаётся на месте при панораме камеры.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { lightSources } from './daylight.js';
import { sunRig, roofGLSL } from './canopy.js';
import { filmGLSL, waterRig } from './wet-grass.js';
import { chalkGLSL, grassFibre } from './turf.js';
import { airRig, airState } from './stadium-air.js';
import { sunlightTime, sunState } from './solar-cycle.js';
import { LightScore } from './light-score.js';

// Мелкие пучки в один канал. Карта замыкается по обоим краям.
// Собственный генератор не вмешивается в случайный выбор передач.
function turf() {
  const n=512,map=grassFibre(n);
  const texture = new THREE.DataTexture(map, n, n, THREE.RedFormat);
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
  uWet: { value:0 },
  uWetTime: {value:0},
  uSky:airRig.uSky,
  uAir:airRig.uAir,
  uDiffuse: {value:new THREE.Vector3(1,1,1)},
  uFloods: { value:Array.from({length:4},()=>new THREE.Vector3()) },
  uTurfDay: { value:new THREE.Vector3() },
  uTurfShade: { value:new THREE.Vector3() },
  uMastPools: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
  uSector: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  uFire: { value: [new THREE.Vector3(), new THREE.Vector3()] },
  uDrift: { value: new THREE.Vector3() },
  uReflection: { value: CONFIG.atmosphere.live.reflection },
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
  uniform vec3 uSky[4];
  uniform vec4 uAir;
  uniform vec3 uFloods[4];
  uniform vec4 uMastPools[4];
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
  // Широкое отражение неба и четыре раздельных блика от реальных
  // мачт. Шероховатые участки разбивают их на короткие штрихи.
  vec3 wetLight(vec3 point, float grain, float nap){
    vec3 V=normalize(cameraPosition-point);
    vec3 H=normalize(vec3(grain*.21,1.,nap*.29));
    vec3 R=reflect(-V,H);
    float grazing=1.-clamp(V.y,0.,1.);
    float sheen=.28+.72*grazing*grazing;
    float film=clamp(.63+grain*1.58+nap*.67,.07,1.13);
    vec3 light;
    if(uDay>.5){
      vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
      light=vec3(.032,.037,.042)+vec3(.24,.23,.20)*
        pow(max(0.,dot(sun,R)),17.)*daylight(point);
    } else light=vec3(0.);
    if(uFlood>0.) {
      vec3 flood=vec3(.012,.019,.035);
      for(int i=0;i<4;i++){
        vec3 L=normalize(uFloods[i]-point);
        float spec=pow(max(0.,dot(L,R)),15.);
        vec3 tint=mix(vec3(.68,.83,1.),vec3(1.,.90,.72),uMastPools[i].w);
        flood+=tint*uMastPools[i].z*spec*(.19+.54*spec*spec);
      }
      light=mix(light,flood,uFlood);
    }
    return light*sheen*film;
  }
  vec3 fieldLight(vec2 p) {
    vec3 field=vec3(0.);
    for(int i=0;i<4;i++) {
      vec4 pool=uMastPools[i];
      vec2 d=(p-pool.xy)*vec2(.033,.041);
      float beam=exp2(-dot(d,d))*pool.z;
      field+=beam*mix(vec3(.73,.94,1.31),vec3(1.32,1.04,.68),pool.w);
    }
    return (vec3(.53,.59,.69)+field*.39)*(1.-cloud(p)*.20);
  }
`;

// К уже занятому onBeforeCompile добавляем код изнутри (ветер формы,
// контровик и волна зрителей остаются на месте).
export function surfaceLight(shader, kind) {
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
    Object.assign(shader.uniforms,waterRig);
    shader.vertexShader='varying vec4 vWaterClip;\n'+shader.vertexShader.replace(
      '#include <project_vertex>','#include <project_vertex>\n vWaterClip=gl_Position;');
    const G=CONFIG.goal;
    shader.uniforms.uGoalFrame={value:new THREE.Vector3(G.width*.5+G.postRadius,G.height+G.postRadius,G.postRadius)};
    const F=CONFIG.field;
    shader.uniforms.uLine={value:CONFIG.atmosphere.pitchTexture.line};
    shader.uniforms.uPitch={value:new THREE.Vector4(F.length/2,F.width/2,F.boxDepth,F.boxHalfWidth)};
    shader.uniforms.uBlades = { value: CONFIG.atmosphere.pitchTexture.grain };
    shader.fragmentShader = chalkGLSL+filmGLSL+'uniform float uBlades,uMowing;\n' + shader.fragmentShader;
  }
  // Только прямой свет скрывается за крышей. Небо и отражение от газона
  // остаются даже на тёмной половине. Мяч сохраняет яркость на дальнем плане.
  if (kind==='player' || kind==='ball') {
    // В сумерках мачты и солнце работают вместе. Сохраняем вклад ламп
    // до расчёта направленного света, чтобы кровля не гасила прожекторы.
    const lamps=THREE.ShaderChunk.lights_fragment_begin.replace(
      '#if ( NUM_DIR_LIGHTS > 0 )', 'vec3 lamps=reflectedLight.directDiffuse, lampGlints=reflectedLight.directSpecular;\n#if ( NUM_DIR_LIGHTS > 0 )');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <lights_fragment_begin>',lamps+`
      float solarKey=uDay>.5 ? daylight(vStadium) : 0.;
      if (uDay>.5) {
        reflectedLight.directDiffuse=mix(lamps,reflectedLight.directDiffuse,solarKey);
        reflectedLight.directSpecular=mix(lampGlints,reflectedLight.directSpecular,solarKey);
        totalEmissiveRadiance*=mix(${kind==='ball' ? '.74' : '.16'},1.,uFlood);
      }`);
  }
  const body = {
    crowd:`
      if(uDay>.5) {
        vec3 cloth=pow(max(outgoingLight,vec3(.0)),vec3(.85));
        vec3 seats=(cloth+vec3(.008,.009,.012))*mix(vec3(.32,.43,.63)*uDiffuse,vec3(1.22,1.09,.91),daylight(vStadium));
        outgoingLight=mix(seats,outgoingLight,uFlood);
      }
      float level=smoothstep(0.,15.,vStadium.y);
      outgoingLight*=1.-.50*level;
      vec2 sector=vec2(vStadium.x+vStadium.z*.74,vStadium.z-vStadium.x*.74);
      float local=texture2D(uCloudMap,sector*.012).r;
      outgoingLight*=.64+local*.64;
      outgoingLight+=spill(vStadium)*(.15+diffuseColor.rgb);`,
    crew:`
      if (vFogDepth<9.) discard;
      outgoingLight*=mix(mix(vec3(.42,.52,.71)*uDiffuse,vec3(1.23,1.14,.98),daylight(vStadium)),vec3(.42,.45,.58),uFlood);
      outgoingLight+=spill(vStadium)*.28;`,
    print:`
      vec3 paint=mix(vec3(.31,.40,.57)*uDiffuse,vec3(1.04,.99,.90),daylight(vStadium));
      outgoingLight*=mix(paint,vec3(.67,.65,.62),uFlood);`,
    net:'diffuseColor.a*=daylight(vStadium);',
    ball:`
      if(uDay>.5) outgoingLight+=(.04+.072*(1.-solarKey))*(1.-uFlood)*diffuseColor.rgb;
      outgoingLight*=mix(1.,skyLight(vStadium),.33*(1.-solarKey));
      // У влажной кожи остаются отдельные отражения мачт, особенно
      // вдоль тёмных рёбер. На общем плане убираем мерцание точек.
      float closeUp=1.-smoothstep(3.2,12.,distance(vStadium,cameraPosition));
      if (closeUp>.0) {
        vec3 V=normalize(cameraPosition-vStadium);
        vec3 N=normalize(normal*mat3(viewMatrix));
        vec3 R=reflect(-V,N);
        float grazing=pow(clamp(1.-dot(V,N),0.,1.),3.);
        vec3 gloss=vec3(.55,.73,1.)*smoothstep(.02,.65,R.y)*(.015+.23*grazing);
        float sharp=mix(29.,112.,uWet);
        if (uDay>.5) {
          vec3 L=normalize(vec3(uRoof.x,1.,uRoof.y));
          gloss+=vec3(.57,.56,.53)*solarKey*pow(max(0.,dot(R,L)),sharp*.71);
        }
        if(uFlood>0.) {
          for (int i=0;i<4;i++){
            vec3 L=normalize(uFloods[i]-vStadium);
            float m=pow(max(0.,dot(R,L)),sharp);
            vec3 tint=mix(vec3(.68,.83,1.),vec3(1.,.90,.72),uMastPools[i].w);
            gloss+=tint*uFlood*uMastPools[i].z*m*(.27+.69*m*m);
          }
        }
        outgoingLight+=gloss*closeUp*mix(.34,1.22,uWet);
      }
      // Свет от дерна постепенно перекрывается самим мячом.
      outgoingLight*=mix(vec3(.17,.23,.14),vec3(1.),smoothstep(-.016,.084,vStadium.y));`,
    player:`
      outgoingLight*=mix(1.,skyLight(vStadium),.72*(1.-solarKey));
      if(uFlood>0.)outgoingLight*=mix(vec3(1.),fieldLight(vStadium.xz),uFlood);
      if(uDay>.5) {
        // У травы заполняющий свет зеленее, верх плеч и макушка видят небо.
        float up=dot(normal,viewMatrix[1].xyz);
        vec3 bounce=mix(vec3(.091,.135,.062),vec3(.08,.112,.16),smoothstep(-.84,.43,up));
        outgoingLight+=(1.-uFlood)*(1.-solarKey)*(diffuseColor.rgb*(bounce+.061)+
          sqrt(max(diffuseColor.rgb,vec3(0.)))*.044);
      }
      outgoingLight+=spill(vStadium)*(.09+diffuseColor.rgb);`,
    apron:`
      float verge=smoothstep(.0,.048,outgoingLight.g-outgoingLight.r);
      float clump=texture2D(uTurf,vStadium.xz*vec2(.035,.047)).r-.46;
      float grain=texture2D(uTurf,vStadium.xz*.75).r-.46;
      outgoingLight*=1.+verge*(.49*clump+1.1*grain);
      vec3 tint=mix(vec3(1.04),uTurfDay*.94,verge);
      vec3 apron=tint*mix(uTurfShade*uDiffuse*skyLight(vStadium),vec3(1.),daylight(vStadium));
      outgoingLight*=mix(apron,fieldLight(vStadium.xz)*vec3(.68,.75,.91),uFlood);
      if(uWet>.5) outgoingLight=outgoingLight*.72+wetLight(vStadium,grain,clump)*mix(1.2,.62,verge);
      outgoingLight+=spill(vStadium)*(.08+diffuseColor.rgb);`,
    pitch:`
      vec2 p=vStadium.xz;
      float dist=distance(cameraPosition,vStadium);
      vec2 uv=p*.78;
      float fine=texture2D(uTurf,uv).r-.46;
      float clump=texture2D(uTurf,mat2(.152,.052,-.038,.179)*uv).r-.46;
      float rough=texture2D(uTurf,mat2(.037,.029,-.021,.038)*p).r-.46;
      float tuft=texture2D(uTurf,p*vec2(.022,.059)+.26).r-.46;
      float nearGrass=1.-smoothstep(5.,25.,dist);
      float blades=(fine*1.6+clump*.60)*nearGrass+rough*.29+tuft*.32;
      // Стебли ложатся вдоль прохода катка. С противоположной трибуны
      // светлая и тёмная полосы меняются местами. На линии блика нет.
      vec2 view=(cameraPosition.xz-p)/max(.01,dist);
      vec2 nap=vec2(0.,1.);
      float track=p.x+uPitch.x;
      if(uMowing<0.) {
        track=length(p);
        nap=vec2(-p.y,p.x)/max(.1,track);
      }
      float roll=sin((track+.044*sin(p.y*.24)+tuft*.29)*3.141593/abs(uMowing));
      float glint=dot(nap,view)*(.184+.036*nearGrass+tuft*.16)*(smoothstep(-.09,.09,roll)-.5);
      // На дальнем плане остаются участки разного цвета. У ближней
      // бровки скользящий свет выделяет кончики стеблей на каждом проходе.
      float sweep=dot(view,view);
      // Сырая земля между пучками темнее, освещённые семена блестят
      // по направлению к камере. Крупный разнотон остаётся и на общем плане.
      float darkPatch=texture2D(uCloudMap,p*.019+.43).r;
      float straw=clamp(.52+1.15*rough+tuft*1.2-.5*darkPatch,0.,1.);
      vec3 grass=outgoingLight;
      float grey=dot(grass,vec3(.24,.65,.11));
      grass=mix(grass,vec3(grey),.14+.16*uWet+.10*uAir.y);
      grass*=mix(vec3(.83,.91,.89),vec3(1.26,1.07,.88),straw);
      outgoingLight=grass*(.85+.23*darkPatch);
      outgoingLight*=1.-glint+sweep*(.032+.045*nearGrass);
      outgoingLight+=vec3(.008,.013,.006)*sweep*sweep*(1.+rough);
      float white=chalk(p,clump+fine*.72);
      vec3 chalkColor=vec3(.76,.78,.748)*(.93+.18*clump);
      outgoingLight=mix(outgoingLight,chalkColor,white);
      outgoingLight*=max(.12,1.+blades*uBlades);
      vec3 lit;
      if(uDay>.5) {
        float sun=daylight(vStadium);
        vec3 tint=mix(uTurfDay,vec3(1.12,1.13,1.08),white);
        // Примятые стебли ловят солнце только против света. Граница
        // крыши пересекает и известь, и блик, и саму фактуру дёрна.
        vec3 ray=normalize(vec3(uRoof.x,1.,uRoof.y));
        float back=clamp(-dot(ray.xz,view),0.,1.);
        float lean=roll*dot(ray.xz,nap);
        float flash=max(.0,fine+rough*.48+clump*.62);
        float tips=(.028+.32*back*back)*(.55+.34*lean+rough*.67+tuft*.75+flash*flash*5.);
        vec3 sky=mix(uTurfShade*uDiffuse,vec3(.35,.43,.57)*uDiffuse,white);
        sky+=vec3(.042,.034,.06)*(darkPatch-.31);
        sky*=skyLight(vStadium);
        lit=tint*mix(sky,vec3(1.03,1.,.96),sun);
        outgoingLight+=vec3(.196,.15,.068)*tips*sun*(1.-white);
      } else lit=vec3(0.);
      if(uFlood>0.) {
        vec3 night=fieldLight(p)*mix(vec3(.79,.92,.84),vec3(.95,1.,1.04),white);
        float rim=smoothstep(.2,1.1,length(p*vec2(.014,.021)));
        night*=mix(vec3(1.29,1.31,1.56),vec3(.83,.85,1.03),rim)*(1.-white)+white;
        lit=mix(lit,night,uFlood);
      }
      if(uWet>.5) {
        outgoingLight*=mix(vec3(.71,.70,.75),vec3(.92),white);
      }
      outgoingLight*=lit;
      if(uWet>.5) {
        float streak=texture2D(uTurf,p*vec2(.009,.092)+.72).r-.46;
        vec3 bounce=wetLight(vStadium,rough+fine*.83+streak*.7,clump+tuft+streak);
        outgoingLight+=bounce*(1.-.68*white);
        outgoingLight=rainFilm(outgoingLight,p,rough,clump,fine,white);
      }
      outgoingLight+=spill(vStadium)*(.08+diffuseColor.rgb);`,
  }[kind];
  shader.fragmentShader =
    surface +
    shader.fragmentShader.replace('#include <opaque_fragment>', body + '\n#include <opaque_fragment>');
}

export function pitchLight(shader) {
  shader.uniforms.uMowing=this.map.userData.mowing;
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
    this.skyMode='variable';
    this.grade=[1,1,1,1];
    this.tint=new THREE.Color();
    const L = CONFIG.atmosphere.pitchLight,
      F = CONFIG.field;
    masts.forEach((m, i) => {
      lightRig.uFloods.value[i].set(m.x,m.y,m.z);
      lightRig.uMastPools.value[i].set(
        Math.sign(m.x) * F.length * L.poolInset,
        Math.sign(m.z) * F.width * L.poolInset,
        0,
        i % 2 === 0 ? 0.88 : 0.14
      );
    });
    this.select(mode);
  }

  select(id) {
    const A=CONFIG.atmosphere;
    const wet=CONFIG.weather.wet;
    if(!Object.hasOwn(A.lighting.modes,id) || (id===this.mode && wet===this.wet)) return;
    this.wet=wet;
    lightRig.uWet.value=wet ? 1 : 0;
    const v=this.profile=A.lighting.modes[id];
    this.mode=id;
    this.sources=lightSources(id);
    this.sun=v.sun ? this.sources[0] : null;
    this.data.midges.points.visible=!v.sun && !wet;
  }

  setShade(value) {
    lightRig.uRoof.value.w=value;
  }

  update(dt, match) {
    const { live: C, light: L, halo, shafts, haze } = CONFIG.atmosphere;
    const data = this.data;
    const goal = match?.state === 'goalpause' || match?.state === 'celebration';
    const id = goal
      ? 'goal'
      : match?.state === 'intro'
        ? 'intro'
        : match?.state === 'replay'
          ? 'replay'
          : 'play';
    const v = this.score.update(dt, id),
      t = this.score.time;
    data.flagTime.value=t;
    lightRig.uDrift.value.set(t * C.wind[0], t * C.wind[1], v.smoke);
    const A=CONFIG.atmosphere, N=A.lighting.modes.night;
    const p=this.profile.sun ? this.profile : A.lighting.modes.evening;
    const state=this.state=sunState(this.mode,sunlightTime(match),this.skyMode,this.wet);
    const {x,z,cover,sun,seconds,warm,flood}=state;
    const mix=(a,b)=>a+(b-a)*flood;
    const day=flood<1;
    this.flood=lightRig.uFlood.value=flood;
    // До розыгрыша свет стоит, а рябь в лужах следует за дождём.
    const r=match?.replay;
    lightRig.uWetTime.value=r ? (r.playing?r.playTime:r.elapsed) : 0;
    this.sun=day?this.sources[0]:null;
    lightRig.uDay.value=day?1:0;
    const wind=A.wind;
    lightRig.uFront.value.set(wind.x*seconds,wind.z*seconds,cover,sun);
    lightRig.uRoof.value.setX(x).setY(z);
    const cloud=Math.max(this.wet ? .61 : 0,cover);
    this.daylight.intensity=day?p.direct*(1-.33*warm):0;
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
    this.sky.intensity=mix(p.ambient*(1+.23*cloud),L.hemiIntensity*v.sky);
    const iris=p.exposure*(1+.10*cloud);
    this.exposure=mix(iris,v.exposure);
    for(let i=0;i<4;i++) this.grade[i]=mix(p.grade[i],N.grade[i]);
    this.grade[0]*=1-.09*cloud*(1-flood)-(this.wet ? .09 : 0);
    this.grade[1]-=.026*cloud*(1-flood);
    this.fog.near=this.wet?mix(32,20):mix(p.near,haze.near);
    this.fog.far=this.wet?mix(194,186)/v.haze:mix(p.far-28*cloud,haze.far/v.haze);
    this.haze.set(this.wet?0xaebdc7:p.fog).lerp(this.tint.set(0x99aac2),.55*cloud);
    this.fog.color.copy(this.haze).lerp(this.tint.set(this.wet?0x48546f:haze.color),flood)
      .multiplyScalar(mix(1,v.air));
    airState(p,state,this.wet);
    for(const obj of data.nightLights)obj.visible=flood>0;
    data.midges.points.visible=flood>.86 && !this.wet;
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
    for (let i=0;i<this.lamps.length;i++) {
      const m=this.lamps[i], weight=L.weights[i]*v[C.channels[i]];
      this.weights[i]=weight*flood;
      this.rim.uRimW.value[i]=weight;
      m.intensity=L.mastIntensity*this.weights[i]*C.focus;
      m.color.set(C.tint[i]);
      lightRig.uMastPools.value[i].z=weight;
      data.glass[i].color.set(0x7b8287).lerp(this.tint.copy(m.color).multiplyScalar(1.5+weight*v.glow),flood);
      data.halos[i].color.copy(m.color).multiplyScalar(halo.gain*v.glow*(.5+.5*weight)*flood);
      const shaft=data.shafts?.[i];
      if(shaft) {
        shaft.uOpacity.value=shafts.opacity*v.air*(.4+.6*weight)*flood;
        shaft.uBeamColor.value.copy(m.color);
      }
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
