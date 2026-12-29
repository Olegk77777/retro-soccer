// Набор команды: запросы к источникам → черновой расчёт → проверка состава.
// Исторический разбор делает автор по документам турнира. Игра в сеть за ним не ходит.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILLS, TRAITS, WEIGHTS, rate } from '../src/skills.js';
import { formation } from '../src/lineup.js';

const file=fileURLToPath(import.meta.url);
const base=resolve(dirname(file),'../data');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const source=resolve(base,'packs/wc98-real');
const defaults=Object.values(read(resolve(source,'pack.json')).teams).map(name=>resolve(source,name));
const roles=read(resolve(base,'roles.json')).roles.map(r=>r.id);
const styles=read(resolve(base,'styles.json')).styles;
const filled=s=>typeof s==='string' && s.trim().length>0;
const points=n=>Number.isInteger(n) && n>=1 && n<=100;
const bounded=(n,a,b)=>Number.isFinite(n) && n>=a && n<=b;
const goodURL=value=>{
  try {
    const u=new URL(value);
    return ['https:','http:'].includes(u.protocol) && !u.username && !u.password;
  } catch { return false; }
};

export function researchBrief(team) {
  const who=[team.name,team.study?.period].filter(Boolean).join(' ');
  return [
    'Проверить год, заявку и реальные номера. Разделить стартовые составы разных матчей.',
    who+' technical report formation lineups tournament',
    who+' tactics build up pressing transition set pieces',
    'Для каждого игрока сверить роль с мячом и без него, рабочую ногу, стандарты и пример из игры.',
    ...(team.squad||[]).map(p=>[p.study?.searchName||p.name,who,'match report role preferred foot'].join(' ')),
    'Сохранить ссылки, вывод по эпизодам и уверенность. Цифры по шкале 1–100 являются оценками игры.',
  ];
}

// За основу берём только проверенные образцы той же позиции. Черта,
// подтверждённая у обоих, повышает вес примера. Заданные вручную баллы
// приоритетны. Ориентир уровня нужен, чтобы клуб из низшей лиги случайно
// не получил способности финалистов ЧМ. Черновик не попадает в сборку.
export function estimate(player, reference) {
  const f=player.profile;
  const level=player.study?.level;
  if (!f || !Object.hasOwn(WEIGHTS,f.position) || !points(level) ||
      !player.study?.sources?.length || !filled(player.study?.basis) ||
      !Array.isArray(f.traits) || !f.traits.length) return null;
  const peers=reference.filter(p=>p.profile?.position===f.position && p.name!==player.name &&
    p.study?.confidence!=='draft' && Object.keys(SKILLS).every(key=>points(p.skills?.[key])));
  if(!peers.length) return null;
  const weights=peers.map(p=>1+f.traits.filter(trait=>p.profile.traits.includes(trait)).length*2);
  const sum=weights.reduce((a,b)=>a+b,0);
  const adjust=offset=>Object.fromEntries(Object.keys(SKILLS).map(k=>{
    const observed=player.skills?.[k];
    if(observed!=null) {
      if(!points(observed)) throw Error(k+' вне шкалы 1–100');
      return [k,observed];
    }
    const baseline=peers.reduce((s,p,i)=>s+p.skills[k]*weights[i],0)/sum;
    return [k,Math.max(1,Math.min(100,Math.round(baseline+offset)))];
  }));
  // Двоичный поиск единого сдвига с учётом насыщения на 1 и 100.
  let lo=-100, hi=100, best=adjust(0);
  for (let n=0;n<12;n++) {
    const mid=(hi+lo)/2, next=adjust(mid), value=rate(next,f.position);
    if(Math.abs(value-level)<Math.abs(rate(best,f.position)-level)) best=next;
    if (value===level) break;
    if(value<level) lo=mid;
    else hi=mid;
  }
  return {name:player.name,confidence:'draft',peers:peers.map(p=>p.name),
    target:level,overall:rate(best,f.position),skills:best};
}

