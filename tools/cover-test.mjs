// Живая обложка без WebGL: настоящая камера, сначала скелет из трёх суставов,
// затем скелет и клип стойки из модели игры.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
  for(const side of ['Left','Right'])joint('mixamorig'+side+'Arm',hips,.4);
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
function stage(aspect,make=player) {
  const body=()=>({group:new THREE.Group()});
  const teams=[9,10].map((cover,t)=>({data:{cover},players:[1,9,10,4].map((n,i)=>make(n,t*4+i))}));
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
    ...['Hips','Neck','Head','LeftArm','RightArm'].flatMap(n=>flat(p.model.getObjectByName('mixamorig'+n)))]),
  crew:[m.officials.referee.body,...m.officials.lines.map(l=>l.body),m.changes.ref].map(b=>b.group.visible),
  time:m.replay.elapsed,camera:[camera.fov,...flat(camera)],
  tube:Object.values(crt.material.uniforms).map(u=>u.value),lens:CONFIG.render.lens,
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

// Ширина, высота и правый край колонки меню. На вертикальном экране меню снизу.
const screens=[[1920,1080,.385],[1366,768,.385],[1180,820,.385],[1024,768,.385],[844,390,.51],[667,375,.51],
  [2560,1080,.385],[820,1180,.95],[390,844,.95],[360,740,.95],[900,900,.95]];

test('Оба лица видны рядом с меню на любом экране и в любое время суток',()=>{
  for(const [w,h,column] of screens)for(const mode of Object.keys(CONFIG.cover.place)){
    const s=stage(w/h);
    for(let t=0;t<CONFIG.cover.drift.time;t+=1.7){
      s.cover.show(s.camera,s.look,t,s.crt,{mode},column);
      for(const {p} of s.cover.cast){
        const at=p.model.getObjectByName('mixamorigHead').getWorldPosition(new THREE.Vector3()).project(s.camera);
        const x=(at.x+1)/2,y=(1-at.y)/2,note=[w,h,mode,p.number,x.toFixed(2),y.toFixed(2)].join(' ');
        assert.ok(x>(w>h?column:0)+.04 && x<.95,note);
        assert.ok(y>.05 && y<(w>h?.4:.33),note);
      }
      s.cover.restore(s.camera,s.crt);
    }
  }
});

// Кости и клип idle из поставляемой модели. Сетка для проверки не нужна.
const glb=readFileSync(new URL('../models/player.glb',import.meta.url));
const end=20+glb.readUInt32LE(12),doc=JSON.parse(glb.toString('utf8',20,end));
function floats(index) {
  const a=doc.accessors[index],view=doc.bufferViews[a.bufferView];
  return new Float32Array(glb.buffer,glb.byteOffset+end+8+(view.byteOffset||0)+(a.byteOffset||0),
    a.count*{SCALAR:1,VEC3:3,VEC4:4}[a.type]);
}
const title=node=>node.name.replace(':','');
const idle=doc.animations.find(a=>a.name==='idle');
const clip=new THREE.AnimationClip('idle',-1,idle.channels.filter(c=>c.target.path!=='scale').map(({sampler,target})=>{
  const {input,output}=idle.samplers[sampler],spin=target.path==='rotation';
  return new (spin?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack)(
    title(doc.nodes[target.node])+(spin?'.quaternion':'.position'),[...floats(input)],[...floats(output)]);
}));
function footballer(number,i) {
  const grow=index=>{
    const data=doc.nodes[index],node=doc.skins[0].joints.includes(index)?new THREE.Bone():new THREE.Object3D();
    node.name=title(data);
    if(data.translation)node.position.fromArray(data.translation);
    if(data.rotation)node.quaternion.fromArray(data.rotation);
    if(data.scale)node.scale.fromArray(data.scale);
    for(const child of data.children||[])node.add(grow(child));
    return node;
  };
  const p=player(number,i);
  p.model.clear();
  for(const root of doc.scenes[doc.scene].nodes)p.model.add(grow(root));
  p.model.scale.set(1.04,1.03,1.04);
  return {...p,actions:{idle:{getClip:()=>clip}}};
}
const joints=['Head','LeftHand','RightHand','LeftToeBase','RightToeBase'];

