// Шов на мяче в воздухе не должен прокручиваться на каждый пройденный
// периметр. Храним угловую скорость в системе поля по осям X, Y и Z.
// При отскоке трение меняет вращение, при качении оно догоняет скорость
// центра. Центр и силы Магнуса по-прежнему определяет Ball.update.
import { CONFIG } from './config.js';

const P=CONFIG.ball.panels;

export class PanelSpin {
  constructor() {this.reset();}
  reset() {this.x=this.y=this.z=0;}

  launch(v,curl,top=0) {
    const speed=Math.hypot(v.x,v.z);
    // При навесе бьют под центр. При ударе низом есть начальный накат.
    const spin=top ? top*P.top : v.y>.9 ? -Math.min(44,v.y*P.back) : speed*.91;
    const k=speed>.001 ? spin/speed : 0;
    this.x=v.z*k;
    this.y=-curl*P.spin;
    this.z=-v.x*k;
  }

  advance(dt,v,ground,curl,bounce=0,inNet=false) {
    const air=Math.exp(-dt*P.airDrag);
    let grip=ground ? -Math.expm1(-dt*P.rollGrip) : 0;
    if(bounce) {
      const impact=Math.min(1,bounce/5);
      grip=impact*(CONFIG.weather.wet ? P.gripWet : P.gripDry);
    }
    const roll=grip/CONFIG.ball.closeRadius;
    const keep=(ground?1:air)*(1-grip);
    this.x=keep*this.x+v.z*roll;
    this.y=ground ? this.y*keep : -curl*P.spin*(1-grip);
    this.z=keep*this.z-v.x*roll;
    const speed=Math.hypot(this.x,this.y,this.z);
    if(speed<.002 || (!v.x && !v.z && (ground || Math.abs(v.y)<.25))) this.reset();
    else {
      const k=Math.min(1,P.maxOmega/speed)*(inNet ? Math.exp(-dt*P.dampNet) : 1);
      this.x*=k;this.y*=k;this.z*=k;
    }
  }
}
