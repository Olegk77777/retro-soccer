// Посадка формы на тело. Плоские выкройки из build-player-mesh.py
// ложатся на фигуру под собственным весом: заломы у подмышек, провис
// рукава и низ шорт получаются такими, какими их кладёт ткань.
//
// Считаем в позе, которая чаще всего видна в игре: руки опущены и чуть
// отведены. Результат возвращаем в T-позу обратным скиннингом. Когда
// игра опустит руку, рукав придёт ровно в посчитанную форму. Вторую
// посадку, с поднятыми руками, шейдер подмешивает по углу плеча: без неё
// запас ткани из-под мышки торчал бы на празднике комом.
//
// Метод XPBD с малыми шагами (Macklin, 2019). Тело задано полем
// расстояний. Вызывает сборщик модели, отдельно запускать не нужно:
//   node tools/drape-kit.mjs выкройка.json результат.json [складки.png]
import {readFileSync,writeFileSync} from 'node:fs';
import {deflateSync,crc32} from 'node:zlib';

const {min,max,abs,sin,cos,sign,sqrt,exp,round,floor}=Math;
const hypot=(x,y,z=0)=>sqrt(x*x+y*y+z*z);
const clamp=(x,a,b)=>min(b,max(a,x));
const ease=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const along=(a,d,k)=>[a[0]+d[0]*k,a[1]+d[1]*k,a[2]+d[2]*k];
const size=a=>hypot(a[0],a[1],a[2]);

// --- Поза. X к левой руке, Y назад, Z вверх ---------------------------
// Ключица, плечо, локоть в радианах, вниз со знаком плюс. Опущенная рука
// взята средней по стойке и бегу, поднятая из празднования гола.
const DOWN=[.122,1.134,.524], HIGH=[-.47,-1.02,.35];
const JOINT=.183;   // плечевой сустав от оси, см. CONFIG.player.shoulders
const FIT=.945;     // обычное сужение корпуса, см. fitBody в src/sleeves.js

const turnY=a=>[cos(a),0,sin(a), 0,1,0, -sin(a),0,cos(a)];
const turnZ=a=>[cos(a),-sin(a),0, sin(a),cos(a),0, 0,0,1];
const mul=(a,b)=>[0,1,2].flatMap(i=>[0,1,2].map(j=>a[3*i]*b[j]+a[3*i+1]*b[3+j]+a[3*i+2]*b[6+j]));
const apply=(m,v)=>[0,3,6].map(i=>m[i]*v[0]+m[i+1]*v[1]+m[i+2]*v[2]);

function pose([lift,swing,bend]) {
  const bones={}, arms=[];
  for(const [name,s] of [['Left',1],['Right',-1]]) {
    const neck=[s*.0722,0,1.492], arm=[s*.217,0,1.4585], elbow=[s*.5124,0,1.4402];
    const clavicle=turnY(s*lift), reach=apply(clavicle,sub(arm,neck));
    const joint=along(neck,reach,(JOINT-.0722)/abs(reach[0]));
    const upper=turnY(s*swing), bent=along(joint,apply(upper,sub(elbow,arm)),1);
    const fore=mul(upper,turnZ(-s*bend));
    const set=(bone,r,from,to)=>{bones[name+bone]=[...r,...sub(to,apply(r,from))];};
    set('Shoulder',clavicle,neck,neck);
    set('Arm',upper,arm,joint);
    set('ForeArm',fore,elbow,bent);
    set('Hand',fore,elbow,bent);
    arms.push({s,joint,elbow:bent,wrist:along(bent,apply(fore,[s*.262,0,-.008]),1)});
  }
  return {bones,arms};
}
const calm=pose(DOWN), high=pose(HIGH);
// Рукава у футболок втачаны наклонно. Длины берём с руки, опущенной
// наполовину: иначе вся ткань из-под мышки собирается в комок.
const cut=pose(DOWN.map(a=>.52*a)).bones;
const STILL=[1,0,0,0,1,0,0,0,1,0,0,0];
const skinOf=(row,bones)=>{
  const m=new Float64Array(12);
  for(const [name,w] of Object.entries(row))(bones[name]||STILL).forEach((v,i)=>{m[i]+=w*v;});
  return m;
};
function fit(x,z) {
  const torso=ease(.69,.97,z), axis=.0885*sign(x)*(1-torso)*ease(0,.081,abs(x));
  return (FIT-1)*(x-axis)*ease(.49,.685,z)*(1-ease(.148,.298,abs(x)));
}
const forward=(m,p)=>{
  const v=[p[0]+fit(p[0],p[2]),p[1],p[2]];
  return apply(m,v).map((q,i)=>q+m[9+i]);
};
function backward(m,p) {
  const [a,b,c,d,e,f,g,h,i]=m, det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
  const q=[p[0]-m[9],p[1]-m[10],p[2]-m[11]];
  const r=apply([e*i-f*h,c*h-b*i,b*f-c*e, f*g-d*i,a*i-c*g,c*d-a*f, d*h-e*g,b*g-a*h,a*e-b*d],q).map(v=>v/det);
  let x=r[0];
  for(let k=0;k<30;k++)x=r[0]-fit(x,r[2]);
  return [x,r[1],r[2]];
}

// --- Тело --------------------------------------------------------------
const merge=(a,b,k)=>{const h=clamp(.5+.5*(b-a)/k,0,1);return b+(a-b)*h-k*h*(1-h);};
function cone(p,a,b,ra,rb) {
  const d=sub(b,a), q=sub(p,a), l=d[0]*d[0]+d[1]*d[1]+d[2]*d[2];
  const t=clamp((q[0]*d[0]+q[1]*d[1]+q[2]*d[2])/l,0,1);
  return hypot(q[0]-t*d[0],q[1]-t*d[1],q[2]-t*d[2])-ra-(rb-ra)*t;
}
// Высота, полуширина, глубина вперёд и назад. Рост 1,80, обхват груди 100.
const TORSO=[
  [.80,.160,.095,.110],[.86,.170,.100,.122],[.92,.170,.100,.126],[.97,.162,.100,.118],[1.02,.150,.098,.100],
  [1.07,.141,.097,.088],[1.12,.138,.098,.085],[1.18,.143,.103,.092],[1.24,.151,.110,.103],[1.30,.158,.117,.112],
  [1.36,.160,.116,.116],[1.40,.156,.106,.114],[1.44,.140,.088,.104],[1.475,.105,.072,.088],[1.505,.074,.062,.072],
  [1.535,.062,.058,.064],[1.58,.058,.055,.060]];
