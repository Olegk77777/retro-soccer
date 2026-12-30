// Планарное отражение в дождь. Плоскость воды совпадает с газоном y=0.
// Снизу видны обратная сторона перекладины, сетка, трибуны и сам игрок.
// На общем плане этот проход не нужен.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { waterRig, loadRelief, waterLevel } from './wet-grass.js';
import { updateRim } from './rimlight.js';
import { poseLight } from './body-light.js';

// Каждая рамка хранит самую глубокую точку участка. Проверяем рамки
// один раз на кадр, не читая пиксели GPU. Расширение покрывает фильтрацию
// кромки воды в шейдере. Смена износа не требует пересборки списка.
function hollows() {
  loadRelief();
  const {width:w,height:h,data}=waterRig.uRelief.value.image;
  const cells=[], size=12, {length:L,width:W}=CONFIG.field;
  const minimum=waterLevel(1)-.012;
  for(let z=0;z<h;z+=size)for(let x=0;x<w;x+=size) {
    const u=Math.min(w,x+size),v=Math.min(h,z+size);
    let depth=0;
    for(let j=z;j<v;j++)for(let i=x;i<u;i++)depth=Math.max(depth,data[4*(j*w+i)]);
    if(depth/255<minimum)continue;
    const bounds=new THREE.Box3(
      new THREE.Vector3(L*(x/w-.5)-.18,-.02,W*(z/h-.5)-.18),
      new THREE.Vector3(L*(u/w-.5)+.18,.02,W*(v/h-.5)+.18));
    cells.push({bounds,peak:depth/255});
  }
  return cells;
}
const frustum=new THREE.Frustum(), clip=new THREE.Matrix4();
let pools;
function seesWater(camera,level) {
  pools??=hollows();
  frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  for(const {bounds,peak} of pools) {
    if(peak>=level-.012 && frustum.intersectsBox(bounds) && bounds.distanceToPoint(camera.position)<28.3)return true;
  }
  return false;
}

class WaterImage {
  constructor(data) {
    this.scene=new THREE.Scene();
    // Основная сцена уже выставила мировые матрицы. В списке отрисовки
    // оставляем ссылки на оригиналы, не трогаем их parent и скелеты.
    this.scene.matrixWorldAutoUpdate=false;
    this.scene.children.push(...data.reflectionParts);
    this.camera=new THREE.PerspectiveCamera();
    this.camera.matrixAutoUpdate=this.camera.matrixWorldAutoUpdate=false;
    this.frustum=new THREE.Frustum();
    this.proj=new THREE.Matrix4();
    this.bound=new THREE.Sphere(new THREE.Vector3(),1.5);
    this.near=[];
    this.target=new THREE.WebGLRenderTarget(1,1,{
      generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter,
    });
    this.mesh=new THREE.InstancedMesh(new THREE.SphereGeometry(1,7,5),
      new THREE.MeshBasicMaterial(),data.shadows.maxCasters*12);
    this.mesh.frustumCulled=false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(this.mesh);
    this.fixed=this.scene.children.length;
    this.from=new THREE.Vector3();
    this.to=new THREE.Vector3();
    this.tint=new THREE.Color();
    this.clear=new THREE.Color();
    this.piece=new THREE.Object3D();
    waterRig.uMirror.value=this.target.texture;
  }
  reflect(source) {
    const c=this.camera;
    c.matrixWorld.copy(source.matrixWorld);
    // Два переворота сохраняют лицевую сторону треугольников. Второй
    // переворот компенсируем вертикальной координатой выборки из карты.
    const e=c.matrixWorld.elements;
    e[1]*=-1; e[9]*=-1; e[13]*=-1;
    e[4]*=-1; e[6]*=-1;
    c.matrix.copy(c.matrixWorld);
    c.position.setFromMatrixPosition(c.matrixWorld);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.near=source.near; c.far=source.far; c.fov=source.fov; c.aspect=source.aspect;
    c.projectionMatrix.copy(source.projectionMatrix);
    c.projectionMatrix.elements[9]*=-1;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    this.frustum.setFromProjectionMatrix(this.proj.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse));
  }
  build(shadows) {
    const {mesh,from,to,tint,piece,bound,near}=this;
    this.scene.children.length=this.fixed;
    near.length=0;
    let n=0;
    for(const {player:p} of shadows.casters) {
      if(!p?.steps||!p.group.visible)continue;
      bound.center.copy(p.group.position);
      bound.center.y+=.95;
      if(bound.center.distanceToSquared(this.camera.position)<24*24 && this.frustum.intersectsSphere(bound)) {
        this.scene.children.push(p.group);
        near.push(p);
        continue;
      }
      // Дальние фигуры занимают несколько пикселей. Рисуем все одной
      // командой по тем же костям и в той же фазе, что и их тени.
      for(const [a,b,width] of shadows.silhouette(p.steps)) {
        from.setFromMatrixPosition(a.matrixWorld);
        to.setFromMatrixPosition(b.matrixWorld);
        const r=width*.335;
        piece.position.lerpVectors(from,to,.5);
        piece.scale.set(r,.5*to.distanceTo(from)+r*.78,r);
        piece.quaternion.setFromUnitVectors(piece.up,to.sub(from).normalize());
        piece.updateMatrix();
        tint.set(a===p.steps.hips ? p.kitColor : 0x59453a).multiplyScalar(.41);
        mesh.setColorAt(n,tint);
        mesh.setMatrixAt(n++,piece.matrix);
      }
    }
    const b=shadows.ball;
    if(b?.mesh.visible)this.scene.children.push(b.mesh);
    mesh.count=n;
    mesh.instanceMatrix.needsUpdate=true;
    if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  }
  viewLights(camera,sun) {
    updateRim(camera,sun);
    const lens=Math.tan(camera.fov*Math.PI/360)/.265;
    for(const p of this.near)poseLight(p,camera,camera.position.distanceTo(p.group.position)*lens);
  }
  draw(renderer,camera,scene) {
    const {light,shadows}=scene.userData;
    const saved=renderer.getRenderTarget(), alpha=renderer.getClearAlpha();
    const w=saved?.width || renderer.domElement.width;
    const h=saved?.height || renderer.domElement.height;
    const scale=Math.min(.56,768/Math.max(w,h));
    this.target.setSize(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
    this.scene.fog=scene.fog;
    this.reflect(camera);
    this.build(shadows);
    renderer.getClearColor(this.clear);
    try {
      this.viewLights(this.camera,light.sun);
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(scene.fog.color,1);
      renderer.render(this.scene,this.camera);
    } finally {
      this.viewLights(camera,light.sun);
      renderer.setClearColor(this.clear,alpha);
      renderer.setRenderTarget(saved);
    }
  }
}

