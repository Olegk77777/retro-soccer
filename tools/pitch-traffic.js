// Подготовка исходного износа из журнала PitchDamage одного матча.
// Используется только на стенде. Игра загружает уже готовую карту.
import { CONFIG } from '../src/config.js';
import { FOOT, KEEPER, STRIKE, SLIDE, LAND } from '../src/pitch-damage.js';

const scale=8;
export const width=CONFIG.field.length*scale, height=CONFIG.field.width*scale;
const clamp=n=>Math.max(0,Math.min(1,n));

export function trafficMap(contacts) {
  const load=new Float32Array(width*height*4);
  for(const [x,z,,force,dx,dz,kind,bite] of contacts) {
    const u=x*scale+width*.5-.5,v=z*scale+height*.5-.5;
    const pressure=Math.min(1.65,force/.094)*(kind===KEEPER?1.27:kind===FOOT?1:.68);
    const turn=Math.max(.04,(bite-.1)*1.6),hard=kind===STRIKE || kind===SLIDE || kind===LAND;
    const aim=Math.atan2(dz,dx),sa=Math.sin(aim),ca=Math.cos(aim);
    for(let j=Math.max(0,Math.ceil(v-16));j<=Math.min(height-1,v+16);j++)
      for(let i=Math.max(0,Math.ceil(u-16));i<=Math.min(width-1,u+16);i++){
        const a=((i-u)*ca+(j-v)*sa)/scale;
        const b=((j-v)*ca-(i-u)*sa)/scale;
        const area=1-.25*a*a-.78*b*b;
        if(area<=0)continue;
        // Общая нагрузка, полоса торможения, след шипов и наклон ворса.
        const k=4*(i+j*width),track=clamp(1-a*a*2.1-b*b*8.3);
        const cut=clamp(1-a*a*(hard?7:19)-b*b*(hard?23:71));
        load[k]+=pressure*area*area;
        load[k+1]+=pressure*track*track*(.37+turn);
        load[k+2]+=pressure*cut*cut*(.24+.76*turn)*(hard?1.22:1);
        load[k+3]+=dz*track*track*pressure;
      }
  }
  const out=new Uint8ClampedArray(load.length);
  for(let i=0;i<load.length;i+=4) {
    const area=1-Math.exp(-load[i]*.052);
    const track=1-Math.exp(-load[i+1]*.84);
    out[i]=255*(.54*area+.56*track)/1.10;
    out[i+1]=255*(1-Math.exp(-load[i+2]*1.84));
    out[i+2]=128+127*Math.tanh(load[i+3]*1.85);
    out[i+3]=255;
  }
  return out;
}

// Вкладка с дождём, загруженной моделью и открытой обложкой.
// Забираем только данные контактов до сброса поля в конце автосимуляции.
export async function bakeTraffic(game=window.DBG) {
  const {runSim}=await import('./sim.js');
  const damage=game.scene.userData.rain.damage,write=damage.write;
  const contacts=[];
  damage.write=function(...args) {
    const n=this.count;
    const result=write.apply(this,args);
    if(this.count>n)contacts.push(this.data.slice(n*8,n*8+8));
    return result;
  };
  try {
    await runSim({matches:1,seed:1998,quiet:true,chunk:1200});
  } finally {
    damage.write=write;
  }
  if(!contacts.length)throw Error('Для записи следов нужен матч в дождь');
  const c=document.createElement('canvas');
  c.width=width;c.height=height;
  c.getContext('2d').putImageData(new ImageData(trafficMap(contacts),width,height),0,0);
  return {count:contacts.length,png:c.toDataURL()};
}
