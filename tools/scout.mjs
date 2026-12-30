// Набор команды: запросы к источникам → черновой расчёт → проверка состава.
// Исторический разбор делает автор по документам турнира. Игра в сеть за ним не ходит.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILLS, TRAITS, WEIGHTS, rate } from '../src/skills.js';
import { repertoire,validMoves } from '../src/moves.js';
import { formation } from '../src/lineup.js';

const file=fileURLToPath(import.meta.url);
const base=resolve(dirname(file),'../data');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const source=resolve(base,'packs/wc98-real');
const defaults=readdirSync(resolve(source,'teams')).filter(n=>n.endsWith('.json')).sort()
  .map(name=>resolve(source,'teams',name));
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
  const who=team.study?.searchName || [team.name,team.study?.period].filter(Boolean).join(' ');
  return [
    'Проверить год, заявку и реальные номера. Разделить стартовые составы разных матчей.',
    ...Object.values(team.study?.sources || {}).filter(goodURL),
    who+' technical report formation lineups tournament',
    who+' tactics build up pressing transition set pieces',
    'Для каждого игрока сверить роль с мячом и без него, рабочую ногу, стандарты и пример из игры.',
    'Отметить обводку вбок, выход из-под опеки спиной и приём на скорости. Сверить набор финтов по эпизодам.',
    ...(team.squad||[]).map(p=>[p.study?.searchName||p.name,who,'match report role preferred foot dribbling'].join(' ')),
    'Сохранить ссылки, вывод по эпизодам и уверенность. Цифры по шкале 1–100 являются оценками игры.',
  ];
}

const reviewed=value=>['high','medium','low'].includes(value);
const hasEvidence=(e,refs)=>filled(e?.basis) && reviewed(e.confidence) &&
  Array.isArray(e.sources) && e.sources.length>0 && e.sources.every(k=>Object.hasOwn(refs,k) && goodURL(refs[k]));

// Игрок может встречаться в нескольких протоколах одного турнира.
// Псевдонимы, черновики и повторное упоминание не увеличивают его вес.
export function referencePlayers(teams) {
  const seen=new Map();
  for(const t of teams) {
    const s=t.study;
    if(!filled(s?.period) || !s.sources || s.confidence!=null && !reviewed(s.confidence)) continue;
    for(const p of t.squad || []) {
      if(!filled(p.name) || !hasEvidence(p.study,s.sources) ||
         !Object.hasOwn(WEIGHTS,p.profile?.position) || !Array.isArray(p.profile.traits) ||
         !Object.keys(SKILLS).every(k=>points(p.skills?.[k]))) continue;
      const id=[s.period,p.study.searchName||p.name].join('|').toLowerCase();
      if(!seen.has(id)) seen.set(id,p);
    }
  }
  return [...seen.values()];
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
      !Array.isArray(f.traits) || !f.traits.length || !f.traits.every(k=>Object.hasOwn(TRAITS,k))) return null;
  const peers=reference.filter(p=>p.profile?.position===f.position && p.name!==player.name &&
    Array.isArray(p.profile.traits) && reviewed(p.study?.confidence) &&
    p.study.sources?.length && filled(p.study.basis) && Object.keys(SKILLS).every(key=>points(p.skills?.[key])));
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

// В протоколе записаны номера на футболках. В игре адресом служит место
// в заявке. При перестановке игроков пересчитываем сразу все назначения.
const setKeys=['right','left','near','penalty','free','distant'];
function readPlan(team) {
  const p=team.study?.plan, squad=team.squad;
  if(!p || !Array.isArray(squad) || squad.length!==11 ||
      !Array.isArray(p.lines) || p.lines.length<2 || !p.lines.every(l=>Array.isArray(l) && l.length) ||
      !['wide','mixed','centre'].includes(p.route) || !['both','alternate','hold'].includes(p.backs) ||
      !['centre','standard','high'].includes(p.press) || !['fast','balanced','patient'].includes(p.pace)) return null;
  const slot=n=>squad.findIndex(player=>player.number===n);
  const lines=p.lines.map(line=>line.map(slot)), all=lines.flat();
  if(all.length!==10 || new Set(all).size!==10 || !all.every(i=>i>0)) return null;
  if(p.kickoff!=null && (!Array.isArray(p.kickoff) || p.kickoff.length!==2 ||
      p.kickoff[0]===p.kickoff[1] || !p.kickoff.every(n=>slot(n)>0))) return null;
  const setPieces={};
  for(const [key,number] of Object.entries(p.setPieces||{})) {
    if(!setKeys.includes(key) || slot(number)<1) return null;
    setPieces[key]=slot(number);
  }
  if(setPieces.near && [setPieces.right,setPieces.left].includes(setPieces.near)) return null;
  return {...p,lines,kickoff:p.kickoff?.map(slot),setPieces};
}

