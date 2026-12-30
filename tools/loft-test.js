// На обложке. Один защитник закрывает пас низом, второй держит линию.
// Сверяем расчёт с полётом реального мяча в двух направлениях атаки.
import {matchRandom,sequence} from '../src/match-random.js';
import {passStrikeKind} from '../src/ai/steering.js';
import {spaceArc} from '../src/ai/loft.js';
export function checkLoft({match:m,ball,goals,CONFIG:C}=window.DBG) {
  const dt=1/60, old=matchRandom.next, human=m.teams.indexOf(m.humanTeam), rows=[];
  const check=(v,title)=>{if(!v)throw Error(title+' · '+JSON.stringify(rows));};
  try {
    for(const ai of [false,true]) for(const id of [0,1]) {
      matchRandom.next=sequence(38);
      m.chooseTeam(ai?-1:id);m.kickoff(0);goals.reset();
      m.state='play';m.opening=6;m.introCam=null;
      const t=m.teams[id],s=t.side,opp=m.otherTeam(t);
      const from=t.players[7],runner=t.players[9],stop=opp.players[4];
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-30-i*.7),22,0);
      opp.keeper.reset(s*50,0,-s*Math.PI/2);
      opp.players[1].reset(s*24,13,0);
      stop.reset(s*19,0,-s*Math.PI/2);
      from.reset(s*8.54,0,s*Math.PI/2);
      runner.reset(s*23,0,s*Math.PI/2);runner.vel.x=6.2*s;
      ball.mesh.position.set(s*9,C.ball.radius,0);
      m.toucher=from;from.isToucher=from.keptTouch=true;
      m.possession=t;t.attacking=true;t.line=24;t.lineAge=0;t.decoy=null;
      if(!ai)m.setControlled(from);
      const q=ai?t.choosePass(from,ball):m.resolvePass(from,'lob',20,{x:s,z:0},{charge:.53})?.pass;
      check(q?.lob && q.mate===runner && Math.sign(q.dir.x)===s,'Верхом на рывок · '+ai+' · '+q?.kind);
      check(passStrikeKind(q)==='cross','Мах под мяч');
      check(from.aiKick(ball,q.dir,q.power,q.lift,0,passStrikeKind(q)),'Физический удар');
      const before=m.stats.lob[id],received=m.stats.lobOk[id];
      t.commitPass(q,from);
      check(t.receiver===runner && t.receiveSpace && (ai || m.controlled===runner),'Выбран адресат');
      const flight=q.flight;
      let peak=0,height=0,time=0;
      while(time<3) {
        const b=ball.mesh.position;
        const x=b.x*s;
        ball.update(dt);time+=dt;
        peak=Math.max(peak,b.y);
        if(x<19 && b.x*s>=19)height=b.y;
        if(b.y<=C.ball.radius)break;
      }
      rows.push({s,ai,peak,height,flight,time,travel:s*ball.mesh.position.x-9});
      check(height>C.player.lob.clear && Math.abs(time-flight)<.018,'Перекинули заслон по расчётным часам');
      check(Math.abs(ball.mesh.position.x-q.target.x)<.55,'Дальность');
      t.finishPass(runner);
      check(m.stats.lob[id]===before+1 && m.stats.lobOk[id]===received+1,'Запись в протокол');
    }
    return rows;
  } finally {
    matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
}

// Мяч обгоняет бегущего форварда наискосок. Без защитника видна
// собственная ошибка последнего шага, даже если мяч потом догонят.
export function checkDiagonal({match:m,ball,goals,input,CONFIG:C}=window.DBG) {
  const dt=1/60, old=matchRandom.next, human=m.teams.indexOf(m.humanTeam);
  const rows=[],errors=[], b=ball.mesh.position;
  try {
    for(const manual of [false,true])for(const id of [0,1]) {
      for(const [d,z,v] of [[18,-8,2.8],[21,5,6.4],[24,12,2.8],[27,-12,6.4]]) {
        const x=Math.sqrt(d*d-z*z);
        matchRandom.next=sequence(38);input.clear();m.chooseTeam(manual?id:-1);
        m.clock=0;m.kickoff(0);goals.reset();
        Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
        const t=m.teams[id],s=t.side,opp=m.otherTeam(t);
        const from=t.players[7],runner=t.kickPair[0];
        for(const [i,p] of m.allPlayers.entries())p.reset(s*(-25-i*.6),27,0);
        opp.keeper.reset(s*52,0,-s*Math.PI/2);
        opp.players[1].reset(s*x,-24,0);
        from.reset(s*5.57,0,s*Math.PI/2);
        runner.reset(s*(6+x-7.8),z*1.078,s*Math.PI/2);
        runner.vel.x=s*v;runner.vel.z=-z*.058;
        b.set(s*6,C.ball.radius,0);ball.vel.set(0,0,0);ball.spin=0;
        if(manual)m.setControlled(from);
        m.toucher=from;from.isToucher=from.keptTouch=true;m.lastTouch=from;
        m.possession=t;t.attacking=true;
        const arc=spaceArc(d,35-7*(d-15)/14),dir={x:s*x/d,z:z/d};
        if(!from.aiKick(ball,dir,arc.power,arc.lift,0,'cross'))throw Error('Нет удара');
        t.commitPass({mate:runner,target:{x:s*(6+x),z},dir,space:true,lob:true,...arc},from);
        let hit=null,near=Infinity;
        for(let n=0;n<145;n++) {
          ball.update(dt);input.update(dt);m.update(dt);goals.update(dt,m.allPlayers);
          const a=runner.group.position;
          if(b.y<2.12 && n>30)near=Math.min(near,Math.hypot(a.x-b.x,a.z-b.z));
          if(m.lastTouch!==from || m.state!=='play') {
            if(m.lastTouch===runner && runner.airPose?.hit)hit=runner.airPose.part;
            break;
          }
        }
        rows.push({id,manual,d,z,hit,near});
        if(!hit)errors.push(rows.at(-1));
      }
    }
    if(errors.length)throw Error('Пропущен заброс в свободной зоне '+JSON.stringify(errors));
    return rows;
  } finally {
    matchRandom.next=old;input.clear();m.chooseTeam(human);m.kickoff(0);
  }
}

