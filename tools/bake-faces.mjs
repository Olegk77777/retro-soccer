// Карта кожи одного лица на цилиндрической UV головы из build-player-mesh.py.
// node tools/bake-faces.mjs <папка с 1.png … 9.png> [p10 p21 irises pores strands …]. Нужен ffmpeg.
// Исходники — листы с вымышленными взрослыми персонажами, в раздачу не входят.
//
// Снимок сделан анфас и покрывает только середину лица. Карта закрывает всю
// видимую кожу: лоб до волос, виски, щёки до уха и край под челюстью. За
// границей снимка общий тон продолжается плавно и сходится к среднему тону
// щеки, тем же тоном закрашены уши, затылок и шея. Поры и веснушки там
// набираются из щеки и челюсти того же человека. Свет студии и блики сняты:
// в матче их рисует материал.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

export const sheets=JSON.parse(readFileSync(new URL('./face-landmarks.json',import.meta.url)));
export const W=768, H=640;
// Полуразмах по углу, верх и низ в миллиметрах от линии глаз. Те же числа
// читает шейдер в gaze.js.
export const SPAN={angle:1.75, top:75, bottom:-118};
const sat=x=>Math.max(0,Math.min(1,x));
function ramp(a,b,x) {
  const t=sat((x-a)/(b-a));
  return t*t*(3-2*t);
}
const mix=(a,b,t)=>a+(b-a)*t;
const center=(a,b)=>(a+b)/2;

// Монотонная кубическая интерполяция. Мягкая производная нужна и для
// рельефа кожи: линейная растяжка между ключами оставляет грань на скуле.
function curve(x,k,v) {
  const n=k.length-1;
  let i=0;
  while(i<n-1 && x>k[i+1])i++;
  const length=k[i+1]-k[i],t=sat((x-k[i])/length);
  const slope=j=>(v[j+1]-v[j])/(k[j+1]-k[j]);
  const mid=(a,b)=>a*b<=0?0:2*a*b/(a+b);
  const s=slope(i),l=i?mid(slope(i-1),s):s,r=i+1<n?mid(s,slope(i+1)):s;
  return mix(v[i],v[i+1],t*t*(3-2*t))+length*t*(1-t)*(l*(1-t)-r*t);
}

// Единицы — радианы относительно переносицы и миллиметры от высоты глаз.
// В исходнике каждый глаз размечен от виска к носу, координаты в пикселях
// своей ячейки. Разные стороны лица всегда получают свои координаты.
export function project(id,angle,h) {
  const d=sheets[id], right=+(angle>0),sign=right?1:-1;
  const {eyes,nose,mouth}=d;
  const e=eyes[right],a=Math.abs(angle),t=(a-.425)/.188;
  const midX=center(eyes[0][5],eyes[1][5]), midY=center(eyes[0][6],eyes[1][6]);
  const across=curve(a,[0,.237,.425,.613,.87,1.30],
    [midX,e[5],e[2],e[0],mix(e[0],midX+sign*310,.54),midX+sign*313]);
  const centerNose=center(nose[0],nose[2]);
  const wing=nose[right*2], corner=mouth[right*4];
  const bridge=curve(a,[0,.153,.30,.59,1.30],
    [centerNose,wing,wing+sign*47,centerNose+sign*182,centerNose+sign*308]);
  const lips=curve(a,[0,.395,.68,.96,1.30],
    [mouth[2],corner,mix(corner,mouth[2]+sign*235,.56),mouth[2]+sign*231,mouth[2]+sign*277]);
  const noseX=mix(bridge,across,ramp(.29,.8,a));
  const x=mix(mix(across,noseX,ramp(-4,-36,h)),lips,ramp(-38,-61,h));
  const arch=Math.pow(Math.max(0,1-t*t),.70);
  const eyeLine=mix(midY,mix(e[6],e[1],sat(.5+.5*t)),ramp(0,.22,a));
  const lid=mix(eyeLine,e[3],arch);
  const water=mix(eyeLine,e[4],arch);
  const noseY=mix(center(nose[1],nose[3]),nose[1+2*right],ramp(0,.15,a));
  const lipY=mouth[3]+ramp(0,.395,a)*(mouth[1+right*4]-mouth[3]);
  const eyebrow=mix(midY-70,e[3]-50,ramp(0,.24,a));
  const weight=ramp(1.17,.9,Math.abs(t));
  // Линии ресниц остаются на двух подвижных кромках. По центру
  // щели берём кожу века. Сам глаз строит gaze.js по направлению взгляда.
  const top=mix(eyeLine-22,lid-4.0,weight);
  const bottom=mix(eyeLine+15,water+4.0,weight);
  let y;
  if(h>=4.8) {
    y=curve(h,[4.8,15,40,54],[top,eyebrow,eyebrow-106,eyebrow-165]);
  } else if (h>-3.75) {
    const part=sat((h+3.75)/8.55);
    y=mix(mix(bottom,top,part),top-10*Math.sin(Math.PI*part),weight);
  } else {
    const tail=mix(lipY+199,lipY+149,ramp(0,.61,a));
    y=curve(-h,[3.75,16,37.9,62,106,115],
      [bottom,mix(bottom,noseY,.355),noseY,lipY,tail,tail+29]);
  }
  // Доля самого снимка. У края силуэта кожа стоит ребром, выше бровей
  // кадр кончается, под подбородком и за краем челюсти лежит тень.
  const low=ramp(-64,-100,h);
  const fade=ramp(5,34,y)*ramp(622,588,y)*ramp(24,58,Math.min(x,626-x))
    *ramp(mix(1.10,.80,low),mix(.84,.50,low),a)*ramp(-112,-92,h)*ramp(40,28,h);
  return {x,y,fade};
}