// Черновые координаты в метрах. Глубину определяет амплуа, фланг — место
// в линии слева направо. Эти подсказки уточняются после просмотра эпизодов.
function draftStyle(team,plan,players) {
  const {lines,route,backs,press,pace}=plan;
  const centre=press==='centre', quick=pace==='fast';
  const width={wide:1,mixed:0,centre:-1}[route];
  const fb={both:1,alternate:.56,hold:.12}[backs];
  const shape=[null];
  const profile=i=>team.squad[i].profile;
  const has=(i,t)=>profile(i).traits.includes(t);
  const depth={CB:-22,FB:-6+fb*8,DM:-6,CM:1,AM:11,ST:20};
  lines.forEach((line,j)=>line.forEach((i,k)=>{
    const pos=profile(i).position;
    const side=line.length===1 ? 0 : 2*k/(line.length-1)-1;
    const wing=pos==='FB', front=j===lines.length-1;
    const span=wing ? 26 : j===0 ? 20 : front ? 7 : line.length===2 ? 10 : line.length===3 ? 13 : 21;
    const x=depth[pos]+(has(i,'overlap')?2:0)-(has(i,'screen')?2:0)-(has(i,'drop')?4:0);
    const off=j===0 ? 0 : front ? 26 : j===1 ? 9 : 17;
    shape[i]=[Math.round(x),Math.round(span*side),off,Math.round((front?6:j===0?20:span)*side)];
  }));
  // Назначения из протокола имеют приоритет. Без свидетельства подбираем
  // кандидатов по технике и рабочей ноге. Подающий не замыкает свой навес.
  const all=lines.flat(), setPieces={...plan.setPieces};
  const best=(score,skip=[])=>all.filter(i=>!skip.includes(i))
    .map(i=>({i,score:score(players[i].skills,i)})).sort((a,b)=>b.score-a.score)[0].i;
  setPieces.near??=best((s,i)=>s.heading+s.movement+s.aerial+(has(i,'post')?22:0),[setPieces.right,setPieces.left]);
  for(const key of ['right','left']) {
    const foot=key==='right'?'L':'R';
    setPieces[key]??=best((s,i)=>s.crossing+s.setPiece+([foot,'B'].includes(profile(i).foot)?8:0),[setPieces.near]);
  }
  setPieces.free??=best(s=>s.setPiece*2+s.longShot);
  setPieces.distant??=best(s=>s.longShot+s.power+s.setPiece);
  setPieces.penalty??=best(s=>s.composure*2+s.finishing+s.setPiece);
  const title={wide:'Атака через края',mixed:'Смена направления',centre:'Игра через центр'}[route];
  const transition=centre?'Перекрывают середину.':press==='high'?'Встречают высоко.':'Возвращаются за мяч.';
  return {id:team.style,name:team.name,set:{
    fullbackPush:fb,lineHeight:press==='high'?38:centre?31:32,
    compact:centre ? .87 : 1,press:press==='high'?1.16:centre?1.09:1,
    attWidth:1+width*.08,crossBias:1+width*.12,counterSpeed:quick?1.2:pace==='patient' ? .9 : 1,
    boxRunners:backs==='both'?4:3,
  },tactics:{title,inPossession:team.study.note,transition,lines,shape,
    kickoff:plan.kickoff||all.slice(-2),flank:.2*width,farBack:{both:.73,alternate:.12,hold:0}[backs],
    pressCentre:Number(centre),nearPost:has(setPieces.near,'post')?1.3:1,setPieces}};
}

export function draftTeam(team,reference) {
  const study=team.study||{}, urls=study.sources||{}, plan=readPlan(team);
  const issues=[];
  if(!plan) issues.push('Сверь схему, номера и манеру команды в study.plan');
  if(!filled(study.period) || !filled(study.note) ||
    new Set(Object.values(urls).filter(goodURL)).size<2) issues.push('Нужны разбор, период и две ссылки');
  const players=(team.squad||[]).map((p,i)=>{
    const f=p.profile, e=p.study;
    const valid=Object.hasOwn(WEIGHTS,f?.position) && (i===0)===(f.position==='GK') &&
      ['L','R','B'].includes(f.foot) && Array.isArray(f.traits) && f.traits.length &&
      f.traits.every(k=>Object.hasOwn(TRAITS,k)) && filled(e?.basis) && Array.isArray(e.sources) &&
      e.sources.length && e.sources.every(k=>goodURL(urls[k]));
    if(valid && Object.keys(SKILLS).every(k=>points(p.skills?.[k]))) {
      return {name:p.name,overall:rate(p.skills,f.position),skills:{...p.skills},moves:{...repertoire(p)}};
    }
    const r=valid && estimate(p,reference);
    if(r) return {...r,moves:{...repertoire({profile:f,skills:r.skills})}};
    issues.push(p.name+' · сверь роль, ногу, источники и уровень study.level');
    return {name:p.name,missing:true};
  });
  return {team:team.name,confidence:'draft',issues,players,style:issues.length?null:draftStyle(team,plan,players)};
}

