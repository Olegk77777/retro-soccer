// Сохраняем только закончившиеся эпизоды. Сразу после ухода с поля на
// стандарт, розыгрыша или замены кадра кольцо опять можно перезаписывать.
// Скелеты, сетки и мяч общие с матчем, копируем только значения движения.
import { CONFIG } from './config.js';

// Находим начало последней серии передач по часам записи. Игровая
// минута здесь не подходит, её скорость зависит от длительности матча.
// Первый приём должен быть виден вместе с движением навстречу мячу.
export function buildUp(touches,team,at,kind) {
  const c=CONFIG.replay.highlights, limit=kind==='goal'?c.attack:c.chance;
  let first=null;
  for(let i=touches.length-1;i>=0;i--) {
    const hit=touches[i];
    if(!Number.isFinite(hit.at) || at-hit.at>limit)break;
    if(hit.p.team===team)first=hit.at;
    // Не обрезаем атаку из-за отскока от защитника или ловли при сейве.
    else if(first!==null && first-hit.at>c.ricochet)break;
  }
  if(first===null)return c.before;
  return Math.max(c.before,Math.min(limit,at-first+c.lead));
}

function excerpt(r,first,peak,last) {
  const n=last-first+1, start=r._at(first)/r.stride;
  const tape=Object.create(Object.getPrototypeOf(r));
  for(const key of ['players','ball','rate','stride','jointStride','fabricStride','hairOffset','hairSizes','_clipNames'])
    tape[key]=r[key];
  Object.assign(tape,{head:0,count:n,cap:n,goalFrame:peak-first,playing:false,playTime:0});
  let bytes=0;
  // Каждый сплошной массив пересекает конец кольца не более одного раза.
  for(const key of ['data','joints','fabric','sampleTime','beats','halfAt','halfBall']) {
    const src=r[key], stride=src.length/r.cap;
    const out=tape[key]=new src.constructor(n*stride);
    const tail=Math.min(n,r.cap-start)*stride;
    out.set(src.subarray(start*stride,start*stride+tail));
    if(tail<out.length) out.set(src.subarray(0,out.length-tail),tail);
    bytes+=out.byteLength;
  }
  // Обычные узлы сетки переиспользуются, их надо отделить от живого буфера.
  // Внеочередной снимок касания целиком заменяется и больше не меняется.
  tape.nets=r.nets.map(({panel})=>({panel,frames:new Array(n)}));
  tape.contacts=new Array(n);
  for(let i=0;i<n;i++) {
    const j=(start+i)%r.cap,hit=tape.contacts[i]=r.contacts[j];
    if(hit)bytes+=hit.data.byteLength+hit.joints.byteLength+hit.fabric.byteLength;
    for(let k=0;k<tape.nets.length;k++) {
      const data=r.nets[k].frames[j];
      if(data) {
        tape.nets[k].frames[i]=data.slice();
        bytes+=data.byteLength;
      }
    }
  }
  const tracks=r.winter?.excerpt(tape.sampleTime[0],tape.sampleTime[n-1]);
  if(tracks) {
    tape.tracks=tracks;
    bytes+=tracks.bytes;
  }
  const showers=r.rain?.excerpt(tape.sampleTime[0],tape.sampleTime[n-1]);
  if(showers) {
    tape.showers=showers;
    bytes+=showers.bytes;
  }
  return {tape,bytes};
}

export class Highlights {
  constructor(limits=CONFIG.replay.highlights) {
    this.limits=limits;
    this.clear();
  }
  clear() {
    this.pending=null;
    this.clips=[];
    this.bytes=0;
  }

  cue(event) {
    if(!this.pending || event.rank>=this.pending.rank) this.pending=event;
  }

  step(r) {
    if(this.pending && r.elapsed>=this.pending.at+this.limits.after) this.flush(r);
  }

  flush(r) {
    const e=this.pending, C=this.limits;
    this.pending=null;
    if(!e || r.count<r.rate*.5)return;
    // Паузы и выход за границу зон записи нельзя интерполировать.
    const time=i=>r.sampleTime[r._at(i)/r.stride];
    let peak=r.count-1;
    while(peak>0 && time(peak)>e.at+.5/r.rate)peak--;
    if(Math.abs(time(peak)-e.at)>2/r.rate)return;
    let first=peak,last=peak;
    const lead=Math.round((e.before??C.before)*r.rate);
    while(first>0 && peak-first<lead &&
          time(first)-time(first-1)<=2/r.rate)first--;
    while(last<r.count-1 && last-peak<Math.round(C.after*r.rate) &&
          time(last+1)-time(last)<=2/r.rate)last++;
    if(last-first+1<r.rate*.5)return;
    const clips=this.clips;
    if(clips.length===C.count && clips.every(c=>c.rank>e.rank))return;
    const clip={...e,...excerpt(r,first,peak,last)};
    if(clip.bytes>C.bytes)return;
    clips.push(clip);
    this.bytes+=clip.bytes;
    while(clips.length>C.count || this.bytes>C.bytes) {
      let drop=0;
      for(let i=1;i<clips.length;i++) if(clips[i].rank<clips[drop].rank)drop=i;
      this.bytes-=clips.splice(drop,1)[0].bytes;
    }
  }
}
