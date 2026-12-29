// Запускается после загрузки моделей в отдельной вкладке на обложке.
export function checkSupporters({scene,match:m,camera,renderer,ball}) {
  const f=scene.userData.supporters;
  const checks=[];
  const test=(ok,msg)=>{if(!ok) throw Error(msg);checks.push(msg);};
  const cam=camera.clone();
  const show=(t,h=1080)=>{
    cam.updateMatrixWorld();
    f.update(cam,m,t,h);
    return f.sectors.reduce((n,s)=>s.visible?n+s.geometry.instanceCount:n,0);
  };
  m.kickoff(0);m.introCam=null;m.state='play';
  const blocks=f.sectors.length;
  test(f.count>2000 && f.count<4000 && blocks<30,'Места собраны по секторам');
  test(f.sectors.every(s=>s.geometry.attributes.fan.count===s.userData.rows.at(-1) &&
    s.geometry.attributes.seat.array.every(Number.isFinite)),'Все места с координатами');
  cam.position.set(-24,2.7,-34);cam.lookAt(-24,3,-55);cam.fov=26;cam.updateProjectionMatrix();
  const near=show(3);
  test(near>50&&near<f.count*.3,'Вблизи видна только часть чаши');
  cam.position.set(0,18,34);cam.lookAt(0,0,-15);cam.fov=34;cam.updateProjectionMatrix();
  const full=show(4), distant=show(4,480);
  test(full>distant && distant>=0,'На малом разрешении зрителей меньше');
  test(f.clock.uStand.value.y>20,'До гола нет реакции');
  ball.mesh.position.set(53,.63,1);m.onGoal();
  const moment=m.replay.elapsed;
  show(moment+.64);
  test(f.clock.uStand.value.z===-1 && Math.abs(f.clock.uStand.value.y-.64)<.001,
    'Гол первой команды поднимает её сектор');
  show(moment-.1);
  test(f.clock.uStand.value.y<0,'В повторе реакция ждёт пересечения линии');
  m.clock=2701;m.kickoff(m.fixture.changeEnds(m));
  m.state='play';ball.mesh.position.set(53,.63,1);m.onGoal();
  show(moment+1);
  test(f.clock.uStand.value.z===1,'После перерыва за те же ворота болеет другая сторона');
  m.clock=0;m.kickoff(0);show(0);
  test(f.clock.uStand.value.y>20,'Новый матч без реакции на прежний гол');
  test(!renderer.getContext().getError(),'WebGL без ошибок');
  return {checks,blocks,total:f.count,near,full,distant};
}
