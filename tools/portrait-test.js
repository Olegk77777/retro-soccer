// В отдельной вкладке после загрузки всех игроков, до свистка.
// (await import('./tools/portrait-test.js')).checkPortrait(DBG)
import { hairline } from '../src/hair.js';
import { updateEyes } from '../src/gaze.js';
import { dressPlayers, chooseBody } from '../src/sleeves.js';

export function checkPortrait({match, camera} = window.DBG) {
  const checks = [];
  function ok(condition, label) {
    if (!condition) throw Error(label);
    checks.push(label);
  }
  const players = match.allPlayers;
  const p = players[9];
  const cam = camera.clone();
  const r = match.replay, start = r.elapsed;
  const head = p.faceMesh;
  const eyes = head.material.userData.gaze;
  const where = p.steps.head.getWorldPosition(cam.position.clone());
  cam.position.copy(where).z += 1.8;
  cam.lookAt(where);
  const ticks = [];
  try {
    updateEyes(match, cam);
    const close = head.geometry, meta = close.getAttribute('anatomy');
    ok(meta && meta.count === close.getAttribute('position').count,
      'На сетке есть отдельные поверхности глаз, губ и век');
    let sclera = 0, lips = 0, up = 0, down = 0;
    for (let i=0; i<meta.count; i++) {
      if (meta.getX(i) > .95) sclera++;
      if (meta.getX(i) < -.95) lips++;
      if (meta.getY(i) < -.003) down++;
      if (meta.getY(i) > .0006) up++;
    }
    ok(sclera>75 && lips>30 && up>16 && down>16, 'У верхнего и нижнего века разный ход');
    const oral=close.getAttribute('oral');
    const moves=head.morphTargetDictionary;
    const delta=name=>close.morphAttributes.position[moves[name]];
    const lower=delta('jawOpen'), tongue=delta('tongueUp');
    let crowns=0,mobile=0,tip=0;
    for(let i=0;i<oral.count;i++){
      const part=oral.getX(i);
      if(part===20 && !lower.getY(i) && !lower.getZ(i))crowns++;
      if(part===21 && lower.getY(i)<-.012)mobile++;
      if(part===22 && tongue.getY(i)>.004)tip++;
    }
    ok(crowns>500 && mobile>500 && tip>20,'Подвижны нижняя дуга и язык, верхняя закреплена');
    // Срез при полном открытии. Движение нижней губы длиннее хода
    // резцов. За ними видна спинка языка. К молярам ход уменьшается.
    const {position:base,uv:skin}=close.attributes;
    let incisor=-Infinity,lip=Infinity,dorsum=-Infinity,back=0,front=0;
    for(let i=0;i<oral.count;i++){
      const part=oral.getX(i), x=Math.abs(base.getX(i)), z=base.getZ(i);
      const h=base.getY(i)+lower.getY(i);
      if(part===21 && z<.063)back=Math.max(back,-lower.getY(i));
      if(x>.004)continue;
      if(part===21) {
        incisor=Math.max(incisor,h);
        front=Math.max(front,-lower.getY(i));
      }
      if(part===22 && z>.057)dorsum=Math.max(dorsum,h);
      if(!part && z>.092 && Math.abs(1.815-.241*skin.getY(i)-1.62584)<.0001)
        lip=Math.min(lip,h);
    }
    ok(back>.008 && front-back>.003 && front>.020,'Моляры и резцы следуют дуге челюсти');
    ok(incisor-lip>.002 && incisor-lip<.008,'При полном открытии видны края нижних резцов');
    ok(dorsum-incisor>.003 && dorsum<1.625,'Язык виден за резцами');
    const contact=p.kitMesh.material.userData.contact;
    ok(contact && contact===p.skinMesh.material.userData.contact &&
      contact.uBody.value.x>.98, 'У кожи и формы одна поза для теней');
    const points=contact.uJoints.value;
    const wrist=points[6].clone();
    const forearm=p.steps.limbs[0].fore;
    const saved=forearm.quaternion.clone();
    try {
      forearm.rotateX(.39);
      updateEyes(match,cam);
      ok(points[6].distanceTo(wrist)>.05,'Тень переместилась за кистью');
    } finally {
      forearm.quaternion.copy(saved);
      updateEyes(match,cam);
    }
    ok(points[6].distanceTo(wrist)<.00001,'Возврат позы восстановил тень');
    const seed = head.material.map.userData.phase;
    const zero = 3.15+seed*1.93-.34-seed*3.7;
    for (const dt of [0,.025,.07,.122,.2]) {
      r.elapsed=zero+dt;
      updateEyes(match,cam);
      ticks.push(eyes.z);
    }
    ok(ticks[0]<.01 && ticks[1]>.05 && ticks[2]>.97 && ticks[3]>.1 && ticks[4]<.02,
      'Моргание проходит через полное смыкание');
    const neutral=head.material.map;
    p.setCheer(1);
    updateEyes(match,cam);
    ok(head.material.map!==neutral && head.morphTargetInfluences[head.morphTargetDictionary.shout]===1,
      'При голе открывается челюсть');
    p.setCheer(0);
    ok(head.material.map===neutral, 'После крика лицо вернулось к исходному');
    const original=p.sleeve.value;
    const style=original===2?'winter':original?'long':'short';
    const closeKit=p.kitMesh.geometry, closeSkin=p.skinMesh.geometry;
    dressPlayers([p],'short');
    const short=p.kitMesh.geometry, bare=p.skinMesh.geometry;
    dressPlayers([p],'long');
    const winter=p.kitMesh.geometry, covered=p.skinMesh.geometry;
    dressPlayers([p],style);
    ok(winter.index.count>short.index.count && winter.attributes.position===short.attributes.position,
      'Длинный рукав имеет свои грани, буферы общие');
    const visibleForearm=geo=>geo.index.array.some(i=>{
      const x=Math.abs(geo.attributes.position.getX(i));
      return x>.43 && x<.705;
    });
    ok(covered.attributes.position===bare.attributes.position && visibleForearm(bare) &&
      !visibleForearm(covered),'Кожа остаётся под манжетой и не проходит сквозь ткань');
    const end=geo=>{
      let last=0;
      const pos=geo.attributes.position;
      for (const i of geo.index.array) if (pos.getY(i)>1.2) last=Math.max(last,pos.getX(i));
      return last;
    };
    // Свободный рукав девяностых висит до локтя (сустав на .50) и не ниже.
    ok(end(short)>.44 && end(short)<.52 && end(winter)>.74, 'Кант короткого рукава у локтя, длинного у запястья');
    // Пройма общая для обоих комплектов. Верх должен идти за ключицей,
    // середина груди с номером при этом остаётся на позвоночнике.
    const {position,skinWeight,skinIndex}=short.attributes;
    for (const {side,shoulder} of p.steps.limbs) {
      const joint=p.kitMesh.skeleton.bones.indexOf(shoulder);
      let top=0, middle=0;
      for(let i=0;i<position.count;i++) {
        const x=side*position.getX(i), y=position.getY(i);
        for(let j=0;j<4;j++) if(skinIndex.getComponent(i,j)===joint) {
          const w=skinWeight.getComponent(i,j);
          if(x>.115 && x<.21 && y>1.47 && w>.5) top++;
          if((x<.07 || y<1.22) && w>0) middle++;
        }
      }
      ok(top>10 && !middle,'Ткань над плечом движется за своей ключицей '+side);
    }
    // Карта кривизны в UV каждой кисти. При сгибе сохраняется
    // длина дуги пальца. Проверяем маркировку и движущую позу раздельно.
    const digits=[new Set(),new Set()], uv=bare.attributes.uv;
    for(let i=0;i<uv.count;i++) if(uv.getX(i)>1.8) {
      const point=bare.attributes.position;
      const axis=uv.getY(i), x=Math.abs(point.getX(i))-.878, y=point.getY(i)-1.4325+axis;
      if(Math.abs(Math.atan2(x,y)-(uv.getX(i)-2))>1e-4) throw Error('Центр сгиба пальца');
      digits[point.getX(i)>0 ? 0:1].add(axis);
    }
    ok(digits.every(d=>d.size===4),'У каждой кисти четыре радиуса сгиба');
    const exertion=p.steps.effort;
    try {
      const grip=p.skinMesh.material.userData.grip;
      p.steps.effort=0;
      updateEyes(match,cam);
      const rest=grip.clone();
      p.steps.effort=1;
      updateEyes(match,cam);
      ok(grip.x>rest.x+.37 && grip.y>rest.y+.37,'На ускорении пальцы подбираются');
      p.setCheer(1);
      updateEyes(match,cam);
      ok(grip.x<rest.x && grip.y<rest.y,'В праздновании ладонь раскрывается');
    } finally {
      p.steps.effort=exertion;
      p.setCheer(0);
    }
    let edgeDelta=0;
    for(const style of ['thin','short','afro','long']) for(let i=0;i<8;i++){
      for(let k=-100;k<=100;k++) {
        const a=Math.PI*k/100;
        const d=Math.abs(hairline(style,i,a)-hairline(style,i,a+2*Math.PI));
        edgeDelta=Math.max(edgeDelta,d);
      }
    }
    ok(edgeDelta<.00001,'У волос и кожи одна линия стыка с обеих сторон пробора');
    const styles=new Set(players.map(o=>o.hair?.cuts).filter(Boolean));
    const fibres=new Set(players.map(o=>o.hair?.cap?.material.map).filter(Boolean));
    ok(styles.size>=4 && fibres.size===1,'Одна карта волокон обслуживает все стрижки');
    for(const {near,far} of styles){
      const pos=near.getAttribute('position');
      if(![pos,near.getAttribute('uv'),near.getAttribute('color')].every(a=>a.array.every(Number.isFinite))
          || near.index.array.some(i=>i>=pos.count))throw Error('Прядь вышла за поверхность');
      if(far.getAttribute('position')!==pos || far.drawRange.count>=near.index.count*.5)
        throw Error('Лишние пряди на общем плане');
    }
    // Лица различаются даже при одинаковом масштабе черепа. Сравниваем
    // вынос подбородка, положение уголка рта и разность высот бровей.
    const shapes=head.morphTargetDictionary;
    for(const name of ['chin','mouth','asymmetry']) {
      const shape=close.morphAttributes.position[shapes[name]];
      const weights=players.map(o=>o.faceMesh.morphTargetInfluences[shapes[name]]);
      let power=0, crown=0;
      if (shape) for(let i=0;i<shape.count;i++){
        const d=Math.hypot(shape.getX(i),shape.getY(i),shape.getZ(i));
        if(close.attributes.position.getY(i)>1.737) crown=Math.max(d,crown);
        power=Math.max(power,d);
      }
      ok(power*(Math.max(...weights)-Math.min(...weights))>.0026 && crown===0,
        'Личная форма '+name+' изменяет контуры лица ниже края волос');
    }
    const ids=new Set(players.map(o=>o.faceMesh.morphTargetInfluences.slice(0,5).join(',')));
    ok(ids.size===22, '22 независимых профиля');
    cam.position.y+=60;
    updateEyes(match,cam);
    const far = head.geometry;
    ok(!far.getAttribute('oral').array.some(v=>v>=12),'На общем плане нет деталей рта');
    ok(contact.uBody.value.x===0,'На общем плане контактные тени отключены');
    ok(far.index.count < close.index.count*.39 && far.index.count>600,
      'На общем плане работает упрощённая сетка');
    ok(players.every(o=>o.faceMesh.geometry===far), 'Общая дальняя геометрия у всего состава');
    const kits=players.map(o=>o.kitMesh.material.map);
    const fieldKit=p.kitMesh.geometry, fieldSkin=p.skinMesh.geometry;
    ok(fieldKit.index.count<closeKit.index.count*.4 && fieldSkin.index.count<closeSkin.index.count*.4,
      'При отъезде камеры упрощаются и одежда, и конечности');
    let print;
    for (const other of players) {
      other.steps.chest.getWorldPosition(where);
      cam.position.copy(where).z+=.84;
      cam.lookAt(where);
      cam.updateMatrixWorld();
      updateEyes(match,cam);
      ok(other.faceMesh.geometry===close, 'Крупная сетка переиспользована для '+other.look.name);
      const map=other.kitMesh.material.map;
      print??=map;
      ok(map===print && map.image.width>kits[0].image.width && players.every((o,i)=>{
        const m=o.kitMesh.material;
        return m.map===m.emissiveMap && m.map===(o===other?print:kits[i]);
      }), 'Крупный номер только у '+other.look.name);
    }
    // У линии камеры может оказаться рукав другого игрока. Основную
    // надпись в центре кадра по-прежнему должно быть видно отчётливо.
    const mate=players[10], old=mate.group.position.clone();
    try {
      p.steps.chest.getWorldPosition(where);
      cam.position.copy(where).z+=2.2;
      cam.lookAt(where);
      cam.updateMatrixWorld();
      mate.group.position.copy(p.group.position);
      mate.group.position.x+=1.1;
      mate.group.position.z+=1.52;
      updateEyes({replay:r,ball:match.ball,allPlayers:[mate,p]},cam);
      ok(p.kitMesh.material.map===print && mate.kitMesh.material.map===kits[10],
        'Ближний рукав за краем кадра не забирает чёткость у центральной футболки');
    } finally {
      mate.group.position.copy(old);
      mate.group.updateMatrixWorld(true);
    }
    ok(p.kitMesh.geometry===closeKit && p.skinMesh.geometry===closeSkin,'Сохранился крой при возвращении камеры');
    return {checks:checks.length, detail:close.index.count/3, distant:far.index.count/3,
      sclera,lips,up,down,ticks};
  } finally {
    r.elapsed=start;
    p.setCheer(0);
    updateEyes(match,camera);
  }
}