// Ломаная таблица давала бы на груди горизонтальный излом.
const BODY=Array.from({length:157},(_,k)=>{
  const z=.80+k*.005, sum=[0,0,0,0];
  for(let i=0;i<TORSO.length-1;i++)for(let u=.05;u<1;u+=.1) {
    const [a,b]=[TORSO[i],TORSO[i+1]], h=a[0]+(b[0]-a[0])*u;
    const w=(b[0]-a[0])*exp(-(((h-z)/.022)**2));
    for(let c=1;c<4;c++)sum[c-1]+=w*(a[c]+(b[c]-a[c])*u);
    sum[3]+=w;
  }
  return [z,sum[0]/sum[3],sum[1]/sum[3],sum[2]/sum[3]];
});
function slab(p,rows) {
  const k=clamp(floor((p[2]-rows[0][0])/.005),0,rows.length-2);
  const a=rows[k], b=rows[k+1], t=clamp((p[2]-a[0])/(b[0]-a[0]),0,1);
  const wide=a[1]+(b[1]-a[1])*t, deep=p[1]<0 ? a[2]+(b[2]-a[2])*t : a[3]+(b[3]-a[3])*t;
  const q=(abs(p[0]/wide)**2.3+abs(p[1]/deep)**2.3)**(1/2.3), r=hypot(p[0],p[1]);
  return max(q>1e-6 ? r-r/q : -min(wide,deep),rows[0][0]-p[2],p[2]-rows.at(-1)[0]);
}
const HIPS=BODY.filter(r=>r[0]<=1.07);
function hips(p) {
  let d=slab(p,HIPS);
  for(const s of [1,-1])
    d=merge(d,min(cone(p,[s*.086,.010,.90],[s*.0885,.002,.70],.093,.080),
                  cone(p,[s*.0885,.002,.70],[s*.0893,0,.52],.080,.056)),.02);
  // Под майкой резинка прижимает пояс глубже, чем лежит сама майка.
  return d+.012*ease(.925,.98,p[2]);
}
function chest(p,arms) {
  let d=slab(p,BODY);
  for(const {s,joint,elbow,wrist} of arms) {
    // Скат от шеи 22 градуса и дальше только круче: дельта округляется
    // ниже него. Выпуклость у самого сустава смотрелась подплечником.
    d=merge(d,cone(p,[s*.040,.020,1.466],[joint[0]-s*.022,.006,joint[2]-.020],.046,.036),.03);
    d=merge(d,size(sub(p,[joint[0]+s*.004,0,joint[2]-.046]))-.057,.030);
    const u=sub(elbow,joint), f=sub(wrist,elbow);
    const limb=[[along(joint,u,.18),.054],[along(joint,u,.36),.053],[along(joint,u,.68),.053],[along(joint,u,.96),.043],
      [along(elbow,f,.2),.049],[along(elbow,f,.65),.036],[wrist,.031]];
    let arm=9;
    for(let k=0;k<limb.length-1;k++)arm=merge(arm,cone(p,limb[k][0],limb[k+1][0],limb[k][1],limb[k+1][1]),.012);
    d=merge(d,arm,.012);
  }
  return d;
}

// Расстояние и нормаль в узлах сетки, между узлами интерполяция.
function field(lo,hi,step,distance) {
  const n=lo.map((a,i)=>Math.ceil((hi[i]-a)/step)+1), [nx,ny,nz]=n;
  const d=new Float32Array(nx*ny*nz);
  for(let i=0,k=0;i<nx;i++)for(let j=0;j<ny;j++)for(let l=0;l<nz;l++,k++)
    d[k]=distance([lo[0]+i*step,lo[1]+j*step,lo[2]+l*step]);
  const X=ny*nz, Y=nz, out=new Float64Array(4), [x0,y0,z0]=lo;
  return (x,y,z)=>{
    x=clamp((x-x0)/step,1,nx-2.001); y=clamp((y-y0)/step,1,ny-2.001); z=clamp((z-z0)/step,1,nz-2.001);
    const i=floor(x), j=floor(y), l=floor(z), u=x-i, v=y-j, w=z-l, o=i*X+j*Y+l;
    const a=(1-u)*(1-v), b=(1-u)*v, c=u*(1-v), e=u*v;
    const at=o=>(a*d[o]+b*d[o+Y]+c*d[o+X]+e*d[o+X+Y])*(1-w)+(a*d[o+1]+b*d[o+Y+1]+c*d[o+X+1]+e*d[o+X+Y+1])*w;
    out[3]=at(o);
    if(out[3]<.012) {
      const gx=at(o+X)-at(o-X), gy=at(o+Y)-at(o-Y), gz=at(o+1)-at(o-1), r=1/(hypot(gx,gy,gz)||1);
      out[0]=gx*r; out[1]=gy*r; out[2]=gz*r;
    }
    return out;
  };
}

// --- Сетка ---------------------------------------------------------------
// Каждый многоугольник делим через середины рёбер. Исходные точки
// сохраняют номера, у новых запоминаем, между кем они стоят.
function refine(count,faces,uv) {
  const parents=Array.from({length:count},(_,i)=>[i]), mid=new Map(), out=[], map=[];
  const mean=(...a)=>[0,1].map(k=>a.reduce((s,p)=>s+p[k],0)/a.length);
  const between=(a,b)=>{
    const key=a<b ? a*1e6+b : b*1e6+a;
    if(!mid.has(key)){mid.set(key,parents.length);parents.push([a,b]);}
    return mid.get(key);
  };
  faces.forEach((f,i)=>{
    const ring=f.map((a,k)=>between(a,f[(k+1)%f.length]));
    const c=parents.length, t=uv[i];
    parents.push(f);
    f.forEach((a,k)=>{
      out.push([a,ring[k],c,ring.at(k-1)]);
      map.push([t[k],mean(t[k],t[(k+1)%t.length]),mean(...t),mean(t[k],t.at(k-1))]);
    });
  });
  return {parents,faces:out,uv:map};
}
const spread=(parents,data)=>parents.map(p=>{
  const a=Array(data[p[0]].length).fill(0);
  for(const i of p)for(let k=0;k<a.length;k++)a[k]+=data[i][k]/p.length;
  return a;
});

