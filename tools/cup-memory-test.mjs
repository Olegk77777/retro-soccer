// Память турнира: люди в записи матча, дисквалификации, силы и цели.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCup,currentGame,recordGame,restoreCup,saveData,setLineup,podium} from '../src/cup.js';
import {boxScore,chronicle,dress,dressed,hero,lineup,scorers,squadOf,teamSheet} from '../src/cup-memory.js';
import {targets,plural} from '../src/cup-targets.js';
import {menPack,menText} from './men-pack.mjs';

const read=path=>readFileSync(new URL('../data/packs/retro-legends/'+path,import.meta.url),'utf8');
const pack=JSON.parse(read('pack.json')), men=JSON.parse(read('men.json'));
const nations=pack.cup.teams, {clubs}=pack;
const line={GK:0,CB:1,FB:1,DM:2,CM:2,AM:3,ST:3};
const own=(cup,round=cup.round)=>cup.rounds[round].find(m=>m.a===cup.player || m.b===cup.player);
const reload=cup=>restoreCup(cup.version===3?clubs:nations,JSON.parse(JSON.stringify(saveData(cup))));

// Матч игрока с полной записью. goals — номера наших авторов.
function play(cup,{goals=[],lost=0,yellow=[],red=[],minutes={},on=[],...rest}={}) {
  const game=currentGame(cup), home=game.a===cup.player;
  const crew=id=>{
    const {xi}=teamSheet(cup,men,id);
    return {goals:[],yellow:[],red:[],on:[],minutes:Object.fromEntries(xi.map(p=>[p.number,90]))};
  };
  const mine=crew(cup.player), other=crew(home?game.b:game.a);
  Object.assign(mine.minutes,minutes);
  mine.goals=goals.map((g,i)=>Array.isArray(g)?g:[g,10+i]);
  Object.assign(mine,{yellow,red,on});
  other.goals=Array.from({length:lost},(_,i)=>[9,30+i]);
  other.minutes[9]=90;
  recordGame(cup,{score:home?[goals.length,lost]:[lost,goals.length],squad:home?[mine,other]:[other,mine],...rest});
  return game;
}
const win=(cup,rest)=>play(cup,{goals:[9,9],...rest});
const banned=(cup,id=cup.player)=>teamSheet(cup,men,id).out.map(p=>p.number);

// Отпечаток сетки сняли прежним кодом, до появления людей в записи.
test('Счёт, пары, серии и дополнительное время во всех трёх форматах не изменились',()=>{
  const print=teams=>{
    let h=0x811c9dc5;
    for(let seed=1;seed<=30;seed++){
      const cup=createCup(teams,teams[seed*7%teams.length].id,seed*7919);
      while(currentGame(cup)){
        const g=currentGame(cup), mine=g.a===cup.player, i=cup.results.length;
        const s=[[2,0],[1,1],[3,1],[1,0],[2,1],[0,1],[2,0],[1,0],[1,0],[2,1],[3,2]][(i+seed)%11];
        const score=mine?s:[...s].reverse(), knock=g.group==null && !g.opening;
        const lead=g.first?(g.first[1]+score[0])-(g.first[0]+score[1])||g.first[1]-score[1]:score[0]-score[1];
        recordGame(cup,{score,...(knock && !lead?{pens:mine?[5,4]:[4,5]}:{})});
      }
      for(const [r,games] of cup.rounds.entries())for(const m of games)
        for(const c of r+m.a+m.b+m.score+(m.pens||'')+(m.golden?'g':'')+(m.extra?'x':''))
          h=Math.imul(h^c.charCodeAt(0),0x01000193)>>>0;
    }
    return h.toString(16);
  };
  assert.deepEqual([print(nations.slice(0,12)),print(nations),print(clubs)],['8427856d','dfec4ba1','23bb567']);
});

