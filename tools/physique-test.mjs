// Плечи по росту и сложению. Клипы без неподвижных дорожек.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const THREE=await import('three');
const {GLTFLoader}=await import('../vendor/jsm/loaders/GLTFLoader.js');
const {leanClips,setShoulders}=await import('../src/physique.js');
const {CONFIG}=await import('../src/config.js');
const data=readFileSync(new URL('../models/player.glb',import.meta.url));
const open=()=>new GLTFLoader().register(()=>({name:'geometry-only',loadTexture:async()=>null}))
  .parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.length),'');
const skeleton=root=>{
  const bones=[];
  root.traverse(o=>{if(o.isBone)bones.push(o);});
  return bones;
};

test('без неподвижных дорожек кости стоят там же на всех 34 клипах',async()=>{
  const full=await open(), lean=await open();
  const count=g=>g.animations.reduce((n,c)=>n+c.tracks.length,0);
  const before=count(lean);
  leanClips(lean);
  assert.equal(full.animations.length,34);
  assert.ok(count(lean)<before*.35,'осталось '+count(lean)+' из '+before);
  assert.deepEqual(lean.animations.map(c=>[c.name,c.duration]),full.animations.map(c=>[c.name,c.duration]));

  const a=skeleton(full.scene), b=skeleton(lean.scene);
  const one=new THREE.AnimationMixer(full.scene), two=new THREE.AnimationMixer(lean.scene);
  const p=new THREE.Vector3(), q=new THREE.Vector3();
  let worst=0;
  full.animations.forEach((clip,n)=>{
    const x=one.clipAction(clip).play(), y=two.clipAction(lean.animations[n]).play();
    for(let k=0;k<=12;k++) {
      one.setTime(clip.duration*k/12); two.setTime(clip.duration*k/12);
      full.scene.updateMatrixWorld(true); lean.scene.updateMatrixWorld(true);
      a.forEach((bone,i)=>{
        const d=bone.getWorldPosition(p).distanceTo(b[i].getWorldPosition(q));
        worst=Math.max(worst,d,.1*bone.quaternion.angleTo(b[i].quaternion));
      });
    }
    x.stop(); y.stop();
  });
  assert.ok(worst<.0002,'кость ушла на '+(worst*1000).toFixed(3)+' мм');
});

test('ширина плеч следует росту и сложению, рука сохраняет длину и направление',async()=>{
  const {scene:model}=await open();
  const bones=Object.fromEntries(skeleton(model).map(b=>[b.name.replace('mixamorig',''),b]));
  const rest=skeleton(model).map(b=>[b,b.position.clone(),b.quaternion.clone()]);
  const p=new THREE.Vector3(), q=new THREE.Vector3(), turn=new THREE.Quaternion(), S=CONFIG.player;
  const at=(name,v=p)=>bones[name].getWorldPosition(v);
  const measure=()=>{
    model.updateMatrixWorld(true);
    return ['Left','Right'].map(side=>({
      half:Math.abs(at(side+'Arm').x),
      length:at(side+'Arm').distanceTo(at(side+'Hand',q)),
      way:q.sub(p).normalize().clone(),
      height:at(side+'Arm').y,
      turn:bones[side+'Hand'].getWorldQuaternion(turn).normalize().clone(),
    }));
  };
  let slim;
  for(const [tall,wide] of [[1,.93],[1,1],[1.04,1.08],[.94,1]]) {
    for(const [b,place,q0] of rest){b.position.copy(place);b.quaternion.copy(q0);}
    model.scale.set(S.modelScale*tall*wide,S.modelScale*tall,S.modelScale*tall*wide);
    const before=measure();
    setShoulders(model,tall,wide);
    const after=measure(), want=S.shoulders.half*S.modelScale*tall*(1+S.shoulders.build*(wide-1));
    after.forEach((arm,i)=>{
      assert.ok(Math.abs(arm.half-want)<1e-5,'сустав в '+arm.half);
      assert.ok(arm.half<before[i].half*.92 && arm.height<before[i].height-.004,[arm.half,before[i].half,arm.height,before[i].height].join());
      // У широкого игрока поперечный масштаб слегка меняет длину наклонной кости.
      assert.ok(Math.abs(arm.length-before[i].length)<1e-4);
      assert.ok(arm.way.dot(before[i].way)>.99999 && Math.abs(arm.turn.dot(before[i].turn))>.99999);
    });
    assert.ok(Math.abs(after[0].half-after[1].half)<1e-6);
    if(tall===1 && wide<1)slim=after[0].half;
    else if(tall===1)assert.ok(after[0].half>slim*1.03);
  }
});
