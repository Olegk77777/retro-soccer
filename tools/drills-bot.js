// Ученик для тренировки. Играет только клавишами через обычный Input, с
// задержкой решения и промахами, как человек. По нему подбираем пороги
// медалей и проверяем, что каждое упражнение можно выполнить.
// На обложке после загрузки игроков:
// await (await import('./tools/drills-bot.js')).playDrill(DBG,'feet',{seed:38,level:1})
// Уровни: 0 — первый запуск, 1 — разобрался с кнопками, 2 — хороший игрок.
import {matchRandom,sequence} from '../src/match-random.js';
import {Drill} from '../src/drills.js';
import {loadDrills} from '../src/drill-rules.js';

const dt=1/60;
const arrows=['ArrowRight','ArrowDown','ArrowLeft','ArrowUp'];
// Задержка решения, доля промаха по длине нажатия и по направлению.
const skill=[{slow:2.3,late:.32,force:.4,stray:.24},{slow:1.35,late:.12,force:.2,stray:.09},{slow:.75,late:.02,force:.09,stray:.02}];

// Держим набор клавиш, лишние отпускаем. Нажатие с заданной длиной само
// отпускается в срок.
class Keys {
  down=new Map();
  time=0;
  press(code,hold=Infinity) {
    if(!this.down.has(code))window.dispatchEvent(new KeyboardEvent('keydown',{code}));
    this.down.set(code,this.time+hold);
  }
  free(code) {
    if(this.down.delete(code))window.dispatchEvent(new KeyboardEvent('keyup',{code}));
  }
  // Восемь направлений стрелок, как под пальцами.
  steer(x,z) {
    const want=new Set();
    if(Math.hypot(x,z)>.05){
      const a=Math.round(Math.atan2(z,x)/(Math.PI/4));
      const dx=Math.round(Math.cos(a*Math.PI/4)*1.2),dz=Math.round(Math.sin(a*Math.PI/4)*1.2);
      if(dx)want.add(dx>0?arrows[0]:arrows[2]);
      if(dz)want.add(dz>0?arrows[1]:arrows[3]);
    }
    for(const c of arrows)if(want.has(c))this.press(c);else this.free(c);
  }
  tick() {
    this.time+=dt;
    for(const [code,end] of this.down)if(this.time>=end)this.free(code);
  }
  clear() {for(const code of [...this.down.keys()])this.free(code);}
}

const at=p=>p.group.position;
const far=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);

class Pupil {
  constructor(m,keys,seed,level) {
    this.m=m;this.keys=keys;this.q=skill[level];this.level=level;
    this.rnd=sequence(seed*7+level*101+1);
  }
  // Что видно на поле сейчас.
  see() {
    const {m}=this,p=m.controlled,own=m.humanTeam,foe=m.otherTeam(own),k=own.side,b=m.ball.mesh.position;
    const rivals=foe.players.filter(q=>!q.isKeeper),mates=own.players.filter(q=>q!==p && !q.isKeeper);
    return {m,p,own,foe,k,b,rivals,mates,goal:k*52.5,ours:m.possession===own,
      mine:!!p && b.y<.8 && (m.toucher===p || m.lastTouch===p && far(at(p),b)<1.5),
      near:p?Math.min(99,...rivals.map(q=>far(at(q),at(p)))):99};
  }
  *wait(t) {for(let n=t/dt;n>0;n--)yield;}
  *until(test,limit=6) {for(let n=limit/dt;n>0 && !test(this.see());n--)yield;}
  // Решение принимается не сразу.
  think(t=.18) {return this.wait((t*(.7+.6*this.rnd()))*this.q.slow+this.q.late);}
  // Нажатие нужной длины с человеческой ошибкой.
  *hit(code,t) {
    const hold=Math.max(.035,t*(1+(this.rnd()*2-1)*this.q.force));
    this.keys.press(code,hold);
    yield* this.wait(hold+.05);
  }
  aim(x,z) {
    const turn=this.rnd()<this.q.stray?(this.rnd()<.5?-1:1)*Math.PI/4:0;
    this.keys.steer(x*Math.cos(turn)-z*Math.sin(turn),x*Math.sin(turn)+z*Math.cos(turn));
  }
  toward(p,q) {this.aim(q.x-at(p).x,q.z-at(p).z);}
  // Свободна ли линия передачи: ближайший соперник к отрезку.
  gap(a,c,rivals) {
    const dx=c.x-a.x,dz=c.z-a.z,l=Math.hypot(dx,dz)||1;
    let best=99;
    for(const q of rivals){
      const o=at(q),t=Math.max(0,Math.min(l,((o.x-a.x)*dx+(o.z-a.z)*dz)/l));
      best=Math.min(best,Math.hypot(a.x+dx/l*t-o.x,a.z+dz/l*t-o.z)-t*.06);
    }
    return best;
  }

