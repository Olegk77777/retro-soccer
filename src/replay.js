// Повтор гола — как в трансляции: серия эпизодов с РАЗНЫХ камер.
//
// Правила Олега:
//   1) видна ВСЯ КОМБИНАЦИЯ, а не только удар (26.07.2026);
//   2) повторов несколько и ракурсы разные, а не один и тот же (26.07.2026);
//   3) камера должна ВЕСТИ МЯЧ и понимать, где событие: любая камера здесь
//      орбитальная — она построена ВОКРУГ цели и всегда смотрит на неё, так
//      что «объектив в рекламные щиты» физически невозможен;
//   4) повтор не обрывается на голе: запись идёт дальше, в неё попадают мяч
//      в сетке и празднование, и они тоже показываются — крупным планом.
//
// Записываем тело каждого игрока вместе с позой суставов и вращением мяча.
// При воспроизведении интерполируем между соседними снимками. Клип служит
// запасным вариантом, если скелет ещё загружался при первом касании.

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { Highlights } from './highlights.js';
import { FieldTrack } from './field-track.js';
import { SAMPLE_SIZE } from './fabric.js';
import { hairSize } from './hair-motion.js';
import { shotFocus } from './expression.js';
import { Backswing } from './backswing.js';

// Сколько чисел на одного игрока в кадре: x, y, z, поворот, наклон,
// индекс клипа, время внутри клипа, крик, дыхание, усилие при ударе,
// реакция на гол (от досады до улыбки).
const PER_PLAYER = 11;
// Поворот храним целиком. Интерполяция углов 179° и −179° иначе
// прокручивала рисунок мяча на полный оборот в двух кадрах повтора.
const BALL_SLOTS = 10; // центр, поворот, ось и глубина сжатия
// Плюс одно число на кадр — кто владел мячом (индекс команды или -1)

// Фаза клипа не хранит работу ног на газоне и перенос веса. Пишем конечную
// позу 25 костей в том же кольцевом буфере. Два байта на компонент, точность
// позиции 0.1 мм. В памяти около 6.6 МиБ для 22 игроков за 30 секунд.
const JOINTS = 25;
const POSE = JOINTS * 7;
const endRotation = new THREE.Quaternion();
const ballRotation = new THREE.Quaternion();
const endPosition = new THREE.Vector3();

function recordTurn(dst, offset, q) {
  dst[offset] = Math.round(q.x*32767);
  dst[offset+1] = Math.round(q.y*32767);
  dst[offset+2] = Math.round(q.z*32767);
  dst[offset+3] = Math.round(q.w*32767);
}

function recordJoints(dst, offset, bones) {
  if (bones?.length !== JOINTS) {
    dst[offset] = -32768;
    return;
  }
  for (const bone of bones) {
    const v = bone.position;
    recordTurn(dst,offset,bone.quaternion);
    offset+=4;
    dst[offset++] = Math.round(v.x*100);
    dst[offset++] = Math.round(v.y*100);
    dst[offset++] = Math.round(v.z*100);
  }
}

function poseAt(src, a, dst, b, k, bones) {
  if (bones?.length !== JOINTS || src[a] === -32768 || dst[b] === -32768) return false;
  for (const bone of bones) {
    endRotation.fromArray(dst,b).normalize();
    endPosition.fromArray(dst,b+4);
    bone.quaternion.fromArray(src,a).normalize().slerp(endRotation,k);
    bone.position.fromArray(src,a+4).lerp(endPosition,k).multiplyScalar(.01);
    a+=7; b+=7;
  }
  return true;
}

