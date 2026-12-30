// Экспонометр эфирной камеры. Меряем свет на дёрне вокруг игры.
// Цвет формы, щиты, вспышки и сам рисунок покоса на замер не влияют.
import { CONFIG } from './config.js';

const {stands}=CONFIG.atmosphere;
const back=stands.height*Math.cos(stands.tilt)+3.2;
const clamp=x=>Math.max(0,Math.min(1,x));
function smooth(a,b,x) {
  const t=clamp((x-a)/(b-a));
  return t*t*(3-2*t);
}

// Проецируем проём над стадионом вдоль солнца на поле. На открытом
// секторе границей служит последний ряд. Вес точки плавно убывает как
// 1/(1+r²)². Долю света внутри многоугольника считаем по его кромке
// (поток поля r/(1+r²)). Нет сетки проб, ступенек и чтения кадра с GPU.
export function shadedShare(plan,sun,x,z,radius) {
  let a=0,b=0,sum=0;
  for(let i=plan.length;i>=0;i--){
    const p=plan[i%plan.length], h=p.covered?p.y:back;
    const u=((p.covered?p.x:p.outerX)-h*sun.x-x)/radius;
    const v=((p.covered?p.z:p.outerZ)-h*sun.z-z)/radius;
    const area=a*v-b*u;
    if(i<plan.length && area!==0) {
      const d=Math.sqrt(area*area+(u-a)**2+(v-b)**2);
      sum+=area*Math.atan2(d,1+a*u+b*v)/d;
    }
    a=u;b=v;
  }
  return clamp(1-sum/(2*Math.PI));
}

export class PitchIris {
  constructor() {
    this.auto=true;
    this.gain=1;
    this.stops=0;
  }

  update(camera,light,ball,dt,cut) {
    const C=CONFIG.render.iris, sun=light?.state;
    const direct=sun && light.plan && this.auto
      ? light.shade*(1-sun.flood)*smooth(.08,1,sun.sun) : 0;
    const eye=camera.position;
    const axis=camera.matrixWorld.elements;
    if(!direct || eye.y<=5 || axis[9]<=.05){
      this.stops=0;
      return this.gain=1;
    }
    // Центр картинки на высоте прицела. В полёте учитываем только
    // проекцию мяча на газон. Мяч вне кадра не тянет замер за собой.
    const range=(eye.y-CONFIG.camera.lookHeight)/axis[9];
    const half=range/camera.projectionMatrix.elements[5];
    let x=eye.x-axis[8]*range,z=eye.z-axis[10]*range;
    if(ball) {
      const dx=ball.x-x,dz=ball.z-z;
      const follow=.52*(1-smooth(half,2*half,Math.hypot(dx,dz)));
      x+=dx*follow;z+=dz*follow;
    }
    const F=CONFIG.field;
    x=Math.max(-F.length/2,Math.min(F.length/2,x));
    z=Math.max(-F.width/2,Math.min(F.width/2,z));
    const shade=shadedShare(light.plan,sun,x,z,Math.max(3.4,Math.min(10,half*.48)));
    const target=C.lift*direct*smooth(5,14,eye.y)*smooth(.06,.96,shade);
    // При выходе на солнце прикрываем диафрагму быстрее. На склейке
    // и при перемотке первый кадр сразу получает экспозицию своего плана.
    const tau=target>this.stops?C.open:C.close;
    if(cut || dt<0 || dt>.25)this.stops=target;
    else this.stops+=(target-this.stops)*(-Math.expm1(-dt/tau));
    return this.gain=2**this.stops;
  }
}
