// Формы лица вычисляет тот же код, что и в браузере. Последовательность
// из имён и массивов читает build-gnm-face.py. Нужен Node 22.15 или новее.
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    :next(id,ctx);
}});
const {GLTFLoader}=await import('../vendor/jsm/loaders/GLTFLoader.js');
const {buildHeadMorphs,headShapeOf}=await import('../src/headshape.js');
const buf=readFileSync(new URL('../models/player.glb',import.meta.url));
// Нужны только вершины. Атлас формы ботинок в Node не декодируем.
const loader=new GLTFLoader().register(()=>({name:'geometry-only',loadTexture:async()=>null}));
const gltf=await loader.parseAsync(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length),'');
buildHeadMorphs(gltf);
let shape;
gltf.scene.traverse(o=>{if(o.material?.name==='head')shape=o.geometry.morphAttributes.position;});
if(!shape)throw Error('Нет форм головы');
const names=Object.keys(headShapeOf({}));
process.stdout.write(names.join(' ')+'\n');
for(const key of names) {
  const data=shape.find(a=>a.name===key).array;
  process.stdout.write(Buffer.from(data.buffer,data.byteOffset,data.byteLength));
}
