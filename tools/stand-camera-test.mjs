// Проверяем проекцию на экран настоящей камерой игры, без WebGL.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {PerspectiveCamera,Vector3} from '../vendor/three.core.js';
import {CONFIG as C} from '../src/config.js';

registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {Broadcast}=await import('../src/broadcast.js');
const close=(a,b,tol=.001)=>assert.ok(Math.abs(a-b)<tol,a+' ≠ '+b);

function game(aspect=16/9) {
  const desk=Object.create(Broadcast.prototype);
  for(const name of ['right','up','back','clip','offset'])desk[name]=new Vector3();
  const cam=new PerspectiveCamera(C.camera.fov,aspect,.5,400);
  const pos=new Vector3(),look=new Vector3(),want=new Vector3(),p=new Vector3(),v=new Vector3();
  const team={side:1};
  const m={state:'play',possession:team,ball:{mesh:{position:p},vel:v},fixture:{shots:[]}};
  desk.resize(aspect*720,720);
  desk.setAngle('stand');
  function step(dt=1/60) {
    desk.target(m,cam,look,pos,want,p.x,p.z,!!(m.replay?.cam || m.introCam),v.length(),dt);
    cam.position.copy(pos);
    look.copy(want);
    cam.lookAt(look);
    cam.updateMatrixWorld();
    return p.clone().project(cam);
  }
  return {desk,cam,m,team,p,v,look,step};
}

test('Трибуна первая в меню, прежние камеры доступны по старым ссылкам',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  const menu=html.match(/<select id="set-angle">([\s\S]*?)<\/select>/)[1];
  const choices=[...menu.matchAll(/<option value="(\w+)"[^>]*>([^<]+)/g)].map(m=>m.slice(1));
  assert.deepEqual(choices,[['stand','Трибуна'],['tv','Эфир 98'],['wide','Общий план'],['aerial','Сверху']]);
});

test('Камера на средней линии, к дальней бровке сужается угол обзора',()=>{
  for(const [z,angle] of [[0,23.11291],[-34,17.37860],[34,33.08284]]) {
    const {p,step,cam,look}=game();
    p.set(0,C.ball.radius,z);
    step();
    assert.deepEqual(cam.position.toArray(),[0,24.5,63.5]);
    close(cam.fov,angle);
    if(!z)close(look.x,3.84618);
  }
});

test('Оператор открывает пространство под реальную передачу в обе стороны',()=>{
  for(const s of [-1,1]) {
    const frame=(timer,dir)=>{
      const {p,v,team,look,step}=game();
      p.set(10*s,.11,0);
      v.x=16*s;
      Object.assign(team,{side:s,receiver:{},receiveTimer:timer,receiveTarget:{x:s*(10+dir*23),z:4}});
      step();
      return look.x*s;
    };
    close(frame(1,1),24.94407);
    close(frame(0,1),15.44204);
    close(frame(1,-1),frame(0,1));
  }
});

test('Удар, отскок и ловля вратарём меняют длительность показа ворот',()=>{
  const follow=(shot,caught)=>{
    const {m,step,p,cam}=game();
    p.set(32,.11,0);
    step();
    if(shot)m.fixture.shots.push({});
    if(caught)m.toucher={isKeeper:true};
    for(let i=0;i<55;i++)step();
    const angle=cam.fov;
    for(let i=0;i<180;i++)step();
    return [angle,cam.fov];
  };
  const [hold,end]=follow(true,false),[save]=follow(true,true),[plain]=follow(false,false);
  assert.ok(hold<save && save<=plain);
  close(plain,end,.03);
});

