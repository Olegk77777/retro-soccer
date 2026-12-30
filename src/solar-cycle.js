// Геометрия солнца и погода зависят только от показанной секунды.
// Один и тот же эпизод в прямом эфире и при перемотке получает тот же свет.
import { CONFIG } from './config.js';
import { chance } from './light-score.js';

const mix=(a,b,t)=>a+(b-a)*t;
const clamp=x=>Math.min(1,Math.max(0,x));
function smooth(a,b,x) {
  const t=clamp((x-a)/(b-a));
  return t*t*(3-2*t);
}

export function sunlightTime(match) {
  const r=match?.replay;
  if(!r)return 0;
  return Math.max(0,(r.playing?r.playTime:r.elapsed)-(match.fixture?.started||0));
}

export function sunState(id,seconds,sky,wet) {
  const profile=CONFIG.atmosphere.lighting.modes[id];
  if(!profile.sun) return {x:0,z:0,sun:0,flood:1,dark:1,dusk:1,cover:0,warm:0,mist:0,seconds};
  if(sky==='fixed')seconds=0;
  const k=clamp(seconds/(60*CONFIG.match.realMinutes));
  const evening=id==='evening', morning=id==='morning';
  // Азимут и высоту интерполируем отдельно. На низком солнце скорость
  // движения края тени естественно растёт к концу тайма.
  const [x,z]=profile.sun, [ex,ez]=profile.until;
  const a=mix(Math.atan2(x,z),Math.atan2(ex,ez),k);
  const r=Math.tan(mix(Math.atan(Math.hypot(x,z)),Math.atan(Math.hypot(ex,ez)),k));
  // Мачты зажигают ещё при солнце, поле переходит на их свет к середине
  // второго тайма, а камера закрывает диафрагму под ночь последней. Раньше
  // всё шло одной кривой, и в сумерках кадр на минуту терял объём.
  const flood=evening?smooth(.40,.72,k):0, dark=evening?smooth(.50,.80,k):0;
  const warm=morning ? .40-.28*k : evening ? .56+.44*smooth(0,.62,k) : .32*k;
  const mist=morning ? 1-.86*smooth(.08,.81,k) : evening ? .42*(1-flood) : 0;
  // Бегущие разрывы в облаках и большие наплывы тени имеют разные периоды.
  const front=.358+.208*Math.sin(seconds*.061-.87)+.102*Math.sin(seconds*.138-1.25);
  const cover=sky==='overcast'?1:sky==='clear'||sky==='fixed'?0:front;
  const sun=(1-(evening?smooth(.41,.79,k):0))*(1-.94*smooth(.61,1,cover))*(wet ? .05 : 1);
  return {x:Math.sin(a)*r,z:Math.cos(a)*r,sun,flood,dark,dusk:evening?k:0,cover,warm:warm*(1-flood),mist,seconds};
}

// Общая бесшовная карта плотности облаков. Пять масштабов с разными
// сдвигами. Тени проходят над полем по ветру, без случайности на кадр.
export function cloudField(n) {
  const data=new Uint8Array(n*n);
  for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
    let sum=0, amp=.72;
    for(let s=4;s<=64;s*=2) {
      const x=i*s/n+.34, z=j*s/n+.57, a=Math.floor(x), b=Math.floor(z);
      const sample=(u,v)=>chance((u%s)+s*(v%s),s);
      const t=smooth(0,1,x-a);
      sum+=amp*(mix(mix(sample(a,b),sample(a+1,b),t),
        mix(sample(a,b+1),sample(a+1,b+1),t),smooth(0,1,z-b))-.5);
      amp*=.51;
    }
    data[j*n+i]=Math.round(255*clamp(.5+sum*1.27));
  }
  return data;
}
