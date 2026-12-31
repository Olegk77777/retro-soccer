// Пряди поверх объёма причёски. Их строим один раз на стрижку.
// В ближней сетке есть отдельные волокна, на ТВ остаётся силуэт и крупные локоны.
// Работа режется на куски около миллисекунды: после каждого yield строитель
// ждёт, пока у страницы снова появится свободное время.
import * as T from 'three';
import { guidesFor, LINKS, ROW } from './hair-motion.js';
import { filamentLayer } from './hair-fibres.js';

const TAU=2*Math.PI, pi=Math.PI;
const V=(...xyz)=>new T.Vector3(...xyz);
const clamp=x=>Math.min(1,Math.max(0,x));
function fade(b,e,t){
  const x=clamp((t-b)/(e-b));return x*x*(3-2*x);
}
const origin=V(0,.096,-.009);
const scalp=p=>p.clone().sub(origin).multiply(V(1.52,.89,1)).normalize();

// Лист прядей справа от карты макушки. Половина пикселя внутри
// каждой ячейки и запас по ширине исключают чужой край на концах.
function stripUV(uv,tile,x,t){
  const u=((tile%8)+.5+x*.484)/8;
  uv.push(.5+.5*u,1-(Math.floor(tile/8)+.005+.99*clamp(t))*.5);
}

const PAUSE=20;   // локонов подряд между паузами

