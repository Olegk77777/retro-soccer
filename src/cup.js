// Жеребьёвка и параллельные матчи не расходуют
// случайные числа с поля. Для восстановления достаточно номера жеребьёвки
// и фактических результатов игрока. Силу линий фиксируем до первого тура.
import {sequence} from './match-random.js';
import {Series} from './penalties.js';

import {draw98, groups98, last16, july98} from '../data/france98.js';

import {clubGroups} from '../data/europe98.js';
import {leagueStages,europe98,leagueTable,leagueRound,tieLead} from './europe.js';

const letters='ABCDEFGH';
const rounds=['1-й тур','2-й тур','3-й тур'];
const finalStages=['Четвертьфинал','Полуфинал','Финал'];
const classic=[...rounds,...finalStages];
export const stages=[...rounds,'1/8 финала',...finalStages];
export const stagesFor=cup=>cup.version===3 ? leagueStages : cup.version===1 ? classic : stages;
export const whenAndWhere=game=>game.date ? game.date+' · '+game.city : game.city ?
  game.day+(game.group!=null || game.day>=27?' июня':' июля')+' · '+game.city : '';

function shuffle(list,roll) {
  for(let i=list.length-1;i>0;i--) {
    const j=Math.floor(roll()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  return list;
}

// Сохранённый до расширения турнир сохраняет прежнюю жеребьёвку и ход расчёта.
function smallCup(ids,roll) {
  const groups=[[],[],[]];
  for(let k=0;k<12;k+=3)
    shuffle(ids.slice(k,k+3),roll).forEach((id,i)=>groups[i].push(id));
  const rounds=[[[0,3],[1,2]],[[2,0],[3,1]],[[0,1],[2,3]]].map(pairs=>
    groups.flatMap((g,group)=>pairs.map(([i,j])=>({a:g[i],b:g[j],group}))));
  return {groups,rounds};
}

function france98(){
  const groups=draw98.map(row=>row.slice());
  const rounds=Array.from({length:3},(_,i)=>groups.flatMap((g,group)=>
    groups98[group].slice(i*2,i*2+2).map(([a,b,day,city])=>({a:g[a],b:g[b],group,day,city}))));
  return {groups,rounds};
}

export function createCup(teams,player,seed) {
  const ids=teams.map(t=>t.id);
  const clubs=ids.length===24, full=ids.length===32 || clubs;
  if((!full && ids.length!==12) || new Set(ids).size!==ids.length || !ids.includes(player) ||
    (full && !(clubs?clubGroups:draw98).flat().every(id=>ids.includes(id))) ||
    !Number.isInteger(seed) || seed<0 || seed>4294967295)throw Error('Неверная заявка Кубка');
  const roll=sequence(seed^0x1998);
  const {groups,rounds}=clubs ? europe98() : full ? france98() : smallCup(ids,roll);
  const ratings=teams.map(({id,attack,middle,defence,keeper,spot})=>full
    ? {id,attack,middle:middle??Math.round((attack+defence)/2),defence,keeper,spot}
    : {id,attack,defence,keeper,spot});
  const lot=shuffle(full ? groups.flat() : ids,roll);
  return {version:clubs?3:full?2:1,seed,player,groups,rounds,ratings,round:0,lot,results:[]};
}

export function currentGame(cup) {
  return cup.rounds[cup.round]?.find(m=>m.a===cup.player || m.b===cup.player) || null;
}

function table(cup,group,ids) {
  const rows=ids.map(id=>({id,group,played:0,points:0,for:0,against:0,diff:0,lot:cup.lot.indexOf(id)}));
  for(const games of cup.rounds.slice(0,3))for(const m of games){
    if(!m.score || !ids.includes(m.a) || !ids.includes(m.b))continue;
    for(const [i,id] of [m.a,m.b].entries()){
      const row=rows.find(t=>t.id===id);
      const [a,b]=[m.score[i],m.score[1-i]];
      row.played++;
      row.points+=a>b?3:a===b?1:0;
      row.for+=a; row.against+=b; row.diff+=a-b;
    }
  }
  return rows;
}
const compare=(a,b)=>b.points-a.points || b.diff-a.diff || b.for-a.for;
const rank=(a,b)=>compare(a,b)||a.lot-b.lot;

export function standings(cup,group) {
  if(cup.version===3)return leagueTable(cup,group);
  const rows=table(cup,group,cup.groups[group]);
  // При равенстве трёх общих показателей учитываем всю связанную
  // подгруппу, чтобы три победы по кругу не ломали порядок сортировки.
  if(cup.version===2 && rows.every(t=>!t.played))return rows;
  const tied=new Map();
  for(const t of rows) {
    const peers=rows.filter(row=>!compare(t,row));
    if(peers.length>1 && !tied.has(t.id))
      for(const r of table(cup,group,peers.map(p=>p.id)))tied.set(r.id,r);
  }
  return rows.sort((a,b)=>compare(a,b)||rank(tied.get(a.id),tied.get(b.id)));
}

export const thirds=cup=>cup.groups.map((_,i)=>standings(cup,i)[2]).sort(rank);

function quarters(cup) {
  const tables=cup.groups.map((_,i)=>standings(cup,i));
  const top=tables.map(t=>t[0]), seconds=tables.map(t=>t[1]), extra=thirds(cup).slice(0,2);
  // Двое лучших из занявших третьи места играют с победителями
  // соседних групп. Команды одной группы разводим до полуфинала.
  const [x,y]=extra.map(t=>t.group), z=3-x-y;
  return [[top[x],extra[1]],[seconds[x],seconds[y]],[top[y],seconds[z]],[top[z],extra[0]]]
    .map(([a,b])=>({a:a.id,b:b.id}));
}

export function winner(m) {
  if(!m.score)return null;
  const lead=tieLead(m.pens || m.forfeit ? null : m.first,m.pens || m.score);
  return lead===0?null:lead>0?m.a:m.b;
}
const loser=m=>winner(m)===m.a?m.b:m.a;
export function podium(cup){
  const last=cup.rounds[stagesFor(cup).length-1];
  if(cup.version===3)return last && winner(last[0])?[winner(last[0]),loser(last[0])]:[];
  return last && winner(last[1])?[winner(last[1]),loser(last[1]),winner(last[0])]:[];
}

function nextStage(cup,previous){
  const i=cup.round;
  if(cup.version===3){
    const roll=sequence(cup.seed^Math.imul(i,0x199899));
    return leagueRound(cup,previous,ids=>shuffle(ids,roll),winner);
  }
  if(i===3) {
    if(cup.version===1)return quarters(cup);
    const best=cup.groups.map((_,g)=>standings(cup,g));
    return last16.map(([a,b,day,city])=>({
      a:best[letters.indexOf(a)][0].id,b:best[letters.indexOf(b)][1].id,day,city,
    }));
  }
  const medals=i===stagesFor(cup).length-1;
  const pairs=medals
    ? [{a:loser(previous[0]),b:loser(previous[1]),bronze:true},
       {a:winner(previous[0]),b:winner(previous[1])}]
    : Array.from({length:previous.length/2},(_,j)=>({a:winner(previous[2*j]),b:winner(previous[2*j+1])}));
  if(cup.version===2)pairs.forEach((m,j)=>{[m.day,m.city]=july98[i-4][j];});
  return pairs;
}

// Упрощённая модель для параллельных матчей. Сила линий получается
// из карточек основы. У ответной игры два полных дополнительных тайма.
function simulate(m,teams,roll) {
  const sides=[m.a,m.b].map(id=>teams.find(t=>t.id===id));
  const chances=sides.map((t,i)=>{
    const other=sides[1-i];
    const attack=1.16+(t.attack-other.defence)*.046;
    // В старой версии центр не сохранялся. Сохраняем её результаты побитно.
    const build=t.middle==null ? 0 : (t.middle-other.middle)*.024+(other.defence-other.keeper)*.009;
    return Math.max(.45,Math.min(2.25,attack+build));
  });
  m.score=[0,0];
  m.times=[[],[]];
  for(let minute=0;minute<120;minute++){
    if(minute===90 && (m.group!=null || m.opening || winner(m)))return;
    if(minute===90 && m.first)m.extra=true;
    if(minute>90 && !m.first && winner(m))return;
    const r=roll()*90;
    if(r<chances[0]+chances[1]) {
      const side=r<chances[0]?0:1;
      m.score[side]++;
      m.times[side].push(minute);
      if(minute>=90 && !m.first)m.golden=true;
    }
  }
  if(winner(m))return;
  const series=new Series();
  while(series.winner==null) {
    const i=series.next;
    const p=.75+.005*(sides[i].spot-sides[1-i].keeper);
    series.record(roll()<p?'goal':'wide');
  }
  m.pens=series.score;
}

const valid=s=>Array.isArray(s)&&s.length===2&&s.every(n=>Number.isInteger(n)&&n>=0&&n<=999);

// Люди матча по номерам: голы с минутами, карточки, вышедшие на замену,
// сыгранное время. Поле дополняет счёт. Если оно повреждено или не сходится
// со счётом, отбрасываем только его, результат матча важнее.
function people(squad,score,forfeit) {
  const whole=max=>n=>Number.isInteger(n) && n>=0 && n<=max;
  const list=a=>Array.isArray(a) && a.length<=18 && a.every(whole(99));
  if(!Array.isArray(squad) || squad.length!==2 || !squad.every((s,i)=>
    s && Array.isArray(s.goals) && s.goals.length===(forfeit?0:score[i]) &&
    s.goals.every(g=>Array.isArray(g) && g.length===2 && whole(99)(g[0]) && whole(120)(g[1])) &&
    [s.yellow,s.red,s.on].every(list) && s.minutes && typeof s.minutes==='object' &&
    Object.entries(s.minutes).every(([n,t])=>whole(99)(+n) && whole(120)(t))))return null;
  return squad.map(({goals,yellow,red,on,minutes})=>
    ({goals:goals.map(g=>[...g]),yellow:[...yellow],red:[...red],on:[...on],minutes:{...minutes}}));
}

export function recordGame(cup,{score,pens,golden,forfeit,extra,squad}) {
  const game=currentGame(cup);
  const decisive=game && game.group==null && !game.opening;
  const draw=valid(score) && !tieLead(game?.first,score) && !forfeit;
  if(!game || !valid(score) || (forfeit && !(score[0]+score[1]===3 && score.includes(0))) ||
     (decisive && draw ? !valid(pens)||pens[0]===pens[1] : pens!=null) ||
     (golden && (game.first || !decisive || forfeit || Math.abs(score[0]-score[1])!==1)))throw Error('Незавершённый матч Кубка');
  const result={score:[...score]};
  if(pens)result.pens=[...pens];
  if(golden)result.golden=true;
  if(game.first && (extra || pens))result.extra=true;
  if(forfeit)result.forfeit=true;
  const crew=people(squad,score,forfeit);
  if(crew)result.squad=crew;
  Object.assign(game,result);
  cup.results.push(result);
  // Ручная заявка собиралась на этот матч.
  delete cup.lineup;
  // Если команда выбыла, доигрываем сетку до вручения кубка.
  do {
    const games=cup.rounds[cup.round];
    const roll=sequence(cup.seed^Math.imul(cup.round+1,0x9e3779b9));
    for(const m of games)if(!m.score)simulate(m,cup.ratings,roll);
    cup.round++;
    if(cup.round>=(cup.version===3?6:3) && cup.round<stagesFor(cup).length)cup.rounds.push(nextStage(cup,games));
  } while(cup.round<stagesFor(cup).length && !currentGame(cup));
}

// Состав, выбранный до матча. Действует только в указанном туре.
export function setLineup(cup,xi) {
  if(xi)cup.lineup={round:cup.round,xi:[...xi]};
  else delete cup.lineup;
}

export const saveData=({version,seed,player,results,ratings,lineup})=>
  ({version,seed,player,results,ratings,...(lineup?{lineup}:{})});
export function restoreCup(teams,data) {
  if(![1,2,3].includes(data?.version) || !Array.isArray(data.results) || data.results.length>stagesFor(data).length)return null;
  try {
    const ids=new Set(teams.map(t=>t.id));
    const validRating=v=>Number.isFinite(v) && v>=1 && v<=100;
    if(!Array.isArray(data.ratings) || data.ratings.length!==(data.version===3?24:data.version===2?32:12) ||
      !data.ratings.every(t=>ids.has(t.id) && (data.version===1 || validRating(t.middle)) &&
        [t.attack,t.defence,t.keeper,t.spot].every(validRating)))return null;
    const cup=createCup(data.ratings,data.player,data.seed);
    for(const result of data.results)recordGame(cup,result);
    const {round,xi}=data.lineup||{};
    if(round===cup.round && currentGame(cup) && Array.isArray(xi) && xi.length===11 && xi.every(Number.isInteger))setLineup(cup,xi);
    return cup;
  } catch {return null;}
}