// Общий обход граней лицом наружу: левая и правая части кроились зеркально.
function orient(p,faces,uv) {
  const border=new Map(), near=faces.map(()=>[]), flip=Array(faces.length);
  faces.forEach((r,f)=>r.forEach((a,k)=>{
    const b=r[(k+1)%r.length], key=min(a,b)*1e6+max(a,b), other=border.get(key);
    if(!other)border.set(key,[f,a<b]);
    else {near[f].push([other[0],other[1]===a<b]);near[other[0]].push([f,other[1]===a<b]);}
  }));
  for(let first=0;first<faces.length;first++) {
    if(flip[first]!==undefined)continue;
    const queue=[first];
    flip[first]=false;
    for(const f of queue)for(const [g,turned] of near[f])if(flip[g]===undefined){flip[g]=flip[f]!==turned;queue.push(g);}
    let volume=0;
    for(const f of queue) {
      const r=faces[f], a=p[r[0]];
      for(let k=1;k<r.length-1;k++) {
        const b=p[r[k]], c=p[r[k+1]];
        volume+=(flip[f] ? -1:1)*(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]));
      }
    }
    if(volume<0)for(const f of queue)flip[f]=!flip[f];
  }
  const turn=list=>list.map((r,f)=>flip[f] ? r.slice().reverse() : r);
  return {faces:turn(faces),uv:turn(uv)};
}

function normals(x,faces) {
  const n=new Float64Array(x.length);
  for(const f of faces) {
    const [a,b,c,d]=[f[0],f[1],f[2],f[3]??f[0]].map(i=>3*i);
    const u=[x[c]-x[a],x[c+1]-x[a+1],x[c+2]-x[a+2]], v=[x[d]-x[b],x[d+1]-x[b+1],x[d+2]-x[b+2]];
    const q=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    for(const i of f)for(let k=0;k<3;k++)n[3*i+k]+=q[k];
  }
  for(let i=0;i<n.length;i+=3) {
    const l=hypot(n[i],n[i+1],n[i+2])||1;
    n[i]/=l; n[i+1]/=l; n[i+2]/=l;
  }
  return n;
}

// Связи: длина рёбер, перекос по диагоналям и изгиб через соседние клетки.
const SLACK=.030;
const CLOTH={density:.20,stretch:.0015,shear:.012,bend:1.3e-5};
function sew(rest,faces,give,bend=CLOTH.bend) {
  const edges=new Map(), length=(a,b)=>size(sub(rest[a],rest[b]));
  const links=[], folds=[], share=[], seen=new Set(), mass=new Float64Array(rest.length);
  for(const [a,b,c,d] of faces) {
    links.push([a,c,CLOTH.shear],[b,d,CLOTH.shear]);
    const u=sub(rest[c],rest[a]), v=sub(rest[d],rest[b]);
    const area=.5*hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
    for(const i of [a,b,c,d])mass[i]+=.25*area*CLOTH.density;
    for(const [i,j,p,q] of [[a,b,d,c],[b,c,a,d],[c,d,b,a],[d,a,c,b]]) {
      const key=min(i,j)*1e6+max(i,j), one=i<j ? [p,q]:[q,p], two=edges.get(key);
      if(!two){edges.set(key,one);links.push([i,j,CLOTH.stretch]);continue;}
      for(const k of [0,1]) {
        const m=k ? max(i,j):min(i,j), lo=min(one[k],two[k]), hi=max(one[k],two[k]);
        const id=(lo*1e6+hi)+':'+m;
        if(lo===hi || seen.has(id))continue;
        seen.add(id);
        // Доля берётся с выкройки: рядом с швами клетки разного размера.
        const d=sub(rest[hi],rest[lo]), e=sub(rest[m],rest[lo]), l=size(d);
        const t=(e[0]*d[0]+e[1]*d[1]+e[2]*d[2])/(l*l);
        if(t<.25 || t>.75 || size(sub(e,along([0,0,0],d,t)))>.2*l)continue;
        folds.push([lo,m,hi]);
        share.push(t);
      }
    }
  }
  return {mass,
    i:Int32Array.from(links,l=>l[0]),j:Int32Array.from(links,l=>l[1]),
    rest:Float64Array.from(links,l=>length(l[0],l[1])*give(along(rest[l[0]],sub(rest[l[1]],rest[l[0]]),.5))),soft:Float64Array.from(links,l=>l[2]),
    fold:Int32Array.from(folds.flat()),share:Float64Array.from(share),
    give:Float64Array.from(folds,([a,,b])=>(.5*length(a,b))**2/(4*bend))};
}

