// Тренировка идёт на обычном поле. Упражнение ставит сцену, дальше играет
// матч, а отсюда мы только читаем случившееся: приём, удар, отбор, свисток.
// Нажатия не проверяем, поэтому засчитывается любой способ добиться цели.
// Условия, пороги, расстановка и тексты лежат в data/drills.json.
import { CONFIG } from './config.js';
import { rebuildTeam } from './roles.js';
import { applyDifficulty,currentLevel } from './difficulty.js';
import { facts,rank } from './drill-rules.js';
import { playWhistle, crowdCheer, crowdGasp, crowdApplause } from './sfx.js';

// При отражении сцены правый фланг играет за левый.
const twin=[0,4,3,2,1,8,7,6,5,10,9];
const names=['pass','passOk','passKept','wallOk','shot','feint','won','foul','save','hold','parry','airWon'];
// Развязка эпизода в пользу игрока и ошибки. Остальное сообщаем без оценки.
const gains=['stop','won','ours','break','high'];
const faults=['loss','foul','conceded','late','offside','target'];

// Медали сравнимы, пока соперник один и тот же. На тренировке он всегда
// уровня из data/drills.json. Помощь в ударах и пасах остаётся своей.
function setLevel(id) {
  const shot=CONFIG.shot.assist,pass=CONFIG.ai.humanPass.assist,own=[shot.level,pass.level];
  applyDifficulty(id);
  [shot.level,pass.level]=own;
}

export class Drill {
  // Счётчики матча на этом такте и на прошлом. Два объекта меняются местами.
  now={};
  seen={};
  // hooks: cut — сцена сменилась, говорим камере; event, done — экрану.
  constructor(match,spec,rules,hooks={}) {
    this.m=match;
    this.spec=spec;
    this.rules=rules;
    this.hooks=hooks;
    this.restart();
  }

  get own() {return this.m.humanTeam;}
  get foe() {return this.m.otherTeam(this.own);}
  get idx() {return this.m.teams.indexOf(this.own);}

  // Выход из тренировки возвращает выбранную сложность матча.
  release() {
    if(this.level && currentLevel()?.id===this.rules.level)setLevel(this.level);
    this.level=null;
  }

  restart() {
    const {m,spec}=this,ours=this.idx;
    // Сложность могли сменить и на паузе, поэтому сверяем каждую попытку.
    const level=currentLevel()?.id;
    if(level && level!==this.rules.level){this.level=level;setLevel(this.rules.level);}
    this.facts=Object.fromEntries(facts.map(k=>[k,0]));
    this.left=spec.time;
    this.spent=this.turn=this.settle=0;
    this.result=this.note=this.ended=null;
    // Нулевые часы возвращают обе команды в полном составе, как новый матч.
    m.clock=0;
    m.kickoff(ours);
    for(const box of [m.hud.lineups,m.hud.matchcard,m.hud.flash,m.hud.card])box?.classList.remove('show');
    const score=spec.score||[0,0];
    m.score=ours?[score[1],score[0]]:[...score];
    this.gap=score[0]-score[1];
    this.medal=rank(spec,this.sum());
    this.place();
    this.waiting=true;
  }

  // Кто остаётся на поле. Остальных команда считает удалёнными, поэтому
  // тренер, радар и повтор обходятся без особых правил.
  field(scene) {
    const m=this.m;
    for(const [team,list,off] of [[this.own,scene?.home,scene?.off?.[0]],[this.foe,scene?.away,scene?.off?.[1]]]) {
      const on=scene && !scene.full?new Set([0,...list.map(q=>q[0])]):null;
      for(const p of team.roster) {
        p.sentOff=on?!on.has(p.homeIdx):!!off?.includes(p.homeIdx);
        p.sentAt=p.sentOff?0:Infinity;
        p.group.visible=!p.sentOff;
      }
      const here=p=>p && !p.sentOff;
      team.players=team.roster.filter(here);
      // Вдесятером команда перестраивается, как в матче, и носит на табло
      // красную метку. В «Школе» каждый остаётся на своём месте, иначе
      // нападающих отправят закрывать защиту.
      if(!on) {
        rebuildTeam(team);
        if(off?.length)(team===m.teams[0]?m.hud.home:m.hud.away).dataset.out=off.length;
      } else {
        team.backs=team.backs.filter(here);
        team.attackers=team.attackers.filter(here);
        team.fullbacks=team.fullbacks.map(p=>here(p)?p:null);
      }
    }
    m._all=m.roster.filter(p=>!p.sentOff);
  }