export function auditTeam(team,catalog=styles) {
  const problems=[];
  const check=(ok,why)=>{ if(!ok) problems.push(why); };
  const study=team.study || {}, refs=study.sources || {};
  check(filled(team.name) && filled(study.period) && filled(study.note),'Нужны название, период и разбор команды');
  check(study.confidence==null || reviewed(study.confidence),'Команда пока помечена как черновик. Проверь разбор тактики');
  const urls=Object.values(refs);
  check(new Set(urls).size>=2 && urls.every(goodURL),'Нужны источники о составе и тактике с корректными ссылками');
  const selected=catalog.filter(t=>t.id===team.style);
  const t=selected[0]?.tactics;
  check(selected.length===1 && t,'Нет однозначно заданной тактики '+team.style);
  if(t) {
    const plan=readPlan(team);
    check(plan && JSON.stringify(plan.lines)===JSON.stringify(t.lines) &&
      (!plan.kickoff || JSON.stringify(plan.kickoff)===JSON.stringify(t.kickoff)) &&
      Object.entries(plan.setPieces).every(([k,v])=>t.setPieces?.[k]===v),
      'Проверь протокол study.plan и соответствие схемы номерам игроков');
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
    for(const k of setKeys) {
      const i=t.setPieces?.[k];
      check(Number.isInteger(i) && i>=1 && i<=10,'Проверь назначение '+k);
    }
    check(![t.setPieces?.right,t.setPieces?.left].includes(t.setPieces?.near),
      'Один игрок не может подать угловой и замкнуть свою подачу');
  }
  const squad=Array.isArray(team.squad)?team.squad:[];
  check(squad.length===11,'В стартовом составе должно быть 11 игроков');
  const numbers=new Set();
  const bench=team.bench || [];
  if(team.bench) check(bench.length===7 && bench.filter(p=>p.profile?.position==='GK').length===1,
    'В резерве нужны один вратарь и шесть полевых игроков');
  for(const [i,p] of [...squad,...bench].entries()) {
    const f=p.profile || {}, s=p.skills || {}, e=p.study || {};
    const prefix=(p.name||'Игрок '+i)+' · ';
    check(filled(p.name) && Number.isInteger(p.number) && p.number>0 && !numbers.has(p.number),
      prefix+'нет имени или неверный номер');
    numbers.add(p.number);
    check(hasEvidence(e,refs),
      prefix+'проверь наблюдение, уверенность и ссылки на источники');
    check(Object.hasOwn(WEIGHTS,f.position) && (i>=11 || (f.position==='GK')===(i===0)) &&
      (f.position==='GK' || roles.includes(p.role)) && ['L','B','R'].includes(f.foot),prefix+'неизвестная позиция, роль или нога');
    check(filled(f.style) && filled(f.detail) && Array.isArray(f.traits) && f.traits.length>0 &&
      new Set(f.traits).size===f.traits.length && f.traits.every(k=>Object.hasOwn(TRAITS,k)),
      prefix+'нужны манера игры, описание и известные черты');
    check(validMoves(f.moves),prefix+'проверь три личных финта в profile.moves (side, back, sprint)');
    const errors=Object.keys(SKILLS).filter(k=>!points(s[k]));
    errors.push(...Object.keys(s).filter(k=>!Object.hasOwn(SKILLS,k)));
    check(errors.length===0,prefix+'проверь навыки 1–100 · '+errors.join(', '));
  }
  return problems;
}

function main(args) {
  const brief=args.includes('--brief'), draft=args.includes('--draft');
  const paths=args.filter(path=>!path.startsWith('--'));
  const folder=resolve(source,'teams');
  const reference=draft ? referencePlayers(readdirSync(folder).filter(n=>n.endsWith('.json'))
    .sort().map(n=>read(resolve(folder,n)))) : [];
  for(const path of (paths.length ? paths : defaults)) {
    const t=read(path);
    if (brief) { console.log(researchBrief(t).join('\n')); continue; }
    if (draft) {
      const result=draftTeam(t,reference);
      if(result.issues.length) process.exitCode=1;
      console.log(JSON.stringify(result,null,2));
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
