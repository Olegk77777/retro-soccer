// Один палец владеет стиком, второй — кнопкой. В capture остаётся стекло:
// можно провести палец с кнопки на кнопку или за границу игрового поля.
import { CONFIG } from './config.js';
import { screenRect, onScreen, toScreen } from './tvset.js';
import { TouchLayout, stickMotion, buttonHit, flickFor } from './touch.js';

const C = CONFIG.touch;
const names = {
  pass: 'ПАС', through: 'НА ХОД', shot: 'УДАР', sprint: 'РЫВОК',
  switch: 'СМЕНА', slide: 'ПОДКАТ', mark: 'ОТБОР', press: 'ПРЕСС',
  run: 'ЗАБЕГ', short: 'БЛИЖЕ', wall: 'СТЕНКА', cross: 'НАВЕС', lob: 'ЗАБРОС', chip:'ПАРАШЮТ', feint: 'ФИНТ', keeper: 'ВЫХОД', fake: 'ЛОЖНЫЙ',
};
const charged = action => action === 'pass' || action === 'shot' || action === 'through';
const byId = id => document.getElementById(id);

function label(el, action, series=false) {
  const alt = !series && (action==='pass' ? 'cross' : flickFor(action, 0, -C.flick*1.1, 1));
  el.textContent = names[action];
  if (alt) {
    const sub = document.createElement('i');
    sub.textContent = names[alt];
    el.append(sub);
  }
  el.setAttribute('aria-label', names[action] + (alt==='cross' ? ', смахни в сторону навеса' :
    alt==='lob' ? ', вверх — заброс, влево — забег, вправо — стенка, вниз — ближе' :
    alt ? ', вверх — ' + names[alt] :
    action==='switch' ? ', проведи к нужному защитнику' : ''));
}

export class TouchPad {
  constructor(input) {
    this.input = input;
    this.screen = byId('tv-screen');
    this.base = byId('stick-base');
    this.knob = byId('stick-knob');
    this.buttons = [...this.screen.querySelectorAll('.tbtn')];
    this.trace = byId('gesture-viz');
    this.stick = { id:null, x:0, y:0 };
    this.hand = null;
    this.action = null;
    this.enabled = matchMedia('(pointer: coarse)').matches ||
      (navigator.maxTouchPoints > 1 && /Mac|iPad|iPhone/.test(navigator.platform));
    document.body.classList.toggle('touch', this.enabled);
    this.layout = new TouchLayout(this.screen);
    this.sync('intro', 'attack');

    this.screen.addEventListener('pointerdown', e => this.down(e));
    this.screen.addEventListener('pointermove', e => this.move(e));
    this.screen.addEventListener('pointerup', e => this.up(e, false));
    for (const type of ['pointercancel','lostpointercapture']) {
      this.screen.addEventListener(type, e => this.up(e, true));
    }
    window.addEventListener('orientationchange', () => this.clear());
    window.addEventListener('resize', () => this.clear());
  }

  sync(state, phase, series=false) {
    // Команда не меняет смысл до отпускания. После перехвата не даём
    // защитнику пасовать автоматически, а нападающему — уйти в подкат.
    if (state === this.state && phase === this.phase && this.series===series) return;
    this.cancelHand();
    this.input.turn?.reset();
    if (phase !== this.phase || series!==this.series) {
      this.series=series;
      for (const b of this.buttons) label(b, b.dataset[phase],series);
    }
    if (state !== 'play') this.endStick();
    this.state = state;
    this.phase = phase;
  }

  clear() {
    this.input.turn?.reset();
    this.endStick();
    this.cancelHand();
    this.skip = false;
  }

  cancelHand() {
    if(this.action==='wall')this.input.pass.cancel();
    if (charged(this.action)) this.input[this.action].cancel();
    this.finishHand();
    this.duel = null;
    this.feint = null;
  }

