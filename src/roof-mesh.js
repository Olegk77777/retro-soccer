// Все размеры — метры. Плиты и стальные фермы идут в одну сетку. Эту же
// сетку видят лучи солнца, в том числе когда режиссёр убирает ближний навес.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { roofPlan, skyView } from './daylight.js';

export function roofMesh(profile) {
  const { stands,roof }=CONFIG.atmosphere;
  const top=stands.height*Math.cos(stands.tilt), back=top+3.2;
  const plan=roofPlan(profile);
  const pos=[], rgb=[], lamp=[], col=new THREE.Color();
  const quad=(a,b,c,d,tint,k=1,light=0)=>{
    col.set(tint).multiplyScalar(k);
    for(const p of [a,b,c,a,c,d]) {
      pos.push(...p);
      rgb.push(col.r,col.g,col.b);
      lamp.push(light);
    }
  };
  // Балки квадратного сечения. По мере поворота вокруг чаши поворачиваются
  // и их грани. Кромки открытого пролёта должны давать тень даже в профиль.
  const beam=(a,b,w,tint=0x92a0ab)=>{
    const axis=new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    if(axis.lengthSq()<1e-8)return;
    axis.normalize();
    const n=Math.abs(axis.y)>.97?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0);
    const u=axis.clone().cross(n).normalize().multiplyScalar(w/2);
    const v=u.clone().cross(axis);
    const ends=p=>[[1,1],[-1,1],[-1,-1],[1,-1]].map(([i,j])=>[
      p[0]+u.x*i+v.x*j,p[1]+u.y*i+v.y*j,p[2]+u.z*i+v.z*j]);
    const A=ends(a), B=ends(b);
    for(let i=0;i<4;i++) {
      const j=(i+1)%4;
      quad(A[i],B[i],B[j],A[j],tint,[1,.74,.46,.69][i]);
    }
  };
  const at=(p,y,t=0)=>[p.x+(p.outerX-p.x)*t,y,p.z+(p.outerZ-p.z)*t];
  const edge=(p,dy=0,extra=0)=>[p.x-p.dx*extra,p.y+dy,p.z-p.dz*extra];
  const slab=(p,t)=>at(p,p.y*(1-t)+(profile.height+.4)*t,t);
  // Вид сверху нужен только дождю. Солнечная проекция строится по высоте вершин.
  const c=document.createElement('canvas');
  c.width=roof.width*3; c.height=roof.depth*3;
  const g=c.getContext('2d');
  g.fillStyle='red';g.fillRect(0,0,c.width,c.height);
  g.translate(c.width/2,c.height/2);g.scale(3,3);
  g.fillStyle=g.strokeStyle='black';g.lineWidth=.36;
  for(let i=0;i<plan.length;i++) {
    const a=plan[i],b=plan[(i+1)%plan.length];
    if(a.end) {
      if(a.covered && b.covered) {
        // Ступенька высот на примыкании главной трибуны к повороту.
        quad(edge(a),edge(b),slab(b,1),slab(a,1),0x667381);
        beam(edge(a),edge(b),.28);
      }
      continue;
    }
    const band=(y,h,color,shade=1)=>{
      quad(at(a,y,1),at(b,y,1),at(b,y+h,1),at(a,y+h,1),color,shade);
    };
    // Замкнутый верхний пояс стадиона и застеклённые ложи.
    band(top-1.3,1.9,0x455363);
    band(top+.6,.25,0xb0b2af);
    band(top+.85,2.19,0x293643);
    band(back-.16,.2,0x8593a0);
    for(const k of [0,1]) {
      const y=top+.94+k*1.02;
      const glass=(p,h)=>[p.outerX-.26*p.dx,h,p.outerZ-.26*p.dz];
      const strength=.5+.49*Math.cos(i*2.41+k*1.31);
      const g1=glass(a,y),g2=glass(b,y);
      // Окна лож за последним рядом. Не в каждой секции горит свет.
      const pane=(x,h)=>[g1[0]+(g2[0]-g1[0])*x,y+h,g1[2]+(g2[2]-g1[2])*x];
      for(const at of [0,.5]){
        const lo=at+.04, hi=at+.48;
        const lit=strength>.48 && (i+k+at*2)%4 ? .03+.19*strength : 0;
        quad(pane(lo,0),pane(hi,0),pane(hi,.81),pane(lo,.81),0x677889,.15+.49*strength,lit);
      }
    }
    if(!a.covered)continue;
    const deck=[slab(a,0),slab(b,0),slab(b,1),slab(a,1)];
    g.beginPath();
    for(const p of deck)g.lineTo(p[0],p[2]);
    g.closePath();g.fill();g.stroke();
    quad(...deck,0x728091,a.bay%1?.81:.72);
    quad(edge(a),edge(b),edge(b,.55),edge(a,.55),0xc0c2bf);
    quad(edge(a,-.24),edge(b,-.24),edge(b),edge(a),0x334256);
    // Прерывистые линейки рабочего освещения под карнизом.
    const strip=(t,y)=>{
      const l=edge(a,y,.07),r=edge(b,y,.07);
      return [l[0]+t*(r[0]-l[0]),l[1]+t*(r[1]-l[1]),l[2]+t*(r[2]-l[2])];
    };
    if(i%3)for(const start of [.17,.53]){
      quad(strip(start,-.205),strip(start+.27,-.205),strip(start+.27,-.082),strip(start,-.082),
        0xb5bbbf,.92,i%5 ? 2.24:1.28);
    }
    const arm=profile.truss;
    // Вдоль свеса идут два пояса, соединённые раскосами. Между ними
    // остаётся непрерывный просвет. Шкала света сравнима с ростом игрока.
    const lip=p=>edge(p,-.46,arm);
    beam(lip(a),lip(b),.29);
    const bar=p=>edge(p,.22,arm*.19);
    beam(bar(a),bar(b),.19,0x465562);
    beam(a.bay%1?bar(a):lip(a),a.bay%1?lip(b):bar(b),.17);
    if(a.bay%1)continue;
    const foot=at(a,back,1), cap=slab(a,1);
    beam(foot,cap,.48,0x647483);
    beam(cap,lip(a),.34,0x4d5a6b);
    beam(foot,slab(a,.43),.27,0x88949a);
    beam(slab(a,.43),edge(a,-1.12),.27,0x465162);
    beam(edge(a,-1.12),lip(a),.24,0x86959f);
    // Выступающие консоли и площадки обслуживания над отдельными секторами.
    if(a.bay>0 && a.bay%profile.towerEvery===0) {
      const mast=edge(a,4.6,.1);
      beam(slab(a,.23),mast,.42,0x647487);
      beam(mast,lip(a),.19);
      beam(mast,cap,.16);
      for(const s of [-1,1]){
        const far=edge(plan[i+s*2],0,arm);
        beam(mast,far,.18);
        beam(lip(a),far,.34,0xc6ccd0);
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  geo.setAttribute('luminaire',new THREE.Float32BufferAttribute(lamp,1));
  geo.computeVertexNormals();
  // В одной карте красный канал хранит открытые для осадков места,
  // зелёный — долю неба. Рассеянный свет меняется медленно, достаточно
  // одной точки на два метра. Вычисляем только при замене конструкции.
  const sample=document.createElement('canvas');
  sample.width=roof.width/2;
  sample.height=roof.depth/2;
  const context=sample.getContext('2d'),{width:w,height:h}=sample;
  const pixels=context.createImageData(w,h);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const k=4*(j*w+i);
    pixels.data[k+1]=255*skyView(plan,2*i+1-w,2*j+1-h,back,profile.height+.4);
    pixels.data[k+3]=255;
  }
  context.putImageData(pixels,0,0);
  g.resetTransform();
  g.globalCompositeOperation='lighter';
  g.drawImage(sample,0,0,c.width,c.height);
  const rain=new THREE.CanvasTexture(c);
  rain.flipY=false;
  return {geo,rain,plan};
}
