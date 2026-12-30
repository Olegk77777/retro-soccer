// Вычисления в метрах. Скорость каждого узла живёт на стадионе, ограничения
// применяются в системе головы. Поэтому наклон корпуса, разворот и падение
// сдвигают свободные концы, но не требуют распознавать название анимации.
export const LINKS=6;
export const ROW=(LINKS+1)*3;
const CACHE=new Map(), clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const TAU=Math.PI*2;
const ZERO_WIND={x:0,z:0};
const FIXED=50000; // в записи шага 20 мкм достаточно для близкой камеры
const CROWN={buzz:.00045,thin:.00165,short:.005,afro:.0074,tied:.0042,loose:.0085};
export function groomKind(look){
  const type=look?.hair||'short';
  return type==='long' ? (look.groom==='loose'?'loose':'tied') : type;
}

export function guidesFor(kind){
  if(CACHE.has(kind))return CACHE.get(kind);
  const tied=kind==='tied',loose=kind==='loose';
  const main=tied?9:loose?13:0;
  const count=main+(tied?2:loose?4:0);
  const rest=new Float32Array(count*ROW),length=new Float32Array(rest.length/3);
  const lead=loose?6:0, neighbors=[];
  for(let j=0;j<count;j++){
    const start=j*ROW, side=j%2?1:-1;
    const a=TAU*(j-1)/8, phi=(j-6)*.194;
    const seed=Math.sin(j*16.75);
    for(let k=0;k<=LINKS;k++){
      const f=k/LINKS, bow=Math.sin(Math.PI*f);
      let x,y,z;
      if(j>=main){
        // Небольшие свободные пряди перед ухом и за ним.
        const near=j>=main+2;
        x=side*((near?.068:.074)+(near?.006:.005)*bow+.004*f);
        y=(near?.121:.089)-f*(near?.073:.123+(tied?-.055:.013)+side*.006);
        z=(near?.044:-.052)-f*(near?.014:.037)-.004*bow;
      }else if(tied){
        // Внутри резинки радиус постоянен. Ниже волосы расходятся веером.
        const r=j===0?0:.0115+.0087*bow+.0047*f;
        const twist=a+.37*f;
        x=r*Math.sin(twist)+.0031*bow+.0051*Math.sin(f*6.95+a*.45)*f;
        y=.074-f*(.228+.019*seed)-.45*r*Math.cos(twist)+.008*bow;
        z=-.132-.027*f-.033*bow+r*Math.cos(twist)*.78+.010*seed*f*f;
      }else{
        // Над плечами длина меньше. Корни лежат на дуге затылка.
        const s=Math.sin(phi),c=Math.cos(phi);
        x=s*(.086+.011*bow+.007*f)+.004*seed*bow;
        y=.098-.013*s*s-f*(.246-.042*s*s+.010*seed);
        z=-.009-.108*c-(.030+.013*s*s)*f-.010*bow+.003*seed*f*f+.009*Math.sin(7*f+phi*4)*f;
      }
      const i=start+3*k;
      rest[i]=x;rest[i+1]=y;rest[i+2]=z;
      if(k)length[i/3]=Math.hypot(x-rest[i-3],y-rest[i-2],z-rest[i-1]);
    }
    if(j>0&&j<main){
      if(tied)neighbors.push([0,j]);
      if(!tied||j>1)neighbors.push([j-1,j]);
    }
  }
  if(tied)neighbors.push([1,8]);
  const links=[];
  for(const [u,v] of neighbors){
    for(let i=3;i<ROW;i+=3){
      const l=u*ROW+i,r=v*ROW+i;
      links.push(l,r,Math.hypot(rest[l]-rest[r],rest[l+1]-rest[r+1],rest[l+2]-rest[r+2]));
    }
  }
  const drag=new Float32Array(rest.length/3),spring=new Float32Array(drag.length);
  for(let i=0;i<drag.length;i++){
    const f=i%(LINKS+1)/LINKS;
    const lane=Math.floor(i/(LINKS+1));
    const feel=Math.sin(lane*5.24)*Math.cos(lane*2.1);
    drag[i]=lane>=main?.61:(.162+.292*f)*(1+feel*(tied?.206:.398));
    spring[i]=(lane>=main?282:85+354*(1-f)**3)*(1-feel*(tied?.19:.44));
  }
  const guides={kind,count,main,lead,rest,length,drag,spring,links:new Float32Array(links)};
  CACHE.set(kind,guides);
  return guides;
}
// Смещения макушки, узлов и поперечный изгиб свободных кончиков.
// Оси у лба, затылка и обоих висков. При повороте вокруг вертикали
// правый и левый виски движутся в противоположных направлениях.
const ANCHORS=[0,.173,.056, 0,.129,-.092, -.078,.144,-.007, .078,.144,-.007];
export const CAP=ANCHORS.length;
const values=g=>g.kind==='none'?0:CAP+g.rest.length+g.count*3;
export function hairSize(look){
  const kind=groomKind(look);
  return values(guidesFor(kind));
}

