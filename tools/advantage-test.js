// Свежая вкладка на обложке. Арбитр должен вспомнить место сноса,
// даже если за время ожидания сбитого увело в сторону.
export function checkAdvantage({match:m,ball,CONFIG:C}=window.DBG) {
  const checks=[],check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
  const who=m.teams.indexOf(m.humanTeam);
  m.chooseTeam(-1);m.kickoff(0);m.clock=1;
  try {
    for(const [i,t] of m.teams.entries()) {
      const other=m.teams[1-i], victim=t.players[6], runner=t.players[9], back=other.players[3];
      const s=t.side;
      const start=(x=18,go=true)=>{
        m.kickoff(i);m.state='play';m.possession=t;
        for(const [j,p] of m.allPlayers.entries()) p.group.position.set(0,0,j-11);
        victim.group.position.set(x*s,0,3);
        runner.group.position.set((x+10)*s,0,3);
        back.group.position.set((x-1)*s,0,3);
        ball.mesh.position.set((x+2)*s,C.ball.radius,3);
        ball.vel.set(go ? 14*s:0,0,0);
        m.lastTouch=m.kickedBy=victim;
        victim.startFall(.97);
        m.foul(back,victim);
        m.updateHUD();
      };
      const count=m.stats.foul[1-i],lost=m.stoppage;
      start();
      check(m.state==='play' && !!m.advantage && m.officials.referee.call?.type==='advantage','Сигнал играть '+s);
      check(!m.hud.advantage.hidden && ball.vel.x*s===14,'Плашка и скорость передачи '+s);
      check(m.stats.foul[1-i]===count+1 && m.stoppage===lost,'Нарушение без остановки '+s);
      victim.group.position.set(32*s,0,5);
      check(!m.onDelivery(back),'Нельзя бить после возврата к штрафному '+s);
      check(m.restart?.type==='free' && m.restart.team===t && m.restart.x===18*s && m.restart.z===3 &&
        m.stats.foul[1-i]===count+1 && !m.toucher && ball.vel.x===14*s && !m.advantage,'Возврат на точку один раз '+s);
      start();
      for(let n=0;n<110 && m.advantage;n++){
        m.update(1/60);
        if(ball.update(1/60)==='goal') m.onGoal();
      }
      check(!m.advantage && m.state==='play' && m.lastTouch===runner,'Живой приём мяча после фола '+s);
      start();m.contact(runner);m.onDelivery(runner);
      check(!m.advantage && m.state==='play' && m.contact(back),'Розыгрыш состоялся '+s);
      start();ball.mesh.position.z=37;m.checkOutOfPlay();
      check(m.restart?.type==='free' && !m.advantage,'Пас ушёл в аут '+s);
      start();m.offside={beyond:[runner]};
      check(!m.contact(runner) && m.restart?.type==='free','Вне игры после нарушения '+s);
      start();m.updateAdvantage(C.match.advantage.wait+.01);
      check(m.restart?.type==='free' && !m.advantage,'Никто не успел на передачу '+s);
      start(18,false);check(m.restart?.type==='free','Мяч остался на месте '+s);
      start(39);check(m.restart?.type==='penalty','Снос в штрафной '+s);
      start();ball.mesh.position.x=s*(C.field.length/2+.14);m.onGoal();
      check(!m.advantage && m.state==='goalpause' && m.score[i]===1,'Гол засчитан '+s);
      m.score[i]=0;
      start();ball.mesh.position.x=-s*(C.field.length/2+.14);m.onGoal();
      check(!m.advantage && m.restart?.type==='free' && !m.score[1-i],'Соперник не получает гол на отменённой атаке '+s);
    }
  } finally {m.clock=0;m.chooseTeam(who);m.kickoff(0);}
  return checks;
}
