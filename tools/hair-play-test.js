// В новой игровой вкладке после загрузки составов.
// await (await import('./tools/hair-play-test.js')).checkHair(DBG)
import { ROW, LINKS, hairSize } from '../src/hair-motion.js';
import { CONFIG } from '../src/config.js';

const dt=1/60;
const smooth=(a,b,t)=>{
  const x=Math.max(0,Math.min(1,(t-a)/(b-a)));
  return x*x*(3-2*x);
};
function requireTest(ok,msg){if(!ok)throw Error(msg)}
function error(x,y) {
  requireTest(x.length===y.length,'Потеря узлов');
  return x.reduce((e,p,i)=>Math.max(e,Math.abs(p-y[i])),0);
}
// Независимый замер зазора от волос до верхней части тела, в системе головы.
function surface(p,i,ax,ay,az,bx,by,bz,r){
  const x=p[i]-ax,y=p[i+1]-ay,z=p[i+2]-az,dx=bx-ax,dy=by-ay,dz=bz-az;
  const t=Math.max(0,Math.min(1,(x*dx+y*dy+z*dz)/(dx*dx+dy*dy+dz*dz)));
  return Math.hypot(x-t*dx,y-t*dy,z-t*dz)-r;
}
function reportRig(h,s){
  const m=h.motion,g=m.guides,p=m.strands,b=h.body;
  for(let i=0;i<p.length;i+=3) {
    if(!(i%ROW)){
      requireTest(m.offsets[i]===0&&m.offsets[i+1]===0&&m.offsets[i+2]===0,'Съехал корень');
      continue;
    }
    const len=Math.hypot(p[i]-p[i-3],p[i+1]-p[i-2],p[i+2]-p[i-1]);
    s.stretch=Math.max(s.stretch,Math.abs(len-g.length[i/3]));
    const below=i>=g.main*ROW;
    const skull=Math.hypot(p[i]/.078,(p[i+1]-.096)/.107,(p[i+2]+.006)/.095);
    s.head=Math.min(s.head,(skull-1)*.078);
    const sign=Math.sign(p[i])||1;
    const gap=Math.min(
      surface(p,i,.082*sign,.04,-.012,.081*sign,.073,-.012,.012),
      surface(p,i,0,.016,-.006,...b.slice(0,3),.063),
      surface(p,i,...b.slice(0,6),.084),
      ...[6,9].map(k=>surface(p,i,b[0],b[1]-.044,b[2],b[k],b[k+1]-.008,b[k+2],.064))
    );
    s.body=Math.min(s.body,gap);
    if(below)continue;
    if(i%ROW>3){
      const ax=p[i-3]-p[i-6],ay=p[i-2]-p[i-5],az=p[i-1]-p[i-4];
      const dot=(ax*(p[i]-p[i-3])+ay*(p[i+1]-p[i-2])+az*(p[i+2]-p[i-1]))/(len*g.length[i/3-1]);
      s.bend=Math.max(s.bend,Math.acos(Math.min(1,Math.max(-1,dot)))*180/Math.PI);
    }
  }
  for(let i=0;i<g.links.length;i+=3){
    const a=g.links[i],b=g.links[i+1],d=g.links[i+2];
    const r=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])/d;
    s.part=Math.max(s.part,r);
  }
  // Проверяем именно ту таблицу, из которой видеокарта читает изгиб.
  h.render(1.8);
  const table=h.comb.buffer.image;
  requireTest(h.comb.left.toArray().every((x,i)=>x===m.pose[i+6])&&
    h.comb.right.toArray().every((x,i)=>x===m.pose[i+9]),'Виски не получили позу');
  requireTest(table.height===3&&table.width===g.rest.length/3,'Размер карты движения');
  for(let j=0;j<g.count;j++){
    const base=table.width*8+4*j;
    for(let k=0;k<3;k++)requireTest(table.data[base+k]===m.tips[3*j+k],'Потерян изгиб кончиков');
    s.tip=Math.max(s.tip,Math.hypot(table.data[base],table.data[base+1],table.data[base+2]));
  }
  const f=g.lead*ROW+3*LINKS;
  s.travel=Math.max(s.travel,Math.hypot(...m.offsets.slice(f,f+3)));
  requireTest(m.pose.every(Number.isFinite),'Неустойчивость положения');
}

