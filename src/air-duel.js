// Два полевых игрока на одной подаче. Общий прогноз помогает встать под
// мяч. Право сыграть им появляется только у коснувшейся его головы.
import {matchRandom} from './match-random.js';
import {CONFIG} from './config.js';
import {aerialChoice} from './ai/fieldplayer.js';
import {flightPath} from './ai/steering.js';

const P=CONFIG.player, C=P.aerial.contest;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

export function headerFlight(ball) {
  const b=ball.mesh.position;
  if(b.y<=C.height || ball.vel.y>4.5)return null;
  let px=b.x,py=b.y,pz=b.z,pt=0,spot=null;
  flightPath(ball,(x,y,z,t)=>{
    if(y<=C.height) {
      if(t<C.latest)return true;
      const f=(py-C.height)/(py-y),dx=x-px,dz=z-pz;
      const length=Math.hypot(dx,dz);
      spot={x:px+dx*f,y:C.height,z:pz+dz*f,t:pt+f*(t-pt),fall:(py-y)/(t-pt),
        ux:length ? dx/length : 0,uz:length ? dz/length : 0};
      return true;
    }
    px=x;py=y;pz=z;pt=t;
  },C.watch,1/60);
  return spot && spot.t<=C.watch && spot.t>=C.latest &&
    Math.abs(spot.x)<CONFIG.field.length/2 && Math.abs(spot.z)<CONFIG.field.width/2 ? spot : null;
}

function available(p) {
  return !p.isKeeper && (!p.modelReady || p.steps) && !p.slideRecover && !p.fall && !p.feint && !p.steps?.kick &&
    !(p.downT>0 || p.tackleT>0 || p.diveT>0 || p.kickCooldown>0 || p.jumpT>0 && p.jumpAge>p.jumpDelay);
}

export function contender(p,h) {
  if(!available(p))return null;
  const pos=p.group.position,dx=h.x-pos.x,dz=h.z-pos.z,d=Math.hypot(dx,dz);
  if(d>h.t*P.speed*P.sprintFactor+.55)return null;
  const k=p.ability.duel,load=p.fitness.load;
  const closing=(dx*p.vel.x+dz*p.vel.z)/Math.max(.1,d);
  const speed=P.speed*p.fitness.pace(1);
  // Разгон, движение против хода и зря потраченные метры уменьшают запас.
  const margin=speed*(h.t-.06+.034*k.read)+.102*closing+.47-d;
  if(margin<0)return null;
  const rise=C.jump+.12*k.leap+.034*k.read-C.tired*load;
  const reach=C.head*(p.tall||1)+rise;
  const front=clamp(dx*h.ux+dz*h.uz,-1,1);
  const space=.29*k.hold+.22*k.read+.16*k.leap+.13*k.nod+
    .86*(reach-C.height)+.31*front-.38*load+.066*clamp(closing,-4,5)+.28*clamp(margin,0,2.4);
  return {p,rise,reach,space,margin,d,closing};
}

export function selectPair(m,h) {
  if(m.state!=='play'||m.toucher || m.shotBy || !h)return null;
  const pair=[];
  for(const team of m.teams) {
    let best=null,rank=-Infinity;
    for(const p of team.players) {
      const q=contender(p,h);
      if(!q)continue;
      const marked=team.receiver===p || team.airGuards?.has(p);
      const value=q.margin+.5*q.space+(marked ? .88 : 0)+(p.aerialStrike?.claimed ? .64 : 0);
      if(value>rank || (value===rank && p.homeIdx<best.p.homeIdx)) {
        best=q;rank=value;
      }
    }
    if(!best)return null;
    pair.push(best);
  }
  // Постоянная система координат для двух сторон, в том числе после перерыва.
  if(pair[0].p.team.side<0)pair.reverse();
  return pair;
}

// Первое пересечение летящего мяча с поверхностью головы на текущем шаге.
// gap — насколько по центру пришёлся удар, t — сколько времени занял подлёт.
export function headSweep(head,b,v,dt,prev=head) {
  const dx=prev.x-b.x,dy=prev.y-b.y,dz=prev.z-b.z;
  const x=v.x-(head.x-prev.x)/dt,y=v.y-(head.y-prev.y)/dt,z=v.z-(head.z-prev.z)/dt;
  const vv=x*x+y*y+z*z;
  const r=CONFIG.ball.closeRadius+C.radius;
  const d2=dx*dx+dy*dy+dz*dz, dot=x*dx+y*dy+z*dz;
  if(vv<.01 || dot<0)return null;
  const gap=Math.sqrt(Math.max(0,d2-dot*dot/vv));
  if(gap>r)return null;
  const t=Math.max(0,dot/vv-Math.sqrt((r*r-gap*gap)/vv));
  return t<=dt ? {gap,t} : null;
}

