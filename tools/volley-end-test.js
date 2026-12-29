// Встреча с мячом запоздала. В том же шаге заканчивается либо отрезок
// замаха, либо весь клип в смесителе. Результат одинаков для обеих ног.
import { Vector3 } from 'three';

export function checkVolleyEnd({match:m,ball}=window.DBG) {
  const p=m.teams[0].players[9],rows=[],dt=1/60;
  const before=m.stats.shot[0];
  const label=(name,how)=>name+' / '+how;
  try {
    for(const name of ['volley_drive','knee_l','knee_r']) for(const how of ['cut','end','cancel']) {
      m.kickoff(0);m.state='play';
      p.reset(33,0,Math.PI/2);
      ball.mesh.position.set(35,.76,.15);
      const a=p.actions[name], hit=a.getClip().duration*.58;
      const strike=p.aerialStrike={styleName:'volley',clipName:name,clipHit:hit,clipStarted:true,
        t:.17,hitAt:.21,aiVel:new Vector3(23,2,0),shot:true};
      p.playOneShot(name,1,hit-.04,how==='cut'?hit+.06:null);
      p._leanForAerial();
      const step=()=>{m.replay.elapsed+=dt;p._updateAnim(dt,0,{});};
      step();
      if(!p.steps.volley?.w) throw Error('Не подготовлен замах '+label(name,how));
      if(how==='cancel') p.cancelOneShot();
      else if(how==='cut') a.time=hit+.07;
      else a.time=a.getClip().duration-dt/2;
      step();
      if(p.oneShot || p.aerialStrike || p.kickCooldown<=0)
        throw Error('Замах не завершён '+label(name,how));
      for(let i=0;i<21;i++) step();
      if(p.steps.volley || m.stats.shot[0]!==before || ball.vel.length() ||
        p.poseBlend.bones.some(b=>!b.quaternion.toArray().every(Number.isFinite)))
        throw Error('Ложный удар или остаток позы '+label(name,how));
      rows.push(label(strike.clipName,how));
    }
    return rows;
  } finally {
    m.kickoff(0);
  }
}
