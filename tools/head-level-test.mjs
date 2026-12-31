// Три подробности головы: бюджет, швы, точность и смена на наезде камеры.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Group,Mesh,MeshBasicMaterial,Triangle,Vector3} from '../vendor/three.core.js';
import {headGeometry} from './head-geometry.mjs';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {buildHeadMorphs,chooseHead}=await import('../src/headshape.js');

const material=new MeshBasicMaterial(); material.name='head';
const face=new Mesh(headGeometry(),material), scene=new Group();
scene.add(face);
buildHeadMorphs({scene});
const at=range=>{chooseHead(face,range); return face.geometry;};
const close=at(1), mid=at(9), far=at(60);
const names=Object.entries(face.morphTargetDictionary).sort((a,b)=>a[1]-b[1]).map(([name])=>name);
const skin=tag=>tag<=0 || (tag>8 && tag<12);

test('Повтор считает до 14 тысяч треугольников, эфир до пяти',()=>{
  const size=geo=>geo.index.count/3;
  assert.equal(size(close),62714);
  assert.ok(size(mid)>12000 && size(mid)<14000,'Средняя голова '+size(mid));
  assert.ok(size(far)>3000 && size(far)<5000,'Дальняя голова '+size(far));
  for(const geo of [mid,far]) {
    assert.equal(Math.max(...geo.index.array)+1,geo.attributes.position.count,'Лишние вершины');
    for(const attr of Object.values(geo.attributes)) assert.equal(attr.count,geo.attributes.position.count);
  }
});

test('Программа у всех сеток одна, а издали считаются только четыре главные формы',()=>{
  for(const geo of [mid,far]) for(const kind of ['position','normal'])
    assert.equal(geo.morphAttributes[kind].length,names.length);
  material.userData.shapes={value:0};
  at(60);
  assert.deepEqual(names.slice(0,material.userData.shapes.value),['wide','long','jaw','shout']);
  at(9);
  assert.ok(material.userData.shapes.value>=names.length);
  // Вершины настоящие: форма сдвигает их ровно так же, как у полной головы.
  const key=(p,i)=>[p.getX(i),p.getY(i),p.getZ(i)].join();
  const source=new Map(), P=close.attributes.position;
  for(let i=0;i<P.count;i++) source.set(key(P,i)+'/'+close.attributes.uv.getX(i)+close.attributes.uv1.getX(i),i);
  for(const geo of [mid,far]) for(let i=0;i<geo.attributes.position.count;i+=7) {
    const j=source.get(key(geo.attributes.position,i)+'/'+geo.attributes.uv.getX(i)+geo.attributes.uv1.getX(i));
    assert.notEqual(j,undefined,'Вершины нет у полной головы');
    geo.morphAttributes.position.forEach((shape,k)=>assert.equal(shape.getY(i),close.morphAttributes.position[k].getY(j)));
  }
});

test('В коже нет щелей ни на лице, ни на затылке, ни на макушке',()=>{
  for(const [name,geo] of [['средняя',mid],['дальняя',far]]) {
    const p=geo.attributes.position, tag=geo.attributes.uv1, index=geo.index.array;
    const point=i=>[p.getX(i),p.getY(i),p.getZ(i)].map(v=>Math.round(v*1e6)).join();
    const edges=new Map();
    for(let k=0;k<index.length;k++) {
      const i=index[k], j=index[k%3===2 ? k-2 : k+1], a=point(i), b=point(j);
      if(a===b) continue;
      const id=a<b ? a+'|'+b : b+'|'+a, e=edges.get(id) || {count:0,i,j};
      e.count++;
      edges.set(id,e);
    }
    for(const {count,i,j} of edges.values()) if(count===1 && skin(tag.getX(i)) && skin(tag.getX(j)))
      assert.ok(Math.max(p.getY(i),p.getY(j))<1.493,
        name+' голова открыта на высоте '+p.getY(i).toFixed(3)+', '+p.getX(i).toFixed(3));
  }
});

test('На границе повтора лицо не сдвигается даже на пиксель',()=>{
  const p=close.attributes.position, tag=close.attributes.uv1, q=mid.attributes.position, index=mid.index.array;
  const faces=[];
  for(let k=0;k<index.length;k+=3) if(skin(mid.attributes.uv1.getX(index[k])))
    faces.push(new Triangle(...[0,1,2].map(n=>new Vector3().fromBufferAttribute(q,index[k+n]))));
  const point=new Vector3(), near=new Vector3();
  let worst=0, where='';
  for(let i=0;i<p.count;i+=61) {
    if(!skin(tag.getX(i)) || p.getY(i)<1.53) continue;
    point.fromBufferAttribute(p,i);
    let best=1;
    for(const t of faces) {
      if(Math.abs(t.a.y-point.y)>.02 || Math.abs(t.a.x-point.x)>.025) continue;
      best=Math.min(best,t.closestPointToPoint(point,near).distanceTo(point));
    }
    if(best>worst) { worst=best; where=point.toArray().map(v=>v.toFixed(3)).join(); }
  }
  // С 4,5 метра точка экрана больше двух миллиметров.
  assert.ok(worst<.0021,'Сдвиг '+(worst*1000).toFixed(2)+' мм у '+where);
});

test('Подробность меняется с запасом и общая на всю команду',()=>{
  const walk=(from,...ranges)=>{at(from); return ranges.map(r=>{const g=at(r);return g===close ? 'c' : g===mid ? 'm' : 'f';}).join('');};
  assert.equal(walk(1,4.5,4.79,4.81,4.5,4.31,4.29),'ccmmmc');
  assert.equal(walk(9,13.5,14.9,15.1,14,13.1,12.9),'mmfffm');
  assert.equal(walk(60,2,60,Infinity),'cff');
  const other=new Mesh(far,material);
  chooseHead(other,1);
  assert.equal(other.geometry,close);
  const plain=new Mesh(headGeometry(),material), own=plain.geometry;
  chooseHead(plain,1);
  assert.equal(plain.geometry,own,'Чужую сетку подменять нельзя');
});
