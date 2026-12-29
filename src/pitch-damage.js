// Журнал мокрого газона общий для матча и его повторов. Часы повтора
// сквозные, включая перерыв, смену сторон и замену состава.
import { CONFIG } from './config.js';

export const FOOT=0, STRIKE=1, SLIDE=2, LAND=3, KEEPER=4;
const F=CONFIG.field;
const sat=x=>Math.min(1,Math.max(0,x));

// Шип попадает то в корень, то в мягкую землю. Собственный разброс
// не расходует генератор решений игроков и одинаков при любой частоте кадров.
function scatter(i) {
  let h=Math.imul(i+739,0x9e3779b1);
  h=Math.imul(h^(h>>>16),0x85ebca6b);
  return ((h^(h>>>13))>>>0)/4294967296;
}

export class PitchDamage {
  constructor() {
    this.data=new Float32Array(0);
    this.reset();
  }
  reset() {
    this.count=0;
    this.soles=new WeakMap();
  }
  // У вратаря нет фиксатора опоры полевого игрока. Ловим момент,
  // когда после подъёма носок вернулся к земле. Две высоты гасят дрожание.
  plant(leg,t,height) {
    let sole=this.soles.get(leg);
    if(!sole) {
      sole={up:true,time:-1};
      this.soles.set(leg,sole);
    }
    if(height>.062)sole.up=true;
    if(!sole.up || height>.027)return false;
    sole.up=false;
    if(t-sole.time<.16)return false;
    sole.time=t;
    return true;
  }
  // Два вектора для карты и для летящих комьев. Храним только контакты,
  // без копирования текстуры поля при каждом голе.
  write(t,x,z,dx,dz,load,kind,bite) {
    if(Math.abs(x)>=F.length*.5 || Math.abs(z)>=F.width*.5)return;
    const i=this.count*8;
    if(i===this.data.length) {
      const next=new Float32Array(Math.max(8192,i*2));
      next.set(this.data);
      this.data=next;
    }
    const a=this.data;
    a[i]=x;a[i+1]=z;a[i+2]=t;a[i+3]=load;
    a[i+4]=dx;a[i+5]=dz;a[i+6]=kind;a[i+7]=bite;
    this.count++;
  }
  foot(t,x,z,vx,vz,ground,turn,keeper) {
    const speed=Math.hypot(vx,vz);
    if(speed<.35)return;
    const run=sat(speed/8), brake=sat(Math.abs(turn));
    const soil=sat(.57*ground.x+.55*ground.y+.26*ground.z);
    const stress=sat(.63*run+.62*brake+.23*soil);
    const tooth=scatter(this.count);
    const force=(.041+.063*run+.039*brake)*(.71+.76*soil);
    const wet=keeper?1.05+.86*soil:1;
    const scale=6/CONFIG.match.realMinutes;
    const load=force*(.78+.44*tooth)*scale*wet;
    // Лишь изредка бутса подрывает целый пучок. Сильный тормозящий
    // шаг цепляет траву заметно чаще ровного бега.
    const lift=tooth<.043*stress**3*(1-.68*ground.z)*Math.sqrt(scale);
    const bite=lift ? .57+.39*stress :
      (.085+.38*stress)*(.42+.58*tooth)*Math.min(1.12,Math.sqrt(scale));
    this.write(t,x,z,-vx/speed,-vz/speed,load,keeper?KEEPER:FOOT,bite);
  }
  cut(t,x,z,vx,vz,power,kind) {
    const l=Math.hypot(vx,vz);
    const k=sat(power);
    this.write(t,x,z,l>.001?vx/l:1,l>.001?vz/l:0,
      .12+.12*k,kind,.56+.44*k);
  }
  endAt(t) {
    // И время позы, и время контакта проходят через Float32.
    const end=Math.fround(t);
    let lo=0,hi=this.count;
    if(hi && this.data[hi*8-6]<=end)return hi;
    while(lo<hi) {
      const i=(lo+hi)>>>1;
      if(this.data[i*8+2]<=end)lo=i+1;
      else hi=i;
    }
    return lo;
  }
}
