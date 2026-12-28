// Упругая оболочка в системе координат футболиста. В покое провисание
// под тяжестью уже есть в выкройке. Храним отклонение от неё в метрах.
// 3 кольца футболки + 2 на каждую штанину. На кольце 8 узлов от груди
// в сторону левого плеча (+X). Свободы вдоль ткани и поперёк неё.
// Плюс смещение ткани и сборка у локтя каждого рукава, а также
// отставание по касательной у талии, подола и двух штанин.
const slack=[.30,.82,1];
const N = 8, ROWS = 7, SLEEVE = N*ROWS*2;
const SHEAR = SLEEVE+4;
export const SAMPLE_SIZE = SHEAR+4;
const nx = new Float32Array(N), nz = new Float32Array(N);
for (let i=0; i<N; i++) {
  nx[i] = Math.sin(i*Math.PI/4);
  nz[i] = Math.cos(i*Math.PI/4);
}
const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
const limb = () => ({
  thigh:0, arm:0, bend:0, raise:0, lastThigh:0, lastArm:0, swing:0, reach:0,
});

export class Fabric {
  constructor() {
    this.pose = new Float32Array(SAMPLE_SIZE);
    this.arms = this.pose.subarray(SLEEVE,SHEAR);
    this.shear = this.pose.subarray(SHEAR);
    this.shell = this.pose.subarray(0,SLEEVE);
    this.velocity = new Float32Array(SAMPLE_SIZE);
    this.force = new Float32Array(SLEEVE);
    this.prev = new Float32Array(SAMPLE_SIZE);
    this.end = new Float32Array(SAMPLE_SIZE);
    this.live = new Float32Array(SAMPLE_SIZE);
    this.limbs = [limb(),limb()];
    this.reset();
  }

  reset() {
    this.ready = this.rewound = false;
    this.vx = this.vz = this.yaw = this.height = this.twist = this.inhale = 0;
    this.ax = this.az = this.ay = this.vy = this.spin = 0;
    this.downX=this.downZ=this.omega=this.alpha=0;
    this.pose.fill(0);
    this.velocity.fill(0);
    for (const leg of this.limbs) Object.assign(leg,limb());
  }

