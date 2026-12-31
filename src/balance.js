// Дополнение к шагу полевых игроков. Все смещения — внутри позы скелета.
// Физика продолжает вести центр фигуры, касания и угол разворота.
import { CONFIG } from './config.js';

const clamp = (v, hi=1) => Math.max(-hi, Math.min(hi, v));
const smooth = v => ((v = Math.max(0, Math.min(1, v))), v*v*(3-2*v));

export class FieldBalance {
  constructor() { this.reset(); }

  reset() {
    this.x = this.z = this.cut = this.push = this.pivot = 0;
    this.shield = this.mark = this.open = this.arm = this.guard = 0;
    this.sideLoad = this.forwardLoad = 0;
    this.gx = this.gz = this.tx = this.tz = 0;
    this.load = this.need = this.burst = this.ahead = this.aside = 0;
    this.stop = this.go = this.sit = this.entry = this.wide = 0;
    this.px = this.pz = this.side = this.outer = 0;
    this.steered = false;
    this.land = -1;
    this.yaw = null;
    this.turn = this.arc = this.pivotStep = 0;
  }

  // Куда смотреть корпусу на ходу. Перед разворотом таз открывается
  // в новую сторону ещё на торможении, тогда дальняя нога успевает встать
  // поперёк старого хода. После остановки остаётся докрутить полоборота.
  course(p, speed) {
    this.steered = true;
    const v = p.vel, w = p.wish, way = Math.atan2(v.x,v.z);
    const ball = p.team?.match?.ball;
    // С мячом корпус ждёт касания. Пока мяч катится по-старому, игрок
    // обязан видеть его и бежать за ним. Удар и приём тоже доводим до конца.
    const f = p.steps, busy = f && (f.kick || f.volley || f.header || f.meet>.2 || f.wind>.2 || f.first?.w>.2);
    const held = (p.isToucher || p.keptTouch) && ball && ball.vel.x*w.x+ball.vel.z*w.z<=0;
    if (Math.hypot(w.x,w.z)<2 || held || busy) {
      this.side = 0;
      return speed>.5 ? way : null;
    }
    const to = Math.atan2(w.x,w.z);
    if (speed<=.5) return this.side ? to : null;
    let d = Math.atan2(Math.sin(to-way),Math.cos(to-way));
    if (Math.abs(d)<.9) this.side = 0;
    else if (!this.side) this.side = Math.abs(d)>2.6 ? this.free(p) : Math.sign(d);
    if (this.side && Math.sign(d)!==this.side && Math.abs(d)>2) d += this.side*2*Math.PI;
    const M = CONFIG.player.stride.momentum;
    const open = 1-smooth((speed-.8)/M.openFrom);
    return way+d*M.open*open*smooth((Math.abs(d)-.17)/1.4);
  }

  // На прямом развороте обе стороны равны. Крутимся через ту ногу,
  // которая как раз успеет встать к концу торможения.
  free(p) {
    const G = CONFIG.player.ground, M = CONFIG.player.stride.momentum;
    const time = Math.max(.04,(Math.hypot(p.vel.x,p.vel.z)-2.2)/(G.brake*(p.ability?.turn ?? 1)));
    const phase = p.steps?.phase || 0, half = (p.steps?.share || .3)*.5;
    const miss = at => {
      const gap = ((at-half-phase)%1+1)%1/time;
      return Math.min(Math.abs(gap-M.quickStop),Math.abs(gap+1/time-M.quickStop));
    };
    // Левая нога (середина опоры на нуле фазы) снаружи при повороте вправо.
    return miss(0)<miss(.5) ? -1 : 1;
  }

