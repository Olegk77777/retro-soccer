// Свет на коже: собственные тени лица, кривизна, замена прямого света.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {headGeometry} from './head-geometry.mjs';
import {carveJaw,skinMap} from '../src/jawline.js';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const THREE=await import('three');
const {faceHorizon,prepareSkin,skinLight,skinRig,initSkin}=await import('../src/skin-light.js');

const head=headGeometry();
carveJaw(head);
const grid=skinMap(head), rise=faceHorizon(grid);
// Стороны: 0 от лица к уху, 2 вверх, 4 к лицу, 6 вниз.
const at=(degrees,y,side)=>rise[(Math.round((y-grid.low)/grid.step)*(grid.cols+1)+Math.round(degrees/180*grid.cols))*8+side];

test('На гладком цилиндре никто никого не закрывает, выступ закрывает соседей',()=>{
  const cols=60, rows=40, map=new Float32Array((cols+1)*rows).fill(.08);
  const flat=faceHorizon({map,cols,rows,step:.003});
  assert.ok(Math.max(...flat)<.02);
  for(let j=18;j<22;j++) for(let i=0;i<4;i++) map[j*(cols+1)+i]=.1;
  const nose=faceHorizon({map,cols,rows,step:.003});
  const cell=(20*(cols+1)+9)*8;
  assert.ok(nose[cell+4]>.35,'от щеки к носу порог высокий');
  assert.ok(nose[cell]<.02,'от щеки к уху свободно');
});

test('Подбородок закрывает шею сверху, нос — щёку, лоб открыт',()=>{
  assert.ok(at(0,1.555,2)>.6);
  assert.ok(at(150,1.56,2)<.3,'сзади над шеей нависает только затылок');
  assert.ok(at(34,1.64,4)>.25);
  assert.ok(at(34,1.64,0)<0);
  assert.ok(Math.max(at(0,1.74,0),at(0,1.74,2),at(0,1.74,4))<.05);
});

test('Кривизна лежит в четвёртом канале цвета: губы и нос выше лба и виска',()=>{
  prepareSkin(head);
  const {position:p,color:c,uv1}=head.attributes;
  const mean=f=>{
    let sum=0,n=0;
    for(let i=0;i<p.count;i++) if(uv1.getX(i)>8 && uv1.getX(i)<12 && f(Math.abs(p.getX(i)),p.getY(i),p.getZ(i))) { sum+=c.getW(i); n++; }
    return sum/n;
  };
  assert.ok(mean((x,y,z)=>z>.108)>.7);
  assert.ok(mean((x,y,z)=>y>1.725 && y<1.75 && z>.04 && x<.04)<.25);
  assert.ok(mean((x,y)=>x>.07 && y>1.68 && y<1.70)<.25);
  const map=skinRig.uSkinRise.value;
  assert.equal(map.image.width,grid.cols+1);
  assert.equal(map.image.height,2*grid.rows);
});

test('На шве развёртки кривизна по обе стороны одна',()=>{
  const {position:p,color:c}=head.attributes, seen=new Map();
  let twins=0, gap=0;
  for(let i=0;i<p.count;i++) {
    const key=[p.getX(i),p.getY(i),p.getZ(i)].join('/'), first=seen.get(key);
    if(first===undefined) { seen.set(key,i); continue; }
    twins++;
    gap=Math.max(gap,Math.abs(c.getW(i)-c.getW(first)));
  }
  assert.ok(twins>200,'у головы есть шов');
  assert.ok(gap<.01,'светлая нить посреди подбородка: '+gap);
});

test('Прямой свет кожи подменяет Ламберт и считается один раз на лампу',()=>{
  initSkin();
  for(const isHead of [true,false]) {
    const shader={uniforms:{},fragmentShader:THREE.ShaderLib.lambert.fragmentShader};
    skinLight(shader,isHead);
    const code=shader.fragmentShader;
    assert.equal(code.split('#define RE_Direct RE_Direct_Skin').length,2);
    assert.ok(code.indexOf('#define RE_Direct RE_Direct_Skin')>code.indexOf('#include <lights_lambert_pars_fragment>'));
    assert.ok(code.indexOf('skinLobe=min')<code.indexOf('#include <lights_fragment_begin>'));
    assert.equal(code.split('reflectedLight.directSpecular,vec3').length,2,'блик добавляется к цвету один раз');
  }
  const {x,y}=skinRig.uSkinGloss.value;
  assert.ok(y<x*.3,'влажный слой уже матового');
});

test('В студии альбома кожа обходится без мачт и погоды, на поле студии нет',()=>{
  const make=studio=>{
    const shader={uniforms:{},fragmentShader:THREE.ShaderLib.lambert.fragmentShader};
    skinLight(shader,true,studio);
    return shader.fragmentShader;
  };
  const studio=make(true), field=make(false);
  for(const name of ['uRimSun','uRimMast','uFlood','pools[']) {
    assert.ok(!studio.includes(name),name+' в студии');
    assert.ok(field.includes(name),name+' на поле');
  }
  assert.ok(studio.startsWith('const float uWet=0., uDay=1.;'));
  assert.ok(!field.includes('const float uWet'));
  assert.ok(studio.includes('directSpecular,vec3'),'блик на карточке есть');
  // Карточка идёт мимо телевизора, а он один и разгоняет тёплые тона.
  assert.ok(field.includes('uSkinAir.y') && field.includes('uSkinAir.z'));
  assert.ok(!studio.includes('uSkinAir.'),'на карточке кожа не бледнее');
});
