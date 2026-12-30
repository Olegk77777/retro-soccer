// На срезе видна тёмная земля, сверху корни и пучки травы. Весь выброс
// летит одной группой с разными скоростями, тяжёлые кусочки подскакивают
// и остаются у борозды. Повтор вычисляет ту же траекторию по часам матча.
import * as THREE from 'three';
import { sunRig,roofGLSL } from './canopy.js';
import { STRIKE, SLIDE, LAND } from './pitch-damage.js';

const limit=32;
function clumps() {
  const positions=[],parts=[];
  let id=0;
  const tri=(a,b,c,face)=>{
    positions.push(...a,...b,...c);
    parts.push(id,face,id,face,id,face);
  };
  // Плотная сердцевина, редкие нити и отдельно мелкие крошки.
  for(;id<32;id++) {
    if(id<4) {
      const top=[],soil=[];
      const noise=j=>Math.sin(17.6*j+id*71.8);
      for(let i=0;i<7;i++) {
        const angle=i*Math.PI*2/7+.23*id;
        const rad=.79+.26*noise(i);
        const x=rad*Math.cos(angle),z=(.59+.16*noise(6*i))*rad*Math.sin(angle);
        top.push([x,.19+.14*noise(i+2),z]);
        soil.push([x*(.77+.22*noise(i+3))-.05,-.23+.18*noise(3*i),z*.92]);
      }
      const base=[-.08,-.47,.01];
      for(let i=0;i<7;i++) {
        const p=top[i],q=top[(i+1)%7],u=soil[i],v=soil[(i+1)%7];
        tri(p,q,[.1,.33,0],1);
        tri(q,p,u,0);
        tri(q,u,v,0);
        tri(v,u,base,0);
        // Верхняя часть комка держится на растянутой корневой сетке.
        const blade=[p[0]+.48+.28*noise(i+6),.97+.41*noise(i+7),p[2]-.31*noise(i+4)];
        tri(p,[p[0]*.68,.22,p[2]*.76],blade,2);
        if(i%2===0) {
          const tip=[u[0]*1.25,-.37+.22*noise(i+3),u[2]*1.54];
          tri(p,[p[0]*.91,p[1],p[2]-.069],tip,3);
          tri(u,[u[0]-.07,u[1],u[2]+.032],[tip[0]+.21,-.71+.11*noise(i),tip[2]],3);
        }
        tri([0,0,0],[p[0]*1.21,0,p[2]*1.43],[q[0]*1.21,0,q[2]*1.43],-1);
      }
    } else if(id<11) {
      tri([-.92,.0,-.31],[.26,-.48,.62],[.93,.37,-.2],id%3===1?2:0);
      tri([-.92,.0,-.31],[.93,.37,-.2],[.42,-.4,-.52],id%3===1?1:0);
    } else {
      tri([-.53,.0,-.31],[.26,-.48,.62],[.27,.42,-.08],0);
    }
  }
  const geometry=new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('piece',new THREE.Float32BufferAttribute(parts,2));
  return geometry;
}