  *feet() {
    while(true){
      yield* this.until(v=>v.mine);
      yield* this.think();
      const v=this.see();
      if(!v.mine)continue;
      yield* this.pass(v,q=>-Math.abs(q.d-12)*.12);
    }
  }
  // Пас низом самому свободному.
  *pass(v,taste) {
    const list=v.mates.map(q=>({q,d:far(at(q),at(v.p)),g:Math.min(5,this.gap(at(v.p),at(q),v.rivals))})).filter(e=>e.d>4 && e.d<30);
    list.sort((a,b)=>b.g+taste(b)-a.g-taste(a));
    const to=list[0];
    if(!to){yield;return null;}
    this.toward(v.p,at(to.q));
    yield* this.hit('KeyS',.07+to.d*.009);
    this.keys.steer(0,0);
    yield* this.wait(.15);
    return to.q;
  }
  // Сначала отправить партнёра, дождаться его рывка и только потом отдать.
  *through() {
    while(true){
      yield* this.until(v=>v.mine);
      this.keys.steer(this.see().k*.6,0);
      yield* this.think(.12);
      let v=this.see();
      if(!v.mine)continue;
      this.keys.press('KeyR',.05);
      const runs=q=>v.k*q.vel.x>2.2;
      yield* this.until(w=>w.mates.some(runs),1.4);
      yield* this.think(.08);
      v=this.see();
      const to=v.mates.filter(runs).sort((a,b)=>v.k*(b.vel.x-a.vel.x))[0];
      if(!v.mine || !to){yield* this.wait(.1);continue;}
      this.aim(at(to).x+v.k*9-at(v.p).x,at(to).z-at(v.p).z);
      yield* this.hit('KeyW',.2);
      yield* this.wait(.15);
      this.keys.steer(0,0);
      yield* this.wait(.6);
    }
  }
  *wall() {
    while(true){
      yield* this.until(v=>v.mine);
      yield* this.think();
      let v=this.see();
      if(!v.mine)continue;
      const from=v.p;
      const to=v.mates.filter(q=>v.k*(at(q).x-at(v.p).x)>2).sort((a,b)=>far(at(a),at(v.p))-far(at(b),at(v.p)))[0];
      if(!to){yield;continue;}
      this.keys.press('KeyQ',.4);
      this.toward(v.p,at(to));
      yield* this.wait(.05);
      yield* this.hit('KeyS',.13);
      yield* this.wait(.1);
      this.keys.steer(0,0);
      yield* this.until(q=>q.m.controlled===to && far(at(to),q.b)<3.2,1.6);
      v=this.see();
      if(v.p!==to)continue;
      this.aim(at(from).x+v.k*6-at(to).x,at(from).z-at(to).z);
      yield* this.hit('KeyW',.12);
      yield* this.wait(.2);
      this.keys.steer(0,0);
      yield* this.wait(.8);
    }
  }
  *volley() {
    while(true){
      yield* this.until(v=>v.mine);
      let v=this.see();
      this.keys.steer(v.k,0);
      yield* this.think(.3);
      v=this.see();
      if(!v.mine)continue;
      const from=v.p;
      this.aim(v.goal-v.k*10-at(v.p).x,-at(v.p).z);
      yield* this.hit('KeyA',.2);
      yield* this.until(q=>q.m.lastTouch===from && q.b.y>.7,1.4);
      this.keys.steer(0,0);
      yield* this.volleyHit(from);
    }
  }
  // Замкнуть подачу: держать УДАР, пока мяч летит, и выбрать угол.
  *volleyHit(from) {
    yield* this.think(.3);
    this.keys.press('KeyD',1.2);
    this.aim(this.see().k*.3,this.rnd()<.5?-1:1);
    yield* this.until(q=>q.b.y<.4 || q.m.lastTouch!==from,2.4);
    this.keys.free('KeyD');
    this.keys.steer(0,0);
    yield* this.wait(.3);
  }
  *dribble() {
    while(true){
      yield* this.until(v=>v.mine);
      let v=this.see();
      const d=v.rivals.filter(q=>v.k*(at(q).x-at(v.p).x)>-1).sort((a,b)=>far(at(a),at(v.p))-far(at(b),at(v.p)))[0];
      if(!d){this.keys.steer(v.k,0);yield;continue;}
      this.toward(v.p,at(d));
      yield* this.until(q=>far(at(d),at(q.p))<4.6+.5*(this.rnd()-.5) || !q.mine,3);
      yield* this.think(.1);
      v=this.see();
      if(!v.mine){yield;continue;}
      const side=at(d).z>at(v.p).z?-1:1;
      if(this.rnd()<.75){
        this.aim(v.k*(this.rnd()<.5?1:0),side);
        yield* this.hit('ShiftLeft',.07);
        yield* this.wait(.15);
      }
      this.keys.steer(v.k,side*.9);
      yield* this.wait(.35);
      this.keys.steer(v.k,0);
      this.keys.press('KeyE',.7);
      yield* this.wait(.7);
    }
  }
  *corners() {
    while(true){
      yield* this.until(v=>v.mine);
      yield* this.think();
      const v=this.see();
      if(!v.mine)continue;
      yield* this.shoot(v);
      yield* this.wait(.5);
    }
  }
  // Удар в дальний от вратаря угол. Стрелки дают восемь направлений.
  *shoot(v) {
    const side=at(v.foe.keeper).z>0?-1:1;
    this.aim(Math.abs(v.goal-at(v.p).x)*v.k,(side*3.1-at(v.p).z)*2.1);
    yield* this.hit('KeyD',.3);
    yield* this.wait(.2);
    this.keys.steer(0,0);
  }
  *tackle() {
    while(true){
      yield* this.defend(this.see());
      yield* this.wait(.05);
    }
  }
  // Встать между мячом и воротами, подойти вплотную и сыграть ногой.
  *defend(v) {
    const o=v.m.toucher?.team===v.foe?v.m.toucher:v.m.lastTouch?.team===v.foe?v.m.lastTouch:null;
    if(!v.p || !o){if(v.p)this.keys.steer(v.b.x-at(v.p).x,v.b.z-at(v.p).z);return;}
    const d=far(at(o),at(v.p));
    if(d>3.6){
      this.keys.steer(at(o).x-v.k*1.6+o.vel.x*.35-at(v.p).x,at(o).z+o.vel.z*.35-at(v.p).z);
      if(d>7)this.keys.press('KeyE');else this.keys.free('KeyE');
      return;
    }
    this.keys.free('KeyE');
    this.toward(v.p,v.b);
    if(far(at(v.p),v.b)<1.75){
      yield* this.think(.04);
      yield* this.hit('KeyD',.05);
      yield* this.wait(.3);
    }
  }
  *keeper() {
    const from=22+5*this.rnd();
    while(true){
      const v=this.see();
      if(!v.ours && Math.abs(-v.goal-v.b.x)<from){
        yield* this.think(.12);
        this.keys.press('KeyW');
      } else if(v.ours)this.keys.free('KeyW');
      if(v.p)this.keys.steer(v.b.x-at(v.p).x,v.b.z-at(v.p).z);
      yield* this.wait(.08);
    }
  }