// Сравниваем две головы на одном такте, пока скорость мяча ещё входящая.
// Навык даёт сантиметры преимущества только при физическом контакте.
export function headBid(p,hit,late,space) {
  if(!hit)return null;
  const {gap,t}=hit;
  const k=p.ability.duel;
  const score=-gap+.038*k.nod+.018*k.hold+.022*k.read+.038*space-
    .055*p.fitness.load-.85*Math.abs(late);
  return {p,score,gap,t};
}

export function firstHead(a,b) {
  if(!a||!b)return a||b;
  // Когда один уже коснулся, а другой ещё только подходит, спорить не о чем.
  if(Math.abs(a.t-b.t)>.0035)return a.t<b.t?a:b;
  if(a.score!==b.score)return a.score>b.score?a:b;
  if(a.gap!==b.gap)return a.gap<b.gap?a:b;
  // Полная симметрия вплоть до последнего знака. Используем только поток матча.
  const side=matchRandom.next()<.5 ? 1 : -1;
  return a.p.team.side===side?a:b;
}

function takeRun(m,q,h,nx,nz,edge,dt) {
  const p=q.p, k=p.ability.duel;
  const strike=p.aerialStrike, order=p.pendingStrike;
  if(p===m.controlled) {
    if(strike?.input) {
      q.order=strike.passKind || 'shot';
      q.aim=strike.passAim;
      q.charge=strike.charge;
      q.gesture=strike.gesture;
    } else if(order?.type==='swipe' && order.v.kind==='shot') {
      q.swipe=order.v;
    } else if(order && ['pass','through','shot'].includes(order.type)) {
      q.order=order.type;q.aim=order.aim;q.charge=order.v;
    }
  }
  p.aerialStrike=p.pendingStrike=p.challenge=p.brace=p.airPose=null;
  p._faceLockT=0;
  p.cancelBallApproach();
  if(p.steps)p.steps.volley=null;
  p.endOneShot();
  p.duel=q;
  // Для разбега у каждого своя дорожка. Уступивший позицию прыгает рядом,
  // а не сквозь корпус соперника. Поздний старт сокращает силу толчка.
  const space=C.shoulder/2-.115*edge;
  q.nx=nx;q.nz=nz;q.edge=edge;
  const stagger=.085-.09*edge;
  q.x=h.x-nx*space+stagger*h.ux;
  q.z=h.z-nz*space+stagger*h.uz;
  q.face=Math.atan2(-h.ux+.32*nx,-h.uz+.32*nz);
  q.inside=nx*Math.cos(q.face)-nz*Math.sin(q.face)<0?-1:1;
  q.attack=p.team===(m.lastTouch?.team || m.possession);
  // Разбег вперёд и прыжок с места дают разный вынос колена и рук.
  q.drive=clamp((q.attack ? .64 : .19)+.06*q.closing+.14*k.leap+.12*edge,.04,1);
  q.timing=.026*(1-k.read)-.028*k.leap-.019*edge+.03*p.fitness.load+.018*(1-q.drive);
  q.t=-h.t-dt-q.timing;
  // Высокий игрок может встретить крутую подачу раньше и выше.
  // Только у пологого мяча ограничиваем прыжок, чтобы его не перескочить.
  const high=Math.min(q.rise,h.y+Math.min(.16,h.fall*.022)-C.head*(p.tall||1));
  const rise=Math.sqrt(2*high/-CONFIG.ball.gravity);
  p.startJump(-q.t,high);
  p.jumpRise=Math.min(-q.t,rise);
  p.jumpDelay=-q.t-p.jumpRise;
  p.jumpFall=rise;
  p.jumpT=-q.t+rise;
  q.head=m.ball.mesh.position.clone();
  q.prev=q.head.clone();
  q.press=0;
}

