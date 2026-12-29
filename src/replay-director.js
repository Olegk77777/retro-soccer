// Режиссура длинного плана по ЗАПИСИ. Можно посмотреть вперёд, встретить
// выход партнёра и погасить рывок объектива ещё до резкой смены направления.
// Нет зависимости от скорости воспроизведения, таймера или живых поз матча.
import { CONFIG } from './config.js';
const D=CONFIG.replay.director;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const lerp=(a,b,t)=>a+(b-a)*t;
const channels=['ex','ey','ez','x','y','z','lens'];

export function frameAt(plan,where,out) {
  const p=clamp(where-plan.first,0,plan.frames.length-1),i=Math.floor(p);
  const a=plan.frames[i],b=plan.frames[i+1]||a;
  for(const key of channels) out[key]=lerp(a[key],b[key],p-i);
  return out;
}

// Окно с мягкими краями. Кадры за концом клипа считаем остановленными.
function smooth(rows,keys,rate,seconds) {
  const n=rows.length,end=n-1,r=Math.max(1,Math.round(seconds*rate));
  const weights=Array.from({length:2*r+1},(_,j)=>(1+Math.cos((j-r)*Math.PI/r))/(2*r));
  const source=new Float64Array(n+2*r);
  for(const key of keys) {
    for(let i=0;i<source.length;i++)source[i]=rows[clamp(i-r,0,end)][key];
    for(let i=0;i<n;i++) {
      let sum=0;
      for(let j=0;j<weights.length;j++)sum+=weights[j]*source[i+j];
      rows[i][key]=sum;
    }
  }
}

function actors(r,first,last) {
  const frames=[],count=Math.min(22,r.players.length);
  const peak=r.goalFrame>=first && r.goalFrame<=last ? r.goalFrame : -1;
  const side=r.data[r._at(peak<0?last:peak)]<0?-1:1;
  const goalX=CONFIG.field.length*.5*side;
  // На передаче между двумя касаниями сохраняем в кадре обоих адресатов.
  // В архиве первое касание может находиться между соседними отсчётами.
  for(let i=first;i<=last;i++) {
    const off=r._at(i),j=off/r.stride,t=r.sampleTime[j];
    const d=r.data, x=d[off], y=d[off+1], z=d[off+2];
    let near=-1,min=2.36**2,keeper=-1;
    for(let p=0;p<count;p++) {
      const a=off+r.playerOffset(p);
      if(r.players[p].sentAt<=t)continue;
      if(r.players[p].isKeeper && d[a]*side>0)keeper=p;
      const dist=(d[a]-x)**2+(d[a+2]-z)**2;
      if(dist<min){min=dist;near=p;}
    }
    frames.push({off,x,y,z,near,keeper,hit:!!r.beats[j],points:[]});
  }
  const n=frames.length,rate=r.rate;
  const ahead=Math.round(D.lead*rate),back=Math.round(D.trail*rate);
  let shooter=-1;
  for(let i=peak-first-1;i>=Math.max(0,peak-first-Math.round(2*rate));i--) {
    const {near,hit,keeper}=frames[i];
    if(near!==keeper && near>=0 && hit) {shooter=near;break;}
  }
  for(let i=0;i<n;i++) {
    const f=frames[i],a=f.points,d=r.data;
    const point=(x,y,z)=>a.push(x,y,z);
    const body=p=>{
      if(p<0)return;
      const q=f.off+r.playerOffset(p);
      point(d[q],0,d[q+2]);point(d[q],d[q+1]+D.head,d[q+2]);
    };
    const lo=Math.max(0,i-back),hi=Math.min(n-1,i+ahead);
    // Мяч и место его встречи, включая верховую передачу над линией защиты.
    point(f.x,f.y,f.z);point(f.x,0,f.z);
    for(let j=lo;j<=hi;j+=Math.max(1,Math.round(.25*rate))) {
      const b=frames[j];point(b.x,b.y,b.z);
    }
    point(frames[hi].x,frames[hi].y,frames[hi].z);
    body(f.near);
    for(const sign of [-1,1]) {
      let candidate=-1;
      for(let j=i+sign;j>=lo&&j<=hi;j+=sign) {
        const b=frames[j];
        if(b.near<0 || b.near===f.near)continue;
        if(candidate<0)candidate=b.near;
        if(b.hit){candidate=b.near;break;}
      }
      body(candidate);
    }
    const finish=peak>=0 && peak-first-i<=D.goalLead*rate;
    if(finish || Math.hypot(goalX-f.x,f.z)<D.box) {
      const post=CONFIG.goal.width*.5+.46;
      for(const z of [post,-post]){
        point(goalX,0,z);point(goalX,CONFIG.goal.height+.3,z);
      }
      body(f.keeper);
      if(finish)body(shooter);
    }
    let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
    for(let k=0;k<a.length;k+=3) {
      x0=Math.min(x0,a[k]);x1=Math.max(x1,a[k]);
      z0=Math.min(z0,a[k+2]);z1=Math.max(z1,a[k+2]);
    }
    f.cx=lerp(f.x,(x0+x1)*.5,.72);f.cz=lerp(f.z,(z0+z1)*.5,.72);
  }
  // Только теперь меняем исходные координаты, которые нужны в окне
  // предыдущей передачи, на центр будущей панорамы.
  for(const f of frames){f.x=f.cx;f.y=.94;f.z=f.cz;}
  return {frames,side};
}