// --- Ракурсы -------------------------------------------------------------
//
// Каждый ракурс — только ГЕОМЕТРИЯ точки съёмки относительно цели. Куда
// смотреть, решает не он: взгляд всегда ведёт цель (мяч или автор гола).
// place(ctx) → {x, y, z} камеры. ctx: {t, target, vel, goalX, goalSide,
// nearSide (в какую сторону по Z ушёл эпизод), field}.
const ANGLES = {
  // Низкая камера у бровки: классический ракурс телевизионного повтора
  sideline: {
    id: 'sideline',
    place(ctx) {
      const side = ctx.nearSide;
      return {
        x: ctx.target.x - ctx.goalSide * (10 - 4 * ctx.t),
        y: 9.5 - 2.6 * ctx.t,
        z: side * (31 - 7 * ctx.t),
      };
    },
  },
  // Из-за ворот, почти от земли: сетка на переднем плане, за ней вратарь и
  // удар. Щиты стоят в 5,5 м за лицевой и ниже этой камеры втрое, поэтому
  // линия к мячу и к нижним углам створа всегда проходит над их кромкой.
  behindGoal: {
    id: 'behindGoal',
    near: 5.6,
    // Мяч в сетке уже почти под объективом. Взгляд остаётся у линии ворот,
    // и зритель видит, как сетка летит на него.
    hold: -.7,
    place(ctx) {
      return {
        x: ctx.goalX + ctx.goalSide * (6.9 - .8 * ctx.t),
        y: 3.5 - .6 * ctx.t,
        z: clampAbs(ctx.target.z * 0.28, 2.2) + ctx.nearSide * 1.5,
      };
    },
  },
  // Дальняя бровка: обратный план, зрителю видно то, что скрывала ТВ-камера
  reverse: {
    id: 'reverse',
    place(ctx) {
      const side = -ctx.nearSide;
      return {
        x: ctx.target.x + ctx.goalSide * (6 - 3 * ctx.t),
        y: 7.0 - 1.6 * ctx.t,
        z: side * (30 - 6 * ctx.t),
      };
    },
  },
  // Высокий тактический план: вся комбинация целиком, видно движение линий
  highWide: {
    id: 'highWide',
    place(ctx) {
      return {
        x: ctx.target.x * 0.85 - ctx.goalSide * 4,
        y: 20 - 4 * ctx.t,
        z: ctx.nearSide * (38 - 6 * ctx.t),
      };
    },
  },
  // Догоняющая: камера идёт позади атаки вдоль её оси, как стедикам
  chase: {
    id: 'chase',
    place(ctx) {
      const back = 17 - 5 * ctx.t;
      return {
        x: ctx.target.x - ctx.goalSide * back,
        y: 5.6 + 1.0 * ctx.t,
        z: ctx.target.z * 0.55 + ctx.nearSide * 7,
      };
    },
  },
};

export class Replay {
  constructor(players, ball) {
    const R = CONFIG.replay;
    this.players = players;
    this.ball = ball;
    this.rate = R.rate;
    this.stride = BALL_SLOTS + players.length * PER_PLAYER + 1;
    this.cap = Math.ceil(R.memory * R.rate);
    this.data = new Float32Array(this.cap * this.stride);
    // Время игры в каждом образце. На стандартах запись идёт с пропусками.
    this.elapsed = 0;
    this.sampleTime = new Float32Array(this.cap);
    // Только для мяча добавляем промежуточный шаг. Быстрая передача за
    // 1/30 с прокручивает панели дальше 180°. Кратчайшая дуга шла бы назад.
    this.halfBall=new Float32Array(this.cap*BALL_SLOTS);
    this.halfAt=new Float32Array(this.cap);
    this.playTime = 0;
    this.sounds = new FieldTrack(this.cap);
    this.highlights = new Highlights();
    // Для неподвижной сетки достаточно пустого кадра. У движущейся
    // сохраняем смещения узлов по трём осям, включая движение вдоль швов.
    this.nets = (ball.goals?.panels || []).map(panel => ({ panel, frames: new Array(this.cap) }));
    // После 25 костей каждого игрока — смещения прядей. Число
    // значений известно из состава ещё до загрузки модели.
    this.hairOffset=players.length*POSE;
    this.hairSizes=players.map(p=>hairSize(p.look));
    this.jointStride=this.hairOffset+this.hairSizes.reduce((sum,n)=>sum+n,0);
    this.joints = new Int16Array(this.cap * this.jointStride);
    this.fabricStride = players.length * SAMPLE_SIZE;
    this.fabric = new Int8Array(this.cap * this.fabricStride);
    // Редкий дополнительный снимок перед очередным кадром записи.
    this.contacts = new Array(this.cap);
    this.backswing = new Backswing();
    // Метка касания на обычном такте или между двумя снимками.
    this.beats = new Float32Array(this.cap);
    this.head = 0;        // куда пишем следующий кадр
    this.count = 0;       // сколько кадров реально записано (≤ cap)
    this.acc = 0;         // накопитель времени до следующего снимка
    this.playing = false;
    this.cam = null;      // {pos, look} — камера повтора, читает main.js
    this.goalFrame = -1;  // абсолютный индекс кадра, в котором влетел гол
    this.scorerIndex = -1; // кто празднует: за ним ведёт камера крупного плана
    this.segments = [];
    this.segIndex = -1;

    // Порядок клипов одинаков у всех клонов (модель одна) — значит имя клипа
    // можно писать одним числом. Список берём у первого, кто уже загрузился.
    this._clipNames = null;
    this._look = new THREE.Vector3();
    this._smoothTarget = new THREE.Vector3();
    this._smoothVel = new THREE.Vector3();
  }

