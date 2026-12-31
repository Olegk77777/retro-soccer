// Память турнира: кто забил, кто наказан, кто устал. cup.js хранит счёт,
// здесь из него выводятся люди. Для матчей без нашего участия авторы берутся
// из номера жеребьёвки своим потоком чисел, поэтому сетка старых сохранений
// не сдвигается, а после перезагрузки страницы забивают те же футболисты.
import {CONFIG} from './config.js';
import {sequence} from './match-random.js';
import {currentGame,winner,podium} from './cup.js';
import {endOfPeriod} from './fixture.js';

const C=CONFIG.cup;
const row={GK:0,CB:1,FB:1,DM:2,CM:2,AM:3,ST:3};
const back=p=>row[p.position]<2;
// Сколько линий между амплуа футболиста и местом в расстановке.
export const apart=(a,b)=>Math.abs(row[a.position]-row[b.position]);
const unit=x=>Math.max(0,Math.min(1,x));
export const groupRounds=cup=>cup.version===3?6:3;

// Строки краткого списка → футболисты. Список один на весь пак.
const parsed=new WeakMap();
export function squadOf(men,id) {
  if(!parsed.has(men))parsed.set(men,new Map());
  const all=parsed.get(men);
  if(!all.has(id))all.set(id,(men[id]||[]).map(([number,name,position,rate,threat,calm])=>
    ({id,number,name,position,rate,threat,calm})));
  return all.get(id);
}

// Стартовый состав. На место отсутствующего встаёт запасной его амплуа,
// нет такого — ближайшей линии. Вратаря заменяет только вратарь. Если
// выйти некому, играет сам отсутствующий: команда не бывает неполной.
export function lineup(men,missing=new Set(),wish=null) {
  const xi=wish ? wish.map(n=>men.find(p=>p.number===n)) : men.slice(0,11);
  const bench=men.filter(p=>!xi.includes(p) && !missing.has(p.number));
  const away=xi.flatMap((p,i)=>missing.has(p.number)?[i]:[]);
  for(const exact of [true,false])for(const i of away){
    const p=xi[i], point=men[i].position;
    if(!missing.has(p.number))continue;
    const fit=q=>q.rate-200*apart(q,men[i]);
    const [best]=bench.filter(q=>exact?q.position===point:(q.position==='GK')===(point==='GK'))
      .sort((a,b)=>fit(b)-fit(a));
    if(!best)continue;
    xi[i]=best;
    bench.splice(bench.indexOf(best),1);
  }
  return {xi,bench};
}

// Запись сыгранного матча. Вторая жёлтая превращается в красную, обычное
// предупреждение перед прямым удалением остаётся за футболистом.
export function boxScore(m) {
  const last=endOfPeriod(m.fixture.period), end=Math.min(m.clock,last)/60;
  return m.teams.map((team,side)=>{
    const {starters,history}=team.bench, time=new Map(starters.map(p=>[p.number,[0,end]]));
    const on=[], yellow=[], red=[];
    for(const e of history){
      const at=Math.min(end,e.clock/60);
      time.get(e.off.number)[1]=at;
      time.set(e.on.number,[at,end]);
      on.push(e.on.number);
    }
    for(const {kind,player,side:t,clock} of m.book.history)if(t===side){
      const n=player.number;
      if(kind==='yellow')yellow.push(n);
      else {
        red.push(n);
        time.get(n)[1]=Math.min(end,clock/60);
        if(kind==='second' && yellow.includes(n))yellow.splice(yellow.indexOf(n),1);
      }
    }
    // При техническом результате забитое на поле в счёт не идёт.
    const goals=m.fixture.abandoned?[]:m.fixture.goals.filter(g=>g.team===side)
      .map(g=>[g.number,Math.max(1,Math.ceil(Math.min(g.clock,endOfPeriod(g.period))/60))]);
    return {goals,yellow,red,on,minutes:Object.fromEntries([...time].map(([n,[a,b]])=>[n,Math.max(1,Math.round(b-a))]))};
  });
}

function draw(roll,list,weight) {
  const w=list.map(weight), sum=w.reduce((a,b)=>a+b,0);
  let r=roll()*sum;
  return list.find((_,i)=>(r-=w[i])<0) || list[list.length-1];
}