test('Краткий список воспроизводится из заявок: 56 команд, по местам, без исторических фамилий',()=>{
  const reserves=JSON.parse(read('reserves.json'));
  const teams=Object.fromEntries(nations.map(t=>{
    const team=JSON.parse(read('teams/'+t.file+'.json'));
    return [t.id,{...team,bench:team.bench||reserves[t.file]}];
  }));
  for(const t of clubs)teams[t.id]=JSON.parse(read(t.file+'.json'));
  assert.equal(menText(menPack([...nations,...clubs],teams)),read('men.json'));
  assert.equal(Object.keys(men).length,56);
  for(const rows of Object.values(men)){
    assert.equal(rows.length,18);
    assert.equal(rows[0][2],'GK');
    assert.equal(rows.slice(11).filter(r=>r[2]==='GK').length,1);
  }
});

test('Запись с людьми переживает перезагрузку. Повреждённая отбрасывается, счёт остаётся',()=>{
  for(const [teams,id] of [[nations,'bra'],[clubs,'kyv'],[nations.slice(0,12),'bra']]){
    let cup=createCup(teams,id,77);
    while(currentGame(cup)){
      const g=currentGame(cup), second=g.first;
      win(cup,{yellow:[5],red:cup.round%2?[6]:[],...(second?{extra:true}:{})});
      const again=reload(cup);
      assert.deepEqual(again,cup);
      cup=again;
    }
    assert.ok(cup.results.every(r=>r.squad));
    assert.equal(podium(cup)[0],id);
  }
  const good={goals:[[9,1]],yellow:[],red:[],on:[],minutes:{9:90}}, none={...good,goals:[]};
  for(const squad of [undefined,null,[good],[none,none],[good,{...none,goals:[[9,1]]}],[{...good,yellow:['x']},none],
    [{...good,minutes:{9:500}},none],[{...good,goals:[[9,-1]]},none],[{...good,minutes:null},none],'x']){
    const cup=createCup(nations,'bra',5);
    recordGame(cup,{score:[1,0],squad});
    assert.deepEqual(cup.results,[{score:[1,0]}]);
    assert.equal(cup.round,1);
  }
  const cup=createCup(nations,'bra',5), lost={...none,yellow:[5]};
  recordGame(cup,{score:[0,3],forfeit:true,squad:[lost,none]});
  assert.deepEqual(cup.results[0].squad[0].yellow,[5]);
});

test('Сохранения прежней версии открываются: сетка на месте, авторов своих матчей нет, соперники живут',()=>{
  for(const [teams,id,all] of [[nations.slice(0,12),'cro',6],[nations,'usa',7],[clubs,'kyv',11]])for(let n=0;n<=all;n++){
    const cup=createCup(teams,id,321);
    for(let i=0;i<n;i++)recordGame(cup,{score:own(cup).a===id?[2,0]:[0,2]});
    const old=saveData(cup);
    assert.deepEqual(Object.keys(old),['version','seed','player','results','ratings']);
    const again=restoreCup(teams===clubs?clubs:nations,old);
    assert.deepEqual(again,cup);
    const {people,games}=chronicle(again,men);
    assert.equal(games.size,again.rounds.slice(0,n).flat().length);
    for(let i=0;i<n;i++)assert.equal(games.get(own(again,i)),null);
    assert.ok([...people.get(id).values()].every(r=>!r.goals && !r.ban && !r.minutes));
    if(n>1)assert.ok(scorers(again,men).length>5 && scorers(again,men).every(p=>p.id!==id));
    assert.deepEqual(banned(again),[]);
    const list=targets(again,men);
    // Законченному старому турниру не приписываем несыгранные цели.
    assert.equal(list.length,currentGame(again)?3:1);
  }
});