export function* combGeometry(g,kind,variant,surface){
  const {verts,idx,tones,uv,bind,fibre,field,skull,edge}=g;
  const normals=[];
  // Три смещения в пределах 16 мм и доля открытого света. Храним
  // один вариант причёски. В дождь каждый волос собирается к своей оси.
  const damp=[],pull=V(),guidePoint=V(),delta=V();
  function wetPoint(p,exposure){
    damp.push(p.x,p.y,p.z,exposure);
  }
  const loose=kind==='loose',tied=kind==='tied',curly=kind==='afro',buzz=kind==='buzz',thin=kind==='thin'||buzz;
  const guides=guidesFor(kind);
  const silk=filamentLayer(kind,variant);
  let seed=0x630419+variant*1469+kind.length*383;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const span=(a,b)=>a+rand()*(b-a);
  const point=(a,t)=>V(...surface(a,t));
  const axis=V(),right=V(),outside=V(),n=V(),last=V();
  function put(v,shine,shade,dye,flex,joint,trim=0){
    verts.push(v.x,v.y,v.z);
    normals.push(n.x,n.y,n.z);
    fibre.push(axis.x,axis.y,axis.z);
    const tone=Math.max(shine<0?.008:.055,shade);
    tones.push(tone*(1+dye*.073),tone,tone*(1-dye*.145));
    if(joint<0)bind.push(-1,trim,flex,shine);
    else {
      const first=Math.floor(joint);
      bind.push(first,joint-first,flex,shine);
    }
  }
  // Сглаживаем только внутренние точки дуги. Начало остаётся в коже,
  // а у подвижной части точно сохраняются корни физических направляющих.
  function smoothArc(path,passes){
    const last=V();
    for(let j=0;j<passes;j++){
      last.copy(path[0]);
      for(let i=1;i<path.length-1;i++){
        const cur=path[i],next=path[i+1];
        last.add(next).multiplyScalar(.5).lerp(cur,.58);
        const t=path[i];path[i]=last.clone();last.copy(t);
      }
    }
    return path;
  }
  // Мягкая поперечная дуга. У тонкой кромки две вершины.
  // Соседние сечения сохраняют ориентацию даже в повороте за ухом.
  function lock(path,o){
    const res=path.length-1;
    const frame=[];
    const count=o.fine?2:3;
    const first=verts.length/3;
    const tile=o.tile;
    const flip=o.flip?-1:1;
    const dye=o.dye??span(-.84,.66);
    const taper=o.taper??.68;
    const root=o.root??.48;
    const sheen=o.sheen??1;
    const total=o.to??1;
    const brow=o.forehead;
    const pre=o.pre||0;
    const min=o.min??.045;
    for(let i=0;i<=res;i++){
      const t=i/res,v=path[i];
      const k=verts.length/3;
      axis.subVectors(path[Math.min(res,i+1)],path[Math.max(0,i-1)]).normalize();
      if(!axis.lengthSq())axis.set(0,-1,0);
      if(o.normal && i>pre)outside.copy(o.normal);
      else outside.copy(scalp(v));
      if(pre&&i>=pre-4&&i<=pre)outside.lerp(o.normal,fade(pre-4,pre,i)).normalize();
      right.crossVectors(axis,outside);
      if(right.lengthSq()<1e-9)right.set(1,0,0);
      else right.normalize();
      if(o.twist)right.applyAxisAngle(axis,o.twist*(.1+.90*t));
      if(i&&last.dot(right)<0)right.negate();
      last.copy(right);
      n.crossVectors(right,axis).normalize();
      if(!o.normal)n.lerp(outside,.46).normalize();
      outside.copy(n);
      const fat=(root+(1-root)*fade(0,.18,t))*(1-(1-min)*fade(taper,1,t));
      const cover=pre&&i<pre?.49+.51*fade(.34,1,i/pre):1;
      const w=o.w*fat*(1+.063*Math.sin((t*13+tile)))*cover;
      const value=o.tone*(1-(o.dark??.33)*fade(.277,0,t))*(1-(o.endDark||0)*fade(.61,.981,t))*
        (.91+.086*Math.cos(10*t+tile*.74)+.10*fade(.51,.92,t));
      const guide=o.guide===undefined||i<pre?-1:o.guide*(LINKS+1)+Math.min(LINKS-.0001,(i-pre)/(res-pre)*total*LINKS);
      const z=guide<0 ? (o.sway??.49)*Math.sin((pre?i/pre:t*.68)*pi)**2:
        (o.far?.07:o.fine?.56+.411*dye:.247+.235*dye)*total*fade(.38,1,(i-pre)/(res-pre));
      const tail=guide>=0 ? (i-pre)/(res-pre):0;
      // У свободных прядей соседние волоски собираются вместе сильнее
      // к концам. Возле резинки и внутри подложки сохраняется объём.
      const envelope=guide>=0 ? fade(0,.45,tail*total) :
        Math.sin(pi*(pre?i/pre:t))**2;
      const grip=envelope*(o.far?.09:o.coil?.35:o.fine?.52:.32);
      const smoothCrown=tied||loose;
      if(guide>=0) {
        const h=Math.floor(guide)*3;
        guidePoint.fromArray(guides.rest,h).lerp(delta.fromArray(guides.rest,h+3),guide-Math.floor(guide));
        pull.subVectors(guidePoint,v).multiplyScalar(grip).clampLength(0,.010);
      }else{
        pull.copy(outside).multiplyScalar(-grip*(curly?.0039:thin?.0016:smoothCrown?.00079:.0034));
        if(o.fringe)pull.y-=grip*.0042;
      }
      const exposure=(o.far?.62:.79+.13*dye+.08*Math.cos(tile))*
        (.52+.48*fade(0,.21,t))*(1.-(o.endDark||0)*fade(.65,1,t));
      frame.push({n:outside.clone(),out:right.clone(),radius:w,pull:pull.clone(),grip,exposure});
      for(let col=0;col<count;col++){
        const x=col*2/(count-1)-1;
        const p=v.clone().addScaledVector(right,x*w);
        if(!o.fine)p.addScaledVector(outside,(.5-x*x)*w*(o.round??.29));
        n.copy(outside).addScaledVector(right,x*(o.fine?.09:.48)).normalize();
        const edge=1.-Math.abs(x)*(o.fine?.015:.086);
        const trim=(o.nape||0)*fade(.13,.88,o.reverse?t:1-t);
        put(p,sheen*edge,value*edge,dye,z*(brow?1.12:1),guide,trim);
        wetPoint(delta.subVectors(v,p).multiplyScalar(grip).add(pull),exposure);
        stripUV(uv,tile,x*flip,t);
        if(i&&col){
          const c=k+col;
          idx.push(c-count-1,c-count,c,c-count-1,c,c-1);
        }
      }
    }
    if(o.far){
      // В эфире оставляем края и изгиб. Средняя колонка, округляющая
      // поверхность на портрете, и промежуточные сечения не нужны.
      const stride=res<=8?2:res<=19?3:4;
      for(let i=0;i<res;i+=stride){
        const a=first+i*count,c=first+Math.min(i+stride,res)*count;
        field.push(a,a+count-1,c+count-1,a,c+count-1,c);
      }
    }
    silk.add(path,frame,o);
  }
  // Сечение по общей оси. У резинки два скруглённых оборота и
  // загнутые внутрь края. Под ними видна непрерывная сердцевина хвоста.
  function ringPath(paths,sides,band=false){
    const radial=band?8:2,axial=band?4:1;
    const base=verts.length/3;
    const u=V(1,0,0),v=V(),offset=V(),tangent=V();
    for(let j=0;j<paths.length;j++){
      const {p,r,tone,amount}=paths[j];
      const prev=paths[Math.max(0,j-1)],next=paths[Math.min(paths.length-1,j+1)];
      axis.subVectors(next.p,prev.p);
      const slope=band?(next.r-prev.r)/axis.length():0;
      axis.normalize();
      v.crossVectors(axis,u).normalize();
      const first=verts.length/3;
      for(let i=0;i<sides;i++){
        const a=i*TAU/sides;
        const crimp=band?.004*Math.cos(31*a-.83*j)+.018*Math.sin(3*a):Math.sin(a*7+amount*4)*.079;
        n.copy(u).multiplyScalar(Math.cos(a)).addScaledVector(v,Math.sin(a)).normalize();
        offset.copy(p).addScaledVector(n,r*(1+crimp));
        if(band){
          offset.addScaledVector(axis,.00125*Math.sin(a*2+j*.13)+.00035*Math.sin(9*a));
          n.addScaledVector(axis,-slope).normalize();
          // Тонкая нить идёт по окружности резинки, а не вдоль её оси.
          tangent.copy(axis);
          axis.crossVectors(tangent,n).normalize();
          put(offset,-.16,tone*(1+.058*Math.cos(a*28-j*.24)),0,0,-1);
          axis.copy(tangent);
          // Координаты для плетения в нейтральном уголке карты.
          uv.push(.002+.009*i/sides,.973+.021*j/(paths.length-1));
        }else{
          put(offset,.25,tone*(1+crimp),0,0,Math.min(LINKS-.0001,amount*LINKS));
          uv.push(.006,.986);
        }
        wetPoint(delta.set(0,0,0),band?.64:.26);
        if(j){
          const c=first+i,b=first+(i+1)%sides;
          idx.push(c-sides,b-sides,b,c-sides,b,c);
          if(i%radial===0&&(j%axial===0||j===paths.length-1)){
            const lower=base+Math.floor((j-1)/axial)*axial*sides;
            const edge=(i+radial)%sides;
            field.push(lower+i,lower+edge,first+edge,lower+i,first+edge,c);
          }
        }
      }
    }
  }
  function* elastic(){
    // Колонка вдоль оси и радиус в миллиметрах. Внутри резинки
    // тёмные корни переходят в гибкую середину без открытых срезов.
    const bands=[[-2,13,.016],[-1.5,16,.031],[-1.15,18,.043],[0,19,.062],
      [1.1,19.7,.066],[2.6,20,.054],[3.8,20.2,.045],[5.3,20,.056],
      [6.8,19.6,.061],[8.1,18.8,.048],[8.7,18,.027],[8.95,17.6,.012],
      [9.4,18.2,.028],[10.1,19.1,.045],[11.1,19.8,.052],[12.4,20.3,.065],
      [13.7,20.65,.06],[15.1,20.4,.056],[16.2,20,.049],[17.6,19.2,.044],
      [18.1,18.4,.039],[18.6,17.1,.024],[18.85,15.1,.013],[19,12,.01],[19.1,9,.01]];
    ringPath(bands.map(([d,r,tone])=>({p:V(0,.083-.00052*d,-.1158-.000854*d),r:r*.001,tone})),112,true);
    const core=[{p:V(0,.077,-.126),r:.009,tone:.086,amount:0}];
    for(let i=0;i<=3;i++){
      const t=i/LINKS;
      core.push({p:V().fromArray(guides.rest,i*3),r:[.008,.008,.006,.001][i],
        tone:i?.29+.20*t:.153,amount:t});
    }
    ringPath(core,24);
    // Волосы стягиваются под резинкой. Верхний и нижний ряд её
    // края уходят в толщу причёски, не закрывая корни общей поверхностью.
    for(let i=0;i<98;i++){
      if(i%PAUSE===0)yield;
      const a=i*2.39996;
      const dir=V(Math.sin(a),.84*Math.cos(a),-.54*Math.cos(a));
      const list=[];
      const start=V(.049*Math.sin(a),.089+.048*Math.cos(a),-.09);
      for(let j=0;j<=7;j++){
        const f=j/7, h=Math.sin(f*pi);
        const p=V(0,.083,-.118).addScaledVector(dir,.0153);
        p.lerp(start,1-f).addScaledVector(dir,.004*h);
        p.z-=h*.002;
        list.push(p);
      }
      lock(list,{w:i<33?.0049:span(.0009,.0028),normal:dir,root:.17,min:.23,
        tile:(i<33?0:4)+i%4,sway:.025,tone:span(.44,.83),dark:.23,endDark:.51,
        twist:span(-.18,.24),sheen:.29,far:i<33});
    }
    // Плотность уменьшается к концам. Центр хвоста движется
    // вместе с осью, свободные волосы расходятся по мере удаления от неё.
    const points=[];
    for(let j=0;j<=LINKS;j++)points.push(V().fromArray(guides.rest,j*3));
    const center=new T.CatmullRomCurve3(points,false,'catmullrom',.5);
    // Между ободком и первой подвижной точкой направление меняется.
    // Обводим сгиб мелкими прядями от самого внутреннего края резинки.
    for(let i=0;i<77;i++){
      if(i%PAUSE===0)yield;
      const a=i*2.39996,phase=2*Math.sin(a*5);
      const list=[],across=V(Math.sin(a),.76*Math.cos(a),-.63*Math.cos(a));
      const amount=.175+.06*Math.cos(17*a);
      for(let j=0;j<=7;j++){
        const t=j/7,f=t*amount,p=center.getPoint(f);
        const c=Math.cos(a);
        const dir=V(Math.sin(a),(.84-.25*t)*c,-(.54+.28*t)*c);
        p.addScaledVector(dir,.0145+.0038*Math.sin(t*pi)+.00083*Math.sin(t*7+phase));
        p.addScaledVector(V(0,.52,.854),.0035*(1-t)**2);
        list.push(p);
      }
      lock(list,{guide:0,to:amount,normal:across,w:.003+.001*Math.sin(3*a),root:.74,
        tile:i%7,round:.11,twist:phase*.071,far:i<14,tone:.59+.18*Math.cos(16*a),
        dark:.8,dye:.7*Math.sin(a*7),sheen:.33});
    }
    for(let i=0;i<84;i++){
      if(i%PAUSE===0)yield;
      const a=i*2.39996;
      const path=[],length=span(.64,1),phase=span(0,TAU);
      const ht=span(.003,.014);
      const dir=V(Math.sin(a),-.44*Math.cos(a),.84*Math.cos(a));
      for(let j=0;j<=13;j++){
        const t=j/13*length;
        const p=center.getPoint(t);
        p.addScaledVector(dir,ht*(.59+Math.sin(pi*t))+.003*Math.sin(t*7+phase));
        p.x+=.0032*t*Math.sin(phase+t*10);
        p.z+=.006*fade(.16,0,t);
        path.push(p);
      }
      lock(path,{guide:0,to:length,normal:dir,w:i<19?.010:span(.0017,.0049),
        root:.72,round:.14,min:.18,taper:.47,twist:span(-.76,.74),far:i<19,
        tone:span(.57,.92),sheen:.61,tile:(i<19?0:4)+i%4});
    }
  }
  // Для собранных волос параметр угла обходит голову от края лба до
  // затылка. На каждом меридиане меняем и направление, и высоту гребня.
  function fromBrow(a,height,thick,phase,steps){
    const v=point(a,height);
    const x=v.x/.088,y=(v.y-.094)/.113,z=(v.z+.009)/.109;
    const az=Math.atan2(x,y);
    const start=Math.atan2(Math.hypot(x,y),z);
    const ear=fade(.68,1.22,Math.abs(Math.atan2(Math.sin(a),Math.cos(a))))*fade(2.08,1.59,Math.abs(Math.atan2(Math.sin(a),Math.cos(a))));
    const crown=fade(.035,.93,Math.cos(az));
    const list=[];
    for(let i=0;i<=steps;i++){
      const t=i/steps,s=Math.sin(t*pi);
      const along=fade(0,.24,t),gather=fade(.61,1,t);
      const lift=thick*(.45+.55*s)+.0011*Math.cos(az*14-2*t)+.0007*Math.sin(az*28);
      const radius=1+(lift/.09+.019*fade(.36,.92,Math.abs(Math.sin(az))))*s;
      // Соседние пучки следуют одному зачёсу. Волоски отклоняются
      // от него сильнее у лба, перед резинкой снова идут вместе.
      const stray=thick<0?0:.58+.42*fade(.001,.003,thick);
      const stroke=.183+.153*Math.cos(t*6.45-.42)+stray*.044*Math.sin(phase+2*t);
      const turn=.046*Math.sin(az*4-2*t)+.019*Math.sin(az*12+4*t)+stroke*crown;
      const angle=az+turn*s+stray*.038*Math.sin(phase+8*t)*s;
      const u=start+t*(3.018-start);
      const R=Math.sin(u)*radius;
      const p=V(.089*R*Math.sin(angle),.094+.114*R*Math.cos(angle)-.015*gather,
        -.009+.109*radius*Math.cos(u)-.009*gather);
      const root=v.clone().addScaledVector(scalp(v),-.0014+.39*lift);
      root.addScaledVector(p.clone().sub(v),.62);
      p.lerp(root,1-along);
      const center=-.011+.0049*Math.cos(az*13)+stray*.0023*Math.sin(phase);
      const delta=(p.z-center)/.038;
      const around=Math.exp(-delta*delta)*fade(0,.229,t);
      p.y+=around*ear*(.0148+stray*.0011*Math.sin(phase+2*t));
      const comb=crown*Math.sin(t*pi);
      p.y-=comb*(.0017+.00118*Math.sin(az*6-4*t));
      p.x+=.00147*stray*comb*Math.sin(phase*.6+11*t);
      p.z+=.0029*crown*Math.sin(1.4*pi*t)*fade(.68,.21,t);
      p.x*=1.-around*ear*.073;
      p.y+=s*(.0008*stray*Math.sin(9*t+phase)+crown*.00112*Math.cos(az*11+7*t));
      if(!i)p.copy(v).addScaledVector(scalp(v),-.0017);
      list.push(p);
    }
    return smoothArc(list,2);
  }
  // Нижний слой следует за гребнем причёски. Над макушкой и за ухом
  // он закрывает просветы между раздвинутыми при зачёсе волосами.
  function backing(){
    const loops=72,steps=20;
    const rows=[];
    const first=verts.length/3;
    for(let j=0;j<loops;j++){
      const a=TAU*j/loops;
      const strand=fromBrow(a,.055,-.00272,0,steps);
      rows.push(strand);
      for(let k=0;k<=steps;k++){
        const t=k/steps,v=strand[k];
        n.copy(scalp(v));
        axis.subVectors(strand[Math.min(k+1,steps)],strand[Math.max(0,k-1)]).normalize();
        const bulk=.82*(.66+.34*fade(.003,.247,t))*(1.-.54*fade(.64,.95,t));
        // Складки под наружными локонами тоже идут от кожи к хвосту.
        // В каждой половине шевелюры атлас читается от виска к центру.
        put(v,.21,bulk,0,.14*Math.sin(t*pi)**2,-1,-2);
        wetPoint(delta.set(0,0,0),.33);
        uv.push(.537+.414*Math.abs(2*j/loops-1),.983-.415*t);
        if(k){
          const i=first+j*(steps+1)+k,u=first+((j+1)%loops)*(steps+1)+k;
          idx.push(i-1,u-1,u,i-1,u,i);
          if(j%3===0&&k%2===0){
            const f=first+((j+3)%loops)*(steps+1)+k;
            field.push(i-2,f-2,f,i-2,f,i);
          }
        }
      }
    }
    return rows;
  }
  function* swept(){
    const rows=backing();
    for(let j=0;j<485;j++){
      if(j%PAUSE===0)yield;
      const far=j<86,fine=j>315;
      const a=far ? TAU*(j+.3)/86 : j<412 ? TAU*rand() : span(-1.43,1.43);
      const width=far?.0048:fine?span(.00022,.00075):span(.00113,.00236);
      // Широкая подложка заканчивается под гребнем. За силуэт
      // выходят только полупрозрачные края малых локонов и волокна.
      const lift=far?-.0012:span(.00014,fine?.0023:.00146);
      const strand=fromBrow(a,span(.003,.07),lift,rand()*TAU,Math.ceil(20+5*Math.cos(a)));
      lock(strand,{w:width,far,fine,round:.19,tone:far?.71:span(.64,1.15),root:.162,
        min:.19,sway:.196,twist:span(-.19,.23),taper:.57,sheen:.87,
        dark:.44,endDark:.41,tile:(far?0:fine?12:4)+j%4,flip:j%2,forehead:true});
    }
    // Вдоль гребня идут тонкие прядки с разными точками начала.
    // Ширина меньше миллиметра, поэтому силуэт сохраняет мягкую кромку.
    for(let j=0;j<156;j++){
      if(j%PAUSE===0)yield;
      const a=rows.length-16+(j+.18+.64*rand())*32/156;
      const i=Math.floor(a),left=rows[i%rows.length],right=rows[(i+1)%rows.length];
      const shift=span(.00297,.00555),phase=rand()*TAU;
      const path=left.map((v,k)=>{
        const t=k/(left.length-1),h=Math.sin(t*pi);
        const p=v.clone().lerp(right[k],a-i+.06*h*Math.sin(phase+7*t));
        return p.addScaledVector(scalp(p),h*(shift+.00072*Math.cos(phase+11*t)));
      });
      lock(path,{w:span(.00039,.00102),tone:span(.58,1.28),root:.12,forehead:true,
        dark:.48,endDark:.48,sway:.176,tile:4+j%8,flip:j%2,fine:true,sheen:.89,lightLayer:true});
    }
  }

  // Макушка распущенных волос. Сечение над ухом уже и ниже,
  // чем у пробора. Перед корнями нет плоской стенки из прядей.
  function overCrown(list,phi,thick,step,flow){
    const end=list[0],arc=[],angle=phi*.973;
    const part=phi+.226,side=fade(.76,1.247,Math.abs(phi));
    const sweep=.011*Math.tanh(part*8);
    const first=point(angle,span(.006,.105));
    const tilt=.98*phi+.025*Math.cos(4*phi);
    const x=Math.sin(tilt),y=Math.cos(tilt);
    const empty=Math.exp(-part*part*62);
    const roll=(1-empty)*.0019*Math.sin(6*phi+.6);
    const w=thick+.0019*Math.sin(flow+3*phi)+roll;
    const top=.096+(.112+w)*y-.0013*empty;
    const width=(.088+w)*x;
    const start=point(angle+.27*sweep/.089,.293-.049*side);
    start.addScaledVector(scalp(start),.0022+.47*w);
    start.y+=.005-.0041*empty;
    const whorl=.005*Math.sin(flow+phi*2);
    const fore=V(width+sweep*.22,top-.007+.002*side,.033*y+whorl);
    const crown=V(width+.0014*Math.sin(6*phi),top+.0013,-.013+whorl*.55);
    const back=V(width-.0028*Math.sin(6*phi),top-.023*y,-.01-(.072+w)*y);
    const curve=new T.CatmullRomCurve3([
      first.clone().addScaledVector(scalp(first),-.001),
      start,fore,crown,back,
      V(.47*width+.53*end.x,.5*(back.y+end.y),end.z+.005),
      end,list[1]
    ],false,'catmullrom',.46);
    for(let i=0;i<step;i++){
      const f=i/step;
      const p=curve.getPoint(f*6/7);
      const h=Math.sin(pi*f);
      const wave=(.0015*Math.cos(9*f+phi*7)+.00125*Math.sin(16*f+flow))*h;
      p.addScaledVector(scalp(p),wave);
      p.x+=h*(.0023*Math.sin(2*phi+8*f)+.00165*Math.cos(flow+11*f));
      // Пряди уходят к виску по скруглённой поверхности, с плавным
      // ограничением объёма над ухом и смягчённым переходом на затылке.
      const dx=p.x/.089,dy=(p.y-.095)/.114,dz=(p.z+.011)/.114;
      const ell=Math.sqrt(dx*dx+dy*dy+dz*dz);
      const bulge=Math.max(0,ell-1);
      const limit=(bulge-.044*Math.tanh(bulge/.044))*
        fade(.11,.35,f)*fade(.96,.7,f);
      p.lerp(V(0,.095,-.011),limit/ell);
      p.addScaledVector(scalp(p),.0015*h);
      arc.push(p);
    }
    return smoothArc(arc.concat(list[0]),2).slice(0,-1).concat(list);
  }

  function* lengthLayers(){
    for(let j=0;j<guides.count;j++){
      yield;
      const wisp=j>=guides.main;
      if(tied&&j===0)continue;
      const path=[];
      for(let i=0;i<=LINKS;i++)path.push(V().fromArray(guides.rest,j*ROW+i*3));
      const guide=new T.CatmullRomCurve3(path,false,'catmullrom',.5);
      const phi=tied?(j-1)*TAU/8:(j-6)*.194;
      const side=j%2?1:-1;
      const count=wisp?(tied?6:9):tied?31:26;
      for(let i=0;i<count;i++){
        const main=i<3, fine=i>=count*.64||wisp;
        const a=phi+(main?.237*(1-i):span(-.35,.35));
        const outward=wisp?V(side,0,-.16):tied?
          V(Math.sin(a),-.38*Math.cos(a),Math.cos(a)).normalize():V(Math.sin(a),0,-Math.cos(a));
        const width=wisp?span(.0002,tied?.00055:.0007):tied?
            (main?.009:span(.00115,.00366)):(main?.0135:span(.0016,.0062));
        const across=V().crossVectors(V(0,-1,-.23),outward).normalize();
        const offset=main?(i-1)*.0058:span(-1,1)*(tied?.010:.0145);
        const raise=wisp?span(-.001,.0008):main?.001:span(loose?-.0045:-.002,.0055);
        const amplitude=span(.0012,.0052)*(loose?1.63:1.21);
        const turns=span(5.7,10.4), phase=span(0,TAU);
        const curl=span(-.012,.009);
        const splay=span(-.011,.011);
        const length=main?span(.805,.91):wisp?span(.61,1):span(.721,1);
        let strand=[];
        const S=fine?11:15;
        for(let r=0;r<=S;r++){
          const t=length*r/S,p=guide.getPoint(t);
          const ft=fade(.016,.42,t);
          const knot=tied&&!wisp?fade(-.012,.246,t):1;
          // Соседи делят общую волну, а ближе к концам расходятся.
          const wave=Math.sin(t*turns+phase)+.32*Math.sin(t*1.93*turns+a);
          const group=Math.sin(t*10+phi*4+.42*Math.sin(t*13+phi));
          const waver=amplitude*wave*.87+(wisp?0:tied?.0022:.0048)*group;
          p.addScaledVector(outward,knot*(raise+ft*waver*.75));
          p.addScaledVector(across,knot*(offset+ft*waver)+splay*Math.pow(t,3));
          p.addScaledVector(outward,curl*Math.pow(t,3));
          if(tied&&!wisp){
            p.addScaledVector(outward,.0024*fade(.31,.008,t)-.0028*fade(.62,1,t));
            p.addScaledVector(across,.0032*Math.sin(9*t+phi*1.64)*t);
            const root=fade(.112,0,t);
            p.z+=root*(.0051+.0025*Math.max(0,-Math.cos(a)));
            p.y+=root*.002;
          }
          if(wisp)p.addScaledVector(outward,-.007*fade(.32,0,t));
          if(loose&&!wisp){
            const side=fade(.69,1.19,Math.abs(phi));
            p.x-=Math.sign(phi)*side*(j%2?.012:.008)*ft;
            p.z-=.006*side*(1.-ft);
            if(i%4===2)p.addScaledVector(outward,-.015*fade(.06,.55,t));
          }
          if(fine)p.addScaledVector(outward,.0017*Math.sin(t*pi));
          if(!wisp&&!main)p.y+=.009*t*t*Math.sin(3*phi+phase);
          strand.push(p);
        }
        let pre=0;
        if(loose&&!wisp){
          pre=fine?15:18;
          strand=overCrown(strand,phi+span(-.122,.122),main?-.001:span(-.0007,.0046),pre,phase);
        }
        lock(strand,{guide:j,to:length,pre,normal:outward,w:width,
          root:tied&&!wisp?.65:.206,round:tied?.164:.192,twist:span(-.49,.51),
          sway:.47,sheen:loose?.77:.84,far:main&&!wisp,flip:i%2,fine,
          tone:(main?.865:span(.806,1.123))*(wisp?.71:1),dark:tied?.72:.4,
          min:.28,taper:(tied?.58:.65)*(main?1:.91),tile:(main?0:fine?12:i%2?4:8)+i%4});
      }
    }
  }

  // Мелкие локоны. Ось каждого витка идёт по касательной к черепу.
  // К затылку и уху радиус уменьшается, у пробора соседние витки
  // лежат в одну сторону. У разных игроков разный шаг завитка.
  function* coils(){
    const close=variant%2===1;
    for(let j=0;j<1630;j++){
      if(j%PAUSE===0)yield;
      const hairline=j>=1500;
      const a=hairline?span(-1.16,1.16):2.39996323*j;
      const f=hairline?span(.052,.191):j>=1260?span(.51,.991):
        .071+.896*(1-Math.sqrt(.002+.998*rand()));
      const root=point(a,f);
      const normal=scalp(root);
      const sweep=.51*Math.cos(3*a+variant+3*f)+.28*Math.sin(9*a+f*4);
      const across=V(Math.cos(a),0,-Math.sin(a));
      across.addScaledVector(normal,-across.dot(normal)).normalize().applyAxisAngle(normal,sweep);
      const along=V().crossVectors(across,normal).normalize();
      const trim=fade(.016,.38,f+.17*Math.cos(a));
      const size=(close?.77:1)*(.36+.64*trim);
      const rad=span(.0024,.0058)*size;
      const pitch=span(.008,.021)*size,turn=span(.79,1.52)*TAU*(j%5===0?-1:1);
      const tilt=span(-.41,.78),phase=span(0,TAU);
      const lift=span(.0019,.0049)*size;
      const path=[];
      for(let i=0;i<=14;i++){
        const t=i/14,u=phase+t*turn;
        const h=Math.sin(t*pi);
        const r=rad*(.84+.28*h);
        const arch=lift*(.78*h+1.05*fade(0,.29,t)-.71*fade(.77,1,t))-.0016;
        const p=root.clone().addScaledVector(along,pitch*(t-.38)+r*tilt*Math.cos(u));
        p.addScaledVector(across,r*Math.sin(u));
        p.addScaledVector(normal,arch+r*Math.cos(u)*(.62+.33*h));
        path.push(p);
      }
      lock(path,{w:span(.00043,.00118)*(.59+.4*size),tone:span(.62,1.45)*(.58+.42*trim),
        tile:j%4+(j%3===1?8:4),sway:.52,root:.41,sheen:span(.27,.48),coil:true,
        taper:.63,twist:tilt*.47,far:j<42,fine:true});
    }
  }

  // Расчёсываем короткие волосы от смещённого вихра. В проекции на
  // плоскость макушки можно провести прядь поперёк полюса без разрыва.
  function* crop(){
    const count=buzz?347:thin?438:657;
    const sweep=thin?.12:[.13,-1,.51,.91,.39,-.95,-.16,.42][variant];
    const whorlX=.13*Math.sin(variant+1),whorlZ=-.26+.036*Math.cos(variant);
    for(let i=0;i<count;i++){
      if(i%PAUSE===0)yield;
      const a=i*2.39996323;
      const front=fade(.43,.97,Math.cos(a));
      const nearTop=i%4===2;
      const f=nearTop?span(.4,.965):span(.12,.69);
      const x=(1-f)*Math.sin(a),z=(1-f)*Math.cos(a);
      const wave=Math.sin(x*8+z*5+variant);
      const trim=fade(.08,.52,f+.29*front);
      const part=Math.tanh((x+.39*sweep)*10);
      const flow=Math.atan2(x-whorlX,z-whorlZ);
      const angle=flow+.45*fade(.16,.78,f)*Math.sign(sweep)+.12*wave+
        front*(.51*sweep+.21*part)*trim+span(-.08,.08);
      const reach=(buzz?.056:thin?.158:.29)*span(.7,1.34)*(.48+.52*trim);
      const length=Math.min(reach,f-.036);
      const curl=Math.cos(variant+6*flow)*.13+.37*sweep*trim;
      const lift=(buzz?.00072:thin?.00184:.0046)*span(.55,1.46)*(.56+.44*trim);
      const w=(buzz?.00071:thin?.00091:.00122)*span(.51,1.48);
      const path=[];
      const stages=thin?5:8;
      for(let k=0;k<=stages;k++){
        const t=k/stages,h=Math.sin(pi*t);
        const arc=angle+curl*(t-.5);
        const X=x+Math.sin(arc)*length*t,Z=z+Math.cos(arc)*length*t;
        const p=point(Math.atan2(X,Z),1-Math.hypot(X,Z));
        p.addScaledVector(scalp(p),lift*(1.21*h+.33*t-.29));
        path.push(p);
      }
      lock(smoothArc(path,3),{w,tone:span(.68,1.21)*(.85+.19*trim),
        sheen:span(.28,.53),twist:span(-.33,.34),root:.44,sway:thin?.35:.84,
        far:i<38,fine:true,tile:i%4+(i%5<2?4:i%5===3?12:8),flip:i%2});
    }
  }

  // Пробор, короткие виски и ниспадающие пряди у лба. Похожие
  // волоски собираются вокруг одной волны, но концы не на одной линии.
  function* fringe(){
    const direction=[.14,-.93,.54,.87,.26,-.81,.12,-.43][variant];
    const volume=thin?.18:[.24,.86,.46,.77,.51,1,.29,.64][variant];
    const sweep=thin?.13:direction;
    const groups=thin?13:17;
    const each=thin?6:11;
    for(let j=0;j<groups;j++){
      yield;
      const a=2*((j+.51)/groups-.5)+span(-.032,.032);
      const v=volume*(.67+.27*Math.cos(a*3)+.22*Math.sin(a*13+variant));
      const fall=span(.005,.019)*v, bend=sweep*span(.25,.56)*v;
      const reach=span(.19,.53)*(.42+.67*volume);
      const roll=span(2.62,4.63);
      const crest=span(.002,.0071)*v;
      for(let i=0;i<each;i++){
        const phi=a+span(-.073,.073);
        const offset=bend+span(-.047,.047);
        const height=reach*span(.75,1.18);
        const length=fall*span(.63,1.24);
        const depth=span(.0017,.0032);
        const phase=span(-.6,.6);
        const path=[];
        const stages=10;
        for(let k=0;k<=stages;k++){
          const t=k/stages,h=Math.sin(t*pi);
          const w=.029*Math.sin(roll*t+phase);
          const angle=phi-offset*(1.-t)+w*h;
          const p=point(angle,height*(1.-t)+.023*t);
          const end=fade(.58,1,t);
          const r=(crest+depth)*h+(depth+.0018)*end-.0014*(1.-t);
          p.addScaledVector(scalp(p),r+v*.0017*Math.sin(roll*2*t+phase)*h);
          p.y-=length*end;
          p.x+=.27*length*Math.sin(t*roll+phase)*end;
          path.push(p);
        }
        lock(smoothArc(path,2),{w:span(.00059,.00257)*(.49+.68*volume),
          fine:true,fringe:true,sway:thin?.24:.56+.29*volume,sheen:.57,root:.32,
          taper:.38,twist:span(-.38,.41),min:.025,tone:span(.73,1.29),
          tile:(i<2?4:i<6?8:12)+(i+j)%4,flip:j%2});
      }
    }
  }

  if(tied||loose){
    if(tied)yield* elastic();
    yield* lengthLayers();
    if(tied)yield* swept();
  }else if(curly)yield* coils();
  else yield* crop();
  // Волоски по линии роста начинаются в коже.
  const cropped=!tied&&!loose;
  for(let j=cropped?146:0;j<411;j++){
    if(j%PAUSE===0)yield;
    const a=j<146?span(-1.56,1.56):j<291&&!cropped?rand()*TAU:span(-1.05,1.05);
    const back=fade(.36,-.64,Math.cos(a));
    const lean=span(-.061,.061)+Math.sin(a)*(tied?.141:.032);
    const strand=[];
    const shift=span(.00032,.00232)*(1+.32*back)*(buzz?.34:1);
    const trim=loose||tied?0:fade(.77,-.085,Math.cos(a));
    for(let k=0;k<=4;k++){
      const t=k/4;
      const p=point(a+lean*t,.008+.052*trim+(tied?.192:.122)*t);
      p.addScaledVector(scalp(p),(buzz?.00052:.0022)*Math.sin(.39+t*pi));
      p.y-=shift*(1-t);
      strand.push(p);
    }
    lock(strand,{w:span(.00023,.00074)*(1.-.55*trim),nape:.94*trim,fine:true,tone:span(.38,1.12),root:.15,
      tile:9+j%6,flip:j%2,sway:.13});
  }
  if(cropped&&!buzz&&!curly)yield* fringe();
  // Нижний край. Волоски выходят из-под верхнего слоя и ложатся на кожу виска,
  // над ухом и на затылке, каждый на свою длину. Зачёсанные назад тянутся
  // вдоль края.
  for(let i=0;i<(buzz?260:cropped?520:380);i++){
    if(i%PAUSE===0)yield;
    const side=i%2?1:-1, b=.74+(pi-.74)*rand()**.86, a=side*b;
    const ear=fade(1.34,1.46,b)*fade(1.98,1.86,b), back=fade(1.9,2.5,b);
    const z=edge(a), up=span(.004,.017), down=cropped?span(.002,curly?.007:.015)*(1-.72*ear)*(buzz?.5:1):span(-.013,.002);
    // На виске волос лежит назад, за ухом вниз, к середине затылка сходится.
    const lean=((cropped?.10:span(.14,.36))*(1-back)+.05*back*Math.sin(3*b))*side+span(-.035,.035), wave=span(-.02,.02);
    const lift=span(.0004,.0011), strand=[];
    for(let j=0;j<=5;j++){
      const t=j/5, turn=a+lean*t+wave*Math.sin(pi*t);
      const p=V(...skull(turn,z+up-(up+down)*t));
      p.addScaledVector(scalp(p),lift+(1-t)*.0021*fade(0,.017,up)+.0007*Math.sin(pi*t));
      strand.push(p);
    }
    lock(strand,{w:span(.00020,.00062),nape:.9,reverse:true,root:.55,fine:true,sway:.03,dark:.12,
      tone:span(.55,1.12),sheen:.36,tile:7+i%8,flip:i%2});
  }
  if(tied||loose){
    // Пряди у висков короче основной массы, немного огибают ухо.
    for(let i=0;i<162;i++){
      if(i%PAUSE===0)yield;
      const side=i%2?1:-1, part=span(.87,1.37);
      const first=span(.009,.125),lift=span(.0002,.0043);
      const drift=span(.7,1.16),phase=rand()*TAU;
      const path=[];
      for(let k=0;k<=11;k++){
        const t=k/11,h=Math.sin(t*pi);
        const a=side*(part+drift*t);
        const s=first+(.078+.105*(1.42-part))*h+.049*t;
        const p=point(a,s);
        p.addScaledVector(scalp(p),-.001+(.0021+.81*lift)*h);
        p.y+=.0017*Math.sin(6*t+phase)*h;
        p.z-=.0022*h;
        path.push(p);
      }
      lock(smoothArc(path,3),{w:span(.00037,.00165),root:.21,sway:.13,tone:span(.60,.97),lightLayer:true,
        fine:true,taper:.55,twist:span(-.35,.31),sheen:.58,tile:6+i%9});
    }
  }
  if(loose){
    // Из коротких корней у лба отдельные пряди ложатся на чёлку
    // плавной дугой по обе стороны слегка смещённого пробора.
    for(let i=0;i<231;i++){
      if(i%PAUSE===0)yield;
      const a=span(-1.26,1.26),phase=rand()*TAU;
      const side=Math.tanh((a+.22)*5), lift=span(.0009,.0052);
      const first=span(.004,.046),len=span(.212,.553);
      const path=[];
      for(let k=0;k<=10;k++){
        const t=k/10,h=Math.sin(t*pi);
        const p=point(a+side*.164*t+.038*h*Math.sin(phase+4*t),first+len*t);
        p.addScaledVector(scalp(p),-.0006+(.0037+lift)*h);
        p.y+=h*(.0013*Math.cos(phase+7*t)+.0045*side*side);
        p.z+=h*(.0017+.0035*Math.cos(phase+4*t));
        path.push(p);
      }
      lock(path,{w:span(.00038,.0025),fine:true,sway:.52,root:.14,lightLayer:true,
        tone:span(.82,1.26),dark:.38,sheen:.71,tile:4+i%12,flip:i%2});
    }
  }
  yield;
  const gather=new Int8Array(damp.length);
  for(let i=0;i<damp.length;i++){
    const v=127*damp[i]*(i%4===3?1:62.5);
    gather[i]=Math.round(Math.max(-127,Math.min(127,v)));
  }
  return {normals,gather,filaments:yield* silk.build()};
}