export async function checkHair({match:m,renderer}){
  requireTest(m.state==='intro','Открой игру заново');
  const players=m.allPlayers.filter(p=>p.hair?.cap);
  await Promise.all(players.map(p=>p.hair.textureReady));
  const styles=new Set(players.map(p=>p.hair.cuts));
  const subjects=players.filter(p=>p.hair.body);
  requireTest(players.length>=18&&subjects.length>=2,'Отсутствует причёска');
  const stats={};
  let bytes=0,far=0,near=0;
  const fibres={};
  for(const p of players){
    const h=p.hair;
    requireTest(h.motion.pose.length===hairSize(p.look),'Размер причёски для повтора');
    h.render(30);
    requireTest(!h.filaments.visible&&!h.fringe.visible&&h.cap.geometry===h.cuts.far,'Детали на общем плане');
    far+=h.cap.geometry.drawRange.count/3;
    h.render(14);
    requireTest(h.cap.geometry===h.cuts.far,'Дрожание при приближении');
    h.render(4.7);
    requireTest(h.filaments.visible&&Math.abs(h.comb.close.value-.5)<.001,'Резкая смена детализации');
    h.render(1);
    requireTest(h.filaments.visible&&h.fringe.visible&&h.cap.geometry===h.cuts.near,'Плоская причёска на портрете');
    near=Math.max(near,(h.cap.geometry.index.count*2+h.filaments.geometry.index.count)/3);
    h.render(14);
    requireTest(h.cap.geometry===h.cuts.near,'Дрожание при отдалении');
    h.render(30);
  }
  for(const c of styles){
    const kind=players.find(p=>p.hair.cuts===c).hair.motion.kind;
    // По две вершины на волосок и шесть индексов на участок. Вместе
    // проверяем ширину, разброс и количество отдельных волос на портрете.
    const f=c.filaments, width=f.attributes.strandWidth.array;
    let peak=0;
    for(let i=0;i<width.length;i+=4){
      requireTest(width[i]===-width[i+2]&&width[i+1]===width[i+3],'Несимметричный волосок');
      peak=Math.max(peak,Math.abs(width[i]));
    }
    const count=f.attributes.position.count/2-f.index.count/6;
    requireTest(count>200&&peak>0&&peak<=5800,'Недостаточно тонких волосков');
    if(kind==='tied'||kind==='loose'){
      requireTest(count>=2000,'Слишком редкий слой у длинных волос');
      fibres[kind]={count,diameter:peak/50};
    }
    bytes+=c.far.index.array.byteLength;
    requireTest(c.far.index.array.every(i=>i<c.near.attributes.position.count),'Лишняя вершина на общем плане');
    requireTest(c.near.attributes.gather===c.far.attributes.gather,'В дождь меняется силуэт издалека');
    for(const g of [c.near,c.filaments]){
      bytes+=g.index.array.byteLength;
      const n=g.attributes.position.count;
      const pull=g.attributes.gather;
      requireTest(pull?.normalized && pull.itemSize===4 && pull.count===n,'Нет данных для дождя');
      let maxWet=0;
      for(let i=0;i<n;i++){
        const len=pull.getX(i)**2+pull.getY(i)**2+pull.getZ(i)**2;
        maxWet=Math.max(maxWet,len);
      }
      requireTest(maxWet>.0001 && maxWet<1.03,'Неверная стяжка пряди '+kind+' '+maxWet);
      for(const attr of Object.values(g.attributes)){
        bytes+=attr.array.byteLength;
        requireTest(attr.count===n&&attr.array.every(Number.isFinite),'Неполные данные прядей');
      }
      requireTest(g.index.array.every(i=>i<n),'Волосок вне сетки');
    }
  }
  const r=m.replay;
  m.state='play';m.controlled=m.toucher=null;
  r.stop();
  for(const [i,p] of subjects.entries()){
    p.reset(i*3-3,-9,0);
    stats[p.hair.motion.kind]={stretch:0,head:1,body:1,bend:0,part:0,travel:0,tip:0};
  }
  const snapshots=[];
  let contact=-1;
  for(let j=0;j<378;j++){
    const speed=(8.15*smooth(20,63,j)*(1-smooth(126,149,j))+
      6.4*smooth(170,214,j)*(1-smooth(259,277,j)));
    const target=j<89?0:j<125?1.43:j<207?.32:j<269?3.26:.43;
    for(const [i,p] of subjects.entries()){
      p.group.rotation.y=p.rot=p.rot+((i%2?-1:1)*target-p.rot)*Math.min(1,CONFIG.player.turnRate*dt);
      p.vel.set(Math.sin(p.rot)*speed,0,Math.cos(p.rot)*speed);
      p.group.position.addScaledVector(p.vel,dt);
      m.ball.mesh.position.copy(p.group.position).z+=1;
      p._updateAnim(dt,speed);
      reportRig(p.hair,stats[p.hair.motion.kind]);
    }
    // Снимок точно в момент контакта между двумя основными кадрами.
    const isHit=j===208;
    if(isHit)contact=r.count-1;
    snapshots.push(subjects.map(p=>p.hair.motion.pose.slice()));
    r.elapsed+=dt;
    r.record(dt,1,isHit);
    if(j===255)r.markGoal(r.players.indexOf(subjects[0]));
  }
  const last=subjects.map(o=>o.hair.motion.pose.slice());
  requireTest(r.start(1)&&r.contacts.some(Boolean),'Не записался снимок контакта');
  let contactError=0;
  for(const sub of [.5,0,.25,1,.75,.5]){
    r.pos=contact+sub;
    r._showFrame(0);
    for(const [i,p] of subjects.entries()){
      const a=207+Math.floor(sub*2),k=sub*2%1;
      const x=snapshots[a][i].map((v,j)=>v+k*(snapshots[a+1][i][j]-v));
      contactError=Math.max(contactError,error(x,p.hair.motion.pose));
    }
  }
  r.stop();
  for(const [i,p] of subjects.entries()){
    const h=p.hair;
    requireTest(error(last[i],h.motion.pose)===0,'Повтор сдвинул причёску');
    h.update(0);
    requireTest(error(last[i],h.motion.pose)===0,'Сдвиг волос на паузе');
    p.reset(-11,12,0);
    h.update(dt);
    requireTest(h.motion.pose.every(v=>v===0),'Появился рывок после переноса');
  }
  requireTest(contactError<.0000103,'Потеря позы на контакте '+contactError);
  for(const [kind,s] of Object.entries(stats)){
    requireTest(s.tip>.001&&s.tip<.012,'Изгиб кончиков '+kind+' '+s.tip);
    requireTest(s.stretch<.00001&&s.travel>.045&&s.travel<.34,'Длина и инерция '+kind+' '+JSON.stringify(s));
    requireTest(s.bend<70&&s.part<2.6,'Залом или разрыв прядей '+kind+' '+JSON.stringify(s));
    requireTest(s.head>0&&s.body>0,'Волосы прошли сквозь тело '+kind+' '+JSON.stringify(s));
  }
  const playBytes=r.cap*(r.jointStride-r.hairOffset)*2;
  return {stats,fibres,far,near,bytes,playBytes,programs:renderer.info.programs.length,contactError};
}