test('Две жёлтые в разных матчах или красная — пропуск одного матча, после группы одиночные сгорают',()=>{
  const start=()=>createCup(nations,'bra',1998);
  let c=start();
  win(c,{yellow:[5]});assert.deepEqual(banned(c),[]);
  win(c,{yellow:[5]});assert.deepEqual(banned(c),[5]);
  assert.equal(teamSheet(c,men,'bra').record(squadOf(men,'bra').find(p=>p.number===5)).why,'two');
  win(c);assert.deepEqual(banned(c),[]);
  // Жёлтые в первом и третьем турах: пропуск уже в 1/8.
  c=start();
  win(c,{yellow:[5]});win(c);win(c,{yellow:[5]});
  assert.deepEqual(banned(c),[5]);
  win(c);assert.deepEqual(banned(c),[]);
  // Одна в группе и одна в 1/8 не складываются, две в плей-офф складываются.
  c=start();
  win(c);win(c);win(c,{yellow:[5]});win(c,{yellow:[5]});
  assert.deepEqual(banned(c),[]);
  win(c,{yellow:[5]});assert.deepEqual(banned(c),[5]);
  win(c);assert.deepEqual(banned(c),[]);
  // Красная: один матч. Прежнее предупреждение за футболистом остаётся.
  c=start();
  win(c,{yellow:[6]});win(c,{red:[6]});
  assert.deepEqual(banned(c),[6]);
  win(c);assert.deepEqual(banned(c),[]);
  const league=createCup(clubs,'kyv',4), {number}=squadOf(men,'kyv')[3];
  for(let i=0;i<5;i++)win(league,i===1 || i===4?{yellow:[number]}:{});
  assert.deepEqual(banned(league),[number]);
  win(league,{yellow:[squadOf(men,'kyv')[4].number]});
  assert.deepEqual(banned(league),[]);
  win(league,{yellow:[squadOf(men,'kyv')[4].number]});
  assert.deepEqual(banned(league),[]);
});

test('На каждое место любой команды есть замена той же линии, вратарь всегда вратарь',()=>{
  for(const id of Object.keys(men)){
    const list=squadOf(men,id);
    for(const [i,p] of list.slice(0,11).entries()){
      const {xi,bench}=lineup(list,new Set([p.number]));
      assert.equal(xi.length,11);
      assert.ok(!xi.includes(p) && !bench.includes(p) && bench.length===6,id+p.name);
      assert.equal(new Set(xi).size,11);
      assert.equal(xi[0].position,'GK');
      const spare=list.slice(11).filter(q=>line[q.position]===line[p.position]);
      if(spare.length)assert.equal(line[xi[i].position],line[p.position],id+' '+p.name+' → '+xi[i].name);
      if(spare.some(q=>q.position===p.position))assert.equal(xi[i].position,p.position);
    }
    // Два вратаря отстранены сразу: в воротах остаётся первый.
    const keepers=new Set(list.filter(p=>p.position==='GK').map(p=>p.number));
    assert.equal(lineup(list,keepers).xi[0],list[0]);
    // Пятеро защитников и полузащитников: команда всё равно полная.
    const five=new Set(list.slice(1,6).map(p=>p.number)), {xi}=lineup(list,five);
    assert.ok(new Set(xi).size===11 && xi.every(p=>!five.has(p.number)));
  }
});

