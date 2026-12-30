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
  assert.ok(edges.size>3000);
  for(const [key,[a,b]] of edges)assert.ok(a===1&&b===1,'Край или наложение у '+key+' ('+a+', '+b+')');
}

test('Летняя и длинная выкройки сшиты на обоих расстояниях, обе кисти замкнуты',()=>{
  for(const style of ['short','long']){
    const p=player(style);
    for(const distance of [1,45]){
      body.chooseBody(p.kitMesh,distance);
      body.chooseBody(p.skinMesh,distance);
      shell(p.kitMesh.geometry,false);
      if(style==='short')shell(p.skinMesh.geometry,true);
    }
  }
});

test('Смена крупности сохраняет выкройку, руки вратаря и общий буфер вершин',()=>{
  for(const style of ['short','long','winter','keeper']){
    const p=player(style,style==='keeper');
    for(const mesh of [p.kitMesh,p.skinMesh]){
      const close=mesh.geometry;
      body.chooseBody(mesh,40);
      const far=mesh.geometry;
      assert.ok(far.index.count<.57*close.index.count);
      assert.equal(far.attributes.position,close.attributes.position);
      assert.ok(far.index.array.every(i=>i<far.attributes.position.count));
      body.chooseBody(mesh,14);
      assert.equal(mesh.geometry,far);
      body.chooseBody(mesh,1);
      assert.equal(mesh.geometry,close);
      body.chooseBody(mesh,14);
      assert.equal(mesh.geometry,close);
      if(mesh===p.skinMesh && style!=='short')for(const geo of [far,close]){
        const exposed=geo.index.array.some(i=>{
          const x=Math.abs(geo.attributes.position.getX(i));
          return x>.43 && (style==='keeper'||x<.70);
        });
        assert.ok(!exposed,'Под рукавом видна вторая поверхность');
      }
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
    body.chooseBody(p.kitMesh,near?1:32);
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

test('На общем плане тело и одежда укладываются в бюджет прежней модели',()=>{
  for(const [style,limit] of [['short',18122],['long',18782],['keeper',16194]]){
    const p=player(style,style==='keeper');
    let total=0;
    for(const mesh of [p.kitMesh,p.skinMesh]){
      body.chooseBody(mesh,28);
      total+=mesh.geometry.index.count/3;
    }
    assert.ok(total<=limit,style+' · '+total);
  }
});
