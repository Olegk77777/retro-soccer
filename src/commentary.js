// Английский эфир. Наблюдаем матч ПОСЛЕ шага мяча. У голоса свои часы:
// диктор не замедляется при повторе, не получает ввод и не участвует в ИИ.
import { CONFIG } from './config.js';
import { sequence } from './match-random.js';
import { missCall, passCall, possessionCall, replayCall, shotDetail } from './commentary-play.js';
export { missCall } from './commentary-play.js';

const sum = a => a[0]+a[1];
const onGoal = s => s==='goalpause' || s==='celebration';
const milestones = [15,30,60,75,85,90];

export function scoreCall(score) {
  const hi=Math.max(...score), lo=Math.min(...score);
  return hi<=4 && lo<=3 ? 's'+hi+lo : null;
}

export class Commentary {
  constructor(mic, rng=sequence(Date.now())) {
    this.mic=mic;
    this.rng=rng;
    this.queue=[];
    this.state=null;
    this.reset();
  }

  reset() {
    this.quiet();
    this.last=new Map();
    this.goals=new Map();
    this.welcome=false;
    this.presented=this.portrait=false;
    this.minute=0;
    this.age=0;
    this.next=0;
    this.replay=this.detail=null;
    this.attackReset();
  }

  attackReset() {
    this.shot=this.returned=this.viaFrame=this.setPiece=this.flight=this.glove=null;
    this.previous=this.earlier=this.out=null;
    this.chain=0;
    this.nextLook=Infinity;
    this.crossTime=-Infinity;
  }

  quiet() {
    this.queue.length=0;
    this.until=-Infinity;
    this.mic.stop();
  }

  // Узкая очередь: новый исход снимает ещё не сказанное про замах.
  // Срочные реплики ждут конец короткого слова. Длинный разбор можно оборвать.
  call(key, priority, delay=.18, life=.85, scope=this.state) {
    if (!key || !this.mic.ready) return;
    if (priority>=3) this.queue=this.queue.filter(c=>c.priority>priority);
    const at=this.mic.now+delay;
    this.queue.push({key,priority,at,end:at+life,scope});
  }

  recent(key,seconds) {
    return this.age-(this.last.get(key) ?? -Infinity)<seconds;
  }

  talk(m) {
    const t=this.mic.now;
    let pick=null;
    for(let i=this.queue.length-1;i>=0;i--) {
      const c=this.queue[i];
      const relevant=c.scope==='scored' ? onGoal(m.state) : m.state===c.scope;
      if (!relevant || t>c.end) { this.queue.splice(i,1); continue; }
      if (t>=c.at && (!pick || c.priority>pick.priority)) pick=c;
    }
    if (!pick) return;
    const busy=this.until-t;
    const urgent=pick.priority>=4 && busy>.62;
    if (!urgent && busy>(pick.priority>=3 ? -.045 : -.105)) return;
    this.queue.splice(this.queue.indexOf(pick),1);
    // Пока отбитый мяч в штрафной, до добивания порой меньше секунды.
    // На безопасном выносе есть время для более длинного описания.
    const loose=this.returned && m.state==='play' && !m.toucher && this.age-this.returned.time<1.45;
    const limit=loose && pick.priority===3 ? 1.22 : Infinity;
    const duration=this.mic.speak(pick.key,urgent,false,limit);
    if (!duration) return;
    this.until=t+duration;
    this.last.set(pick.key,this.age);
    this.next=this.until+1.65+this.rng()*2.7;
    if(pick.priority>=2) this.queue=this.queue.filter(c=>c.priority>=2);
  }

