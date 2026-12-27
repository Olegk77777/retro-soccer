// Порт LightScore из NOCTURNE, src/core/livelight.mjs. Сохраняем огибающие
// событий, отдельную случайность и экспоненциальный переход через held.
// Для стадиона достаточно численных каналов и явного сигнала от матча.
export function chance(n, k = 0) {
  let h = Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(k + 17, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const shapes = {
  gust: (u) => Math.sin(Math.PI * u) ** 2,
  flare: (u) => smooth(0, 0.06, u) * (1 - u) ** 2,
};

export class LightScore {
  constructor(sheet, seed = 98) {
    this.sheet = sheet;
    this.seed = seed;
    this.time = 0;
    this.held = { ...sheet.base };
    this.now = { ...sheet.base };
    this.events = sheet.events.map((e, i) => ({
      ...e,
      slot: i,
      n: 0,
      start: e.on ? Infinity : e.every[0] * chance(seed, i),
    }));
  }

  update(dt, id) {
    this.time += dt;
    if (id !== this.id) {
      this.id = id;
      for (const e of this.events) if (e.on === id) e.start = this.time;
    }
    const state = this.sheet.states[id];
    const k = 1 - Math.exp((-dt * 2.3) / state.ease);
    for (const key in this.held) {
      this.held[key] += ((state[key] ?? this.sheet.base[key]) - this.held[key]) * k;
      this.now[key] = this.held[key];
    }
    for (const e of this.events) {
      if (this.time < e.start) continue;
      const u = (this.time - e.start) / e.dur;
      if (u >= 1) {
        e.n++;
        e.start = e.on
          ? Infinity
          : this.time + e.every[0] + (e.every[1] - e.every[0]) * chance(e.n + this.seed, e.slot + 7);
        continue;
      }
      const gain = shapes[e.shape](u) * (0.72 + 0.28 * chance(e.n, e.slot + 91));
      for (const key in e.add) this.now[key] += e.add[key] * gain;
    }
    return this.now;
  }
}
