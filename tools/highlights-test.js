// Запуск на обложке в свежей вкладке. Три удара в разные минуты
// и в разные ворота. После свистка исходная запись пустая.
import {matchRandom,sequence} from '../src/match-random.js';

export function checkHighlights({match:m,ball:b,goals:g,input,CONFIG:C,review:v,camera,camLook}=window.DBG,keep=false) {
  const original=matchRandom.next,r=m.replay,book=r.highlights,dt=1/60;
  const human=m.teams.indexOf(m.humanTeam),checks=[];
  const ok=(cond,t)=>{if(!cond)throw Error(t+' '+JSON.stringify(book.clips.map(c=>[c.kind,c.minute,c.bytes])));
    checks.push(t);};
  const step=()=>{
    m.update(dt);
    if(!m.interval && m.state!=='celebration' && m.state!=='replay') {
      const e=b.update(dt);g.update(dt,m.allPlayers);
      if(e==='goal')m.onGoal();
    }
  };
  function strike(kind,clock) {
    m.clock=clock;m.kickoff(0);m.state='play';m.opening=10;m.introCam=null;
    g.reset();input.clear();matchRandom.next=sequence(38);
    const t=m.teams[0],u=m.teams[1],s=t.side,p=t.players[9],k=u.keeper;
    const dx=C.field.length/2, post=kind==='post', keep=kind==='save';
    const z=post?C.goal.width/2+C.goal.postRadius:0;
    for(const [i,q] of m.allPlayers.entries())q.reset(-s*(i+7),24-i*1.8,s*Math.PI/2);
    k.reset(s*(dx-1.3),keep?0:15,-s*Math.PI/2);
    p.reset(s*(dx-13.47),z,s*Math.PI/2);
    b.mesh.position.set(s*(dx-13),C.ball.radius,z);
    m.setControlled(p,.22);m.contact(p);m.toucher=p;p.isToucher=p.keptTouch=true;
    for(let n=0;n<32;n++) {r.elapsed+=dt;r.record(dt,0);}
    ok(p.aiKick(b,{x:s,z:0},keep?17:25,keep?3.5:4,0,'instep'),'Мяч отправлен '+kind);
    p.recordShot();
    for(let n=0;n<145;n++)step();
    book.flush(r);
    ok(book.clips.at(-1)?.kind===kind,'Сохранён эпизод '+kind);
  }
  function current() {
    return JSON.stringify([m.score,m.state,m.clock,m.fixture.period,m.stats,r.head,r.count,r.playTime,r.playing,
      r.sounds.next,b.dent,b.mesh.position,b.mesh.quaternion,b.vel,camera.position,camera.quaternion,camera.fov,camLook,
      ...r.players.map(p=>[p.group.position,p.group.rotation,p.hair?.motion?.pose,p.cloth?.pose,
        p.poseBlend.bones.map(q=>q.quaternion)]),
      ...r.nets.map(o=>o.panel.positions)]);
  }
  try {
    m.chooseTeam(0);m.clock=0;m.score=[0,0];m.kickoff(0);
    strike('goal',422);
    const goal=book.clips[0].tape;
    ok(goal.nets.some(net=>net.frames.some(a=>a?.some(x=>x!==0))),'Сетка хранит удар');
    m.endPeriod(true);m.nextPeriod();
    ok(book.clips.length===1 && m.fixture.period===2,'Гол пережил перерыв');
    strike('save',3160);
    strike('post',4302);
    m.kickoff(0);m.fullTime();
    ok(!r.count && book.clips.length===3 && book.bytes<=C.replay.highlights.bytes,'Три эпизода после очистки');
    const base=current(),speed=v.speed;
    document.getElementById('report-review').click();
    ok(v.active && v.r===goal,'С первого момента');
    ok(v.view.shot==='auto' && v.playbackRate()===1,'В отчёте начинается Кино');
    v.seek(v.r.goalFrame);
    ok(v.playbackRate()===1,'Гол в обычном темпе');
    for(const rate of [.25,.5,1]){
      document.getElementById('review-rate').click();
      ok(v.playbackRate()===rate,'Ручной темп '+rate);
    }
    try {
      v.show(camera,camLook,0);
      ok(camera.position.distanceTo(b.mesh.position)>16,'Дальний план атаки');
    } finally {v.restore();}
    ok(current()===base,'Кино не сдвигает кадр матча');
    for(const [i,c] of book.clips.entries()) {
      v.select(i);
      for(const u of [0,.5,1]) {
        v.angle(i);v.seek(v.r.goalFrame+u);
        try {
          v.show(camera,camLook,0);
          ok(r.playing && Math.abs(r.playTime-c.at)<.06,'Часы эпизода '+c.kind);
          if(u===0)ok(Math.abs(b.mesh.position.x)>C.field.length/2-6,
            'Действие у ворот '+c.kind);
        } finally {v.restore();}
        ok(current()===base,'Возврат живой сцены '+i+' '+u);
      }
    }
    v.select(0);v.angle(7);v.pos=v.to-.25;
    for(let i=0;i<2;i++){try{v.show(camera,camLook,.05);}finally{v.restore();}}
    ok(v.item===1 && v.r===book.clips[1].tape,'Переход к следующему моменту');
    ok(v.view.shot==='crane','Ручной ракурс сохранён между эпизодами');
    v.jump(1);ok(v.r===book.clips[2].tape,'Штанга во втором тайме');
    v.close();ok(!v.active && v.r===r && current()===base,'Закрытие и возврат к свистку');
    ok(v.speed===speed,'Темп ручного повтора восстановлен');
    if(!keep) {
      m.nextPeriod();
      ok(!book.bytes && !book.clips.length && !book.pending,'Чистый реванш');
    }
    return checks;
  } finally {
    matchRandom.next=original;
    if(!keep) {
      if(v.active)v.close();
      m.chooseTeam(human);m.clock=0;m.score=[0,0];g.reset();m.kickoff(0);
    }
  }
}
