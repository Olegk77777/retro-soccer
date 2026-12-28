// Оси стадиона в метрах. Солнце задаётся направлением К нему при y = 1.
// Это даёт сразу масштаб и направление, с которыми падает тень от метра роста.
import { CONFIG } from './config.js';

export function lightingChoice(asked, saved) {
  const { modes, default: fallback } = CONFIG.atmosphere.lighting;
  return [asked,saved].find(id => Object.hasOwn(modes,id)) ?? fallback;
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

// Общий контур и для видимого навеса, и для света. Козырёк собран
// пролётами над прямыми и над виражами. На стыках выступают консоли.
export const roofBay=[[0,0],[.24,.032],[.41,.115],[.45,.22],[.52,1],[.58,.24],[.62,.088],[.78,.03]];
export function roofPlan() {
  const R=CONFIG.atmosphere.roof, half=CONFIG.track.straightHalf;
  const plan=[];
  const depth=[1,.52,.72,.43,.91,.65];
  for (const sign of [1,-1]) for (const straight of [true,false]) {
    const n=straight ? R.bays : R.bendBays;
    for (let bay=0;bay<n;bay++) for (const [u,tip] of roofBay) {
      const t=(bay+u)/n;
      const arch=straight ? (2*t-1)**2 : 1;
      const tooth=depth[bay%depth.length]*tip;
      const r=R.radius+arch*R.bow-R.tooth*tooth;
      const drift=R.sweep*tooth;
      const angle=straight ? 0 : Math.PI*t;
      const cx=sign*half*(straight ? 2*t-1 : 1);
      const a=straight ? 0 : angle+drift/r;
      plan.push({
        x:cx+sign*(straight ? drift : Math.sin(a)*r), z:sign*Math.cos(a)*r,
        outerX:cx+sign*Math.sin(angle)*R.outer, outerZ:sign*Math.cos(angle)*R.outer, tip,
      });
    }
  }
  return plan;
}