  goal(m) {
    const i=m._scorerIdx, lead=m.score[i]-m.score[1-i];
    const p=m._scorerPlayer, total=sum(m.score);
    // findScorer может вернуть ближайшего игрока без касания. Имя в эфире
    // должно иметь подтверждение в журнале эпизода.
    const certain=p && m.touchLog[m.touchLog.length-1]?.p===p && p.team===m.teams[i];
    const goals=certain ? (this.goals.get(p)||0)+1 : 0;
    if (certain) this.goals.set(p,goals);
    const glove=this.age-this.glove?.time<1.4 && this.glove.team===m.teams[i];
    const shot=glove ? this.glove.shot : this.shot?.team===m.teams[i] ? this.shot : null;
    const frame=(m.ball.frameImpact && m.ball.frameImpact!==this.frame) ||
      this.age-this.viaFrame?.time<1.25;
    const named=this.mic.fixture && this.rng()<.6;
    const late=m.clock>=86*60;
    // В развязке сперва называем изменение счёта, добивание разберём на повторе.
    const decisive=total>1 && (lead===0 || lead===1);
    let key=frame ? 'frameIn' : shot?.rebound && !decisive ? 'rebound' :
      shot?.restart==='penalty' ? 'penIn' : lead===0 ? (late?'lateLevel':'level') :
      lead===1 && late ? 'lateLead' : shot?.distance>=24 ? 'farIn' :
      total===1 ? (this.rng()<.5?'first':'goal') :
      lead>1 ? 'extend' : lead<0 ? 'reply' : 'lead';
    if (named && (key==='lead' || key==='level')) key+=i;
    if (this.recent(key,25) && !frame && !shot?.rebound) key='goal';
    // Стойка в первой атаке и прямой рикошет в сетку — разные голы.
    this.replay=frame || shot?.offFrame ? 'replayFrame' :
      glove ? 'replayGlove' : replayCall(shot,m.ball.mesh.position);
    if (this.replay!=='replayLoose' && this.recent(this.replay,110)) this.replay='replay';
    this.detail=shot?.rebound && !this.recent('replaySecond',85) ? 'replaySecond' :
      goals===2 || goals===3 ? scoreCall(m.score) :
      null;
    this.call(key,4,.2,1,'scored');
    const name=certain && this.mic.name(p,true);
    if (name && !this.recent(name,3.6)) this.call(name,2,2.25,1.4,'scored');
    else if (!this.recent('crowd',65)) this.call('crowd',2,2.18,1.1,'scored');
    const follow=goals===3?'hat':goals===2?'brace':scoreCall(m.score);
    this.call(follow,2,4.5,1.65,'scored');
    this.attackReset();
  }

  restart(m) {
    const r=m.restart;
    this.queue.length=0;
    let key=r.type;
    if (key==='goalkick') {
      const miss=!this.viaFrame && this.out && this.shot && missCall(this.out,this.shot.team?.side);
      key=miss || 'goalKick';
    }
    if(key==='throwin') key='throw';
    this.attackReset();
    this.setPiece=r;
    if((key==='throw' || key==='goalKick') && this.recent(key,36)) return;
    this.call(key,key==='penalty'?4:3,.36,1.35);
    if (key==='penalty') this.call('waitPen',2,3.25,.85);
    if (key==='free' && CONFIG.field.length/2-r.team.side*r.x<26 && Math.abs(r.z)<15)
      this.call('danger',2,2.2,.85);
  }

  enter(m,old) {
    if (m.state==='intro') this.reset();
    if (m.state==='kickoff' || m.state==='halftime') { this.attackReset(); this.quiet(); }
    if (m.state==='play' && (old==='kickoff'||old==='intro'))
      this.call(sum(m.score) || m.fixture?.period>1 ? 'again':'start',2,.26,1.1);
    if (m.state==='restart') this.restart(m);
    if (m.state==='goalpause') this.goal(m);
    if (m.state==='replay') {
      this.reviewed=false;
      this.second=false;
    }
    if (m.state==='fulltime') {
      if(m.needsSeries)return;
      if(m.fixture?.series) {
        const i=m.fixture.series.winner;
        this.call(this.mic.fixture ? 'win'+i : 'win',4,.65,1.5);
        return;
      }
      this.call('full',4,1.05,1);
      const gap=Math.abs(m.score[0]-m.score[1]);
      const result=this.mic.fixture && sum(m.score)>0
        ? (gap===0?'drawTeam':m.score[0]>m.score[1]?'win0':'win1')
        : sum(m.score)===0?'goalless':gap===0?'draw':
        sum(m.score)===1?'one':gap===1?'close':'win';
      this.call(scoreCall(m.score),2,3.4,1.2);
      this.call(result,2,5.2,1.4);
      this.call('bye',2,8.15,1);
    }
  }