  // Смена состава приходится на монтажную склейку. Закрываем эпизод
  // до перестановки ссылок. Сохранённые фрагменты сохраняют свои массивы.
  lineup(roster) {
    this.stop();
    this.players=[...roster,...this.players.slice(roster.length)];
    this.hairSizes=this.players.map(p=>hairSize(p.look));
    const stride=this.hairOffset+this.hairSizes.reduce((sum,n)=>sum+n,0);
    // Выделенное место для волос оставляем до конца сеанса.
    if(stride>this.jointStride) {
      this.joints=new Int16Array(this.cap*stride);
      this.jointStride=stride;
    }
  }

  _names() {
    if (!this._clipNames) {
      const p = this.players.find((x) => x.actions && Object.keys(x.actions).length);
      if (p) this._clipNames = Object.keys(p.actions);
    }
    return this._clipNames;
  }

  // Снимок игровой сцены. Зовётся каждый кадр, пишет с частотой rate.
  // Пишем и после гола: празднование — тоже часть эпизода.
  record(dt, possessionIdx, contactNow = false) {
    if (this.playing) return;
    this.ball.noteStrike();
    if(this.ball.flightContact && !this.ball.flightContact.played) contactNow=true;
    this.acc += dt;
    const step = 1 / this.rate;
    if (this.acc < step) {
      if(this.count) {
        this.halfAt[this.head]=this.acc/step;
        this._ballSample(this.halfBall,this.head*BALL_SLOTS);
      }
      // Игра идёт в 60 Гц, запись в 30. Без точки излома между двумя
      // снимками мяч в повторе уже улетает до встречи бутсы с мячом.
      if (contactNow && this.count) {
        const contact = this.contacts[this.head] = {
          fraction: this.acc / step,
          data: new Float32Array(this.stride),
          joints: new Int16Array(this.jointStride),
          fabric: new Int8Array(this.fabricStride),
        };
        this._capture(contact, 0, possessionIdx);
        this._windUp();
      }
      return;
    }
    this.acc = Math.min(this.acc - step, step); // не копим долг после лага

    this.sampleTime[this.head] = this.elapsed;
    this.beats[this.head] = contactNow ? 1 : this.contacts[this.head]?.fraction || 0;
    for (const {panel, frames} of this.nets) {
      if (panel.asleep) frames[this.head] = null;
      else {
        const sample = frames[this.head] ??= new Float32Array(panel.motion.length);
        sample.set(panel.motion);
      }
    }
    this._capture(this, this.head, possessionIdx);
    this.head = (this.head + 1) % this.cap;
    this.contacts[this.head] = null;
    this.halfAt[this.head]=0;
    if (this.count < this.cap) this.count++;
    else if (this.goalFrame >= 0) this.goalFrame--; // буфер уехал — метка вместе с ним
    if (contactNow) this._windUp();
    this.highlights.step(this);
  }

  // Удар только что записан. Прошлые кадры бьющего получают замах,
  // которого в игре не было видно: мяч уходит сразу по команде.
  _windUp() {
    const step = 1.5 / this.rate;
    this.players.forEach((p, n) => {
      const kick = p.steps?.kick;
      if (!kick || kick.taped) return;
      kick.taped = true;
      if (kick.ready || p.poseBlend?.bones.length !== JOINTS) return;
      const bones = p.poseBlend.bones, slot = BALL_SLOTS + n * PER_PLAYER;
      const frame = (src, index, left) => {
        const d = src.data, at = index * this.stride, o = at + slot, j = index * this.jointStride + n * POSE;
        return {
          left, x: d[o], z: d[o + 2], yaw: d[o + 3], ball: d.subarray(at, at + 3),
          load: () => poseAt(src.joints, j, src.joints, j, 0, bones),
          save: () => recordJoints(src.joints, j, bones),
        };
      };
      const tape = { each: (limit, visit) => {
        for (let k = 1, last = this.elapsed; k <= this.count; k++) {
          const i = (this.head - k + this.cap) % this.cap, at = this.sampleTime[i];
          if (last - at > step || this.elapsed - at > limit) return;
          if (this.elapsed - at > 1e-4) visit(frame(this, i, this.elapsed - at));
          // Чужое касание между двумя снимками хранит позу всех сразу.
          const hit = this.contacts[i], left = this.elapsed - at + (1 - hit?.fraction) / this.rate;
          if (hit && left < limit) visit(frame(hit, 0, left));
          last = at;
        }
      } };
      // Бутса, которая только что приняла мяч, начинает замах после касания.
      this.backswing.rewrite(tape, p, this.elapsed - (p.steps.receivedAt ?? -1));
    });
  }

