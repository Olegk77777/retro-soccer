// У самой земли плоскость выдаёт себя на границе бутсы и травы.
// Небольшая сетка коротких срезов есть только у низкой камеры. Каждая
// травинка привязана к месту, за границей сетки её высота сводится к нулю.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { pitchLight } from './stadium-light.js';
import { marksGLSL } from './ground-marks.js';

const shape=/* glsl */`
  uniform vec4 uPatch;
  uniform sampler2D uRelief;
  uniform float uWet,uWear,uLevel;
  uniform vec2 uWorldSize;
  uniform vec3 uBallLoad;
  uniform int uFeet;
  uniform vec4 uPlate[4];
  uniform vec4 uLoad;
  attribute vec4 aBunch;
  varying float vTip;
  float pressure(vec2 rel, float force) {
    return force*(1.-smoothstep(.0022,.0115,dot(rel,rel)));
  }
`;
const blades=/* glsl */`
  vec2 delta=mod(aBunch.xy-uPatch.xy+uPatch.z*.5,uPatch.z)-uPatch.z*.5;
  vec2 root=uPatch.xy+delta;
  float range=length(delta);
  float h=(1.-smoothstep(uPatch.z*.20,uPatch.z*.49,range))*uPatch.w;
  // Глубокие лужи остаются открытыми, на кромке видны редкие травинки.
  vec4 soil=texture2D(uRelief,.5+root/uWorldSize);
  h*=1.-uWet*smoothstep(-.046,.106,soil.r-uLevel+.062*(aBunch.w-.5));
  h*=1.-smoothstep(.46,.98,soil.g)*uWear*.69;
  vec2 wear=turfLoad(root,soil,uWorldSize);
  float crush=wear.x*(.77+.36*uWear);
  h*=1.-.51*smoothstep(.11,.84,crush);
  h*=1.-smoothstep(.24,.82,max(wear.y,crush*(.51+soil.g))+.19*(aBunch.w-.5));
  float pressed=0.;
  if (h<=0. || any(greaterThan(abs(root),uWorldSize*.5))) {
    transformed=vec3(root.x,-.1,root.y);
  } else {
    // Бутсу приближаем отрезком от пятки до носка, мяч — пятном
    // контакта. Все координаты принадлежат текущей позе в эфире.
    vec2 push=root-uBallLoad.xy;
    pressed=pressure(push,uBallLoad.z);
    for(int i=0;i<4;i++) {
      if(i>=uFeet) break;
      vec2 r=root-uPlate[i].xy, dir=uPlate[i].zw;
      r-=dir*clamp(dot(r,dir)/max(.0001,dot(dir,dir)),0.,1.);
      float k=pressure(r,uLoad[i]);
      if(k>pressed) { push=r; pressed=k; }
    }
    // Ширина у корня и наклон индивидуальны, лезвие сужается кверху.
    vec2 crossView=normalize(vec2(delta.y,-delta.x)+.0001);
    float tip=position.y;
    vec2 width=crossView*(position.x*(.001+.0016*aBunch.z));
    vec2 lean=vec2(aBunch.w-.47,aBunch.z-.73)*.024*tip;
    vec2 p=root+(width+lean+push*pressed*tip*.26)*h;
    transformed=vec3(p.x,(.007+.018*aBunch.z)*tip*h*(1.-.93*pressed)-.0005,p.y);
  }
  vMapUv=vec2(.5)+root/uWorldSize*vec2(1.,-1.);
  vTip=mix(1.,.56+.40*aBunch.w+position.y*.52,h)*(1.-.44*pressed);
`;

function patchBlades(shader) {
  pitchLight.call(this,shader);
  shader.uniforms.uPatch=this.userData.patch;
  Object.assign(shader.uniforms,this.userData.contact);
  shader.uniforms.uWorldSize={ value:new THREE.Vector2(CONFIG.field.length,CONFIG.field.width) };
  shader.vertexShader=marksGLSL+shape+shader.vertexShader.replace('#include <begin_vertex>','vec3 transformed;\n'+blades);
  shader.fragmentShader='#define GRASS_TIPS\nvarying float vTip;\n'+shader.fragmentShader.replace(
    '#include <opaque_fragment>','outgoingLight*=vTip;\n#include <opaque_fragment>');
}

