// Два касания у бровки, диагональ и удар. Проверяем проекцию всех частeй
// комбинации, включая вратаря, в обе стороны и с разной высотой пульта.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONFIG} from '../src/config.js';
import {direct,frameAt} from '../src/replay-director.js';

function example(s,z) {
  const rate=30,peak=134,n=164,head=57,stride=10+4*11+1;
  const r={rate,count:n,goalFrame:peak,stride,data:new Float32Array(n*stride),
    beats:new Float32Array(n),players:[{},{},{},{isKeeper:true}],sampleTime:new Float32Array(n),
    _at(i){return ((i+head)%n)*stride;},playerOffset(i){return 10+11*i;}};
  const stops=[[0,-4,-9],[20,9,18],[62,21,26],[83,29,14],[110,37,3],[134,52.6,-2],[163,53.2,-2.2]];
  for(let i=0;i<n;i++) {
    const a=r._at(i),j=a/stride;
    r.sampleTime[j]=i/rate;
    const h=stops.findIndex(([k])=>k>=i),[t,x,y]=stops[Math.max(0,h-1)],[k,u,v]=stops[h];
    const mix=k===t?0:(i-t)/(k-t);
    const elevation=h===3?5.6*Math.sin(mix*Math.PI):.11;
    r.data.set([(x+(u-x)*mix)*s,elevation,(y+(v-y)*mix)*z],a);
    if(i===t||i===k)r.beats[j]=1;
    for(const [p,[cx,cz]] of [[Math.min(21,9+(i-20)*.28),18+Math.min(8,(i-20)*.2)],[29+(i-83)*.15,14],[37+(i-110)*.09,3],[50,0]].entries())
      r.data.set([cx*s,0,cz*z],a+r.playerOffset(p));
  }
  return r;
}

function project(c,x,y,z,aspect) {
  const [dx,dy,dz]=[c.ex-c.x,c.ey-c.y,c.ez-c.z];
  const d=Math.hypot(dx,dy,dz),h=Math.hypot(dx,dz);
  x-=c.ex;y-=c.ey;z-=c.ez;
  const depth=-(x*dx+y*dy+z*dz)/d;
  return [(x*dz-z*dx)/(h*depth*c.lens*aspect),(y*h-(x*dx+z*dz)*dy/h)/(d*depth*c.lens)];
}

for(const style of ['stand','crane','corner'])for(const [aspect,top,bottom] of [[16/9,.73,.53],[2.16,.64,.41],[.46,.61,.56]]){
  test('Комбинация '+style+' / '+aspect.toFixed(2),()=>{
    for(const s of [-1,1])for(const z of [-1,1]){
      const r=example(s,z);
      const film=direct(r,{first:0,last:r.count-1,aspect,top,bottom,style});
      const a=frameAt(film,37.5,{});
      let pan=0,zoom=0,prior=null;
      for(let i=0;i<r.count;i++) {
        const c=frameAt(film,i,{}),at=r._at(i);
        const check=(x,y,z,label)=>{
          const [u,v]=project(c,x,y,z,aspect);
          assert.ok(Math.abs(u)<.94 && v<top+.03 && v>-.03-bottom,[label,s,i,u,v].join(' '));
        };
        check(...r.data.subarray(at,at+3),'Мяч');
        if(i>=60&&i<=84)for(const p of [0,1]) {
          const j=at+r.playerOffset(p);
          for(const y of [0,1.9])check(r.data[j],y,r.data[j+2],'Диагональ '+p);
        }
        if(i>=104){
          const j=at+r.playerOffset(2);
          check(r.data[j],1.8,r.data[j+2],'Бьющий');
          check(s*50,1.8,0,'Вратарь');
          for(const zz of [-1,1])for(const y of [0,CONFIG.goal.height])
            check(s*CONFIG.field.length/2,y,zz*CONFIG.goal.width/2,'Створ');
        }
        assert.ok(c.ey>13 && c.ey<40 && Math.abs(c.ez)<42);
        assert.ok(Number.isFinite(c.lens)&&c.lens>0);
        if(prior){
          pan=Math.max(pan,Math.hypot(c.ex-prior.ex,c.ey-prior.ey,c.ez-prior.ez));
          zoom=Math.max(zoom,Math.abs(c.lens/prior.lens-1));
        }
        prior=c;
      }
      assert.ok(pan<.85 && zoom<.033,'Скачок движения '+pan+' / '+zoom);
      assert.deepEqual(frameAt(film,37.5,{}),a,'Перемотка');
    }
  });
}

test('Планы разделены свистком, пульт не требует продолжения записи',()=>{
  const r=example(1,1),options={first:84,last:131,aspect:4/3,top:.72,bottom:.46,style:'stand'};
  const start=direct(r,options);
  for(let i=0;i<r.count;i++)if(i<84||i>131)r.data.fill(NaN,r._at(i),r._at(i)+r.stride);
  const isolated=direct(r,options);
  assert.deepEqual(frameAt(start,84,{}),frameAt(isolated,84,{}));
  assert.deepEqual(frameAt(start,131,{}),frameAt(isolated,131,{}));
});