  _ballSample(d,o) {
    this.ball.mesh.position.toArray(d,o);
    this.ball.mesh.quaternion.toArray(d,o+3);
    this.ball.dent.toArray(d,o+7);
  }

  _capture(frame, index, possessionIdx) {
    const names = this._names(), d = frame.data;
    let o = index * this.stride;
    this._ballSample(d,o);
    o+=BALL_SLOTS;

    let joint = index*this.jointStride;
    let cloth = index*this.fabricStride;
    for (const p of this.players) {
      recordJoints(frame.joints, joint, p.poseBlend?.bones);
      joint += POSE;
      p.cloth?.write(frame.fabric,cloth);
      cloth += SAMPLE_SIZE;
      const g = p.group.position;
      d[o++] = g.x; d[o++] = g.y; d[o++] = g.z;
      d[o++] = p.group.rotation.y;
      d[o++] = p.group.rotation.x;
      const idx = names && p.currentName ? names.indexOf(p.currentName) : -1;
      d[o++] = idx;
      d[o++] = p.currentAction ? p.currentAction.time : 0;
      d[o++] = p.cheer || 0;
      d[o++] = p.steps?.effort || 0;
      d[o++] = shotFocus(p.steps,p.fall,p.duel);
      d[o++] = p.goalReaction || 0;
    }
    for(let i=0;i<this.players.length;i++){
      const motion=this.players[i].hair?.motion;
      const n=this.hairSizes[i];
      if(motion)motion.write(frame.joints,joint);
      else if(n)frame.joints.fill(0,joint,joint+n);
      joint+=n;
    }
    d[o] = possessionIdx;
  }

  // Момент гола: с него режутся все сегменты серии
  markGoal(scorerIndex = -1) {
    this.goalFrame = Math.max(0, this.count - 1);
    this.scorerIndex = scorerIndex;
  }

  // Абсолютный индекс i (0 — самый старый в буфере) → смещение в массиве
  playerOffset(n) { return BALL_SLOTS+n*PER_PLAYER; }

  _at(i) {
    const start = (this.head - this.count + this.cap) % this.cap;
    return ((start + i) % this.cap) * this.stride;
  }

  // Оцениваем, как часто перед мячом оказывается чужая спина в
  // последнюю секунду удара. Это только выбор первого ТВ-ракурса.
  screening(station,peak) {
    const d=this.data,step=Math.max(1,Math.round(this.rate/8));
    let cost=0;
    for(let j=0;j<=this.rate && j<=peak;j+=step) {
      const a=this._at(peak-j);
      const dx=station.cx-d[a],dz=station.cz-d[a+2];
      const r=Math.max(.01,Math.hypot(dx,dz));
      for(let n=0;n<this.players.length;n++) {
        if(this.players[n].sentAt<=this.sampleTime[a/this.stride]) continue;
        const i=a+BALL_SLOTS+n*PER_PLAYER;
        const u=d[i]-d[a],v=d[i+2]-d[a+2];
        const along=(u*dx+v*dz)/r;
        if(along<.45 || along>r) continue;
        const height=d[a+1]+along/r*(station.cy-d[a+1]);
        if(height>d[i+1]+2) continue;
        const w=Math.abs(u*dz-v*dx)/r;
        cost+=Math.max(0,.63-w)*(j===0?140:22)*(1+along/r);
      }
    }
    return cost;
  }

  // Где началась атака. Отматываем назад, пока мяч был у забившей команды.
  _attackStart(scorerIdx, fromFrame) {
    const R = CONFIG.replay;
    const possSlot = this.stride - 1;
    const maxBack = Math.min(fromFrame, Math.round(R.maxSeconds * this.rate));
    let back = 0;
    while (back < maxBack) {
      const owner = this.data[this._at(fromFrame - back) + possSlot];
      if (owner !== scorerIdx && owner >= 0) break; // здесь мяч отобрали — начало атаки
      back++;
    }
    // Прихватываем секунду ДО отбора: видно, как мяч перешёл к нам
    back = Math.min(maxBack, back + Math.round(R.preRoll * this.rate));
    back = Math.max(Math.round(R.minSeconds * this.rate), back);
    return Math.max(0, fromFrame - back);
  }

