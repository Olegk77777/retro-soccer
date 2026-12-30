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
      float thigh=smoothstep(.662,.773,y)*(1.-smoothstep(.916,1.,y));
      float tuck= .0021*ridge((pleat-.123-.22*(y-.86))/.014)
                + .0015*ridge((pleat-.061+.13*(y-.84))/.009)
                - .0018*ridge((x-.16+.12*(y-.9)+.008*bias)/.012);
      float press=.0035*ridge(inseam/.019)+.0022*ridge((inseam+.063-.16*x)/.012);
      float crease=x-.152+.17*(y-.886)+.013*bias+.31*fold.y;
      float crotch=y-.769-.78*x-.15*z+.01*bias;
      float pull=.0022*ridge(crease/.009)+.0023*ridge(crotch/.013)
        -.0015*ridge((crotch+.021+.11*x)/.007);
      return thigh*((1.-.72*lift)*tuck+(.3+lift)*press+(.35+.55*lift+.14*bias)*pull)
        +.00085*ridge((y-.685-.018*z+.004*bias)/.007);
    }
    float sleeve=0.;
    if (x>.181) {
      // Перед внутренним сгибом локтя растёт пакет коротких морщин.
      // Гребни сходят на нет на натянутой стороне и у манжеты.
      float bend=smoothstep(.0003,.012,fold.y);
      float elbow=1.-smoothstep(.011,.113,abs(x-.51));
      float inside=smoothstep(-.038,.044,z);
      float crease=x-.504+.42*(y-1.435)+.22*z+fold.y+.009*bias;
      float tuck=.0027*ridge(crease/.013)+.0018*ridge((crease+.033+.28*z)/.009)
                +.0023*ridge((crease-.044+.45*(y-1.438))/.014);
      float cuff=uSleeve>.5 ? .721 : .397;
      float seam=x-cuff+.36*z-.31*(y-1.43)+.008*bias+.88*fold.x;
      float gather=.0026*ridge((seam+.039)/.014)-.0018*ridge((seam+.059-.19*z)/.009);
      float pull=y-1.413-.62*(x-.274)+.24*z+.012*bias+.68*fold.x;
      float pinch=.0026*ridge(pull/.015)+.0018*ridge((pull-.038+.46*(x-.25))/.011);
      sleeve=((.3+bend)*(.53+inside)*elbow*tuck+(.51+.16*bias+.29*bend)*gather+
          (.43+.44*bend)*pinch*(1.-smoothstep(.31,.47,x)))
        *(1.-smoothstep(cuff-.03,cuff,x));
      if(x>=.242)return sleeve;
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
    float dart=y-1.287-.59*x+.018*bias-.05*z+fold.y;
    float diagonal=.0027*ridge(dart/.013)-.0019*ridge((dart+.027+.29*x)/.008);
    float belt=.0024*ridge((waist+.41*x-.029+.011*bias)/.008)
              -.0016*ridge((waist-.24*p.x-.048)/.006);
    float tension=smoothstep(.002,.018,length(fold));
    float shirt=((hem+(.44+.44*tension)*belt)*(1.-smoothstep(1.16,1.27,y)) + side*(
      (.35+.18*bias+.54*tension)*diagonal+seam*(1.-smoothstep(1.23,1.42,y))
      + shoulder*smoothstep(1.27,1.39,y)))
      *smoothstep(1.017,1.065,y)*(1.-smoothstep(1.44,1.509,y));
    return mix(shirt,sleeve,smoothstep(.181,.242,x));
  }

  // Расстояние до строчки в метрах вдоль выкройки. Две половины
  // шорт лежат в разных местах атласа. Учитываем отступ от края UV.
  float stitching(vec3 p,vec2 tex) {
    if(p.y<.60) return 0.;
    float seam, thread;
    if(p.y<.99 && tex.x>.5 && tex.y>.5) {
      float offset=tex.y>.85 ? .25:0.;
      seam=(.74453+offset-tex.y)*1.59-.022;
      thread=tex.x*.72;
    } else if(tex.y>.5 && tex.y<.75 && tex.x<.25) {
      seam=(tex.x-.189)*(uSleeve>.5?.52:.32);
      thread=tex.y*1.83;
    } else if(tex.y<.75) {
      seam=tex.y<.5 ? (.49453-tex.y)*1.076-.029 : (.74453-tex.y)*2.2-.029;
      thread=tex.x*(tex.y<.5?.82:.56);
    } else return 0.;
    float yarn=.73+.27*cos(thread*1680.);
    return .00042*yarn*ridge(seam/.0011)-.00040*ridge((seam+.0021)/.0018);
  }