  intro(m) {
    if (!this.welcome && this.mic.opening && m.stateTimer<2.75) {
      this.welcome=true;
      this.call(this.mic.venue && this.rng()<.24 ? 'welcome2':'welcome',2,.25,1.6);
    }
    // Крупный план и состав берём из той же расстановки, что и камера
    // Match.updateIntro. На пропуске исчезает и ещё не сказанная фамилия.
    if (!this.presented && this.mic.fixture && m.introPhase==='lineups' &&
        m.stateTimer>CONFIG.intro.lineupTime-2.45) {
      this.presented=true;
      this.call(this.mic.fixture,1,.08,1);
    }
    if (!this.presented && m.introPhase==='ball' && m.introT<.65) {
      this.presented=true;
      this.call(this.mic.fixture || 'wait',1,.06,.45);
    }
    if (!this.portrait && m.introPhase==='portrait' && m.introT>.16 && m.introT<.7) {
      const side=m.teams[m.kickoffTeam];
      const p=side.kickPair?.[0] ?? side.players[9];
      const name=this.mic.name(p,false);
      if (name) {
        this.portrait=true;
        this.call(name,1,.03,.3);
      }
    }
  }

  // На медленном показе ориентиром служит записанный момент гола.
  // Разбор главного действия звучит один раз, следующий ракурс может
  // дополнить его второй деталью. Быстрый пропуск гасит обе реплики.
  review(m) {
    const r=m.replay;
    if (m.stateTimer<.65 || !this.replay || r?.seg?.target==='scorer') return;
    const left=r ? (r.goalFrame-r.pos)/r.rate : 0;
    if (!this.reviewed && (left<=2.65 || this.replay==='replay' || this.replay==='replayMove')) {
      this.reviewed=true;
      this.call(this.replay,2,.09,.82);
    } else if (this.reviewed && !this.second && r?.segmentNumber===2 &&
        left<1.2 && m.stateTimer>7 && !this.recent(this.replay,4.5)) {
      this.second=true;
      this.call(this.detail,1,.14,.6);
    }
  }

  step(m,dt) {
    const old=this.state;
    this.state=m.state;
    this.age+=dt;
    if(m.shootout) {
      const g=m.shootout;
      if(this.penaltyTurn!==g.series || this.penaltyPlayer!==g.taker) {
        if(this.penaltyTurn!==g.series) {this.quiet(); this.attackReset();}
        this.penaltyTurn=g.series;
        this.penaltyPlayer=g.taker;
        this.penaltyOutcome=null;
        this.queue.length=0;
        if(g.deciding && !this.recent('waitPen',18)) this.call('waitPen',2,.23,1);
        else this.call(this.mic.name(g.taker,false),2,.18,.9);
      }
      if(g.result && g.result!==this.penaltyOutcome) {
        this.penaltyOutcome=g.result;
        const key=g.result==='frame' ? (m.ball.frameImpact?.kind==='post'?'post':'bar') :
          g.result==='goal' ? (this.recent('penIn',22)?'goal':'penIn') :
          g.result==='saved' ? 'save' : null;
        if(!this.recent(key,5)) this.call(key,4,.12,.8);
      }
      if(this.queue.length) this.talk(m);
      return;
    }
    if (this.state!==old) this.enter(m,old);
    if (m.state==='play') this.play(m);
    const s=m.stats;
    this.saves=sum(s.save);
    this.homeSaves=s.save[0];
    this.shots=sum(s.shot);
    this.blocks=sum(s.block);
    this.passes=sum(s.pass);
    this.crosses=sum(s.cross);
    this.frame=m.ball.frameImpact;
    if (!this.mic.ready) { this.queue.length=0; return; }
    if (m.state==='intro') this.intro(m);
    if (m.state==='replay') this.review(m);
    if (this.queue.length) this.talk(m);
  }