function settle(x,mesh,{pin,body,gap,seconds,limit,name,friction=.35,gravity=9.81}) {
  const parts=20;
  const {i:I,j:J,rest,soft,fold,share,give,mass}=mesh, n=mass.length;
  const h=1/60/parts, hh=1/(h*h), keep=exp(-2.2*h), v=new Float64Array(3*n), old=new Float64Array(3*n);
  const w=Float64Array.from(mass,(m,k)=>pin[k] ? 0 : 1/max(m,1e-7));
  const steps=round(seconds*60*parts);
  for(let step=0;step<steps;step++) {
    old.set(x);
    for(let k=0;k<n;k++)if(w[k]) {
      const a=3*k;
      v[a+2]-=gravity*h;
      x[a]+=v[a]*h; x[a+1]+=v[a+1]*h; x[a+2]+=v[a+2]*h;
    }
    for(let k=0;k<I.length;k++) {
      const p=I[k], q=J[k], wp=w[p], wq=w[q];
      if(!(wp+wq))continue;
      const a=3*p, b=3*q, dx=x[a]-x[b], dy=x[a+1]-x[b+1], dz=x[a+2]-x[b+2];
      const l=sqrt(dx*dx+dy*dy+dz*dz)||1e-9, s=(rest[k]-l)/(l*(wp+wq+soft[k]*hh));
      x[a]+=wp*s*dx; x[a+1]+=wp*s*dy; x[a+2]+=wp*s*dz;
      x[b]-=wq*s*dx; x[b+1]-=wq*s*dy; x[b+2]-=wq*s*dz;
    }
    for(let k=0,f=0;k<give.length;k++,f+=3) {
      const p=fold[f], m=fold[f+1], q=fold[f+2], wp=w[p], wm=w[m], wq=w[q];
      const t=share[k], u=1-t, total=wm+u*u*wp+t*t*wq;
      if(!total)continue;
      const s=1/(total+give[k]*hh);
      for(let c=0;c<3;c++) {
        const d=(u*x[3*p+c]+t*x[3*q+c]-x[3*m+c])*s;
        x[3*p+c]-=u*wp*d; x[3*m+c]+=wm*d; x[3*q+c]-=t*wq*d;
      }
    }
    let speed=0;
    for(let k=0;k<n;k++)if(w[k]) {
      const a=3*k, f=body(x[a],x[a+1],x[a+2]), deep=gap-f[3];
      if(deep>0) {
        // Трение: ткань на плече не сползает к шее и на руку.
        x[a]+=f[0]*deep; x[a+1]+=f[1]*deep; x[a+2]+=f[2]*deep;
        let dx=x[a]-old[a], dy=x[a+1]-old[a+1], dz=x[a+2]-old[a+2];
        const t=dx*f[0]+dy*f[1]+dz*f[2];
        dx-=t*f[0]; dy-=t*f[1]; dz-=t*f[2];
        const r=min(1,friction*deep/(hypot(dx,dy,dz)||1e-9));
        x[a]-=r*dx; x[a+1]-=r*dy; x[a+2]-=r*dz;
      }
      limit?.(k,x);
      let s=0;
      for(let c=0;c<3;c++){v[a+c]=(x[a+c]-old[a+c])/h*keep;s+=v[a+c]**2;}
      if(s>4){const r=2/sqrt(s);v[a]*=r;v[a+1]*=r;v[a+2]*=r;s=4;}
      speed+=s;
    }
    if(!(step%(15*parts)))console.log('  ',name,(step*h).toFixed(2),'с · скорость',sqrt(speed/n).toFixed(3));
  }
  return x;
}

// --- Порядок посадки ----------------------------------------------------
const [input,output,sheet]=process.argv.slice(2);
const {points,faces,uv,sections,weights,lining,collar}=JSON.parse(readFileSync(input));
const inside=new Set(lining), neck=new Set(collar);
const down=weights.map(w=>skinOf(w,calm.bones)), up=weights.map(w=>skinOf(w,high.bones));
const posed=points.map((p,i)=>forward(down[i],p));
// Плечевой шов сполз с плеча, и длинный рукав опустился вместе с ним.
// Укорачиваем его, лишнее собирается мягкими сборками над манжетой.
const flat=points.map((p,i)=>{
  const x=sections[i][0]==='long' ? sign(p[0])*(abs(p[0])-.080*(abs(p[0])-.311)) : p[0];
  const m=skinOf(weights[i],cut);
  return apply(m,[x,p[1],p[2]]).map((v,k)=>v+m[9+k]);
});
// Оба рукава начинаются от одного кольца и считаются вместе. Друг друга
// они не чувствуют: на игроке всегда только один из них.
const key=p=>p.map(v=>round(v*1e4)).join();
const shoulder=new Map(sections.flatMap(([part],i)=>part==='shoulder' ? [[key(points[i]),i]] : []));
const twins=new Map(sections.flatMap(([part],i)=>{
  const at=part==='long' ? shoulder.get(key(points[i])) : undefined;
  return at===undefined ? [] : [[i,at]];
}));

// Ношеная ткань нигде не лежит ровно. Где длины чуть больше, она
// собирается в залом: больше всего на пояснице, боках и у локтя.
const lattice=(x,y,z)=>{const v=sin(x*127.1+y*311.7+z*74.7)*43758.5453;return v-floor(v);};
function noise(x,y,z) {
  const i=floor(x), j=floor(y), k=floor(z), u=ease(0,1,x-i), v=ease(0,1,y-j), w=ease(0,1,z-k);
  let sum=0;
  for(let c=0;c<8;c++)sum+=lattice(i+(c&1),j+(c>>1&1),k+(c>>2))*
    (c&1 ? u:1-u)*(c&2 ? v:1-v)*(c&4 ? w:1-w);
  return 2*sum-1;
}
function slack(p) {
  const [x,y,z]=p, side=ease(.10,.19,abs(x));
  const waist=ease(1.30,1.12,z)*(.5+.5*side+.5*ease(-.04,.1,y));
  const loose=.012*waist+.012*side*ease(1.44,1.30,z);
  // Между лопатками полотно натянуто, на нём печатают фамилию и номер.
  const back=.034*ease(-.03,.05,y)*ease(1.05,1.25,z)*ease(.17,.09,abs(x));
  // Кокетка сидит внатяг: лишние два миллиметра у ворота уже дают валик.
  const yoke=.03*ease(1.44,1.505,z);
  return 1+loose-back-yoke+SLACK*(1-ease(1.40,1.48,z))*(noise(x*9+3,y*9,z*11)+.6*noise(x*21,y*21+5,z*25));
}

