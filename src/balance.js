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
    this.yaw = null;
    this.turn = this.arc = this.pivotStep = 0;
  }

  update(p, dt, speed, s, c) {
    const C = CONFIG.player.stride.posture;
    const pos = p.group.position, match = p.team.match;
    const k = 1 - Math.exp(-C.response*dt);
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
    const step=smooth(Math.abs(this.turn)/C.pivot)*(1-smooth((speed-.36)/2.4));
    this.pivotStep+=(step-this.pivotStep)*(1-Math.exp(-dt*22));
    this.sideLoad += (clamp((dx*c-dz*s)/C.sideAccel) - this.sideLoad)*k;
    this.forwardLoad += (clamp((dx*s+dz*c)/C.drive) - this.forwardLoad)*k;
    this.cut += (this.sideLoad - this.cut)*k;
    this.push += (this.forwardLoad - this.push)*k;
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
  }

  place(p, foot, s, c, turn, swing, guard = 0, pivot = 0) {
    const C = CONFIG.player.stride.support;
    const pos = p.group.position, scale = p.model.scale;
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
        const w = C.reach/Math.max(C.reach,r);
        const keep = (1-hold)*(1-smooth(swing/release));
        this.dx = this.dx*keep + dx*w*hold;
        this.dz = this.dz*keep + dz*w*hold;
        this.yaw += clamp(this.yaw*(keep-1) + turnBack*hold, .145-.062*pivot);
      }
    } else {
      this.dx = this.dz = 0;
      this.yaw -= clamp(this.yaw,.145);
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
    this.angle = p.rot+turn;
    this.fixed = swing < release || hold > 0;
    return turn;
  }
}
