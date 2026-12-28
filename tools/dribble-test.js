// Вызывать в свежей вкладке на обложке после загрузки моделей.
// Проверяем настоящие нажатия, движение мяча и позы обеих ног в матче.
import { Vector3 } from 'three';
import { matchRandom, sequence } from '../src/match-random.js';

export function checkDribble({match: m, input, ball, goals, CONFIG: C}) {
  const p = m.teams[0].players[9], dt = 1 / 60;
  if (m.state !== 'intro' || !p?.steps) throw Error('Нужна свежая вкладка с загруженной моделью');
  const before = matchRandom.next, blocked = input.suspended;
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {code}));
  const at = bone => bone.getWorldPosition(new Vector3());
  const results = {}, errors = [];
  try {
    input.suspended = false;
    for (const name of ['run', 'sprint', 'close', 'left', 'right', 'back', 'stop', 'cut', 'reverse', 'weave']) {
      matchRandom.next = sequence(38);
      input.clear();
      m.kickoff(0);
      goals.reset();
      Object.assign(m, {state:'play', opening:5, introCam:null, clock:30, stoppage:0, score:[0,0]});
      for (const team of m.teams) for (const [i,q] of team.players.entries())
        q.reset(-team.side*(i ? 32+i : 50), i ? -29+i*5.6 : 0, team.side*Math.PI/2);
      p.reset(-9, 0, Math.PI/2);
      ball.mesh.position.set(-8.44, C.ball.radius, 0);
      m.setControlled(p,.25);
      m.contact(p);
      m.toucher = p;
      const turn = {left:'ArrowUp', right:'ArrowDown', back:'ArrowLeft',
        cut:'ArrowUp', reverse:'ArrowLeft', weave:'ArrowDown'}[name];
      const sprint = name === 'sprint' || name === 'cut' || name === 'reverse';
      const change = {cut:72, reverse:74, weave:66}[name] ?? 85;
      let min = Infinity, max = 0, jump = 0, slip = 0, reach = 0, shift = 0, toe = Infinity;
      let last, first, stand, hits = 0, prev = null, peak = 0, free = 0;
      let boot = Infinity, dragError = 0, coast = 0;
      const fail = msg => errors.push(name+' — '+msg);
      for (let n = -23; n < (sprint ? 150 : 174); n++) {
        if (n === 0) {
          key('ArrowRight',true);
          if (sprint) key('KeyE',true);
          if (name === 'close') key('ShiftLeft',true);
        }
        if (n === change && (turn || name === 'stop')) {
          key('ArrowRight',false);
          if (turn) key(turn,true);
        }
        const vx = ball.vel.x, vz = ball.vel.z;
        input.update(dt);
        m.update(dt);
        const s = p.steps, bp = ball.mesh.position;
        const t = s.limbs.map(l => at(l.toe)), hip = at(s.hips).sub(p.group.position);
        const head = at(s.head).sub(p.group.position);
        const gap = Math.hypot(bp.x-p.group.position.x,bp.z-p.group.position.z);
        if (n >= 0) {
          const delta = t.map((point,i) => point.distanceTo(prev.t[i]));
          jump = Math.max(jump, ...delta);
          shift = Math.max(shift, head.distanceTo(prev.head));
          toe = Math.min(toe, t[0].y, t[1].y);
          if (n >= (sprint ? 24 : 59)) {
            if (name === 'run' || name === 'close' || name === 'sprint') {
              boot = Math.min(boot, ...t.map(point => point.distanceTo(bp)));
              if (s.age !== 0) {
                const error = Math.hypot(ball.vel.x - vx, ball.vel.z - vz);
                dragError = Math.max(dragError, error);
                coast++;
              }
            }
            min = Math.min(min,gap);
            max = Math.max(max,gap);
            if (s.age === 0) {
              const k = s.side === 1 ? 0 : 1;
              hits++;
              reach = Math.max(reach,t[k].distanceTo(bp));
              slip = Math.max(slip,delta[1-k]);
              if (last != null) free = Math.max(free, n-last);
              last = n;
            }
          }
          if (n >= change && turn) {
            const z = turn === 'ArrowUp' ? -1 : 1;
            if ((turn === 'ArrowLeft' ? -ball.vel.x : z*ball.vel.z) > .5) first ??= n-change;
            if (n < change+23) peak = Math.max(peak, stand-hip.y);
          }
          if (n === change-1) stand = hip.y;
        }
        prev = {t,head};
        ball.update(dt);
        goals.update(dt,m.allPlayers);
      }
      if (turn && (!(first <= 7) || peak < .035)) fail('поворот или перенос веса '+[first,peak]);
      if (turn && min < .2) fail('мяч прошёл между ногами '+min);
      if (coast && (dragError > 1e-6 || boot < C.ball.radius * .9)) fail('свободный прокат '+[dragError,boot]);
      if (name === 'run' && (max-min < .13 || free < 22 || reach > .265)) fail('прокат или контакт '+[min,max,free,reach]);
      if (name === 'sprint' && (min < .3 || max < 1.12 || reach > .275)) fail('рывок '+[min,max]);
      if (name === 'close' && (max > .72 || max - min < .06 || hits < 8)) fail('близкий контроль');
      if (name === 'stop' && (ball.vel.length() > .1 || ball.mesh.position.distanceTo(p.group.position) > .92)) fail('не остановил мяч');
      if (toe < -.024 || shift > .18 || jump > .415) fail('скачок позы '+[toe,shift,jump]);
      if (m.controlled !== p || m.lastTouch !== p) fail('потеря игрока');
      results[name] = {min,max,hits,free,reach,slip,jump,shift,toe,first,peak,coast,dragError,boot:coast ? boot : null};
    }
  } finally {
    input.clear();
    input.suspended = blocked;
    matchRandom.next = before;
  }
  if (errors.length) throw Error(errors.join('\n'));
  return results;
}
