// Подсказки в будке. Читаем только состоявшиеся касания на шаге матча.
// selected / receiver и белая стрелка паса ещё не говорят, кто принял мяч.
import { CONFIG } from './config.js';

const end = CONFIG.field.length / 2;
const forward = (team, ball) => team.side * ball.vel.x;

export function missCall(p,side) {
  if (!side || p.x*side < end) return null;
  const dx = Math.abs(p.z)-CONFIG.goal.width/2, dy = p.y-CONFIG.goal.height;
  if (dx>0 && dy>0) return 'miss';
  if (dy>0) return dy<.48 ? 'overNear' : dy>2.7 ? 'high' : 'over';
  return dx>0 ? (dx<.5 ? 'narrow' : dx<1.8 ? 'miss' : 'wide') : null;
}

// Снимок в момент удара. На повторе фигуры и мяч двигаются уже по записи.
export function shotDetail(m, restart, cameBack, cross, move) {
  const p=m.shotBy, b=m.ball.mesh.position;
  const aerial=p?.aerialStrike?.styleName;
  return {
    player:p, team:p?.team,
    distance:Math.hypot(end-(p?.team.side || 0)*b.x,b.z),
    header:aerial==='header', volley:aerial==='volley',
    rebound:cameBack, restart, cross, move,
  };
}

export function replayCall(shot, entry) {
  if (!shot) return 'replay';
  if (shot.rebound) return 'replayLoose';
  if (shot.restart==='penalty') return 'replayPen';
  if (shot.restart==='free') return 'replayFree';
  if (shot.header) return 'replayHead';
  if (shot.cross) return 'replayCross';
  if (shot.restart==='corner') return 'replayCorner';
  if (shot.distance>=24) return 'replayFar';
  if (shot.distance<5) return 'replayNear';
  if (shot.move) return 'replayMove';
  if (Math.abs(entry.z)>CONFIG.goal.width/2-.86 && entry.y>CONFIG.goal.height-.66)
    return 'replayTop';
  if (entry.y<.35) return 'replayLow';
  return 'replay';
}

export function passCall(m) {
  const p=m.lastTouch, b=m.ball, t=p?.team;
  if (!t || p.isKeeper) return null;
  const from=p.group.position, to=t.receiveTarget;
  if (!to) return null;
  const gain=t.side*(to.x-from.x), width=Math.abs(to.z-from.z);
  if (width>26 && from.z*to.z<0) return 'change';
  if (gain < -9 && forward(t,b)<-3) return 'back';
  if (t.side*from.x>end-12 && gain < -2 && Math.abs(to.z)<9 && width>7) return 'cut';
  if (gain>23 && forward(t,b)>8) return 'long';
  if (Math.abs(to.z)>18 && width>8) return to.z*t.side>0 ? 'wideR' : 'wideL';
  if (t.receiveSpace && gain>9 && Math.abs(to.z)<10) return 'channel';
  return null;
}

export function possessionCall(m,p,chain,rng) {
  const team=p.team, co=p.group.position, depth=end-team.side*co.x;
  const wing=Math.abs(co.z)>14;
  let closest=Infinity, count=0, ahead=0;
  const opponent=m.teams[team===m.teams[0]?1:0];
  for (const q of opponent.players) {
    const loc=q.group.position;
    const d=Math.hypot(loc.x-co.x,loc.z-co.z);
    if (d<3.1) count++;
    if (!q.isKeeper && team.side*(loc.x-co.x)>0 && Math.abs(loc.z-co.z)<8) ahead++;
    closest=Math.min(closest,d);
  }
  if (!wing && depth<16 && (ahead===0 || closest>3.5)) return 'chance';
  if (wing && depth<3) return 'byline';
  if (wing && depth<19 && closest>2.3) return 'wing';
  if (count>1) return 'press';
  if (team.counterT>0 && team.side*p.vel.x>2.8 && depth>24) return 'break';
  if (depth<29 && team.side*p.vel.x>2) return 'attack';
  if (chain>=3 && rng()<.65) return 'sequence';
  if (closest>6) return team.side*p.vel.x>3 ? 'space' : 'time';
  if (depth<51 && closest>2.5) return 'probe';
  return null;
}
