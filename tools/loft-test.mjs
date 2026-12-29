import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {spaceArc,airRoute,loftForRunner,lobRoute} from '../src/ai/loft.js';

function player(x,z,speed=0) {
  return {group:{position:{x,z}},vel:{x:speed,z:0},facing:{x:Math.sign(speed)||1,z:0},ability:{traits:{},cross:1}};
}
const {ball:B,player:{lob:L}}=CONFIG;
test('Дальность заброса и время встречи по шагам реального мяча с сопротивлением воздуха',()=>{
  for(const dist of [10,14,20,28,33,38]) for(const angle of [18,27,34]) {
    const a=spaceArc(dist,angle);
    if(angle===18 && dist>30) {assert.equal(a,null);continue;} // превышает 30 м/с
    assert.ok(a,[dist,angle].join(' '));
    let x=0,y=B.radius,v=a.power,u=a.lift,t=0,peak=0;
    while(t<4) {
      u+=B.gravity/60;
      const k=1-B.dragK*Math.hypot(u,v)/60;
      v*=k;u*=k;
      const h=y+u/60;
      if(h<B.radius) {
        const f=(y-B.radius)/(y-h);
        x+=v*f/60;t+=f/60;
        break;
      }
      y=h;x+=v/60;t+=1/60;
      peak=Math.max(peak,y);
    }
    assert.ok(Math.abs(x-dist)<.002 && Math.abs(a.flight-t)<.0005 && Math.abs(a.peak-peak)<.001);
  }
  assert.equal(spaceArc(52,L.angleClear,L.powerNear),null);
});
test('Под высокой дугой пас доступен. На взлёте или спуске есть перехват',()=>{
  const arc=spaceArc(24,31),dir={x:1,z:0},o=player(12,0),bp={x:0,z:0};
  const route=x=>{o.group.position.x=x;return airRoute(bp,dir,arc,[o]);};
  assert.ok(route(12).safe>.77);
  assert.ok(route(2).safe<.22);
  assert.ok(route(21).safe<.22);
  o.group.position.z=7;
  assert.ok(route(2).safe>.89 && !route(2).cut);
  o.downT=1;o.group.position.z=0;
  assert.ok(!route(2).cut);
});
for(const s of [-1,1]) test('Открытый рывок за линию и разные причины отказа · '+s,()=>{
  const b={x:s*9,z:0},passer=player(b.x,0,s*2),runner=player(s*23,0,s*6.2);
  const gk=player(s*50,0),stop=player(s*19,0);
  gk.isKeeper=true;
  const t={side:s,attackGoalX:52.5*s,opponents:[gk,stop],match:{state:'play'}};
  const lob=()=>loftForRunner(t,passer,runner,b,24);
  const r=lob();
  assert.ok(r && r.lob && r.mate===runner && r.target.x*s>27);
  assert.ok(r.flight>1 && r.lift>6 && r.space);
  stop.group.position.z=10;assert.equal(lob(),null,'Свободный путь низом');
  stop.group.position.z=0;runner.vel.x=0;assert.equal(lob(),null,'Нет рывка');
  runner.vel.x=6.2*s;runner.group.position.x=s*25;assert.equal(lob(),null,'Вне игры');
  runner.group.position.x=s*23;gk.group.position.x=s*32;assert.equal(lob(),null,'Кипер успевает');
  gk.group.position.x=s*49;stop.group.position.x=s*10;assert.equal(lob(),null,'Не перекинуть в упор');
});

test('Короткий заброс перебрасывает одного защитника, с прежней дальностью и пределом силы',()=>{
  const b={x:0,z:0},dir={x:1,z:0};
  const route=(list,clear=false)=>lobRoute(b,dir,11,clear?L.angleClear:L.angleNear,L.powerNear,list,clear);
  const pop=route([player(5.5,0)]);
  assert.ok(pop && pop.peak>L.clear && pop.safety>.6 && pop.power<=L.powerNear);
  assert.ok(Math.abs(pop.distance-11)<.01);
  assert.ok(route([player(.35,0)]).safety<.12);
  assert.equal(lobRoute(b,dir,28,L.angleNear,L.powerNear,[],false),null);
  const flat=lobRoute(b,dir,14,L.angleClear,L.powerMax,[],true);
  assert.ok(flat.peak<L.clear && flat.safety===1);
});
