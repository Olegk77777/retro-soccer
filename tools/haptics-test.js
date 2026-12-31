// Отдача геймпада и телефона по событиям живого матча. Свежая вкладка с
// загруженными моделями: (await import('./tools/haptics-test.js')).checkHaptics(DBG).
import { matchRandom, sequence } from '../src/match-random.js';

export function checkHaptics({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  if (m.humanTeam !== m.teams[0]) m.chooseTeam(0);
  const H = C.haptics, S = H.moves, dt = 1/60, level = H.level, rng = matchRandom.next, blocked = input.suspended;
  const kept = ['getGamepads', 'vibrate'].map(k => [k, Object.getOwnPropertyDescriptor(navigator, k)]);
  const log = [], buzz = [], fail = [], rows = {};
  const pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    vibrationActuator: { playEffect: (type, o) => { log.push(o); return Promise.resolve('complete'); } } };
  const press = (i, on) => { pad.buttons[i].pressed = on; pad.buttons[i].value = +on; };
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const tick = n => { while (n-- > 0) {
    input.update(dt); m.update(dt);
    if (m.inCut || m.state === 'replay') continue;
    const event = ball.update(dt);
    goals.update(dt, m.allPlayers);
    if (event === 'goal') m.onGoal();
  } };
  const [home, away] = m.teams;
  // Мотор меряет настоящее время, поэтому перед каждым случаем забываем прошлый.
  const stage = (x = 0, z = 0, i = 9) => {
    input.clear(); pad.axes = [0, 0]; pad.buttons.forEach((_, k) => press(k, false));
    matchRandom.next = sequence(38);
    m.kickoff(0); goals.reset();
    Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
    for (const team of m.teams) for (const [j, p] of team.players.entries())
      p.reset(-team.side*(j ? 32+j : 50), j ? -29+j*5.6 : 0, team.side*Math.PI/2);
    const p = home.players[i];
    p.reset(x, z, Math.PI/2);
    ball.mesh.position.set(x+.56, C.ball.radius, z); ball.vel.set(0, 0, 0);
    m.setControlled(p, .25); m.contact(p); m.toucher = p; m.possession = home;
    tick(12);
    Object.assign(m.haptics, { until: -Infinity, last: -Infinity, rank: 0 });
    log.length = buzz.length = 0;
    return p;
  };
  const is = (o, move, k = 1) => o && o.duration === move.ms && Math.abs(o.strongMagnitude-move.strong*k) < 1e-9;
  const hit = (button, hold) => { press(button, true); tick(hold); press(button, false); tick(1); };
  try {
    input.suspended = false;
    H.level = 1;
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: ms => { buzz.push(ms); return true; } });

    stage(); hit(0, 6);
    if (log.length !== 1 || !is(log[0], S.pass)) fail.push('пас: '+JSON.stringify(log));
    stage(30); pad.axes = [.6, 0]; hit(1, 6); const soft = log[0];
    stage(30); pad.axes = [.6, 0]; hit(1, 26); const hard = log.find(o => o.duration === S.shot.ms);
    rows.shot = [soft?.strongMagnitude, hard?.strongMagnitude];
    if (!(hard?.strongMagnitude > soft?.strongMagnitude+.08) || hard.strongMagnitude > S.shot.strong) fail.push('сила удара не слышна в руках: '+rows.shot);
    stage(); press(0, true); tick(80); press(0, false);
    if (!log.some(o => is(o, S.over))) fail.push('передержка молчит');

    stage(30);
    ball.mesh.position.set(49, 1, C.goal.width/2+C.goal.postRadius); ball.vel.set(24, .4, 0); ball.seq++;
    home.players[9].recordShot(); m.toucher = null; log.length = 0;
    away.keeper.reset(40, 25, 0);
    tick(14);
    rows.post = log.map(o => o.duration);
    if (!log.some(o => is(o, S.post))) fail.push('штанга молчит: '+rows.post);

    stage(30);
    away.keeper.reset(40, 25, 0);
    ball.mesh.position.set(48, .6, 0); ball.vel.set(24, 1, 0); m.lastTouch = home.players[9]; log.length = 0;
    tick(20);
    if (!log.some(o => is(o, S.goal))) fail.push('гол молчит');
    for (let i = 0; i < 2400 && m.state !== 'replay'; i++) tick(1);
    log.length = 0;
    if (m.state !== 'replay') fail.push('повтор не начался');
    tick(240);
    if (log.length) fail.push('повтор дрожит: '+log.length);

    // С клавиатуры геймпад на столе молчит, у телефона свои длины.
    stage(); key('KeyS', true); tick(6); key('KeyS', false); tick(1);
    if (log.length || buzz.length) fail.push('дрожит при игре с клавиатуры');
    H.level = 0; stage(); hit(0, 6);
    if (log.length) fail.push('выключенная отдача дрожит');
    H.level = 1; stage(); input.hand = 'touch'; m.haptics.pulse('goal');
    if (buzz[0] !== S.goal.buzz || log.length) fail.push('телефон: '+buzz);
  } finally {
    input.clear();
    input.suspended = blocked;
    input.hand = 'keys';
    H.level = level;
    matchRandom.next = rng;
    for (const [k, d] of kept) if (d) Object.defineProperty(navigator, k, d); else delete navigator[k];
  }
  if (fail.length) throw Error(fail.join('\n')+'\n'+JSON.stringify(rows));
  return rows;
}