test('Соперники живут по тем же правилам: пропускающий не выходит, голов ровно по счёту, ряд повторяется',()=>{
  let bans=0, cards=0, sides=0;
  for(const [teams,step] of [[nations,4],[clubs,3]])for(let seed=1;seed<=7;seed++){
    const cup=createCup(teams,teams[seed*step].id,seed*5077);
    while(currentGame(cup)){
      const before=new Map(cup.groups.flat().map(id=>[id,banned(cup,id)]));
      const round=cup.round, mine=currentGame(cup);
      win(cup);
      const {games}=chronicle(cup,men);
      for(const g of cup.rounds[round])if(g!==mine)for(const [i,id] of [g.a,g.b].entries()){
        const s=games.get(g)[i], list=squadOf(men,id), where=id+' '+seed+'/'+round;
        const numbers=Object.keys(s.minutes).map(Number);
        assert.equal(s.goals.length,g.score[i],where);
        for(const n of before.get(id))assert.ok(!numbers.includes(n),where+' №'+n);
        for(const [n,at] of s.goals)assert.ok(at>=1 && at<=120 && (!n || s.minutes[n]),where);
        for(const n of [...s.yellow,...s.red,...s.on])assert.ok(s.minutes[n],where);
        assert.ok(!s.red.some(n=>s.yellow.includes(n) && list.find(p=>p.number===n).position==='GK'));
        assert.equal(numbers.length,11+s.on.length,where);
        assert.ok(numbers.some(n=>list.find(p=>p.number===n).position==='GK' && s.minutes[n]>=90),where);
        const long=g.golden?null:g.pens||g.extra?120:90;
        if(long)assert.equal(Math.max(...Object.values(s.minutes)),long,where);
        bans+=before.get(id).length;cards+=s.yellow.length+s.red.length;sides++;
      }
    }
    assert.deepEqual(scorers(reload(cup),men),scorers(cup,men));
  }
  assert.ok(bans>20,'дисквалификаций '+bans);
  assert.ok(cards/sides>.9 && cards/sides<1.5,'карточек на команду '+cards/sides);
});

test('Минуты двух матчей дают силы 0,90–1,00. Отдых и замена возвращают их',()=>{
  const cup=createCup(nations,'bra',42), full=(n,value)=>{
    const s=teamSheet(cup,men,'bra'), got=s.condition(squadOf(men,'bra').find(p=>p.number===n));
    assert.ok(Math.abs(got-value)<.0006,'№'+n+' '+got+' вместо '+value);
  };
  full(9,1);
  win(cup);full(9,.9415);
  win(cup,{minutes:{9:60}});
  full(9,.9295);
  full(5,.91);
  full(1,1);                       // вратарь выходит свежим
  win(cup,{minutes:{9:0}});full(9,.979);
  win(cup,{minutes:Object.fromEntries(squadOf(men,'bra').slice(0,11).map(p=>[p.number,120])),yellow:[]});
  full(5,.9);
  for(const id of cup.groups.flat()){
    const s=teamSheet(cup,men,id);
    for(const p of [...s.xi,...s.bench])assert.ok(s.condition(p)>=.9 && s.condition(p)<=1);
  }
});

test('Заявка матча: замена встаёт на место отстранённого, он сам остаётся в списке серым',()=>{
  let shifted=0;
  for(const {id} of clubs){
    const team=JSON.parse(read('clubs/'+id+'.json')), usual=[...team.squad], cup=createCup(clubs,id,11);
    win(cup,{red:[usual[4].number,usual[8].number]});
    const sheet=teamSheet(cup,men,id);
    assert.ok(!dressed(team,sheet),'страница с прежней заявкой требует загрузки');
    dress(team,sheet);
    assert.ok(dressed(team,sheet));
    assert.deepEqual(team.out.map(p=>[p.number,p.why]).sort(),[4,8].map(i=>[usual[i].number,'red']).sort());
    assert.deepEqual(team.order,usual.map(p=>p.number));
    for(const [i,p] of team.squad.entries()){
      if(i!==4 && i!==8){assert.equal(p,usual[i]);continue;}
      assert.equal(p.profile.position,usual[i].profile.position,'место в расстановке прежнее');
      assert.ok(p.name && p.skills && p.number!==usual[i].number);
      if(p.role===usual[i].role)shifted++;
    }
    assert.ok(!team.bench.some(p=>team.squad.concat(team.out).some(q=>q.number===p.number)));
    assert.equal(team.squad.length+team.bench.length+team.out.length,usual.length+7);
  }
  assert.ok(shifted,'сменивший амплуа берёт задание с места');
});