const atlasDir=fileURLToPath(new URL('../textures/faces/',import.meta.url));
const linear=c=>c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
const encode=c=>c<=.0031308 ? c*12.92 : 1.055*c**(1/2.4)-.055;
const light=c=>.21*c[0]+.72*c[1]+.07*c[2];
const MM=(SPAN.top-SPAN.bottom)/H, RAD=2*SPAN.angle/W, ROUND=88*RAD;   // мм на строку, радиан и мм на столбец

// Нормированное размытие: точки без веса не дают ни цвета, ни тёмной каймы.
function blur(src,weight,mm) {
  const out=new Float32Array(W*H*3), sum=new Float32Array(W*H), tmp=new Float32Array(W*H*3), tw=new Float32Array(W*H);
  const pass=(a,aw,b,bw,sigma,dx,dy)=>{
    const reach=Math.ceil(2.6*sigma), k=[];
    for(let d=-reach;d<=reach;d++)k.push(Math.exp(-.5*(d/sigma)**2));
    for(let y=0;y<H;y++) for(let x=0;x<W;x++) {
      let r=0,g=0,c=0,w=0;
      for(let d=-reach;d<=reach;d++) {
        const u=x+d*dx, v=y+d*dy;
        if(u<0||v<0||u>=W||v>=H) continue;
        const i=v*W+u, q=k[d+reach];
        r+=a[3*i]*q; g+=a[3*i+1]*q; c+=a[3*i+2]*q; w+=aw[i]*q;
      }
      const i=y*W+x;
      b[3*i]=r; b[3*i+1]=g; b[3*i+2]=c; bw[i]=w;
    }
  };
  const first=new Float32Array(W*H*3);
  for(let i=0;i<W*H;i++) for(let k=0;k<3;k++) first[3*i+k]=src[3*i+k]*weight[i];
  pass(first,weight,tmp,tw,mm/ROUND,1,0);
  pass(tmp,tw,out,sum,mm/MM,0,1);
  for(let i=0;i<W*H;i++) for(let k=0;k<3;k++) out[3*i+k]/=Math.max(1e-6,sum[i]);
  return {color:out,weight:sum};
}