  // Сцена очередной попытки. Координаты в данных идут по ходу атаки игрока:
  // x вперёд, z к ближней бровке. Чётные попытки зеркальны.
  scene() {
    const list=this.spec.scenes,flip=this.turn%2 && !this.spec.once?-1:1;
    const s=list[Math.floor(this.turn/2)%list.length];
    if(flip>0)return s;
    const turn=q=>[twin[q[0]],q[1],-q[2],q[3]==null?null:-q[3]];
    return {...s,home:s.home.map(turn),away:s.away.map(turn),ball:[s.ball[0],-s.ball[1]],
      with:[s.with[0],twin[s.with[1]]],control:s.control==null?null:twin[s.control],
      fly:s.fly && [s.fly[0],s.fly[1],-s.fly[2]]};
  }

  place() {
    const {m,spec}=this,s=this.scene(),k=this.own.side;
    // Общая расстановка ставит пару на розыгрыш, для неё нужны все.
    this.field(null);
    m.clock=spec.minute*60;
    m.fixture.period=spec.minute<45?1:2;
    m.kickoff(this.idx);
    m.goals.reset();
    this.field(s);
    const owner=(s.with[0]==='home'?this.own:this.foe).roster[s.with[1]];
    m._placeBall(s.ball[0]*k,s.ball[1]*k);
    for(const team of m.teams) {
      team.attacking=team===owner.team;
      team.defLineX=team.defLineTarget(m.ball);
    }
    const stand=(p,x,z,deg)=>{
      const a=(deg ?? (p.team===this.own?0:180))*Math.PI/180;
      p.reset(x*k,z*k,Math.atan2(Math.cos(a)*k,Math.sin(a)*k));
      p.fitness.reset();
      // К концу матча команда может подойти уставшей.
      p.fitness.condition=spec.legs?.[p.team===this.own?0:1]??1;
      p.fitness.refresh();
    };
    for(const [team,list,goal] of [[this.own,s.home,-50.5],[this.foe,s.away,50.5]]) {
      const set=new Map(list.map(q=>[q[0],q]));
      for(const p of team.players) {
        const q=set.get(p.homeIdx) || (p.isKeeper && [0,goal,0]);
        if(q)stand(p,q[1],q[2],q[3]);
        else {
          const h=team.homeTarget(p,m.ball);
          stand(p,h.x*k,h.z*k);
        }
      }
    }
    for(const action of [m.input.shot,m.input.through,m.input.pass]) action.cancel();
    m.input.cancelCross();
    m.input.consumeSwipe();
    m.state='play';
    m.opening=5;
    m.possession=owner.team;
    m.contact(owner);
    m.toucher=owner;
    owner.isToucher=true;
    m.setControlled(owner.team===this.own && !owner.isKeeper?owner:this.own.roster[s.control],0);
    if(s.fly)m.ball.vel.set(s.fly[0]*k,s.fly[1],s.fly[2]*k);
    if(s.restart) {
      const team=s.restart[1]==='home'?this.own:this.foe;
      m.beginRestart(s.restart[0],team,m.ball.mesh.position.x,m.ball.mesh.position.z);
      // Стенка и подача готовы сразу, без паузы между свистком и установкой мяча.
      m.restart.t=CONFIG.restart.outDelay;
      if(m.restart.direct)m.updateFreeKick(m.restart);
    }
    this.start=owner;
    this.look();
    this.look();
    this.ended=this.last=this.whistle=null;
    this.age=this.lost=this.kept=0;
    this.pass=this.shot=this.kicked=null;
    this.ahead=this.caught=this.took=false;
    this.height=0;
    this.trick=-Infinity;
    this.serve=s.restart?m.restart:null;
    this.hooks.cut?.();
  }

