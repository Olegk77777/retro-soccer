// Мелкая моторика лица. Все движения привязаны ко времени матча и его
// записи. Повтор, пауза и съёмка с другой частотой дают тот же взгляд.
import * as THREE from 'three';
import { sampleExpression, shotFocus } from './expression.js';
import { poseLight } from './body-light.js';
import { chooseHead } from './headshape.js';
import { chooseBody } from './sleeves.js';
import { focusKit } from './kitnum.js';
import { NAP, PRINT, ROOTS, napTexture, skinDetail } from './face.js';
import { skinLight } from './skin-light.js';

const origin=new THREE.Vector3(), aim=new THREE.Vector3();
const rotation=new THREE.Quaternion();
const {smoothstep}=THREE.MathUtils;

// Степень сжатия кисти восстанавливается из той же позы локтя
// и нагрузки, что уже хранятся в повторе. Вратарь в жёстких крагах.
function fingerCurl(limb,effort,cheer) {
  const bend=1-Math.abs(limb.fore.quaternion.dot(limb.restFore));
  const tension=.45*effort+.38*smoothstep(bend,.038,.36);
  // Упираясь в газон, расправляет пальцы. Здесь уже видна поза повтора.
  const support=smoothstep(limb.hand.matrixWorld.elements[13],.081,.206);
  return (tension*(1-cheer)-.24*cheer)*support;
}

function flex(face,press,smile,effort=0,call=0) {
  const keys=face.morphTargetDictionary;
  if(keys?.press==null) return;
  const weights=face.morphTargetInfluences;
  weights[keys.press]=press;
  const cheer=weights[keys.shout];
  weights[keys.smile]=smile*(1-.32*cheer);
  if(keys.jawOpen==null)return;
  // Крик уже открывает рот в shout. Между возгласами улыбка сама
  // обнажает резцы, после рывка губы округляются на выдохе.
  const grin=Math.max(0,smile)*(1-cheer);
  const breath=effort*(1-press)*(1-Math.max(0,smile));
  // В shout уже есть полный ход челюсти. При смене гласной убавляем
  // часть именно этого движения, вместе с нормалями, зубами и шеей.
  weights[keys.jawOpen]=.103*grin+.78*(call-cheer);
  weights[keys.mouthUpperUp]=.47*grin+.14*call;
  weights[keys.mouthLowerDown]=.20*grin+.39*call+.14*breath;
  weights[keys.mouthPucker]=.34*breath+.89*(cheer-call);
  weights[keys.tongueUp]=.45*call+1.38*(cheer-call)+.17*breath;
}

// Все, у кого в кадре живое лицо и подробная сетка. Судьи и четвёртый
// арбитр собраны из той же фигуры. Без них в этом списке три судьи всегда
// рисовались с крупной головой и весили как половина обеих команд.
const cast=[];
function onStage(actors,match) {
  cast.length=0;
  for(const p of actors)cast.push(p);
  const crew=match.officials, fourth=match.changes?.ref;
  if(crew) {
    cast.push(crew.referee.body);
    for(const line of crew.lines)cast.push(line.body);
  }
  if(fourth && !cast.includes(fourth))cast.push(fourth);
  return cast;
}

export function updateEyes(match,camera,preview=null) {
  const replay=match.replay;
  const time=replay.playing ? replay.playTime : replay.elapsed;
  const lens=Math.tan(camera.fov*Math.PI/360)/.265;
  const actors=match.reviewCast || match.changes?.cast ||
    (replay.playing && match.roster ? match.roster : match.allPlayers);
  let bestPrint=Infinity, shirt;
  for(const player of onStage(actors,match)) {
    if(!player.group.visible) continue;
    const head=player._headBoneLook, face=player.faceMesh, mat=face?.material;
    if(!head || !mat?.userData.gaze) continue;
    const {gaze,expression,action,muscles}=mat.userData;
    const range=camera.position.distanceTo(player.group.position)*lens;
    chooseHead(face,range);
    chooseBody(player.kitMesh,range);
    chooseBody(player.skinMesh,range);
    // При том же кадрировании камера дальше от высокого вратаря.
    // Чёткость надписи зависит от размера футболки на экране.
    const printRange=range/player.model.scale.y;
    poseLight(player,camera,range);
    if(printRange<4.1 && player.kitMesh && player.steps) {
      // Оцениваем середину футболки в кадре. При проходе партнёра
      // рядом с объективом его плечо может быть ближе главного героя.
      player.steps.chest.getWorldPosition(origin);
      player.steps.hips.getWorldPosition(aim);
      origin.lerp(aim,.44).project(camera);
      const score=printRange+1.6*(origin.x*origin.x+origin.y*origin.y);
      if(origin.z<1 && origin.z>-1 && score<bestPrint) {
        bestPrint=score;
        shirt=player.kitMesh.material;
      }
    }
    player.hair?.render(range);
    const grip=player.skinMesh?.material.userData.grip;
    const effort=preview?.effort ?? (replay.playing ? player.replayEffort||0 : player.steps?.effort||0);
    const cheer=player.cheer||0;
    if(grip && !player.isKeeper && player.steps) {
      const hands=player.steps.limbs;
      const amount=1-smoothstep(range,8,15);
      grip.set(amount*fingerCurl(hands[0],effort,cheer),amount*fingerCurl(hands[1],effort,cheer));
    }
    if(range>15) {
      gaze.set(0,0,0);
      expression.set(0,0,cheer);
      action.set(0,0,cheer,0);
      muscles.set(0,cheer,0,0);
      flex(face,0,cheer,0,cheer);
      continue;
    }
    head.getWorldPosition(origin);
    head.getWorldQuaternion(rotation);
    aim.subVectors(!replay.playing && player.scanTarget || match.ball.mesh.position,origin);
    const distance=aim.length();
    aim.normalize().applyQuaternion(rotation.invert());
    const focus=preview?.focus ?? (replay.playing ? player.replayFocus||0 : shotFocus(player.steps,player.fall,player.duel));
    const reaction=preview?.reaction ?? (replay.playing ? player.replayReaction||0 : player.goalReaction||0);
    sampleExpression(gaze,expression,action,time,mat.map.userData.phase,
      effort,cheer,aim.x,aim.y,aim.z,distance,focus,muscles,reaction);
    flex(face,muscles.x,muscles.y,action.w,action.z);
  }
  focusKit(shirt);
}