// Перспективная проекция на плоскость в метре от объектива. Дальний
// край штрафной и ближний нападающий занимают разную долю кадра.
function meter(f,aspect,top,bottom,span,compose) {
  const dx=f.ex-f.x,dy=f.ey-f.y,dz=f.ez-f.z;
  const h=Math.hypot(dx,dz),d=Math.hypot(h,dy);
  const rx=dz/h,rz=-dx/h,ux=-dx*dy/(h*d),uy=h/d,uz=-dz*dy/(h*d);
  let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity;
  const pts=f.points;
  for(let i=0;i<pts.length;i+=3){
    const x=pts[i]-f.ex,y=pts[i+1]-f.ey,z=pts[i+2]-f.ez;
    const depth=Math.max(1,-(dx*x+dy*y+dz*z)/d);
    const u=(x*rx+z*rz)/depth,v=(x*ux+y*uy+z*uz)/depth;
    l=Math.min(l,u);r=Math.max(r,u);b=Math.min(b,v);t=Math.max(t,v);
  }
  const w=aspect*D.margin;
  if(compose) {
    const mid=(l+r)*.5*d, lift=(t*bottom+b*top)*d/(top+bottom);
    f.x+=mid*rx+lift*ux;
    f.y+=lift*uy;
    f.z+=mid*rz+lift*uz;
  } else {
    const minimum=span*.5/d*Math.max(1,.76/aspect);
    f.need=Math.max(minimum,r/w,-l/w,t/top,-b/bottom);
  }
}

// Во время одной атаки не меняем сторону поля. Кран идёт за раскрывшимся
// флангом, камера на углу встречает удар, верхняя трибуна ведёт панораму.
export function direct(r,{first,last,aspect,top=.74,bottom=.57,style='stand'}) {
  const {frames,side}=actors(r,first,last);
  const spec=D[style],n=frames.length,portrait=clamp((1.27-aspect)/.84,0,1);
  const centre=['x','y','z'];
  smooth(frames,centre,r.rate,D.centre);
  for(let i=0;i<n;i++){
    const f=frames[i],u=i/Math.max(1,n-1),ease=u*u*(3-2*u);
    const travel=spec.travel*ease;
    const end=style==='corner',high=style==='stand';
    let x=end?Math.min(spec.back+travel,side*f.x+24+travel*.5)
      :side*f.x*(high?.86:.92)-spec.back+travel;
    const z=spec.side-spec.closer*ease;
    x=lerp(x,end?62+travel:side*f.x-(high?34:40)+.7*travel,portrait);
    f.ex=side*x;
    f.ey=spec.height-spec.drop*ease+portrait*3;
    f.ez=lerp(z+(high||end?0:f.z*.55),(end?3:high?14:6)+.62*f.z,portrait);
  }
  smooth(frames,['ex','ez'],r.rate,D.pan*1.6);
  for(let k=0;k<2;k++)for(const f of frames)meter(f,aspect,top,bottom,0,true);
  smooth(frames,centre,r.rate,D.pan);
  for(let i=0;i<n;i++) {
    const f=frames[i];
    meter(f,aspect,top,bottom,spec.span*(1-.14*i/n),false);
    f.lens=f.need;
  }
  // Отъезд начинается до длинного паса. После удара объектив возвращается
  // мягче, чтобы зритель успел заметить движение вратаря и отскок.
  const rate=r.rate;
  for(let i=n-2;i>=0;i--)frames[i].lens=Math.max(frames[i].lens,frames[i+1].lens*Math.exp(-.43/rate));
  for(let i=1;i<n;i++)frames[i].lens=Math.max(frames[i].lens,frames[i-1].lens*Math.exp(-.26/rate));
  smooth(frames,['lens'],rate,D.lens);
  for(const f of frames) {
    f.lens=Math.max(f.need,f.lens*(1+D.breathing));
    f.points=null;
  }
  return {first,frames};
}
