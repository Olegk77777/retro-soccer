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
  const side=()=>el('side-modes').querySelector('[aria-pressed=true]');
  const prev=side();
  try {
    Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[null,pad]});
    await frame();
    await press(12);await press(12);
    const weather=el('weather-modes').querySelector('[aria-pressed=true]');
    ok(document.activeElement===weather,'Над уровнем сложности выбранная погода');
    for(let i=0;i<4 && !focus('random-conditions');i++)await press(15);
    ok(focus('random-conditions'),'Жеребьёвка доступна после погоды');
    await press(12);
    ok(document.activeElement===el('light-modes').querySelector('[aria-pressed=true]'),'Переход на выбранный свет');
    await press(12);
    ok(document.activeElement===prev,'Над светом выбранная сборная');
    await press(15);await press(0,5);
    ok(side()!==prev && !el('sound-gate').classList.contains('hide'),'Смена стороны с удержанием A');
    await press(14);await press(0);
    ok(side()===prev,'Возврат сборной');
    await press(12);await press(0);
    ok(!el('roster').hidden && !el('match-book').hidden,'Переход к составам');
    pad.axes[1]=.81;await frame();pad.axes[1]=0;await frame();
    ok(el('roster').contains(document.activeElement),'Стик выбирает футболиста');
    await press(0);
    ok(!el('album').hidden,'Карточка из списка');
    await press(5);await press(5);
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
    await press(14);await press(0);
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
    await press(12);await press(15);
    ok(focus('sg-no'),'Выбор без звука');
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
