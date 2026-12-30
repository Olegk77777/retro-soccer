// Радар (мини-карта) — центральный инструмент PES: без него не видно
// открываний за кадром, и пас на ход играется вслепую. 2D-canvas поверх
// стекла кинескопа, 23 точки за кадр — по цене это ноль.
//
// Стиль — служебная графика, как полоска силы, а не эфирная плашка: без
// скоса (skew исказил бы ГЕОМЕТРИЮ поля — круг стал бы параллелограммом,
// а радар обязан честно показывать расстояния), тёмная полупрозрачная
// подложка в цветах слаба телеграфики.
//
// Ориентация повторяет ТВ-камеру: камера стоит на +Z и смотрит на поле,
// значит +X мира — вправо по экрану, а БЛИЖНЯЯ к камере бровка (+Z) — низ
// радара. Игрок видит на радаре то же, что в кадре, без поворота в голове.

import { CONFIG } from './config.js';

export class Radar {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.enabled = true;
    this.blink = 0; // фаза мигания управляемого игрока
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!on) this.canvas.classList.remove('show');
  }

  draw(match, dt = 1 / 60, preview = null) {
    const c = this.canvas;
    // В заставке, повторе, праздновании и на финальном свистке радара нет —
    // там своя графика, как у плашки игрока
    const hidden = !this.enabled || !match ||
      match.state === 'intro' || match.state === 'replay' ||
      match.state === 'celebration' || match.interval || match.watching;
    if (hidden) {
      c.classList.remove('show');
      return;
    }
    c.classList.add('show');
    this.blink += dt;

    // Буфер под фактический CSS-размер (ретина ×2), пересоздаётся при resize
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    const pw = Math.round(w * 2), ph = Math.round(h * 2);
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }

    const ctx = this.ctx;
    const F = CONFIG.field;
    const pad = Math.round(pw * 0.02);
    const fx = (x) => pad + ((x + F.length / 2) / F.length) * (pw - pad * 2);
    const fz = (z) => pad + ((z + F.width / 2) / F.width) * (ph - pad * 2);

    ctx.clearRect(0, 0, pw, ph);

    // Подложка и разметка: тёмный газон, рамка, средняя линия, круг
    ctx.fillStyle = 'rgba(8, 24, 20, .26)';
    ctx.fillRect(pad, pad, pw-pad*2, ph-pad*2);
    ctx.strokeStyle = 'rgba(242,244,226,.47)';
    ctx.lineWidth = Math.max(1.2,pw/236);
    ctx.strokeRect(pad, pad, pw - pad * 2, ph - pad * 2);
    ctx.beginPath();
    ctx.moveTo(pw / 2, pad);
    ctx.lineTo(pw / 2, ph - pad);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pw / 2, ph / 2, (9.15 / F.length) * (pw - pad * 2), 0, Math.PI * 2);
    ctx.stroke();
    // Штрафные площади (16.5 м от лицевой, 40.32 м шириной)
    const boxW = (16.5 / F.length) * (pw - pad * 2);
    const boxH = (40.32 / F.width) * (ph - pad * 2);
    ctx.strokeRect(pad, ph / 2 - boxH / 2, boxW, boxH);
    ctx.strokeRect(pw - pad - boxW, ph / 2 - boxH / 2, boxW, boxH);

    // Игроки: квадратики цветов формы — как метки на табло
    const dot = Math.max(2.75, pw * .0108);
    const marker = (x,z,r,fill,edge,thickness)=>{
      ctx.beginPath();
      ctx.arc(fx(x),fz(z),r,0,Math.PI*2);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = edge;
      ctx.lineWidth = thickness;
      ctx.stroke();
    };
    // На узком экране цель верхового паса часто за краем кадра.
    // Ведём к ней от мяча ту же метку, которая лежит на газоне.
    if(preview?.lob && preview.target && match.state==='play') {
      const {x,z}=preview.target, b=match.ball.mesh.position;
      ctx.save();
      ctx.lineWidth=dot*.57;
      ctx.setLineDash([dot*1.13,dot*.91]);
      ctx.strokeStyle='#ffe57a';
      ctx.beginPath();
      ctx.moveTo(fx(b.x),fz(b.z));
      ctx.lineTo(fx(x),fz(z));
      ctx.stroke();
      ctx.restore();
      marker(x,z,dot*2.25,'#192651','#fcd559',dot*.79);
      marker(x,z,dot*.64,'#ffe379','#ffe379',dot*.16);
    }
    // На маленьком поле виден и тот, кого камера уже оставила за краем.
    // Пока выбирают адрес передачи, приоритет снова у самого паса.
    const call=match.state==='play' && !preview && !match.input?.strikeCommitted &&
      match.humanTeam?.request;
    if(call) {
      const q=call.p.group.position,a=call.target;
      const x=fx(q.x),z=fz(q.z),dx=fx(a.x)-x,dz=fz(a.z)-z;
      const length=Math.hypot(dx,dz),ink='#fff9de';
      marker(q.x,q.z,dot*1.88,null,ink,dot*.42);
      if(length>dot*3) {
        ctx.save();
        ctx.translate(x,z);
        ctx.rotate(Math.atan2(dz,dx));
        ctx.beginPath();
        ctx.moveTo(dot*1.88,0);ctx.lineTo(length,0);
        ctx.moveTo(length-dot*1.42,-dot);ctx.lineTo(length,0);ctx.lineTo(length-dot*1.42,dot);
        ctx.strokeStyle=ink;ctx.lineWidth=dot*.49;ctx.lineJoin=ctx.lineCap='round';
        ctx.stroke();ctx.restore();
      }
    }
    for (let ti = 0; ti < match.teams.length; ti++) {
      const color = match._teamColors?.[ti] ?? '#cbcbbb';
      for (const p of match.teams[ti].players) {
        const {x,z} = p.group.position;
        marker(x,z,dot,color,ti ? '#e1e4ec' : '#172420',dot*.32);
      }
    }
    const ctrl = match.controlled;
    if (ctrl) {
      const {x,z} = ctrl.group.position;
      marker(x,z,dot*(1.82+.18*Math.sin(this.blink*6)),null,'#fff9de',dot*.44);
    }
    const {x,z} = match.ball.mesh.position;
    marker(x,z,dot*1.25,'#fff','#151e1b',dot*.36);
  }
}
