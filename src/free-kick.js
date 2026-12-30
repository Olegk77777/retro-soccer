// Решение судьи и расстановка на прямом штрафном. Знак side задаёт направление атаки.
import { matchRandom } from './match-random.js';
import { CONFIG } from './config.js';
import { penaltyError } from './skills.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = ([a, b], t) => a + (b - a) * t;

export function sanction(side, x, z) {
  const F = CONFIG.field,
    goal = F.length / 2;
  if (side * x >= goal - F.boxDepth && Math.abs(z) <= F.boxHalfWidth) {
    return { type: 'penalty', x: side * (goal - CONFIG.restart.free.spot), z: 0 };
  }
  const inset = CONFIG.restart.lineInset;
  return {
    type: 'free',
    x: clamp(x, -goal + inset, goal - inset),
    z: clamp(z, -F.width / 2 + inset, F.width / 2 - inset),
  };
}

// В позе нужен тот же последний шаг, что и в физике разбега.
export function runUpDistance(time) {
  const K = CONFIG.restart.free;
  return K.stand - (K.stand - K.contact) * Math.pow(Math.min(1, time / K.runTime), 1.56);
}

export function kickAxis(r) {
  const dx = (r.team.side * CONFIG.field.length) / 2 - r.x;
  const dist = Math.hypot(dx, r.z);
  return { x: dx / dist, z: -r.z / dist, dist };
}

// Судья разводит игроков один раз под телевизионную склейку.
// Пока мяч стоит, участники смотрят на него и не разбирают чужие роли.
export function positionsForKick(r, defending) {
  const F = CONFIG.field,
    K = CONFIG.restart.free;
  const { team, taker } = r,
    side = team.side,
    goal = (side * F.length) / 2;
  const spots = new Map(),
    axis = kickAxis(r);
  const penalty = r.type === 'penalty';
  const behind = (p, dist, z) => spots.set(p, { x: goal - side * dist, z });
  spots.set(taker, { x: r.x - axis.x * K.stand, z: r.z - axis.z * K.stand });
  if (r.series) {
    // Во время серии все остальные ждут в центральном круге. Свободный
    // вратарь стоит за пределом штрафной у лицевой.
    for(const [t,sign] of [[team,-1],[defending,1]]) {
      let i=0;
      for(const p of t.fieldPlayers) if(p!==taker) {
        spots.set(p,{x:6.4-i%5*2.85,z:sign*(1.6+Math.floor(i/5)*2.65)});
        i++;
      }
    }
    if(taker!==team.keeper) behind(team.keeper,.9,F.boxHalfWidth+1.65);
    behind(defending.keeper,K.goalLine,0);
    return spots;
  }
  if(taker!==team.keeper) spots.set(team.keeper, { x: -goal + side * 5, z: 0 });
  behind(defending.keeper, penalty ? K.goalLine : 1.1, penalty ? 0 : clamp(r.z * 0.1, -1.9, 1.9));
  if (penalty) {
    // У дуги ждут по шесть с каждой стороны, остальные страхуют от контратаки.
    for (const [group, offset] of [
      [defending.fieldPlayers, 0],
      [team.fieldPlayers.filter((p) => p !== taker).reverse(), 1],
    ]) {
      group.forEach((p, i) => {
        if (i < 6) {
          const z = (i % 2 ? 1 : -1) * (Math.floor(i / 2) * 5 + offset * 2.25 + 1.45);
          const arc = Math.sqrt(Math.max(0, (K.clearance + 0.75) ** 2 - z * z));
          behind(p, Math.max(F.boxDepth + 0.85, K.spot + arc) + offset * 0.6, z);
        } else if (offset) {
          behind(p, 34 + (i - 6) * 7, (i - 7) * 12);
        } else {
          behind(p, 23 + (i % 2) * 5, (i < 8 ? -1 : 1) * (i % 2 ? 12 : 16));
        }
      });
    }
    return spots;
  }

  const byNear = (a, b) => {
    const d = (p) => Math.hypot(p.group.position.x - r.x, p.group.position.z - r.z);
    return d(a) - d(b);
  };
  const line = defending.fieldPlayers.slice().sort(byNear);
  const attack = team.fieldPlayers.filter((p) => p !== taker).sort(byNear);
  if (axis.dist <= K.wallRange) {
    // Для косого штрафного прикрываем ближнюю штангу, дальнюю оставляем киперу.
    const n = Math.abs(axis.x) > 0.7 ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const offset = (i - (n - 1) * 0.5) * K.wallSpacing + Math.sign(r.z) * side * 0.52;
      const x = r.x + axis.x * (K.clearance + 0.12) - axis.z * offset;
      const z = r.z + axis.z * (K.clearance + 0.12) + axis.x * offset;
      spots.set(line[i], { x: side * Math.min(F.length / 2 - 0.4, x * side), z });
    }
    // На добивании два нападающих и два опекуна. Короткий пас остаётся открыт.
    for (let i = 0; i < 2; i++) {
      const z = (i ? 1 : -1) * (5 + 2 * i);
      behind(attack[i], K.attackSpot + i * 2, z);
      behind(line[n + i], K.attackSpot + i * 2 - 1.5, z * 0.84);
    }
  }
  // Сохраняем строй, если он уже не мешает розыгрышу. Ищем ближайшее
  // свободное место на траве, в том числе у боковой и лицевой линий.
  for (const p of [...line, ...attack]) {
    if (spots.has(p)) continue;
    const base = p.group.position;
    const min = line.includes(p) ? K.clearance : K.stand + 1;
    let x, z;
    for (let i = 0; i < 128; i++) {
      const rad = 1.48 * Math.sqrt(i),
        a = i * 2.399963;
      x = base.x + rad * Math.cos(a);
      z = base.z + rad * Math.sin(a);
      let dx = x - r.x,
        dz = z - r.z;
      const d = Math.hypot(dx, dz);
      if (d < min + 0.35) {
        if (d < 0.01) {
          dx = side;
          dz = 0;
        }
        const k = (min + 0.35) / Math.hypot(dx, dz);
        x = r.x + dx * k;
        z = r.z + dz * k;
      }
      x = clamp(x, -F.length / 2 + 0.65, F.length / 2 - 0.65);
      z = clamp(z, -F.width / 2 + 0.65, F.width / 2 - 0.65);
      if (Math.hypot(x - r.x, z - r.z) < min) continue;
      let busy = false;
      for (const q of spots.values())
        if (Math.hypot(q.x - x, q.z - z) < K.outfieldSpace) {
          busy = true;
          break;
        }
      if (!busy) break;
    }
    spots.set(p, { x, z });
  }
  return spots;
}