// Во втором UV головы записаны области глазной щели и рта и смещение
// до закрытого века. Они строятся вместе с сеткой в build-player-mesh.py.
// Вершины века катятся вниз по роговице. Радужка движется за неподвижным
// контуром глаза, не затрагивая веко или ресницы.
const common=/* glsl */`
  uniform vec3 uGaze, uExpression;
  uniform vec4 uAct, uMuscles;
  uniform vec4 uEye;
  uniform vec4 uEyeL, uEyeR;
  uniform float uParted;
  varying vec3 vRight, vUp, vOral, vRest;
  varying vec4 vFace;
  varying float vThroat;
`;

export function faceControls(mat) {
  return mat.userData.controls ??= {
    left:new THREE.Vector4(0,0,0,0),right:new THREE.Vector4(0,0,0,0),parted:{value:0},
  };
}

export function eyeShader(shader,mat) {
  skinDetail(shader);
  // На поле кожу уже осветил rimlight.js. Альбом и афиша берут только лицо.
  const studio=!shader.uniforms.uSkinSoft;
  const across=(Math.PI/PRINT.angle).toFixed(6), tall=PRINT.top-PRINT.bottom;
  const {print,tone,irisMap,hasIris}=mat.map.userData.surface;
  shader.uniforms.uIrisMap=irisMap;
  shader.uniforms.uHasIris=hasIris;
  shader.uniforms.uIrisCenter={value:mat.map.userData.irisCenter};
  shader.uniforms.uIrisGain={value:mat.map.userData.irisGain};
  shader.uniforms.uSurface=print;
  shader.uniforms.uPigment=tone;
  shader.uniforms.uAct={value:mat.userData.action};
  shader.uniforms.uMuscles={value:mat.userData.muscles};
  // У карточек альбома собственная студия без прожекторов стадиона.
  shader.uniforms.uEyeDay=shader.uniforms.uDay ?? {value:1};
  shader.uniforms.uEye={value:mat.map.userData.eyes};
  shader.uniforms.uIris={value:mat.map.userData.iris};
  shader.uniforms.uGaze={value:mat.userData.gaze};
  shader.uniforms.uExpression={value:mat.userData.expression};
  // У каждой головы свои значения. Нулевые поправки оставляют
  // управление игровому взгляду, в том числе у наклейки в альбоме.
  const controls=faceControls(mat);
  shader.uniforms.uEyeL={value:controls.left};
  shader.uniforms.uEyeR={value:controls.right};
  shader.uniforms.uParted=controls.parted;
  shader.uniforms.uGrowth={value:mat.map.userData.growth};
  shader.uniforms.uRoots={value:mat.map.userData.roots};
  shader.uniforms.uNap={value:napTexture()};
  shader.uniforms.uHairRoot={value:mat.map.userData.hairRoot};
  shader.uniforms.uShapes=mat.userData.shapes ?? {value:99};
  const few=chunk=>THREE.ShaderChunk[chunk].replace('i < MORPHTARGETS_COUNT','i < min( uShapes, MORPHTARGETS_COUNT )');
  shader.vertexShader=common+'attribute vec3 anatomy, mimics, oral;\nuniform int uShapes;\n'+shader.vertexShader
    .replace('#include <morphtarget_vertex>',few('morphtarget_vertex'))
    .replace('#include <morphnormal_vertex>',few('morphnormal_vertex'))
    .replace('#include <begin_vertex>',/* glsl */`
      #include <begin_vertex>
      // Базис головы после работы скелета. Блики зависят от точки
      // съёмки, но направление взгляда на мяче сохраняется на всех камерах.
      mat3 axes=mat3(modelViewMatrix);
      #ifdef USE_SKINNING
        axes=axes*mat3(skinMatrix);
      #endif
      // На стыке кожи и слизистой глубина начинается с нуля.
      vOral=oral.x==0. ? vec3(12.,abs(position.x),0.) : oral;
      vRest=position;
      vRight=normalize(axes[0]);
      vUp=normalize(axes[1]);
      float side=sign(position.x);
      vec4 adjust=side>0. ? uEyeL : uEyeR;
      float aperture=clamp(uEye.y+side*uEye.z+uExpression.y-.004+adjust.w+
        .096*uAct.z*uAct.z,-.15,.62);
      float upper=1.-smoothstep(-.00044,.00039,anatomy.y);
      float follow=(uGaze.y+adjust.y)*(upper*.62-(1.-upper)*.27);
      float lidTime=max(adjust.z,uGaze.z+side*uGaze.z*(1.-uGaze.z)*.19);
      float blink=mix(clamp(aperture+follow,-.15,.62),1.,lidTime);
      // Брови слегка следуют за взглядом. Лоб и щёки реагируют
      // на напряжение и моргание, крылья носа — на вдох.
      float effort=uAct.w;
      float inner=max(0.,mimics.x);
      float nostril=max(0.,mimics.z);
      float lashes=min(0.,mimics.z);
      float lift=-uGaze.y*.0038-.00085*uGaze.z+side*.00145*uAct.y+.0026*uMuscles.z;
      float focus=.00178*effort*(1.-uExpression.z)+.00056*uExpression.z;
      vThroat=max(0.,-mimics.y);
      transformed.y+=inner*(lift-focus)+max(0.,mimics.y)*(lift+.0011*uExpression.z);
      transformed.y+=max(0.,-uMuscles.y)*(.0051*inner-.0027*max(0.,mimics.y));
      transformed.x+=sign(position.x)*(-inner*focus*.51+nostril*.18*uExpression.x);
      transformed.z+=.00093*inner*effort+.00065*nostril*uExpression.z;
      float travel=anatomy.y*blink;
      vec2 around=vec2(abs(position.x)-.026,position.y-1.626)*vec2(77.,80.);
      float corner=exp(-dot(around,around))*smoothstep(.032,.068,position.z)*step(oral.x,19.);
      transformed.y+=.0026*side*corner*uMuscles.w;
      transformed.x+=.0015*corner*uMuscles.w;
      transformed.y+=travel-uExpression.x*anatomy.z;
      // При смыкании два края немного выезжают вперёд, белок уходит вглубь.
      transformed.z+=.00086*smoothstep(.0,.002,abs(travel))
        -max(anatomy.x,0.)*.0014*blink-uExpression.x*anatomy.z*.17;
      // При закрывании века верхний ряд поворачивается вниз, нижний
      // лишь чуть выдвигается. Подвижен только кончик, корень в коже.
      float tip=fract(abs(lashes));
      transformed.y-=tip*blink*(lashes< -2.? .00082 : .0045);
      transformed.z-=tip*blink*(lashes< -2.? .00003 : .00178);
      vFace=vec4(anatomy.x,travel,blink,max(0.,-mimics.x)+lashes);`);
  shader.fragmentShader='#define FACE_DETAIL\n'+common+/* glsl */`
    uniform vec3 uIris, uIrisGain;
    uniform vec2 uIrisCenter;
    uniform float uHasIris, uEyeDay;
    uniform sampler2D uIrisMap;
    uniform vec4 uPigment;
    uniform vec4 uGrowth;
    uniform vec4 uHairRoot;
    uniform sampler2D uRoots, uNap;
    uniform sampler2D uSurface;
    float bell(float d) { return exp(-d*d); }
    // Разное направление роста у виска, на щеках и под носом.
    // Длина волоска выражена в миллиметрах, кончик тоньше корня.
    float follicles(vec2 p,float density,float lengthMM,float width) {
      vec2 cell=floor(p);
      vec3 seed=fract(vec3(cell.xyx)*vec3(.1031,.103,.0973)+uEye.w);
      seed+=dot(seed,seed.yzx+33.33);
      vec3 r=fract((seed.xxy+seed.yzz)*seed.zyx);
      vec2 q=fract(p)-.26-r.xy*.48;
      q.x+=q.y*(.24+.89*(r.z-.5));
      float t=clamp(-q.y/lengthMM,0.,1.);
      q.y+=lengthMM*t;
      float size=.059-.036*t;
      float strand=1.-smoothstep(size-width,size+width,length(q));
      return strand*min(1.,size/width)*step(r.z,density);
    }
  `+shader.fragmentShader
    .replace('#include <map_pars_fragment>',/* glsl */`#include <map_pars_fragment>
    // К макушке меридианы сходятся, и рисунок круговой развёртки собрался бы в
    // лучи. Темя раскладываем сверху, в миллиметрах, с поправкой на его скат.
    float apex=0.;
    vec2 crown=vec2(0.);
    // Зерно кожи в шагах круговой развёртки. Плоское нужно только бритым:
    // под стрижкой темени не видно.
    float skinPile(vec2 rate,vec2 shift) {
      float ring=skinGrain(vMapUv*rate+shift);
      if(apex*uGrowth.z<=0.) return ring*(1.-apex);
      return mix(ring,skinGrain(crown/vec2(540.,241.)*rate+shift),apex);
    }
    `)
    .replace('#include <map_fragment>',/* glsl */`
      vec2 uv=vec2(fract(vMapUv.x),min(1.,vMapUv.y));
      apex=smoothstep(56.,88.,126.5-241.*vMapUv.y);
      crown=vec2(vRest.x,vRest.z-.008)*(1000.+1500.*vMapUv.y);
      vec4 faceTexel=texture2D(map,vMapUv,6.*apex);
      vec3 skin=faceTexel.rgb;
      float eye=clamp(vFace.x,0.,1.);
      float inner=clamp(-vFace.x,0.,1.);
      vec3 wet=vec3(0.);
      float arc=(abs(uv.x-.5)*6.2831853-.425)/.188;
      float height=(1.815-.241*uv.y);
      float bias=sign(uv.x-.5);
      float pixel=max(.006,fwidth(uv.y)*15.8);
      float close=1.-smoothstep(.26,.9,pixel);
      float xx=abs(uv.x-.5)*6.2831853;
      float h=(height-1.6885)*1000.;
      // У переднего шва u проходит через единицу. Берём производные
      // исходной непрерывной UV, иначе на спинке носа теряются поры.
      vec2 maskUV=vec2((uv.x-.5)*${across}+.5,(${PRINT.top.toFixed(1)}-h)/${tall.toFixed(1)});
      vec2 gradScale=vec2(${across},${(241/tall).toFixed(6)});
      // Карта закрывает всю кожу до волос и ушей. У её краёв тон уже общий,
      // дальше его продолжает ровная основа. Ухо выступает за череп, там
      // развёртка растянута, поэтому карту на нём не читаем.
      float amount=uPigment.w*(1.-smoothstep(1.48,1.72,xx))*(1.-smoothstep(62.,74.,h))
        *(1.-smoothstep(.0762,.0785,abs(vRest.x)));
      vec2 du=dFdx(vMapUv)*gradScale, dv=dFdy(vMapUv)*gradScale;
      vec3 relief=textureGrad(uSurface,maskUV,du*.84,dv*.84).rgb;
      if(close>.015 && amount>.01) {
        // Возвращаем волоски в бровях и рисунок губ, утраченные
        // после фильтрации портрета. Не усиливаем глубокие тени.
        vec3 soft=textureGrad(uSurface,maskUV,du*3.9,dv*3.9).rgb;
        float hair=bell((h-14.4)/4.5)*bell(arc*.7);
        relief+=close*(.22+.55*hair)*clamp(relief-soft,-.37*relief,.12*relief+.014);
      }
      // К стыку с шеей рисунок карты расплывается в её же нижний тон. С него
      // начинается горло, и зерно кожи не обрывается ровной чертой.
      vec3 hem=textureLod(uSurface,vec2(maskUV.x,.955),5.).rgb;
      relief=mix(hem,relief,smoothstep(-113.,-92.,h));
      vec3 plain=uPigment.rgb*vec3(.37626,.19462,.13014);
      vec3 photo=relief*uPigment.rgb;
      float vermilion=bell((h+62.)/9.4)*(1.-smoothstep(.21,.43,xx));
      float cheek=bell((h+24.)/23.)*bell((xx-.53)/.34);
      float socket=bell((h-1.)/12.)*bell(arc*.82);
      photo*=1.+cheek*vec3(.05,-.02,-.012)-vermilion*vec3(0.,0.,.09);
      skin=mix(skin,photo,amount);
      if(vMapUv.y>1.) {
        // Ниже края челюсти карты нет. Её нижний тон, вместе с тенью
        // щетины, растворяется на горле за три сантиметра. То же с нарисованным
        // лицом, иначе вся шея берёт тёмный тон подбородка.
        vec3 rim=uPigment.w>.5 ? mix(plain,hem*uPigment.rgb,1.-smoothstep(1.48,1.72,xx)) : skin;
        skin=mix(plain,rim,exp(-.0165*241.*(vMapUv.y-1.)*2.));
      }
      faceTexel.a=mix(faceTexel.a,.135,vThroat);
      float ear=max(0.,vFace.w);
      skin*=1.-ear*vec3(.40,.56,.60);
      float speck=skinPile(vec2(8.,4.),vec2(1.73,3.87)*uEye.w);
      float grains=(1.-max(eye,inner))*close*(1.-.76*socket)*(1.-.58*vermilion);
      grains*=max(.84*vThroat,smoothstep(-117.,-86.,h));
      // Складки расходятся от уголка глаза только при работе щеки.
      // На замахе собирается переносица, на вдохе чуть приподнимается лоб.
      float folds=0.;
      if(close>.001 && xx<1.07 && h>-73. && h<56.) {
        float load=uMuscles.x+.43*uAct.w;
        float joy=max(0.,uMuscles.y);
        float crow=(xx-.616)*76.;
        float crowAt=h+.17*bias-.21*sin(.34*crow+bias)-1.67*speck;
        float lines=bell((crowAt-.26*crow-.23)/.56)*.61+
                    bell((crowAt+.18*crow+1.25)/.46)*.8+
                    bell((crowAt+.51*crow+2.35)/.63)*.7;
        folds+=lines*bell((crow-6.7)/7.2)*smoothstep(-1.,4.,crow)*(.084+joy*.87+load*.37);
        float furrow=xx*76.-5.08-.21*(h-17.)-bias*.59+.41*sin(h*.4);
        folds+=bell(furrow/.89)*bell((h-19.)/8.2)*load*.75;
        float front=h+.81*sin(13.*xx+1.2*bias)+3.24*xx-.29*bias+.42*speck;
        folds+=(bell((front-29.)/.64)+.81*bell((front-35.)/.52))*(uMuscles.z+.13)*bell(xx/.49)*.53;
        float nasolabial=(xx-.271-.216*smoothstep(31.,73.,-h))*76.;
        folds+=bell(nasolabial/1.44)*bell((h+50.)/15.93)*(.61*joy+.36*load);
        folds*=close*(1.-max(eye,inner));
        skin*=1.-vec3(.142,.184,.208)*folds;
      }
      float micro=speck*grains;
      if(vThroat*close>.001){
        // Шаг по коже идёт от челюсти к воротнику, за нижним краем
        // портрета. Карта лица там уже закончилась.
        float neck=241.*(vMapUv.y-1.);
        float depth=neck-3.1*cos(xx*2.4)-.83*sin(6.4*xx+uEye.w)-1.37*speck;
        float tendon=bell((xx-1.07+.012*neck)/.34);
        float line=.69*bell((depth-27.)/.91)+.53*bell((depth-44.)/1.12);
        float underneath=bell((neck-7.)/17.)*bell(xx/.77);
        float red=skinGrain(vMapUv*vec2(.88,.55)+uEye.w);
        float folliclesNeck=skinGrain(vMapUv*vec2(4.2,2.61)+uEye.w*.164);
        float neckWeight=vThroat*close;
        skin*=1.+neckWeight*(vec3(.075,.044,.029)*tendon+vec3(.69,.27,.13)*red-
          vec3(.082,.121,.142)*(line+underneath)-vec3(.092,.096,.08)*bell(xx/.56));
        micro+=neckWeight*(.75*red+1.35*folliclesNeck-.14*line);
        faceTexel.a*=1.-.41*neckWeight;
      }
      float fuzz=0.,wetLip=0.,saliva=0.,stubble=0.,sweat=1.,rooted=0.,sheen=0.;
      float mm=max(.023,pixel*15.25);
      // Край роста волос. Расстояние до него лежит в отдельном поле, поэтому
      // линия резкая на любом плане. Пятна кожи ломают её на пару миллиметров.
      vec4 root=vec4(0.);
      float grow=0., inward=-40.;
      if(h>${ROOTS.bottom.toFixed(1)} && vFace.w>-.5) {
        root=texture2D(uRoots,vec2(uv.x,(${ROOTS.top.toFixed(1)}-h)/${(ROOTS.top-ROOTS.bottom).toFixed(1)}));
        inward=(root.r-.5)*${(2*ROOTS.reach).toFixed(1)}+15.*skinGrain(vMapUv*vec2(3.3,1.55)+uEye.w)
          +11.*skinGrain(vMapUv*vec2(8.7,4.1)+vec2(.4,.7)*uEye.w);
        grow=mix(smoothstep(-3.,root.g*63.75,inward),1.,apex)*max(0.,1.-3.*ear);
        // След сбритых корней под кожей. Красный свет уходит глубже и гаснет о них
        // сильнее, поэтому между волосками тон холоднее лба. Под стрижкой лоб
        // темнее у корней.
        skin*=1.-uGrowth.z*grow*(1.+1.5*skinPile(vec2(23.7,10.6),vec2(0.)))*vec3(.24,.06,-.08);
        skin*=1.-.11*min(1.,uHairRoot.a)*smoothstep(-9.,0.,inward);
      }
      if(close>.01 && vFace.w>-.5 && (xx<1.61 || uGrowth.z>.0) && max(eye,inner)<.95) {
        // Микрорельеф и пятна под кожей не совпадают по масштабу.
        // Отдельная зона на лбу, капилляры вокруг носа и глаз.
        float stain=skinPile(vec2(1.77,.84),vec2(uEye.w));
        float grain2=skinPile(vec2(14.7,8.2),vec2(.93,3.5)*uEye.w);
        float spots=skinPile(vec2(3.53,1.94),vec2(7.16,2.31)*uEye.w);
        // Пот лежит неровно: пятна в сантиметр, между ними кожа суше.
        sweat=clamp(1.+1.9*stain+1.3*spots,.42,1.5);
        float tip=bell((h+31.)/10.)*bell(xx/.28);
        float blush=(tip*.48+cheek*.70+.32*socket)*(.47+2.4*stain+1.1*spots);
        float shade=bell((h+37.6)/2.87)*bell((xx-.158)/.077);
        float lower=bell((h+8.3)/4.8)*bell(arc*.95);
        skin*=1.+close*(1.-max(eye,inner))*(blush*vec3(.164,-.064,-.047)
          +stain*vec3(.32,.19,.11)+spots*vec3(.11,.16,.20)
          -shade*vec3(.57,.69,.75)+lower*vec3(.18,.14,.13));
        // У основания крыла носа и у бровей поры заметнее. Один
        // рисунок управляет и глубиной, и рассеянием отражения.
        float pores=smoothstep(.092,.26,-speck+.34*grain2)*grains;
        float oil=(.33+tip*.58+cheek*.29+bell((h-31.)/16.)*.53)*(1.-.84*socket);
        skin*=1.-pores*(.18+.20*oil);
        faceTexel.a+=.135*oil*grains*(1.-pores)*(.48+.51*uAct.w);
        float beard=smoothstep(-9.,9.,-h-79.+xx*37.)*(1.-smoothstep(.92,1.28,xx))*smoothstep(-112.,-96.,h);
        float moustache=bell((h+49.)/4.5)*smoothstep(.01,.086,xx)*(1.-smoothstep(.24,.41,xx));
        float goatee=1.-uGrowth.y*smoothstep(.26,.52,xx);
        float mask=max(beard*(1.-smoothstep(.14,.66,vermilion)),moustache);
        float trim=goatee*mask*uGrowth.x;
        stubble=trim;
        float strength=uGrowth.w*(1.-smoothstep(.36,.80,mm))*(1.-vThroat);
        if(trim>.001 && strength>.001) {
          vec2 p=vec2((uv.x-.5)*447.,h)*1.37+.54*vec2(stain,grain2);
          vec2 r=p*mat2(.69,.86,-.86,.69);
          fuzz=strength*trim*(follicles(p,.71,.23,mm*1.2)
            +.68*follicles(r+.42,.61,.17,mm*1.4));
        }
        skin*=1.-uGrowth.w*trim*vec3(.24,.21,.17)-.74*min(1.,fuzz);
        float edgeLip=(bell((h+65.2)/3.72)+.39*bell((h+59.4)/2.5))*(1.-smoothstep(.23,.403,xx));
        // На растянутой губе мелкие вертикальные складки расправляются.
        // Плёнка собирается у внутреннего края отдельными каплями.
        float open=smoothstep(.005,.027,uExpression.x+.027*uAct.z+uParted);
        float wave=xx+.0052*sin(61.*xx+bias+uEye.w)+.0027*sin(9.*xx+.41*h);
        float groove=.49*cos(503.*wave+8.2*stain+.19*h)+.51*sin(874.*wave+4.3*speck+.13*h+1.8*sin(147.*xx+2.*bias));
        groove*=clamp(.76+2.6*spots-.39*open,.18,1.);
        float lipLines=edgeLip*groove*(1.-smoothstep(.24,.65,mm));
        micro+=.078*lipLines-.125*fuzz+grain2*grains*(.52+.24*cheek)-.072*pores;
        wetLip=edgeLip*clamp(.52+.44*groove+2.1*speck,.0,1.)*close;
        float rim=bell((h+63.71+.27*groove+1.47*spots+.25*sin(51.*xx))/.66);
        float beads=smoothstep(.054,.171,grain2+.08*groove+.71*stain);
        float pooling=clamp(.48+.37*sin(xx*29.+bias*1.4)+2.2*spots+.74*stain,.08,1.);
        wet+=vec3(.172,.138,.114)*rim*wetLip*pooling*(.049+beads);
        skin*=1.+.091*lipLines;
      }
      if(grow>.002 && uHairRoot.a+uGrowth.z>.1) {
        // Бачок, кант над ухом и затылок. На плитке каждый волосок появляется
        // при своей густоте, поэтому к краю они редеют по одному. Две плитки
        // разного масштаба прячут повтор. Под машинкой штрихи короткие, между
        // ними видна кожа, кудри лежат волной.
        bool cropped=uHairRoot.a>.5, curly=uHairRoot.a>1.5;
        float fair=smoothstep(.08,.20,uHairRoot.g);
        vec2 q=vec2((uv.x-.5)*540.,-h), stretch=(cropped ? vec2(1.,curly ? 1.9 : 1.) : vec2(.95,uGrowth.z>.7 ? 1.7 : 4.))/${NAP.size.toFixed(1)};
        q.x-=(root.b-.5)*q.y;
        if(curly)q.x+=.8*sin(q.y*1.7+3.*sin(q.x*.31));
        vec2 tx=dFdx(vMapUv)*vec2(540.,241.)*stretch, ty=dFdy(vMapUv)*vec2(540.,241.)*stretch;
        vec3 one=textureGrad(uNap,q*stretch,tx,ty).rgb, two=textureGrad(uNap,q*stretch*.79+.37,tx*.79,ty*.79).rgb;
        if(!cropped && apex>0.) {
          vec2 a=crown*stretch, b=mat2(.97,.24,-.24,.97)*crown*stretch*.79+.23;
          one=mix(one,textureGrad(uNap,a,dFdx(a),dFdy(a)).rgb,apex);
          two=mix(two,textureGrad(uNap,b,dFdx(b),dFdy(b)).rgb,apex);
        }
        float mass, cover;
        vec3 tress;
        if(cropped) {
          float gate=min(one.r,two.r), soft=.05+.40*smoothstep(.10,1.1,mm);
          mass=smoothstep(gate-soft,gate+soft,grow*grow*.60);
          // Отдельный волос тоньше пикселя. Издали видны прядки, та же плитка крупно.
          float lock=textureGrad(uNap,q*stretch*vec2(.29,.17)+.61,tx*.2,ty*.2).g;
          float thread=mix(.3,one.r<two.r ? one.g : two.g,mass);
          // Мелкие завитки затеняют друг друга и не блестят полосой.
          tress=uHairRoot.rgb*(.35+1.35*thread)*(.50+1.15*lock)*(curly ? .7 : 1.);
          // Сквозь густые тёмные волосы кожа почти не видна: даже двадцатая её
          // доля краснее самих корней.
          cover=mix(.90*grow*grow,.985,mass)*(1.-.5*fair*(1.-grow*grow));
          rooted=cover;
          sheen=cover*(.25+1.7*thread*lock+.3*mass)*(curly ? .25 : 1.);
        } else {
          // Щетина торчит из кожи, поэтому к краю силуэта она гуще и темнее.
          float slant=max(.3,abs(dot(normalize(vNormal),normalize(vViewPosition))));
          mass=1.-pow((1.-one.b)*(1.-two.b),1./slant);
          tress=uHairRoot.rgb*(1.1+1.2*max(one.g,two.g))+.006;
          cover=.9*mass*grow*smoothstep(.3,.9,uGrowth.z);
        }
        micro+=close*.09*(mass-.5)*grow;
        skin=mix(skin,tress,cover);
        stubble=max(stubble,cover);
      }
      skin*=1.+micro*vec3(.52,.72,.84);
      faceTexel.a*=clamp(1.+3.27*micro,.56,1.38);
      faceTexel.a*=max(0.,1.-ear-.83*fuzz);
      faceTexel.a+=.56*wetLip;
      vec3 varnish=vec3(0.);
      vec2 eyeDx=dFdx(vMapUv)*vec2(33.42,-16.97);
      vec2 eyeDy=dFdy(vMapUv)*vec2(33.42,-16.97);
      if(eye>.001) {
        vec3 R=normalize(vRight), F=normalize(cross(R,vUp)), U=cross(F,R);
        vec3 V=normalize(vViewPosition);
        vec3 view=vec3(dot(V,R),dot(V,U),dot(V,F));
        float shape=pow(max(.0001,1.-arc*arc),.83);
        float rise=.91*arc+.32*sin(3.*arc+bias*.25)-1.05*arc*shape;
        vec2 q=vec2(arc*bias,(rise+h*(.065+1.04*shape)+vFace.y*1000.)/14.2);
        vec2 shift=bias>0.?uEyeL.xy:uEyeR.xy;
        vec2 look=vec2(uGaze.x-bias*(uAct.x+.015),-uGaze.y+.051)+shift*vec2(1.,-1.);
        // Радужка чуть глубже роговицы. При обходе камеры передний блик
        // скользит по выпуклой поверхности, а зрачок остаётся за ней.
        vec2 p=q-look-.048*view.xy;
        p+=look*dot(look,p)*.65;
        float d=length(p);
        float band=clamp(pixel*.66,.011,.09);
        float angle=atan(p.y,p.x+.00002);
        // Край радужки заходит под полупрозрачную склеру. Мягкая
        // кайма и тонкие неровности читаются только вблизи.
        float edge=uEye.x+close*(.0032*sin(17.*angle+uEye.w)+.0019*sin(37.*angle));
        float ring=1.-smoothstep(edge-band-.019,edge+band+.028,d);
        float fiber=sin(34.*angle+5.*sin(angle*9.)-d*24.)*.5+
          .34*cos(57.*angle+d*17.)+.16*sin(89.*angle+4.*angle*d);
        float fringe=sin(angle*19.+sin(angle*5.)*2.);
        float radius=.152+.026*uEye.w+.011*uExpression.z+.04*(1.-uEyeDay)-.007*uMuscles.x;
        float pupil=1.-smoothstep(radius-band,radius+band,d);
        vec3 iris=uIris*(.67+close*(.21*fiber+.074*fringe));
        iris+=uIris*vec3(.73,.55,.29)*bell((d-.231-.017*fringe)*17.);
        // Кольцо сжимается при расширении зрачка. Читаем только ткань
        // радужки, без чёрного диска оригинала и белой подложки атласа.
        if(uHasIris>.5 && ring>.0 && close>.0) {
          float annulus=clamp((d-radius)/(uEye.x-radius),0.,1.);
          float turn=uEye.w*8.+bias*1.137;
          mat2 roll=mat2(cos(turn),sin(turn),-sin(turn),cos(turn));
          vec2 offset=roll*vec2(p.x,-p.y)*(mix(.078,.235,annulus)/max(d,.0001));
          vec3 fibres=textureGrad(uIrisMap,uIrisCenter+offset,eyeDx*.55,eyeDy*.55).rgb*uIrisGain;
          iris=mix(iris,fibres*(.78+.28*annulus),.93*close);
        }
        float border=smoothstep(edge-.095,edge-.005,d);
        iris=mix(iris,vec3(.006,.004,.003),border*(.88-.038*fringe));
        iris*=1.+.26*close*clamp(-p.y*2.9,-1.,1.);
        iris+=uIris*close*vec3(.36,.29,.12)*bell((d-radius-.073+.02*fringe)*19.)*(.63+.37*fiber);
        iris=mix(iris,vec3(.0027,.0020,.0022),pupil);
        // Под верхними ресницами и в обоих уголках белок почти не ловит свет.
        float corner=smoothstep(.49,.995,abs(arc));
        float top=smoothstep(-1.57,4.57,h+.21*arc);
        float blush=bell((arc+.68)/.251);
        vec3 white=mix(vec3(.27,.25,.226),vec3(.133,.077,.071),corner);
        white+=blush*vec3(.025,-.013,-.016);
        white*=1.-.22*bell((d-edge-.028)/.075);
        float branch=sin(10.*arc+bias*31.);
        float veins=bell((h-1.48-1.18*arc-branch*.38)/.145)
          +bell((h+.89+2.23*arc+.26*sin(arc*13.))/.105);
        veins+=.62*bell((h-.71+.67*arc-.28*sin(arc*9.3+uEye.w*5.))/.098);
        white*=1.-vec3(.12,.48,.41)*veins*close*smoothstep(.36,.81,abs(arc));
        float caruncle=1.-smoothstep(-.889,-.689,arc+.034*h-.011*sin(7.*h));
        white=mix(white,vec3(.279,.083,.074),caruncle);
        vec3 globe=mix(white,iris,ring);
        float hood=top*(.69+.22*smoothstep(-.006,.36,vFace.z));
        globe*=(1.-hood)*(1.-.34*corner)*(1.-.31*vFace.z);
        globe*=.69+.31*smoothstep(-3.82,-1.31,h);
        globe*=1.-.23*close*smoothstep(2.45,4.26,h)*(.53+.47*sin(103.*arc-1.8*h));
        // Тонкая водяная плёнка над линзой глаза. На общем плане оставляем
        // средний блик от неба, на ближнем видны отдельные светильники.
        vec2 slope=q*vec2(.96,1.24)+p*vec2(.83,.91);
        vec3 N=normalize(R*slope.x+U*slope.y+F*sqrt(max(.045,1.-dot(slope,slope))));
        vec3 incident=reflect(-V,N);
        float facing=smoothstep(-.07,.66,view.z);
        float moist=eye*close*(1.-corner*.64)*(1.-smoothstep(.56,.94,vFace.z));
        vec3 skyLight=inverseTransformDirection(incident,viewMatrix);
        float sky=smoothstep(-.10,.36,skyLight.y)*(1.-smoothstep(.42,1.,skyLight.y));
        float pane=smoothstep(-.85,-.19,skyLight.x)*(1.-smoothstep(.08,.45,skyLight.x));
        float torn=.5+.28*sin(skyLight.x*31.+uEye.w*.8)+.22*cos(34.*skyLight.z+skyLight.x*5.);
        float horizon=bell((skyLight.y-.088-.06*sin(skyLight.x*5.))/.093);
        float streak=bell((skyLight.x+.21-.17*skyLight.z)/.135)*bell((skyLight.y-.34)/.18);
        float film=bell((h+3.18-.165*sin(arc*5.23+bias*.7))/.34);
        // В студии неба над игроком нет, от него карие глаза на карточке голубеют.
        wet=moist*${studio ? '.3' : '1.'}*(vec3(.016,.019,.024)*(sky*(.44+.61*pane+.50*torn)+.43*horizon)
          +vec3(.071,.085,.104)*(streak+.37*film)
          +vec3(.041,.017,.016)*caruncle*bell((h+.89)/1.27));
        float glossPower=1./(.00215+band*band*${studio ? '.8' : '2.05'});
        float power=glossPower*.00235;
        #if NUM_DIR_LIGHTS > 0
          for(int i=0;i<NUM_DIR_LIGHTS;i++){
            vec3 L=directionalLights[i].direction;
            float shine=pow(max(0.,dot(N,normalize(L+V))),glossPower);
            varnish+=directionalLights[i].color*(.47*shine*power)*smoothstep(-.18,.55,dot(F,L));
          }
        #endif
        #if NUM_POINT_LIGHTS > 0
          // Светлая полоса открытой чаши между трибунами и козырьком.
          // В ней по-разному читаются белок, тёмная радужка и зрачок.
          float opening=bell((skyLight.y-.215-.06*sin(5.*skyLight.x))/.17);
          float canopy=(.43+.57*pane)*(.67+.33*torn)*opening;
          float globeFill=.17*(1.-.54*top)*(1.-.28*corner);
          wet+=moist*facing*(sqrt(max(globe,vec3(0.)))*globeFill*vec3(1.0,.96,.94)
            +vec3(.089,.103,.13)*canopy);
          for(int i=0;i<NUM_POINT_LIGHTS;i++){
            vec3 L=normalize(pointLights[i].position+vViewPosition);
            float shine=pow(max(0.,dot(N,normalize(L+V))),glossPower);
            varnish+=pointLights[i].color*(.32*shine*power)*smoothstep(-.31,.49,dot(F,L));
          }
        #endif
        varnish*=moist*facing*(1.-smoothstep(3.24,5.1,h))*(1.-.63*top);
        float lid=smoothstep(.71,.965,vFace.z);
        skin=mix(skin,mix(globe,skin*.48,lid),eye);
        faceTexel.a=mix(faceTexel.a,.005,eye);
      }
      if(abs(arc)<1.32 && abs(h)<12. && close>.001) {
        // Верхний ряд ресниц прерывает блик, слёзник имеет тёплую кромку.
        float centre=1.-smoothstep(.78,1.21,abs(arc));
        float strands=.7+.3*sin(arc*115.+2.8*sin(arc*54.)-h*1.34);
        float lash=bell((h-5.22)/(.88+strands*.38))*centre;
        float fold=bell((h-8.51-.59*arc)/.91)*centre;
        float margin=bell((h+3.92)/.655)*centre;
        float duct=bell((arc+.85)/.143)*bell((h+1.67)/2.5);
        skin*=1.-close*(lash*.72+fold*.20);
        skin+=close*(duct*vec3(.059,.015,.011)+margin*vec3(.034,.012,.01));
        // У нижнего века свет собирается в узкой дуге слезы. Она
        // прерывается у ресниц и пропадает вместе с глазной щелью.
        float meniscus=h+3.58-.14*sin(6.7*arc+1.2*bias);
        float glint=.24+.76*bell((arc-.14*bias+.11*uGaze.x)/.29);
        float sparkle=.45+.55*sin(47.*arc-.18*h+3.12*bias);
        float thread=bell(meniscus/.24)*centre*(glint+.17*duct)*(.74+.56*sparkle);
        float drop=bell((arc+.841)/.067)*bell((h+1.45+.21*bias)/.41);
        wet+=close*clamp(1.-vFace.z,0.,1.)*vec3(1.,.93,.91)*(.024*margin*strands+.186*thread+.189*drop);
      }
      if(inner>.001) {
        // Цвет идёт по настоящим поверхностям полости. Привязка к
        // точке на коронке оставляет эмаль на месте при движении губ.
        float part=vOral.x;
        float depth=clamp(part-12.,0.,1.);
        float arch=1.-smoothstep(.008,.030,vOral.y);
        float root=clamp(vOral.z,0.,1.);
        float gap=uExpression.x+.027*uAct.z+.005*uMuscles.y+uParted;
        float light=smoothstep(.0012,.0092,gap);
        float wide=smoothstep(.002,.025,gap);
        vec3 cavity=mix(vec3(.166,.031,.034),vec3(.024,.0027,.0034),smoothstep(.01,.69,depth));
        cavity*=mix(.53,1.,arch)*(.35+.65*light);
        if(part>19.) {
          if(part<21.5) {
            // Своя развёртка каждой коронки. У шейки просвечивает
            // дентин, по тонкому краю эмаль холоднее и полупрозрачна.
            float lower=step(20.5,part);
            float u=clamp((uv.x-.5)/.043,-1.,1.);
            float valley=smoothstep(.58,1.,abs(u));
            float ridge=cos(8.81*u+.62*root+uEye.w);
            // Край просвечивает неравномерно над тремя валиками дентина.
            float ripple=skinGrain(vec2(.078*u,.201*root)+vOral.y*8.+uEye.w);
            float edge=1.-smoothstep(.022,.22,root+.038*ridge+.11*ripple);
            vec3 enamel=mix(vec3(.826,.769,.64),vec3(.63,.47,.30),
              .12+.14*uEye.w+.56*root+.087*valley);
            enamel=mix(enamel,vec3(.482,.517,.541),.78*edge);
            enamel*=1.+.024*ridge+.021*sin(1481.*vOral.y+3.9*uEye.w)+.106*ripple;
            // Губа отбрасывает мягкую тень на шейку, щека закрывает
            // боковые зубы от света. Глубина отсчитана от резцов в метрах.
            float shade=1.-.86*smoothstep(.025+.17*wide,.60+.29*wide-.18*lower,root);
            float falloff=exp(-72.*vOral.y)*(1.-.89*smoothstep(.005,.020,vOral.y));
            float facing=dot(normalize(cross(vRight,vUp)),normalize(vNormal));
            float bevel=.54+.46*smoothstep(-.1,.88,facing);
            float lit=light*falloff*shade*(1.-.32*valley)*bevel;
            float lobe=bell((root-.32)/.21)*bell((u+.18)/.53);
            vec3 bounce=vec3(.034,.006,.004)+vec3(.028,.009,.007)*arch;
            cavity=mix(bounce,enamel,lit*(1.-.26*lower));
            wet+=lit*(1.-.41*lower)*(vec3(.097,.082,.074)+
              vec3(.082,.079,.071)*lobe+vec3(.016,.031,.045)*edge);
            if(close>.01){
              // Во влажной эмали отражается свет, дошедший сквозь
              // проём губ. При повороте головы он проходит по зубам.
              vec3 N=normalize(vNormal+vRight*(.026*ridge+.092*ripple));
              vec3 ray=reflect(-normalize(vViewPosition),N);
              vec3 sky=inverseTransformDirection(ray,viewMatrix);
              float incidence=dot(ray,normalize(cross(vRight,vUp)));
              float mask=smoothstep(.12,.68,incidence)*(1.-.62*valley);
              float windowY=sky.y+.13-.046*sin(8.*sky.x);
              float cloud=bell((sky.x+.28)/.29)*bell(windowY/.24);
              float strip=bell((sky.x+.24+.15*windowY)/.096)*bell(windowY/.175);
              float reflection=lit*close*mask*(.44+.56*uEyeDay)*(1.-.45*lower);
              wet+=vec3(.96,.97,1.)*reflection*(.137*cloud+.32*strip);
            }
            saliva=lit*(.91+.15*ridge)*(1.-.35*lower);
          } else if(part<22.5) {
            // Боковая поверхность языка в тени щеки. На спинке
            // свет прерывают срединная борозда и сосочки.
            float tip=smoothstep(.39,.925,root);
            vec2 tongueUv=vec2((uv.x-.5)*5.1,root*.49);
            float papilla=skinGrain(tongueUv+uEye.w);
            float stain=skinGrain(tongueUv*.23-uEye.w);
            float groove=bell((vOral.y+.004*stain)/.00134)*(1.-smoothstep(.90,.995,root));
            float ridge=bell((vOral.y-.0058)/.0039)-1.11*groove;
            float side=1.-smoothstep(.0018,.014,vOral.y);
            float reliefTongue=max(.21,.87+.26*ridge+2.63*papilla+.9*speck+1.26*stain);
            float crown=smoothstep(-.68,.49,dot(normalize(vNormal),normalize(vUp)));
            // Нижние резцы затеняют самый кончик. В просвете за
            // ними больше всего света достаётся спинке языка.
            float shadow=1.-(.74-.32*wide)*smoothstep(.819,.996,root);
            float lit=tip*light*(.034+.966*side)*reliefTongue*(.19+.81*crown)*shadow;
            float coat=bell((root-.683)/.159)*smoothstep(-.18,.19,stain+.28*papilla);
            cavity=vec3(.014,.0013,.0023)+vec3(.263,.059,.063)*lit;
            wet+=lit*(vec3(.052,.009,.010)+vec3(.033,.021,.018)*coat);
            float drops=smoothstep(.036,.113,papilla+.45*speck);
            wet+=vec3(.106,.068,.061)*close*lit*drops;
            saliva=lit*(.21+1.73*drops);
          } else {
            float gum=light*arch*(.53+.47*wide)*(1.-.97*root);
            cavity=mix(vec3(.013,.0013,.0019),vec3(.177,.031,.028),gum);
            wet+=vec3(.017,.0029,.0027)*gum;
            saliva=.19*gum;
          }
        } else {
          // Кайма губы плавно заворачивается в тень. У уголка щека
          // перекрывает свет раньше, чем за серединой нижней губы.
          float side=smoothstep(.010,.025,vOral.y);
          float film=skinGrain(vec2(1.36*uv.x,.23*depth)+uEye.w);
          float roll=bell((depth-.046+.091*film)/.047);
          float shade=exp(-depth*(4.4+9.6*side));
          float tint=1.-smoothstep(.0,.116+.076*side,depth);
          cavity=mix(cavity,skin*vec3(1.09,.64,.63),.69*tint);
          cavity*=(.32+.68*shade)*(.99+shade*.48*film-.32*side);
          // Рассеянный свет от влажной щеки в глубине за уголком.
          cavity+=vec3(.019,.0021,.0026)*bell((depth-.45)/.26)*side*light;
          wet+=inner*(.12+.88*light)*(vec3(.0064,.00057,.0007)*(1.-.8*depth)+
            vec3(.033,.0059,.0063)*shade*(.49+.51*arch)+
            vec3(.034,.013,.015)*roll*max(.08,.55+3.1*film+1.7*speck));
          saliva=roll*light*arch*inner*.72;
        }
        // Полоса открытого неба в плёнке влаги. Блик сдвигается при
        // повороте головы. На узких гранях свет не должен мерцать.
        if(saliva*close>.003){
          vec3 ray=reflect(-normalize(vViewPosition),normalize(vNormal));
          vec3 sky=inverseTransformDirection(ray,viewMatrix);
          float line=bell((sky.y-.082-.062*sin(5.8*sky.x)+speck*.21)/.081);
          float opening=bell((sky.x+.19)/.46)+.51*bell((sky.x-.69)/.16);
          wet+=vec3(.159,.167,.186)*saliva*close*opening*line*(.36+.64*uEyeDay);
        }
        skin=mix(skin,cavity,inner);
        faceTexel.a*=1.-inner;
      }
      if(vFace.w<-.5) {
        float opacity=vFace.w< -2.? .67 : .94;
        skin=mix(skin,vec3(.009,.005,.0035),opacity*(1.-.63*fract(abs(vFace.w))));
        wet=vec3(0.);
        faceTexel.a=0.;
      }
      diffuseColor.rgb*=skin;`)
    .replace('#include <normal_fragment_maps>', /* glsl */`
      #include <normal_fragment_maps>
      // Мелкий рельеф следует за картой кожи. С расстоянием он исчезает
      // вместе с уменьшением текстуры, от бликов на глазах не зависит.
      float reliefTone=dot(relief,vec3(.22,.67,.11))-.230;
      float layer=.00034*micro-.00018*folds+grains*(reliefTone*amount*.00012+faceTexel.a*.000042);
      vec3 perturbed=reliefNormal(normal,-vViewPosition,layer);
      normal=mix(normal,perturbed,step(-.5,vFace.w)*grains);`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance*=skin*(1.+.9*rooted);')
    .replace('#include <lights_fragment_end>', /* glsl */`
      #include <lights_fragment_end>
      reflectedLight.directDiffuse+=varnish;
      #if NUM_POINT_LIGHTS > 0
        if(saliva*close>.001){
          for(int i=0;i<NUM_POINT_LIGHTS;i++){
            vec3 L=normalize(pointLights[i].position+vViewPosition);
            float nh=max(0.,dot(geometryNormal,normalize(geometryViewDir+L)));
            reflectedLight.directDiffuse+=pointLights[i].color*saliva*close*.063*pow(nh,196.);
          }
        }
      #endif
      #if NUM_DIR_LIGHTS > 0
        if(saliva*close>.001){
          for(int i=0;i<NUM_DIR_LIGHTS;i++){
            vec3 L=directionalLights[i].direction;
            float nh=max(0.,dot(geometryNormal,normalize(geometryViewDir+L)));
            reflectedLight.directDiffuse+=directionalLights[i].color*saliva*close*
              (.148*pow(nh,228.)+.026*pow(nh,47.));
          }
        }
      #endif`)
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse+=wet;');
  if(studio) skinLight(shader,true,true);
}
