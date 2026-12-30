// Кубок на двенадцать команд. Жеребьёвка и чужие матчи не расходуют
// случайные числа с поля. Для восстановления достаточно номера жеребьёвки
// и фактических результатов игрока. Силу линий фиксируем до первого тура.
import {sequence} from './match-random.js';
import {Series} from './penalties.js';

export const stages=['1-й тур','2-й тур','3-й тур','Четвертьфинал','Полуфинал','Финал'];

function shuffle(list,roll) {
  for(let i=list.length-1;i>0;i--) {
    const j=Math.floor(roll()*(i+1));
    [list[i],list[j]]=[list[j],list[i]];
  }
  return list;
}

export function createCup(teams,player,seed) {
  const ids=teams.map(t=>t.id);
  if(ids.length!==12 || new Set(ids).size!==12 || !ids.includes(player) ||
    !Number.isInteger(seed) || seed<0 || seed>4294967295)throw Error('Неверная заявка Кубка');
  const roll=sequence(seed^0x1998);
  const groups=[[],[],[]];
  for(let k=0;k<12;k+=3)
    shuffle(ids.slice(k,k+3),roll).forEach((id,i)=>groups[i].push(id));
  const rounds=[[[0,3],[1,2]],[[2,0],[3,1]],[[0,1],[2,3]]].map(pairs=>
    groups.flatMap((g,group)=>pairs.map(([i,j])=>({a:g[i],b:g[j],group}))));
  const ratings=teams.map(({id,attack,defence,keeper,spot})=>({id,attack,defence,keeper,spot}));
  return {seed,player,groups,rounds,ratings,round:0,lot:shuffle(ids,roll),results:[]};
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
  const rows=table(cup,group,cup.groups[group]);
  // При равенстве трёх общих показателей учитываем всю связанную
  // подгруппу, чтобы три победы по кругу не ломали порядок сортировки.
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
  const s=m.pens || m.score;
  return !s || s[0]===s[1]?null:s[0]>s[1]?m.a:m.b;
}
const loser=m=>winner(m)===m.a?m.b:m.a;
export function podium(cup){
  const last=cup.rounds[5];
  return last && winner(last[1])?[winner(last[1]),loser(last[1]),winner(last[0])]:[];
}

// Упрощённая модель для параллельных матчей. Сила линий получается
// из карточек основы. Овертайм завершается первым же голом.
function simulate(m,teams,roll) {
  const sides=[m.a,m.b].map(id=>teams.find(t=>t.id===id));
  const chances=sides.map((t,i)=>Math.max(.45,Math.min(2.25,
    1.16+(t.attack-sides[1-i].defence)*.046)));
  m.score=[0,0];
  for(let minute=0;minute<120;minute++){
    if(minute>=90 && (m.group!=null || winner(m)))return;
    const r=roll()*90;
    if(r<chances[0]+chances[1]) {
      m.score[r<chances[0]?0:1]++;
      if(minute>=90)m.golden=true;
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

export function recordGame(cup,{score,pens,golden,forfeit}) {
  const game=currentGame(cup);
  const draw=valid(score) && score[0]===score[1];
  if(!game || !valid(score) || (cup.round>=3 && draw ? !valid(pens)||pens[0]===pens[1] : pens!=null) ||
     (golden && (cup.round<3 || Math.abs(score[0]-score[1])!==1)))throw Error('Незавершённый матч Кубка');
  const result={score:[...score]};
  if(pens)result.pens=[...pens];
  if(golden)result.golden=true;
  if(forfeit)result.forfeit=true;
  Object.assign(game,result);
  cup.results.push(result);
  // Если сборная выбыла, доигрываем сетку до вручения кубка.
  do {
    const games=cup.rounds[cup.round];
    const roll=sequence(cup.seed^Math.imul(cup.round+1,0x9e3779b9));
    for(const m of games)if(!m.score)simulate(m,cup.ratings,roll);
    cup.round++;
    if(cup.round===3)cup.rounds.push(quarters(cup));
    if(cup.round===4)cup.rounds.push([0,2].map(i=>({a:winner(games[i]),b:winner(games[i+1])})));
    if(cup.round===5)cup.rounds.push([{a:loser(games[0]),b:loser(games[1]),bronze:true},
      {a:winner(games[0]),b:winner(games[1])}]);
  } while(cup.round<6 && !currentGame(cup));
}

export const saveData=({seed,player,results,ratings})=>({version:1,seed,player,results,ratings});
export function restoreCup(teams,data) {
  if(data?.version!==1 || !Array.isArray(data.results) || data.results.length>6)return null;
  try {
    const ids=new Set(teams.map(t=>t.id));
    if(!Array.isArray(data.ratings) || !data.ratings.every(t=>ids.has(t.id) &&
      [t.attack,t.defence,t.keeper,t.spot].every(v=>Number.isFinite(v) && v>=1 && v<=100)))return null;
    const cup=createCup(data.ratings,data.player,data.seed);
    for(const result of data.results)recordGame(cup,result);
    return cup;
  } catch {return null;}
}
