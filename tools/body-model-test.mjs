// Открываем поставляемую модель тем же загрузчиком, что и на поле.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {GLTFLoader}=await import('../vendor/jsm/loaders/GLTFLoader.js');
const body=await import('../src/sleeves.js');
const {CONFIG}=await import('../src/config.js');
const {Vector3}=await import('../vendor/three.core.js');
const data=readFileSync(new URL('../models/player.glb',import.meta.url));
const loader=new GLTFLoader().register(()=>({name:'geometry-only',loadTexture:async()=>null}));
const gltf=await loader.parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'');
const meshes={};
let bones;
gltf.scene.traverse(o=>{
  if(!o.isMesh)return;
  meshes[o.material.name]=o.geometry;
  if(o.material.name==='kit')bones=o.skeleton.bones.map(b=>b.name.replace('mixamorig',''));
});
const hips=bones.indexOf('Hips');
await body.prepareBody(gltf);

function player(style,keeper=false) {
  const p={isKeeper:keeper,gloves:keeper?[{},{}]:[],sleeve:{value:0},
    kitMesh:{geometry:meshes.kit},skinMesh:{geometry:meshes.skin}};
  body.dressPlayers([p],style);
  return p;
}

function triangles(geo) {
  const index=geo.index.array;
  return Array.from({length:index.length/3},(_,i)=>[index[3*i],index[3*i+1],index[3*i+2]]);
}

test('На крупном плане сетка повторяет изгибы плеча, локтя, бедра и колена',()=>{
  const p=player('short');
  for (const [region,mesh,mask,limit] of [
    ['футболка',p.kitMesh,(x,y)=>x<.29 && y>1.04 && y<1.49,.024],
    ['шорты',p.kitMesh,(x,y)=>y>.68 && y<.98,.022],
    ['предплечье',p.skinMesh,(x)=>x>.43 && x<.74,.016],
    ['колено',p.skinMesh,(x,y)=>y<.64 && y>.51,.019],
    ['икра',p.kitMesh,(x,y)=>y>.16 && y<.46,.023],
  ]) {
    const geo=mesh.geometry, v=geo.attributes.position;
    const edges=[];
    for(const t of triangles(geo))for(let k=0;k<3;k++){
      const i=t[k],j=t[(k+1)%3];
      if(mask(Math.abs(v.getX(i)),v.getY(i)))
        edges.push(Math.hypot(v.getX(i)-v.getX(j),v.getY(i)-v.getY(j),v.getZ(i)-v.getZ(j)));
    }
    edges.sort((a,b)=>a-b);
    const length=edges[Math.floor(edges.length*.95)];
    assert.ok(length<limit,region+' · 95% рёбер до '+(1000*length).toFixed(1)+' мм');
  }
});

// Вдоль разрезов атласа у одной точки несколько индексов. У них должны
// совпадать положение и движение, а у каждого ребра две встречные грани.
function shell(geo,skin) {
  const edges=new Map(),points=new Map();
  const {position:p,uv,uv1,skinWeight,skinIndex}=geo.attributes;
  const ids=Array.from({length:p.count},(_,i)=>{
    const key=[p.getX(i),p.getY(i),p.getZ(i)].join('/');
    const w=Array.from({length:4},(_,j)=>[skinIndex.getComponent(i,j),skinWeight.getComponent(i,j)]);
    const bend=skin ? [uv.getX(i),uv.getY(i),uv1.getY(i)] : [];
    const state=[...w,uv1.getX(i),...bend].join('/');
    if(!points.has(key))points.set(key,{id:i,state});
    assert.equal(points.get(key).state,state,'Шов разойдётся в движении '+key);
    return points.get(key).id;
  });
  for(const t of triangles(geo)){
    if(!skin && p.getY(t[0])<.55)continue; // отдельно стоящие гетры и бутсы
    for(let k=0;k<3;k++){
      const a=ids[t[k]],b=ids[t[(k+1)%3]];
      assert.notEqual(a,b);
      const key=Math.min(a,b)*p.count+Math.max(a,b);
      const pair=edges.get(key)||[0,0];
      pair[+(a>b)]++;
      edges.set(key,pair);
    }
  }
  for(const [key,[a,b]] of edges)assert.ok(a===1&&b===1,'Край или наложение у '+key+' ('+a+', '+b+')');
}

