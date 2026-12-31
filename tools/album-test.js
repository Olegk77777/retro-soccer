// Свежая вкладка с загруженными футболистами до входа в матч.
// await (await import('./tools/album-test.js')).checkAlbum(DBG)
export async function checkAlbum({ match, renderer } = window.DBG) {
  const pick = query => document.querySelector(query);
  const all = query => [...document.querySelectorAll(query)];
  if (match.state !== 'intro' || pick('#sound-gate').classList.contains('hide') ||
      !match.allPlayers.every(p => p.mixer)) throw Error('Откройте обложку и дождитесь загрузки моделей');
  const checks = [];
  const ok = (value, name) => {
    if (!value) throw Error(name);
    checks.push(name);
  };
  // Рендер-цель отдаёт пиксели асинхронно. Ждём новой картинки, не заданное число кадров.
  async function photos(where, count) {
    const end = Date.now() + 12000;
    while (all(where+' canvas.printed').length !== count) {
      if (Date.now() > end) throw Error('Наклейки не готовы ' + where);
      await new Promise(done => setTimeout(done, 24));
    }
    return all(where+' canvas.printed');
  }
  const pose = () => JSON.stringify(match.allPlayers.map(p =>
    p.faceMesh.skeleton.bones.map(b => [...b.position.toArray(), ...b.quaternion.toArray()])));
  const time = match.clock;
  const art=all('#sound-gate .runner');
  await Promise.all(art.map(img=>img.decode()));
  ok(art.length===2 && art.every(img=>img.naturalWidth>0),'Два портрета на афише');
  ok(all('#cover-pair button').length===2 && match.teams.every(({data},i)=>
    all('#cover-pair button')[i].getAttribute('aria-label').includes(
      data.squad.find(p=>p.number===data.cover).name)), 'Переход к карточкам обоих игроков');
  await document.fonts.ready;
  const face = (selector, name) => getComputedStyle(pick(selector)).fontFamily.includes(name)
    && [...document.fonts].some(f => f.family.includes(name) && f.status === 'loaded');
  const before = pose();
  const shaders = renderer.info.programs.length;
  const teamNames = match.teams.map(t => t.data.name);
  ok(pick('#sg-teams').textContent === teamNames.join(' — '), 'Афиша из выбранного пака');
  ok(all('#light-modes [aria-pressed=true]').length === 1 &&
     all('#level-modes [aria-pressed=true]').length === 1, 'По одному выбранному времени и уровню');
  const images = new Set();
  try {
    pick('#sg-roster').click();
    ok(!pick('#roster').hidden && all('#roster button').length === 22, 'Две полные заявки');
    for (const [side, team] of match.teams.entries()) {
      const rows = all('#roster section')[side].querySelectorAll('button');
      const roster = team.data.squad;
      for (const [i,player] of roster.entries()) {
        if (rows[i].querySelector('.roster-num').textContent !== String(player.number) ||
          rows[i].querySelector('.tv-caption').textContent.toUpperCase() !== player.name.toUpperCase())
          throw Error('Ошибочная строка ' + player.name);
      }
      const n = roster.findIndex(p => p.number === team.data.cover);
      rows[n].click();
      ok(pick('#album-detail b').textContent === roster[n].name &&
        pick('#album-team').textContent === team.data.name, 'Фамилия открывает верную карточку ' + side);
      const link=pick('#album-detail .studio-link');
      const url=new URL(link.href);
      ok(link.target==='_blank' && url.searchParams.get('team')===(side ? 'away':'home') &&
        url.searchParams.get('i')===String(n) && url.searchParams.get('kit')===
        ['short','long','winter'][team.players[n].sleeve.value], 'В просмотре тот же игрок и форма '+side);
      for (const canvas of await photos('#album-grid', 11)) {
        // Отличаем разные портреты от 11 одинаковых или полностью прозрачных холстов.
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(canvas.width/2-5, canvas.height/2, 10, 1).data;
        if (!data[3]) throw Error('В центре портрета пусто');
        images.add(data.join(','));
      }
      await document.fonts.ready;
      ok(face('#roster .roster-row','Match 98 Air') && face('#album-grid .sticker-label b','Match 98 Print'),
        'Для эфира и наклеек загрузились обе гарнитуры');
      ok(all('#album-grid .sticker-label b').every(b => b.scrollWidth <= b.clientWidth + 1),
        'Фамилии уместились в жёлтую полосу ' + side);
      all('#album-grid button')[0].click();
      ok(pick('#album-detail b').textContent === roster[0].name &&
        pick('#album-detail .role').textContent === 'Вратарь', 'Выбор голкипера ' + side);
      pick('#book-sheets').click();
    }
    ok(images.size === 22, 'Все 22 портрета различаются');
    pick('#book-cards').click();
    pick('#album-switch button').click();
    ok(pick('#album-team').textContent === teamNames[0], 'Перелистывание на другую сборную');
    await photos('#album-grid', 11);
  } finally {
    pick('#book-back').click();
  }
  ok(pick('#match-book').hidden && !pick('#sound-gate').classList.contains('hide'), 'Возврат на обложку');
  ok(match.state === 'intro' && match.clock === time && pose() === before, 'Время и позы игроков сохранены');
  ok(renderer.info.programs.length === shaders, 'Программы фотосъёмки освобождены');
  const gl=renderer.getContext();
  ok(!gl.isContextLost() && gl.getError()===gl.NO_ERROR,'После печати обеих команд WebGL работает без ошибок');
  return { checks, photos:images.size, shaders };
}

