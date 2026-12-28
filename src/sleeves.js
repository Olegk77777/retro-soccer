// В GLB два кроя до локтя и до запястья. Второй канал UV1 у рукавов
// помечен -1 и -2. Выбираем индексы при надевании формы, без удвоения
// вершин в памяти и без второго вызова рисования.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const cache=new WeakMap();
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
    function cut(indices) {
      const geo=new THREE.BufferGeometry();
      for (const [key,attr] of Object.entries(source.attributes)) geo.setAttribute(key,attr);
      geo.setIndex(indices);
      return geo;
    }
    pair={short:cut(short),long:cut(long)};
    for (const key of [source,pair.short,pair.long]) cache.set(key,pair);
  }
  return style ? pair.long : pair.short;
}

export function dressPlayers(players,style) {
  for (const p of players) {
    p.sleeve.value=p.isKeeper ? 1 : style==='winter' ? 2 : style==='long' ? 1 : 0;
    if (p.kitMesh) p.kitMesh.geometry=kitGeometry(p.kitMesh.geometry,p.sleeve.value);
  }
}

// Тонкие перчатки полевого. У вратаря своя объёмная пара.
// Сам рукав теперь находится на сетке формы.
export function sleeveShader(shader,mat) {
  shader.uniforms.uSleeve=mat.userData.sleeve;
  shader.uniforms.uKnitLight={value:CONFIG.player.emissive.kit};
  const common='uniform float uSleeve; varying vec3 vArm;\n';
  shader.vertexShader=common+shader.vertexShader.replace('#include <begin_vertex>',/* glsl */`
    #include <begin_vertex>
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
        vec3 fabric=vec3(.016,.031,.104)*(1.+.23*cos(330.*x)*(1.-smoothstep(.79,.81,x)));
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