// Обратные оси трёхмерного базиса. Между шагами оси могут не быть
// ортогональны из-за разного масштаба по ширине головы и по росту.
function inverse(a,b) {
  const x=a[5]*a[10]-a[6]*a[9], y=a[6]*a[8]-a[4]*a[10], z=a[4]*a[9]-a[5]*a[8];
  const det=a[0]*x+a[1]*y+a[2]*z;
  if(Math.abs(det)<1e-9)return false;
  const d=1/det;
  b[0]=x*d;b[1]=y*d;b[2]=z*d;
  b[3]=(a[9]*a[2]-a[10]*a[1])*d;b[4]=(a[10]*a[0]-a[8]*a[2])*d;b[5]=(a[8]*a[1]-a[9]*a[0])*d;
  b[6]=(a[1]*a[6]-a[2]*a[5])*d;b[7]=(a[2]*a[4]-a[0]*a[6])*d;b[8]=(a[0]*a[5]-a[1]*a[4])*d;
  return true;
}

const DEFAULT_BODY=new Float32Array([0,-.115,0, 0,-.263,0, .211,-.172,0, -.211,-.172,0]);

// Плечи, шея и верх спины — отрезки с толщиной, привязанные к текущим
// суставам. Достаточно учитывать их только для узлов ниже уровня уха.
function capsule(p,i,ax,ay,az,bx,by,bz,r){
  const x=p[i]-ax,y=p[i+1]-ay,z=p[i+2]-az;
  const dx=bx-ax,dy=by-ay,dz=bz-az;
  const a=clamp((x*dx+y*dy+z*dz)/(dx*dx+dy*dy+dz*dz+1e-10),0,1);
  const u=x-a*dx,v=y-a*dy,w=z-a*dz,dd=u*u+v*v+w*w;
  if(dd>=r*r)return;
  if(dd<1e-14){p[i+2]-=r;return}
  const k=r/Math.sqrt(dd)-1;
  p[i]+=u*k;p[i+1]+=v*k;p[i+2]+=w*k;
}

function separate(p,i,body,world,pad){
  const x=p[i]/(.081+pad),y=(p[i+1]-.096)/(.115+pad),z=(p[i+2]+.006)/(.099+pad);
  const d=x*x+y*y+z*z;
  if(d<1){
    const s=1/Math.sqrt(Math.max(1e-10,d));
    p[i]*=s;p[i+1]=.096+(p[i+1]-.096)*s;p[i+2]=-.006+(p[i+2]+.006)*s;
  }
  if(Math.abs(p[i])>.052&&p[i+1]>.003&&p[i+1]<.103){
    const side=p[i]<0?-1:1;
    capsule(p,i,side*.082,.04,-.012,side*.081,.073,-.012,.014+pad);
  }
  if(p[i+1]<.092) {
    const nx=body[0],ny=body[1],nz=body[2];
    capsule(p,i,0,.016,-.006,nx,ny,nz,.067+pad);
    if(p[i+1]<.022){
      capsule(p,i,nx,ny,nz,body[3],body[4],body[5],.09+pad);
      for(let k=6;k<=9;k+=3){
        capsule(p,i,nx,ny-.044,nz,body[k],body[k+1]-.008,body[k+2],.069+pad);
      }
    }
  }
  if(world[13]<.43){
    const a=world[1],b=world[5],c=world[9];
    const floor=.011+pad-(world[13]+a*p[i]+b*p[i+1]+c*p[i+2]);
    if(floor>0){
      const t=floor/(a*a+b*b+c*c);
      p[i]+=a*t;p[i+1]+=b*t;p[i+2]+=c*t;
    }
  }
}

