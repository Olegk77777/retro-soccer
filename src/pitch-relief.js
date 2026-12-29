// Рельеф дёрна в метрах поля. Одна карта для всей площадки, без плиток.
// R — глубина впадины, G — потеря травы, B — влажность, A — неровности края.
// Храним непрерывные значения. Уровень воды, износ, грязь и блики выбираются
// уже при отрисовке. Один склон читается и в солнце, и под дождём.
import { CONFIG } from './config.js';

function groundNoise() {
  let state=171998;
  const table=new Float32Array(65536);
  for(let i=0;i<table.length;i++) {
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    table[i]=state/2147483648-1;
  }
  return (x,z)=>{
    const i=Math.floor(x), j=Math.floor(z);
    const row=((i*373+j*9871) & 65535);
    x-=i;z-=j;
    x*=x*(3-2*x);
    z*=z*(3-2*z);
    const a=table[row],b=table[(row+9871)&65535];
    return (a+(table[(row+373)&65535]-a)*x)*(1-z)
      +(b+(table[(row+10244)&65535]-b)*x)*z;
  };
}

const sat=x=>Math.max(0,Math.min(1,x));
function hollow(x,z) {
  const d=Math.max(0,1-x*x-z*z);
  return d*d*(2.6-1.6*d);
}

export function pitchRelief(scale=8) {
  const F=CONFIG.field, w=Math.round(F.length*scale), h=Math.round(F.width*scale);
  const data=new Uint8Array(w*h*4), noise=groundNoise();
  for(let j=0,k=0;j<h;j++) for(let i=0;i<w;i++,k+=4) {
    const x=(i+.5-w*.5)/scale, z=(j+.5-h*.5)/scale;
    // Поворот осей на каждом масштабе и искривление местной сетки.
    const a=noise(.072*x+.039*z+8,.068*z-.05*x);
    const b=noise(.065*z-.031*x-35,.081*x+.042*z+14);
    const u=x+a*1.85, v=z+b*2.6;
    const low=noise(u*.097-v*.132+17,u*.178+v*.11);
    const mid=noise(u*.44+v*.138+91,.34*v-.18*u+18);
    const ridge=noise(x*1.54+z*.61+mid+.68, z*1.04-x*.96+low);
    const fleck=noise(4.27*z-.87*x,3.63*x+1.33*z);
    // Створ, вытоптанный выход вратаря и место пенальти — три разных следа.
    // У разных ворот различаются уклон грунта и ширина разбега.
    const end=F.length*.5-Math.abs(x), side=x<0?-1:1;
    const cross=z+.92*mid+1.14*a+.40*ridge;
    const t=end+.77*low+.71*mid+.34*ridge;
    const crease=hollow((t-1.36-side*.43-.041*cross*cross+.19*cross*side)/2.86,(cross-.67*side)/(5.9-side*.83));
    const run=hollow((t-5.2)/6.4,(cross+.31*t*side+.54*low)/3.7);
    const channel=side>0 ? hollow((t-8.67)/5.46,(cross-.26*(t-9)-.84)/3.35)
      : hollow((t-6.9)/5.05,(cross+.43*(t-8)+.15)/2.78);
    const spot=hollow((t-11)/1.62,cross/1.48);
    const middle=hollow((x+.56*mid+.27*z)/4.1,(z+.43*ridge-.46)/3.48);
    const shoulder=F.width*.5-Math.abs(z);
    const flank=hollow((shoulder-1.83-.59*low-.23*ridge)/2.13,0)*sat(.47+.5*b-.46*low);
    const press=(.72*crease+.39*run+.34*spot+.46*middle+.34*flank)*(.92+.39*ridge+.21*low);
    // Несколько протяжённых низин пересекают проходы косилки под углом.
    // Между ними вода уходит в землю, влажная трава сохраняет цвет.
    const X=x+mid*.83+ridge*.32, Z=z+.62*low+.39*ridge;
    const rut=hollow((X+35.8)*.13,(Z+.34*X-11.7)*.57)
      +hollow((X-27)*.084,(Z-.25*X+32)*.43)
      +hollow((X-14)*.122,(Z+.19*X-22)*.48);
    const bank=.34*flank+.092*sat(1-shoulder/7);
    const damp=sat(.46+.25*a+.14*b+.29*low+.12*mid+.23*press+bank*.58);
    const mark=.085+.12*low+.18*mid+.15*ridge+.09*fleck;
    const wear=sat(mark+press+.31*channel+.18*rut);
    // Канавки вдоль пробежек и плотные островки корней. Метровые
    // пласты нарушают контур воды, мелкие срывы возвращают траву у берега.
    const seam=noise(x*.51-low,1.63*z+.21*x+.43*mid);
    const roots=(seam*.13+.067*ridge+.089*fleck)*sat(run+channel+crease+rut+.39*flank);
    // У центрального круга раскисают два вытоптанных пути разбега.
    // У самой отметки остаётся небольшой гребень.
    const basin=hollow((x+1.12+.43*mid+.23*ridge+.45*(z-1.22))/2.48,
      (z-1.33+.20*ridge+.25*mid)/1.21);
    const fork=hollow((x-1.71-.5*ridge+.54*z)/1.98,(z+.65-.19*mid-.26*ridge)/1.01);
    const centre=(.28*basin+.32*fork)*sat((x*x+z*z)*1.85)*(.98+.24*seam+.13*fleck);
    const pit=centre+.137+.313*damp+.126*mid+.10*ridge+.046*fleck+
      .354*crease+.231*run+.077*spot+.24*middle+.305*rut+.514*bank+roots+
      channel*(side>0 ? .347+.14*low : .21+.13*mid);
    data[k]=Math.round(255*sat(pit));
    data[k+1]=Math.round(255*wear);
    data[k+2]=Math.round(255*damp);
    data[k+3]=Math.round(255*sat(.5+.31*ridge+.22*fleck+.09*b));
  }
  return {data,width:w,height:h};
}