// Свайп мимо текущей позиции нападающего. Стик смотрит вперёд,
// адресату нужно сместиться поперёк и продолжить бег после приёма.
export function checkRunOn({match:m,ball,goals,input,CONFIG:C}=window.DBG) {
  const dt=1/60,old=matchRandom.next,human=m.teams.indexOf(m.humanTeam);
  const suspended=input.suspended,b=ball.mesh.position,rows=[];
  try {
    input.suspended=false;
    const cases=[['swipe',6],['swipe',-6],['empty',22],['bounce',1.01],['long',5]];
    for(const id of [0,1])for(const sprint of [true,false])for(const [mode,z] of cases) {
      matchRandom.next=sequence(38);input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const t=m.teams[id],s=t.side,opp=m.otherTeam(t),from=t.players[7],runner=t.kickPair[0];
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-25-i*.6),27,0);
      opp.keeper.reset(s*52,0,0);opp.players[1].reset(s*42,-24,0);
      from.reset(s*5.57,0,s*Math.PI/2);
      const bounce=mode==='bounce';
      runner.reset(s*18,bounce?0:z,s*Math.PI/2);
      runner.vel.x=s*8;runner.vel.z=-2*Math.sign(z);
      b.set(s*6,C.ball.radius,0);ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(from);m.contact(from);m.toucher=from;
      from.isToucher=from.keptTouch=t.attacking=true;
      if(bounce) {
        // Последний шаг перед отскоком. Право сыграть уже есть,
        // но мяч ещё сбоку за пределом толчка на рывке.
        b.set(s*17.95,.17,z);ball.vel.set(s*7.5,-3,0);
        runner.vel.set(s*7.5,0,0);runner.sprintBoost=1;
        t.commitPass({mate:runner,target:{x:s*17,z},space:true,lob:true},from);
        input.keys.add('ArrowUp');
      } else if(mode==='long') {
        // Адресный мяч перелетел точку встречи. До новой точки
        // нужно бежать вперёд, разворот к подающему сорвёт приём.
        runner.reset(s*14.5,z,s*Math.PI/2);runner.vel.x=s*6;
        const arc=spaceArc(20,32.5),dir={x:s,z:0};
        if(!from.aiKick(ball,dir,arc.power,arc.lift,0,'cross'))throw Error('Нет удара');
        t.commitPass({mate:runner,target:{x:s*26,z:0},dir,lob:true,...arc},from);
        m.setControlled(runner,.4);
      } else from.doCross({charge:.15,taps:1,aim:{x:s,z:0},directional:true},input,ball);
      const row={id,sprint,mode,z,assigned:t.receiver===runner,hit:null};
      rows.push(row);
      if((mode==='swipe' || mode==='empty') && (ball.vel.x*s<14 || Math.abs(ball.vel.z)>.6 || ball.afterTouch>0))
        throw Error('Изменился курс свободного навеса '+JSON.stringify(row));
      if(mode==='empty') {
        if(t.receiver || m.controlled!==from)throw Error('Недостижимая подача '+JSON.stringify(row));
        continue;
      }
      input.keys.add(s>0?'ArrowRight':'ArrowLeft');
      if(sprint)input.keys.add('KeyE');
      const a=runner.group.position;
      let frame=-1,start=0;
      for(let n=0;n<145;n++) {
        if(!bounce || n)ball.update(dt);
        input.update(dt);m.update(dt);goals.update(dt,m.allPlayers);
        if(bounce && n===0 && m.lastTouch===from && t.receiver!==runner)
          throw Error('Назначение снято до касания '+JSON.stringify(row));
        if(m.lastTouch===runner && frame<0) {
          frame=n;start=a.x;row.hit=runner.airPose?.hit ? runner.airPose.part : bounce && 'boot';
        }
        if(frame>=0 && n-frame===30) {
          row.gap=Math.hypot(a.x-b.x,a.z-b.z);
          row.run=s*(a.x-start);
          break;
        }
      }
      const ahead=s*(b.x-a.x)-(bounce?b.z-a.z:0);
      if(!row.assigned || !row.hit || t.receiver || m.lastTouch!==runner || m.controlled!==runner ||
         !(row.gap<1.7 && row.run>0 && ahead>0 && b.y<C.player.kickMaxBallY))
        throw Error('Пробежал мимо навеса '+JSON.stringify(row));
    }
    return rows;
  } finally {
    input.clear();input.suspended=suspended;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
}
