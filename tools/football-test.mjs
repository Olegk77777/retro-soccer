// Чистые игровые ситуации с обеих сторон поля. Запуск из корня — node --test tools/football-test.mjs
import { LightScore } from '../src/light-score.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import { legalDepth, takeSnapshot, flagged } from '../src/line.js';
import { drive, playTouch, reachFor, rebound, shotBlock, cutAround, sprintCut, sprintTouchIn, touchIn } from '../src/ground.js';
import { chaseCost, feetPass, supportAngles } from '../src/ai/shape.js';

const player = (x, z, vx = 0, vz = 0) => ({
  group: { position: { x, z } },
  vel: { x: vx, z: vz },
  facing: { x: 1, z: 0 },
  mods: { bPress: 0 },
  downT: 0,
  tackleT: 0,
  kickCooldown: 0,
  touchCd: 0,
  sprintBoost: 0,
});
const ball = (x, z, vx = 0) => ({
  mesh: { position: { x, y: CONFIG.ball.radius, z } },
  vel: { x: vx, z: 0 },
  spin: 0,
});

for (const s of [1, -1]) {
  test('Линия учитывает кипера, мяч и свою половину, сторона ' + s, () => {
    const gk = player(s * 50, 0);
    gk.isKeeper = true;
    const defenders = [gk, player(s * 30, 2), player(s * 24, -4)];
    assert.equal(legalDepth(defenders, s, 0), 30);
    gk.group.position.x = s * 18;
    assert.equal(legalDepth(defenders, s, 0), 24);
    assert.equal(legalDepth(defenders, s, s * 39), 39);
    assert.equal(legalDepth([player(-s * 5, 0), player(-s * 8, 0)], s, -s * 3), 0);
  });
  test('Офсайд фиксируется по пасу, проверяется по участию, сторона ' + s, () => {
    const p = player(s * 15, 0),
      a = player(s * 34, 0),
      b = player(s * 30, 0);
    const t = { side: s, players: [p, a, b], opponents: [player(s * 50, 0), player(s * 30, 0)] };
    for (const q of t.players) q.team = t;
    const snap = takeSnapshot(p, s * 16);
    a.group.position.x = s * 20;
    b.group.position.x = s * 48;
    assert.ok(flagged(snap, a));
    assert.ok(!flagged(snap, b));
    assert.ok(!flagged(snap, p));
    for (const r of ['goalkick', 'throwin', 'corner']) assert.ok(!takeSnapshot(p, s * 14, r));
    assert.ok(flagged(takeSnapshot(p, s * 14, 'offside'), b));
  });
}
test('На газоне новая нога не дотягивается с двух метров', () => {
  assert.ok(reachFor(player(2, 0), ball(0, 0, 18)) < 1.05);
  assert.ok(reachFor(player(0, 0), ball(0, 0, 29)) < reachFor(player(0, 0), ball(0, 0, 1)));
});
test('Ведение даёт мячу свободный ход между касаниями', () => {
  const p = player(0, 0, 5),
    b = ball(0.55, 0);
  playTouch(p, b, 1, 0, false);
  assert.ok(b.vel.x > 5);
  const v = b.vel.x,
    vz = b.vel.z;
  playTouch(p, b, 0, 1, false);
  assert.equal(b.vel.x, v);
  assert.equal(b.vel.z, vz);
});
for (const close of [false, true]) {
  test('Разворот не перезаписывает толчок каждый кадр, ближний контроль ' + close, () => {
    const p = player(0, 0, 3),
      b = ball(0.57, 0);
    assert.ok(playTouch(p, b, 0, 1, close));
    const first = { ...b.vel };
    for (let i = 0; i < 6; i++) {
      p.touchCd -= 1 / 60;
      assert.equal(playTouch(p, b, -1, 0, close), false);
      assert.deepEqual(b.vel, first);
    }
    p.touchCd = 0;
    assert.ok(playTouch(p, b, -1, 0, close));
    assert.ok(b.vel.x < 0);
  });
}
test('Спринт нельзя развернуть на месте, разгон мало зависит от частоты', () => {
  const p = player(0, 0, 8);
  drive(p, -8, 0, 1 / 60, false);
  assert.ok(p.vel.x > 6.8);
  const a = player(0, 0),
    b = player(0, 0);
  for (let i = 0; i < 15; i++) drive(a, 7, 0, 1 / 60, false);
  for (let i = 0; i < 30; i++) drive(b, 7, 0, 1 / 120, false);
  assert.ok(Math.abs(a.vel.x - b.vel.x) < 0.15);
});
test('Под опекой мяч ведут коротким шагом, отпускание рывка не обрывает движение', () => {
  const press=(x,z,urgent,carry=true,long=false,sprint=false)=>{
    const p=player(0,0,6);
    p.team={opponents:[player(x,z)]};
    p.isToucher=p.keptTouch=carry;
    const C=CONFIG.player.ground;
    p.touchPeriod=long ? C.carry.period : C.step;
    const trace=[];
    for(let i=0;i<42;i++) {
      drive(p,6,0,1/60,urgent,sprint);
      trace.push(p.vel.x);
    }
    return trace;
  };
  const near=press(1.5,.3,false);
  assert.ok(near[0]>5.4 && near.at(-1)<4.1 && near.at(-1)>3);
  assert.ok(press(2.5,0,false).at(-1)>near.at(-1));
  assert.equal(press(4,.3,false).at(-1),6);
  assert.equal(press(-1.8,0,false).at(-1),6);
  assert.equal(press(1.5,.3,false,false).at(-1),6);
  assert.equal(press(1.5,.3,true).at(-1),6);
  assert.equal(press(1.5,.3,false,true,true).at(-1),6);
  assert.equal(press(1.5,.3,false,true,false,true).at(-1),6);
});

