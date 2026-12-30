import {matchRandom,sequence} from '../src/match-random.js';
import {updateKeeper} from '../src/ai/goalkeeper.js';

// На обложке матча с Парагваем, до свистка. Отдельная вкладка для каждой стороны.
export function checkKeeperKick({match:m,ball,input,goals,CONFIG:c} = window.DBG) {
  const team=m.teams.find(t=>t.keeper.ability.traits.keeperKick);
  if(!team)throw Error('Открой матч с исполнителем штрафных в воротах');
  const p=team.keeper, dt=1/60, side=team.side, saved=input.suspended;
  const check=(v,reason)=>{if(!v)throw Error(reason+' · '+m.state+' · '+p.group.position.x.toFixed(1));};
  const step=()=>{
    input.update(dt);
    m.update(dt);
    if(m.state==='play'){
      ball.update(dt);
      goals.update(dt,m.allPlayers);
    }
  };
  const key=(code,down)=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code}));
  const outcomes=[], roll=matchRandom.next;
  try {
    input.suspended=false;
    matchRandom.next=sequence(1998);
    for (const action of ['KeyD','KeyS','cpu']) {
      input.clear();
      m.chooseTeam(action==='cpu'?2:m.teams.indexOf(team));
      m.kickoff(0);
      m.state='play';m.introCam=null;
      m.clock=90;
      m.beginRestart('free',team,side*27,-2);
      for(let i=0;i<150 && m.restart?.phase==='dead';i++)step();
      check(m.restart?.taker===p && p.group.position.x*side>22,'Позиция у мяча');
      if(action!=='cpu'){
        check(m.controlled===p,'Курсор вратаря');
        key(action,true);
        for(let i=0;i<18;i++)step();
        key(action,false);
      }
      for(let i=0;i<210 && m.state==='restart';i++)step();
      check(m.state==='play' && m.controlled!==p && ball.vel.length()>2,'Передача управления');
      if(action!=='KeyS'){
        check(m.shotBy===p && ball.vel.x*side>15,'Прямой удар');
        check(m.findScorer(m.teams.indexOf(team))===p,'Автор прямого удара');
        check(p.lastKick?.foot===p.dominantFoot,'Удар ведущей ногой');
      }
      // Следим за реальным возвращением и не даём улетевшему мячу
      // прервать пробу следующим стандартом или голом.
      const x=p.group.position.x;
      ball.mesh.position.set(0,c.ball.radius,0);
      ball.vel.set(0,0,0);
      const gap=()=>Math.abs(p.group.position.x-team.ownGoalX);
      for(let i=0;i<120;i++)step();
      check((x-p.group.position.x)*side>5 && gap()>45 && !p.ai?.holding,'Возвращение без телепортации');
      let i=0;
      // Новый фол у центрального круга прервал бы игру до возвращения.
      // Первые две секунды прошли всем составом, дальше ведём только вратаря.
      while(gap()>c.field.boxDepth && i++<960)updateKeeper(p,dt,ball);
      check(gap()<=c.field.boxDepth,'Вернулся в свою штрафную');
      updateKeeper(p,dt,ball);
      check(!p.gk.returning,'Вновь играет как вратарь');
      outcomes.push([action,side,Math.round((120+i)*dt*10)/10]);
    }
    return outcomes;
  } finally {
    matchRandom.next=roll;
    key('KeyS',false);key('KeyD',false);input.clear();input.suspended=saved;
  }
}

// После удара снимаем стенку и оставляем пустой створ. Мяч доходит
// до линии по своей траектории. Исполнитель уже бежит обратно.
export function checkKeeperGoal({match:m,ball,input,goals}=window.DBG) {
  const team=m.teams.find(t=>t.keeper.ability.traits.keeperKick);
  if(!team)throw Error('Нужен матч с Парагваем');
  const p=team.keeper,id=m.teams.indexOf(team),s=team.side,dt=1/60;
  const saved=matchRandom.next,blocked=input.suspended,side=m.teams.indexOf(m.humanTeam);
  const key=down=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code:'KeyD'}));
  function tick() {
    input.update(dt);m.update(dt);
    if(m.state==='play' || m.state==='goalpause') {
      const event=ball.update(dt);
      goals.update(dt,m.allPlayers);
      if(event==='goal')m.onGoal();
    }
  }
  try {
    input.suspended=false;
    matchRandom.next=sequence(1998);
    input.clear();m.chooseTeam(id);m.kickoff(0);goals.reset();
    Object.assign(m,{state:'play',introCam:null,clock:90,score:[0,0]});
    m.contact(team.players[9]); // до штрафного мяч был у нападающего
    m.beginRestart('free',team,s*27,-2);
    for(let n=0;n<150 && m.restart?.phase==='dead';n++)tick();
    if(m.restart?.taker!==p)throw Error('Исполнитель штрафного');
    key(true);
    for(let n=0;n<18;n++)tick();
    key(false);
    for(let n=0;n<210 && m.state==='restart';n++)tick();
    if(m.shotBy!==p || m.state!=='play')throw Error('Не выполнен удар');
    for(const [i,q] of m.allPlayers.entries())if(q!==p)q.reset(s*(2+i),i%2?25:-25,0);
    for(let n=0;n<120 && m.state==='play';n++)tick();
    const speed=s*p.vel.x;
    if(m.state!=='goalpause' || m.score[id]!==1 || speed>=0)throw Error('Удар по пустым воротам');
    if(m.celebration.scorer!==p || m.fixture.goals[m.fixture.goals.length-1]?.name!==p.name ||
       m.replay.players[m.replay.scorerIndex]!==p)throw Error('Вратарь потерял гол в титре или повторе');
    for(let n=0;n<60;n++)tick();
    if(p.cheer<.45 || !m.celebration.cam)throw Error('Камера не перешла к вратарю');
    const height=bone=>bone.getWorldPosition(p.group.position.clone()).y;
    if(p.steps.limbs.some(arm=>height(arm.hand)<height(arm.arm)+.2))throw Error('Вратарь не поднял перчатки');
    return {id,name:p.name,speed,cheer:p.cheer};
  } finally {
    key(false);input.clear();input.suspended=blocked;matchRandom.next=saved;
    m.chooseTeam(side);m.returnToCover();
  }
}