  // Вся комбинация, завершение крупнее и празднование в темпе матча.
  // Ракурсы не повторяются внутри серии.
  start(scorerIdx) {
    const R = CONFIG.replay;
    if (this.count < R.minSeconds * this.rate) return false;

    const last = this.count - 1;
    const goal = this.goalFrame >= 0 ? Math.min(this.goalFrame, last) : last;
    const sec = (s) => Math.round(s * this.rate);
    const clamp = (i) => Math.max(0, Math.min(last, i));

    // Пул ракурсов для комбинации и для завершения: тасуем, чтобы серия
    // каждый раз выглядела по-новому, но внутри серии не повторялась
    const wide = shuffled(['sideline', 'highWide', 'reverse', 'chase']);
    // Завершение чаще показываем из-за ворот: там видно и сетку, и бросок.
    const finish = (Math.random() < .65 ? ['behindGoal'] : []).concat(shuffled(['behindGoal', 'sideline', 'chase', 'reverse']))
      .filter((a) => a !== wide[0]);

    const segments = [];
    // 1. Вся комбинация: от отбора до момента, когда мяч уже в сетке
    segments.push({
      from: this._attackStart(scorerIdx, goal),
      to: clamp(goal + sec(R.afterGoal)),
      angle: wide[0],
      target: 'ball',
    });
    // 2. Завершение крупнее — другой ракурс
    const finishFrom = clamp(goal - sec(R.finishLead));
    if (goal - finishFrom > sec(0.8)) {
      segments.push({
        from: finishFrom,
        to: clamp(goal + sec(R.afterGoal)),
        angle: finish[0] || 'behindGoal',
        target: 'ball',
      });
    }
    // 3. Празднование крупным планом — если запись успела его захватить
    // Перед первым живым выражением лица оставляем несколько кадров вдоха.
    let partyFrom = clamp(goal + sec(R.afterGoal * 0.6));
    if (this.scorerIndex >= 0) {
      const cheer = BALL_SLOTS + PER_PLAYER * this.scorerIndex + 7;
      for (let i = partyFrom; i <= last; i++) {
        if (this.data[this._at(i) + cheer] > .02) {
          partyFrom = Math.max(partyFrom, i - sec(R.partyLead));
          break;
        }
      }
    }
    if (last - partyFrom > sec(1.2) && this.scorerIndex >= 0) {
      segments.push({
        from: partyFrom,
        to: clamp(Math.min(last, partyFrom + sec(R.partyMax))),
        angle: 'closeup',
        target: 'scorer',
      });
    }

    this.segments = segments;
    this.segIndex = -1;
    this.cam = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this.playing = true;
    // Куда ушёл эпизод по Z — на ту сторону и уходят камеры «у бровки»
    this._nearSide = this.data[this._at(goal) + 2] >= 0 ? 1 : -1;
    this._goalX = this.data[this._at(goal)];
    this._goalSide = Math.sign(this._goalX) || 1;
    this._camInit = false;
    return this._nextSegment();
  }

  _nextSegment() {
    this.segIndex++;
    if (this.segIndex >= this.segments.length) {
      this.stop();
      return false;
    }
    this.seg = this.segments[this.segIndex];
    this.pos = this.seg.from;   // позиция воспроизведения в КАДРАХ записи
    this._camInit = false;      // новый ракурс встаёт сразу, без «переезда»
    // Уже на этой отрисовке и камера, и позы принадлежат новому плану,
    // включая пропуск кнопкой. Время самой записи пока не продвигаем.
    return this._showFrame(0);
  }

  // Кнопка действия во время повтора: уходим к следующему ракурсу.
  // Возвращает false, когда пропускать больше нечего — серия окончена.
  skipSegment() {
    if (!this.playing) return false;
    return this._nextSegment();
  }

  // Номер текущего повтора в серии (для плашки в углу)
  get segmentNumber() {
    return this.segIndex + 1;
  }

  get segmentCount() {
    return this.segments.length;
  }

  get seconds() {
    return this.seg ? (this.seg.to - this.seg.from) / this.rate : 0;
  }

