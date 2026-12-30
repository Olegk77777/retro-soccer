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