function garment(parts) {
  const chosen=faces.flatMap((f,k)=>f.length<5 && f.every(i=>parts.includes(sections[i][0]) && !inside.has(i) && !neck.has(i)) ? [k]:[]);
  const own=chosen.map(k=>faces[k].map(i=>twins.get(i) ?? i));
  const ids=[...new Set(own.flat())].sort((a,b)=>a-b), at=new Map(ids.map((v,k)=>[v,k]));
  const net=refine(ids.length,own.map(f=>f.map(i=>at.get(i))),chosen.map(k=>uv[k])), {parents}=net;
  const pick=data=>spread(parents,ids.map(i=>data[i]));
  const start=pick(posed);
  return {parts,ids,parents,start,rest:pick(flat),...orient(start,net.faces,net.uv),
    every:test=>parents.map(p=>p.every(k=>test(ids[k])))};
}
function finish(g,x) {
  g.x=x;
  lay(g,x,down,posed);
}
// За какой точкой лица идёт изнанка: ближайшая той же детали и той же
// стороны. Короткий рукав и длинный лежат друг в друге, их не путаем.
const facing=new Map();
function face(g,i) {
  if(!facing.has(i)) {
    let best=9, at=0;
    g.ids.forEach((id,k)=>{
      const d=size(sub(points[id],points[i]));
      if(d<best && sections[id][0]===sections[i][0] && points[id][0]*points[i][0]>=-1e-6){best=d;at=k;}
    });
    facing.set(i,{at,id:g.ids[at],step:clamp(best,.0012,.004)});
  }
  return facing.get(i);
}
// Полотно переносим на точки модели. Изнанка подгибов повторяет лицо на
// толщину двойной ткани.
function lay(g,x,skin,posed) {
  const normal=normals(x,g.faces), parts=new Set(g.ids.map(i=>sections[i][0]));
  g.ids.forEach((id,k)=>{posed[id]=[x[3*k],x[3*k+1],x[3*k+2]];});
  for(const [i,at] of twins)if(parts.has('long'))posed[i]=posed[at];
  for(const i of inside)if(parts.has(sections[i][0])) {
    const {at,id,step}=face(g,i), n=normal.subarray(3*at,3*at+3);
    // Вдоль полотна сохраняем сдвиг выкройки, иначе две точки изнанки
    // сходятся под одной лицевой.
    const d=apply(skin[i],sub(points[i],points[id])), across=d[0]*n[0]+d[1]*n[1]+d[2]*n[2];
    posed[i]=[0,1,2].map(c=>posed[id][c]+d[c]-(across+step)*n[c]);
  }
}

// Шорты держатся на поясе. Штанины не заходят за середину тела,
// шаговый шов не даёт ткани провалиться между бёдер.
const lower=field([-.27,-.25,.5],[.27,.25,1.1],.006,hips);
const shorts=garment(['seat','shorts']);
{
  const g=shorts, x=Float64Array.from(g.start.flat());
  const side=g.parents.map(p=>{const s=new Set(p.map(k=>sections[g.ids[k]][1]));return s.size===1 ? [...s][0] : 0;});
  settle(x,sew(g.rest,g.faces,slack),{name:'шорты',seconds:1.4,gap:.004,
    pin:g.every(i=>points[i][2]>.985),body:lower,
    limit:(k,x)=>{
      const [x0,,z0]=g.start[k], low=z0-.012-.3*max(0,abs(x0)-.012);
      if(side[k] && x[3*k]*side[k]<.0035)x[3*k]=.0035*side[k];
      if(x[3*k+2]<low)x[3*k+2]=low;
    }});
  finish(g,x);
}
// Готовые шорты становятся опорой для подола: радиус по кругу и высоте.
const ROWS=48, TURNS=96, around=new Float64Array(ROWS*TURNS);
for(let k=0;k<shorts.x.length;k+=3) {
  const [x,y,z]=shorts.x.subarray(k,k+3), row=round((z-.80)/.005), t=round((Math.atan2(y,x)/(2*Math.PI)+1)*TURNS)%TURNS;
  for(let i=max(0,row-1);i<=min(ROWS-1,row+1);i++)for(let j=-1;j<2;j++) {
    const q=i*TURNS+(t+j+TURNS)%TURNS;
    around[q]=max(around[q],hypot(x,y));
  }
}
const seat=p=>{
  const row=clamp((p[2]-.80)/.005,0,ROWS-1.001), t=(Math.atan2(p[1],p[0])/(2*Math.PI)+1)*TURNS;
  const i=floor(row), j=floor(t), u=row-i, v=t-j, at=(a,b)=>around[a*TURNS+b%TURNS];
  const r=(at(i,j)*(1-v)+at(i,j+1)*v)*(1-u)+(at(i+1,j)*(1-v)+at(i+1,j+1)*v)*u;
  // К поясу опора плавно уходит под майку, иначе на животе ступенька.
  return hypot(p[0],p[1])-r-.003+.045*ease(.945,1.03,p[2]);
};

// Футболка висит на плечах и ложится на шорты. Манжета длинного рукава
// прижата к запястью.
const sewn=new Set(faces.filter(f=>f.some(i=>neck.has(i))).flat().filter(i=>!neck.has(i)));
const upper=field([-.50,-.40,.80],[.50,.26,1.62],.006,p=>min(chest(p,calm.arms),seat(p)));
const shirt=garment(['shirt','shoulder','sleeve','long']);
const thread=sew(shirt.rest,shirt.faces,slack);
const hold=shirt.every(i=>sewn.has(i) || sections[i][0]==='long' && abs(points[i][0])>.721);
// Длинный рукав не стекает на манжету: у каждого кольца предел вдоль
// предплечья. Иначе полотно складывалось на ней вдвое и просвечивало.
const above=skin=>{
  const stops=shirt.parents.map(p=>{
    const at=p.map(k=>shirt.ids[k]), i=at[0], side=sign(points[i][0]);
    const x=at.reduce((s,k)=>s+abs(points[k][0]),0)/at.length;
    if(x<.60 || x>.721 || at.some(k=>sections[k][0]!=='long'))return null;
    const stop=.720-.25*(.720-x), n=apply(skin[i],[side,-.0306,0]);
    const q=forward(skin[i],[side*stop,0,1.4402-.0306*(stop-.5124)]);
    return [...n,q[0]*n[0]+q[1]*n[1]+q[2]*n[2]];
  });
  return (k,x)=>{
    const n=stops[k], a=3*k, over=n && x[a]*n[0]+x[a+1]*n[1]+x[a+2]*n[2]-n[3];
    if(over>0){x[a]-=over*n[0];x[a+1]-=over*n[1];x[a+2]-=over*n[2];}
  };
};
finish(shirt,settle(Float64Array.from(shirt.start.flat()),thread,
  {name:'футболка',seconds:1.6,gap:.0045,body:upper,pin:hold,limit:above(down)}));