// Отдельная вкладка до свистка. В том числе проверяем удар ровно
// посередине двух кадров записи и возврат после смены крупности.
export async function checkExpressions({match:m,camera}=window.DBG) {
  if(m.state!=='intro') throw Error('Нужна свежая вкладка');
  const all=m.allPlayers, p=all[9], face=p.faceMesh, r=m.replay;
  const maps=await Promise.all(all.map(o=>o.portraitReady));
  const layers=all.map(o=>o.restFace.userData.surface);
  const unique=new Set(layers.map(s=>s.print.value)).size;
  if(!maps.every(Boolean)||unique!==22||!layers.every(s=>s.tone.value.w===1))
    throw Error('Не загрузились все персональные карты');
  if(!layers[0].irisMap.value || !layers.every(s=>s.irisMap===layers[0].irisMap))
    throw Error('Нужна одна общая карта радужек');
  const near=camera.clone(),far=camera.clone();
  p.reset(0,-8,0);
  m.ball.mesh.position.set(1.2,.11,-2);
  const mate=m.teams[0].players[7],rival=m.teams[1].players[0];
  mate.reset(1.4,-8,0);
  rival.reset(-2,-8,0);
  near.position.copy(p.group.position).y+=1.66;
  near.position.z+=1.5;
  far.position.copy(near.position).z+=45;
  function sample(){
    updateEyes(m,near);
    const {gaze,expression,action,muscles}=face.material.userData;
    return [...gaze.toArray(),...expression.toArray(),...action.toArray(),...muscles.toArray(),
      ...['press','smile','shout','jawOpen','mouthUpperUp','mouthLowerDown','mouthPucker','tongueUp']
        .map(k=>face.morphTargetInfluences[face.morphTargetDictionary[k]]),
      mate.faceMesh.material.userData.muscles.y,rival.faceMesh.material.userData.muscles.y];
  }
  sample();
  const lashCount=()=> {
    const a=face.geometry.getAttribute('mimics');
    let count=0;
    for(let i=0;i<a.count;i++)if(a.getZ(i)<-.5)count++;
    return count;
  };
  const lashes=lashCount();
  for(const q of all) {
    const {eyes}=q.restFace.userData;
    const [left,right]=q.look.head.lids;
    if(Math.abs(eyes.y-eyes.z-left)>1e-6 || Math.abs(eyes.y+eyes.z-right)>1e-6)
      throw Error('Высота век не совпала с портретом '+q.look.face);
  }
  // Челюсть и шея встречаются в общих треугольниках. Переход
  // идёт от неподвижного края у воротника до движения за подбородком.
  const {attributes:{uv1,position},index}=face.geometry;
  const jaw=face.geometry.morphAttributes.position[face.morphTargetDictionary.shout];
  let neck=0, joins=0, bottom=0, motion=0;
  for(let i=0;i<uv1.count;i++) if(uv1.getX(i)<0) {
    neck++;
    if(position.getY(i)<1.515) bottom=Math.max(bottom,Math.abs(jaw.getY(i)));
    motion=Math.max(motion,Math.abs(jaw.getY(i)));
  }
  for(let i=0;i<index.count;i+=3) {
    const a=uv1.getX(index.getX(i)),b=uv1.getX(index.getX(i+1)),c=uv1.getX(index.getX(i+2));
    if(Math.min(a,b,c)<0 && Math.max(a,b,c)>8) joins++;
  }
  if(!neck || joins<140 || bottom || motion<.008)
    throw Error('Крепление челюсти '+JSON.stringify({neck,joins,bottom,motion}));
  updateEyes(m,far);
  if(lashes<300 || lashCount())throw Error('Проверить ресницы и дальнюю сетку');
  m.state='play';
  r.stop();
  const frames=new Map();
  const dt=1/60;
  for(let j=0;j<390;j++){
    r.elapsed+=dt;
    const contact=j===206;
    p.steps.wind=contact ? 1 : j>=195 && j<207 ? .42 : 0;
    p.steps.effort=(1+Math.sin(j*.071))*.5;
    p.setCheer(Math.max(0,Math.min(1,(j-249)/17,(370-j)/24)));
    mate.goalReaction=.84*Math.max(0,Math.min(1,(j-265)/22,(381-j)/15));
    rival.goalReaction=-.93*Math.max(0,Math.min(1,(j-242)/17,(378-j)/34));
    const before=r.count;
    r.record(dt,0,contact);
    if(r.count!==before)frames.set(r.count-1,sample());
    else if(contact)frames.set(before-.5,sample());
    if(j===231)r.markGoal(r.players.indexOf(p));
  }
  if(!r.start(0)) throw Error('Не записан повтор');
  let peak=0,hits=0,smiles=0,blinks=0,tested=0,paired=0;
  let narrow=1,wide=0,tipLow=1,tipHigh=0;
  const checked=new Set();
  do {
    for(const [i,ref] of frames){
      if(i<r.seg.from || i>r.seg.to)continue;
      r.pos=i;
      r._showFrame(0);
      updateEyes(m,far);
      const view=sample();
      for(let k=0;k<view.length;k++)peak=Math.max(peak,Math.abs(view[k]-ref[k]));
      if(i%1 && view[14]>.99)hits++;
      if(view[15]>.6)smiles++;
      // Даже на вершине празднования движения челюсти и языка
      // продолжаются. Учитываем обе формы, которые двигают челюсть.
      if(view[16]>.999){
        const open=view[16]+view[17];
        narrow=Math.min(narrow,open);
        wide=Math.max(wide,open);
        tipLow=Math.min(tipLow,view[21]);
        tipHigh=Math.max(tipHigh,view[21]);
      }
      if(view[2]>.9)blinks++;
      if(view[view.length-2]>.38 && view[view.length-1]<-.29)paired++;
      checked.add(i);
      tested++;
    }
  } while(r._nextSegment());
  if(!(peak<.001 && hits && smiles && blinks && paired && tested>checked.size))
    throw Error('Мимика в повторе '+JSON.stringify({peak,hits,smiles,blinks,paired,tested}));
  if(!(narrow>.66 && wide<=1.001 && wide-narrow>.14 && tipHigh-tipLow>.16))
    throw Error('Застывший крик '+JSON.stringify({narrow,wide,tipLow,tipHigh}));
  return {unique,lashes,neck,joins,motion,peak,hits,smiles,blinks,paired,tested,frames:checked.size,
    narrow,wide,tipLow,tipHigh};
}

