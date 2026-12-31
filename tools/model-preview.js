// Стенд загружает самого участника матча. У него та же модель, одежда,
// шаг и волосы. По ?pose=run&t=.35 можно отдельно разобрать исходный клип.
// ?fit=1 вписывает в контрольный кадр даже лежащего вратаря.
import * as T from 'three';
import { CONFIG } from '../src/config.js';
import { groomKind } from '../src/hair-motion.js';
import { PACK } from '../src/pack.js';
import { Player } from '../src/player.js';
import { kitTextureWithNumber } from '../src/kitnum.js';
import { updateEyes, faceControls } from '../src/gaze.js';
import { chooseHead } from '../src/headshape.js';
import { faceTexture } from '../src/face.js';
import { dressPlayers } from '../src/sleeves.js';
import { updateCloth } from '../src/cloth.js';
import { BodyBlend } from '../src/frame-blend.js';
import { initRim, updateRim, rimRig } from '../src/rimlight.js';
import { lightRig } from '../src/stadium-light.js';
import { makePanel } from './gnm-panel.js?v=arena162';

const $ = id => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const clamp = T.MathUtils.clamp, rad = T.MathUtils.degToRad;
const dt = 1/60;
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(18,1,.03,180);
const vector = () => new T.Vector3();
const origin = vector(), aim = vector(), aux = vector();
const legFrame = new T.Box3();
const key = new T.DirectionalLight(0xfff7ef,2.25);
const bounce = new T.DirectionalLight(0xd7e6ff,.74);
const sky = new T.HemisphereLight(0xe5edff,0xc9bdb9,.79);
const edge = new T.DirectionalLight(0xd7e5ff,2.6);
const players = new Map();
const ball = {mesh:new T.Object3D(), vel:vector()};
const game = {
  ball, replay:{elapsed:0}, state:'intro', kickoffTeam:0,
  teams:[{players:[]}], allPlayers:[],
};
const cards = [];
let renderer, player, team = qs.get('team')==='away' ? 1 : 0;
let style = qs.get('kit') || 'winter';
let strip = qs.get('strip')==='studio' ? 'studio' : 'team';
let autoYaw=null;
let shot = qs.get('view') || (qs.has('gnm')?'face':'full');
let course=false,courseClock=0;
let between=null, fromTurn=0, fromRate=0;
const styles={tied:'Хвост',loose:'Распущенные',short:'Короткие',thin:'Под машинку',buzz:'Ёжик',afro:'Кудри',none:'Без волос'};
const examples=new Map();
const moods=['match','effort','press','goal','smile','regret'];
let mood=moods.includes(qs.get('expression')) ? qs.get('expression'):'match';
let cycleTime=0;
const faceCue={effort:0,focus:0,cheer:0,reaction:0};
let attention=null;
let rigPanel, useRig=false;
function rigMode(id) {
  useRig=id==='gnm';
  select('rig-mode',id);
  $('gnm-panel').hidden=!useRig;
  for(const key of ['moods','expression-label','cycle-label'])$(key).hidden=useRig;
  if(useRig) {
    chooseHead(player.faceMesh,0);
    rigPanel??=makePanel(play,()=>{
      // Учитываем уже применённую поправку ширины для телосложения игрока.
      const {morphTargetDictionary:keys,morphTargetInfluences:values}=player.faceMesh;
      const shape=Object.fromEntries(Object.entries(keys).map(([k,i])=>[k,values[i]]));
      return {shape,id:(player.team.side===-1?'away':'home')+'-'+player.look.number};
    });
    rigPanel.load(player.faceMesh);
  }
}
let yaw = rad(Number(qs.get('yaw') || (shot==='hair'?116:31))), elevation = 0, zoom=1;
let normalYaw=shot==='hair'?rad(31):yaw;
let playing = !qs.has('pose') && !qs.has('t');
let frame = clamp(Number(qs.get('t') || .35)||0,0,1), rate = 0, request=0;
let userTime=0, buffer=0, shadow;
const raw = () => $('clip').value!=='field';
function fault(e) {
  $('busy').textContent='Не удалось открыть просмотр';
  $('err').textContent=e?.stack || String(e);
  console.error(e);
}
function select(id,k) {
  for (const b of $(id).querySelectorAll('button')) {
    b.setAttribute('aria-pressed',String(b.dataset.id===String(k)));
  }
}
function pick(id,fn) {
  $(id).onclick=e=>{
    const hit=e.target.closest('button');
    if (hit && !hit.disabled) fn(hit.dataset.id);
  };
}

