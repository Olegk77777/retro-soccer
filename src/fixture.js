// Клубы остаются в том же порядке на табло, меняется только направление
// атаки. Весь протокол принадлежит матчу, розыгрыш после гола его не трогает.
import { CONFIG } from './config.js';
import { tieLead } from './europe.js';
import { goalMinute } from './telecast.js';

export function endOfPeriod(period) {
  return CONFIG.match.gameMinutes * 30 * Math.min(period,2) + Math.max(0,period-2)*900;
}

export function stoppageTime(period, lost) {
  const S = CONFIG.match.stoppage;
  return Math.min(period === 1 ? S.firstMax : S.max, Math.max(S.min, Math.ceil(lost / 60) * 60));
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

  shot(m,p) {
    const {x,z} = m.ball.mesh.position;
    const side = p.team.side;
    this.current = {
      team:m.teams.indexOf(p.team), x:x*side, z:z*side,
      number:p.number, name:p.name, minute:goalMinute(m.clock,this.period),
      result:'shot',
    };
    this.shots.push(this.current);
  }

  result(team,result) {
    if (this.current?.team === team) this.current.result = result;
  }

  goal(m,team,player) {
    this.result(team,'goal');
    this.goals.push({team, clock:m.clock, period:this.period, number:player?.number ?? 0,
      name:player?.name || m.teams[team].data.name,
      minute:goalMinute(m.clock,this.period)});
    this.current = null;
  }
}
