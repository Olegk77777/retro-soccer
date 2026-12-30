// Прогонять в новой вкладке с обложки. Бросок с разных высот на
// неподвижного игрока, обычный шаг матча, расстояния по видимым костям.
import { Vector3 } from 'three';
import { matchRandom,sequence } from '../src/match-random.js';
import { flightPath, predictLanding } from '../src/ai/steering.js';

// Навес, затем ПАС третьему. Сравниваем тап между тактами с удержанием.
// Сам замах ещё ничего не доказывает, проверяем автора и вылет мяча.
export function checkFirstTimePass({match:m,input,ball,goals,CONFIG:C}) {
  const old=matchRandom.next,human=m.teams.indexOf(m.humanTeam),blocked=input.suspended;
  const dt=1/60,b=ball.mesh.position,touch=input.touch,rows=[];
  const event={pointerId:7,clientX:850,clientY:400,timeStamp:10};
  const pass={el:touch.buttons.find(q=>q.dataset.attack==='pass'),x:850,y:400,r:40};
  const step=()=>{ball.update(dt);input.update(dt);m.update(dt);goals.update(dt,m.allPlayers);};
  try {
    input.suspended=false;
    for(const id of [0,1])for(const range of [16,22])for(const offset of [false,true])
    for(const [lead,hold] of [[17,0],[17,5],[4,0],[4,10]]) {
      matchRandom.next=sequence(38);input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const team=m.teams[id],s=team.side,opp=m.otherTeam(team),x=range-8;
      const from=team.players[6],runner=team.players[8],third=team.players[9];
      const side=offset && range===16?-1:1;
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-27-i*.6),-side*26,0);
      opp.keeper.reset(s*52,0,0);opp.players[1].reset(s*42,-side*24,0);
      from.reset(-s*8.5,0,s*Math.PI/2);
      runner.reset(s*x,offset?side*2:0,s*Math.PI/2);
      if(offset)runner.vel.set(s*2,0,-side*2.2);
      third.reset(s*(x+5),side*14,side>0?Math.PI:0);
      b.set(-s*8,C.ball.radius,0);ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(from,.6);m.contact(from);m.toucher=from;
      from.isToucher=from.keptTouch=team.attacking=true;
      from.doCross({charge:.38,taps:1,aim:{x:s,z:0},directional:true},input,ball);
      const land=predictLanding(ball,team.receiveTarget?.height||1),seq=ball.seq;
      if(!land || m.controlled!==runner)throw Error('Не назначен принимающий');
      for(let n=0;n<Math.round(land.t/dt)-lead;n++)step();
      const a=runner.group.position,q=third.group.position;
      const dx=q.x-a.x,dz=q.z-a.z,d=Math.hypot(dx,dz);
      touch.sync('play','attack');
      Object.assign(touch.stick,{id:5,radius:80,ox:160,oy:220,cx:160,cy:220});
      touch.moveStick(160+80*dx/d,220+80*dz/d);
      touch.hand={id:7,buttons:[pass],size:80};
      touch.startAction(pass,event);
      let held=0;
      while(held<hold && ball.seq===seq) {step();held++;}
      if(held===hold) {touch.up(event,false);touch.endStick();}
      for(let n=0;n<30 && m.lastTouch===from && ball.seq===seq;n++)step();
      const v=ball.vel,speed=Math.hypot(v.x,v.z),cos=(dx*v.x+dz*v.z)/(d*speed);
      const row={id,range,offset,lead,hold,cos,speed,height:b.y,style:runner.lastStrikeStyle};
      if(m.lastTouch!==runner || ball.seq!==seq+1 || runner.airPose?.hit || team.receiver!==third ||
         !(cos>.84 && speed>8 && b.y>C.ball.radius+.01))throw Error('Пас в касание '+JSON.stringify(row));
      if(held<hold) {
        while(held<hold) {step();held++;}
        touch.up(event,false);touch.endStick();
      }
      step();
      if(third.pendingStrike || third.aerialStrike || ball.seq!==seq+1 || runner._eatEdge.pass)
        throw Error('Повторный пас после смены игрока '+JSON.stringify(row));
      rows.push(row);
    }
    return rows;
  } finally {
    input.clear();input.suspended=blocked;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
}