async function rebuild() {
  const token=++request;
  const slot=+$('who').value;
  const roster=PACK.teams[team];
  const selected=roster.squad[slot] || roster.bench[slot-roster.squad.length];
  // Игрок из заявки служит ключом. Запасной вратарь и первый номер
  // другой команды остаются разными моделями даже при совпадении слота.
  if (!players.has(selected)) {
    const p=Player.inKit(scene,roster,selected,!slot||selected.profile?.position==='GK');
    p.homeIdx=slot;
    p.group.visible=p.shadow.visible=false;
    p.team={match:game,side:team ? -1:1,opponents:[]};
    players.set(selected,p);
  }
  const p=players.get(selected);
  // Подбираем комплект и кожу параллельно загрузке модели. На первом
  // кадре даём печати номера закончиться, ограничивая ожидание на слабой сети.
  const sample=strip==='studio' && !p.isKeeper && PACK.textures.studio;
  const kit=kitTextureWithNumber(sample || p.kitTexture,p.look);
  const surface=faceTexture(p.look).userData.surface;
  await p.modelReady;
  await Promise.race([Promise.all([surface.ready,kit.userData.printed,p.hair?.textureReady]),new Promise(done=>setTimeout(done,460))]);
  if (!p.model || !p.kitMesh || !p.faceMesh) throw Error('Модель футболиста не загружена');
  if (request!==token) return;
  if (player) player.group.visible=false;
  player=p;
  player.group.visible=true;
  p.faceMesh.castShadow=p.faceMesh.receiveShadow=true;
  if(p.hair?.cap)p.hair.cap.castShadow=p.hair.cap.receiveShadow=true;
  if (qs.has('nomip')) {
    const tex=p.kitMesh.material.map;
    tex.generateMipmaps=false;
    tex.minFilter=T.NearestFilter;
    tex.needsUpdate=true;
  }
  if(qs.has('double')) p.model.traverse(o=>{if(o.isMesh) o.material.side=T.DoubleSide;});
  game.teams[0].players[9]=p;
  game.allPlayers=[p];
  p.scanTarget=vector();
  if ($('clip').options.length===1) {
    for(const name of Object.keys(p.actions).sort()) $('clip').add(new Option(name,name));
    const first=qs.get('pose');
    if(first && p.actions[first]) $('clip').value=first;
  }
  const look=p.look;
  const styleKey=p.hair?.motion?.kind||'none';
  $('hair-style').textContent=styles[styleKey];
  $('hair-physics').disabled=!p.hair?.comb;
  select('cuts',styleKey);
  $('num').textContent=look.number;
  $('name').textContent=look.name;
  $('height').textContent=look.height+' см';
  $('side').textContent=roster.name;
  // Показ модели не зависит от сети после загрузки GLB. Не меняем
  // подпись нового игрока при запоздалом ответе от прежнего.
  const skin=p.restFace.userData.surface;
  $('surface').disabled=!skin.print.value;
  $('surface-note').textContent=skin.print.value ? '' : 'Загружаем кожу…';
  skin.pigment.then(mapped=>{
    if(request!==token) return;
    $('surface').disabled=!mapped;
    $('surface-note').textContent=mapped ? '' : 'Базовая кожа';
  });
  $('busy').textContent='';
  dress();
  // На паузе сохраняем выбранную фазу шага и при входе по ссылке,
  // и при смене футболиста. Прогрев ткани сам продвигает фазу.
  resetPose(playing || raw() ? null : frame);
  window.__dbg={player:p,model:p.model,look,hair:p.hair,rig:p,game,render:draw};
}
function changeTeam(id,slot) {
  team=+id;
  select('teams',team);
  $('who').replaceChildren();
  const {squad,bench}=PACK.teams[team];
  for(const [label,people] of [['Стартовый состав',squad],['Запасные',bench]]){
    if(!people?.length)continue;
    const group=document.createElement('optgroup');
    group.label=label;
    $('who').append(group);
    for(const s of people)group.append(new Option(s.number+'   '+s.name,$('who').options.length));
  }
  $('who').selectedIndex=clamp(slot||0,0,$('who').options.length-1);
  return rebuild();
}
function dress(){
  if (!player) return;
  // На стенде меняем только карту формы. Состав и комплекты матча
  // остаются из пака, номер и фамилия печатаются его же шрифтом.
  $('strip').hidden=!PACK.textures.studio;
  const sample=strip==='studio' && !player.isKeeper && PACK.textures.studio;
  select('strip',sample ? 'studio':'team');
  $('strip').style.setProperty('--team',PACK.teams[team].colors.primary);
  for(const b of $('strip').children) b.disabled=player.isKeeper;
  const mat=player.kitMesh.material;
  mat.map=mat.emissiveMap=kitTextureWithNumber(sample || player.kitTexture,player.look);
  select('kit',player.isKeeper ? 'long':style);
  for (const b of $('kit').children) b.disabled=player.isKeeper;
  dressPlayers([player],style);
}

