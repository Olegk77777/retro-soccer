// Физика считает крупные участки трикотажа на каждом шаге матча.
// Мелкую сетку восстанавливаем между четырьмя соседями в Т-позе.
// Поворачивать смещение после скиннинга нельзя — поднятое бедро
// тогда уедет вверх, а штанина продолжит двигаться в осях стадиона.
import * as THREE from 'three';
import { leather } from './boot.js';
import { injectRim } from './rimlight.js';
import { Fabric } from './fabric.js';
import { contactShader } from './body-light.js';
import { tailoring,armRoll,rolledArm } from './sleeves.js';

const vertex = /* glsl */`
  attribute vec4 aCloth; // свобода, сектор, ряд, сторона
  attribute vec4 _lift, _lift_normal; // посадка с поднятыми руками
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
  #ifdef USE_SKINNING
  if(dot(_lift.xyz,_lift.xyz)>0.) {
    // Рукава и бока тянутся за своей рукой, середина груди за обеими.
    vec3 up=normalize(getBoneMatrix(3.)[1].xyz);
    vec2 high=vec2(-dot(up,normalize(getBoneMatrix(12.)[0].xyz)),dot(up,normalize(getBoneMatrix(8.)[0].xyz)));
    high=smoothstep(-.60,.85,high);
    float lifted=mix(high.x,high.y,smoothstep(-.09,.09,position.x));
    delta=_lift.xyz*lifted;
    objectNormal=normalize(objectNormal+_lift_normal.xyz*(2.*lifted));
  }
  #endif
  float crowd=0., lap=0.;
  #ifdef USE_SKINNING
  if(uSleeve<.5 && position.y>1.2 && abs(position.x)>.35) {
    // Согнутое предплечье упирается в край короткого рукава изнутри локтя.
    // Полотно уступает вверх по плечу и собирается там мягким валиком.
    bool left=position.x>0.;
    vec3 arm=vec3(left ? 1.:-1.,-.0619,0.), q=position-vec3(.5124*arm.x,1.4402,0.);
    vec3 fore=normalize((vec4(mat3(getBoneMatrix(left ? 9.:13.))*arm,0.)*getBoneMatrix(left ? 8.:12.)).xyz);
    arm=normalize(arm);
    float along=dot(q,arm), c=dot(fore,arm);
    vec3 bend=fore-arm*c, r=q-arm*along;
    float s=max(.2,length(bend)), front=dot(r,bend)/s;
    // Где по длине рукава начинается предплечье: труба радиусом 46 мм.
    float limit=(front*c-.046*max(0.,1.-(dot(r,r)-front*front)/.0054))/s;
    float k=smoothstep(-.16,-.01,along);
    crowd=clamp(-.003-limit,0.,.055)*smoothstep(0.,.03,front)*smoothstep(.97,.80,c);
    delta+=(normalize(r)*(1.-k)-arm)*crowd*k;
    if(dot(objectNormal,r)>0.) objectNormal=normalize(objectNormal-arm*crowd*(1.-2.*k)*10.);
    crowd*=k;
  }
  // Поднятое бедро выходит из-под майки. Её перед ложится сверху: от
  // живота поднимается к гребню бедра и дальше идёт вдоль него, длина
  // кроя сохраняется. Подгиб остаётся глубже лица.
  if(aCloth.w!=0. && aCloth.z>=0. && aCloth.z<2. && position.y<1.04 && position.z>0.) {
    mat3 pelvis=inverse(mat3(getBoneMatrix(0.)));
    bool under=dot(normal.xz,position.xz)<0. || normal.y<-.7;
    for(int k=0;k<2;k++) {
      float bone=k==0 ? 15.:20., side=k==0 ? 1.:-1.;
      mat3 leg=pelvis*mat3(getBoneMatrix(bone));
      vec3 axis=normalize(-leg[1]), up=normalize(vec3(0.,axis.z,-axis.y));
      vec3 q=position+delta-vec3(.0851*side,.9701,0.);
      // Подол привязан и к бедру. Сдвиг считаем в осях таза, поэтому
      // заранее отнимаем поворот, который добавит скелет.
      float w=dot(skinWeight,vec4(equal(skinIndex,vec4(bone))));
      mat3 turn=mat3(1.-w)+leg*w, back=inverse(turn);
      q=turn*q;
      // Штанина сверху круглая, гребень ближе к середине тела.
      float across=(q.x-axis.x*dot(q,axis))*side+.025;
      // Насколько поднято: между ног, снаружи и к боковому шву сходит на нет.
      vec3 near=clamp(vec3(across+.16,.17-across,position.z)*10.,0.,1.), edge=near*near*(3.-2.*near);
      float raised=smoothstep(.45,.85,axis.z+max(0.,axis.y))*smoothstep(1.04,1.,position.y);
      float on=raised*edge.x*edge.y*edge.z;
      vec3 waist=vec3(0.,.05,.127);
      vec2 belly=vec2(dot(waist,axis),dot(waist,up)), way=vec2(.195,.134)-belly;
      float rise=length(way), run=1.02-position.y;
      vec2 to=belly+way*(min(run,rise)/rise)+vec2(max(0.,run-rise),0.);
      to.y+=sqrt(max(.004,.019-across*across))-.1355;
      way=normalize(mix(way/rise,vec2(1.,0.),smoothstep(-.03,.03,run-rise)));
      vec3 lift=axis*(to.x-dot(q,axis))+up*(to.y-dot(q,up));
      // Там полотно сходит вниз стенкой, её нормаль считаем по уклону.
      vec3 n=normalize(mix(under ? vec3(0.,0.,1.):turn*objectNormal,up*way.x-axis*way.y,.85*on));
      vec3 slope=60.*raised*near*(1.-near);
      n=normalize(n-dot(lift,n)*vec3(side*edge.z*(slope.x*edge.y-slope.y*edge.x),0.,slope.z*edge.x*edge.y));
      delta+=back*on*(lift-(under ? .006+.008*(1.-on):0.)*n);
      objectNormal=normalize(mix(objectNormal,back*n*(under ? -1.:1.),smoothstep(0.,.1,on)));
      lap=max(lap,on);
      crowd=max(crowd,.05*on);
    }
  }
  #endif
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
      delta+=vec3(-side*vFold.y*(.37+.67*bend),axis*(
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
      vFold=aCloth.x*(1.-.8*lap)*mix(l,r,f.x);
      bool shirt = row<2;
      vec2 outward = normalize(position.xz - (shirt ? vec2(0.) : vec2(.0885*side,.006)));
      float seam = shirt ? 1. : smoothstep(.012,.055,abs(position.x));
      delta+=vec3(outward.x*vFold.x*seam,vFold.y,outward.y*vFold.x);
      vec3 tangent=vec3(outward.y,0.,-outward.x);
      float slip=shirt ? mix(uShear.x,uShear.y,smoothstep(1.,2.,aCloth.z))
                       : (side>0. ? uShear.z : uShear.w);
      slip*=seam*aCloth.x;
      delta+=tangent*slip;
      vFold.y+=slip*outward.x*.47;
      objectNormal+=tangent*slip*(shirt ? 6.6:10.5);
      float grade=(bottom.x-top.x)*(shirt ? 10. : 6.);
      objectNormal=normalize(objectNormal+aCloth.x*(
        vec3(0.,grade,0.)-tangent*(r.x-l.x)*(shirt ? 8. : 12.)));
    }
  }
  vFold.y+=.25*crowd;
`;

