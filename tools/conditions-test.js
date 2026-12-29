// На обложке в отдельной вкладке после загрузки моделей. Проверяем GPU,
// историю отпечатков, погоду между таймами и смену условий в новом матче.
export function checkConditions({match:m,scene,camera,crt,renderer,CONFIG:C}=window.DBG) {
  const d=scene.userData,w=d.winter,L=d.light,checks=[];
  const ok=(good,label)=>{if(!good)throw Error(label);checks.push(label);};
  const by=id=>document.getElementById(id);
  const set=(id,value)=>{
    const v=by(id);
    v.value=value;
    v.dispatchEvent(new Event('change'));
  };
  const mode=()=>L.mode+' '+C.weather.mode;
  const choose=by('random-conditions');
  const keys=['conditions','light','weather','lastConditions','kit'].map(k=>'f98.'+k);
  const original=keys.map(k=>localStorage.getItem(k));
  const gl=renderer.getContext();
  function center(t,source) {
    w.update(camera,crt.height,t,null,source);
    const before=renderer.getRenderTarget(),out=new Uint8Array(4);
    try {
      renderer.setRenderTarget(w.target);
      gl.readPixels(w.target.width/2,w.target.height/2,1,1,gl.RGBA,gl.UNSIGNED_BYTE,out);
      return out[0];
    } finally { renderer.setRenderTarget(before); }
  }
  try {
    set('set-conditions','manual');
    set('set-light','day');
    for(const id of ['dry','rain','snow','fog','snow']) {
      document.querySelector('#weather-modes button[value="'+id+'"]').click();
      L.update(0,m);
      ok(L.weather===id && C.weather.mode===id && by('set-weather').value===id &&
        Boolean(w.fall?.mesh.visible)===(id==='snow') && Boolean(d.rain.rain?.visible)===(id==='rain'),
        'Погода на поле и обложке '+id);
    }
    const runner=m.allPlayers.find(p=>!p.isKeeper);
    set('set-kit','auto');
    ok(runner.sleeve.value===2,'Снег включает зимнюю форму');
    set('set-weather','dry');
    ok(runner.sleeve.value===0,'Возвращается короткий рукав');
    set('set-kit','long');
    set('set-weather','snow');
    ok(runner.sleeve.value===1,'Выбранная форма важнее погоды');
    w.reset();
    const ball=m.ball.mesh.clone(false),p=ball.position;
    const fake={replay:{elapsed:1},ball:{mesh:ball},allPlayers:[],state:'play'};
    const roll=(x,h=0)=>{p.set(x,C.ball.radius+h,0);fake.replay.elapsed+=1/60;w.step(fake);};
    roll(-3);roll(-2.7);roll(-2.5,.14);roll(-2.2);roll(-1.9);
    ok(w.count===2,'Дорожка прерывается на время полёта мяча');
    w.stamp(2,0,0,1,0,.196,.113,.94);
    const a=center(2.05);
    ok(a>135 && center(1.95)===0,'Отпечаток появляется только при контакте');
    ok(center(23.1)===0 && center(2.05)===a,'Снег засыпает след и перемотка восстанавливает его');
    const low=camera.clone();
    low.position.set(0,.4,1.7);
    w.update(low,crt.height,2.1,null);
    const spray=w.fall.powder.geometry.instanceCount;
    ok(spray>0 && w.fall.powder.visible,'Крупный план показывает снег из-под бутсы');
    w.update(low,crt.height,2.64,null);
    ok(!w.fall.powder.visible,'Снежная крошка возвращается на землю');
    const tape=w.excerpt(1,3);
    for(let i=0;i<4300;i++)w.stamp(5+i/100,2,2,1,0,.196,.113,.94);
    const ring=w.excerpt(46,47);
    ok(ring.count===2201 && ring.centers[2]===25 && ring.centers.at(-2)===47,
      'Вырезка с переходом через границу кольца сохраняет порядок');
    ok(tape.count===3 && tape.bytes===96 && center(2.05,tape)===a && center(2.05)===0,
      'Сохранённый повтор независим от новых следов матча');
    w.update(low,crt.height,2.1,null,tape);
    ok(w.fall.powder.geometry.instanceCount===spray,'Перемотка возвращает крошку в тот же момент');
    set('set-weather','fog');
    ok(!w.fall.mesh.visible && !w.fall.powder.visible && !C.weather.wet,'В тумане нет снегопада и брызг');
    const first=mode(),previous=localStorage.getItem('f98.lastConditions');
    const button=by('sg-weather'),gate=by('sound-gate');
    const hidden=()=>['light','weather'].every(id=>by('set-'+id).closest('.option').hidden);
    choose.click();
    ok(button.textContent.trim()==='Случайно' && button.title==='Случайно' &&
      button.getAttribute('aria-label')==='Случайно' && button.querySelector('use').getAttribute('href')==='#i-random',
      'На афише и в подсказке виден только случайный выбор');
    ok(gate.dataset.light==='random' && gate.dataset.weather==='random' &&
      !by('conditions-modes').querySelector('#light-modes [aria-pressed=true],#weather-modes [aria-pressed=true]') && hidden(),
      'Фон, быстрый выбор и настройки скрывают условия матча');
    button.click();
    ok(document.activeElement===choose && choose.textContent.trim()==='Случайно','Быстрый выбор открывается на жеребьёвке');
    by('quick-done').click();
    ok(mode()===first && localStorage.getItem('f98.lastConditions')===previous,'До старта жеребьёвки нет');
    choose.click();
    ok(mode()===first && !hidden() && button.title==='День · Туман','Отмена сохраняет ручной выбор');
    choose.click();
    if(by('sg-sound').getAttribute('aria-pressed')==='true')by('sg-sound').click();
    by('sg-yes').click();
    const drawn=mode();
    ok(drawn!==previous && by('set-conditions').value==='random' && !hidden() &&
      localStorage.getItem('f98.lastConditions')===drawn,'Пара выбрана на старте и видна в паузе');
    m.kickoff(0);
    m.kickoff(1);
    ok(mode()===drawn,'Розыгрыш с центра не меняет условия');
    m.state='halftime';m.nextPeriod();
    ok(mode()===drawn && m.fixture.period===2,'Второй тайм сохраняет условия');
    m.state='fulltime';m.nextPeriod();
    ok(mode()!==drawn && !w.count && by('set-conditions').value==='random','Новый матч меняет пару и очищает следы');
    const again=mode();
    set('set-conditions','manual');
    m.state='fulltime';m.nextPeriod();
    ok(again===mode() && by('set-conditions').value==='manual','Выбор вручную на паузе закрепляет пару');
    set('set-conditions','random');
    const current=mode();
    ok(current!==again && !hidden(),'На паузе смена режима действует сразу');
    for(const id of ['touch-pause','pause-exit','leave-confirm'])by(id).click();
    ok(!gate.classList.contains('hide') && hidden() && mode()===current &&
      localStorage.getItem('f98.lastConditions')===current,'Возврат на обложку не разыгрывает следующий матч');
    by('sg-yes').click();
    ok(current!==mode() && !hidden(),'Новый старт с обложки открывает другую пару');
    set('set-light','night');
    ok(choose.getAttribute('aria-pressed')==='false' && L.mode==='night','Ручной свет прекращает жеребьёвку');
    ok(!gl.getError(),'WebGL без ошибок');
    return {checks};
  } finally {
    keys.forEach((k,i)=>original[i]==null?localStorage.removeItem(k):localStorage.setItem(k,original[i]));
  }
}
