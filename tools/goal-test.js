// На обложке в свежей вкладке — (await import('./tools/goal-test.js')).checkGoal(DBG)
import { Scene, Triangle, Vector3 } from 'three';
import { audioLive } from '../src/audioctx.js';
import { Ball } from '../src/ball.js';
import { GoalSystem } from '../src/goal.js';

export function checkGoal({ CONFIG: C, match }) {
  // Не даём звукам тестовых ударов попасть в дорожку повтора матча.
  if (match.state !== 'intro' || audioLive()) throw Error('Открой игру заново и оставь на обложке');
  const scene = new Scene(), goals = new GoalSystem(scene), ball = new Ball(scene, goals);
  const dt = 1 / 60, line = C.field.length / 2, R = C.ball.radius, G = C.goal;
  const post = G.width / 2 + G.postRadius, bar = G.height + G.postRadius;
  const results = [], errors = [];
  const triangle = new Triangle(), closest = new Vector3();

  // Смотрим именно треугольники на экране. Одна проверка крайнего узла
  // пропускала пересечение мяча диагональю у земли и у верхней растяжки.
  function clearance(panel, p) {
    const vertices = panel.positions, indices = panel.mesh.geometry.index.array;
    let min = Infinity;
    for (let j=0; j<indices.length; j+=3) {
      triangle.a.fromArray(vertices,3*indices[j]);
      triangle.b.fromArray(vertices,3*indices[j+1]);
      triangle.c.fromArray(vertices,3*indices[j+2]);
      min = Math.min(min,triangle.closestPointToPoint(p,closest).distanceToSquared(p));
    }
    return Math.sqrt(min);
  }

  for (const dir of [-1, 1]) {
    const [back, roof, left, right] = goals.panels.slice(dir < 0 ? 0 : 4);
    const end = dir < 0 ? 'Левые' : 'Правые';
    // Передний край мяча за линией, задний ещё в поле. Следующий шаг
    // завершает пересечение. Повторный вход без розыгрыша счёт не меняет.
    goals.reset();
    ball.reset();
    ball.mesh.position.set(dir * (line - R / 2), R, 0);
    const crossings = [1, 1, -1, -1, -1, 1, 1, 1].map(sign => {
      ball.vel.set(sign * dir * R / dt, 0, 0);
      return ball.update(dt) === 'goal';
    });
    if (!crossings[1] || crossings.filter(Boolean).length !== 1)
      errors.push(end + ' — нарушен порядок зачёта гола');

    // Мяч лежит на крыше дольше старого таймаута. Бросать его внутрь нельзя.
    ball.reset();
    ball.mesh.position.set(dir*(line-.517),4.172,-.639);
    ball.vel.set(dir*7.208,-14.61,3.807);
    let top = false;
    for (let f=0; f<160; f++) {
      ball.update(dt);
      goals.update(dt);
      if (ball.netContact?.panel === roof && ball.netContact.side<0) top = true;
      if (ball.goalScored || (top && ball.mesh.position.y<bar-.65)) {
        errors.push(end+' — мяч провалился через верх');
        break;
      }
    }
    if (!top) errors.push(end+' — пропущен контакт снаружи сверху');

    // Координаты отсчитываем от линии, положительный x направлен в глубину ворот.
    function shoot(name, [x, y, z], [vx, vy, vz], targets = [], outside = false) {
      const title = end + ' / ' + name;
      const check = (ok, why) => { if (!ok) errors.push(title + ' — ' + why); };
      const p = ball.mesh.position, v = ball.vel;
      goals.reset();
      ball.reset();
      p.set(dir * (line + x), y, z);
      v.set(dir * vx, vy, vz);
      const peak = targets.map(() => 0);
      let score = 0, hit = -1, asleep = -1, rebound = 0, escape = 0;
      for (let f = 0; f < 480; f++) {
        const goal = ball.update(dt) === 'goal';
        goals.update(dt);
        if (!Number.isFinite(p.lengthSq() + v.lengthSq())) throw Error(title + ' — потеряна траектория');
        if (goal) {
          score++;
          check(p.x * dir >= line + R - 1e-6, 'засчитан неполный вход');
        }
        if (!targets.length) {
          rebound = Math.max(rebound, -dir * v.x);
          if (ball.netContact) throw Error(title + ' — мяч у стойки перехватила сетка');
          if (f > 20) break;
          continue;
        }
        if (hit < 0 && ball.netContact) hit = f;
        if (hit < 0) continue;
        if (ball.netContact && (targets.length>1 || p.y===R)) {
          for (const panel of ball.netContact.excited) {
            if (clearance(panel,p)<C.ball.closeRadius*.8) throw Error(title+' — нити внутри мяча');
          }
        }
        // Сравниваем центр мяча с видимой границей, в том числе после отпускания.
        // Одних флагов касания мало — мяч может пробить сетку за один шаг.
        for (const [i, panel] of targets.entries()) {
          const sign = outside ? -1 : 1, n = panel.normal;
          const mesh = panel.positions;
          let edge = -Infinity;
          for (let j = 0; j < mesh.length; j += 3) {
            const d = sign * (mesh[j] * n.x + mesh[j + 1] * n.y + mesh[j + 2] * n.z);
            const base = sign * (panel.rest[j] * n.x + panel.rest[j + 1] * n.y + panel.rest[j + 2] * n.z);
            peak[i] = Math.max(peak[i], d - base);
            edge = Math.max(edge, d);
          }
          // За задней кромкой мяч вправе обогнуть ворота по земле.
          if (!outside || (p.x * dir >= line && p.x * dir <= line + G.depth))
            escape = Math.max(escape, sign * p.dot(n) - edge);
          if (i === 0 && ball.netContact) rebound = Math.max(rebound, -sign * v.dot(n));
        }
        if (!ball.netContact && goals.panels.every(panel => panel.asleep)) {
          asleep = f;
          break;
        }
      }
      check(score === Number(!!targets.length && !outside), 'событий гола ' + score);
      if (!targets.length) {
        check(rebound > .35 * vx && rebound < vx, 'нет отскока от каркаса с потерей скорости');
      } else {
        check(hit >= 0 && asleep > hit, 'сетка не поймала мяч или не успокоилась');
        check(peak.every(d => d > .005 && d < G.depth), 'неверный прогиб ' + peak);
        check(escape < R * .3, 'мяч прошёл сквозь полотно на ' + escape + ' м');
        if (outside && p.x * dir >= line && p.x * dir <= line + G.depth)
          check(Math.abs(p.z) >= post, 'мяч снаружи оказался внутри');
        if (targets.length === 1 && targets[0] === back) {
          check(rebound > 0 && rebound < vx * .5, 'неверный отскок от полотна');
        }
      }
      results.push({ title, score, peakCm: peak.map(d => Math.round(100 * d)),
        rebound: +rebound.toFixed(2), settle: +((asleep - hit) * dt).toFixed(2) });
      return peak[0];
    }

    const soft = shoot('Мягкий в центр', [-.5, 1.1, 0], [7, 2.6, 0], [back]);
    const hard = shoot('Сильный в центр', [-.5, 1.1, 0], [29, .7, 0], [back]);
    if (hard <= 1.5 * soft) errors.push(end + ' — сильный удар в центр должен вытягивать сетку глубже');
    shoot('Низом', [-.5, R, 0], [6, 0, 0], [back]);
    shoot('Сильный низом', [-.5, R, .06], [29, 0, 0], [back]);
    shoot('В верхний угол', [-.5,1.362,1.658], [15.159,9.723,11.503], [back,right,roof]);
    const high = shoot('Верх', [-.4, 1.5, 0], [10, 6, 0], [roof]);
    const rising = shoot('Под перекладину', [-.4, 1.5, 0], [16, 17, 0], [roof]);
    if (rising <= high) errors.push(end + ' — верх не различает силу удара');
    shoot('Перекладина', [-.85, bar, 0], [26, .3, 0]);
    for (const [s, side] of [[-1, left], [1, right]]) {
      const flank = s < 0 ? ' −z' : ' +z';
      shoot('Штанга' + flank, [-.85, 1.2, s * post], [26, 0, 0]);
      const start = [-.57, 1.1, s * (post - 1.33)];
      const tap = shoot('Боковая' + flank, start, [7, 1.5, s * 6], [side]);
      const drive = shoot('Резко вбок' + flank, start, [17, 1.5, s * 21], [side]);
      if (drive <= tap) errors.push(end + flank + ' — боковая не различает силу удара');
      shoot('Стык полотен' + flank, [-.5, 1, s * (post - G.depth - .25)], [21, 1.2, s * 19], [back, side]);
      shoot('Снаружи' + flank, [-.5, 1.2, s * (post + 1.38)], [10, 0, -s * 13], [side], true);
      // Мяч уже отходит от наружной стороны. Задняя стенка в этот момент
      // не должна подхватить его как удар изнутри.
      shoot('Вдоль шва снаружи' + flank, [-.5, 1.2, s * (post + 1.96)], [6, 0, -s * 7], [side], true);
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  return results;
}
