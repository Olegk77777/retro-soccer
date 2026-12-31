// Все координаты в тактической карточке считаются по ходу атаки.
// После перерыва вместе с воротами меняется и сторона левого защитника.
import {CONFIG} from '../config.js';
import {passFactor} from '../skills.js';

const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

export function attackingPoint(team,p,b) {
  const t=team.style.tactics,slot=t?.shape?.[p.duty??p.homeIdx];
  if (!slot) return null;
  const a=p.ability.traits, s=team.side, u=b.x*s, v=b.z*s;
  const near=slot[1]*v>=0, width=team.style.widthK;
  const rest=clamp(.78*u-22,-43,8);
  let x=slot[0]+u*.73, z=slot[1]*width;
  // Остов: пара центральных идёт за мячом и расходится, пас назад есть
  // всегда. Крайние при этом выше и шире, чтобы не стоять с ними рядом.
  // Дальше top пара не поднимается: потеря у чужих ворот стала бы голом.
  const K=CONFIG.ai.skeleton, open=K.behind>0 && team.phase!=='COUNTER' && team.plan!=='block';
  const line=open ? Math.max(rest,clamp(u-K.behind,-43,K.top)) : rest;
  if(p.centreBack) {
    x=line+(near?1.3:-1.3)+(a.cover?-1:0);
    if(open && Math.abs(z)>5) z=Math.sign(z)*Math.max(Math.abs(z),K.split);
    z+=.24*v;
  } else if(p.fullBack) {
    // Дальний край может дать ширину. При низком блоке оба страхуют.
    // Под диагональ он уходит вперёд заранее: переводить надо на кого-то.
    const go=team.plan==='block'?0:near?1:
      team.idea?.kind==='diagonal' ? Math.max(t.farBack,CONFIG.ai.idea.farBack) : t.farBack;
    const hold=line+5;
    x=hold+(x-hold)*go;
    z=z*(open ? K.tuck+(1-K.tuck)*go : .58+.42*go)+v*.19*(1-go);
    if(a.cutIn && near && u>16) z*=1-.29*clamp((u-16)/17,0,1);
  } else {
    const run=team.phase==='COUNTER';
    z+=v*(a.screen ? .22 : .15);
    if(a.screen) {
      x=Math.min(x,u-5);
      // Когда уходят сразу оба крайних, не даём опорнику бросить
      // центральных защитников даже при долгом владении на чужой половине.
      if(t.farBack>.5 && team.plan!=='block') {
        x=Math.min(x,rest+10);
        z*=.68;
      }
    }
    if(a.late && u>10) x+=Math.min(6,(u-10)*.3);
    // В начале атаки предлагаем пас в ноги. Когда мяч проходит центр,
    // быстрый форвард разворачивается и возвращается за спину защитнику.
    const breakIn=a.drop && a.burst ? clamp((u-3)/16,0,1) : 0;
    if(a.drop && near && !run) x-=3*(1-breakIn);
    if(breakIn) x+=breakIn*(8+p.ability.move);
    if(a.poach || a.target) x=Math.max(x,u+8);
    if(a.cutIn) z*=1-.38*clamp((u-4)/22,0,1);
    if(run && slot[0]>6) x+=3.5;
    // Длинную и заброс форвард ждёт на плече последнего защитника.
    if(p.outlet && !run && (team.idea?.kind==='long' || team.idea?.kind==='behind') &&
       leadsLine(team,p)) x=60;
  }
  return {x:x*s,z:z*s};
}

// Из двух форвардов к линии идёт тот, кто сильнее там: столб или спринтер.
// Второй остаётся под подбор и пас в ноги.
function leadsLine(team,p) {
  const worth=q=>{ const a=q.ability.traits; return (a.target?3:0)+(a.poach?2:0)+(a.burst?2:0)-(a.drop?3:0); };
  const mine=worth(p);
  for(const q of team.attackers) if(q!==p && q.outlet &&
     (worth(q)>mine || (worth(q)===mine && q.homeIdx<p.homeIdx)))return false;
  return true;
}