  look() {
    const {stats,fixture}=this.m,i=this.idx,now=this.seen;
    this.seen=this.now;
    this.now=now;
    for(const k of names)now[k]=stats[k][i];
    now.target=now.faced=0;
    for(const q of fixture.shots)
      if(q.result==='saved' || q.result==='goal')now[q.team===i?'target':'faced']++;
  }
  up(key) {return this.now[key]>this.seen[key];}

  // Матч стоит, пока игрок читает задание. Первое действие его запускает и
  // само не пропадает.
  hold(dt) {
    if(this.result)return true;
    const {m}=this,i=m.input;
    if(this.waiting) {
      if(Math.hypot(i.move.x,i.move.z)>.3 || i.strikeCommitted || i.sprint || i.feintHeld || i.hasSwipe || i.touch?.action) {
        this.waiting=false;
      } else if(this.serve) {
        // К подаче все успевают встать по местам, пока игрок читает. Чужая
        // без него не начнётся.
        if(this.serve.team!==this.own)this.serve.t=Math.min(this.serve.t,CONFIG.restart.outDelay);
        return false;
      }
    } else if(this.settle>0)this.settle-=dt;
    if(!this.waiting && this.settle<=0)return false;
    m.officials.wait(dt);
    for(const p of m._all)p.aiUpdate(dt,{x:0,z:0});
    return true;
  }

  // Минуты на табло идут от начала эпизода до его конца при любой
  // выбранной длине тайма. Пока мяч вне игры, они стоят, иначе счёт можно
  // было бы удержать, не вводя аут. В «Школе» часов нет.
  clock(dt) {
    const {minute,until,time}=this.spec;
    if(until && this.m.state==='play' && !this.result)this.m.clock+=dt*(until-minute)*60/time;
    return false;
  }

  step(dt) {
    if(this.result || this.waiting)return;
    const {m,spec,rules}=this;
    if(this.serve) {
      if(m.restart===this.serve)return;
      this.serve=null;
      this.kicked=m.shotBy;
    }
    // Забег к трибуне, возврат к центру и сцена с карточкой времени эпизода
    // не съедают.
    if(!this.ended && (m.inCut || m.state!=='play' && m.state!=='restart'))return;
    // В «Школе» часы не ждут и между попытками, поэтому упражнение всегда
    // длится столько, сколько обещано. В эпизоде они идут вместе с табло.
    if(this.ended || !spec.once || m.state==='play')this.spent+=dt;
    this.left=Math.max(0,spec.time-this.spent);
    if(this.settle>0)return;
    if(this.ended) {
      // До новой попытки мяч остаётся там, куда укатился. Стенку и подачу
      // вчетвером не расставить.
      if(m.restart && !spec.once)m.restart.t=0;
      this.rest-=dt;
      if(this.rest<=0) {
        if(spec.once || this.left<=0)this.finish();
        else {
          this.turn++;
          this.place();
          this.settle=rules.settle;
        }
      }
      return;
    }
    this.age+=dt;
    this.watch(dt);
    // Начатую передачу или удар не обрываем свистком.
    const slack=m.shotBy || this.own._passWait?rules.grace:0;
    if(this.last)this.close(this.last);
    else if(spec.limit && this.age>=spec.limit+slack)this.close('late');
    else if(this.spent>=spec.time+slack)this.close('time');
  }