  update(p, dt, speed, s, c) {
    const C = CONFIG.player.stride.posture;
    const pos = p.group.position, match = p.team.match;
    const k = 1 - Math.exp(-C.response*dt);
    // Курс спрашивают только на ходу. Кто встал лицом к мячу или пошёл
    // приставным шагом, разворот закончил, и ноги больше не расставлены.
    if (!this.steered) this.side = 0;
    this.steered = false;
    // Ускорение меряем на поле. Если игрок бежит по прямой и только повернулся
    // к мячу, разность двух локальных скоростей дала бы ложный толчок вбок.
    const dx = (p.vel.x-this.x)/dt, dz = (p.vel.z-this.z)/dt;
    this.x = p.vel.x;
    this.z = p.vel.z;
    const angle = this.yaw === null ? 0 : p.rot-this.yaw;
    this.yaw = p.rot;
    const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
    this.pivot += (clamp(turn/(dt*C.pivot)) - this.pivot)*k;
    // Угол нужен и когда центр игрока не сдвинулся. На медленном
    // повороте переносим свободную ногу по дуге вокруг опорной.
    this.turn += (clamp(turn/dt,CONFIG.player.turnMax)-this.turn)*(1-Math.exp(-dt*32));
    this.arc += (this.turn-this.arc)*k;
    const step=smooth(Math.abs(this.turn)/C.pivot)*(1-smooth((speed-.36)/2.4))*(1-this.wide);
    this.pivotStep+=(step-this.pivotStep)*(1-Math.exp(-dt*22));
    // Нагрузку сглаживаем в осях поля и один раз. Второй фильтр подряд
    // приносил наклон, когда разгон уже кончался, а поворот корпуса
    // смешивал старую ось с новой.
    const M = CONFIG.player.stride.momentum;
    const wish = p.wish, off = wish ? Math.hypot(wish.x-p.vel.x, wish.z-p.vel.z) : M.need;
    this.need += (smooth(off/M.need) - this.need)*(1-Math.exp(-dt*(off>M.need ? 60 : 14)));
    const a = Math.hypot(dx,dz), cap = a>M.track ? M.track/a : 1;
    const fast = 1-Math.exp(-dt*M.response), tilt = 1-Math.exp(-dt*M.tilt);
    this.gx += (dx*cap-this.gx)*fast;
    this.gz += (dz*cap-this.gz)*fast;
    this.load += (clamp(a*this.need/M.load)-this.load)*fast;
    this.tx += (this.gx*this.need-this.tx)*tilt;
    this.tz += (this.gz*this.need-this.tz)*tilt;
    this.sideLoad = clamp((this.gx*c-this.gz*s)/C.sideAccel);
    this.forwardLoad = clamp((this.gx*s+this.gz*c)/C.drive);
    this.cut += (this.sideLoad - this.cut)*k;
    this.push += (this.forwardLoad - this.push)*k;
    // Наклон держит равновесие: чем сильнее разгон, тем дальше тело
    // падает за опору. На полном ходу ускорение кончается, корпус встаёт.
    // Предел берём по направлению наклона. Если резать вперёд и вбок по
    // отдельности, на быстром развороте плечи перескакивали за один такт.
    const lz = this.tx*s+this.tz*c, lx = this.tx*c-this.tz*s;
    const pull = Math.hypot(lx,lz), f = pull>.01 ? lz/pull : 0, q = pull>.01 ? lx/pull : 0;
    const most = q*q*M.aside + f*f*(f>0 ? M.ahead : M.behind);
    const ease = 1-M.ease*smooth((speed-2)/5.5)*Math.max(0,f);
    const fall = most*Math.tanh(M.lean*Math.atan(pull/9.81)*ease/Math.max(.01,most));
    this.ahead = fall*f;
    this.aside = fall*q;
    this.burst = clamp(Math.max(0,lz)/M.load);
    // Торможение сажает игрока на всё время остановки. Вниз быстро,
    // подъём в стойку занимает четверть секунды. Рывок поднимает сразу.
    const gain = this.gx*p.vel.x+this.gz*p.vel.z;
    const stop = clamp(Math.max(0,-gain)/(Math.max(.3,speed)*M.brake));
    this.stop = Math.min(stop,this.stop+M.onset*dt);
    this.go = this.need*clamp(Math.max(0,gain)/(Math.max(.05,speed)*M.load));
    this.entry = stop<.25 ? speed : Math.max(this.entry,speed);
    const deep = this.stop*smooth((this.entry-1.6)/M.deepAt);
    this.sit += deep>this.sit ? (deep-this.sit)*(1-Math.exp(-dt*M.sink)) :
      Math.max(deep-this.sit,-dt/(M.rise*(1-.5*this.burst)));
    // Стопу ставим против ускорения, поэтому она встаёт впереди таза на
    // торможении и снаружи на смене курса. На прямом разгоне она и так сзади.
    const place = pull>.5 ? this.load/pull : 0;
    this.px = -this.tx*place;
    this.pz = -this.tz*place;
    // Сколько секунд до постановки последней опоры. Старый ход к этому
    // мигу почти погашен. Отрицательное число значит, что тормозить не надо.
    const wx = wish ? wish.x-p.vel.x : 0, wz = wish ? wish.z-p.vel.z : 0, dv = Math.hypot(wx,wz);
    const along = dv>.01 ? -(p.vel.x*wx+p.vel.z*wz)/dv : 0;
    const turnBack = wish ? smooth(Math.hypot(wish.x,wish.z)/3) : 0;
    this.land = a>7 && along>1.2 ? Math.max(0,(along-1.2-turnBack)/a) : -1;
    // На развороте ноги расставлены. Дальняя держит старый ход, ближняя
    // открывает новый. Стойка собирается вместе с первым шагом обратно.
    if (this.side) this.outer = -this.side;
    const wide = this.side ? 1-smooth(this.land/M.wideTime) : 0;
    this.wide += wide>this.wide ? (wide-this.wide)*fast : Math.max(wide-this.wide,-dt/M.gather);
    let mark = 0, shield = 0, open = 0;
    if (match.state === 'play') {
      const b = match.ball.mesh.position;
      const x = b.x-pos.x, z = b.z-pos.z;
      const d = Math.hypot(x,z);
      const facing = (x*s+z*c)/Math.max(.1,d);
      const slow = 1-smooth((speed-3.1)/3.4);
      const opponent = match.toucher && match.toucher.team !== p.team;
      if (!p.isToucher && (p.guarding || opponent)) {
        const near = smooth((C.close-d)/2.2);
        mark = slow*(p.guarding ? .43+.57*near : near*smooth(facing+.15));
      }
      // При сближении игрок встречает мяч вполоборота. На ходу к пасу
      // плечи открываются раньше стоп, линия взгляда остаётся у мяча.
      if (p.guarding || p.team.receiver === p) {
        open = clamp((x*c-z*s)/Math.max(.45,d))*slow*smooth((10-d)/6);
      }
      // Прикрываем мяч только от ближайшего соперника, со стороны его плеча.
      if (p.isToucher || p.keptTouch) {
        let best = C.shield*C.shield;
        for (const other of p.team.opponents) {
          if (other.downT>0 || other.tackleT>0) continue;
          const ox = other.group.position.x-pos.x, oz = other.group.position.z-pos.z;
          const r2 = ox*ox+oz*oz;
          if (r2 >= best) continue;
          best = r2;
          shield = clamp((ox*c-oz*s)/.52)*smooth((C.shield-Math.sqrt(r2))/.96);
        }
      }
    }
    this.mark += (mark-this.mark)*k;
    this.open += (open-this.open)*k;
    this.shield += (shield-this.shield)*k;
  }
}

