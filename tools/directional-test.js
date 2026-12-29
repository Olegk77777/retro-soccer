// Обложка. Проверяем один и тот же жест при атаке в разные ворота.
// Камера физически разворачивается, точка на экране остаётся справа.
export function checkDirectional({match:m,camera,input:i,ball,CONFIG:C}=window.DBG) {
  const rows=[],check=(v,title)=>{if(!v)throw Error(title+' · '+JSON.stringify(rows));rows.push(title);};
  const human=m.teams.indexOf(m.humanTeam),view=m.switchView;
  const kb=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  const suspended=i.suspended;
  try {
    i.suspended=false;
    for(const k of [0,1]) {
      i.clear();m.chooseTeam(k);m.kickoff(0);m.state='play';m.opening=6;m.introCam=null;
      const t=m.humanTeam,other=m.otherTeam(t),s=t.side;
      const [a,near,right,top]=t.fieldPlayers, holder=other.players[9];
      for(const [j,p] of m.allPlayers.entries())p.reset(-s*(22+j*.5),s*20,0);
      a.reset(0,0,0);near.reset(-s*5,0,0);right.reset(s*10,0,0);top.reset(0,-s*9,0);
      holder.reset(-s*6,0,0);holder.isToucher=true;
      m.toucher=holder;m.possession=other;ball.mesh.position.set(-s*5.6,C.ball.radius,0);
      for(const p of t.players) p.isToucher=p.hasBall=false;
      t.receiver=null;t.receiveTimer=0;m.setControlled(a,0);
      const cam=camera.clone();m.switchView=cam;
      cam.position.set(0,19,s*25);cam.lookAt(0,0,0);cam.updateMatrixWorld();
      kb('KeyQ',true);kb('ArrowRight',true);kb('ArrowRight',false);
      check(m.switchTarget(i.switchPreview)===right,'Метку видно до отпускания '+k);
      m.updateSwitching();check(m.controlled===a,'Ожидание выбора '+k);
      kb('KeyQ',false);m.updateSwitching();
      check(m.controlled===right && m.switchCd===C.ai.switch.manualHold,'Правая сторона экрана '+k);
      check(!i.consumeSwitch(),'Разовое нажатие '+k);
      m.setControlled(a,0);kb('ArrowRight',true);kb('KeyQ',true);kb('KeyQ',false);
      kb('ArrowRight',false);m.updateSwitching();
      check(m.controlled===near,'Обычная смена на бегу '+k);
      m.setControlled(a,0);i._switchQueued={x:0,z:-1};m.updateSwitching();
      check(m.controlled===top,'В глубину поля '+k);
      m.setControlled(a,0);right.downT=.6;i._switchQueued={x:1,z:0};m.updateSwitching();
      check(m.controlled===a,'Сбитый игрок недоступен '+k);right.downT=0;
      kb('KeyQ',true);kb('ArrowUp',true);kb('KeyW',true);kb('KeyW',false);
      kb('ArrowUp',false);kb('KeyQ',false);
      check(!i.consumeSwitch(),'Заброс сохраняет модификатор '+k);
      m.toucher=null;t.receiver=near;t.receiveTimer=.72;
      i._switchQueued={x:1,z:0};m.updateSwitching();
      check(m.controlled===near,'Приоритет адресата '+k);
      near.isToucher=true;m.toucher=near;i._switchQueued={x:0,z:-1};m.updateSwitching();
      check(m.controlled===near,'Защита владеющего '+k);
      t.receiver=null;t.receiveTimer=0;
    }
    return rows;
  } finally {
    m.switchView=view;i.clear();i.suspended=suspended;
    m.chooseTeam(human);m.kickoff(0);
  }
}
