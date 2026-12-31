// Челюсть и шея на поставляемом GLB: складка за ухом, угол, крик.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Group,Mesh,MeshBasicMaterial} from '../vendor/three.core.js';
import {carveJaw,JAWLINE} from '../src/jawline.js';
import {headGeometry} from './head-geometry.mjs';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {buildHeadMorphs,shapeNormals}=await import('../src/headshape.js');

const raw=headGeometry(), done=headGeometry();
const rest=carveJaw(done);
const {position:P,uv,uv1}=done.attributes, before=raw.attributes.position;
const skin=i=>uv1.getX(i)<0 || (uv1.getX(i)>8 && uv1.getX(i)<12);
const AXIS=-.0082;

// Радиус кожи по высоте на луче под заданным углом от лица, правая сторона.
function profile(geo,degrees) {
  const p=geo.attributes.position, index=geo.index.array, a=degrees*Math.PI/180;
  const dx=Math.sin(a), dz=Math.cos(a), out=[], faces=[];
  for(let k=0;k<index.length;k+=3) {
    const tri=[index[k],index[k+1],index[k+2]];
    if(tri.every(i=>skin(i) && p.getX(i)>-.002 && p.getY(i)>1.53 && p.getY(i)<1.71)) faces.push(tri);
  }
  for(let y=1.545;y<1.70;y+=.0025) {
    let r=0;
    for(const tri of faces) {
      const cut=[];
      for(let j=0;j<3;j++) {
        const s=tri[j],e=tri[(j+1)%3],u=p.getY(s)-y,v=p.getY(e)-y;
        if((u<0)===(v<0)) continue;
        const t=u/(u-v);
        cut.push([p.getX(s)+(p.getX(e)-p.getX(s))*t,p.getZ(s)+(p.getZ(e)-p.getZ(s))*t-AXIS]);
      }
      if(cut.length<2) continue;
      const m=cut[0][0]*dz-cut[0][1]*dx, n=cut[1][0]*dz-cut[1][1]*dx;
      if((m<0)===(n<0)) continue;
      const t=m/(m-n);
      const x=cut[0][0]+(cut[1][0]-cut[0][0])*t, z=cut[0][1]+(cut[1][1]-cut[0][1])*t;
      r=Math.max(r,x*dx+z*dz);
    }
    out.push([y,r]);
  }
  return out;
}
const at=(row,y)=>row.reduce((a,b)=>Math.abs(b[0]-y)<Math.abs(a[0]-y)?b:a)[1];

test('За мочкой череп переходит в шею без складки',()=>{
  for(const angle of [118,135,160]) {
    const bend=geo=>{
      const r=profile(geo,angle);
      let worst=0;
      for(let i=4;i<r.length-4;i++) if(r[i][0]>1.56 && r[i][0]<1.655)
        worst=Math.max(worst,Math.abs(r[i-4][1]-2*r[i][1]+r[i+4][1]));
      return worst*1000;
    };
    const now=bend(done);
    assert.ok(now<1.6,'Излом под углом '+angle+'°: '+now.toFixed(2)+' мм');
    assert.ok(now<bend(raw)*.75,'Складка осталась прежней под углом '+angle+'°');
  }
  const side=profile(done,100);
  assert.ok(at(side,1.60)>.060,'Шея тоньше черепа ступенькой: '+at(side,1.60));
});

test('Угол челюсти нависает над шеей с обеих сторон',()=>{
  for(const sign of [-1,1]) {
    let angle=0, under=0;
    for(let i=0;i<P.count;i++) if(skin(i) && P.getX(i)*sign>0) {
      const a=Math.atan2(Math.abs(P.getX(i)),P.getZ(i)-AXIS), y=P.getY(i);
      if(Math.abs(a-1.33)<.05 && Math.abs(y-1.609)<.004) angle=Math.max(angle,Math.abs(P.getX(i)));
      if(Math.abs(a-1.20)<.05 && Math.abs(y-1.587)<.003) under=Math.max(under,Math.abs(P.getX(i)));
    }
    assert.ok(angle>.059 && angle<.068,'Угол челюсти '+angle);
    assert.ok(angle-under>.003,'Под углом нет уступа '+(angle-under));
  }
});

test('Черты лица, макушка и кожа под воротником стоят на месте',()=>{
  let face=0,crown=0,collar=0;
  for(let i=0;i<P.count;i++) {
    const y=before.getY(i), a=Math.atan2(Math.abs(before.getX(i)),before.getZ(i)-AXIS);
    const shift=Math.hypot(P.getX(i)-before.getX(i),P.getY(i)-y,P.getZ(i)-before.getZ(i));
    if(!skin(i)) assert.equal(shift,0,'Сдвинулась вершина не с кожи');
    if(a<.42 && y>1.622) face=Math.max(face,shift);
    if(y>1.773) crown=Math.max(crown,shift);
    if(y<JAWLINE.collar) collar=Math.max(collar,shift);
  }
  assert.ok(face<2e-4,'Лицо сдвинулось на '+face);
  assert.equal(crown,0);
  assert.equal(collar,0);
  assert.deepEqual(rest,before.array);
});