// Тот же набор мышц, что на поле. Здесь можно посмотреть отдельное
// выражение без разбега, в том числе на остановленной анимации.
function expression(h,snap=false) {
  if(shot!=='face') {
    faceCue.cheer=+$('cheer').checked;
    return;
  }
  if(useRig) {
    faceCue.effort=faceCue.focus=faceCue.reaction=faceCue.cheer=0;
    return;
  }
  const cycle=$('cycle').checked;
  if(cycle) {
    cycleTime=(cycleTime+h)%13;
    const state=cycleTime<2.3 || cycleTime>=12.2 ? 'match' :
      cycleTime<4.7 ? 'effort' : cycleTime<5.95 ? 'press' :
      cycleTime<6.53 ? 'match' : cycleTime<8.52 ? 'goal' :
      cycleTime<10.27 ? 'smile' : cycleTime<10.76 ? 'match':'regret';
    if(state!==mood) {
      mood=state;
      select('moods',mood);
    }
  }
  const blend=snap ? 1 : 1-Math.exp(-h*11.5);
  const effort=mood==='effort' || mood==='press' ? 1 : player.steps.effort;
  const goal=mood==='goal' || (!cycle && mood==='match' && $('cheer').checked);
  faceCue.effort+=(effort-faceCue.effort)*blend;
  faceCue.focus+=(+(mood==='press')-faceCue.focus)*blend;
  const reaction=mood==='regret' ? -1 : mood==='smile' || goal ? 1 : 0;
  faceCue.reaction+=(reaction-faceCue.reaction)*blend;
  faceCue.cheer+=(+goal-faceCue.cheer)*blend;
  if(!goal && faceCue.cheer<.002)faceCue.cheer=0;
}
// Взгляд переходит от партнёра к мячу раньше доворота головы.
// Длительность фиксаций разная, а на паузе часы остаются на том же кадре.
const marks=[[0,.32,.03],[1.32,-1.93,-.21],[2.41,-1.48,-.85],[2.96,.70,.23],
  [5.34,2.89,.18],[6.82,.91,-.24],[8.30,-.76,.41],[8.95,-2.29,.07],[11.23,.32,.03]];
function scan(p,h) {
  const t=game.replay.elapsed;
  const pos=p.group.position, target=p.scanTarget;
  if(shot!=='face') {
    const side=2.2*Math.sin(t*1.06),s=Math.sin(p.rot),c=Math.cos(p.rot);
    target.copy(pos).add(aux.set(10*s+side*c,1.69-rate*.129,10*c-side*s));
    return;
  }
  if(useRig){
    // Автоматический взгляд на партнёра не должен отворачивать лицо от камеры.
    target.set(pos.x,pos.y+1.69-rate*.129,pos.z+10);
    return;
  }
  const phase=p.restFace.userData.phase;
  const clock=(t+phase*4.3)%12.21;
  let i=marks.length-1;
  while(i && clock<marks[i][0])i--;
  const [start,x,y]=marks[i], prev=marks[i ? i-1 : marks.length-1];
  const k=T.MathUtils.smoothstep(clock-start,0,.083+.048*phase);
  const side=phase>.5 ? 1 : -1;
  const drop=Math.max(0,-faceCue.reaction)*2.1+faceCue.focus*1.37;
  target.set(pos.x+side*T.MathUtils.lerp(prev[1],x,k)*(1-.81*faceCue.focus),
    pos.y+1.69-rate*.129+T.MathUtils.lerp(prev[2],y,k)-drop,pos.z+10);
  if(attention) {
    const a=attention;
    a.t+=h;
    const weight=1-T.MathUtils.smoothstep(a.t,1.64,1.81);
    const shift=T.MathUtils.smoothstep(a.t,0,.094);
    aux.copy(a.from).lerp(a.to,shift).add(pos);
    target.lerp(aux,weight);
    if(!weight)attention=null;
  }
}
function directGaze(x,y){
  if(!player || shot!=='face') return;
  const from=player.scanTarget.clone().sub(player.group.position);
  const to=vector().set(7.4*x+.84*Math.sin(yaw),1.69+4.6*y,10);
  attention={from,to,t:playing ? 0:.1};
  scan(player,0);
}
// Имена, команды и позиции берём из загруженных составов.
function hairExamples(){
  for(const [side,roster] of PACK.teams.entries()){
    for(const [index,look] of roster.squad.entries()){
      const kind=groomKind(look);
      if(!['loose','tied','short','afro'].includes(kind)||examples.has(kind))continue;
      examples.set(kind,{side,index});
      const button=document.createElement('button');
      button.dataset.id=kind;
      button.textContent=styles[kind];
      button.style.setProperty('--colour',look.hairColor);
      button.title=look.number+' · '+look.name;
      $('cuts').append(button);
    }
  }
  $('cuts').hidden=!examples.size;
  pick('cuts',kind=>{
    const {side,index}=examples.get(kind);
    if(team!==side||+$('who').value!==index)changeTeam(side,index).catch(fault);
  });
}
function setCourse(active){
  // Если выключить маршрут посреди поворота, сохраняем текущий ракурс.
  if(course&&!active&&player)yaw-=.52*viewTurn();
  course=active;
  courseClock=0;
  $('course').setAttribute('aria-pressed',String(active));
  $('leg-state').textContent='';
  if(active){
    $('clip').value='field';
    $('cheer').checked=false;
    select('moves','course');
    autoYaw=null;
  }else speed($('spd').value,false);
}
// Короткая пробежка для съёмки. Задаём только желаемую скорость
// и направление. Корпус, взгляд и волосы реагируют в обычном шаге игрока.
function runCourse(h,p){
  const t=courseClock=(courseClock+h)%7.8;
  const speed=t<.55?0:t<2.18?8.2:t<2.81?5.3:t<4.08?8.2:t<4.65?4.3:t<5.81?7.9:0;
  const turn=t<2.18?0:t<4.08?1.26:t<6.47?-.93:0;
  p.group.rotation.y=p.rot=T.MathUtils.lerp(p.rot,turn,1-Math.exp(-9.6*h));
  return speed;
}
function courseReadout(){
  const t=courseClock;
  const label=t<.55?'Стойка':t<1.42?'Разгон':t<2.18?'Рывок':t<2.81?'Поворот':
    t<4.08?'Рывок':t<4.65?'Разворот':t<5.81?'Разгон':t<6.39?'Остановка':t<7.1?'Поворот':'Стойка';
  const value=rate.toFixed(1);
  if($('leg-state').textContent!==label)$('leg-state').textContent=label;
  if(+$('spd').value!==+value)$('spd').value=value;
  const text=value.replace('.',',')+' м/с';
  if($('pace').textContent!==text)$('pace').textContent=text;
}

