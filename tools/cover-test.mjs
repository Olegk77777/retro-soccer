// Живая обложка без WebGL: настоящая камера и скелет из трёх суставов.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import * as THREE from '../vendor/three.core.js';
import {CONFIG} from '../src/config.js';

registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {CoverScene}=await import('../src/cover-scene.js');
const {changing}=await import('../src/strips.js');

function joint(name,parent,y) {
  const bone=new THREE.Object3D();
  bone.name=name;
  bone.position.y=y;
  parent.add(bone);
  return bone;
}
function player(number,i) {
  const group=new THREE.Group(),model=new THREE.Group(),shadow=new THREE.Object3D();
  const hips=joint('mixamorigHips',model,1),neck=joint('mixamorigNeck',hips,.5);
  joint('mixamorigHead',neck,.1);
  group.add(model);
  group.position.set(i*3-10,0,i-5);
  group.rotation.y=i*.7;
  shadow.position.set(i*3-10,.02,i-5);
  const clip=new THREE.AnimationClip('idle',2,[
    new THREE.QuaternionKeyframeTrack('mixamorigNeck.quaternion',[0,1,2],[0,0,0,1, 0,.2,0,.98, 0,0,0,1]),
    new THREE.VectorKeyframeTrack('mixamorigHips.position',[0,1,2],[0,1,0, .05,1.02,0, 0,1,0]),
  ]);
  return {number,group,model,shadow,scanTarget:null,actions:{idle:{getClip:()=>clip}}};
}
function stage(aspect) {
  const body=()=>({group:new THREE.Group()});
  const teams=[9,10].map((cover,t)=>({data:{cover},players:[1,9,10,4].map((n,i)=>player(n,t*4+i))}));
  const m={teams,roster:teams.flatMap(t=>t.players),replay:{elapsed:3},changes:{ref:body()},
    officials:{referee:{body:body()},lines:[{body:body()},{body:body()}]}};
  const uniforms={};
  for(const key of ['uScanline','uNoise','uCurvature','uOverscan','uVignette','uJitter','uDotCrawl','uInterlace','uPersist','uMatte','uSmear','uBloom','uExposure'])
    uniforms[key]={value:.3+Object.keys(uniforms).length};
  const camera=new THREE.PerspectiveCamera(31,aspect,.5,400);
  camera.position.set(3,25,60);
  camera.lookAt(0,0,0);
  camera.updateMatrixWorld();
  return {m,camera,look:new THREE.Vector3(),crt:{material:{uniforms}},cover:new CoverScene(m)};
}
const flat=node=>[...node.position,...node.quaternion].map(v=>+v.toFixed(9)+0);
const state=({m,camera,crt})=>({
  bodies:m.roster.map(p=>[p.group.visible,p.scanTarget,...flat(p.group),...flat(p.shadow),
    ...['Hips','Neck','Head'].flatMap(n=>flat(p.model.getObjectByName('mixamorig'+n)))]),
  crew:[m.officials.referee.body,...m.officials.lines.map(l=>l.body),m.changes.ref].map(b=>b.group.visible),
  time:m.replay.elapsed,camera:[camera.fov,...flat(camera)],
  tube:Object.values(crt.material.uniforms).map(u=>u.value),
});

test('Кадр обложки не оставляет следов в матче',()=>{
  const s=stage(16/9),before=state(s);
  for(const t of [0,1.3,7.9,61]){
    s.cover.show(s.camera,s.look,t,s.crt,{mode:'day'});
    const seen=s.m.roster.filter(p=>p.group.visible);
    assert.deepEqual(seen.map(p=>p.number),[9,10],'в кадре по одному герою от команды');
    assert.notDeepEqual(state(s),before);
    s.cover.restore(s.camera,s.crt);
    assert.deepEqual(state(s),before);
  }
  s.cover.restore(s.camera,s.crt);
  assert.deepEqual(state(s),before,'повторный возврат ничего не портит');
});

test('Оба лица видны рядом с меню на любом экране и в любое время суток',()=>{
  // Справа от колонки меню, на вертикальном экране над титром.
  const screens=[[1920,1080,.385],[1366,768,.385],[1180,820,.385],[1024,768,.385],[844,390,.51],[667,375,.51],
    [820,1180,0],[390,844,0],[360,740,0]];
  for(const [w,h,column] of screens)for(const mode of Object.keys(CONFIG.cover.place)){
    const s=stage(w/h);
    for(let t=0;t<CONFIG.cover.drift.time;t+=1.7){
      s.cover.show(s.camera,s.look,t,s.crt,{mode});
      for(const {p} of s.cover.cast){
        const at=p.model.getObjectByName('mixamorigHead').getWorldPosition(new THREE.Vector3()).project(s.camera);
        const x=(at.x+1)/2,y=(1-at.y)/2,note=[w,h,mode,p.number,x.toFixed(2),y.toFixed(2)].join(' ');
        assert.ok(x>column+.04 && x<.95,note);
        assert.ok(y>.05 && y<(w>h?.4:.33),note);
      }
      s.cover.restore(s.camera,s.crt);
    }
  }
});

test('Выбор пары заранее знает, кто сменит форму',()=>{
  const team=(primary,change)=>({colors:{primary},change:{color:change}});
  assert.equal(changing([team('#f6d800','#1d4fb8'),team('#1b3f9c','#ffffff')]),-1);
  assert.equal(changing([team('#f6d800','#1d4fb8'),team('#f2cc10','#b01020')]),1,'обычно переодеваются гости');
  assert.equal(changing([team('#f6d800','#1d4fb8'),team('#f2cc10','#f3e27a')]),0,'если запасная гостей не лучше, меняют хозяева');
});
