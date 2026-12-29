import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { pitchRelief } from '../src/pitch-relief.js';

const F=CONFIG.field, n=6, {data,width:w,height:h}=pitchRelief(n);
function stats(region,channel=0) {
  let all=0,total=0,rain=0,wash=0,thin=0;
  for(let j=0;j<h;j++)for(let i=0;i<w;i++) {
    if(!region((i+.5-w/2)/n,(j+.5-h/2)/n)) continue;
    const d=data[4*(j*w+i)+channel]/255;
    all++;total+=d;
    rain+=d>.64;
    wash+=d>.55;
    thin+=d>.755;
  }
  return {avg:total/all,pool:rain/all,wet:wash/all,short:thin/all};
}

test('каждое место на газоне имеет постоянный рельеф в метрах поля',()=>{
  assert.equal(w,F.length*n);assert.equal(h,F.width*n);
  assert.equal(data.length,w*h*4);
  assert.deepEqual(pitchRelief(n).data,data);
  // Два уровня детализации попадают в одни и те же углубления.
  const coarse=pitchRelief(2);
  for(let j=0;j<coarse.height;j+=13)for(let i=0;i<coarse.width;i+=7)
    assert.equal(coarse.data[(j*coarse.width+i)*4],data[((j*3+1)*w+i*3+1)*4]);
});

test('вода собирается у ворот и в низинах, чистые участки сохраняются',()=>{
  const all=stats(()=>true);
  const crease=stats((x,z)=>Math.abs(x)>F.length/2-4 && Math.abs(z)<4);
  const lawn=stats((x,z)=>Math.abs(x)>9 && Math.abs(x)<28 && Math.abs(z)<20);
  assert.ok(all.pool>.003 && all.pool<.076,JSON.stringify(all));
  assert.ok(all.short<all.pool && all.wet>all.pool && all.wet<.23);
  assert.ok(crease.pool>.22 && crease.pool<.94,JSON.stringify(crease));
  assert.ok(lawn.pool<.023);
  assert.ok(stats((x,z)=>Math.abs(x)>F.length/2-3 && Math.abs(z)<4,1).avg>.54);
});

test('на мокром поле исчезает повтор тёмных пятен через 10,53 и 5,88 метра',()=>{
  function correlation(dx,dz) {
    let a=0,b=0,aa=0,bb=0,ab=0,count=0;
    for(let j=40;j<h-40-dz;j++)for(let i=80;i<w-80-dx;i++){
      const k=4*(j*w+i),x=data[k],y=data[k+4*(dx+w*dz)];
      a+=x;b+=y;aa+=x*x;bb+=y*y;ab+=x*y;count++;
    }
    return (ab-a*b/count)/Math.sqrt((aa-a*a/count)*(bb-b*b/count));
  }
  assert.ok(correlation(1,0)>.86);
  for(const [x,z] of [[10.53,0],[0,5.88],[21,0],[0,11.76],[10.53,5.88]])
    assert.ok(Math.abs(correlation(Math.round(x*n),Math.round(z*n)))<.42);
});