// Отдельная вкладка. Здесь намеренно меняется состояние матча.
// Углы восстанавливаем по фактическим точкам суставов, без номеров клипов.
export function checkMotion({match:m}) {
  if (m.state!=='intro') throw Error('Нужна свежая игра до свистка');
  const p=m.teams[0].players[9], f=p.cloth;
  const leg=p.steps.limbs[0], dt=1/60;
  const world=bone=>bone.getWorldPosition(p.group.position.clone()).sub(p.group.position);
  const angle=(a,b)=>{const d=world(b).sub(world(a));return Math.atan2(d.z,-d.y)*180/Math.PI;};
  const handBind=leg.restArm.clone().multiply(leg.restFore).multiply(leg.restHand).invert();
  const palm=p.group.position.clone(), rotation=leg.hand.quaternion.clone();
  const fail=[];
  const ok=(v,t)=>{if(!v) fail.push(t);};
  const report={};
  m.state='play';
  m.toucher=m.controlled=null;
  p.guarding=false;
  for (const speed of [0,1.5,4.2,7.8]) {
    p.reset(0,-10,0);
    p.vel.set(0,0,speed);
    let heels=-1, pump=-180, low=90, high=-90, wrist=0, toe=2, height=0;
    let heelT, armT, front=-1, rear=1, minElbow=180, maxElbow=0;
    let flexInFlight=0, tiltAtHeel=0, palmAngle=0;
    for(let j=0;j<200;j++) {
      p.group.position.addScaledVector(p.vel,dt);
      m.ball.mesh.position.copy(p.group.position).z+=12;
      p._updateAnim(dt,speed);
      if(j<60) continue;
      const y=world(leg.foot).y / p.model.scale.y;
      const a=angle(leg.arm,leg.fore);
      // Угол между голенью и подъёмом в фазе возврата пятки.
      // Ноль на шкале стопы — положение с шипами на газоне.
      const toeLine=world(leg.toe).sub(world(leg.foot));
      const tilt=Math.atan2(-toeLine.y,toeLine.z)*180/Math.PI-31;
      if(y>.34 && p.steps.phase<.49)
        flexInFlight=Math.max(flexInFlight,Math.abs(tilt+angle(leg.lower,leg.foot)));
      if (y>heels) { heels=y; heelT=p.steps.phase; tiltAtHeel=tilt; }
      if (a>pump) { pump=a; armT=p.steps.phase; }
      const bend=angle(leg.upper,leg.lower)-angle(leg.lower,leg.foot);
      const elbow=world(leg.hand).sub(world(leg.fore)).angleTo(
        world(leg.fore).sub(world(leg.arm)))*180/Math.PI;
      minElbow=Math.min(minElbow,elbow);
      maxElbow=Math.max(maxElbow,elbow);
      leg.hand.getWorldQuaternion(rotation).multiply(handBind);
      palm.set(0,-1,0).applyQuaternion(rotation);
      palmAngle=Math.max(palmAngle,Math.asin(Math.abs(palm.y))*180/Math.PI);
      const z=world(leg.hand).z/p.model.scale.z;
      front=Math.max(front,z); rear=Math.min(rear,z);
      low=Math.min(low,bend);
      high=Math.max(high,bend);
      height=Math.max(height,world(leg.upper).y/p.model.scale.y);
      toe=Math.min(toe,world(leg.toe).y);
      wrist=Math.max(wrist,leg.hand.quaternion.angleTo(leg.restHand));
      if (!f.pose.every(Number.isFinite)) throw Error('Нет координат ткани');
    }
    const round=n=>Math.round(n*1000)/1000;
    report[speed]={heel:round(heels),heelT:round(heelT),armT:round(armT),bend:[round(low),round(high)],
      height:round(height),wrist:round(wrist),toe:round(toe),swing:[round(rear),round(front)],
      elbow:[round(minElbow),round(maxElbow)],tiltAtHeel:round(tiltAtHeel),flexInFlight:round(flexInFlight),palm:round(palmAngle)};
    ok(toe>-.009 && toe<.03, 'Опора на газон '+speed);
    if (!speed) ok(high<35 && low>4 && height>.94,'Свободная стойка');
    if (speed===1.5) {
      ok(front-rear>.4 && front-rear<.59,'Естественный размах при ходьбе');
      ok(minElbow>11 && maxElbow<42,'Локоть не выпрямляется до упора');
    }
    if (speed>7) {
      ok(rear<-.075 && rear>-.24,'Кисть уходит за таз на быстром беге');
      ok(palmAngle<32,'Ладонь повёрнута к груди, без резкого проворота вниз');
      ok(tiltAtHeel>72 && tiltAtHeel<110 && flexInFlight<27,
        'Вверху пятки носок направлен вниз вместе с голенью');
    }
    if (speed>=4) {
      ok(heelT>.30 && heelT<.425,'Возврат пятки '+speed);
      ok(wrist>.04,'Инерция кисти '+speed);
      ok(armT>.12 && armT<.235,'Противоход плеча '+speed);
      ok(high<145 && low>6,'Предел колена '+speed);
    }
  }
  // При приближении навеса пружиним до замаха. Тот же мяч на газоне
  // не должен заставить всех ближайших игроков одновременно присесть.
  const posture = lob=>{
    p.reset(0,-10,0);
    const b=m.ball.mesh.position, height=[];
    for(let j=0;j<80;j++) {
      b.set(0,lob?1.19:.11,-10+Math.max(2,17-j*.29));
      p._updateAnim(dt,0);
      height.push(world(p.steps.hips).y/p.model.scale.y);
    }
    return height;
  };
  const flat=posture(false), high=posture(true);
  const drop=flat.map((v,i)=>v-high[i]);
  ok(Math.max(...drop.slice(0,26))<.002 && drop.at(-1)>.024 && drop.at(-1)<.066,
    'Опора перед верховым мячом');
  ok(drop.every((v,i)=>!i||Math.abs(v-drop[i-1])<.012),'Плавная подготовка к навесу');
  report.lobMm=Math.round(1000*drop.at(-1));
  if (fail.length) throw Error(fail.join(', ')+' '+JSON.stringify(report));
  return report;
}

