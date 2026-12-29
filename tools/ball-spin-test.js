// На обложке. У быстрого паса два соседних снимка повтора разнесены
// более чем на пол-оборота. Проверяем промежуточные положения и стык.
export function checkBallSpin({match:m,ball:b,CONFIG:C,camera}=window.DBG) {
  const ok=[],check=(v,k)=>{if(!v)throw Error(k);ok.push(k);};
  const dt=1/60,r=m.replay;
  m.kickoff(0);
  r.stop();
  b.mesh.position.set(-23,C.ball.radius,4);
  b.strike({x:1,z:0},25,0,0,'pass');
  const live=[];
  for(let i=0;i<84;i++) {
    r.elapsed+=dt;
    if(i===47) b.strike({x:0,z:-1},13,2.4,-2,'kick');
    r.record(dt,0,i===47);
    live.push({q:b.mesh.quaternion.clone(),p:b.mesh.position.clone(),dent:b.dent.clone()});
    b.update(dt);
  }
  const finalQ=b.mesh.quaternion.clone(),memo=JSON.stringify(b.turn);
  check(live[0].dent.length()>.025 && live[5].dent.length()<.002,'Кожа быстро расправляется');
  check(live[13].q.dot(live[15].q)<0,'Быстрый пас вращается больше половины оборота между записями');
  check(live.some((v,i)=>i>60 && v.dent.y>.008),'Сжатие на отскоке');
  let angle=0,dist=0,press=0;
  for(let i=1;i<live.length;i++) {
    const pose=live[i];
    r._showFrame(0,{pos:(i-1)*.5,to:r.count-1});
    angle=Math.max(angle,b.mesh.quaternion.angleTo(pose.q));
    dist=Math.max(dist,b.mesh.position.distanceTo(pose.p));
    press=Math.max(press,b.dent.distanceTo(pose.dent));
  }
  check(angle<1e-5 && dist<.00001 && press<1e-5,'Все промежуточные шаги совпадают с матчем '+[angle,dist,press]);
  check(JSON.stringify(b.turn)===memo,'Перемотка не меняет скорость вращения');
  b.mesh.quaternion.copy(finalQ);
  b.reset();r.stop();
  check(!b.dent.length() && !b.turn.x && !b.turn.y && !b.turn.z,'Новая установка без остатка наката');
  camera.position.set(0,.18,1);
  const radius=C.ball.radius;
  for (const slope of [0,.68,1]) {
    b.dent.set(Math.sqrt(1-slope*slope),slope,0).multiplyScalar(.082);
    b.forCamera(camera,1080);
    const bottom=b.mount.position.y+b.mesh.position.y-b.mesh.scale.y*radius*
      Math.hypot(Math.sqrt(1-slope*slope)*1.0328,slope*.918);
    check(Math.abs(bottom)<1e-6,'Пятно на газоне при наклоне '+slope);
  }
  b.reset();
  b.forCamera(camera,1080);
  check(b.mesh.material.bumpScale>.3,'Крупный план показывает рельеф');
  camera.position.set(0,21,45);
  b.forCamera(camera,720);
  check(b.mesh.material.bumpScale===0,'На общем плане шов не мерцает');
  return ok;
}
