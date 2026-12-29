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

// Координаты относятся к центрам текселей. Фильтрация совпадает с
// увеличением карты под камерой. Мокрая трава вне зеркала не тормозит.
export function depthAt(x,z,wear) {
  if(Math.abs(x)>F.length*.5 || Math.abs(z)>F.width*.5)return 0;
  const {width:w,height:h,data}=pitchData();
  const u=Math.max(0,Math.min(w-1,(.5+x/F.length)*w-.5));
  const v=Math.max(0,Math.min(h-1,(.5+z/F.width)*h-.5));
  const i=Math.floor(u),j=Math.floor(v);
  const a=(j*w+i)*4,b=a+(i<w-1?4:0),row=j<h-1?w*4:0;
  const l=data[a]+(data[b]-data[a])*(u-i);
  const r=data[a+row]+(data[b+row]-data[a+row])*(u-i);
  return smooth((l+(r-l)*(v-j))/255-waterLevel(wear),-.006,.135);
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

// Быстрый мяч за один такт может пересечь узкий рукав лужи. Интегрируем
// по всему отрезку, точка выброса воды — центр мокрой части пути.
export function rollingLoss(ball,x,z,vx,vz,dt,base,hit=null) {
  if(!W.wet || dt<=0 || (vx===0 && vz===0))return base;
  const dx=vx*dt*base,dz=vz*dt*base,length=Math.sqrt(dx*dx+dz*dz);
  const n=Math.max(1,Math.min(12,Math.ceil(length/.14))),wear=wearOf(ball);
  let sum=0,moment=0;
  for(let i=0;i<n;i++) {
    const t=(i+.5)/n,h=depthAt(x+dx*t,z+dz*t,wear);
    sum+=h;
    moment+=h*t;
  }
  if(!sum)return base;
  const depth=sum/n;
  if(hit) {
    hit.depth=depth;
    hit.x=x+dx*moment/sum;
    hit.z=z+dz*moment/sum;
  }
  return base*Math.exp(-depth*(W.pool.drag*dt+W.pool.perMetre*length));
}

// Приём и подведение стопы прогнозируют только наземное движение.
// На пролетающий над водой мяч поправка не распространяется.
export function nextRoll(ball,travel,roll,dt,base) {
  const p=ball.mesh.position, v=ball.vel;
  if(!W.wet || p.y>CONFIG.ball.radius || v.y>0)return base;
  return rollingLoss(ball,p.x+v.x*travel,p.z+v.z*travel,v.x*roll,v.z*roll,dt,base);
}

export function waterLanding(ball,x,z,down) {
  return W.wet && down>1.2 ? depthAt(x,z,wearOf(ball))*Math.min(1,.38+down*.092) : 0;
}
