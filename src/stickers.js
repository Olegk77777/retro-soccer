// Короткая фотосессия для печатного альбома. У карточек собственная поза,
// но настоящая геометрия, причёска и майка выбранного пака. Ни одного
// дополнительного кадра в игровом цикле и ни одного второго WebGL-контекста.
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

import { eyeShader } from './gaze.js';
import * as heads from './headshape.js';
import { chooseBody } from './sleeves.js';

const WIDTH = 384, HEIGHT = 424;
const prints = new WeakMap();

function pose(model, player, side) {
  // На паузе футболист может лежать после подката или праздновать гол.
  // Возвращаем руки в стойку и снимаем наклон корпуса ТОЛЬКО на копии.
  const idle = player.actions.idle?.getClip();
  if (idle) {
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(idle).play();
    mixer.update(0);
  }
  const bone = name => model.getObjectByName('mixamorig' + name);
  const axis = new THREE.Quaternion();
  for (const name of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) {
    const joint = bone(name);
    joint.quaternion.copy(joint.parent.getWorldQuaternion(axis).invert());
  }
  const head = bone('Head');
  const sign = side ? -1 : 1;
  model.rotation.y = sign * (.19 + (player.number % 4) * .035);
  head.rotation.y -= sign * .12;
  head.rotation.x += .041;
  head.rotation.z += (player.number % 3 - 1) * .025;
  model.updateMatrixWorld(true);
  const focus = head.getWorldPosition(new THREE.Vector3());
  const camera = new THREE.PerspectiveCamera(18, WIDTH / HEIGHT, .1, 5);
  camera.position.copy(focus).add(new THREE.Vector3(0, .045, 1.82 * player.tall));
  const lift = player.look?.hair === 'afro' ? .049 : player.look?.hair === 'none' ? .011 : .025;
  camera.lookAt(focus.x, focus.y + lift, focus.z);
  return camera;
}

function studioEyes(shader) { eyeShader(shader, this); }

async function portrait(renderer, player, side) {
  const model = clone(player.model);
  const camera = pose(model, player, side);
  const studio = new THREE.Scene();
  studio.add(model, new THREE.HemisphereLight(0xfff6ef, 0xffede3, 1.30));
  for (const [x,y,z,color,power] of [
    [-2,2,2,0xffeddc,3.15], [2,.7,1,0xbcdffe,.92], [1,1,-2,0xfff7e8,3.9],
  ]) {
    const lamp = new THREE.DirectionalLight(color, power);
    lamp.position.set(x,y,z);
    studio.add(lamp);
  }
  // В студии нет прожекторов и ветра. Материалы матча не перенастраиваем.
  model.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material;
    chooseBody(o,1);
    if(m.name==='filaments'||m.name==='fringe')o.visible=false;
    if (player.hair?.cuts && o.geometry === player.hair.cuts.far)
      o.geometry = player.hair.cuts.near;
    const face = m.name === 'head';
    if (face) for(const key of ['shout','press','smile']) {
      const i=o.morphTargetDictionary?.[key];
      if(i!=null) o.morphTargetInfluences[i]=0;
    }
    o.material = new THREE.MeshLambertMaterial({
      map: face ? player.restFace : m.map, color: m.color,
      vertexColors: m.vertexColors, side: m.side, alphaTest: m.alphaTest,
    });
    if (face) {
      // Белок и зрачки рисует тот же материал глаз, что в игровом крупном
      // плане. Выбираем взгляд в объектив, даже если на паузе игрок моргнул.
      heads.chooseHead?.(o, 1);
      o.material.userData.gaze = new THREE.Vector3(side ? .12 : -.12, -.03, 0);
      o.material.userData.expression = new THREE.Vector3(0,.036,0);
      o.material.userData.action = new THREE.Vector4(0,0,0,0);
      o.material.userData.muscles = new THREE.Vector4(0,0,0,0);
      o.material.onBeforeCompile = studioEyes;
    }
  });

  const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
    colorSpace: THREE.SRGBColorSpace, samples: 2,
  });
  const saved = renderer.getRenderTarget();
  const alpha = renderer.getClearAlpha();
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  try {
    let read;
    try {
      renderer.setClearAlpha(0);
      renderer.setRenderTarget(target);
      renderer.render(studio, camera);
      read = renderer.readRenderTargetPixelsAsync(target, 0, 0, WIDTH, HEIGHT, pixels);
    } finally {
      // Матч получает свой кадр обратно до первого await.
      renderer.setRenderTarget(saved);
      renderer.setClearAlpha(alpha);
    }
    await read;
    return new ImageData(new Uint8ClampedArray(pixels.buffer), WIDTH, HEIGHT);
  } finally {
    // Дожидаемся сигнала видеокарты перед удалением программы и цели.
    // Геометрия и карты общие с игроком, их не освобождаем.
    model.traverse(o => {
      if (!o.isMesh) return;
      o.material.dispose();
      o.skeleton?.dispose();
    });
    target.dispose();
  }
}

// У сборных один срок ожидания сразу на весь альбом. Если файл
// запоздал, печатаем с базовой кожей и обновляем после доставки.
// При нормальной загрузке всегда ровно один снимок на человека.
let grace;
async function session(renderer,player,side) {
  await player.modelReady;
  if(!player.model) return null;
  await player.kitMesh?.material.map.userData.printed;
  grace ??= new Promise(resolve=>setTimeout(()=>resolve(null),650));
  const ready=await Promise.race([player.portraitReady,grace]);
  const take=()=>portrait(renderer,player,side).catch(e=>{
    console.warn('Карточка осталась с номером',e);
    return null;
  });
  const shots={first:take()};
  if(ready===null) {
    shots.final=Promise.all([shots.first,player.portraitReady]).then(take).then(print=>{
      shots.first=shots.final;
      return print;
    });
  }
  return shots;
}

// На обложке, в сетке и в крупном плане один отпечаток. При смене
// команды в момент загрузки старые холсты уже сняты со страницы.
export async function printPortrait(canvas, renderer, player, side) {
  if(!prints.has(player)) prints.set(player,session(renderer,player,side));
  const shots=await prints.get(player);
  if(!shots) return;
  const {first,final}=shots;
  function paint(print) {
    if(!print || !canvas.isConnected) return;
    canvas.width=WIDTH;
    canvas.height=HEIGHT;
    canvas.getContext('2d').putImageData(print,0,0);
    canvas.classList.add('printed');
    canvas.closest('.photo')?.classList.add('has-photo');
  }
  paint(await first);
  if(final && first!==final) final.then(paint);
}