const vertexShader=/* glsl */`
  attribute vec4 origin,contact;
  attribute vec2 piece;
  uniform float seconds;
  varying vec3 point,grit;
  varying float face,tone,fade;
  float hash(float n){return fract(sin(n)*4375.918);}
  void main(){
    float i=piece.x;
    face=piece.y;
    grit=position;
    float id=dot(origin.xy,vec2(9.317,3.071))+i*17.91;
    float a=hash(id),b=hash(id+7.),c=hash(id+2.1);
    tone=hash(id+3.7);
    float k=contact.w;
    bool kick=contact.z==${STRIKE}.;
    bool slide=contact.z==${SLIDE}. || contact.z==${LAND}.;
    float t=max(0.,seconds-origin.z-.016*b);
    vec2 dir=contact.xy,side=vec2(-dir.y,dir.x);
    float broken=step(3.5,i),crumb=step(10.5,i);
    float vy=(.86+a*1.82)*k*(kick?1.12:(slide?.76:.88))*(.86+.16*broken+.12*crumb);
    float upTime=vy/4.905;
    float hop=max(0.,t-upTime);
    float height=max(0.,t*(vy-4.905*t))+max(0.,hop*(vy*.204-4.905*hop));
    float flight=min(t,upTime);
    float travel=flight*(1.-.43*flight)+.27*min(.21,hop);
    vec2 speed=dir*((kick?1.45:.55)+b*(kick?3.64:2.62))+side*((slide?4.8:2.85)*(c-.5))*(1.+.24*crumb);
    vec2 p=origin.xy+side*(slide?.41:.11)*(a-.5)+dir*.10*(tone-.5)+speed*travel*k;
    float lay=1.-smoothstep(1.14+tone,2.17+tone,t);
    float size=mix(.012+.023*tone,.004+.012*tone,broken);
    float radius=size*(.44+.54*k)*mix(1.,.69,crumb)*lay;
    float turn=(12.+a*16.)*min(t,upTime*1.204)*(c<.5?1.:-1.);
    vec3 u=position*radius;
    float s=sin(turn),co=cos(turn);
    vec3 v=vec3(co*u.x-s*u.y,s*u.x+co*u.y,u.z);
    v.y*=1.-.51*smoothstep(.006,.12,hop);
    float yaw=tone*6.28+min(t,upTime)*(.5-b)*17.;
    vec2 drift=face<0.?u.xz:v.xz;
    drift=mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*drift;
    p+=dir*drift.x+side*drift.y;
    float y=face<0. ? .003 : height+radius*.32+v.y;
    fade=face<0.?.38*lay/(1.+height*9.):lay;
    point=vec3(p.x,y,p.y);
    gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
  }
`;
const fragmentShader=roofGLSL+/* glsl */`
  varying vec3 point,grit;
  varying float face,tone,fade;
  void main(){
    if(face<0.){gl_FragColor=vec4(.011,.015,.009,fade);return;}
    // Мокрые грани земляного среза вращаются вместе с комком.
    float pore=fract(sin(dot(floor(8.*grit),vec3(5.71,13.62,19.48)))*1243.7);
    vec3 earth=mix(vec3(.026,.016,.011),vec3(.111,.071,.039),tone)*(.52+.98*pore);
    vec3 tips=mix(vec3(.052,.13,.028),vec3(.19,.267,.083),tone);
    vec3 col=face<.5?earth:tips*(face>1.5?1.44:.84);
    if(face>2.5)col=vec3(.29,.218,.119);
    vec3 n=normalize(cross(dFdx(point),dFdy(point)));
    float sun=daylight(point);
    vec3 light=mix(vec3(.37,.48,.58),vec3(1.19,1.06,.88),sun);
    vec3 ray=normalize(vec3(uRoof.x,1.,uRoof.y));
    float side=abs(dot(n,ray));
    vec3 halfDir=normalize(ray+normalize(cameraPosition-point));
    float spec=pow(abs(dot(n,halfDir)),18.)*(.024+.16*sun);
    if(face<.5)col+=vec3(.71,.78,.85)*spec*pore;
    light=mix(light,vec3(.76,.88,.92),uFlood);
    gl_FragColor=vec4(col*light*(.59+.58*side+.26*abs(n.y)),fade);
  }
`;

export class Sod {
  constructor(scene,clock) {
    const geo=clumps();
    const buffer=this.active=new THREE.InstancedInterleavedBuffer(new Float32Array(limit*8),8)
      .setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('origin',new THREE.InterleavedBufferAttribute(buffer,4,0));
    geo.setAttribute('contact',new THREE.InterleavedBufferAttribute(buffer,4,4));
    this.mesh=new THREE.Mesh(geo,new THREE.ShaderMaterial({
      uniforms:{...sunRig,seconds:clock},vertexShader,fragmentShader,
      transparent:true,side:THREE.DoubleSide,forceSinglePass:true,
    }));
    this.mesh.name='Torn sod';
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=-3;
    scene.add(this.mesh);
    this.reset();
  }
  reset() {
    this.start=this.finish=-1;
    this.mesh.visible=false;
    this.mesh.geometry.instanceCount=0;
  }
  update(log,t,end) {
    const data=log.data;
    let start=end,n=0,finish=0;
    for(let i=end-1;i>=0 && n<limit;i--) {
      const k=i*8;
      if(data[k+2]<t-3.17)break;
      if(data[k+7]<.55)continue;
      if(!n)finish=i+1;
      start=i;
      n++;
    }
    if(!n){this.reset();return;}
    if(this.start===start && this.finish===finish)return;
    this.start=start;this.finish=finish;
    const a=this.active;
    let j=0;
    for(let i=start;i<finish;i++)if(data[i*8+7]>=.55){
      a.array.set(data.subarray(i*8,i*8+8),j);
      j+=8;
    }
    a.addUpdateRange(0,j);
    a.needsUpdate=true;
    this.mesh.geometry.instanceCount=n;
    this.mesh.visible=true;
  }
}

