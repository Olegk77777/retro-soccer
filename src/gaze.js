// Мелкая моторика лица. Все движения привязаны ко времени матча и его
// записи. Повтор, пауза и съёмка с другой частотой дают тот же взгляд.
import * as THREE from 'three';
import { poseLight } from './body-light.js';
import { chooseHead } from './headshape.js';

const origin=new THREE.Vector3(), aim=new THREE.Vector3();
const rotation=new THREE.Quaternion();
const {smoothstep,clamp}=THREE.MathUtils;

// Степень сжатия кисти восстанавливается из той же позы локтя
// и нагрузки, что уже хранятся в повторе. Вратарь в жёстких крагах.
function fingerCurl(limb,effort,cheer) {
  const bend=1-Math.abs(limb.fore.quaternion.dot(limb.restFore));
  const tension=.45*effort+.38*smoothstep(bend,.038,.36);
  return tension*(1-cheer)-.24*cheer;
}

export function updateEyes(match,camera) {
  const replay=match.replay;
  const time=replay.playing ? replay.playTime : replay.elapsed;
  const lens=Math.tan(camera.fov*Math.PI/360)/.265;
  for(const player of match.allPlayers) {
    const head=player._headBoneLook, face=player.faceMesh, mat=face?.material;
    if(!head || !mat?.userData.gaze) continue;
    const {gaze,expression}=mat.userData;
    const range=camera.position.distanceTo(player.group.position)*lens;
    chooseHead(face,range);
    poseLight(player,camera,range);
    const hair=player.hair;
    if (hair?.cap) {
      if (range<13) hair.cap.geometry=hair.cuts.near;
      if (range>15) hair.cap.geometry=hair.cuts.far;
    }
    const grip=player.skinMesh?.material.userData.grip;
    const effort=replay.playing ? player.replayEffort||0 : player.steps?.effort||0;
    const cheer=player.cheer||0;
    if(grip && !player.isKeeper && player.steps) {
      const hands=player.steps.limbs;
      const amount=1-smoothstep(range,8,15);
      grip.set(amount*fingerCurl(hands[0],effort,cheer),amount*fingerCurl(hands[1],effort,cheer));
    }
    if(range>15) {
      gaze.set(0,0,0);
      expression.set(0,0,player.cheer||0);
      continue;
    }
    head.getWorldPosition(origin);
    head.getWorldQuaternion(rotation);
    aim.subVectors(player.scanTarget||match.ball.mesh.position,origin).normalize().applyQuaternion(rotation.invert());
    const track=smoothstep(aim.z,.04,.57)*(1-cheer);
    const seed=mat.map.userData.phase;
    const period=3.15+seed*1.93;
    const phase=((time+.34+seed*3.7)%period+period)%period;
    const blink=smoothstep(phase,0,.062)*(1-smoothstep(phase,.078,.179));
    // Саккада — быстрый взгляд в сторону и возврат с фиксацией.
    // Амплитуда невелика, пока взгляд привязан к мячу.
    const check=smoothstep(phase,.82,.89)*(1-smoothstep(phase,1.22,1.30));
    // Небольшая повторная фиксация не совпадает по ритму с морганием.
    const drift=Math.sin(time*2.8+seed*17.)*.011;
    const refocus=.54+.46*Math.sin(time*1.36+seed*22.);
    const dart=(seed>.45 ? 1 : -1)*check*(.17-.11*track)*refocus+drift;
    const breath=.5+.5*Math.sin(3.25*time+seed*6.28);
    gaze.set(clamp(track*aim.x*.97+dart,-.365,.365),
      clamp(-track*aim.y*.78+check*.04-.045*cheer+drift*.45,-.235,.27),blink);
    expression.set(.00097+(.00128+effort*.0037)*breath+effort*.00165,
      .075*effort+.28*cheer,cheer);
  }
}

// Во втором UV головы записаны области глазной щели и рта и смещение
// до закрытого века. Они строятся вместе с сеткой в build-player-mesh.py.
// Вершины века катятся вниз по роговице. Радужка движется за неподвижным
// контуром глаза, не затрагивая веко или ресницы.
const common=/* glsl */`
  uniform vec3 uGaze, uExpression;
  varying vec3 vFace;
`;