  play(m) {
    const b=m.ball, s=m.stats, at=b.mesh.position, now=this.mic.now;
    // В следующем тике арбитр успеет переставить мяч на точку ввода.
    if (Math.abs(at.x)>=CONFIG.field.length/2) this.out={x:at.x,y:at.y,z:at.z};
    const p=m.lastTouch, team=p?.team;
    const kicked=sum(s.shot)>this.shots && m.shotBy;
    const pass=sum(s.pass)>this.passes;
    const cross=sum(s.cross)>this.crosses;
    if (this.setPiece && !m.restart && this.setPiece.at===undefined)
      this.setPiece={type:this.setPiece.type,team:this.setPiece.team,at:this.age};
    if (cross) { this.crossTime=this.age; this.crossTeam=team; }
    if (kicked) {
      const shooting=m.shotBy.team;
      const back=!!this.returned && this.returned.team===shooting && this.age-this.returned.time<2.8;
      const from=this.setPiece;
      const restart=from && from.team===shooting && this.age-from.at<(from.type==='corner'?3:.2) ? from.type:null;
      this.shot=shotDetail(m,restart,back,this.crossTeam===shooting && this.age-this.crossTime<2.6,this.chain>=3);
      this.shot.offFrame=back && !!this.returned.frame;
      this.viaFrame=this.flight=this.returned=this.glove=null;
      // На ударе в упор комментатор сразу видит исход. Оставляем удар
      // бутсы и трибуны, иначе он ещё говорит «бьёт», когда мяч уже в сетке.
      const x=this.shot, flight=x.distance/Math.max(1,Math.hypot(b.vel.x,b.vel.z));
      const key=x.header?'header':x.volley?'volley':x.distance>=24?'far':'shot';
      if (!back && flight>.76 && !this.recent(key,12)) {
        this.call(key,2,.09,.24);
      } else if (!back && flight>.39 && now>=this.until+.28) {
        const name=this.mic.name(m.shotBy,true);
        if (name && !this.recent(name,20) && !this.recent(this.mic.name(m.shotBy,false),2.4))
          this.call(name,2,.045,.12);
      }
    }
    if (b.frameImpact && b.frameImpact!==this.frame) {
      this.viaFrame={time:this.age};
      this.returned={team:this.shot?.team,time:this.age,frame:true};
      this.call(b.frameImpact.kind==='post'?'post':'bar',3,.16,.92);
    } else if (sum(s.save)>this.saves) {
      const keeper=m.teams[s.save[0]>this.homeSaves?0:1].keeper;
      const last=keeper.gk?.last;
      const held=last?.outcome==='catch';
      const great=(last?.rel||0)>=CONFIG.audio.events.saveReach;
      const call=held ? (great?'save':'hold') : (great && this.rng()<.5?'save':'parry');
      if (!held) this.returned={team:this.shot?.team,time:this.age};
      // После надёжной ловли в прыжке есть время на фамилию. Если мяч
      // отбит в поле, следующее слово оставляем под возможное добивание.
      const name=held && great && this.mic.name(keeper,true);
      if(name && this.until-now<.65 && !this.recent(name,34) && !this.recent(this.mic.name(keeper,false),6)){
        this.call(name,3,.14,.7);
        this.call(call,2,1.18,1.05);
      } else this.call(call,3,.14,.95);
      this.shot=this.viaFrame=null;
    } else if (sum(s.block)>this.blocks) {
      this.call('block',3,.17,.8);
      this.shot=null;
    } else if (cross) {
      if (!this.recent('cross',9)) this.call('cross',2,.15,.5);
    }
    if (this.shot && !m.shotBy && !kicked) {
      if (p?.isKeeper && team!==this.shot.team && ['touch','parry','loose'].includes(p.gk?.last?.outcome))
        this.glove={team:this.shot.team,time:this.age,shot:this.shot};
      this.shot=null;
    }
    if (pass || (this.viaFrame && this.age-this.viaFrame.time>1.25)) this.viaFrame=null;
    if (this.glove && (pass || !p?.isKeeper)) this.glove=null;
    // В толчее у ворот защитник может задеть мяч за пару шагов физики
    // до повторного удара. Вынос, пас или устойчивое владение завершают эпизод.
    if (this.returned) {
      const r=this.returned;
      if (team && !p.isKeeper && team!==r.team) r.intercept ??= this.age;
      if (this.age-r.time>2.8 || pass || this.age-r.intercept>.18) this.returned=null;
    }
    if (!this.mic.ready) return;
    if (pass && p) this.flight={from:p,time:this.age};
    if (p && p!==this.previous) this.contact(m,p);
    if (this.returned && this.age-this.returned.time>.85 && this.age-this.returned.time<1.5 &&
        !m.toucher && !m.shotBy && now>this.until+.12 && !this.recent('loose',14)) {
      this.call('loose',2,0,.12);
    }
    if (this.queue.length || now<this.until+.16 || m.shotBy) return;
    const mins=m.clock/60;
    for(const mark of milestones) {
      if(mins<mark || this.minute>=mark) continue;
      if (mins-mark>.82) { this.minute=mark; continue; }
      if (Math.abs(at.x)>27 || now<this.next-1) continue;
      this.minute=mark;
      this.call(mark===90?'extra':'minute'+mark,1,0,.22);
      break;
    }
    if (this.queue.length) return;
    // Предчувствие опасности важнее обычной паузы между фразами.
    const threat=p && !p.isKeeper && m.toucher===p && team.side*at.x>CONFIG.field.length/2-22;
    if (now<this.next && !threat) return;
    if (pass && !cross) {
      const key=passCall(m);
      if (key && !this.recent(key,31)) this.call(key,1,.07,.25);
    } else if (this.age>=this.nextLook && m.toucher===p && p && !p.isKeeper) {
      this.nextLook=this.age+2.8;
      const key=possessionCall(m,p,this.chain,this.rng);
      if (key && !this.recent(key,24) && (now>=this.next || key==='chance' || key==='wing' || key==='byline')) this.call(key,1,0,.22);
      else if (Math.abs(at.x)<23 && mins>10 && !this.recent('summary',50)) {
        const gap=Math.abs(m.score[0]-m.score[1]);
        const note=mins>=87 && gap<=1?'late':sum(m.score)===0?(mins>=60?'firstLate':'nil'):
          gap===1?'tight':gap===0?'even':null;
        if (note && !this.recent(note,128)) { this.call(note,1,0,.24); this.last.set('summary',this.age); }
      }
    }
  }