  // Возвращает false, когда ВСЯ серия доиграна
  update(dt) {
    if (!this.playing || !this.seg) return false;
    const seg = this.seg;

    // Матч уже передал игровой шаг с учётом выбранного темпа.
    this.pos += dt * this.rate;
    if (this.pos >= seg.to) return this._nextSegment();
    return this._showFrame(dt);
  }

  // Ручной просмотр на паузе использует ту же интерполяцию. Не двигаем
  // автоматический монтаж, указатель звука и часы анимации при перемотке.
  _showBall(a,b,k,continuous) {
    let left=this.data,right=left;
    const h=b/this.stride,at=this.halfAt[h];
    if(continuous && a!==b && at>0 && at<1) {
      if(k<at) {
        right=this.halfBall; b=h*BALL_SLOTS; k/=at;
      } else {
        left=this.halfBall; a=h*BALL_SLOTS; k=(k-at)/(1-at);
      }
    }
    const obj=this.ball.mesh;
    obj.position.fromArray(left,a).lerp(endPosition.fromArray(right,b),k);
    obj.quaternion.fromArray(left,a+3).normalize().slerp(ballRotation.fromArray(right,b+3).normalize(),k);
    this.ball.dent.fromArray(left,a+7).lerp(endPosition.fromArray(right,b+7),k);
    this.ball.updateShadow();
  }

  _showFrame(dt, review=null) {
    const seg = review || this.seg;
    const pos = seg.pos ?? this.pos;
    const i0 = Math.floor(pos);
    const i1 = Math.min(seg.to, i0 + 1);
    let k = pos - i0;
    let a = this._at(i0);
    let b = this._at(i1);
    const startTime=this.sampleTime[a/this.stride], endTime=this.sampleTime[b/this.stride];
    this.playTime = (1-k)*startTime+k*endTime;
    // Не проигрываем всё, что звучало в вырезанной паузе на стандарте.
    // На крупном плане празднования оставляем только живые трибуны.
    if (!review) {
      if (!dt || endTime-startTime>2/this.rate) this.sounds.seek(this.playTime);
      else if(seg.target==='ball') this.sounds.through(this.playTime);
    }
    for (const {panel, frames} of this.nets) {
      panel.showNet(frames[a / this.stride], frames[b / this.stride], k);
    }
    this._showBall(a,b,k,endTime-startTime<=2/this.rate);
    // Время, звук и сетка сохраняют свой темп. Для поз делим
    // интервал на подвод к удару и выход из него без сдвига шкалы.
    let from = this, to = this;
    const hit = this.contacts[b / this.stride];
    if (hit && a !== b && endTime - startTime <= 2 / this.rate) {
      if (k < hit.fraction) {
        to = hit;
        b = 0;
        k /= hit.fraction;
      } else {
        from = hit;
        a = 0;
        k = (k - hit.fraction) / (1 - hit.fraction);
      }
    }
    const d = from.data, end = to.data;
    const lerp = (o, j) => d[a + o + j] + (end[b + o + j] - d[a + o + j]) * k;
    // Поворот интерполируем по кратчайшей дуге — иначе на переходе через π
    // игрок делает полный оборот вокруг себя
    const lerpAng = (o, j) => {
      const s = d[a + o + j];
      let diff = end[b + o + j] - s;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      return s + diff * k;
    };

    const names = this._names();
    for (let n = 0; n < this.players.length; n++) {
      const p = this.players[n];
      if(p.sentOff) p.group.visible=this.playTime<p.sentAt;
      const o = BALL_SLOTS + n * PER_PLAYER;
      p.group.position.set(lerp(o, 0), lerp(o, 1), lerp(o, 2));
      p.group.rotation.y = lerpAng(o, 3);
      p.group.rotation.x = lerp(o, 4);
      const cheer = lerp(o, 7);
      p.replayEffort = lerp(o, 8);
      p.replayFocus = lerp(o, 9);
      p.replayReaction = lerp(o, 10);
      p.cloth?.read(from.fabric,(a/this.stride)*this.fabricStride+n*SAMPLE_SIZE,
        (b/this.stride)*this.fabricStride+n*SAMPLE_SIZE,k,to.fabric);
      if (p.cheer || cheer) p.setCheer(cheer);
      p.shadow.position.x = p.group.position.x;
      p.shadow.position.z = p.group.position.z;
      const ja = (a/this.stride)*this.jointStride + n*POSE;
      const jb = (b/this.stride)*this.jointStride + n*POSE;
      if (!poseAt(from.joints,ja,to.joints,jb,k,p.poseBlend?.bones)) {
        // Модель могла ещё не загрузиться к первому снимку.
        const clip = d[a + o + 5];
        if (!review && names && clip >= 0) p.setReplayPose(names[clip | 0], d[a + o + 6]);
      }
    }
    // Те же два отсчёта и доля шага, что у тела. Это важно и для
    // внеочередного снимка точного контакта между кадрами повтора.
    let ta=(a/this.stride)*this.jointStride+this.hairOffset;
    let tb=(b/this.stride)*this.jointStride+this.hairOffset;
    for(let i=0;i<this.players.length;i++){
      this.players[i].hair?.motion?.read(from.joints,ta,tb,k,to.joints);
      ta+=this.hairSizes[i];tb+=this.hairSizes[i];
    }

    if (!review) this._updateCam(dt, (this.pos - seg.from) / Math.max(1, seg.to - seg.from));
    return true;
  }