test('Летняя и длинная выкройки сшиты на трёх расстояниях, обе кисти замкнуты',()=>{
  for(const style of ['short','long']){
    const p=player(style);
    for(const distance of [1,20,45]){
      body.chooseBody(p.kitMesh,distance);
      body.chooseBody(p.skinMesh,distance);
      shell(p.kitMesh.geometry,false);
      if(style==='short')shell(p.skinMesh.geometry,true);
    }
  }
});

test('Смена крупности сохраняет выкройку и руки вратаря, на границе план не мигает',()=>{
  for(const style of ['short','long','winter','keeper']){
    const p=player(style,style==='keeper');
    for(const mesh of [p.kitMesh,p.skinMesh]){
      const at=range=>(body.chooseBody(mesh,range),mesh.geometry);
      const close=at(1), field=at(20), distant=at(40);
      assert.ok(field.index.count<.57*close.index.count);
      assert.equal(field.attributes.position,close.attributes.position);
      // Общий план хранит только свои точки, все атрибуты на месте.
      const count=distant.attributes.position.count;
      assert.equal(Math.max(...distant.index.array),count-1);
      assert.ok(count<2700,'Точек '+count);
      for(const [name,a] of Object.entries(close.attributes)){
        const b=distant.attributes[name];
        assert.deepEqual([b.count,b.itemSize,b.normalized,b.array.constructor],[count,a.itemSize,a.normalized,a.array.constructor]);
      }
      assert.equal(at(27),distant);
      assert.equal(at(25),field);
      assert.equal(at(27),field);
      assert.equal(at(14),field);
      assert.equal(at(1),close);
      assert.equal(at(14),close);
      assert.equal(at(27),field);
      // На кадре 4К та же фигура вдвое крупнее, общий план начинается дальше.
      const height=CONFIG.render.targetHeight;
      CONFIG.render.targetHeight=2160;
      assert.equal(at(45),field);
      assert.equal(at(60),distant);
      CONFIG.render.targetHeight=height;
      if(mesh===p.skinMesh && style!=='short')for(const geo of [distant,field,close]){
        const exposed=geo.index.array.some(i=>{
          const x=Math.abs(geo.attributes.position.getX(i));
          return x>.43 && (style==='keeper'||x<(geo===distant ? .57:.70));
        });
        assert.ok(!exposed,'Под рукавом видна вторая поверхность');
      }
      at(1);
    }
  }
});

test('Посадка для поднятых рук берёт верные кости и не расходится по швам',()=>{
  // Эти номера записаны в шейдерах, src/sleeves.js и src/cloth.js.
  for(const [i,name] of Object.entries({3:'Spine2',8:'LeftArm',9:'LeftForeArm',12:'RightArm',13:'RightForeArm'}))
    assert.equal(bones[i],name);
  const {position:p,_lift:d}=meshes.kit.attributes, seam=new Map();
  let most=0, hem=0;
  for(let i=0;i<p.count;i++) {
    const at=[p.getX(i),p.getY(i),p.getZ(i)], move=[d.getX(i),d.getY(i),d.getZ(i)], key=at.join('/');
    if(!seam.has(key))seam.set(key,move.join('/'));
    assert.equal(seam.get(key),move.join('/'),'Шов разойдётся при поднятой руке '+key);
    if(at[1]<.6)assert.deepEqual(move,[0,0,0]);
    most=Math.max(most,Math.hypot(...move));
    if(at[1]>.8 && at[1]<.93 && Math.hypot(...move)>0)hem=Math.max(hem,at[1]+move[1]);
  }
  assert.ok(most>.04 && most<.17,'Рукав сдвигается на '+most);
  assert.ok(hem<1,'Подол открыл бы пояс шорт: '+hem);
});

