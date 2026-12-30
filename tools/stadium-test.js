// В новой вкладке на первом экране после загрузки модели:
// await (await import('./tools/stadium-test.js')).checkStadium(DBG)
import { updateRim } from '../src/rimlight.js';
import { updateEyes } from '../src/gaze.js';
import { sunRig } from '../src/canopy.js';
import { dressPlayers } from '../src/sleeves.js';
import { FrameBlend } from '../src/frame-blend.js';
import { filmFov } from '../src/broadcast.js';

export async function checkStadium(game=window.DBG) {
  const {scene,camera,match,crt,renderer,ball,CONFIG:C}=game;
  if (match.state!=='intro' || !match.allPlayers.every(p=>p.steps)) {
    throw new Error('Нужна свежая вкладка с загруженной моделью');
  }
  const d=scene.userData, light=d.light, marks=d.divots, r=match.replay;
  const savedMode=light.mode, pos=camera.position.clone(), q=camera.quaternion.clone();
  const wear=d.getPitchWear(), pattern=d.getPitchPattern(), shade=sunRig.uRoof.value.w;
  // Карта сильного износа загружается только по запросу.
  await d.setPitchWear(1);
  d.setPitchWear(wear);
  const players=match.allPlayers, outfit=players.map(p=>p.sleeve.value);
  const gl=renderer.getContext(), checks=[];
  const ok=(condition,title)=>{
    if(!condition) throw new Error(title);
    checks.push(title);
  };
  const shot=(id,near=false,cull=false,press=true)=>{
    light.select(id);
    light.update(0,match);
    if(near==='kit') {
      camera.position.set(3.1,1.1,2.26);
      camera.lookAt(-.72,1,.21);
    } else if(near) {
      camera.position.set(1.3,.34,1.15);
      camera.lookAt(0,.12,0);
    } else {
      camera.position.set(0,21,49);
      camera.lookAt(0,1,0);
    }
    camera.updateMatrixWorld();
    d.grass.update(camera,crt.height,press ? match : null);
    updateRim(camera,light.sun);
    ball.forCamera(camera,crt.height);
    ball.updateShadow(light.sun);
    d.shadows.update(camera,light.sun,ball);
    // Два измерения одного кадра делаем при одной чётности телеразвёртки.
    crt.cut();
    const b=game.broadcast;
    try {
      if(cull) b.cull(camera,d.shadows.casters);
      crt.render(scene,camera,1,near==='kit'?4.25:near?1.76:0);
      return b.outOfView.length;
    } finally {
      b.restoreVisibility();
    }
  };
  const region=()=>{
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const a=new Uint8Array(4*w*h);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
    return a;
  };
  const changes=(a,b,threshold=9)=>{
    let n=0;
    for(let i=1;i<a.length;i+=4) if(Math.abs(a[i]-b[i])>threshold) n++;
    return n;
  };
  try {
    if (game.PACK.id === 'retro-legends') {
      const striker = match.teams[0].players.find(p=>p.look.number===9);
      ok(striker?.look.hair==='none' && striker.look.beard==='none' &&
        striker.hair?.bone && !striker.hair.bone.children.some(o=>o.isMesh),
        'Девятый номер без щетины и без меша волос');
      const boards = scene.children.filter(o=>o.name==='pitch-boards');
      const count = game.PACK.textures.panels.length;
      ok(count===12 && boards.length===4 && boards.every(o=>{
        const map = o.material[4].map;
        return [map.repeat.x, map.offset.x].every(x=>Math.abs(x*count-Math.round(x*count))<1e-5);
      }), 'На четырёх сторонах поля целые рекламные щиты');
    }
    light.setShade(1);
    ok(crt.target.stencilBuffer && crt.history.width===crt.target.width,'Маска пересечений теней и копия прошлого кадра');
    const warm=()=>{
      shot('day'); shot('evening'); shot('night'); shot('day',true);
      return renderer.info.programs.length;
    };
    const modes=warm();
    ok(modes===warm(),'Смена дня и ночи повторно использует шейдеры');
    ok(d.canopy.visible,'На низкой камере видны фермы и крыша');
    camera.position.set(22,31,52);
    camera.lookAt(-2,0,3);
    camera.updateMatrixWorld();
    // Кровля дальней стороны остаётся на экране. Сравниваем центральный
    // участок поля до и после скрытия всего навеса при одной тени.
    const centerField=()=>{
        crt.cut();
      crt.render(scene,camera,1);
      const w=Math.floor(gl.drawingBufferWidth*.5),h=Math.floor(gl.drawingBufferHeight*.3);
      const a=new Uint8Array(w*h*4);
      gl.readPixels(w>>1,h,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
      return a;
    };
    const seen=centerField();
    try {
      d.canopy.visible=false;
      ok(changes(seen,centerField(),2)<8,'Высокую камеру на входе не перекрывает край крыши');
    } finally {
      d.canopy.visible=true;
    }
    shot('day',true);
    const original=region(), hidden=shot('day',true,true), visible=region();
    const diff=changes(original,visible,2);
    ok(hidden>12 && diff<8,`Скрыты только невидимые фигуры, тени сохранены (скрыто ${hidden}, разница ${diff} пикс.)`);
    ok(!game.broadcast.outOfView.length && match.allPlayers.every(p=>p.model.visible),'Видимость восстановлена перед следующим шагом');
    ok(d.shadows.solar.mesh.geometry.instanceCount<=d.shadows.solar.segments.count,'Все проекции помещаются в буфер');
    const radius=C.ball.radius, center=ball.mesh.getWorldPosition(pos.clone());
    ok(Math.abs(center.y-C.ball.closeRadius)<1e-5 && ball.mesh.position.y===radius &&
       Math.abs(radius*ball.mesh.scale.x-center.y)<1e-5,'Вблизи мяч касается травы, физический радиус не меняется');
    ok(d.grass.ballLoad.value.z===1 && d.grass.feet.value>0,'Низкая камера учитывает мяч и опорные бутсы');
    shot('day',true,false,false);
    ok(changes(original,region(),3)>diff+4,'На уровне мяча видно примятую траву');
    const strength=ball.shadow.material.opacity;
    ball.mesh.position.y+=.4;
    ball.updateShadow(light.sun);
    d.grass.update(camera,crt.height,match);
    ok(!d.grass.ballLoad.value.z,'После отскока стебли под мячом распрямляются');
    ok(strength>.75 && ball.shadow.material.opacity===0,'При отскоке на свету остаётся только проекция мяча по лучу');
    ball.mesh.position.y=radius;
    shot('day');
    ok(!d.grass.mesh.visible,'Общий план не рисует ближние травинки');
    ok(ball.mesh.scale.x>=1,'На игровой камере мяч сохраняет читаемость');
    const day=region();
    ok(light.lamps.every(l=>l.intensity===0) && d.shadows.solar.mesh.visible &&
       light.daylight.intensity>0 && !d.midges.points.visible,'На солнце мачты и мошкара погашены');
    shot('evening');
    const evening=region();
    light.setShade(0);
    shot('evening');
    ok(changes(evening,region())>evening.length*.04,'Вечерняя тень крыши снимается с газона');
    light.setShade(1);
    shot('night');
    const night=region();
    ok(light.lamps.every(l=>l.intensity>0) && !d.shadows.solar.mesh.visible &&
       !light.daylight.intensity && d.midges.points.visible,'Ночью активны четыре прожектора');
    ok(changes(day,evening)>day.length*.04 && changes(night,day)>day.length*.09,'Три разных кадра матча');
    ok(!d.shadows.solar.net.visible,'Ночью нет солнечной проекции ворот');
    const grass=(id,wear)=>{
      d.setPitchWear(wear);
      d.setPitchPattern(id);
      shot('day');
      return region();
    };
    const newTurf=grass('classic',0), oldTurf=grass('classic',1);
    const changed=changes(newTurf,oldTurf,5);
    ok(changed>day.length*.018,`Вытоптанные зоны видны на игровом плане (${changed} из ${day.length/4} пикселей)`);
    const wide=grass('wide-98',0), curves=grass('arcs-80',0);
    const matchTurf=grass('stadium18',0);
    ok(changes(newTurf,wide,3)>day.length*.023 && changes(curves,wide,3)>day.length*.023 &&
       changes(matchTurf,newTurf,3)>day.length*.023,'Четыре покоса меняют рисунок на том же дёрне');
    ok(changes(matchTurf,grass('stadium18',1),5)>day.length*.018,
       'На новом покосе износ заметен с трибуны');
    ok(changes(matchTurf,grass('stadium18',0),2)<8,'При нулевом износе прошлые следы исчезают');
    ok(changes(newTurf,grass('classic',0),2)<8,'После смены износа и рисунка газон точно восстанавливается');
    const uniform=style=>{
      dressPlayers(players,style);
      shot('day','kit');
      return region();
    };
    // В этот ракурс впервые попадают козырёк и лампы за игроком.
    // Стоимость смены формы сравниваем при одной и той же камере.
    const short=uniform('short'), kitPrograms=renderer.info.programs.length;
    const long=uniform('long'), gloves=uniform('winter');
    ok(changes(short,long)>48 && changes(long,gloves)>12,'На крупном плане видны рукава и перчатки');
    ok(players.filter(p=>p.isKeeper && p.gloves && p.sleeve.value===1).length===2,
       'После смены формы сохранены вратарские перчатки');
    const kitDiff=changes(short,uniform('short'),2);
    ok(kitDiff<8, `Исходная форма восстановлена, разница ${kitDiff} пикс.`);
    ok(renderer.info.programs.length===kitPrograms,'Смена формы без пересборки шейдеров');
    d.setPitchWear(wear);
    d.setPitchPattern(pattern);
    const step=1/r.rate;
    const sample=()=>{
      r.elapsed+=step;
      marks.step(match);
      r.record(step,0);
    };
    match.state='play';
    for(let i=0;i<r.cap+8;i++) sample();
    marks.reset();
    ball.mesh.position.set(0,C.ball.radius,0);
    // Тот же счётчик касаний, что читает вратарь. Физику мяча не запускаем.
    ball.seq=(ball.seq||0)+1;
    ball.vel.set(28,2,0);
    const panel=ball.goals.panels[0];
    const vertex=Math.floor(panel.rows/2)*panel.cols+Math.floor(panel.cols/2);
    const stretch=()=>(panel.positions[3*vertex]-panel.rest[3*vertex])*panel.normal.x;
    panel.asleep=false;
    panel.offset[vertex]=.4;
    sample();
    panel.reset();
    const born=marks.origin.getZ(0);
    ok(marks.mesh.geometry.instanceCount===1 && Math.abs(born-r.elapsed)<1e-4,'Удар поднимает дёрн в момент контакта');
    for(let i=0;i<17;i++) sample();
    ok(marks.mesh.geometry.instanceCount===1,'Один удар оставляет один след');
    const p=match.allPlayers[9];
    p.startTackle(1,0);
    p.tackleT=C.player.tackle.time*.5;
    sample();
    sample();
    ok(marks.mesh.geometry.instanceCount===2,'Подкат оставляет след без наложения в одной точке');
    p.tackleT=0;
    p.tackleDir=null;
    r.markGoal(9);
    for(let i=0;i<10;i++) sample();
    ok(r.start(0) && r.playTime<born,'После оборота записи начало повтора предшествует удару');
    const f=r.goalFrame-19;
    const at=frame=>{
      r.pos=frame;
      r._showFrame(0);
      marks.time.value=r.playTime;
      shot('day',true);
      return region();
    };
    const before=at(f-1);
    at(f-.5);
    ok(Math.abs(stretch()-.2)<.0001 && panel.offset[vertex]===0 && panel.asleep,
       'Замедление интерполирует сетку, не запуская физику ворот');
    at(f);
    ok(Math.abs(stretch()-.4)<.0001,'На ударе сохранена полная глубина сетки');
    const during=at(f+3.5), rewind=at(f-1);
    ok(Math.abs(stretch())<.0001,'Перемотка убирает деформацию сетки');
    const delta=changes(before,during), drift=changes(before,rewind);
    ok(Math.abs(r.playTime-born+step)<.001,'Секунды повтора учитывают перемотку');
    ok(delta>drift+4,'Удар виден на газоне, перемотка убирает будущий след');
    ok(gl.getError()===gl.NO_ERROR,'Кадры без ошибок WebGL');
    at(f);
    r.stop();
    ok(Math.abs(stretch())<.0001,'После пропуска повтора сетка возвращается в исходное положение');
    return {checks,modes,delta,drift,hidden};
  } finally {
    if(r.playing) r.stop();
    marks.reset();
    match.state='intro';
    ball.reset();
    light.setShade(shade);
    players.forEach((p,i)=>dressPlayers([p], ['short','long','winter'][outfit[i]]));
    d.setPitchPattern(pattern);
    d.setPitchWear(wear);
    light.select(savedMode);
    light.update(0,match);
    camera.position.copy(pos);
    camera.quaternion.copy(q);
    camera.updateMatrixWorld();
    ball.forCamera(camera,crt.height);
    ball.updateShadow(light.sun);
    crt.cut();
  }
}

// Отдельная новая вкладка, сразу после ответа про звук, до розыгрыша.
// Проверка доходит до первой передачи и меняет состояние матча.
export function checkBroadcast(game=window.DBG) {
  const {camera,match:m,CONFIG:C}=game, checks=[];
  const check=(b,label)=>{
    if(!b) throw new Error(label);
    checks.push(label);
  };
  const p=m.teams[m.kickoffTeam].kickPair[0], dt=1/60;
  if(m.introPhase!=='lineups' || !p.steps) throw Error('Нужна новая вкладка с загруженной моделью');
  const phases=[], cam=camera.clone(), toe=cam.position.clone(), head=toe.clone();
  // Построение меняет только изображение. Даже при пропуске на первом
  // кадре все футболисты, судьи и их тени должны быть на местах.
  const motion = new FrameBlend(m);
  const actors = [...m.allPlayers, m.officials.referee.body, ...m.officials.lines.map(l => l.body)];
  const positions = () => actors.flatMap(({group, shadow}) => [
    ...group.position.toArray(), ...group.rotation.toArray(), ...shadow.position.toArray()
  ]);
  const before = positions();
  try {
    motion.lineUp();
    check(m.teams.every((team,i) => team.players.every(({group,shadow}) => {
      const {x,z} = group.position;
      return (i ? x>0 : x<0) && z<0 && shadow.position.x===x && shadow.position.z===z;
    })), 'Под каждой колонкой своя команда вместе с тенями');
  } finally {
    motion.restore();
  }
  check(positions().every((x,i) => x===before[i]),'После построения все 25 фигур на местах');
  const view=p.faceMesh.material.userData.gaze;
  let low=1, high=-1, floor=0, blink=0;
  const glance=[];
  const {lineupTime,ballTime,portraitTime,pullTime}=C.intro;
  for(let i=0;i<Math.ceil((lineupTime+ballTime+portraitTime+pullTime)/dt)+2;i++) {
    m.update(dt);
    const phase=m.introPhase, shot=m.introCam;
    if(phases.at(-1)!==phase) phases.push(phase);
    checkFrame(shot);
    cam.fov=filmFov(shot,cam.aspect);
    cam.updateProjectionMatrix();
    cam.position.copy(shot.pos);
    cam.lookAt(shot.look);
    cam.updateMatrixWorld();
    updateEyes(m,cam);
    if(phase==='portrait') {
      p.steps.head.getWorldPosition(head);
      if(cam.fov>=C.camera.fov && cam.aspect>=.7) throw Error('Камера пропустила портрет');
      if(Math.abs(head.project(cam).y)>.87) throw Error('Голова за кадром');
      low=Math.min(low,view.x);
      high=Math.max(high,view.x);
      glance.push({time:m.introT/portraitTime,y:view.y,head:p.lookYaw,x:view.x});
    }
    blink=Math.max(blink,view.z);
    for (const l of p.steps.limbs) {
      floor=Math.max(floor,Math.abs(l.toe.getWorldPosition(toe).y));
    }
    if(phase==='wait') break;
  }
  function checkFrame(shot) {
    if(!shot || !Number.isFinite(shot.pos.distanceTo(shot.look)) ||
       shot.pos.distanceTo(shot.look)<.5) throw Error('Пустой кадр на склейке');
  }
  check(phases.join('/')==='lineups/ball/portrait/pull/wait','Составы, мяч, нападающий и выход на розыгрыш');
  check(m.clock===0 && !m.hud.lineups.classList.contains('show'),'Составы ушли до запуска часов матча');
  check(high-low>.055,'На крупном плане взгляд движется вместе с целью');
  const at=t=>glance.find(c=>c.time>=t);
  const held=at(.29), eyes=at(.41), turned=at(.68);
  // У разных разыгрывающих к отметке 0,88 глаза уже могут вернуться
  // в центр. Проверяем весь перевод взгляда вниз до смены плана.
  const down=glance.filter(c=>c.time>=.81 && c.time<=.90);
  check(Math.abs(held.x-eyes.x)>.14 && Math.abs(turned.head-eyes.head)>.12,
    'Взгляд опережает поворот головы на следующего партнёра');
  check(down.some(c=>c.y>turned.y+.028),'Перед свистком взгляд опускается');
  check(floor<.035,'У центральной точки обе стопы стоят на газоне');
  check(p.scanTarget==null && !p.steps.wind,'Перед свистком сняты цель поворота и замах');
  const t=m.replay.elapsed;
  const seed=p.faceMesh.material.map.userData.phase;
  m.replay.elapsed=3.15+seed*1.93-.34-seed*3.7+.07;
  updateEyes(m,cam);
  check(view.z>.9,'Веки смыкаются в момент моргания');
  m.replay.elapsed=t;
  m.beginIntroKickoff();
  for(let i=0;i<Math.ceil(C.intro.goTime/dt)+2;i++) m.update(dt);
  check(!m.introCam && m.state!=='intro','Розыгрыш возвращает игровую камеру');
  return {checks,phases,floor,blink,gazeRange:high-low};
}

// Бег после гола начинается поперёк направления атаки. Поворот со
// скорости почти ноль раньше разворачивал камеру рывком на десятки метров.
export function checkScorer(game=window.DBG) {
  const {match:m,camera}=game, r=m.replay, scorer=r.players[9];
  const cam=camera.clone(), head=cam.position.clone();
  const dt=1/60, period=1/r.rate;
  let peak=0, edge=0, nearest=Infinity, tight=Infinity, crown=0;
  const apex=head.clone();
  if (m.state!=='intro' || !scorer.steps) throw Error('Нужна новая вкладка');
  for(let i=0;i<24;i++) m.update(dt);
  const sample=()=>{r.elapsed+=period; r.record(period,0);};
  for(let i=0;i<r.rate*5;i++) sample();
  r.markGoal(9);
  for(let i=0;i<r.rate*5;i++) {
    const t=i*period-1.44;
    scorer.group.position.set(30,.36*Math.max(0,1-10*(t-.82)**2),-4+6*Math.max(0,t));
    scorer.group.rotation.y=Math.max(0,Math.min(1,.5-3*t))*Math.PI/2;
    scorer.setCheer(Math.max(0,Math.min(1,5*t)));
    sample();
  }
  if(!r.start(0) || !r.skipSegment() || !r.skipSegment() || r.seg.target!=='scorer') {
    throw Error('Нет финальной камеры');
  }
  const delay=(r.seg.from-r.goalFrame)*period;
  if(delay<1.2 || delay>1.48) throw Error('В крупный план вошла пауза перед празднованием');
  const prev=r.cam.pos.clone();
  while(r.update(dt)) {
    peak=Math.max(peak,r.cam.pos.distanceTo(prev)/dt);
    prev.copy(r.cam.pos);
    cam.position.copy(prev);
    cam.lookAt(r.cam.look);
    cam.updateMatrixWorld();
    nearest=Math.min(nearest,prev.distanceTo(r.cam.look));
    for(const aspect of [16/9,9/16,.45]) {
      cam.aspect=aspect;
      cam.fov=filmFov(r.cam,aspect);
      tight=Math.min(tight,cam.fov);
      cam.updateProjectionMatrix();
      scorer.steps.head.getWorldPosition(head);
      apex.copy(head).y+=.212*scorer.tall;
      crown=Math.max(crown,apex.project(cam).y);
      head.project(cam);
      edge=Math.max(edge,Math.abs(head.x),Math.abs(head.y));
    }
  }
  const stats={peak,edge,nearest,delay,tight,crown};
  if(peak>11 || edge>.65 || nearest<2 || nearest>3.6 || tight>16 || !(crown<.93)) {
    throw Error('Герой вне кадра или скачок камеры '+JSON.stringify(stats));
  }
  return stats;
}
