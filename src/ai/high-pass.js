// Верхом в ноги или на грудь. В отличие от заброса на ход здесь
// приоритет у указанного партнёра, даже при переводе назад.
import {CONFIG} from '../config.js';
import {flagged,legalDepth} from '../line.js';
import {loftPower,passPower,predictLanding} from './steering.js';
import {arrival} from './shape.js';
import {airRoute} from './loft.js';

const C=CONFIG.cross, H=C.longPass, F=CONFIG.field;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

// Пальцем можно задать любой угол. При помощи 10–30% допускаем
// поправку примерно на 15–25° и для партнёра, и для зоны в штрафной.
export function swipeCone() {
  const s=CONFIG.touch.passSwipe;
  return s.coneCos-CONFIG.ai.humanPass.assist.level*s.coneWiden;
}

export function boxCross(from,aim,pass) {
  const t=from.team,p=from.group.position,s=t?.side ?? Math.sign(p.x||1);
  if(t?.match?.restart?.type==='corner')return true;
  if(p.x*s<F.length/2-C.zone.range || Math.abs(p.z)<=F.width/2*C.zone.wideZ)return false;
  // Ведём вдоль бровки или подаём без прицела — играем в штрафную.
  // Откат, перевод через поле и адресная передача до неё остаются пасами.
  if(!aim || Math.hypot(aim.x,aim.z)<.3)return true;
  if(pass && pass.alignment>.88 && Math.abs(aim.z)>.45) {
    const q=pass.mate.group.position;
    return q.x*s>=F.length/2-F.boxDepth && Math.abs(q.z)<=F.boxHalfWidth;
  }
  return aim.x*s>=-.34 && Math.sign(p.z)*aim.z<=.45;
}

function available(from,mate) {
  return mate!==from && !mate.isKeeper && !(mate.downT>0 || mate.tackleT>0 ||
    mate.slideRecover || mate.diveT>0 || mate.aerialStrike);
}

// Свайп прошёл мимо всех партнёров. Мяч уже в полёте, менять удар
// поздно. Ищем того, кто успеет к нему с учётом разбега и усталости.
export function runOnPass(from,ball) {
  const t=from.team,P=CONFIG.player,height=P.trap.runHeight;
  if(t?.match?.state!=='play')return null;
  const land=predictLanding(ball,height);
  if(!land || Math.abs(land.x)>=F.length/2 || Math.abs(land.z)>=F.width/2)return null;
  let mate=null,best=land.t;
  for(const p of t.players) {
    if(!available(from,p) || p.kickCooldown>land.t || flagged(t.match.offside,p))continue;
    const q=p.group.position;
    const eta=arrival(p,land.x-q.x,land.z-q.z,P.speed*P.sprintFactor);
    if(eta<=best) {mate=p;best=eta;}
  }
  return mate && {mate,target:{x:land.x,z:land.z,height},flight:land.t,space:true,lob:true};
}

