// Тот же рельеф читают шейдер, мяч, вратарь и стопы. Единственная
// копия массива на матч, без зависимости от камеры и чтения с видеокарты.
import { CONFIG } from './config.js';
import { pitchRelief } from './pitch-relief.js';

const W=CONFIG.weather, F=CONFIG.field;
let map;
export const pitchData=()=>map??=pitchRelief();
export const waterLevel=wear=>.755-.215*wear;
function smooth(v,a,b) {
  const k=Math.min(1,Math.max(0,(v-a)/(b-a)));
  return k*k*(3-2*k);
}

// Мяч и бутса опираются на соседние точки рельефа, в том числе на шве следа.
function read(data,a,b,row,u,v) {
  const l=data[a]+(data[b]-data[a])*u;
  const r=data[a+row]+(data[b+row]-data[a+row])*u;
  return (l+(r-l)*v)/255;
}

export function depthAt(x,z,wear,field=null,out=null) {
  if(Math.abs(x)>F.length*.5 || Math.abs(z)>F.width*.5){
    if(out)out.mud=out.ridge=0;
    return 0;
  }
  const {width:w,height:h,data}=pitchData();
  const u=Math.max(0,Math.min(w-1,(.5+x/F.length)*w-.5));
  const v=Math.max(0,Math.min(h-1,(.5+z/F.width)*h-.5));
  const i=Math.floor(u), j=Math.floor(v), du=u-i, dv=v-j;
  const a=j*w+i,b=a+(i<w-1?1:0),row=j<h-1?w:0;
  const depth=smooth(read(data,4*a,4*b,4*row,du,dv)-waterLevel(wear),-.006,.135);
  if(out) {
    // Та же глина, влажность и рваная кромка, что у материала стадиона.
    // На живом ворсе одного шага недостаточно, чтобы проступила грязь.
    const soil=read(data,4*a+1,4*b+1,4*row,du,dv);
    const wet=read(data,4*a+2,4*b+2,4*row,du,dv);
    const bare=smooth(soil,.38,.85)*(.07+.81*wear);
    const force=field ? read(field.pressure,a,b,row,du,dv)*(.71+.4*wear) : 0;
    const rim=field ? read(field.rim,a,b,row,du,dv) : 0;
    const grain=force ? read(data,4*a+3,4*b+3,4*row,du,dv) : .5;
    const roots=smooth(force*(.27+.93*soil+.38*wet+1.04*(grain-.5)),.25,.69);
    // В глубокой луже основную работу уже сделала вода.
    out.mud=Math.max(bare,roots*(.55+.45*wet),.55*rim)*(1-.86*depth);
    // На разбитом участке мяч задевает уцелевшие пучки у края.
    // В самой колее размокшая земля продавливается под мячом.
    const tuft=smooth(force,.4,.72)*smooth(grain,.65,.88)*(1-.55*Math.max(bare,roots));
    out.ridge=Math.max(rim,tuft)*(1-depth);
  }
  return depth;
}

// По краям низины есть брызги, даже если для сопротивления воды ещё мало.
// x — плёнка и лужи, y — доля земли в брызгах, z — глубина стоячей воды.
export function surfaceAt(p,wear,out) {
  const {width,height,data}=pitchData();
  const x=Math.floor(width*(.5+p.x/F.length)),z=Math.floor(height*(.5+p.z/F.width));
  if(x<0 || z<0 || x>=width || z>=height)return out.set(.4,0,0);
  const k=(z*width+x)*4;
  const level=data[k]/255-waterLevel(wear);
  const water=.31+.36*data[k+2]/255+.63*smooth(level,-.063,.046);
  const soil=smooth(data[k+1]/255,.25,.87)*(.26+.74*wear);
  return out.set(Math.min(1.12,water),soil*water,depthAt(p.x,p.z,wear));
}

function wearOf(ball) {
  return ball.getPitchWear?.()??CONFIG.atmosphere.pitchWear.default;
}