test('Без файла запасных выходит обычный состав, и страница не загружается заново по кругу',()=>{
  const team=JSON.parse(read('teams/home.json')), usual=[...team.squad], cup=createCup(nations,'bra',11);
  win(cup,{red:[9]});
  const sheet=teamSheet(cup,men,'bra');
  dress(team,sheet);
  assert.deepEqual([team.squad,team.bench,team.out],[usual,undefined,undefined]);
  assert.ok(dressed(team,sheet));
});

test('Ручной состав действует один матч, хранится в сохранении, отстранённого в нём быть не может',()=>{
  let cup=createCup(nations,'bra',8);
  const list=squadOf(men,'bra'), base=list.slice(0,11).map(p=>p.number), fresh=list[17].number;
  const xi=[...base.slice(0,10),fresh], now=()=>teamSheet(cup,men,'bra').xi.map(p=>p.number);
  setLineup(cup,xi);
  cup=reload(cup);
  assert.deepEqual([now(),teamSheet(cup,men,'bra').own],[xi,true]);
  assert.ok(teamSheet(cup,men,'bra').bench.some(p=>p.number===base[10]));
  win(cup,{goals:[],yellow:[fresh]});
  assert.equal(cup.lineup,undefined);
  assert.deepEqual(now(),base);
  // Чужой номер, повтор, отстранённый, полевой в воротах: играет обычный состав.
  win(cup,{red:[base[4]]});
  const plain=now();
  for(const bad of [base,[...plain.slice(0,10),99],[...plain.slice(0,10),plain[1]],[fresh,...plain.slice(1)],
    [plain[1],plain[0],...plain.slice(2)],Array(11).fill(1)]){
    cup=restoreCup(nations,{...saveData(cup),lineup:{round:cup.round,xi:bad}});
    assert.deepEqual([now(),teamSheet(cup,men,'bra').own],[plain,false],bad.join());
  }
  // Состав из другого тура при восстановлении не действует.
  assert.equal(restoreCup(nations,{...saveData(cup),lineup:{round:0,xi:base}}).lineup,undefined);
  assert.equal(restoreCup(nations,{...saveData(cup),lineup:{round:2,xi:['a']}}).lineup,undefined);
});

test('Бомбардиры и герой турнира, цели выбираются по силе и считаются по записи',()=>{
  const cup=createCup(nations,'bra',2001);
  for(let i=0;i<7;i++)win(cup,{goals:[9,[9,88],i%2?10:7]});
  const [first]=scorers(cup,men);
  assert.deepEqual([first.id,first.number,first.goals,first.games],['bra',9,14,7]);
  const best=hero(cup,men);
  assert.deepEqual([best.id,best.number,best.place],['bra',9,0]);
  const kinds=new Set();
  for(const [teams,n] of [[nations,40],[clubs,40]])for(let seed=0;seed<n;seed++){
    const {id}=teams[seed%teams.length], c=createCup(teams,id,seed*991);
    const [place,man,style]=targets(c,men);
    assert.deepEqual([place,man,style].map(t=>t.state),['open','open','open']);
    assert.ok(man.need>0 && man.have===0 && squadOf(men,id).slice(0,11).includes(man.man));
    assert.deepEqual(targets(reload(c),men),targets(c,men));
    kinds.add(style.key);
    for(const t of [place,man,style])assert.ok(t.title.length>8 && t.title.length<44,t.title);
  }
  assert.deepEqual([...kinds].sort(),['clean','joker','late','many','rout','wall']);
  const strong=targets(createCup(nations,'bra',1),men)[0].title, weak=targets(createCup(nations,'jam',1),men)[0].title;
  assert.deepEqual([strong,weak],['Выиграть Кубок мира','Выйти из группы']);
  assert.deepEqual([1,2,5,11,21,22].map(n=>plural(n,['гол','гола','голов'])),['1 гол','2 гола','5 голов','11 голов','21 гол','22 гола']);
});