// Отдельная свежая вкладка. Матч стартует без звука. Два контрольных
// события задаём явно, чтобы проверить именно подписи и смену экранов.
export async function checkTitles({ match: m, CONFIG } = window.DBG) {
  const el = id => document.getElementById(id);
  const read = id => el(id).textContent;
  const visible = id => el(id).getClientRects().length && getComputedStyle(el(id)).visibility === 'visible';
  if (m.state !== 'intro' || el('sound-gate').classList.contains('hide'))
    throw Error('Нужна новая вкладка с обложкой');
  const checks = [];
  function ok(value, title) {
    if (!value) throw Error(title);
    checks.push(title);
  }
  if(el('sg-sound').getAttribute('aria-pressed')==='true')el('sg-sound').click();
  el('sg-yes').click();
  ok(visible('lineups') && !visible('matchcard') && !visible('scoreboard'),
    'До выхода на центральный круг видны только составы');
  const sheets = [...el('lineups').querySelectorAll('section')];
  ok(sheets.length === 2 && sheets.every((team,side) => {
    const rows = [...team.querySelectorAll('.roster-row')];
    const data = m.teams[side].data;
    return team.querySelector('h2').textContent.toUpperCase() === data.name &&
      getComputedStyle(team.querySelector('.flag')).backgroundImage !== 'none' &&
      rows.length === 11 && rows.every((row,i) => {
        const player = data.squad[i];
        return row.querySelector('.roster-num').textContent === String(player.number) &&
          row.querySelector('.tv-caption').textContent.toUpperCase() === player.name;
      });
  }), 'Два флага, 22 номера и фамилии в порядке из заявки');
  const t = CONFIG.intro.lineupTime;
  for (let i=0; i<Math.floor(t*60)-1; i++) m.update(1/60);
  ok(visible('lineups') && !m.clock && m.introPhase==='lineups', 'На чтение составов не тратится время матча');
  for (let i=0; i<3; i++) m.update(1/60);
  ok(!visible('lineups') && visible('matchcard') && m.introPhase==='ball' && !m.clock,
    'Крупный план мяча сменяет таблицы без наложения титров');
  m.beginIntroKickoff();
  m.clock = 183.5;
  const team = m.teams[0], player = team.kickPair[0];
  m.toucher = player;
  m.updateHUD();
  ok(visible('scoreboard') && read('sb-time') === '03:03' && !visible('matchcard'), 'Переход к часам матча');
  ok(visible('nameplate') && read('np-name') === player.name && read('np-num') === String(player.number),
    'Плашка игрока с мячом');
  // Все цифры занимают одно знакоместо. Переход 11:11 → 00:00 не сдвигает флаги.
  const context = document.createElement('canvas').getContext('2d');
  const font = getComputedStyle(el('sb-time'));
  context.font = font.fontWeight + ' 100px ' + font.fontFamily;
  const digits = [...'0123456789'].map(d => context.measureText(d).width);
  ok(font.fontFamily.includes('Match 98 Air') && Math.max(...digits) - Math.min(...digits) < .01,
    'У секундомера постоянная ширина цифр');
  m.touchLog.push({ p:player });
  m.ball.mesh.position.x = team.side * 53;
  m.onGoal();
  ok(visible('goal-card') && !visible('nameplate') && !visible('lineups'), 'Чистое место под голевой титр');
  ok(read('gc-min') === '4′' && read('gc-num') === String(player.number) &&
    read('gc-team') === player.name && read('sb-score') === '1:0', 'Номер, автор, минута и счёт');
  m.clock = 5461;
  m.updateHUD();
  ok(read('sb-time') === '90+2′', 'Добавленная минута');
  m.fullTime();
  m.updateHUD();
  const card = el('stats-card');
  await Promise.all(card.getAnimations().map(a => a.finished));
  ok(visible('stats-card') && !visible('scoreboard') && !visible('goal-card') &&
    read('st-score') === '1:0', 'На финальном свистке осталась итоговая таблица');
  const sides = card.querySelectorAll('.st-a,.st-b,#st-home-mark,#st-away-mark');
  const box = card.getBoundingClientRect();
  const rows = card.querySelectorAll('.st-row').length;
  ok(rows >= 9 && sides.length === 2*rows + 2 && [...sides].every(el => {
    const b = el.getBoundingClientRect();
    return b.width && b.left >= box.left && b.right <= box.right && b.bottom <= box.bottom;
  }), 'Обе эмблемы и две полные колонки показателей');
  // Для игрока результат остаётся до явного решения, зритель смотрит непрерывно.
  for (let i = 0; i <= 60 * CONFIG.match.fulltimePause + 1 && m.state === 'fulltime'; i++)
    m.update(1/60);
  ok(m.state === 'fulltime' && visible('stats-card'), 'Итоги не исчезли, пока игрок их изучает');
  el('report-next').click();
  ok(m.state === 'intro' && visible('lineups') && !visible('matchcard') && !visible('stats-card') &&
    read('sb-score') === '0:0' && read('sb-time') === '00:00', 'В новый матч перешли с нуля');
  el('lineups-skip').click();
  m.update(1/60);
  ok(m.state !== 'intro' && !visible('lineups') && !visible('matchcard') && !m.introCam,
    'Одно касание пропускает представление без зависшего титра и камеры');
  return { checks };
}
