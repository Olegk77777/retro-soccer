// Усталость в технике, форма дня и настрой. Свежая вкладка с загруженными
// моделями, до розыгрыша: (await import('./tools/condition-test.js')).checkCondition(DBG).
import { matchRandom, sequence } from '../src/match-random.js';
import { predictGoalPlane } from '../src/ai/steering.js';
import { execution, shotError } from '../src/skills.js';
import { moodOf } from '../src/momentum.js';

export function checkCondition({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  if (m.humanTeam !== m.teams[0]) m.chooseTeam(0);
  const dt = 1/60, prev = matchRandom.next, blocked = input.suspended, day = m.teams.map(t => t.day);
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const tick = n => { while (n-- > 0) {
    input.update(dt); m.update(dt);
    if (m.inCut) continue;
    const event = ball.update(dt);
    goals.update(dt, m.allPlayers);
    if (event === 'goal') m.onGoal();
  } };
  const [home, away] = m.teams, fail = [], rows = {};
  const states = { fresh: [1, 1], tired: [.5, 1], winded: [1, .05] };
  // Все далеко, один футболист с заданными силами в точке x, z.
  const stage = (i, x, z, state, seed) => {
    matchRandom.next = sequence(seed);
    input.clear(); m.kickoff(0); goals.reset();
    Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
    for (const team of m.teams) for (const [j, p] of team.players.entries()) {
      p.reset(-team.side*(j ? 32+j : 50), j ? -29+j*5.6 : 0, team.side*Math.PI/2);
      p.fitness.reset();
    }
    const p = home.players[i];
    p.reset(x, z, Math.PI/2);
    [p.fitness.condition, p.fitness.reserve] = states[state];
    p.fitness.refresh();
    m.setControlled(p, .25);
    m.toucher = null;
    tick(2);
    return p;
  };
  const own = (p, x, z) => {
    ball.mesh.position.set(x+.56, C.ball.radius, z);
    ball.vel.set(0, 0, 0);
    m.contact(p); m.toucher = p;
  };
  const shot = state => {
    const p = stage(9, 34.5, -3, state, 38), shoot = p.shoot, N = 1500;
    own(p, 34.5, -3); tick(8);
    let hits = 0, seen = 0;
    p.shoot = function(charge, inp, b, gesture, opts) {
      const cd = this.kickCooldown, random = matchRandom.next;
      matchRandom.next = Math.random;
      for (; seen < N; seen++) {
        const r = shoot.call(this, charge, inp, b, gesture, { ...opts, compute: true });
        const at = predictGoalPlane({ mesh: b.mesh, vel: r.vel, spin: r.spin, top: r.top }, C.field.length/2, 4, 1);
        if (at && Math.abs(at.z) < C.goal.width/2-C.ball.radius && at.y < C.goal.height-C.ball.radius) hits++;
      }
      matchRandom.next = random; this.kickCooldown = cd;
      return shoot.call(this, charge, inp, b, gesture, opts);
    };
    key('KeyD', true); key('ArrowDown', true); tick(18);
    key('KeyD', false); tick(1);
    key('ArrowDown', false); delete p.shoot;
    if (!seen) throw Error('Удар не вышел в такт отпускания: '+state);
    return hits/N;
  };
  // Тот же пас с тем же числом у свежего и уставшего: разница и есть усталость.
  const aims = [];
  const pass = state => {
    let speed = 0, spread = 0, late = 0;
    const N = 40;
    for (let k = 0; k < N; k++) {
      const p = stage(7, 0, 0, state, 100+k), mate = home.players[8];
      mate.reset(16, 0, -Math.PI/2); own(p, 0, 0); tick(6);
      const seq = ball.seq;
      key('KeyS', true); key('ArrowRight', true); tick(8);
      key('KeyS', false); tick(1);
      if (ball.seq === seq) late++;
      key('ArrowRight', false);
      speed += ball.vel.length()/N;
      const angle = Math.atan2(ball.vel.z, ball.vel.x);
      spread += Math.abs(angle-(aims[k] ??= angle))/N;
    }
    return { speed, spread: spread*180/Math.PI, late };
  };
  const receive = state => {
    let far = 0, late = 0;
    const N = 12;
    for (let k = 0; k < N; k++) {
      const p = stage(8, 0, 0, state, 300+k);
      ball.mesh.position.set(9, C.ball.radius, 0); ball.vel.set(-11, 0, 0);
      ball.seq++; m.lastTouch = home.players[7]; m.toucher = null;
      let seen = 0;
      for (let i = 0; i < 240 && seen < 26; i++) {
        tick(1);
        if (!seen && m.lastTouch !== p) continue;
        seen++;
        far += Math.hypot(ball.mesh.position.x-p.group.position.x, ball.mesh.position.z-p.group.position.z)/(26*N);
      }
      if (seen < 26) throw Error('Мяч не принят: '+state);
      const seq = ball.seq;
      key('KeyS', true); tick(3); key('KeyS', false); tick(1);
      if (ball.seq === seq) late++;
    }
    return { far, late };
  };
  try {
    input.suspended = false;
    C.player.form.enabled = false;
    m.drawDay(1998);
    for (const state of Object.keys(states)) rows[state] = { shot: shot(state), pass: pass(state), receive: receive(state) };
    const { fresh, tired, winded } = rows;
    for (const [name, r] of [['уставший', tired], ['сбитое дыхание', winded]]) {
      if (r.shot > fresh.shot-.01) fail.push(name+' бьёт так же точно: '+r.shot);
      if (r.pass.speed > fresh.pass.speed*.985 || r.pass.speed < fresh.pass.speed*.85) fail.push(name+': сила паса '+r.pass.speed);
    }
    if (tired.receive.far < fresh.receive.far+.05 || tired.receive.far > C.player.kickRadius) fail.push('мяч после приёма уставшим в '+tired.receive.far);
    if (!(tired.pass.spread > .15)) fail.push('уставший пасует так же точно: '+tired.pass.spread);
    for (const r of Object.values(rows)) if (r.pass.late) fail.push('пас уходит позже отпускания');
    if (tired.receive.late > fresh.receive.late) fail.push('после приёма уставшего пас не уходит сразу');

    // Одно число матча — одни и те же стрелки. На плашке их видно.
    C.player.form.enabled = true;
    m.drawDay(7);
    const forms = m.teams.map(t => t.players.map(p => p.form));
    m.drawDay(8);
    const other = m.teams.map(t => t.players.map(p => p.form));
    m.drawDay(7);
    if (JSON.stringify(m.teams.map(t => t.players.map(p => p.form))) !== JSON.stringify(forms)) fail.push('форма меняется без нового матча');
    if (JSON.stringify(other) === JSON.stringify(forms)) fail.push('форма одинакова каждый матч');
    rows.forms = forms.map(f => f.join(' '));
    const i = forms[0].findIndex((f, j) => j && f);
    const p = stage(i, 0, 0, 'fresh', 5);
    own(p, 0, 0); tick(3);
    const badge = document.getElementById('np-form');
    if (+badge.dataset.form !== p.form || getComputedStyle(badge).display === 'none') fail.push('на плашке нет стрелки формы');

    // Гол заводит команду. Человеку подъём соперника и свой ничего не меняют.
    const before = { err: shotError(p, 18), pace: p.fitness.pace(1), accel: p.fitness.acceleration };
    own(p, 0, 0);
    away.keeper.reset(40, 20, 0);
    ball.mesh.position.set(47, .6, 0); ball.vel.set(26, 1, 0); m.lastTouch = p;
    tick(30);
    rows.mood = [home.mood, away.mood];
    if (!(home.mood > .4 && away.mood < -.2)) fail.push('гол не изменил настрой: '+rows.mood);
    m.controlled = p;
    if (moodOf(p) || shotError(p, 18) !== before.err || p.fitness.pace(1) !== before.pace || p.fitness.acceleration !== before.accel)
      fail.push('настрой изменил игрока человека');
    const mate = home.players.find(q => q !== p && !q.isKeeper);
    if (!(execution(mate) < 1)) fail.push('партнёр не заметил гола');
  } finally {
    input.clear();
    input.suspended = blocked;
    matchRandom.next = prev;
    C.player.form.enabled = true;
    for (const [i, t] of m.teams.entries()) t.day = day[i];
  }
  if (fail.length) throw Error(fail.join('\n')+'\n'+JSON.stringify(rows));
  return rows;
}
