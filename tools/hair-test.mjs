// Физика работает без рендера. Координаты прядей заданы в метрах от кости головы.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HairMotion, groomKind, hairSize, guidesFor, CAP, LINKS } from '../src/hair-motion.js';

const dt=1/60, stride=(LINKS+1)*3, calm={x:0,z:0};
const head=(x=0,z=0,turn=0,y=1.72)=>{
  const c=Math.cos(turn),s=Math.sin(turn);
  return [c,0,-s,0, 0,1,0,0, s,0,c,0, x,y,z,1];
};
function maxError(a,b) {
  let e=0;
  for(let i=0;i<a.length;i++) e=Math.max(e,Math.abs(a[i]-b[i]));
  return e;
}
function maxLengthError(m) {
  const rest=m.guides.rest, p=m.offsets;
  let err=0;
  for(let k=0;k<rest.length;k+=3){
    if(k%stride===0){assert.equal(Math.hypot(p[k],p[k+1],p[k+2]),0);continue}
    const x=rest[k]-rest[k-3],y=rest[k+1]-rest[k-2],z=rest[k+2]-rest[k-1];
    const len=Math.hypot(x+p[k]-p[k-3],y+p[k+1]-p[k-2],z+p[k+2]-p[k-1]);
    err=Math.max(err,Math.abs(len-Math.hypot(x,y,z)));
  }
  return err;
}
function run(kind,wind=calm){
  const m=new HairMotion(kind), poses=[];
  let x=0,z=0,err=0;
  for(let i=0;i<380;i++){
    const v=Math.min(8,Math.max(0,(i-9)*.27),Math.max(0,(126-i)*.45));
    const a=Math.min(1.63,Math.max(0,(i-75)*.08));
    x+=v*dt*Math.sin(a);z+=v*dt*Math.cos(a);
    const y=1.7+.026*Math.sin(i*.36)*v/8;
    m.advance(dt,head(x,z,a,y),wind);
    poses.push(m.pose.slice());
    err=Math.max(err,maxLengthError(m));
  }
  return {m,poses,err};
}

test('Два длинных силуэта выбираются из состава и сохраняются в публичной версии',()=>{
  for(const pack of ['wc98-real','retro-legends']){
    const roster=JSON.parse(readFileSync(new URL('../data/packs/'+pack+'/teams/away.json',import.meta.url))).squad;
    assert.equal(groomKind(roster[5]),'tied');
    assert.equal(groomKind(roster[7]),'loose');
    for(const p of roster)assert.equal(hairSize(p),new HairMotion(groomKind(p)).pose.length);
    assert.equal(hairSize({hair:'none'}),0);
  }
});

test('№6 · лысая голова на портрете, в матче и повторе, оттенок кожи сохраняется',()=>{
  for (const pack of ['wc98-real','retro-legends']){
    const team=JSON.parse(readFileSync(new URL('../data/packs/'+pack+'/teams/home.json',import.meta.url)));
    const p=team.squad.find(p=>p.number===6);
    assert.equal(groomKind(p),'none');
    assert.equal(hairSize(p),0);
    assert.equal(p.skin,'#aa7853');
    assert.equal(p.groom,'clean');
  }
});

