// Судья видит момент контакта до падения и не получает сведений
// о будущем результате атаки. Оценка одинакова для человека и ИИ.
import {CONFIG} from './config.js';
import {goalMinute} from './telecast.js';

function clearChance(player,victim,hit) {
  const C=CONFIG.match.discipline.chance;
  if(!hit.owned || hit.gap>C.control || hit.height>C.height || hit.played) return false;
  const {x,z}=victim.group.position;
  const side=victim.team.side,dx=side*CONFIG.field.length*.5-x;
  if(dx*side<0 || Math.abs(dx)>C.depth || Math.abs(z)>C.width) return false;
  const len=Math.max(.01,Math.hypot(dx,z)), fx=dx/len,fz=-z/len;
  const onward=hit.speedX*fx+hit.speedZ*fz;
  if(onward<C.progress || onward<C.toward*Math.hypot(hit.speedX,hit.speedZ)) return false;
  for(const p of player.team.players) {
    if(p===player || p.isKeeper) continue;
    const a=p.group.position, vx=a.x-x,vz=a.z-z;
    const reach=vx*fx+vz*fz;
    if(reach>=-.4 && reach<len && Math.abs(vx*fz-vz*fx)<C.screen+C.cover*reach) return false;
  }
  return true;
}

export function verdict(p,victim,hit) {
  const C=CONFIG.match.discipline;
  if(hit) {
    const direct=hit.straight>=C.direct;
    // Прямой подкат в ноги сзади опаснее толчка корпусом.
    if(!hit.shoulder && hit.back && hit.angle>C.backCos && direct && hit.speed>C.hard)
      return {kind:'red',reason:'danger'};
    if(clearChance(p,victim,hit)) return {kind:'red',reason:'chance'};
    if(hit.back && hit.speed>C.rear && hit.straight>.24)
      return {kind:'yellow',reason:'rear'};
    if(!hit.played && hit.gap>C.late && hit.speed>=C.lateSpeed && hit.straight>.46)
      return {kind:'yellow',reason:'late'};
    if(!hit.played && direct && hit.speed>=C.risk)
      return {kind:'yellow',reason:'reckless'};
  }
  if(p.offences-(p.warnedAt||0)>=(p.warnedAt?C.again:C.repeat))
    return {kind:'yellow',reason:'repeat'};
  return null;
}

export class MatchBook {
  pending=[];
  history=[];

  reset(m) {
    this.pending.length=this.history.length=0;
    for(const p of m.roster) {
      p.cautions=p.offences=p.warnedAt=0;
      p.sentOff=false;
      p.sentAt=Infinity;
    }
  }

  note(m,p,victim,hit) {
    if(p.sentOff || p.isKeeper) return null;
    p.offences++;
    const decision=verdict(p,victim,hit);
    if(!decision) return null;
    if(decision.kind==='yellow') {
      p.warnedAt=p.offences;
      if(p.cautions || this.pending.some(e=>e.player===p)) decision.kind='second';
    }
    const entry={...decision,player:p,side:m.teams.indexOf(p.team),
      period:m.fixture.period,minute:goalMinute(m.clock,m.fixture.period),clock:m.clock};
    this.pending.push(entry);
    return entry;
  }

  // Предупреждение при преимуществе ждёт следующего свистка. Считаем
  // его один раз даже тогда, когда судья возвращает игру на место фола.
  issue(m) {
    const entry=this.pending.shift();
    if(!entry) return null;
    const {player:p,kind}=entry;
    if(kind!=='red') {p.cautions++;p.team.bump?.('yellow');}
    if(kind!=='yellow') {
      p.sentOff=true;
      p.sentAt=m.replay.elapsed;
      p.team.bump?.('red');
    }
    this.history.push(entry);
    return entry;
  }
}
