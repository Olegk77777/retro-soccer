// На обложке после загрузки фигур. Та же скорость, тот же газон, разный путь.
import { flightPath,predictGoalPlane } from '../src/ai/steering.js';

export function checkPuddles({match,scene,ball,camera,crt,CONFIG:C}=window.DBG) {
  const r=scene.userData.rain, checks=[], dt=1/60, pos=ball.mesh.position;
  const game={state:'play',replay:{elapsed:0},allPlayers:[],ball};
  const names=['weather','conditions','lastConditions','light','pitchWear'].map(s=>'f98.'+s);
  const saved=names.map(k=>localStorage.getItem(k));
  const old=C.weather.mode,wear=document.getElementById('set-wear').value;
  const set=(key,value)=>{
    const select=document.getElementById('set-'+key);
    select.value=value;
    select.dispatchEvent(new Event('change'));
  };
  const check=(v,k)=>{if(!v)throw Error(k);checks.push(k);};
  const show=(t,tape)=>r.update(camera,crt.height,t,null,tape);
  const kit=p=>p.kitMesh.material.userData.stains;
  const still=target=>target.every(v=>!v);
  const same=(target,values)=>target.every((v,i)=>v===values[i]);
  function pass(x,z,v,plane,y=C.ball.radius,vy=0,frames=18) {
    r.reset();ball.reset();
    game.replay.elapsed=0;
    pos.set(x,y,z);
    ball.vel.set(v,vy,0);
    // Бывают удары справа налево и слева направо в обеих половинах поля.
    const goal=predictGoalPlane(ball,plane,2,Math.sign(v)), path=[];
    flightPath(ball,(x,y,z,t,s)=>{path.push({x,y,z,s});},1,dt);
    let error=0,rebound=0,cross=0;
    for(let i=0;i<frames;i++){
      const before=pos.x;
      game.replay.elapsed+=dt;
      ball.update(dt);
      r.bounce(game);
      const q=path[i];
      error=Math.max(error,Math.hypot(q.x-pos.x,q.y-pos.y,q.z-pos.z,q.s-ball.vel.length()));
      if(ball.landSpeed>0)rebound=Math.max(rebound,ball.vel.y);
      if((pos.x-plane)*v>=0 && !cross){
        cross=(i+(plane-before)/(pos.x-before))*dt;
        error=Math.max(error,Math.abs(ball.vel.length()-goal.speed),Math.abs(cross-goal.t));
      }
    }
    check(cross>0 && error<1e-5,'Путь и пересечение плоскости совпали на участке '+x+', '+z);
    return {speed:Math.abs(ball.vel.x),count:r.count,rebound,loss:1-Math.abs(ball.vel.x/v)/C.ball.rollFriction**frames};
  }
  try {
    set('weather','rain');set('wear','50');
    check(ball.getPitchWear()===.5,'Мяч получил текущий износ поля');
    const plain=pass(11,0,16,14);
    const centre=pass(-3,1.22,16,0);
    const right=pass(47,-1.1,16,50);
    const left=pass(-47,2.1,-16,-50);
    check(!plain.count && Math.abs(plain.loss)<1e-6,'Без стоячей воды чистое качение');
    for(const q of [centre,right,left])
      check(q.count>=2 && q.count<10 && q.loss>.035 && q.loss<.125,'Умеренное замедление в луже и раздельные брызги');
    show(.3);
    check(r.spray.geometry.instanceCount>0 && r.motion.getZ(0)<-1,'Низкие волны от катящегося мяча');
    const high=pass(47,-1.1,16,50,1.8,3);
    check(!high.count && !ball.waterHit.depth,'Нет следа от полёта над водой');
    const bounce=pass(48.75,-1.1,8,50,1.24,-4.7);
    check(bounce.count===1 && r.log[6]<0 && r.log[6]>-1,'На первом отскоке один венец');
    const grass=pass(12,-1.1,8,13.25,1.24,-4.7);
    check(bounce.speed<grass.speed && bounce.rebound<grass.rebound,'На воде гаснут и скорость, и высота');
    set('wear','0');
    const fresh=pass(-3,1.22,16,0);
    set('wear','100');
    const worn=pass(-3,1.22,16,0);
    check(fresh.speed>worn.speed,'Вода в низине прибавляется с износом');
    set('wear','50');
    r.reset();ball.reset();
    pos.set(50,C.ball.radius,-1.1);
    for(let i=0;i<60;i++){ball.update(dt);r.bounce(game);}
    check(!r.count && !ball.waterHit.depth,'Покой в воде без постоянных всплесков');

    // Настоящий шаг с опорой, подкат и броски двух вратарей.
    const [a,b,c,g1,g2]=[19,3,7,0,11].map(i=>match.roster[i]);
    const list=game.allPlayers=[a,b,g1,g2];
    a.reset(-7,1.28,Math.PI/2);
    b.reset(-1.6,1.18,Math.PI/2);
    // Один курс в мировых осях — разные руки при смене ворот.
    g1.reset(-50,.5,Math.PI/2);g2.reset(50,.5,-Math.PI/2);
    pos.set(16,C.ball.radius,14);
    b.startTackle(1,0);
    g1.startKeeperDive(0,-1,{speed:3.2});
    g2.startKeeperDive(0,-1,{speed:3.2});
    for(let j=0;j<85;j++) {
      game.replay.elapsed=(j+1)*dt;
      b.updateTackle(dt,ball);
      for(const p of list)p.aiUpdate(dt,{x:p===a?1:0,z:0},{sprint:p===a,ball});
      r.step(game);
    }
    show(1.43);
    check(kit(a)[0]+kit(a)[1]>kit(a)[2]+kit(a)[3] && kit(a)[2]+kit(a)[3]>0,'Брызги достигают подола, шорты грязнее');
    let near=0;
    for(let i=0;i<r.count;i++) {
      if(Math.abs(r.log[8*i+6]-.14)<.001 && Math.abs(r.log[8*i])<2.4 && r.log[8*i+7]>.59)near++;
    }
    check(near>0 && near<=2,'Один импульс от быстрой опоры в центральной луже');
    check(kit(b)[4]>.12 && kit(b)[8]>.07,'Бедро и плечо при подкате');
    check(kit(g1)[8]>kit(g1)[9] && kit(g2)[9]>kit(g2)[8],'Вратари упали на разные рукава');
    let landings=0;
    for(let i=0;i<r.count;i++)if(Math.abs(r.log[8*i])>46 && r.log[8*i+6]>.2)landings++;
    check(landings>=1 && landings<=2,'Вратарь поднимает воду один раз за приземление');
    check(still(kit(c)),'Остальные игроки не окрашиваются за компанию');
    const before=list.map(p=>kit(p).slice());
    show(0);
    check(list.every(p=>still(kit(p))),'Перемотка до контакта очищает вещи');
    show(19);
    check(list.every((p,i)=>same(kit(p),before[i])),'Ливень не смыл застарелые следы');
    const tape=r.excerpt(17,21);
    check(!tape.count && tape.dirt.bytes>0,'Даже тихий отрезок получает грязь с предыдущих минут');
    r.reset();
    check(list.every(p=>still(kit(p))),'На новый матч снова чистая форма');
    show(19,tape);
    check(list.every((p,i)=>same(kit(p),before[i])),'Независимый повтор после очистки живой истории');
    show(19);
    check(list.every(p=>still(kit(p))),'После повтора восстановили форму матча');
    set('weather','dry');
    const fly=pass(47,-1.1,16,50,1.8,3);
    check(high.speed===fly.speed,'Дождь не тормозит навесы');
    const dry=pass(-3,1.22,16,0);
    check(!dry.count && Math.abs(dry.loss)<1e-6,'На сухом поле нет сопротивления лужи');
    return {checks,plain,centre,left,right,bounce,grass,near};
  } finally {
    ball.reset();r.reset();
    set('wear',wear);set('weather',old);
    names.forEach((k,i)=>saved[i]==null?localStorage.removeItem(k):localStorage.setItem(k,saved[i]));
  }
}

