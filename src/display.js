// Настоящий полный экран подтверждает браузер. Состояние рамки
// телевизора и наличие вкладок браузера могут меняться независимо.
export function displayAPI(doc) {
  const root=doc.documentElement;
  const standard=doc.fullscreenEnabled!==false && root.requestFullscreen && doc.exitFullscreen;
  const begin=root.webkitRequestFullscreen || root.webkitRequestFullScreen;
  const end=doc.webkitExitFullscreen || doc.webkitCancelFullScreen;
  const safari=doc.webkitFullscreenEnabled!==false && begin && end;
  return {
    supported:!!(standard || safari),
    get active(){return !!(doc.fullscreenElement || doc.webkitFullscreenElement ||
      doc.webkitCurrentFullScreenElement || doc.webkitIsFullScreen);},
    enter(){return standard ? root.requestFullscreen({navigationUI:'hide'}) : begin.call(root);},
    leave(){return standard ? doc.exitFullscreen() : end.call(doc);},
  };
}

export function appleTouch(nav) {
  return /iPhone|iPad|iPod/.test((nav.platform||'')+' '+(nav.userAgent||'')) ||
    (nav.platform==='MacIntel' && nav.maxTouchPoints>1);
}
export function fromHome(nav,match) {
  return nav.standalone===true || match('(display-mode: standalone)');
}

export function protectField(event,suspended) {
  // В меню сохраняем вертикальную прокрутку. По касанию кнопки действия
  // управление уже пошло через Pointer Events, второй системный жест не нужен.
  return !suspended && event.cancelable &&
    !!event.target?.closest?.('#game, .tbtn, #left-pad, #right-pad, #gesture-viz');
}

