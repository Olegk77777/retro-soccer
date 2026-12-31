// Отдача в руках: моторы геймпада или вибрация телефона. События приходят из
// живого матча, поэтому повтор и перемотка молчат. Мотор живёт в настоящем
// времени, темп игры на длину толчка не влияет.
import { CONFIG } from './config.js';

const H = CONFIG.haptics;

export class Haptics {
  constructor(input) {
    this.input = input;
    this.until = this.last = -Infinity;
    this.rank = 0;
  }

  // k — сила события от 0 до 1. Важный толчок перебивает слабый, слабый
  // важного не обрывает, частые одинаковые сливаются.
  pulse(kind, k = 1, now = performance.now()) {
    const hand = this.input.hand, move = H.moves[kind];
    if (!H.level || (hand !== 'pad' && hand !== 'touch')) return false;
    if (move.rank <= this.rank && (now < this.until || now-this.last < H.gap)) return false;
    const force = Math.min(1, H.level)*Math.min(1, k);
    const ms = hand === 'pad' ? move.ms : Math.round(move.buzz*force);
    if (!ms) return false;
    this.last = now;
    this.until = now+ms;
    this.rank = move.rank;
    if (hand === 'touch') navigator.vibrate?.(ms);
    else {
      const pad = Array.from(navigator.getGamepads?.() || []).find(p => p?.connected);
      pad?.vibrationActuator?.playEffect?.('dual-rumble', {
        duration: ms, strongMagnitude: move.strong*force, weakMagnitude: move.weak*force,
      })?.catch?.(() => {}); // мотора нет или вкладка скрыта
    }
    return true;
  }
}