  contact(m,p) {
    const was=this.previous, old=this.earlier;
    this.earlier=was;
    this.previous=p;
    const from=this.flight?.from;
    const received=from && from!==p && this.age-this.flight.time<4;
    const kept=received && from.team===p.team;
    if (received) this.flight=null;
    this.chain=kept?this.chain+1:0;
    this.nextLook=this.age+.33;
    if (this.queue.length || m.shotBy || this.mic.now<this.next || this.age<1) return;
    if (p.isKeeper && !p.ai?.holding) {
      if (p.gk?.last?.outcome==='punch' && !this.recent('clear',28)) this.call('clear',1,0,.2);
      return;
    }
    const name=this.mic.name(p,false);
    const returning=kept && p===old && was===from;
    let key;
    if (p.isKeeper && this.rng()<.68) key=this.age-this.crossTime<2.8?'claim':this.rng()<.5?'hands':'routine';
    else if (returning) key='return';
    else if (received && !kept && this.rng()<.52) key='turn';
    else if (kept && this.chain>=3 && this.rng()<.36) key='sequence';
    else if (kept && this.rng()<.18) key='move';
    else key=name;
    if (!key || this.recent(key,key===name?30:44)) key=name;
    if (key && !this.recent(key,30)) this.call(key,1,0,.1);
  }
}
