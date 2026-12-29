// Список общий для управления, альбома и подготовки новых составов.
// Кнопка вызывает стандартный приём, резкая смена курса — личный.
import { CONFIG } from './config.js';

export const MOVES = {
  step:['Переступ','Нога проходит над мячом, плечо показывает ложный выход.'],
  croq:['Крокета','Толчок внутренней стороной на вторую ногу и выход в сторону.'],
  past:['Проброс','Мяч и игрок обходят защитника с разных сторон.'],
  roul:['Рулетка','Поочерёдно накрывает мяч обеими подошвами в развороте.'],
  fake:['Ложный удар','Замахивается и оставляет мяч под собой.'],
  body:['Обман плечом','Приседает на опоре и уходит в другую сторону.'],
  sole:['Перекат подошвой','Протягивает мяч поперёк хода и отпускает под другую ногу.'],
  hook:['Подсечка внутрь','Заводит стопу за мяч и режет угол внутренней стороной.'],
  outside:['Выход внешней','Коротко толкает мяч внешней стороной и ускоряется.'],
  elastic:['Эластико','Показывает уход наружу и той же ногой возвращает мяч внутрь.'],
  drag:['Оттяжка','Ставит подошву на мяч и тянет его назад перед сменой курса.'],
  shield:['Укрытие корпусом','Разворачивается на опоре, пряча мяч за дальней ногой.'],
  double:['Двойной переступ','Две ноги поочерёдно обводят мяч, затем следует рывок.'],
  vcut:['Уход буквой V','Тянет мяч к себе и второй ногой выводит его по диагонали.'],
  half:['Полурулетка','В развороте на пол-оборота подхватывает мяч второй подошвой.'],
  stop:['Стоп и рывок','Гасит мяч подошвой и тут же пробрасывает в свободное место.'],
};
export const standard=['step','croq','past','roul','fake'];
export const choices={
  side:['body','sole','hook','elastic','vcut','outside'],
  back:['drag','shield','half','hook'],
  sprint:['outside','double','stop','hook','body','vcut','elastic'],
};

export function suggestMoves(look) {
  const f=look?.profile, s=look?.skills;
  if(f?.position==='GK') return {side:'body',back:'drag',sprint:'outside'};
  if(s?.dribble>=94) return {side:'elastic',back:'half',sprint:'double'};
  if(f?.traits?.includes('overlap')) return {side:'hook',back:'drag',sprint:'outside'};
  if(f?.position==='CB' || f?.position==='DM') return {side:'body',back:'shield',sprint:'stop'};
  return {side:'vcut',back:'drag',sprint:'outside'};
}
export function validMoves(moves) {
  return !!moves && Object.keys(moves).length===3 && new Set(Object.values(moves)).size===3 &&
    Object.entries(choices).every(([slot,list])=>list.includes(moves[slot]));
}
export function repertoire(look) {
  const m=look?.profile?.moves;
  return validMoves(m) ? m : suggestMoves(look);
}

// Сначала нужен устойчивый разгон. В отсчёт поворота входит короткая
// пауза между стрелками либо пересечение мёртвой зоны аналогового стика.
// При плавном повороте исходный курс всё время следует за пальцем.
export class StickTurn {
  constructor() {
    this.history=[];
    this.reset();
  }
  reset() {
    this.history.length=0;
    this.steady=this.age=this.held=0;
    this.x=this.z=0;
  }
  sample(dt,x,z,sprint=false) {
    const c=CONFIG.player.feint.stick, length=Math.hypot(x,z);
    const h=this.history;
    // Учитываем весь угол за последние 108 мс. При высокой частоте
    // кадров движение на четверть круга состоит из многих малых шагов.
    for(const p of h)p.age+=dt;
    let reuse;
    while(h.length && h[0].age>c.window)reuse=h.shift();
    if(length<c.outer) {
      this.steady=0;
      if((this.age+=dt)>c.window) this.reset();
      return null;
    }
    x/=length;z/=length;
    this.age=0;
    const prev=h[0], dot=prev ? x*prev.x+z*prev.z : 1;
    this.x=x;this.z=z;
    if(prev && dot<=c.snap) {
      const course={x:prev.x,z:prev.z};
      h.length=0;
      this.held=this.steady=dt;
      return {slot:dot<=c.reverse?'back':sprint?'sprint':'side',aim:{x,z},course};
    }
    this.held+=dt;
    this.steady=dot>c.follow ? this.steady+dt : 0;
    if(this.held>=c.run) {
      const item=reuse || {};
      item.age=0;item.x=x;item.z=z;
      h.push(item);
    }
    return null;
  }
}