  advance(dt) {
    if (!(dt>0)) return;
    this.resume();
    // В матче dt = 1/60. Скачок после остановки стенда не создаёт импульса.
    if (!this.ready || dt>.1) {
      this.x0=this.vx; this.z0=this.vz; this.y0=this.height; this.turn0=this.twist;
      this.yaw0=this.yaw;
      this.vy=this.omega=this.alpha=0;
      for (const leg of this.limbs) {
        leg.lastThigh=leg.thigh;
        leg.lastArm=leg.arm;
      }
      this.ready=true;
    }
    dt=Math.min(dt,.1);
    const s=Math.sin(this.yaw), c=Math.cos(this.yaw);
    const fx=-this.vx*c+this.vz*s, fz=-this.vz*c-this.vx*s;
    const speed=Math.min(10,Math.hypot(fx,fz));
    // Инерция из изменения скорости на поле. Поворот на месте не может
    // сгенерировать продольное ускорение. При ударе ограничиваем импульс.
    const filter=1-Math.exp(-dt*28);
    const dx=(this.x0-this.vx)/dt, dz=(this.z0-this.vz)/dt;
    // Момент инерции от поворота всего корпуса. Короткая дуга на
    // переходе через ±π, отдельное торможение относительно каждого шва.
    const turn=this.yaw-this.yaw0;
    const rate=clamp(Math.atan2(Math.sin(turn),Math.cos(turn))/dt,-9,9);
    this.alpha+=filter*(clamp((rate-this.omega)/dt,-135,135)-this.alpha);
    this.omega=rate;
    this.yaw0=this.yaw;
    this.ax+=filter*(clamp(c*dx-s*dz,-48,48)-this.ax);
    this.az+=filter*(clamp(s*dx+c*dz,-48,48)-this.az);
    const vy=clamp((this.height-this.y0)/dt,-4,4);
    this.ay+=filter*(clamp((this.vy-vy)/dt,-36,36)-this.ay);
    this.spin+=filter*(clamp((this.twist-this.turn0)/dt,-6,6)-this.spin);
    this.x0=this.vx; this.z0=this.vz; this.vy=vy; this.y0=this.height; this.turn0=this.twist;
    for (const leg of this.limbs) {
      leg.swing+=filter*(clamp((leg.thigh-leg.lastThigh)/dt,-11,11)-leg.swing);
      leg.reach+=filter*(clamp((leg.arm-leg.lastArm)/dt,-10,10)-leg.reach);
      leg.lastThigh=leg.thigh;
      leg.lastArm=leg.arm;
    }
    // Давление встречного потока растёт с квадратом скорости. Впереди
    // ткань прижата, за спиной раздувается. Движение бедра меняет местный
    // поток и трением поднимает переднюю половину края над коленом.
    const x=fx*speed*.144 + this.ax*.53, z=fz*speed*.144 + this.az*.53;
    for (let row=0; row<ROWS; row++) {
      const shirt=row<3, edge=row===4 || row===6;
      const leg=shirt ? null : this.limbs[row<5 ? 0:1];
      const freedom = shirt ? slack[row] : edge ? .81 : .32;
      const move = leg ? leg.swing : this.spin;
      const lift = leg ? Math.max(0,leg.thigh) : 0;
      for (let i=0; i<N; i++) {
        const j=(row*N+i)*2;
        let pressure = x*nx[i]+z*nz[i];
        if (leg) {
          pressure -= move*.87*nz[i];
          this.force[j+1]=freedom*(this.ay*.19+lift*(8.6+8.2*nz[i])+.52*move*nz[i]);
        } else {
          // Перекос при противоходе таза и плеч. Перед поднимается от колена.
          const l=this.limbs[0], r=this.limbs[1];
          const knee=.5*((1+nx[i])*l.thigh+(1-nx[i])*r.thigh);
          const tug=l.raise*Math.max(0,nx[i])+r.raise*Math.max(0,-nx[i]);
          pressure += move*.98*nx[i]*nz[i]+this.inhale*(2-row)*1.3+
            3.96*(this.downX*nx[i]+this.downZ*nz[i]);
          this.force[j+1] = freedom*tug*(9.7-1.7*row);
          this.force[j+1] += freedom*(this.ay*.18 + .74*move*nx[i]
            + 5.6*Math.max(0,knee)*Math.max(0,nz[i]));
        }
        const radius=shirt ? .142:.085;
        this.force[j]=freedom*(pressure+radius*.39*rate*rate);
      }
    }

    // Упругие связи по кольцу и вдоль швов. Сначала все импульсы, затем
    // все позиции, иначе на одном из боков волна опережала бы другой.
    const count=Math.ceil(dt*90), h=dt/count;
    const damp=Math.exp(-h*16);
    const p=this.pose,v=this.velocity;
    for (let sub=0; sub<count; sub++) {
      for (let row=0; row<ROWS; row++) {
        const lo=row*16;
        const up=row===0 || row===3 || row===5;
        const down=row===2 || row===4 || row===6;
        for (let i=lo; i<lo+16; i++) {
          const side=p[i===lo || i===lo+1 ? i+14 : i-2]+p[i>=lo+14 ? i-14 : i+2];
          const along=(up ? 0 : p[i-16]) + (down ? p[i] : p[i+16]);
          const a=this.force[i]-390*p[i] + 88*(side-2*p[i])+139*(along-2*p[i]);
          v[i]=(v[i]+a*h)*damp;
        }
      }
      for (let k=0;k<2;k++) {
        const {reach,bend}=this.limbs[k], j=SLEEVE+k*2;
        v[j]=(v[j]+h*(.043*fz*speed-.52*reach+.14*this.az-790*p[j]))*damp;
        v[j+1]=(v[j+1]+h*(8*bend-730*p[j+1]))*damp;
      }
      // Сдвиг по касательной. У талии есть опора на грудную клетку,
      // у подола только связь с поясом. При торможении он обгоняет таз.
      const drag=.68*this.alpha+9.8*rate;
      const pull=127*(p[SHEAR+1]-p[SHEAR]);
      v[SHEAR]=(v[SHEAR]+h*(-.039*drag-.44*this.spin+pull-498*p[SHEAR]))*damp;
      v[SHEAR+1]=(v[SHEAR+1]+h*(-.095*drag-pull-355*p[SHEAR+1]))*damp;
      for(let k=0;k<2;k++) {
        const i=SHEAR+2+k;
        v[i]=(v[i]+h*(-.045*drag-572*p[i]))*damp;
      }
      for (let i=0; i<SAMPLE_SIZE; i++) {
        // Односторонний контакт с телом. У штанин и футболки разный
        // запас до кожи. На пределе гасится только нормальная скорость.
        const radial=i<SLEEVE && !(i&1);
        const low=radial ? (i<48 ? -.004 : -.005) : -.015;
        const high=i>=SLEEVE ? .015 : radial ? .029 : .031;
        const d=p[i]+v[i]*h;
        p[i]=clamp(d,low,high);
        if (d<low || d>high) v[i]=0;
      }
    }
  }

  // Временный кадр между двумя шагами. Реальные скорости не трогаем.
  capture() { this.prev.set(this.pose); }
  show(k) {
    this.end.set(this.pose);
    for (let i=0;i<SAMPLE_SIZE;i++) this.pose[i]=this.prev[i]+k*(this.end[i]-this.prev[i]);
  }
  restore() { this.pose.set(this.end); }

  // Один байт на отклонение, шаг четверть миллиметра, 2.3 МиБ на весь
  // 30-секундный буфер. Повтор показывает запись без запуска симуляции.
  write(data, at) {
    for (let i=0;i<SAMPLE_SIZE;i++) data[at+i]=Math.round(this.pose[i]*4000);
  }
  resume() {
    if (this.rewound) this.pose.set(this.live);
    this.rewound=false;
  }
  read(data, a, b, k, end=data) {
    if (!this.rewound) this.live.set(this.pose);
    this.rewound=true;
    for (let i=0;i<SAMPLE_SIZE;i++) this.pose[i]=(data[a+i]+(end[b+i]-data[a+i])*k)/4000;
  }
}