test('При сближении с защитником мяч остаётся в досягаемости следующего шага', () => {
  const P = CONFIG.player, dt = 1/60;
  for (const side of [-1,1]) for (const gap of [1.52,2.1,2.7]) {
    const p = player(0, 0, 5.82), q = player(0, gap*side);
    const b = ball(.55, -.11, 5.82);
    p.team = {opponents:[q]};
    p.isToucher = p.keptTouch = true;
    p.touchSpeed = 5.82;
    p.touchPeriod = P.ground.carry.period;
    let touches = 0;
    for (let i=0; i<65; i++) {
      q.group.position.x = p.group.position.x;
      drive(p,5.82,0,dt,false);
      p.group.position.x += p.vel.x*dt;
      p.touchCd = Math.max(0,p.touchCd-dt);
      const pos = b.mesh.position;
      assert.ok(Math.hypot(pos.x-p.group.position.x,pos.z) < P.stickyRadius, 'недосягаемый мяч '+gap+'/'+i);
      if (playTouch(p,b,1,0,false)) touches++;
      b.vel.x *= CONFIG.ball.rollFriction;
      b.vel.z *= CONFIG.ball.rollFriction;
      pos.x += b.vel.x*dt;
      pos.z += b.vel.z*dt;
    }
    assert.ok(touches>=4);
  }
});