test('Герои стоят на месте, не задевают друг друга и целиком входят в кадр',()=>{
  for(const [w,h,column] of screens){
    const s=stage(w/h,footballer),feet=[[],[]];
    for(let t=0;t<34;t+=.4){
      s.cover.show(s.camera,s.look,t,s.crt,{mode:'day'},column);
      const spots=s.cover.cast.map(({p})=>Object.fromEntries(joints.map(name=>
        [name,p.model.getObjectByName('mixamorig'+name).getWorldPosition(new THREE.Vector3())])));
      const x=v=>(v.clone().project(s.camera).x+1)/2,note=w+'x'+h+' t='+t.toFixed(1);
      const [a,b]=spots,palm=.09/(2*Math.tan(s.camera.fov*Math.PI/360)*w/h*s.camera.position.distanceTo(a.Head));
      for(const v of [a.RightHand,b.LeftHand])assert.ok(x(v)-palm>(w>h?column:0) && x(v)+palm<1,'рука вышла из кадра '+note);
      assert.ok(x(b.RightHand)-x(a.LeftHand)>(w>h?palm*2:0),'ближние руки сошлись '+note);
      for(const [i,spot] of spots.entries()){
        feet[i].push(spot.LeftToeBase,spot.RightToeBase);
        // Запястья рядом с бёдрами: не на весу и не внутри шорт.
        const {p}=s.cover.cast[i],hips=p.model.getObjectByName('mixamorigHips');
        for(const name of ['LeftHand','RightHand']){
          const gap=Math.abs(p.group.worldToLocal(spot[name].clone()).x-p.group.worldToLocal(hips.getWorldPosition(new THREE.Vector3())).x);
          assert.ok(gap>.24 && gap<.37,'рука от бедра '+gap.toFixed(2)+' '+note);
        }
      }
      s.cover.restore(s.camera,s.crt);
    }
    for(const list of feet)for(const side of [0,1]){
      const own=list.filter((v,i)=>i%2===side);
      for(const axis of 'xz'){
        const span=Math.max(...own.map(v=>v[axis]))-Math.min(...own.map(v=>v[axis]));
        assert.ok(span<.035,'стопа едет по газону '+span.toFixed(3));
      }
    }
  }
});

test('Герои смотрят в объектив и лишь изредка отводят взгляд',()=>{
  const s=stage(16/9,footballer),{glance}=CONFIG.cover;
  const ahead=new THREE.Vector3(),at=new THREE.Vector3(),q=new THREE.Quaternion();
  const away=[0,0],frames=Math.round(60/.25);
  for(let f=0;f<frames;f++){
    s.cover.show(s.camera,s.look,f*.25,s.crt,{mode:'day'});
    for(const [i,{p}] of s.cover.cast.entries()){
      const head=p.model.getObjectByName('mixamorigHead');
      head.getWorldPosition(at);
      head.getWorldQuaternion(q);
      ahead.set(0,0,1).applyQuaternion(q);
      const pitch=Math.asin(ahead.y),off=ahead.angleTo(at.subVectors(s.camera.position,at));
      assert.ok(Math.abs(pitch)<.16,'голова опущена или задрана '+pitch.toFixed(2));
      assert.ok(off<Math.abs(glance.side[i])+.16,'герой '+i+' отвернулся '+off.toFixed(2));
      if(off>.2)away[i]++;
    }
    s.cover.restore(s.camera,s.crt);
  }
  for(const n of away)assert.ok(n>8 && n<frames*.3,'в сторону '+n+' кадров из '+frames);
});

test('Второй герой зеркален первому',()=>{
  const s=stage(16/9,footballer),C=CONFIG.cover,own={heroes:C.heroes,phase:C.phase,pace:C.pace,first:C.glance.first,breath:C.stand.breath};
  Object.assign(C,{heroes:[[-1,0,0],[1,0,0]],phase:[.4,.4],pace:[1,1]});
  C.glance.first=[1e3,1e3];C.stand.breath=0;
  try {
    s.cover.show(s.camera,s.look,3.1,s.crt,{mode:'day'});
    const at=(i,name)=>s.cover.cast[i].p.model.getObjectByName('mixamorig'+name).getWorldPosition(new THREE.Vector3());
    for(const [a,b] of [['Hips','Hips'],['LeftHand','RightHand'],['RightHand','LeftHand'],['LeftToeBase','RightToeBase'],['RightForeArm','LeftForeArm']]){
      const one=at(0,a),two=at(1,b);
      assert.ok(Math.hypot(one.x+two.x,one.y-two.y,one.z-two.z)<.03,a+' и '+b);
    }
    s.cover.restore(s.camera,s.crt);
  } finally {
    Object.assign(C,{heroes:own.heroes,phase:own.phase,pace:own.pace});
    C.glance.first=own.first;C.stand.breath=own.breath;
  }
});

test('Выбор пары заранее знает, кто сменит форму',()=>{
  const team=(primary,change)=>({colors:{primary},change:{color:change}});
  assert.equal(changing([team('#f6d800','#1d4fb8'),team('#1b3f9c','#ffffff')]),-1);
  assert.equal(changing([team('#f6d800','#1d4fb8'),team('#f2cc10','#b01020')]),1,'обычно переодеваются гости');
  assert.equal(changing([team('#f6d800','#1d4fb8'),team('#f2cc10','#f3e27a')]),0,'если запасная гостей не лучше, меняют хозяева');
});