export function checkCushions({match:m,input,ball,goals,CONFIG:C}) {
  const before=matchRandom.next, suspended=input.suspended, dt=1/60;
  const home=m.teams[0], p=home.players[9], b=ball.mesh.position, s=p.steps;
  if(m.state!=='intro' || !s)throw Error('Нужен стартовый экран и все модели');
  const at=o=>o.getWorldPosition(new Vector3()), results={}, errors=[];
  const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  function step() {
    input.update(dt);m.update(dt);
  }
  function fly(){ball.update(dt);goals.update(dt,m.allPlayers)}
  const cases=[
    ['foot',.46,.52],['thigh',.96,.44],['chest',1.49,.34],['head',1.92,.28],
    ['left',1.48,.34],['right',1.48,.34],['close',1.48,.34],['turn',1.48,.34],
    ['box',1.48,.34],['outside',1.48,.34],['high',2.85,.25],
    ['shot',1.48,.34],['pass',1.48,.34],
  ];
  try {
    input.suspended=false;
    for(const [name,y,d] of cases) {
      matchRandom.next=sequence(38);
      input.clear();m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:5,introCam:null,clock:30,stoppage:0,score:[0,0]});
      for(const t of m.teams)for(const [i,q] of t.players.entries())
        q.reset(-t.side*(i?32+i:50),i?-29+i*5.6:0,t.side*Math.PI/2);
      const x=name==='box'?42:14;
      if(name==='box')for(const [i,o] of m.teams[1].players.entries())o.reset(-30,20+i*.6,0);
      p.reset(x,0,Math.PI/2);
      m.setControlled(p,4);m.possession=home;
      for(let n=0;n<14;n++)p._updateAnim(dt,0);
      const pos=p.group.position;
      const assigned=['left','right','close','turn','box'].includes(name);
      const side=name==='left'?-1:1;
      const t=name==='thigh'||name==='head'?14:15, speed=12;
      // Точка первого пересечения получается из реальной дуги с сопротивлением.
      b.set(0,6,0);ball.vel.set(-speed,-.2,0);ball.spin=0;
      let dx,dy;
      flightPath(ball,(X,Y,Z,at)=>{dx=X;dy=Y-6;return at>=t*dt-1e-6},.35,dt);
      b.set(x+d-dx,y-dy,name==='outside'?1.57:side*(y<1.15?.15:.02));
      m.contact(home.players[6]);
      m.toucher=null;m.switchCd=3;
      if(assigned)Object.assign(home,{receiver:p,receiveTimer:2,receiveTarget:{x,z:0},receiveSpace:false});
      if(name==='close')key('ShiftLeft',true);
      if(name==='shot')key('KeyD',true);
      if(name==='pass')key('KeyS',true);
      let part=null, seen=0, prep=0, w=0, h=-1, drift=0, gap=Infinity, head=0, toes=0, floor=99;
      let out=null, arm=0,knee=0,travel=0,atBody=false,shot=false,replay=false, count=0;
      let settled=-1, rebound=0, bootGap=null, separation=Infinity;
      const seq=ball.seq||0;
      const r=m.replay;
      for(let j=0;j<=Math.ceil(C.replay.minSeconds*r.rate);j++) {
        r.elapsed+=1/r.rate;
        r.record(1/r.rate,0);
      }
      let recorded=null, replayError=Infinity;
      let neck=at(s.head), old=s.limbs.map(l=>at(l.toe));
      for(let n=0;n<54;n++) {
        if(n===9 && ['left','right'].includes(name))key(side>0?'ArrowDown':'ArrowUp',true);
        if(n===9 && name==='turn')key('ArrowLeft',true);
        if(n===16 && name==='shot')key('KeyD',false);
        if(n===16 && name==='pass')key('KeyS',false);
        if(n===19 && name==='close')key('ShiftLeft',false);
        const prev=b.clone();
        step();
        const t0=m.replay.elapsed;
        const boots=s.limbs.map(l=>at(l.toe)), top=at(s.head);
        if(n<=42) {
          head=Math.max(head,top.distanceTo(neck));
          toes=Math.max(toes,...boots.map((v,i)=>v.distanceTo(old[i])));
          floor=Math.min(floor,...boots.map(v=>v.y));
          neck=top;old=boots;
          if(p.airPose && !p.airPose.hit)prep++;
          if(h<0) {
            arm=Math.max(arm,...s.limbs.map(l=>at(l.hand).y));
            knee=Math.max(knee,...s.limbs.map(l=>at(l.lower).y));
          }
        }
        if(name==='pass' ? m.lastTouch===p && ball.seq===seq+1 : p.aerialStrike || m.shotBy===p || m.kickedBy===p)shot=true;
        if(s.receivedAt===t0 && m.lastTouch===p) {
          // Отдельно считаем верховой приём и следующий контакт бутсы.
          if(s.first?.taken && h>=0 && b.y<=C.ball.radius*2.2) {
            if(settled<0 && Math.abs(ball.vel.y)<1) {
              settled=n-h;
              bootGap=Math.min(...s.limbs.flatMap(l=>[at(l.toe).distanceTo(b),at(l.foot).distanceTo(b)]));
            }
          } else if(p.airPose?.hit)count++;
        }
        if(h>=0 && n-h<=25 && ball.vel.y>0)rebound=Math.max(rebound,b.y);
        if(!atBody && m.lastTouch===p && !shot && p.lastTrapPart) {
          atBody=true;part=p.lastTrapPart;h=n;
          const limb=part==='head'?[s.head]:part==='chest'?[s.chest,s.mid]:
            s.limbs.map(l=>part==='thigh'?l.lower:l.toe);
          gap=Math.min(...limb.map(o=>at(o).distanceTo(b)));
          drift=b.distanceTo(prev); out=ball.vel.toArray();
          replay=s.receivedAt===t0;
          recorded={n:r.count-1+r.acc*r.rate,b:b.clone(),head:top,boots};
          seen=b.y;w=p.airPose?.weight || 0;
        }
        if(h>=0 && n===h+12)travel=Math.hypot(b.x-pos.x,b.z-pos.z);
        if(h>=0 && b.y>C.player.trap.minAir && n<=h+18)
          separation=Math.min(separation,Math.hypot(b.x-pos.x,b.z-pos.z));
        fly();
      }
      if(recorded) {
        r.markGoal(m.allPlayers.indexOf(p));
        if(!r.start(0))throw Error('Не запустился повтор приёма');
        try {
          r.pos=recorded.n;
          r._showFrame(0);
          replayError=Math.max(b.distanceTo(recorded.b),at(s.head).distanceTo(recorded.head),
            ...s.limbs.map((l,i)=>at(l.toe).distanceTo(recorded.boots[i])));
        } finally {r.stop();}
      }
      const row=results[name]={part,h,prep,seen,w,drift,gap,head,toes,floor,out,arm,knee,travel,replay,shot,count,replayError,settled,rebound,bootGap};
      const fail=msg=>errors.push(name+' '+msg+' '+JSON.stringify(row));
      if(name==='outside' || name==='high'){if(atBody || prep)fail('реакция на недосягаемую подачу');continue;}
      if(name==='shot' || name==='pass'){if(!shot || atBody)fail('потеря команды в касание');continue;}
      if(part!==(assigned?'chest':name))fail('часть тела');
      if(part==='chest' && separation<.19)fail('мяч прошёл сквозь корпус '+separation);
      if(!replay || replayError>.001 || count!==1 || drift>.001 || h<12 || h>18 || prep<4)fail('такт встречи');
      if((part==='chest'||part==='thigh') && (settled<1 || settled>20 || rebound>.34))fail('обработка отскока');
      if(bootGap>.28)fail('бутса опоздала к отскоку');
      if(gap>(part==='foot' ? .225 : part==='thigh' ? .27 : .39) || floor<-.026 || toes>.36 || head>.19)fail('поза');
      if(name==='thigh' && knee<.74 || part==='chest' && arm<1.13)fail('нет амортизации');
      if((name==='left'||name==='right') && !(out?.[2]*side>1))fail('выход по стику');
      if(name==='close' && (p.feint || Math.hypot(out?.[0],out?.[2])>2.08))fail('мягкая обработка');
    }
  } finally { input.clear();input.suspended=suspended;matchRandom.next=before; }
  if(errors.length)throw Error(errors.join('\n'));
  return results;
}

