// В новой вкладке до свистка — (await import('./tools/pass-test.js')).checkPass(DBG).
// Кнопки и решения игроков настоящие. Смотрим на кости после всех слоёв позы.
import { Vector3 } from 'three';
import { matchRandom, sequence } from '../src/match-random.js';

export function checkPass({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  const dt = 1 / 60, prev = matchRandom.next, blocked = input.suspended;
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const at = bone => bone.getWorldPosition(new Vector3());
  const pose = p => {
    const s = p.steps;
    const shoulder = at(s.limbs[0].arm).sub(at(s.limbs[1].arm));
    return {
      hip: at(s.hips).sub(p.group.position), head: at(s.head).sub(p.group.position),
      toe: s.limbs.map(l => at(l.toe)), ankle: s.limbs.map(l => at(l.foot)),
      angle: Math.atan2(-shoulder.z, shoulder.x) - p.group.rotation.y,
    };
  };
  const results = [], errors = [];
  try {
    input.suspended = false;
    for (const [name, hold, z = 0, offset = 0, exit = null] of [
      ['tap', 0], ['short', 9], ['left', 12, -4, -.19], ['right', 12, 4, .19],
      ['turn', 11, -4, 0, 'ArrowDown'], ['sprint', 10], ['through', 10], ['one', 10],
    ]) {
      const run = name === 'sprint' ? 34 : 0, through = name === 'through';
      const button = through ? 'KeyW' : 'KeyS', one = name === 'one';
      const check = (ok, reason) => { if (!ok) errors.push(name + ' — ' + reason); };
      matchRandom.next = sequence(38);
      input.clear();
      m.kickoff(0);
      goals.reset();
      Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
      for (const team of m.teams) for (const [i, p] of team.players.entries())
        p.reset(-team.side * (i ? 26 + i : 50), i ? -27 + i * 4.9 : 0, team.side * Math.PI / 2);
      const p = m.teams[0].players[9], q = m.teams[0].players[10];
      p.reset(0, 0, Math.PI / 2);
      q.reset(10, z, -Math.PI / 2);
      ball.mesh.position.set(.58, C.ball.radius, offset);
      m.setControlled(p, .25);
      m.contact(p);
      m.toucher = p;
      const r = m.replay;
      for (let j = 0; j <= Math.ceil(C.replay.minSeconds * r.rate); j++) {
        r.elapsed += 1 / r.rate;
        r.record(1 / r.rate, 0);
      }
      const frames = [];
      let send, take, buffered = false;
      for (let n = -hold - run - 22; n <= 105; n++) {
        if (run && n === -hold - run) { key('ArrowRight', true); key('KeyE', true); }
        if (n === -hold) {
          if (offset) {
            ball.mesh.position.set(.55, C.ball.radius, offset);
            ball.vel.set(0, 0, 0);
            p.keptTouch = true;
            p.touchCd = 1;
          }
          key(button, true);
          if (run) key('KeyE', false);
        }
        if (!n) {
          if (through) key('ArrowRight', true);
          key(button, false);
          if (run || through) key('ArrowRight', false);
        }
        if (n === 8 && exit) key(exit, true);
        if (one && n > 3 && !buffered && m.controlled === q && at(q.steps.hips).distanceTo(ball.mesh.position) < 2.4) {
          key('KeyS', true);
          key('KeyS', false);
          buffered = true;
        }
        input.update(dt);
        m.update(dt);
        const f = { n, p: pose(p), q: pose(q), b: ball.mesh.position.clone(),
          sample: r.count - 1 + r.acc * r.rate, v: ball.vel.clone() };
        frames[n] = f;
        if (n === 0) {
          if (!p.steps.kick || f.v.length() < 5 || m.lastTouch !== p) throw Error(name + ' — задержка паса');
          send = p.steps.kick;
        }
        if (!take && n > 0 && (q.steps.age === 0 || q.steps.kick)) {
          take = f;
          take.side = q.steps.kick?.side ?? q.steps.side;
          check(m.lastTouch === q && !!q.steps.kick === one, 'первое касание');
          if (one) check(buffered && f.v.x < -5, 'нет ответа с ходу');
          if (exit) check(f.v.z > 1, 'потеря направления приёма');
        }
        ball.update(dt);
        goals.update(dt, m.allPlayers);
        if (take && n >= take.n + 14) break;
      }
      if (!take) throw Error(name + ' — передача не дошла');
      const a = frames[-1].p, h = frames[0].p, leg = send.side === 1 ? 0 : 1;
      const boot = h.toe[leg].clone().sub(h.ankle[leg]);
      const angle = Math.atan2(Math.abs(boot.x * frames[0].v.z - boot.z * frames[0].v.x),
        boot.x * frames[0].v.x + boot.z * frames[0].v.z);
      const plant = a.toe[1-leg].distanceTo(h.toe[1-leg]);
      const hip = a.hip.distanceTo(h.hip), head = a.head.distanceTo(h.head);
      const swing = a.toe[leg].distanceTo(h.toe[leg]);
      const gap = h.toe[leg].distanceTo(frames[0].b);
      const peak = Math.max(...frames.slice(0, 15).map(f => f.p.toe[leg].y));
      check(hip < .065 && head < .105, 'скачок корпуса ' + hip + ' / ' + head);
      check(plant < (run ? .155 : .06), 'смещение опоры ' + plant);
      check(swing < (run ? .28 : .19) && gap < .211, 'подвод стопы ' + swing + ' / ' + gap);
      check(angle > .89 && peak < .315, 'раскрытие стопы или высота маха ' + angle + ' / ' + peak);
      if (offset) check(send.side * offset < 0, 'удар дальней ногой');
      const j = take.side === 1 ? 0 : 1;
      const contact = take.q.toe[j].distanceTo(take.b);
      let neck = 0, turn = 0, step = 0;
      for (let i = take.n - 6; i <= take.n + 12; i++) {
        const u = frames[i - 1].q, v = frames[i].q;
        neck = Math.max(neck, u.head.distanceTo(v.head));
        step = Math.max(step, u.toe[j].distanceTo(v.toe[j]));
        turn = Math.max(turn, Math.abs(Math.sin(v.angle - take.q.angle)));
      }
      check(neck < .16 && contact < .25, 'приём ' + neck + ' / ' + contact);
      check(step < .29, 'скачок бутсы при приёме ' + step);
      if (exit) check(turn > .12, 'нет разворота плеч');
      r.markGoal(m.allPlayers.indexOf(q));
      if (!r.start(0)) throw Error(name + ' — не стартовал повтор');
      let replay = 0;
      for (const [f, player, ref] of [[frames[0], p, h], [take, q, take.q]]) {
        r.pos = f.sample;
        r._showFrame(0);
        const v = pose(player);
        replay = Math.max(replay, ball.mesh.position.distanceTo(f.b), v.head.distanceTo(ref.head),
          ...v.toe.map((t, i) => t.distanceTo(ref.toe[i])));
      }
      check(replay < .001, 'повтор ' + replay);
      r.stop();
      results.push({ name, hip, head, plant, swing, angle, gap, peak, arrival: take.n, contact, neck, step, turn, replay });
    }
    // Быстрая передача с отскоком иногда обрабатывается как приём корпусом.
    // Старый клип переносил таз на полтора метра, пока игрок был у мяча.
    input.clear();
    m.kickoff(0);
    m.state = 'play';
    const q = m.teams[0].players[10];
    q.reset(0, 0, Math.PI / 2);
    m.setControlled(q, .25);
    m.contact(q);
    for (let i = 0; i < 12; i++) q._updateAnim(dt, 0);
    ball.mesh.position.set(.38, .36, -.09);
    ball.vel.set(-17, -.4, 0);
    q.trapBall(ball);
    let drift = 0, jump = 0, prevPose = pose(q);
    for (let i = 0; i < 42; i++) {
      q._updateAnim(dt, 0);
      const f = pose(q);
      drift = Math.max(drift, Math.hypot(f.hip.x, f.hip.z));
      jump = Math.max(jump, f.head.distanceTo(prevPose.head));
      prevPose = f;
      ball.update(dt);
      goals.update(dt, m.allPlayers);
    }
    if (q.lastTrapPart !== 'foot' || drift > .29 || jump > .22)
      errors.push('Высокий отскок — смещение фигуры ' + drift + ' / ' + jump);
  } finally {
    input.clear();
    input.suspended = blocked;
    matchRandom.next = prev;
  }
  if (errors.length) throw Error(errors.join('\n'));
  return results;
}
