// В GLB два кроя до локтя и до запястья. Второй канал UV1 у рукавов
// помечен -1 и -2. Выбираем индексы при надевании формы, без удвоения
// вершин в памяти и без второго вызова рисования.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const cache=new WeakMap();
function indexed(source,indices) {
  const geo=new THREE.BufferGeometry();
  for (const [key,attr] of Object.entries(source.attributes)) geo.setAttribute(key,attr);
  geo.setIndex(indices);
  return geo;
}

// У длинного рукава достаточно нескольких сантиметров запястья
// под манжетой. Для локтя и бицепса внутри закрытой трубы не рисуем
// второй слой — при сильном сгибе он мог проткнуть сборку рукава.
export function skinGeometry(source,style) {
  let pair=cache.get(source);
  if (!pair) {
    const pos=source.attributes.position;
    const ids=source.index.array, exposed=[];
    for(let i=0;i<ids.length;i+=3) {
      const x=Math.max(Math.abs(pos.getX(ids[i])),Math.abs(pos.getX(ids[i+1])),Math.abs(pos.getX(ids[i+2])));
      if(x<.31 || x>.7215) exposed.push(ids[i],ids[i+1],ids[i+2]);
    }
    pair={short:source,long:indexed(source,exposed)};
    cache.set(source,pair);
    cache.set(pair.long,pair);
  }
  return style ? pair.long : pair.short;
}

export function kitGeometry(source,style) {
  let pair=cache.get(source);
  if (!pair) {
    const tag=source.getAttribute('uv1');
    if(!tag) return source;
    const both=source.index.array;
    const short=[],long=[];
    for(let i=0;i<both.length;i+=3) {
      const kind=Math.round(-tag.getY(both[i]));
      if(kind!==2) short.push(both[i],both[i+1],both[i+2]);
      if(kind!==1) long.push(both[i],both[i+1],both[i+2]);
    }
    pair={short:indexed(source,short),long:indexed(source,long)};
    for (const key of [source,pair.short,pair.long]) cache.set(key,pair);
  }
  return style ? pair.long : pair.short;
}

export function dressPlayers(players,style) {
  for (const p of players) {
    p.sleeve.value=p.isKeeper ? 1 : style==='winter' ? 2 : style==='long' ? 1 : 0;
    if (p.kitMesh) p.kitMesh.geometry=kitGeometry(p.kitMesh.geometry,p.sleeve.value);
    if (p.skinMesh) p.skinMesh.geometry=skinGeometry(p.skinMesh.geometry,p.sleeve.value);
  }
}

// Посадка по телу. В T-позе для каждого бедра своя ось,
// в районе таза две половины сходятся к единой линии талии.
// Длины плеча, предплечья, бедра и положение бутсы не меняются.
export const tailoring = /* glsl */`
  uniform float uFit;
  float fitBody(vec3 p) {
    float torso=smoothstep(.69,.97,p.y);
    float axis=.0885*sign(p.x)*(1.-torso)*smoothstep(.0,.081,abs(p.x));
    float mask=smoothstep(.49,.685,p.y)*(1.-smoothstep(.148,.298,abs(p.x)));
    return (uFit-1.)*(p.x-axis)*mask;
  }
`;

// Тонкие перчатки полевого. У вратаря своя объёмная пара.
// Сам рукав теперь находится на сетке формы.
export function sleeveShader(shader,mat) {
  shader.uniforms.uSleeve=mat.userData.sleeve;
  shader.uniforms.uKnitLight={value:CONFIG.player.emissive.kit};
  shader.uniforms.uFit={value:mat.userData.fit};
  const common='uniform float uSleeve; varying vec3 vArm;\n';
  shader.vertexShader=common+tailoring+shader.vertexShader.replace('#include <begin_vertex>',/* glsl */`
    #include <begin_vertex>
    transformed.x+=fitBody(position);
    float xArm=abs(position.x);
    vArm=vec3(0.);
    if (uSleeve>1.5 && xArm>.704 && position.y>1.2) {
      vArm=vec3(xArm,position.y-1.433,position.z);
      transformed+=normal*.0026*smoothstep(.766,.79,xArm);
    }`);
  shader.fragmentShader=common+'#define LONG_SLEEVES\nuniform float uKnitLight;\n'+
    shader.fragmentShader.replace('#include <color_fragment>',/* glsl */`
      #include <color_fragment>
      bool covered=vArm.x>.743;
      if(covered) {
        float x=vArm.x;
        vec3 fabric=vec3(.011,.035,.186)*(1.+.23*cos(330.*x)*(1.-smoothstep(.79,.81,x)));
        fabric+=vec3(.036,.040,.048)*exp(-450.*abs(x-.79));
        float rib=atan(vArm.y,vArm.z);
        float weave=cos(x*380.+rib*.6)*cos(rib*32.);
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          fabric*=vColor.rgb;
        #endif
        diffuseColor.rgb=fabric*(1.+.046*weave);
        totalEmissiveRadiance=diffuseColor.rgb*uKnitLight;
      }`);
}