  watch(dt) {
    const {m,own,foe}=this,{once,end}=this.spec,k=own.side,b=m.ball.mesh.position;
    this.look();

    if(this.up('feint'))this.trick=this.age;
    // Линия защиты в момент передачи. За ней приём считается выходом, даже
    // если мяч подобрал не тот, кому отдавали.
    if(this.up('pass')) {
      let line=-Infinity;
      for(const q of foe.players)if(!q.isKeeper)line=Math.max(line,q.group.position.x*k);
      this.pass={line,space:own.receiveSpace};
    }
    if(this.up('passOk')) {
      this.event('pass');
      if(this.up('wallOk'))this.event('wall');
    }
    if(this.up('passKept') && this.pass?.space && b.x*k>this.pass.line+.3)this.event('through');

    if(this.up('shot'))this.strike();
    this.height=b.y;
    if(this.up('airWon'))this.event('head');
    if(this.up('target')) {
      this.event('target');
      if(this.shot?.air)this.event('airTarget');
    }
    if(this.up('faced'))this.event('faced');
    if(this.up('foul'))this.event('foul');
    const held=!!own.keeper.ai?.holding;
    if(this.up('save') || this.up('hold') || this.up('parry') || held && !this.caught) {
      // Сам вратарь спасает у линии. Далеко от ворот он снимает мяч, только
      // когда его вовремя позвали.
      this.saved=own.keeper.group.position.x*k+CONFIG.field.length/2>this.rules.claim?['claim','stop']:['stop'];
      for(const name of this.saved)this.event(name);
    }
    this.caught=held;

    if(this.start.team===foe) {
      const taken=m.possession===own && m.toucher?.team===own;
      // Владение иногда меняется раньше касания, счётчик матча такой отбор
      // пропускает. Тогда верим мячу, который остался в ногах.
      this.kept=taken && !m.toucher.isKeeper?this.kept+dt:0;
      if(m.possession===foe)this.took=false;
      if(!this.took && m.state==='play' && (this.up('won') || this.kept>this.rules.lost)) {
        this.took=true;
        this.event('won');
      }
      // Отбор на чужой трети и быстрая атака: мяч у нас и уже за центром.
      if(taken && !this.facts.high && b.x*k>CONFIG.field.length/6)this.event('high');
      if(taken && !this.facts.break && b.x*k>0)this.event('break');
    } else {
      // Потеря — когда мяч уже под контролем соперника, а не мимо его ног.
      // В эпизоде даём время отнять его обратно.
      const limit=once?this.rules.turnover:this.rules.lost,before=this.lost;
      this.lost=m.possession===foe?before+dt:0;
      if(before<=limit && this.lost>limit)this.event('loss');
      this.beaten(k);
    }
    if(m.restart && m.restart!==this.whistle) {
      if(!once) {
        m.restart.victim=null;
        m.book.pending.length=0;
      }
      // Свой стандарт в эпизоде — продолжение атаки, в «Школе» попытка
      // начинается заново.
      const {type,team,direct}=m.restart,mine=team===own;
      if(type==='offside' && !mine && end.includes('out'))this.last??='offside';
      else if(!once && direct && mine)this.last??='fouled';
      else this.event(once && mine?'ours':'out');
    }
    this.whistle=m.restart;
  }

  // Чем бьют: с лёта считается мяч, пришедший по воздуху от партнёра.
  strike() {
    const by=this.m.shotBy,log=this.m.touchLog;
    const high=by?.lastStrikeStyle==='header' || this.height>.42;
    this.shot={air:high && log.length>1 && log[log.length-2].p.team===this.own};
    this.event('shot');
    if(this.shot.air)this.event('air');
  }

  // Защитник пройден, когда он остался за спиной, а мяч ещё у нас.
  beaten(k) {
    const p=this.m.toucher;
    if(!p || p.team!==this.own || p.isKeeper)return;
    const x=p.group.position.x*k;
    if(this.foe.players.some(q=>!q.isKeeper && q.group.position.x*k>x-this.rules.past)){this.ahead=true;return;}
    if(!this.ahead)return;
    this.ahead=false;
    if(this.age-this.trick<this.rules.trick)this.event('skill');
    this.event('beat');
  }

