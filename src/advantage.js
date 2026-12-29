// Отложенный свисток. Прогноз нужен только в момент столкновения.
// После сигнала продолжение атаки определяют настоящие касания.
import { CONFIG } from './config.js';
import { flagged } from './line.js';

export function playOn(m,victim) {
  const A=CONFIG.match.advantage,P=CONFIG.player,B=CONFIG.ball;
  const t=victim.team, s=t.side, b=m.ball.mesh.position, v=m.ball.vel;
  const dx=s*(b.x-victim.group.position.x);
  if (dx < -A.behind || Math.abs(b.z)>CONFIG.field.width/2 ||
      Math.abs(b.x)>CONFIG.field.length/2) return null;
  // Удар состоялся до запоздалого подката. Если мяч уже летит к воротам,
  // не отнимаем возможный гол и не даём второй попытки после сейва.
  if (m.shotBy?.team===t && s*v.x>A.shot && s*b.x>0) return 'shot';
  if (m.possession!==t && m.lastTouch?.team!==t) return null;

  const drag=P.ground.drag,air=b.y>B.radius+A.high || v.y>A.loft;
  const rolling=Math.hypot(v.x,v.z)>A.slow;
  const reach=(p,x,z)=>Math.hypot(x-p.group.position.x,z-p.group.position.z);
  const free=p=>!(p.tackleT>0 || p.downT>0 || p.slideRecover || p.kickCooldown>0);
  for(let i=0;i<=A.steps;i++) {
    const sec=i*A.look/A.steps;
    if (sec>0 && !rolling) break;
    const travel=air ? sec : -Math.expm1(-drag*sec)/drag;
    const x=b.x+v.x*travel,z=b.z+v.z*travel;
    if ((x-victim.group.position.x)*s < -A.behind ||
        Math.abs(x)>CONFIG.field.length/2 || Math.abs(z)>CONFIG.field.width/2) break;
    if (air && b.y+sec*(v.y+B.gravity*sec*.5)>A.reach) continue;
    const radius=P.controlRadius+sec*A.closing;
    // Игрок на земле и отмеченный за линией не являются выходом из борьбы.
    for (const o of t.opponents) if(free(o) && reach(o,x,z)<radius) return null;
    for (const p of t.players) {
      if(p!==victim && !p.isKeeper && free(p) && !flagged(m.offside,p) &&
        reach(p,x,z)<radius) return 'pass';
    }
  }
  return null;
}
