// Память тренера о приёмах соперника: пас за спину, проход одного игрока,
// подача, любимый угол, любимый адресат. След оставляют только сыгранные
// действия, кнопок и направления стика здесь нет. Ответ начинается с третьего
// повтора подряд, растёт до полного и всегда открывает другое место.
// Кто чередует приёмы, ответа не вызовет: чужие владения стирают след.
import { CONFIG } from '../config.js';
import { matchRandom } from '../match-random.js';

const unit = x => Math.max(0,Math.min(1,x));
const MOVES = ['behind','solo','cross'];
// Один раз за матч титр объясняет, почему приём перестал проходить.
const NOTES = {
  behind:'СОПЕРНИК ЖДЁТ ПАС ЗА СПИНУ', solo:'СОПЕРНИК ВСТРЕЧАЕТ ВДВОЁМ',
  cross:'СОПЕРНИК ЖДЁТ ПОДАЧУ', star:'СОПЕРНИК ОПЕКАЕТ: ',
};

export class Memory {
  constructor() {
    this.trace = {behind:0, solo:0, cross:0, near:0, far:0, star:0};
    this.now = {behind:false, solo:false, cross:false}; // идущее владение
    this.balls = new Float64Array(11);  // приёмы мяча по местам в заявке
    this.who = [];                      // и кто это место занимал
    this.kicks = [0,0,0];               // пенальти: влево, в центр, вправо от бьющего
    this.reset();
  }

  reset() {
    this.C = CONFIG.ai.memory;
    for (const k in this.trace) this.trace[k] = 0;
    for (const k of MOVES) this.now[k] = false;
    this.balls.fill(0);
    this.who.length = 0;
    this.kicks.fill(0);
    this.power = 0;
    this.on = false;
    this.time = 0;
    this.last = this.carrier = this.star = this.guard = null;
    this.carryX = 0;
    this.drop = 0;
    this.tuned = null;
    this.told = new Set();
  }

  // Насколько приём стал привычкой, 0…1, и сила ответа с учётом уровня.
  habit(k) {
    const C = this.C;
    return unit((this.trace[k]-C.from)/(C.full-C.from));
  }

  answer(k) {
    return this.power*this.habit(k);
  }

  note(k) {
    if (this.power) this.now[k] = true;
  }

  // Пас отдан. Повтором за спину считаем мяч, который заставил бы нашу
  // линию бежать назад, низом он прошёл или верхом.
  pass(t, pass, from) {
    if (!this.power || !from || t.match.state !== 'play') return;
    const C = this.C.behind, ahead = x => -t.side*x;
    const x = ahead(pass.target.x);
    if ((pass.space || pass.lob) && x-ahead(from.group.position.x) >= C.gain &&
        x >= ahead(t.defLineX)-C.line) this.note('behind');
  }

  // Каждое касание любого игрока. Приём мяча новым игроком соперника
  // прибавляет ему долю, остальные понемногу забываются.
  touch(t, p) {
    if (!this.power) return;
    if (p !== this.carrier) this.carrier = null;
    if (p === this.last) return;
    this.last = p;
    if (p.team === t || p.isKeeper) return;
    const trail = this.C.star.trail;
    const i = p.homeIdx;
    if (this.who[i] !== p) { this.who[i] = p; this.balls[i] = 0; } // замена
    for (let k = 0; k < this.balls.length; k++) this.balls[k] *= trail;
    this.balls[i]++;
  }

  // Удар по воротам: ближняя или дальняя сторона относительно бьющего.
  // Удары редки, поэтому след стирает только следующий удар.
  shot(z, at) {
    const C = this.C;
    if (!this.power || Math.abs(at) < C.keeper.wide) return;
    const near = z*at > 0;
    this.trace.near = this.trace.near*C.keep+(near ? 1 : 0);
    this.trace.far = this.trace.far*C.keep+(near ? 0 : 1);
  }

  // Один такт тренера: следим за владением соперника и обновляем ответы.
  think(t) {
    const A = t.ai, C = this.C = A.memory, m = t.match;
    this.power = t === m.humanTeam ? 0 : C.power;
    if (!this.power) { this.drop = 0; this.tuned = this.star = null; return; }
    const foe = m.otherTeam(t), on = m.possession === foe;
    // После розыгрыша и смены ворот проход считаем заново
    if (m.state !== 'play') this.carrier = null;
    else if (on) {
      this.time += A.coachTick;
      const o = m.toucher;
      if (o?.team === foe && !o.isKeeper) {
        const x = -t.side*o.group.position.x;
        if (o !== this.carrier) { this.carrier = o; this.carryX = x; }
        else if (x-this.carryX > C.solo) this.note('solo');
      }
    }
    if (this.on && !on) this.close();
    this.on = on;
    this.drop = C.line*this.answer('behind');
    this.tune(t);
    this.pickStar(foe);
    for (const k in NOTES) {
      if (this.told.has(k) || (k === 'star' ? this.trace.star : this.habit(k)) < C.tell) continue;
      this.told.add(k);
      m.announce?.(NOTES[k]+(k === 'star' ? this.star.name.toUpperCase() : ''));
    }
  }

  // Владение кончилось. Обрывок без приёма ничего не говорит о привычках.
  close() {
    const C = this.C;
    if (this.time > C.idle || MOVES.some(k => this.now[k])) for (const k of MOVES) {
      this.trace[k] = this.trace[k]*C.keep+(this.now[k] ? 1 : 0);
      this.now[k] = false;
    }
    this.time = 0;
    this.carrier = null;
  }