// Та же футболка с поднятыми руками: из-под мышки к поясу идёт
// натянутая складка. Рукав держится на влажной коже и не сползает.
const raised=points.map((p,i)=>forward(up[i],p));
lay(shirt,settle(Float64Array.from(spread(shirt.parents,shirt.ids.map(i=>raised[i])).flat()),thread,
  {name:'руки вверх',seconds:1,gap:.0045,pin:hold,friction:1.2,limit:above(up),
    body:field([-.56,-.40,.80],[.56,.30,2.10],.008,p=>min(chest(p,high.arms),seat(p)))}),up,raised);

const cloth=['shirt','shoulder','sleeve','long','seat','shorts'];
const moved=i=>cloth.includes(sections[i][0]) && !neck.has(i) && (inside.has(i) || !sewn.has(i));
const back=(skin,posed)=>points.map((p,i)=>moved(i) ? backward(skin[i],posed[i]) : p);
const rest=back(down,posed);

// Игре нужна разница двух посадок. По верху руки ткань и так натянута, а на
// погоне при подъёме сминается мельче сетки: там остаётся прежняя форма.
let lift=back(up,raised).map((p,i)=>shirt.parts.includes(sections[i][0]) ?
  along([0,0,0],sub(p,rest[i]),ease(1.465,1.425,points[i][2])) : [0,0,0]);
const near=points.map(()=>new Set());
for(const f of faces)f.forEach((a,k)=>{near[a].add(f[(k+1)%f.length]);near[a].add(f.at(k-1));});
for(let n=0;n<4;n++) {
  lift=lift.map((v,i)=>near[i].size && moved(i) && shirt.parts.includes(sections[i][0]) ?
    [0,1,2].map(c=>.5*v[c]+.5*[...near[i]].reduce((s,j)=>s+lift[j][c],0)/near[i].size) : v);
  for(const [i,at] of twins)lift[i]=lift[at];
}
// Порознь сглаженные стороны манжеты при подъёме руки прошли бы насквозь.
for(const [i,{id}] of facing)lift[i]=lift[id];
// Посадку отдаём и как есть: по ней сборщик считает мягкие тени.
writeFileSync(output,JSON.stringify({posed,rest,lift}));

// --- Карта складок ----------------------------------------------------------
// Сетка игрока держит изгибы шире пяти сантиметров. Заломы мельче считаем
// тем же полотном, но мягче, и отдаём свету наклонами поверхности.
// Слева на карте ткань в покое, справа сжатая: повёрнутый корпус, согнутый
// локоть, поднятое бедро. Подол и манжета при этом закреплены.
const TILE=1024, SLOPE=.6, RELIEF=.007;

// Где на карте лежит участок формы. Стороны и длинный рукав разведены по
// свободным местам атласа. То же правило записано в foldAt, src/cloth.js.
function place([u,v],part,left,behind) {
  if(v<.5)return [u,v];
  if(part==='seat' || part==='shorts') {
    if(v>.875)v-=.25;
    return [.25+.5*u+(left ? 0:.25),v+(behind ? .25:0)];
  }
  if(u>.25)return [u,v+(left ? .25:0)];
  return [u,v+(part==='long' ? .25:0)];
}

const crumple=p=>slack(p)+.020*noise(p[0]*37,p[1]*37+7,p[2]*41)+.012*noise(p[0]*80+9,p[1]*80,p[2]*85);
// Насколько выкройка длиннее закреплённого полотна. Выше подмышек и у
// самой проймы ничего не меняем, там шов держит форму.
function squeeze(p,part) {
  const [x,y,z]=p, front=ease(.03,-.05,y);
  if(part==='seat' || part==='shorts')
    return [x,y,z*1.02+(.006+.020*front)*Math.tanh((z-.845)/.055)];
  if(part==='shirt') {
    const a=.30*(ease(.96,1.32,z)-1), low=max(0,1.33-z);
    return [x*cos(a)-y*sin(a),x*sin(a)+y*cos(a),z-.055*low*low/(low+.03)];
  }
  const far=max(0,abs(x)-.20), elbow=part==='long' ? (.006+.022*front)*(1+Math.tanh((abs(x)-.512)/.05)) : 0;
  return [x+sign(x)*(.07*far*far/(far+.02)+elbow),y,z];
}