// Сгиб передних шипов нужно мерить по оболочке бутсы. Сустав на подъёме
// может быть выше газона даже тогда, когда подошва далеко под ним.
export function checkSoles({match:m}) {
  if (m.state!=='intro') throw Error('Нужна новая вкладка');
  const p=m.teams[0].players[9], kit=p.kitMesh, pos=kit.geometry.getAttribute('position');
  const v=p.group.position.clone(), studs=[], report=[];
  for (let i=0;i<pos.count;i++) if (pos.getY(i)<.028) studs.push(i);
  if (!studs.length) throw Error('Нет подошвы');
  m.state='play';
  m.controlled=m.toucher=null;
  const dt=1/60;
  for (const [x,z] of [[0,0],[0,1.5],[0,4.2],[0,7.8],[-2.8,0],[0,-3.2]]) {
    let low=Infinity,contacts=0;
    p.reset(0,-6,0);
    p.vel.set(x,0,z);
    for(let j=0;j<150;j++) {
      p.group.position.addScaledVector(p.vel,dt);
      m.ball.mesh.position.copy(p.group.position).z+=12;
      p._updateAnim(dt,p.vel.length());
      if (j<60) continue;
      p.group.updateMatrixWorld(true);
      let sole=Infinity;
      for(const i of studs) {
        kit.getVertexPosition(i,v).applyMatrix4(kit.matrixWorld);
        sole=Math.min(v.y,sole);
      }
      if (sole<.017) contacts++;
      low=Math.min(low,sole);
    }
    report.push({x,z,lowestMm:Math.round(low*1000),contacts});
    if (!(low>-.007 && contacts>=20)) throw Error('Подошва не на газоне '+JSON.stringify(report.at(-1)));
  }
  return report;
}