for(const side of [-1,1]) {
  test('После удара с бега импульс живёт до следующего решения, сторона '+side,()=>{
    function run(rate,change='') {
      const p=player(35*side,0,6*side),b=ball(36*side,0,23*side);
      const m={state:'play',shotBy:p,ball:b};
      p.team={match:m};
      for(let i=0;i<rate/2;i++) {
        b.strikeAge=i/rate;
        if(change==='save')m.shotBy=null;
        if(change==='post')p.group.position.x=side*52;
        drive(p,change==='turn'?-6*side:0,0,1/rate,false);
      }
      return p.vel.x*side;
    }
    const free=run(60);
    assert.ok(free>1.75 && free<5.8);
    assert.ok(Math.abs(free-run(120))<.11);
    assert.ok(run(60,'turn')<-3);
    assert.ok(run(60,'save')<.35);
    assert.ok(run(60,'post')<.35);
  });
}
test('Перехват выбирается по ходу мяча', () => {
  const b = ball(0, 0, 16);
  assert.ok(chaseCost(player(6, 0), b) < chaseCost(player(-3, 0), b));
});
for (const s of [1, -1]) {
  test('S выбирает открытую диагональ, когда соперник перекрыл прямой пас, сторона ' + s, () => {
    const p = player(0, 0),
      inside = player(13 * s, 0),
      open = player(6 * s, 10),
      back = player(-8 * s, 1);
    const marker = player(4 * s, 0.1);
    const t = {
      side: s,
      players: [p, inside, open, back],
      opponents: [marker, player(26 * s, -9), player(47 * s, 0)],
      match: { state: 'play' },
      passComplete: (_a, _b, _x, z) => (Math.abs(z) > 4 ? 0.98 : 0),
    };
    const pass = () => feetPass(t, p, ball(0, 0), { x: s, z: 0 }, 18, 0.32);
    assert.equal(pass().mate, open);
    marker.group.position.z = -10;
    t.passComplete = () => 0.98;
    assert.equal(pass().mate, inside);
    t.players = [p, back];
    assert.equal(pass(), null);
  });
}
test('Поддержка предлагает разные углы и оставляет игрока для отката', () => {
  const carrier = player(0, 0),
    t = {
      side: 1,
      fieldPlayers: [carrier, player(-8, -6), player(7, 9), player(-10, -7)],
      opponents: [player(18, 4), player(36, 0)],
      match: { controlled: carrier },
      angles: new Map(),
      boxRuns: new Map(),
    };
  t.fieldPlayers.forEach((p, i) => {
    p.homeIdx = [9, 6, 8, 4][i];
  });
  const a = supportAngles(t, carrier, ball(0, 0));
  assert.equal(a.size, 2);
  const [u, v] = [...a.values()];
  assert.ok(u.x < 0 || v.x < 0);
  assert.ok((u.x * v.x + u.z * v.z) / (Math.hypot(u.x, u.z) * Math.hypot(v.x, v.z)) < 0.5);
});

for (const s of [1, -1]) {
  test('Рикошет в ближайшего защитника, сторона ' + s, () => {
    const t = player(-s, 0),
      p = player(0.46 * s, 0),
      q = player(0.62 * s, 0.01);
    const b = ball(0, 0, 28 * s);
    b.vel.y = 1;
    const h = shotBlock([q, t, p], t, b, 1 / 60);
    assert.equal(h?.p, p);
    assert.ok(h.time >= 0 && h.time < 1 / 60);
    rebound(b, h);
    assert.ok(b.vel.x * s < 0 && Math.abs(b.vel.x) < 28 && b.vel.y > 0);
    assert.ok(p.kickCooldown > 0);
    assert.equal(shotBlock([p, t], t, b, 1 / 60), null);
  });
}
test('Блок пропускает мяч выше головы, в стороне, за спиной или у вратаря', () => {
  const t = player(-1, 0),
    p = player(0.4, 0.5),
    q = player(-0.25, 0);
  const gk = player(0.4, 0);
  gk.isKeeper = true;
  const b = ball(0, 0, 32);
  b.vel.y = 0;
  assert.equal(shotBlock([p, q, gk], t, b, 1 / 60), null);
  p.group.position.z = 0.04;
  b.mesh.position.y = 2.1;
  assert.equal(shotBlock([p], t, b, 1 / 60), null);
  b.vel.x = 8;
  b.mesh.position.y = CONFIG.ball.radius;
  assert.equal(shotBlock([p], t, b, 1 / 60), null);
});

test('Свет имеет свою случайность и плавно сопровождает гол, паузу и повтор', () => {
  const old = Math.random;
  try {
    Math.random = () => assert.fail('Свет изменил последовательность решений игроков');
    const a = new LightScore(CONFIG.atmosphere.live),
      b = new LightScore(CONFIG.atmosphere.live);
    let max = 0;
    for (let f = 0; f < 3600; f++) {
      const id = f < 200 ? 'intro' : f < 300 ? 'goal' : f < 600 ? 'replay' : 'play';
      const v = a.update(1 / 60, id);
      assert.deepEqual(v, b.update(1 / 60, id));
      const held = { ...v };
      assert.deepEqual(a.update(0, id), held);
      if (id === 'goal') max = Math.max(max, v.glow);
      for (const value of Object.values(v)) assert.ok(Number.isFinite(value) && value > 0);
    }
    assert.ok(max > 1.25 && a.now.glow < max);
  } finally {
    Math.random = old;
  }
});
test('Переход освещения между состояниями одинаков при 30 и 120 кадрах в секунду', () => {
  const sheet = { ...CONFIG.atmosphere.live, events: [] };
  const a = new LightScore(sheet),
    b = new LightScore(sheet);
  for (let f = 0; f < 40; f++) a.update(1 / 30, 'intro');
  for (let f = 0; f < 160; f++) b.update(1 / 120, 'intro');
  for (const k of Object.keys(a.now)) assert.ok(Math.abs(a.now[k] - b.now[k]) < 1e-6);
});

