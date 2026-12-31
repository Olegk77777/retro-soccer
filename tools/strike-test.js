// В отдельной вкладке до свистка — (await import('./tools/strike-test.js')).checkShots(DBG).
// Проверяем момент отправки мяча настоящей кнопкой, а позу — по костям после всех слоёв.
import { Vector3 } from 'three';
import { matchRandom, sequence } from '../src/match-random.js';

export function checkShots({ match: m, input, ball, goals, CONFIG: C }) {
  if (m.state !== 'intro' || !m.teams[0].players[9]?.steps)
    throw Error('Нужна новая вкладка с загруженными моделями');
  const dt = 1 / 60, prev = matchRandom.next, blocked = input.suspended;
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const at = bone => bone.getWorldPosition(new Vector3());
  const tick = () => {
    input.update(dt);
    m.update(dt);
    if(m.inCut)return;
    const event = ball.update(dt);
    goals.update(dt, m.allPlayers);
    if (event === 'goal') m.onGoal();
  };
  const results = [], fail = [];
  try {
    input.suspended = false;
    for (const [name, hold, run = 0, angle = 0] of [
      ['tap', 0], ['toe', 5], ['side', 18], ['drive', 29], ['mirror', 30],
      ['sprint', 9, 28], ['close', 8, 40], ['carry', 22, 24],
      ['turn', 21, 0, -Math.PI], ['penalty', 22], ['chip',16], ['chip-run',15,27], ['hold',22],
    ]) {
      matchRandom.next = sequence(38);
      input.clear();
      m.kickoff(0);
      goals.reset();
      Object.assign(m, { state: 'play', opening: 5, introCam: null, clock: 30, stoppage: 0, score: [0, 0] });
      for (const team of m.teams) for (const [i, p] of team.players.entries())
        p.reset(-team.side * (i ? 26 + i : 50), i ? -27 + i * 4.9 : 0, team.side * Math.PI / 2);
      const [home, away] = m.teams, penalty = name === 'penalty';
      for (const [i, p] of away.fieldPlayers.entries()) p.reset(-16, i * 4 - 18, 0);
      let p = home.players[9];
      const x = penalty ? 43 : run ? 25 : 33;
      p.reset(x, 0, Math.PI / 2 + angle);
      ball.mesh.position.set(x + .58 * Math.cos(angle), C.ball.radius, -.58 * Math.sin(angle));
      m.setControlled(p, .25);
      m.contact(p);
      m.toucher = p;
      if (penalty) {
        const q = away.players[3];
        q.reset(x - .87, 0, Math.PI / 2);
        p.keptTouch = true;
        q.startTackle(1, 0);
        q.tackleT = C.player.tackle.time * .74;
        q.updateTackle(dt, ball);
        if(m.restart?.type!=='penalty')throw Error('Не назначен пенальти');
        // Перед установкой мяча судья может показать карточку за подкат сзади.
        const cards=C.match.discipline;
        const limit=170+Math.ceil((cards.duration+cards.second+(m.restart?.victim?.downT||0))/dt);
        for(let n=0;n<limit && m.restart?.phase!=='ready';++n)tick();
        if(m.restart?.phase!=='ready' || m.inCut)throw Error('Не готов удар после свистка');
        p = m.restart.taker;
      }
      const s = p.steps, r = m.replay;
      // Запись идёт вдвое реже игры. Попадаем и в целый кадр, и точно между ними.
      for (let n = 0; n <= Math.ceil(C.replay.minSeconds * r.rate); n++) {
        r.elapsed += 1 / r.rate;
        r.record(1 / r.rate, 0);
      }
      const frame = () => ({
        feet: s.limbs.map(l => at(l.toe)), heels: s.limbs.map(l => at(l.foot)),
        hands: s.limbs.map(l => at(l.hand).sub(p.group.position)),
        center: at(s.hips).sub(p.group.position), head: at(s.head).sub(p.group.position),
        wind: s.windSide, body: s.chest.quaternion.clone(),
        fabric: p.cloth.pose.slice(), effort: s.effort,
      });
      const frames = [], before = m.stats.shot[0];
      let hit = null, k, sample;
      let space = Infinity;
      for (let n = -hold - run - 24; n < 80; n++) {
        if (run && n === -hold - run) { key('ArrowRight', true); key('KeyE', true); }
        if (n === -hold) {
          if (name === 'mirror') {
            ball.mesh.position.set(x + .55, C.ball.radius, .19);
            ball.vel.set(0, 0, 0);
            p.keptTouch = true;
            p.touchCd = 1;
          }
          if (penalty) key('ArrowUp', true);
          if(name.startsWith('chip')) key('KeyQ',true);
          key('KeyD', true);
          if (run) key('KeyE', false);
        }
        if (n===-3 && name.startsWith('chip')) key('KeyQ',false);
        if (!n) { key('KeyD', false); if (penalty) key('ArrowUp', false); }
        tick();
        const pose = frame();
        frames.push(pose);
        if (hold && n >= -hold && n < 0) {
          for (const toe of pose.feet) space = Math.min(space, toe.distanceTo(ball.mesh.position));
        }
        if (hit === null && m.stats.shot[0] !== before) {
          k = s.kick;
          if (!k || ball.vel.length() < 5) throw Error(name + ' — мяч не ушёл в момент удара');
          hit = n;
          sample = r.count - 1 + r.acc * r.rate;
        }
        if (hit !== null && n === hit + 18) break;
      }
      key('ArrowRight', false);
      if (hit === null) throw Error(name + ' — пропущен удар');
      const a = frames.at(-20), b = frames.at(-19), swing = k.side === 1 ? 0 : 1, plant = 1 - swing;
      const d = b.feet[plant].distanceTo(a.feet[plant]);
      const hip = b.center.distanceTo(a.center), head = b.head.distanceTo(a.head);
      const wrist = Math.max(...b.hands.map((v,i) => v.distanceTo(a.hands[i])));
      const travel = b.feet[swing].distanceTo(a.feet[swing]);
      // Шесть тактов перед отпусканием. Удар уже пошёл вперёд
      // к концу короткого замаха, при долгом удержании нога готова.
      const approach = a.feet[swing].x - frames.at(-26).feet[swing].x;
      const gap = b.feet[swing].distanceTo(new Vector3(k.x, k.y, k.z));
      const peak = Math.max(...frames.slice(-18).map(f => f.feet[swing].y));
      const heel = Math.max(...frames.slice(-30, -19).map(f => f.heels[swing].y));
      const turn = Math.max(...frames.slice(-18).map(f => b.body.angleTo(f.body)));
      const check = (ok, what) => { if (!ok) fail.push(name + ' — ' + what); };
      check(hit === (penalty ? Math.ceil(C.restart.free.runTime / dt) : 0), 'задержка ' + hit);
      check(space >= C.ball.radius, 'носок внутри мяча при замахе ' + space);
      check(!hold || run || a.wind === k.side, 'смена ноги при отпускании');
      if (['side','hold','drive','mirror'].includes(name))
        check(travel < .345, 'скачок бутсы к мячу ' + travel); // 20 м/с, быстрее не бьёт и нога на видео
      if (name === 'side') check(approach > .075, 'нога запоздала с разгоном ' + approach);
      if (name === 'mirror') check(k.side === -1, 'мяч у правой ноги');
      if (run) check(b.feet[swing].x - a.feet[swing].x > -.04, 'обратный мах у мяча');
      if(name.startsWith('chip')) {
        check(k.chip && p.lastStrikeStyle==='chip','потеря модификатора Q до отпускания');
        check(b.feet[swing].y<k.y-.04,'носок прошёл над мячом');
        check(peak>.20 && peak<.58,'амплитуда подсечки '+peak);
      }
      check(gap < .205, 'промах мимо мяча ' + gap);
      check(d < (run ? .15 : .065), 'скачок опоры ' + d);
      check(hip < (run ? .11 : .065) && head < (run ? .14 : .09), 'рывок корпуса ' + hip + ' / ' + head);
      if (!run && !penalty && hold>=18) check(wrist < .10, 'рывок руки при отпускании удара ' + wrist);
      check(b.feet[plant].y < .07 && b.feet[plant].y > -.022, 'высота опоры ' + b.feet[plant].y);
      if (hold >= 18 && !run) {
        check(heel > (penalty ? .36 : .18), 'нет замаха ' + heel);
        check(peak > .40 && turn > .12, 'нет выноса ноги или доворота плеч');
      }
      r.markGoal(m.allPlayers.indexOf(p));
      if (!r.start(0)) throw Error(name + ' — не стартовал повтор');
      const contact = new Vector3(k.x, k.y, k.z);
      let replayError = 0, fabricError = 0;
      for (const offset of [0, 1, 0]) {
        r.pos = sample + offset;
        r._showFrame(0);
        if (offset) continue;
        const f = frame();
        // Промежуточный удар пишется в собственный снимок между
        // общими кадрами. Обе штанины должны прийти из того же снимка.
        for (let i=0;i<f.fabric.length;i++) {
          fabricError=Math.max(fabricError,Math.abs(f.fabric[i]-b.fabric[i]));
        }
        check(Math.abs(p.replayEffort-b.effort)<1e-6,'дыхание');
        replayError = Math.max(replayError, ball.mesh.position.distanceTo(contact),
          ...f.feet.map((v,i) => v.distanceTo(b.feet[i])), f.head.distanceTo(b.head),
          ...f.hands.map((v,i) => v.distanceTo(b.hands[i])));
      }
      check(fabricError < .000126, 'расхождение ткани при ударе '+fabricError);
      check(replayError < .001, 'расхождение повтора в точке удара ' + replayError);
      r.stop();
      results.push({ name, hit, side: k.side, gap, d, hip, head, wrist, heel, peak, turn, travel, approach, sample, replayError, fabricError });
    }
  } finally {
    input.clear();
    input.suspended = blocked;
    matchRandom.next = prev;
  }
  if (fail.length) throw Error(fail.join('\n'));
  return results;
}