// След принадлежит газону. Пока нога несёт вес, переводим его обратно
// в систему фигуры. На отрыве остаток смещения гаснет вместе с махом.
export class Support {
  constructor() { this.reset(); }

  reset() {
    this.fixed = false;
    this.dx = this.dz = this.yaw = 0;
    this.fade = 1;
  }

  // ball — вынос подушечки стопы перед голеностопом. Держим именно её:
  // на развороте человек крутится на носке, пятка описывает дугу.
  place(p, foot, s, c, turn, swing, guard = 0, pivot = 0, ball = 0) {
    const C = CONFIG.player.stride.support;
    const pos = p.group.position, scale = p.model.scale;
    foot.x += ball*Math.sin(turn);
    foot.z += ball*Math.cos(turn);
    // На подлёте и после толчка вес уходит постепенно. Мгновенная
    // отмена фиксации здесь дала бы рывок колена в первом кадре маха.
    const edge = Math.min(swing, 1-swing);
    const speed = Math.hypot(p.vel.x,p.vel.z);
    const run = smooth((speed-2.5)/4);
    const across = Math.abs(p.vel.x*c-p.vel.z*s);
    const plant = 1-smooth(edge/(.14-.09*run+.086*smooth(across/1.4)*(1-run)));
    // При резкой остановке цикл замедляется раньше, чем обе стопы
    // встали на землю. Доверяем также высоте опустившейся стопы.
    const stop = (1-smooth(speed/.48)) * (1-smooth((foot.y-.09)/.055)) *
      (1-pivot);
    // На месте скорость центра нулевая, а плечи уже развернулись.
    // Даём ноге сначала принять вес и лишь затем отпускаем её по дуге.
    const hold = Math.max(plant,stop,pivot*(1-smooth((foot.y-.096)/.057)));
    // В развороте носок начинает отпускать поворот ещё при подъёме
    // пятки. Сводим оставшуюся поправку за весь перенос ноги.
    const release = C.release + .395*pivot;
    if (this.fixed) {
      const x = this.x-pos.x, z = this.z-pos.z;
      const dx = (x*c-z*s)/scale.x-foot.x, dz = (x*s+z*c)/scale.z-foot.z;
      const r = Math.hypot(dx,dz);
      if (r > .8) this.reset();
      else {
        const a = this.angle - p.rot - turn;
        const turnBack = clamp(Math.atan2(Math.sin(a), Math.cos(a)), C.swivel+.23*pivot);
        // Таз поворачивается над стоящей ногой, поэтому на развороте след
        // уходит от середины шага дальше, чем на прямой.
        const b = p.steps?.balance;
        const reach = C.reach + (b ? C.pivot*Math.min(1,Math.abs(b.turn)/6)+C.wide*b.wide : 0);
        const w = reach/Math.max(reach,r);
        // Остаток следа гаснет по доле переноса. Умножать его на вес каждый
        // такт нельзя: он исчезал за два кадра и дёргал колено на отрыве.
        const fade = 1-smooth(swing/release);
        const keep = (1-hold)*Math.min(1,fade/this.fade);
        this.fade = Math.max(.001,fade);
        this.dx = this.dx*keep + dx*w*hold;
        this.dz = this.dz*keep + dz*w*hold;
        this.yaw += clamp(this.yaw*(keep-1) + turnBack*hold, .145-.062*pivot);
      }
    } else {
      this.dx = this.dz = 0;
      this.yaw -= clamp(this.yaw,.145);
      this.fade = 1;
    }
    // Приставной шаг заканчивается сближением ног. Дальше опорную
    // бутсу нельзя тянуть за линию второй ноги даже удержанием следа.
    if (guard) {
      const side = Math.sign(guard), inward = .015 - (foot.x + this.dx)*side;
      if (inward > 0) this.dx += inward*guard;
    }
    foot.x += this.dx;
    foot.z += this.dz;
    turn += this.yaw;
    this.x = pos.x + foot.x*scale.x*c + foot.z*scale.z*s;
    this.z = pos.z + foot.z*scale.z*c - foot.x*scale.x*s;
    foot.x -= ball*Math.sin(turn);
    foot.z -= ball*Math.cos(turn);
    this.angle = p.rot+turn;
    this.fixed = swing < release || hold > 0;
    return turn;
  }
}