  // Обычная игра для эпизодов: вперёд с мячом, пас под давлением, удар
  // с хорошей позиции, отбор без мяча.
  *play() {
    while(true){
      const v=this.see();
      if(v.m.restart){yield* this.serve(v);continue;}
      if(!v.ours){yield* this.defend(v);yield* this.wait(.05);continue;}
      this.keys.free('KeyE');
      if(!v.mine){if(v.p)this.keys.steer(v.b.x-at(v.p).x,v.b.z-at(v.p).z);yield* this.wait(.08);continue;}
      const left=v.k*(v.goal-at(v.p).x),wide=Math.abs(at(v.p).z);
      yield* this.think(.12);
      const w=this.see();
      if(!w.mine)continue;
      if(left<21-this.level && wide<13){yield* this.shoot(w);yield* this.wait(.4);continue;}
      if(left<18 && wide>=13){
        const from=w.p;
        this.aim(w.goal-w.k*9-at(w.p).x,-at(w.p).z);
        yield* this.hit('KeyA',.2);
        yield* this.until(q=>q.b.y>.7 || q.m.lastTouch!==from,1);
        if(this.see().b.y>.7)yield* this.volleyHit(from);
        continue;
      }
      if(w.near<4.2){
        const run=w.mates.filter(q=>w.k*(at(q).x-at(w.p).x)>6 && w.k*q.vel.x>4);
        if(run.length && this.rnd()<.35){
          const q=run[0];
          this.aim(at(q).x+w.k*6-at(w.p).x,at(q).z-at(w.p).z);
          yield* this.hit('KeyW',.13);
          yield* this.wait(.2);
        } else yield* this.pass(w,e=>w.k*(at(e.q).x-at(w.p).x)*.09);
        continue;
      }
      this.keys.steer(w.k,wide>14?-Math.sign(at(w.p).z)*.8:0);
      if(w.near>8)this.keys.press('KeyE',.4);
      yield* this.wait(.2);
    }
  }
  // Стандарт в нашу пользу. Чужой пережидаем у своего игрока.
  *serve(v) {
    const r=v.m.restart;
    this.keys.free('KeyE');
    if(r.team!==v.own || r.phase!=='ready'){this.keys.steer(0,0);yield* this.wait(.1);return;}
    yield* this.think(.5);
    const kick=r.type==='free' || r.type==='penalty';
    if(kick){
      this.keys.steer(0,this.rnd()<.5?-1:1);
      yield* this.wait(.1);
      yield* this.hit('KeyD',.38);
    } else if(r.type==='corner'){
      yield* this.hit('KeyA',.3);
      const from=r.taker;
      yield* this.until(q=>!q.m.restart,1.5);
      yield* this.until(q=>q.b.y>.7,1);
      yield* this.volleyHit(from);
    } else yield* this.hit('KeyS',.2);
    yield* this.wait(.3);
    this.keys.steer(0,0);
  }
}

