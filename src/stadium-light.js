// Один движущийся рисунок на поле, людях и в конусах света. Расчёт в
// метрах стадиона, поэтому свет остаётся на месте при панораме камеры.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { lightSources } from './daylight.js';
import { sunRig, roofGLSL } from './canopy.js';
import { chalkGLSL, grassFibre } from './turf.js';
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
  uniform vec3 uTurfDay, uTurfShade;
  uniform float uWet;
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
      light=vec3(.057,.084,.105)+vec3(.21,.21,.18)*
        pow(max(0.,dot(sun,R)),17.)*daylight(point);
    } else {
      light=vec3(.014,.028,.065);
      for(int i=0;i<4;i++){
        vec3 L=normalize(uFloods[i]-point);
        float spec=pow(max(0.,dot(L,R)),15.);
        vec3 tint=mix(vec3(.68,.83,1.),vec3(1.,.90,.72),uMastPools[i].w);
        light+=tint*uMastPools[i].z*spec*(.19+.54*spec*spec);
      }
    }
    return light*sheen*film;
  }
  vec3 fieldLight(vec2 p) {
    vec3 field=vec3(0.);
    for(int i=0;i<4;i++) {
      vec4 pool=uMastPools[i];
      vec2 d=(p-pool.xy)*vec2(.028,.038);
      float beam=exp2(-dot(d,d))*pool.z;
      field+=beam*mix(vec3(.84,.99,1.21),vec3(1.15,1.02,.83),pool.w);
    }
    return (vec3(.78,.83,.87)+field*.26)*(1.-cloud(p)*.22);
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
    const F=CONFIG.field;
    shader.uniforms.uLine={value:CONFIG.atmosphere.pitchTexture.line};
    shader.uniforms.uPitch={value:new THREE.Vector4(F.length/2,F.width/2,F.boxDepth,F.boxHalfWidth)};
    shader.uniforms.uBlades = { value: CONFIG.atmosphere.pitchTexture.grain };
    shader.fragmentShader = chalkGLSL+'uniform float uBlades,uMowing;\n' + shader.fragmentShader;
  }
  // Только прямой свет скрывается за крышей. Небо и отражение от газона
  // остаются даже на тёмной половине. Мяч сохраняет яркость на дальнем плане.
  if (kind==='player' || kind==='ball') {
    shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>', `
      if (uDay>.5) {
        float key=daylight(vStadium)*(1.-.15*cloud(vStadium.xz));
        reflectedLight.directDiffuse*=key;
        reflectedLight.directSpecular*=key;
        totalEmissiveRadiance*=${kind==='ball' ? '.74' : '.24'};
      }
      #include <aomap_fragment>`);
  }
  const body = {
    crowd:`
      if(uDay>.5) {
        vec3 cloth=pow(max(outgoingLight,vec3(.0)),vec3(.85));
        outgoingLight=(cloth+vec3(.018,.017,.016))*mix(vec3(.52,.59,.72),vec3(1.13,1.03,.9),daylight(vStadium));
      }
      outgoingLight+=spill(vStadium)*(.15+diffuseColor.rgb);`,
    crew:`
      if (vFogDepth<9.) discard;
      outgoingLight*=uDay>.5 ? mix(vec3(.51,.61,.73),vec3(1.17,1.13,1.07),daylight(vStadium)) : vec3(.42,.45,.58);
      outgoingLight+=spill(vStadium)*.28;`,
    print:`
      if(uDay>.5) outgoingLight*=mix(vec3(.49,.54,.68),vec3(1.19,1.15,1.08),daylight(vStadium));`,
    net:'diffuseColor.a*=daylight(vStadium);',
    ball:`
      if(uDay>.5) outgoingLight+=.04*diffuseColor.rgb;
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
          gloss+=vec3(.57,.56,.53)*daylight(vStadium)*pow(max(0.,dot(R,L)),sharp*.71);
        } else {
          for (int i=0;i<4;i++){
            vec3 L=normalize(uFloods[i]-vStadium);
            float m=pow(max(0.,dot(R,L)),sharp);
            vec3 tint=mix(vec3(.68,.83,1.),vec3(1.,.90,.72),uMastPools[i].w);
            gloss+=tint*uMastPools[i].z*m*(.27+.69*m*m);
          }
        }
        outgoingLight+=gloss*closeUp*mix(.34,1.22,uWet);
      }
      // Свет от дерна постепенно перекрывается самим мячом.
      outgoingLight*=mix(vec3(.17,.23,.14),vec3(1.),smoothstep(-.016,.084,vStadium.y));`,
    player:`
      if(uDay<.5) outgoingLight*=fieldLight(vStadium.xz);
      else outgoingLight+=(1.-daylight(vStadium))*
        (diffuseColor.rgb*vec3(.15,.19,.24)+sqrt(max(diffuseColor.rgb,vec3(0.)))*.064);
      outgoingLight+=spill(vStadium)*(.09+diffuseColor.rgb);`,
    apron:`
      float verge=smoothstep(.0,.048,outgoingLight.g-outgoingLight.r);
      float clump=texture2D(uTurf,vStadium.xz*vec2(.035,.047)).r-.46;
      float grain=texture2D(uTurf,vStadium.xz*.75).r-.46;
      outgoingLight*=1.+verge*(.49*clump+1.1*grain);
      vec3 tint=mix(vec3(1.04),uTurfDay*.94,verge);
      outgoingLight*=uDay>.5 ? tint*mix(uTurfShade,vec3(1.),daylight(vStadium)) : fieldLight(vStadium.xz)*vec3(.68,.75,.91);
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
        lit=tint*mix(uTurfShade,vec3(1.),sun)*(1.-.17*cloud(p)*sun);
      } else {
        lit=fieldLight(p)*mix(vec3(.79,.92,.84),vec3(.95,1.,1.04),white);
      }
      if(uWet>.5) {
        outgoingLight*=mix(vec3(.57,.70,.81),vec3(.94),white);
        float streak=texture2D(uTurf,p*vec2(.009,.092)+.72).r-.46;
        outgoingLight+=wetLight(vStadium,rough+fine*.83+streak*.7,clump+tuft+streak)
          *(1.-.68*white);
      }
      outgoingLight*=lit;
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
    this.background=scene.background;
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
    const A=CONFIG.atmosphere, d=this.data;
    const wet=CONFIG.weather.wet;
    if(!Object.hasOwn(A.lighting.modes,id) || (id===this.mode && wet===this.wet)) return;
    this.wet=wet;
    lightRig.uWet.value=wet ? 1 : 0;
    const v=this.profile=A.lighting.modes[id];
    this.mode=id;
    this.sources=lightSources(id);
    const night=!v.sun;
    this.sun=night ? null : this.sources[0];
    const fog=night ? A.haze : v;
    this.fog.near=wet ? Math.min(fog.near,night?20:32) : fog.near;
    this.haze.set(wet ? (night ? 0x506783 : 0xaebdc7) : (night ? A.haze.color : v.fog));
    this.background.userData.paint(wet ? (night ? CONFIG.weather.night : CONFIG.weather.sky) : v.horizon);
    d.pitchTexture.userData.night(night);
    for (const obj of d.nightLights) obj.visible=night;
    d.midges.points.visible=night && !wet;
    d.flashes.material.uniforms.uGain.value=A.flashes.gain*(night?1:.18);
    d.canopy.material.color.setScalar(night ? .26 : 1);
    for(const s of d.flashes.stands) {
      const m=s.material;
      m.userData.baseDim=night ? A.stands.exposure : v.crowd;
      m.color.setScalar(m.userData.baseDim);
    }
    // Состав ламп инвариантен. При выборе света в паузе меняются
    // яркости и общие параметры, шейдеры футболистов не перевыпускаются.
    lightRig.uDay.value=night ? 0 : 1;
    this.rim.uRimColor.value.set(night ? A.rim.color ?? A.light.mastColor : v.tint);
    if(night) {
      this.daylight.intensity=0;
      this.sky.color.copy(this.nightSky);
      this.sky.groundColor.copy(this.nightGround);
    } else {
      this.daylight.position.set(this.sun.x,this.sun.y,this.sun.z);
      this.daylight.color.set(wet ? 0xd5e4ee : v.tint);
      this.daylight.intensity=v.direct*(wet ? .59 : 1);
      this.sky.color.set(wet ? 0xd3e1ed : v.sky);
      this.sky.groundColor.set(v.ground);
      lightRig.uRoof.value.setX(this.sun.x).setY(this.sun.z);
      lightRig.uTurfDay.value.fromArray(v.turf);
      lightRig.uTurfShade.value.fromArray(v.shade);
      if(wet) {
        lightRig.uTurfDay.value.multiplyScalar(.94);
        lightRig.uTurfShade.value.lerp(lightRig.uTurfShade.value.clone().setScalar(1),.4);
      }
      d.shadows.solar.power.value=v.shadow*(wet ? .63 : 1);
      for (const m of d.glass) m.color.set(0x7b8287);
    }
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
    const day=this.sun, p=this.profile;
    this.exposure=day ? p.exposure*(1+(v.exposure-C.base.exposure)*.32) : v.exposure;
    this.sky.intensity=day ? p.ambient*(this.wet ? 1.21 : 1) : L.hemiIntensity*v.sky;
    this.fog.far=this.wet ? (day ? 199 : 158)/v.haze : (day ? p.far : haze.far/v.haze);
    this.fog.color.copy(this.haze).multiplyScalar(day ? 1 : v.air);
    for(const u of data.airUniforms || []) {
      u.uFogNear.value=this.fog.near;
      u.uFogFar.value=this.fog.far;
      if(u.uFireGain) u.uFireGain.value=day ? .24 : 1;
      if(u.uFogColor) u.uFogColor.value.copy(this.fog.color);
    }
    for (let i = 0; i < this.lamps.length; i++) {
      const m = this.lamps[i];
      const weight = day ? 0 : L.weights[i] * v[C.channels[i]];
      this.weights[i] = weight;
      this.rim.uRimW.value[i] = day && i===0 ? .65 : weight;
      m.intensity = L.mastIntensity * weight * C.focus;
      m.color.set(C.tint[i]);
      lightRig.uMastPools.value[i].z = weight;
      if(day) continue;
      const lamp = data.glass[i];
      lamp.color.copy(m.color).multiplyScalar(1.5 + weight * v.glow);
      const sprite = data.halos[i];
      sprite.color.copy(m.color).multiplyScalar(halo.gain * v.glow * (0.5 + 0.5 * weight));
      const shaft = data.shafts?.[i];
      if (shaft) {
        shaft.uOpacity.value = shafts.opacity * v.air * (0.4 + 0.6 * weight);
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
    for (const c of fires) c.multiplyScalar(C.spill*(day ? .22 : 1));
  }
}
