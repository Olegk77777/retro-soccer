// Проекция фронтального albedo на цилиндрическую UV головы из build-player-mesh.py.
// node tools/bake-faces.mjs <папка с 1.png … 9.png> [p10 p21 irises pores strands …]. Нужен ffmpeg.
// Исходники — листы с вымышленными взрослыми персонажами, в раздачу не входят.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

export const sheets=JSON.parse(readFileSync(new URL('./face-landmarks.json',import.meta.url)));
export const W=640, H=544;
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
  // Висок, бок челюсти и переход к волосам принадлежат общей карте головы.
  // Не захватываем фон или границу соседней ячейки даже у узкого лица.
  const fade=ramp(6,52,y)*ramp(622,552,y)*ramp(31,75,Math.min(x,626-x))
    *ramp(mix(1.19,.96,ramp(-36,-91,h)),.735,a)
    *ramp(-101,-77,h)*ramp(44,26,h);
  return {x,y,fade};
}

const atlasDir=fileURLToPath(new URL('../textures/faces/',import.meta.url));
function bake(id,image,width,height) {
  const {tile}=sheets[id], size=width/2;
  const startX=(tile%2)*size, startY=Math.floor(tile/2)*size;
  if (size+startY>height+2)throw Error(id+' выходит за пределы листа');
  const sample=(x,y,k)=>{
    x=startX+Math.min(size-2,Math.max(0,x*size/627));
    y=startY+Math.min(size-2,Math.max(0,y*size/627));
    const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
    const p=(j*width+i)*3+k,b=p+width*3;
    return mix(mix(image[p],image[p+3],u),mix(image[b],image[b+3],u),v);
  };
  // Оцениваем нейтральный цвет отдельно на обеих щеках. Градиенты
  // со светом со стороны носа ослабляем, прямой свет даст сцена.
  const cheeks=[-1,1].map(side=>[0,1,2].map(k=>{
    let sum=0,n=0;
    for(let h=-28;h<=-15;h++)for(let x=.36;x<=.65;x+=.012) {
      const pt=project(id,x*side,h);
      sum+=sample(pt.x,pt.y,k);n++;
    }
    return sum/n;
  }));
  const rgb=Buffer.alloc(W*H*3);
  const base=[165,122,101];
  for(let row=0;row<H;row++) for(let col=0;col<W;col++){
    const h=50-(row+.5)/H*164, angle=((col+.5)/W-.5)*2.6;
    const p=project(id,angle,h);
    for(let k=0;k<3;k++){
      const raw=sample(p.x,p.y,k);
      const neutral=mix(cheeks[0][k],cheeks[1][k],.16+.68*ramp(-.6,.6,angle));
      const relative=raw/Math.max(26,neutral);
      const tone=relative<1 ? Math.pow(relative,.91) : 1.+.72*(relative-1.);
      rgb[3*(row*W+col)+k]=Math.round(255*sat(base[k]/255*mix(1,tone,p.fade)));
    }
  }
  // 4:4:4 сохраняет цвет тонкого края губ и слёзника.
  const jpg=execFileSync('ffmpeg',['-v','error','-f','rawvideo','-pixel_format','rgb24','-video_size',W+'x'+H,
    '-i','pipe:0','-vf','scale=out_range=full','-pix_fmt','yuvj444p','-q:v','2','-frames:v','1',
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
