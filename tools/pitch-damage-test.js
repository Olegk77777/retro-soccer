// До свистка в свежей вкладке после загрузки моделей. Нужен реальный
// WebGL: сверяем содержимое двух каналов карты до и после перемотки.
import { FOOT, STRIKE, SLIDE, LAND } from '../src/pitch-damage.js';
import { damageRig } from '../src/ground-marks.js';

export function checkPitchDamage({match:m,ball,scene,renderer,CONFIG:C}=window.DBG) {
  const {rain,divots:d}=scene.userData, log=d.damage;
  const checks=[],ok=(v,k)=>{if(!v)throw Error(k);checks.push(k);};
  const gl=renderer.getContext(),old=C.weather.mode, dt=1/60;
  const game={state:'play',replay:{elapsed:0},allPlayers:[],ball};
  const mode=id=>{C.weather.mode=id;rain.set(C.weather.wet);};
  const time=t=>game.replay.elapsed=t;
  // Во время печати наклейки у Three может быть подключён асинхронный
  // буфер чтения. На время проверки читаем в массив и возвращаем буфер.
  function sample(x,z,size) {
    const rt=d.marks.target, prev=renderer.getRenderTarget(), buf=new Uint8Array(4*size*size);
    const pack=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    try {
      if(pack)gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
      renderer.setRenderTarget(rt);
      gl.readPixels(Math.round((.5+x/C.field.length)*rt.width-size/2),
        Math.round((.5+z/C.field.width)*rt.height-size/2),
        size,size,gl.RGBA,gl.UNSIGNED_BYTE,buf);
    } finally {
      renderer.setRenderTarget(prev);
      if(pack)gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);
    }
    return buf;
  }
  const sum=(a,j)=>{let n=0;for(let i=j;i<a.length;i+=4)n+=a[i];return n;};
  const same=(a,b)=>a.every((v,i)=>v===b[i]);
  try {
    m.chooseTeam(-1);m.clock=0;m.kickoff(0);d.reset();
    ball.reset();ball.seq=0;ball.mesh.position.set(6,C.ball.radius,3);
    ball.vel.set(24,2,1);
    for(const id of ['dry','fog','snow']) {
      mode(id);ball.seq++;d.step(game);rain.step(game);
      ok(!log.count,'Без дождя мокрый грунт не срывается, '+id);
    }
    mode('rain');rain.reset();d.reset();
    const [runner,tackler,g1,g2]=[19,3,0,11].map(i=>m.roster[i]);
    runner.reset(-6,9.8,Math.PI/2);
    tackler.reset(-1,0,Math.PI/2);
    g1.reset(-50,.5,Math.PI/2);g2.reset(50,.5,-Math.PI/2);
    game.allPlayers=[runner,tackler,g1,g2];
    ball.seq++;time(.1);d.step(game);d.show(.1);
    const {marks}=d, spray=marks.sod.mesh;
    ok(log.count===1 && log.data[6]===STRIKE && spray.visible,'Отрыв дернины за мячом при ударе');
    ok(spray.geometry.instanceCount===1 && damageRig.uMarked.value===1,'Один удар даёт один выброс');
    const kick=sample(6,3,32);
    ok(sum(kick,0)>0 && sum(kick,1)>0,'Срез подошвой и мягкая примятая кромка на карте');
    ok(!sum(sample(0,0,120),0),'Удар в стороне не красит центральный круг');
    tackler.startTackle(1,0);
    g1.startKeeperDive(0,-1,{speed:3.2});g2.startKeeperDive(0,-1,{speed:3.2});
    let mid;
    for(let i=1;i<=90;i++) {
      time(.1+i*dt);
      tackler.updateTackle(dt,ball);
      for(const p of game.allPlayers)p.aiUpdate(dt,{x:p===runner?1:0,z:0},{sprint:p===runner,ball});
      d.step(game);rain.step(game);d.show(game.replay.elapsed);
      if(i===21)mid=sample(0,0,120);
    }
    const kinds=kind=>{
      let n=0;
      for(let i=0;i<log.count;i++)if(log.data[i*8+6]===kind)n++;
      return n;
    };
    ok(kinds(STRIKE)===1 && kinds(FOOT)>1,'Есть опоры в беге, удар не задвоился');
    ok(kinds(SLIDE)>=3 && kinds(SLIDE)<16,'Подкат идёт по пройденным сантиметрам');
    ok(kinds(LAND)===2,'Два вратаря приземлились по одному разу');
    const final=sample(0,0,120),n=log.count;
    ok(sum(mid,1)>0 && sum(final,1)>sum(mid,1),'В движении борозда удлиняется');
    ok(sum(sample(50,.5,74),1)>0 && sum(sample(-50,.5,74),1)>0,'Дёрн сбит под обоими бросками');
    d.show(40);
    ok(!spray.visible && same(final,sample(0,0,120)),'Комья осели, след остался');
    time(2);game.replay.playing=true;ball.seq++;
    d.step(game);rain.step(game);
    ok(log.count===n,'Повтор не добавил ни одной опоры');
    d.show(.45);
    ok(spray.visible && same(mid,sample(0,0,120)),'При перемотке вернулись разлёт и точная форма борозды');
    d.show(.1);
    ok(same(kick,sample(6,3,32)) && !sum(sample(0,0,120),1),'До подката остался только удар');
    d.show(0);
    ok(!damageRig.uMarked.value && !spray.visible,'До первой опоры чистое поле');
    d.show(5);
    ok(same(final,sample(0,0,120)),'Кадр в один проход совпадает с 90 шагами по отдельности');
    mode('dry');game.replay.playing=false;
    d.step(game);rain.step(game);d.show(6);
    ok(log.count===n && same(final,sample(0,0,120)),'После дождя старый след не исчезает');
    // Старый эпизод за пределами кольца движений. Несколько порций карты.
    for(let i=0;i<8700;i++)log.foot(7+i*.015,22,13,5,2,{x:.6,y:0,z:0},.2,false);
    log.cut(150,11,0,1,0,1,STRIKE);
    d.show(151);
    ok(sum(sample(11,0,16),1)>0 && sum(sample(22,13,16),0)>0,'Есть первая и последняя порция карты');
    d.show(.45);
    ok(same(mid,sample(0,0,120)) && !sum(sample(22,13,16),0),'В старом эпизоде отсутствуют более поздние следы');
    m.clock=45*60;m.state='halftime';m.nextPeriod();d.show(151);
    ok(log.count>8700 && same(final,sample(0,0,120)),'Смена ворот не переворачивает карту');
    m.state='fulltime';m.nextPeriod();d.show(151);
    ok(!log.count && !spray.visible && !damageRig.uMarked.value,'Чистый газон в новой игре');
    ok(gl.getError()===gl.NO_ERROR,'Чтение карты и возврат цели рендера без ошибок');
    return {checks};
  } finally {d.reset();rain.reset();ball.reset();mode(old);}
}