import { sanction, positionsForKick, aimKick } from '../src/free-kick.js';

for (const side of [1, -1]) {
  test('Штрафной, линия штрафной, пенальти и зеркальное поле ' + side, () => {
    const goal = CONFIG.field.length / 2;
    const boundary = goal - CONFIG.field.boxDepth;
    assert.equal(sanction(side, boundary * side, 0).type, 'penalty');
    assert.equal(sanction(side, (boundary - 0.1) * side, 0).type, 'free');
    assert.equal(sanction(side, 45 * side, CONFIG.field.boxHalfWidth + 0.1).type, 'free');
    assert.equal(sanction(side, -45 * side, 0).type, 'free');
    assert.deepEqual(sanction(side, 45 * side, 4), { type: 'penalty', x: side * (goal - 11), z: 0 });
  });

  test('Пенальти оставляет в штрафной только бьющего и кипера ' + side, () => {
    const kick = sanction(side, 44 * side, 0);
    const club = (sign) => {
      const keeper = player(-48 * sign, 0);
      const fieldPlayers = Array.from({ length: 10 }, (_, i) => player((44 - i) * side, i - 5));
      return { side: sign, keeper, fieldPlayers, players: [keeper, ...fieldPlayers] };
    };
    const team = club(side),
      foe = club(-side),
      taker = team.fieldPlayers[0];
    const places = positionsForKick({ ...kick, team, taker }, foe);
    assert.equal(places.size, 22);
    assert.ok(Math.abs(places.get(foe.keeper).x - 52.5 * side) < 0.12);
    for (const p of [...foe.fieldPlayers, ...team.fieldPlayers]) {
      if (p === taker) continue;
      const { x, z } = places.get(p);
      assert.ok(x * side < kick.x * side && Math.hypot(kick.x - x, z) >= 9.15);
      assert.ok(x * side < 36 || Math.abs(z) > 20.16);
    }
    const free = { ...sanction(side, 29 * side, -5), team, taker };
    const spots = positionsForKick(free, foe);
    const dist = foe.fieldPlayers.map((p) =>
      Math.hypot(free.x - spots.get(p).x, free.z - spots.get(p).z)
    );
    assert.ok(dist.every((d) => d >= 9.15 - 1e-6));
    assert.ok(dist.filter((d) => d < 9.6).length >= 3);
  });

  test('Обе стороны створа доступны с точки и со штрафного ' + side, () => {
    for (const x of [41.5, 30]) {
      const r = { ...sanction(side, x * side, 0), team: { side } };
      const a = aimKick(r, -1, 0.55, () => 0.5),
        b = aimKick(r, 1, 0.55, () => 0.5);
      assert.ok(a.dir.x * side > 0 && b.dir.x * side > 0);
      assert.ok(a.dir.z < 0 && b.dir.z > 0 && a.power > 18 && a.lift > 0);
      assert.ok(Math.abs(Math.hypot(a.dir.x, a.dir.z) - 1) < 1e-6);
      assert.ok(aimKick(r, 1, 0.9, () => 0.5).power > b.power);
    }
  });
}

import { gloveNormal } from '../src/ai/save.js';

for (const side of [-1, 1]) {
  test('Прямой удар встречает ладонь спереди, направление атаки ' + side, () => {
    const n = gloveNormal(
      { x: side * 24, y: 0, z: 0 },
      { nx: -side, nz: 0, high: 0.41 },
      -side,
      1,
      0.86
    );
    assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-7);
    const vn = side * 24 * n.x;
    const afterX = side * 24 - (1 + CONFIG.ai.keeper.parryBounce) * vn * n.x;
    assert.ok(afterX * side < 0, 'мяч должен отлетать от ворот');
    assert.ok(n.z > 0);
  });
}
test('Верхний мяч после контакта поднимается выше низкого', () => {
  const v = { x: 21, z: 0.4, y: -0.3 },
    ctx = { nx: -0.91, nz: 0.41 };
  const low = gloveNormal(v, { ...ctx, high: 0.11 }, -1, 1, 0.78);
  const high = gloveNormal(v, { ...ctx, high: 0.89 }, -1, 1, 0.78);
  assert.ok(high.y > low.y + 0.22);
});

