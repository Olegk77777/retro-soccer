// Проверка ручного повтора на паузе после нескольких секунд матча.
// Учитываем не только положение мяча, но и состояние приостановленной
// анимации, точную фазу мышц, параметры повтора и живую деформацию сетки.
export function checkReview({match:m,review,camera,camLook,ball:b}) {
  const r=m.replay;
  let passed=0;
  function ok(v,msg) {
    if (!v) throw Error(msg);
    passed++;
  }
  function sample() {
    return JSON.stringify([
      m.score,m.clock,m.state,m.stateTimer,r.head,r.elapsed,r.count,r.playTime,
      r.playing,r.segIndex,r.pos,r.sounds.next,m.controlledMarker.visible,
      camera.fov,camera.position.toArray(),camera.quaternion.toArray(),camLook.toArray(),
      b.dent.toArray(),b.turn,b.mesh.position.toArray(),b.mesh.quaternion.toArray(),b.vel.toArray(),b.seq,b.mark.visible,
      ...r.players.map(p=>[p.group.position.toArray(),p.group.rotation.toArray(),p.vel.toArray(),
        p.replayEffort,p.replayFocus,p.replayReaction,p.cheer,p.currentName,p.currentAction?.time,
        p.shadow.position.toArray(),p.poseBlend?.bones.map(q=>[q.position.toArray(),q.quaternion.toArray()]),
        p.cloth?.rewound,p.cloth?.pose,p.hair?.motion?.inReplay,p.hair?.motion?.pose]),
      ...r.nets.map(({panel:p})=>[p.deformed,p.positions,p.motion]),
    ]);
  }
  const original=sample();
  ok(r.count>=15 && !review.active,'Нужен матч на паузе с записью');
  document.getElementById('pause-review').click();
  ok(review.active,'Нет режима просмотра');
  function preview(where,number) {
    review.angle(number);
    review.seek(where);
    try {
      review.show(camera,camLook,0);
      const proj=b.mesh.position.clone().project(camera);
      ok(proj.z<1 && Math.abs(proj.x)<.98 && Math.abs(proj.y)<.98,'Мяч вне экрана '+proj.toArray());
      return [...b.mesh.position.toArray(),...camera.position.toArray(),...camLook.toArray()];
    } finally {
      review.restore();
      ok(sample()===original,'При перемотке изменилось состояние игры');
    }
  }
  const at=(review.from+review.to)*.5;
  for(let i=0;i<5;i++) {
    const mid=preview(at,i);
    preview(review.to,i);
    preview(review.from,i);
    const again=preview(at,i);
    ok(again.every((x,j)=>x===mid[j]),'Камера зависит от порядка просмотра');
  }
  for (const t of review.cues) {
    const pos=preview(t,0);
    const hit=r.contacts[r._at(Math.ceil(t))/r.stride];
    if(!Number.isInteger(t)) ok(hit && pos.slice(0,3).every((x,i)=>Math.abs(x-hit.data[i])<.00001),
      'Кнопка перемотки пропустила касание между снимками');
  }
  review.close();
  ok(!review.active && sample()===original,'При закрытии изменилось состояние игры');
  return {passed,frames:r.count,cues:review.cues.length,participants:r.players.length};
}