// При замене место на поле остаётся за слотом, следы — за футболистом.
// Проверяем и тот короткий участок, когда в кадре находятся оба игрока.
export async function checkRainSub({match:m,scene,camera,crt,CONFIG:C}=window.DBG) {
  const checks=[],r=scene.userData.rain,dt=1/60,was=C.weather.mode;
  const check=(v,k)=>{if(!v)throw Error(k);checks.push(k);};
  try {
    C.weather.mode='rain';
    r.set(true);r.reset();
    m.chooseTeam(0);m.kickoff(0);
    m.clock=1490;
    const team=m.teams[0],bench=team.bench,first=team.kickPair[0];
    const off=first.kitMesh.material.userData;
    for(let i=0;i<36;i++)r.dirt.step(off.stains,8+i*.3,1,.9,.5);
    r.update(camera,crt.height,20,null);
    const tape=r.excerpt(19,21),stain=off.stains[0];
    check(stain>.05 && bench.add(first,bench.pool[bench.pool.length-1]),'Испачканный игрок готов к замене');
    check(m.changes.next(),'Начало замены');
    const sub=m.changes.item.on;
    await sub.modelReady;
    const incoming=sub.kitMesh.material.userData;
    check(Number.isFinite(incoming.mud.z),'Рисунок ткани готов до назначения игрового места');
    check(incoming.stains!==off.stains && incoming.stains.every(v=>!v),'На бровке запасной в чистом комплекте');
    for(let i=0;i<66;i++)m.changes.advance(dt);
    m.changes.apply();
    r.update(camera,crt.height,22,null);
    check(sub.homeIdx===first.homeIdx && !incoming.stains[0] && off.stains[0]===stain,'Грязь не наследуется по позиции');
    r.dirt.step(incoming.stains,23,1,.82,.76);
    r.update(camera,crt.height,24,null);
    const fresh=incoming.stains[0];
    check(fresh>0 && fresh<stain,'Новые брызги у вышедшего игрока');
    r.update(camera,crt.height,20,null,tape);
    check(!incoming.stains[0] && off.stains[0]===stain,'На повторе только прежняя форма');
    r.update(camera,crt.height,24,null);
    check(incoming.stains[0]===fresh,'Выход из повтора возвращает форму запасного');
    r.reset();
    check(!off.stains[0] && !incoming.stains[0],'Оба комплекта выстираны перед новым матчем');
    return {checks};
  } finally {
    r.reset();C.weather.mode=was;r.set(C.weather.wet);
  }
}
