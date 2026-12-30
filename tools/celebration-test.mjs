// Запуск без WebGL. Та же ТВ-камера, высота взгляда и физика шага,
// что на поле. Скелет и контакт с сеткой проверяет celebration-test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {CONFIG as C} from '../src/config.js';
import {drive} from '../src/ground.js';
import {Vector3,PerspectiveCamera} from '../vendor/three.core.js';

registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {Celebration}=await import('../src/celebration.js');
const {Broadcast}=await import('../src/broadcast.js');

const starts=[
  // z, поперечная скорость, скорость вдоль поля, метры до ворот.
  [0,0,6,13],[3.3,-2,6.8,10],[2,-5,1,9],[0,-3.3,6,6],[-9.3,1,3,15],
  [13,4.9,4,5],[2.5,0,5,1.35],[-2.7,-2,7,1.2],[3.3,1.5,7.8,1.3],
  [-3.35,0,6,.6],[0,0,1,25],[-16,-4,6,24],[17,-3.2,0,18],
  // Вратарь уже успел развернуться к своим воротам после штрафного.
  [-2,.45,-5,31]
];
const dt=1/60, line=C.field.length*.5;

function watch(s,mode,width,height,[z,vz,speed,dist]) {
  const desk=Object.create(Broadcast.prototype); // для расчёта объектива не нужны экранные метки
  for(const name of ['right','up','back','clip','offset'])desk[name]=new Vector3();
  const cam=new PerspectiveCamera(C.camera.fov,width/height,.1,1500);
  const look=new Vector3(),pos=new Vector3(),want=new Vector3(),point=new Vector3();
  desk.resize(width,height);desk.setAngle(mode);
  const party=new Celebration(),match={state:'goalpause',celebration:party};
  const team={side:s,attackGoalX:line*s,match};
  match.possession=team;
  match.ball={mesh:{position:new Vector3(51*s,C.ball.radius,0)},vel:new Vector3(19*s,0,0)};
  match.fixture={shots:[{}]};
  const q=new Vector3(s*(line-dist),0,z),v=new Vector3(s*speed,0,vz);
  const p={team,group:{position:q},vel:v,steps:{},cheer:0,setCheer(x){this.cheer=x},
    aiUpdate(dt,u,opts) {
      const top=C.player.speed*C.ai.speedFactor*(opts.sprint?C.player.sprintFactor:1);
      const pace=Math.min(opts.speedCap,top);
      drive(this,u.x*pace,u.z*pace,dt,opts.sprint);
      q.addScaledVector(v,dt);
    }};
  team.players=[p];
  party.start(p,team,{players:[]},C.goal.resetDelay);
  const last=cam.quaternion.clone();
  let seen=false,turn=0;
  for(let n=0;n<=216;n++) {
    const t=n*dt;
    if(n)party.update(dt,[p]);
    if(t>C.goal.resetDelay)match.state='celebration';
    const view=party.cam,fov=cam.fov;
    desk.target(match,cam,look,pos,want,51*s,0,!!view,19,dt,51*s,0);
    if(!view) {cam.position.copy(pos);look.copy(want)}
    else if(view.mix<1) party.blendCamera(cam,look,view,fov);
    else {cam.position.copy(view.pos);look.copy(view.look)}
    cam.lookAt(look);cam.updateMatrixWorld();
    const step=cam.quaternion.angleTo(last);
    if(n>1) {
      assert.ok(step<.05 && Math.abs(step-turn)<.005,'Скачок ракурса');
      assert.ok(Math.abs(cam.fov-fov)<.55,'Скачок фокусного расстояния');
    }
    last.copy(cam.quaternion);turn=step;
    point.copy(q);point.y+=1.06;point.project(cam);
    const edge=Math.max(Math.abs(point.x),Math.abs(point.y));
    if(edge<.82)seen=true;
    if(seen || t>1.25)assert.ok(edge<1 && point.z<1,'Потеряли автора');
    if(t>C.goal.resetDelay) {
      point.copy(q);point.y+=2.32;point.project(cam);
      assert.ok(point.y<.94,'Обрезаны кисти');
    }
    const post=C.goal.width/2+C.goal.postRadius;
    assert.ok(Math.hypot(q.x-s*line,Math.abs(q.z)-post)>.38,'Корпус в стойке');
    if(t<1.9)assert.ok(v.length()>.4,'Остановка во время подлёта камеры');
    if(t<.13)assert.equal(p.cheer,0);
  }
  assert.ok(party.cam.mix===1 && p.cheer>.5);
}
for(const mode of ['stand','tv','wide','aerial'])for(const [w,h] of [[1280,720],[768,1024],[390,844]]) {
  test('От удара к трибуне без остановки · '+mode+' · '+w,()=>{
    for(const s of [1,-1])for(const start of starts)watch(s,mode,w,h,start);
  });
}
