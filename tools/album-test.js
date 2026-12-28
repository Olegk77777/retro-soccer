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
  await photos('#cover-pair', 2);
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
      for (const canvas of await photos('#album-grid', 11)) {
        // Отличаем разные портреты от 11 одинаковых или полностью прозрачных холстов.
        const ctx = canvas.getContext('2d');
        const data = ctx.getImageData(canvas.width/2-5, canvas.height/2, 10, 1).data;
        if (!data[3]) throw Error('В центре портрета пусто');
        images.add(data.join(','));
      }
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
  return { checks, photos:images.size, shaders };
}