export class NearGrass {
  constructor(scene,texture) {
    const G=CONFIG.atmosphere.pitchTexture.close;
    this.patch={value:new THREE.Vector4(0,0,G.width,1)};
    const geo=new THREE.InstancedBufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute([-1,0,0,1,0,0,0,1,0],3));
    let state=625;
    const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
    // Рассыпаем пучками по три, оставляя случайные просветы.
    const data=new Float32Array(G.bunches*12);
    for(let i=0;i<data.length;) {
      const x=rand()*G.width,z=rand()*G.width;
      for(let j=0;j<3;j++){
        data[i++]=x+rand()*.014;
        data[i++]=z+rand()*.014;
        data[i++]=rand();
        data[i++]=rand();
      }
    }
    geo.setAttribute('aBunch',new THREE.InstancedBufferAttribute(data,4));
    const mat=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide,depthWrite:false});
    mat.userData.patch=this.patch;
    this.ballLoad={value:new THREE.Vector3()};
    this.feet={value:0};
    this.plate=Array.from({length:4},()=>new THREE.Vector4());
    this.load=new THREE.Vector4();
    this.toe=new THREE.Vector3();
    this.heel=new THREE.Vector3();
    this.dist=new Float32Array(4);
    mat.userData.contact={uBallLoad:this.ballLoad,uFeet:this.feet,
      uPlate:{value:this.plate},uLoad:{value:this.load}};
    mat.onBeforeCompile=patchBlades;
    this.mesh=new THREE.Mesh(geo,mat);
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=1;
    this.mesh.visible=false;
    this.forward=new THREE.Vector3();
    scene.add(this.mesh);
  }

  update(camera,height,match) {
    const G=CONFIG.atmosphere.pitchTexture.close;
    const k=1-THREE.MathUtils.smoothstep(camera.position.y,G.near,G.far);
    this.mesh.visible=k>0 && height>=G.minHeight;
    if(!this.mesh.visible) return;
    const f=camera.getWorldDirection(this.forward);
    const d=G.width*.33;
    // На длинном объективе у бровки нужный фрагмент дёрна может
    // находиться в шестидесяти метрах от треноги.
    const at=match?.ball.mesh.position;
    if(at && camera.fov<16) this.patch.value.set(at.x,at.z,G.width,k);
    else this.patch.value.set(camera.position.x+d*f.x,camera.position.z+d*f.z,G.width,k);
    this.mesh.geometry.instanceCount=G.bunches*(height>=900 ? 3 : 2);
    this.feet.value=0;
    this.ballLoad.value.set(0,0,0);
    if(!match) return;
    const p=match.ball.mesh.position;
    this.ballLoad.value.set(p.x,p.z,1-THREE.MathUtils.smoothstep(p.y-CONFIG.ball.radius,0,.036));
    // В пятне у камеры оставляем четыре ближайшие опоры. Дальний план
    // выходит выше, не обходит составы и не запрашивает матрицы костей.
    const center=this.patch.value;
    for(const player of match.allPlayers) {
      const body=player.group.position;
      if(!player.steps || (body.x-center.x)**2+(body.z-center.y)**2>G.width**2*.44) continue;
      for(const leg of player.steps.limbs) {
        const t=leg.toe.getWorldPosition(this.toe);
        if(t.y>.064) continue;
        const dist=(t.x-center.x)**2+(t.z-center.y)**2;
        let slot=this.feet.value;
        if(slot===4) {
          slot=0;
          for(let i=1;i<4;i++) if(this.dist[i]>this.dist[slot]) slot=i;
          if(this.dist[slot]<=dist) continue;
        } else this.feet.value++;
        const heel=leg.foot.getWorldPosition(this.heel);
        const dx=t.x-heel.x, dz=t.z-heel.z;
        this.plate[slot].set(heel.x-dx*.2,heel.z-dz*.2,1.53*dx,1.53*dz);
        this.load.setComponent(slot,1-THREE.MathUtils.smoothstep(t.y,.012,.064));
        this.dist[slot]=dist;
      }
    }
  }
}
