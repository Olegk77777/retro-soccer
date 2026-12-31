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
    for (const name of ['run', 'sprint', 'close', 'left', 'right', 'back', 'stop', 'cut', 'reverse', 'weave', 'brake']) {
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
      const sprint = name === 'sprint' || name === 'cut' || name === 'reverse' || name === 'brake';
      const change = {cut:72, reverse:74, weave:66, brake:55}[name] ?? 85;
      let min = Infinity, max = 0, jump = 0, slip = 0, reach = 0, shift = 0, toe = Infinity;
      let last, first, stand, hits = 0, prev = null, peak = 0, free = 0;
      // Движение по полю и точка опоры после всех поправок скелета.
      // Ближайшая к мячу нога может вообще не нести вес.
      let distance=0, steps=0, frames=0, floating=0, air=0, longest=0, contacts=0, drift=0;
      let boot = Infinity, dragError = 0, coast = 0;
      const fail = msg => errors.push(name+' — '+msg);
      for (let n = -23; n < (sprint ? 150 : 174); n++) {
        if (n === 0) {
          key('ArrowRight',true);
          if (sprint) key('KeyE',true);
          if (name === 'close') key('ShiftLeft',true);
        }
        if (n === change && name === 'brake') {
          key('KeyE',false);
          key('ShiftLeft',true);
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
          if (n >= (name === 'brake' ? change+34 : sprint ? 24 : 59)) {
            if (name === 'run' || name === 'close' || name === 'sprint' || name === 'brake') {
              distance += p.group.position.distanceTo(prev.pos);
              steps += 2*((s.phase-prev.phase+1)%1);
              frames++;
              if (Math.min(t[0].y,t[1].y)>.045) {
                floating++;
                longest=Math.max(longest,++air);
              } else air=0;
              for(let i=0;i<2;i++) {
                const a=prev.t[i], b=t[i];
                if(Math.max(a.y,b.y)<.035) {
                  contacts++;
                  drift+=Math.hypot(b.x-a.x,b.z-a.z);
                }
              }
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
        prev = {t,head,pos:p.group.position.clone(),phase:s.phase};
        ball.update(dt);
        goals.update(dt,m.allPlayers);
      }
      if (turn && (!(first <= 7) || peak < .035)) fail('поворот или перенос веса '+[first,peak]);
      if (turn && min < .2) fail('мяч прошёл между ногами '+min);
      if (coast && (dragError > 1e-6 || boot < C.ball.radius * .9)) fail('свободный прокат '+[dragError,boot]);
      if (name === 'run' && (max-min < .13 || free < 22 || reach > .265)) fail('прокат или контакт '+[min,max,free,reach]);
      // Мяч свободно катится, но не уходит дальше бутсы: повернуть можно
      // в любой фазе. Длинный проброс проверяет checkSprint.
      if (name === 'sprint' && (min < .3 || max - min < .45 || max > 1.12 || reach > .275)) fail('рывок '+[min,max]);
      if (name === 'close' && (max > .72 || max - min < .06 || hits < 8)) fail('близкий контроль');
      const gait=frames && {speed:distance/(frames*dt),length:distance/steps,
        air:floating/frames,longest:longest*dt,contacts,mm:1000*drift/Math.max(1,contacts)};
      if (name==='close') {
        if (!(gait.speed>2 && gait.speed<.58*results.run.gait.speed &&
            gait.length<.62*results.run.gait.length && gait.air<.18 && gait.longest<.1 &&
            contacts>68 && gait.mm<5)) fail('семенит без опоры '+JSON.stringify(gait));
      }
      if (name==='brake' && !(hits>=3 && gait.speed<3.1 && gait.length<.82 && max<.83 &&
          gait.longest<.1 && gait.mm<6))
        fail('рывок не перешёл в короткий шаг '+JSON.stringify({hits,max,gait}));
      if (name === 'stop' && (ball.vel.length() > .1 || ball.mesh.position.distanceTo(p.group.position) > .92)) fail('не остановил мяч');
      if (toe < -.024 || shift > .18 || jump > .415) fail('скачок позы '+[toe,shift,jump]);
      if (m.controlled !== p || m.lastTouch !== p) fail('потеря игрока');
      results[name] = {gait,min,max,hits,free,reach,slip,jump,shift,toe,first,peak,coast,dragError,boot:coast ? boot : null};
    }
  } finally {
    input.clear();
    input.suspended = blocked;
    matchRandom.next = before;
  }
  if (errors.length) throw Error(errors.join('\n'));
  return results;
}

// Поворот, остановка и длинный проброс на рывке с мячом. Стрелки меняем
// в разных фазах касания и ждём ответа ног, а не личного финта.
export function checkSprint({match: m, input, ball, goals, CONFIG: C}) {
  const p = m.teams[0].players[9], dt = 1 / 60;
  if (m.state !== 'intro' || !p?.steps) throw Error('Нужна свежая вкладка с загруженной моделью');
  const before = matchRandom.next, blocked = input.suspended, moves = input.stickMoves;
  const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {code}));
  const errors = [], results = {}, codes = ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'KeyE'];
  const step = n => { while (n-- > 0) {
    input.update(dt);
    m.update(dt);
    ball.update(dt);
    goals.update(dt, m.allPlayers);
  } };
  const gap = () => Math.hypot(ball.mesh.position.x - p.group.position.x, ball.mesh.position.z - p.group.position.z);
  const start = () => {
    matchRandom.next = sequence(38);
    input.clear();
    m.kickoff(0);
    goals.reset();
    Object.assign(m, {state:'play', opening:5, introCam:null, clock:30, stoppage:0, score:[0,0]});
    for (const team of m.teams) for (const [i,q] of team.players.entries())
      q.reset(-team.side*(i ? 32+i : 50), i ? -29+i*5.6 : 0, team.side*Math.PI/2);
    p.reset(-25, 0, Math.PI/2);
    ball.mesh.position.set(-24.44, C.ball.radius, 0);
    m.setControlled(p,.25);
    m.contact(p);
    m.toucher = p;
    step(20);
    key('ArrowRight', true);
    key('KeyE', true);
  };
  const release = () => codes.forEach(code => key(code, false));
  const at = (list, part) => list[Math.min(list.length-1, Math.floor(part*list.length))];
  try {
    input.suspended = false;
    input.stickMoves = false;
    for (const turn of ['ArrowLeft', 'ArrowUp', 'ArrowUp+', null]) for (const hold of [true, false]) {
      const first = [], look = [], far = [], done = [];
      const tx = turn === 'ArrowLeft' ? -1 : turn === 'ArrowUp+' ? Math.SQRT1_2 : 0;
      const tz = turn === 'ArrowUp' ? -1 : turn === 'ArrowUp+' ? -Math.SQRT1_2 : 0;
      for (let phase = 0; phase < 48; phase += 2) {
        start();
        step(70 + phase);
        const speed = p.vel.x, face = p.rot;
        if (turn !== 'ArrowUp+') key('ArrowRight', false);
        if (turn) key(turn.slice(0, turn.endsWith('+') ? -1 : undefined), true);
        if (!hold) key('KeyE', false);
        let a = 60, b = 60, c = 60, wide = 0;
        for (let n = 1; n < 60; n++) {
          step(1);
          const pace = Math.hypot(p.vel.x, p.vel.z);
          if (c === 60 && (turn ? pace > 1.5 && p.vel.x*tx + p.vel.z*tz > .94*pace : pace < 1)) c = n;
          wide = Math.max(wide, gap());
          if (a === 60 && (p.vel.x < speed*.8 || Math.abs(p.vel.z) > speed*.2)) a = n;
          const d = p.lookYaw + p.rot - face;
          if (b === 60 && Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) > .2) b = n;
        }
        first.push(a);
        look.push(b);
        done.push(c);
        far.push(wide);
        release();
      }
      for (const list of [first, look, far, done]) list.sort((x,y) => x-y);
      const name = (turn || 'стоп')+(hold ? ', рывок держим' : ', рывок отпущен');
      results[name] = {отклик:[.5,.95].map(k => at(first,k)), взгляд:[.5,.95].map(k => at(look,k)), курс:[.5,.95].map(k => at(done,k)), мяч:[.5,.95,1].map(k => at(far,k))};
      if (at(first,.95) > 8) errors.push(name+' — ответ на '+at(first,.95)+'-м такте');
      if (turn && at(look,.95) > 5) errors.push(name+' — взгляд отстаёт '+at(look,.95));
      // После подрезки мяч подбирают до того, как он уйдёт дальше ноги.
      if (at(done,.95) > 34) errors.push(name+' — новый курс лишь на '+at(done,.95)+'-м такте');
      if (at(far,1) > 1.8) errors.push(name+' — мяч убежал '+at(far,1));
    }
    // Двойное нажатие РЫВКА прокидывает мяч только в свободную полосу.
    for (const foe of [false, true]) {
      start();
      step(90);
      if (foe) m.teams[1].players[5].reset(p.group.position.x+4.8, 1.2, -Math.PI/2);
      key('KeyE', false);
      step(4);
      key('KeyE', true);
      let far = 0, back = null, push = 0;
      for (let n = 1; n < (foe ? 16 : 150); n++) {
        step(1);
        push = Math.max(push, ball.vel.x/p.vel.x);
        far = Math.max(far, gap());
        if (far > 1.6 && gap() < 1.04) {
          back = m.lastTouch === p ? n : null;
          break;
        }
      }
      release();
      results[foe ? 'проброс в защитника' : 'проброс'] = {far, back, push};
      if (foe ? push > 1.3 : !(push > 1.4 && far > 1.7 && far < 3 && back > 45))
        errors.push('длинный проброс '+JSON.stringify({foe, far, back, push}));
    }
    // По умолчанию резкий разворот — это финт. Мяч катится навстречу партнёру,
    // который набегает следом, и всё равно остаётся у ведомого.
    input.stickMoves = true;
    start();
    step(84);
    const mate = m.teams[0].players[5];
    mate.reset(p.group.position.x-3.7, p.group.position.z-.6, Math.PI/2);
    mate.vel.x = 8;
    key('ArrowRight', false);
    key('ArrowLeft', true);
    let move = null, taken = 0;
    for (let n = 0; n < 45; n++) {
      step(1);
      move ||= p.feint?.kind;
      if (m.toucher && m.toucher !== p) taken++;
    }
    release();
    input.stickMoves = false;
    results['разворот финтом'] = {move, taken, gap: gap()};
    if (!move || taken || gap() > 1.4) errors.push('партнёр забрал мяч на развороте '+JSON.stringify(results['разворот финтом']));
    // Пас на повороте. Управление ушло, и голова снова следит за мячом.
    const human = m.teams.indexOf(m.humanTeam);
    m.chooseTeam(0);
    start();
    step(80);
    key('ArrowRight', false);
    key('ArrowUp', true);
    step(2);
    const turned = p.turnLook !== null, {x, z} = p.group.position;
    m.teams[0].players[8].reset(x+2, z-12, 0);
    key('KeyS', true);
    step(6);
    key('KeyS', false);
    step(40);
    release();
    const passed = m.controlled !== p;
    results['взгляд после паса'] = {turned, passed, look: p.turnLook};
    if (!turned || !passed || p.turnLook !== null)
      errors.push('после паса голова смотрит за старой стрелкой '+JSON.stringify(results['взгляд после паса']));
    m.chooseTeam(human);
  } finally {
    release();
    input.clear();
    input.stickMoves = moves;
    input.suspended = blocked;
    matchRandom.next = before;
  }
  if (errors.length) throw Error(errors.join('\n')+'\n'+JSON.stringify(results));
  return results;
}
