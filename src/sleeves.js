// В GLB два кроя до локтя и до запястья. Второй канал UV1 у рукавов
// помечен -1 и -2. Выбираем индексы при надевании формы, без удвоения
// вершин в памяти и без второго вызова рисования.
import { contactShader } from './body-light.js';
import { skinDetail } from './face.js';
import * as THREE from 'three';
import { CONFIG } from './config.js';

const cache=new WeakMap();
const levels=new WeakMap();
const plans=new WeakMap();

// Кроме полной сетки в GLB лежат ещё два списка треугольников по тем же
// точкам: средний план по кольцам выкройки и общий, упрощённый до
// нескольких миллиметров. Читаем их один раз, до копий игрока.
export async function prepareBody(gltf) {
  const pending=[];
  gltf.scene.traverse(o=>{
    const {fieldIndex,distantIndex}=o.geometry?.userData ?? {};
    if(fieldIndex==null) return;
    pending.push(Promise.all([fieldIndex,distantIndex].map(id=>gltf.parser.getDependency('accessor',id)))
      .then(([field,distant])=>plans.set(o.geometry,{field,distant})));
  });
  await Promise.all(pending);
  return gltf;
}

// Общий план считаем в пикселях: на кадре вдвое выше фигура вдвое крупнее.
export function chooseBody(mesh,range) {
  const set=levels.get(mesh?.geometry);
  if(!set) return;
  const small=range*1080/CONFIG.render.targetHeight, now=mesh.geometry;
  if(small>28) mesh.geometry=set.distant;
  else if(range<13) mesh.geometry=set.close;
  else if(small<26 ? range>15 || now===set.distant : now===set.close) mesh.geometry=set.field;
}

function indexed(source,indices) {
  const geo=new THREE.BufferGeometry();
  for (const [key,attr] of Object.entries(source.attributes)) geo.setAttribute(key,attr);
  geo.setIndex(indices);
  return geo;
}

// На общем плане точек в сорок раз меньше. Переносим их в свой короткий
// буфер, чтобы видеокарта не собирала их по всей ближней сетке.
function compact(source,index) {
  const order=new Map(), ids=new Uint16Array(index.count);
  for(let i=0;i<ids.length;i++) {
    const v=index.getX(i);
    if(!order.has(v))order.set(v,order.size);
    ids[i]=order.get(v);
  }
  const geo=new THREE.BufferGeometry();
  for(const [key,{array,itemSize,normalized}] of Object.entries(source.attributes)) {
    const data=new array.constructor(order.size*itemSize);
    let at=0;
    for(const v of order.keys())for(let k=0;k<itemSize;k++)data[at++]=array[v*itemSize+k];
    geo.setAttribute(key,new THREE.BufferAttribute(data,itemSize,normalized));
  }
  geo.setIndex(new THREE.BufferAttribute(ids,1));
  return geo;
}

// Один и тот же разрез нужен и на поле, и в повторе. Во время наезда
// камеры меняется только сетка, выбранный комплект остаётся на месте.
function cuts(source,split) {
  if(!cache.has(source)) {
    // К этому моменту уже готова общая маска движения ткани.
    const plan=plans.get(source), close=split(source);
    const parts=[close];
    if(plan)parts.push(split(indexed(source,plan.field)),split(compact(source,plan.distant)));
    cache.set(source,close);
    for(const style of Object.keys(close)) {
      const [near,field,distant]=parts.map(p=>p[style]);
      for(const p of parts) {
        cache.set(p[style],p);
        if(plan)levels.set(p[style],{close:near,field,distant});
      }
    }
  }
  return cache.get(source);
}

