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

// На свежей афише товарищеского матча сборных, на любом размере экрана.
// Кубок для проверки подставлен вместо чтения из хранилища, записи игрока
// не меняются. После таблицы доигрываем матч и сверяем его протокол.
// await (await import('./tools/league-test.js')).checkCupMemory(DBG)
export async function checkCupMemory({match:m}=window.DBG) {
  const [{PACK},{createCup,currentGame,recordGame,restoreCup,saveData},{boxScore,squadOf,teamSheet,chronicle},{measure}]=await Promise.all(
    ['../src/pack.js','../src/cup.js','../src/cup-memory.js','./menu-size-test.js'].map(p=>import(p)));
  const el=id=>document.getElementById(id), all=s=>[...document.querySelectorAll(s)], nap=ms=>new Promise(r=>setTimeout(r,ms));
  const checks=[], ok=(value,label)=>{if(!value)throw Error(label);checks.push(label);};
  if(m.cup || !document.body.classList.contains('front') || el('sound-gate').classList.contains('cup-fixture'))
    throw Error('Открой афишу товарищеского матча');
  const {men,catalog}=PACK, cup=createCup(catalog,'bra',2001), list=squadOf(men,'bra');
  const n=i=>list[i].number, full=()=>Object.fromEntries(teamSheet(cup,men,'bra').xi.map(p=>[p.number,90]));
  // Два тура: у пятого защитника две жёлтые, у форварда красная.
  for(const red of [[],[n(10)]]){
    const g=currentGame(cup), us=g.a==='bra', rival=squadOf(men,us?g.b:g.a).slice(0,11);
    const we={goals:[[n(9),12],[n(5),80]],yellow:[n(4)],red,on:[],minutes:full()};
    const they={goals:[[rival[10].number,33]],yellow:[],red:[],on:[],minutes:Object.fromEntries(rival.map(p=>[p.number,90]))};
    recordGame(cup,{score:us?[2,1]:[1,2],squad:us?[we,they]:[they,we]});
  }
  const key='football98.cup.1', {getItem,setItem}=Storage.prototype;
  let text=JSON.stringify(saveData(cup));
  Storage.prototype.getItem=function(k){return k===key?text:getItem.call(this,k);};
  Storage.prototype.setItem=function(k,v){if(k===key)text=v;else setItem.call(this,k,v);};
  try {
    el('sg-cup').click();
    if(el('cup-tab').getAttribute('aria-pressed')!=='true')el('cup-tab').click();
    const tabs=()=>all('.cup-toggle [aria-pressed]');
    ok(tabs().length===5 && all('.cup-goals>div').length===3,'Пять страниц таблицы и три цели');
    ok(el('cup-content').querySelectorAll('.cup-ready .card-mark').length>=2,'Перед матчем видно, кто пропускает');
    const bad=[];
    for(const tab of tabs()){
      const name=tab.textContent;
      tab.click();
      await nap(120);
      // Пропускающие стоят в конце списка, на телефоне до них надо домотать.
      for(const top of [0,1e6]){
        el('competitions').scrollTop=top;
        for(const line of measure())bad.push(name+': '+line);
      }
      if(name==='Матчи')ok(all('.cup-authors span').some(s=>s.textContent.includes('12′')),'Авторы голов стоят под счётом');
      if(name==='Бомбардиры')ok(all('.cup-scorers section')[1].querySelectorAll('.card-mark').length===3,'Карточки своей команды сосчитаны');
    }
    if(bad.length)throw Error(bad.join('\n'));
    checks.push('Буквы от 12 точек, цели от 44, подписи целиком на всех страницах');
    const rows=()=>all('.cup-squad section').map(s=>[...s.querySelectorAll('.squad-row')]);
    const [xi]=rows(), slot=xi.findIndex(b=>b.classList.contains('weary'));
    ok(all('.squad-row.absent').length===2 && all('.squad-row.absent').every(b=>b.disabled),'Отстранённые серые, поставить их нельзя');
    const focused=b=>b && document.activeElement===b, spare=()=>rows()[1].find(b=>!b.disabled);
    xi[slot].click();
    ok(focused(spare()),'Выбран игрок основы — фокус на первой замене');
    spare().click();
    ok(JSON.parse(text).lineup?.round===2 && rows()[0][slot].querySelector('b').textContent!==xi[slot].querySelector('b').textContent,
      'Замена до матча записана в сохранение');
    ok(focused(rows()[0][slot]),'После замены фокус на её месте');
    all('.cup-squad-bar button')[0].click();
    ok(!JSON.parse(text).lineup && focused(rows()[0][0]),'Обычный состав возвращается одной кнопкой');
    rows()[0][10].click();
    const away=rows()[1].filter(b=>b.querySelector('.far'));
    ok(away.length && away.every(b=>!b.disabled && !focused(b)),'Вместо форварда предложен игрок атаки, чужие линии помечены');
    rows()[0][10].click();
    const ahead=restoreCup(catalog,JSON.parse(text));
    recordGame(ahead,{score:[0,0]});
    text=JSON.stringify(saveData(ahead));
    rows()[0][slot].click();
    spare().click();
    ok(JSON.parse(text).results.length===3 && el('cup-content').querySelector('.cup-warning'),
      'Состав не затирает матч, сыгранный в другой вкладке');
  } finally {
    Object.assign(Storage.prototype,{getItem,setItem});
    el('cup-close').click();
  }

  // Отстранённый запасной есть в альбоме, но ничьё место на поле не занимает.
  const [team]=PACK.teams, grid=el('album-grid');
  Object.assign(team,{order:team.squad.map(p=>p.number),out:[{...team.bench[1],why:'red'}]});
  try {
    for(const page of ['skills','moves','scheme']){
      el('sg-roster').click();
      el('book-cards').click();
      grid.lastChild.click();
      const role=el('album-detail').querySelector('.role').textContent;
      el('book-'+page).click();
      const name=page==='scheme' ? el('scheme-board').querySelector('[aria-current=true]')?.getAttribute('aria-label'):el('skill-name').textContent;
      ok(role==='Пропускает матч' && name?.includes(team.squad.find(p=>p.number===team.cover).name),'Отстранённый запасной в альбоме, раздел '+page);
    }
    // У одной стороны строк больше. Стрелка вбок с лишней строки ведёт на последнюю.
    el('book-sheets').click();
    const [left,right]=el('roster').children, extra=left.lastElementChild.cloneNode(true);
    left.append(extra);
    extra.focus();
    extra.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',code:'ArrowRight',bubbles:true}));
    extra.remove();
    ok(document.activeElement===right.lastElementChild,'Стрелки в составах при разном числе отстранённых');
  } finally {
    delete team.order;
    delete team.out;
    delete grid.dataset.side;
    el('book-back').click();
  }

  if(el('sg-sound').getAttribute('aria-pressed')==='true')el('sg-sound').click();
  el('sg-yes').click();
  m.chooseTeam(-1);
  if(m.state==='intro')m.beginIntroKickoff();
  const [us,they]=m.teams, tired=us.roster[8], power=p=>+p.fitness.condition.toFixed(3);
  let saved=null;
  m.cup={finish:q=>{saved=boxScore(q);},condition:(side,number)=>side?1:number===tired.number?.9:.95,absent:['Первый','Второй']};
  ok(power(tired)===.9 && power(us.roster[5])===.95 && power(they.roster[5])===1,'Силы прошлых матчей видны со стартового свистка');
  const look=us.bench.pool.find(p=>p.profile.position!=='GK');
  const goal=(t,i,minute)=>{m.clock=minute*60;m.score[t]++;m.fixture.goal(m,t,m.teams[t].roster[i]);};
  m.state='play';
  goal(0,10,12);
  m.fixture.period=2;
  m.clock=3600;
  us.bench.add(tired,look);
  m.changes.next();
  m.changes.apply();
  ok(power(us.roster[8])===.95,'Вышедший на замену получает свои силы');
  goal(0,8,75);goal(1,10,81);
  m.book.history.push({kind:'second',player:us.roster[3],side:0,period:2,minute:'70′',clock:4200});
  m.clock=5520;
  m.endPeriod(false);
  ok(!el('report-absent').hidden && el('report-absent').textContent==='Пропустят следующий матч: Первый, Второй','В протоколе видно, кого не будет в следующем матче');
  const [a,b]=saved;
  ok(a.goals.join('|')===[[us.roster[10].number,12],[look.number,75]].join('|') && b.goals[0][1]===81,'В протоколе авторы и минуты');
  ok(a.minutes[tired.number]===60 && a.minutes[look.number]===30 && a.minutes[us.roster[3].number]===70 && a.on[0]===look.number &&
    a.red[0]===us.roster[3].number,'Замена и удаление меняют сыгранное время');
  const next=createCup(catalog,'bra',7), home=currentGame(next).a==='bra';
  recordGame(next,{score:home?[2,1]:[1,2],squad:home?[a,b]:[b,a]});
  ok(next.results[0].squad && chronicle(next,men).people.get('bra').get(us.roster[10].number)?.goals===1,'Матч попадает в летопись турнира');
  return checks;
}