function resetPose(phase=null) {
  if (!player) return;
  attention=null;
  player.endReplayPose();
  player.reset(0,0,0);
  player.scanTarget=vector();
  player.rot=player.group.rotation.y=0;
  player.guarding=false;
  player.cloth.reset();
  rate=course?0:+$('spd').value;
  if(course)courseClock=-40*dt;
  buffer=0;
  between=null;
  if(raw()) {
    // Прогреваем ткань до выбранного кадра без промотки самого просмотра.
    const pos=frame;
    frame=Math.max(0,pos-24*dt/player.actions[$('clip').value].getClip().duration);
    while(frame+dt/player.actions[$('clip').value].getClip().duration<pos-1e-6) step(dt);
    frame=pos;
    step(0);
  } else {
    for(let i=0;i<40;i++) step(dt);
    if(phase!==null){
      // При ручном выборе кадра восстанавливаем предыдущую долю шага,
      // чтобы не увидеть на новом колене складки от прежнего положения.
      player.locoPhase=(phase+8-40*dt*player.steps.hz*player.steps.move)%1;
      for(const leg of player.steps.limbs) leg.support?.reset();
      player.cloth.reset();
      for(let i=0;i<40;i++) step(dt);
      player.locoPhase=phase;
      step(0);
    }
  }
}
function step(h){
  const p=player, pos=p.group.position;
  game.replay.elapsed+=h;
  const speed=course?runCourse(h,p):+$('spd').value;
  if(!course&&p.rot){
    p.rot*=Math.exp(-h*9.6);
    if(Math.abs(p.rot)<.0001)p.rot=0;
    p.group.rotation.y=p.rot;
  }
  const before=rate;
  rate += clamp(speed-rate,-h*16,h*11);
  if(before>0 && rate===0) {
    for(const leg of p.steps.limbs) leg.support?.reset();
  }
  const s=Math.sin(p.rot),c=Math.cos(p.rot);
  p.vel.set(rate*s,0,rate*c);
  pos.addScaledVector(p.vel,h);
  // Игрок движется в мировых координатах. Так опорная нога, плечи
  // и воздух на разгоне ведут себя точно так же, как на стадионе.
  ball.mesh.position.copy(pos).add(aux.set(12*s,.11,12*c));
  expression(h);
  scan(p,h);
  if(p.cheer!==faceCue.cheer) p.setCheer(faceCue.cheer);
  if (raw()) {
    const name=$('clip').value;
    const dur=p.actions[name].getClip().duration;
    if(h) frame=(frame+h/dur)%1;
    p.setReplayPose(name,frame*dur);
    p.hair?.update(h);
    if(h) updateCloth(p,h);
  } else {
    game.state=rate<.12 ? 'intro':'play';
    p._updateAnim(h,rate);
    frame=p.locoPhase;
  }
}

// Свет стенда постоянен относительно камеры, как при предметной съёмке.
function studioLights(cam) {
  const night=$('night').checked;
  const portrait=cam===camera && (shot==='face'||shot==='hair');
  sky.intensity=portrait ? (night ? .59 : .70) : night ? .45 : .72;
  key.color.set(night ? 0xdce8ff : portrait ? 0xffedda : 0xfff8ef);
  key.intensity=portrait ? (night ? 2.55 : 2.97) : night ? 2.12 : 2.52;
  edge.intensity=portrait ? (night ? 4.67 : 4.96) : night ? 4.4 : 2.62;
  bounce.intensity=portrait ? (night ? .51 : .49) : night ? .41 : .54;
  player.faceMesh.material.emissiveIntensity=portrait ? (night ? .42 : .36) : 1;
  const place=(l,x,y,z)=>l.position.set(x,y,z).applyQuaternion(cam.quaternion);
  if(portrait)place(key,night ? -1.29 : -1.26,night ? .91 : .73,1.37);
  else place(key,-.92,1,1.15);
  if(portrait && !night)place(edge,1,.21,-.75);
  else place(edge,1,.48,portrait ? -1.42 : -1);
  place(bounce,.85,.15,.42);
  lightRig.uDay.value=night ? 0:1;
  lightRig.uFlood.value=night ? 1:0;
  lightRig.uRoof.value.set(-.6,.65,24,0);
  rimRig.uRimSun.value.w=.62;
  rimRig.uRimW.value[0]=1;
  updateRim(cam,night ? null:key.position);
  // Малая область тени следует за головой. Ресницы, нос и чёлка
  // остаются в ней и во время бега. На общем плане проход выключен.
  key.castShadow=portrait;
  if(portrait) {
    player.steps.head.getWorldPosition(key.target.position);
    key.target.position.y+=.046*player.model.scale.y;
    key.position.add(key.target.position);
  } else key.target.position.set(0,0,0);
}