// У длинного рукава достаточно нескольких сантиметров запястья
// под манжетой. Для локтя и бицепса внутри закрытой трубы не рисуем
// второй слой — при сильном сгибе он мог проткнуть сборку рукава.
function splitSkin(source) {
  const pos=source.attributes.position;
  const ids=source.index.array, exposed=[], keeper=[];
  for(let i=0;i<ids.length;i+=3) {
    const x=Math.max(Math.abs(pos.getX(ids[i])),Math.abs(pos.getX(ids[i+1])),Math.abs(pos.getX(ids[i+2])));
    if(x<.31 || x>.7215) exposed.push(ids[i],ids[i+1],ids[i+2]);
    // При двух готовых перчатках запястье целиком закрыто
    // манжетой и длинным рукавом. Голые пальцы остались у полевых.
    if(x<.31) keeper.push(ids[i],ids[i+1],ids[i+2]);
  }
  return {short:source,long:indexed(source,exposed),keeper:indexed(source,keeper)};
}

export function skinGeometry(source,style,gloved=false) {
  const pair=cuts(source,splitSkin);
  return gloved ? pair.keeper : style ? pair.long : pair.short;
}

function splitKit(source) {
  const tag=source.getAttribute('uv1');
  const both=source.index.array;
  const short=[],long=[];
  for(let i=0;i<both.length;i+=3) {
    const kind=Math.round(-tag.getY(both[i]));
    if(kind!==2) short.push(both[i],both[i+1],both[i+2]);
    if(kind!==1) long.push(both[i],both[i+1],both[i+2]);
  }
  return {short:indexed(source,short),long:indexed(source,long)};
}

export function kitGeometry(source,style) {
  if(!source.hasAttribute('uv1')) return source;
  const pair=cuts(source,splitKit);
  return style ? pair.long : pair.short;
}