// Одинаковый мяч в ту же точку тела. Сравниваем реальный выход,
// а не числа карточек. У обоих игроков один поток ошибок и та же опека.
export function checkTouchProfiles({match:m,ball,CONFIG:C}) {
  const old=matchRandom.next,t=m.teams[0];
  const results=[];
  try {
    for(const [part,y] of [['foot',.45],['thigh',.96],['chest',1.47],['head',1.92]]) {
      const players=t.fieldPlayers.slice().sort((a,b)=>a.ability.receive[part]-b.ability.receive[part]);
      const sample=[];
      for(const p of [players[0],players[players.length-1]]) {
        m.kickoff(0);m.state='play';m.possession=t;
        for(const o of t.opponents)o.reset(30,10,0);
        let drift=0,wait=0,give=0;
        matchRandom.next=sequence(98);
        for(let n=0;n<48;n++) {
          p.reset(0,0,Math.PI/2);
          m.contact(t.players[1]);
          const b=ball.mesh.position;
          b.set(C.player.trap.parts[part].ahead*p.tall,y*p.tall,.03);
          ball.vel.set(-15,-6,0);
          const at=b.clone();
          if(!p.trapBall(ball) || p.lastTrapPart!==part || b.distanceTo(at)>0)
            throw Error('Нет контакта '+part+' '+p.look.name);
          drift+=Math.hypot(ball.vel.x,ball.vel.z);
          wait+=p.kickCooldown;give+=p.airPose.give;
        }
        sample.push({name:p.look.name,drift:drift/48,wait:wait/48,give:give/48});
      }
      const [low,high]=sample;
      if(high.drift>=low.drift || high.wait>=low.wait || high.give<=low.give)
        throw Error('Нет разницы в обработке '+part+' '+JSON.stringify(sample));
      results.push({part,low,high});
    }
  } finally { matchRandom.next=old;m.kickoff(0); }
  return results;
}