function constrain(p,g,body,world,wet){
  const {links,rest,length,main}=g;
  const tied=g.kind==='tied';
  // Соседние локоны не должны ни занимать одно место, ни расходиться
  // в стороны до разрывов. Стяжка хвоста сильнее, чем у распущенных прядей.
  for(let pass=0;pass<3;pass++){
    for(let k=0;k<links.length;k+=3){
      const a=links[k],b=links[k+1],width=links[k+2];
      const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
      const d=Math.sqrt(x*x+y*y+z*z+1e-12);
      // Вода стягивает концы сильнее корней. Исходная ширина
      // и дуги неизменны, их разделяют все игроки с одной стрижкой.
      const join=1-wet*((a%ROW)/(ROW-3))**1.5*(tied?.27:.21);
      const min=width*(tied?.82:.68)*join,max=width*(tied?1.18:1.34)*join;
      const f=(d-clamp(d,min,max))*.386/d;
      // Локон сопротивляется сдвигу поперёк волокон. На повороте
      // это удерживает порядок прядей по обе стороны от пробора.
      const shear=(tied?.063:.015)+wet*.046+.114*clamp(d/width-1.18,0,1);
      const u=x*f+shear*(x+join*(rest[a]-rest[b]));
      const v=y*f+shear*(y+join*(rest[a+1]-rest[b+1]));
      const w=z*f+shear*(z+join*(rest[a+2]-rest[b+2]));
      const weight=tied&&a<ROW?.25:1;
      p[a]+=u*weight;p[a+1]+=v*weight;p[a+2]+=w*weight;
      p[b]-=u*(2-weight);p[b+1]-=v*(2-weight);p[b+2]-=w*(2-weight);
    }
    // Мягкий изгиб вокруг исходной кривой. У корней первое звено
    // сопротивляется повороту сильнее остальных.
    for(let j=0;j<rest.length;j+=ROW){
      const looseEnd=j>=main*ROW;
      for(let i=j+3;i<j+ROW-3;i+=3){
        const b=i===j+3?.19:looseEnd?.112:.106;
        for(let k=i;k<i+3;k++)p[k]+=b*((p[k+3]-rest[k+3])+(p[k-3]-rest[k-3])-2*(p[k]-rest[k]));
      }
      // Идём с конца к корню, затем в прямую сторону с жёсткой фиксацией длины.
      for(let i=j+ROW-3;i>j+3;i-=3){
        const x=p[i]-p[i-3],y=p[i+1]-p[i-2],z=p[i+2]-p[i-1];
        const f=.43*(1-length[i/3]/Math.sqrt(x*x+y*y+z*z+1e-12));
        p[i]-=x*f;p[i+1]-=y*f;p[i+2]-=z*f;
        p[i-3]+=x*f;p[i-2]+=y*f;p[i-1]+=z*f;
      }
      for(let i=j+3;i<j+ROW;i+=3){
        const pad=looseEnd?.0005:tied?.008:.009;
        const root=i===j+3;
        let x=p[i]-p[i-3],y=p[i+1]-p[i-2],z=p[i+2]-p[i-1];
        const len=length[i/3],rx=rest[i]-rest[i-3],ry=rest[i+1]-rest[i-2],rz=rest[i+2]-rest[i-1];
        const slack=(i-j)/(ROW-3);
        // При смене направления за один игровой шаг сила изгиба
        // растёт нелинейно. Иначе хвост захлёстывает ухо на развороте.
        const deflect=clamp((looseEnd?.98:.88)-slack*(looseEnd?.24:.40)
          -(x*rx+y*ry+z*rz)/(len*Math.sqrt(x*x+y*y+z*z+1e-14)),0,1);
        const bend=(root?.48:looseEnd?.034:.006)+(root?.21:looseEnd?.53:.386)*deflect;
        x+=bend*(rx-x);y+=bend*(ry-y);z+=bend*(rz-z);
        const norm=1/Math.sqrt(x*x+y*y+z*z+1e-16);
        x*=norm;y*=norm;z*=norm;
        // Ограничиваем кривизну, сохраняя длину звена. Предыдущее
        // направление задаёт ось конуса, у корня его задаёт укладка.
        const a=root?(rest[i]-rest[i-3])/len:(p[i-3]-p[i-6])/length[i/3-1];
        const b=root?(rest[i+1]-rest[i-2])/len:(p[i-2]-p[i-5])/length[i/3-1];
        const c=root?(rest[i+2]-rest[i-1])/len:(p[i-1]-p[i-4])/length[i/3-1];
        const dot=a*x+b*y+c*z;
        const limit=root?.568:looseEnd?.52:.602;
        if(dot<limit){
          const dx=x-a*dot,dy=y-b*dot,dz=z-c*dot;
          const d2=dx*dx+dy*dy+dz*dz;
          const ratio=d2>1e-10?Math.sqrt((1-limit*limit)/d2):0;
          const axial=ratio?limit:1;
          x=a*axial+dx*ratio;y=b*axial+dy*ratio;z=c*axial+dz*ratio;
        }
        p[i]=p[i-3]+x*len;p[i+1]=p[i-2]+y*len;p[i+2]=p[i-1]+z*len;
        {
          // При торможении упругость может вернуть конец внутрь плеча.
          // Последним делаем контакт. Поворачиваем звено, сохраняя длину.
          for(let n=pass===2?3:1;n>0;n--){
            const px=p[i],py=p[i+1],pz=p[i+2];
            separate(p,i,body,world,pad);
            if(px===p[i]&&py===p[i+1]&&pz===p[i+2])break;
            const dx=p[i]-p[i-3],dy=p[i+1]-p[i-2],dz=p[i+2]-p[i-1];
            const scale=len/Math.sqrt(dx*dx+dy*dy+dz*dz+1e-16);
            p[i]=p[i-3]+dx*scale;p[i+1]=p[i-2]+dy*scale;p[i+2]=p[i-1]+dz*scale;
          }
        }
      }
    }
  }
}