export function defendingPoint(team,p,b) {
  const t=team.style.tactics,slot=t?.shape?.[p.duty??p.homeIdx];
  if (!slot) return null;
  const D=team.defence, low=team.plan==='block', s=team.side;
  const W=D.wide, open=W.gain>0 && !low ? clamp((s*b.x-W.to)/(W.from-W.to),0,1) : 0;
  let depth=slot[2]*(low ? CONFIG.ai.plan.depth : 1);
  if(open) depth=Math.min(depth,W.tallest);
  // В средней трети расходимся к ширине с тактической доски. Узкие сборные
  // остаются уже остальных, но бровку больше не отдают целиком.
  const tight=D.zCompact*team.style.compactK*(low ? CONFIG.ai.plan.width : 1);
  const width=tight+Math.max(0,1-tight)*W.gain*open*(p.inDefence ? W.back : 1);
  let z=slot[3]*width*s;
  if(open) z=clamp(z,-W.half,W.half);
  if(!slot[2]) {
    const half=D.defWidth*.5*(width/tight);
    z=clamp(z,-half,half);
  }
  // Пока соперник строит атаку, пара за форвардом держит коридоры
  // к его опорнику. В своей трети к защитникам сдвигается весь блок.
  const shade=t.pressCentre && slot[2]>14 && b.x*s>0 && !low;
  z+=(shade ? .19 : D.ballShiftZ)*b.z;
  // Крайний центральный полузащитник отходит за спину партнёра
  // на своём фланге. На противоположном остаётся в тройке.
  if(p.ability.traits.cover && !p.inDefence && slot[3]*b.z*s>0) {
    const help=clamp((Math.abs(b.z)-9)/13,0,1)*clamp((4-s*b.x)/16,0,1);
    depth*=1-.48*help;
    z+=(b.z-z)*.46*help;
  }
  return {x:team.defLineX+s*depth,z};
}

// Поправка к уже допустимому пасу. Она не отменяет линию офсайда,
// физическую достижимость точки и проверку перехвата.
export function buildUp(team,from,mate,target,kind,dist) {
  const t=team.style.tactics, a=from.ability?.traits;
  if (!t || !a) return 1;
  const u=(target.x-from.group.position.x)*team.side;
  const wide=clamp((Math.abs(target.z)-12)/11,-1,1);
  const counter=team.phase==='COUNTER';
  // Ширина выводит мяч из-под прессинга. У штрафной свободный адресат
  // перед воротами приоритетнее продолжения к угловому флажку.
  const depth=target.x*team.side;
  const finish=clamp((depth-17)/17,0,1);
  const inside=clamp((18-Math.abs(target.z))/11,0,1);
  let k=1+t.flank*wide*(1-finish)*(u>0 ? (counter?1.35:1) : .3);
  if (finish && inside && !mate.isKeeper && (u>0 || Math.abs(from.group.position.z)>12)) {
    const threat=mate.ability?.instinct ?? 0;
    k*=1+finish*inside*(.28+.17*threat+(a.creator || a.cross ? .12:0));
  }
  if(a.switch && from.group.position.z*target.z<0 && dist>19) k*=1+.27*(1-finish);
  if(a.creator && kind!=='feet' && u>5) k*=1.26;
  if(a.link && kind==='feet' && dist<17) k*=1.15;
  if(a.target && u<0 && dist<14) k*=1.35;
  if(a.launch && kind==='feet' && dist<25) k*=1.22;
  if(mate.ability?.traits.drop && kind==='feet' && u>3) k*=1.13;
  const receiver=mate.ability?.traits;
  if(receiver?.poach && kind!=='feet' && u>5) k*=1.16;
  if(receiver?.drop && receiver.burst && kind!=='feet' && target.x*team.side>22 && u>4) k*=1.21;
  return k*passFactor(from,dist);
}

export function specialist(team,type,x,z) {
  const d=team.style.tactics?.setPieces;
  if(!d) return null;
  const dist=Math.hypot(CONFIG.field.length/2-team.side*x,z);
  let key;
  if(type==='corner') key=z*team.side>0?'right':'left';
  else if(type==='penalty') key='penalty';
  else if(type==='free' && dist<36) {
    // На ударную позицию выходит только специалист. У бровки и после
    // его замены остаются обычные подающие из командной схемы.
    const gk=team.keeper, k=CONFIG.restart.free;
    if(gk?.ability?.traits.keeperKick && !gk.sentOff && !(gk.downT>0) &&
       dist<=k.shotRange && CONFIG.field.length/2-team.side*x>=dist*k.angle)return gk;
    key=dist>26?'distant':'free';
  }
  else return null;
  const p=(team.roster||team.players)[d[key]];
  return p && !p.sentOff && !p.isKeeper && !(p.downT>0) ? p : null;
}

export function cornerBias(p,spot) {
  const a=p.ability;
  if(!a || spot.role==='short') return 0;
  const main=spot.role==='flick' && a.traits.post;
  const late=spot.role==='far' && a.traits.late;
  const air=(a.jump-a.header)*14;
  return (main ? 29 : late ? 14 : 0) + (spot.role==='edge' ? (1-a.distance)*13 : air+3*a.instinct);
}