  // Камера повтора. Главное правило: она СТРОИТСЯ ВОКРУГ ЦЕЛИ и всегда на неё
  // смотрит. Цель — мяч (в эпизоде) или автор гола (в празновании); её
  // положение сглаживается, иначе рикошет дёргает кадр.
  // Поскольку пробежка уже записана, можно заранее выбрать сторону,
  // с которой партнёры и соперники реже всего заслоняют лицо. Азимут
  // закреплён за планом и не зависит от рывков мгновенной скорости.
  _portraitAngle() {
    const P=CONFIG.replay.portrait, seg=this.seg, d=this.data;
    const offset=BALL_SLOTS+PER_PLAYER*this.scorerIndex;
    const a=this._at(seg.from)+offset, b=this._at(seg.to)+offset;
    const dx=d[b]-d[a], dz=d[b+2]-d[a+2];
    const forward=Math.hypot(dx,dz)>.65 ? Math.atan2(dx,dz) : d[b+3];
    let best=Infinity, angle=forward;
    for (const turn of P.angles) {
      const yaw=forward+turn, x=Math.sin(yaw), z=Math.cos(yaw);
      let cost=0;
      for(let frame=seg.from;frame<=seg.to;frame+=Math.max(1,Math.round(this.rate/6))) {
        const base=this._at(frame), i=base+offset;
        const t=(frame-seg.from)/(seg.to-seg.from);
        const reach=THREE.MathUtils.lerp(P.start,P.end,THREE.MathUtils.smoothstep(t,.08,.94));
        cost+=1-Math.cos(yaw-d[i+3]);
        const out=Math.abs(d[i]+reach*x)-CONFIG.field.length/2;
        if(out>0 && Math.abs(d[i+2]+reach*z)<CONFIG.goal.width/2+1) cost+=30;
        for(let j=0;j<this.players.length;j++) {
          if(j===this.scorerIndex) continue;
          const k=base+BALL_SLOTS+PER_PLAYER*j;
          const ox=d[k]-d[i], oz=d[k+2]-d[i+2];
          const depth=ox*x+oz*z;
          if(depth<0 || depth>reach+.4) continue;
          cost+=Math.max(0,.87-Math.abs(ox*z-oz*x))*(4+10*depth/reach);
        }
      }
      if(cost<best) { best=cost; angle=yaw; }
    }
    return angle;
  }

  _portrait(dt,t) {
    const P=CONFIG.replay.portrait;
    const scorer=this.players[this.scorerIndex], pos=scorer.group.position;
    if(scorer.steps) scorer.steps.head.getWorldPosition(this._look).sub(pos);
    else this._look.set(0,CONFIG.player.height*.9,0);
    if(!this._camInit) {
      this._portraitYaw=this._portraitAngle();
      this._smoothTarget.copy(this._look);
      this._camInit=true;
    } else this._smoothTarget.lerp(this._look,1-Math.exp(-P.ease*dt));
    const k=THREE.MathUtils.smoothstep(t,.08,.94);
    const distance=THREE.MathUtils.lerp(P.start,P.end,k);
    // Оператор держит дистанцию. Объектив плавно переходит от
    // празднования с партнёрами к улыбке после прыжка.
    this.cam.fov=THREE.MathUtils.lerp(CONFIG.camera.fov,P.endFov,k);
    this.cam.pos.set(pos.x+distance*Math.sin(this._portraitYaw),
      pos.y+this._smoothTarget.y-THREE.MathUtils.lerp(P.low,P.lowEnd,k),
      pos.z+distance*Math.cos(this._portraitYaw));
    this.cam.look.copy(pos).add(this._smoothTarget);
    this.cam.look.y+=THREE.MathUtils.lerp(-.31,P.lift,k);
  }