// Упреждение ограничено несколькими шагами. Давление в точке важнее
// защитника посередине, над которым мяч ещё пролетит высоко.
function address(from,b,aim,charge,preferred,directional) {
  const t=from.team, s=t.side, assist=CONFIG.ai.humanPass.assist.level;
  const len=aim ? Math.hypot(aim.x,aim.z) : 0;
  const aimed=len>.3;
  const fx=aimed ? aim.x/len : s, fz=aimed ? aim.z/len : 0;
  const want=H.wantNear+(H.wantFar-H.wantNear)*clamp((charge-.15)/.85,0,1);
  const limit=legalDepth(t.opponents,s,b.x)+CONFIG.match.lineTolerance, w=H.weight;
  const cone=directional ? swipeCone() : H.coneCos-assist*H.coneWiden;
  let best=null, score=-Infinity;
  for(const mate of t.players) {
    if(!available(from,mate))continue;
    const p=mate.group.position, dx=p.x-b.x,dz=p.z-b.z, d=Math.hypot(dx,dz);
    if(d<H.minDist || d>H.maxDist || t.match.state==='play' && p.x*s>limit)continue;
    const alignment=(dx*fx+dz*fz)/d;
    if(alignment<cone)continue;
    const lead=Math.min(H.lead,d*H.leadPerM,H.maxLead/Math.max(.1,Math.hypot(mate.vel.x,mate.vel.z)));
    const x=p.x+lead*mate.vel.x,z=p.z+lead*mate.vel.z;
    let room=H.room;
    for(const o of t.opponents) {
      if(o.downT>0 || o.tackleT>0)continue;
      const q=o.group.position;
      room=Math.min(room,Math.hypot(x-q.x-H.watch*o.vel.x,z-q.z-H.watch*o.vel.z));
    }
    // На длинном переводе похожие углы могут вести к игрокам в десяти
    // метрах друг от друга. Считаем и удаление от линии прицела в метрах.
    const across=aimed ? Math.abs(dz*fx-dx*fz) : 0;
    const value=alignment*(aimed?w.aim:w.auto)-across*w.across-
      Math.abs(d-want)*w.range+room*(w.space+w.assist*assist);
    if(value<=score && mate!==preferred)continue;
    // Ближнее к подающему плечо. Под опекой встречаем подачу на шаг раньше.
    const short=Math.min(d-H.minDist,.36+.9*(1-room/H.room));
    const tx=clamp(x-short*dx/d,-F.length/2+1,F.length/2-1);
    const tz=clamp(z-short*dz/d,-F.width/2+1,F.width/2-1);
    const distance=Math.hypot(tx-b.x,tz-b.z);
    if(directional && (tx-b.x)*fx+(tz-b.z)*fz<cone*distance)continue;
    score=value;
    // У противоположной бровки партнёр успевает сделать несколько
    // шагов к мячу. Ограничиваем дальность удара, сохраняя адресата.
    const k=Math.min(1,H.range/distance);
    best={mate,alignment,target:{x:b.x+(tx-b.x)*k,z:b.z+(tz-b.z)*k}};
    // Между отпусканием кнопки и махом нога ещё делает шаг.
    // Оставляем увиденного игрока, если он по-прежнему доступен.
    if(mate===preferred)break;
  }
  return best;
}

export function highPass(from,b,type,charge,aim,foot='R',preferred=null,directional=false) {
  if(!from.team)return null;
  const pass=address(from,b,aim,charge,preferred,directional);
  if(!pass)return null;
  const {target,mate}=pass,dx=target.x-b.x,dz=target.z-b.z,d=Math.hypot(dx,dz);
  const dir={x:dx/d,z:dz/d};
  const extra=1+Math.max(0,charge-1)*C.overPower;
  if(type===C.low) {
    const power=clamp(passPower(d,10),type.powerMin,type.powerMax)*extra;
    return {...pass,dir,power,lift:.45,spin:0,foot,kind:'feet'};
  }

  // Короткий свободный пас удобнее смягчить подъёмом. Через игрока
  // даём мячу подняться над головой и опуститься на бедро или грудь.
  const driven=type===C.mid;
  const h=mate.tall||1;
  let height=h*(driven || d<13 ? H.height.foot : d<18 ? H.height.thigh : H.height.chest);
  const chip=clamp((H.chipFar-d)/(H.chipFar-H.chipDist),0,1);
  // Через свободный коридор играем быстрее. На дальнем переводе
  // повышаем дугу, чтобы достать партнёра без превышения силы удара.
  const normal=Math.max(H.angle,C.high.angle-(H.range-d)*.55);
  const high=normal+(H.chipAngle-normal)*chip;
  const angle=driven ? Math.min(high-2,Math.max(15+chip*15,type.angle+(d-22)*.5)) : high;
  const spin=(foot==='R'?-1:1)*type.curl*H.curlK;
  const solve=degrees=>{
    const arc={startY:b.y,spin,clear:CONFIG.player.lob.clear,peak:0,up:d,down:d};
    const theta=degrees*Math.PI/180;
    arc.power=loftPower(d,theta,height,H.powerFloor,H.powerMax,arc);
    arc.lift=arc.power*Math.tan(theta);
    return arc;
  };
  let arc=solve(angle);
  if(!driven && d<26 && airRoute(b,dir,arc,from.team.opponents).safe<.65) {
    height=h*(d<12 ? H.height.thigh : H.height.chest);
    arc=solve(Math.min(58,angle+10));
  }
  const ca=Math.cos(arc.turn),sa=Math.sin(arc.turn);
  return {...pass,dir:{x:dir.x*ca-dir.z*sa,z:dir.x*sa+dir.z*ca},
    power:arc.power*extra,lift:arc.lift*extra,spin,foot,height,flight:arc.flight,lob:true,kind:'high'};
}