export function clearDuel(m) {
  const duel=m.airDuel;
  if(!duel)return;
  for(const q of duel.pair) {
    const p=q.p;
    if(p.duel!==q)continue;
    p.duel=null;
    if(p.jumpAge<=p.jumpDelay) {
      p.jumpT=0;
      p.jumpHeight=null;
    }
  }
  m.airDuel=null;
}

// Обе заявки собираем до обновления любого игрока.
export function prepareDuel(m,dt) {
  const current=m.airDuel;
  if(current) {
    if(m.state!=='play' || current.pair.some(q=>q.p.duel!==q || q.p.fall || q.p.downT>0 ||
        q.p.tackleT>0 || !q.p.team.players.includes(q.p)))clearDuel(m);
    return;
  }
  const ball=m.ball;
  if(!C.enabled || m.state!=='play' || m.shotBy || m.toucher || ball.mesh.position.y<=C.height)return;
  const h=headerFlight(ball);
  const pair=h && selectPair(m,h);
  if(!pair)return;
  const [a,b]=pair,u=a.p.group.position,v=b.p.group.position;
  const dx=v.x-u.x,dz=v.z-u.z,d=Math.hypot(dx,dz);
  const nx=d>.01?dx/d:1,nz=d>.01?dz/d:0;
  const edge=Math.tanh(a.space-b.space);
  takeRun(m,a,h,nx,nz,edge,dt);
  takeRun(m,b,h,-nx,-nz,-edge,dt);
  m.airDuel={pair,seq:ball.seq,from:m.lastTouch,done:false};
}

function readOrder(q,input) {
  for(const key of ['pass','through','shot']) {
    const act=input[key],value=act.consume();
    const role=value===null ? act.role : act.roleWas;
    if((value!==null || act.held) && (role!=='defend' || !q.attack)) {
      q.order=key;
      q.charge=Math.max(.15,value??act.charge01);
      q.aim=act.aim;
      q.gesture=null;
    }
    q.p._eatEdge[key]=false;
  }
  const swipe=input.consumeSwipe() || q.swipe;
  q.swipe=null;
  if(swipe?.kind==='shot') {
    q.order='shot';q.charge=swipe.power;
    q.gesture={dir:q.head.clone().set(swipe.dir.x,0,swipe.dir.z).normalize(),
      curl:-swipe.curl*CONFIG.shot.swipeCurl};
  }
  if(!q.attack && (input.touch?.action==='mark' || input.touch?.duel)) {
    q.order='clear';
    input.touch.duel=null;
  }
  // До отрыва ещё можно выиграть полшага. В воздухе меняется
  // только направление скидки или выноса, никакой тяги к мячу.
  if(q.order && q.p.jumpAge<=q.p.jumpDelay)q.braced=true;
  if(q.order && Math.hypot(input.move.x,input.move.z)>.28)
    q.aim={x:input.move.x,z:input.move.z};
}

function stride(q,dt) {
  const {p}=q,pos=p.group.position;
  q.t+=dt;
  const left=-q.t+dt;
  let vx=p.vel.x,vz=p.vel.z;
  if(q.withdraw || q.t>p.jumpFall) {
    vx*=Math.exp(-dt*14);vz*=Math.exp(-dt*14);
  } else if(left>p.jumpRise) {
    // Затормозить до отрыва. После него остаются инерция и контакт плеч.
    const time=Math.max(.1,left-.063);
    const step=q.braced ? (q.attack ? .075 : .14) : 0;
    const dx=(q.x+step*q.nx-pos.x)/time,dz=(q.z+step*q.nz-pos.z)/time;
    const cap=P.speed*P.sprintFactor*p.fitness.pace(1);
    const scale=Math.min(1,cap/Math.max(.01,Math.hypot(dx,dz)));
    const x=dx*scale-vx,z=dz*scale-vz;
    const amount=Math.min(dt*19,dt*39*p.fitness.acceleration/Math.max(.1,Math.hypot(x,z)));
    vx+=amount*x;vz+=amount*z;
  }
  q.vx=vx;q.vz=vz;
}