// Высота подставляется в ту же дискретную баллистику, что у Ball.
// Прицел учитывает сопротивление воздуха, но полёт после удара совершенно свободный.
export function launchHeight(dist, speed, target, start=CONFIG.ball.radius) {
  const B = CONFIG.ball,
    dt = 1 / 60;
  let a = 0,
    b = 17;
  for (let i = 0; i < 12; i++) {
    let x = 0,
      y = start,
      vx = speed,
      vy = (a + b) * 0.5;
    for (let f = 0; f < 240 && x < dist; f++) {
      vy += B.gravity * dt;
      const damping = 1 - Math.min(0.5, B.dragK * Math.hypot(vx, vy) * dt);
      vx *= damping;
      vy *= damping;
      const t = Math.min(dt, (dist - x) / vx);
      x += vx * t;
      y += vy * t;
    }
    if (y < target) a = (a + b) * 0.5;
    else b = (a + b) * 0.5;
  }
  return (a + b) * 0.5;
}

// Направление задаётся в момент удара. Считаем, насколько уводит
// закрученный мяч за полёт, и раскрываем стопу против изгиба. Стик,
// неточность прицела и помехи уже вошли в выбранную игроком цель.
export function shotLaunch(dx,dz,speed,spin,target,start=CONFIG.ball.radius) {
  const d=Math.max(.001,Math.hypot(dx,dz)),B=CONFIG.ball;
  const lift=Math.min(CONFIG.shot.maxLift,launchHeight(d,speed,target,start));
  if(Math.abs(spin)<=.01) return {x:dx/d,z:dz/d,lift};
  let x=0,z=0,vx=speed,vz=0,vy=lift;
  const dt=1/60;
  for(let n=0;n<240;n++) {
    vy+=B.gravity*dt;
    const damping=1-Math.min(B.dragK*Math.hypot(vx,vy,vz)*dt,.5);
    const curl=B.magnus*spin*dt;
    const next=(vx-vz*curl)*damping;
    vz=(vz+vx*curl)*damping;
    vx=next; vy*=damping;
    spin*=B.spinDecay;
    const ratio=Math.min(1,(d-Math.hypot(x,z))/(Math.hypot(vx,vz)*dt));
    x+=vx*dt*ratio;
    z+=vz*dt*ratio;
    if(ratio<1) break;
  }
  const bend=Math.atan2(z,x),cs=Math.cos(bend),sn=Math.sin(bend);
  return {x:(cs*dx+sn*dz)/d,z:(cs*dz-sn*dx)/d,lift};
}

export function aimKick(r, sideAim, charge, random = matchRandom.next) {
  const K = CONFIG.restart.free;
  const pen = r.type === 'penalty';
  const strength = clamp(charge, 0, 1);
  const over = Math.max(0, strength - K.overhit) / (1 - K.overhit);
  const error = pen ? K.penaltyError*penaltyError(r.taker) : K.freeError*(r.taker?.ability?.deadBall ?? 1);
  const spread = error * (1 + over * 2.5);
  const dx = (r.team.side * CONFIG.field.length) / 2 - r.x;
  const dz = clamp(sideAim, -1, 1) * K.cornerAim + (random() + random() - 1) * spread - r.z;
  const dist = Math.hypot(dx, dz);
  const power = lerp(pen ? K.penaltyPower : K.freePower, strength)*(r.taker?.ability?.power ?? 1);
  const target = lerp(K.height, strength) + over * 1.05 + (random() - 0.5) * spread;
  const lift = launchHeight(dist, power, target);
  return { dir: { x: dx / dist, z: dz / dist }, power, lift };
}