export class HairMotion{
  constructor(kind){
    this.kind=kind;
    const g=this.guides=guidesFor(kind);
    this.lead=g.lead;
    const n=values(g), base=n-g.count*3;
    this.pose=new Float32Array(n);
    this.offsets=this.pose.subarray(CAP,base);
    this.tips=this.pose.subarray(base);
    this.start=new Float32Array(n);
    this.end=new Float32Array(n);
    this.live=new Float32Array(n);
    this.velocity=new Float64Array(n);
    this.recoil=this.velocity.subarray(base);
    this.world=new Float64Array(base);
    this.point=new Float64Array(base);
    this.strands=this.point.subarray(CAP);
    this.rest=new Float64Array(base);
    if(n) {
      this.rest.set(ANCHORS);
      this.rest.set(g.rest,CAP);
    }
    this.prev=new Float64Array(16);
    this.axes=new Float64Array(16);
    this.inv=new Float64Array(9);
    this.reset();
  }

  reset(){
    this.ready=this.inReplay=false;
    this.pose.fill(0);this.velocity.fill(0);this.start.fill(0);
  }

  // Четыре точки описывают движение поверхностного слоя короткой
  // стрижки. У длинной за ними следуют отдельные цепочки связанных узлов.
  advance(dt,head,wind=ZERO_WIND,body=DEFAULT_BODY,wet=0){
    if(!this.pose.length||dt<=0&&this.ready)return;
    this.resume();
    const old=this.prev,q=this.axes,w=this.world,v=this.velocity;
    const p=this.point,d=this.pose,r=this.rest,g=this.guides;
    const snap=!this.ready||dt>.1||
      (head[12]-old[12])**2+(head[13]-old[13])**2+(head[14]-old[14])**2>.75||
      head[0]*old[0]+head[1]*old[1]+head[2]*old[2]<-.52;
    if(snap) {
      this.reset();
      this.ready=true;
      old.set(head);
      p.set(r);
      this.commit(head,0);
      return;
    }
    const rotation=Math.hypot(head[0]-old[0],head[1]-old[1],head[2]-old[2],
      head[8]-old[8],head[9]-old[9],head[10]-old[10]);
    const steps=Math.max(1,Math.ceil(dt*120),g.count?Math.ceil(rotation*4):0),h=dt/steps,h2=h*h;
    const fast=clamp(rotation/dt*.016-.18,0,.94);
    // В мокром пучке на ту же площадь приходится больше массы.
    // Вместе с прилипанием это гасит трепет, сохраняя инерцию поворота.
    const max=(CROWN[this.kind]||CROWN.short)*(1-.24*wet);
    const air=1/(1+.91*wet);
    const roots=1/max;
    const M=this.inv;
    for(let step=1;step<=steps;step++){
      const k=step/steps;
      for(let j=0;j<16;j++)q[j]=old[j]+k*(head[j]-old[j]);
      if(!inverse(q,M)){this.reset();return}
      for(let i=0;i<p.length;i+=3){
        const cap=i<CAP, lane=i-CAP,node=lane%ROW,free=lane>=g.main*ROW;
        if(!cap&&!node){p[i]=r[i];p[i+1]=r[i+1];p[i+2]=r[i+2];continue}
        const f=cap?1:node/(ROW-3);
        let ax=wind.x-v[i],ay=-v[i+1],az=wind.z-v[i+2];
        // Воздух легче обтекает волос вдоль оси. Проекция на текущее
        // звено в мире остаётся корректной при наклоне игрока и разном росте.
        if(!cap){
          const tx=w[i]-w[i-3],ty=w[i+1]-w[i-2],tz=w[i+2]-w[i-1];
          const along=.69*(ax*tx+ay*ty+az*tz)/(tx*tx+ty*ty+tz*tz+1e-12);
          ax-=tx*along;ay-=ty*along;az-=tz*along;
        }
        const drag=Math.min(12,Math.sqrt(ax*ax+ay*ay+az*az)*
          (cap?.14:g.drag[lane/3])*air);
        const x=w[i]+h*(v[i]+ax*h*drag)-q[12];
        const y=w[i+1]+h*(v[i+1]+(ay*drag-(cap?0:9.81))*h)-q[13];
        const z=w[i+2]+h*(v[i+2]+az*h*drag)-q[14];
        const gain=cap?Math.exp(-h*(45+9*wet)):Math.exp(-h*(8.2+4.6*wet+1.8*(1-f)+fast*(free?147:87)));
        const spring=h2*(cap?8*roots:g.spring[lane/3]*(1-.18*wet));
        let dx=d[i]+gain*(M[0]*x+M[1]*y+M[2]*z-r[i]-d[i])-spring*d[i];
        let dy=d[i+1]+gain*(M[3]*x+M[4]*y+M[5]*z-r[i+1]-d[i+1])-spring*d[i+1];
        let dz=d[i+2]+gain*(M[6]*x+M[7]*y+M[8]*z-r[i+2]-d[i+2])-spring*d[i+2];
        if(cap){
          const size=dx*dx+dy*dy+dz*dz;
          if(size>max*max) {
            const t=max/Math.sqrt(size);dx*=t;dy*=t;dz*=t;
          }
        }
        p[i]=r[i]+dx;p[i+1]=r[i+1]+dy;p[i+2]=r[i+2]+dz;
      }
      if(g.count){
        constrain(this.strands,g,body,q,wet);
        this.bendEnds(h,q,wind,wet);
      }
      this.commit(q,1/h);
    }
    old.set(head);
  }

