import { matchRandom, sequence } from '../src/match-random.js';

// В отдельной вкладке с игрой: (await import('./tools/match-test.js')).runMatchTests()
// Воспроизводимые игровые эпизоды. Тест сам расставляет игроков и сбрасывает матч.
export function runMatchTests(game = window.DBG) {
  const { match: m, input, ball, goals, CONFIG: C } = game;
  const [home, away] = m.teams;
  const dt = 1 / 60,
    checks = [],
    saved = matchRandom.next,
    was = input.suspended;
  const ok = (truth, name, detail = '') => {
    if (!truth) throw new Error(name + ' ' + JSON.stringify(detail));
    checks.push(name);
  };
  const key = (code, down) =>
    window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  function step(n = 1) {
    while (n-- > 0) {
      input.update(dt);
      m.update(dt);
      if (m.state !== 'celebration' && m.state !== 'replay' && !m.inCut) {
        const e = ball.update(dt);
        goals.update(dt, m.allPlayers);
        if (e === 'goal') m.onGoal();
      }
    }
  }
  const tap = (code, frames = 3) => {
    key(code, true);
    step(frames);
    key(code, false);
    step();
  };
  const start = (x = 0, z = 0) => {
    input.clear();
    m.clock=0; // В независимом эпизоде у защитника ещё нет предупреждения.
    m.kickoff(0);
    m.state = 'play';
    m.opening = 5;
    m.introCam = null;
    m.clock = 30;
    m.stoppage = 0;
    m.score = [0, 0];
    m.controlledMarker.visible = true;
    for (const team of m.teams) {
      for (const [i, p] of team.players.entries()) {
        p.reset(-team.side * (i ? 28 + i : 50), i ? -26 + i * 4.8 : 0, (team.side * Math.PI) / 2);
      }
    }
    const p = home.players[9];
    p.reset(x, z, Math.PI / 2);
    ball.mesh.position.set(x + 0.58, C.ball.radius, z);
    m.setControlled(p, 0.25);
    return p;
  };
  const defend = (dist) => {
    const p = start(),
      q = away.players[9];
    q.reset(dist + 0.46, 0, -Math.PI / 2);
    ball.mesh.position.set(dist, C.ball.radius, 0);
    m.possession = away;
    m.contact(q);
    return [p, q];
  };
  try {
    if (!m.allPlayers.every((p) => p.mixer)) throw new Error('Ожидается загруженная модель');
    matchRandom.next = sequence(1230);
    input.clear();
    input.suspended = false;
    m.kickoff(0);
    step(95);
    ok(m.state === 'kickoff' && !ball.vel.length() && ball.mesh.position.x === 0, 'Мяч ждёт ввода');
    tap('KeyS', 0);
    step(80);
    ok(
      m.state === 'play' && m.controlled === home.players[10] && m.toucher === m.controlled,
      'Быстрый тап и приём стартовой передачи',
      [m.state, m.controlled?.homeIdx, m.toucher?.homeIdx]
    );
    ok(
      m.controlled.vel.length() < 0.45 && ball.vel.length() < 0.45,
      'Нет самопроизвольного бега после приёма'
    );
    // После долгой остановки на приёме соперник успевает накрыть
    // ведущего. Сначала проверяем выход с мячом, затем сам прессинг.
    const carrier=m.controlled, startX=ball.mesh.position.x;
    key('ArrowRight', true);
    step(30);
    ok(m.controlled===carrier && m.toucher===carrier && ball.mesh.position.x>startX+1,
      'Ведение с центра до сближения с соперником');
    step(20);
    // Блок ждёт ведущего в строю и вступает в отбор, когда тот подходит сам.
    const D=away.defence, nearest=()=>Math.min(...away.fieldPlayers.map(p=>p.group.position.distanceTo(ball.mesh.position)));
    let pressure=nearest();
    ok(m.state==='play' && pressure<=Math.max(D.jockeyDist,D.rhythm.gap) && ball.mesh.position.x>startX+2,
      'После задержки на приёме соперник уже ждёт перед мячом',pressure);
    for(let i=0;i<45 && pressure>D.jockeyDist;i++){step();pressure=Math.min(pressure,nearest());}
    key('ArrowRight', false);
    ok(pressure<=D.jockeyDist,'Идущего на блок встречают у мяча',pressure);

    // Тот же розыгрыш без отбора. Полные 50 тактов владения проверяем
    // при свободном коридоре, не отключая ИИ и физику мяча.
    matchRandom.next = sequence(1230);
    m.clock=0;
    m.kickoff(0);
    step(95);
    tap('KeyS', 0);
    step(80);
    for(const p of away.fieldPlayers) {
      const q=p.group.position;
      if(q.x<16)p.reset(16,q.z,p.rot);
    }
    key('ArrowRight', true);
    step(50);
    ok(
      m.controlled === home.players[10] && m.toucher === m.controlled && ball.mesh.position.x > startX+2,
      'Можно пройти с мячом после розыгрыша',
      ball.mesh.position.x
    );
    key('ArrowRight', false);
    const passer = start();
    const mate = home.players[10];
    mate.reset(12, 1, Math.PI / 2);
    const count = home.match.stats.pass[0],
      good = m.stats.passOk[0];
    step();
    const sol = m.resolvePass(passer, 'pass', 15, { x: 1, z: 0 });
    ok(
      sol?.pass?.mate === mate && m.stats.pass[0] === count && !home.receiver,
      'Прицел не расходует передачу'
    );
    key('ArrowRight', true);
    key('KeyS', true);
    step(5);
    ok(
      m.passTarget() === mate && m.passTarget() === mate && !home.receiver && m.stats.pass[0] === count,
      'Белый указатель показывает адресата, пока пас ещё у игрока'
    );
    key('KeyS', false);
    step();
    key('ArrowRight', false);
    ok(!m.passTarget(), 'Указатель адресата гаснет при передаче');
    ok(
      home.receiver === mate && ball.vel.x > 8 && m.stats.pass[0] === count + 1,
      'Пас летит выбранному партнёру'
    );
    step(80);
    ok(
      m.controlled === mate && m.stats.passOk[0] === good + 1,
      'Курсор и точность паса после настоящего касания',
      [m.controlled?.homeIdx, m.stats.passOk[0] - good, m.toucher?.homeIdx, ball.mesh.position.x]
    );
    for (const code of ['KeyS', 'KeyW']) {
      for (const frames of [3, 0]) {
        start();
        mate.reset(0, -12, Math.PI / 2);
        home.players[6].reset(10, 0, Math.PI / 2);
        step();
        key('ArrowUp', true);
        key(code, true);
        step(frames);
        key('ArrowUp', false);
        key(code, false);
        step();
        ok(
          home.receiver === mate && ball.vel.z < -8,
          code + ' запоминает прицел, удержание ' + frames + ' кадр.',
          [home.receiver?.homeIdx, ball.vel.x, ball.vel.z]
        );
      }
    }
    const diverted = start();
    mate.reset(14, 3, Math.PI / 2);
    home.commitPass({ mate, target: { x: 14, z: 3 }, power: 16, lift: 0 }, diverted);
    m.contact(home.players[7]);
    ok(!home.receiver && !home.receiveTarget, 'После чужого касания прежняя цель паса снята');
    const through = start();
    mate.reset(12, 2, Math.PI / 2);
    mate.vel.set(5, 0, 0);
    step();
    key('ArrowRight', true);
    key('KeyW', true);
    step(7);
    const ordered = home.keeper.gkOrder || home.keeper.gk?.orderT > 0;
    key('KeyW', false);
    step();
    key('ArrowRight', false);
    ok(
      through.kickCooldown > 0 && ball.vel.x > 9 && !ordered && !(home.keeper.gk?.orderT > 0),
      'Передача на ход без выхода своего кипера'
    );
    const shooter = start(34, 0);
    const shots = m.stats.shot[0];
    step();
    tap('KeyD', 18);
    ok(
      m.stats.shot[0] === shots + 1 && m.shotBy === shooter && ball.vel.x > 9,
      'Удар с места в сторону ворот',
      [m.stats.shot[0] - shots, ball.vel.x, shooter.pendingStrike?.type]
    );
    for (const side of [-1, 1]) {
      const wing = start(32, -side * 6);
      step();
      const aim = side < 0 ? 'ArrowUp' : 'ArrowDown';
      // Здесь изолируем направление от случайного разброса исполнения.
      const rng = matchRandom.next;
      key(aim, true);
      key('KeyD', true);
      step(18);
      matchRandom.next = () => 0.5;
      key('KeyD', false);
      step();
      key(aim, false);
      matchRandom.next = rng;
      const spot = ball.mesh.position;
      const z = spot.z + ((home.attackGoalX - spot.x) * ball.vel.z) / ball.vel.x;
      ok(
        m.shotBy === wing && z * side > 1.7 && Math.abs(z) < C.goal.width * 0.5 + 0.7,
        'Выбранный угол при ударе с фланга ' + side,
        [spot.z, z]
      );
    }
    // Приём спиной и боком. Быстрый D ждёт опорного шага, направление
    // сохраняется и после отпускания стрелки. Противников убираем из створа.
    for (const [yaw, charge, sign] of [
      [-Math.PI / 2, 0, -1],
      [0, 5, 1],
      [Math.PI, 16, -1],
      [-Math.PI / 2, 18, 1],
    ]) {
      const p = start(37, sign * 4);
      for (const [i, other] of away.fieldPlayers.entries()) other.reset(-10, i * 4 - 18, 0);
      p.rot = p.group.rotation.y = yaw;
      ball.mesh.position.set(37 + Math.sin(yaw) * 0.52, C.ball.radius, sign * 4 + Math.cos(yaw) * 0.52);
      m.contact(p);
      step();
      const arrow = sign < 0 ? 'ArrowUp' : 'ArrowDown';
      const rng = matchRandom.next;
      matchRandom.next = () => 0.5;
      key(arrow, true);
      key('KeyD', true);
      step(charge);
      key(arrow, false);
      key('KeyD', false);
      let ticks = 0;
      do {
        step();
        ticks++;
      } while (ticks < 17 && !p.kickCooldown);
      matchRandom.next = rng;
      const bp = ball.mesh.position;
      const target = bp.z + ((home.attackGoalX - bp.x) * ball.vel.z) / ball.vel.x;
      const bx = bp.x - ball.vel.x * dt - p.group.position.x;
      const bz = bp.z - ball.vel.z * dt - p.group.position.z;
      ok(bx > -0.25 || Math.abs(bz) > 0.29, 'Мяч выведен из-за опорной ноги ' + charge, [bx, bz]);
      ok(
        m.shotBy === p &&
          ball.vel.x > 9 &&
          target * sign > 1.55 &&
          Math.abs(target) < C.goal.width * 0.5 + 0.8,
        'Удар с разворота, замах в кадрах ' + charge,
        [ticks, ball.vel.x, target, p.rot]
      );
    }
    const [def] = defend(4.2);
    key('KeyS', true);
    step(10);
    ok(
      m.controlled === def && def.vel.x > 0 && input.pass.defending,
      'Удержание паса закрывает путь к воротам'
    );
    ok(!input.charging, 'В обороне нет ложной шкалы силы паса');
    key('KeyS', false);
    step();
    ok(!def.pendingStrike, 'Отпускание в обороне не буферизует пас');
    const [press, owner] = defend(1.1);
    tap('KeyD', 1);
    ok(
      press.challengeCd > 0 && owner.kickCooldown > 0 && m.lastTouch === press && !press.pendingStrike,
      'Чистый отбор стоя',
      [press.challengeCd, owner.kickCooldown, m.lastTouch?.team.side]
    );
    const [slide] = defend(2.1);
    tap('KeyA', 1);
    ok(slide.tackleT > 0 && !slide.pendingStrike, 'Подкат не оставляет навес в очереди');
    const [duelist, dribbler] = defend(2);
    duelist.ai.feint = { x: -1, z: 0, t: 0.45, dur: 0.45 };
    m.switchCd = 0;
    m.toucher = dribbler;
    m.updateSwitching();
    ok(m.controlled === duelist, 'Финт не забирает управление у защитника');
    const [primary, forward] = defend(3);
    const backup = home.players[3];
    backup.reset(-9, 3, Math.PI / 2);
    m.toucher = forward;
    key('KeyQ', true);
    key('KeyQ', false);
    m.updateSwitching();
    ok(m.controlled === backup, 'Ручной выбор страхующего');
    m.switchCd = Math.max(0, m.switchCd - 0.68);
    m.updateSwitching();
    ok(m.controlled === backup, 'Ручная смена сохраняется до следующего действия');
    m.toucher = primary;
    m.updateSwitching();
    ok(m.controlled === primary, 'Своя команда перехватила мяч, приоритет у принявшего');
    const [regain, rival] = defend(6);
    key('KeyW', true);
    step(3);
    ok(home.keeper.gk?.orderT > 0 && !input.charging, 'Приказ вратарю вместо паса на ход');
    rival.reset(22, 3, -Math.PI / 2);
    ball.reset();
    ball.mesh.position.set(regain.group.position.x + 0.5, C.ball.radius, regain.group.position.z);
    m.contact(regain);
    step(6);
    key('KeyW', false);
    step(3);
    ok(
      m.toucher === regain && !regain.pendingStrike && !home.receiver && ball.vel.length() < 3,
      'Удержанный вызов вратаря не тратит мяч при смене владения'
    );
    step(106);
    ok(!m._tempHint, 'Подсказка о выходе вратаря гаснет');
    // При ударе с близкого расстояния весь путь до голени короче кадра.
    // Мяч должен дойти до защитника и отскочить на остатке этого же шага.
    for (const side of [1, -1]) {
      const kicker = start(-side);
      const defender = away.players[3];
      defender.reset(0.52 * side, 0, (-side * Math.PI) / 2);
      ball.mesh.position.set(0, C.ball.radius, 0);
      ball.vel.set(side * 31, 0, 0);
      m.shotBy = m.lastTouch = kicker;
      const before = m.stats.block[1];
      ball.update(dt);
      ok(
        m.lastTouch === defender &&
          m.stats.block[1] === before + 1 &&
          ball.vel.x * side < 0 &&
          side * ball.mesh.position.x > 0.02 &&
          side * ball.mesh.position.x < 0.18,
        'Отскок от голени в первый же кадр удара ' + side,
        [ball.mesh.position.x, ball.vel.x]
      );
    }
    // Эти траектории выявлены серией бросков за линию у самой стойки.
    // Сравниваем основное решение в физике и запасную проверку судьи.
    for (const dir of [-1, 1]) {
      const line = C.field.length / 2;
      // Край мяча уходит наружу уже ЗА стойкой, пока хвост ещё
      // пересекает линию. Независимо от направления это гол.
      for (const [z, good] of [
        [3.5003, true],
        [3.473, true],
        [4.31, false],
      ]) {
        start();
        ball.mesh.position.set(dir * (line - 0.0175), C.ball.radius, z);
        ball.vel.set(dir * 7.4, 0, 1.08);
        for (let i = 0; i < 3 && m.state === 'play' && !ball.goalScored; i++) {
          ball.update(dt);
          m.checkOutOfPlay();
        }
        ok(
          ball.goalScored === good,
          'У стойки решение судьи совпадает с проходом всего мяча ' + [dir, z],
          [ball.mesh.position.toArray(), m.state, ball.inGoalNet]
        );
      }
      start();
      // Отрезок за стойкой начинается уже внутри ворот без входа из поля.
      // Один лишь факт пересечения задней точкой не даёт права на гол.
      ball.mesh.position.set(dir * (line + 0.035), 0.45, 1);
      ball.vel.set(dir * 23, 0, 0);
      ball.update(dt);
      m.checkOutOfPlay();
      ok(!ball.goalScored, 'Нет гола без прохода мяча через створ ' + dir);
      start();
      // Обе контрольные точки укладываются в проём, но между ними
      // срез боковины сферы проходит сквозь внутренний край штанги.
      const at = (x, z) => ball.mesh.position.clone().set(dir * (line + x), 0.65, z);
      goals.recordGoalCrossing(ball, at(-0.2, 3.3), at(0.21, 3.7));
      ok(!ball.goalScored, 'Проход сквозь край стойки отклонён ' + dir);
      start();
      ball.mesh.position.set(dir * (line - 0.0289), 0.1563, dir * 2.6);
      ball.vel.set(dir * 16.8, -6.35, 0.4);
      ok(ball.update(dt) === 'goal' && ball.goalScored, 'Низом с отскоком на линии ' + dir, [
        ball.mesh.position.toArray(),
        ball.inGoalNet,
      ]);
    }
    const f = start(15);
    mate.reset(43, 3, Math.PI / 2);
    away.keeper.reset(22, 10, -Math.PI / 2);
    f.aiKick(ball, { x: 1, z: 0 }, 18, 0, 0, 'pass');
    ok(
      m.state === 'play' && m.offside?.beyond.includes(mate),
      'Флаг в момент передачи, свисток ждёт участия'
    );
    ball.mesh.position.set(39, C.ball.radius, 1);
    const wasOff = m.stats.offside[0];
    const legal = mate.sendBall(ball, { x: 1, z: 0 }, 15, 2);
    ok(
      !legal &&
        m.restart?.type === 'offside' &&
        m.restart.team === away &&
        m.stats.offside[0] === wasOff + 1 &&
        !ball.vel.length(),
      'Офсайд гасит удар и отдаёт мяч сопернику'
    );
    for (let n = 0; n < 360 && m.state === 'restart'; n++) step();
    ok(m.state === 'play', 'Стандарт после офсайда разыгран', m.restart?.phase);
    // Подача в район точки пенальти. Верхний предел движется вместе с
    // прыгающим вратарём и отсчитывается от его ног, а не от газона.
    start(-18, 17);
    const keeper = home.keeper;
    keeper.reset(-40, 0, Math.PI / 2);
    keeper.startJump(0.2, 0.48);
    keeper.jumpAge = 0.2;
    keeper.group.position.y = 0.48;
    ball.mesh.position.set(-39.6, 2.79, 0);
    ball.vel.set(-15, -3.7, 0);
    ball.strikeAge = 1.2;
    m.lastTouch = m.kickedBy = away.players[8];
    m.possession = away;
    step();
    ok(
      m.lastTouch === keeper && (keeper.ai?.holding || ball.vel.x > 0),
      'На выходе вратарь достаёт верховой мяч в прыжке',
      [keeper.gk?.last, ball.vel.x]
    );
    const back = start(-40);
    home.keeper.reset(-49, 0, Math.PI / 2);
    // Исключаем случайный промах пяткой. Здесь проверяем именно приём кипером.
    back.reset(-40, 0, -Math.PI / 2);
    ball.mesh.position.x = -40.55;
    back.aiKick(ball, { x: -1, z: 0 }, 13, 0, 0, 'pass');
    home.commitPass({ mate: home.keeper, target: { x: -49, z: 0 }, power: 13, lift: 0 }, back);
    let tookHands = false,
      switched = false,
      cleared = false;
    for (let n = 0; n < 90; n++) {
      step();
      tookHands ||= !!home.keeper.ai?.holding;
      switched ||= m.controlled === home.keeper;
      cleared ||= m.lastTouch === home.keeper && ball.vel.x > 0;
    }
    ok(!tookHands && !switched && cleared, 'Кипер играет ногами после паса назад', [
      tookHands,
      switched,
      cleared,
      home.keeper.gk?.last,
      ball.mesh.position.toArray(),
    ]);
    // Страхующий должен успевать вернуться к воротам, пока один уже в отборе.
    const striker = start(32, 3);
    away.players[3].reset(33, 3, -Math.PI / 2);
    away.players[2].reset(40, 0, -Math.PI / 2);
    away.players[4].reset(36, 10, -Math.PI / 2);
    away.players[1].reset(29, -16, -Math.PI / 2);
    mate.reset(35, 9, Math.PI / 2);
    m.contact(striker);
    m.toucher = striker;
    away.chaser = away.players[3];
    away.coverer = away.pickCoverer(ball);
    away.updateMarks(ball);
    away.trackRunners();
    ok(
      ![...away.marks.values()].includes(striker) &&
        [...away.marks.values()].includes(mate) &&
        away.coverer !== away.chaser,
      'Подстраховка не отнимает опекуна у второго форварда'
    );
    // Боковой бросок с ближнего расстояния. Проверяем не имя клипа, а то,
    // где действительно оказалась хотя бы одна перчатка в момент спасения.
    for (const sign of [-1, 1]) {
      start();
      const g = home.keeper;
      g.reset(-50, 0, Math.PI / 2);
      g.group.rotation.y = g.rot;
      const high = sign > 0;
      ball.mesh.position.set(-45, high ? 1.86 : C.ball.radius, 1.78 * sign);
      ball.vel.set(-16, high ? 1.3 : 0, 0);
      m.lastTouch = m.shotBy = m.kickedBy = away.players[9];
      m.possession = away;
      g.startKeeperDive(0, sign, { dur: 0.42, speed: 3.6, recover: 0.8, face: Math.PI / 2 });
      const pre = ball.mesh.position.clone(),
        delta = ball.vel.clone();
      for (let j = 0; j < 32 && m.lastTouch !== g; j++) {
        pre.copy(ball.mesh.position);
        delta.copy(ball.vel).multiplyScalar(dt);
        step();
      }
      const gap = Math.min(
        ...g.steps.limbs.map(({ hand }) => {
          const diff = hand.getWorldPosition(pre.clone()).sub(pre);
          const u = Math.min(1, Math.max(0, diff.dot(delta) / Math.max(0.00001, delta.lengthSq())));
          return diff.addScaledVector(delta, -u).length();
        })
      );
      ok(
        m.lastTouch === g && gap < 0.28 && Math.abs(g.rot - Math.PI / 2) < 0.04,
        'Контакт с перчаткой в боковом броске ' + sign,
        [g.gk?.last, gap, g.rot]
      );
      step(68);
      ok(g.diveT <= 0 && g.downT <= 0 && !g.steps.keeper.dive, 'Вратарь встаёт после падения ' + sign);
    }
    // Удар на несколько сантиметров дальше предела досягаемости.
    // При промахе перчатки не должны нарисоваться внутри мяча.
    for (const sign of [-1, 1]) {
      start();
      const g = home.keeper;
      g.reset(-50, 0, Math.PI / 2);
      g.group.rotation.y = g.rot;
      const high = sign > 0;
      ball.mesh.position.set(-45, high ? 1.86 : C.ball.radius, (high ? 2.13 : 2.5) * sign);
      ball.vel.set(-16, high ? 1.3 : 0, 0);
      m.lastTouch = m.shotBy = m.kickedBy = away.players[9];
      m.possession = away;
      g.startKeeperDive(0, sign, { dur: 0.42, speed: 3.6, recover: 0.8, face: Math.PI / 2 });
      let gap = Infinity;
      for (let j = 0; j < 24; j++) {
        const pre = ball.mesh.position.clone();
        step();
        const delta = ball.mesh.position.clone().sub(pre);
        for (const { hand } of g.steps.limbs) {
          const diff = hand.getWorldPosition(pre.clone()).sub(pre);
          const u = Math.min(1, Math.max(0, diff.dot(delta) / Math.max(0.00001, delta.lengthSq())));
          gap = Math.min(gap, diff.addScaledVector(delta, -u).length());
        }
      }
      ok(
        m.lastTouch !== g && gap >= C.ball.radius + 0.035,
        'При промахе мяч проходит мимо перчаток ' + sign,
        [g.gk?.last, gap]
      );
    }
    // Низом в руки. Ловля, подъём, ожидание и два способа ввести мяч.
    for (const action of ['KeyS', 'KeyD']) {
      start(-11, 6);
      for (const team of m.teams) for (const q of team.fieldPlayers) q.group.position.x *= 0.36;
      const g = home.keeper;
      g.reset(-50, 0, Math.PI / 2);
      ball.mesh.position.set(-41, C.ball.radius, 0);
      ball.vel.set(-10, 0, 0);
      m.kickedBy = m.shotBy = m.lastTouch = away.players[9];
      m.possession = away;
      const before = ball.mesh.position.clone();
      for (let n = 0; n < 158 && !g.ai.holding; n++) {
        before.copy(ball.mesh.position);
        step();
      }
      const delta = ball.mesh.position.distanceTo(before);
      ok(
        g.ai.holding && ball.mesh.position.y < 0.4 && delta < 0.34,
        'Подбор низом без скачка ' + action,
        [delta, g.ai.holding, g.gk?.last, ball.mesh.position, g.group.position]
      );
      step(118);
      const [left, right] = g.steps.limbs.map((l) => l.hand.getWorldPosition(before.clone()));
      const gap = left.distanceTo(right);
      ok(
        m.controlled === g &&
          Math.abs(ball.mesh.position.y - C.ai.keeper.holdY) < 0.17 &&
          gap > 0.2 &&
          gap < 0.42,
        'Мяч зажат между ладонями ' + action,
        [gap, ball.mesh.position.y]
      );
      tap(action, 9);
      for (let n = 0; n < 66 && g.ai.holding; n++) {
        before.copy(ball.mesh.position);
        step();
      }
      const release = before.addScaledVector(ball.vel, dt).distanceTo(ball.mesh.position);
      ok(!g.ai.holding && ball.vel.x > 3 && release < 0.24, 'Ввод мяча без скачка ' + action, [
        release,
        ball.vel.x,
      ]);
    }
    // Момент контакта: догнали ведущего сзади, до мяча ногой не достать.
    const trip = (x, attacker) => {
      const defender = m.otherTeam(attacker).players[3],
        victim = attacker.players[9];
      const s = attacker.side;
      victim.reset(x, 0, (s * Math.PI) / 2);
      defender.reset(x - s * 0.87, 0, (s * Math.PI) / 2);
      ball.mesh.position.set(x + s * 0.57, C.ball.radius, 0);
      m.contact(victim);
      m.toucher = victim;
      victim.keptTouch = true;
      defender.startTackle(s, 0);
      defender.tackleT = C.player.tackle.time * 0.74;
      defender.updateTackle(dt, ball);
      return { defender, victim };
    };
    const ready = () => {
      const D=C.match.discipline;
      const extra=m.book.pending.length?Math.ceil((D.duration+D.second)/dt):0;
      const recovery=Math.ceil((m.restart?.victim?.downT||0)/dt);
      for (let i = 0; i < 170+extra+recovery && m.restart?.phase !== 'ready'; i++) step();
    };
    start();
    for (const side of [-1, 1]) {
      const z = side * (C.field.width / 2 - C.restart.lineInset);
      start(0, z);
      m.beginRestart('throwin', home, 0, z);
      ready();
      key('ArrowRight', true);
      tap('KeyS', 7);
      key('ArrowRight', false);
      for (let i = 0; i < 100 && m.state === 'restart'; i++) step();
      step(5);
      ok(
        m.state === 'play' && ball.vel.x > 0 && side * ball.mesh.position.z < C.field.width / 2,
        'Аут вдоль бровки остаётся в поле ' + side,
        [m.state, ball.mesh.position.toArray()]
      );
    }
    start();
    let fouls = m.stats.foul[1];
    trip(29, home);
    ok(
      m.state === 'restart' &&
        m.restart.type === 'free' &&
        m.stats.foul[1] === fouls + 1 &&
        m.restart.team === home &&
        !m.toucher && m.restart.x===29 && ball.mesh.position.x>29.5 && ball.vel.x>0,
      'Свисток запоминает точку штрафного, мяч докатывается'
    );
    ready();
    step(12);
    const wall = away.fieldPlayers.map((p) => Math.hypot(p.group.position.x - 29, p.group.position.z));
    ok(
      wall.every((d) => d > 9.14) && wall.filter((d) => d < 9.6).length >= 3,
      'Стенка держит дистанцию',
      wall
    );
    key('ArrowUp', true);
    tap('KeyD', 19);
    key('ArrowUp', false);
    ok(m.restart?.phase === 'approach' && !ball.vel.length(), 'Мяч ждёт касания при разбеге');
    for (let i = 0; i < 90 && m.state === 'restart'; i++) step();
    ok(
      m.state === 'play' && m.shotBy?.team === home && ball.vel.x > 16 && ball.vel.z < 0,
      'Удар со штрафного в дальний угол',
      [m.state, ball.vel.toArray()]
    );
    start();
    trip(43, home);
    ready();
    ok(
      m.restart?.type === 'penalty' &&
        Math.abs(ball.mesh.position.x - 41.5) < 0.01 &&
        Math.abs(away.keeper.group.position.x - 52.5) < 0.15,
      'Пенальти с 11 метров и кипер на линии'
    );
    key('ArrowDown', true);
    tap('KeyD', 22);
    key('ArrowDown', false);
    for (let i = 0; i < 90 && m.state === 'restart'; i++) step();
    ok(
      ball.vel.z > 0 && ball.vel.x > 17 && m.shotBy?.team === home && m.stats.penalty[0] > 0,
      'Бьющий сам выбирает угол пенальти',
      [m.state, ball.vel.toArray()]
    );
    start();
    trip(-43, away);
    ready();
    key('ArrowUp', true);
    for (let i = 0; i < 160 && m.state === 'restart'; i++) step();
    key('ArrowUp', false);
    ok(
      m.shotBy?.team === away && home.keeper.diveT > 0 && home.keeper.diveDir.z < 0,
      'Соперник бьёт с точки, человек выбирает сторону броска',
      [m.state, home.keeper.diveDir]
    );
    start();
    trip(23, home);
    ready();
    tap('KeyS', 5);
    for (let i = 0; i < 90 && m.state === 'restart'; i++) step();
    ok(
      m.state === 'play' && m.lastTouch?.team === home && !m.shotBy && ball.vel.length() > 3,
      'Штрафной можно разыграть коротко'
    );
    const scorer = start(32);
    const r = m.replay;
    r.stop();
    step(8);
    // Заполнение длиннее кольца. Затем проверяем воспроизведение без запуска физики.
    for (let n = 0; n < r.cap + 2; n++) r.record(1 / r.rate, 0);
    key('ArrowRight', true);
    step(40);
    key('ArrowRight', false);
    home.players[9].reset(43, 0, Math.PI / 2);
    away.keeper.reset(48, 20, -Math.PI / 2);
    ball.mesh.position.set(43.55, C.ball.radius, 0);
    scorer.aiKick(ball, { x: 1, z: 0 }, 26, 3.7, 0, 'instep');
    scorer.recordShot();
    const states = new Set(),
      angles = new Set();
    const face = scorer.faceMesh, morph = face?.morphTargetDictionary;
    const neutral = face?.material.map;
    let cheer = 0, echo = 0, before = 0, cut = 0;
    const missingCam = [];
    ok(
      morph?.shout != null && morph?.profile != null && morph?.cheek != null &&
      new Set(m.allPlayers.map((p) => p.faceMesh.geometry)).size <= 3,
      'На весь матч три сетки лица (вблизи, на среднем и общем планах), форма носа, скул и мимика свои'
    );
    let salute = 0;
    // В одной только высоте кистей не заметны опущенная ключица
    // и обе вывернутые наружу ладони. Смотрим в осях игрока.
    const raisedArms = {live:0, replay:0, mates:0};
    function checkLift(player, phase) {
      const inverse = player.model.getWorldQuaternion(player.model.quaternion.clone()).invert();
      for (const [i, l] of player.steps.limbs.entries()) {
        const upper = l.fore.position.clone().normalize().applyQuaternion(l.arm.quaternion)
          .applyQuaternion(l.shoulder.quaternion);
        if (upper.y < .64) continue;
        const height = l.arm.position.clone().applyQuaternion(l.shoulder.quaternion).y;
        const palm = l.palm.clone().applyQuaternion(l.fore.getWorldQuaternion(inverse.clone()))
          .applyQuaternion(inverse);
        const bend = l.fore.position.angleTo(l.hand.position.clone().applyQuaternion(l.fore.quaternion));
        if (height < 1 || palm.x*l.side > .15 || palm.z < .48 || bend < .16 || bend > 1.15)
          throw Error('Поза поднятой руки '+JSON.stringify({phase,side:l.side,height,palm,bend}));
        if (phase !== 'replay' && player.cloth.limbs[i].raise < .8)
          throw Error('Рукав отстал от поднятой руки');
        raisedArms[phase]++;
      }
    }
    let highHands = 0,
      jumps = 0,
      hidden = true,
      airborne = false;
    let norm = 0,
      posError = 0,
      hitSamples = 0,
      hitTime = 0,
      hitY = 0,
      samples = 0,
      ballError = 0;
    let rateError=0;
    for (let n = 0; n < 2400; n++) {
      const segment=r.seg, position=r.pos;
      step();
      if(m.state==='replay' && segment && segment===r.seg)
        rateError=Math.max(rateError,Math.abs(r.pos-position-dt*r.rate));
      if (!n) {
        // Удар между двумя кадрами заполненного кольца. Эталон берём
        // у живого игрока до начала повтора, с точностью упаковки позы.
        hitTime = r.elapsed;
        hitY = Math.round(scorer.poseBlend.bones[0].position.y * 100);
      }
      states.add(m.state);
      if (['goalpause', 'celebration', 'replay'].includes(m.state) && m.controlledMarker.visible)
        hidden = false;
      if (m.state === 'celebration') {
        if (face.morphTargetInfluences[morph.shout] > 0.5 && face.material.map !== neutral) cheer++;
        const c = m.celebration.cam;
        if (!c || !(c.pos.distanceTo(c.look) > 2)) missingCam.push(['live', n]);
        const y = scorer.group.position.y;
        const up = y > 0.09;
        const t = m.celebration.t;
        if (t > .62 && t < 1.96) checkLift(scorer,'live');
        if (t > 1.94 && t < 2.12)
          for (const mate of m.celebration.joiners) checkLift(mate,'mates');
        if (m.celebration.t > 3.8) {
          const [a, b] = scorer.steps.limbs.map(
            (l) => l.hand.getWorldPosition(ball.mesh.position.clone()).y
          );
          if (Math.abs(a - b) > 0.42) salute++;
        }
        if (!airborne && up) jumps++;
        airborne = up;
        if (
          scorer.steps.limbs.every(
            (leg) =>
              leg.hand.getWorldPosition(ball.mesh.position.clone()).y >
              leg.arm.getWorldPosition(ball.mesh.position.clone()).y + 0.24
          )
        )
          highHands++;
      }
      if (m.state === 'replay' && r.seg) {
        angles.add(r.seg.angle);
        if (scorer.cheer > .5 && r.pos > r.goalFrame) checkLift(scorer,'replay');
        if (!r.cam || !(r.cam.pos.distanceTo(r.cam.look) > 2)) missingCam.push([r.seg.angle,n]);
        if (r.pos <= r.seg.from) {
          const off = r._at(r.seg.from);
          cut = Math.max(cut, ball.mesh.position.distanceTo(ball.mesh.position.clone().fromArray(r.data, off)));
          continue;
        }
        if (face.morphTargetInfluences[morph.shout] > 0.5 && face.material.map !== neutral) {
          echo++;
          if (r.pos < r.goalFrame) before++;
        }
        const idx = Math.floor(r.pos);
        const h = Math.max(0, ball.mesh.position.y - C.ball.radius);
        ballError = Math.max(
          ballError,
          Math.abs(ball.mesh.quaternion.length() - 1),
          Math.abs(ball.shadow.scale.x - (1 + Math.min(1.2, h / 8)))
        );
        const bone = scorer.poseBlend.bones[0];
        const off = (f) =>
          (r._at(f) / r.stride) * r.jointStride + r.players.indexOf(scorer) * 25 * 7 + 5;
        const next = Math.min(idx + 1, r.seg.to), fraction = r.pos - idx;
        const a = r.joints[off(idx)], b = r.joints[off(next)];
        let expected = a + (b - a) * fraction;
        if (r.sampleTime[r._at(idx) / r.stride] < hitTime && hitTime < r.sampleTime[r._at(next) / r.stride]) {
          // В середине интервала значение проходит точно через позу удара.
          expected += (hitY - (a + b) / 2) * (1 - Math.abs(2 * fraction - 1));
          hitSamples++;
        } else {
          // У быстрого игрока между соседними записями бывает ещё и
          // первое касание на разбеге. Его поза тоже должна попасть в повтор.
          const extra=r.contacts[r._at(next)/r.stride];
          const elapsed=r.sampleTime[r._at(next)/r.stride]-r.sampleTime[r._at(idx)/r.stride];
          if(extra && idx!==next && elapsed<=2/r.rate) {
            const impact=extra.joints[r.players.indexOf(scorer)*25*7+5];
            const w=Math.min(fraction/extra.fraction,(1-fraction)/(1-extra.fraction));
            expected+=w*(impact-a-(b-a)*extra.fraction);
          }
        }
        posError = Math.max(posError, Math.abs(bone.position.y - 0.01 * expected));
        for (const j of scorer.poseBlend.bones)
          norm = Math.max(norm, Math.abs(j.quaternion.length() - 1));
        samples++;
      }
      if (m.state === 'kickoff') break;
    }
    ok(
      [...['goalpause', 'celebration', 'replay', 'kickoff']].every((x) => states.has(x)) &&
        m.score[0] === 1 &&
        m.kickoffTeam === 1 &&
        m.controlledMarker.visible &&
        !r.playing,
      'Гол, празднование, повтор и розыгрыш пропустивших',
      [[...states], m.score, m.kickoffTeam]
    );
    ok(hidden && m.controlledMarker.visible, 'Курсор гаснет после гола до следующего розыгрыша');
    ok(highHands > 24 && jumps === 1, 'Празднование с поднятыми руками и одним прыжком', [
      highHands,
      jumps,
    ]);
    ok(raisedArms.live > 80 && raisedArms.mates > 10 && raisedArms.replay > 8,
      'Плечи и ладони автора гола, партнёров и крупный план в повторе', raisedArms);
    ok(
      angles.size >= 2 && norm < 0.001 && samples > 30 && posError < 0.001,
      'Две камеры повтора, сохранённая поза и нормальные повороты костей',
      [samples, norm, posError, [...angles]]
    );
    ok(hitSamples >= 2, 'Фаза удара в заполненном кольце повтора', hitSamples);
    ok(salute >= 12, 'К концу празднования автор машет трибуне одной рукой', salute);
    ok(!missingCam.length && cut < 1e-4, 'Камера и мяч встают на место в первый кадр каждого плана', [missingCam, cut]);
    ok(cheer > 24 && echo > 6 && before === 0, 'Реакция автора на гол видна и в повторе только после гола', [cheer, echo, before]);
    ok(face.morphTargetInfluences[morph.shout] === 0 && face.material.map === neutral &&
      face.material.emissiveMap === neutral, 'К розыгрышу лицо возвращается в исходную позу');
    ok(rateError<1e-7,'Ровный темп всех планов повтора',rateError);
    ok(ballError < 0.001, 'Вращение и тень мяча в повторе', ballError);
    // За экранным ромбом проверяем реальные игровые последствия. Контакты
    // и команды те же, что на планшете. Координаты здесь в условном стекле.
    const touch = input.touch;
    const point = (x, y) => ({ pointerId: 4, clientX: x, clientY: y, timeStamp: 1 });
    const diamond = ['shoot','through','sprint','pass'].map((id,j) => ({
      x: [200,130,270,200][j], y: [100,170,170,240][j], r: 44,
      el: document.getElementById('btn-' + id),
    }));
    const thumb = j => {
      m.updateHUD();
      touch.hand = { id:4, buttons:diamond, size:88 };
      const b = diamond[j];
      touch.startAction(b, point(b.x,b.y));
    };
    const lift = cancel => touch.up(point(touch.hand?.lastX, touch.hand?.lastY), cancel);
    const [chaser] = defend(6);
    thumb(2);
    step(8);
    ok(chaser.vel.x > 1 && !input.charging, 'ПРЕСС сближается с мячом без стика');
    lift();
    const [close,other] = defend(1.1);
    thumb(2);
    step();
    ok(m.lastTouch === close && other.kickCooldown > 0, 'ПРЕСС отбирает в пределах досягаемости');
    lift();
    step();
    ok(!close.pendingStrike && !input.strikeCommitted, 'После перехвата нет автоматического удара');
    const [tackler] = defend(2.1);
    thumb(1);
    step();
    lift();
    ok(tackler.tackleT > 0 && !input.strikeCommitted, 'В защите слева подкат без навеса');
    defend(6);
    thumb(0);
    touch.move(point(200,40));
    step(3);
    ok(home.keeper.gk.orderT > 0 && !input.charging, 'ОТБОР вверх зовёт вратаря');
    lift();
    start();
    thumb(2);
    step();
    touch.move(point(200,240));
    step(4);
    ok(!input.sprint && input.pass.held && input.charging, 'Перекат пальца с РЫВКА на ПАС');
    lift(true);
    step(2);
    ok(!input.strikeCommitted && ball.vel.length() < 1, 'Прерванное касание не отдаёт пас');
    thumb(2);
    touch.up(point(200,100),false);
    ok(input.shot.held && !input.pass.held, 'Быстрый переход на УДАР целиком между кадрами');
    start(32,22);
    thumb(3);
    touch.move(point(200,180));
    step(12);
    lift();
    step(3);
    ok(ball.vel.y > 2 && ball.vel.z < 0, 'ПАС вверх подаёт в штрафную');
    return { checks, samples, norm, posError, ballError };
  } finally {
    input.clear();
    input.suspended = was;
    matchRandom.next = saved;
    if (m.replay.playing) m.endReplay();
    m.clock = 0;
    m.stoppage = 0;
    m.score = [0, 0];
    m.kickoff(0);
    goals.reset();
  }
}