test('Изнанка короткого рукава идёт за его лицом и уходит в тень',()=>{
  const {position:p,uv,uv1,_lift:d,color}=meshes.kit.attributes, face=[], inside=[];
  for(let i=0;i<p.count;i++) {
    // Последняя десятая ширины рукава на атласе отдана подгибу. Самое
    // дальнее кольцо закрыто рукой, его не сверяем.
    const along=uv.getX(i)*4;
    if(Math.round(uv1.getY(i))!==-1 || along<.62 || along>.958)continue;
    (along>.905 ? inside:face).push({i,v:new Vector3().fromBufferAttribute(p,i),
      move:new Vector3().fromBufferAttribute(d,i)});
  }
  assert.ok(inside.length>200 && face.length>300);
  for(const o of inside) {
    const pair=face.reduce((a,b)=>a.v.distanceToSquared(o.v)<b.v.distanceToSquared(o.v)?a:b);
    assert.ok(pair.v.distanceTo(o.v)<.009,'Подгиб отстал от рукава на '+pair.v.distanceTo(o.v));
    assert.ok(pair.move.distanceTo(o.move)<.006,'С поднятой рукой подгиб пройдёт насквозь: '+pair.move.distanceTo(o.move));
    assert.ok(color.getX(o.i)<.55,'Внутри рукава светло '+color.getX(o.i));
  }
});

test('Длинный рукав собирается над манжетой и не ложится на неё',()=>{
  const {position:p,uv,uv1}=meshes.kit.attributes;
  for(const side of [1,-1]) {
    // Манжета занимает конец рукава на атласе, шов у .77.
    let sleeve=0, wide=0, cuff=1, narrow=0;
    for(let i=0;i<p.count;i++) {
      const x=p.getX(i)*side, along=uv.getX(i)*4;
      if(Math.round(uv1.getY(i))!==-2 || x<.62)continue;
      const r=Math.hypot(p.getY(i)-(1.4402-.0306*(x-.5124)),p.getZ(i));
      if(along<.76){sleeve=Math.max(sleeve,x);wide=Math.max(wide,r);}
      else if(along>.9){cuff=Math.min(cuff,x);narrow=Math.max(narrow,r);}
    }
    assert.ok(sleeve<cuff+.004,'Рукав лежит на манжете на '+(sleeve-cuff));
    assert.ok(wide>narrow+.01,'Над манжетой нет сборок: '+wide+' и '+narrow);
  }
});

test('Пояс шорт спрятан под майкой с запасом',()=>{
  const {position:p,uv}=meshes.kit.attributes, mesh=triangles(meshes.kit);
  // Срез на высоте h: как далеко от оси тела деталь уходит по 36 сторонам.
  const reach=(h,shorts)=>{
    const far=new Array(36).fill(0);
    for(const t of mesh) {
      if(t.some(i=>Math.abs(p.getX(i))>.32))continue;
      if(t.every(i=>uv.getX(i)>.5 && uv.getY(i)>.5)!==shorts)continue;
      const cut=[];
      for(let k=0;k<3;k++) {
        const i=t[k], j=t[(k+1)%3], a=p.getY(i)-h, b=p.getY(j)-h;
        if(a<0===b<0)continue;
        const f=a/(a-b);
        cut.push([p.getX(i)+f*(p.getX(j)-p.getX(i)),p.getZ(i)+f*(p.getZ(j)-p.getZ(i))]);
      }
      if(cut.length<2)continue;
      const [[x,z],[u,v]]=cut;
      far.forEach((_,k)=>{
        const c=Math.cos(k*Math.PI/18), d=Math.sin(k*Math.PI/18), m=x*d-z*c, n=u*d-v*c;
        if(m*n>0 || m===n)return;
        const f=m/(m-n);
        far[k]=Math.max(far[k],(x+f*(u-x))*c+(z+f*(v-z))*d);
      });
    }
    return far;
  };
  for(const h of [.945,.975,1,1.02]) {
    const shorts=reach(h,true), shirt=reach(h,false);
    const least=Math.min(...shirt.map((r,k)=>r-shorts[k]));
    assert.ok(shorts.every(r=>r>.05));
    assert.ok(least>.005,'На высоте '+h+' до майки '+(1000*least).toFixed(1)+' мм');
  }
});