  // Числа обороны с поправкой на привычку соперника. Прототип — живые
  // настройки команды, поэтому всё остальное читается без изменений.
  tune(t) {
    const C = this.C, D = t.ai.defence;
    const solo = this.answer('solo'), cross = this.answer('cross');
    if (!solo && !cross) { this.tuned = null; return; }
    let d = this.tuned;
    if (!d || Object.getPrototypeOf(d) !== D) {
      const own = (o,keys) => Object.create(o,Object.fromEntries(keys.map(k => [k,{value:o[k],writable:true}])));
      d = this.tuned = own(D,['coverDist','markDist','jockeyDist','cover']);
      d.cover = own(D.cover,['chase']);
    }
    const b = t.match.ball.mesh.position;
    const wide = Math.abs(b.z) > D.screen.wideZ && b.x*t.side < 0;
    // Второй встаёт ближе и раньше включает рывок. Свободен его подопечный.
    d.coverDist = D.coverDist-C.cover.near*solo;
    d.cover.chase = D.cover.chase-C.cover.early*solo;
    // В штрафной держат плотнее, к подающему выходят ближе. Свободен проход
    // мимо вышедшего и откат к линии штрафной.
    d.markDist = D.markDist-(b.x*t.side < -CONFIG.field.length/4 ? C.cross.mark*cross : 0);
    d.jockeyDist = D.jockeyDist-(wide ? C.cross.edge*cross : 0);
  }

  // Мяч за спину перехватывают ещё и опорные: полузащита садится за линией.
  // Свободно становится перед ней.
  sink(t, p, x) {
    if (!this.drop || p.inDefence || p.outlet) return x;
    const C = this.C, gap = (x-t.defLineX)*t.side;
    return x-t.side*Math.max(0,Math.min(C.screen*this.drop/C.line,gap-C.screen));
  }

  // Любимый адресат: доля мячей заметно выше ровной.
  pickStar(foe) {
    const S = this.C.star;
    let sum = 0, top = 0, at = -1;
    for (let i = 0; i < this.balls.length; i++) {
      const n = this.balls[i];
      sum += n;
      if (n > top) { top = n; at = i; }
    }
    const k = sum > S.least ? unit((top/sum-S.share)/(S.full-S.share)) : 0;
    // Удалённого вести незачем
    this.star = k > 0 && foe.players.includes(this.who[at]) ? this.who[at] : null;
    this.trace.star = this.star ? k : 0;
  }

  // Личный опекун ведёт любимого адресата по всей своей половине.
  // Зона, из которой он ушёл, остаётся свободной.
  shadow(t) {
    const s = this.star, m = t.match;
    if (!s || t.attacking || s === m.toucher || s.downT > 0) return;
    const S = this.C.star, q = s.group.position;
    if ((q.x-t.ownGoalX)*t.side > S.depth) return;
    for (const v of t.marks.values()) if (v === s) return;
    let best = null, cost = S.reach*this.power*this.trace.star;
    for (const p of t.players) {
      if (p.isKeeper || p.outlet || p === t.chaser || p === t.coverer || p === m.controlled ||
          p.downT > 0 || p.tackleT > 0 || p.ai?.feint || t.marks.has(p)) continue;
      const a = p.group.position;
      const d = Math.hypot(a.x-q.x,a.z-q.z)*p.ability.gap-(p === this.guard ? S.hold : 0);
      if (d < cost) { cost = d; best = p; }
    }
    this.guard = best;
    if (best) t.marks.set(best,s);
  }

  // Куда сместиться вратарю: к углу, в который бьют чаще. Другой открыт.
  lean(z) {
    const K = this.C.keeper;
    if (!this.power || Math.abs(z) < K.wide) return 0;
    return Math.sign(z)*K.shift*(this.answer('near')-this.answer('far'));
  }

  // Пенальти. dir — направление удара, side — куда атакует бьющий.
  penalty(dir, side) {
    if (!this.power) return;
    const z = dir.z/Math.max(.01,Math.abs(dir.x))*11*side;
    this.kicks[Math.abs(z) < this.C.penalty.centre ? 1 : z < 0 ? 0 : 2]++;
  }

  // Вратарь выбирает угол по прошлым ударам. Ответ по оси z поля: −1, 0, 1.
  guess(side) {
    let centre = CONFIG.match.penalties.guessCenter, minus = .5;
    const P = this.C.penalty, step = this.power*P.step, k = this.kicks;
    if (step && k[0]+k[1]+k[2]) {
      const w = [(1-centre)/2+step*k[0],centre+step*k[1],(1-centre)/2+step*k[2]];
      const sum = w[0]+w[1]+w[2], top = w.indexOf(Math.max(...w));
      // Полностью угадывать нельзя: у бьющего всегда есть смысл рискнуть
      if (w[top]/sum > P.cap) w[top] = P.cap/(1-P.cap)*(sum-w[top]);
      centre = w[1]/(w[0]+w[1]+w[2]);
      minus = w[side > 0 ? 0 : 2]/(w[0]+w[2]);
    }
    return matchRandom.next() < centre ? 0 : matchRandom.next() < minus ? -1 : 1;
  }
}
