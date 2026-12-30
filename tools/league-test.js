// На обложке товарищеского матча. Не трогаем сохранения двух турниров.
// Обе встречи завершились 2:1 в пользу хозяев, сумма 3:3.
export function checkLeagueTie({match:m,ball,goals,input}=window.DBG) {
  const el=id=>document.getElementById(id), checks=[], dt=1/60;
  const ok=(value,label)=>{if(!value)throw Error(label);checks.push(label);};
  if(m.cup || !document.body.classList.contains('front') || el('sound-gate').classList.contains('cup-fixture'))
    throw Error('Открой афишу товарищеского матча');
  if(el('sg-sound').getAttribute('aria-pressed')==='true')el('sg-sound').click();
  el('sg-yes').click();
  m.chooseTeam(-1);
  if(m.state==='intro')m.beginIntroKickoff();
  let writes=0;
  m.cup={league:true,first:[2,1],knockout:true,finish:()=>writes++};
  m.score=[2,1];
  const finish=seconds=>{
    m.state='play';m.fixture.added=0;m.clock=seconds;
    m.update(dt);
  };
  m.fixture.period=2;
  finish(5400);
  ok(m.state==='halftime' && !writes && !el('sb-total').hidden && el('sb-total').textContent==='Сумма 3:3',
    'При 2:1 в ответной игре нужно дополнительное время');
  el('report-next').click();
  finish(6300);
  ok(m.state==='halftime' && m.fixture.period===3 && !m.goldenGoal && !writes,'Отыгрываем вторые 15 минут');
  el('report-next').click();
  finish(7200);
  ok(m.state==='fulltime' && m.needsSeries && !writes,'До конца серии результат в таблицу не идёт');
  el('report-next').click();
  ok(m.shootout && !m.shootout.practice,'Серия при ненулевой разнице на табло матча');
  for(let i=0;i<27000 && m.shootout;i++){
    input.update(dt);m.update(dt);
    if(m.interval)continue;
    const event=ball.update(dt);
    goals.update(dt,m.allPlayers);
    if(event==='goal')m.onGoal();
  }
  const s=m.fixture.series;
  ok(s?.winner!=null && !m.needsSeries && m.state==='fulltime' && writes===1,'Сохранён один итог после решения серии');
  ok(el('st-score').textContent==='2:1' && el('report-title').textContent.includes('Сумма 3:3') &&
    el('series-result').querySelector('.pens-final b')?.textContent===s.score.join(':') &&
    el('report-next').textContent==='ЛИГА КОРОН','Счёт игры, сумма и пенальти показаны отдельно');
  return checks;
}