// Второй слой выброса: тонкие травинки и мягкое облако. Днём это сухая
// трава с пылью, на росе водяная пыль, в дождь брызги, зимой снег. Только
// облако и видно с трибуны, комья для неё слишком мелкие. Время контакта
// берём из журнала, поэтому повтор показывает тот же выброс.
const blades=14, puffs=6, crowd=40, life=1.15;
const sprayVertex=/* glsl */`
  attribute vec4 origin,contact;
  attribute float item;
  uniform float seconds,uLine,uDew;
  uniform vec3 uCloud;
  uniform vec2 uDense;
  varying vec2 vAt;
  varying vec4 vTint;            // у облака непрозрачность отрицательная
  varying vec3 vPoint;
  varying vec3 vCloud;           // рисунок клуба и его возраст
  float hash(float n){return fract(sin(n)*4375.918);}
  void main(){
    float k=contact.w, t=seconds-origin.z;
    bool kick=contact.z==${STRIKE}.;
    float id=dot(origin.xy,vec2(5.731,8.117))+item*13.37;
    float a=hash(id),b=hash(id+4.3),c=hash(id+9.1);
    vec2 dir=contact.xy,side=vec2(-dir.y,dir.x);
    vAt=position.xy;
    vTint=vec4(0.);
    vCloud=vec3(a*31.,b*17.,0.);
    vPoint=vec3(origin.x,.1,origin.y);
    gl_Position=vec4(2.,2.,2.,1.);
    if(t<0. || t>${life})return;
    // Удар выбивает траву вперёд веером, подкат раздвигает двумя струями.
    float fan=kick?(c-.5)*1.5:(c<.5?-1.:1.)*(.32+.34*a);
    vec2 way=normalize(dir+side*fan);
    if(item<${blades}.) {
      t=max(0.,t-.02*b);
      float up=(kick?1.3+2.3*k:.7+1.1*k)*(.45+.75*a);
      float y=.03+t*(up-4.905*t);
      if(y<=0. || uDense.x<=0.)return;
      float drag=(1.-exp(-2.4*t))/2.4;
      vec3 p=vec3(origin.x,y,origin.y);
      p.xz+=side*(b-.5)*(kick?.14:.5)+way*(kick?1.1+3.1*k:.9+1.6*k)*(.35+.8*b)*drag;
      vPoint=p;
      vec4 v=viewMatrix*vec4(p,1.);
      float turn=(a-.5)*26.*t+c*6.28, len=.018+.022*b;
      vec2 axis=vec2(cos(turn),sin(turn));
      float thin=max(.0042,-v.z*uLine);
      v.xy+=axis*position.y*len+vec2(-axis.y,axis.x)*position.x*thin;
      vTint=vec4(mix(vec3(.12,.22,.05),vec3(.40,.50,.20),a),
        uDense.x*min(1.,.0056/thin)*(1.-smoothstep(.5,1.,t)));
      gl_Position=projectionMatrix*v;
    } else {
      float g=t/(kick?.55:.62);
      if(g>=1.)return;
      float ease=1.-(1.-g)*(1.-g);
      vec3 p=vec3(origin.x,.05+(.10+.36*b)*ease*(kick?1.:.5)*k,origin.y);
      p.xz+=side*(a-.5)*(kick?.22:.55)+way*(.18+(kick?.85:.6)*b)*k*ease;
      vPoint=p;
      vec4 v=viewMatrix*vec4(p,1.);
      v.xy+=position.xy*mix(.10,.27+.24*a,ease);
      vCloud.z=g;
      float fade=smoothstep(0.,.07,g)*(1.-g)*(1.-g)*smoothstep(.12,.7,k);
      vTint=vec4(mix(uCloud,vec3(.66,.72,.76),uDew),-fade*(uDense.y+.12*uDew));
      gl_Position=projectionMatrix*v;
    }
  }
`;
const sprayFragment=roofGLSL+/* glsl */`
  varying vec2 vAt;
  varying vec4 vTint;
  varying vec3 vPoint;
  varying vec3 vCloud;
  float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.55);}
  float noise(vec2 p){
    vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
  }
  void main(){
    float a=abs(vTint.w);
    if(vTint.w<0.) {
      // Облако рвётся на клочья по мере того, как расходится.
      float d=max(0.,1.-dot(vAt,vAt));
      vec2 q=vAt*(2.1+1.4*vCloud.z)+vCloud.xy;
      float torn=.6*noise(q)+.4*noise(q*2.7+3.1);
      a*=d*smoothstep(.16+.34*vCloud.z,.86,torn+.42*d);
    }
    else a*=1.-.75*vAt.x*vAt.x;
    if(a<.003)discard;
    vec3 light=mix(vec3(.42,.50,.58),vec3(1.25,1.14,.95),daylight(vPoint));
    gl_FragColor=vec4(vTint.rgb*mix(light,vec3(.98,1.,1.02),uFlood),a);
  }
`;
// Цвет облака, доля травинок, плотность облака.
const clouds={dry:[.46,.46,.33,1,.32],fog:[.52,.56,.52,1,.32],rain:[.70,.76,.80,.7,.50],snow:[.93,.96,1.,.25,.75]};

