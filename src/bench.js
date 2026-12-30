// Заявка хранит данные, а не 14 лишних моделей на поле. Для каждого
// выхода сохраняем обе личности, даже если запасного затем меняют ещё раз.
import {CONFIG} from './config.js';
import {rate} from './skills.js';

const C=CONFIG.match.changes;
export class Bench {
  constructor(team) {
    this.team=team;
    this.starters=team.roster;
    this.pool=team.data.bench || [];
    this.reset();
  }
  reset() {
    this.history=[];
    this.pending=[];
    this.last=-Infinity;
  }
  get left() {
    return Math.max(0,Math.min(C.max,this.pool.length)-this.history.length-this.pending.length);
  }
  eligible(off,on) {
    return this.team.players.includes(off) && !off.sentOff &&
      this.pool.includes(on) && off.isKeeper===(on.profile.position==='GK') &&
      !this.history.some(e=>e.on.look===on);
  }
  can(off,on) {
    return this.left>0 && this.eligible(off,on) && !this.pending.some(e=>e.off===off || e.on===on);
  }
  add(off,on) {
    if(!this.can(off,on)) return false;
    this.pending.push({off,on});
    return true;
  }
  cancel(player) {
    this.pending=this.pending.filter(e=>e.off!==player);
  }
  prune() {
    this.pending=this.pending.filter(e=>this.eligible(e.off,e.on));
  }
  commit(off,on,minute) {
    this.cancel(off);
    const m=this.team.match;
    this.history.push({off,on,minute,period:m?.fixture.period,clock:m?.clock,side:m?.teams.indexOf(this.team)});
  }
}

// Тренер выбирает по текущей позиции. Стоимость ослабления конкретного
// места зависит от игры на удержание либо от необходимости отыгрываться.
const roles={GK:0,CB:1,FB:1,DM:2,CM:2,AM:3,ST:3};
export function coachChange(team,minute,lead) {
  const b=team.bench, n=b.history.length;
  const extra=team.match?.cup?.knockout && team.match.fixture.period>2;
  const limit=C.closing+(extra?30:0);
  if(!b.left || minute<C.windows[n] || minute>limit || minute-b.last<C.gap || b.pending.length) return null;
  let best=null,top=-Infinity;
  for(const off of team.players) {
    if(off.isKeeper || off.sentOff) continue;
    const position=team.data.squad[off.duty].profile.position;
    const row=roles[position];
    const need=lead<0 && row===3, secure=lead>0 && row<=2;
    const fatigue=off.fitness.condition-(off.cautions?C.caution:0);
    if(fatigue>(need?C.deficit:secure?C.protect:C.tired))continue;
    for(const on of b.pool) {
      if(!b.can(off,on)) continue;
      const replacement=on.profile.position;
      const distance=Math.abs(roles[replacement]-row);
      if(distance>0 && (distance>1 || fatigue>C.urgent))continue;
      const fit=position===replacement?1:distance===0?.58:0;
      const profile=rate(on.skills,position)-rate(off.look.skills,position);
      const score=(1-fatigue)*C.energy+fit*C.duty+profile*C.quality+
        (need?C.boost:secure?C.lead:0);
      if(score>top){best={off,on};top=score;}
    }
  }
  return best;
}