test('Дно майки сходится к одной точке внутри шорт',()=>{
  // Поднятое бедро несёт подол вверх. Грань между двумя его точками
  // прошла бы тогда сквозь перед майки.
  const {position:p,uv,uv1}=meshes.kit.attributes, bottom=[];
  for(const t of triangles(meshes.kit)) {
    // Дно закрашено одним цветом: у всех трёх углов одна точка атласа.
    if(t.every(i=>Math.round(uv1.getY(i))===-4 && p.getY(i)>.84 && p.getY(i)<.95 &&
      uv.getX(i)===uv.getX(t[0]) && uv.getY(i)===uv.getY(t[0])))
      bottom.push(t.map(i=>new Vector3().fromBufferAttribute(p,i)));
  }
  assert.ok(bottom.length>30,'Граней дна '+bottom.length);
  const middle=bottom[0].find(v=>bottom.every(t=>t.some(o=>o.distanceTo(v)<1e-4)));
  assert.ok(middle && Math.hypot(middle.x,middle.z)<.03,'Дно закрыто гранями от края до края');
});

test('Отворот ниже колена, обе кисти размечены до ногтей, боковой шов гнётся плавно',()=>{
  const p=player('short');
  const {position:q,uv1}=p.skinMesh.geometry.attributes;
  const nails=[0,0];
  for(let i=0;i<q.count;i++) {
    const t=uv1.getX(i);
    if(t>.78 && t<.975 && uv1.getY(i)>.7) nails[+(q.getX(i)>0)]++;
  }
  assert.ok(nails.every(n=>n>=20),'Не размечена тыльная сторона пальцев');
  assert.ok(hips>=0);
  for(const near of [true,false]){
    body.chooseBody(p.kitMesh,near?1:20);
    const geo=p.kitMesh.geometry;
    const {position:v,skinIndex,skinWeight}=geo.attributes;
    function hip(i) {
      for(let k=0;k<4;k++) if(skinIndex.getComponent(i,k)===hips)return skinWeight.getComponent(i,k);
      return 0;
    }
    const seam=i=>Math.abs(v.getX(i))>.17 && Math.abs(v.getZ(i))<.028 &&
      v.getY(i)>.774 && v.getY(i)<.974;
    let cuff=0, step=0, count=0;
    for(const tri of triangles(geo))for(let k=0;k<3;k++){
      const i=tri[k], j=tri[(k+1)%3];
      if(v.getY(i)<.6)cuff=Math.max(cuff,v.getY(i));
      if(seam(i)&&seam(j)){
        step=Math.max(step,Math.abs(hip(i)-hip(j)));
        count++;
      }
    }
    assert.ok(cuff>.46 && cuff<.49);
    assert.ok(count>80 && step<(near?.105:.19),'Скачок привязки к тазу '+step);
  }
});

test('Чем дальше фигура, тем меньше треугольников',()=>{
  for(const [style,kit,skin] of [['short',3000,1100],['long',3200,1100],['keeper',3200,500]]){
    const p=player(style,style==='keeper');
    const size=range=>[p.kitMesh,p.skinMesh].map(mesh=>{
      body.chooseBody(mesh,range);
      return mesh.geometry.index.count/3;
    });
    const [near,mid,far]=[1,20,30].map(size);
    assert.ok(mid[0]+mid[1]<20000,style+' · средний план '+mid);
    assert.ok(far[0]<=kit && far[1]<=skin,style+' · общий план '+far);
    assert.ok(near[0]>mid[0] && mid[0]>4*far[0]);
  }
});
