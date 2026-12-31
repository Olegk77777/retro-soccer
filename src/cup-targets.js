// Три цели на турнир: место по силе команды, личная и на стиль игры.
// Выводятся из номера жеребьёвки и заявки, поэтому в сохранении их нет,
// а в уже начатом турнире они появляются сами. Проваленная цель ничего
// не отнимает: это повод сыграть иначе.
import {sequence} from './match-random.js';
import {currentGame,podium} from './cup.js';
import {CONFIG} from './config.js';
import {chronicle,squadOf,groupRounds} from './cup-memory.js';

const T=CONFIG.cup.targets;
export function plural(n,[one,few,many]) {
  const d=n%10, h=n%100;
  return n+' '+(d===1 && h!==11?one:d>1 && d<5 && (h<12 || h>14)?few:many);
}
const goals=n=>plural(n,['гол','гола','голов']);
const ladder={
  1:[[3,'Дойти до четвертьфинала'],[4,'Дойти до полуфинала'],[5,'Дойти до финала']],
  2:[[3,'Выйти из группы'],[4,'Дойти до четвертьфинала'],[5,'Дойти до полуфинала'],[6,'Дойти до финала']],
  3:[[6,'Выйти в четвертьфинал'],[8,'Дойти до полуфинала'],[10,'Дойти до финала']],
};

// Свои сыгранные матчи: счёт с нашей стороны и люди, если они записаны.
function played(cup) {
  return cup.results.map((_,i)=>{
    const game=cup.rounds[i].find(m=>m.a===cup.player || m.b===cup.player), side=game.a===cup.player?0:1;
    return {round:i,ours:game.score[side],theirs:game.score[1-side],crew:game.squad?.[side]};
  });
}

const count={
  late:list=>list.flatMap(m=>m.crew?.goals||[]).filter(g=>g[1]>75).length,
  joker:list=>list.reduce((n,{crew})=>n+(crew?crew.goals.filter(g=>crew.on.includes(g[0])).length:0),0),
  many:list=>new Set(list.flatMap(m=>m.crew?.goals||[]).map(g=>g[0]).filter(Boolean)).size,
  rout:list=>list.filter(m=>m.ours-m.theirs>=3).length,
  // Самая длинная серия без пропущенных.
  wall:list=>list.reduce(([best,run],m)=>m.theirs?[best,0]:[Math.max(best,run+1),run+1],[0,0])[0],
};
const titles={
  late:n=>goals(n)+' после 75-й минуты',
  joker:n=>n===1?'Гол вышедшего на замену':goals(n)+' вышедших на замену',
  many:n=>plural(n,['автор гола','разных автора голов','разных авторов голов']),
  rout:n=>(n===1?'Победа':plural(n,['победа','победы','побед']))+' в три мяча и крупнее',
  wall:n=>plural(n,['матч','матча','матчей'])+' подряд на ноль',
  clean:n=>'Не больше '+n+' карточек за группу',
};

export function targets(cup,men) {
  const roll=sequence(Math.imul(cup.seed^0x51ed270b,0x9e3779b1)), long=cup.version===3?1:0;
  const force=t=>t.attack+t.defence+(t.middle??(t.attack+t.defence)/2);
  const me=cup.ratings.find(t=>t.id===cup.player);
  const rank=cup.ratings.filter(t=>force(t)>force(me)).length/cup.ratings.length;
  const over=!currentGame(cup), list=played(cup);
  const state=(ok,lost)=>ok?'done':lost?'lost':'open';

  // Место
  const steps=ladder[cup.version], down=T.place.filter(edge=>rank>=edge).length;
  const step=steps[steps.length-down] || (down?steps[0]:null);
  const own=cup.rounds.flatMap((games,i)=>games.some(m=>m.a===cup.player || m.b===cup.player)?[i]:[]).pop();
  const bronze=cup.rounds[own].some(m=>m.bronze && (m.a===cup.player || m.b===cup.player));
  const top=step?step[0]===steps[steps.length-1][0]:true;
  const got=step ? own>=step[0] && !(top && bronze) : podium(cup)[0]===cup.player;
  const place={key:'place',label:'Место',title:step?.[1] || (long?'Выиграть Лигу корон':'Выиграть Кубок мира'),
    state:state(got,over || (top && bronze))};
  // Законченный турнир прежней версии: авторов голов мы не записывали.
  if(over && !list.some(m=>m.crew))return [place];

  // Личная: главный забивающий, вратарь или гол из второй линии.
  const {people}=chronicle(cup,men), all=people.get(cup.player), xi=squadOf(men,cup.player).slice(0,11);
  const reach=CONFIG.cup.rivals.goal, best=mates=>mates.reduce((a,p)=>
    reach[p.position]*p.threat**2>reach[a.position]*a.threat**2?p:a);
  const nine=best(xi), deep=best(xi.filter(p=>p.position!=='ST' && p!==nine)), sharp=nine.threat>=T.sharp;
  const pick=roll(), [strike,keep]=T.personal[sharp?'sharp':'plain'];
  const man=pick<strike?nine:pick<strike+keep?xi[0]:deep;
  const need=man===nine?T.goals[long]+(nine.threat>=T.sharp)+(nine.threat>=T.star):man===deep?T.deep[long]:T.dry[long];
  const have=man===xi[0]?all.get(man.number).dry:all.get(man.number).goals;
  const person={key:'man',label:'Игрок',man,title:man.name+' · '+(man===xi[0]?
    plural(need,['матч','матча','матчей'])+' на ноль':goals(need)),have,need,state:state(have>=need,over)};

  // Стиль. Сильных просим о разгромах, слабых — о порядке и терпении.
  const pool=T.style[rank<.34?0:rank<.67?1:2].filter(k=>k!=='wall' || man!==xi[0]);
  const key=pool[Math.floor(roll()*pool.length)], limit=T.need[key][long];
  const style={key,label:'Стиль',title:titles[key](limit),need:limit};
  if(key==='clean'){
    const group=list.filter(m=>m.round<groupRounds(cup));
    style.have=group.reduce((n,{crew})=>n+(crew?crew.yellow.length+crew.red.length:0),0);
    style.state=state(style.have<=limit && group.length===groupRounds(cup),style.have>limit);
  } else {
    style.have=count[key](list);
    style.state=state(style.have>=limit,over);
  }
  return [place,person,style];
}