// Матч двух компьютеров. Счёт и минуты голов уже известны, остаётся решить,
// кто был на поле. События идут по времени: ушедший с поля не забивает.
function invent(game,seats,roll) {
  const R=C.rivals, times=game.times.map(t=>t.map(m=>m+1));
  const end=game.golden ? Math.max(...times.flat()) : game.pens || game.extra ? 120 : 90;
  const events=times.flatMap((t,side)=>t.map(at=>({at,side,goal:true})));
  const pack=seats.map(({xi,bench,tired},side)=>{
    for(let t=0;(t-=Math.log(1-roll())*90/R.yellow)<end;)events.push({at:t,side,card:'yellow'});
    if(roll()<R.red)events.push({at:15+roll()*(end-15),side,card:'red'});
    const changes=CONFIG.match.changes.max-(roll()<R.third?0:1);
    for(let i=0;i<changes;i++)events.push({at:R.from+roll()*(R.till-R.from),side});
    return {field:[...xi],spare:[...bench],tired,time:new Map(xi.map(p=>[p.number,[0,end]])),
      goals:[],yellow:[],red:[],on:[]};
  });
  for(const {at,side,goal,card} of events.sort((a,b)=>a.at-b.at)){
    const s=pack[side];
    const leave=p=>{s.field.splice(s.field.indexOf(p),1);s.time.get(p.number)[1]=at;};
    if(goal){
      s.goals.push([roll()<R.own?0:draw(roll,s.field,p=>R.goal[p.position]*(p.threat/80)**R.sharp).number,at]);
    } else if(card){
      const p=draw(roll,s.field,p=>R.foul[p.position]*(1.9-p.calm/100)*(s.yellow.includes(p.number)?R.booked:1));
      const again=s.yellow.indexOf(p.number);
      if(card==='yellow' && again<0)s.yellow.push(p.number);
      else {
        if(card==='yellow')s.yellow.splice(again,1);
        s.red.push(p.number);
        leave(p);
      }
    } else {
      const off=draw(roll,s.field.filter(p=>p.position!=='GK' && !s.on.includes(p.number)),
        p=>1+R.tired*s.tired(p.number)+(s.yellow.includes(p.number)?R.warned:0));
      const [on]=s.spare.filter(p=>p.position!=='GK').sort((a,b)=>apart(a,off)-apart(b,off) || b.rate-a.rate);
      if(!on)continue;
      leave(off);
      s.spare.splice(s.spare.indexOf(on),1);
      s.field.push(on);
      s.time.set(on.number,[at,end]);
      s.on.push(on.number);
    }
  }
  return pack.map(({goals,yellow,red,on,time})=>({goals,yellow,red,on,
    minutes:Object.fromEntries([...time].map(([n,[a,b]])=>[n,Math.max(1,Math.round(b-a))]))}));
}

const blank=()=>({goals:0,games:0,minutes:0,yellow:0,red:0,dry:0,caution:0,ban:0,why:'',last:[0,0]});
// Соседние матчи не должны получать похожие ряды чисел.
const stream=(...key)=>sequence(key.reduce((h,k)=>{h=Math.imul(h^k,0x9e3779b1);return h^h>>>15;},0x1998));

export const tiredness=r=>unit((C.load.last*r.last[0]+C.load.previous*r.last[1])/C.load.full);
const told=new WeakMap();

// Летопись всех сыгранных туров: протоколы матчей и карточка каждого.
export function chronicle(cup,men) {
  const memo=told.get(cup);
  if(memo?.round===cup.round && memo.men===men)return memo;
  const people=new Map(cup.groups.flat().map(id=>[id,new Map(squadOf(men,id).map(p=>[p.number,blank()]))]));
  const games=new Map();
  for(let round=0;round<cup.round;round++){
    for(const [index,game] of cup.rounds[round].entries()){
      const ids=[game.a,game.b], ours=round<cup.results.length && ids.includes(cup.player);
      const squad=ours ? game.squad : invent(game,ids.map(id=>{
        const all=people.get(id), missing=new Set([...all].filter(([,r])=>r.ban).map(([n])=>n));
        return {...lineup(squadOf(men,id),missing),tired:n=>tiredness(all.get(n))};
      }),stream(cup.seed,round+1,index+1));
      games.set(game,squad||null);
      for(const [side,id] of ids.entries())
        for(const p of squadOf(men,id))
          write(people.get(id).get(p.number),p,squad?.[side],game.score[1-side]);
    }
    // Предупреждения из группы не переходят в плей-офф. Уже заработанный
    // пропуск остаётся и действует в первом матче на вылет.
    if(round===groupRounds(cup)-1)for(const all of people.values())for(const r of all.values())r.caution=0;
  }
  const story={round:cup.round,men,people,games};
  told.set(cup,story);
  return story;
}

