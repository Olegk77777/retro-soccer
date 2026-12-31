// Один шаг полёта мяча. Им пользуются сам мяч и все прогнозы: вратарь,
// подача, штрафной, удар с лёта. Поэтому прогноз не расходится с полётом.
import { CONFIG } from './config.js';

// v — скорость {x,y,z}. turn — вращение: spin вокруг вертикали гнёт полёт
// вбок, top вокруг поперечной оси при плюсе накрывает мяч, при минусе держит
// его в воздухе. Сила всегда поперёк хода и растёт вместе со скоростью.
export function airStep(v, turn, dt) {
  const B = CONFIG.ball;
  v.y += B.gravity*dt;
  // Сопротивление растёт квадратично: быстрый мяч тормозится сильнее.
  const speed = Math.sqrt(v.x*v.x+v.y*v.y+v.z*v.z);
  if (speed > .01) {
    const k = 1-Math.min(B.dragK*speed*dt, .5);
    v.x *= k;
    v.y *= k;
    v.z *= k;
  }
  if (Math.abs(turn.spin) > .01) {
    const x = v.x, z = v.z;
    v.x += -z*turn.spin*B.magnus*dt;
    v.z += x*turn.spin*B.magnus*dt;
    turn.spin *= Math.pow(B.spinDecay, dt*60);
  }
  if (turn.top && Math.abs(turn.top) > .01) {
    const flat = Math.sqrt(v.x*v.x+v.z*v.z), push = turn.top*B.magnus*dt;
    const along = flat > .01 ? v.y*push/flat : 0;
    v.y -= flat*push;
    v.x += v.x*along;
    v.z += v.z*along;
    turn.top *= Math.pow(B.spinDecay, dt*60);
  }
}

// На отскоке верхнее вращение цепляет траву и толкает мяч вперёд, нижнее
// придерживает. По мокрому полю мяч проскальзывает.
export function bounceTurn(v, turn) {
  if (!turn.top) return;
  const flat = Math.sqrt(v.x*v.x+v.z*v.z);
  if (flat > .01) {
    const T = CONFIG.ball.top;
    const k = Math.max(0, 1+turn.top*(CONFIG.weather.wet ? T.gripWet : T.gripDry)/flat);
    v.x *= k;
    v.z *= k;
  }
  turn.top *= CONFIG.ball.top.keep;
}

// Какой накат опустит уже летящий мяч до высоты height у линии x. Скорость
// и направление остаются прежними, поэтому сильнее most его не прижать.
export function dipTo(ball, x, height) {
  const p = ball.mesh.position, dt = 1/60, dir = Math.sign(x-p.x);
  const arrive = top => {
    const v = { x: ball.vel.x, y: ball.vel.y, z: ball.vel.z }, turn = { spin: ball.spin, top };
    let at = p.x, y = p.y;
    for (let i = 0; i < 150 && (x-at)*dir > 0 && y > 0 && v.x*dir > 1; i++) {
      airStep(v, turn, dt);
      at += v.x*dt;
      y += v.y*dt;
    }
    return y;
  };
  let lo = ball.top, hi = CONFIG.ball.top.most;
  for (let i = 0; i < 10; i++) {
    const mid = (lo+hi)/2;
    if (arrive(mid) > height) lo = mid;
    else hi = mid;
  }
  return (lo+hi)/2;
}
