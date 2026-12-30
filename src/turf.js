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
  const contrast=T.contrast*(kind==='clean' ? .58 : 1);
  const moisture=patches(w,h,scale*4.2,scale*3.3,725);
  const shoots=patches(w,h,scale*.42,scale*.78,843);
  const growth=patches(w,h,scale*1.45,scale*1.07,1685);
  // Четыре карты могут прийти в один кадр. Красим полосами в памяти,
  // давая браузеру принять нажатие. На поле выводим только готовую карту.
  for(let y=0,i=0;y<h;y++) {
    if(y && y%48===0)await yieldUI();
    for(let x=0;x<w;x++,i+=4) {
      const tufts=shoots(x,y);
      const crown=growth(x+(.5+.5*tufts)*scale,y);
      const dry=moisture(x+(.85+.85*crown)*scale,y)+.35*crown+.24*tufts;
      const delta=(pixels[i+1]-avg)*contrast+tufts*2.5+crown*3.9;
      const soil=k*Math.min(1,Math.max(0,(pixels[i]-pixels[i+1]-warm-3)*.086));
      pixels[i]=T.green[0]+delta+soil*28+dry*5.8;
      pixels[i+1]=T.green[1]+delta-soil*24+dry*2.1;
      pixels[i+2]=T.green[2]+delta*.65-soil*13-dry*2.4;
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
  // Остатки рывков и торможений. Видны парами и короткими цепочками,
  // с разрывами. Ближняя губа старого среза успевает подсохнуть.
  for(let i=0;i<390;i++) {
    const cx=(rand()-.5)*F.length,cz=(rand()-.5)*F.width;
    const a=rand()*Math.PI*2,dx=Math.cos(a),dz=Math.sin(a);
    const steps=2+Math.floor(rand()*6),stride=.81+.46*rand();
    for(let j=0;j<steps;j++) {
      const side=(j%2?1:-1)*(.08+.14*rand()), along=j*stride+rand()*.15;
      const x=cx+dx*along-dz*side, z=cz+dz*along+dx*side;
      const bite=rand(),size=.045+.114*bite;
      if(bite<.35)continue;
      ctx.globalAlpha=(.21+.63*wear)*bite;
      ctx.fillStyle=bite>.81?'#342e1e':'#364e28';
      ctx.beginPath();
      ctx.ellipse(x,z,size,.28*size,a,0,2*Math.PI);
      ctx.fill();
      ctx.fillStyle='#b4a460';
      ctx.beginPath();
      ctx.ellipse(x+size*dx,z+size*dz,size*.42,size*.29,a+.7,0,2*Math.PI);
      ctx.fill();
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
  const stadium=pattern.kind==='stadium';
  const width=pattern.bandMeters || F.length/pattern.tones.length;
  // Первые четыре полосы от каждых ворот привязаны к вратарской
  // и штрафной. Ещё пять с каждой стороны доходят до центра поля.
  const outer=F.boxDepth/3,inner=(F.length-8*outer)/10;
  ctx.save();
  ctx.translate(ctx.canvas.width/2,ctx.canvas.height/2);
  ctx.scale(scale,scale);
  const count=rings ? Math.ceil(Math.hypot(F.length,F.width)*.5/width) : pattern.tones.length;
  const strip=(left,width,tone,start,end)=>{
    ctx.fillStyle=ctx.strokeStyle=tone<0?'#091d16':'#e3f6cb';
    ctx.globalAlpha=Math.abs(tone);
    ctx.beginPath();
    if(rings) {
      const r=left+width*.5;
      ctx.arc(0,0,r,(start??0)/r,end==null?Math.PI*2:end/r);
      ctx.lineWidth=width;
      ctx.stroke();
    } else {
      start??=-F.width*.5-1;
      end??=F.width*.5+1;
      const x=left-F.length*.5;
      const offset=z=>(stadium ? .60 : 1)*(.042*Math.sin(z*.24+left*.15)+.016*Math.cos(z*.56));
      for(let z=start;z<end;z+=2) ctx.lineTo(x+offset(z),z);
      ctx.lineTo(x+offset(end),end);
      for(let z=end;z>start;z-=2) ctx.lineTo(x+width+offset(z),z);
      ctx.lineTo(x+width+offset(start),start);
      ctx.closePath();
      ctx.fill();
    }
  };
  let from=0;
  for(let i=0;i<count;i++){
    const span=stadium ? (i<4 || i>=count-4 ? outer : inner) : width;
    const base=from,tone=pattern.tones[i%pattern.tones.length]*T.mow;
    from+=span;
    strip(base,span,tone);
    const passes=Math.round(span/2.5), step=span/passes;
    for(let j=0;j<passes;j++) {
      const x=base+j*step;
      strip(x,step,(rand()-.5)*(stadium ? .023 : .038));
      // Каток не оставляет две чёрные рельсы по всей длине поля.
      // Вмятина и блик на её краю видны лишь на части прохода.
      for(const offset of [.12,step-.24]){
        strip(x+offset,.105,-.015);
        for(let k=0;k<4;k++){
          const a=rings?rand()*Math.PI*2*(x+offset):rand()*66-35;
          const b=a+3+rand()*15;
          strip(x+offset,.093+rand()*.065,-.014-rand()*.041,a,b);
          strip(x+offset+.128,.062,.019,a,b);
        }
      }
      for(let k=0;k<14;k++) {
        const pos=x+step*rand(),a=rings?rand()*Math.PI*2*pos:rand()*69-35;
        strip(pos,.04+rand()*.17,(rand()-.5)*.044,a,a+rand()*25+2);
      }
    }
  }
  if(stadium) {
    // Участки, где виден более старый поперечный проход.
    ctx.rotate(Math.PI*.5);
    for(let j=-5;j<=5;j++) {
      const z=j*6.16, bias=(j&1) ? 1 : -1;
      for(let k=0;k<3;k++){
        const left=F.length*.5+z+k*2.054;
        strip(left,2.056,bias*(.006+.007*rand()),-53,53);
        for(let r=0;r<3;r++){
          const a=rand()*98-53;
          strip(left+.19,.12,-.013,a,a+8+rand()*25);
        }
      }
    }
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

// У микроскопических волокон и метровых пятен разный рисунок.
// R — освещённость среза, G — боковой уклон, B и A — плотность
// и мелкие перепады высоты. Все четыре канала фильтруются вместе.
export function turfGrain(n) {
  const fibre=grassFibre(n), data=new Uint8ClampedArray(n*n*4);
  const rand=generator(9723);
  const noise=new Float32Array(n*n);
  for(let i=0;i<noise.length;i++)noise[i]=rand()*2-1;
  // Размеры плитки и ячеек — степени двойки. Интерполируем через границу.
  function layer(x,y,size) {
    const mask=n/size-1, i=x/size|0, j=y/size|0;
    const next=(i+1)&mask, row=j*n, below=((j+1)&mask)*n;
    const tx=x/size-i, ty=y/size-j;
    const u=tx*tx*(3-2*tx),v=ty*ty*(3-2*ty);
    return (noise[row+i]*(1-u)+noise[row+next]*u)*(1-v)
      +(noise[below+i]*(1-u)+noise[below+next]*u)*v;
  }
  for(let y=0,i=0;y<n;y++)for(let x=0;x<n;x++,i++) {
    data[4*i]=fibre[i];
    data[4*i+1]=128+.71*(fibre[y*n+((x-1)&(n-1))]-fibre[y*n+((x+1)&(n-1))]);
    data[4*i+2]=128+78*layer(x,y,16)+52*layer(x,y,8)+36*layer(x,y,4);
    data[4*i+3]=128+88*layer(x,y,2)+44*layer(x,y,4)+26*noise[i];
  }
  return new Uint8Array(data.buffer);
}

// Плоскость и стебли используют одно направление прохода. У колец
// ось касательная, в самой центральной точке у неё нулевая длина.
export const mowerGLSL=/* glsl */`
  uniform float uMowing;
  float swath(vec2 p,float halfLength,float scatter,out vec2 nap) {
    float track=p.x+halfLength;
    nap=vec2(0.,1.);
    if(uMowing==0.) {
      float x=p.x-.025*sin(p.y*.24+track*.15)-.0096*cos(p.y*.56)+scatter*.67;
      float fromGoal=halfLength-abs(x);
      const float outer=${(CONFIG.field.boxDepth/3).toFixed(1)};
      float pass=min(4.,fromGoal/outer)+max(0.,fromGoal-4.*outer)*5./(halfLength-4.*outer);
      float roll=sin((x<0.?pass:18.-pass)*3.141593);
      return smoothstep(-.076,.076,roll)*2.-1.;
    }
    if(uMowing<0.) {
      track=length(p);
      nap=vec2(-p.y,p.x)/max(.1,track);
    } else {
      track-=.042*sin(p.y*.24+track*.15)+.016*cos(p.y*.56);
    }
    float roll=sin((track+scatter)*3.141593/abs(uMowing));
    return smoothstep(-.061,.061,roll)*2.-1.;
  }
`;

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
