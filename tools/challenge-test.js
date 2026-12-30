// Проверяем сближение в полном матче, затем замеряем колени, плечи
// и кисти обеих фигур при параллельном беге без смены камеры.
import {Vector3} from 'three';
import {separateBodies} from '../src/ground.js';
import {closeQuarters,meetChallenge} from '../src/challenge.js';
import {sequence,matchRandom} from '../src/match-random.js';

export function checkChallenge({match:m,ball,input,goals,CONFIG:C}=window.DBG) {
  const dt=1/60, rows=[], r=m.replay, seed=matchRandom.next;
  const at=bone=>bone.getWorldPosition(new Vector3());
  const check=(v,name)=>{if(!v)throw Error(name);};
  const suspended=input.suspended,team=m.teams.indexOf(m.humanTeam);
  try {
    for (const s of [1,-1]) for(const mode of ['key','touch','fast','run','escape']) {
      matchRandom.next=sequence(38);
      m.chooseTeam(s>0?0:1);m.kickoff(0);m.state='play';m.opening=6;m.introCam=null;
      const a=m.humanTeam.players[4],b=m.otherTeam(a.team).players[10];
      for(const q of m.allPlayers) if(q!==a&&q!==b) q.reset(-q.team.side*36,24-q.homeIdx);
      const live=mode==='key'||mode==='touch'||mode==='fast';
      const gap=live ? .98 : 1.34;
      a.reset(-gap*s,0,0);b.reset(0,0,0);
      m.controlled=a;m.toucher=b;m.possession=b.team;m.switchCd=1;
      a.isToucher=false;b.isToucher=b.keptTouch=true;
      b.ai={onBall:true,decideCd:1,dribDir:{x:0,z:1}};
      ball.mesh.position.set(0,C.ball.radius,.46);
      if(mode==='fast') {
        // Уже на ходу отпускаем ОТБОР. Мяч катится прямо перед соперником.
        a.vel.set(5.55*s,0,2.75);
        b.vel.set(0,0,2.75);
        ball.vel.copy(b.vel);
        m.contact(b);
      }
      input.suspended=false;input.clear();
      r.stop();
      let hit=0,jump=0,fwd=0,near=10,rep=0,head=10,peak=0,side=0;
      let last=null;
      const frames=[];
      if(!live) {
        for(let i=0;i<32;i++) {
          for(const p of [a,b]) p.aiUpdate(dt,{x:0,z:.6});
          ball.mesh.position.z=b.group.position.z+.49;
        }
        check(a.tryChallenge(ball),'Шаг по кнопке');
      }
      for(let i=1;i<=44;i++) {
        if(live) {
          if(mode==='key') {
            if(i===1)input.keys.add('KeyS');else input.keys.clear();
          }
          input.update(dt);
          if((mode==='touch'||mode==='fast') && i===2)input.touch.duel='shoulder';
          m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers);
          if(a.brace?.impact && !hit) {hit=i;side=a.brace.impact;}
        } else {
          r.elapsed+=dt;
          input.move.x=0;input.move.z=.61;
          b.aiUpdate(dt,{x:0,z:.57});
          a.update(dt,input,ball);
          if(!hit&&i<22) {
            ball.mesh.position.z=b.group.position.z+.49;
            ball.mesh.position.x=b.group.position.x;
            ball.vel.copy(b.vel);
          }
          if(mode==='escape' && i===10) ball.strike({x:0,z:1},18,0,0,'pass');
          const impact=meetChallenge(m);
          separateBodies([a,b],closeQuarters);
          if(impact) {hit=i;side=impact.power;}
          r.record(dt,1);
          if(hit)ball.update(dt);
        }
        const gapNow=a.group.position.distanceTo(b.group.position);
        const chest=at(a.steps.chest),other=at(b.steps.chest);
        if(!live) {
          const arms=[a,b].map(p=>p.steps.limbs.map(l=>at(l.hand)));
          for(const h of arms[0]) near=Math.min(near,h.distanceTo(other));
          for(const h of arms[1]) near=Math.min(near,h.distanceTo(chest));
          head=Math.min(head,at(a.steps.head).distanceTo(at(b.steps.head)));
          if(last)jump=Math.max(jump,last.distanceTo(chest));
          last=chest;
          if(!hit) fwd=Math.max(fwd,Math.abs(a.rot));
          peak=Math.max(peak,a.brace?.weight||0);
          if(!(i%2))frames.push(arms.flat());
        }
        if(i===hit) check(gapNow<=C.player.challenge.reach+.001,'Сближение плеч до толчка');
        if(live && hit>0) break;
      }
      const info=()=>[mode,s,hit,side,fwd,head,near,jump,peak,rep].join(' ');
      if(mode==='escape') check(!hit && !a.challenge,'Пас ушёл раньше '+info());
      else check(hit>2 && hit<=23 && side>0,'Контакт был '+info());
      if(mode==='fast')check(m.state==='play' && !b.fall && !b.keptTouch && ball.vel.x*s>1,
        'После толчка мяч свободен, игра продолжается '+info());
      if(!live) {
        for(const i of [1,5,7,9,11,13,16,19]) {
          r._showFrame(0,{pos:i,to:r.count-1});
          const hands=[a,b].flatMap(p=>p.steps.limbs.map(l=>at(l.hand)));
          for(const [k,h] of hands.entries())rep=Math.max(rep,h.distanceTo(frames[i][k]));
        }
        check(rep<.0012,'Кисти обеих фигур в повторе '+info());
        check(jump<.17 && near>.18 && head>.22 && peak>.65,'Устойчивость корпуса '+info());
        if(hit)check(fwd<.43,'Держит курс '+info());
      }
      rows.push({mode,s,hit,side,fwd,head,near,jump,peak,rep});
    }
    return rows;
  } finally {
    matchRandom.next=seed;
    input.clear();input.suspended=suspended;
    m.chooseTeam(team);m.kickoff(0);
  }
}