// Брызги и волны читают общие события касания из кольца повтора.
function impacts(rain,camera) {
  const waves=waterRig.uWaves.value;
  let n=0;
  if(rain?.spray) {
    const points=rain.origin.array;
    for(let i=rain.spray.geometry.instanceCount-1;i>=0 && n<waves.length;i--) {
      const j=i*4, x=points[j], z=points[j+1];
      if((camera.position.x-x)**2+(camera.position.z-z)**2>24*24)continue;
      const speed=-rain.motion.getZ(i),age=rain.clock.value-points[j+2];
      const span=speed>1 ? Math.min(.05,Math.max(0,age))*speed : 0;
      waterRig.uWake.value[n].set(rain.motion.getX(i),rain.motion.getY(i),span);
      waves[n++].set(x,z,age,points[j+3]);
    }
  }
  waterRig.uWaveCount.value=n;
}

/** Собираем карту луж и шейдеры отражения до выхода на поле: иначе первый
 *  низкий план дождливого матча замирал почти на секунду. */
export async function prepareWater(renderer,camera,scene,pause) {
  if(!CONFIG.weather.wet)return;
  pools??=hollows();
  await pause();
  const {shadows}=scene.userData, low=camera.clone();
  low.position.set(0,1.4,9);
  low.lookAt(0,1,0);
  low.updateMatrixWorld();
  shadows.water??=new WaterImage(scene.userData);
  shadows.water.draw(renderer,low,scene);
  await pause();
}

export function wetView(renderer,camera,scene) {
  waterRig.uMirrorGain.value=waterRig.uWaveCount.value=0;
  if(!CONFIG.weather.wet)return;
  const {shadows,rain,getPitchWear}=scene.userData;
  const level=waterRig.uLevel.value=waterLevel(getPitchWear());
  const amount=1-THREE.MathUtils.smoothstep(camera.position.y,3.5,8);
  if(!amount)return;
  impacts(rain,camera);
  if(!seesWater(camera,level))return;
  waterRig.uMirrorGain.value=amount;
  shadows.water??=new WaterImage(scene.userData);
  shadows.water.draw(renderer,camera,scene);
}