function contactShadow() {
  const cv=document.createElement('canvas');
  cv.width=cv.height=128;
  const g=cv.getContext('2d'),fade=g.createRadialGradient(64,64,2,64,64,64);
  fade.addColorStop(0,'#111820');fade.addColorStop(.35,'#111820a8');fade.addColorStop(1,'#11182000');
  g.fillStyle=fade;g.fillRect(0,0,128,128);
  const map=new T.CanvasTexture(cv);
  const discs=[0,1,2].map(()=>{
    const plane=new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial({
      transparent:true,depthWrite:false,map}));
    plane.rotation.order='YXZ';
    plane.rotation.x=-Math.PI/2;
    scene.add(plane);
    return plane;
  });
  return (p,h)=>{
    discs[2].scale.set(1.66*h,1.02*h,1);
    discs[2].material.opacity=.15;
    discs[2].position.copy(p.group.position);
    p.steps.limbs.forEach((leg,k)=>{
      const foot=leg.foot.getWorldPosition(aux);
      const plane=discs[k], toe=leg.toe.getWorldPosition(plane.position);
      const air=clamp(toe.y/h-.02,0,.45);
      plane.rotation.y=Math.atan2(toe.x-foot.x,toe.z-foot.z);
      plane.position.lerp(foot,.43).setY(.002);
      plane.material.opacity=.42/(1+air*18);
      plane.scale.set((.22+.42*air)*h,(.53+.5*air)*h,1);
    });
  };
}