import { coverPoint, markingPoint } from '../src/ai/cover.js';
for (const side of [1, -1]) {
  test('Страхующий не выбегает за лицевую и закрывает прострел ' + side, () => {
    const team = { side, defence: CONFIG.ai.defence, ownGoalX: -52.5 * side };
    const goal = coverPoint(team, ball(-51 * side, 1));
    assert.ok(side * (goal.x - team.ownGoalX) > 1 && Math.abs(goal.z) < 2);
    const pass = coverPoint(team, ball(-47 * side, 27));
    assert.ok(side * (pass.x - team.ownGoalX) >= 8 && pass.z > 0 && pass.z < 9);
    const edge = coverPoint(team, ball(-23 * side, 0));
    assert.ok(Math.abs(edge.z) < 0.01);
    team.chaser = player(-side * 5, 0);
    const second = coverPoint(team, ball(0, 0));
    assert.ok(-side * second.x > 8, 'При сдерживании в центре страхующий остаётся позади');
  });
  test('Опекун читает рывок заранее, не опаздывает на ширину корпуса ' + side, () => {
    const team = { side, defence: CONFIG.ai.defence, ownGoalX: -52.5 * side };
    const guard = player(-26 * side, 5),
      runner = player(-27 * side, 4, -7 * side, 0);
    const b = ball(-23 * side, 5);
    const target = markingPoint(team, guard, runner, b);
    assert.ok(target.x * side < -28.9 && target.z < 4.2 && target.sprint);
    runner.vel.x = 0;
    assert.ok(markingPoint(team, guard, runner, b).x * side > target.x * side);
  });
}

import { shootingLanes, aimSide, squareChance, breakawayShot, openChest, readyToFinish } from '../src/ai/finish.js';
for (const side of [1, -1]) {
  test('На чистом выходе форвард видит и погоню, и выход вратаря ' + side, () => {
    const b={ x:side*34.5,z:0 }, goal=side*52.5;
    const g=player(side*51,0);
    g.isKeeper=true;
    const free=shootingLanes(b,goal,[g]);
    const chasing=shootingLanes(b,goal,[g,player(side*32.4,.6,9*side,0)]);
    g.group.position.x=side*46.5;
    const high=shootingLanes(b,goal,[g]);
    assert.ok(breakawayShot(18,chasing,2.1)>breakawayShot(18,free,8)*2);
    assert.ok(breakawayShot(18,high,7)>breakawayShot(18,free,7)*2);
    assert.ok(breakawayShot(24,high,1.5)<.15);
    assert.ok(breakawayShot(16.01,free,6)>.8);
  });
  test('Под пас в штрафную игрок раскрывается к мячу и к воротам '+side,()=>{
    const point={x:side*39,z:1};
    const goal=52.5*side;
    const b={x:side*36,z:4};
    const angle=openChest(point,b,goal);
    const aim={x:Math.sin(angle),z:Math.cos(angle)};
    assert.ok(aim.x*side>.34 && aim.z>.3);
    assert.ok(readyToFinish(aim,point,goal));
    assert.ok(!readyToFinish({x:-side,z:0},point,goal));
    assert.equal(openChest(point,{x:side*45,z:-5},goal)*side>0,true);
  });
  test('Удар мимо блока и в свободный угол ' + side, () => {
    const b = { x: side * 33, z: 0 },
      goal = side * 52.5;
    const g = player(side * 51, 1.4);
    g.isKeeper = true;
    const left = player(side * 43, -1.38);
    let view = shootingLanes(b, goal, [g]);
    assert.equal(
      aimSide(view, () => 0.9),
      -1
    );
    view = shootingLanes(b, goal, [left, g]);
    assert.equal(
      aimSide(view, () => 0.9),
      1
    );
    assert.equal(view.blocked, false);
    assert.ok(shootingLanes(b, goal, [g, left, player(side * 43, 1.38)]).blocked);
    assert.ok(!shootingLanes(b, goal, [player(side * 30, 0)]).blocked);
  });
  test('Открытый партнёр в штрафной предпочтительнее удара с острого угла ' + side, () => {
    const b = { x: side * 40, z: 13 },
      goal = side * 52.5;
    const pass = { target: { x: side * 41, z: 1 }, route: 0.91, flight: 0.8 };
    assert.ok(squareChance(pass, b, goal));
    assert.ok(!squareChance({ ...pass, route: 0.09 }, b, goal));
    assert.ok(!squareChance({ ...pass, target: { x: side * 31, z: 2 } }, b, goal));
  });
}

