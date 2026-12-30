// Три слоя коротких стеблей. На видеокарту уходит один список видимых
// участков. Корни закреплены в координатах поля, камера меняет лишь густоту.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { pitchLight } from './stadium-light.js';
import { mowerGLSL } from './turf.js';
import { marksGLSL } from './ground-marks.js';

const shape=/* glsl */`
  uniform vec4 uPatch;
  uniform sampler2D uRelief;
  uniform float uWet,uWear,uLevel,uFlood;
  uniform vec2 uWorldSize;
  uniform vec3 uBallLoad;
  uniform int uFeet;
  uniform vec4 uPlate[4];
  uniform vec4 uLoad;
  attribute vec4 aBunch;
  attribute vec3 aFan;
  attribute vec4 aTile;
  varying vec3 vLeaf;
  uniform vec4 uRoof;
  uniform vec3 uWinter;
  float pressure(vec2 rel, float force) {
    return force*(1.-smoothstep(.0022,.0115,dot(rel,rel)));
  }
`;
const blades=/* glsl */`
  // На разреженном слое раздвигаем пучок и рассеиваем листья по
  // площади участка. С соседней плиткой не совпадают ни пробелы, ни веера.
  float sparse=smoothstep(.14,.63,aTile.z);
  vec2 shift=vec2(aTile.w,aTile.w*73.31);
  vec2 offset=fract(aBunch.xy+shift+aFan.xy*(.032+.28*sparse))-.5;
  vec2 root=aTile.xy+offset*aTile.z;
  float range=length(root-uPatch.xy)/(aTile.z*uPatch.z);
  float h=(1.-smoothstep(.41+.17*aBunch.w,1.,range))*uPatch.w;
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
    // Скос кромки и второй изгиб у кончика. В пучке лезвия
    // расходятся веером, каток пригибает их вместе по ходу покоса.
    vec2 nap;
    float roll=swath(root,uWorldSize.x*.5,(aBunch.w-.5)*.075,nap);
    float t=position.y;
    vec2 toEye=cameraPosition.xz-root;
    vec2 edge=normalize(vec2(toEye.y,-toEye.x)+.00001);
    float halfWidth=(.00068+.00102*aFan.z)*(1.+sparse*.72);
    vec2 width=edge*(position.x*halfWidth);
    vec2 fan=aFan.xy*(.55+.68*aBunch.z);
    float bend=roll*(.002+.006*aFan.z)+.007*(soil.a-.5);
    vec2 lean=fan*(.006*t+.009*t*t)+nap*(bend*t*t);
    vec2 p=root+(width+lean+push*pressed*t*.31)*h;
    float len=.012+.014*aBunch.z+.006*(soil.a-.5)-.0025*soil.g;
    float y=len*t*h*(1.-.94*pressed)*(1.-.67*uWinter.x);
    transformed=vec3(p.x,y-.0007,p.y);
  }
  vMapUv=vec2(.5)+root/uWorldSize*vec2(1.,-1.);
  // Тёмная пазуха у корня, освещённый сгиб и более светлый свежий
  // срез. Поперёк листа тон зависит от угла к солнцу и от ребра.
  float facet=dot(aFan.xy,normalize(uRoof.xy+.00001))*(1.-uFlood);
  float fold=position.x*(.26+.13*facet);
  float value=.12+1.02*position.y+.41*aBunch.w+.26*facet+fold;
  float shade=h*(1.-.83*sparse);
  vLeaf=vec3(mix(1.,value,shade)*(1.-.45*pressed),shade*(aBunch.w-.5),position.y);
`;

function patchBlades(shader) {
  pitchLight.call(this,shader);
  shader.uniforms.uPatch=this.userData.patch;
  Object.assign(shader.uniforms,this.userData.contact);
  shader.uniforms.uWorldSize={ value:new THREE.Vector2(CONFIG.field.length,CONFIG.field.width) };
  shader.vertexShader=mowerGLSL+marksGLSL+shape+shader.vertexShader.replace('#include <begin_vertex>','vec3 transformed;\n'+blades);
  shader.fragmentShader='#define GRASS_TIPS\nvarying vec3 vLeaf;\n'+shader.fragmentShader.replace(
    '#include <opaque_fragment>',`
    float dryLeaf=vLeaf.y*(1.-white)*(1.-uWinter.x);
    outgoingLight*=max(.18,vLeaf.x)*vec3(1.+.72*dryLeaf,1.+.15*dryLeaf,1.-.39*dryLeaf);
    #include <opaque_fragment>`);
}