// Человек прикрыл мяч спиной. До свистка первый защитник сам
// выбирает движение, затем проверяем весь розыгрыш с места фола.
export function checkMidfield({match:m,ball,input,goals,CONFIG:C}=window.DBG) {
  const dt=1/60,seed=matchRandom.next,team=m.teams.indexOf(m.humanTeam),held=input.suspended;
  const checks=[];
  function ok(condition,name) {
    if(!condition)throw Error(name+' / '+[m.state,m.restart?.type,m.restart?.phase,m.clock]);
    checks.push(name);
  }
  function step() {
    input.update(dt);
    m.update(dt);
    if(!m.inCut && !m.interval) {
      ball.update(dt);
      goals.update(dt,m.allPlayers);
    }
  }
  try {
    for(const i of [0,1]) {
      const t=m.teams[i],foe=m.otherTeam(t);
      const player=t.players[7],marker=foe.players[6];
      function place(gap,run,depth=0,offset=0) {
        matchRandom.next=sequence(38);
        input.clear();input.suspended=false;
        m.clock=m.stoppage=0;m.chooseTeam(i);m.kickoff(i);goals.reset();
        m.state='play';m.opening=7;m.introCam=null;m.clock=1284;
        const s=t.side,x=depth*s;
        for(const q of m.teams)for(const [j,p] of q.players.entries())
          p.reset(-q.side*(j?26+j:49),j?-26+j*4.8:0,q.side*Math.PI/2);
        player.reset(x,0,s*Math.PI/2);player.feintCd=2;
        marker.reset(x-gap*s,offset,Math.atan2(gap*s,-offset));
        const k=run/Math.hypot(gap,offset);
        marker.vel.set(k*gap*s,0,-k*offset);
        ball.reset();ball.mesh.position.set(x+s*.57,C.ball.radius,0);
        m.possession=t;m.setControlled(player,1);m.contact(player);m.toucher=player;
        player.isToucher=player.keptTouch=player.hasBall=player.controlling=true;
      }
      // Время на обход есть. У ворот остаёмся между мячом и створом,
      // в центре доходим до плеча и разыгрываем свободный мяч.
      for(const depth of [41,0]) {
        place(3.8,0,depth);
        let across=0;
        for(let frame=0;frame<105 && m.state==='play' && !marker.brace?.impact;frame++) {
          step();across=Math.max(across,Math.abs(marker.group.position.z));
        }
        ok(m.state==='play' && !player.fall && across>.55,'Обход спины '+depth+' / '+t.side);
        if(!depth)ok(marker.brace?.impact>0 && !player.keptTouch && ball.vel.length()>1,
          'Чистое плечо и свободный мяч '+t.side);
      }
      // Догоняет со спины на подступах к своим воротам. Времени
      // хватает, чтобы пойти параллельно и не сорвать выход в створ.
      place(1.55,5.9,26,.44);
      for(const p of foe.fieldPlayers)if(p!==marker)p.reset(0,p.group.position.z,-t.side*Math.PI/2);
      player.vel.set(3.6*t.side,0,0);
      ball.vel.copy(player.vel);
      input.keys.add(t.side>0?'ArrowRight':'ArrowLeft');
      let wide=0,rear=false,chasing=false;
      for(let frame=0;frame<32 && m.state==='play';frame++) {
        step();
        const dx=(player.group.position.x-marker.group.position.x)*t.side;
        const dz=marker.group.position.z-player.group.position.z;
        if(marker.challenge && dx>C.player.challenge.backCos*Math.hypot(dx,dz))rear=true;
        if(foe.chaser===marker)chasing=true;
        wide=Math.max(wide,Math.abs(dz));
      }
      ok(chasing && !rear && wide>.65 && m.state==='play' && !player.fall,
        'Погоня без навала в спину у своих ворот '+t.side);
      place(.1,5,0,2.5);
      marker.cautions=1;
      for(let frame=0;frame<60 && m.state==='play' && !marker.brace?.impact;frame++)step();
      ok(m.state==='play' && marker.brace?.impact>0 && !player.fall && !marker.tackleT,
        'После предупреждения сбросил скорость '+t.side);
      // Здесь разогнавшийся защитник уже не успевает обойти спину.
      place(2.4,6.7);
      const s=t.side;
      const count=m.stats.foul[1-i];
      let approach=false;
      for(let frame=0;frame<45 && m.state==='play';frame++) {
        step();
        if(marker.challenge?.target===player)approach=true;
      }
      ok(approach && !marker.tackleT && player.fall,'Выход в борьбу стоя '+s);
      ok(player.group.position.distanceTo(marker.group.position)<=C.player.challenge.reach &&
        m.restart?.type==='free' && m.restart.team===t && m.restart.offender===marker &&
        m.restart.victim===player && !m.toucher,'Свисток только в контакте '+s);
      const {x,z}=m.restart;
      // Нарушитель пятится от упавшего. За спиной уже стоит партнёр.
      const mate=foe.players[5], u=marker.group.position;
      mate.reset(u.x-s*1.15,u.z,s*Math.PI/2);
      let gap=Infinity;
      for(let frame=0;frame<600 && m.restart?.phase!=='ready';frame++) {
        step();
        if(m.restart?.phase==='dead')gap=Math.min(gap,u.distanceTo(mate.group.position));
      }
      ok(Number.isFinite(gap) && gap>=C.ai.shape.contest,'При отступлении осталось место для партнёра '+s);
      ok(m.restart?.phase==='ready' && !player.fall &&
        Math.hypot(x-ball.mesh.position.x,z-ball.mesh.position.z)<.01 &&
        foe.fieldPlayers.every(p=>Math.hypot(p.group.position.x-x,p.group.position.z-z)>=9.14),
        'Подъём, точка и дистанция соперников '+s);
      input.keys.add('KeyS');
      for(let frame=0;frame<7;frame++)step();
      input.keys.clear();
      for(let frame=0;frame<95 && m.state==='restart';frame++)step();
      ok(m.state==='play' && ball.vel.length()>1 && m.lastTouch?.team===t &&
        m.stats.foul[1-i]===count+1,'Пас со штрафного без второго свистка '+s);
    }
    return checks;
  } finally {
    matchRandom.next=seed;
    input.clear();input.suspended=held;
    m.clock=0;m.chooseTeam(team);m.kickoff(0);
  }
}