import { leadForRun } from '../src/ai/shape.js';
for (const s of [1, -1]) {
  test('Пас в свободную зону учитывает разгон и направление партнёра ' + s, () => {
    const still = player(12, 3),
      sprint = player(12, 3, 7 * s, 0),
      back = player(12, 3, -5 * s, 0);
    const wait = leadForRun(still, s, 0, 0.8);
    assert.ok(wait > 2 && wait < 4.5, wait);
    assert.ok(leadForRun(sprint, s, 0, 0.8) > wait + 1.5);
    assert.ok(leadForRun(back, s, 0, 0.8) < wait);
    assert.ok(leadForRun(sprint, s, 0, 1.7) <= CONFIG.ai.passModel.spaceAhead);
    assert.ok(leadForRun(still, s, 0, 0.4) < 1.5);
  });
}

import { leadChannel, routeValue } from '../src/ai/shape.js';
for (const s of [1, -1]) {
  test('Пас за спину направлен в свободный коридор ' + s, () => {
    const mate = player(24 * s, 7, 5 * s, 0),
      guard = player(27 * s, 6.8);
    const team = { side: s, opponents: [guard], match: { ball: ball(11 * s, 5) } };
    const open = leadChannel(team, mate);
    assert.ok(open.x * s > 0 && open.z > 0 && Math.abs(Math.hypot(open.x, open.z) - 1) < 0.001);
    guard.group.position.z = 8.2;
    assert.ok(leadChannel(team, mate).z < 0);
    guard.group.position.z = 14;
    const destination = { x: 30 * s, z: 7 };
    const path = () => routeValue(team, player(11 * s, 5), mate, destination, 1.04, 'through', false);
    guard.vel.z = -6;
    const closing = path();
    guard.vel.z = 6;
    assert.ok(path() > closing * 1.3, [closing, path()]);
  });
}

test('Порядок решений на поле сохраняется при дополнительных вызовах звука и света', async () => {
  const { sequence } = await import('../src/match-random.js');
  const a = sequence(38),
    b = sequence(38),
    c = sequence(1998);
  let differs = false;
  for (let i = 0; i < 300; i++) {
    const value = a();
    for (let j = 0; j < i % 8; j++) Math.random();
    assert.equal(b(), value);
    assert.ok(value >= 0 && value < 1);
    differs ||= c() !== value;
  }
  assert.ok(differs);
});
test('На просторе можно догнать мяч за два шага, у соперника ведём короче', () => {
  const carry = (close, distance) => {
    const p = player(0, 0, 5.6);
    p.keptTouch = true;
    p.team = { opponents: [player(distance, 0)] };
    const b = ball(.6, -.11, 5);
    assert.ok(playTouch(p, b, 1, 0, close));
    assert.equal(b.mesh.position.x, .6);
    return { p, b };
  };
  const open = carry(false, 8), pressed = carry(false, 1.7), tight = carry(true, 8);
  assert.ok(open.p.touchCd > pressed.p.touchCd && pressed.p.touchCd > tight.p.touchCd);
  assert.ok(open.b.vel.x > pressed.b.vel.x && open.b.vel.x > open.p.vel.x);
  // Перескочить минимальную паузу нельзя и после длинного толчка.
  const {p,b} = open;
  p.touchCd -= .08;
  assert.ok(!playTouch(p,b,0,1,false));
  p.touchCd -= .05;
  assert.ok(playTouch(p,b,0,1,false));
  assert.ok(b.vel.z > 0);
});

