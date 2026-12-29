import test from 'node:test';
import assert from 'node:assert/strict';
import {pictureSize,displayChoice,signalDetail} from '../src/resolution.js';

test('4К сохраняет чёткость RGB и характер каждого телевизионного канала',()=>{
  for(const id of ['rgb','tv98','efir98','vhs','other',undefined]) {
    for(const h of [240,360,480,720,1080])assert.equal(signalDetail(h,id).amount,0);
  }
  for(const h of [1440,1600,2160]) {
    const rgb=signalDetail(h,'rgb'),tv=signalDetail(h,'tv98');
    assert.equal(rgb.pitch,1);
    assert.ok(rgb.pitch<tv.pitch && tv.pitch<=2.25);
    assert.equal(rgb.amount,1);
    for(const id of ['vhs','efir98','other'])assert.equal(signalDetail(h,id).amount,0);
  }
  assert.ok(signalDetail(1200,'tv98').amount>0 && signalDetail(1200,'tv98').amount<1);
});

test('Режим авто выводит весь экран Mac Retina и широкий ПК в физических пикселях',()=>{
  for(const [w,h,density,x,y] of [[1920,1080,2,3840,2160],[3840,1600,1,3840,1600],
       [2560,1067,1.5,3840,1601],[2560,1440,1.5,3840,2160],[3072,1280,1.25,3840,1600],
       [3440,1440,1,3440,1440],[2560,1080,1,2560,1080]]) {
    const p=pictureSize(w,h,{density});
    assert.deepEqual([p.w,p.h,p.outW,p.outH],[x,y,x,y]);
  }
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
        assert.ok(w>=1 && w<=3072 && h>=1 && h<=2160);
        if(x && y)assert.ok(Math.abs(w*y-h*x)<=Math.max(x,y));
      }
    }
  }
  const touch=pictureSize(1180,820,{density:2,touch:true});
  assert.equal(touch.h,1080);assert.ok(touch.outH<=1080);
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