// На корпусе ткань свободна и под весом почти разглаживается. Заломы, что
// остаются от движения, проводим сами: лучи от подмышек, долевые складки
// к подолу и дуги на пояснице. Дуга от середины груди к левому боку и
// высота, в метрах. Ширина и глубина в миллиметрах.
const ROUND=1.15, creases=[[],[]];
function crease(state,from,bend,to,wide,deep) {
  const n=26, line=Array.from({length:n+1},(_,k)=>{
    const t=k/n, a=(1-t)**2, b=2*t*(1-t), c=t*t;
    return [a*from[0]+b*bend[0]+c*to[0],a*from[1]+b*bend[1]+c*to[1]];
  });
  const [s0,s1,z0,z1]=[0,1].flatMap(c=>[min(...line.map(p=>p[c])),max(...line.map(p=>p[c]))]);
  creases[state].push({line,wide:wide/1e3,deep:deep/1e3,box:[(s0+s1)/2,(s1-s0)/2,(z0+z1)/2,(z1-z0)/2]});
}
{
  const back=ROUND/2;
  for(const s of [1,-1]) {
    const at=(x,z)=>[s*x,z], rear=(x,z)=>[back-s*x,z], k=s>0 ? 0:1;
    // Перед.
    crease(0,at(.264,1.352),at(.17,1.318),at(.075,[1.292,1.301][k]),15,2.6);
    crease(0,at(.268,1.338),at(.19,1.262),at([.088,.10][k],1.186),18,3.4);
    crease(0,at(.276,1.327),at(.226,1.20),at(.150,[1.052,1.075][k]),19,3.0);
    crease(0,at([.075,.102][k],1.215),at(.092,1.10),at([.070,.108][k],.944),23,2.7);
    crease(0,at([.176,.186][k],1.13),at(.196,1.05),at(.186,.938),20,2.8);
    crease(1,at(.262,1.36),at(.15,1.326),at([.02,.048][k],1.296),15,4.4);
    crease(1,at(.266,1.346),at(.155,1.266),at([-.030,.022][k],1.196),18,5.6);
    crease(1,at(.270,1.334),at(.20,1.226),at([.032,.058][k],1.088),19,5.8);
    crease(1,at(.277,1.322),at(.243,1.17),at([.120,.138][k],1.000),18,5.0);
    crease(1,at(.232,1.115),at(.12,1.062),at([-.045,.01][k],1.046),16,4.6);
    crease(1,at(.214,1.040),at(.10,.992),at([.0,-.03][k],.982),13,3.8);
    // Спина: между лопаток ровно под печать, ниже ткань собирается дугами.
    crease(0,rear(.262,1.356),rear(.20,1.284),rear([.142,.150][k],1.182),18,3.2);
    crease(0,rear(.272,1.330),rear(.236,1.19),rear(.176,[1.046,1.03][k]),19,3.1);
    crease(0,rear([.052,.078][k],1.165),rear(.075,1.05),rear([.064,.052][k],.936),24,3.0);
    crease(0,rear([.150,.142][k],1.12),rear(.156,1.04),rear(.171,.935),20,2.7);
    crease(1,rear(.258,1.366),rear(.18,1.31),rear([.085,.105][k],1.246),16,4.8);
    crease(1,rear(.266,1.342),rear(.196,1.226),rear([.066,.092][k],1.106),19,5.8);
    crease(1,rear(.275,1.322),rear(.240,1.16),rear([.142,.126][k],.996),18,5.0);
    // Бок сжимается, когда таз и плечи идут навстречу.
    for(const [z,w,d] of [[1.158,12,4.2],[1.102,14,5.0],[1.045,13,4.6]])
      crease(1,at(.196,z+.014*k),at(.29,z-.026),at(.386,z+.018-.012*k),w,d);
  }
  crease(0,[.385,1.098],[back,1.052],[.752,1.112],18,2.5);
  crease(1,[.372,1.126],[back+.01,1.078],[.770,1.118],16,5.2);
  crease(1,[.402,1.078],[back-.02,1.026],[.728,1.082],15,4.8);
  crease(1,[.420,1.024],[back+.02,.985],[.740,1.034],13,4.0);
}
// Гребень круглый, впадина рядом с ним уже.
const ridge=d=>exp(-1.14*d*d)-.56*exp(-2.7*(d-1.18)**2);
function creased(state,[x,y,z]) {
  // У ворота и проймы полотно держат швы.
  const loose=ease(1.44,1.39,z)*(1-ease(.150,.185,abs(x))*ease(1.30,1.35,z));
  if(!loose)return 0;
  let s=Math.atan2(x,-y)/(2*Math.PI)*ROUND, sum=0;
  const stray=(k,o)=>noise(x*k+o,y*k,z*k)+.3*noise(x*3*k,y*3*k+o,z*3*k);
  s+=.010*stray(13,3); z+=.010*stray(12,8);
  for(const {line,wide,deep,box} of creases[state]) {
    const off=s-box[0]-ROUND*round((s-box[0])/ROUND);
    if(abs(off)>box[1]+4*wide || abs(z-box[2])>box[3]+4*wide)continue;
    let best=1, side=0, part=0;
    for(let k=0;k<line.length-1;k++) {
      const [a,b]=[line[k],line[k+1]], dx=b[0]-a[0], dz=b[1]-a[1], l=dx*dx+dz*dz;
      const u=s-a[0]-ROUND*round((s-a[0])/ROUND), v=z-a[1], t=clamp((u*dx+v*dz)/l,0,1);
      const d=hypot(u-t*dx,v-t*dz);
      if(d<best){best=d;side=sign(u*dz-v*dx)||1;part=(k+t)/(line.length-1);}
    }
    if(best>4*wide)continue;
    // К концам залом сужается и сходит на нет.
    const fade=ease(0,.22,part)*ease(1,.55,part);
    sum+=deep*fade*ridge(best*side/(wide*(.62+.38*fade)));
  }
  return sum*loose;
}

function wrinkles(g,squeezed) {
  const {faces,uv}=g, owner=g.parents.map(p=>sections[g.ids[p[0]]][0]);
  const origin=spread(g.parents,g.ids.map(i=>points[i]));
  const rest=squeezed ? g.rest.map((p,k)=>squeeze(p,owner[k])) : g.rest;
  const pin=g===shorts ? g.every(i=>points[i][2]>.985 || squeezed && points[i][2]<.662) :
    g.every(i=>sewn.has(i) || sections[i][0]==='long' && abs(points[i][0])>.721 ||
      squeezed && (points[i][2]<.935 || sections[i][0]==='sleeve' && abs(points[i][0])>.43));
  const p=settle(g.x.slice(),sew(rest,faces,crumple,3.5e-6),
    {name:squeezed ? 'складки, сжатие':'складки, покой',pin,seconds:.5,gap:.0045,body:g===shorts ? lower:upper,
      limit:g===shorts ? null:above(down),gravity:squeezed ? 1.5:7});
  // Вычитаем всё, что уже есть в сетке игрока.
  const near=Array.from(pin,()=>new Set());
  for(const f of faces)f.forEach((a,k)=>{near[a].add(f[(k+1)%4]);near[a].add(f.at(k-1));});
  const soften=a=>{
    let from=a, to=new Float64Array(a.length);
    for(let n=0;n<11;n++) {
      near.forEach((set,i)=>{
        for(let c=0;c<3;c++) {
          let sum=0;
          for(const j of set)sum+=from[3*j+c];
          to[3*i+c]=.5*(from[3*i+c]+sum/set.size);
        }
      });
      [from,to]=[to,n ? from:new Float64Array(a.length)];
    }
    return from;
  };
  const wide=soften(p), wider=soften(wide), base=p.map((_,k)=>2*wide[k]-wider[k]), n=normals(base,faces);
  const h=Float64Array.from(pin,(_,k)=>(p[3*k]-base[3*k])*n[3*k]+(p[3*k+1]-base[3*k+1])*n[3*k+1]+(p[3*k+2]-base[3*k+2])*n[3*k+2]);
  // На груди и лопатках ткань лежит ровно, у проймы её держит шов.
  h.forEach((v,k)=>{
    const [x,,z]=origin[k], sleeve=['shoulder','sleeve','long'].includes(owner[k]);
    h[k]=1.4*v*(owner[k]==='shirt' ? ease(1.37,1.25,z) : sleeve ? ease(.17,.26,abs(x)) : 1);
  });
  return {faces,uv,h,owner,origin};
}