export function mountDisplay(menu) {
  const el=id=>document.getElementById(id);
  const api=displayAPI(document),ios=appleTouch(navigator);
  const app=fromHome(navigator,q=>matchMedia(q).matches) ||
    (!api.active && menu.touch && matchMedia('(display-mode: fullscreen)').matches);
  const key=el('key-full'),mode=el('screen-mode');
  const gate=el('sound-gate'),settings=el('settings'),pause=el('pause-card');
  const panel=el('tv-panel'), controls=[...panel.querySelectorAll('.knob,#key-sharp,#key-pitch')];
  const help=el('screen-help'),done=el('screen-dismiss');
  const body=document.body;
  const touch=()=>menu.touch || ios;
  let shown=api.active, waiting=null, quiet=false, timer;
  // Корпус телевизора и полный экран браузера выбираются независимо.
  // Прежние версии помнили только полный экран, читаем его один раз.
  const read=name=>{try {return localStorage.getItem('f98.'+name);} catch {return null;}};
  let cabinet=(read('cabinet') || (read('fullscreen')==='1'?'0':'1'))==='1';
  const field=el('tv-screen');
  body.classList.toggle('home-app',app);
  body.classList.toggle('apple-touch',ios);
  el('screen-app').hidden=!app;
  el('screen-ios').hidden=!ios || app;

  // Переключатель один, на том же месте в шапке открытого меню. На
  // компьютере в нём и корпус, на планшете только полный экран. На поле при
  // двух руках у пользователя вообще нет мишени, сворачивающей игру.
  function place() {
    const menu=settings.classList.contains('show');
    const covered=!gate.classList.contains('hide');
    let slot=null;
    if(menu) slot=el('screen-settings');
    else if(!pause.hidden) slot=el('screen-pause');
    else if(covered) slot=el('screen-cover');
    else if(!body.classList.contains('tv-full')) slot=panel;
    const choice=!app && !touch() && slot!==panel;
    const terminal=app && !api.active;
    key.hidden=terminal || !slot || choice;
    mode.hidden=!choice || !slot;
    if(!slot) return;
    if(choice) {
      if(mode.parentNode!==slot)slot.append(mode);
      for(const b of mode.children)b.setAttribute('aria-pressed',String((b.value==='tv')===cabinet));
      return;
    }
    if(key.parentNode!==slot) slot.insertBefore(key,slot===panel?el('key-menu'):null);
    key.classList.toggle('tv-key',slot===panel);
    const full=api.active, how=!api.supported && !full;
    const label=full ? 'Выйти из полного экрана' : how && ios ? 'Как играть без вкладок' : 'Во весь экран';
    key.setAttribute('aria-label',label);
    key.title=label;
    key.setAttribute('aria-pressed',String(full));
    key.dataset.mode=full?'exit':how?'help':'enter';
    key.querySelector('b').textContent=full?'Выйти из полного экрана':how&&ios?'Без вкладок':'Во весь экран';
  }

  function fit() {
    const edge=app || touch() || !cabinet;
    body.classList.toggle('tv-full',edge);
    // Даже без рамки на телефоне сохраняем доступ ко всем регуляторам
    // через раздел «Изображение», включая настройку канала и газона.
    const host=edge?el('screen-dials'):panel;
    if(controls[0].parentNode!==host) {
      for(const node of controls) host.insertBefore(node,edge?null:el('key-menu'));
    }
    if(host===panel && key.parentNode===panel) panel.insertBefore(key,el('key-menu'));
    place();
    menu.relayout?.();
    requestAnimationFrame(()=>menu.relayout?.());
  }
  function hint(fail=false) {
    el('screen-steps').hidden=!ios;
    el('screen-why').textContent=ios
      ? 'Сохрани игру на экране «Домой», чтобы открывать её отдельно от Safari.'
      : fail?'Браузер отклонил запрос. Проверь разрешение на полный экран или открой игру в отдельной вкладке.'
            :'В этом браузере нет полноэкранного режима для игр. Открой игру в браузере с поддержкой полного экрана.';
    el('screen-caption').textContent=ios?'Игра без вкладок':'Во весь экран';
    help.hidden=false;
    help.firstElementChild.scrollTop=0;
    menu.input?.clear();
    done.focus({preventScroll:true});
  }
  function hide() {
    help.hidden=true;
    key.focus({preventScroll:true});
  }
  done.addEventListener('click',hide);
  help.addEventListener('pointerdown',e=>e.stopPropagation());
  window.addEventListener('keydown',e=>{
    if(help.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if(e.key==='Escape' || e.key==='Enter' || e.key===' ')hide();
  },true);

  function finish() {
    clearTimeout(timer);
    waiting=null;
    key.removeAttribute('aria-busy');
  }
  function changed() {
    const now=api.active;
    if(now===shown) return;
    const interrupted=shown && !now && waiting!=='exit';
    shown=now;
    finish();
    menu.input?.clear();
    fit();
    if(interrupted && touch() && gate.classList.contains('hide') && !settings.classList.contains('show')) menu.lost?.();
  }
  function denied() {
    if(!waiting) return;
    if(api.active!==shown) return changed();
    const failed=waiting==='enter' && !quiet;
    finish();
    if(failed)hint(true);
  }
  // Без корпуса кадр уже занял всё окно. Отказ браузера спрятать свои
  // вкладки здесь не ошибка, окно с объяснением не нужно.
  function choose(tv) {
    cabinet=tv;
    try {localStorage.setItem('f98.cabinet',tv?'1':'0');} catch { /* Выбор действует до закрытия вкладки. */ }
    fit();
    if(api.supported && !waiting && api.active===tv) {
      quiet=true;
      request();
    }
  }
  function toggle(e) {
    e.stopPropagation();
    if(waiting || key.hidden) return;
    if(key.parentNode===panel) return choose(false);
    if(!api.supported) return hint();
    quiet=false;
    request();
  }
  function request() {
    // Не откладываем обращение к WebKit ни на один кадр. Старые версии
    // возвращают void и отвечают только событием webkitfullscreenchange.
    waiting=api.active?'exit':'enter';
    key.setAttribute('aria-busy','true');
    timer=setTimeout(denied,2400);
    try {
      const reply=api.active?api.leave():api.enter();
      Promise.resolve(reply).then(changed,denied);
    } catch { denied(); }
  }

  key.addEventListener('click',toggle);
  key.addEventListener('pointerdown',e=>e.stopPropagation());
  for(const b of mode.children)b.onclick=()=>choose(b.value==='tv');
  for(const type of ['fullscreenchange','webkitfullscreenchange'])document.addEventListener(type,changed);
  for(const type of ['fullscreenerror','webkitfullscreenerror'])document.addEventListener(type,denied);
  window.addEventListener('pageshow',changed);
  const watch=new MutationObserver(place);
  for(const e of [gate,settings,pause])watch.observe(e,{attributeFilter:['class','hidden']});

  function guard(e) {
    if(protectField(e,menu.input?.suspended ?? true))e.preventDefault();
  }
  // Safari также присылает парные события масштабирования.
  for(const type of ['touchstart','touchmove','gesturestart','gesturechange'])
    field.addEventListener(type,guard,{capture:true,passive:false});
  fit();
}