  // Тонкие кончики быстрее подхватывает воздух. Для каждой пряди
  // считаем дополнительный упругий изгиб от разницы сопротивлений
  // и ускорения последнего узла. Вдоль волоса вытяжки не добавляем.
  bendEnds(h,m,wind,wet){
    const p=this.point,M=this.inv,g=this.guides,v=this.velocity,w=this.world;
    const t=this.tips,r=this.recoil;
    for(let lane=0;lane<g.count;lane++){
      const i=CAP+(lane+1)*ROW-3,j=3*lane;
      const x=p[i],y=p[i+1],z=p[i+2];
      const vx=clamp((m[12]+m[0]*x+m[4]*y+m[8]*z-w[i])/h,-20,20);
      const vy=clamp((m[13]+m[1]*x+m[5]*y+m[9]*z-w[i+1])/h,-20,20);
      const vz=clamp((m[14]+m[2]*x+m[6]*y+m[10]*z-w[i+2])/h,-20,20);
      const dx=wind.x-vx,dy=-vy,dz=wind.z-vz;
      const k=(i-CAP)/3;
      const drag=h*g.drag[k]*(.47-.28*wet)*Math.min(13,Math.sqrt(dx*dx+dy*dy+dz*dz));
      const ax=clamp(drag*dx+.129*(v[i]-vx),-.31,.31);
      const ay=clamp(drag*dy+.129*(v[i+1]-vy),-.31,.31);
      const az=clamp(drag*dz+.129*(v[i+2]-vz),-.31,.31);
      // Неявный шаг пружины выдерживает резкое торможение и столкновения.
      const spring=h*(312+6*g.spring[k])*(1+.63*wet);
      const decay=1/(1+h*(18+12*wet+spring));
      const a=t[j]+h*decay*(r[j]+M[0]*ax+M[1]*ay+M[2]*az-spring*t[j]);
      const b=t[j+1]+h*decay*(r[j+1]+M[3]*ax+M[4]*ay+M[5]*az-spring*t[j+1]);
      const c=t[j+2]+h*decay*(r[j+2]+M[6]*ax+M[7]*ay+M[8]*az-spring*t[j+2]);
      const u=x-p[i-3],f=y-p[i-2],l=z-p[i-1];
      const dot=(a*u+b*f+c*l)/(u*u+f*f+l*l+1e-12);
      const sx=a-u*dot,sy=b-f*dot,sz=c-l*dot;
      const max=(lane>=g.main?.0023:g.kind==='tied'?.011:.009)*(1-.49*wet);
      const norm=Math.min(1,max/Math.sqrt(sx*sx+sy*sy+sz*sz+1e-16));
      r[j]=(sx*norm-t[j])/h;
      r[j+1]=(sy*norm-t[j+1])/h;
      r[j+2]=(sz*norm-t[j+2])/h;
      t[j]=sx*norm;t[j+1]=sy*norm;t[j+2]=sz*norm;
    }
  }