  finishHand() {
    const b = this.hand?.button?.el;
    if (b) {
      b.classList.remove('on', 'alt');
      if (this.hand.alt) label(b, b.dataset[this.phase]);
    }
    this.trace.classList.remove('drawing');
    this.action = this.hand = null;
  }

  endStick() {
    const s = this.stick;
    if (s.id === null) return;
    this.base.style.transform = this.knob.style.transform = '';
    this.base.classList.remove('on');
    s.id = null;
    s.x = s.y = 0;
  }

  down(e) {
    if (this.input.suspended || !onScreen(e)) return;
    const button = e.target.closest('.tbtn');
    if (!button && e.target.id !== 'game') return;
    if (e.pointerType !== 'touch' && !button) return;
    if (!this.enabled) {
      this.enabled = true;
      document.body.classList.add('touch');
      this.layout.apply();
    }
    if (this.state === 'replay' || this.state === 'celebration') {
      this.skip = true;
      return;
    }
    if (this.state === 'goalpause' || this.state === 'fulltime' || this.state === 'halftime' ||
        document.body.classList.contains('watching')) return;
    e.preventDefault();
    const sr = screenRect(), x = e.clientX, y = e.clientY;
    if (!button && x < sr.left + sr.width * .5) {
      const s = this.stick;
      if (s.id !== null) return;
      const rect = this.base.getBoundingClientRect();
      if (!rect.width) return;
      s.id = e.pointerId;
      s.cx = rect.left + rect.width / 2;
      s.cy = rect.top + rect.height / 2;
      s.radius = rect.width * C.stickTravel;
      // На видимом ободе сразу задаём курс. В другом месте левой
      // половины создаём центр в точке первого касания.
      const d = Math.hypot(x-s.cx, y-s.cy);
      const anchored = this.layout.fixed || (d > rect.width * .22 && d <= rect.width * .55);
      s.ox = anchored ? s.cx : x;
      s.oy = anchored ? s.cy : y;
      this.base.classList.add('on');
      this.moveStick(x,y);
    } else {
      if (this.hand) return;
      const buttons = this.buttons.map(el => {
        const b = el.getBoundingClientRect();
        return {el, x:b.left+b.width/2, y:b.top+b.height/2, r:b.width/2};
      });
      const hit = buttonHit(buttons, x, y);
      if (this.series && (!hit || this.phase!=='attack' || hit.el.dataset.attack!=='shot')) return;
      if (!hit && this.phase !== 'attack') return;
      this.hand = {id:e.pointerId, buttons, size:buttons[0].r * 2};
      this.startAction(hit, e);
    }
    this.screen.setPointerCapture(e.pointerId);
  }

  moveStick(x,y) {
    const s = this.stick;
    stickMotion(s, x, y, !this.layout.fixed);
    this.input._rememberAim(s.x, s.y);
    this.base.style.transform = 'translate(' + (s.ox-s.cx) + 'px,' + (s.oy-s.cy) + 'px)';
    this.knob.style.transform = 'translate(' + (s.x*s.radius) + 'px,' + (s.y*s.radius) + 'px)';
  }

  startAction(button, e) {
    const h = this.hand, i = this.input;
    h.button?.el.classList.remove('on');
    h.button = button;
    h.x = h.lastX = e.clientX;
    h.y = h.lastY = e.clientY;
    h.t = 0;
    h.points = [{...toScreen(e), t:e.timeStamp}];
    button?.el.classList.add('on');
    const action = button ? button.el.dataset[this.phase] : 'field';
    this.action = action;
    if (charged(action)) {
      // Даже если тап целиком между кадрами, останется фронт нажатия.
      i[action].feed(0, true);
      i[action].remember(this.stick.x, this.stick.y);
    }
    if (action === 'slide') i._crossPressEdge = true;
  }

