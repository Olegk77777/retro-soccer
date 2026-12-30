// Состав меняется на монтажной склейке при остановке. На поле, у тренера,
// у арбитра и в кольце повтора остаются одни и те же игровые места.
import {tieLead} from './europe.js';
import {CONFIG} from './config.js';
import {Player} from './player.js';
import {Bench,coachChange} from './bench.js';
import {rebuildTeam} from './roles.js';
import {goalMinute} from './telecast.js';
import {endOfPeriod} from './fixture.js';
import {dressPlayers} from './sleeves.js';
import {ChangeScene} from './change-scene.js';

function betweenPeriods(m) {
  return !m.restart && m.fixture.period>1 && m.clock===endOfPeriod(m.fixture.period-1);
}

export class Changes extends ChangeScene {
  constructor(m) {
    super(m);
    this.spares=new Map();
    for(const team of m.teams) team.bench=new Bench(team);
  }

  *wardrobe() {
    for(const team of this.m.teams) yield* team.bench.starters;
    yield* this.spares.values();
  }

  dress(style) {
    this.style=style;
    dressPlayers(this.wardrobe(),style);
  }

  *extras() {
    yield* this.wardrobe();
    if(this.ref) yield this.ref;
  }

  // На обложке загружаются только основные игроки. У вышедшего на
  // замену собственный скелет, ткань, причёска, номер и запас сил.
  prepare(team,look) {
    if(!this.spares.has(look)) {
      const p=Player.inKit(this.m.scene,team.data,look,look.profile.position==='GK');
      p.team=team;
      p.group.visible=false;
      this.spares.set(look,p);
      dressPlayers([p],this.style);
    }
    return this.spares.get(look);
  }

  reset() {
    const m=this.m;
    this.clear();
    for(const p of this.spares.values()) p.group.visible=false;
    const changed=m.teams.some(t=>t.roster!==t.bench.starters);
    for(const t of m.teams) {
      t.bench.reset();
      if(changed) {
        t.roster=t.bench.starters;
        for(const p of t.roster) p.passAssist=t===m.humanTeam ? m._assist : null;
      }
    }
    if(changed) {
      m.roster=m.teams.flatMap(t=>t.roster);
      // Match.kickoff снимет карточки и пересоберёт обе линии.
      m.replay.lineup(m.roster);
    }
  }

  atCentre() {
    this.clear();
    this.stop=null;
  }

  // На одной остановке тренеры принимают решение только один раз.
  // Можно успеть заказать ручную замену и в паузе перед вторым таймом.
  step(dt) {
    const m=this.m, r=m.restart;
    if(!this.item) {
      const dead=m.state==='restart' && r?.phase==='dead' && r.t+dt>=CONFIG.restart.outDelay;
      const centre=m.state==='kickoff' && m.clock>0;
      if(!dead && !centre) return false;
      const stop=dead ? r : 'centre';
      if(this.stop!==stop) {
        this.stop=stop;
        for(const [i,t] of m.teams.entries()) {
          t.bench.prune();
          if(t===m.humanTeam) continue;
          const choice=coachChange(t,m.clock/60,tieLead(m.cup?.first,m.score)*(i?-1:1));
          if(choice)t.bench.add(choice.off,choice.on);
        }
      }
      if(!this.next())return false;
    }
    // Свисток и розыгрыш остаются по ту сторону склейки. Время
    // заставки не прибавляется к таймеру выхода к мячу.
    m.stateTimer=Math.max(0,m.stateTimer-dt);
    if(this.advance(dt)) {
      this.apply();
      // При двойной замене между планами нет кадра игрового поля.
      if(this.next())this.advance(dt);
    }
    return true;
  }

  next() {
    const m=this.m;
    const t=m.teams.find(q=>q.bench.pending.length);
    if(!t)return false;
    const {off,on}=t.bench.pending[0];
    const minute=betweenPeriods(m) ? (m.clock/60+1)+'′' : goalMinute(m.clock,m.fixture.period);
    this.start(off,this.prepare(t,on),minute);
    return true;
  }

  apply() {
    const m=this.m, {off,on,minute,at,angle}=this.item;
    const t=off.team, r=m.restart;
    on.homeIdx=off.homeIdx;
    on.role=off.role;
    on.passAssist=t===m.humanTeam?m._assist:null;
    on.cautions=on.offences=on.warnedAt=0;
    on.sentAt=Infinity;
    on.sentOff=false;
    on.fitness.reset();
    on.reset(at.x,at.z,angle);
    off.group.visible=false;
    off.scanTarget=on.scanTarget=null;
    t.bench.commit(off,on,minute);
    t.bench.last=m.clock/60;
    if(!betweenPeriods(m))m.stoppage+=CONFIG.match.stoppage.substitute;

    // Не меняем массивы на месте. В уже записанных голах по тому же
    // индексу должен оставаться партнёр, действительно сыгравший эпизод.
    t.roster=t.roster.map(p=>p===off?on:p);
    t.players=t.roster.filter(p=>!p.sentOff);
    rebuildTeam(t);
    m.roster=m.teams.flatMap(t=>t.roster);
    m._all=m.roster.filter(p=>!p.sentOff);
    m.replay.lineup(m.roster);
    if(r?.taker===off)r.taker=on;
    for(const side of m.teams) {
      side._coachTimer=0;
      side.marks.clear();
      side.angles.clear();
      side.chaser=side.coverer=side.supporter=side.trap=null;
      for(const map of [side.boxRuns,side.airGuards]) {
        if(!map.has(off))continue;
        map.set(on,map.get(off));
        map.delete(off);
      }
    }
    if(m.controlled===off) m.setControlled(on.isKeeper?m.nearestFieldPlayer(t):on,0);
    this.clear();
    m.input.clear();
  }
}