  commit(m,invTime){
    const w=this.world,p=this.point,r=this.rest,d=this.pose,v=this.velocity;
    for(let i=0;i<p.length;i+=3){
      const x=p[i],y=p[i+1],z=p[i+2];
      for(let k=0;k<3;k++){
        const j=i+k, next=m[12+k]+x*m[k]+y*m[4+k]+z*m[8+k];
        v[j]=clamp((next-w[j])*invTime,-20,20);
        w[j]=next;d[j]=p[j]-r[j];
      }
    }
  }

  capture(){this.start.set(this.pose)}
  show(k){
    this.end.set(this.pose);
    for(let i=0;i<this.pose.length;i++)this.pose[i]=this.start[i]+k*(this.end[i]-this.start[i]);
  }
  restore(){this.pose.set(this.end)}
  write(array,offset){
    for(let i=0;i<this.pose.length;i++)array[offset+i]=clamp(Math.round(this.pose[i]*FIXED),-32767,32767);
  }
  read(a,x,y,k,b=a){
    if(!this.inReplay)this.live.set(this.pose);
    this.inReplay=true;
    for(let i=0;i<this.pose.length;i++)this.pose[i]=(a[x+i]+(b[y+i]-a[x+i])*k)/FIXED;
  }
  resume(){
    if(this.inReplay)this.pose.set(this.live);
    this.inReplay=false;
  }
}