// Контрольные виды сохраняют прежний масштаб стенда. Горизонт лица
// берём от кости и в стойке, и в низком проходе с мячом.
function diagnostics() {
  const sc=clamp(Number(qs.get('scale'))||1,1,3);
  for(const [name,dist,y,fov,a,h] of [
    ['Лицо',.59,1.70,30,.1,420],['Затылок',.59,1.70,30,Math.PI+.3,420],
    ['Плечи',1.25,1.42,34,.55,420],['Рост',3.60,.95,34,.55,560],
    ['Спина',2.2,1.25,34,Math.PI+.25,560],['Заставка',2.94,.42,33,.75,560],
    ['Эфир',61,.95,33,.55,560],
  ]) {
    const div=document.createElement('div'),cap=document.createElement('span');
    const cv=document.createElement('canvas');
    div.className='cell';cap.className='cap';cap.textContent=name;
    cv.width=380*sc;cv.height=h*sc;
    div.append(cv,cap);$('views').append(div);
    cards.push({name,dist,y,fov,a,cv,ctx:cv.getContext('2d'),cam:new T.PerspectiveCamera(fov,380/h,.03,250)});
  }
}
function point(cam,angle,pitch,d) {
  cam.position.copy(aim).add(aux.set(Math.sin(angle)*Math.cos(pitch),
    Math.sin(pitch),Math.cos(angle)*Math.cos(pitch)).multiplyScalar(d));
  cam.lookAt(aim);
  cam.updateMatrixWorld();
  studioLights(cam);
  updateEyes(game,cam,shot==='face' ? faceCue:null);
  if(shot==='face' && useRig && cam===camera) {
    faceControls(player.faceMesh.material);
    rigPanel.paint(player.faceMesh,()=>renderer.render(scene,cam));
  } else renderer.render(scene,cam);
}
function panel() {
  const p=player,s=p.model.scale.y;
  const skin=p.restFace.userData.surface;
  for(const [id,map] of [['texFace',p.faceMesh.material.map],['texKit',p.kitMesh.material.map],
      ['texSkin',skin.print.value],['texIris',skin.irisMap.value]]){
    const cv=$(id),ctx=cv.getContext('2d');
    ctx.clearRect(0,0,cv.width,cv.height);
    cv.parentElement.hidden=!map;
    if(map)ctx.drawImage(map.image,0,0,cv.width,cv.height);
  }
  cards.forEach(({cv,ctx,cam,dist,a,y,name},i)=>{
    let d=s*dist;
    if(i<2) p.steps.head.getWorldPosition(aim).y+=s*.065;
    else aim.copy(origin).y+=s*y;
    if(qs.has('fit') && name==='Рост'){
      const box=new T.Box3().setFromObject(p.model,true);
      box.getCenter(aim);
      d=.54*box.getSize(aux).length()/Math.sin(Math.atan(Math.tan(rad(cam.fov*.5))*cam.aspect));
    }
    if (renderer.domElement.width!==cv.width || renderer.domElement.height!==cv.height)
      renderer.setSize(cv.width,cv.height,false);
    point(cam,a+yaw-.54,i===5?.16:.06,d);
    ctx.clearRect(0,0,cv.width,cv.height);
    ctx.drawImage(renderer.domElement,0,0);
  });
}
let nextPanel=0;
// Между шагами физики показываем ту же долю поворота, движения волос
// и формы, что в матче. На паузе и при сохранении снимка доля неизменна.
function viewTurn(){
  return between?T.MathUtils.lerp(fromTurn,player.rot,buffer/dt):player.rot;
}
function advance(){
  // Прогрев одежды вызывает step() и на паузе при смене игрока.
  // Запись мимики продвигаем только с реальными шагами просмотра.
  if(shot==='face' && useRig)rigPanel.step(dt);
  if(shot==='hair'){
    between??=new BodyBlend(player);
    between.capture();
    fromTurn=player.rot;
    fromRate=rate;
  }
  step(dt);
}
function draw(forcePanel=false){
  if(!player)return;
  try{
    between?.show(buffer/dt);
    const render=()=>drawPose(forcePanel,viewTurn(),between?T.MathUtils.lerp(fromRate,rate,buffer/dt):rate);
    if(useRig&&shot==='face')rigPanel.pose(player.steps.head,render);
    else render();
  }finally{between?.restore()}
}
function drawPose(forcePanel,turn,pace) {
  const p=player,h=p.model.scale.y;
  origin.copy(p.group.position);
  shadow(p,h);
  if(p.hair?.comb)p.hair.comb.enabled=shot!=='hair'||$('hair-physics').checked;
  if(course)courseReadout();
  expression(0,!playing);
  p.setCheer(faceCue.cheer);
  const skin=p.restFace.userData.surface;
  const strength=skin.tone.value.w;
  if(shot==='face' && !$('surface').checked)skin.tone.value.w=0;
  // Подмена только на время рисования. Сравниваются один шаг и одна
  // поза вплоть до кистей. Настоящая симуляция при этом продолжает идти.
  const f=p.cloth, compare=!$('cloth').checked;
  if(compare) { reference.set(f.pose); f.pose.fill(0); }
  try {
    // Дополнительные семь ракурсов нужны лишь для сверки. Частые
    // изменения размеров WebGL-буфера особенно дороги на планшете.
    if($('lab').open && (forcePanel || performance.now()>=nextPanel)) {
      panel();
      nextPanel=performance.now()+160;
    }
    const host=$('studio');
    const w=host.clientWidth, y=host.clientHeight;
    if (!w || !y) return;
    const ratio=Math.min(2,Math.max(1.35,devicePixelRatio),1920/Math.max(w,y));
    // На планшете повторное присвоение размера каждый кадр очищает
    // буфер холста, даже если ширина и высота не изменились.
    const rw=Math.round(w*ratio),rh=Math.round(y*ratio);
    if(renderer.domElement.width!==rw || renderer.domElement.height!==rh) renderer.setSize(rw,rh,false);
    camera.aspect=w/y;
    camera.fov=shot==='face'||shot==='hair' ? 16:18;
    camera.updateProjectionMatrix();
    const reach=clamp(pace/7,0,1);
    const mouth=shot==='face' && $('mouth').checked;
    let height, minAspect=.62;
    aim.copy(origin);
    if(mouth){
      // Кость головы размечена в сантиметрах. Точка между губами
      // движется с головой и при повороте из NPZ, и на бегу.
      p.steps.head.localToWorld(aim.set(0,-.12,9.35));
      height=.095;
      minAspect=1.19;
    } else if(shot==='face'){
      p.steps.head.getWorldPosition(aim).y+=h*.054;
      height=.356;
      minAspect=.84;
    } else if(shot==='hair'){
      // При сравнении на паузе точка съёмки не зависит от положения кончиков.
      const length=!!p.hair?.body;
      const offset=length?h*(.066+.027*reach):0;
      p.steps.head.getWorldPosition(aim);
      aim.x-=Math.sin(turn)*offset;
      aim.z-=Math.cos(turn)*offset;
      aim.y+=h*(length?.034:.087);
      height=length?.491:.351;
      minAspect=1.04;
    } else if(shot==='kit'){
      p.steps.hips.getWorldPosition(aim);
      aim.y+=h*.087;
      aim.z+=h*reach*.105;
      height=1.11;
      minAspect=.78;
    } else if(shot==='legs'){
      // При ударе через себя стопа бывает выше пояса. Учитываем
      // крайние точки обеих ног, включая носки бутс.
      legFrame.makeEmpty().expandByPoint(p.steps.hips.getWorldPosition(aux));
      for(const leg of p.steps.limbs) {
        legFrame.expandByPoint(leg.lower.getWorldPosition(aux));
        legFrame.expandByPoint(leg.foot.getWorldPosition(aux));
        legFrame.expandByPoint(leg.toe.getWorldPosition(aux));
      }
      legFrame.getCenter(aim);
      if(raw()) {
        height=Math.max(1.32,(legFrame.max.y-legFrame.min.y)/h+.48);
        minAspect=1.78/height;
      } else {
        // Высота и масштаб постоянны на всём шаге, даже при смене опоры.
        aim.lerp(origin,.52);
        aim.z+=h*.042;
        aim.y=origin.y+h*(.495+.012*reach);
        height=1.21+.084*reach;
        minAspect=.7+.31*T.MathUtils.smoothstep(pace,0,1.5)+.27*reach;
      }
    } else if (shot==='boots') {
      aim.y+=h*(.207+.063*reach);
      aim.z+=h*.086;
      height=.59+.23*reach;
      minAspect=1.04;
    } else {
      aim.y+=h*.921;
      height=2.14;
    }
    const d=height*h/(2*Math.tan(rad(camera.fov*.5))) * Math.max(1,minAspect/camera.aspect)/zoom;
    point(camera,yaw+turn*(course?.48:1),elevation+(shot==='boots'?.21:shot==='hair'?.065:.022),d);
    $('t').value=frame;
    $('tval').value=Number(frame).toFixed(2);
  } finally {
    skin.tone.value.w=strength;
    if(compare) f.pose.set(reference);
  }
}