// Мелкие складки посчитаны вместе с выкройкой (tools/drape-kit.mjs).
// Слева на карте ткань в покое, справа сжатая движением. RG — наклон
// полотна вдоль осей развёртки, B — высота. Вертикальный шов карты и
// границы её участков лежат между деталями кроя.
const knit = /* glsl */`
  // Перед, спинка и бока на атласе свои. Штанины и длинный рукав там
  // накладываются друг на друга, на карте складок им отведены
  // отдельные места. То же правило в place, tools/drape-kit.mjs.
  vec2 foldAt(vec2 t,vec3 p) {
    if(t.y<.5) return t;
    if(t.x>.5) {
      if(t.y>.875) t.y-=.25;
      return vec2(.25+.5*t.x+(p.x>0. ? 0.:.25),t.y+(p.z<0. ? .25:0.));
    }
    if(t.x>.25) return vec2(t.x,t.y+(p.x>0. ? .25:0.));
    return vec2(t.x,t.y+(uSleeve>.5 ? .25:0.));
  }

  float ridge(float d) {
    return exp2(-1.65*d*d)-.56*exp2(-3.9*(d-1.18)*(d-1.18));
  }
  // Двойная строчка подгиба. Расстояние от края в метрах по выкройке.
  float stitching(vec2 t,bool shorts,bool sleeve) {
    float d, thread;
    if(sleeve) {
      // У проймы атлас сильно растянут, у манжеты плотный.
      d=t.x<.05 ? (t.x-.0055)*5.4-.004 : (t.x-.1795)*1.6;
      thread=t.y*1.83;
    } else if(shorts) {
      d=(.7445+(t.y>.85 ? .25:0.)-t.y)*1.63-.0226;
      thread=t.x*.72;
    } else {
      d=(t.y<.5 ? (.4945-t.y)*1.25:(.7445-t.y)*2.556)-.0263;
      thread=t.x*(t.y<.5 ? .82:.66);
    }
    float yarn=.73+.27*cos(thread*1680.);
    d=min(abs(d),abs(d-.0055));
    return .00027*yarn*ridge(d/.0011);
  }
`;

