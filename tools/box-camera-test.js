// Сколько ракурсов перед ударом одновременно показывают обе штанги,
// перекладину, мяч и атакующего. Вспомогательная камера, матч не меняется.
import { Vector3, Scene } from 'three';
import { Broadcast } from '../src/broadcast.js';

export function checkBoxCamera({camera,CONFIG:C},strict=true) {
  const desk=new Broadcast(new Scene()), cam=camera.clone();
  const pos=new Vector3(),look=pos.clone(),want=pos.clone(),point=pos.clone();
  const m={state:'play'}, stats={};
  for(const [w,h] of [[1440,810],[1180,820],[820,1180],[390,844],[844,390]]) {
    cam.aspect=w/h;
    desk.resize(w,h);
    cam.updateProjectionMatrix();
    let count=0,clear=0,clipped=0,small=Infinity,maxX=0,maxY=0,maxStep=0;
    const play=(x,z,speed)=>{
      desk.target(m,cam,look,pos,want,x,z,false,speed,1/60);
      cam.position.copy(pos);
      cam.lookAt(want);
      cam.updateMatrixWorld();
    };
    for(const side of [-1,1]) for(const mode of ['tv','wide']) {
      desk.setAngle(mode);
      for(const z of [-10,0,10]) for(const speed of [0,12]) {
        desk.tele=0;
        desk.newAngle=true;
        const net=side*C.field.length/2;
        for(const dist of [16,14,11,8,5]) {
          const x=net-dist*side;
          play(x,z,speed);
          let limit=0;
          for(const edge of [-1,1]) for(const y of [0,C.goal.height]) {
            point.set(net,y,C.goal.width/2*edge).project(cam);
            maxX=Math.max(maxX,Math.abs(point.x));
            maxY=Math.max(maxY,Math.abs(point.y));
            limit=Math.max(limit,Math.abs(point.x),Math.abs(point.y));
          }
          if(limit<=.975) clear++;
          if(Math.abs(point.set(x,C.ball.radius,z).project(cam).x)>.85) clipped++;
          const foot=point.set(x,0,z).project(cam).y, head=point.set(x,1.87,z).project(cam).y;
          small=Math.min(small,Math.abs(head-foot)*h/2);
          count++;
        }
        let prev=null;
        for(let i=0;i<=200;i++) {
          play(net-side*(37-.16*i),z,speed);
          const screen=point.set(net,0,0).project(cam).x;
          if(prev!=null) maxStep=Math.max(maxStep,Math.abs(screen-prev));
          prev=screen;
        }
      }
    }
    // Проверяем и движение на воротах. Игрок входит в штрафную на скорости,
    // выпускает мяч, камера продолжает сопровождение без склейки.
    let running=0,missing=0;
    desk.setAngle('tv');
    for (const side of [-1,1]) for(const z of [-7,0,7]) for(const hz of [30,60,120]) {
      const dt=1/hz;
      desk.newAngle=true;
      const net=side*C.field.length/2;
      for(let n=0;n<4.8*hz;n++) {
        const t=n*dt, distance=14+Math.max(0,4-t)*6-Math.min(.62,Math.max(0,t-4))*23;
        const x=net-side*distance, speed=t<4 ? 6 : 23;
        const bx=x-1.2*side, fx=bx+2.4*side;
        desk.target(m,cam,look,pos,want,fx,z,false,speed,dt,bx,z);
        const k=1-(1-C.camera.lerp-(C.camera.lerpFast-C.camera.lerp)*Math.min(1,speed/C.camera.speedRef))**(dt*60);
        cam.position.lerp(pos,k);
        look.lerp(want,k);
        cam.lookAt(look);
        cam.updateMatrixWorld();
        if(t>=4 && t<4.6) {
          running++;
          const edge=point.set(net,C.goal.height,C.goal.width*.5).project(cam);
          if(Math.abs(edge.x)>.99 || Math.abs(edge.y)>.96) missing++;
        }
      }
    }
    stats[w]={clear,count,clipped,running,missing,small:+small.toFixed(1),maxX:+maxX.toFixed(3),maxY:+maxY.toFixed(3),maxStep:+maxStep.toFixed(3)};
    if(strict && (missing || clipped || clear!==count || small<12 || maxStep>.061)) throw Error(w+' '+JSON.stringify(stats[w]));
  }
  return stats;
}
