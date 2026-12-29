// Счёт серии живёт отдельно от счёта игры. Индекс стороны на табло
// постоянен, у ворот меняются местами исполнитель и защищающий вратарь.
import { CONFIG } from './config.js';
import { penaltyError } from './skills.js';

export function penaltyAim(v) {
  return Math.abs(v.x)>=Math.abs(v.z) ? v.x : v.z;
}

export class Series {
  score=[0,0];
  shots=[];
  winner=null;

  constructor(first=0) { this.first=first; }

  get next() { return this.winner==null ? (this.first+this.shots.length)%2 : null; }
  get round() { return Math.floor(this.shots.length/2)+1; }

  taker(players) {
    const slot=(this.round-1)%players.length;
    const preferred=players[0]?.team?.style?.tactics?.setPieces?.penalty;
    // После удаления порядковый номер в списке активных отличается
    // от исходной позиции в заявке. В очереди участвуют только оставшиеся.
    const roster=players[0]?.team?.roster || players;
    const first=roster[preferred];
    if(!first || first.isKeeper || !players.includes(first)) {
      return CONFIG.match.penalties.order.map(i=>roster[i]).filter(p=>p&&players.includes(p))[slot];
    }
    if(slot===0) return first;
    // Не трогаем порядок заявки. Вратарь выходит после всех полевых.
    const queue=players.filter(p=>p!==first).sort((a,b)=>
      Number(!!a.isKeeper)-Number(!!b.isKeeper) || penaltyError(a)-penaltyError(b));
    return queue[slot-1];
  }

  outcome(goal) {
    const i=this.next,n=this.round,limit=CONFIG.match.penalties.attempts;
    const diff=this.score[i]+Number(goal)-this.score[1-i];
    const level=this.shots.length%2===1; // выполнено поровну ударов
    if(n>=limit && level) return diff===0 ? null : diff>0 ? i : 1-i;
    if(n<=limit) {
      if(diff>limit-n+Number(!level)) return i;
      if(-diff>limit-n) return 1-i;
    }
    return null;
  }

  get deciding() {
    return this.winner==null && (this.outcome(true)!=null || this.outcome(false)!=null);
  }

  record(result,number,name='') {
    if(this.winner!=null) return false;
    const team=this.next,goal=result==='goal';
    this.winner=this.outcome(goal);
    this.shots.push({team,number,name,result});
    if(goal) this.score[team]++;
    return true;
  }
}