function play(ok) {
  playing=ok;
  $('play').setAttribute('aria-pressed',String(playing));
  $('play').textContent=playing?'Пауза':'Движение';
}
function speed(value,field=true) {
  if(field&&course)setCourse(false);
  $('spd').value=value;
  select('moves',$('spd').value);
  $('pace').textContent=Number($('spd').value).toFixed(1).replace('.',',')+' м/с';
  if(!field)return;
  if(raw()) { $('clip').value='field';resetPose(); }
  if (player && +value && shot!=='face' && shot!=='hair' && Math.abs(Math.sin(yaw))<.8 && !$('spin').checked) {
    const pivot=Math.round(yaw/Math.PI)*Math.PI;
    autoYaw=pivot+Math.sign(yaw-pivot || 1)*rad(62);
  }
  play(true);
}
function view(id) {
  if(id==='hair'&&shot!=='hair'){
    normalYaw=yaw;
    yaw=rad(116);autoYaw=null;
  }
  if(id!=='hair'&&shot==='hair'){
    if(course){
      setCourse(false);
      speed(0,false);
    }
    yaw=normalYaw;
    between=null;
    if(player?.rot)resetPose();
  }
  if(id==='face' && shot!=='face' && !$('cycle').checked) {
    if($('cheer').checked)mood='goal';
    else if(mood==='goal')mood='match';
  }
  $('studio').dataset.shot=shot=id;
  attention=null;
  if(player)scan(player,0);
  select('moods',mood);
  if(player)expression(0,true);
  select('shots',shot);
  elevation=0;zoom=1;
}
function interact() {
  const cv=renderer.domElement;
  const fingers=new Map();
  let press=null;
  const distance=()=>{
    const [a,b]=fingers.values();
    return b ? Math.hypot(a.x-b.x,a.y-b.y):0;
  };
  cv.onpointerdown=e=>{
    cv.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,e);
    press=fingers.size===1 && e.button===0 && shot==='face' && !useRig ? e : null;
    $('spin').checked=false;
    autoYaw=null;
  };
  cv.onpointermove=e=>{
    const old=fingers.get(e.pointerId);
    if(!old)return;
    if(press && Math.hypot(e.x-press.x,e.y-press.y)<6) return;
    press=null;
    const before=distance();
    fingers.set(e.pointerId,e);
    if(fingers.size===1) {
      yaw-=(e.x-old.x)*5.8/cv.clientWidth;
      elevation=clamp(elevation+(e.y-old.y)*1.85/cv.clientHeight,-.4,.65);
    } else if (before>1) zoom=clamp(zoom*distance()/before,.65,2.5);
  };
  cv.onpointerup=e=>{
    if(press?.pointerId===e.pointerId && Math.hypot(e.x-press.x,e.y-press.y)<6){
      const box=cv.getBoundingClientRect();
      directGaze(clamp(2*(e.x-box.left)/box.width-1,-1,1),clamp(1-2*(e.y-box.top)/box.height,-1,1));
    }
    press=null;
    fingers.delete(e.pointerId);
  };
  cv.onpointercancel=cv.onlostpointercapture=e=>{
    if(press?.pointerId===e.pointerId)press=null;
    fingers.delete(e.pointerId);
  };
  cv.onwheel=e=>{e.preventDefault();zoom=clamp(zoom*Math.exp(-e.deltaY*.0015),.65,2.5);};
  cv.ondblclick=()=>{autoYaw=null;yaw=rad(shot==='hair'?116:shot==='face'&&$('mouth').checked?0:31);view(shot);};
  cv.tabIndex=0;
  cv.setAttribute('aria-label','Футболист. Стрелки поворачивают камеру, пробел останавливает движение. В режиме «Лицо» удерживай Shift со стрелкой, чтобы направить взгляд');
  cv.onkeydown=e=>{
    if(e.shiftKey && shot==='face' && !useRig && e.key.startsWith('Arrow')) {
      directGaze(.76*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),
        .78*((e.key==='ArrowUp')-(e.key==='ArrowDown')));
    }
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight') {
      autoYaw=null;
      yaw+=(e.key==='ArrowLeft'?-1:1)*.15;
    }
    else if(e.key===' ')play(!playing);
    else return;
    e.preventDefault();
  };
}

