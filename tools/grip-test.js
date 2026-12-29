// На обложке после загрузки моделей. Реальная физика с воротами,
// запись повтора и разворот с клавиатуры в том же шаге, что у матча.
import { Vector3 } from 'three';
import { flightPath,predictGoalPlane } from '../src/ai/steering.js';
import { FOOT,SLIDE } from '../src/pitch-damage.js';

export function checkGrip({match:m,scene,input,ball:b,CONFIG:C}=window.DBG) {
  const {divots,rain}=scene.userData,d=divots.damage,r=m.replay;
  const dt=1/60,R=C.ball.radius,checks=[],pos=b.mesh.position;
  const check=(good,name)=>{if(!good)throw Error(name);checks.push(name);};
  const old=C.weather.mode, suspended=input.suspended;
  const key=(code,down)=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code}));

  function pass(dir,drop=false) {
    r.stop();b.reset();
    pos.set(13-2*dir,drop?R+.54:R,0);
    b.vel.set(17*dir,drop?-3:0,0);
    b.spin=1.4;
    const plane=13+.71*dir;
    const goal=predictGoalPlane(b,plane,1,dir),path=[],live=[];
    flightPath(b,(x,y,z,t,v)=>{path.push({x,y,z,v});},.65,dt);
    let error=0,peak=0,hop=0,water=0,toGoal=0,landing=0;
    for(let i=0;i<34;i++){
      r.elapsed+=dt;
      r.record(dt,0);
      live.push(pos.clone());
      const before=pos.x;
      b.update(dt);
      if(b.waterHit.lift>0)hop++;
      if(b.waterHit.depth>0)water++;
      if(b.landSpeed>0 && !landing)landing=b.vel.y;
      peak=Math.max(peak,pos.y-R);
      const q=path[i];
      error=Math.max(error,Math.hypot(q.x-pos.x,q.y-pos.y,q.z-pos.z,q.v-b.vel.length()));
      if(!toGoal && dir*(pos.x-plane)>=0)toGoal=(i+(plane-before)/(pos.x-before))*dt;
    }
    const end=pos.clone(),speed=b.vel.length(),count=d.count;
    for(let i=live.length-1;i>0;i--){
      r._showFrame(0,{pos:(i-1)*.5,to:r.count-1});
      error=Math.max(error,pos.distanceTo(live[i]));
    }
    check(d.count===count && !water,'Повтор не пишет следы, глина не даёт водяной всплеск');
    check(goal && Math.abs(goal.t-toGoal)<1e-6 && error<.00001,'Траектория, вратарь и обратный повтор совпадают');
    return {peak,hop,x:end.x,speed,landing};
  }

  try {
    C.weather.mode='rain';rain.set(true);rain.reset();
    m.clock=0;m.chooseTeam(0);m.kickoff(0);
    m.state='play';m.opening=8;m.introCam=null;m.clock=2240;
    const clear=pass(1),hard=pass(1,true);
    d.cut(r.elapsed,13,0,0,1,.95,SLIDE);
    const cross=pass(1),back=pass(-1);
    check(!clear.hop && cross.hop===1 && back.hop===1 && cross.peak>.015 && cross.peak<.075,
      'Одна низкая дуга на пересечении в обе стороны');
    divots.reset();
    for(let j=0;j<27;j++)d.write(r.elapsed,13,0,1,0,.15,FOOT,.25);
    const mud=pass(1),soft=pass(1,true);
    check(mud.x<clear.x-.12 && mud.speed<clear.speed && soft.landing<hard.landing,
      'Вытоптанная полоса укорачивает передачу и гасит отскок');
    m.clock=0;m.kickoff(0);
    check(!d.count && pass(1).speed===clear.speed,'Новая игра очищает физический след');

    r.stop();rain.reset();b.reset();pos.set(28,R,-18);
    m.state='play';m.opening=8;m.clock=350;
    const a=m.teams[0].players[9],toe=new Vector3(),last=new Vector3();
    a.reset(-8,0,Math.PI/2);a.locoPhase=a.animPhase;m.setControlled(a,6);
    input.suspended=false;input.clear();
    const run=()=>{input.update(dt);r.elapsed+=dt;a.update(dt,input,b);};
    key('ArrowRight',true);key('KeyE',true);
    for(let i=0;i<64;i++)run();
    const leg=a.steps.limbs.find(l=>l.side===1);
    for(let i=0;i<32 && !(leg.onGrass && leg.support.fixed && leg.support.x>a.group.position.x-.1);i++)run();
    leg.toe.getWorldPosition(last);
    // Воспроизводимый разворот № 9 на 98-м такте без изменения шанса срыва.
    r.elapsed=97*dt;
    key('ArrowRight',false);key('ArrowLeft',true);key('ArrowDown',true);
    let maxDelta=0,lowest=Infinity,peakToe=0,skid;
    const game={ball:b,state:'play',replay:r,allPlayers:[a]},feet=[];
    for(let i=0;i<66;i++){
      run();rain.step(game);r.record(dt,0);
      leg.toe.getWorldPosition(toe);
      feet.push(toe.clone());
      if(i===0)skid=a.slip;
      if(i<7){
        maxDelta=Math.max(maxDelta,toe.distanceTo(last));
        peakToe=Math.max(peakToe,toe.y);
      }
      lowest=Math.min(lowest,a._hips.getWorldPosition(last).y);
      last.copy(toe);
    }
    check(skid && skid.side===leg.side && rain.skids.has(skid),'Скольжение отмечено под опорной бутсой');
    check(maxDelta<.22 && peakToe<.06 && lowest<.98,'Стопа скользит низко, колено смягчает потерю опоры');
    check(!a.slip && !a.downT && a.vel.x<-3 && a.vel.z>3,'Возврат к команде стика без падения и свистка');
    const count=d.count;
    let drift=0;
    for(let i=1;i<29;i+=2){
      r._showFrame(0,{pos:(i-1)/2,to:r.count-1});
      drift=Math.max(drift,leg.toe.getWorldPosition(toe).distanceTo(feet[i]));
    }
    check(drift<.002 && d.count===count,'Записанная стопа повторяет скольжение без нового следа');
    return {checks,clear,mud,cross,maxDelta,peakToe,lowest,drift};
  } finally {
    input.clear();input.suspended=suspended;
    r.stop();divots.reset();rain.reset();b.reset();
    C.weather.mode=old;rain.set(C.weather.wet);
  }
}