  // В «Школе» мяч остаётся в сетке до следующей попытки. В эпизоде гол
  // обычный, с забегом и реакцией трибун.
  goal() {
    const {m,spec,ended}=this,b=m.ball.mesh.position,ours=Math.sign(b.x)===this.own.side;
    m.fixture.result(ours?this.idx:1-this.idx,'goal');
    this.look();
    // Гол после развязки. В эпизоде итог обязан совпасть с табло. В «Школе»
    // пересматриваем сейв: отбитый мяч всё же закатился.
    const late=ended && !this.result && (spec.once || ended==='target' || ended==='stop' && !ours);
    if(late)this.ended=null;
    if(!this.ended && !this.result) {
      if(this.up('shot'))this.strike();
      if(ours) {
        if(this.kicked && m.shotBy===this.kicked)this.event('direct');
        if(Math.abs(b.z)>CONFIG.goal.width/2-this.rules.corner)this.event('corner');
        if(this.shot?.air)this.event('airGoal');
        this.event('goal');
        if(this.up('target')) {
          this.event('target');
          if(this.shot?.air)this.event('airTarget');
        }
      } else {
        if(ended==='stop')for(const name of this.saved) {
          this.facts[name]--;
          this.facts.points-=spec.points?.[name]||0;
        }
        this.event('conceded');
        if(this.up('faced'))this.event('faced');
      }
      // Гол заканчивает попытку в «Школе» и там, где эпизод ради него и
      // затеян. Иначе играем дальше, с центра.
      if(this.last || late || !spec.once)this.close(ours?'goal':'conceded');
    }
    if(spec.once)return false;
    playWhistle('goal');
    if(ours)crowdCheer(this.rules.cheer);
    return true;
  }

  event(name) {
    if(this.ended)return;
    const {once,end,points}=this.spec,add=points?.[name]||0,before=this.medal;
    this.facts[name]++;
    this.facts.points+=add;
    this.medal=rank(this.spec,this.sum());
    const rose=this.medal>before;
    // В эпизоде свисток и титры уже всё сказали, о голе тоже. Добавляем
    // только развязку и новую медаль.
    if(!once || name!=='goal' && name!=='conceded' && (end.includes(name) || rose))this.tell(name,add,rose);
    if(end.includes(name))this.last??=name;
  }

  // За один такт бывает несколько событий: гол в угол и сам гол. Говорим о
  // самом точном, оно приходит первым, а очки складываем.
  tell(name,add=0,rose=false) {
    const good=add>0 || rose || name==='goal' || this.spec.once && gains.includes(name);
    const mood=good?'good':faults.includes(name) || name==='out' && this.start.team===this.own?'bad':'';
    const list=[].concat(this.spec.say[name]||''),text=list[(this.facts[name]||0)%list.length];
    if(this.note?.at===this.spent) {
      this.note.add+=add;
      this.note.text||=text;
      if(good)this.note.mood=mood;
    } else if(text || add)this.note={name,add,mood,text,at:this.spent};
    else return;
    this.hooks.event?.(this.note);
  }

  close(name) {
    if(this.ended)return;
    this.ended=name;
    this.last=null;
    this.stop=this.spent;
    const R=this.rules;
    // По свистку итог сразу. Иначе мяч живёт дальше, а его уже не считают.
    this.rest=name==='time'?0:!this.spec.once?R.pause:name==='goal'||name==='conceded'?R.goalTail:R.tail;
    if(!this.spec.end.includes(name))this.tell(name);
  }

  // Факты вместе с тем, что видно только в конце.
  sum() {
    const f=this.facts;
    return {...f,time:this.ended?this.stop:this.spent,diff:this.gap+f.goal-f.conceded};
  }

  finish() {
    const f=this.sum(),medal=this.medal=rank(this.spec,f);
    this.result={id:this.spec.id,medal,points:f.points,facts:f};
    playWhistle('end');
    if(medal)crowdApplause(.4+.2*medal,'end');
    else crowdGasp(.4,'miss');
    this.hooks.done?.(this.result);
  }
}
