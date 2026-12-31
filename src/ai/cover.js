// Задача первого защитника — мяч. Второй закрывает путь к воротам.
// Остальные видят забегающих, не дублируют отбор всей линией.
import { CONFIG } from '../config.js';
import {passTime} from './steering.js';
import { waiting } from './rhythm.js';

function legalX(team, x) {
  return (
    team.ownGoalX + team.side * Math.max(team.defence.cover.linePad, (x - team.ownGoalX) * team.side)
  );
}

export function coverPoint(team, ball) {
  const D = team.defence,
    R = D.cover;
  const b = ball.mesh.position,
    goal = team.ownGoalX;
  const depth = (b.x - goal) * team.side;
  // Мяч у лицевой, опасное место за спиной первого защитника.
  if (depth < D.screen.depth && Math.abs(b.z) > D.screen.wideZ) {
    return { x: goal + team.side * D.screen.x, z: b.z * R.cutback };
  }
  const dist = Math.hypot(depth, b.z) || 1;
  // Вдали от штрафной первый может сдерживать в 5–6 метрах от мяча.
  // Тогда глубину страховки отсчитываем от него, чтобы не сойтись плечом к плечу.
  const first = team.chaser?.group.position;
  let spacing = D.coverDist;
  if (first && depth > R.deep) {
    const forward = ((b.x - first.x) * team.side * depth + (b.z - first.z) * b.z) / dist;
    const cross = Math.abs((b.x - first.x) * b.z - (b.z - first.z) * team.side * depth) / dist;
    const extra = Math.max(0, Math.min(R.spacing, forward + R.spacing - D.coverDist));
    spacing += extra * Math.max(0, 1 - cross / R.spacing);
  }
  const gap = Math.min(spacing, dist * R.tighten);
  const z = b.z * (1 - gap / dist);
  // Смена фланга точно у оси поля не должна перебрасывать защитника
  // на шесть метров в сторону, пока мяч летит прямо на него.
  return {
    x: legalX(team, b.x - ((team.side * depth) / dist) * gap),
    z: z - Math.sign(z) * Math.min(Math.abs(z) * R.shade, D.coverSide),
  };
}

export function markingPoint(team, guard, attacker, ball) {
  const D = team.defence,
    R = D.cover;
  const p = guard.group.position,
    a = attacker.group.position,
    b = ball.mesh.position;
  const depth = (a.x - team.ownGoalX) * team.side;
  const gap = Math.hypot(a.x - p.x, a.z - p.z);
  // Если защитник уже у плеча, упреждение сокращается.
  const space = D.markDist * (guard.ability?.gap ?? 1);
  const lead = Math.min(R.lead, ((gap + space) / CONFIG.player.speed) * R.read * (guard.ability?.read ?? 1));
  const gx = team.ownGoalX - a.x,
    gz = -a.z;
  const gl = Math.hypot(gx, gz) || 1;
  const bx = b.x - a.x,
    bz = b.z - a.z;
  const bl = Math.hypot(bx, bz) || 1;
  const x = legalX(
    team,
    a.x + attacker.vel.x * lead + (gx / gl) * space + (bx / bl) * D.markBallSide
  );
  const z = a.z + attacker.vel.z * lead + (gz / gl) * space + (bz / bl) * D.markBallSide;
  const closing = -attacker.vel.x * team.side > D.track.speed && depth < D.track.range;
  const sprint = Math.hypot(x - p.x, z - p.z) > (closing ? R.sprintGap : R.far);
  return { x, z, sprint };
}


// Мяч уже прошёл прессингующего. Видим скорость и движение соперников.
// Если они не успевают к траектории, продолжаем погоню за самим мячом.
export function readPass(guard,ball) {
  const t=guard.team,R=CONFIG.ai.plan.readPass;
  const b=ball.mesh.position,v=ball.vel,pos=guard.group.position;
  if(ball.strikeAge*(guard.ability.read??1)<R.reaction*t.defence.readTime ||
      (pos.x-b.x)*v.x+(pos.z-b.z)*v.z>=0)return null;
  const speed=Math.hypot(v.x,v.z);
  if(speed<CONFIG.player.speed || b.y>CONFIG.player.kickMaxBallY || v.y>1)return null;
  const ux=v.x/speed,uz=v.z/speed;
  let cost=Infinity,best=null;
  for(const o of t.opponents) {
    if(o.isKeeper || o.downT>0 || o.tackleT>0 || o.fall || o.slideRecover)continue;
    const p=o.group.position,x=p.x-b.x,z=p.z-b.z;
    const along=x*ux+z*uz;
    if(along<R.near)continue;
    const time=passTime(along,speed);
    if(time>R.horizon)continue;
    const lead=Math.min(time,R.lead);
    const gap=Math.abs((x+o.vel.x*lead)*uz-(z+o.vel.z*lead)*ux);
    if(gap>Math.min(R.width,R.base+R.stride*time))continue;
    const score=gap+R.timeCost*time;
    if(score>=cost)continue;
    cost=score;
    // Встречаем со стороны собственных ворот. По мере движения мяча
    // оценка обновится, в том числе после рикошета или замедления в луже.
    const px=b.x+along*ux,pz=b.z+along*uz;
    const gx=t.ownGoalX-px;
    const D=t.defence;
    const k=(waiting(t) ? D.rhythm.gap : D.jockeyDist)/(Math.hypot(gx,pz)||1);
    best={x:px+gx*k,z:pz*(1-k)};
  }
  return best;
}
