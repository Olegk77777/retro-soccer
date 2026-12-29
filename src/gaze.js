// Мелкая моторика лица. Все движения привязаны ко времени матча и его
// записи. Повтор, пауза и съёмка с другой частотой дают тот же взгляд.
import * as THREE from 'three';
import { sampleExpression, shotFocus } from './expression.js';
import { poseLight } from './body-light.js';
import { chooseHead } from './headshape.js';
import { skinDetail } from './face.js';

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
  weights[keys.smile]=smile;
  if(keys.jawOpen==null)return;
  // Крик уже открывает рот в shout. Между возгласами улыбка сама
  // обнажает резцы, после рывка губы округляются на выдохе.
  const grin=Math.max(0,smile)*(1-weights[keys.shout]);
  const breath=effort*(1-press)*(1-Math.max(0,smile));
  weights[keys.jawOpen]=.12*grin;
  weights[keys.mouthUpperUp]=.47*grin+.14*call;
  weights[keys.mouthLowerDown]=.20*grin+.27*call+.14*breath;
  weights[keys.mouthPucker]=.34*breath;
  weights[keys.tongueUp]=.62*call+.17*breath;
}

export function updateEyes(match,camera,preview=null) {
  const replay=match.replay;
  const time=replay.playing ? replay.playTime : replay.elapsed;
  const lens=Math.tan(camera.fov*Math.PI/360)/.265;
  const actors=match.reviewCast || match.changes?.cast ||
    (replay.playing && match.roster ? match.roster : match.allPlayers);
  for(const player of actors) {
    if(!player.group.visible) continue;
    const head=player._headBoneLook, face=player.faceMesh, mat=face?.material;
    if(!head || !mat?.userData.gaze) continue;
    const {gaze,expression,action,muscles}=mat.userData;
    const range=camera.position.distanceTo(player.group.position)*lens;
    chooseHead(face,range);
    poseLight(player,camera,range);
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
      flex(face,0,cheer);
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
  varying vec3 vRight, vUp, vOral;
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
  shader.uniforms.uHairline={value:mat.map.userData.hairline};
  shader.vertexShader=common+'attribute vec3 anatomy, mimics, oral;\n'+shader.vertexShader
    .replace('#include <begin_vertex>',/* glsl */`
      #include <begin_vertex>
      // Базис головы после работы скелета. Блики зависят от точки
      // съёмки, но направление взгляда на мяче сохраняется на всех камерах.
      mat3 axes=mat3(modelViewMatrix);
      #ifdef USE_SKINNING
        axes=axes*mat3(skinMatrix);
      #endif
      vOral=oral;
      vRight=normalize(axes[0]);
      vUp=normalize(axes[1]);
      float side=sign(position.x);
      vec4 adjust=side>0. ? uEyeL : uEyeR;
      float aperture=clamp(uEye.y+side*uEye.z+uExpression.y-.004+adjust.w,-.15,.62);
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
      // Крик слегка пульсирует на открытой челюсти.
      float release=(uExpression.z-uAct.z)*anatomy.z;
      transformed.y+=.012*release;
      transformed.z+=.005*release;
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
    uniform vec2 uHairline;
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
    .replace('#include <map_fragment>',/* glsl */`
      vec2 uv=vec2(fract(vMapUv.x),min(1.,vMapUv.y));
      vec4 faceTexel=texture2D(map,vMapUv);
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
      vec2 maskUV=vec2((uv.x-.5)*2.4166097+.5,(50.-h)/164.);
      vec2 gradScale=vec2(2.4166097,241./164.);
      float amount=uPigment.w*(1.-smoothstep(.75,1.13,xx))*smoothstep(-105.,-69.,h)*(1.-smoothstep(19.,41.,h));
      amount*=1.-smoothstep(.704,1.06,xx)*smoothstep(8.,29.,h);
      vec2 du=dFdx(vMapUv)*gradScale, dv=dFdy(vMapUv)*gradScale;
      vec3 relief=textureGrad(uSurface,maskUV,du*.84,dv*.84).rgb;
      if(close>.015 && amount>.01) {
        // Возвращаем волоски в бровях и рисунок губ, утраченные
        // после фильтрации портрета. Не усиливаем глубокие тени.
        vec3 soft=textureGrad(uSurface,maskUV,du*3.9,dv*3.9).rgb;
        float hair=bell((h-14.4)/4.5)*bell(arc*.7);
        relief+=close*(.39+.38*hair)*clamp(relief-soft,-.37*relief,.12*relief+.014);
      }
      vec3 photo=relief*uPigment.rgb;
      float vermilion=bell((h+62.)/9.4)*(1.-smoothstep(.21,.43,xx));
      float cheek=bell((h+24.)/23.)*bell((xx-.53)/.34);
      float socket=bell((h-1.)/12.)*bell(arc*.82);
      photo*=vec3(1.08,.997,.956)+cheek*vec3(.10,-.035,-.022)+vermilion*vec3(.10,-.08,-.031);
      skin=mix(skin,photo,amount*(.925+.065*vermilion-.11*socket));
      vec3 throat=uPigment.rgb*vec3(.37626,.19462,.13014)*vec3(.996,.928,.901);
      skin=mix(skin,throat,vThroat);
      faceTexel.a=mix(faceTexel.a,.135,vThroat);
      float ear=max(0.,vFace.w);
      skin*=1.-ear*vec3(.62,.85,.88);
      skin+=vec3(.045,.004,.002)*ear*close;
      float speck=skinGrain(vMapUv*vec2(8.,4.)+vec2(1.73,3.87)*uEye.w);
      float grains=(1.-max(eye,inner))*close*(1.-.76*socket)*(1.-.58*vermilion);
      grains*=max(.84*vThroat,smoothstep(-117.,-86.,h)*(1.-smoothstep(61.,99.,h)));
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
      float fuzz=0.,wetLip=0.,saliva=0.;
      float mm=max(.023,pixel*15.25);
      if(close>.01 && vFace.w>-.5 && (xx<1.61 || uGrowth.z>.0) && max(eye,inner)<.95) {
        // Микрорельеф и пятна под кожей не совпадают по масштабу.
        // Отдельная зона на лбу, капилляры вокруг носа и глаз.
        float stain=skinGrain(vMapUv*vec2(1.77,.84)+uEye.w);
        float grain2=skinGrain(vMapUv*vec2(14.7,8.2)+vec2(.93,3.5)*uEye.w);
        float spots=skinGrain(vMapUv*vec2(3.53,1.94)+vec2(7.16,2.31)*uEye.w);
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
        float beard=smoothstep(-9.,9.,-h-79.+xx*37.)*(1.-smoothstep(.92,1.28,xx));
        float moustache=bell((h+49.)/4.5)*smoothstep(.01,.086,xx)*(1.-smoothstep(.24,.41,xx));
        float goatee=1.-uGrowth.y*smoothstep(.26,.52,xx);
        float mask=max(beard*(1.-smoothstep(.14,.66,vermilion)),moustache);
        float trim=goatee*mask*uGrowth.x;
        float scalp=0.;
        if(uGrowth.z>0. && h>-34.) {
          // Тот же профиль короткой стрижки, что у базовой карты.
          float a=abs(uv.x-.5);
          float front=uHairline.x+uHairline.y*bell((a-.103)/.05);
          float back=.59-.088*bell((a-.202)/.022)-.235*smoothstep(.25,.392,a);
          float edge=mix(front,back,smoothstep(.095,.191,a))+.048*stain;
          scalp=uGrowth.z*smoothstep(edge-.009,edge+.054,1.-uv.y);
        }
        float coverage=max(trim,scalp);
        float strength=uGrowth.w*(1.-smoothstep(.36,.80,mm))*(1.-vThroat);
        if(coverage>.001 && strength>.001) {
          vec2 p=vec2((uv.x-.5)*447.,h)*1.37+.54*vec2(stain,grain2);
          vec2 r=p*mat2(.69,.86,-.86,.69);
          fuzz=strength*coverage*(follicles(p,.71,.23,mm*1.2)
            +.68*follicles(r+.42,.61,.17,mm*1.4));
          fuzz+=strength*scalp*.64*follicles(1.57*r+.71,.73,.14,mm*1.67);
        }
        skin*=1.-uGrowth.w*trim*vec3(.24,.21,.17)-.74*min(1.,fuzz);
        float edgeLip=bell((h+65.7)/4.2)*(1.-smoothstep(.23,.398,xx));
        float groove=.46*cos(587.*xx+9.2*stain+.19*h)+.54*sin(931.*xx+6.3*speck+.13*h+1.9*sin(147.*xx+2.*bias));
        float lipLines=edgeLip*groove*(1.-smoothstep(.24,.65,mm));
        micro+=.084*lipLines-.125*fuzz+grain2*grains*(.52+.24*cheek)-.072*pores;
        wetLip=edgeLip*clamp(.51+.41*groove+2.4*speck,.0,1.)*close;
        skin*=1.+.101*lipLines;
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
        wet=moist*(vec3(.016,.019,.024)*(sky*(.44+.61*pane+.50*torn)+.43*horizon)
          +vec3(.071,.085,.104)*(streak+.37*film)
          +vec3(.041,.017,.016)*caruncle*bell((h+.89)/1.27));
        float glossPower=1./(.00215+band*band*2.05);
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
        float arch=1.-smoothstep(.006,.026,vOral.y);
        float root=clamp(vOral.z,0.,1.);
        vec3 cavity=mix(vec3(.087,.015,.018),vec3(.017,.0017,.0027),
          smoothstep(.0,.58,depth));
        float light=smoothstep(.0012,.0086,uExpression.x+.017*uAct.z+.005*uMuscles.y+uParted);
        float reflected=(.13+.87*arch)*light;
        cavity*=.47+.53*arch;
        if(part>19.) {
          if(part<21.5) {
            // Эмаль возле десны прикрыта губой. На режущий край попадает
            // рассеянный свет даже в тени от носа и верхней губы.
            float lower=step(20.5,part);
            float contact=.40+.60*smoothstep(.015,.47,root);
            float groove=1.-.19*bell((root-.043)/.044);
            float occlusion=1.-.87*smoothstep(.20,.96,root);
            vec3 enamel=mix(vec3(.76,.75,.69),vec3(.59,.45,.33),.12+.67*root+.11*uEye.w);
            enamel*=1.+.031*sin(1771.*vOral.y+3.9*uEye.w)-.036*speck;
            cavity=mix(vec3(.028,.005,.005),enamel*(.22+.78*arch)*occlusion*groove,light);
            cavity*=mix(1.26,.64,lower)*mix(.86,1.,contact);
            float axis=dot(normalize(vRight),normalize(vNormal));
            float bevel=1.-.52*smoothstep(.30,.87,abs(axis));
            float sheen=bell((root-.34)/.17)*bell((axis+.071)/.23);
            float edgeLight=bell((root-.115)/.075);
            cavity*=bevel;
            wet+=reflected*(1.-.78*lower)*bevel*(vec3(.119,.111,.101)*occlusion+
              vec3(.045,.043,.041)*sheen+vec3(.019,.023,.029)*edgeLight);
            saliva=reflected*occlusion*(1.-.59*lower);
          } else if(part<22.5) {
            // Своя развёртка для языка. Срединная борозда и сосочки
            // следуют за кончиком, у зева остаётся мягкая тень.
            float tip=smoothstep(.46,.94,root);
            vec2 tongueUv=vec2((uv.x-.5)*3.74,root*.43);
            float papilla=skinGrain(tongueUv+uEye.w);
            float ridge=bell((vOral.y-.0048)/.0036)-.61*bell(vOral.y/.0014);
            float roll=.20+.80*tip;
            float reliefTongue=max(.12,.92+.18*ridge+2.38*papilla+.71*speck);
            cavity=mix(vec3(.019,.002,.003),vec3(.302,.062,.077),tip)*(.24+.76*arch);
            cavity*=(.18+.82*light)*reliefTongue;
            wet+=reflected*roll*roll*vec3(.076,.015,.019)*reliefTongue;
            saliva=reflected*tip*(.09+.81*smoothstep(.036,.159,papilla));
          } else {
            cavity=mix(vec3(.031,.003,.005),vec3(.194,.042,.039),light*arch);
          }
        }
        // Отражение от внутренней части губ смягчает тень под зубами.
        if(part<19.)wet+=vec3(.012,.0017,.0028)*arch*(1.-.7*depth)*inner;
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
      float layer=.00041*micro-.00018*folds+grains*(reliefTone*amount*.00016+faceTexel.a*.000042);
      vec3 perturbed=reliefNormal(normal,-vViewPosition,layer);
      normal=mix(normal,perturbed,step(-.5,vFace.w)*grains);`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance*=skin;')
    .replace('#include <lights_fragment_end>', /* glsl */`
      #include <lights_fragment_end>
      reflectedLight.directDiffuse+=varnish;
      #if NUM_DIR_LIGHTS > 0
        if(saliva*close>.001){
          for(int i=0;i<NUM_DIR_LIGHTS;i++){
            vec3 L=directionalLights[i].direction;
            float nh=max(0.,dot(geometryNormal,normalize(geometryViewDir+L)));
            reflectedLight.directDiffuse+=directionalLights[i].color*saliva*close*
              (.073*pow(nh,163.)+.019*pow(nh,37.));
          }
        }
        // Полутон на границе тени теплее, особенно на тонкой коже.
        // На сухой щеке отражение широкое. На кончике носа и губах
        // меньшая часть света собирается в резкий подвижный блик.
        float skinArea=close*(1.-max(eye,inner))*step(-.5,vFace.w);
        if(skinArea>.016){
          float tip=bell((h+31.)/11.)*bell(xx/.29);
          float thin=.54*tip+ear+.46*vermilion;
          float facing=clamp(dot(geometryNormal,geometryViewDir),0.,1.);
          float varnishMask=clamp(faceTexel.a*1.84+.105,0.,1.)*
            (1.-.83*socket)*(1.-.67*ear)*(1.-.87*fuzz);
          vec3 seep=diffuseColor.rgb*vec3(.046,.022,.014);
          vec3 glow=vec3(0.);
          for(int i=0;i<NUM_DIR_LIGHTS;i++){
            vec3 L=directionalLights[i].direction;
            float nl=dot(geometryNormal,L);
            float nh=max(0.,dot(geometryNormal,normalize(geometryViewDir+L)));
            float penumbra=max(0.,1.-abs(nl+.07)*2.13);
            float through=thin*smoothstep(.24,.86,-nl)*(1.-.74*facing);
            float rough=pow(nh,36.);
            float oil=rough*rough*rough*rough;
            float spec=varnishMask*smoothstep(-.06,.44,nl)*(.0068*rough+
                oil*(.005+.026*wetLip+.006*tip+.008*uAct.w));
            glow+=directionalLights[i].color*(penumbra*seep+
              through*(vec3(.024,.0032,.0019)+seep)+spec);
          }
          reflectedLight.directDiffuse+=glow*skinArea;
        }
      #endif`)
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse+=wet;');
}
