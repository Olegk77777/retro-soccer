// Большие карты задают состояние дёрна. Мелкая фактура, проходы катка
// и известь привязаны к метрам поля и переживают любой размер экрана.
import { CONFIG } from './config.js';
import { yieldUI } from './warmup.js';

function generator(seed) {
  let x=seed;
  return ()=>((x=Math.imul(x,1664525)+1013904223>>>0)/4294967296);
}

// Разнотравье. На широком плане важны пятна разной влажности,
// а между ними — неоднородный цвет молодых и подсушенных побегов.
// Один и тот же участок на всех трёх картах износа имеет общий оттенок.
function patches(w,h,pixelWidth,pixelHeight,seed) {
  const rand=generator(seed);
  const stride=Math.ceil(w/pixelWidth)+2;
  const cells=new Float32Array(stride*(Math.ceil(h/pixelHeight)+2));
  for(let i=0;i<cells.length;i++) cells[i]=rand()*2-1;
  return (x,y)=>{
    x=x/pixelWidth;
    y=y/pixelHeight;
    const k=(x|0)+(y|0)*stride;
    x-=x|0;
    y-=y|0;
    x=x*x*(3-2*x);
    y=y*y*(3-2*y);
    return (cells[k]*(1-x)+cells[k+1]*x)*(1-y)
         + (cells[k+stride]*(1-x)+cells[k+stride+1]*x)*y;
  };
}

// Три исходника отличаются и яркостью, и цветом. Отделяем пятна
// вытоптанного дёрна от общего тона. Работаем один раз при загрузке карты.
export async function gradeTurf(ctx,kind,scale) {
  const T=CONFIG.atmosphere.pitchTexture;
  const {width:w,height:h}=ctx.canvas;
  const image=ctx.getImageData(0,0,w,h), pixels=image.data;
  let avg=0, warm=0;
  for(let i=0;i<pixels.length;i+=4) {
    avg+=pixels[i+1];
    warm+=pixels[i]-pixels[i+1];
  }
  avg/=w*h;
  warm/=w*h;
  const k=kind==='clean' ? 0 : kind==='worn' ? 1 : .32;
  const contrast=T.contrast*(kind==='clean' ? .49 : 1);
  const moisture=patches(w,h,scale*4.2,scale*3.3,725);
  const shoots=patches(w,h,scale*.38,scale*.93,843);
  // Четыре карты могут прийти в один кадр. Красим полосами в памяти,
  // давая браузеру принять нажатие. На поле выводим только готовую карту.
  for(let y=0,i=0;y<h;y++) {
    if(y && y%48===0)await yieldUI();
    for(let x=0;x<w;x++,i+=4) {
      const tufts=shoots(x,y);
      const dry=moisture(x+(.5+.5*tufts)*scale,y)+.37*tufts;
      const delta=(pixels[i+1]-avg)*contrast+tufts*3.4;
      const soil=k*Math.min(1,Math.max(0,(pixels[i]-pixels[i+1]-warm-3)*.086));
      pixels[i]=T.green[0]+delta+soil*42+dry*7.1;
      pixels[i+1]=T.green[1]+delta-soil*8+dry*2.7;
      pixels[i+2]=T.green[2]+delta*.86-soil*11-dry*3.5;
    }
  }
  ctx.putImageData(image,0,0);
  if(k>0) paintWear(ctx,w,h,scale,k);
}

function paintWear(ctx,w,h,scale,wear) {
  const rand=generator(171998);
  const F=CONFIG.field;
  ctx.save();
  ctx.translate(w/2,h/2);
  ctx.scale(scale,scale);
  // У штанг и на линии вратарской наземные следы тянутся вдоль ворот.
  // Середина и грубые стыки на флангах дают редкие одиночные срывы.
  const cluster=(cx,cz,rx,rz,count,across)=>{
    for(let i=0;i<count;i++) {
      const x=cx+(rand()+rand()+rand()-1.5)*rx;
      const z=cz+(rand()+rand()+rand()-1.5)*rz;
      // Рваный след от шипов с узким отрывом и комком на выходе.
      // Размеры сохраняются при плавной смене слоя износа.
      const size=(.029+rand()**3*.16)*(.71+.43*wear);
      const angle=across ? Math.PI*.5+rand()-.5 : rand()*Math.PI;
      const u=Math.cos(angle)*size, v=Math.sin(angle)*size;
      const wide=.15+rand()*.41;
      ctx.fillStyle=rand()<.28 ? '#403325' : rand()<.31 ? '#b89b66' : '#725737';
      ctx.globalAlpha=wear*(.09+rand()*.53);
      ctx.beginPath();
      for(let j=0;j<9;j++){
        const t=j*.69813, d=Math.cos(t)*(.52+rand()*.64);
        const r=(Math.sin(t)*(.43+rand()*.82)+.21*d*d)*wide;
        ctx.lineTo(x+u*d-v*r,z+v*d+u*r);
      }
      ctx.closePath();
      ctx.fill();
    }
  };
  for(const side of [-1,1]) {
    cluster(side*(F.length/2-.85),0,1.7,4.1,2100,true);
    cluster(side*(F.length/2-5.2),0,2.5,7.4,560,false);
    cluster(side*(F.length/2-11),0,.87,1.1,134,false);
  }
  cluster(0,0,3.6,4.1,510,false);
  // На флангах остаются короткие группы сорванной травы от разворотов.
  // Вдоль каждого из проходов много нетронутых промежутков.
  for(const side of [-1,1]) {
    for(let i=0;i<9;i++) {
      const lane=side*(F.width/2-1.8-rand()*4.8), x=(rand()-.5)*F.length;
      cluster(x,lane,.65+rand()*3.4,.14+rand()*.8,5+rand()**2*87,false);
    }
  }
  ctx.restore();
}