function save(sheet=false) {
  draw(sheet);
  const c=document.createElement('canvas'),g=c.getContext('2d');
  const images=sheet ? cards.map(card=>card.cv):[renderer.domElement];
  c.width=images.reduce((n,x)=>n+x.width,0);
  c.height=Math.max(...images.map(x=>x.height));
  g.fillStyle=$('night').checked?'#142635':'#d5d6d5';
  g.fillRect(0,0,c.width,c.height);
  let x=0;
  for (const image of images){g.drawImage(image,x,0);x+=image.width;}
  const link=document.createElement('a');
  link.download=player.look.name+'-'+(sheet?'ракурсы':shot==='face'&&$('mouth').checked?'mouth':shot)+'.png';
  link.href=c.toDataURL();
  link.click();
}
function tick(now){
  const elapsed=Math.min(.1,Math.max(0,(now-userTime)/1000));
  userTime=now;
  if (playing) {
    const slow=shot==='hair'&&$('hair-slow').checked;
    buffer+=elapsed/(slow?3:1);
    while(buffer>=dt){advance();buffer-=dt;}
  }
  if($('spin').checked) { autoYaw=null; yaw+=elapsed*.64; }
  else if (autoYaw!==null) {
    yaw+=(autoYaw-yaw)*(1-Math.exp(-elapsed*5));
    if(Math.abs(autoYaw-yaw)<.0004) autoYaw=null;
  }
  draw();
  requestAnimationFrame(tick);
}
let reference;
async function main(){
  if (!PACK.teams) throw Error('Не удалось прочесть составы');
  if (qs.get('from')==='album' && history.length===1) {
    const back=$('match');
    back.textContent='К альбому ↩';
    back.onclick=e=>{
      e.preventDefault();
      // Альбом остаётся на том же игроке в исходной вкладке.
      window.close();
      back.onclick=null;
      back.textContent='К матчу ↗';
    };
  }
  renderer=new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-.236,right:.236,top:.236,bottom:-.236,near:.64,far:3.35});
  key.shadow.camera.updateProjectionMatrix();
  Object.assign(key.shadow,{intensity:.76,radius:4.3,bias:-.00024,normalBias:.0012});
  $('studio').append(renderer.domElement);
  initRim();
  scene.add(key,key.target,bounce,sky,edge);
  shadow=contactShadow();
  diagnostics();
  interact();
  PACK.teams.forEach((t,i)=>{
    const button=document.createElement('button');
    button.textContent=t.name;
    button.dataset.id=i;
    button.style.setProperty('--team',t.colors.primary);
    $('teams').append(button);
  });
  $('cloth').checked=!qs.has('nocloth');
  $('cycle').checked=qs.get('expression')==='cycle';
  $('cheer').checked=mood==='goal';
  $('mouth').checked=qs.get('detail')==='mouth';
  $('mouth').onchange=()=>{zoom=1;};
  $('surface').checked=!qs.has('base');
  $('spin').checked=qs.has('spin');
  $('night').checked=qs.get('light')==='night';
  $('night').onchange=()=>$('studio').classList.toggle('night',$('night').checked);
  $('night').onchange();
  $('lab').open=qs.has('pose') || qs.has('fit') || qs.has('lab');
  hairExamples();
  // На стенде погода действует на те же материалы и шаг физики, что в игре.
  // На паузе меняется только вид. Следующий такт уже учитывает вес воды.
  const wet=$('hair-wet');
  wet.checked=qs.get('weather')==='rain';
  wet.onchange=()=>{
    CONFIG.weather.wet=wet.checked;
    lightRig.uWet.value=wet.checked?1:0;
  };
  wet.onchange();
  $('hair-slow').checked=qs.get('slow')==='1';
  $('hair-physics').checked=qs.get('physics')!=='0';
  play(playing);
  speed(qs.get('speed')||0,false);
  view(shot);
  const entry=shot==='hair' && !qs.has('i') && !qs.has('team') && examples.get('tied');
  if(shot==='hair' && !qs.has('pose') && !qs.has('t') && !qs.has('speed') && qs.get('demo')!=='0')
    setCourse(true);
  await changeTeam(entry?entry.side:team,entry?entry.index:Number(qs.get('i')||9));
  reference=new Float32Array(player.cloth.pose.length);
  pick('teams',n=>changeTeam(n,+$('who').value).catch(fault));
  $('who').onchange=()=>rebuild().catch(fault);
  pick('strip',id=>{strip=id;dress();});
  pick('kit',k=>{style=k;dress();});
  pick('moves',v=>speed(v));
  pick('shots',view);
  pick('rig-mode',rigMode);
  if(qs.get('gnm')==='1')rigMode('gnm');
  $('course').onclick=()=>{
    setCourse(!course);
    if(course){resetPose();play(true)}
  };
  $('hair-step').onclick=()=>{
    play(false);
    // После ручного выбора позы предыдущего шага ещё нет.
    if(between)advance();
    else step(dt);
    draw();
  };
  pick('moods',id=>{
    $('cycle').checked=false;
    mood=id;
    $('cheer').checked=id==='goal';
    select('moods',id);
    expression(0,!playing);
  });
  $('cycle').onchange=()=>{
    if($('cycle').checked) {
      cycleTime=0;
      $('cheer').checked=false;
      play(true);
    } else $('cheer').checked=mood==='goal';
    expression(0);
  };
  $('spd').oninput=()=>speed($('spd').value);
  $('clip').onchange=()=>{if(course)setCourse(false);frame=0;resetPose();play(true);};
  $('t').oninput=()=>{
    if(course)setCourse(false);
    play(false);
    frame=+$('t').value;
    resetPose(raw()?null:frame);
  };
  $('play').onclick=()=>play(!playing);
  $('shot').onclick=()=>save();
  $('sheet').onclick=()=>save(true);
  userTime=performance.now();
  requestAnimationFrame(tick);
}
main().catch(fault);
