// Явный выход из ловли на ведение. В новой вкладке с обложки.
import {matchRandom,sequence} from '../src/match-random.js';

export function checkKeeperFeet({match:m,input,ball,goals,CONFIG:C}) {
  const old=matchRandom.next,human=m.teams.indexOf(m.humanTeam),locked=input.suspended;
  const dt=1/60,b=ball.mesh.position,rows=[],errors=[];
  const key=(code,pressed)=>window.dispatchEvent(new KeyboardEvent(pressed?'keydown':'keyup',{code}));
  const step=(n=1)=>{while(n-->0) {
    input.update(dt);m.update(dt);ball.update(dt);goals.update(dt,m.allPlayers);
  }};
  try {
    input.suspended=false;
    for(const id of [0,1])for(const mode of ['side','back','sprint','run','pass','take','throw']) {
      input.clear();matchRandom.next=sequence(38);
      m.chooseTeam(id);m.kickoff(0);goals.reset();
      Object.assign(m,{state:'play',opening:6,introCam:null,clock:30,stoppage:0,score:[0,0]});
      const team=m.teams[id],s=team.side,k=team.keeper,foe=m.otherTeam(team).players[9];
      const arrow=s>0?'ArrowRight':'ArrowLeft',reverse=s>0?'ArrowLeft':'ArrowRight';
      for(const [i,p] of m.allPlayers.entries())p.reset(s*(-14+i),i-10,0);
      k.reset(-s*46,0,s*Math.PI/2);team.players[2].reset(-s*32,0,s*Math.PI/2);
      Object.assign(k.ai ||= {},{holding:true,act:null,holdAge:0});
      b.set(-s*45.6,1,0);ball.vel.set(0,0,0);ball.spin=0;
      m.setControlled(k);m.contact(k);m.toucher=k;m.possession=team;
      step(25);
      if(!k.ai.holding || m.controlled!==k)throw Error('Вратарь выпустил мяч сам');
      if(mode==='throw') {
        key('KeyS',true);step(5);key('KeyS',false);step(48);
        if(k.ai.holding || k.atFeet || m.controlled===k || !k.steps.keeper)errors.push('нет броска');
        rows.push({id,mode,thrown:!k.ai.holding});
        continue;
      }
      const prev=b.clone();
      key('ShiftLeft',true);step(2);
      if(mode==='run'){key(arrow,true);key('KeyE',true);}
      key('ShiftLeft',false);step();
      if(k.ai.holding || !k.atFeet || b.distanceTo(prev)>.23)throw Error('Не отпустил мяч с рук под ноги');
      step(50);
      if(k.feint || k.ai.holding || m.controlled!==k || b.y>C.ball.radius+.09)
        errors.push('потеря управления после выпуска');
      if(mode==='run') {
        const gap=b.distanceTo(k.group.position);
        if(!k.atFeet || !k.steps.balance || gap>1.56 || k.group.position.x*s< -45.5)
          errors.push('рывок '+JSON.stringify({id,gap,atFeet:k.atFeet,ball:b.toArray(),pos:k.group.position.toArray()}));
        rows.push({id,mode,gap});
        continue;
      }
      key(arrow,true);
      if(mode==='sprint')key('KeyE',true);
      step(49);
      matchRandom.next=()=>.64;
      if(mode==='pass') {
        key('KeyS',true);step(6);key('KeyS',false);step(8);
      } else if(mode==='take') {
        foe.reset(b.x,b.z,-s*Math.PI/2);
        m.contact(foe);m.toucher=foe;step(2);
      } else {
        key(arrow,false);key(mode==='back'?reverse:'ArrowUp',true);
        for(let j=0;j<27 && !k.feint;j++)step();
      }
      const row={id,mode,controlled:m.controlled===k,move:k.feint?.kind,
        released:!k.atFeet && !!k.steps.keeper,dist:b.distanceTo(k.group.position)};
      rows.push(row);
      if(mode==='take' || mode==='pass') {
        if(row.controlled || !row.released)errors.push(JSON.stringify(row));
      } else if(!row.controlled || row.move!==k.look.profile.moves[mode] || !k.steps.feint)
        errors.push(JSON.stringify(row));
    }
  } finally {
    input.clear();input.suspended=locked;matchRandom.next=old;m.chooseTeam(human);m.kickoff(0);
  }
  if(errors.length)throw Error(errors.join('\n'));
  return rows;
}