function write(r,p,sheet,conceded) {
  if(r.ban && !--r.ban)r.why='';
  // Матч из сохранения прежней версии: известен только счёт.
  const time=sheet?.minutes[p.number]||0;
  r.last=[time,r.last[0]];
  if(!sheet)return;
  r.goals+=sheet.goals.filter(g=>g[0]===p.number).length;
  if(time){
    r.games++;
    r.minutes+=time;
    if(!conceded && time>=60 && back(p))r.dry++;
  }
  if(sheet.yellow.includes(p.number)){
    r.yellow++;
    if(++r.caution>=C.yellows){r.caution=0;r.ban=1;r.why='two';}
  }
  if(sheet.red.includes(p.number)){
    r.red++;
    r.ban=1;
    r.why='red';
  }
}

// Вратарь за матч почти не бегает и всегда выходит свежим.
const freshness=(p,r)=>p.position==='GK' ? 1 : 1-C.load.cost*tiredness(r);

// Заявка команды на ближайший матч: стартовые, скамейка, отстранённые.
// Свой состав (own) живёт один матч и действует, только если он годится.
export function teamSheet(cup,men,id) {
  const all=chronicle(cup,men).people.get(id), list=squadOf(men,id);
  const out=list.filter(p=>all.get(p.number).ban);
  const own=id===cup.player && cup.lineup?.round===cup.round && validLineup(cup,men,cup.lineup.xi);
  return {...lineup(list,new Set(out.map(p=>p.number)),own?cup.lineup.xi:null),out,own,
    record:p=>all.get(p.number),condition:p=>freshness(p,all.get(p.number))};
}

const cardsOf=team=>[...team.squad,...team.bench||[],...team.out||[]];
// Файл запасных мог не загрузиться. Тогда на поле обычный состав, а
// заявку турнира собрать не из чего, и новая загрузка страницы не поможет.
const complete=(team,sheet)=>{
  const have=new Set(cardsOf(team).map(p=>p.number));
  return [...sheet.xi,...sheet.bench,...sheet.out].every(p=>have.has(p.number));
};

// Полные карточки заявки на поле и на скамейке. Замена получает место
// отстранённого, а с чужой позицией ещё и его задание, как в клубах.
export function dress(team,sheet) {
  if(!complete(team,sheet))return;
  const all=cardsOf(team), look=p=>all.find(q=>q.number===p.number);
  const seats=team.squad;
  team.order=seats.map(p=>p.number);
  team.squad=sheet.xi.map((p,i)=>{
    const man=look(p), seat=seats[i], {position}=seat.profile;
    return man.profile.position===position ? man :
      {...man,role:seat.role,profile:{...man.profile,position}};
  });
  team.bench=sheet.bench.map(look);
  team.out=sheet.out.map(p=>({...look(p),why:sheet.record(p).why}));
}

// Страница уже собрана с этой заявкой, загружать её заново не нужно.
export function dressed(team,sheet) {
  const same=(a,b)=>a.map(p=>p.number).join()===b.map(p=>p.number).join();
  return !complete(team,sheet) || same(team.squad,sheet.xi) && same(team.out||[],sheet.out);
}

// Одиннадцать разных доступных футболистов, в воротах вратарь.
function validLineup(cup,men,xi) {
  const list=squadOf(men,cup.player), all=chronicle(cup,men).people.get(cup.player);
  return Array.isArray(xi) && xi.length===11 && new Set(xi).size===11 && xi.every((n,i)=>{
    const p=list.find(q=>q.number===n);
    return p && !all.get(n).ban && (p.position==='GK')===(i===0);
  });
}

export function scorers(cup,men) {
  const {people}=chronicle(cup,men), list=[];
  for(const [id,all] of people)for(const p of squadOf(men,id)){
    const r=all.get(p.number);
    if(r.goals)list.push({...p,...r});
  }
  return list.sort((a,b)=>b.goals-a.goals || a.minutes-b.minutes || (a.name<b.name?-1:1));
}

// Героем становится тот, кто больше всех дал своей команде: голы, матчи
// на ноль, медали. Половина турнира на скамейке в счёт не идёт.
export function hero(cup,men) {
  const medals=podium(cup), {people}=chronicle(cup,men), H=C.hero;
  let best=null, top=-Infinity;
  for(const [id,all] of people){
    const place=medals.indexOf(id), most=Math.max(...[...all.values()].map(r=>r.minutes));
    if(place<0)continue;
    for(const p of squadOf(men,id)){
      const r=all.get(p.number);
      if(r.minutes<most*.5)continue;
      const score=r.goals*H.goal+r.dry*(H.dry[p.position]||0)+H.medals[place]*r.minutes/most
        -(r.yellow+2*r.red)*H.card+p.rate*H.class;
      if(score>top){top=score;best={...p,...r,place};}
    }
  }
  return best;
}