// Возвращаем сторону короткого ухода. Не бросаемся на стоящего соперника,
// не обходим двоих, не выбираем ход вместо человека у ворот или у линии.
export function autoLane(p,dir) {
  const k=CONFIG.player.feint.help, t=p.team, pos=p.group.position;
  if(t.side*pos.x<k.start || t.side*pos.x>k.end ||
     Math.abs(pos.z)>CONFIG.field.width*.5-3 || dir.x*t.side<.46 ||
     !(p.look?.skills?.dribble>=k.skill) || !(p.look?.skills?.control>=k.skill)) return 0;
  const speed=p.vel.x*dir.x+p.vel.z*dir.z;
  if(speed<k.speed) return 0;
  let side=0;
  for(const o of t.opponents) {
    if(o.downT>0 || o.diveT>0) continue;
    const dx=o.group.position.x-pos.x, dz=o.group.position.z-pos.z;
    const along=dx*dir.x+dz*dir.z;
    if(along<-.5 || along>k.far+1.3) continue;
    const cross=dz*dir.x-dx*dir.z;
    if(Math.abs(cross)>1.9) continue;
    if(side || o.isKeeper || o.tackleT>0 || o.ai?.feint || along<k.near || along>k.far) return 0;
    const approach=-(o.vel.x*dir.x+o.vel.z*dir.z);
    if(approach<k.approach) return 0;
    const gap=cross+(o.vel.z*dir.x-o.vel.x*dir.z)*along/(approach+speed);
    if(Math.abs(gap)>.51 || Math.abs(cross)>.82) return 0;
    side=-Math.sign(gap || cross || (p.look.profile?.foot==='L' ? 1 : -1));
  }
  return side;
}

// Первый толчок идёт к точке второго касания. Между ними мяч катится
// свободно. Чужое касание и выход из радиуса немедленно обрывают манёвр.
export function gatherBall(p,ball,kind,c,side,auto) {
  const k=CONFIG.player.feint[kind], pos=p.group.position, b=ball.mesh.position;
  const sp=Math.max(0,p.vel.x*c.x+p.vel.z*c.z);
  const lead=sp*(k.carry*k.push+(1-k.carry)*Math.min(.042,k.push));
  let front=.41, lateral=.12;
  switch(kind) {
    case 'sole': front=.31; lateral=.31; break;
    case 'hook': front=.29; lateral=-.10; break;
    case 'outside': front=.43; lateral=.22; break;
    case 'elastic': front=.38; lateral=-.29; break;
    case 'vcut': front=.136; lateral=.256; break;
    case 'half': front=-.055; lateral=.39; break;
    case 'drag': front=.02; lateral=.28; break;
    case 'shield': front=.07; lateral=.32; break;
    case 'double': front=.47; lateral=.29; break;
    case 'stop': front=.27; lateral=.04; break;
    case 'body': lateral=auto ? .36 : .12; break;
  }
  const tx=pos.x+c.x*(front+lead)-side*c.z*lateral;
  const tz=pos.z+c.z*(front+lead)+side*c.x*lateral;
  const dx=tx-b.x,dz=tz-b.z;
  const k0=Math.min(1/k.push+.45,(sp+4.6)/Math.max(.01,Math.hypot(dx,dz)));
  return {x:dx*k0,z:dz*k0};
}

