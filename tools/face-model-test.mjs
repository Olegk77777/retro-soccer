// Проверяем именно поставляемый GLB, без установки Blender или пакетов npm.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readRig,withHeadPose} from './gnm-face.js';
import {Bone,Quaternion,Vector3} from '../vendor/three.core.js';
import {arrayFromNpy,arraysFromNpz,readClip,sampleClip,loadClip} from './gnm-clip.js';
import {sampleDemo} from './gnm-panel.js';
import {makeMapper} from './gnm-mapper.js';
import {makeHead,archive} from './gnm-export.js';

const glb=readFileSync(new URL('../models/player.glb',import.meta.url));
const end=20+glb.readUInt32LE(12);
const doc=JSON.parse(glb.toString('utf8',20,end));
const head=doc.meshes[0].primitives.find(p=>doc.materials[p.material].name==='head');
function read(key) {
  const attr=doc.accessors[head.attributes[key]??head.indices];
  const view=doc.bufferViews[attr.bufferView];
  const cols={VEC2:2,VEC3:3,VEC4:4,SCALAR:1}[attr.type];
  const Type={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[attr.componentType];
  const array=new Type(glb.buffer,glb.byteOffset+end+8+(view.byteOffset||0)+(attr.byteOffset||0),cols*attr.count);
  // Веса и тени хранятся целыми долями единицы.
  const unit=attr.normalized ? 2**(8*Type.BYTES_PER_ELEMENT)-1 : 1;
  return (i,k=0)=>array[i*cols+k]/unit;
}
const point=read('POSITION'), region=read('TEXCOORD_1'), joint=read('JOINTS_0'), weight=read('WEIGHTS_0');
const count=doc.accessors[head.attributes.POSITION].count;
const indices=read('indices');
const verts=Array.from({length:count},(_,i)=>i);

test('При повороте головы последний ряд шеи следует за подбородком без ступеньки',()=>{
  const skull=doc.skins[0].joints.findIndex(i=>doc.nodes[i].name.endsWith('Head'));
  const neck=verts.filter(i=>region(i)<-1.99);
  assert.ok(neck.length>130);
  for(const i of neck){
    assert.equal(joint(i),skull);
    assert.ok(weight(i)>.99,'Слабая связь с челюстью у вершины '+i+' ('+weight(i)+')');
  }
});

test('Рот внутри головы. Две дуги зубов и язык принадлежат кости головы',()=>{
  const skull=doc.skins[0].joints.findIndex(i=>doc.nodes[i].name.endsWith('Head'));
  assert.equal(doc.skins[0].joints.length,25);
  assert.equal(doc.animations.length,34);
  for(const tag of [20,21,22,23,24]){
    const rows=verts.filter(i=>region(i)===tag);
    assert.ok(rows.length>100,'Нет объёмной детали '+tag);
    for(const i of rows) {
      assert.equal(joint(i),skull);
      assert.equal(weight(i),1);
      assert.ok(point(i,2)<.097 && Math.abs(point(i))<.035);
    }
  }
  const inside=verts.filter(i=>region(i)>=12 && region(i)<20);
  assert.ok(inside.some(i=>point(i,2)<.057),'За губами нет полости');
  assert.ok(inside.some(i=>point(i,2)>.09),'Губы не завёрнуты внутрь');
});

test('Один край губы сохраняет свои координаты с лица и изнутри при открытии рта',()=>{
  const uv=read('TEXCOORD_0'), seam=new Map();
  for(const i of verts){
    if(region(i)<8 || region(i)>=20 || point(i,2)<.064 ||
       Math.abs(point(i,1)-1.6265)>.009 || Math.abs(point(i))>.035)continue;
    const key=[point(i),point(i,1),point(i,2)].join(',');
    if(seam.has(key)){
      const j=seam.get(key);
      // На середине лица U=1.5 и U=0.5 обозначают одно место.
      assert.ok(Math.abs(uv(i)%1-uv(j)%1)<1e-6 && uv(i,1)===uv(j,1),
        'Двойной ход одной точки у губы '+j+' / '+i);
    }else seam.set(key,i);
  }
  assert.ok(seam.size>500);
});

test('Резцы перекрываются по высоте, боковые зубы доходят за угол рта',()=>{
  const mid=tag=>verts.filter(i=>region(i)===tag && Math.abs(point(i))<.004);
  const front=mid(20), back=mid(21);
  const overlap=Math.max(...back.map(i=>point(i,1)))-Math.min(...front.map(i=>point(i,1)));
  assert.ok(overlap>.0005 && overlap<.0035,'Перекрытие резцов в миллиметрах '+overlap*1000);
  const depth=ids=>Math.max(...ids.map(i=>point(i,2)));
  assert.ok(depth(front)-depth(back)>.002,'Верхний ряд чуть впереди нижнего');
  for(const tag of [20,21]) {
    const arch=verts.filter(i=>region(i)===tag);
    assert.ok(depth(arch)-Math.min(...arch.map(i=>point(i,2)))>.027,'Короткая дуга '+tag);
    assert.ok(arch.every(i=>region(i,1)>=0 && region(i,1)<=1),'Высота коронки '+tag);
  }
});

test('В покое язык помещается между нижними молярами и за резцами',()=>{
  // Смотрим сверху. На каждом луче сравниваем дальний край языка с
  // ближней стенкой зуба, проходя по рёбрам треугольников обеих сеток.
  const edges=[];
  for(let k=0;k<doc.accessors[head.indices].count;k+=3){
    const tag=region(indices(k));
    if(tag!==21 && tag!==22)continue;
    for(let j=0;j<3;j++){
      const a=indices(k+j),b=indices(k+(j+1)%3);
      edges.push([tag,point(a),point(a,2)-.056,point(b),point(b,2)-.056]);
    }
  }
  for(let n=-17;n<=17;n++){
    const dx=Math.sin(n*.082),dz=Math.cos(n*.082);
    let tooth=Infinity,tongue=0;
    for(const [tag,x,z,u,v] of edges){
      const a=x*dz-z*dx,b=u*dz-v*dx;
      if(a>0||b<=0)continue;
      const t=a/(a-b);
      const r=(x+(u-x)*t)*dx+(z+(v-z)*t)*dz;
      if(r<=0)continue;
      if(tag===21)tooth=Math.min(tooth,r);
      else tongue=Math.max(tongue,r);
    }
    assert.ok(tongue>.012 && tooth<.032 && tooth-tongue>.0004,'Зазор на луче '+n+' = '+(tooth-tongue)*1000+' мм');
  }
});

test('На каждой дуге двенадцать отдельных коронок, на дальнем плане их можно убрать целиком',()=>{
  for(const tag of [20,21,22,23,24]){
    const links=new Map(), volume=new Float64Array(count);
    const position=i=>new Vector3(point(i),point(i,1)-1.6265,point(i,2)-.075);
    for(let k=0;k<doc.accessors[head.indices].count;k+=3) {
      const tri=[indices(k),indices(k+1),indices(k+2)];
      if(!tri.some(i=>region(i)===tag))continue;
      const [a,b,c]=tri.map(position);
      volume[tri[0]]+=a.dot(b.cross(c));
      for(const i of tri){
        assert.equal(region(i),tag);
        if(!links.has(i))links.set(i,new Set());
        for(const j of tri)links.get(i).add(j);
      }
    }
    let parts=0;
    for(const i of links.keys()){
      parts++;
      const stack=[i];
      let sum=0;
      while(stack.length){
        const v=stack.pop();
        if(!links.has(v))continue;
        sum+=volume[v];
        stack.push(...links.get(v));
        links.delete(v);
      }
      assert.ok(sum>0,'Вывернутая оболочка '+tag+', вершина '+i);
    }
    assert.equal(parts,tag>=22?1:12);
  }
});

const positions=Float32Array.from({length:count*3},(_,i)=>point(Math.floor(i/3),i%3));
const bin=readFileSync(new URL('../models/gnm-face.bin',import.meta.url));
const bytes=bin.buffer.slice(bin.byteOffset,bin.byteOffset+bin.length);

test('Привязка GNM v4 соответствует текущему порядку вершин и 68 каналам OpenXR',()=>{
  const rig=readRig(bytes,positions);
  assert.equal(rig.length,68);
  const names=rig.map(r=>r.name);
  assert.equal(new Set(names).size,68);
  assert.equal(names[0],'brow_lowerer_l');
  assert.equal(names[24],'jaw_drop');
  assert.equal(names[62],'upper_lip_raiser_r');
  assert.equal(names[67],'tongue_down');
  for(const {name,index} of rig) {
    if(name.startsWith('eyes_')||name==='jaw_drop') continue;
    assert.ok(index.length>0,name);
    for(const i of index) {
      assert.ok(i<count && point(i,1)<1.735, name);
      assert.ok(![20,23].includes(region(i)), name+' сдвинул верхние зубы');
    }
  }
  const changed=positions.slice();
  changed[0]+=.001;
  assert.throws(()=>readRig(bytes,changed),/сетк/);
});

test('Параметры для GNM Head имеют общую длину, сохраняют лицо и независимый взгляд',async()=>{
  const model=readFileSync(new URL('../models/gnm-head.bin',import.meta.url));
  const toHead=makeHead(model.buffer.slice(model.byteOffset,model.byteOffset+model.byteLength));
  const rig=readRig(bytes,positions);
  const from=new Float32Array(68*3);
  from[68+24]=.62;
  from[68+16]=.4;
  from[136+19]=.68;
  const controls={values:from,count:3,fps:25};
  const a=toHead({jaw:.6,wide:-.52},rig,controls),b=toHead({jaw:-.43,wide:.37},rig,controls);
  assert.equal(a.identity.length,3*253);
  assert.equal(a.expression.length,3*383);
  assert.equal(a.rotations.length,3*12);
  assert.ok(a.expression.every(Number.isFinite)&&a.identity.every(Number.isFinite));
  assert.deepEqual(a.expression,b.expression);
  assert.notDeepEqual(a.identity,b.identity);
  assert.deepEqual(a.identity.slice(170,173),new Float32Array(3),'Параметры глаз остаются нейтральными');
  assert.notDeepEqual(a.identity.slice(173,253),b.identity.slice(173,253),'Зубы подогнаны к разным лицам');
  assert.ok(a.identity.slice(173,253).every(v=>Math.abs(v)<3.5));
  assert.deepEqual(a.identity.slice(0,253),a.identity.slice(253,506));
  assert.ok(a.rotations[12+7]>.21 && !a.rotations[12+10]);
  assert.ok(a.rotations[24+10]<-.33 && !a.rotations[24+7]);
  const data=readClip(await arraysFromNpz(archive(a)),rig,(_,out)=>out.fill(0));
  assert.equal(data.count,3);
  assert.equal(data.fps,25);
  assert.ok(Math.abs(data.values[68+16]-.4)<1e-6);
  assert.ok(Math.abs(data.values[136+19]-.68)<1e-6);
});

test('Основание обеих дёсен продолжается за коронки и закрывает просвет у губы',()=>{
  for(const tag of [23,24]){
    const front=verts.filter(i=>region(i)===tag && Math.abs(point(i))<.004);
    const depth=front.map(i=>point(i,2));
    const margin=front.map(i=>Math.abs(point(i,1)-1.6265));
    assert.ok(Math.max(...depth)-Math.min(...depth)>.016 && Math.max(...margin)>.017);
  }
});

test('Стенд понимает порядок каналов из файла, паузу и обратный ход',()=>{
  const rig=readRig(bytes,positions);
  const names=rig.map(r=>r.name).reverse();
  const a=Array(68).fill(0),b=a.slice();
  b[names.indexOf('jaw_drop')]=.9;
  const clip=readClip({fps:25,names,frames:[a,b]},rig);
  const out=new Float32Array(68);
  sampleClip(clip,.02,out);
  assert.ok(Math.abs(out[24]-.45)<1e-5);
  sampleClip(clip,.04,out);
  assert.ok(Math.abs(out[24]-.9)<1e-5);
  sampleClip(clip,0,out);
  assert.ok(out.every(x=>x===0));
  assert.throws(()=>readClip({frames:[Array(383).fill(0)]},rig),/383/);
  assert.throws(()=>readClip({frames:[b],names:a},rig));
  assert.throws(()=>readClip({frames:[b.map(()=>null)]},rig));
  assert.throws(()=>readClip({frames:[b],fps:0},rig));
});

test('Те же значения, что в Google OpenXR Mapper v4.0 (LiteRT, float32)',()=>{
  const model=readFileSync(new URL('../models/gnm-mapper.bin',import.meta.url));
  const convert=makeMapper(model.buffer.slice(model.byteOffset,model.byteOffset+model.byteLength));
  const sample=Array.from({length:383},(_,i)=>Math.sin(.37*i)*.64);
  const rig=readRig(bytes,positions);
  const {values}=readClip({expression:[sample]},rig,convert);
  const indices=[0,1,2,12,14,22,24,32,37,54,57,62,63,66,67];
  const actual=[.00278657,.11194079,.00001005,.00001646,0,.07258374,.14569256,
    .13938917,.04176429,.0036204,.00265643,.02595558,.00000038,0,0];
  indices.forEach((k,i)=>assert.ok(Math.abs(values[k]-actual[i])<.00001,rig[k].name));
  const rotations=[[[0,0,0],[0,0,0],[0,.4,0],[0,-.4,0]]];
  const gaze=readClip({expression:[sample],rotations},rig,convert).values;
  assert.ok(gaze[16]>.6 && gaze[19]>.6 && !gaze[17] && !gaze[18]);
});

test('Одна и та же секунда демо доступна при перемотке в обе стороны',()=>{
  const rig=readRig(bytes,positions);
  const a=new Float32Array(68),b=a.slice();
  sampleDemo(4,rig,a);
  assert.ok(a[24]>.6);
  sampleDemo(84/30,rig,b);
  assert.ok(b[12]>.9 && b[13]>.9);
  sampleDemo(12,rig,b);
  assert.deepEqual(b,a);
  sampleDemo(0,rig,b);
  assert.ok(b.every(v=>v===0));
});

test('GNM Head поворачивает шею и голову на время кадра, не накапливает поворот',()=>{
  const neck=new Bone(),head=new Bone(),axis=new Vector3(0,1,0);
  neck.add(head);
  const rotations=[[[0,0,0],[0,0,0]],[[0,.36,0],[0,.2,0]]];
  const clip={source:{rotations},fps:30,count:2};
  neck.rotation.y=.077;
  const orig=neck.quaternion.clone();
  for(const t of [1/30,1/60,0,1/60]){
    const q=withHeadPose(head,clip,t,()=>head.getWorldQuaternion(new Quaternion()));
    const expected=new Quaternion().setFromAxisAngle(axis,.077+.56*t*30);
    assert.ok(expected.angleTo(q)<1e-6);
    assert.deepEqual(neck.quaternion.toArray(),orig.toArray());
  }
  assert.throws(()=>withHeadPose(head,clip,.02,()=>{throw Error('Стоп');}),/Стоп/);
  assert.ok(head.quaternion.equals(new Quaternion())&&neck.quaternion.equals(orig));
});

test('Перенос клипа на новую голову сохраняет исходные выражения и все повороты',async()=>{
  const rig=readRig(bytes,positions);
  const model=readFileSync(new URL('../models/gnm-head.bin',import.meta.url));
  const toHead=makeHead(model.buffer.slice(model.byteOffset,model.byteOffset+model.byteLength));
  const clip=readClip({
    fps:24, expression:[Array(383).fill(.25),Array(383).fill(-.5)],
    rotations:[[[0,.02,0],[.1,.2,0],[0,.2,0],[0,.1,0]],[[0,0,0],[.3,-.2,0],[0,-.1,0],[0,-.2,0]]],
  },rig,(_,out)=>out.fill(.1));
  const data=await arraysFromNpz(archive(toHead({jaw:-.3},rig,clip)));
  assert.equal(data.fps,24);
  assert.ok(data.expression[0].every(x=>x===.25));
  assert.ok(data.expression[1].every(x=>x===-.5));
  assert.ok(Math.abs(data.rotations[1][1][0]-.3)<1e-6);
  assert.ok(Math.abs(data.rotations[0][2][1]-.2)<1e-6);
});

test('Для вывода по одному лицу сохраняется порядок кадров и четырёх суставов',async()=>{
  const rig=readRig(bytes,positions);
  const rotations=new Float32Array(24);
  rotations[12+4]=.375;
  function array(shape,values){
    const raw=new Uint8Array(128+values.byteLength);
    raw.set([147,78,85,77,80,89,1,0,118,0]);
    const header="{'descr': '<f4', 'fortran_order': False, 'shape': ("+shape+"), }";
    raw.set(new TextEncoder().encode(header.padEnd(117,' ')+'\n'),10);
    raw.set(new Uint8Array(values.buffer),128);
    return arrayFromNpy(raw.buffer);
  }
  // Объединение результатов по одному кадру даёт T × 1 × 4 × 3.
  for(const dims of ['2, 1','1, 2']){
    const clip=readClip({
      expression:array(dims+', 383',new Float32Array(2*383)),
      rotations:array(dims+', 4, 3',rotations),
    },rig,(_,out)=>out.fill(0));
    assert.equal(clip.count,2);
    assert.equal(clip.source.rotations[0][1][1],0);
    assert.equal(clip.source.rotations[1][1][1],.375);
  }
  assert.throws(()=>array('2, 2, 4, 3',new Float32Array(48)),/одного лица/);
});

test('Стенд отклоняет несколько лиц в одном кадре, обрезанные и повреждённые архивы',async()=>{
  const rig=readRig(bytes,positions);
  const bad=new Uint8Array(128+4*2*2*68);
  bad.set([147,78,85,77,80,89,1,0,118,0]);
  bad.set(new TextEncoder().encode("{'descr': '<f4', 'fortran_order': False, 'shape': (2, 2, 68), }".padEnd(117,' ')+'\n'),10);
  await assert.rejects(loadClip(new File([bad],'two.npy'),rig),/лиц/);
  await assert.rejects(arraysFromNpz(bad.buffer),/NPZ/);
  const a=archive({identity:new Float32Array(253),expression:new Float32Array(383),
    rotations:new Float32Array(12),count:1,fps:30});
  await assert.rejects(arraysFromNpz(a.slice(0,-32)),/NPZ/);
  const expression=new TextDecoder('latin1').decode(a).indexOf('expression.npy');
  new DataView(a).setUint32(expression-30,0);
  await assert.rejects(arraysFromNpz(a),/NPZ/);
  assert.throws(()=>readClip({frames:[Array(383).fill(0)],rotations:[]},rig,()=>{}),/поворот/);
  assert.throws(()=>readClip({frames:{length:42}},rig),/мимик/);
});