// Плавное значение для пятен неоднородности, период в клетках.
function cloud(x,y,seed) {
  const at=(i,j)=>{ const n=Math.sin(i*127.1+j*311.7+seed*74.7)*43758.5453; return n-Math.floor(n); };
  const i=Math.floor(x), j=Math.floor(y), u=ramp(0,1,x-i), v=ramp(0,1,y-j);
  return mix(mix(at(i,j),at(i+1,j),u),mix(at(i,j+1),at(i+1,j+1),u),v);
}

// Продолжение тона за границу снимка: пирамида сводит кожу до одной точки и
// обратно, пустые места получают цвет ближайших соседей без ступеней.
function extend(color,weight) {
  const levels=[{w:W,h:H,c:color,q:weight}];
  while(levels.at(-1).w>2 || levels.at(-1).h>2) {
    const a=levels.at(-1), w=Math.max(1,Math.ceil(a.w/2)), h=Math.max(1,Math.ceil(a.h/2));
    const c=new Float32Array(w*h*3), q=new Float32Array(w*h);
    for(let y=0;y<a.h;y++) for(let x=0;x<a.w;x++) {
      const i=y*a.w+x, o=(y>>1)*w+(x>>1);
      q[o]+=a.q[i]; for(let k=0;k<3;k++) c[3*o+k]+=a.c[3*i+k]*a.q[i];
    }
    for(let i=0;i<w*h;i++) { for(let k=0;k<3;k++) c[3*i+k]/=Math.max(1e-6,q[i]); q[i]=Math.min(1,q[i]); }
    levels.push({w,h,c,q});
  }
  for(let n=levels.length-2;n>=0;n--) {
    const a=levels[n], b=levels[n+1], c=new Float32Array(a.c.length);
    for(let y=0;y<a.h;y++) for(let x=0;x<a.w;x++) {
      const u=Math.max(0,Math.min(b.w-1,x/2-.25)), v=Math.max(0,Math.min(b.h-1,y/2-.25));
      const i0=Math.floor(u), j0=Math.floor(v), i1=Math.min(b.w-1,i0+1), j1=Math.min(b.h-1,j0+1), i=y*a.w+x, q=a.q[i];
      for(let k=0;k<3;k++) {
        const up=mix(mix(b.c[3*(j0*b.w+i0)+k],b.c[3*(j0*b.w+i1)+k],u-i0),mix(b.c[3*(j1*b.w+i0)+k],b.c[3*(j1*b.w+i1)+k],u-i0),v-j0);
        c[3*i+k]=mix(up,a.c[3*i+k],q);
      }
    }
    a.c=c;
  }
  return levels[0].c;
}

// Где растёт борода: от уголка рта и подбородка до бачка перед ухом.
function beardZone(a,h) {
  const top=curve(a,[0,.42,.62,.95,1.22,1.40,1.75],[-74,-66,-54,-38,-18,14,14]);
  return ramp(top+5,top-9,h)*ramp(1.52,1.36,a)*ramp(22,8,h);
}