function shoulders(a,b,dt) {
  const u=a.p.group.position,v=b.p.group.position;
  const dx=v.x-u.x,dz=v.z-u.z,d=Math.hypot(dx,dz);
  const nx=d>.001?dx/d:a.nx,nz=d>.001?dz/d:a.nz;
  const approach=(a.vx-b.vx)*nx+(a.vz-b.vz)*nz;
  const press=clamp((C.shoulder+.22-d)/.22,0,1);
  a.press=b.press=press;
  const velocity=approach+(C.shoulder-d)/dt;
  if(velocity<=0)return 0;
  const share=clamp(.5-.11*a.edge+(b.braced ? .08 : 0)-(a.braced ? .08 : 0),.28,.72);
  const k=Math.min(velocity,Math.max(0,approach)+2.8);
  a.vx-=k*nx*share;a.vz-=k*nz*share;
  b.vx+=k*nx*(1-share);b.vz+=k*nz*(1-share);
  return Math.max(0,approach);
}

// Вратарь уже сделал шаг к мячу. Пара сохраняет движение вдоль
// его плеча, но не продолжает полёт сквозь ловящего.
function roomForKeeper(q,k,dt) {
  const u=q.p.group.position,v=k.group.position;
  const x=u.x-v.x,z=u.z-v.z,d=Math.hypot(x,z);
  if(d>C.shoulder+.25 || d<.001)return;
  const nx=x/d,nz=z/d,into=-(nx*q.vx+nz*q.vz);
  const brake=Math.min(into+(C.shoulder-d)/dt,Math.max(0,into)+2.8);
  if(brake>0) {q.vx+=nx*brake;q.vz+=nz*brake;}
}

function dropHeader(m,q,strike) {
  // Оставить под подбор себе. Мяч опускается к концу приземления.
  // Учитываем инерцию корпуса и свободное плечо, владение не выдаём.
  const {p}=q,ball=m.ball;
  const stick=p===m.controlled && m.input.move,active=stick && Math.hypot(stick.x,stick.z)>.25;
  const aim=active ? stick : p.facing, pos=p.group.position,b=ball.mesh.position;
  const dt=Math.max(...m.airDuel.pair.map(r=>r.p.jumpFall-r.t))+C.recovery+.061;
  const carry=p.jumpFall-q.t+.048;
  const gap=active ? .75 : .43, side=active ? .058 : .25;
  const vx=(pos.x-b.x+carry*p.vel.x+gap*aim.x-side*q.nx)/dt;
  const vz=(pos.z-b.z+carry*p.vel.z+gap*aim.z-side*q.nz)/dt;
  const vy=(CONFIG.ball.radius-b.y)/dt-.5*CONFIG.ball.gravity*dt;
  strike.aiVel=ball.vel.clone().set(vx,vy,vz);
  strike.duel.deflect*=.21-.11*p.ability.receive.head;
  q.action='down';
}

function finish(m,q,bid) {
  const {p,order}=q,ball=m.ball;
  const incoming=ball.vel.clone();
  const deflect=C.glance*clamp((bid.gap-.098)/.15-.22*p.ability.duel.nod-.08*q.edge,0,1);
  const strike={styleName:'header',duel:{incoming,deflect},charge:q.charge??.48};
  if(p===m.controlled && q.attack && order==='shot') {
    strike.input=m.input;
    strike.gesture=q.gesture;
    strike.duel.aim=q.gesture?.dir || q.aim;
    q.action='shot';
  } else if(p===m.controlled && q.attack && (order==='pass' || order==='through')) {
    strike.passKind=order;strike.passAim=q.aim;
    q.action='pass';
  } else if(p===m.controlled && q.attack) {
    dropHeader(m,q,strike);
  } else if(p===m.controlled && !q.attack && order && q.aim) {
    // Оставляем направление боковой линии, но не разворачиваем
    // вынос назад в собственную рамку, если защитник отступал.
    const side=p.team.side, air=CONFIG.ai.aerial;
    const x=side*Math.max(.32,side*q.aim.x),z=q.aim.z;
    const k=air.clearPower/Math.hypot(x,z);
    strike.aiVel=incoming.clone().set(x*k,air.clearLift,z*k);
    q.action='clear';
  } else {
    const choice=aerialChoice(p,ball.mesh.position.y);
    if(!choice.shot && !choice.clear && q.attack) {
      // Скидка под давление — адресная и ближняя. Дальний перевод
      // головой из этой позы не успевает долететь до открывшегося.
      const pass=p.team.choosePass(p,ball),b=ball.mesh.position,ft=CONFIG.ai.firstTouch;
      if(pass && !pass.mate.isKeeper && pass.score>=ft.passScore &&
          Math.hypot(pass.target.x-b.x,pass.target.z-b.z)<=18) {
        const k=Math.min(CONFIG.ai.aerial.clearPower,pass.power*ft.passPowerK);
        strike.aiVel=incoming.clone().set(pass.dir.x*k,pass.lift,pass.dir.z*k);
        strike.pass=pass;
        q.action='pass';
      } else dropHeader(m,q,strike);
    } else {
      const k=choice.power/Math.hypot(choice.x,choice.z);
      strike.aiVel=incoming.clone().set(choice.x*k,choice.lift,choice.z*k);
      strike.shot=choice.shot;
      q.action=choice.shot ? 'shot' : choice.clear ? 'clear' : 'flick';
    }
  }
  return p.finishAerial(strike,ball);
}