  move(e) {
    if (e.pointerId === this.stick.id) return this.moveStick(e.clientX, e.clientY);
    const h = this.hand;
    if (!h || e.pointerId !== h.id) return;
    h.lastX = e.clientX;
    h.lastY = e.clientY;
    if(this.series) return;
    // После РЫВКА началом свайпа служит ближайшая к центру ПАСА или НА ХОД точка
    // пути пальца. Сам переход от края к центру не даёт навес.
    if(h.rolled && (this.action==='pass' || this.action==='through')) {
      const dx=e.clientX-h.x,dy=e.clientY-h.y;
      const k=Math.max(0,Math.min(1,((h.button.x-h.x)*dx+(h.button.y-h.y)*dy)/(dx*dx+dy*dy || 1)));
      h.x+=dx*k;
      h.y+=dy*k;
    }
    const dx = e.clientX - h.x, dy = e.clientY - h.y;
    if(this.action==='pass' || this.action==='cross') {
      // При возврате внутрь мёртвой зоны сохраняем последний явный курс.
      if(!flickFor('pass',dx,dy,h.size))return;
      if(this.action==='pass') {
        this.input.pass.cancel();
        this.action=h.alt='cross';
        label(h.button.el,h.alt);
        h.button.el.classList.add('alt');
      }
      const d=Math.hypot(dx,dy);
      h.aim={x:dx/d,z:dy/d};
      h.button.el.style.setProperty('--pass-angle',Math.atan2(dy,dx)+'rad');
      return;
    }
    if(this.action==='switch') {
      h.aim=Math.hypot(dx,dy)>=h.size*C.flick ? {x:dx,z:dy} : null;
      return;
    }
    if (this.action === 'sprint') {
      const hit = buttonHit(h.buttons, e.clientX, e.clientY, C.roll);
      if (hit && hit !== h.button) {
        this.startAction(hit, e);
        // Попали в край круга, довод пальца до центра — ещё не второй жест.
        h.rolled = true;
        return;
      }
    }
    const continued=h.rolled && this.action==='through';
    if (!h.alt && (!h.rolled || continued)) {
      let alt=flickFor(this.action,dx,dy,h.size);
      if(this.state!=='play' && (alt==='wall' || alt==='run' || alt==='short'))alt=null;
      if (this.action === 'shot' && dy > h.size * C.flick && dy > Math.abs(dx) * C.vertical) alt = 'fake';
      if (alt) {
        h.alt = alt;
        label(h.button.el, alt);
        h.button.el.classList.add('alt');
        if (alt === 'chip') {
          this.input.shot.mod=true;
          h.points.push({...toScreen(e),t:e.timeStamp});
        } else if(alt==='wall') {
          // Сохраняем длительность замаха и курс левого стика.
          // На отпускании должен уйти один короткий пас с забеганием.
          const {through,pass}=this.input;
          pass.feed(0,true,true);
          pass.t=through.t;
          pass.aim=through.aim;
          through.cancel();
          this.action=alt;
        } else if (alt === 'lob') this.input.through.mod = true;
        else {
          if(alt==='run' || alt==='short')h.aim=this.input.through.aim;
          if (charged(this.action)) this.input[this.action].cancel();
          this.action = alt;
          if (alt === 'feint') h.t = 0;
        }
        return;
      }
    }
    if (this.action === 'shot' || this.action === 'field' || this.action === 'draw') {
      h.points.push({...toScreen(e), t:e.timeStamp});
      const min = this.action === 'shot' ? C.drawShot : C.drawField;
      if (this.action !== 'draw' && (h.rolled || Math.hypot(dx,dy) < min * h.size)) return;
      if (this.action !== 'draw') {
        if (this.action === 'shot') this.input.shot.cancel();
        this.action = 'draw';
        this.trace.width = Math.round(screenRect().width);
        this.trace.height = Math.round(screenRect().height);
        this.trace.classList.add('drawing');
      }
      drawTrace(this.trace, h.points);
    }
  }

  // Только шаг игры двигает таймеры. У паузы и у фоновой вкладки нет заряда.
  update(dt) {
    if (this.hand) {
      this.hand.t += dt;
      this.hand.lifted = null;
    }
  }

