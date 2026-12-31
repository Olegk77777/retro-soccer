// Личное телосложение поверх общего скелета.
import * as THREE from 'three';
import {CONFIG} from './config.js';

const REST={position:'position',quaternion:'quaternion',scale:'scale'};

// В каждом клипе по три дорожки на кость, а движутся только повороты и
// таз. Остальные хранят позу покоя. Убираем свойство, если оно стоит на
// месте сразу во всех клипах, тогда смешивать его микшеру тоже незачем.
export function leanClips(gltf) {
  const moving=new Set(), known=new Map();
  gltf.scene.traverse(o=>{if(o.isBone)known.set(o.name,o);});
  for(const {tracks} of gltf.animations)for(const {name,values} of tracks) {
    if(moving.has(name))continue;
    const dot=name.lastIndexOf('.'), prop=REST[name.slice(dot+1)];
    const rest=known.get(name.slice(0,dot))?.[prop]?.toArray();
    // У поворота знак кватерниона произвольный, длина кости задана в сантиметрах.
    const near=prop==='position' ? .002 : .0002;
    for(let i=0;!rest || i<values.length;i+=rest.length) {
      if(rest && (rest.every((v,k)=>Math.abs(values[i+k]-v)<near) ||
        prop==='quaternion' && rest.every((v,k)=>Math.abs(values[i+k]+v)<near)))continue;
      moving.add(name);
      break;
    }
  }
  for(const clip of gltf.animations)clip.tracks=clip.tracks.filter(t=>moving.has(t.name));
  return gltf;
}

const root=new THREE.Vector3(), joint=new THREE.Vector3(), front=new THREE.Vector3(0,0,1);
const above=new THREE.Quaternion(), held=new THREE.Quaternion(), sink=new THREE.Quaternion();

// В исходном риге плечевые суставы стоят в 43 см друг от друга при росте
// 1,80, а ключица почти горизонтальна. Сдвигаем сустав к шее и опускаем
// ключицу до её обычного уклона в клипах. Сама рука остаётся той же длины
// и смотрит туда же, поэтому хват мяча и направления взмаха не меняются.
export function setShoulders(model,tall,wide) {
  const S=CONFIG.player.shoulders;
  const half=S.half*CONFIG.player.modelScale*tall*(1+S.build*(wide-1));
  for(const [side,sign] of [['Left',1],['Right',-1]]) {
    const arm=model.getObjectByName(`mixamorig${side}Arm`), clavicle=arm?.parent;
    if(!arm)continue;
    above.identity();
    for(let o=clavicle.parent;o && o!==model;o=o.parent)above.premultiply(o.quaternion);
    held.copy(clavicle.quaternion).multiply(arm.quaternion);
    sink.setFromAxisAngle(front,-sign*S.drop).multiply(above).premultiply(above.invert());
    clavicle.quaternion.premultiply(sink);
    arm.quaternion.copy(clavicle.quaternion).invert().multiply(held);
    model.updateMatrixWorld(true);
    const inner=Math.abs(clavicle.getWorldPosition(root).x);
    arm.position.multiplyScalar((half-inner)/(Math.abs(arm.getWorldPosition(joint).x)-inner));
  }
}