export function guideMove(p,ball,f,age,cap,close,dist) {
  const {cfg,course,go,side,kind}=f;
  if(age<cfg.push) {
    const fake=kind==='body' ? -.35 : kind==='elastic' ? -.27 : kind==='double' ? -.28*Math.sin(age/cfg.push*Math.PI*2) :
      kind==='shield' ? .61 : kind==='sole' ? .4 : 0;
    const length=Math.hypot(1,fake);
    return {x:(course.x-course.z*side*fake)/length,z:(course.z+course.x*side*fake)/length,cap:cap*cfg.carry};
  }
  if(!f.sent) {
    f.sent=true;
    if(close && dist<CONFIG.player.stickyRadius+.07) {
      const b=ball.mesh.position, o=p.group.position;
      const time=Math.max(.13,f.t+.04), coast=Math.min(time*.4,.047);
      // За пару шагов инерция ещё несёт корпус по старому курсу.
      const reach=cap*cfg.speedK*(time-coast)+cfg.travel;
      const drift=f.auto ? .49*f.side : 0;
      const dx=o.x-b.x+p.vel.x*coast+go.x*reach-go.z*drift;
      const dz=o.z-b.z+p.vel.z*coast+go.z*reach+go.x*drift;
      const k=Math.min(1/time+.54,(cap+5.8)/Math.max(.01,Math.hypot(dx,dz)));
      ball.onTouch?.(Math.hypot(dx*k-ball.vel.x,dz*k-ball.vel.z),false);
      ball.vel.x=dx*k;ball.vel.z=dz*k;
      f.released=true;
    }
  }
  return {x:go.x,z:go.z,cap:cap*cfg.speedK};
}

// Удерживать заказ можно только на собственном пробросе между шагами.
// Нельзя переносить его на перехват, нового игрока или возобновление матча.
export class MoveInput extends StickTurn {
  reset() {
    super.reset();
    this.pending=null;
    this.player=null;
    this.end=null;
  }
  read(p,input,ball,dt,manual) {
    const m=p.team?.match,F=CONFIG.player.feint;
    const c=F.stick,h=F.help;
    if(!F.enabled || !m || m.state!=='play' || m.controlled!==p || manual ||
       input.feintHeld || input.strikeCommitted || input.hasSwipe || input.comboHeld ||
       p.feint || p.pendingStrike || p.aerialStrike || p.downT>0 || p.tackleT>0 ||
       p.diveT>0 || p.kickCooldown>0 || p.ai?.holding || p.feintCd>0 || m.lastTouch!==p ||
       (m.toucher && m.toucher!==p) || ball.mesh.position.y>CONFIG.ball.radius*2.2) {
      this.reset(); return null;
    }
    if(this.player && this.player!==p) this.reset();
    this.player=p;
    const a=this.end || input.move;
    this.end=null;
    const turn=this.sample(dt,a.x,a.z,input.sprint);
    const b=ball.mesh.position,o=p.group.position, gap=Math.hypot(b.x-o.x,b.z-o.z);
    if(turn && input.stickMoves!==false && p.vel.x*turn.course.x+p.vel.z*turn.course.z>=c.minSpeed) {
      // На полном ходу мяч бывает впереди обеих стоп. Дожидаемся
      // следующего шага лишь при сохранении рывка, курса и владения.
      const wait=input.sprint && p.isToucher && gap>CONFIG.player.kickRadius &&
        gap<=CONFIG.player.controlKeepRadius;
      this.pending={...turn,kind:repertoire(p.look)[turn.slot],wait,
        ttl:wait ? c.sprintBuffer : c.buffer,source:'stick'};
    }
    const ready=p.isToucher && gap<CONFIG.player.kickRadius;
    if(this.pending) {
      const cmd=this.pending;
      if((cmd.ttl-=dt)<0 || cmd.aim.x*a.x+cmd.aim.z*a.z<.57 ||
         (cmd.wait && (!p.isToucher || !input.sprint || gap>CONFIG.player.controlKeepRadius))) this.pending=null;
      else if(ready) {
        this.pending=null;
        return cmd;
      }
      return null;
    }
    if(!ready || p.isKeeper || !h.enabled || input.autoMoves===false || this.steady<h.ready ||
       this.age>0 || p.team.autoDone || p.team.autoDelay>0 || !p.keptTouch ||
       gap>h.reach || m.possession!==p.team || p.team.receiver || m.shootout) return null;
    const course={x:this.x,z:this.z}, side=autoLane(p,course);
    if(!side) return null;
    return {aim:course,course,kind:'body',side,source:'auto'};
  }
}
