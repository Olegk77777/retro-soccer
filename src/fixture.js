// Клубы остаются в том же порядке на табло, меняется только направление
// атаки. Весь протокол принадлежит матчу, розыгрыш после гола его не трогает.
import { CONFIG } from './config.js';
import { tieLead } from './europe.js';
import { goalMinute } from './telecast.js';
import { predictGoalPlane } from './ai/steering.js';

export function endOfPeriod(period) {
  return CONFIG.match.gameMinutes * 30 * Math.min(period,2) + Math.max(0,period-2)*900;
}

export function stoppageTime(period, lost) {
  const S = CONFIG.match.stoppage;
  return Math.min(period === 1 ? S.firstMax : S.max, Math.max(S.min, Math.ceil(lost / 60) * 60));
}

// Удар это или выбивание и летит ли он в створ. Считаем по мячу, который
// уже получил скорость и подкрутку.
export function shotFlight(ball, goalX) {
  const S = CONFIG.match.shots, G = CONFIG.goal, r = CONFIG.ball.radius;
  const b = ball.mesh.position, v = ball.vel;
  const dx = goalX - b.x, dz = -b.z, d = Math.hypot(dx,dz);
  const cross = predictGoalPlane(ball,goalX,S.horizon);
  const wide = cross ? Math.abs(cross.z) : Infinity;
  return {
    z: cross?.z,
    shot: wide <= S.wide ||
      (d <= S.range && v.x*dx + v.z*dz >= S.cos*d*Math.hypot(v.x,v.z)),
    target: wide <= G.width/2 - r && cross.y <= G.height - r,
  };
}

function setEnds(teams, direction) {
  for (const [i,t] of teams.entries()) {
    const side = i === 0 ? direction : -direction;
    if (side === t.side) continue;
    t.side = side;
    // Точки поддержки тренер однажды разметил на чужой половине.
    for (const spot of t._spots || []) spot.x = -spot.x;
  }
}

export class Fixture {
  period = 1;
  added = null;
  opener = 0;
  shots = [];
  goals = [];
  current = null;

  reset(m, opener) {
    this.started = m.replay?.elapsed || 0;
    this.period = 1;
    this.series=null;
    this.practice=false;
    this.opener = opener;
    this.added = this.current = null;
    this.shots.length = this.goals.length = 0;
    m.clock = m.stoppage = 0;
    setEnds(m.teams,1);
  }

  advance(m,dt) {
    const M = CONFIG.match;
    m.clock += dt * (M.gameMinutes / M.realMinutes);
    const end = endOfPeriod(this.period);
    if (m.clock < end) return false;
    // Компенсация не увеличивает себя каждым последующим аутом.
    this.added ??= stoppageTime(this.period,m.stoppage);
    return m.clock >= end + this.added &&
      m.restart?.type !== 'penalty' && !m._penaltyFlight;
  }

  intervalAfter(knockout,score,first) {
    if(this.period===1)return true;
    if(!knockout || this.period>=4)return false;
    if(first && this.period===3)return true;
    return !tieLead(first,score);
  }

  changeEnds(m) {
    m.clock = endOfPeriod(this.period);
    this.period++;
    this.added = this.current = null;
    m.stoppage = 0;
    const first=this.period%2===1;
    setEnds(m.teams,first?1:-1);
    return first ? this.opener : 1-this.opener;
  }

  // Выбивание в список не идёт, но в current остаётся: мяч ещё в полёте.
  shot(m,p,target = false,clear = false) {
    const {x,z} = m.ball.mesh.position;
    const side = p.team.side;
    this.stats = m.stats;
    this.current = {
      team:m.teams.indexOf(p.team), x:x*side, z:z*side,
      number:p.number, name:p.name, minute:goalMinute(m.clock,this.period),
      target, result:'shot',
    };
    if (!clear) this.shots.push(this.current);
  }

  result(team,result) {
    const s = this.current;
    if (s?.team !== team) return;
    s.result = result;
    if (result === 'blocked' || this.shots.includes(s)) return;
    // Выбитый мяч влетел или достался вратарю: всё-таки удар
    this.shots.push(s);
    this.stats.clear[team]--;
    this.stats.shot[team]++;
  }

  // Перекрытый защитником удар в створ не идёт, а отбитый вратарём и
  // забитый идут, даже если до касания мяч летел мимо.
  onTarget(team) {
    return this.shots.filter(s => s.team === team && (s.result === 'shot'
      ? s.target : s.result !== 'blocked')).length;
  }

  goal(m,team,player) {
    this.result(team,'goal');
    this.goals.push({team, clock:m.clock, period:this.period, number:player?.number ?? 0,
      name:player?.name || m.teams[team].data.name,
      minute:goalMinute(m.clock,this.period)});
    this.current = null;
  }
}
