// В отдельной вкладке на обложке после загрузки игроков.
// Подкат с двух сторон, немедленный свисток, борьба за свободный мяч.
import {Winter} from '../src/winter.js';
import {ReviewView} from '../src/review-view.js';
import {matchRandom,sequence} from '../src/match-random.js';
const dt=1/60;

export function collide({match:m,ball:b,input,CONFIG:C},
    {team=0,side=1,slot=9,clean=false,glance=false,miss=false,pass=false,after=null,
      preparing=false,run=4.7,x=16,z=3}={}) {
  m.clock=0;m.chooseTeam(team);m.kickoff(team);
  m.state='play';m.opening=7;m.introCam=null;m.clock=1284;m.stoppage=0;
  input.clear();
  const t=m.teams[team],s=t.side;
  const victim=t.roster[slot],defender=m.otherTeam(t).roster[3];
  for(const q of m.teams)for(const [i,p] of q.roster.entries())
    p.reset(-q.side*(i?26+i:49),i?-26+i*4.8:0,q.side*Math.PI/2);
  victim.reset(x*s,z,s*Math.PI/2);
  for(let j=0;j<29;j++)victim.aiUpdate(dt,{x:s*run/5.7,z:0});
  victim.group.position.set(x*s,0,z);
  victim.vel.set(run*s,0,0);
  victim.shadow.position.setX(x*s).setZ(z);
  b.reset();b.mesh.position.set((x+.57)*s,C.ball.radius,z);
  m.possession=t;m.setControlled(victim,1);
  m.contact(victim);m.toucher=victim;
  victim.isToucher=victim.keptTouch=victim.hasBall=victim.controlling=true;
  if(preparing) {
    victim.chargeRun=victim.strikeContactLock=true;
    victim.pendingStrike={kind:'instep'};
    victim.jumpAge=0;victim.jumpT=.7;victim.jumpDelay=.19;
    victim.feint={t:0};
    t.receiver=victim;t.receiveTimer=.7;
  }
  const dx=(clean || miss ? -1 : 1)*s,dz=glance ? 0 : s*side*(clean || miss ? .32 : .15);
  const end=victim.group.position.clone();
  end.x-=dx*(glance?.07:.88);
  end.z-=glance ? side*s*.64 : dz*.88;
  const lead=glance ? 1.92 : 1.6;
  defender.reset(end.x-dx*lead,end.z-dz*lead,Math.atan2(dx,dz));
  defender.startTackle(dx,dz);
  // Дать клипу развернуть ногу до контакта. При чистом отборе первым
  // должен быть настоящий удар бутсой до сближения с соперником.
  for(let j=0;j<7;j++) {
    defender.tackleT-=dt;
    defender.aiUpdate(dt,defender.tackleDir);
  }
  if(clean) {
    defender.strikePointWorld('tackle',b.mesh.position);
    defender.updateTackle(dt,b);
    if(!defender.tackleHit || defender._tackleVictim)throw Error('Нет первого касания мяча');
    const wait=after==='late' ? 12 : after==='ricochet' || after==='kick' ? 3 : 7;
    for(let j=0;j<wait;j++) {
      b.update(dt);
      defender.updateTackle(dt,b);
      defender.aiUpdate(dt,defender.tackleDir);
    }
    if(after==='rebound' || after==='ricochet')m.contact(victim);
    if(after==='kick')victim.sendBall(b,{x:s,z:0},12,0);
  }
  defender.group.position.copy(end);
  if(miss)b.mesh.position.set(x*s,C.ball.radius,z+side*s*.95);
  if(pass) {
    t.roster[5].reset((x+10)*s,z,s*Math.PI/2);
    b.mesh.position.set((x+2)*s,C.ball.radius,z);
    b.vel.set(14*s,0,0);
    m.lastTouch=m.kickedBy=victim;
  }
  defender.updateTackle(dt,b);
  return {victim,defender};
}

