// План соперника на матч: высокий прессинг, низкий блок или обычная игра.
// Числа планов общие с выбором человека на паузе (CONFIG.ai.plan). Решение
// держится несколько минут и меняется только на остановке или потере мяча.
import { CONFIG } from '../config.js';
import { tieLead } from '../europe.js';
import { assignLines } from '../lineup.js';

const TITLES = {press:'СОПЕРНИК ПРЕССИНГУЕТ', block:'СОПЕРНИК ЗАКРЫЛСЯ'};

export class CoachPlan {
  constructor() {
    this.reset();
  }

  reset() {
    this.at = this.rest = -Infinity; // минуты последней смены и отказа от прессинга
    this.swaps = 0;
    this.lost = this.burnt = 0;      // входы подряд и мячи за спину при прессинге
    this.deep = this.behind = false; // то же за идущее владение соперника
    this.ours = null;
    this.own = false;                // план выбран здесь, а не человеком
  }

  think(t) {
    const m = t.match, C = t.ai.coach;
    if (t === m.humanTeam) {
      // Человек взял команду по ходу матча: дальше план за ним
      if (this.own) t.plan = 'auto';
      this.own = false;
      return;
    }
    if (!C.swaps || !m.clock || m.shootout) return;
    const ours = m.possession === t, turn = this.ours !== null && ours !== this.ours;
    this.ours = ours;
    const minute = m.clock/60, opening = minute < 1 && !this.own;
    this.watch(t,ours,turn,minute,C);
    if (t.players.length < t.roster.length && t.plan === 'block') closeGap(t);
    if (!opening && ((m.state === 'play' && !turn) || this.swaps >= C.swaps || minute-this.at < C.keep)) return;
    const lead = tieLead(m.cup?.first,m.score)*(m.teams[0] === t ? 1 : -1);
    const want = this.choose(t,minute,lead,C);
    if (want === t.plan) return;
    // Разобрать прежнюю расстановку: в меньшинстве она зависит от плана
    if (t.players.length < t.roster.length) assignLines(t);
    t.plan = want;
    this.own = true;
    this.at = minute;
    if (!opening) this.swaps++;
    this.lost = this.burnt = 0;
    if (want === 'block') { t.recovery = 0; t.overlapper = t.overlapTarget = null; }
    if (TITLES[want]) m.announce?.(TITLES[want]);
  }

  choose(t, minute, lead, C) {
    const short = t.players.length < t.match.otherTeam(t).players.length;
    if (short && lead >= 0) return 'block';
    if (lead > 0 && minute > C.hold) return 'block';
    if (minute-this.rest < C.rest) return 'auto';
    if (lead < 0 && minute > (short ? C.hold : C.chase) && legs(t) > C.legs) return 'press';
    if (minute < C.start && lead === 0 && t.style.pressK > C.keen) return 'press';
    return 'auto';
  }

  // Прессинг проверяем делом. Прошли его несколько раз подряд или дважды
  // оказались за спиной у защитников — возвращаемся к обычной игре.
  watch(t, ours, turn, minute, C) {
    if (t.plan !== 'press') return;
    if (turn && ours) {
      this.lost = this.deep ? this.lost+1 : 0;
      if (this.behind) this.burnt++;
      this.deep = this.behind = false;
      if (this.lost >= C.entries || this.burnt >= C.breaks) this.rest = minute;
    } else if (!ours && t.match.state === 'play') {
      const o = t.match.toucher;
      if (!o || o.team === t || o.isKeeper) return;
      const x = (o.group.position.x-t.ownGoalX)*t.side;
      if (x < CONFIG.field.length/3) this.deep = true;
      if (x < CONFIG.field.length/2 && x < (t.defLineX-t.ownGoalX)*t.side-C.past) this.behind = true;
    }
  }
}

// Среднее состояние ног у полевых.
function legs(t) {
  let sum = 0, n = 0;
  for (const p of t.players) if (!p.isKeeper) { sum += p.fitness?.condition ?? 1; n++; }
  return n ? sum/n : 0;
}

// Десять человек держат счёт: наименее опасный форвард занимает пустое
// место в середине. При другом плане или замене линии собираются заново.
function closeGap(t) {
  const lines = t.style.tactics?.lines;
  if (!lines || lines.length < 3) return;
  let hole = -1, spare = null, front = 0;
  for (let l = 1; l < lines.length-1 && hole < 0; l++)
    for (const i of lines[l]) if (!t.players.some(p => p.duty === i)) { hole = i; break; }
  if (hole < 0) return;
  for (const p of t.players) {
    if (!lines[lines.length-1].includes(p.duty)) continue;
    front++;
    if (!spare || danger(p) < danger(spare)) spare = p;
  }
  if (front < 2) return;
  spare.duty = hole;
  spare.outlet = false;
}

const danger = p => (p.look?.skills?.finishing ?? 50)+(p.look?.skills?.instinct ?? 50);