export function eyeShader(shader,mat) {
  shader.uniforms.uIris={value:mat.map.userData.iris};
  shader.uniforms.uGaze={value:mat.userData.gaze};
  shader.uniforms.uExpression={value:mat.userData.expression};
  shader.vertexShader=common+'attribute vec3 anatomy, mimics;\n'+shader.vertexShader
    .replace('#include <begin_vertex>',/* glsl */`
      #include <begin_vertex>
      float blink=max(uGaze.z,uExpression.y);
      // Брови слегка следуют за взглядом. Лоб и щёки реагируют
      // на напряжение и моргание, крылья носа — на вдох.
      float effort=max(0.,uExpression.y-.28*uExpression.z)*13.3333;
      float inner=mimics.x;
      float lift=-uGaze.y*.0038-.00085*uGaze.z;
      float focus=.0019*effort+.0024*uExpression.z;
      transformed.y+=inner*(lift-focus)+mimics.y*(lift+.0011*uExpression.z);
      transformed.x+=sign(position.x)*(-inner*focus*.51+mimics.z*.18*uExpression.x);
      transformed.z+=.00093*inner*effort+.00065*mimics.z*uExpression.z;
      float travel=anatomy.y*blink;
      transformed.y+=travel-uExpression.x*anatomy.z;
      // При смыкании два края немного выезжают вперёд, белок уходит вглубь.
      transformed.z+=.00086*smoothstep(.0,.002,abs(travel))
        -max(anatomy.x,0.)*.0014*blink-uExpression.x*anatomy.z*.17;
      vFace=vec3(anatomy.x, travel, blink);`);
  shader.fragmentShader='#define FACE_DETAIL\n'+common+/* glsl */`
    uniform vec3 uIris;
    float bell(float d) { return exp(-d*d); }
  `+shader.fragmentShader
    .replace('#include <map_fragment>',/* glsl */`
      vec2 uv=fract(vMapUv);
      vec4 faceTexel=texture2D(map,vMapUv);
      vec3 skin=faceTexel.rgb;
      float eye=clamp(vFace.x,0.,1.);
      float inner=clamp(-vFace.x,0.,1.);
      vec3 wet=vec3(0.);
      float arc=(abs(uv.x-.5)*6.2831853-.425)/.188;
      float height=(1.815-.241*uv.y);
      float bias=sign(uv.x-.5);
      float pixel=max(.009,fwidth(uv.y)*15.8);
      float close=1.-smoothstep(.26,.9,pixel);
      if(eye>.001) {
        // Масштаб в радиусах глазной щели. Поворот двух глаз имеет
        // один знак в пространстве лица, внутренние углы зеркальны.
        float shape=pow(max(.0001,1.-arc*arc),.77);
        float rise=.00037*arc+.00031*sin(3.*arc+bias*.25)-.00028*arc*shape;
        float edge=height-1.6885;
        vec2 q=vec2(arc*bias,(rise+edge*(.115+.764*shape)+vFace.y )/.0142);
        vec2 look=vec2(uGaze.x,-uGaze.y+.035);
        vec2 p=q-look;
        float d=length(p);
        float band=clamp(pixel,.012,.09);
        float ring=1.-smoothstep(.447-band,.447+band,d);
        float pupil=1.-smoothstep(.219-band,.219+band,d);
        float theta=atan(p.y,p.x);
        float fibre=sin(34.*theta+5.*sin(theta*9.)-d*24.)*.5
          + .34*cos(57.*theta+d*17.) + .16*sin(89.*theta+4.*theta*d);
        vec3 iris=mix(uIris*(1.+close*.16*fibre),vec3(.012,.008,.006),smoothstep(.322,.45,d));
        iris+=uIris*.31*bell((d-.254)*21.);
        iris=mix(iris,vec3(.005,.003,.0028),pupil);
        vec3 white=mix(vec3(.204,.191,.183),vec3(.099,.068,.056),smoothstep(.51,.99,abs(arc)));
        vec3 globe=mix(white,iris,ring);
        float upper=smoothstep(-.00041,.00446,edge);
        globe*=1.-.76*upper-.21*smoothstep(.42,.94,abs(arc));
        // Отражение мягкого неба и точка со стороны ключевого света.
        vec2 glint=p+look*.34+vec2(.115,-.119);
        float spot=bell(length(glint)/(.056+band*.26));
        wet=eye*close*(vec3(.88,.94,1.)*(spot*.79+.039*bell(length(glint)/.139))
          + vec3(.025,.024,.028)*bell((edge+.00289)/.00052));
        vec3 shut=textureLod(map,vec2(uv.x,.50),1.).rgb;
        float lid=smoothstep(.72,.96,vFace.z);
        skin=mix(skin,mix(globe,shut*.46,lid),eye);
        wet*=1.-lid;
        faceTexel.a=mix(faceTexel.a,.06,eye);
      }
      if(inner>.001) {
        // Зубной ряд остаётся у верхней челюсти. При спокойном вдохе
        // из-под верхней губы видна только тень. Зубы видны при крике.
        float x=abs(uv.x-.5)*15.9;
        float y=(height-1.6265)/.00115;
        float show=smoothstep(.0035,.012,uExpression.x+uExpression.z*.017);
        float jaw=1.-smoothstep(.35,.94,x);
        float idx=x*(3.23+x*x*1.22);
        float edge=pow(max(0.,cos(idx*6.28318)),9.);
        // Верхние резцы идут парами, к уголкам рта зубы
        // уходят в полутень. Смещение учитывает наклон самой губы.
        float row=y-.18+.25*smoothstep(.07,.54,x)-.20*x*x-.052*edge;
        float teeth=smoothstep(.40-show*.22,.51-show*.22,row)*show;
        float seam=1.-.29*close*edge;
        float dark=(1.-.71*smoothstep(.51,.97,y))*(.46+.54*jaw);
        vec3 dentine=mix(vec3(.49,.37,.245),vec3(.64,.573,.492),1.-smoothstep(.17,.63,row));
        vec3 cavity=mix(vec3(.012,.0016,.002),vec3(.18,.033,.032),
          (.39+.61*jaw)*bell((y+.50-.13*x*x)*3.27));
        cavity=mix(cavity,dentine*seam*dark,teeth);
        skin=mix(skin,cavity*(.95-.59*x*x),inner);
        faceTexel.a*=1.-inner;
      }
      diffuseColor.rgb*=skin;`)
    .replace('#include <normal_fragment_maps>', /* glsl */`
      #include <normal_fragment_maps>
      // Мелкий рельеф следует за картой кожи. С расстоянием он исчезает
      // вместе с уменьшением текстуры, от бликов на глазах не зависит.
      vec2 grain=vec2(dFdx(faceTexel.a),dFdy(faceTexel.a));
      normal=normalize(normal-vec3(clamp(grain,-.11,.11),0.)*(1.-eye-inner)*.54*close);`)
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance*=skin;')
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse+=wet;');
}
