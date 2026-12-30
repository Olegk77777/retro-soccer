// Лига корон, сезон 1998/99. Порядок сторон в счёте всегда как на табло.
// В ответном матче вчерашние гости играют дома.
import {clubGroups,associations,cities,dates,legs} from '../data/europe98.js';

export const leagueStages=[...legs.map((_,i)=>(i+1)+'-й тур'),
  '1/4 · Первая игра','1/4 · Ответная игра','1/2 · Первая игра','1/2 · Ответная игра','Финал'];

export function aggregate(first,score){
  return [first[1]+score[0],first[0]+score[1]];
}

// Положительно — проходят хозяева сегодняшнего матча, ноль — нужно продолжать.
export function tieLead(first,score){
  return first ? (first[1]+score[0])-(first[0]+score[1]) || first[1]-score[1] : score[0]-score[1];
}

function fixture(a,b,round){
  const city=round===10?cities.bcn:round===0 && a==='mad'?'Севилья':cities[a];
  const date=a==='ist' && b==='trn'?'2 декабря':a==='grz' && b==='mad'?'5 ноября':dates[round];
  return {a,b,city,date,opening:round===6 || round===8};
}

export function europe98(){
  const groups=clubGroups.map(ids=>ids.slice());
  const rounds=legs.map((games,i)=>groups.flatMap((g,group)=>{
    // В группе D в третьем и четвёртом турах поля поменяны местами.
    const order=group===3 && (i===2 || i===3)?legs[5-i]:games;
    return order.map(([a,b])=>({...fixture(g[a],g[b],i),group}));
  }));
  return {groups,rounds};
}

const seed=associations.flat();
function rows(cup,group,ids){
  const table=new Map(ids.map(id=>[id,{id,group,played:0,points:0,for:0,against:0,diff:0,away:0}]));
  for(const games of cup.rounds.slice(0,6))for(const {a,b,score} of games){
    if(!score || !table.has(a) || !table.has(b))continue;
    for(const [i,id] of [a,b].entries()){
      const r=table.get(id), goals=score[i], conceded=score[1-i];
      r.played++;
      r.points+=goals>conceded?3:goals===conceded?1:0;
      r.diff+=goals-conceded;
      r.for+=goals;
      r.against+=conceded;
      if(i)r.away+=goals;
    }
  }
  return table;
}

export function leagueTable(cup,group){
  const all=[...rows(cup,group,cup.groups[group]).values()];
  if(!all.some(r=>r.played))return all;
  // Мини-таблица строится сразу для всех, кто набрал одинаковое число очков.
  const direct=new Map();
  for(const r of all)if(!direct.has(r.points))
    direct.set(r.points,rows(cup,group,all.filter(t=>t.points===r.points).map(t=>t.id)));
  return all.sort((a,b)=>{
    if(a.points!==b.points)return b.points-a.points;
    const mini=direct.get(a.points), x=mini.get(a.id),y=mini.get(b.id);
    return y.points-x.points || y.diff-x.diff || y.away-x.away ||
      b.diff-a.diff || b.for-a.for || seed.indexOf(a.id)-seed.indexOf(b.id);
  });
}
export function runnersUp(cup){
  return cup.groups.map((_,i)=>leagueTable(cup,i)[1]).sort((a,b)=>
    b.points-a.points || b.diff-a.diff || b.for-a.for || b.away-a.away || seed.indexOf(a.id)-seed.indexOf(b.id));
}

export function leagueRound(cup,previous,shuffle,winner){
  const i=cup.round;
  if(i===6){
    const top=cup.groups.map((_,g)=>leagueTable(cup,g)[0]);
    const pairs=[];
    // Двое со второго места начинают дома и не могут получить друг друга
    // или прежнего соперника. Остальные четыре победителя идут по жребию.
    for(const second of runnersUp(cup).slice(0,2)){
      const [opponent]=shuffle(top.filter(t=>t.group!==second.group));
      top.splice(top.indexOf(opponent),1);
      pairs.push(fixture(second.id,opponent.id,i));
    }
    const rest=shuffle(top);
    for(let k=0;k<4;k+=2)pairs.push(fixture(rest[k].id,rest[k+1].id,i));
    return pairs;
  }
  if(i===7 || i===9)return previous.map(m=>({...fixture(m.b,m.a,i),first:m.score.slice()}));
  const ids=shuffle(previous.map(winner));
  return Array.from({length:ids.length/2},(_,j)=>fixture(ids[2*j],ids[2*j+1],i));
}