function bakeFolds(file) {
  const W=2*TILE, H=TILE, height=new Float32Array(W*H), done=new Uint8Array(W*H);
  const spot=new Float32Array(3*W*H).fill(9);
  // Участки не смешиваются: каждый занимает целую клетку карты.
  const cell=k=>{const x=k%W, y=floor(k/W);return y<TILE/2 ? floor(x/TILE*2) : 8*floor(y/TILE*4)+floor(x/TILE*4);};
  const same=(k,j)=>done[j] && cell(k)===cell(j);
  // Четырёхугольник сетки целиком. Билинейно: иначе на косой складке
  // проступает лесенка из треугольников.
  const patch=(p,h,at,second)=>{
    for(const [i,j,k] of [[0,1,2],[0,2,3]]) {
      const a=p[i], b=p[j], c=p[k], area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      if(abs(area)<1e-9)continue;
      for(let y=max(0,floor(min(a[1],b[1],c[1])));y<=min(H-1,floor(max(a[1],b[1],c[1])));y++)
        for(let x=max(0,floor(min(a[0],b[0],c[0])));x<=min(W-1,floor(max(a[0],b[0],c[0])));x++) {
          const u=x+.5, v=y+.5, q=y*W+x;
          const r=((c[0]-u)*(a[1]-v)-(c[1]-v)*(a[0]-u))/area, t=((a[0]-u)*(b[1]-v)-(a[1]-v)*(b[0]-u))/area;
          if(min(r,t,1-r-t)<-1e-3 || second && done[q])continue;
          const s=j===1 ? r+t:r, w=j===1 ? t:r+t, mix=(a,b,c,d)=>(1-w)*((1-s)*a+s*b)+w*((1-s)*d+s*c);
          height[q]=mix(...h);
          for(let k=0;k<3;k++)spot[3*q+k]=at ? mix(at[0][k],at[1][k],at[2][k],at[3][k]):9;
          done[q]=1;
        }
    }
  };
  const sheets=[shorts,shirt].flatMap(g=>[0,1].map(state=>({state,...wrinkles(g,state)})));
  // Каждая грань ложится на своё место, а у границы сторон ещё и по
  // другую её сторону, но только в клетки, где своих нет.
  for(const second of [false,true])for(const {state,faces,uv,h,owner,origin} of sheets)faces.forEach((f,k)=>{
    const part=f.map(i=>owner[i]).find(p=>p!=='shoulder') ?? 'shoulder';
    const x=f.reduce((s,i)=>s+origin[i][0],0)/4, y=f.reduce((s,i)=>s+origin[i][1],0)/4;
    const sleeve=['shoulder','sleeve','long'].includes(part) && uv[k][0][1]>.5;
    if(sleeve && x>0)return;
    const at=part==='shirt' && !sleeve ? f.map(i=>origin[i]):null;
    const draw=(name,left,behind)=>patch(uv[k].map(t=>{
      const [u,v]=place([t[0],1-t[1]],name,left,behind);
      return [(u+state)*TILE,v*TILE];
    }),f.map(i=>h[i]),at,second);
    if(!second) {
      draw(part,x>0,y>0);
      if(part==='shoulder')draw('long',x>0,y>0);
    } else if(!sleeve) {
      if(abs(x)<.03)draw(part,x<=0,y>0);
      if(abs(y)<.03)draw(part,x>0,y<=0);
    }
  });
  const kernel=[.0545,.2442,.4026,.2442,.0545];
  for(let n=0;n<7;n++)for(const step of [1,W]) {
    const from=height.slice();
    for(let k=2*step;k<height.length-2*step;k++)if(done[k]) {
      let sum=0, w=0;
      for(let j=-2;j<3;j++)if(same(k,k+j*step)){sum+=kernel[j+2]*from[k+j*step];w+=kernel[j+2];}
      height[k]=sum/w;
    }
  }
  for(let k=0;k<height.length;k++)if(spot[3*k]<9)height[k]+=creased(+(k%W>=TILE),spot.subarray(3*k,3*k+3));
  // Поля вокруг участков, чтобы на краях не подмешивалась пустота.
  for(let n=0;n<10;n++) {
    const before=done.slice();
    for(let k=0;k<done.length;k++)if(!before[k]) {
      let sum=0, c=0;
      for(const j of [k-1,k+1,k-W,k+W])if(before[j] && cell(j)===cell(k)){sum+=height[j];c++;}
      if(c){height[k]=sum/c;done[k]=1;}
    }
  }
  const raw=Buffer.alloc(H*(3*W+1)), byte=v=>clamp(round(127.5+127.5*v),0,255);
  let peak=0;
  for(let y=0,k=0;y<H;y++)for(let x=0;x<W;x++,k++) {
    const l=x && same(k,k-1) ? k-1:k, r=x<W-1 && same(k,k+1) ? k+1:k, up=y && same(k,k-W) ? k-W:k, dn=y<H-1 && same(k,k+W) ? k+W:k;
    const du=done[k] && r>l ? (height[r]-height[l])*TILE/(r-l):0, dv=done[k] && dn>up ? (height[dn]-height[up])*TILE*W/(dn-up):0;
    peak=max(peak,abs(du),abs(dv));
    const o=y*(3*W+1)+1+3*x;
    raw[o]=byte(du/SLOPE); raw[o+1]=byte(dv/SLOPE); raw[o+2]=byte(done[k] ? height[k]/RELIEF:0);
  }
  const chunk=(name,data)=>{
    const body=Buffer.concat([Buffer.from(name),data]), size=Buffer.alloc(4), sum=Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size,body,sum]);
  };
  const head=Buffer.alloc(13);
  head.writeUInt32BE(W,0); head.writeUInt32BE(H,4); head.set([8,2,0,0,0],8);
  writeFileSync(file,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]));
  console.log('СКЛАДКИ: наклон до',peak.toFixed(2),'·',file);
}
if(sheet)bakeFolds(sheet);
