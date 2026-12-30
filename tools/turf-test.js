// На обложке после загрузки матча. Карта и стебли остаются на тех же
// местах после панорамы, смены трибуны и обратной перемотки.
export function checkTurf({scene,camera,match,crt,renderer}=window.DBG) {
  const d=scene.userData,g=d.grass,c=camera.clone(), checks=[];
  const pattern=d.getPitchPattern();
  const ok=(value,name)=>{if(!value)throw Error(name);checks.push(name);};
  function at(x,y,z,height=1080) {
    c.position.set(x,y,z);
    c.lookAt(0,.09,0);
    c.updateMatrixWorld();
    g.update(c,height,match);
    if(!g.mesh.visible)return [];
    const geo=g.mesh.geometry,tile=geo.getAttribute('aTile');
    ok(geo.instanceCount>0 && geo.instanceCount<=tile.count,'Видимые участки помещаются в буфер');
    const cells=[];
    for(let i=0;i<geo.instanceCount;i++)cells.push(tile.getX(i)+'/'+tile.getY(i)+'/'+tile.getZ(i)+'/'+tile.getW(i));
    return cells;
  }
  try {
    c.aspect=16/9;
    c.fov=30;
    c.updateProjectionMatrix();
    const start=at(1.3,.34,1.15);
    const indices=g.mesh.geometry.drawRange.count;
    const next=new Set(at(1.27,.34,1.15));
    ok(start.filter(k=>next.has(k)).length>.85*start.length,'При проезде камеры сохраняются корни травинок');
    ok(!at(0,21,49).length && !at(1,.4,1,360).length,'На общем плане и в 360p нет ближней геометрии');
    const field=d.pitchTexture.userData;
    d.setPitchPattern('stadium18');
    const travel=dt=>{
      field.pan(c,crt.size,dt);
      return field.optics.uShutter.value.z;
    };
    at(0,21,49);
    ok(field.mowing.value===0 && !travel(0) && !travel(1/50),
       'У 18 полос переменная ширина, неподвижный кадр остаётся резким');
    at(2,21,49);
    ok(travel(1/50)>0,'При панораме появляется выдержка для газона');
    at(0,21,49);
    ok(!travel(0),'После смены камеры на поле не остаётся смаза');
    d.setPitchPattern('arcs-80');
    at(-1,.26,-.85);
    ok(!travel(1/50),'Вблизи сохраняется резкость травинок');
    const back=at(1.3,.34,1.15);
    ok(start.join()===back.join(),'Возврат к исходному ракурсу и смена покоса не пересевают поле');
    ok(d.pitchTexture.userData.mowing.value<0 && g.feet.value>0 && g.ballLoad.value.z===1,
       'Круговой покос сохраняет опоры и контакт мяча');
    c.fov=7;
    c.updateProjectionMatrix();
    const tele=at(0,1.2,39);
    ok(tele.length>0 && g.patch.value.x===0 && g.patch.value.y===0 &&
      g.mesh.geometry.drawRange.count===indices,'Телеобъектив показывает те же пучки у мяча');
    at(0,1.2,39,720);
    ok(g.mesh.geometry.drawRange.count<indices,'В 720p рисуется меньше стеблей');
    ok(!renderer.getContext().getError(),'Без ошибок WebGL');
    return checks;
  } finally {
    d.setPitchPattern(pattern);
    d.pitchTexture.userData.pan(camera,crt.size,0);
    g.update(camera,crt.height,match);
  }
}
