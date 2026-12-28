// Физика считает крупные участки трикотажа на каждом шаге матча.
// Мелкую сетку восстанавливаем между четырьмя соседями в Т-позе.
// Поворачивать смещение после скиннинга нельзя — поднятое бедро
// тогда уедет вверх, а штанина продолжит двигаться в осях стадиона.
import * as THREE from 'three';
import { injectRim } from './rimlight.js';
import { Fabric } from './fabric.js';

const vertex = /* glsl */`
  attribute vec4 aCloth; // свобода, сектор, ряд, сторона
  uniform vec2 uFabric[56];
  uniform vec4 uCuffs;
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
      float grade=(bottom.x-top.x)*(shirt ? 10. : 6.);
      objectNormal=normalize(objectNormal+aCloth.x*(
        vec3(0.,grade+max(fullness,0.)*crease*7.,0.)-tangent*(r.x-l.x)*(shirt ? 8. : 12.)));
    }
  }
`;

function patchCloth(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n'+vertex)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n'+deform)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed+=delta;');
  shader.fragmentShader='uniform float uSleeve; varying vec3 vCut; varying vec2 vFold;\n'+
    shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 pCut = vCut;
      vec3 dx = fwidth(pCut);
      float cut = length(dx);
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
            f += (.083*sin(folds*126.) + .045*sin(folds*215.+x*63.)) * waist;
            f += .13 * sin(x*164. + y*48. + z*27.) * shoulder;
          } else if (y<1.) {
            float pleat = (x-.076)*(1.-.42*(1.-y)) + .006*sin(41.*y+x*18.+z*8.+vFold.y*82.);
            f += (.112*cos(pleat*149.)+.038*sin(pleat*211.)) * smoothstep(.65,.91,y);
            f += 4.*vFold.y*sin(125.*(y+vFold.y)+x*42.);
            f -= .13*exp(-abs(y-.652)*215.);
          } else {
            f += .065*cos((y+z*.43+vFold.x)*155.+x*39.);
            float cuff=uSleeve>.5 ? .721 : .397;
            f-=.16*exp(-abs(x-cuff)*180.);
            f+=.062*cos(atan(y-1.434,z)*45.)*smoothstep(.718,.726,x);
          }
        }
        diffuseColor.rgb *= 1.+f*detail;
      }
    `);
  const c = this.userData.cloth;
  shader.uniforms.uSleeve = this.userData.sleeve || {value:0};
  shader.uniforms.uFabric = {value:c.shell};
  shader.uniforms.uCuffs = {value:c.arms};
  // Единственный слот на материале, общий текст программы всех игроков.
  injectRim(shader, this.userData.rimScale ?? 1);
}

export function makeClothMaterial(mat) {
  mat.onBeforeCompile=patchCloth;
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
    for (let i=0;i<2;i++) {
      const part=f.limbs[i], l=rig.limbs[i];
      part.thigh=axis.set(0,1,0).applyQuaternion(l.upper.quaternion).applyQuaternion(hips).z;
      arm.copy(chest).multiply(l.shoulder.quaternion).multiply(l.arm.quaternion);
      part.arm=axis.set(0,1,0).applyQuaternion(arm).z;
      fore.set(0,1,0).applyQuaternion(l.fore.quaternion).applyQuaternion(arm);
      part.bend=THREE.MathUtils.clamp(1-axis.dot(fore),0,1.3);
    }
  }
  f.advance(dt);
}