test('При движении к обоим воротам в кадре остаются мяч и створ',()=>{
  for(const aspect of [16/9,4/3,768/1024,390/844])for(const s of [1,-1]) {
    const {p,v,step,team,cam,m}=game(aspect);
    team.side=s;
    const line=C.field.length*.5*s;
    v.x=6*s;
    for(let i=0;i<276;i++) {
      if(i===240){m.fixture.shots.push({});v.x=23*s;}
      const d=i<240?38-i*.1:14-(i-240)*23/60;
      p.set(line-s*d,.11,0);
      const ball=step();
      assert.ok(Math.abs(ball.x)<.85 && Math.abs(ball.y)<.85);
      if(i>=240)for(const z of [-1,1])for(const y of [0,C.goal.height]) {
        const q=new Vector3(line,y,z*C.goal.width/2).project(cam);
        assert.ok(Math.abs(q.x)<1 && Math.abs(q.y)<1,'Створ '+[aspect,s,i,q.x,q.y]);
      }
    }
  }
});

test('Перевод с фланга на фланг при 30, 60 и 120 кадрах в секунду',()=>{
  const pass=hz=>{
    const {step,cam,p,v}=game();
    v.set(10,0,-19);
    for(let i=0;i<=hz*3;i++){
      const t=i/hz;
      p.set(-16+10*t,.11+4*t*(3-t),29-19*t);
      const q=step(1/hz);
      assert.ok(Math.abs(q.x)<.95 && Math.abs(q.y)<.95);
      assert.deepEqual(cam.position.toArray(),[0,24.5,63.5]);
    }
    return cam;
  };
  const ref=pass(60);
  for(const other of [pass(30),pass(120)]) {
    assert.ok(ref.quaternion.angleTo(other.quaternion)<.005);
    close(other.fov,ref.fov,.1);
  }
});

test('Склейки, стандарт, возврат из повтора и ручной выбор общего плана',()=>{
  const {p,m,desk,cam,step,look,team}=game();
  p.set(41,.11,4); step();
  m.restart={direct:true,axis:{dist:12,x:1,z:0},x:40,z:0,team,type:'free'};
  step();
  assert.equal(desk.last,m.restart);
  const kick=cam.position.clone();
  assert.notEqual(kick.x,0);
  m.restart=null;m._penaltyFlight=.6;step();
  assert.ok(cam.position.equals(kick));
  m._penaltyFlight=0;step();
  assert.equal(cam.position.x,0);
  m.replay={cam:{fov:12}};
  step();close(cam.fov,12);
  m.replay=null;p.set(0,.11,0);
  step();close(cam.fov,23.11291);close(look.x,3.84618);
  desk.setAngle('wide');
  p.set(9,.11,-34);step();
  close(cam.position.z,C.camera.distance-C.camera.farApproach);
  close(cam.position.x,9*C.camera.followFactor);
  desk.setAngle('stand');step();
  assert.deepEqual(cam.position.toArray(),[0,24.5,63.5]);
});

test('Штанга и пушечный удар коротко встряхивают кадр, тихий удар и прицел камеры не меняются',()=>{
  const {jolt:J}=C.camera.stand;
  const tilt=(speed,frame)=>{
    const a=game(),b=game();
    for(const g of [a,b]){g.p.set(20,.11,3);g.m.ball.seq=1;g.m.ball.frameImpact=null;for(let i=0;i<60;i++)g.step();}
    a.m.shotBy=b.m.shotBy={};
    for(const g of [a,b])g.v.set(speed,0,0);
    a.m.ball.seq++;
    if(frame)a.m.ball.frameImpact={kind:'post'};
    const gap=[];
    for(let i=0;i<70;i++){a.step();b.step();gap.push(a.cam.quaternion.angleTo(b.cam.quaternion));}
    return gap;
  };
  for(const gap of [tilt(J.speed+1),tilt(9,true)]) {
    assert.ok(gap[0]>J.angle*.9 && Math.max(...gap)<J.angle*1.05,gap[0]);
    assert.ok(gap[Math.ceil(J.fade*3*60)]<J.angle*.06);
    assert.ok(gap.at(-1)<1e-7);
  }
  assert.ok(Math.max(...tilt(J.speed-4))<1e-7);
});
