// Один вход и выход на новых и старых планшетах. Вкладка, корпус
// телевизора и ярлык домашнего экрана — три независимых состояния.
import test from 'node:test';
import assert from 'node:assert/strict';
import {displayAPI,appleTouch,fromHome,protectField} from '../src/display.js';

test('Полный экран запрашивается для всей страницы с просьбой убрать навигацию',async()=>{
  let nav;
  const doc={fullscreenEnabled:true,fullscreenElement:null,
    documentElement:{requestFullscreen(opts){nav=opts;doc.fullscreenElement=this;}},
    exitFullscreen(){this.fullscreenElement=null;}};
  const api=displayAPI(doc);
  assert.ok(api.supported);
  assert.ok(!api.active);
  await api.enter();
  assert.deepEqual(nav,{navigationUI:'hide'});
  assert.ok(api.active);
  await api.leave();
  assert.ok(!api.active);
});

test('Старый WebKit возвращает undefined и использует свои имена',async()=>{
  const doc={webkitFullscreenEnabled:true,webkitFullscreenElement:null,
    documentElement:{webkitRequestFullscreen(){doc.webkitFullscreenElement=this;}},
    webkitExitFullscreen(){this.webkitFullscreenElement=null;}};
  const api=displayAPI(doc);
  assert.ok(api.supported);
  await api.enter();
  assert.ok(api.active);
  await api.leave();
  assert.ok(!api.active);
  doc.documentElement.webkitRequestFullScreen=doc.documentElement.webkitRequestFullscreen;
  delete doc.documentElement.webkitRequestFullscreen;
  doc.webkitCancelFullScreen=doc.webkitExitFullscreen;
  delete doc.webkitExitFullscreen;
  const older=displayAPI(doc);
  await older.enter();
  assert.ok(older.active);
  await older.leave();
  assert.ok(!older.active);
});

test('Устройство без поддержки и запрет внутри фрейма не дают ложного успеха',()=>{
  for(const doc of [{documentElement:{}},
    {fullscreenEnabled:false,documentElement:{requestFullscreen(){}},exitFullscreen(){}},
    {webkitFullscreenEnabled:false,documentElement:{webkitRequestFullscreen(){}},webkitExitFullscreen(){}},
    {documentElement:{webkitEnterFullscreen(){}}}]) {
    const api=displayAPI(doc);
    assert.equal(api.supported,false);
    assert.equal(api.active,false);
  }
});

test('Ярлык на экране Домой, обычный Mac, iPad в настольном режиме и телефон',()=>{
  assert.ok(appleTouch({platform:'MacIntel',maxTouchPoints:5}));
  assert.ok(!appleTouch({platform:'MacIntel',maxTouchPoints:0}));
  assert.ok(appleTouch({userAgent:'iPhone'}));
  assert.ok(!appleTouch({userAgent:'Android Mobile'}));
  assert.ok(fromHome({standalone:true},()=>false));
  assert.ok(fromHome({},q=>q==='(display-mode: standalone)'));
  assert.ok(!fromHome({},()=>false));
});

test('Отмена штатных жестов только на газоне и игровых кнопках',()=>{
  const node=field=>({closest:()=>field});
  const ev=(field,multi=false)=>({target:node(field),cancelable:true,touches:multi?[{},{}]:[{}]});
  assert.ok(protectField(ev(true),false));
  assert.ok(protectField(ev(true,true),false));
  assert.ok(!protectField(ev(false),false));
  assert.ok(!protectField(ev(false,true),true));
  assert.ok(!protectField(ev(true),true));
  assert.ok(!protectField({...ev(true),cancelable:false},false));
});

test('Запуск с экрана Домой остаётся в каталоге игры, значки готовы для iOS и Android',async()=>{
  const {readFileSync}=await import('node:fs');
  const base=new URL('../',import.meta.url), file=name=>readFileSync(new URL(name,base));
  const html=file('index.html').toString();
  const link=html.match(/<link rel="manifest" href="([^"]+)"/)[1];
  const manifest=JSON.parse(file(link));
  const root=new URL('https://example.org/retro-soccer/');
  assert.equal(new URL(manifest.scope,root).href,root.href);
  assert.equal(new URL(manifest.start_url,root).href,root.href+'?home=1');
  assert.equal(manifest.display,'fullscreen');
  assert.match(html,/name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(html,/viewport-fit=cover/);
  const ios=html.match(/<link rel="apple-touch-icon" sizes="180x180" href="([^"]+)"/)[1];
  for(const {src,sizes} of [...manifest.icons,{src:ios,sizes:'180x180'}]) {
    const data=file(src);
    assert.equal(data.toString('ascii',1,4),'PNG');
    assert.equal(data.readUInt32BE(16)+'x'+data.readUInt32BE(20),sizes);
    assert.equal(data[25],2,'RGB без прозрачных полей');
  }
  assert.equal(html.match(/id="key-full"/g).length,1);
  assert.doesNotMatch(html,/fs-exit|РАЗВЕРНУТЬ ВСЁ/);
});