// Изменение наклона полотна в координатах камеры. Берём производные
// после скиннинга, без касательных и без разрезов на границах UV.
// При скользящем угле и у дальних фигур убираем мелкий рельеф.
const relief = /* glsl */`
  vec2 dh=vec2(0.);
  float seen=1.-smoothstep(.004,.017,cut);
  #ifdef USE_MAP
  if (seen>0. && pCut.y>.61 && pCut.y<1.53) {
    vec2 gx=dFdx(vMapUv), gy=dFdy(vMapUv), at=foldAt(vMapUv,vCut), tile=vec2(.5,1.);
    // Колено, локоть и поворот плеч собирают ткань.
    float pull=shorts ? smoothstep(.001,.028,vFold.y) : sleeve ? smoothstep(.0003,.012,vFold.y) :
      smoothstep(.002,.018,length(vFold));
    vec3 fold=mix(textureGrad(uFoldMap,at*tile,gx*tile,gy*tile).rgb,
      textureGrad(uFoldMap,at*tile+vec2(.5,0.),gx*tile,gy*tile).rgb,pull)*2.-1.;
    fold*=seen*smoothstep(.61,.64,pCut.y)*(1.-smoothstep(1.47,1.53,pCut.y));
    vec2 slope=fold.xy*(shorts ? vec2(.3,.6):vec2(.6));
    dh=vec2(dot(slope,gx),dot(slope,gy));
    float hollow=clamp(fold.z*.10,-.13,.08);
    diffuseColor.rgb*=1.+hollow;
    totalEmissiveRadiance*=1.+hollow;
    weaveLight+=fold.z*.2;
    float near=1.-smoothstep(.002,.008,cut);
    if(near>0.) {
      float thread=stitching(vMapUv,shorts,sleeve)*near;
      // Втачной шов рукава: узкая бороздка рядом со строчкой.
      if(sleeve) {
        float seam=(vMapUv.x-.0055)*(5.4/.0013);
        seam=exp2(-seam*seam)*near;
        thread-=.0005*seam;
        diffuseColor.rgb*=1.-.22*seam;
      }
      dh+=vec2(dFdx(thread),dFdy(thread));
    }
  }
  if(boot>.5) {
    float edge=0.;
    if(cut<.006) {
      vec4 hide=bootDetail(vec2(vMapUv.x*4.-1.,4.-4.*vMapUv.y)*vec2(.3035,.11),cut);
      edge=hide.x;
      diffuseColor.rgb*=1.-.62*hide.y;
      diffuseColor.rgb+=hide.z*(.55*diffuseColor.rgb+vec3(.060,.057,.052));
      scuff=max(scuff,hide.w);
    }
    dh=vec2(dFdx(edge),dFdy(edge));
  }
  #endif
  vec3 sx=-dFdx(vViewPosition), sy=-dFdy(vViewPosition);
  if (seen>0.) {
    vec3 tx=cross(sy,normal), ty=cross(normal,sx);
    float det=dot(sx,tx);
    vec3 tilt=(tx*dh.x+ty*dh.y)*sign(det)/max(abs(det),1.e-9);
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
    float shirt=shorts ? 0.:1.;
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

// Пока карта грузится, полотно ровное.
let sheet;
function foldMap() {
  if(sheet)return sheet;
  const flat=new THREE.DataTexture(new Uint8Array([128,128,128,255]),1,1);
  flat.needsUpdate=true;
  sheet={value:flat};
  if(typeof document!=='undefined') {
    new THREE.TextureLoader().load('./textures/kits/folds.png'+new URL(import.meta.url).search,map=>{
      map.flipY=false;
      map.anisotropy=4;
      sheet.value=map;
    });
  }
  return sheet;
}

function patchCloth(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n'+tailoring+vertex)
    .replace('#include <skinning_pars_vertex>','#include <skinning_pars_vertex>\n'+armRoll)
    .replace('#include <skinbase_vertex>',rolledArm)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n'+deform)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed+=delta; transformed.x+=fitBody(position);');
  shader.fragmentShader='#define KIT_SURFACE\nuniform sampler2D uFoldMap; uniform vec3 uMud; uniform vec4 uDirt[3]; uniform float uSleeve; varying vec3 vCut; varying vec2 vFold;\n'+
    knit+leather+shader.fragmentShader
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n'+relief)
    .replace('#include <color_fragment>', `
      #include <color_fragment>
      #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
        totalEmissiveRadiance*=vColor.rgb;
      #endif
      vec3 pCut = vCut;
      vec3 dx = fwidth(pCut);
      float cut = length(dx);
      float boot=1.-smoothstep(.103,.119,pCut.y);
      #ifdef USE_MAP
        // Язык бутсы выше края гетры, по высоте их не разделить.
        boot=vMapUv.x>.25 && vMapUv.x<.5 && vMapUv.y>.75 ? 1.:0.;
      #endif
      float sock=(1.-boot)*(1.-smoothstep(.46,.52,pCut.y));
      float fabric=1.-boot-sock;
      // Напуск футболки перекрывает пояс шорт, по высоте их не различить.
      bool shorts=false, sleeve=false;
      #ifdef USE_MAP
        shorts=vMapUv.x>.5 && vMapUv.y>.5 && (vMapUv.y<.75 || vMapUv.y>.875);
        sleeve=vMapUv.x<.25 && vMapUv.y>.5 && vMapUv.y<.75;
      #endif
      float weaveLight=1.;
      float dampCloth=.59;
      float scuff=0.;
      vec3 droplets=vec3(0.);
      if (cut < .024) {
        float detail = 1.-smoothstep(.004,.024,cut);
        float x = abs(pCut.x), y = pCut.y, z = pCut.z;
        float f = 0.;
        if (boot<.5 && y<.52) {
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
          // Петля 3,5 мм. Когда ей меньше четырёх пикселей, она идёт рябью.
          f = .046*weave*(1.-smoothstep(.0005,.0013,cut));
          f += sleeveMix*.062*cos(atan(y-1.434,z)*45.)*smoothstep(.718,.726,x);
        }
        // Влага остаётся привязана к вещи в позе раскроя. Там, где
        // трикотаж сел в складку, вода впитывается широкой полосой.
        float pickup=.61+.39*cos(y*116.+x*22.+z*31.+vFold.y*102.);
        weaveLight=clamp(1.+f*2.+.21*uWet*(pickup-.5),.52,1.35);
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
  shader.uniforms.uFoldMap = foldMap();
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
    const side=x>0 ? 1:-1, part=Math.round(-uv1.getY(i));
    if (part>0 && part<4) {
      mask.setXYZW(i,w,0,-1,side);
      continue;
    }
    const shirt=part===4;
    const u=Math.atan2(shirt ? x : x-side*.0885,shirt ? z : z-.006)*4/Math.PI;
    const base=shirt ? 0 : side>0 ? 3:5;
    const t=shirt ? (1.304-y)/.2145 : (.8-y)/.157;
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
