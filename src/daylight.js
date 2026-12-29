// Оси стадиона в метрах. Солнце задаётся направлением К нему при y = 1.
// Это даёт сразу масштаб и направление, с которыми падает тень от метра роста.
import { CONFIG } from './config.js';

export function lightingChoice(asked, saved) {
  const { modes, default: fallback } = CONFIG.atmosphere.lighting;
  return [asked,saved].find(id => Object.prototype.hasOwnProperty.call(modes,id)) ?? fallback;
}

export function lightSources(id) {
  const A = CONFIG.atmosphere;
  const sun = A.lighting.modes[id].sun;
  if (sun) return [{ kind:'sun', x:sun[0], y:1, z:sun[1] }];
  const F=CONFIG.field, M=A.masts;
  const lamps=[];
  for (const sx of [-1,1]) for (const sz of [-1,1]) {
    lamps.push({
      kind:'mast', x:sx*(F.length/2+F.apron+M.marginX), y:M.height,
      z:sz*(F.width/2+F.apron+M.marginZ),
    });
  }
  return lamps;
}

export function roofPoint(sun,x,y,z) {
  const t=(CONFIG.atmosphere.roof.height-y)/sun.y;
  return { x:x+t*sun.x, z:z+t*sun.z };
}

// Четыре части овала обходятся подряд. Второе число в каждой паре
// поднимает секцию, первое задаёт долю перекрытия. Ноль открывает небо.
export function roofPlan(profile=CONFIG.atmosphere.roof) {
  const R=CONFIG.atmosphere.roof, half=CONFIG.track.straightHalf;
  const plan=[];
  for(let part=0;part<4;part++) {
    const straight=!(part%2), sign=part<2?1:-1;
    const n=straight?profile.bays:profile.bendBays;
    const [depth,lift]=profile.sides[part];
    for(let i=0;i<=2*n;i++) {
      const t=i/(2*n), bay=i/2, mid=i%2;
      const theta=straight?0:t*Math.PI;
      const dx=sign*Math.sin(theta), dz=sign*Math.cos(theta);
      const cx=sign*half*(straight?2*t-1:1);
      const arch=straight?4*t*(1-t):0;
      const cut=profile.radius+profile.bow*(1-arch);
      const r=R.outer-(R.outer-cut)*depth;
      const y=profile.height+lift+profile.rise*arch+mid*profile.bayRise;
      plan.push({
        x:cx+r*dx, y, z:r*dz, dx,dz,
        outerX:cx+R.outer*dx,outerZ:R.outer*dz,
        part,bay,end:i===2*n,covered:depth>0,
      });
    }
  }
  return plan;
}

// Доля рассеянного света на горизонтальном участке дёрна. Проецируем
// проём крыши на единичную полусферу над точкой и суммируем площади
// секторов по её основанию. Второй просвет идёт над последним рядом.
// Для каждого короткого отрезка берём высоту его середины.
export function skyView(plan,x,z,back,eaves) {
  let area=0;
  for(let i=0;i<plan.length;i++) {
    const a=plan[i],b=plan[(i+1)%plan.length];
    const ux=a.outerX-x, uz=a.outerZ-z, vx=b.outerX-x, vz=b.outerZ-z;
    const radius=((ux+vx)**2+(uz+vz)**2)*.25;
    const sector=uz*vx-ux*vz;
    area+=sector/(radius+back*back);
    if(!a.covered && !b.covered)continue;
    const ax=a.x-x,az=a.z-z,bx=b.x-x,bz=b.z-z;
    // На открытом повороте последняя грань замыкается на внешнюю кромку.
    const h=((a.covered?a.y:eaves)+(b.covered?b.y:eaves))*.5;
    area+=(az*bx-ax*bz)/(((ax+bx)**2+(az+bz)**2)*.25+h*h);
    area-=sector/(radius+eaves*eaves);
  }
  return Math.min(1,Math.max(0,area/(2*Math.PI)));
}
