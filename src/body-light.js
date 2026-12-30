// Мягкие тени внутри одной фигуры. Лицо, корпус и руки представлены
// отрезками с радиусом. Все точки берём после смешивания шага или
// восстановления повтора. Нового прохода по сцене для каждой лампы нет.
import * as THREE from 'three';

const up=new THREE.Vector3(), front=new THREE.Vector3();
export function bodyLight() {
  return {
    uBody: {value:new THREE.Vector2()},
    uJoints: {value:Array.from({length:14},()=>new THREE.Vector3())},
  };
}

export function poseLight(player,camera,range) {
  const cast=player.kitMesh?.material.userData.contact;
  if(!cast) return;
  const rig=player.steps;
  const k=rig ? 1-THREE.MathUtils.smoothstep(range,7,14) : 0;
  const height=player.model.scale.y;
  cast.uBody.value.set(k, height);
  if(!k) return;
  rig.hips.updateWorldMatrix(true,true);
  const [a,b]=rig.limbs, j=cast.uJoints.value;
  j[0].setFromMatrixPosition(rig.head.matrixWorld);
  j[2].setFromMatrixPosition(rig.chest.matrixWorld);
  j[3].setFromMatrixPosition(rig.hips.matrixWorld);
  j[4].setFromMatrixPosition(a.arm.matrixWorld);
  j[5].setFromMatrixPosition(a.fore.matrixWorld);
  j[6].setFromMatrixPosition(a.hand.matrixWorld);
  j[7].setFromMatrixPosition(b.arm.matrixWorld);
  j[8].setFromMatrixPosition(b.fore.matrixWorld);
  j[9].setFromMatrixPosition(b.hand.matrixWorld);
  j[10].setFromMatrixPosition(a.upper.matrixWorld);
  j[11].setFromMatrixPosition(a.lower.matrixWorld);
  j[12].setFromMatrixPosition(b.upper.matrixWorld);
  j[13].setFromMatrixPosition(b.lower.matrixWorld);
  up.subVectors(j[0],j[2]).normalize();
  front.subVectors(j[4],j[7]).cross(up).normalize();
  j[1].copy(j[0]).addScaledVector(up,.103*height);
  j[0].addScaledVector(front,.033*height).addScaledVector(up,.027*height);
  for(const point of j) point.applyMatrix4(camera.matrixWorldInverse);
}

const cover=/* glsl */`
  uniform vec2 uBody;
  uniform vec3 uJoints[14];
  // Ближайшая точка к ткани даёт контактное затемнение.
  // Ближайшая точка к лучу солнца даёт отбрасываемую тень.
  float shadeFrom(vec3 p,vec3 n,vec3 sun,float day,vec3 a,vec3 b,float radius) {
    vec3 d=a-p, axis=b-a;
    float l2=dot(axis,axis);
    float u=dot(axis,d);
    vec3 nearD=d-axis*clamp(u/max(l2,.0001),-1.,0.);
    float dist=length(nearD);
    float rim=radius*uBody.y;
    float ao=(1.-smoothstep(rim*.59,rim*2.78,dist))*
      smoothstep(-.38,.96,dot(nearD,n)/max(.001,dist));
    float amount=.32*ao;
    if (day>.005) {
      float h=dot(axis,sun), t=dot(d,sun);
      vec3 along=d+axis*clamp((h*t-u)/max(.0001,l2-h*h),0.,1.);
      float depth=dot(along,sun);
      float blur=.015+.21*max(0.,depth);
      float softShade=1.-smoothstep(rim-blur,rim+blur,length(along-sun*depth));
      softShade*=smoothstep(.004,rim,depth)*(1.-smoothstep(.33,.84,depth));
      amount+=day*.45*softShade*smoothstep(.06,.64,dot(sun,n));
    }
    return amount;
  }
`;

// Линейное смешивание двух поворотов сжимает наружную дугу сустава.
// Из длины оси в готовой матрице узнаём потерю объёма в показанной позе.
// Сравниваем с осью сгиба, чтобы сократить масштаб арматуры. Та же
// поправка работает на коже, длинном рукаве и крае гетры, включая повтор.
const jointVolume=/* glsl */`
  #include <skinning_vertex>
  #ifdef USE_SKINNING
    bool knee=position.y>.419 && position.y<.628;
    bool elbow=position.y>1.2 && abs(abs(position.x)-.5124)<.098;
    if(uBody.x>0. && (knee||elbow)) {
      vec3 across=skinMatrix[2].xyz;
      float along=length(knee ? skinMatrix[0].xyz : skinMatrix[1].xyz);
      float radius=max(1.e-6,length(across));
      float loss=max(0.,along-radius);
      float outer=knee ? position.z+.001 : .0004-position.z;
      float amount=smoothstep(.0,knee ? .051:.038,outer);
      float keep=min(loss/max(radius,.31*along),1.86);
      transformed+=across*position.z*(keep*amount*.82*uBody.x);
    }
  #endif
`;

export function contactShader(shader,mat,cut) {
  Object.assign(shader.uniforms,mat.userData.contact);
  shader.vertexShader='uniform vec2 uBody;\n'+shader.vertexShader
    .replace('#include <skinning_vertex>',jointVolume);
  shader.fragmentShader=cover+shader.fragmentShader.replace('#include <opaque_fragment>',/* glsl */`
    if (uBody.x>0.) {
      vec3 rest=${cut}, pt=-vViewPosition;
      vec3 light=uRimSun.xyz;
      float arm=smoothstep(.148,.268,abs(rest.x))*smoothstep(1.,1.21,rest.y);
      float dark=0.;
      float upper=smoothstep(.97,1.16,rest.y);
      if (upper>0.) {
        dark=upper*shadeFrom(pt,normal,light,solarKey,uJoints[0],uJoints[1],.088);
        if (arm>0.) dark+=arm*shadeFrom(pt,normal,light,solarKey,uJoints[2],uJoints[3],.14);
      }
      if (arm<1. && rest.y>.44) {
        // Своя рука не даёт тени самой себе. Внутри проймы
        // источники плавно меняются местами.
        float l=shadeFrom(pt,normal,light,solarKey,uJoints[5],uJoints[6],.047);
        float r=shadeFrom(pt,normal,light,solarKey,uJoints[8],uJoints[9],.047);
        if(upper>0.) {
          l=max(l,upper*shadeFrom(pt,normal,light,solarKey,mix(uJoints[4],uJoints[5],.20),uJoints[5],.063));
          r=max(r,upper*shadeFrom(pt,normal,light,solarKey,mix(uJoints[7],uJoints[8],.20),uJoints[8],.063));
        }
        dark+=(1.-arm)*(l+r)*smoothstep(.44,.65,rest.y);
      }
      if(rest.y<1.03) {
        float thigh=rest.x<0.
          ? shadeFrom(pt,normal,light,solarKey,uJoints[10],uJoints[11],.087)
          : shadeFrom(pt,normal,light,solarKey,uJoints[12],uJoints[13],.087);
        dark+=thigh*smoothstep(.007,.067,abs(rest.x))*(1.-smoothstep(.89,1.,rest.y));
      }
      outgoingLight*=1.-min(.66,dark)*uBody.x*vec3(1.,.962,.88);
    }
    #include <opaque_fragment>`);
}
