// До свистка на обложке. В той же вкладке получаем три эпизода для
// крупного плана, чтобы проверить и последнюю запись, и старую.
import {checkHighlights} from './highlights-test.js';

export function checkCrew(game=window.DBG) {
  const {scene,review:v,camera,camLook,ball:b,match:m,renderer}=game;
  const tests=[], ok=(yes,n)=>{ if(!yes) throw Error(n); tests.push(n); };
  const rig=scene.userData.cameraCrew, mesh=scene.getObjectByName('Touchline');
  ok(!!rig && rig.cameras.length===6,'Все шесть телекамер');
  const flags=mesh.geometry.attributes.flag;
  let moving=0,cloth=0,still=0;
  for(let i=0;i<flags.count;i++) {
    const w=flags.getW(i);
    if(w<0)moving++;
    else if(w>0)cloth++;
    else still++;
  }
  ok(moving>5000 && cloth>80 && still>1000 && !Array.isArray(mesh.material),'Общая геометрия со старыми флагами');
  const a={x:-46,z:18,y:.12},q={x:45,z:-24,y:6.5};
  rig.update(a,1);
  const initial=rig.pan.slice();
  rig.update(q,3);
  for(const p of rig.cameras) {
    const k=p.id*4, yaw=p.yaw+Math.atan2(rig.pan[k+1],rig.pan[k]);
    const dx=q.x-p.cx,dz=q.z-p.cz,r=Math.hypot(dx,dz);
    ok(Math.sin(yaw)*dx+Math.cos(yaw)*dz>r*.999 && rig.pan[k+3]>0,'Наведение на верховую передачу '+p.id);
    ok(Math.abs(rig.pan[k]-initial[k])+Math.abs(rig.pan[k+1]-initial[k+1])>.02,'Камера ведёт перевод мяча '+p.id);
  }
  rig.update(a,1);
  ok(rig.pan.every((x,i)=>x===initial[i]),'Повторная перемотка');
  ok(rig.pan.every(Number.isFinite) && rig.axes.every(Number.isFinite),'Конечные углы и высоты');
  const {field:F,boards:B}=game.CONFIG;
  for(const p of rig.cameras) {
    const dim=Math.abs(p.cx)>F.length/2?'cx':'cz';
    const offset=dim==='cx'?B.marginX:B.marginZ;
    const delta=Math.abs(p[dim])-(dim==='cx'?F.length:F.width)/2;
    ok(p.cy*(offset-.125)/delta>B.visualHeight,'Щит ниже линии взгляда на ближнюю разметку '+p.id);
  }
  checkHighlights(game,true);
  const time=m.replay.elapsed, start=camera.position.clone(), pos=b.mesh.position.clone(), aspect=camera.aspect;
  document.getElementById('report-review').click();
  let cases=0;
  try {
    for(let clip=0;clip<v.items.length;clip++) {
      v.select(clip);v.angle(4);
      ok(v.view.tv,'Ракурс с бровки доступен в эпизоде '+clip);
      const stations=new Set();
      const selected=v.station;
      ok(v.r.screening(selected,v.r.goalFrame)<45,'Перед мячом не застрял чужой игрок '+clip);
      for(let i=0;i<6;i++) {
        for(const ar of [16/9,820/1180,390/844]) {
          camera.aspect=ar;
          for(const frame of [v.from,.49*v.to,v.r.goalFrame-.5,v.r.goalFrame+.5,v.to]){
            v.seek(frame);
            try {
              v.show(camera,camLook,0);
              const p=b.mesh.position.clone().project(camera);
              if(!(Math.abs(p.x)<.95 && Math.abs(p.y)<.95 && p.z<1))
                throw Error('Мяч вышел из кадра '+[clip,i,ar,frame,p.toArray()]);
              if(!rig.cameras.some(a=>Math.hypot(camera.position.x-a.cx,camera.position.z-a.cz)<.01))
                throw Error('Камера уехала с треноги');
              b.forCamera(camera,900);
              if(ar===16/9&&Math.abs(b.mesh.scale.x*game.CONFIG.ball.radius-game.CONFIG.ball.closeRadius)>.001)
                throw Error('Мяч увеличился на крупном плане');
              stations.add(v.station.id);
              cases++;
            } finally { v.restore(); }
          }
        }
        v.orbit(.26,0);
      }
      ok(stations.size===6,'Все позиции доступны жестом '+clip);
    }
  } finally { v.close(); camera.aspect=aspect; camera.updateProjectionMatrix(); }
  ok(start.equals(camera.position) && pos.equals(b.mesh.position) && m.replay.elapsed===time,'Выход вернул позу и время');
  ok(!renderer.getContext().getError(),'Нет ошибок WebGL');
  return {checks:tests,cases,moving,still,cloth};
}
