// Стадион конца девяностых. Места и люди рисуются один раз при загрузке.
// Их генератор не участвует в бросках ИИ и не меняет результаты матча.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { surfaceLight } from './stadium-light.js';

export function sequence(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export const skin = ['#b57751','#e6b693','#87523a','#e2a372','#d4a67d','#e4c0a7','#82563d'];
export const shirts = ['#e5e0d1','#525868','#e6e7dc','#626c90','#9a3443','#2b3748',
  '#efe6d6','#a89483','#94a5bb','#cfcecd','#393539','#879ab8','#4c695c','#2d3149'];

export function terraceArtwork(teams) {
  const rand = sequence(1987), pick = a => a[Math.floor(rand()*a.length)];
  const c = document.createElement('canvas');
  const w=3072,h=512;
  c.width=4096; c.height=684;
  const g = c.getContext('2d');
  g.scale(c.width/w,c.height/h);
  const rect = (x,y,width,height,col) => {
    g.fillStyle = col;
    g.fillRect(x,y,width,height);
  };
  const oval = (x,y,rx,ry,color) => {
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    g.fill();
  };
  const line = (x0,y0,x1,y1,col,width) => {
    g.strokeStyle = col; g.lineWidth = width;
    g.beginPath(); g.moveTo(x0,y0); g.lineTo(x1,y1); g.stroke();
  };
  const club = teams?.map(t => t.colors.primary) || ['#dddbd4','#496187'];
  rect(0,0,w,h,'#32363a');
  const sections = 6, step = w/sections;
  for (let row=0;row<22;row++) {
    const y = 8+row*22.6;
    rect(0,y+9,w,13,'#525155');
    rect(0,y+9,w,2,'#888485');
    for (let part=0;part<sections;part++) {
      const x0 = step*part;
      const shirt = club[part<3 ? 0 : 1];
      const stairs = part%2 === 0 ? 52 : 37;
      // В секторах семьи и группы болельщиков сидят вместе.
      let family = 0, same = false;
      for(let i=0;i<26;i++) {
        const x = x0+stairs+9+(step-stairs-15)*(i+(row%2)*.45)/25.8+rand()*3;
        const cy = y+rand()*6-3;
        if (!family--) {
          family = Math.floor(rand()*5);
          same = rand() < (.10 + .32*(part===1 || part===4));
        }
        const cloth = same ? shirt : pick(shirts);
        const face = pick(skin);
        const hair = pick(['#322823','#2a2220','#70513c','#3e342e','#493129','#a79171']);
        const tall = rand()<.12 && row>0;
        const head = cy-(tall?8:0);
        const scale = .85+.29*rand();
        rect(x-6,cy-1,13,14,'#364558');
        if(rand()<.052) continue;
        oval(x+2,cy+8,9,13,'rgba(10,12,18,.8)');
        rect(x-6,cy+11,5,10,'#2c3447');
        rect(x+1,cy+11,5,10,'#383d44');
        oval(x,head+10,6.73*scale,tall ? 14:10,cloth);
        rect(x-5,head+4,11,tall?18:12,cloth);
        rect(x-5,head+6,3,10,'rgba(0,0,0,.23)');
        for(const side of [-1,1]) {
          const handX = x+side*(tall?10:4+rand()*3), handY=tall?head-8:cy+14;
          line(x+side*6,head+6,handX,handY,face,2.6);
          line(x+side*5,head+5,x+side*7,head+(tall?1:10),cloth,4.5);
        }
        oval(x,head+4.9,2.2,2.37,'rgba(33,21,21,.49)');
        oval(x-.6,head+1,3.54*scale,4.1,face);
        oval(x-.6,head-.87,3.65*scale,3.25,hair);
        rect(x-2.9,head,5.26,3.5,face);
        rect(x-2.96,head,1.35,4.06,'rgba(35,20,12,.37)');
        rect(x-2.25,head+.59,1.36,1,'rgba(27,19,13,.68)');
        rect(x+.43,head+.59,1.43,1,'rgba(27,19,13,.66)');
        rect(x-1.52,head+2.97,2.21,tall?1.34:.66,'rgba(66,24,19,.75)');
        if(i%3===0) rect(x-5,head+6,10,.89,'rgba(255,244,244,.51)');
        if (rand()<.14) rect(x-4.7,head-3,8.9,3.4,pick([shirt,'#ece6db','#dedbe0']));
        if (tall && rand()<.43) {
          rect(x-12,head-9,24,4,shirt);
          rect(x-12,head-9,24,1,'#e5e6da');
        }
      }
      // Отделяем сектора бетонными проходами, сдвоенным поручнем и лестницей.
      rect(x0, y-9, stairs, 23, '#a4a09b');
      for(const dy of [-9,2]) {
        rect(x0,y+dy,stairs,3.5,'#66656a');
        rect(x0,y+dy+4,stairs,3,'#d8d6c8');
      }
    }
  }
  for (let i=0;i<sections;i++) {
    const x=i*step, width = i%2===0?52:37;
    for (const offset of [0, width]) {
      rect(x+offset-1.5,0,3,h,'#66696c');
      rect(x+offset,0,1.6,h,'#d3d4cd');
    }
    if (i%2===0) {
      rect(x-24,157,105,75,'#686669');
      rect(x-19,162,95,67,'#1c1e26');
      rect(x-18,171,94,5,'#353a42');
      rect(x+2,151,51,11,'#43597b');
      rect(x+21,154,12,4,'#d6dedf');
      line(x-24,230,x-24,145,'#c1c4c3',3);
      line(x+80,230,x+80,145,'#c1c4c3',3);
      line(x-25,145,x+81,145,'#c1c4c3',3);
    }
    for(const y of [242,457]) {
      rect(x+width,y,step-width,4,'#454d58');
      rect(x+width,y,step-width,1.8,'#dde0d5');
      for(let j=0;j<10;j++) rect(x+width+j*44,y,2,20,'#bbc0bd');
      if(rand()>.61) continue;
      const a=x+width+rand()*310, color=club[i<3?0:1];
      rect(a,y,108,30,color);
      rect(a,y+10,108,10,'#deded6');
      for(let j=0;j<6;j++) rect(a+18*j,y,4,30,'rgba(30,24,19,.18)');
    }
  }
  const shadow = g.createLinearGradient(0,0,0,h);
  shadow.addColorStop(0,'rgba(9,14,24,.52)');
  shadow.addColorStop(.47,'rgba(13,17,26,.15)');
  shadow.addColorStop(1,'rgba(13,17,26,0)');
  rect(0,0,w,h,shadow);
  return c;
}

// Из неподвижных деталей бровки собираем один меш. Локальная ось Z у людей
// направлена в поле, у трубы — вдоль отрезка. Матрицы после сборки не нужны.
export function buildTouchline(scene, stands, teams) {
  const rand=sequence(1998), pick=a=>a[Math.floor(rand()*a.length)];
  const xyz=[], rgb=[], idx=[];
  const temp=new THREE.Vector3(), rot=new THREE.Quaternion(), trans=new THREE.Vector3();
  const up=new THREE.Vector3(0,1,0), origin=new THREE.Vector3(), color=new THREE.Color();
  const setOrigin=(x,z,angle)=>{
    origin.set(x,0,z);
    rot.setFromAxisAngle(up,angle);
  };
  const vertex=(x,y,z,shade)=>{
    temp.set(x,y,z).applyQuaternion(rot).add(origin);
    xyz.push(temp.x,temp.y,temp.z);
    rgb.push(color.r*shade,color.g*shade,color.b*shade);
    return xyz.length/3-1;
  };
  function block(x,y,z,w,h,d,col) {
    color.set(col);
    const i=xyz.length/3;
    for(const b of [-1,1]) for(const c of [-1,1]) for(const a of [-1,1]) {
      vertex(x+a*w/2, y+b*h/2, z+c*d/2, .80+b*.15+c*.06-a*.07);
    }
    for(const k of [0,1,3,0,3,2, 6,7,5,6,5,4, 0,2,6,0,6,4,
      3,1,5,3,5,7, 2,3,7,2,7,6, 1,0,4,1,4,5]) idx.push(i+k);
  }
  const axis=new THREE.Vector3(), q=new THREE.Quaternion(), norm=new THREE.Vector3();
  function tube(a,b,ra,rb,col,n=6) {
    color.set(col);
    axis.fromArray(b).sub(trans.fromArray(a)).normalize();
    q.setFromUnitVectors(up,axis);
    const start=xyz.length/3;
    for(let k=0;k<n;k++) {
      const t=k*2*Math.PI/n;
      norm.set(Math.sin(t),0,Math.cos(t)).applyQuaternion(q);
      const shade=.78+.26*norm.y-.19*norm.x+.13*norm.z;
      vertex(a[0]+norm.x*ra,a[1]+norm.y*ra,a[2]+norm.z*ra,shade*.93);
      vertex(b[0]+norm.x*rb,b[1]+norm.y*rb,b[2]+norm.z*rb,shade);
      const i=start+k*2, j=start+((k+1)%n)*2;
      idx.push(i,j,i+1,i+1,j,j+1);
      if(k>0 && k<n-1) idx.push(start,j,i,start+1,i+1,j+1);
    }
  }
  const ink='#262a33', metal='#bfc3c5';
  const crew=scene.userData.press=[];
  function press(x,z,tv=false,staff=false) {
    setOrigin(x,z,Math.atan2(-x*.38,-z)+.42*(rand()-.5));
    const face=pick(skin), vest=staff?'#e19336':pick(['#3f775f','#505870','#2b6e79','#ede3ca']);
    const shirt=pick(['#d6d7d6','#b8c8d0','#1e2737','#ece3d8']);
    const kneel=!staff && !tv && rand()<.44;
    const eye=staff?1.64:tv?1.72:kneel?1.06+rand()*.15:1.42+rand()*.25;
    const hip=eye-.72;
    crew.push({x,z,eye});
    for(const side of [-1,1]) {
      const u=.125*side, step=(side===1 ? .12 : -.08);
      const low=kneel && side<0;
      const knee=[u*1.4, low ? .096 : hip*.52+(kneel ? .14 : 0), low ? .064 : .15+step];
      const heel=low?-.34:step;
      tube([u,hip,0],knee,.109,.087,ink);
      tube(knee,[u*1.5,.09,heel],.081,.07,'#383a41');
      block(u*1.5,.06,heel+(low?-.06:.07),.14,.12,.28,ink);
    }
    tube([0,hip,0],[0,eye-.19,.08],.208,.246,vest,8);
    tube([0,hip+.2,.025],[0,hip+.25,.031],.229,.23,staff?'#efebbe':'#a1aeb6',8);
    tube([0,eye-.2,.09],[0,eye+.05,.115],.084,.127,face,8);
    tube([0,eye+.026,.115],[0,eye+.123,.115],.129,.104,ink,8);
    if(rand()>.54) block(0,eye+.065,.243,.235,.024,.115,ink);
    for(const side of [-1,1]){
      const u=side*.199;
      const elbow=[u*1.44,eye-(staff ? .48 : .39),staff ? .1 : .21];
      tube([u,eye-.22,.075],elbow,.086,.068,shirt);
      tube(elbow,staff?[u,hip,.12]:[u*.46,eye-.092,.35-side*.102],.068,.048,face);
    }
    if(staff) return;
    if(tv) {
      for(let j=0;j<3;j++) tube([.17,eye-.22,.37],[.17+.53*Math.cos(2.09*j),.01,.37+.53*Math.sin(2.09*j)],.034,.023,metal);
      block(.17,eye-.064,.37,.37,.36,.67,'#3a3b42');
      block(.17,eye-.064,.74,.33,.29,.22,ink);
      block(.17,eye+.151,.20,.12,.08,.14,'#cb4b35');
      tube([.17,eye-.066,.82],[.17,eye-.066,.861],.119,.126,'#101722',10);
    } else {
      block(0,eye-.048,.29,.235,.17,.125,ink);
      tube([0,eye-.053,.29],[0,eye-.071,.59],.073,.097,rand()>.42?'#e1ddcc':ink);
      tube([0,eye-.065,.473],[0,eye-.068,.50],.098,.10,ink);
      tube([0,eye-.071,.56],[0,eye-.074,.68],.101,.106,'#131c26');
      tube([0,eye-.071,.674],[0,eye-.074,.684],.073,.075,'#283d53');
      if(!kneel) tube([0,eye-.11,.45],[0,.01,.48],.015,.012,ink,5);
    }
    if(!tv && rand()<.47) return;
    block(-.41,.132,.06,.34,.28,.47,'#3c4147');
    block(-.41,.212,.06,.349,.03,.48,metal);
  }

  const F=CONFIG.field, B=CONFIG.boards;
  const sx=F.length/2+B.marginX, sz=F.width/2+B.marginZ;
  for(const side of [-1,1]) {
    for(const x of [-51,-39,-22,-13,2,17,29,38,48]) {
      const z=side*(sz+1.3+rand()*.93);
      press(x,z,x===2||x===-39,x===-22||x===29);
      if (x===-51||x===48) press(x+1.51,z);
    }
    for(const z of [-29,-21,-14,-12,-9,10,13,16,27]) {
      press(side*(sx+1.8+rand()*.7),z,z===-14,z===27||z===-29);
    }
    // Фотографы у углов и за линией ворот сидят перед рекламными
    // щитами, оператор на треноге остаётся за бортом.
    for(const x of [-45,-30,24,41,43]) press(x,side*(sz-.68));
    for(const z of [-22,-10,9,11,21]) press(side*(sx-.82),z);
  }

  // Низ чаши. Реальная передняя стена отделяет толпу от дорожек.
  for(const s of stands) {
    const yaw=s.rotation.y, width=s.geometry.parameters.width;
    const dist=CONFIG.atmosphere.stands.height*.5*Math.sin(-s.rotation.x)+.42;
    setOrigin(s.position.x+Math.sin(yaw)*dist,s.position.z+Math.cos(yaw)*dist,yaw);
    const len=width-CONFIG.atmosphere.stands.seamOverlap+.44;
    block(0,.63,0,len,1.32,.20,'#c4c3bf');
    block(0,1.27,.09,len,.085,.29,'#e1e1d9');
    block(0,1.19,-.21,len,.58,.07,'#414853');
    block(0,.095,.107,len,.19,.04,'#727988');
    block(0,1.97,.04,len,.066,.065,'#a2a8af');
    block(0,1.61,.04,len,.047,.043,'#a2a8af');
    for(let i=0;i<len;i+=2.4) block(i-len/2,1.61,.04,.049,.79,.045,'#90979d');
  }

  // Болельщики держат флаги в разных рядах. Древко остаётся на месте,
  // свободный край подхватывает порыв позже середины полотна.
  const cloth=[], fold=sequence(838);
  for(const s of stands) {
    const front=s.geometry.parameters.width-CONFIG.atmosphere.stands.seamOverlap;
    const count=front>40 ? 5 : fold()<.74?1:2;
    for(let j=0;j<count;j++) {
      const base=s.localToWorld(new THREE.Vector3(
        front*((j+.3+fold()*.4)/count-.5),-5.2+fold()*8.7,.35));
      const yaw=s.rotation.y+(fold()-.5)*1.08;
      setOrigin(base.x,base.z,yaw);
      const h=.75+fold()*.72, width=h*(1.55+fold()*.46), y=base.y+.48;
      const phase=1+fold()*6, primary=teams?.[base.x<0 ? 0 : 1]?.colors?.primary || '#dddbd4';
      tube([0,base.y-.21,0],[0,y+h+.04,0],.023,.016,'#c4bca7',4);
      const stripes=fold()<.54 ? [primary,'#f3efe6',primary] : ['#eee9de',primary];
      for(let k=0;k<stripes.length;k++) {
        color.set(stripes[k]);
        for(let col=0;col<=14;col++) for(let row=0;row<2;row++) {
          const u=col/14, v=(k+row)/stripes.length;
          const i=vertex(u*width,y+v*h,0,.69+v*.15);
          cloth.push([i,u,v,yaw,phase]);
          if(col && row) idx.push(i-3,i-2,i-1,i-1,i-2,i);
        }
      }
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  const flags=new THREE.BufferAttribute(new Float32Array(4*xyz.length/3),4);
  for(const [i,u,v,yaw,phase] of cloth) flags.setXYZW(i,u,v,yaw,phase);
  geometry.setAttribute('flag',flags);
  geometry.setIndex(idx);
  const mat=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  mat.userData.time=scene.userData.flagTime={value:0};
  mat.onBeforeCompile=flagShader;
  const stand=new THREE.Mesh(geometry,mat);
  stand.name='Touchline';
  scene.add(stand);
}

function flagShader(shader) {
  surfaceLight(shader,'crew');
  shader.uniforms.uFlagTime=this.userData.time;
  shader.vertexShader='uniform float uFlagTime; attribute vec4 flag;\n'+shader.vertexShader
    .replace('#include <begin_vertex>',/* glsl */`
      #include <begin_vertex>
      if(flag.w>0.) {
        float u=flag.x, v=flag.y;
        float beat=uFlagTime*(2.3+flag.w*.15)+flag.w;
        float wave=beat-6.5*u+v*.76;
        vec2 normalDir=vec2(sin(flag.z),cos(flag.z));
        transformed.xz+=normalDir*u*(.21*sin(wave)+.27*sin(beat*.69)+.063*sin(wave*2.1));
        transformed.y+=u*(.13*sin(wave-1.)+.08*cos(beat)-.14);
        vColor.rgb*=.91+u*(.32*cos(wave)+.13*cos(wave*2.1));
      }`);
}
