// Голова из поставляемого GLB в виде геометрии three.js, без браузера.
import {readFileSync} from 'node:fs';
import {BufferAttribute,BufferGeometry} from '../vendor/three.core.js';

const glb=readFileSync(new URL('../models/player.glb',import.meta.url));
const end=20+glb.readUInt32LE(12), doc=JSON.parse(glb.toString('utf8',20,end));
const head=doc.meshes.flatMap(m=>m.primitives).find(p=>doc.materials[p.material].name==='head');
const names={POSITION:'position',NORMAL:'normal',TEXCOORD_0:'uv',TEXCOORD_1:'uv1',COLOR_0:'color'};

function attribute(id) {
  const a=doc.accessors[id], view=doc.bufferViews[a.bufferView];
  const size={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type];
  const Type={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
  const start=glb.byteOffset+end+8+(view.byteOffset||0)+(a.byteOffset||0);
  return new BufferAttribute(new Type(glb.buffer,start,size*a.count).slice(),size,!!a.normalized);
}

export function headGeometry() {
  const geo=new BufferGeometry();
  for(const [key,name] of Object.entries(names)) geo.setAttribute(name,attribute(head.attributes[key]));
  geo.setIndex(attribute(head.indices));
  return geo;
}