export async function playDrill({match:m,input,ball,goals},id,{seed=38,level=1,trace=null,patch=null}={}) {
  const book=await loadDrills(),spec={...book.drills.find(d=>d.id===id),...patch};
  const rng=matchRandom.next,quiet=input.suspended,keys=new Keys();
  matchRandom.next=sequence(seed);
  input.clear();
  input.suspended=false;
  const log=[];
  try {
    if(m.watching)m.chooseTeam(0);
    const pupil=new Pupil(m,keys,seed,level);
    let mind;
    const drill=m.drill=new Drill(m,spec,book.rules,{
      cut(){mind=null;keys.clear();},
      event:n=>{
        const t=Math.round((drill?.spent||0)*10)/10;
        if(log.at(-1)?.startsWith(t+' '))log.pop();
        log.push(t+' '+n.name+(n.add?' +'+n.add:''));
      },
    });
    keys.press('ArrowRight',.05);
    for(let n=0;n<60*(spec.time*2+40) && !drill.result;n++) {
      keys.tick();
      if(!drill.ended && !drill.waiting && drill.settle<=0){
        mind??=pupil[id]?.() ?? pupil.play();
        mind.next();
      }
      input.update(dt);
      m.update(dt);
      if(m.state!=='replay' && m.state!=='celebration' && !m.interval && !m.inCut) {
        const event=ball.update(dt);
        goals.update(dt,m.allPlayers);
        if(event==='goal')m.onGoal();
      }
      drill.step(dt);
      trace?.(m,drill,n);
      if(n%240===239)await new Promise(r=>setTimeout(r));
    }
    const facts=Object.fromEntries(Object.entries(drill.sum()).filter(([,v])=>v).map(([k,v])=>[k,Math.round(v*10)/10]));
    return {id,seed,level,medal:drill.result?.medal,points:drill.result?.points,tries:drill.turn+1,facts,log};
  } finally {
    keys.clear();
    input.clear();
    input.suspended=quiet;
    matchRandom.next=rng;
  }
}