// У бутсы и мяча одна карта. В повторе физику не считаем заново.
export function footing(ball,x,z,out) {
  out.depth=depthAt(x,z,wearOf(ball),ball.pitchDamage?.surface,out);
  return out;
}

// Быстрый мяч может пересечь всю кромку за такт. Сопротивление суммируем
// вдоль пути, импульс даём только на входе в бугор, один раз за пересечение.
export function rollingLoss(ball,x,z,vx,vz,dt,base,hit=null) {
  hit??={};
  hit.lift=hit.depth=hit.mud=0;
  if(!W.wet || dt<=0 || (vx===0 && vz===0))return base;
  const dx=vx*dt*base,dz=vz*dt*base,length=Math.sqrt(dx*dx+dz*dz);
  const field=ball.pitchDamage?.surface,wear=wearOf(ball),B=W.bump;
  const speed=length/dt, liftable=field && speed>B.minSpeed;
  const n=Math.max(1,Math.min(24,Math.ceil(length/(liftable ? .09 : .14))));
  let sum=0,moment=0,soil=0,prev=0;
  for(let i=0;i<(liftable?n+1:n);i++){
    const t=liftable ? i/n : (i+.5)/n;
    const weight=liftable && (i===0 || i===n) ? .5 : 1;
    const h=depthAt(x+dx*t,z+dz*t,wear,field,hit);
    sum+=h*weight;
    moment+=h*t*weight;
    soil+=hit.mud*weight;
    if(liftable && i>0 && !hit.lift && prev<B.lip && hit.ridge>=B.lip) {
      const impulse=B.minLift+(B.maxLift-B.minLift)*smooth(speed,B.minSpeed,B.fullSpeed);
      // Скользящее касание пологого края слабее удара поперёк борозды.
      const slope=Math.min(1,(hit.ridge-prev)*n*.21/length);
      hit.lift=impulse*(B.glancing+(1-B.glancing)*slope)*(1-B.soften*hit.mud)*(1-h);
    }
    prev=hit.ridge;
  }
  hit.depth=sum/n;
  hit.mud=soil/n;
  if(sum){
    hit.x=x+dx*moment/sum;
    hit.z=z+dz*moment/sum;
  }
  // Часть горизонтального импульса уходит вверх, часть — на смятие грунта.
  let roll=base;
  if(hit.lift)roll*=Math.sqrt(1-(hit.lift/speed)**2)*Math.exp(-B.loss*hit.lift);
  if(sum || soil)roll*=Math.exp(-hit.depth*(W.pool.drag*dt+W.pool.perMetre*length)
    -hit.mud*(W.mud.drag*dt+W.mud.perMetre*length));
  return roll;
}

// Приём и подведение стопы прогнозируют только наземное движение.
// На пролетающий над водой мяч поправка не распространяется.
export function nextRoll(ball,travel,roll,dt,base) {
  const p=ball.mesh.position, v=ball.vel;
  if(!W.wet || p.y>CONFIG.ball.radius || v.y>0)return base;
  return rollingLoss(ball,p.x+v.x*travel,p.z+v.z*travel,v.x*roll,v.z*roll,dt,base);
}

export function waterLanding(ball,x,z,down,hit={}) {
  if(!W.wet || down<=1.2){hit.mud=0;return 0;}
  return depthAt(x,z,wearOf(ball),ball.pitchDamage?.surface,hit)*Math.min(1,.38+down*.092);
}

// Возвращаем отдельно отскок и потерю хода. Брызги по-прежнему
// зависят только от стоячей воды, глина сама по себе их не вызывает.
export function groundBounce(ball,x,z,down,hit) {
  const pool=waterLanding(ball,x,z,down,hit);
  hit.depth=pool;
  hit.x=x;hit.z=z;
  hit.roll=(1-W.pool.impact*pool)*(1-W.mud.impact*hit.mud);
  return down*CONFIG.ball.bounce*(1-W.pool.bounce*pool)*(1-W.mud.bounce*hit.mud);
}
