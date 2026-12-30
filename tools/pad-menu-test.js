// На обложке после загрузки игроков. Игровой цикл продолжает идти.
// Не подключает настоящий контроллер. Выборы возвращаем до начала матча.
export async function checkPadMenu({match:m,input}=window.DBG,frame=()=>new Promise(requestAnimationFrame)) {
  const original=Object.getOwnPropertyDescriptor(navigator,'getGamepads');
  const pad={axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0})),connected:true};
  const el=id=>document.getElementById(id);
  const checks=[], ok=(a,k)=>{if(!a)throw Error(k+' · '+document.activeElement?.id);checks.push(k);};
  const press=async(i,hold=1)=>{
    pad.buttons[i].pressed=true;
    for(let n=0;n<hold;n++)await frame();
    pad.buttons[i].pressed=false;
    await frame();
  };
  const focus=id=>document.activeElement===el(id);
  const waitFocus=async id=>{
    for(let i=0;!focus(id)&&i<48;i++) await press(13);
    ok(focus(id),'Доступен '+id);
  };
  // Стрелка до нужного места. Число пунктов в ряду зависит от экрана.
  const reach=async(ready,...dirs)=>{
    for(const dir of dirs)for(let i=0;!ready()&&i<20;i++)await press(dir);
    return ready();
  };
  const at=value=>()=>document.activeElement.value===value;
  const side=()=>el('side-modes').querySelector('[aria-pressed=true]');
  const prev=side();
  try {
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[null,pad]});
    await frame();
    await press(13);
    ok(el('sg-level').parentElement.contains(document.activeElement),'Параметры матча сразу под стартом');
    ok(await reach(()=>focus('sg-weather'),15),'Погода в том же ряду');
    await press(0,4);
    if(el('set-conditions').value==='random') {
      ok(!el('quick-menu').hidden && focus('random-conditions'),'Вход на случайный выбор без показа пары');
      await press(12);
      ok(el('weather-modes').contains(document.activeElement),'Возврат к погоде');
    } else {
      ok(!el('quick-menu').hidden && document.activeElement===el('light-modes').querySelector('[aria-pressed=true]'),
        'Переход на выбранный свет одним нажатием');
      await press(13);
      ok(el('weather-modes').contains(document.activeElement),'Выбор погоды');
    }
    await press(13);
    ok(focus('random-conditions'),'Жеребьёвка доступна после погоды');
    await press(1,3);
    ok(focus('sg-weather')&&el('quick-menu').hidden,'Возврат к условиям');
    await press(15);
    ok(document.activeElement===side(),'Вправо от меню стоят команды');
    if(prev.value==='watch')await press(13);
    ok(await reach(at('away'),15),'Выбор гостей');
    await press(0,5);
    ok(side().value==='away' && !el('sound-gate').classList.contains('hide'),'Смена стороны с удержанием A');
    ok(await reach(at('home'),14),'Возврат к хозяевам');
    await press(0);
    ok(side().value==='home','Выбор хозяев');
    if(prev!==side()) {
      await reach(at(prev.value),...prev.value==='watch'?[12,15]:[15]);
      await press(0);
      await reach(at('home'),13,14);
    }
    await press(14);
    ok(focus('sg-weather'),'Влево — туда же, откуда пришли');
    if(!el('sg-pair').hidden) {
      await waitFocus('sg-match');
      await press(0,3);
      const host=document.activeElement.dataset.team;
      ok(host && el('competitions').querySelectorAll('[data-team]').length===32,'Выбор из 32 хозяев');
      await press(0);
      ok(document.activeElement.matches('.cup-scout .primary'),'Подтверждение с геймпада');
      await press(0,4);
      ok(el('competitions').querySelector('[data-team]:disabled')?.dataset.team===host &&
        document.activeElement.dataset.team!==host,'Гости отличаются от хозяев');
      await press(0);await press(1);
      ok(document.activeElement.dataset.team===host,'B возвращает к хозяевам');
      await press(1);
      ok(focus('sg-match') && el('competitions').hidden,'B возвращает на афишу');
    }
    await waitFocus('sg-roster');
    await press(0);
    ok(!el('roster').hidden && !el('match-book').hidden,'Переход к составам');
    pad.axes[1]=.81;await frame();pad.axes[1]=0;await frame();
    ok(el('roster').contains(document.activeElement),'Стик выбирает футболиста');
    await press(0);
    ok(!el('album').hidden,'Карточка из списка');
    await press(5);
    await press(2);ok(!el('receive-team').hidden,'Сравнение первого касания на X');
    await press(2);ok(el('receive-team').hidden,'Возврат к навыкам на X');
    await press(5);
    ok(!el('scheme-page').hidden && !el('dossier').hidden,'До тактики без мыши');
    const phase=()=>el('scheme-phases').querySelector('[aria-pressed=true]');
    const old=phase();
    await press(2);ok(phase() && phase()!==old,'Смена фазы');
    await press(2);await press(2);
    await press(5);
    ok(!el('move-grid').hidden && el('move-list').children.length===3,'Личные приёмы в альбоме');
    if(!el('move-toggle').hidden) {
      await press(2);ok(!el('move-bench').hidden,'Запасные на X');
      await press(2);ok(!el('move-standards').hidden,'Общие приёмы на X');
    }
    const player=el('skill-name').textContent;
    await press(15);
    ok(!el('move-grid').hidden && el('skill-name').textContent!==player,'Следующий игрок со стика');
    await press(1,3);ok(focus('sg-roster')&&el('match-book').hidden,'Возврат ровно на один экран');
    await waitFocus('sg-settings');
    await press(0);
    ok(el('settings').classList.contains('show'),'Настройки');
    await waitFocus('set-duration');
    const length=el('set-duration'), before=length.selectedIndex;
    const next=before ? 14 : 15;
    await press(next);
    ok(length.selectedIndex!==before,'Изменение продолжительности');
    await press(next===15 ? 14 : 15);
    await waitFocus('set-tempo');
    const tempo=el('set-tempo'), speed=tempo.valueAsNumber,dir=speed>+tempo.min?14:15;
    await press(dir);
    ok(tempo.valueAsNumber!==speed,'Регулятор темпа без вызова системного списка');
    await press(dir===14 ? 15 : 14);
    await press(1);
    ok(focus('sg-settings') && !el('settings').classList.contains('show'),'B закрыло настройки');
    await reach(()=>document.activeElement.closest('.cover-top'),13);
    ok(await reach(()=>focus('sg-sound'),14),'Переключатель звука');
    if(el('sg-sound').getAttribute('aria-pressed')==='true')await press(0);
    await press(1);
    ok(focus('sg-yes') && el('sg-sound').getAttribute('aria-pressed')==='false','Возврат к старту без звука');
    await press(0,8);
    ok(m.state==='intro' && !m.skipLineups && !input.pass.held && input.pass._edge==null,
      'Удержание старта не отправило пас');
    await press(9);
    ok(!el('pause-card').hidden,'Пауза Start');
    await waitFocus('pause-roster');
    await press(0);await press(1);
    ok(!el('pause-card').hidden&&el('match-book').hidden,'Возврат из состава к паузе');
    await press(1,4);
    ok(el('pause-card').hidden && !input.shot.held && m.state==='intro','Возврат в матч без удара');
    return checks;
  } finally {
    if(original)Object.defineProperty(navigator,'getGamepads',original);
    else delete navigator.getGamepads;
  }
}