// Щетина за краем снимка. Волоски рисуем по одному той же длины и того же
// цвета, что на щеке человека: растянутая фактура дала бы полосы.
function stubble(out,trust,photo,base,[amount,length],seed) {
  let r=seed*7919+17;
  const rnd=()=>((r=(Math.imul(r,1664525)+1013904223)>>>0)/4294967296);
  const hair=[0,0,0]; let n=0;
  for(let i=0;i<W*H;i++) {
    const h=SPAN.top-(Math.floor(i/W)+.5)*MM, a=Math.abs(i%W+.5-W/2)*RAD;
    if(h>-66 || h<-90 || a<.5 || a>.8 || light(photo.subarray(3*i,3*i+3))>.7*light(base.subarray(3*i,3*i+3))) continue;
    for(let j=0;j<3;j++) hair[j]+=photo[3*i+j]/base[3*i+j];
    n++;
  }
  const tint=hair.map(v=>n>40 ? Math.max(.12,v/n*.8) : .4), cover=new Float32Array(W*H);
  const total=Math.round(amount*98*(2*SPAN.angle*8.8)*((SPAN.top-SPAN.bottom)/10));
  for(let k=0;k<total;k++) {
    const angle=(rnd()*2-1)*SPAN.angle, h=SPAN.bottom+rnd()*(SPAN.top-SPAN.bottom), a=Math.abs(angle);
    const zone=beardZone(a,h), pick=rnd(), spread=rnd(), len=length*(.35+.75*rnd()), force=.22+.46*rnd();
    // Растёт островками, на щеке реже, чем на краю челюсти.
    const patchy=ramp(.2,.75,cloud(angle*8,h*.13,seed+3))*.75+.25;
    if(pick>zone*patchy*mix(.38,.9,ramp(-46,-88,h))) continue;
    // На щеке волос смотрит вниз, к подбородку заворачивает вперёд.
    const lean=(spread-.5)*.9-Math.sign(angle)*.35*ramp(-60,-100,h);
    const steps=Math.ceil(len/MM*2.2);
    for(let s=0;s<=steps;s++) {
      const t=s/steps, d=t*len, bend=lean*(1+.6*t);
      const x=(angle+Math.sin(bend)*d/88)/RAD+W/2-.5, y=(SPAN.top-h+Math.cos(bend)*d)/MM-.5, power=force*(1-.55*t);
      for(let v=Math.floor(y);v<=Math.floor(y)+1;v++) for(let u=Math.floor(x);u<=Math.floor(x)+1;u++) {
        if(u<0||v<0||u>=W||v>=H) continue;
        const i=v*W+u, q=power*(1-Math.abs(u-x))*(1-Math.abs(v-y))*(1-ramp(.25,.8,trust[i]));
        cover[i]=Math.max(cover[i],q);
      }
    }
  }
  for(let i=0;i<W*H;i++) for(let j=0;j<3;j++) out[3*i+j]*=mix(1,tint[j],cover[i]);
}

