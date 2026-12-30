// Сенсорное управление. Все расстояния — CSS-пиксели стекла телевизора.
import { CONFIG } from './config.js';
const C = CONFIG.touch;

// В настольном режиме Safari на iPad сообщает MacIntel. У обычного
// Mac трекпад не считается сенсорным экраном.
export function isIPad({ platform, userAgent = '', maxTouchPoints }) {
  if (/iPhone|iPod|Android/i.test(userAgent)) return false;
  return platform === 'iPad' || /\biPad\b/i.test(userAgent) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);
}

// Мёртвая зона круглая. При длинном ходе нулевая точка едет за пальцем,
// поэтому после спринта для разворота хватает одного диаметра.
export function stickMotion(s, x, y, floating) {
  const dx = x - s.ox, dy = y - s.oy;
  const len = Math.hypot(dx,dy);
  const radius = s.radius;
  const dist = Math.min(len, radius);
  const scale = dist / (len || 1);
  if (floating && len > radius) {
    s.ox = x - dx * scale;
    s.oy = y - dy * scale;
  }
  const speed = Math.pow(Math.max(0, (dist / radius - C.dead) / (1 - C.dead)), C.response);
  s.x = dx / (len || 1) * speed;
  s.y = dy / (len || 1) * speed;
}

// У края помогаем попасть по ближайшему кругу. При перекате пальца с рывка
// нужна бо́льшая точность, иначе диагональ на удар превращается в пас.
export function buttonHit(buttons, x, y, reach = 1 + C.hitSlop) {
  let found = null;
  for (const b of buttons) {
    const q = Math.hypot(x - b.x, y - b.y) / b.r;
    if (q < reach) { found = b; reach = q; }
  }
  return found;
}

const flicks = { through: 'lob', sprint: 'feint', mark: 'keeper' };

export function flickFor(action, dx, dy, size) {
  if(action==='pass') {
    const s=C.passSwipe;
    return Math.hypot(dx,dy)>=Math.min(s.max,Math.max(s.min,size*s.fraction)) ? 'cross' : null;
  }
  if(action==='through') {
    if(Math.abs(dx)>=size*C.flick && Math.abs(dx)>=Math.abs(dy)*C.vertical)
      return dx<0 ? 'run' : 'wall';
    if(dy>=size*C.flick && dy>=Math.abs(dx)*C.vertical)return 'short';
  }
  if (-dy < size * C.flick || -dy < Math.abs(dx) * C.vertical) return null;
  if(action==='shot') return Math.hypot(dx,dy)<size*C.drawShot ? 'chip' : null;
  return flicks[action] || null;
}

// x — от своего края, y — от низа. Рабочая половина остаётся той же и после
// смены ориентации. По высоте оставляем место табло и домашней полоске.
export function clampPad(x, y, r, w, h) {
  return {
    x: Math.min(w / 2 - r, Math.max(r + 10, x)),
    y: Math.min(h - r - 54, Math.max(r + 30, y)),
  };
}

// Менять раскладку можно только на паузе. Положение в долях стекла храним
// отдельно для каждой ориентации. Пересчёта разметки в игровом цикле нет.
const el = id => document.getElementById(id);
const key = 'f98.thumbpad';
const sizes = [85, 100, 115, 130];

export class TouchLayout {
  constructor(screen) {
    this.screen = screen;
    this.pad = el('touch-pad');
    this.sides = [el('left-pad'), el('right-pad')];
    if (isIPad(navigator)) {
      document.body.classList.add('ipad');
      for (const hint of document.querySelectorAll('[data-ipad]')) hint.textContent = hint.dataset.ipad;
    }
    this.pref = {};
    try {
      this.pref = JSON.parse(localStorage.getItem(key)) || {};
    } catch { /* В приватном режиме остаются исходные размеры. */ }
    this.size = sizes.includes(this.pref.size) ? this.pref.size : 100;
    const resize = step => {
      this.size = sizes[sizes.indexOf(this.size) + step] || this.size;
      this.save();
    };
    el('pad-less').onclick = () => resize(-1);
    el('pad-more').onclick = () => resize(1);
    el('pad-mode').onclick = () => { this.pref.fixed = !this.pref.fixed; this.save(); };
    el('pad-reset').onclick = () => { this.pref = {}; this.size = 100; this.save(); };
    this.sides.forEach((node, i) => this.makeMovable(node, i));
    this.apply();
    // На заставке, паузе и повторе блок скрыт. Только его собственный
    // ResizeObserver видит возвращение из display:none, стекло не менялось.
    new ResizeObserver(() => this.apply()).observe(this.pad);
  }

  get fixed() { return !!this.pref.fixed; }

  save() {
    this.pref.size = this.size;
    try { localStorage.setItem(key, JSON.stringify(this.pref)); } catch { /* До перезагрузки */ }
    this.apply();
  }

  apply() {
    this.pad.style.setProperty('--pad-scale', this.size / 100);
    el('pad-size').textContent = this.size + '%';
    el('pad-less').disabled = this.size === sizes[0];
    el('pad-more').disabled = this.size === sizes[sizes.length - 1];
    el('pad-mode').textContent = this.fixed ? 'СТИК НА МЕСТЕ' : 'ПЛАВАЮЩИЙ СТИК';
    const {width:w,height:h} = this.pad.getBoundingClientRect();
    if (!w || !h) return;
    this.mode = w > h ? 'wide' : 'tall';
    this.sides.forEach((node, i) => {
      const saved = this.pref[this.mode]?.[i];
      if (saved) this.place(node, i, saved.x * w, saved.y * h);
      else { node.style[i ? 'right' : 'left'] = ''; node.style.bottom = ''; }
    });
  }

  place(node, i, x, y) {
    const {width:w,height:h} = this.screen.getBoundingClientRect();
    const r = node.getBoundingClientRect().width / 2;
    const p = clampPad(x, y, r, w, h);
    node.style[i ? 'right' : 'left'] = p.x - r + 'px';
    node.style.bottom = p.y - r + 'px';
    return {x: p.x / w, y: p.y / h};
  }

  makeMovable(node, i) {
    let drag;
    node.onpointerdown = e => {
      if (!document.body.classList.contains('pad-edit') || drag) return;
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      const r = node.getBoundingClientRect(), box = this.screen.getBoundingClientRect();
      const x = i ? box.right - r.right : r.left - box.left;
      drag = {id:e.pointerId, x:x+r.width/2, y:box.bottom-r.bottom+r.height/2,
        startX:e.clientX, startY:e.clientY};
    };
    node.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      drag.point = this.place(node, i, drag.x + (i ? -1 : 1) * (e.clientX - drag.startX),
        drag.y - (e.clientY - drag.startY));
    };
    node.onpointerup = e => {
      if (drag?.id !== e.pointerId) return;
      if (drag.point) (this.pref[this.mode] ??= {})[i] = drag.point;
      drag = null;
      this.save();
    };
    node.onpointercancel = node.onlostpointercapture = e => {
      if (drag?.id === e.pointerId) { drag = null; this.apply(); }
    };
  }
}