for(const kind of ['tied','loose']){
  test(kind+' · в разгоне концы отстают, изгиб меняется по длине, корни остаются на месте',()=>{
    const {poses,err,m}=run(kind);
    const h=m.lead*stride+CAP,end=h+3*LINKS;
    // В нулевой позе волосы лежат на спине. Бег поднимает их назад.
    const air=poses.slice(42,74);
    assert.ok(air.some(p=>p[end+2]<-.035),'Поток не поднял концы');
    assert.ok(air.some(p=>Math.abs(p[end+2]-2*p[h+11])>.005),'Вся прядь жёсткая');
    assert.ok(poses.slice(76,112).some(p=>Math.abs(p[end])>.015),'В повороте нет инерции');
    assert.ok(poses.every(p=>p.every(Number.isFinite)) && err<.001,'Нарушена длина '+err);
    assert.ok(maxError(poses[133],poses[142])>.0015,'Мгновенная остановка');
    assert.ok(maxError(poses[328],poses[378])<.0007,'Волосы раскачиваются в покое');
    assert.ok(m.guides.count>=7);
  });
  test(kind+' · отдельные кончики отклоняются поперёк пряди и затихают после остановки',()=>{
    const m=new HairMotion(kind);
    const n=m.guides.count;
    assert.equal(m.tips.length,n*3);
    let peak=0,trail=0,diversity=0;
    for(let f=0;f<375;f++){
      const a=f<95?Math.min(1.61,Math.max(0,(f-57)*.073)):1.61;
      m.advance(dt,head(0,Math.min(98,Math.max(0,f-4))*.108,a),calm);
      const p=m.strands,t=m.tips;
      for(let i=0;i<n;i++){
        const k=(i+1)*stride-3,l=3*i;
        const size=Math.hypot(t[l],t[l+1],t[l+2]);
        const dot=(p[k]-p[k-3])*t[l]+(p[k+1]-p[k-2])*t[l+1]+(p[k+2]-p[k-1])*t[l+2];
        assert.ok(Math.abs(dot)<1e-8,'Кончики удлинили локон');
        assert.ok(size<.013,'Слишком сильный хлыст '+size);
        if(f<90)peak=Math.max(peak,size);
        if(f>103&&f<126)trail=Math.max(trail,size);
        if(i>0&&i<m.guides.main)diversity=Math.max(diversity,Math.abs(t[l]-t[l-3]));
      }
    }
    assert.ok(peak>.002&&trail>.0008&&diversity>.001,'Пряди движутся одинаково');
    assert.ok(m.tips.every(x=>Math.abs(x)<.00006));
  });
  test(kind+' · ветер меняет направление движения в системе координат стадиона',()=>{
    function lean(a,direction) {
      const m=new HairMotion(kind);
      for(let i=0;i<180;i++)m.advance(dt,head(0,0,a),{x:direction*3.5,z:0});
      return m.offsets[m.lead*stride+3*LINKS];
    }
    assert.ok(lean(0,1)-lean(0,-1)>.008);
    assert.ok(lean(Math.PI,-1)-lean(Math.PI,1)>.008);
  });
  test(kind+' · телепорт, сброс, пауза, перемотка и точное восстановление после повтора',()=>{
    const {m,poses}=run(kind);
    const n=m.pose.length,wire=new Int16Array(n*2);
    const a=poses[86],b=poses[87],live=poses[113];
    const v=m.velocity.slice();
    m.pose.set(a);m.write(wire,0);m.capture();
    m.pose.set(b);m.write(wire,n);
    const mid=a.map((x,j)=>x+.36*(b[j]-x));
    m.show(.36);
    assert.ok(maxError(m.pose,mid)<1e-7);
    m.restore();assert.deepEqual(m.pose,b);
    m.pose.set(live);
    m.read(wire,0,n,.36);
    assert.ok(maxError(m.pose,mid)<.00002);
    m.read(wire,n,0,.64);
    assert.ok(maxError(m.pose,mid)<.00002);
    m.resume();assert.deepEqual(m.pose,live);assert.deepEqual(m.velocity,v);
    m.advance(0,head(25,9),calm);
    assert.deepEqual(m.pose,live);
    m.advance(dt,head(25,9),calm);
    assert.ok(m.pose.every(v=>v===0) && m.velocity.every(v=>v===0));
    m.reset();m.advance(dt,head(),calm);
    assert.ok(m.pose.every(v=>v===0));
  });
}
test('Короткие пряди двигаются слабее, стрижки разной длины реагируют по-разному',()=>{
  const peak=kind=>Math.max(...run(kind).poses.map(p=>Math.max(...p.map(x=>Math.abs(x)))));
  const short=peak('short');
  assert.ok(short>.0004 && short<.009);
  assert.ok(peak('thin')<short && peak('afro')>short);
  assert.equal(guidesFor('short').count,0);
});