test('Каждая цель на стиль засчитывается, срывается и не закрывается раньше времени',()=>{
  const find=(key,teams=nations)=>{
    for(let seed=0;seed<4000;seed++){
      const c=createCup(teams,teams[seed%teams.length].id,seed*17);
      if(targets(c,men)[2].key===key)return c;
    }
  };
  const state=c=>targets(c,men)[2].state, nine=c=>squadOf(men,c.player)[10].number, spare=c=>squadOf(men,c.player)[17].number;
  let c=find('rout');
  win(c,{goals:[9,9].map(()=>nine(c))});assert.equal(state(c),'open');
  win(c,{goals:Array(3).fill(nine(c))});assert.equal(state(c),'done');
  c=find('late');
  win(c,{goals:[[nine(c),75],[nine(c),76]]});assert.equal(state(c),'open');
  win(c,{goals:[[nine(c),90]]});assert.equal(state(c),'done');
  c=find('joker');
  win(c,{goals:[spare(c)],on:[spare(c)],minutes:{[spare(c)]:20}});assert.equal(state(c),'done');
  c=find('many');
  const crew=squadOf(men,c.player);
  win(c,{goals:crew.slice(5,9).map(p=>p.number)});assert.equal(state(c),'open');
  win(c,{goals:[crew[9].number]});assert.equal(state(c),'done');
  c=find('wall');
  win(c,{goals:[nine(c),nine(c)],lost:1});win(c);assert.equal(state(c),'open');
  win(c);assert.equal(state(c),'done');
  c=find('clean');
  const [,p,q,r]=squadOf(men,c.player).map(x=>x.number);
  win(c,{yellow:[p]});win(c);assert.equal(state(c),'open');
  win(c,{yellow:[q]});assert.equal(state(c),'done');
  c=find('clean');
  win(c,{yellow:[p,q,r]});assert.equal(state(c),'lost');
  // Вылет закрывает незавершённые цели.
  c=find('many');
  while(currentGame(c))play(c,{lost:1});
  assert.deepEqual(targets(c,men).map(t=>t.state),['lost','lost','lost']);
});

test('Протокол матча: замены, вторая жёлтая, прямая красная, компенсированное время',()=>{
  const player=(number,team)=>({number,team});
  const a={}, b={};
  const starters=[1,2,3,4,5,6,7,8,9,10,11].map(n=>player(n,a)), other=[1,2,3,4,5,6,7,8,9,10,11].map(n=>player(n,b));
  Object.assign(a,{bench:{starters,history:[{off:starters[8],on:player(17,a),clock:3600},{off:{number:17},on:player(18,a),clock:4500}]}});
  Object.assign(b,{bench:{starters:other,history:[]}});
  const card=(kind,p,side,clock)=>({kind,player:p,side,clock});
  const m={clock:5580,teams:[a,b],fixture:{period:2,abandoned:false,goals:[
    {team:0,number:9,clock:61,period:1},{team:0,number:18,clock:5560,period:2},{team:1,number:7,clock:2800,period:1}]},
    book:{history:[card('yellow',starters[4],0,600),card('second',starters[4],0,2400),card('yellow',starters[5],0,700),card('red',other[5],1,5000)]}};
  const [x,y]=boxScore(m);
  assert.deepEqual(x.goals,[[9,2],[18,90]]);
  assert.deepEqual(y.goals,[[7,45]]);
  assert.deepEqual([x.yellow,x.red,y.yellow,y.red,x.on],[[6],[5],[],[6],[17,18]]);
  assert.deepEqual([x.minutes[9],x.minutes[17],x.minutes[18],x.minutes[5],x.minutes[1],y.minutes[6]],[60,15,15,40,90,83]);
  const cup=createCup(nations,'bra',3);
  recordGame(cup,{score:[2,1],squad:[x,y]});
  assert.ok(cup.results[0].squad);
  m.fixture.abandoned=true;
  assert.deepEqual(boxScore(m)[0].goals,[]);
});