function bid(q,ball,dt) {
  if(!q.p.steps || Math.abs(q.t)>.21)return null;
  // Центр свода черепа над mixamorigHead, в сантиметрах скелета.
  q.p.steps.head.localToWorld(q.head.set(0,9.8,0));
  return headBid(q.p,headSweep(q.head,ball.mesh.position,ball.vel,dt,q.prev),q.t,q.edge);
}

// Вызывается после шага остальных футболистов. Если успел вратарь или
// другой участник, двое приземляются, а за новым мячом уже не тянутся.
export function advanceDuel(m,dt) {
  const duel=m.airDuel;
  if(!duel)return null;
  const ball=m.ball,[a,b]=duel.pair;
  if(!duel.done && (m.lastTouch!==duel.from || ball.seq!==duel.seq || m.toucher ||
       (ball.flightContact && !ball.flightContact.played) ||
       m.state!=='play' || ball.mesh.position.y<P.aerial.headerY)) {
    duel.done=true;
    for(const q of duel.pair)if(q.p.jumpAge<=q.p.jumpDelay) {
      q.withdraw=true;
      q.p.jumpT=0;
      q.p.jumpHeight=null;
    }
  }
  for(const q of duel.pair) {
    if(!duel.done && m.controlled===q.p)readOrder(q,m.input);
    stride(q,dt);
    if(!duel.done && Math.abs(q.t)<=.21)q.p.steps?.head.localToWorld(q.prev.set(0,9.8,0));
  }
  const force=shoulders(a,b,dt);
  for(const team of m.teams) {
    const k=team.keeper;
    if(k && (k.ai?.holding || k.jumpT>0)) {
      roomForKeeper(a,k,dt);
      roomForKeeper(b,k,dt);
    }
  }
  for(const q of duel.pair)q.p.aiUpdate(dt,{x:0,z:0},{face:q.face,faceLock:true});
  if(!duel.done) {
    const win=firstHead(bid(a,ball,dt),bid(b,ball,dt));
    if(win && ball.reachesContact(win.t)) {
      duel.done=true;
      ball.meetFlight(win.t,dt);
      const q=win.p===a.p?a:b,other=q===a?b:a;
      if(finish(m,q,win)) {
        const dir=Math.atan2(ball.vel.x,ball.vel.z);
        for(const r of duel.pair)r.turn=Math.atan2(Math.sin(dir-r.p.rot),Math.cos(dir-r.p.rot));
        q.result='won';other.result='lost';
        q.p.team.bump('airWon');
        for(const r of duel.pair) {
          r.contact=r.t;
          const recoil=r.press*(r===q ? .33 : 1.12);
          r.p.vel.x-=recoil*r.nx;r.p.vel.z-=recoil*r.nz;
          r.p.kickCooldown=Math.max(r.p.kickCooldown,.26);
          r.p.team.airGuards.clear();
          r.p.team.airGuardT=r.p.team.crossAir=0;
          if(r.p.team.receiver===r.p)r.p.team.receiver=null;
        }
      }
    } else if(a.t>.15 && b.t>.15)duel.done=true;
  }
  if(duel.done && !duel.released) {
    duel.released=true;
    if(m.controlled?.duel)for(const key of ['shot','pass','through']) {
      const act=m.input[key];
      if(act.held) {act.cancel();act.ordering=true;}
    }
  }
  if(duel.pair.every(q=>q.withdraw || q.t>q.p.jumpFall+C.recovery))clearDuel(m);
  if(!duel.bumped && force>1.05 && !duel.done) {
    duel.bumped=true;
    return {power:clamp(force/8,.18,.84),position:a.p.group.position};
  }
  return null;
}