export function checkFalls(game=window.DBG) {
  const {match:m,ball:b,goals,input,CONFIG:C,camera,camLook,crt}=game;
  const checks=[],original=matchRandom.next,team=m.teams.indexOf(m.humanTeam),held=input.suspended;
  const ok=(x,label,detail='')=>{if(!x)throw Error(label+' '+JSON.stringify(detail));checks.push(label);};
  const step=()=>{
    input.update(dt);
    m.update(dt);
    if(!m.inCut && !m.interval && m.state!=='replay' && m.state!=='celebration') {
      const event=b.update(dt);goals.update(dt,m.allPlayers);
      if(event==='goal')m.onGoal();
    }
  };
  try {
    input.suspended=false;matchRandom.next=sequence(38);
    for(const i of [0,1])for(const side of [1,-1]) {
      const title=' '+i+'/'+side;
      const miss=collide(game,{team:i,side,miss:true,x:side===1?16:43});
      ok(miss.defender.tackleFoul && !miss.defender.tackleHit && miss.victim.fall?.rough &&
        m.restart?.type===(side===1?'free':'penalty'),'Снос мимо мяча у ног владельца'+title);
      const {defender:late}=collide(game,{team:i,side,pass:true});
      ok(late.tackleFoul && !late.tackleHit && m.advantage?.offender===late &&
        m.state==='play','После сноса судья дал закончить передачу'+title);
      const speed=b.vel.clone();
      late.strikePointWorld('tackle',b.mesh.position);
      late.updateTackle(dt,b);
      ok(!late.tackleHit && m.advantage && b.vel.equals(speed),'Нельзя сорвать преимущество тем же подкатом'+title);
      const bounce=collide(game,{team:i,side,clean:true,after:'ricochet'});
      ok(bounce.defender.tackleHit && !bounce.defender.tackleFoul && bounce.victim.fall &&
        m.state==='play','Мгновенный рикошет после чистого отбора'+title);
      for(const after of ['late','rebound','kick']) {
        const q=collide(game,{team:i,side,clean:true,after});
        ok(q.defender.tackleHit && q.defender.tackleFoul && q.victim.fall?.rough,
          (after==='late'?'Запоздалый снос':after==='kick'?'Снос после передачи':'Снос после подбора')+title);
      }
      const {victim:p}=collide(game,{team:i,side,clean:true,preparing:true});
      input.keys.add(i?'ArrowLeft':'ArrowRight');
      input.keys.add('ShiftLeft');
      ok(!p.jumpT && !p.feint && !p.chargeRun && !p.pendingStrike && !p.strikeContactLock &&
        !p.team.receiver && !p.team.receiveTimer,'Сброшены финт, удар и ожидание передачи'+title);
      ok(p.fall?.side===side && m.state==='play' && b.vel.length()>1,'Сначала мяч, затем потеря опоры'+title);
      ok(!p.isToucher && !p.hasBall && !p.keptTouch && !p.controlling && m.toucher!==p,'Отпускает мяч сразу'+title);
      const before=p.rot,steps=p.steps,point=b.vel.clone();
      const boots=steps.limbs.map(q=>q.foot.quaternion.clone());
      let lowest=5,palm=5,feet=5,head=5,first=0,rest=0,rise=0,turned=0,ankle=0;
      for(let j=0;j<305 && p.fall;j++) {
        step();
        if(j===0)ok(m.controlled!==p && m.controlled?.team===p.team,'Пульт у партнёра'+title);
        if(!p.fall)break;
        if(m.toucher===p || p.controlling || p.hasBall || p.isToucher || p.pendingStrike)
          throw Error('Владение на земле '+title+' '+j);
        turned=Math.max(turned,Math.abs(p.rot-before));
        if(p._fallPhase==='down') {
          rest+=dt;
          if(j===111) {
            // Случайный отскок прямо под ноги не возвращает управление.
            const saved=b.mesh.position.clone();
            b.mesh.position.copy(p.group.position).setY(C.ball.radius);
            m.updateToucher(dt);
            ok(!p.isToucher && m.toucher!==p,'Не забрал отскок лёжа'+title);
            b.mesh.position.copy(saved);
          }
        }
        if(p._fallPhase==='rise')rise+=dt;
        for(const [leg,q] of steps.limbs.entries()) {
          if(j*dt<C.player.fall.entry) {
            if(Math.abs(q.foot.quaternion.lengthSq()-1)>.0001)throw Error('Искажён поворот бутсы'+title);
            ankle=Math.max(ankle,boots[leg].angleTo(q.foot.quaternion));
            boots[leg].copy(q.foot.quaternion);
          }
          const knee=q.lower.getWorldPosition(point).y;
          const wrist=q.hand.getWorldPosition(point).y;
          const toe=q.toe.getWorldPosition(point).y;
          lowest=Math.min(lowest,knee);
          palm=Math.min(palm,wrist);
          feet=Math.min(feet,toe);
        }
        const height=steps.head.getWorldPosition(point).y;
        head=Math.min(head,height);
        if(height<.48 && !first)first=j;
      }
      ok(ankle<.48,'Стопа не выворачивается при зацепе'+title,ankle);
      ok(first>=31 && first<=54 && head>.11,'Плечо опускается без скачка'+title,[first,head]);
      ok(turned<.01 && rest>=C.player.fall.minRest-dt && rise>=1.13,'Пауза и подъём'+title,[turned,rest,rise]);
      ok(lowest>.018 && palm>.02 && feet>-.035,'Колени, кисти и бутсы над газоном'+title,[lowest,palm,feet]);
      ok(!p.downT || p.downT<0,'Закончил подъём'+title);
      const foul=collide(game,{team:i,side,clean:false,slot:i?6:10,x:side===1?14:43});
      const q=foul.victim,expected=side===1?'free':'penalty';
      ok(m.restart?.type===expected && q.fall?.rough,'Нарушение и продолжение падения'+title);
      let pause=0,stamp,film=0,checked=false;
      // Отдельный журнал снега, чтобы не менять условия матча на обложке.
      const winter=new Winter(game.scene,game.renderer);
      winter.centers=new Float32Array(128);
      winter.shapes=new Float32Array(128);
      winter.active=true;
      const field={state:'restart',ball:{mesh:{position:{y:1}}},replay:{players:[q]}};
      const ground=game.scene.userData,shadows=ground.shadows;
      const photo=()=>{
        shadows.update(ground.light.weights,camera,null,b);
        const n=shadows.mesh.count;
        return shadows.mesh.instanceMatrix.array.slice(0,n*16);
      };
      let lying=0,palmPath=0;
      const anchors=new Map(),elbows=new Map();
      let headRoom=Infinity,elbowStep=0;
      const whistle=m.restart;
      const distance=()=>Math.hypot(b.mesh.position.x-q.group.position.x,b.mesh.position.z-q.group.position.z);
      const start=distance();
      ok(start>.56 && start<.58 && b.vel.length()>0,'Мяч остался там, где закончился отбор'+title,[start,b.vel.length()]);
      for(let j=0;j<550 && m.restart?.phase!=='ready';j++) {
        step();
        if(q.fall) {
          field.replay.elapsed=m.replay.elapsed;
          winter.step(field);
          const rise=1-q.downT/q.fall.rise;
          if(rise>.53 && rise<.88) {
            const height=q.steps.head.getWorldPosition(point).y;
            headRoom=Math.min(headRoom,height-q.steps.hips.getWorldPosition(point).y);
          }
          if(rise>.13 && rise<.84)for(const leg of q.steps.limbs) {
            leg.fore.getWorldPosition(point);
            if(!elbows.has(leg))elbows.set(leg,point.clone());
            const prev=elbows.get(leg);
            elbowStep=Math.max(elbowStep,prev.distanceTo(point));
            prev.copy(point);
          }
          // От переноса на колени до первого отрыва кисти от земли.
          if(rise>.08 && rise<.27) for(const leg of q.steps.limbs) {
            leg.hand.getWorldPosition(point);
            if(!anchors.has(leg))anchors.set(leg,point.clone());
            palmPath=Math.max(palmPath,point.distanceTo(anchors.get(leg)));
          }
        }
        if(q._fallPhase==='down')pause+=dt;
        if(m.restart?.recovery) {
          stamp??=m.clock;
          if(stamp!==m.clock || m.inCut!==m.restart.recovery)throw Error('Потеря времени в перебивке');
          film+=dt;
          if(!checked && q._fallPhase==='down' && pause>.55) {
            checked=true;
            const time=q.downT,limit=shadows.mesh.instanceMatrix.count;
            const normal=photo();
            try {
              q.downT=0;
              const replay=photo();
              ok(normal.length/16<=limit && replay.length===normal.length && normal.every((n,j)=>n===replay[j]),
                'Тень определяется позой, включая перемотку'+title);
            } finally {q.downT=time;}
            const records=winter.excerpt(0,field.replay.elapsed);
            const body=records?.shapes?.some((n,j)=>j%4===3 && n>.20);
            ok(body,'След корпуса в снегу'+title);
            lying=winter.count;
            field.replay.playing=true;winter.step(field);field.replay.playing=false;
            ok(winter.count===lying,'Повтор не добавляет следов'+title);
            ok(distance()>1.22,'Мяч откатился от падающего'+title,distance());
            const sample=()=>JSON.stringify([q.downT,q.fall,q._fallPhase,b.mesh.position,b.vel,q.group.position,
              m.clock,m.restart.recovery.t,q.poseBlend.bones.map(n=>[n.position,n.quaternion])]);
            const live=sample(),v=new ReviewView(m,crt);
            v.prepare();v.seek(v.to-.1*m.replay.rate);
            try {
              v.show(camera,camLook,0);
              ok(q.steps.head.getWorldPosition(point).y<.63 && q.replayFocus>.3,'Поза и гримаса в повторе'+title,
                [q.steps.head.getWorldPosition(point).y,q.replayFocus]);
            } finally {v.restore();}
            ok(sample()===live,'Перемотка вернула позу и время подъёма'+title);
          }
        }
      }
      ok(headRoom>.14 && headRoom<1 && elbowStep<.14,'Перенос веса без кувырка или скачка локтя'+title,[headRoom,elbowStep]);
      ok(anchors.size===2 && palmPath<.045,'Упор на обе ладони без проскальзывания'+title,palmPath);
      ok(winter.shapes.some((n,j)=>j%4===3 && n>.134 && n<.18),
        'При опоре на колено остаётся узкий след'+title);
      ok(checked && b.mesh.position.x===whistle.x && b.mesh.position.z===whistle.z && !b.vel.length(),
        'Мяч на точке только при расстановке'+title);
      ok(pause>=1 && film>2.6,'После свистка остаётся на газоне'+title,[pause,film]);
      ok(!q.fall && !q._fallPhase && !m.inCut && m.restart?.phase==='ready','Карточка и стандарт после восстановления'+title);
      const brush=collide(game,{team:i,side,clean:true,glance:true});
      ok(brush.defender.tackleHit && brush.defender._tackleVictim===brush.victim &&
        !brush.victim.fall && m.state==='play','Зацеп вскользь'+title);
      for(let j=0;j<29;j++)brush.victim.aiUpdate(dt,{x:0,z:0});
      ok(!brush.victim.oneShot && brush.victim.steps.hips.getWorldPosition(point).y>.78,'Остался на ногах'+title);
    }
    const {victim:q}=collide(game);
    const tag=document.getElementById('foul-call');
    for(let j=0;j<160 && !m.restart?.recovery;j++)step();
    ok(!tag.hidden && tag.textContent.includes(q.name) && !m.controlledMarker.visible,'Титр пострадавшего');
    for(let j=0;j<32;j++)step();
    tag.click();step();
    ok(!m.restart?.recovery && tag.hidden && !document.body.classList.contains('recovering'),'Титр пропускает перебивку');
    for(let j=0;j<390 && m.restart?.phase!=='ready';j++)step();
    ok(!q.fall && !q.downT && !m.inCut && m.restart?.phase==='ready' && !b.vel.length(),'Пропуск не разыгрывает штрафной');
    return checks;
  } finally {
    input.clear();input.suspended=held;matchRandom.next=original;
    m.clock=0;m.chooseTeam(team);m.kickoff(0);
  }
}