test('Шов развёртки и стык лица с шеей сомкнуты, треугольники не вывернуты',()=>{
  const same=new Map();
  for(let i=0;i<P.count;i++) if(skin(i)) {
    const key=[before.getX(i),before.getY(i),before.getZ(i)].join();
    if(same.has(key)) {
      const j=same.get(key);
      assert.ok(Math.hypot(P.getX(i)-P.getX(j),P.getY(i)-P.getY(j),P.getZ(i)-P.getZ(j))<1e-6,'Щель у вершины '+i);
    } else same.set(key,i);
  }
  const index=done.index.array, N=done.attributes.normal;
  assert.equal(index.length,raw.index.array.length);
  let wrong=0;
  for(let k=0;k<index.length;k+=3) {
    const [a,b,c]=[index[k],index[k+1],index[k+2]];
    if(![a,b,c].every(skin)) continue;
    const v=i=>[P.getX(i),P.getY(i),P.getZ(i)], [p,q,r]=[a,b,c].map(v);
    const u=q.map((x,j)=>x-p[j]), w=r.map((x,j)=>x-p[j]);
    const n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]];
    if(n[0]*N.getX(a)+n[1]*N.getY(a)+n[2]*N.getZ(a)<-1e-12) wrong++;
  }
  assert.ok(wrong<6,'Вывернуто граней: '+wrong);
});

test('На крике кожа под подбородком складывается по порядку рядов',()=>{
  const geo=headGeometry(), mesh=new Mesh(geo,new MeshBasicMaterial({name:'head'})), scene=new Group();
  scene.add(mesh);
  buildHeadMorphs({scene,userData:{}});
  const shout=geo.morphAttributes.position.find(a=>a.name==='shout');
  const row=[];
  for(let i=0;i<geo.attributes.position.count;i++) {
    const x=geo.attributes.position.getX(i), tag=uv1.getX(i);
    if(tag>=0 || Math.abs(x)>.0006 || geo.attributes.position.getZ(i)<0 || geo.attributes.position.getY(i)<1.5) continue;
    row.push([uv.getY(i),geo.attributes.position.getY(i)+shout.getY(i),geo.attributes.position.getZ(i)+shout.getZ(i)]);
  }
  row.sort((a,b)=>a[0]-b[0]);
  assert.ok(row.length>25);
  for(let i=1;i<row.length;i++)
    assert.ok(row[i][1]<row[i-1][1]+.0012,'Ряд '+i+' поднялся над верхним на '+((row[i][1]-row[i-1][1])*1000).toFixed(2)+' мм');
});

test('Личная форма черепа не рисует черту на затылке, пары вершин на шве поворачиваются вместе',()=>{
  const geo=headGeometry(), scene=new Group();
  scene.add(new Mesh(geo,Object.assign(new MeshBasicMaterial(),{name:'head'})));
  buildHeadMorphs({scene,userData:{}});
  const p=geo.attributes.position, n=geo.attributes.normal, u=geo.attributes.uv;
  const {position:shapes,normal:turns}=geo.morphAttributes;
  assert.equal(turns.length,shapes.length);
  const pairs=new Map(), seams=[];
  for(let i=0;i<p.count;i++) {
    const key=[p.getX(i),p.getY(i),p.getZ(i)].join(), k=pairs.get(key);
    if(k!==undefined && n.getX(k)*n.getX(i)+n.getY(k)*n.getY(i)+n.getZ(k)*n.getZ(i)>.999) seams.push([k,i]);
    else pairs.set(key,i);
  }
  assert.ok(seams.length>60,'Нет шва развёртки '+seams.length);
  for(const [j,shape] of turns.entries()) for(const [a,b] of seams) {
    const same=shapes[j].getX(a)===shapes[j].getX(b) && shapes[j].getY(a)===shapes[j].getY(b);
    if(same) assert.ok(Math.hypot(shape.getX(a)-shape.getX(b),shape.getY(a)-shape.getY(b),shape.getZ(a)-shape.getZ(b))<1e-6,shape.name);
  }
  // Ширина челюсти кончается под мочкой.
  const jaw=shapes.find(s=>s.name==='jaw');
  for(let i=0;i<p.count;i++) if(skin(i) && Math.atan2(Math.abs(p.getX(i)),p.getZ(i)-AXIS)>(uv1.getX(i)<0 ? 2.5 : 2))
    assert.ok(Math.hypot(jaw.getX(i),jaw.getZ(i))<1e-9,'Затылок у '+u.getX(i));
  // Поправки нормалей совпадают с прямым расчётом по сдвинутой сетке.
  const wide=shapes.find(s=>s.name==='wide'), [turn]=shapeNormals(geo,[wide]);
  const moved=geo.clone();
  for(let i=0;i<p.count;i++) moved.attributes.position.setXYZ(i,p.getX(i)+wide.getX(i),p.getY(i)+wide.getY(i),p.getZ(i)+wide.getZ(i));
  const still=geo.clone();
  still.deleteAttribute('normal'); moved.deleteAttribute('normal');
  still.computeVertexNormals(); moved.computeVertexNormals();
  let worst=0;
  for(let i=0;i<p.count;i+=7) if(skin(i) && Math.abs(u.getX(i)-.5)<.4)
    worst=Math.max(worst,Math.abs(turn.getX(i)-moved.attributes.normal.getX(i)+still.attributes.normal.getX(i)));
  assert.ok(worst<.03,'Нормаль '+worst);
});
