// До свистка в отдельной вкладке после загрузки моделей.
// await (await import('./tools/sun-test.js')).checkSun(DBG)
import { sunRig } from '../src/canopy.js';
import { waterRig } from '../src/wet-grass.js';
import { updateRim } from '../src/rimlight.js';
import { updateEyes } from '../src/gaze.js';

export async function checkSun(game=window.DBG) {
  const {renderer,scene,camera,crt,match,ball,CONFIG:C}=game;
  if(match.state!=='intro'||match.allPlayers.some(p=>!p.steps))throw Error('Нужна обложка с загруженными игроками');
  const roofs=await (await fetch(new URL('../data/stadiums.json',import.meta.url))).json();
  const d=scene.userData,L=d.light,gl=renderer.getContext();
  const saved={mode:L.mode,sky:L.skyMode,shade:sunRig.uRoof.value.w,auto:crt.iris.auto,
    roof:document.getElementById('set-roof').value,weather:C.weather.mode,ping:crt.ping};
  const cam=camera.clone(), checks=[];
  function ok(v,name) { if(!v)throw Error(name); checks.push(name); }
  const draw=(id,seconds,sky='clear',rewind=false)=>{
    L.select(id);
    L.skyMode=sky;
    // Проверка не трогает кольцо матча. Во время показа часов записи
    // «прямой эфир» в этой пробе находится на семьдесят секунд впереди.
    L.update(0,{state:'play',fixture:{started:9},replay:{
      elapsed:seconds+9+(rewind?70:0),playing:rewind,playTime:seconds+9,
    }});
    cam.updateMatrixWorld();
    updateRim(cam,L.sun);
    updateEyes(match,cam);
    d.grass.update(cam,crt.height,match);
    ball.forCamera(cam,crt.height);
    ball.updateShadow(L.sun);
    d.shadows.update(L.weights,cam,L.sun,ball);
    crt.ping=0;
    crt.cut();
    crt.render(scene,cam,1);
    if(gl.getError())throw Error('Ошибка WebGL при смене света');
  };
  const read=()=>{
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const crop=Math.floor(h*.62),a=new Uint8Array(w*crop*4);
    gl.readPixels(0,Math.floor(h*.08),w,crop,gl.RGBA,gl.UNSIGNED_BYTE,a);
    return a;
  };
  const delta=(a,b,limit=6)=>{
    let n=0;
    for(let i=1;i<a.length;i+=4) n+=Math.abs(a[i]-b[i])>limit;
    return 4*n/a.length;
  };
  const memory=()=>[renderer.info.programs.length,renderer.info.memory.geometries,renderer.info.memory.textures].join('/');
  const duration=60*C.match.realMinutes;
  const model=match.teams[0].players[9];
  try {
    C.weather.wet=false;
    cam.position.set(0,21,49);
    cam.lookAt(0,1,0);
    cam.fov=30;
    cam.updateProjectionMatrix();
    L.setShade(1);
    d.setRoof(roofs.arc);
    // Одна и та же камера смотрит на фланг в тени. Меняем только
    // замер. Базовый свет стадиона и ручная яркость ТВ должны совпасть.
    cam.lookAt(0,2,26);
    const u=crt.material.uniforms, manual=u.uGain.value;
    crt.iris.auto=false;
    draw('day',0);
    const fixed=read(),base=L.exposure;
    ok(u.uIris.value===base,'Без адаптации камера сохраняет свет стадиона');
    crt.iris.auto=true;
    draw('day',0);
    const flank=read(),gain=u.uIris.value/base;
    ok(gain>1.18 && gain<=2**C.render.iris.lift+.0001 && delta(fixed,flank)>.22 &&
      L.exposure===base && u.uGain.value===manual,'На фланге в тени открывается только диафрагма');
    L.setShade(0);
    draw('day',0);
    ok(u.uIris.value===base,'С открытым небом камера возвращается к исходному свету');
    L.setShade(1);
    draw('night',0);
    ok(u.uIris.value===L.exposure,'Ночью автоматика не усиливает прожекторы');
    draw('day',0,'clear',true);
    ok(delta(flank,read(),2)<.0001 && d.pitchTexture.userData.optics.uShutter.value.z===0,
      'Перемотка не наследует яркость и панораму другого плана');
    cam.lookAt(0,1,0);
    draw('evening',0);
    const evening=read(),arc=d.canopy.geometry;
    ok(d.bowl.roof.geometry===arc && d.bowl.photo.children.length>9,'Крыша, трибуны и мачты присутствуют на карте теней');
    draw('evening',.37*duration);
    ok(delta(evening,read())>.12,'Тень перемещается при неизменной камере');
    draw('evening',0,'clear',true);
    ok(delta(evening,read(),2)<.0001,'Перемотка возвращает тень на прежнее место');
    draw('evening',duration,'fixed');
    ok(delta(evening,read(),2)<.0001,'При постоянном свете вечер длится весь матч');
    const rainMask=sunRig.uCanopy.value;
    d.setRoof(roofs.stand);
    draw('evening',0);
    ok(d.canopy.geometry!==arc && d.bowl.roof.geometry===d.canopy.geometry &&
      rainMask!==sunRig.uCanopy.value,'Кровля заменяется вместе с проекцией и укрытием от дождя');
    ok(delta(evening,read())>.085,'У двух крыш различимы тени с рабочей камеры');
    draw('day',31,'variable');
    const shade=read();
    draw('day',31,'clear');
    ok(delta(shade,read())>.16,'Промежутки между облаками меняют рисунок газона');
    draw('day',31,'variable',true);
    ok(delta(shade,read(),2)<.0001,'Облака приходят в те же места при повторе');
    draw('morning',0);
    const morning=read();
    draw('morning',0,'overcast');
    ok(delta(morning,read())>.12 && L.state.sun<.1,'Низкое солнце смягчается при сплошной облачности');
    draw('evening',duration*.62);
    ok(L.flood>0 && L.flood<1 && L.sun && L.state.sun>0 && L.lamps.every(l=>l.intensity>0),
       'В сумерках одновременно светят солнце и четыре мачты');
    draw('evening',duration);
    ok(!L.sun && !d.shadows.solar.mesh.visible && L.flood===1,'Ночь наступает без смены настройки');
    const cycle=()=>{
      for(const roof of [roofs.stand,roofs.arc]) {
        d.setRoof(roof);
        draw('morning',0);
        draw('night',0);
      }
      return memory();
    };
    const warm=cycle();
    ok(warm===cycle(),'Смена стадиона не накапливает программы, текстуры и геометрию');
    const head=model._headBoneLook.getWorldPosition(cam.position.clone());
    cam.position.copy(head);
    cam.position.x+=1.65*Math.sin(model.rot-.81);
    cam.position.z+=1.65*Math.cos(model.rot-.81);
    cam.lookAt(head);
    cam.fov=26;
    cam.updateProjectionMatrix();
    const last=duration*.88;
    draw('evening',last-.01);
    const near=read();
    draw('evening',last+.01);
    ok(delta(near,read(),3)<.003,'Плечи и лицо без скачка при полном переходе на мачты');
    C.weather.wet=true;
    // На мокром мяче блик мачты не должен включиться одним кадром,
    // когда направленный источник окончательно уступит место лампам.
    cam.position.copy(ball.mesh.position);
    cam.position.y+=.17;
    cam.position.x+=.37;
    cam.position.z+=.61;
    cam.near=.04;
    cam.lookAt(ball.mesh.position);
    cam.updateProjectionMatrix();
    draw('evening',last-.01);
    const leather=read();
    draw('evening',last+.01);
    const jump=delta(leather,read(),3);
    ok(jump<.003,'Отражение ламп на мяче без скачка в конце сумерек, доля изменившихся пикселей '+jump);
    cam.near=camera.near;
    cam.position.set(37,1.45,4);
    cam.lookAt(51,1.3,0);
    cam.fov=48;
    cam.updateProjectionMatrix();
    draw('evening',0);
    const wet=d.shadows.water;
    ok(waterRig.uMirrorGain.value===1 && wet.mesh.count>200 &&
      wet.mesh.count<=wet.mesh.instanceMatrix.count,'В воде отражаются позы и мяч, хватает места на всех');
    const goal=scene.getObjectByName('goal-frame');
    const boards=scene.getObjectByName('pitch-boards');
    ok(wet.scene.children.includes(goal) && wet.scene.children.includes(boards) &&
      wet.scene.children.includes(d.canopy) && wet.scene.children.some(o=>o.name==='net-back'),
      'В отражении те же ворота, сетка, щиты и навес, что и на поле');
    ok(wet.scene.children.includes(match.teams[1].players[0].group) &&
      wet.scene.children.includes(ball.mesh) && !wet.scene.children.includes(d.grass.mesh),
      'У ворот видна настоящая фигура вратаря, мяч и форма без дублирования травы');
    const world=cam.position.clone().set(51.83,1.47,.69);
    const actual=world.clone().project(wet.camera);
    world.y*=-1;
    const expected=world.project(cam);
    ok(Math.hypot(actual.x-expected.x,actual.y+expected.y)<.00001,
      'Положение отражения совпадает с проекцией по другую сторону газона');
    ok(wet.camera.position.y===-cam.position.y && goal.parent===scene &&
      ball.mesh.parent===ball.mount && !wet.scene.matrixWorldAutoUpdate,
      'Зеркальный вид не меняет матрицы, иерархию и камеру матча');
    const image=new Uint8Array(wet.target.width*wet.target.height*4);
    renderer.readRenderTargetPixels(wet.target,0,0,wet.target.width,wet.target.height,image);
    const advertised=new Uint8Array(image.length);
    const signs=wet.scene.children.filter(o=>o.name==='pitch-boards' && o.visible);
    try {
      for(const sign of signs)sign.visible=false;
      draw('evening',0);
      renderer.readRenderTargetPixels(wet.target,0,0,wet.target.width,wet.target.height,advertised);
      ok(delta(image,advertised)>.004,'В отражении видна именно живая реклама у ворот');
    } finally {
      for(const sign of signs)sign.visible=true;
    }
    const rain=d.rain;
    rain.set(true);
    try {
      rain.reset();
      rain.mark(6,{x:43.1,z:1.05},2,4,.78,.15);
      rain.mark(6,{x:-41,z:-1},2,4,.78,.15);
      rain.update(cam,crt.height,6.14,null);
      draw('evening',.14);
      const ring=waterRig.uWaves.value[0].clone();
      ok(waterRig.uWaveCount.value===1 && Math.abs(ring.x-43.1)<.001 && Math.abs(ring.z-.14)<.001,
        'Волна начинается с касания, дальние брызги вне зоны крупного плана');
      rain.update(cam,crt.height,7,null);
      draw('evening',1);
      ok(!waterRig.uWaveCount.value,'Волна затухает');
      rain.update(cam,crt.height,6.14,null);
      draw('evening',.14,'clear',true);
      ok(waterRig.uWaveCount.value===1 && ring.equals(waterRig.uWaves.value[0]),
        'При перемотке радиус волны и место всплеска совпадают');
    } finally {
      rain.reset();
      rain.set(saved.wet);
    }
    ok(goal.material.userData.enamel && waterRig.uRelief.value?.image.width>500,
      'Ворота используют эмаль, весь газон получает общую карту рельефа');
    const wear=d.getPitchWear();
    try {
      d.setPitchWear(0);
      draw('evening',0);
      const clean=read();
      d.setPitchWear(1);
      draw('evening',0);
      ok(delta(clean,read(),3)>.035 && d.pitchTexture.userData.wear.value===1,
        'Уровень воды следует за износом газона');
    } finally { d.setPitchWear(wear); }

    cam.position.set(0,21,49);
    cam.lookAt(0,1,0);
    draw('evening',0);
    ok(!waterRig.uMirrorGain.value,'На общей камере отключено построение отражений фигур');
    cam.position.set(5,1.45,1);
    cam.lookAt(5,0,1);
    cam.fov=24;
    cam.updateProjectionMatrix();
    draw('evening',0);
    ok(!waterRig.uMirrorGain.value,'Низкая камера над травой без луж не строит отражение стадиона');
    C.weather.wet=false;
    cam.position.set(37,1.45,4);
    cam.lookAt(51,1.3,0);
    draw('evening',0);
    ok(!waterRig.uMirrorGain.value,'На сухом поле нет отражений даже вблизи');
    return {checks,resources:warm};
  } finally {
    C.weather.mode=saved.weather;
    crt.iris.auto=saved.auto;
    d.setRoof(roofs[saved.roof]);
    L.select(saved.mode);
    L.skyMode=saved.sky;
    L.setShade(saved.shade);
    L.update(0,match);
    updateRim(camera,L.sun);
    updateEyes(match,camera);
    d.grass.update(camera,crt.height,match);
    ball.forCamera(camera,crt.height);
    ball.updateShadow(L.sun);
    d.shadows.update(L.weights,camera,L.sun,ball);
    crt.ping=saved.ping;
    crt.cut();
  }
}