// Форма одного участка. Короткий срез сверху и более узкая вторая
// пара вершин отличают лезвие от треугольного колышка.
function grassTile(count) {
  const geo=new THREE.InstancedBufferGeometry();
  const pos=[], bunch=[], fan=[], index=[];
  let state=625;
  const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<count;i++) {
    const x=rand(),z=rand(),angle=rand()*6.283;
    for(let j=0;j<3;j++){
      const u=x+rand()*.041,v=z+rand()*.041,length=rand(),color=rand();
      const a=angle+j*2.094+rand()-.5,lean=.24+.87*rand(),w=rand();
      const dx=lean*Math.sin(a),dz=lean*Math.cos(a);
      const k=pos.length/3;
      pos.push(-1,0,0, 1,0,0, -.81,.55,0, .81,.55,0, -.05-.36*w,.90+.095*color,0, .06+.21*w,1,0);
      for(let n=0;n<6;n++) {
        bunch.push(u,v,length,color);
        fan.push(dx,dz,w);
      }
      index.push(k,k+1,k+2,k+2,k+1,k+3,k+2,k+3,k+4,k+4,k+3,k+5);
    }
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('aBunch',new THREE.Float32BufferAttribute(bunch,4));
  geo.setAttribute('aFan',new THREE.Float32BufferAttribute(fan,3));
  geo.setIndex(index);
  return geo;
}

export class NearGrass {
  constructor(scene,texture) {
    const G=CONFIG.atmosphere.pitchTexture.close;
    this.patch={value:new THREE.Vector4(0,0,G.radius,1)};
    const geo=grassTile(G.bunches);
    const capacity=G.tiles.length*(2*G.radius+3)**2;
    this.tiles=new THREE.InstancedBufferAttribute(new Float32Array(4*capacity),4);
    geo.setAttribute('aTile',this.tiles.setUsage(THREE.DynamicDrawUsage));
    this.frustum=new THREE.Frustum();
    this.projection=new THREE.Matrix4();
    this.bounds=new THREE.Sphere();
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
    scene.add(this.mesh);
  }

  // Не обходим газон целиком. Даже на широком угле проверяем лишь
  // небольшую окрестность, а отдельные стебли считает видеокарта.
  visibleTiles(camera,height) {
    const G=CONFIG.atmosphere.pitchTexture.close, patch=this.patch.value;
    const cells=G.radius+1, sphere=this.bounds;
    this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection);
    let count=0;
    for(let level=G.tiles.length-1;level>=0;level--) {
      const size=G.tiles[level];
      const x0=Math.round(patch.x/size),z0=Math.round(patch.y/size);
      sphere.radius=.71*size+.045;
      for(let z=z0-cells;z<=z0+cells;z++)for(let x=x0-cells;x<=x0+cells;x++) {
        const px=x*size,pz=z*size;
        if((px-patch.x)**2+(pz-patch.y)**2>(cells*size)**2)continue;
        sphere.center.set(px,.015,pz);
        if(!this.frustum.intersectsSphere(sphere))continue;
        const seed=(Math.imul(x,73856093)^Math.imul(z,19349663)^Math.imul(level,83492791))>>>0;
        this.tiles.setXYZW(count++,px,pz,size,(seed&65535)/65536);
      }
    }
    // В телеобъектив может попасть весь круг сразу. В таком случае
    // уменьшаем радиус плавно. Если убирать стебли из каждого участка,
    // они будут мигать в центре при каждом движении камеры.
    if(count>G.budget) {
      patch.z*=Math.sqrt(G.budget/count);
      let visible=0;
      const data=this.tiles.array;
      for(let i=0;i<count*4;i+=4) {
        const r=(patch.z+1)*data[i+2];
        if((data[i]-patch.x)**2+(data[i+1]-patch.y)**2<=r*r)
          this.tiles.setXYZW(visible++,data[i],data[i+1],data[i+2],data[i+3]);
      }
      count=visible;
    }
    this.tiles.clearUpdateRanges();
    if(count)this.tiles.addUpdateRange(0,count*4);
    this.tiles.needsUpdate=true;
    const geo=this.mesh.geometry;
    geo.instanceCount=count;
    const bunches=height>=900?G.bunches:Math.round(G.bunches*.625);
    geo.setDrawRange(0,bunches*36);
  }

  update(camera,height,match) {
    const G=CONFIG.atmosphere.pitchTexture.close;
    const k=1-THREE.MathUtils.smoothstep(camera.position.y,G.near,G.far);
    this.mesh.visible=k>0 && height>=G.minHeight;
    if(!this.mesh.visible)return;
    // Длинный объектив у бровки видит землю вокруг мяча, а не под штативом.
    const at=match && camera.fov<16 ? match.ball.mesh.position : camera.position;
    this.patch.value.set(at.x,at.z,G.radius,k);
    this.visibleTiles(camera,height);
    this.feet.value=0;
    this.ballLoad.value.set(0,0,0);
    if(!match)return;
    const p=match.ball.mesh.position;
    this.ballLoad.value.set(p.x,p.z,1-THREE.MathUtils.smoothstep(p.y-CONFIG.ball.radius,0,.036));
    // В пятне у камеры оставляем четыре ближайшие опоры. Дальний план
    // выходит выше, не обходит составы и не запрашивает матрицы костей.
    const center=this.patch.value;
    for(const player of match.allPlayers) {
      const body=player.group.position;
      if(!player.steps || (body.x-center.x)**2+(body.z-center.y)**2>(G.radius*G.tiles[1])**2) continue;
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