export function dressPlayers(players,style) {
  for (const p of players) {
    p.sleeve.value=p.isKeeper ? 1 : style==='winter' ? 2 : style==='long' ? 1 : 0;
    if (p.kitMesh) p.kitMesh.geometry=kitGeometry(p.kitMesh.geometry,p.sleeve.value);
    if (p.skinMesh) p.skinMesh.geometry=skinGeometry(p.skinMesh.geometry,p.sleeve.value,p.gloves?.length===2);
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

// Когда рука поднимается или ладонь разворачивается, кость крутится и
// вокруг своей оси. У человека этот поворот нарастает вдоль руки, а дельта
// и рукав у проймы остаются на месте. В скелете таких промежуточных костей
// нет, и плечо сжималось в жгут. Возвращаем началу каждого звена поворот
// его родителя. Номера костей проверяет tools/body-model-test.mjs.
export const armRoll = /* glsl */`
  #ifdef USE_SKINNING
  mat4 easeRoll(mat4 m,float id) {
    bool upper=id==8. || id==12.;
    if(!upper && id!=9. && id!=13.) return m;
    float x=abs(position.x);
    float part=clamp(upper ? (.5-x)/.26 : (.76-x)/.24,0.,1.);
    if(part<=0.) return m;
    mat4 parent=getBoneMatrix(upper ? 3. : id-1.);
    vec3 y=normalize(m[1].xyz), z=normalize(m[2].xyz);
    vec3 up=normalize(parent[1].xyz), front=normalize(parent[2].xyz);
    float whole=1.+dot(normalize(parent[0].xyz),normalize(m[0].xyz))+dot(up,y)+dot(front,z);
    float angle=-2.*part*atan(dot(front,y)-dot(up,z),max(.25,whole));
    float c=cos(angle), s=sin(angle);
    // Ось плеча и предплечья в позе привязки.
    float slope=upper ? -.0619:-.0306, axis=1.4402-.5124*slope;
    slope*=sign(position.x);
    return m*mat4(1.,(1.-c)*slope,-s*slope,0., 0.,c,s,0., 0.,-s,c,0., 0.,(1.-c)*axis,-s*axis,1.);
  }
  #endif
`;
export const rolledArm = /* glsl */`
  #include <skinbase_vertex>
  #ifdef USE_SKINNING
    if(position.y>1.2 && abs(position.x)>.12) {
      boneMatX=easeRoll(boneMatX,skinIndex.x);
      boneMatY=easeRoll(boneMatY,skinIndex.y);
      boneMatZ=easeRoll(boneMatZ,skinIndex.z);
      boneMatW=easeRoll(boneMatW,skinIndex.w);
    }
  #endif
`;

// Рисунок кожи остаётся в координатах выкройки при повороте и сгибе.
// Одна карта пор с лицом. На расстоянии отдельные поры и складки
// уходят раньше крупных цветовых переходов под рукавом и у суставов.
const complexion=/* glsl */`
  uniform sampler2D uLimbs;
  uniform vec2 uGrip;
  float softSpot(float x) { return exp2(-1.44*x*x); }
  // Сухожилия, вены и кости под кожей из tools/paint-limb-map.py. XY —
  // прирост высоты на соседний пиксель, Z — вена. Угол вокруг конечности
  // дифференцируем сами: у шва atan производная экрана даёт полосу.
  vec3 limbRelief(vec3 p,vec3 px,vec3 py,float footprint) {
    float side=sign(p.x), x=abs(p.x), span, radius;
    vec2 at, q, qx, qy, dl;
    if(p.y>.9) {
      float flatten=1.04+.42*smoothstep(.62,.775,x)+1.65*smoothstep(.77,.86,x);
      q=vec2((p.y-max(1.4325,1.4691-.0466*x))*flatten,p.z);
      qx=vec2(px.y*flatten,px.z); qy=vec2(py.y*flatten,py.z);
      at.x=clamp((x-.42)/.96,.001,.499);
      dl=side*vec2(px.x,py.x);
      span=.96; radius=.036;
    } else {
      q=vec2(p.z,x-.0915);
      qx=vec2(px.z,side*px.x); qy=vec2(py.z,side*py.x);
      at.x=clamp(.5+(p.y-.455)/.60,.501,.999);
      dl=vec2(px.y,py.y);
      span=.60; radius=.058;
    }
    at.y=atan(q.y,q.x)*.1591549;
    vec2 around=vec2(q.x*qx.y-q.y*qx.x,q.x*qy.y-q.y*qy.x)*radius/max(1.e-6,dot(q,q));
    float lod=max(0.,log2(footprint/.0005));
    vec4 map=textureLod(uLimbs,at,lod);
    vec2 slope=(map.xy*2.-1.00392)*.7;
    // Сжатый кулак и рывок выгоняют вены наружу. Их края берём с карты:
    // экранная производная рвёт линию в один пиксель на пунктир.
    float tense=p.y>.9 ? (p.x>0. ? uGrip.x:uGrip.y) : max(uGrip.x,uGrip.y);
    float swell=mix(.42,1.,smoothstep(.04,.52,tense));
    vec2 next=max(1.5,exp2(lod))/vec2(2048.,512.);
    vec2 rise=vec2(textureLod(uLimbs,at+vec2(next.x,0.),lod).z,textureLod(uLimbs,at+vec2(0.,next.y),lod).z)-map.z;
    slope+=.001*swell*rise/(next*vec2(span,6.2832*radius));
    return vec3(slope.x*dl+slope.y*around,map.z*swell);
  }
  vec3 tiltNormal(vec3 N,vec3 P,vec2 dh) {
    vec3 X=dFdx(P), Y=dFdy(P), Tx=cross(Y,N), Ty=cross(N,X);
    float area=dot(X,Tx);
    vec3 slope=(Tx*dh.x+Ty*dh.y)*sign(area)/max(1.e-10,abs(area));
    return normalize(N-slope*min(1.,.55/max(.001,length(slope))));
  }
  void limbSkin(vec3 p, vec2 digit, float detail, float fine,
                out vec3 tone, out float layer, out float varnish) {
    float x=abs(p.x), y=p.y, z=p.z;
    vec2 a=vec2(p.x+.61*z-.21*y,y-.47*z);
    vec2 b=vec2(z-.33*y+.45*p.x,y+.73*p.x+.18*z);
    float blush=skinGrain(a*1.67+.83);
    float fleck=skinGrain(b*5.9);
    float pore=skinGrain(a*16.4+.42);
    float grain=skinGrain(b*32.7);
    float press=0., warmth=0., fold=0., bone=0.;
    if(y<.9) {
      float u=x-.092;
      float front=smoothstep(-.02,.054,z);
      float cap=softSpot((y-.534-.09*u)/.035)*softSpot(u/.039);
      warmth=.48*cap+.34*softSpot((y-.532)/.048);
      bone=cap*front;
      fold=.38*softSpot((y-.505-.19*u-2.9*u*u+.003*blush)/.0028)*softSpot(u/.029)*front;
      fold+=.52*softSpot((y-.527+.14*u+.004*fleck)/.0041)*(1.-front)*softSpot(u/.035);
      press=.8*smoothstep(.58,.682,y)+.33*(1.-smoothstep(.47,.495,y));
    } else {
      float v=y-1.44;
      float front=smoothstep(-.021,.026,z);
      float joint=softSpot((x-.512)/.047);
      warmth=joint*(.95-.58*front)+.61*softSpot((x-.866)/.015)*smoothstep(-.004,.006,v+.0065);
      fold=.67*front*softSpot(v/.028)*softSpot((x-.508+.14*v-2.3*v*v+.004*blush)/.0022);
      fold+=.22*(1.-front)*softSpot((x-.516-.21*v+.003*blush)/.0043);
      fold+=.37*(1.-smoothstep(-.024,.002,v))*softSpot((x-.773-.17*z)/.0022);
      bone=softSpot((x-.566)/.083)*smoothstep(.0,.034,v);
      // Тень короткого рукава запечена в сетке, у длинного она здесь.
      if(uSleeve>.5)press=.67*(1.-smoothstep(.755,.795,x));
    }
    float mottling=.54*blush+.35*fleck+.25*fine*pore;
    tone=1.+detail*(vec3(.86,.63,.54)*mottling
        +vec3(.055,-.093,-.123)*warmth+.057*bone
        -vec3(.51,.54,.58)*press-vec3(.13,.21,.22)*fold*fine);
    layer=fine*(.00042*pore+.00032*grain-.00048*fold)+.00033*fleck;
    varnish=0.;
    if(digit.x>.1) {
      // Две складки на сгибах и ногтевая пластинка. На ладонной
      // стороне палец теплее и чуть светлее, особенно на подушечках.
      float t=digit.x, up=digit.y;
      float crease=softSpot((t-.427)/.022)+.67*softSpot((t-.708)/.019);
      float nailDist=pow(abs((t-.87)/.094),3.)+pow(max(0.,1.-up)*3.64,1.4);
      float nail=1.-smoothstep(.78,1.19,nailDist);
      float rim=softSpot((nailDist-1.17)/.34);
      float tip=smoothstep(.93,.959,t);
      tone+=detail*(vec3(.16,.058,.052)*(1.-smoothstep(-.78,.42,up))
        -.095*crease-.088*rim+vec3(.04,-.084,-.054)*softSpot((t-.43)/.066));
      tone+=nail*detail*(vec3(.64,.50,.49)+tip*vec3(.28,.51,.5));
      layer+=fine*(.00024*nail-.00013*rim-.00021*crease);
      varnish=nail;
    }
  }
`;

// Пока карта грузится, кожа ровная.
let limbs;
function limbMap() {
  if(limbs)return limbs;
  const flat=new THREE.DataTexture(new Uint8Array([128,128,0,255]),1,1);
  flat.needsUpdate=true;
  limbs={value:flat};
  if(typeof document!=='undefined') {
    new THREE.TextureLoader().load('./textures/limbs.png'+new URL(import.meta.url).search,map=>{
      map.flipY=false;
      map.wrapT=THREE.RepeatWrapping;
      limbs.value=map;
    });
  }
  return limbs;
}

// Тонкие перчатки полевого. У вратаря своя объёмная пара.
// Сам рукав теперь находится на сетке формы.
export function sleeveShader(shader,mat) {
  shader.uniforms.uSleeve=mat.userData.sleeve;
  shader.uniforms.uKnitLight={value:CONFIG.player.emissive.kit};
  shader.uniforms.uFit={value:mat.userData.fit};
  shader.uniforms.uGrip={value:mat.userData.grip};
  shader.uniforms.uLimbs=limbMap();
  const common='uniform float uSleeve; varying vec3 vArm; varying vec2 vDigit;\n';
  shader.vertexShader=common+tailoring+'uniform vec2 uGrip;\n#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\n'+shader.vertexShader
    .replace('#include <skinning_pars_vertex>','#include <skinning_pars_vertex>\n'+armRoll)
    .replace('#include <skinbase_vertex>',rolledArm)
    .replace('#include <beginnormal_vertex>',/* glsl */`
    #include <beginnormal_vertex>
    vec3 palm=position;
    vec3 surface=normal;
    if (uv.x>1.8) {
      // В плоскости ладони гнём дугу, а не укорачиваем фаланги.
      // Радиус меняется обратно пропорционально углу. Толщина пальца
      // остаётся прежней. Поворачиваем и нормаль, и припуск перчатки.
      float side=sign(position.x);
      float grip=side>0. ? uGrip.x : uGrip.y;
      float phi=uv.x-2.;
      float angle=phi*grip;
      float c=cos(angle), s=side*sin(angle);
      mat2 turn=mat2(c,-s,s,c);
      vec2 arc=vec2(side*sin(phi),cos(phi));
      vec2 joint=vec2(side*.878,1.4325);
      float radius=uv.y/(1.+grip);
      vec2 axis=vec2(0.,1.);
      palm.xy=joint+turn*(position.xy-joint-uv.y*(arc-axis)+radius*arc)-radius*axis;
      surface.xy=turn*normal.xy;
      objectNormal=surface;
    }`)
    .replace('#include <begin_vertex>',/* glsl */`
    #include <begin_vertex>
    transformed=palm;
    transformed.x+=fitBody(position);
    float xArm=abs(position.x);
    vArm=position;
    vDigit=uv1;
    if (uSleeve>1.5 && xArm>.704 && position.y>1.2) {
      transformed+=surface*.0026*smoothstep(.766,.79,xArm);
    }`);
  shader.fragmentShader=common+'#define LONG_SLEEVES\nuniform float uKnitLight;\n'+complexion+
    shader.fragmentShader.replace('#include <color_fragment>',/* glsl */`
      #include <color_fragment>
      #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
        totalEmissiveRadiance*=vColor.rgb;
      #endif
      bool covered=uSleeve>1.5 && abs(vArm.x)>.743;
      vec3 armX=dFdx(vArm), armY=dFdy(vArm);
      float footprint=length(abs(armX)+abs(armY));
      float skinClose=uBody.x*(1.-smoothstep(.005,.016,footprint));
      float skinFine=1.-smoothstep(.0009,.004,footprint);
      float relief=0., nailLight=0.;
      vec3 limb=vec3(0.);
      if(covered) {
        float x=abs(vArm.x);
        vec3 fabric=vec3(.011,.035,.186)*(1.+.23*cos(330.*x)*(1.-smoothstep(.79,.81,x)));
        fabric+=vec3(.036,.040,.048)*exp(-450.*abs(x-.79));
        float rib=atan(vArm.y-1.433,vArm.z);
        float weave=cos(x*380.+rib*.6)*cos(rib*32.);
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          fabric*=vColor.rgb;
        #endif
        diffuseColor.rgb=fabric*(1.+.046*weave);
        totalEmissiveRadiance=diffuseColor.rgb*uKnitLight;
      } else if(skinClose>.0) {
        vec3 pigment;
        limbSkin(vArm,vDigit,skinClose,skinFine,pigment,relief,nailLight);
        // К пальцам рельеф ладони сходит на нет, у них свои складки.
        limb=limbRelief(vArm,armX,armY,footprint)*(1.-smoothstep(.0,.07,vDigit.x));
        pigment+=skinClose*limb.z*vec3(-.075,-.022,.016);
        relief*=skinFine;
        diffuseColor.rgb*=pigment;
        totalEmissiveRadiance*=pigment*(1.-.42*skinClose);
      }`)
    .replace('#include <normal_fragment_maps>',/* glsl */`
      #include <normal_fragment_maps>
      if(!covered && skinClose>0.) {
        normal=tiltNormal(normal,-vViewPosition,skinClose*(limb.xy+vec2(dFdx(relief),dFdy(relief))));
      }`);
  skinDetail(shader);
  contactShader(shader,mat,'vArm');
}