`;

// Изменение наклона полотна в координатах камеры. Берём производные
// после скиннинга, без касательных и без разрезов на границах UV.
// При скользящем угле и у дальних фигур убираем мелкий рельеф.
const relief = /* glsl */`
  float microHeight = 0.;
  float closeWeave=1.-smoothstep(.002,.008,cut);
  if (cut<.017) {
    microHeight=pleats(vCut,vFold);
    #ifdef USE_MAP
      if(closeWeave>0.)microHeight+=stitching(vCut,vMapUv)*closeWeave;
    #endif
    float shade=clamp(microHeight*(vCut.y<.99 ? 11. : 17.),-.13,.09)*(1.-smoothstep(.004,.015,cut));
    diffuseColor.rgb*=1.+shade;
    totalEmissiveRadiance*=1.+shade;
  }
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

// Брызги расходятся от низа штанин, шлейф за пяткой долетает до спины.
// После подката остаётся широкий мазок на боку с узкими бороздами
// по направлению скольжения. Координаты в крое, до движения ткани и костей.
const earth=/* glsl */`
  if(pCut.y>.60 && dot(uDirt[0]+uDirt[1]+uDirt[2],vec4(1.))>.0) {
    float x=pCut.x,y=pCut.y,z=pCut.z;
    float left=smoothstep(-.045,.045,x), front=smoothstep(-.078,.078,z);
    float shirt=smoothstep(.973,1.01,y);
    float seam=smoothstep(.076,.177,abs(x));
    vec4 stains=mix(uDirt[1],uDirt[2],shirt);
    float side=mix(stains.y,stains.x,left);
    float face=mix(stains.w,stains.z,front);
    // Ладонь ткани у подола, плечо и бедро прижимаются к земле сильнее.
    // Середина спины и складки под мышкой защищены от прямого трения.
    float hip=1.-smoothstep(.04,.16,abs(y-.841));
    float rib=1.-smoothstep(.015,.147,abs(y-1.255));
    float contact=mix(.56+.44*hip,1.-.63*rib,shirt);
    float smear=side*(.036+.964*seam)*contact;
    float badge=shirt*(1.-seam)*smoothstep(1.09,1.25,y);
    smear=max(smear,face*(1.-.70*seam)*mix(.47,.81,front)*(1.-.42*badge));
    smear*=1.-smoothstep(1.41,1.55,y)*.62;
    float spray=mix(mix(uDirt[0].y,uDirt[0].x,left),mix(uDirt[0].w,uDirt[0].z,left),shirt);
    float level=mix(1.-smoothstep(.66,.99,y),1.-smoothstep(1.00,1.31,y),shirt);
    spray*=mix(1.1,.67,front)*(.051+.949*level);
    float coat=clamp((.66*spray+smear)*2.2,0.,1.);
    // При удалении камеры мелкая взвесь сливается в полутон.
    float fine=1.-smoothstep(.002,.012,cut);
    float nearKit=1.-smoothstep(.012,.058,cut);
    float clay=.46, dirty=coat*(.026+.28*smear+.13*spray);
    if(nearKit>0. && coat>.0) {
      // Два разнесённых угла проекции. На краю штанин сохраняется
      // поперечное зерно, даже где одна проекция видна с ребра.
      vec2 uv=vec2(x+.34*z-.12*y,y-.26*z+.18*x);
      vec2 crossUV=vec2(.86*z-.49*x+.27*y,y+.34*x-.054*z);
      vec2 key=vec2(uMud.z,fract(uMud.z*.47));
      float broad=texture2D(uCloudMap,uv*vec2(1.43,1.17)+key).r;
      vec2 drag=vec2(.57*x+.76*z-.32*y,y+.19*z-.35*x);
      float streak=texture2D(uCloudMap,drag*vec2(1.82,10.62)+key+.207*broad).r;
      float broken=texture2D(uCloudMap,mat2(6.4,-3.3,2.6,5.1)*crossUV-key+.086*broad).r;
      float grit=.51, crumbs=.5;
      if(fine>0.) {
        grit=mix(grit,texture2D(uCloudMap,uv*vec2(21.,17.)+.063*broken-key).r,fine);
        crumbs=mix(crumbs,texture2D(uCloudMap,crossUV*vec2(26.,31.)+.13*streak+key).r,fine);
      }
      float smearField=.21*broad+.34*streak+.21*broken+.12*grit+.12*crumbs;
      float rim=.28*broken+.17*broad+.28*grit+.27*crumbs;
      float slide=smoothstep(.68,.815,smearField+.294*smear)*min(1.,smear*3.4);
      float silt=smoothstep(.72,.815,rim+.127*spray)*min(1.,spray*3.1);
      float drops=0.;
      if(fine>0.) {
        vec2 wind=uv+vec2(.005*broken,.003*streak);
        drops=beads(wind*vec2(25.,22.)+key,cut*23.).z
          +beads(mat2(37.,-24.,21.,45.)*crossUV-key,cut*44.).z;
      }
      float spots=drops*min(1.,(spray+.32*smear)*6.8)*smoothstep(.12,.5,rim);
      float wash=(.04*coat+.43*smear+.14*spray)*smoothstep(.31,.67,smearField);
      dirty=mix(dirty,clamp(wash+.74*slide+.69*silt+.93*spots,0.,.94),nearKit);
      clay=mix(.5,clamp(.21*streak+.7*grit+.55*crumbs-.39*broken,0.,1.),nearKit);
    }
    vec3 soil=mix(vec3(.046,.026,.012),vec3(.211,.128,.064),clay*clay);
    diffuseColor.rgb=mix(diffuseColor.rgb,soil,dirty);
    dampCloth*=1.-.61*dirty;
    scuff=max(scuff,dirty);
  }
`;

