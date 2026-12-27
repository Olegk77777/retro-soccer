// Один движущийся рисунок на поле, людях и в конусах света. Расчёт в
// метрах стадиона, поэтому свет остаётся на месте при панораме камеры.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { LightScore } from './light-score.js';

// Мелкие пучки в один канал. Карта замыкается по обоим краям.
// Собственный генератор не вмешивается в случайный выбор передач.
function turf() {
  const n = 512,
    mask = n - 1;
  const map = new Uint8Array(n * n);
  let seed = 1998;
  const pick = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < map.length; i++) map[i] = 100 + pick() * 55;
  for (let i = 0; i < (n * n) / 3; i++) {
    const x = pick() * n,
      y = pick() * n;
    const dx = pick() - 0.5,
      length = 2 + pick() * 6;
    const light = pick() * 156 - 78;
    for (let j = 0; j < length; j++) {
      const at = ((y + j) & mask) * n + ((x + dx * j) & mask);
      map[at] = Math.max(0, Math.min(255, map[at] * 0.55 + 58 + light));
    }
  }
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
  windPattern +
  /* glsl */ `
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
  if (kind === 'pitch') {
    shader.uniforms.uTurf = { value: (blades ??= turf()) };
    shader.uniforms.uBlades = { value: CONFIG.atmosphere.pitchTexture.grain };
    shader.fragmentShader = 'uniform sampler2D uTurf; uniform float uBlades;\n' + shader.fragmentShader;
  }
  const body =
    kind === 'crowd'
      ? 'outgoingLight+=spill(vStadium)*(.15+diffuseColor.rgb);'
      : kind === 'player'
        ? 'outgoingLight*=fieldLight(vStadium.xz); outgoingLight+=spill(vStadium)*(.09+diffuseColor.rgb);'
        : `vec3 lit=fieldLight(vStadium.xz);
       float nearGrass=1.-smoothstep(7.,24.,distance(cameraPosition,vStadium));
       if(nearGrass>0. && vStadium.y>-.01) {
         vec2 uv=vStadium.xz*.39;
         float grain=texture2D(uTurf,uv).r-.5;
         float tuft=texture2D(uTurf,mat2(.21,.27,-.27,.21)*uv).r-.5;
         lit*=1.+(grain+tuft*.45)*nearGrass*uBlades;
       }
       outgoingLight*=lit*vec3(.90,1.02,1.10);
       outgoingLight+=spill(vStadium)*(.08+diffuseColor.rgb);`;
  shader.fragmentShader =
    surface +
    shader.fragmentShader.replace('#include <opaque_fragment>', body + '\n#include <opaque_fragment>');
}

export function pitchLight(shader) {
  surfaceLight(shader, 'pitch');
}

export class StadiumLight {
  constructor(scene, masts, lamps, sky, rim) {
    const { glass, halos, shafts, flares } = scene.userData;
    this.data = { glass, halos, shafts, flares };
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
      lightRig.uMastPools.value[i].set(
        Math.sign(m.x) * F.length * L.poolInset,
        Math.sign(m.z) * F.width * L.poolInset,
        0,
        i % 2 === 0 ? 0.88 : 0.14
      );
    });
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
    lightRig.uDrift.value.set(t * C.wind[0], t * C.wind[1], v.smoke);
    this.exposure = v.exposure;
    this.sky.intensity = L.hemiIntensity * v.sky;
    this.fog.far = haze.far / v.haze;
    this.fog.color.copy(this.haze).multiplyScalar(v.air);
    for (let i = 0; i < 4; i++) {
      const m = this.lamps[i];
      const weight = L.weights[i] * v[C.channels[i]];
      this.weights[i] = weight;
      this.rim.uRimW.value[i] = weight;
      m.intensity = L.mastIntensity * weight * C.focus;
      m.color.set(C.tint[i]);
      lightRig.uMastPools.value[i].z = weight;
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
    for (const c of fires) c.multiplyScalar(C.spill);
  }
}
