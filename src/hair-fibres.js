// Крупный план. Отдельные изогнутые волоски, каждый со своим цветом,
// фазой волны, толщиной и длиной. Узлы движения общие с основным локоном.
import * as T from 'three';
import { LINKS } from './hair-motion.js';

const smooth=t=>(t=Math.max(0,Math.min(t,1)),t*t*(3-2*t));

export function filamentLayer(kind,variant){
  const tied=kind==='tied',loose=kind==='loose',long=tied||loose;
  const paths=[];
  let vertices=0,indices=0;
  const p=new T.Vector3(),q=p.clone(),d=p.clone();
  let seed=0x925ac5+variant*633;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const span=(a,b)=>a+rand()*(b-a);

  function add(path,frame,o){
    const length=path.length-1;
    const free=o.guide!==undefined,pre=o.pre||0;
    const trailing=free && !(o.w<.0025 && !pre);
    const count=long?(trailing?(tied?(o.guide===0?4:11):8):length<6?2:6):(length<6?1:3);
    const n=o.far?1:o.lightLayer?3:count;
    paths.push({path,frame,o,n});
    vertices+=2*(length+1)*n;
    indices+=6*length*n;
  }

  function build(){
    // Сохраняем только один набор буферов на стрижку. Длины известны
    // заранее, поэтому не держим временную копию на миллионы чисел.
    const pos=new Int16Array(vertices*3),axis=new Int8Array(vertices*3);
    const tint=new Uint8Array(vertices*3),normal=new Int8Array(vertices*3);
    const width=new Int16Array(vertices*2),uv=new Uint8Array(vertices*2);
    const binding=new Int16Array(vertices*4);
    const idx=vertices>65534?new Uint32Array(indices):new Uint16Array(indices);
    let sample=0,triangle=0;
    for(const {path,frame,o,n:count} of paths){
      const length=path.length-1,free=o.guide!==undefined,pre=o.pre||0;
      const ends=free||!long;
      for(let j=0;j<count;j++){
        const looseTip=rand()<(o.lightLayer?.025:.09);
        const base=span(-.955,.955);
        const hue=span(-.8,1);
        const pitch=span(0,6.28);
        const r=span(.000017,.000053)*(looseTip?.84:1)*(long?1:.83);
        const albedo=o.tone*(.19+1.91*rand()**1.26);
        const move=span(5,12)*(loose?1.42:tied?1:.64);
        const sweep=span(-1,1)*(looseTip?.0062:.00155)*(o.lightLayer?.37:o.forehead?1.67:long?1:.232);
        const lift=(long?span(.0008,.0044):span(.0003,.0021))*
          (looseTip?span(1.19,2.22):1)*(o.lightLayer?.49:o.forehead?.77:1);
        const spread=span(-1,1)*(looseTip?.012:.0063)*(long?1:.227);
        const tail=ends?span(-.03,looseTip?.072:.035):0;
        const motion=span(.9,1.31);
        for(let k=0;k<=length;k++){
          const info=frame[k],t=k/length;
          const start=free&&pre ? pre/length:0;
          const u=Math.max(0,(t-start)/(1-start));
          const amp=smooth(6*t)*(ends?1:smooth(4*(1-t)));
          const last=ends?smooth((u-.45)/.55):0;
          const oscill=Math.sin(t*move+pitch);
          const sway=free&&k>=pre?
            (.57+.78*base)*(looseTip?1.12:.87)*(o.to??1)*smooth((u-.36)/.64):
            (o.sway??.36)*motion*Math.sin((pre?k/pre:t*.68)*Math.PI)**2;
          const w=(base*info.radius)+amp*sweep*oscill+last*spread;
          const h=lift*amp*(.74+.28*Math.cos(.83*move*t+pitch)+.083*Math.sin(19*t+pitch))+
            info.radius*.11*(1.-base*base);
          p.copy(path[k]).addScaledVector(info.out,w).addScaledVector(info.n,h);
          if(tail&&k>0)p.addScaledVector(d.subVectors(path[k],path[k-1]),tail*last*length);
          q.subVectors(path[Math.min(k+1,length)],path[Math.max(0,k-1)]).normalize();
          const at=free&&k>=pre?o.guide*(LINKS+1)+Math.min(LINKS-.0001,u*(o.to??1)*LINKS):-1;
          const joint=Math.floor(at);
          const root=.39+.61*smooth(t*5);
          const tapered=ends?1-.96*smooth((u-.7)/.30):1-.56*smooth((t-.83)/.17);
          const radius=r*(.91+.09*oscill)*(.18+.82*amp)*tapered;
          const tone=albedo*(.92+.15*oscill)*root*(tied&&!free?1-.415*smooth((t-.66)/.34):1);
          if(k){
            idx[triangle++]=sample-2;idx[triangle++]=sample-1;idx[triangle++]=sample;
            idx[triangle++]=sample;idx[triangle++]=sample-1;idx[triangle++]=sample+1;
          }
          // Диаметр отдельного волоса меньше пикселя. Координаты
          // записываем с шагом 0,031 мм, радиус отдельно с шагом 0,01 мкм.
          for(let side=-1;side<=1;side+=2,sample++){
            const a=sample*3,b=sample*4,c=sample*2;
            pos[a]=Math.round(p.x*32767);pos[a+1]=Math.round(p.y*32767);pos[a+2]=Math.round(p.z*32767);
            normal[a]=Math.round(info.n.x*127);normal[a+1]=Math.round(info.n.y*127);normal[a+2]=Math.round(info.n.z*127);
            axis[a]=Math.round(q.x*127);axis[a+1]=Math.round(q.y*127);axis[a+2]=Math.round(q.z*127);
            tint[a]=Math.min(255,Math.round(tone*(1+hue*.065)*63.75));
            tint[a+1]=Math.min(255,Math.round(tone*63.75));
            tint[a+2]=Math.min(255,Math.round(tone*(1-hue*.135)*63.75));
            uv[c]=2;uv[c+1]=252;
            binding[b]=joint;binding[b+1]=Math.round((at-joint)*8192);
            binding[b+2]=Math.round(sway*8192);binding[b+3]=Math.round((.92+.14*oscill)*8192);
            width[c]=Math.round(side*radius*1e8);
            width[c+1]=looseTip?7864:11312;
          }
        }
      }
    }
    const geom=new T.BufferGeometry();
    for(const [name,attr,size,normalized=true] of [
      ['position',pos,3],['normal',normal,3],['color',tint,3],['uv',uv,2],
      ['fibre',axis,3],['binding',binding,4,false],['strandWidth',width,2,false],
    ])geom.setAttribute(name,new T.BufferAttribute(attr,size,normalized));
    geom.setIndex(new T.BufferAttribute(idx,1));
    return geom;
  }
  return {add,build};
}
