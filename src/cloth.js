// Физика считает крупные участки трикотажа на каждом шаге матча.
// Мелкую сетку восстанавливаем между четырьмя соседями в Т-позе.
// Поворачивать смещение после скиннинга нельзя — поднятое бедро
// тогда уедет вверх, а штанина продолжит двигаться в осях стадиона.
import * as THREE from 'three';
import { injectRim } from './rimlight.js';
import { Fabric } from './fabric.js';
import { contactShader } from './body-light.js';
import { tailoring } from './sleeves.js';

const vertex = /* glsl */`
  attribute vec4 aCloth; // свобода, сектор, ряд, сторона
  uniform vec2 uFabric[56];
  uniform vec4 uCuffs, uShear;
  uniform float uSleeve;
  varying vec2 vFold;
  varying vec3 vCut;
`;

const deform = /* glsl */`
  vec3 delta = vec3(0.);
  vFold = vec2(0.);
  vCut = position;
  if (aCloth.x > 0.) {
    float side = aCloth.w;
    if (aCloth.z < 0.) {
      // При сгибе ткань скапливается внутри локтя. Предплечье
      // отстаёт от взмаха, резинка у кисти закреплена маской.
      vFold = (side > 0. ? uCuffs.xy : uCuffs.zw) * aCloth.x;
      float x=abs(position.x);
      float bend=exp(-abs(x-.512)*18.);
      vec2 axis=normalize(position.yz-vec2(1.447-(x-.47)*.042,0.));
      float pleat=sin(x*154.+position.z*20.+vFold.y*115.);
      delta=vec3(-side*vFold.y*(.37+.67*bend),axis*(
         axis.y*vFold.x*.38+vFold.y*(.16+.28*pleat*bend)));
    } else {
      int row=int(aCloth.z);
      int first = row*8;
      int a = first+int(aCloth.y);
      int b = first+(int(aCloth.y)+1)%8;
      vec2 f=fract(aCloth.yz);
      vec2 l=mix(uFabric[a],uFabric[a+8],f.y);
      vec2 r=mix(uFabric[b],uFabric[b+8],f.y);
      vec2 top=mix(uFabric[a],uFabric[b],f.x);
      vec2 bottom=mix(uFabric[a+8],uFabric[b+8],f.x);
      vFold=aCloth.x*mix(l,r,f.x);
      bool shirt = row<2;
      vec2 outward = normalize(position.xz - (shirt ? vec2(0.) : vec2(.0885*side,.006)));
      float seam = shirt ? 1. : smoothstep(.012,.055,abs(position.x));
      float fullness = clamp(vFold.x+abs(vFold.y)*.43,-.005,.018);
      // Собранная коленом ткань идёт в косые складки. Между точками
      // контакта волну ограничивает расстояние до внутреннего шва.
      float crease=sin(119.*position.y+position.x*28.+position.z*13.+vFold.y*115.);
      float ripple=max(fullness,0.)*.17*crease;
      delta=vec3(outward.x*(vFold.x+ripple)*seam,vFold.y,outward.y*(vFold.x+ripple));
      vec3 tangent=vec3(outward.y,0.,-outward.x);
      float slip=shirt ? mix(uShear.x,uShear.y,smoothstep(1.,2.,aCloth.z))
                       : (side>0. ? uShear.z : uShear.w);
      slip*=seam*aCloth.x;
      delta+=tangent*slip;
      vFold.y+=slip*outward.x*.47;
      objectNormal+=tangent*slip*(shirt ? 6.6:10.5);
      float grade=(bottom.x-top.x)*(shirt ? 10. : 6.);
      objectNormal=normalize(objectNormal+aCloth.x*(
        vec3(0.,grade+max(fullness,0.)*crease*7.,0.)-tangent*(r.x-l.x)*(shirt ? 8. : 12.)));
    }
  }
`;

