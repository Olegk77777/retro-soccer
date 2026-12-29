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

function flex(face,press,smile) {
  const keys=face.morphTargetDictionary;
  if(keys?.press==null) return;
  face.morphTargetInfluences[keys.press]=press;
  face.morphTargetInfluences[keys.smile]=smile;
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
    const focus=preview?.focus ?? (replay.playing ? player.replayFocus||0 : shotFocus(player.steps,player.fall));
    const reaction=preview?.reaction ?? (replay.playing ? player.replayReaction||0 : player.goalReaction||0);
    sampleExpression(gaze,expression,action,time,mat.map.userData.phase,
      effort,cheer,aim.x,aim.y,aim.z,distance,focus,muscles,reaction);
    flex(face,muscles.x,muscles.y);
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
  varying vec3 vRight, vUp;
  varying vec4 vFace;
  varying float vThroat;
`;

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
  shader.vertexShader=common+'attribute vec3 anatomy, mimics;\n'+shader.vertexShader
    .replace('#include <begin_vertex>',/* glsl */`
      #include <begin_vertex>
      // Базис головы после работы скелета. Блики зависят от точки
      // съёмки, но направление взгляда на мяче сохраняется на всех камерах.
      mat3 axes=mat3(modelViewMatrix);
      #ifdef USE_SKINNING
        axes=axes*mat3(skinMatrix);
      #endif
      vRight=normalize(axes[0]);
      vUp=normalize(axes[1]);
      float side=sign(position.x);
      float aperture=clamp(uEye.y+side*uEye.z+uExpression.y-.015,-.025,.46);
      float upper=1.-smoothstep(-.00044,.00039,anatomy.y);
      float follow=uGaze.y*(upper*.65-(1.-upper)*.34);
      float lidTime=uGaze.z+side*uGaze.z*(1.-uGaze.z)*.19;
      float blink=mix(clamp(aperture+follow,-.076,.62),1.,lidTime);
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
      float corner=exp(-dot(around,around))*smoothstep(.032,.068,position.z);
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
    uniform sampler2D uSurface;
    float bell(float d) { return exp(-d*d); }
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
      vec3 relief=textureGrad(uSurface,maskUV,dFdx(vMapUv)*gradScale,dFdy(vMapUv)*gradScale).rgb;
      vec3 photo=relief*uPigment.rgb;
      float vermilion=bell((h+62.)/9.4)*(1.-smoothstep(.21,.43,xx));
      float cheek=bell((h+24.)/23.)*bell((xx-.53)/.34);
      float socket=bell((h-1.)/12.)*bell(arc*.82);
      photo*=vec3(1.08,.997,.956)+cheek*vec3(.10,-.035,-.022)+vermilion*vec3(.10,-.08,-.031);
      skin=mix(skin,photo,amount*(.925+.065*vermilion-.11*socket));
      vec3 throat=uPigment.rgb*vec3(.37626,.19462,.13014)*vec3(.957,.912,.897);
      skin=mix(skin,throat,vThroat);
      faceTexel.a=mix(faceTexel.a,.135,vThroat);
      float ear=max(0.,vFace.w);
      skin*=1.-ear*vec3(.68,.85,.87);
      float speck=skinGrain(vMapUv*vec2(8.,4.)+vec2(1.73,3.87)*uEye.w);
      float grains=(1.-max(eye,inner))*close*(1.-.76*socket)*(1.-.58*vermilion);
      grains*=max(.84*vThroat,smoothstep(-117.,-86.,h)*(1.-smoothstep(51.,84.,h)));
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
        float front=h+.81*sin(13.*xx+1.2*bias)+3.24*xx-.29*bias;
        folds+=(bell((front-29.)/.64)+.81*bell((front-35.)/.52))*uMuscles.z*bell(xx/.49)*.53;
        float nasolabial=(xx-.271-.216*smoothstep(31.,73.,-h))*76.;
        folds+=bell(nasolabial/1.44)*bell((h+50.)/15.93)*(.61*joy+.36*load);
        folds*=close*(1.-max(eye,inner));
        skin*=1.-vec3(.142,.184,.208)*folds;
      }
      float micro=speck*grains;
      skin*=1.+micro*vec3(.52,.72,.84);
      faceTexel.a*=clamp(1.+3.27*micro,.56,1.38);
      faceTexel.a*=1.-ear;
      vec3 varnish=vec3(0.);
      vec2 eyeDx=dFdx(vMapUv)*vec2(33.42,-16.97);
      vec2 eyeDy=dFdy(vMapUv)*vec2(33.42,-16.97);
      if(eye>.001) {
        vec3 R=normalize(vRight), F=normalize(cross(R,vUp)), U=cross(F,R);
        vec3 V=normalize(vViewPosition);
        vec3 view=vec3(dot(V,R),dot(V,U),dot(V,F));
        float shape=pow(max(.0001,1.-arc*arc),.83);
        float rise=.82*arc+.16*sin(3.*arc+bias*.25)-1.05*arc*shape;
        vec2 q=vec2(arc*bias,(rise+h*(.081+.94*shape)+vFace.y*1000.)/14.2);
        vec2 look=vec2(uGaze.x-bias*uAct.x,-uGaze.y+.043);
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
        float radius=.151+.024*uEye.w+.012*uExpression.z+.013*(1.-uEyeDay)-.007*uMuscles.x;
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
        iris*=1.+.16*close*clamp(-p.y*2.9,-1.,1.);
        iris=mix(iris,vec3(.0027,.0020,.0022),pupil);
        // Под верхними ресницами и в обоих уголках белок почти не ловит свет.
        float corner=smoothstep(.49,.995,abs(arc));
        float top=smoothstep(-1.57,4.57,h+.21*arc);
        float blush=bell((arc+.68)/.251);
        vec3 white=mix(vec3(.196,.177,.166),vec3(.123,.061,.053),corner);
        white+=blush*vec3(.025,-.013,-.016);
        white*=1.-.22*bell((d-edge-.028)/.075);
        float branch=sin(10.*arc+bias*31.);
        float veins=bell((h-1.48-1.18*arc-branch*.38)/.145)
          +bell((h+.89+2.23*arc+.26*sin(arc*13.))/.105);
        white*=1.-vec3(.12,.48,.41)*veins*close*smoothstep(.36,.81,abs(arc));
        float caruncle=1.-smoothstep(-.889,-.689,arc+.034*h-.011*sin(7.*h));
        white=mix(white,vec3(.279,.083,.074),caruncle);
        vec3 globe=mix(white,iris,ring);
        float hood=top*(.68+.19*smoothstep(-.006,.36,vFace.z));
        globe*=(1.-hood)*(1.-.34*corner)*(1.-.31*vFace.z);
        globe*=.66+.34*smoothstep(-3.82,-1.31,h);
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
        wet=moist*(vec3(.009,.012,.017)*(sky*(.59+.68*pane+.65*torn)+.56*horizon)
          +vec3(.063,.066,.071)*(streak+.49*film)
          +vec3(.041,.017,.016)*caruncle*bell((h+.89)/1.27));
        float glossPower=1./(.00215+band*band*2.05);
        float power=glossPower*.00235;
        #if NUM_DIR_LIGHTS > 0
          for(int i=0;i<NUM_DIR_LIGHTS;i++){
            vec3 L=directionalLights[i].direction;
            float shine=pow(max(0.,dot(N,normalize(L+V))),glossPower);
            varnish+=directionalLights[i].color*(.33*shine*power)*smoothstep(-.18,.55,dot(F,L));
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
        varnish*=moist*facing*(1.-smoothstep(3.85,5.6,h));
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
        float thread=bell(meniscus/.17)*centre*(glint+.17*duct)*(.74+.56*sparkle);
        wet+=close*(1.-vFace.z)*vec3(1.,.93,.91)*(.037*margin*strands+.24*thread);
      }
      if(inner>.001) {
        // Зубной ряд остаётся у верхней челюсти. При спокойном вдохе
        // из-под верхней губы видна только тень. Зубы видны при крике.
        float x=abs(uv.x-.5)*15.9;
        float y=(height-1.6265)/.00115;
        float show=smoothstep(.0035,.012,uExpression.x+uExpression.z*.017);
        float jaw=1.-smoothstep(.35,.94,x);
        float idx=x*(3.27+x*x*.77)+.031*sin(x*12.+bias*.74);
        float edge=pow(max(0.,cos(idx*6.28318)),9.);
        // Верхние резцы идут парами, к уголкам рта зубы
        // уходят в полутень. Смещение учитывает наклон самой губы.
        float row=y-.11+.27*smoothstep(.07,.54,x)-.27*x*x-.045*edge+.034*cos(idx*3.14);
        float teeth=smoothstep(.40-show*.22,.51-show*.22,row)*show;
        float seam=1.-close*(.34*edge+.10*(1.-cos(idx*6.28318+3.14))*.5);
        float dark=(1.-.71*smoothstep(.51,.97,y))*(.46+.54*jaw);
        vec3 dentine=mix(vec3(.49,.37,.245),vec3(.64,.573,.492),1.-smoothstep(.17,.63,row));
        vec3 cavity=mix(vec3(.012,.0016,.002),vec3(.18,.033,.032),
          (.39+.61*jaw)*bell((y+.50-.13*x*x)*3.27));
        // Продольная бороздка языка и небольшая дуга нижних зубов.
        float lower=smoothstep(.0015,.012,uExpression.x+.016*uAct.z);
        float tongue=bell((y+.51-.13*x*x-.067*lower)*4.)*jaw;
        cavity+=tongue*vec3(.048,.014,.014)*(.6+.4*smoothstep(.01,.114,x));
        float tips=bell((y+.775+.32*x*x-.084*lower)/.121)*lower*jaw;
        cavity=mix(cavity,dentine*seam*.31,tips*.70);
        cavity=mix(cavity,dentine*seam*dark,teeth);
        skin=mix(skin,cavity*(.95-.59*x*x),inner);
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
      float layer=.00036*micro-.00016*folds+grains*(reliefTone*amount*.00014+faceTexel.a*.000043);
      vec3 perturbed=reliefNormal(normal,-vViewPosition,layer);
      normal=mix(normal,perturbed,step(-.5,vFace.w)*grains);`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance*=skin;')
    .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.directDiffuse+=varnish;')
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse+=wet;');
}