export async function checkFabric({match:m}) {
  const {FrameBlend}=await import('../src/frame-blend.js');
  if (m.state!=='intro') throw Error('Нужна новая вкладка');
  const p=m.teams[1].players[2], f=p.cloth, r=m.replay, frame=new FrameBlend(m);
  if (new Set(m.allPlayers.map(o=>o.cloth.pose)).size!==22) throw Error('Чужая форма');
  // На общем плане у игрока своя короткая сетка. Маску смотрим на полной.
  chooseBody(p.kitMesh,1);
  const geom=p.kitMesh.geometry, mask=geom.getAttribute('aCloth'), pos=geom.getAttribute('position');
  const pins=new Map(), active=[0,0,0,0];
  for(let i=0;i<pos.count;i++) {
    const key=[pos.getX(i),pos.getY(i),pos.getZ(i)].join(',');
    const w=mask.getX(i), row=mask.getZ(i);
    const state=[w,mask.getY(i),row,mask.getW(i)].join(',');
    if(pins.has(key) && pins.get(key)!==state) throw Error('Разошлись копии вершины на шве');
    pins.set(key,state);
    if (!w) continue;
    if (pos.getY(i)<.59 || pos.getY(i)>1.558) throw Error('Сместились бутсы или воротник');
    active[row<0?3:row<2?0:row<4?1:2]++;
  }
  if (active.some(n=>n<100)) throw Error('Нет маски свободного участка '+active);
  const dt=1/60;
  const trace=[];
  const long=m.allPlayers.filter(o=>o.hair?.motion?.guides.count);
  if(!['tied','loose'].every(kind=>long.some(o=>o.hair.motion.kind===kind)))
    throw Error('В составе не хватает одной из двух длинных причёсок');
  const heads=[...long,p].filter(o=>o.hair?.motion);
  const hairs=()=>heads.map(o=>o.hair.motion.pose.slice());
  for(let i=0;i<long.length;i++)long[i].reset(i*2-4,-8,0);
  const error=(a,b)=>a.reduce((max,x,i)=>Math.max(max,Math.abs(x-b[i])),0);
  p.reset(0,-8,0);
  m.state='play';
  m.controlled=m.toucher=null;
  r.stop();
  m.ball.mesh.position.copy(p.group.position).z+=.7;
  let mixError=0, asymmetry=0, torque=0;
  for (let j=0;j<366;j++) {
    const speed=j<180?7.8:j<260?Math.max(0,7.8-(j-180)*.28):3.2;
    p.group.rotation.y=p.rot=j<262 ? 0 : Math.min(1.76,(j-262)*.092);
    p.vel.set(Math.sin(p.rot)*speed,0,Math.cos(p.rot)*speed);
    frame.capture();
    const from=f.pose.slice(),startHair=hairs();
    p.group.position.addScaledVector(p.vel,dt);
    m.ball.mesh.position.copy(p.group.position).z+=.7;
    p._updateAnim(dt,speed);
    // У двух игроков разные траектории, поворот головы и инерция.
    // Ошибочная адресация общей записи даст чужую причёску в повторе.
    for(let i=0;i<long.length;i++){
      const other=long[i],turn=(i%2?-1:1)*p.rot;
      other.group.rotation.y=other.rot=turn;
      other.vel.set(Math.sin(turn)*speed,0,Math.cos(turn)*speed);
      other.group.position.addScaledVector(other.vel,dt);
      other._updateAnim(dt,speed);
    }
    const end=f.pose.slice(),endHair=hairs();
    frame.show(.37);
    mixError=Math.max(mixError,error(f.pose,end.map((x,i)=>from[i]+.37*(x-from[i]))));
    for(let h=0;h<heads.length;h++){
      const mid=startHair[h].map((v,k)=>v+.37*(endHair[h][k]-v));
      mixError=Math.max(mixError,error(mid,heads[h].hair.motion.pose));
    }
    frame.restore();
    if(heads.some((o,h)=>error(o.hair.motion.pose,endHair[h])))throw Error('Волосы не восстановились после вывода кадра');
    if (error(end,f.pose)) throw Error('Межкадровая поза осталась в физике');
    asymmetry=Math.max(asymmetry,Math.abs(end[65]-end[97]));
    torque=Math.max(torque,Math.abs(f.shear[1]));
    const count=r.count;
    r.elapsed+=dt;
    r.record(dt,1);
    if (count!==r.count) trace.push({pose:end,effort:p.steps.effort,hair:endHair});
    if(j===260) r.markGoal(r.players.indexOf(p));
  }
  if(long.some((o,i)=>!trace.some(x=>x.hair[i].some(v=>Math.abs(v)>.027))))throw Error('Волосы в беге неподвижны');
  const savedHair=hairs(),speeds=heads.map(o=>o.hair.motion.velocity.slice());
  if (!(torque>.005 && torque<=.0151)) throw Error('Поворот не сдвинул подол');
  if (mixError>1e-7 || asymmetry<.012 || !r.start(1)) throw Error('Не записались штанины или повтор '+JSON.stringify({mixError,asymmetry,count:r.count}));
  let maxError=0, tailError=0, frames=0;
  const velocity=f.velocity.slice(), saved=trace.at(-1).pose;
  do {
    for (let step=0;step<20;step++) {
      r.pos=r.seg.from+(r.seg.to-r.seg.from)*step/20;
      r._showFrame(0);
      const i=Math.floor(r.pos), amount=r.pos-i;
      const a=trace[i],b=trace[i+1]||a;
      maxError=Math.max(maxError,error(f.pose,a.pose.map((x,k)=>x+amount*(b.pose[k]-x))));
      if (Math.abs(p.replayEffort-(a.effort+amount*(b.effort-a.effort)))>1e-6) throw Error('Дыхание в повторе');
      for(let h=0;h<heads.length;h++){
        const sample=a.hair[h].map((x,k)=>x+amount*(b.hair[h][k]-x));
        const hair=heads[h].hair.motion;
        tailError=Math.max(tailError,error(sample,hair.pose));
        if(error(hair.velocity,speeds[h]))throw Error('Повтор изменил скорость волос');
      }
      if (error(velocity,f.velocity)) throw Error('Повтор изменил скорость узлов');
      frames++;
    }
  } while (r.skipSegment());
  if(!(tailError<.0000103) || heads.some((o,h)=>error(o.hair.motion.pose,savedHair[h])))
    throw Error('Отклонение волос в повторе '+tailError);
  if (error(saved,f.pose)) throw Error('После повтора осталась форма из прошлого');
  if (maxError>.000126) throw Error('Отклонение ткани '+maxError);
  return {active,frames,mm:1000*maxError,asymmetry,torque,mixError,tailError,bytes:r.fabric.byteLength};
}