for(const kind of ['tied','loose']){
  test(kind+' · резкий разворот на спринте не складывает пряди и не разрывает соседей',()=>{
    const m=new HairMotion(kind),g=m.guides, p=m.strands;
    let x=0,z=0,angle=0,worst=0,ratio=0;
    for(let frame=0;frame<290;frame++){
      const goal=frame<74?0:frame<115?1.4:frame<168?-.24:frame<234?2.64:-.18;
      angle+=(goal-angle)*14*dt;
      const speed=Math.min(8.1,frame*.21);
      x+=Math.sin(angle)*speed*dt;z+=Math.cos(angle)*speed*dt;
      m.advance(dt,head(x,z,angle,1.68+.028*Math.sin(frame*.32)),{x:2.2,z:.8});
      for(let i=6;i<p.length;i+=3){
        if(i%stride<6)continue;
        const dot=((p[i]-p[i-3])*(p[i-3]-p[i-6])+(p[i+1]-p[i-2])*(p[i-2]-p[i-5])+
          (p[i+2]-p[i-1])*(p[i-1]-p[i-4]))/(g.length[i/3-1]*g.length[i/3]);
        worst=Math.max(worst,Math.acos(Math.min(1,Math.max(-1,dot))));
      }
      for(let i=0;i<g.links.length;i+=3){
        const a=g.links[i],b=g.links[i+1];
        ratio=Math.max(ratio,Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2])/g.links[i+2]);
      }
    }
    assert.ok(worst<1.235,'Залом '+worst*180/Math.PI);
    assert.ok(ratio<2.6,'Пряди разошлись в '+ratio+' раза');
  });
  test(kind+' · при падении набок узлы остаются над травой',()=>{
    const m=new HairMotion(kind);
    let clearance=Infinity;
    for(let frame=0;frame<188;frame++){
      const f=Math.max(0,Math.min(1,(frame-30)/52));
      const a=f*Math.PI/2,s=Math.sin(a),c=Math.cos(a);
      const transform=[c,s,0,0,-s,c,0,0,0,0,1,0,0,1.72-1.615*f,0,1];
      m.advance(dt,transform,{x:1,z:1});
      for(let i=CAP+1;i<m.world.length;i+=3){
        if((i-CAP-1)%stride)clearance=Math.min(clearance,m.world[i]);
      }
      assert.ok(maxLengthError(m)<.00001);
    }
    assert.ok(clearance>=.01&&clearance<.049,'Зазор над газоном '+clearance);
  });
}

for(const kind of ['loose','tied']){
  test(kind+' · вода уменьшает парусность и разлёт кончиков, длина и корни сохраняются',()=>{
    function blow(wet) {
      const m=new HairMotion(kind);
      let tips=0,deflection=0,error=0,fan=0;
      for(let i=0;i<225;i++){
        // Одинаковый поперечный порыв и его затухание на обеих причёсках.
        const gust=i>=40&&i<147?6:0;
        m.advance(dt,head(),{x:gust,z:0},undefined,wet);
        error=Math.max(error,maxLengthError(m));
        if(i>105&&i<143) {
          const k=m.lead*stride+3*LINKS;
          deflection+=m.offsets[k];
          for(const x of m.tips)tips+=x*x;
          for(let j=0;j<m.guides.links.length;j+=3) {
            const a=m.guides.links[j],b=m.guides.links[j+1],p=m.strands;
            if(a%stride===3*LINKS)fan+=Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2]);
          }
        }
      }
      assert.ok(error<.00001 && m.pose.every(Number.isFinite));
      return {deflection,tips,fan};
    }
    const dry=blow(0),wet=blow(1);
    assert.ok(wet.deflection>0&&wet.deflection<.8*dry.deflection,'Ветер несёт мокрую прядь как сухую');
    assert.ok(wet.tips<dry.tips*.59,'Кончики не слиплись');
    assert.ok(wet.fan<dry.fan*.94,'Хвост не собрался');
    assert.deepEqual(blow(0),dry,'Влажность перешла на другого игрока');
  });
}

test('При развороте виски отстают в разные стороны, а при перемотке возвращаются точно',()=>{
  const m=new HairMotion('short'),frame=new Int16Array(hairSize({hair:'short'}));
  let twist=0;
  for(let f=0;f<52;f++){
    m.advance(dt,head(0,0,Math.min(1.46,f*.071)));
    assert.equal(m.pose.length,12);
    twist=Math.max(twist,Math.abs(m.pose[8]-m.pose[11]));
    if(f===15)m.write(frame,0);
  }
  assert.ok(twist>.001 && twist<=.0101);
  const live=m.pose.slice();
  m.read(frame,0,0,0);
  assert.ok(maxError(m.pose,Array.from(frame,n=>n/50000))<.000001);
  m.resume();
  assert.deepEqual(m.pose,live);
});