// Полосы не идеально параллельны. Внутри каждого прохода виден второй,
// более тонкий след прижимного валика, местами ворс поднят шипами.
export function mow(ctx,pattern,scale) {
  const rand=generator(1888);
  const F=CONFIG.field, T=CONFIG.atmosphere.pitchTexture;
  const rings=pattern.kind==='rings';
  const span=pattern.bandMeters || F.length/pattern.tones.length;
  ctx.save();
  ctx.translate(ctx.canvas.width/2,ctx.canvas.height/2);
  ctx.scale(scale,scale);
  const count=rings ? Math.ceil(Math.hypot(F.length,F.width)*.5/span) : pattern.tones.length;
  const strip=(left,width,tone)=>{
    ctx.fillStyle=ctx.strokeStyle=tone<0?'#091d16':'#e3f6cb';
    ctx.globalAlpha=Math.abs(tone);
    ctx.beginPath();
    if(rings) {
      ctx.arc(0,0,Math.max(.001,left+width*.5),0,Math.PI*2);
      ctx.lineWidth=width;
      ctx.stroke();
    } else {
      const x=left-F.length*.5;
      const offset=z=>.056*Math.sin(z*.24+left*.15)+.032*Math.cos(z*.56);
      for(let z=-36;z<=36;z+=2) ctx.lineTo(x+offset(z),z);
      for(let z=36;z>=-36;z-=2) ctx.lineTo(x+width+offset(z),z);
      ctx.closePath();
      ctx.fill();
    }
  };
  for(let i=0;i<count;i++){
    const base=i*span, tone=pattern.tones[i%pattern.tones.length]*T.mow;
    strip(base,span,tone);
    for(let j=0;j<3;j++) {
      const x=base+j*span/3;
      strip(x,span/3,(rand()-.5)*.044);
      // Колёса катка приминают траву по обеим сторонам прохода.
      for(const offset of [.13,span/3-.26]){
        strip(x+offset,.085+rand()*.065,-.032);
        strip(x+offset+.125,.065,.017);
      }
    }
    for(let j=0;j<37;j++) strip(base+span*rand(),.035+rand()*.22,(rand()-.5)*.043);
  }
  ctx.restore();
}

// Небольшая бесшовная карта, 2 масштаба пучков. Тёмное основание,
// светлый срез и общий наклон внутри каждого пучка. Не трогаем ГСЧ матча.
export function grassFibre(n) {
  const rand=generator(9807),a=new Uint8Array(n*n);
  for(let i=0;i<a.length;i++) a[i]=40+rand()*150;
  for(let i=0;i<n*n/6;i++) {
    const x=n*rand(),y=n*rand(),lean=rand()*1.8-.9;
    for(let j=0;j<3;j++) {
      const dx=lean+rand()-.5, len=3+Math.floor(rand()*10);
      const light=85+rand()*128;
      for(let k=0;k<len;k++) {
        const idx=(((y+k)&(n-1))*n)+((x+j+dx*k)&(n-1));
        a[idx]=Math.min(255,light*(.33+.93*k/len)+rand()*20);
      }
    }
  }
  return a;
}

// Расстояние до ближайшей полосы, в метрах. Линия не размазывается
// в крупном плане и не прерывается на дальней бровке. Наружная кромка
// границы поля совпадает с плоскостью ворот.
export const chalkGLSL=/* glsl */`
  uniform vec4 uPitch;
  uniform float uLine;
  float paintBox(vec2 p,vec2 size){
    vec2 d=p-size;
    return length(max(d,0.))+min(0.,max(d.x,d.y));
  }
  float chalkBand(vec2 pos, float width, float grain) {
    vec2 a=abs(pos), q=vec2(uPitch.x-a.x,a.y);
    float f=max(.001,length(fwidth(pos))*.53);
    float r=uLine*.5;
    float d=min(a.x,min(q.x-r,uPitch.y-a.y-r));
    float arc=length(q-vec2(11.,0.));
    d=min(d,abs(paintBox(q,uPitch.zw-vec2(r))));
    d=min(d,abs(paintBox(q,vec2(5.5,9.16)-r)));
    d=min(d,abs(length(pos)-9.15));
    d=min(d,max(abs(arc-9.15),uPitch.z-q.x));
    d=min(d,abs(length(uPitch.xy-a)-1.));
    d=min(d,min(arc,length(pos))-.092);
    float mark=1.-smoothstep(width-f,width+f,d+.048*grain);
    return mark*min(1.,1.38*width/f);
  }
  float chalk(vec2 pos, float grain) {
    return chalkBand(pos,uLine*.5,grain);
  }
`;

// Мяч уже получил скорость от стопы, но ещё не сделал первый шаг полёта.
// Пятка вынимает кусочек дёрна за точкой удара, не в точке приземления.
export function strikeTrace(p,v) {
  const T=CONFIG.atmosphere.pitchTexture.traces, F=CONFIG.field;
  const speed=Math.hypot(v.x,v.z);
  if(speed<=T.threshold || p.y>CONFIG.ball.radius+T.gap ||
     Math.abs(p.x)>F.length*.5 || Math.abs(p.z)>F.width*.5) return null;
  const dx=v.x/speed, dz=v.z/speed;
  const strength=Math.min(1,(speed-T.threshold)/(T.full-T.threshold));
  return {x:p.x-dx*T.offset,z:p.z-dz*T.offset,dx,dz,strength};
}
