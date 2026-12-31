// Две команды без графики для проверок тренера. По умолчанию за первую
// играет человек, у соперника включена память.
import {CONFIG} from '../src/config.js';
import {tieLead} from '../src/europe.js';

export const L=CONFIG.field.length;

export function scene({power=1,human=0,press=1}={}) {
  const match={clock:600,state:'play',score:[0,0],possession:null,toucher:null,controlled:null,
    restart:null,shootout:null,notes:[],announce(text){this.notes.push(text);},
    ball:{mesh:{position:{x:0,y:.11,z:0}},vel:{x:0,y:0,z:0}},
    otherTeam(t){return this.teams[t===this.teams[0]?1:0];}};
  const ai={...CONFIG.ai,memory:{...CONFIG.ai.memory,power}};
  match.teams=[1,-1].map((side,k)=>{
    const t={side,match,ai:k===human ? CONFIG.ai : ai,plan:'auto',marks:new Map(),recovery:0,
      style:{pressK:press,tactics:{lines:[[1,2,3,4],[5,6,7,8],[9,10]]}},
      get ownGoalX(){return -this.side*L/2;},get opponents(){return match.otherTeam(this).players;},
      get coached(){return this!==match.humanTeam && !match.school;},
      get lead(){return tieLead(match.cup?.first,match.score)*(k ? -1 : 1);}};
    t.roster=t.players=Array.from({length:11},(_,i)=>({team:t,homeIdx:i,duty:i,isKeeper:!i,downT:0,tackleT:0,rot:0,
      name:'№ '+i,inDefence:i>0&&i<5,outlet:i>8,ability:{gap:1,pressure:1},fitness:{condition:.9,load:0},
      look:{skills:{finishing:50+i,instinct:50}},vel:{x:0,z:0},
      group:{position:{x:-side*(L/2-8*Math.floor((i+3)/4)),z:(i%4-1.5)*12}}}));
    t.defLineX=-side*(L/2-30);
    return t;
  });
  match.humanTeam=match.teams[human]||null;
  match.ball.mesh.position.x=0;
  const [us,them]=match.teams;
  return {match,us,them};
}