export function auditTeam(team,catalog=styles) {
  const problems=[];
  const check=(ok,why)=>{ if(!ok) problems.push(why); };
  const study=team.study || {}, refs=study.sources || {};
  check(filled(team.name) && filled(study.period) && filled(study.note),'Нужны название, период и разбор команды');
  const urls=Object.values(refs);
  check(new Set(urls).size>=2 && urls.every(goodURL),'Нужны источники о составе и тактике с корректными ссылками');
  const selected=catalog.filter(t=>t.id===team.style);
  const t=selected[0]?.tactics;
  check(selected.length===1 && t,'Нет однозначно заданной тактики '+team.style);
  if(t) {
    check([t.title,t.inPossession,t.transition].every(filled),'Нужен разбор фаз игры');
    const pair=t.kickoff ?? [9,10];
    check(Array.isArray(pair) && pair.length===2 && pair[0]!==pair[1] &&
      pair.every(n=>Number.isInteger(n) && n>=1 && n<=10),'Два разных полевых игрока для розыгрыша с центра');
    const lines=t.lines;
    check(Array.isArray(lines) && lines.length>=2 && lines.every(l=>Array.isArray(l) && l.length) &&
      lines.flat().sort((a,b)=>a-b).every((i,k)=>i===k+1) && lines.flat().length===10,
      'В схеме нужны десять полевых игроков по одному разу');
    check(Array.isArray(t.shape) && t.shape.length===11 && t.shape[0]===null &&
      t.shape.slice(1).every(row=>Array.isArray(row) && row.length===4 && row.every(Number.isFinite) &&
        Math.abs(row[0])<=52.5 && Math.abs(row[1])<=34 && row[2]>=0 && Math.abs(row[3])<=34),
      'У каждого полевого игрока должно быть четыре координаты');
    check(bounded(t.flank,-.7,.7) && bounded(t.farBack,0,1) && [0,1].includes(t.pressCentre) &&
      bounded(t.nearPost,0,10),'Проверь ширину атаки, поддержку и прессинг');
    for(const k of ['right','left','near','free','distant','penalty']) {
      const i=t.setPieces?.[k];
      check(Number.isInteger(i) && i>=1 && i<=10,'Проверь назначение '+k);
    }
    check(![t.setPieces?.right,t.setPieces?.left].includes(t.setPieces?.near),
      'Один игрок не может подать угловой и замкнуть свою подачу');
  }
  const squad=Array.isArray(team.squad)?team.squad:[];
  check(squad.length===11,'В стартовом составе должно быть 11 игроков');
  const numbers=new Set();
  for(const [i,p] of squad.entries()) {
    const f=p.profile || {}, s=p.skills || {}, e=p.study || {};
    const prefix=(p.name||'Игрок '+i)+' · ';
    check(filled(p.name) && Number.isInteger(p.number) && p.number>0 && !numbers.has(p.number),
      prefix+'нет имени или неверный номер');
    numbers.add(p.number);
    check(filled(e.basis) && ['high','medium','low'].includes(e.confidence) &&
      Array.isArray(e.sources) && e.sources.length>0 && e.sources.every(k=>Object.hasOwn(refs,k) && goodURL(refs[k])),
      prefix+'проверь наблюдение, уверенность и ссылки на источники');
    check(Object.hasOwn(WEIGHTS,f.position) && (f.position==='GK')===(i===0) &&
      (i===0 || roles.includes(p.role)) && ['L','B','R'].includes(f.foot),prefix+'неизвестная позиция, роль или нога');
    check(filled(f.style) && filled(f.detail) && Array.isArray(f.traits) && f.traits.length>0 &&
      new Set(f.traits).size===f.traits.length && f.traits.every(k=>Object.hasOwn(TRAITS,k)),
      prefix+'нужны манера игры, описание и известные черты');
    const errors=Object.keys(SKILLS).filter(k=>!points(s[k]));
    errors.push(...Object.keys(s).filter(k=>!Object.hasOwn(SKILLS,k)));
    check(errors.length===0,prefix+'проверь навыки 1–100 · '+errors.join(', '));
  }
  return problems;
}

function main(args) {
  const brief=args.includes('--brief'), draft=args.includes('--draft');
  const paths=args.filter(path=>!path.startsWith('--'));
  const reference=draft ? defaults.flatMap(p=>read(p).squad) : [];
  for(const path of (paths.length ? paths : defaults)) {
    const t=read(path);
    if (brief) { console.log(researchBrief(t).join('\n')); continue; }
    if (draft) {
      const candidates=t.squad.map(p=>estimate(p,reference) ??
        {name:p.name,missing:'Сверь профиль, источники, вывод и уровень study.level либо найди аналог по позиции'});
      console.log(JSON.stringify({team:t.name,candidates},null,2));
      continue;
    }
    const problems=auditTeam(t);
    if(problems.length) {
      console.error(t.name+'\n'+problems.join('\n')+'\n'+researchBrief(t).join('\n'));
      process.exitCode=1;
      continue;
    }
    const plan=styles.find(s=>s.id===t.style).tactics;
    console.log(t.name+' · '+t.study.period+' · '+formation(plan)+' · '+plan.title);
    for(const p of t.squad) {
      const f=p.profile;
      console.log([p.number,p.name,rate(p.skills,f.position),f.style,p.study.confidence].join(' · '));
    }
  }
}

if(process.argv[1] && resolve(process.argv[1])===file) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error('Ошибка проверки состава. '+error.message); process.exitCode=1; }
}