// Гребень и более узкая теневая впадина рядом. Расстояние вдоль
// поперечника складки задано в долях её ширины, высота — в метрах.
const knit = /* glsl */`
  float ridge(float d) {
    return exp2(-1.65*d*d)-.56*exp2(-3.9*(d-1.18)*(d-1.18));
  }
  float pleats(vec3 p, vec2 fold) {
    float x=abs(p.x), y=p.y, z=p.z;
    if (y<.61) return 0.;
    float side=smoothstep(.01,.17,x);
    float bias=sin(z*33.+p.x*22.+y*14.);
    if (y<.988) {
      // Скос от шва к бедру. Колено тянет переднюю кромку вверх:
      // долевые защипы расправляются, поперечные собираются у паха.
      float lift=smoothstep(.001,.028,fold.y);
      float inseam=y-.763-(.57+.23*lift)*x+.082*z+.46*fold.y+.009*bias;
      float pleat=x+.015*bias+.018*sin(16.*y+z*7.)+.56*fold.x;
      float thigh=smoothstep(.644,.767,y)*(1.-smoothstep(.916,1.,y));
      float tuck= .0021*ridge((pleat-.123-.22*(y-.86))/.014)
                + .0015*ridge((pleat-.061+.13*(y-.84))/.009)
                - .0018*ridge((x-.16+.12*(y-.9)+.008*bias)/.012);
      float press=.0035*ridge(inseam/.019)+.0022*ridge((inseam+.063-.16*x)/.012);
      return thigh*((1.-.72*lift)*tuck+(.43+lift)*press)
        +.0009*ridge((y-.659-.018*z+.004*bias)/.007);
    }
    if (x>.206) {
      // Перед внутренним сгибом локтя растёт пакет коротких морщин.
      // Гребни сходят на нет на натянутой стороне и у манжеты.
      float bend=smoothstep(.0003,.012,fold.y);
      float elbow=1.-smoothstep(.011,.113,abs(x-.51));
      float inside=smoothstep(-.038,.044,z);
      float crease=x-.504+.42*(y-1.435)+.22*z+fold.y+.009*bias;
      float tuck=.0027*ridge(crease/.013)+.0018*ridge((crease+.033+.28*z)/.009)
                +.0023*ridge((crease-.044+.45*(y-1.438))/.014);
      float cuff=uSleeve>.5 ? .721 : .397;
      float seam=x-cuff+.31*z-.14*(y-1.43)+.008*bias+.88*fold.x;
      float gather=.0022*ridge((seam+.042)/.013)-.0014*ridge((seam+.071-.24*z)/.015);
      return ((.3+bend)*(.53+inside)*elbow*tuck+gather
             +.0012*ridge((y-1.432-.11*z+.007*bias+.16*(x-.33))/.013))
             *smoothstep(.207,.256,x)*(1.-smoothstep(cuff-.03,cuff,x));
    }
    // Диагональные заломы от боковых швов. У цифры свободно и гладко,
    // у подола ткань сжимается и собирается с каждого бока по-своему.
    float waist=y-1.065+.69*fold.y+.4*fold.x+.013*bias;
    float hem= .0027*ridge((waist+.29*p.x-.057)/.015)
             + .0016*ridge((waist-.51*x+.04)/.012)
             - .0014*ridge((waist-.37*p.x+.037)/.01);
    float pull=x-.134-.21*(y-1.26)+.012*bias+fold.x;
    float seam=.0027*ridge(pull/.015)-.0024*ridge((pull+.032+.14*z)/.012);
    float shoulder=.0026*ridge((x-.118+.42*(y-1.4)+.24*z+.008*bias)/.012);
    return (hem*(1.-smoothstep(1.16,1.27,y)) + side*(
      seam*(1.-smoothstep(1.23,1.42,y)) + shoulder*smoothstep(1.27,1.39,y)))
      *smoothstep(1.017,1.065,y)*(1.-smoothstep(1.44,1.509,y));
  }
`;

// Изменение наклона полотна в координатах камеры. Берём производные
// после скиннинга, без касательных и без разрезов на границах UV.
// При скользящем угле и у дальних фигур убираем мелкий рельеф.
const relief = /* glsl */`
  float microHeight = 0.;
  if (cut<.017) microHeight=pleats(vCut,vFold);
  weaveLight+=microHeight*41.;
  vec2 dh=vec2(dFdx(microHeight),dFdy(microHeight));
  vec3 sx=-dFdx(vViewPosition), sy=-dFdy(vViewPosition);
  if (cut<.017) {
    vec3 tx=cross(sy,normal), ty=cross(normal,sx);
    float det=dot(sx,tx);
    vec3 tilt=(tx*dh.x+ty*dh.y)*sign(det)/max(abs(det),1.e-9);
    tilt*=1.-smoothstep(.004,.017,cut);
    normal=normalize(normal-tilt*inversesqrt(1.+4.*dot(tilt,tilt)));
  }
`;

