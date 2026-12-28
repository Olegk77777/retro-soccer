// Шестнадцать прядей на одном листе. Направление от корня к концу — вниз.
// Яркость отдельного волоска, шаг, толщина и выбившиеся концы не повторяются.
// Нужен только Node. Собранный PNG хранит яркость и прозрачность без палитры.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const W=1024,H=1024,w=128,h=512;
const image=new Float32Array(W*H),density=new Float32Array(W*H);
const tau=2*Math.PI;
const clamp=t=>Math.min(1,Math.max(0,t));
let seed=550813;
const rand=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
const span=(a,b)=>a+(b-a)*rand();

function swatch(tile){
  const loose=tile>=8, fly=tile>=12, wave=tile%4===2 || tile%4===3;
  const wide=tile<4, root=tile%4===3;
  const count=wide?24:fly?4:loose?10:18;
  const left=(tile%8)*w,top=(tile>>3)*h;
  for(let j=0;j<count;j++){
    const x0=fly?span(.23,.77):.5+.87*((j+rand())/count-.5);
    const bundle=span(-1,1), length=wide?span(.745,.995):span(.64,.978);
    const phase=tau*rand(), curl=span(.65,1.35);
    const tint=span(.78,1.25);
    const n=fly?3:loose?8:wide?14:11;
    for(let strip=0;strip<n;strip++){
      const solitary=strip===0;
      const center=x0+span(-1,1)*(fly?.104:.043);
      const start=root||fly?span(.004,.16):span(-.12,.027);
      const end=solitary?span(.87,.997):length+span(-.082,.042);
      const amp=span(.6,1.35), splay=span(-1,1)*(solitary?.178:.056);
      const width=span(.39,1.01)*(fly?.63:loose?.85:1.2);
      const luma=span(.48,1.65)*tint, shine=span(-.15,.15);
      for(let y=1;y<h-1;y++){
        const t=y/(h-1);
        if(t<=start||t>=end)continue;
        const f=(t-start)/(end-start);
        const bend=Math.sin(t*Math.PI)*bundle*(fly?.102:.038);
        const drift=.021*amp*Math.sin(f*8+phase)*Math.sin(f*Math.PI);
        const zig=(wave?.067:.017)*Math.sin(t*tau*curl+phase*.35)+.012*Math.cos(t*24+phase);
        const x=w*(.5+(center-.5)*(wide?1.08:1-.34*f)+drift+zig+bend+splay*f*f);
        const cover=clamp(f*26)*clamp((1-f)*(solitary?6:12));
        const rad=width*cover*(1+.16*Math.sin(f*15+phase));
        const value=clamp(.46*luma*(.92+.102*Math.sin(17*f+phase)+.055*Math.cos(31*f+amp)+shine+.10*rand()));
        for(let u=Math.floor(x)-2;u<=Math.ceil(x)+2;u++){
          if(u<2 || u>=w-2)continue;
          const a=clamp(rad+.5-Math.abs(u-x))*clamp(cover*3)*.91;
          const p=(top+y)*W+left+u;
          const old=density[p]*(1-a);
          density[p]=a+old;
          image[p]=image[p]*(1-a)+value*a;
        }
      }
    }
  }
}

function int32(n) {
  const buffer=Buffer.alloc(4);buffer.writeUInt32BE(n>>>0);return buffer;
}
function chunk(name,data=Buffer.alloc(0)) {
  const body=Buffer.concat([Buffer.from(name),data]);
  let crc=0xffffffff;
  for(const b of body){
    crc^=b;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return Buffer.concat([int32(data.length),body,int32(crc^0xffffffff)]);
}
try{
  for(let i=0;i<16;i++)swatch(i);
  const bytes=Buffer.alloc(H*(1+W*2));
  let off=0;
  for(let y=0;y<H;y++){
    bytes[off++]=0;
    for(let x=0;x<W;x++){
      const i=y*W+x,a=density[i];
      bytes[off++]=a ? Math.round(31*clamp(image[i]/a))*8:117;
      bytes[off++]=Math.round(15*clamp(a))*17;
    }
  }
  const file=Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk('IHDR',Buffer.concat([int32(W),int32(H),Buffer.from([8,4,0,0,0])])),
    chunk('IDAT',deflateSync(bytes,{level:9})),chunk('IEND'),
  ]);
  writeFileSync(new URL('../textures/faces/locks.png',import.meta.url),file);
  console.log('Пряди для 3D, байт',file.length);
}catch(e){
  console.error('Не удалось собрать текстуру волос',e);
  process.exitCode=1;
}
