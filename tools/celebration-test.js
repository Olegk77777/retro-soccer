// Отдельная вкладка на обложке. Проверяем движение от засчитанного
// мяча до крупного плана, не подменяя физику шага и позы игрока.
import { matchRandom, sequence } from '../src/match-random.js';

export function checkGoalFlow({match:m,input,ball,goals,CONFIG:C}) {
  if(m.state!=='intro' || !m.teams[0].players[9].steps) throw Error('Нужна загруженная обложка');
  const dt=1/60, saved=matchRandom.next, blocked=input.suspended, human=m.teams.indexOf(m.humanTeam);
  const rows=[], fail=[];
  function tick() {
    input.update(dt);
    m.update(dt);
    if(m.state==='goalpause') {ball.update(dt);goals.update(dt,m.allPlayers)}
  }
  try {
    input.suspended=false;
    for(const id of [0,1]) for(const kind of ['run','stand','near','head','across','slide']) {
      matchRandom.next=sequence(38);
      m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const t=m.teams[id],s=t.side,p=t.players[9], q=p.group.position;
      const slide=kind==='slide',near=kind==='near',head=kind==='head',run=kind==='run',across=kind==='across';
      const line=C.field.length/2;
      p.reset(s*(near?line-1.35:39),near?2.5:0,s*Math.PI/2);
      p.vel.set((run?6:near?5:head?2:0)*s,0,across?-5:0);
      const mate=t.players[7];
      mate.reset(s*34,5,0);
      m.contact(p);m.shotBy=p;
      if(slide) {
        p.startTackle(s,0);
        p.tackleT=.19;p.tackleHit=true;
      }
      if(head) {
        p.startJump(.1,.46);
        for(let n=0;n<6;n++)p.aiUpdate(dt,{x:.31*s,z:0});
      }
      ball.mesh.position.set((line+.2)*s,.8,0);ball.vel.set(15*s,.1,0);ball.spin=0;
      const start=q.clone(), prev=q.clone();
      m.onGoal();
      const record=m.replay.elapsed;
      let vx=0,early=0,hands=0,minSpeed=100,largest=0,edge=100,shift=0;
      let mix=0,zoomStep=0,dip=0,lift=0,cheer=0,air=0,at=0,first=0;
      for(let n=1;n<=140;n++) {
        tick();
        const speed=Math.hypot(p.vel.x,p.vel.z);
        minSpeed=Math.min(speed,minSpeed);
        largest=Math.max(q.distanceTo(prev),largest);
        vx=Math.max(vx,Math.abs(p.cheer-cheer));
        if(p.cheer>0 && !first)first=n;
        if(n===10) early=across?start.z-q.z:(q.x-start.x)*s;
        if(n===1 && head)lift=q.y;
        if((p.jumpT>0 || p.tackleT>0 || p.downT>0) && p.cheer>0)air++;
        if(n===(slide ? 105 : 56)) {
          shift=q.distanceTo(start);
          hands=p.steps.limbs.filter(l=>l.hand.getWorldPosition(q.clone()).y>l.arm.getWorldPosition(q.clone()).y+.2).length;
        }
        if(Math.abs(q.z)<C.goal.width/2+.5)edge=Math.min(edge,line-q.x*s);
        const k=m.celebration.cam?.mix??0;
        if(k<mix-1e-6)dip++;
        zoomStep=Math.max(zoomStep,k-mix);
        if(m.state==='celebration' && !at)at=n;
        mix=k;prev.copy(q);cheer=p.cheer;
      }
      const row={id,kind,early,shift,hands,minSpeed,largest,edge,vx,first,at,lift,air,mix,dip,zoomStep};
      rows.push(row);
      if(m.score[id]!==1 || m.celebration.scorer!==p || !at ||
          Math.abs(m.replay.elapsed-record-140*dt)>.001 ||
          ((run||across) && (early<.72 || minSpeed<2.2)) ||
          shift<1.4 || hands!==2 || first<4 || first>(slide ? 72 : 36) || vx>.12 || largest>.19 ||
          air || (head && lift<.41) || (slide && (p.downT>0 || p.slideRecover || p.tackleT>0)) || (near && edge<.1) ||
          dip || mix<.99 || zoomStep>.035) fail.push(row);
      m.kickoff(1-id);
      if(m.celebration.active || m.celebration.cam || p.cheer || p.steps.goalLift ||
          m.allPlayers.some(q=>q.goalReaction))throw Error('На центре осталась реакция на гол');
    }
    // Настоящий удар в пустой створ с отпущенным направлением.
    // Никакого празднования, пока мяч ещё не пересёк линию.
    for(const id of [0,1]) {
      input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
      matchRandom.next=sequence(38);
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const t=m.teams[id],s=t.side,p=t.players[9];
      for(const other of m.allPlayers)if(other!==p)other.reset(-28*s,other.homeIdx*3-16,0);
      p.reset(40*s,0,s*Math.PI/2);
      p.vel.set(6*s,0,0);
      ball.mesh.position.set(40.56*s,C.ball.radius,0);ball.vel.set(0,0,0);
      m.setControlled(p,.72);m.contact(p);m.toucher=p;p.isToucher=true;
      p.shoot(.58,input,ball);
      let flight=0,early=false;
      while(flight<80 && m.state==='play') {
        input.update(dt);m.update(dt);
        if(p.cheer || p.goalReaction || m.celebration.active)early=true;
        const event=ball.update(dt);goals.update(dt,m.allPlayers);
        if(event==='goal')m.onGoal();
        flight++;
      }
      const momentum=s*p.vel.x, carry=s*p.group.position.x-40;
      for(let i=0;i<30;i++)tick();
      const row={id,kind:'strike',flight,momentum,carry,early,cheer:p.cheer,score:m.score[id]};
      rows.push(row);
      if(m.score[id]!==1 || !flight || carry<.85 || momentum<.35 || early || p.cheer<.45)fail.push(row);
    }
    if(fail.length)throw Error('Переход после гола '+JSON.stringify(fail));
    return rows;
  } finally {
    input.clear();input.suspended=blocked;matchRandom.next=saved;
    m.chooseTeam(human);m.returnToCover();
  }
}
