import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Highlights,buildUp} from '../src/highlights.js';

class Tape {
  constructor() {
    this.rate=10;this.cap=80;this.head=0;this.count=0;this.elapsed=0;
    this.stride=3;this.jointStride=4;this.fabricStride=2;
    for (const [key,Type,n] of [['data',Float32Array,3],['joints',Int16Array,4],
      ['fabric',Int8Array,2],['sampleTime',Float32Array,1],['beats',Float32Array,1],
      ['halfAt',Float32Array,1],['halfBall',Float32Array,10]]) this[key]=new Type(n*this.cap);
    this.nets=[{panel:{},frames:Array(this.cap)}];this.contacts=[];
  }
  _at(i){return this.stride*((this.head+this.cap-this.count+i)%this.cap)}
  run(n) {
    for(let i=0;i<n;i++) {
      this.elapsed+=.1;const j=this.head, ord=Math.round(this.elapsed*10);
      this.data[3*j]=ord;this.halfBall[10*j]=ord-.5;
      this.joints[4*j]=ord;this.fabric[2*j]=ord%125;
      this.sampleTime[j]=this.elapsed;this.beats[j]=this.halfAt[j]=.5;
      this.contacts[j]=ord%7===0?{data:new Float32Array([ord]),joints:new Int16Array([ord]),fabric:new Int8Array(1),fraction:.5}:null;
      (this.nets[0].frames[j]??=new Float32Array(4))[0]=ord;
      this.head=(j+1)%this.cap;this.count=Math.min(this.cap,this.count+1);
    }
  }
}
const event=(r,kind='goal',rank=4)=>({at:r.elapsed,kind,rank,name:'Р. Карлес',minute:'4′'});
const opt={before:3,after:.8,count:3,bytes:1000000};
test('В гол попадают завязка атаки и передача с фланга, короткий рикошет сохраняет цепочку',()=>{
  const A={},B={};
  const touches=times=>times.map(dt=>({at:22-Math.abs(dt),p:{team:dt>0?A:B}}));
  const group=touches([-7.6,6.8,6.13,5.17,4.17,-2.68,2.65]);
  const span=buildUp(group,A,22,'goal');
  assert.ok(span>6.8 && span<7.6);
  assert.ok(buildUp(group,A,22,'post')<span);
  assert.equal(buildUp(touches([6.8,-4.1,2.2,1.1]),A,22,'goal'),4.2);
  assert.equal(buildUp(touches([8.8,1.1,-.04]),A,22,'save'),4.2);
  assert.equal(buildUp([],A,22,'goal'),4.2);
  assert.equal(buildUp([{p:{team:A}}],A,22,'goal'),4.2);
});

test('Длинная комбинация укладывается в кольцо и обрывается на предыдущей остановке',()=>{
  const h=new Highlights(opt),r=new Tape();
  r.run(98);h.cue({...event(r),before:6.6});r.run(9);h.step(r);
  assert.equal(h.clips[0].tape.goalFrame,66);
  r.elapsed+=5;r.run(38);h.cue({...event(r),before:7});r.run(9);h.step(r);
  assert.equal(h.clips[1].tape.goalFrame,37);
});

test('Запись после оборота кольца сохраняет позы, сетку и мяч между кадрами',()=>{
  const h=new Highlights(opt),r=new Tape();
  r.run(155);h.cue(event(r));h.step(r);
  assert.equal(h.clips.length,0);r.run(9);h.step(r);
  assert.equal(h.clips.length,1);
  const clip=h.clips[0],t=clip.tape;
  assert.equal(t.data[t._at(t.goalFrame)],155);
  assert.equal(t.data[0],125);assert.equal(t.data[t._at(t.count-1)],163);
  r.run(100);
  for(let i=0;i<t.count;i++){
    const n=i+125;
    assert.equal(t.data[t._at(i)],n);
    assert.equal(t.joints[i*4],n);
    assert.equal(t.fabric[i*2],n%125);
    assert.equal(t.halfBall[i*10],n-.5);
    assert.equal(t.nets[0].frames[i][0],n);
    assert.equal(t.contacts[i]?.data[0],n%7?undefined:n);
  }
  assert.ok(clip.bytes>t.joints.byteLength);
});
test('Не берём прошлый стандарт и не теряем сейв на свистке',()=>{
  const h=new Highlights(opt),r=new Tape();
  r.run(30);r.elapsed+=5;r.run(14);h.cue(event(r,'save',2));h.flush(r);
  const t=h.clips[0].tape;
  assert.equal(t.count,14);assert.equal(t.goalFrame,13);
});
test('После отскока и добивания остаётся один эпизод гола',()=>{
  const h=new Highlights(opt),r=new Tape();
  r.run(50);h.cue(event(r,'bar',3));r.run(3);h.cue(event(r));
  r.run(6);h.cue(event(r,'save',2));r.run(10);h.step(r);
  assert.deepEqual(h.clips.map(c=>c.kind),['goal']);
});
test('Голы сохраняются первыми. Идентичная ценность вытесняет самый ранний эпизод',()=>{
  const h=new Highlights(opt),r=new Tape();
  for(const n of [4,2,4,3,2,4,4]) {
    r.run(50);h.cue(event(r,n===4?'goal':'save',n));r.run(10);h.step(r);
  }
  assert.deepEqual(h.clips.map(c=>Math.round(c.at)),[17,35,41]);
  assert.ok(h.bytes<=opt.bytes);
  assert.equal(h.bytes,h.clips.reduce((s,c)=>s+c.bytes,0));
  h.cue(event(r));h.clear();
  assert.equal(h.bytes,0);assert.equal(h.clips.length,0);assert.equal(h.pending,null);
});
test('Лимит памяти учитывает и редкие кадры контакта',()=>{
  const h=new Highlights({...opt,bytes:4050}),r=new Tape();
  for(let i=0;i<6;i++) {r.run(50);h.cue(event(r));h.flush(r);}
  assert.equal(h.clips.length,1);
  assert.ok(h.bytes>2100 && h.bytes<=4050);
});

for(const [weather,key,budget] of [['rain','showers',1032],['winter','tracks',768]]) {
  test('Время и объём следов в сохранённом голе · '+key,()=>{
    const r=new Tape(),dry=new Highlights(opt);
    r.run(65);
    dry.cue(event(r));dry.flush(r);
    const bytes=dry.bytes;
    const marks={bytes:budget};
    r[weather]={excerpt(from,to) {
      const timeline=dry.clips[0].tape.sampleTime;
      assert.equal(from,timeline[0]);
      assert.equal(to,timeline.at(-1));
      return marks;
    }};
    const full=new Highlights({...opt,bytes:bytes+marks.bytes});
    full.cue(event(r));full.flush(r);
    assert.equal(full.clips[0].tape[key],marks);
    assert.equal(full.bytes,bytes+marks.bytes);
    const tight=new Highlights({...opt,bytes:bytes+marks.bytes-1});
    tight.cue(event(r));tight.flush(r);
    assert.equal(tight.clips.length,0);
    assert.equal(tight.bytes,0);
  });
}