  _updateCam(dt, t01) {
    if(this.seg.target==='scorer' && this.scorerIndex>=0) return this._portrait(dt,t01);
    this.cam.fov=null;
    const R=CONFIG.replay, seg=this.seg;
    const {x:tx,y:ty,z:tz}=this.ball.mesh.position;
    if (!this._camInit) {
      this._smoothTarget.set(tx, ty, tz);
      this._smoothVel.set(0, 0, 0);
      this._camInit = true;
    } else {
      const k = Math.min(1, R.camSmooth * dt);
      const px = this._smoothTarget.x, pz = this._smoothTarget.z;
      this._smoothTarget.x += (tx - this._smoothTarget.x) * k;
      this._smoothTarget.y += (ty - this._smoothTarget.y) * k;
      this._smoothTarget.z += (tz - this._smoothTarget.z) * k;
      if (dt > 0) {
        const vk = Math.min(1, 2.5 * dt);
        this._smoothVel.x += ((this._smoothTarget.x - px) / dt - this._smoothVel.x) * vk;
        this._smoothVel.z += ((this._smoothTarget.z - pz) / dt - this._smoothVel.z) * vk;
      }
    }

    const ctx = {
      t: t01,
      target: this._smoothTarget,
      vel: this._smoothVel,
      goalX: this._goalX,
      goalSide: this._goalSide,
      nearSide: this._nearSide,
    };
    const angle = ANGLES[seg.angle] || ANGLES.sideline;
    const want = angle.place(ctx);

    // Камера обязана остаться СНАРУЖИ игры и ВНУТРИ стадиона: не в газоне,
    // не в трибуне и не дальше, чем берёт объектив
    const F = CONFIG.field;
    const line = angle.hold ? this._goalSide * this._goalX - angle.hold : Infinity;
    const seen = x => this._goalSide * Math.min(this._goalSide * x, line);
    const focusX = seen(this._smoothTarget.x);
    want.y = Math.max(R.camMinY, want.y);
    want.z = clampAbs(want.z, F.width / 2 + R.camMaxOut);
    want.x = clampAbs(want.x, F.length / 2 + R.camMaxOut);
    const dx = want.x - focusX;
    const dz = want.z - this._smoothTarget.z;
    const dist = Math.hypot(dx, dz);
    const near = angle.near || R.camMinDist;
    if (dist < near) {
      // Слишком близко — отодвигаем по той же линии, чтобы цель не «влезла в объектив»
      const s = near / Math.max(0.001, dist);
      want.x = focusX + dx * s;
      want.z = this._smoothTarget.z + dz * s;
    }

    // Внутри одного сегмента камера едет плавно (доводка), на стыке — режем
    if (this.cam.pos.lengthSq() === 0 || t01 < 0.02) {
      this.cam.pos.set(want.x, want.y, want.z);
    } else {
      this.cam.pos.lerp(this._look.set(want.x, want.y, want.z), Math.min(1, R.camEase * dt));
    }
    // Взгляд ведёт цель с лёгким упреждением — оператор смотрит туда, куда всё едет
    this.cam.look.set(
      seen(this._smoothTarget.x + this._smoothVel.x * R.camLead),
      Math.max(0.7, this._smoothTarget.y * 0.7 + 0.7),
      this._smoothTarget.z + this._smoothVel.z * R.camLead,
    );
  }

  stop() {
    this.highlights.flush(this);
    for (const p of this.players) {
      if(p.sentOff) p.group.visible=false;
      p.hair?.motion?.resume();
      p.cloth?.resume();
    }
    for (const {panel, frames} of this.nets) {
      if (this.playing) panel.showNet(panel.asleep ? null : panel.motion);
      frames.fill(null);
    }
    this.playing = false;
    this.cam = null;
    this.seg = null;
    this.segments = [];
    this.segIndex = -1;
    // Буфер обнуляем: следующий гол не должен утащить в повтор старую атаку
    this.count = 0;
    this.head = 0;
    this.acc = 0;
    this.contacts.fill(null);
    this.halfAt.fill(0);
    this.goalFrame = -1;
    this.scorerIndex = -1;
    for (const p of this.players) p.endReplayPose();
  }
}

function clampAbs(v, limit) {
  return v > limit ? limit : (v < -limit ? -limit : v);
}

// Тасовка без Math.random-зависимости от порядка: обычный Фишер–Йетс
function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