export class KickSpray {
  constructor(scene,clock,dew) {
    const g=new THREE.InstancedBufferGeometry(), at=[],item=[],index=[];
    for(let i=0;i<blades+puffs;i++) {
      const n=at.length/3;
      at.push(-1,-1,0, 1,-1,0, 1,1,0, -1,1,0);
      item.push(i,i,i,i);
      index.push(n,n+1,n+2,n,n+2,n+3);
    }
    g.setIndex(index);
    g.setAttribute('position',new THREE.Float32BufferAttribute(at,3));
    g.setAttribute('item',new THREE.Float32BufferAttribute(item,1));
    this.buffer=new THREE.InstancedInterleavedBuffer(new Float32Array(crowd*8),8).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('origin',new THREE.InterleavedBufferAttribute(this.buffer,4,0));
    g.setAttribute('contact',new THREE.InterleavedBufferAttribute(this.buffer,4,4));
    this.uniforms={...sunRig,seconds:clock,uDew:dew,uLine:{value:.001},
      uCloud:{value:new THREE.Color()},uDense:{value:new THREE.Vector2()}};
    this.mesh=new THREE.Mesh(g,new THREE.ShaderMaterial({
      uniforms:this.uniforms,vertexShader:sprayVertex,fragmentShader:sprayFragment,
      transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    }));
    this.mesh.name='Kick spray';
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=4;
    this.mesh.visible=false;
    scene.add(this.mesh);
  }

  // Собираем контакты последней секунды показанного времени. Мокрое поле
  // пишет общий журнал, сухое хранит свои отметины по кругу.
  show(log,origin,motion,t,mode) {
    const a=this.buffer.array, data=log.data;
    let n=0;
    const put=(x,z,at,dx,dz,kind,k)=>{
      const i=8*n++;
      a[i]=x;a[i+1]=z;a[i+2]=at;a[i+3]=0;a[i+4]=dx;a[i+5]=dz;a[i+6]=kind;a[i+7]=k;
    };
    for(let i=log.endAt(t)-1;i>=0 && n<crowd;i--) {
      const j=i*8, kind=data[j+6];
      if(data[j+2]<t-life)break;
      if(kind===STRIKE || kind===SLIDE || kind===LAND)
        put(data[j],data[j+1],data[j+2],data[j+4],data[j+5],kind,Math.max(0,(data[j+7]-.56)/.44));
    }
    for(let i=0;i<origin.count && n<crowd;i++) {
      const j=i*4, age=t-origin.array[j+2];
      if(!(origin.array[j+3]>0) || age<0 || age>life)continue;
      put(origin.array[j],origin.array[j+1],origin.array[j+2],motion.array[j],motion.array[j+1],
        motion.array[j+3]>.1?SLIDE:STRIKE,origin.array[j+3]);
    }
    this.mesh.visible=n>0;
    if(!n)return;
    this.mesh.geometry.instanceCount=n;
    this.buffer.addUpdateRange(0,n*8);
    this.buffer.needsUpdate=true;
    const [r,g,b,blade,dense]=clouds[mode]||clouds.dry;
    this.uniforms.uCloud.value.setRGB(r,g,b);
    this.uniforms.uDense.value.set(blade,dense);
  }
  // Полуширина одного пикселя на глубине один метр. Травинка не бывает
  // тоньше, издали она вместо этого становится прозрачнее.
  lens(camera,height) { this.uniforms.uLine.value=1/(height*camera.projectionMatrix.elements[5]); }
}
