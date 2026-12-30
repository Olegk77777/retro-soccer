// На обложке в отдельной вкладке после загрузки фигур. Дистанцию
// считаем до настоящей поверхности перчатки, включая большой палец.
import {Triangle,Vector3} from 'three';
import {matchRandom,sequence} from '../src/match-random.js';
import {updateKeeper} from '../src/ai/goalkeeper.js';
import {FrameBlend} from '../src/frame-blend.js';
import {dressPlayers} from '../src/sleeves.js';

function clearance(mesh,b) {
  const point=b.mesh.position.clone();
  point.y+=b.mount.position.y;
  mesh.updateWorldMatrix(true,false);
  const {index,attributes:{position}}=mesh.geometry;
  const tri=new Triangle(),q=new Vector3();
  let best=Infinity;
  for(let i=0;i<index.count;i+=3) {
    tri.a.fromBufferAttribute(position,index.array[i]).applyMatrix4(mesh.matrixWorld);
    tri.b.fromBufferAttribute(position,index.array[i+1]).applyMatrix4(mesh.matrixWorld);
    tri.c.fromBufferAttribute(position,index.array[i+2]).applyMatrix4(mesh.matrixWorld);
    tri.closestPointToPoint(point,q);
    best=Math.min(best,q.distanceToSquared(point));
  }
  return Math.sqrt(best);
}

export function checkGloves({match:m,ball:b,goals:g,camera,CONFIG:C}=window.DBG) {
  const checks=[],rng=matchRandom.next,r=m.replay;
  const ok=(v,key,details)=>{if(!v)throw Error(key+' '+JSON.stringify(details)); checks.push(key);};
  const p=b.mesh.position,dt=1/60,blend=new FrameBlend(m);
  const gloves=k=>k.gloves.map(mesh=>mesh.getWorldPosition(new Vector3()));
  const distance=k=>{
    camera.position.copy(p).add(new Vector3(1,.5,1));
    camera.updateProjectionMatrix();b.forCamera(camera,900);
    return k.gloves.map(o=>clearance(o,b)-C.ball.closeRadius);
  };
  try {
    m.chooseTeam(-1);
    m.kickoff(0);
    for(const kit of ['summer','winter']) {
      dressPlayers(m.allPlayers,kit);
      for(const {keeper:k} of m.teams) {
        const geo=k.skinMesh.geometry;
        const xs=geo.attributes.position;
        ok(k.gloves.length===2 && geo.index.array.every(i=>Math.abs(xs.getX(i))<.31),
          'Руки закрыты до манжет '+kit+' '+k.name);
      }
    }
    for(const [s,d,speed,h,z,seed] of [
      [1,10.5,27,0,1.13,13],[-1,10.5,27,1.96,-.58,117],
      [1,16,23,1.96,2.2,64],[-1,16,23,0,-2.72,128],
      [1,22,20,.72,-.58,75],[-1,22,20,1.96,1.13,174],
    ]) {
      const team=m.teams.find(t=>t.side===s),k=team.keeper,gx=team.ownGoalX;
      r.stop();g.reset();b.reset();m.state='play';m.introCam=null;m.clock=750;m.opening=6;
      m.possession=m.otherTeam(team);m.toucher=null;
      m.lastTouch=m.kickedBy=m.shotBy=m.possession.players[9];
      m.advantage=m.offside=m.restart=null;
      matchRandom.next=sequence(seed);
      m.allPlayers.forEach((o,i)=>{if(o!==k)o.reset(s*(32-i*2),22-i*2,0);});
      k.reset(gx+s*1.48,0,s*Math.PI/2);k.ai={};k.gk=null;
      const time=(d-1.85)/speed;
      p.set(gx+s*d,C.ball.radius,0);
      b.vel.set(-s*speed,h?Math.max(0,(h-C.ball.radius)/time-time*C.ball.gravity*.57):0,z*speed/d);
      b.seq++;b.strikeAge=0;
      let contact,after=0;
      for(let i=0;i<146;i++) {
        const start=p.clone(),v=b.vel.clone();
        blend.capture();
        if(k.ai.holding)m.updateKeeperHold(k,dt);else updateKeeper(k,dt,b);
        r.elapsed+=dt;r.record(dt,0);
        const hit=b.flightContact;
        if(!contact && hit && !hit.played) {
          const gap=distance(k),near=Math.min(...gap);
          const at=start.addScaledVector(v,hit.t);
          at.y=Math.max(at.y,C.ball.radius);
          ok(near>-.070 && near<.035,'Перчатка встречает мяч '+seed,gap);
          ok(at.distanceTo(p)<.03,'Мяч долетает до плоскости перчатки '+seed,[at,p]);
          if(seed===117)ok(k.jumpT>0 && p.y>1.9,'Именно верхний мяч в прыжке');
          contact={index:(i-1)*.5,pos:p.clone(),hands:gloves(k),held:!!k.ai.holding};
        }
        b.update(dt);g.update(dt);
        if(!contact)continue;
        if(!after) {
          const end=p.clone();
          try {
            blend.show(hit.at);
            ok(blend.active && p.distanceTo(contact.pos)<.0001,'Промежуточный кадр '+seed);
          } finally {blend.restore();}
          ok(p.equals(end),'Откат после отрисовки '+seed);
          if(!contact.held)ok(p.distanceTo(contact.pos)<v.length()*(dt-hit.t)+.005,
            'Только остаток шага на отбой '+seed);
        }
        if(++after>=(contact.held?55:4))break;
      }
      ok(contact,'Было касание '+seed);
      if(contact.held) {
        const grip=distance(k);
        ok(grip.every(x=>Math.abs(x)<.025),'Мяч удерживают две ладони '+seed,grip);
      }
      r._showFrame(0,{pos:contact.index,to:r.count-1});
      const deviation=Math.max(...gloves(k).map((pt,i)=>pt.distanceTo(contact.hands[i])));
      ok(p.distanceTo(contact.pos)<.00002 && deviation<.001,'Точка и обе перчатки в повторе '+seed,
        [deviation,contact.pos,p]);
    }
    b.reset();
    p.set(C.field.length/2-.28,1.2,C.goal.width/2+C.goal.postRadius);
    b.vel.set(27,0,0);
    ok(!b.reachesContact(.013),'Стойка раньше рук');
    p.z=0;
    ok(!b.reachesContact(dt),'Целый мяч уже за линией');
    p.x=12;m.shotBy=null;
    ok(b.reachesContact(.012),'Открытая траектория');
    return checks;
  } finally {
    matchRandom.next=rng;
    r.stop();b.reset();g.reset();
  }
}

export {clearance as gloveClearance};
