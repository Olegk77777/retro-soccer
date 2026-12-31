// Запас одного рывка живёт в настоящих секундах. Общая выносливость
// меняется в масштабе тайма, чтобы длительность матча можно было выбирать.
import { CONFIG } from './config.js';

const unit = x => Math.max(0, Math.min(1, x));
const smooth = x => x * x * (3 - 2 * x);

export class Fitness {
  constructor() {
    this.reset();
  }

  setAbility(ability) {
    this.ability=ability;
    this.refresh();
  }

  reset() {
    this.condition = this.reserve = 1;
    this.lastSpeed = 0;
    this.refresh();
  }

  half() {
    this.condition = Math.min(1, this.condition + CONFIG.player.fitness.halfRecovery);
    this.reserve = 1;
    this.lastSpeed = 0;
    this.refresh();
  }

  // Разгон и максимум бега не меняются от каждого касания кнопки.
  // Усталость сказывается после длинного рывка или игры на износ.
  refresh() {
    const C = CONFIG.player.fitness;
    const wind = smooth(unit(1 - this.reserve / C.wind));
    const legs = smooth(unit((C.tired - this.condition) / C.range));
    this.load = Math.max(wind, legs);
    this.acceleration = (1 - wind * C.burstLoss - legs * C.accelLoss) * (this.ability?.accel ?? 1);
    this.base = 1 - legs * C.runLoss;
    this.drag = wind * C.sprintLoss + legs * C.lateLoss;
    this.touch = 1 + legs * C.touch.legs + wind * C.touch.wind;
  }

  pace(boost) {
    return (this.base - this.drag * boost) * (this.ability?.speed ?? 1);
  }

  step(dt, speed, boost, minutes = CONFIG.match.realMinutes) {
    const P = CONFIG.player, C = P.fitness;
    const endurance=this.ability?.endurance ?? 1;
    const run = unit(speed / (P.speed * P.sprintFactor * (this.ability?.speed ?? 1)));
    const burst = unit((speed - this.lastSpeed) / Math.max(.001, dt * P.ground.accel));
    this.lastSpeed = speed;
    const effort = boost * unit((run - C.jog) / (1 - C.jog));
    const recover = (1 - unit(run / C.cruise)) * (1 - effort);
    this.reserve = unit(this.reserve + dt * (recover / C.recharge - effort / (C.seconds * endurance)));
    this.condition = unit(this.condition - dt / (60 * minutes * endurance) *
      (C.distance * run * run + C.sprints * effort + C.starts * burst));
    this.refresh();
  }
}
