// Афиша стартового экрана. Съёмка из чистого пака в отдельной вкладке игры.
// Модели, позы, лица и форма взяты из матча. На обложке только готовые WebP.
// Открыть ?pack=retro-legends&kit=short&light=night и подождать «Матч готов».
// await Promise.all(DBG.match.allPlayers.map(p=>p.portraitReady))
// const art=await import('./tools/poster.js')
// art.posters(0), art.posters(1), art.leather(), art.stands() дают адреса
// с данными home.webp, away.webp, matchball.webp и arena.webp соответственно.
import * as T from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {eyeShader} from '../src/gaze.js';
import {chooseHead} from '../src/headshape.js';
import {chooseBody} from '../src/sleeves.js';
import {featuredPlayer} from '../src/telecast.js';

function portrait(side,clip,phase,yaw,tilt=.16) {
  const {match,PACK}=window.DBG;
  if(PACK.id!=='retro-legends')throw Error('Для афиши нужен публичный пак');
  const team=match.teams[side];
  const player=team.players[team.data.squad.indexOf(featuredPlayer(team.data))];
  const model=clone(player.model);
  const studio=new T.Scene();
  const mixer=new T.AnimationMixer(model);
  const action=player.actions[clip].getClip();
  mixer.clipAction(action).play();
  mixer.update(action.duration*phase);
  model.rotation.order='ZXY';
  model.rotation.z=tilt;
  model.rotation.x=.19;
  model.rotation.y=yaw;
  model.updateMatrixWorld(true);
  const hips=model.getObjectByName('mixamorigHips');
  const head=model.getObjectByName('mixamorigHead');
  head.rotateX(.029);
  head.rotateY(side?-.075:-.125);
  head.rotateZ(-.105);
  const aim=hips.getWorldPosition(new T.Vector3());
  const focus=head.getWorldPosition(new T.Vector3());
  studio.add(model,new T.HemisphereLight(0xc5ddff,0x617ec2,1.15));
  for(const [x,y,z,color,power] of [
    [-2,1.45,1.8,0xffedd4,4.45], [2,.45,1,0x779cff,.55],
    [1.84,1.55,-1.4,0x94ddff,7.3],[-1,.33,-1.6,0xffba5c,4.2],[0,-.42,.85,0xffbf99,.43],
  ]) {
    const lamp=new T.DirectionalLight(color,power);
    lamp.position.set(x,y,z);
    studio.add(lamp);
  }
  model.traverse(o=>{
    if(!o.isMesh)return;
    const m=o.material;
    chooseBody(o,1);
    if(['filaments','fringe'].includes(m.name))o.visible=false;
    if(player.hair?.cuts && o.geometry===player.hair.cuts.far)o.geometry=player.hair.cuts.near;
    const face=m.name==='head';
    o.material=new T.MeshLambertMaterial({
      map:face?player.restFace:m.map,color:m.color,vertexColors:m.vertexColors,
      side:m.side,alphaTest:m.alphaTest,
    });
    if(face) {
      chooseHead(o,1);
      const data=o.material.userData;
      data.gaze=new T.Vector3(-.15,-.15,0);
      data.expression=new T.Vector3(0,.12,0);
      data.action=new T.Vector4(0,.02,0,.15);
      data.muscles=new T.Vector4(.52,0,.08,0);
    }
    o.material.customProgramCacheKey=()=>m.name;
    o.material.onBeforeCompile=function(shader){
      if(face)eyeShader(shader,this);
      if(m.name==='skin') shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        float x=abs(position.x);
        transformed-=normal*.009*smoothstep(.21,.32,x)*(1.-smoothstep(.41,.48,x));`);
      shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
        float edge=pow(1.-max(0.,dot(normalize(vViewPosition),normal)),3.3);
        float fromTop=smoothstep(-.4,.34,normal.y+.42*normal.x);
        outgoingLight+=edge*mix(vec3(.035,.069,.32),vec3(.67,1.23,2.7),fromTop);
        #include <opaque_fragment>`);
    };
  });
  return {studio,model,focus,aim};
}
function shoot(args,w,h,zoom) {
  const {studio,model,focus,aim}=portrait(...args);
  const camera=new T.PerspectiveCamera(25,w/h,.05,12);
  const y=focus.y+.384-zoom/2;
  camera.position.set(aim.x,y+.2,aim.z+zoom/(2*Math.tan(camera.fov*Math.PI/360)));
  camera.lookAt(aim.x,y,aim.z);
  return photo(studio,camera,model,w,h);
}
function photo(studio,camera,model,w,h) {
  const {renderer}=window.DBG;
  const target=new T.WebGLRenderTarget(w,h,{colorSpace:T.SRGBColorSpace,samples:4});
  const save=renderer.getRenderTarget(),clear=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
  const pixels=new Uint8Array(w*h*4);
  try {
    renderer.setClearColor(0x0a193f,0);
    renderer.setRenderTarget(target);
    renderer.render(studio,camera);
    renderer.readRenderTargetPixels(target,0,0,w,h,pixels);
  } finally {
    renderer.setRenderTarget(save);
    renderer.setClearColor(clear,alpha);
    target.dispose();
    model.traverse(o=>{if(o.isMesh){o.material.dispose();o.skeleton?.dispose()}});
  }
  const raw=document.createElement('canvas');
  raw.width=w;raw.height=h;
  raw.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer),w,h),0,0);
  const canvas=raw.cloneNode(),g=canvas.getContext('2d');
  g.translate(0,h);g.scale(1,-1);g.drawImage(raw,0,0);
  return canvas;
}
export function posters(side) {
  const pose=side?[1,'sprint',.554,-.54,.092]:[0,'sprint',.273,-.265,.139];
  return shoot(pose,1350,1300,1.40).toDataURL('image/webp',.941);
}

// Низкая точка съёмки на поле. Зрители и мачты той же арены видны за игроками.
export function stands() {
  const {renderer,scene,match}=window.DBG;
  const camera=new T.PerspectiveCamera(41,1.85,.3,400);
  camera.position.set(3,1,18);camera.lookAt(34,33,-61);
  camera.rotateZ(.125);
  const d=scene.userData;
  d.light.update(0,match);
  d.supporters.update(camera,match,0,900);
  d.grass.update(camera,900,match);
  const saved=renderer.getSize(new T.Vector2());
  try {
    renderer.setSize(1443,780,false);
    renderer.render(scene,camera);
    return renderer.domElement.toDataURL('image/webp',.76);
  } finally {renderer.setSize(saved.x,saved.y,false)}
}

export function leather() {
  const {ball,CONFIG}=window.DBG;
  const studio=new T.Scene(),obj=ball.mesh.clone(false);
  obj.material=ball.mesh.material.clone();
  obj.position.set(0,0,0);
  obj.rotation.set(.56,.14,-.32);
  obj.material.bumpScale=.0019;
  obj.material.emissive.setScalar(.015);
  const camera=new T.PerspectiveCamera(21,1,.05,3);
  camera.position.z=CONFIG.ball.radius*5.72;
  const key=new T.DirectionalLight(0xffedcf,4.2);
  key.position.set(-2,2,1.6);
  const rim=new T.DirectionalLight(0x6ad6ff,8.52);
  rim.position.set(1,1,-1.2);
  studio.add(obj,key,rim,new T.HemisphereLight(0x8faaff,0x5774cf,.83));
  return photo(studio,camera,obj,554,554).toDataURL('image/webp',.92);
}