function bake(id,image,width,height) {
  const {tile,beard}=sheets[id], size=width/2, seed=Number(id.slice(1));
  const startX=(tile%2)*size, startY=Math.floor(tile/2)*size;
  if (size+startY>height+2)throw Error(id+' выходит за пределы листа');
  const texel=(x,y,k)=>linear(image[((startY+y)*width+startX+x)*3+k]/255);
  const sample=(x,y,k)=>{
    x=Math.min(size-2,Math.max(0,x*size/627));
    y=Math.min(size-2,Math.max(0,y*size/627));
    const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
    return mix(mix(texel(i,j,k),texel(i+1,j,k),u),mix(texel(i,j+1,k),texel(i+1,j+1,k),u),v);
  };

  // Средний тон щеки, отдельно по сторонам: студийный свет падал чуть сбоку.
  const cheek=[-1,1].map(side=>[0,1,2].map(k=>{
    const all=[];
    for(let h=-36;h<=-15;h+=1.2)for(let a=.42;a<=.78;a+=.012) {
      const p=project(id,a*side,h);
      all.push(sample(p.x,p.y,k));
    }
    all.sort((a,b)=>a-b);
    return all.slice(all.length>>2,3*all.length>>2).reduce((a,b)=>a+b)/(all.length/2|0);
  }));

  // 1. Снимок в долях тона щеки.
  const photo=new Float32Array(W*H*3), trust=new Float32Array(W*H), plain=new Float32Array(W*H);
  for(let row=0;row<H;row++) for(let col=0;col<W;col++) {
    const h=SPAN.top-(row+.5)*MM, angle=(col+.5-W/2)*RAD, a=Math.abs(angle), i=row*W+col;
    const p=project(id,angle,h), side=ramp(-.55,.55,angle), c=[0,0,0];
    for(let k=0;k<3;k++) c[k]=sample(p.x,p.y,k)/mix(cheek[0][k],cheek[1][k],side);
    let keep=p.fade;
    // Стриженые волосы на виске и светлый фон за щекой — не кожа. Бровь там же,
    // но её хвост оставляем целиком.
    const tail=ramp(1.0,.91,a)*ramp(4,8,h)*ramp(31,26,h);
    const lum=light(c), hue=c[0]/Math.max(.02,c[2]);
    const edge=Math.max(ramp(19,26,h),ramp(.80,.94,a)*ramp(-34,-20,h))*(1-tail);
    keep*=mix(1,ramp(.42,.66,lum)*ramp(1.7,1.35,lum),edge)*mix(1,ramp(.52,.74,hue),ramp(.62,.76,a)*(1-tail));
    photo.set(c,3*i);
    trust[i]=keep;
    // Общий тон за границей снимка строим только по чистой коже.
    const eye=ramp(1.02,.74,a)*ramp(-22,-10,h)*ramp(32,25,h);
    const lips=ramp(.62,.42,a)*ramp(-84,-76,h)*ramp(-44,-52,h);
    const nose=ramp(.40,.26,a)*ramp(-50,-44,h)*ramp(8,-6,h);
    plain[i]=keep*(1-Math.max(eye,lips,nose));
  }

  // 2. Свет студии. К краю лица кожа поворачивается от камеры и темнеет
  //    одинаково на всех строках. Кривую снимаем по щеке и лбу, борода в неё
  //    не попадает.
  const fall=new Float32Array(W/2).fill(1), soft=blur(photo,plain,4).color;
  for(let c=0;c<W/2;c++) {
    let sum=0,n=0;
    for(let row=0;row<H;row++) {
      const h=SPAN.top-(row+.5)*MM;
      if(h>36 || h<-46 || h>-14 && h<27) continue;
      for(const col of [W/2+c,W/2-1-c]) {
        const i=row*W+col;
        if(plain[i]<.3) continue;
        sum+=light(soft.subarray(3*i,3*i+3)); n++;
      }
    }
    fall[c]=n>20 ? sum/n : c ? fall[c-1] : 1;
  }
  const ref=fall[Math.round(.5/RAD)];
  for(let i=0;i<W*H;i++) {
    const c=Math.abs(i%W+.5-W/2)|0, a=c*RAD, cut=Math.min(1.35,Math.max(.8,fall[c]/ref));
    const k=1/mix(1,cut,.85*ramp(.45,.62,a));
    for(let j=0;j<3;j++) photo[3*i+j]*=k;
  }

  // Общий тон лица — среднее по чистой коже, а не по румяной щеке: этим же
  // тоном материал красит шею, уши и затылок.
  const mean=[0,0,0]; let all=0;
  for(let i=0;i<W*H;i++) {
    const h=SPAN.top-(Math.floor(i/W)+.5)*MM;
    if(h<-52) continue;
    all+=plain[i]; for(let j=0;j<3;j++) mean[j]+=photo[3*i+j]*plain[i];
  }
  for(let i=0;i<W*H;i++) for(let j=0;j<3;j++) photo[3*i+j]*=all/mean[j];

  // 3. Крупный тон и мелкий рисунок отдельно. Блик — белая прибавка: его
  //    гасим сильнее, чем обычное светлое пятно.
  const one=new Float32Array(W*H).fill(1), base=blur(photo,trust,3.2).color;
  const calm=blur(photo,plain,7), field=blur(extend(calm.color,calm.weight.map(v=>ramp(.5,9,v))),one,6).color;
  const reach=blur(photo,trust.map(v=>v>.3?1:0),30).weight, full=reach.reduce((a,b)=>Math.max(a,b));
  const fine=new Float32Array(W*H*3), pore=new Float32Array(W*H*3), tight=blur(photo,trust,1.1).color;
  for(let i=0;i<W*H*3;i++) {
    const d=photo[i]/Math.max(.02,base[i]);
    fine[i]=d>1.04 ? 1.04+(d-1.04)*.45 : d;
    pore[i]=Math.max(-.085,Math.min(.085,photo[i]/Math.max(.02,tight[i])-1));
  }

  // Блик на кончике носа, лбу и скуле. Под ним своего цвета кожи не видно,
  // поэтому тон берём у соседних точек вокруг пятна: общий тон лица оставил
  // бы на красноватом носу серый кружок.
  const feature=(a,h)=>[ramp(.60,.42,a)*ramp(-82,-74,h)*ramp(-46,-54,h), ramp(1.02,.92,a)*ramp(4,8,h)*ramp(33,26,h)];
  // Белёсая полоса вдоль челюсти и на скуле — отражение софтбокса. В долях
  // тона кожи синий в нём втрое сильнее красного.
  const white=(c,k)=>ramp(.05,.22,(c[k+2]-c[k])/1.9);
  const glare=new Float32Array(W*H);
  for(let i=0;i<W*H;i++) {
    const [lips,brow]=feature(Math.abs(i%W+.5-W/2)*RAD,SPAN.top-(Math.floor(i/W)+.5)*MM);
    const lum=Math.max(.05,light(field.subarray(3*i,3*i+3)));
    glare[i]=white(tight,3*i)*(1-Math.max(lips,brow))*ramp(.86,1.06,light(tight.subarray(3*i,3*i+3))/lum);
  }
  const spread=blur(photo,trust.map((v,i)=>v*(1-ramp(0,.35,glare[i]))),3.6), healed=spread.color;
  const closed=spread.weight.map(v=>ramp(.3,3,v));

  // Поры за границей снимка: два куска щеки того же человека вперемешку,
  // чтобы узор не повторялся на глаз.
  const patch=(angle,h,shift)=>{
    const wrap=(x,lo,hi)=>{ const w=hi-lo; let t=((x-lo)%(2*w)+2*w)%(2*w); return lo+(t>w?2*w-t:t); };
    const a=wrap(angle*1.02+shift*.71,.40,.82), y=wrap(h+shift*31,-44,-15), side=(angle<0)!==(shift>.5) ? -1 : 1;
    const col=Math.round(side*a/RAD+W/2-.5), row=Math.round((SPAN.top-y)/MM-.5);
    return 3*(row*W+col);
  };
  // Тень щетины продолжаем до бачка тем же оттенком, что на снятой челюсти.
  const shade=[0,0,0]; let count=0;
  if(beard) for(let i=0;i<W*H;i++) {
    const h=SPAN.top-(Math.floor(i/W)+.5)*MM, a=Math.abs(i%W+.5-W/2)*RAD;
    if(h>-66 || h<-90 || a<.5 || a>.8) continue;
    for(let j=0;j<3;j++) shade[j]+=field[3*i+j];
    count++;
  }
  const rgb=Buffer.alloc(W*H*3), tone=[165,122,101].map(v=>linear(v/255)), image3=new Float32Array(W*H*3);
  for(let row=0;row<H;row++) for(let col=0;col<W;col++) {
    const h=SPAN.top-(row+.5)*MM, angle=(col+.5-W/2)*RAD, a=Math.abs(angle), i=row*W+col;
    const away=1-ramp(.02,.58,reach[i]/full), rim=ramp(1.4,1.72,a);
    const patchy=cloud(angle*4+7,h*.05,seed+9)-.5, pick=ramp(.32,.68,cloud(angle*9+3,h*.11,seed));
    const p=patch(angle,h,.13), q=patch(angle,h,.77), dense=1/Math.sqrt(pick*pick+(1-pick)*(1-pick));
    const hold=trust[i], keepWide=ramp(.02,.8,hold), keepFine=ramp(.2,.7,hold);
    // Брови и губы — цвет, остальные тёмные места у носа и глаз наполовину
    // тень, её теперь отбрасывает свет матча.
    const [lips,brow]=feature(a,h);
    const depth=mix(.62,1,Math.max(lips,brow));
    // Верхний свет студии делает челюсть темнее и рыжее лба. Общий тон
    // выравниваем почти вдвое, иначе лицо выйдет наклейкой на шее.
    const lum=Math.max(.05,light(field.subarray(3*i,3*i+3)));
    const shine=glare[i], heal=ramp(.05,.5,shine)*closed[i], bare=shine*(1-closed[i]);
    const veil=(1-heal)*white(base,3*i)*(1-Math.max(lips,brow))*ramp(.62,.86,light(base.subarray(3*i,3*i+3))/lum);
    // Без бороды тёмная кромка у подбородка — тень студии по краю силуэта. На
    // объёмной голове она очертила бы второе лицо внутри первого.
    const edge=beard ? 0 : ramp(-48,-70,h)*ramp(.30,.48,a)*ramp(.99,.86,light(base.subarray(3*i,3*i+3))/lum);
    const zone=beard ? beardZone(a,h)*Math.min(1,beard[0]*1.15) : 0, dark=count ? light(shade)/count : 1;
    for(let j=0;j<3;j++) {
      const skin=lum**.55*(Math.max(.05,field[3*i+j])/lum)**.62;
      const outer=mix(mix(skin,1,Math.max(away,rim))*(1+patchy*[.04,.06,.07][j]*(1-rim)),count ? dark**.55*(shade[j]/count/dark)**.62 : 1,zone*.46);
      let low=skin*Math.pow(mix(Math.max(.02,mix(base[3*i+j],healed[3*i+j],heal))/Math.max(.05,field[3*i+j]),1,veil),depth);
      low=low>1.02 ? 1.02+(low-1.02)*.6 : low;
      const other=1+mix(pore[p+j],pore[q+j],pick)*dense;
      image3[3*i+j]=mix(outer,low,keepWide*(1-bare)*(1-edge))*mix(other,fine[3*i+j],keepFine*(1-shine)*(1-edge));
    }
  }
  if(beard) stubble(image3,trust,photo,base,beard,seed);
  for(let i=0;i<W*H*3;i++) rgb[i]=Math.round(255*sat(encode(tone[i%3]*Math.max(0,image3[i]))));
  // 4:4:4 сохраняет цвет тонкого края губ и слёзника.
  const jpg=execFileSync('ffmpeg',['-v','error','-f','rawvideo','-pixel_format','rgb24','-video_size',W+'x'+H,
    '-i','pipe:0','-vf','scale=out_range=full','-pix_fmt','yuvj444p','-q:v','3','-frames:v','1',
    '-codec:v','mjpeg','-f','image2pipe','pipe:1'],{input:rgb});
  writeFileSync(join(atlasDir,id+'.jpg'),jpg);
  console.log(id,jpg.length,'байт');
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const dir=process.argv[2], ids=process.argv.slice(3);
    if(!dir) throw Error('Укажи папку исходных листов');
    mkdirSync(atlasDir,{recursive:true});
    let current=null,source,w,h;
    for(const id of ids.length ? ids : [...Object.keys(sheets),'irises','pores','strands']){
      const shared={irises:'7.png',pores:'8.png',strands:'9.png'}[id];
      if(shared) {
        const side=id==='strands'?768:512;
        // Лист радужек ориентирован по квадрантам. Центры и диаметр
        // остаются теми же, собственный зрачок рисуется уже в шейдере.
        const jpg=execFileSync('ffmpeg',['-v','error','-i',join(dir,shared),'-frames:v','1',
          '-vf','scale='+side+':'+side+':flags=lanczos:out_range=full','-pix_fmt','yuvj444p',
          '-q:v','2','-codec:v','mjpeg','-f','image2pipe','pipe:1']);
        writeFileSync(join(atlasDir,id+'.jpg'),jpg);
        console.log(id,jpg.length,'байт');
        continue;
      }
      const sheet=sheets[id].sheet;
      if(sheet!==current) {
        const path=join(dir,sheet+'.png'), header=readFileSync(path);
        w=header.readUInt32BE(16);h=header.readUInt32BE(20);
        source=execFileSync('ffmpeg',['-v','error','-i',path,'-frames:v','1','-f','rawvideo',
          '-pix_fmt','rgb24','pipe:1'],{maxBuffer:w*h*4});
        if(source.length!==w*h*3)throw Error('Неполный лист '+path);
        current=sheet;
      }
      bake(id,source,w,h);
    }
  } catch(e) {
    console.error('Развёртка не собрана.',e.message);
    process.exitCode=1;
  }
}
