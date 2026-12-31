// Край волос: бачок, полоска над ухом, поле роста на коже и кромка стрижки.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

registerHooks({resolve(id,ctx,next){
  return id==='three' ? {url:new URL('../vendor/three.module.js',import.meta.url).href,shortCircuit:true}
    : next(id,ctx);
}});
const {hairline,capGeometry,Cut}=await import('../src/hair.js');
const {growthMap,napTexture,NAP,ROOTS}=await import('../src/face.js');
const styles=['none','buzz','thin','short','afro','long'], sides=[-1,1];
const each=run=>{for(const style of styles) for(let v=0;v<8;v++) run(style,v,style+' '+v);};

test('Бачок доходит до середины уха, над ухом и за ним остаётся чистая кожа',()=>{
  // Ухо занимает 1,42–1,86 рад, верх раковины на 1,708 м, низ на 1,650.
  each((style,v,name)=>{
    for(const side of sides) {
      const at=a=>hairline(style,v,side*a);
      assert.ok(at(1.3)>1.66 && at(1.3)<1.70,name+' бачок '+at(1.3).toFixed(4));
      assert.ok(at(1.02)>at(1.3)+.02,name+' висок выше бачка');
      for(const a of [1.5,1.64,1.8]) assert.ok(at(a)>1.7085,name+' ухо закрыто на '+a);
      assert.ok(at(2.2)<1.69 && at(Math.PI)<1.665,name+' за ухом линия уходит к шее');
      assert.ok(at(0)>1.72,name+' лоб открыт');
    }
  });
});

test('Стрижка начинается выше края роста и нигде не свисает на голую кожу',()=>{
  each((style,v,name)=>{
    if(style==='none') return;
    for(let i=0;i<360;i++) {
      const a=i*Math.PI/180, gap=hairline(style,v,a,true)-hairline(style,v,a);
      assert.ok(gap>-.0012,name+' '+i+'° '+gap.toFixed(4));
    }
  });
});

test('Поле роста: густо на темени, пусто на щеке и шее, без шва на затылке',()=>{
  for(const style of ['none','short','long']) {
    const {data}=growthMap({number:3},style).image, {cols,rows,top,bottom,reach}=ROOTS;
    const cell=(a,h)=>4*(Math.min(rows-1,Math.floor((top-h)/(top-bottom)*rows))*cols+Math.floor((a/(2*Math.PI)+.5)*cols)%cols);
    const depth=(a,h)=>(data[cell(a,h)]/255-.5)*2*reach;
    assert.ok(depth(0,100)>18 && depth(3,60)>25,style+' темя');
    assert.ok(depth(.8,-20)<-20 && depth(3,-60)<-6,style+' кожа');
    // Переход задан в миллиметрах и помещается в байт у любой стрижки. Уже
    // всего он по бокам бачка.
    for(let i=1;i<data.length;i+=4) assert.ok(data[i]>=4*3.9 && data[i]<=4*48);
    assert.ok(data[cell(1.3,0)+1]<.5*data[cell(1.3,45)+1],style+' край бачка чётче виска');
    for(let r=0;r<rows;r++) for(let k=0;k<2;k++)
      assert.ok(Math.abs(data[4*r*cols+k]-data[4*(r*cols+cols-1)+k])<9,style+' шов в строке '+r);
  }
});

test('На плитке коротких волос густота растёт вместе с порогом до сплошной',()=>{
  const {data,width}=napTexture().image;
  assert.ok(width/NAP.size>=12,'волосок уже двух точек');
  const cover=t=>{let n=0;for(let i=0;i<data.length;i+=4)n+=data[i]<=t*255;return 4*n/data.length;};
  const steps=[.1,.25,.5,.75].map(cover);
  for(let i=1;i<steps.length;i++) assert.ok(steps[i]>steps[i-1]+.08);
  assert.ok(steps[0]<.25 && steps[3]>.6 && steps[3]<.95,steps.join());
});

test('Щетина после машинки закрывает треть кожи и состоит из целых волосков',()=>{
  const {data}=napTexture().image, n=data.length/4;
  let sum=0, solid=0, wrong=0;
  for(let i=0;i<data.length;i+=4) {
    sum+=data[i+2]/255;
    if(data[i+2]<200) continue;
    solid++;
    wrong+=data[i]>NAP.shorn*255+60;
  }
  // В шейдере плитка ложится дважды в разном масштабе.
  const cover=1-(1-sum/n)**2;
  assert.ok(cover>.22 && cover<.45,'закрыто '+cover.toFixed(2));
  assert.ok(solid>n*.06 && wrong===0,'щетинки '+solid/n+', чужих '+wrong);
});

test('Кромка стрижки лежит на коже, дальняя сетка берёт те же вершины',()=>{
  for(const [style,kind,variant] of [['short','short',5],['thin','thin',1],['long','tied',1]]) {
    const {near,far,filaments}=capGeometry(style,variant,kind), p=near.attributes.position;
    for(const [name,{array}] of Object.entries(near.attributes))
      assert.ok(array.every(Number.isFinite) && far.attributes[name]===near.attributes[name],kind+' '+name);
    assert.ok(far.index.count<near.index.count/3,kind);
    assert.ok(filaments.attributes.position.count>200,kind);
    // Второй ряд купола и есть нижний край: на миллиметр от черепа, не больше.
    for(let j=0;j<88;j++) {
      const a=j*Math.PI/44, k=88+j, low=hairline(style,variant,a,true)-1.6209;
      assert.ok(Math.abs(p.getY(k)-low)<.002,kind+' '+j);
    }
  }
});

test('Пряди растут кусками поверх готового купола и в любом порядке дают ту же стрижку',async()=>{
  const list=[['short','short',3],['afro','afro',2],['long','tied',1],['long','loose',3]];
  const cuts=list.map(([style,kind,v])=>new Cut(style,v,kind));
  const meshes=cuts.map(c=>[c.near,c.far,c.filaments]);
  for(const c of cuts) {
    const n=c.near.attributes.position.count;
    assert.ok(c.steps && n>1000 && n<3000,'Купол готов сразу, прядей ещё нет');
    assert.ok(c.far.index.count>1500 && c.far.index.array.every(i=>i<n),'Общему плану есть что показать');
    assert.ok(c.filaments.attributes.normal && c.filaments.attributes.position.count===0,'Программа волосков собирается до них');
  }
  // Срок уже вышел, поэтому за вызов каждая стрижка делает один шаг.
  let calls=0;
  while(cuts.some(c=>c.steps)) for(const c of cuts) { c.grow(-1); calls++; }
  assert.ok(calls>4*100,'Куски слишком крупные: '+calls);
  await Promise.all(cuts.map(c=>c.ready));
  for(const [i,[style,kind,v]] of list.entries()) {
    const whole=capGeometry(style,v,kind), made=cuts[i];
    assert.deepEqual([made.near,made.far,made.filaments],meshes[i]);
    for(const part of ['near','far','filaments']) {
      assert.deepEqual(made[part].index.array,whole[part].index.array,kind+' '+part);
      for(const [name,attr] of Object.entries(whole[part].attributes))
        assert.deepEqual(made[part].attributes[name].array,attr.array,kind+' '+part+' '+name);
    }
  }
});