function patchCloth(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n'+tailoring+vertex)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n'+deform)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed+=delta; transformed.x+=fitBody(position);');
  shader.fragmentShader='#define KIT_SURFACE\nuniform vec3 uMud; uniform float uSleeve; varying vec3 vCut; varying vec2 vFold;\n'+
    knit+shader.fragmentShader
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n'+relief)
    .replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 pCut = vCut;
      vec3 dx = fwidth(pCut);
      float cut = length(dx);
      float boot=1.-smoothstep(.103,.119,pCut.y);
      float sock=(1.-boot)*(1.-smoothstep(.46,.52,pCut.y));
      float fabric=1.-boot-sock;
      float weaveLight=1.;
      float dampCloth=.59;
      float scuff=0.;
      vec3 droplets=vec3(0.);
      if (cut < .024) {
        float detail = 1.-smoothstep(.004,.024,cut);
        float x = abs(pCut.x), y = pCut.y, z = pCut.z;
        float f = 0.;
        if (y>.115 && y<.52) {
          // Продольная резинка гетр, отворот и кромка над бутсой.
          float angle = atan(z, x-.092);
          f = .035*cos(angle*68.)*(1.-smoothstep(.001,.004,cut));
          f -= .17*exp(-abs(y-.45)*250.);
          f -= .23*exp(-abs(y-.12)*97.);
        } else if (y>.6) {
          float w = x>.216 ? y : pCut.x;
          float threads = w+.004*sin(40.*y+z*20.);
          float weave = cos(threads*1080.)*cos(y*1220.);
          f = .025*cos(threads*219.) + .032*weave*(1.-smoothstep(.001,.0035,cut));
          if (y>1. && x<.216) {
            float folds = y - 1.13 + pCut.x*.45 + z*.28 + vFold.y*.67 + vFold.x*.44;
            float waist = 1.-smoothstep(.04,.21,abs(y-1.08));
            float shoulder = smoothstep(.075,.185,x)*smoothstep(1.23,1.39,y);
            f += (.048*sin(folds*126.) + .032*sin(folds*215.+x*63.)) * waist;
            f += .13 * sin(x*164. + y*48. + z*27.) * shoulder;
          } else if (y<1.) {
            float pleat = (x-.076)*(1.-.42*(1.-y)) + .006*sin(41.*y+x*18.+z*8.+vFold.y*82.);
            f += (.076*cos(pleat*149.)+.031*sin(pleat*211.)) * smoothstep(.65,.91,y);
            f += 4.*vFold.y*sin(125.*(y+vFold.y)+x*42.);
            f -= .13*exp(-abs(y-.652)*215.);
          } else {
            f += .065*cos((y+z*.43+vFold.x)*155.+x*39.);
            float cuff=uSleeve>.5 ? .721 : .397;
            f-=.16*exp(-abs(x-cuff)*180.);
            f+=.062*cos(atan(y-1.434,z)*45.)*smoothstep(.718,.726,x);
          }
        }
        // Влага остаётся привязана к вещи в позе раскроя. Там, где
        // трикотаж сел в складку, вода впитывается широкой полосой.
        float pickup=.61+.39*cos(y*116.+x*22.+z*31.+vFold.y*102.);
        weaveLight=clamp(1.+f*2.+.21*(pickup-.5),.52,1.35);
        if(uWet>.0){
          vec2 warp=vec2(pCut.x+.37*z,y+.51*z)+uMud.z;
          float wet=texture2D(uCloudMap,warp*vec2(.96,.62)+.47).r;
          float edge=texture2D(uCloudMap,warp*vec2(2.4,1.6)+wet*.18).r;
          float soaked=smoothstep(.36,.72,.72*wet+.28*edge);
          float hollow=smoothstep(-.02,.015,-vFold.x);
          dampCloth=mix(.56,clamp(.17+.52*soaked+.18*hollow+.15*edge-.10*pickup,.10,1.),detail);
          diffuseColor.rgb*=1.-fabric*.17*soaked*hollow*detail;
          // На гетрах тёмные капли от выбитого грунта. На носке бутсы
          // остаётся светлая кожица воды, у подошвы набивается земля.
          if(y<.42){
            vec2 leather=vec2(z+.41*pCut.x,y-.79*pCut.x+.17*z);
            float wetLeg=pCut.x>0. ? uMud.x : uMud.y;
            vec2 stainUV=leather*vec2(40.,28.)+uMud.z;
            vec3 spot=beads(stainUV,cut*31.);
            float grit=texture2D(uCloudMap,stainUV*.63+edge*.27).r;
            float ring=(1.-smoothstep(.052,.20,y))*(.36+.56*grit);
            float spray=spot.z*(1.-smoothstep(.09,.36,y));
            scuff=detail*wetLeg*clamp(ring+spray+.19*smoothstep(.58,.90,grit),0.,1.);
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.077,.045,.021),scuff*.57);
            droplets=beads(leather*102.+uMud.z,cut*89.)*boot*detail;
          }
        }
        diffuseColor.rgb *= 1.+f*detail;
      }
    `);
  const c = this.userData.cloth;
  shader.uniforms.uMud = {value:this.userData.mud};
  shader.uniforms.uFit = {value:this.userData.fit ?? 1};
  shader.uniforms.uSleeve = this.userData.sleeve || {value:0};
  shader.uniforms.uFabric = {value:c.shell};
  shader.uniforms.uCuffs = {value:c.arms};
  shader.uniforms.uShear = {value:c.shear};
  // Единственный слот на материале, общий текст программы всех игроков.
  injectRim(shader, this.userData.rimScale ?? 1);
  contactShader(shader,this,'vCut');
}

export function makeClothMaterial(mat) {
  mat.onBeforeCompile=patchCloth;
  // X и Y — недавние брызги на левой и правой ноге. Z сдвигает
  // рисунок ткани, чтобы на разных фигурах не совпадали пятна.
  mat.userData.mud=new THREE.Vector3(0,0,17.83*(mat.userData.fit ?? 1));
  return mat.userData.cloth=new Fabric();
}

// Один атрибут на всех. Копии вершины по шву получают одинаковые веса,
// в том числе на подвороте и на границе двух зон атласа.
export function bakeClothMask(geometry) {
  if (geometry.hasAttribute('aCloth')) return geometry.getAttribute('aCloth');
  const uv1=geometry.getAttribute('uv1'), pos=geometry.getAttribute('position');
  const mask=new THREE.BufferAttribute(new Float32Array(4*pos.count),4);
  for (let i=0;i<pos.count;i++) {
    const w=uv1?.getX(i);
    if (!w) continue;
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    const side=x>0 ? 1:-1;
    if (uv1.getY(i)<-.5) {
      mask.setXYZW(i,w,0,-1,side);
      continue;
    }
    const shirt=y>.97;
    const u=Math.atan2(shirt ? x : x-side*.0885,shirt ? z : z-.006)*4/Math.PI;
    const base=shirt ? 0 : side>0 ? 3:5;
    const t=shirt ? (1.304-y)*8 : (.8-y)/.157;
    // Не выбираем следующий участок на последнем ряду или секторе.
    const row=base+THREE.MathUtils.clamp(t,0,shirt ? 1.99999:.99999);
    mask.setXYZW(i,w,Math.min(7.99999,(u+8)%8),row,side);
  }
  geometry.setAttribute('aCloth',mask);
  return mask;
}

const axis=new THREE.Vector3(), fore=new THREE.Vector3();
const hips=new THREE.Quaternion(), chest=new THREE.Quaternion(), arm=new THREE.Quaternion();

// Итоговые повороты после смешивания поз. Работает и для прыжка,
// и для удара из положения стоя, где скорость игрока почти нулевая.
export function updateCloth(p,dt) {
  const f=p.cloth, rig=p.steps;
  f.vx=p.vel.x; f.vz=p.vel.z; f.yaw=p.rot;
  if (rig) {
    hips.copy(rig.rootQ).multiply(rig.hips.quaternion);
    chest.copy(hips).multiply(rig.spine.quaternion).multiply(rig.mid.quaternion).multiply(rig.chest.quaternion);
    f.height=p.group.position.y+axis.copy(rig.hips.position).applyQuaternion(rig.rootQ).y*.01;
    f.twist=axis.set(0,0,1).applyQuaternion(chest).x;
    f.inhale=rig.breath||0;
    // Проекция силы тяжести на наклонённую грудь. До поворота
    // в локальные оси вертикаль одинакова при любом азимуте игрока.
    axis.set(0,-1,0).applyQuaternion(arm.copy(chest).invert());
    f.downX=axis.x; f.downZ=axis.z;
    for (let i=0;i<2;i++) {
      const part=f.limbs[i], l=rig.limbs[i];
      part.thigh=axis.set(0,1,0).applyQuaternion(l.upper.quaternion).applyQuaternion(hips).z;
      arm.copy(chest).multiply(l.shoulder.quaternion).multiply(l.arm.quaternion);
      part.arm=axis.set(0,1,0).applyQuaternion(arm).z;
      part.raise=THREE.MathUtils.smoothstep(axis.y,-.56,.73);
      fore.set(0,1,0).applyQuaternion(l.fore.quaternion).applyQuaternion(arm);
      part.bend=THREE.MathUtils.clamp(1-axis.dot(fore),0,1.3);
    }
  }
  f.advance(dt);
}
