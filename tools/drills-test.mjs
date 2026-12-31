import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

globalThis.document={getElementById:()=>null};
const {facts,rank,count,tiers,parseRecords,improve,advise}=await import('../src/drill-rules.js');
const {moves}=await import('../src/guide.js');
const book=JSON.parse(await readFile(new URL('../data/drills.json',import.meta.url)));
const drills=book.drills;
const known=new Set([...facts,'time','diff']);
const closers=new Set(facts);

test('В каждом разделе восемь упражнений с разными именами',()=>{
  assert.equal(new Set(drills.map(d=>d.id)).size,16);
  assert.equal(new Set(drills.map(d=>d.name)).size,16);
  for(const section of ['school','match'])assert.equal(drills.filter(d=>d.section===section).length,8);
  for(const d of drills.filter(d=>d.section==='school'))assert.ok(d.time>=30 && d.time<=60,d.id);
});
test('Кнопки каждого упражнения есть в справке для всех устройств',()=>{
  for(const d of drills){
    const rows=d.keys.map(([topic,row])=>moves[topic]?.find(m=>m[0]===row));
    assert.ok(rows.every(Boolean),d.id+' ссылается на строку, которой нет');
    for(const i of [1,2,3])assert.ok(rows.some(row=>row[i]),d.id+' без подписи для устройства '+i);
    assert.ok(d.keys.every(k=>k[2].length<=20),d.id);
  }
});
test('Расстановка помещается на поле, у мяча есть хозяин',()=>{
  for(const d of drills)for(const s of d.scenes){
    for(const list of [s.home,s.away]){
      assert.equal(new Set(list.map(q=>q[0])).size,list.length,d.id+' место занято дважды');
      for(const [i,x,z] of list)assert.ok(i>=0 && i<11 && Math.abs(x)<=52.5 && Math.abs(z)<=34,d.id);
    }
    assert.ok(Math.abs(s.ball[0])<=52.5 && Math.abs(s.ball[1])<=34,d.id);
    const [side,seat]=s.with,free=s.full;
    assert.ok(free || s[side].some(q=>q[0]===seat),d.id+' владелец не на поле');
    if(side==='away')assert.ok(free || s.home.some(q=>q[0]===s.control),d.id+' некем управлять');
    // Без вратаря матч не идёт, его не удаляем никогда.
    assert.ok(![...(s.off?.[0]||[]),...(s.off?.[1]||[])].includes(0),d.id);
  }
});
test('Все поля записи понимает движок',()=>{
  const fields=new Set('id name section goal keys minute until score time limit points unit medals tiers end say board scenes once legs'.split(' '));
  const places=new Set('home away ball with control full off fly restart'.split(' '));
  for(const d of drills){
    for(const key of Object.keys(d))assert.ok(fields.has(key),d.id+' '+key);
    for(const s of d.scenes)for(const key of Object.keys(s))assert.ok(places.has(key),d.id+' '+key);
    if(d.legs)assert.ok(d.legs.length===2 && d.legs.every(c=>c>0 && c<=1),d.id);
  }
});
test('Очки, концовки и медали ссылаются на известные факты',()=>{
  for(const d of drills){
    for(const key of Object.keys(d.points||{}))assert.ok(facts.includes(key),d.id+' '+key);
    for(const key of d.end)assert.ok(closers.has(key),d.id+' '+key);
    assert.equal(d.medals.length,3,d.id);
    for(const rule of d.medals)if(typeof rule==='object')
      for(const key of Object.keys(rule))assert.ok(known.has(key),d.id+' '+key);
    if(typeof d.medals[0]==='number')assert.ok(d.medals[0]<d.medals[1] && d.medals[1]<d.medals[2],d.id);
    assert.equal(tiers(d).filter(Boolean).length,3,d.id);
    assert.ok(tiers(d).every(text=>text.length<=42),d.id);
    assert.ok(d.goal.length<=90,d.id+' цель длиннее одной фразы');
  }
  for(const norm of Object.values(book.advice))assert.ok(drills.some(d=>d.id===norm.drill));
});
test('Медаль берётся лучшая из выполненных',()=>{
  const school={medals:[8,12,16]},none=Object.fromEntries(facts.map(k=>[k,0]));
  assert.deepEqual([7,8,15,16,40].map(points=>rank(school,{...none,points})),[0,1,2,3,3]);
  // Золото эпизода не требует, чтобы по пути выполнились условия бронзы.
  const corner=drills.find(d=>d.id==='corner');
  assert.equal(rank(corner,{...none,break:1}),3);
  assert.equal(rank(corner,none),2);
  assert.equal(rank(corner,{...none,faced:1}),1);
  assert.equal(rank(corner,{...none,faced:1,conceded:1}),0);
  assert.equal(rank(corner,{...none,break:1,conceded:1}),0,'Пропустили после отбора — медали нет');
  const counter=drills.find(d=>d.id==='counter');
  assert.equal(rank(counter,{...none,goal:1,target:1,time:6.9}),3);
  assert.equal(rank(counter,{...none,goal:1,target:1,time:7.1}),2);
});
test('Счёт согласуется с числом',()=>{
  const forms=['передача','передачи','передач'];
  assert.deepEqual([1,2,5,11,12,21,24,111].map(n=>count(n,forms)),
    ['1 передача','2 передачи','5 передач','11 передач','12 передач','21 передача','24 передачи','111 передач']);
});
test('Медаль и рекорд растут независимо и не портятся',()=>{
  const records=parseRecords('{"feet":[1,9],"bad":"x"}');
  assert.deepEqual(records,{feet:[1,9]});
  assert.equal(improve(records,'feet',0,12),true);
  assert.deepEqual(records.feet,[1,12]);
  assert.equal(improve(records,'feet',1,4),false);
  assert.equal(improve(records,'wall',2,3),true);
  assert.deepEqual(records,{feet:[1,12],wall:[2,3]});
  // Чужая или испорченная запись: медалей больше трёх и дробных не бывает.
  assert.deepEqual(parseRecords('{"a":[9,40],"b":[-2,-6],"c":[1.5,3.2],"d":[2],"e":[],"f":null,"g":"3","h":["x",{}],"i":[3,1e9]}'),
    {a:[3,40],b:[0,0],c:[1,3],d:[2,0],e:[0,0],h:[0,0],i:[3,999]});
  for(const text of ['не json','null','5','"да"','[]','',null,undefined])assert.deepEqual(parseRecords(text),{},String(text));
});
test('Совет выбирает самое слабое место и молчит после хорошего матча',()=>{
  const good={passes:30,pass:27,won:12,taken:14,shots:8,target:6};
  assert.equal(advise(book.advice,good),null);
  assert.equal(advise(book.advice,{...good,pass:12}).drill,'feet');
  assert.deepEqual([advise(book.advice,{...good,won:5}).drill,advise(book.advice,{...good,won:5}).text],['tackle','Отборы 5:14']);
  assert.equal(advise(book.advice,{...good,won:0,taken:3}),null,'В коротком тайме три отбора ни о чём не говорят');
  const shots=advise(book.advice,{...good,target:1});
  assert.equal(shots.drill,'corners');
  assert.ok(shots.text.includes('13'),shots.text);
  assert.equal(advise(book.advice,{...good,target:0,shots:2}),null,'Два удара ещё ничего не говорят');
  assert.equal(advise(book.advice,{...good,pass:17,won:0}).drill,'tackle');
});