function patchCloth(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n'+tailoring+vertex)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n'+deform)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed+=delta; transformed.x+=fitBody(position);');
  shader.fragmentShader='#define KIT_SURFACE\nuniform vec3 uMud; uniform vec4 uDirt[3]; uniform float uSleeve; varying vec3 vCut; varying vec2 vFold;\n'+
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
          f -= .17*exp(-abs(y-.412)*250.);
          f -= .23*exp(-abs(y-.12)*97.);
        } else if (y>.6) {
          float sleeveMix=smoothstep(.18,.244,x)*smoothstep(1.2,1.29,y);
          float crosswise=pCut.x+.27*z+.004*sin(40.*y+z*20.);
          float threads=x+.003*sin(31.*y+18.*z);
          float weave=mix(cos(crosswise*1680.)*cos(y*1930.),
             cos((y-.51*z)*1710.)*cos(threads*1960.),sleeveMix);
          f = .012*cos(crosswise*219.)+.046*weave*(1.-smoothstep(.001,.003,cut));
          if (y>1.) {
            float folds = y - 1.13 + pCut.x*.45 + z*.28 + vFold.y*.67 + vFold.x*.44;
            float waist = 1.-smoothstep(.04,.21,abs(y-1.08));
            float shoulder = smoothstep(.075,.185,x)*smoothstep(1.23,1.39,y);
            f += (.048*sin(folds*126.) + .032*sin(folds*215.+x*63.)) * waist;
            f += .064*sin(x*164.+y*48.+z*27.)*shoulder*(1.-sleeveMix);
            float cuff=uSleeve>.5 ? .721 : .397;
            if(sleeveMix>0.)f+=sleeveMix*(.029*cos((y+z*.43+vFold.x)*155.+x*39.)
              -.16*exp(-abs(x-cuff)*180.)
              +.062*cos(atan(y-1.434,z)*45.)*smoothstep(.718,.726,x));
          } else {
            float pleat = (x-.076)*(1.-.42*(1.-y)) + .006*sin(41.*y+x*18.+z*8.+vFold.y*82.);
            f += (.076*cos(pleat*149.)+.031*sin(pleat*211.)) * smoothstep(.65,.91,y);
            f += 4.*vFold.y*sin(125.*(y+vFold.y)+x*42.);
            f -= .13*exp(-abs(y-.67)*215.);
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
      ${earth}
    `);
  const c = this.userData.cloth;
  shader.uniforms.uDirt = {value:this.userData.stains};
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
  mat.userData.stains=new Float32Array(12);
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
