// Условия тренировки без матча и страницы. Отсюда читают и первый экран,
// и поле, и протокол, поэтому медаль везде считается одинаково.
const source='./data/drills.json'+new URL(import.meta.url).search;

// Что движок умеет замечать. На эти факты ссылаются очки, конец попытки и
// медали. К ним добавляются time и diff — секунды и разница в счёте.
export const facts=['points','pass','through','wall','shot','target','air','airTarget','airGoal','goal','corner','direct',
  'beat','skill','won','high','foul','stop','claim','faced','conceded','head','break','loss','out','ours'];

export async function loadDrills() {
  const book=await fetch(source).then(r=>{
    if(!r.ok)throw Error('drills.json · '+r.status);
    return r.json();
  });
  for(const d of book.drills)d.say={...book.say,...d.say};
  return book;
}

// Порог медали: число очков или набор фактов. Пара чисел задаёт границы.
function meets(rule,facts) {
  if(typeof rule==='number')return facts.points>=rule;
  return Object.entries(rule).every(([key,v])=>Array.isArray(v)?facts[key]>=v[0] && facts[key]<=v[1]:facts[key]>=v);
}
// 0 без медали, 1 бронза, 2 серебро, 3 золото.
export function rank(drill,facts) {
  for(let i=2;i>=0;i--)if(meets(drill.medals[i],facts))return i+1;
  return 0;
}

// 1 передача, 2 передачи, 5 передач.
export function count(n,forms) {
  const a=n%10,b=n%100;
  return n+' '+forms[b>10 && b<15?2:a===1?0:a>1 && a<5?1:2];
}
export const tiers=drill=>drill.medals.map((rule,i)=>drill.tiers?.[i] ?? count(rule,drill.unit));

// Лучшая медаль и лучший счёт хранятся вместе, но растут независимо.
// Запись может оказаться чужой или испорченной, берём из неё только то, что
// бывает на самом деле.
const whole=(v,max)=>Number.isFinite(v)?Math.min(max,Math.max(0,Math.trunc(v))):0;
export function parseRecords(text) {
  let data;
  try {data=JSON.parse(text);} catch {}
  return Object.fromEntries(Object.entries(data||{}).filter(([,v])=>Array.isArray(v))
    .map(([id,[medal,points]])=>[id,[whole(medal,3),whole(points,999)]]));
}
export function improve(records,id,medal,points) {
  const [m=0,p=0]=records[id]||[];
  const better=medal>m || points>p;
  if(better)records[id]=[Math.max(m,medal),Math.max(p,points)];
  return better;
}

// Совет после матча. Берём самое слабое из трёх мест, если оно ниже нормы.
// Все показатели — доли в процентах, поэтому длина тайма на них не влияет.
// Без нужного числа попыток доля ничего не говорит.
export function advise(norms,facts) {
  let worst=null;
  for(const [key,{min,of,good,drill,name,text}] of Object.entries(norms)) {
    if(facts[of]<min)continue;
    const value=Math.round(100*facts[key]/facts[of]),share=value/good;
    if(share<1 && !(share>=worst?.share))
      worst={share,drill,name,text:text.replace('#',value).replace(/\{(\w+)\}/g,(_,k)=>facts[k])};
  }
  return worst;
}
