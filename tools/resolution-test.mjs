import test from 'node:test';
import assert from 'node:assert/strict';
import {pictureSize,displayChoice,signalDetail,sceneSamples,TabletFrames,FrameRate} from '../src/resolution.js';

test('4К сохраняет чёткость RGB и характер каждого телевизионного канала',()=>{
  for(const id of ['rgb','tv98','efir98','vhs','other',undefined]) {
    for(const h of [240,360,480,720])assert.equal(signalDetail(h,id).amount,0);
  }
  for(const h of [1080,1440,1600,2160]) {
    const rgb=signalDetail(h,'rgb'),tv=signalDetail(h,'tv98');
    assert.equal(rgb.pitch,1);
    assert.ok(rgb.pitch<tv.pitch && tv.pitch<=2.25);
    assert.equal(rgb.amount,1);
    for(const id of ['vhs','efir98','other'])assert.equal(signalDetail(h,id).amount,0);
  }
  assert.ok(signalDetail(900,'tv98').amount>0 && signalDetail(900,'tv98').amount<1);
  assert.deepEqual([1080,2160,240].map(h=>sceneSamples(h,false,false)),[4,2,0]);
  assert.deepEqual([sceneSamples(1640,true,false),sceneSamples(1640,true,true)],[2,0]);
});

test('Режим авто выводит весь экран Mac Retina и широкий ПК в физических пикселях',()=>{
  for(const [w,h,density,x,y] of [[1920,1080,2,3840,2160],[3840,1600,1,3840,1600],
       [2560,1067,1.5,3840,1601],[2560,1440,1.5,3840,2160],[3072,1280,1.25,3840,1600],
       [3440,1440,1,3440,1440],[2560,1080,1,2560,1080]]) {
    const p=pictureSize(w,h,{density});
    assert.deepEqual([p.w,p.h,p.outW,p.outH],[x,y,x,y]);
  }
});

test('Авто учитывает плотность и поворот планшета, а в маленьком окне не рисует лишнее',()=>{
  for(const [w,h,density,x,y] of [[1180,820,2,2360,1640],[820,1180,2,1640,2360],
      [1366,1024,2,2732,2048],[390,844,3,1170,2532],[800,600,1,800,600],[1024,768,1.5,1536,1152]]) {
    const p=pictureSize(w,h,{density,touch:true});
    assert.deepEqual([p.w,p.h,p.outW,p.outH],[x,y,x,y]);
  }
  assert.equal(pictureSize(1280,720,{density:1}).h,720);
  assert.equal(pictureSize(820,1180,{density:2,touch:true,limit:2048}).outH,2048);
});

test('Оба профиля работают и в небольшом окне, без растяжения мяча',()=>{
  for(const [height,w,h,x,y] of [[2160,1920,1080,3840,2160],[1600,1920,800,3840,1600],
      [1600,2400,1000,3840,1600],[2160,3840,1600,3840,1600],[1600,2000,1000,3200,1600]]){
    const p=pictureSize(w,h,{height,density:1});
    assert.deepEqual([p.w,p.h,p.outW,p.outH],[x,y,x,y]);
  }
});

test('Пределы буферов, маленький экран и очень широкое окно',()=>{
  for(const [x,y] of [[15360,1600],[8192,4320],[320,568],[4096,1080],[390,844],[1280,720],[0,0]]) {
    for(const height of [0,240,480,720,1080,1440,1600,2160]) {
      const p=pictureSize(x,y,{height,density:2,limit:3072});
      for(const [w,h] of [[p.w,p.h],[p.outW,p.outH]]) {
        assert.ok(w>=1 && w<=3072 && h>=1 && h<=(y>x && !height?3072:2160));
        if(x && y)assert.ok(Math.abs(w*y-h*x)<=Math.max(x,y));
      }
    }
  }

  assert.equal(pictureSize(1920,1080,{height:480}).h,480);
  assert.equal(pictureSize(3840,1600,{height:1080}).w,2592);
  assert.equal(pictureSize(1920,1080,{density:2,height:1080}).outH,1080);
});

test('Обычная ссылка сохраняет выбор. Временная ссылка на 4К не переписывает личный режим',()=>{
  assert.equal(displayChoice(null,null),0);
  assert.equal(displayChoice(null,'720'),720);
  assert.equal(displayChoice('3840x2160','720'),2160);
  assert.equal(displayChoice('3840x1600','480'),1600);
  assert.equal(displayChoice('auto','1080'),0);
  assert.equal(displayChoice('other','480'),480);
  assert.equal(displayChoice(null,'null'),0);
});

test('Авто на планшете реагирует только на устойчивую просадку. Вывод остаётся родным',()=>{
  const meter=new TabletFrames();
  for(let i=0;i<180;i++)assert.equal(meter.sample(i===40?.09:1/60),false);
  meter.reset();
  for(let i=0;i<60;i++)assert.equal(meter.sample(1/40),false);
  let changed=0;
  for(let i=0;i<160;i++)if(meter.sample(1/40))changed++;
  assert.equal(changed,1);
  const opts={touch:true,density:2,limited:meter.limited};
  assert.deepEqual(pictureSize(1180,820,opts),{w:1554,h:1080,outW:2360,outH:1640});
  assert.equal(pictureSize(1180,820,{...opts,height:1440}).h,1440);
  assert.equal(pictureSize(1180,820,{...opts,touch:false}).h,1640);
  assert.equal(pictureSize(800,480,opts).h,960);
  meter.reset();
  assert.equal(meter.limited,false);
});

test('FPS считает кадры за реальное время, в том числе при длинном кадре и на 120 Гц',()=>{
  const meter=new FrameRate();
  for(const hz of [30,60,90,120]){
    meter.reset();
    for(let i=0;i<hz;i++)assert.equal(meter.sample(i*1000/hz),null);
    const rate=meter.sample(1000);
    assert.equal(rate.fps,hz);
    assert.equal(rate.worst,Math.round(1000/hz));
    assert.equal(meter.sample(1010),null);
  }
  meter.reset();
  meter.sample(0);
  for(let i=1;i<=45;i++)meter.sample(i*16);
  assert.deepEqual(meter.sample(1150),{fps:40,worst:430},'остановка на полсекунды видна, хотя среднее приличное');
});

test('После паузы FPS ждёт полную секунду новых кадров',()=>{
  const meter=new FrameRate();
  for(let i=0;i<20;i++)meter.sample(i*25);
  meter.reset();
  for(let i=0;i<60;i++)assert.equal(meter.sample(55000+i*1000/60),null);
  assert.deepEqual(meter.sample(56000),{fps:60,worst:17});
});
