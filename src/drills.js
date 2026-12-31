// Тренировка идёт на обычном поле. Упражнение ставит сцену, дальше играет
// матч, а отсюда мы только читаем случившееся: приём, удар, отбор, свисток.
// Нажатия не проверяем, поэтому засчитывается любой способ добиться цели.
// Условия, пороги, расстановка и тексты лежат в data/drills.json.
import { CONFIG } from './config.js';
import { rebuildTeam } from './roles.js';
import { facts,rank } from './drill-rules.js';
import { playWhistle, crowdCheer, crowdGasp, crowdApplause } from './sfx.js';

// При отражении сцены правый фланг играет за левый.
const twin=[0,4,3,2,1,8,7,6,5,10,9];
const names=['pass','passOk','wallOk','shot','feint','won','foul','save','hold','parry','airWon'];

export class Drill {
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
  get medal() {return rank(this.spec,this.sum());}

  restart() {
    const {m,spec}=this,ours=this.idx;
    this.facts=Object.fromEntries(facts.map(k=>[k,0]));
    this.left=spec.time;
    this.spent=this.turn=this.settle=0;
    this.result=this.note=null;
    // Нулевые часы возвращают обе команды в полном составе, как новый матч.
    m.clock=0;
    m.kickoff(ours);
    for(const box of [m.hud.lineups,m.hud.matchcard,m.hud.flash,m.hud.card])box?.classList.remove('show');
    const score=spec.score||[0,0];
    m.score=ours?[score[1],score[0]]:[...score];
    this.gap=score[0]-score[1];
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
      // Вдесятером команда перестраивается, как в матче. В «Школе» каждый
      // остаётся на своём месте, иначе нападающих отправят закрывать защиту.
      if(!on)rebuildTeam(team);
      else {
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
    for(const action of [m.input.shot,m.input.through,m.input.pass]) {
      action.cancel();
      action.defending=false;
    }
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
    this.seen=this.read();
    this.ended=this.last=this.whistle=null;
    this.age=this.lost=0;
    this.pass=this.shot=this.kicked=null;
    this.ahead=this.caught=false;
    this.height=0;
    this.trick=-Infinity;
    this.serve=s.restart?m.restart:null;
    this.hooks.cut?.();
  }

  read() {
    const s=this.m.stats,i=this.idx,data={};
    for(const k of names) {data[k]=s[k][i];data['_'+k]=s[k][1-i];}
    const shots=this.m.fixture.shots,good=q=>q.result==='saved'||q.result==='goal';
    data.target=shots.filter(q=>q.team===i && good(q)).length;
    data._target=shots.filter(q=>q.team!==i && good(q)).length;
    return data;
  }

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
  // выбранной длине тайма. В «Школе» часы стоят.
  clock(dt) {
    const {minute,until}=this.spec;
    if(until && !this.serve && !this.result)this.m.clock+=dt*(until-minute)*60/this.spec.time;
    return false;
  }

  step(dt) {
    if(this.result || this.waiting)return;
    if(this.serve) {
      if(this.m.restart===this.serve)return;
      this.serve=null;
      this.kicked=this.m.shotBy;
    }
    // Забег к трибуне и возврат к центру времени эпизода не съедают.
    if(!this.ended && this.m.state!=='play' && this.m.state!=='restart')return;
    // Часы не ждут и между попытками, поэтому упражнение всегда длится
    // столько, сколько обещано.
    this.spent+=dt;
    this.left=Math.max(0,this.spec.time-this.spent);
    if(this.settle>0)return;
    if(this.ended) {
      // До новой попытки мяч остаётся там, куда укатился. Стенку и подачу
      // вчетвером не расставить.
      if(this.m.restart && !this.spec.once)this.m.restart.t=0;
      this.rest-=dt;
      if(this.rest<=0) {
        if(this.spec.once || this.left<=0)this.finish();
        else {
          this.turn++;
          this.place();
          this.settle=this.rules.settle;
        }
      }
      return;
    }
    this.age+=dt;
    this.watch(dt);
    if(this.last)this.close(this.last);
    else if(this.spec.limit && this.age>=this.spec.limit)this.close('late');
    // Начатую передачу или удар не обрываем свистком.
    else if(this.left<=0 && (!(this.m.shotBy || this.own._passWait) || this.spent>this.spec.time+this.rules.grace))this.close('time');
  }

  watch(dt) {
    const {m,own,foe}=this,k=own.side,b=m.ball.mesh.position;
    const now=this.read(),was=this.seen;
    this.seen=now;
    const up=key=>now[key]>was[key];
    const p=m.lastTouch;

    if(up('feint'))this.trick=this.age;
    // Линия защиты в момент передачи. За ней приём считается выходом.
    if(up('pass')) {
      const backs=foe.players.filter(q=>!q.isKeeper).map(q=>q.group.position.x*k);
      this.pass={from:p,line:Math.max(...backs),space:own.receiveSpace};
    }
    if(up('passOk')) {
      this.event('pass');
      if(up('wallOk'))this.event('wall');
      if(this.pass && this.pass.space && b.x*k>this.pass.line+.3)this.event('through');
    } else if(up('passKept') && this.pass?.space && b.x*k>this.pass.line+.3)this.event('through');

    if(up('shot')) {
      const high=m.shotBy?.lastStrikeStyle==='header' || this.height>.42;
      const first=m.touchLog.length>1 && m.touchLog[m.touchLog.length-2].p.team===own;
      this.shot={air:high && first,header:m.shotBy?.lastStrikeStyle==='header'};
      this.event('shot');
      if(this.shot.air)this.event('air');
    }
    this.height=b.y;
    if(up('airWon'))this.event('head');
    if(up('target')) {
      this.event('target');
      if(this.shot?.air)this.event('airTarget');
    }
    if(up('_target'))this.event('faced');
    if(up('foul'))this.event('foul');
    if(['save','hold','parry'].some(up) || (own.keeper.ai?.holding && !this.caught))this.event('stop');
    this.caught=!!own.keeper.ai?.holding;
    const taken=this.start.team===foe && m.possession===own && m.toucher?.team===own;
    if(up('won') && m.state==='play' && this.start.team===foe)this.event('won');
    if(taken && !this.facts.high && b.x*k>CONFIG.field.length/6)this.event('high');

    // Потеря — когда мяч уже под контролем соперника, а не мимо его ног.
    // В эпизоде даём время отнять его обратно.
    const limit=this.spec.once?this.rules.turnover:this.rules.lost,before=this.lost;
    this.lost=m.possession===foe?before+dt:0;
    if(this.start.team===own && before<=limit && this.lost>limit)this.event('loss');
    this.beaten(k);
    // Быстрая атака после отбора: мяч у нас и уже за средней линией.
    if(taken && !this.facts.break && b.x*k>0)this.event('break');
    if(m.restart && m.restart!==this.whistle) {
      if(!this.spec.once) {
        m.restart.victim=null;
        m.book.pending.length=0;
      }
      // Свой стандарт в эпизоде — продолжение атаки, в «Школе» попытка
      // начинается заново.
      const {type,team,direct}=m.restart,once=this.spec.once,mine=team===own;
      if(type==='offside' && !mine && this.spec.end.includes('out'))this.last??='offside';
      else if(!once && direct && mine)this.last??='fouled';
      else this.event(once && mine?'ours':'out');
    }
    this.whistle=m.restart;
  }

  // Защитник пройден, когда он остался за спиной, а мяч ещё у нас.
  beaten(k) {
    const p=this.m.toucher;
    if(!p || p.team!==this.own || p.isKeeper || this.start.team!==this.own)return;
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
    const m=this.m,b=m.ball.mesh.position,own=this.own;
    const ours=Math.sign(b.x)===own.side;
    // Мяч мог задеть вратаря по пути в сетку. Попытка уже закрыта сейвом,
    // но гол всё равно забит.
    const saved=this.ended==='target';
    if(saved)this.ended=null;
    if(!this.ended && !this.result) {
      if(ours) {
        if(this.kicked && m.shotBy===this.kicked)this.event('direct');
        if(Math.abs(b.z)>CONFIG.goal.width/2-this.rules.corner)this.event('corner');
        if(this.shot?.air) {
          this.event('airGoal');
          if(!saved)this.event('airTarget');
        }
        if(!saved)this.event('target');
        this.event('goal');
      } else this.event('conceded');
      // Гол заканчивает попытку в «Школе» и там, где эпизод ради него и
      // затеян. Иначе играем дальше, с центра.
      if(this.last || !this.spec.once)this.close(this.last||'goal');
    }
    if(this.spec.once)return false;
    m.fixture.result(ours?this.idx:1-this.idx,'goal');
    playWhistle('goal');
    if(ours)crowdCheer(this.rules.cheer);
    return true;
  }

  event(name) {
    if(this.ended)return;
    const add=this.spec.points?.[name]||0,before=this.medal;
    const {once,end}=this.spec;
    this.facts[name]++;
    this.facts.points+=add;
    // В эпизоде свисток и титры уже всё сказали, о голе тоже. Добавляем
    // только развязку и новую медаль.
    if(!once || name!=='goal' && name!=='conceded' && (end.includes(name) || this.medal>before))this.tell(name,add);
    if(end.includes(name))this.last??=name;
  }

  // За один такт бывает несколько событий: гол в угол и сам гол. Говорим о
  // самом точном, оно приходит первым, а очки складываем.
  tell(name,add=0) {
    const text=this.spec.say[name];
    if(this.note?.at===this.spent) {
      this.note.add+=add;
      if(text && !this.note.text)this.note.text=text;
    } else if(text || add) {
      const list=[].concat(text||'');
      this.note={name,add,text:list[this.facts[name]%list.length],at:this.spent};
    } else return;
    this.hooks.event?.(this.note);
  }

  close(name) {
    if(this.ended)return;
    this.ended=name;
    this.last=null;
    this.stop=this.spent;
    const R=this.rules;
    this.rest=!this.spec.once?R.pause:name==='goal'||name==='conceded'?R.goalTail:R.tail;
    if(!this.spec.end.includes(name))this.tell(name);
  }

  // Факты вместе с тем, что видно только в конце.
  sum() {
    const f=this.facts;
    return {...f,time:this.ended?this.stop:this.spent,diff:this.gap+f.goal-f.conceded};
  }

  finish() {
    const f=this.sum(),medal=rank(this.spec,f);
    this.result={id:this.spec.id,medal,points:f.points,facts:f};
    playWhistle('end');
    if(medal)crowdApplause(.4+.2*medal,'end');
    else crowdGasp(.4,'miss');
    this.hooks.done?.(this.result);
  }
}