  get crossPower() {
    return this.action === 'cross'
      ? Math.min(CONFIG.player.chargeOverCap, this.hand.t / CONFIG.player.chargeTime) : 0;
  }

  get crossOrder() {
    return {charge:Math.max(.15,this.crossPower),taps:1,aim:this.hand.aim,directional:true};
  }

  up(e, cancelled) {
    if (e.pointerId === this.stick.id) {
      // Если оба пальца подняты между двумя шагами, порядок pointerup
      // не должен менять направление финта. Держим его до ближайшего шага.
      if(cancelled) this.input.turn?.reset();
      else if(this.input.turn && this.stick.radius>0) {
        // pointerup иногда приносит последнюю координату без pointermove.
        if(Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) this.moveStick(e.clientX,e.clientY);
        if(Math.hypot(this.stick.x,this.stick.y)>.7)
          this.input.turn.end={x:this.stick.x,z:this.stick.y};
      }
      if (!cancelled && this.hand) this.hand.lifted = {x:this.stick.x, z:this.stick.y};
      return this.endStick();
    }
    const h = this.hand;
    if (!h || h.id !== e.pointerId) return;
    if (cancelled) return this.cancelHand();
    // Для быстрого переката последнее движение иногда приходит только
    // в pointerup. Учитываем его до передачи команды в игровой шаг.
    if (e.clientX !== h.lastX || e.clientY !== h.lastY) this.move(e);
    const i = this.input;
    switch (this.action) {
      case 'cross':
        i._crossEvent = this.crossOrder;
        break;
      case 'feint':
      case 'fake':
        if (!h.control && (this.action === 'fake' || h.t < C.hold)) {
          const aim = this.stick.id === null && h.lifted ? h.lifted : {x:this.stick.x, z:this.stick.y};
          this.feint = {aim, fake:this.action === 'fake'};
        }
        break;
      case 'run':
      case 'short': {
        const {x,y}=this.stick;
        const aim=Math.hypot(x,y)>CONFIG.ai.combo.request.dead ? {x,z:y} : h.lifted || h.aim;
        i._request={kind:this.action,aim};
        break;
      }
      case 'switch':
        i._switchQueued=h.aim || true;
        break;
      case 'mark':
        this.duel = h.t < C.hold ? 'poke' : 'shoulder';
        break;
      case 'draw':
        i._swipeEvent = stroke(h.points, h.button ? 'shot' : 'cross', screenRect().height);
        break;
    }
    this.finishHand();
  }
}

// Длинный росчерк по полю оставлен для ручных подач и крученых ударов.
// Обычный тап вне кнопок не заказывает ни удар, ни подкат.
function stroke(pts, kind, height) {
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx,dy);
  if (len < 12) return null;
  const ms = b.t - a.t;
  const m = pts[pts.length >> 1];
  const dev = ((m.x - a.x) * dy - (m.y - a.y) * dx) / len;
  return {
    kind, dir:{x:dx/len, z:dy/len},
    power: Math.min(CONFIG.player.chargeOverCap, Math.max(.2, len / (height*C.fullStroke))),
    speed: ms < 40 ? 2 : len / height * 1000 / ms,
    curl: Math.max(-1, Math.min(1, dev / (len * .25))),
  };
}

function drawTrace(canvas, pts) {
  const ctx = canvas.getContext('2d'), a = pts[0], b = pts[pts.length - 1];
  const k = Math.hypot(b.x-a.x, b.y-a.y) / (canvas.height*C.fullStroke);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = k > 1 ? '#ef653b' : '#f2c73d';
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  for (const p of pts) ctx.lineTo(p.x, p.y);
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(a.x, a.y, 24, -Math.PI/2, -Math.PI/2 + Math.min(k/CONFIG.player.chargeOverCap,1)*2*Math.PI);
  ctx.lineWidth = 3;
  ctx.stroke();
}