test('Укоротить шаг после рывка можно только с возвратом ноги и одним касанием', () => {
  const P = CONFIG.player, p = player(0, 0, 8.1), b = ball(.78, 0, 8.5);
  p.team = { match: { controlled: p, input: { feintHeld: true, move: {x:1,z:0} } } };
  p.keptTouch = true;
  p.touchPeriod = P.sprintTouchInterval;
  p.touchCd = p.touchPeriod - .07;
  assert.equal(playTouch(p, b, 1, 0, true), false);
  assert.equal(b.vel.x, 8.5);
  p.touchCd -= .06;
  assert.ok(playTouch(p, b, 1, 0, true));
  assert.equal(p.touchPeriod, P.ground.closeStep);
  assert.ok(b.vel.x > 3 && b.vel.x < 6);
  const roll = {...b.vel};
  assert.equal(playTouch(p, b, 1, 0, true), false);
  assert.deepEqual(b.vel, roll);
});

test('Небольшой ход стика не сокращает паузу на прямой', () => {
  const p = player(0, 0, 2.5), b = ball(.6, 0, 2.5);
  p.keptTouch = true;
  p.touchPeriod = CONFIG.player.ground.step;
  p.touchCd = p.touchPeriod - .14;
  assert.equal(touchIn(p, b, .44, 0), touchIn(p, b, 1, 0));
  assert.ok(touchIn(p, b, 0, 1) < touchIn(p, b, .44, 0));
});

test('На рывке режем курс у ноги, сохраняя время возврата бутсы', () => {
  const p = player(0, 0, 8.3), P = CONFIG.player;
  p.keptTouch = true;
  p.dribbleDir = {x:1, z:0};
  p.touchPeriod = P.sprintTouchInterval;
  p.touchCd = p.dribbleTouchCd = p.touchPeriod - .065;
  assert.equal(sprintCut(p, {x:.5, z:0}), false);
  assert.equal(sprintCut(p, {x:0, z:0}), false);
  const cut = sprintCut(p, {x:0, z:-1});
  assert.equal(cut, true);
  assert.ok(sprintTouchIn(p, cut) > 0);
  p.touchCd = p.dribbleTouchCd = p.touchPeriod - .13;
  assert.equal(sprintTouchIn(p, cut), 0);
  assert.ok(sprintTouchIn(p, false) > 0);
});

test('Мяч огибает опору с обеих сторон без второго импульса', () => {
  for (const sign of [-1, 1]) {
    const p = player(0, 0, 8.3), v = {x:0, z:sign*3.5};
    const speed = Math.hypot(v.x - p.vel.x, v.z);
    cutAround(p, v, .94, 0, 0, sign);
    assert.ok(Math.abs(Math.hypot(v.x - p.vel.x, v.z) - speed) < 1e-8);
    assert.ok(v.z * sign > 0);
    for (let i = 0; i < 11; i++) {
      const t = i / 60;
      const x = .94 + (v.x - p.vel.x)*t;
      const z = v.z*t - sign*CONFIG.player.ground.brake*t*t/2;
      assert.ok(Math.hypot(x,z) > .24);
    }
  }
});

test('При переводе мяча поперёк корпуса первое касание идёт на выбранную сторону', () => {
  for (const sign of [-1, 1]) {
    const p = player(0, 0, 4.24, 1.41 * sign);
    p.keptTouch = true;
    const b = ball(.83, -.22 * sign, 6.36);
    assert.ok(playTouch(p, b, 0, sign, false));
    assert.ok(b.vel.z * sign > .5);
  }
});

test('После сброса с груди низкий мяч гасит только реальное касание бутсы',()=>{
  for(const y of [.24,.72])for(const vy of [-6,3]) {
    const p=player(0,0);
    const b={mesh:{position:{x:.46,y,z:.1}},vel:{x:.4,y:vy,z:0}};
    const pos={...b.mesh.position};
    p.team={match:{lastTouch:p,contact:()=>true},opponents:[]};
    p.kickCooldown=.12;
    assert.equal(playTouch(p,b,1,0,false),false);
    assert.equal(b.vel.y,vy);
    p.kickCooldown=0;
    assert.equal(playTouch(p,b,1,0,false),y<.3);
    if(y<.3)assert.ok(Math.abs(b.vel.y)<1);
    else assert.equal(b.vel.y,vy);
    assert.deepEqual(b.mesh.position,pos);
    p.isKeeper=p.atFeet=true;
    p.keptTouch=false;
    b.vel.y=vy;
    playTouch(p,b,1,0,false);
    assert.equal(b.vel.y,vy);
  }
});
