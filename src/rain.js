// Капли живут в координатах стадиона. Объём переезжает с камерой
// только целыми ячейками за краем видимости. При панораме нет «стекла»
// перед объективом. Для сухого матча геометрия не создаётся.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { sequence } from './match-random.js';
import { sunRig } from './canopy.js';
import { surfaceAt } from './wet-grass.js';
import { splashSound } from './sfx.js';

const W=CONFIG.weather, S=W.splash;
const vertex=/* glsl */`
  attribute vec4 drop;
  uniform vec2 center, wind, size, closeCenter;
  uniform float seconds, height, uFlood;
  uniform sampler2D uCanopy;
  uniform vec2 uCanopyScale;
  varying vec2 vLocal;
  varying float vAlpha;
  void main(){
    vLocal=position.xy;
    bool closeUp=drop.w>1.;
    float seed=fract(drop.w);
    vec2 extent=closeUp ? vec2(10.,6.) : size;
    vec2 origin=closeUp ? closeCenter : center;
    float speed=9.+5.5*seed;
    float phase=seconds*speed/extent.y+drop.z;
    float t=fract(phase), y=(1.-t)*extent.y;
    vec2 drift=wind*(t*extent.y/speed)*(1.+.12*sin(seconds*.75+drop.z*2.));
    vec2 p=(drop.xy+floor(phase)*vec2(.6432,.3943))*extent.x+drift;
    vec2 delta=mod(p-origin+extent.x*.5,extent.x)-extent.x*.5;
    vec2 xz=delta+origin;
    vec4 view=viewMatrix*vec4(xz.x,y,xz.y,1.);
    float depth=-view.z;
    float fade=(1.-smoothstep(.38,.5,max(abs(delta.x),abs(delta.y))/extent.x)) *
      (closeUp ? smoothstep(.48,1.45,depth)*(1.-smoothstep(4.,8.,depth))*.63
               : smoothstep(.85,4.8,depth)*(1.-smoothstep(32.,63.,depth)));
    if(fade<.001){
      vAlpha=0.;
      gl_Position=vec4(2.,2.,2.,1.);
      return;
    }
    // Дождь за кромкой навеса остаётся снаружи стадиона.
    float open=texture2D(uCanopy,.5+xz*uCanopyScale).r;
    float pixel=2.*depth/(height*projectionMatrix[1][1]);
    vec3 motion=mat3(viewMatrix)*vec3(wind.x,-speed,wind.y);
    vec2 flow=motion.xy+view.xy*(motion.z/depth);
    vec2 axis=flow/max(.01,length(flow));
    float len=clamp(length(flow)*(.007+.004*seed),pixel*1.5,15.*pixel);
    float w=clamp(.0046,pixel*.82,pixel*1.28);
    view.xy+=axis*len*vLocal.y+vec2(-axis.y,axis.x)*w*vLocal.x;
    vAlpha=fade*open*mix(.318,.255,uFlood)*(.5+.85*seed)*
      smoothstep(0.,.08,y)*(1.-smoothstep(.90,1.,y/extent.y));
    gl_Position=projectionMatrix*view;
  }
`;
const fragment=/* glsl */`
  varying vec2 vLocal;
  varying float vAlpha;
  void main(){
    float w=1.-abs(vLocal.x);
    float k=(1.-vLocal.y*vLocal.y)*(.91+.33*vLocal.y);
    gl_FragColor=vec4(.65,.79,1.,vAlpha*w*k);
  }
`;

// В кольце на каждый след всего восемь чисел, в том числе время рождения.
// Каждая капля получает собственную баллистическую дугу от одной точки.
const sprayVertex=/* glsl */`
  attribute vec4 origin, motion;
  uniform float clock, height;
  varying vec2 vLocal;
  varying float vAlpha;
  float rand(float a){return fract(sin(a*11.873)*1384.16);}
  void main(){
    vLocal=position.xy;
    float age=clock-origin.z;
    vAlpha=0.;
    if(age<0. || age>.61){gl_Position=vec4(2.,2.,2.,1.);return;}
    float seed=dot(origin.xy,vec2(31.5,21.4))+position.z*12.23;
    float k=origin.w, f=rand(seed), g=rand(seed+2.);
    float t=age-f*.034;
    vec2 dir=motion.xy, side=vec2(-dir.y,dir.x);
    float up=(.32+rand(seed+1.)*2.48)*(.32+.68*k);
    float y=.025+t*(up-4.905*t);
    if(t<0.||y<0.||rand(seed+40.)>motion.w){gl_Position=vec4(2.,2.,2.,1.);return;}
    vec2 v=(dir*(g*3.6-.63)+side*(f-.5)*4.6)*(.42+.68*k);
    vec2 p=origin.xy+v*t+side*motion.z*(g-.5);
    vec4 view=viewMatrix*vec4(p.x,y,p.y,1.);
    float pixel=max(.0001,-2.*view.z/(height*projectionMatrix[1][1]));
    float w=clamp(.004+.013*g*k,pixel*.71,.026);
    vec2 delta=(mat3(viewMatrix)*vec3(v.x,up-9.81*t,v.y)).xy;
    vec2 axis=delta/max(.05,length(delta));
    view.xy+=w*(vec2(-axis.y,axis.x)*vLocal.x+axis*vLocal.y*(1.+1.2*k));
    vAlpha=(.28+.42*g)*(.46+.54*k)*(1.-smoothstep(.13,.53,age));
    gl_Position=projectionMatrix*view;
  }
`;
const sprayFragment=/* glsl */`
  varying vec2 vLocal;
  varying float vAlpha;
  void main(){
    float a=1.-smoothstep(.06,1.,dot(vLocal,vLocal));
    gl_FragColor=vec4(.75,.87,.98,a*vAlpha);
  }
`;

function particles(scene,name,geometry,uniforms,vertexShader,fragmentShader){
  const material=new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader,
    transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.frustumCulled=false;
  mesh.name=name;
  mesh.renderOrder=4;
  scene.add(mesh);
  return mesh;
}

export class Rain {
  constructor(scene) {
    this.scene=scene;
    this.center={value:new THREE.Vector2()};
    this.closeCenter={value:new THREE.Vector2()};
    this.seconds={value:0};
    this.height={value:720};
    this.clock={value:0};
    this.forward=new THREE.Vector3();
    this.contact=new THREE.Vector3();
    this.offset=0;
    this.surface=new THREE.Vector2();
    this.kits=new Set();
    this.reset();
  }

  build() {
    const rand=sequence(846736);
    const rain=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2,2));
    const drops=new Float32Array((W.drops+W.close)*4);
    for(let i=0;i<drops.length;i++) drops[i]=rand();
    for(let i=W.drops*4+3;i<drops.length;i+=4) drops[i]+=2;
    rain.setAttribute('drop',new THREE.InstancedBufferAttribute(drops,4));
    this.rain=particles(this.scene,'Rain',rain,{
      ...sunRig,center:this.center,closeCenter:this.closeCenter,height:this.height,seconds:this.seconds,
      size:{value:new THREE.Vector2(W.span,W.depth)},wind:{value:new THREE.Vector2(...W.wind)}
    },vertex,fragment);
    const geo=new THREE.InstancedBufferGeometry();
    const positions=[],index=[];
    for(let i=0;i<S.count;i++) {
      positions.push(-1,-1,i,1,-1,i,1,1,i,-1,1,i);
      const j=4*i;
      index.push(j,j+1,j+2,j,j+2,j+3);
    }
    geo.setIndex(index);
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    this.log=new Float32Array(S.capacity*8);
    this.legs=new Array(S.capacity);
    this.stains=new Float32Array(S.capacity);
    const attr=()=>new THREE.InstancedBufferAttribute(new Float32Array(S.visible*4),4).setUsage(THREE.DynamicDrawUsage);
    this.origin=attr();
    this.motion=attr();
    geo.setAttribute('origin',this.origin);
    geo.setAttribute('motion',this.motion);
    this.spray=particles(this.scene,'Boot spray',geo,{clock:this.clock,height:this.height},sprayVertex,sprayFragment);
    this.reset();
  }

  reset() {
    for(const mud of this.kits)mud.x=mud.y=0;
    this.kits.clear();
    this.legs?.fill(null);
    this.steps=new WeakSet();
    this.slides=new WeakMap();
    this.next=this.count=0;
    this.seq=0;
    this.lastActive=this.firstActive=-1;
    this.source=null;
    if(this.spray) this.spray.geometry.instanceCount=0;
  }

  set(wet) {
    if(wet && !this.rain) this.build();
    if(this.rain) this.rain.visible=this.spray.visible=wet;
  }

  mark(t,p,dx,dz,k,width,water=1,sound=false,mud=null,side=0) {
    const speed=Math.hypot(dx,dz);
    if(Math.abs(p.x)>59 || Math.abs(p.z)>39) return;
    const ground=surfaceAt(p,this.scene.userData.getPitchWear(),this.surface);
    const data=this.log, n=this.next*8;
    this.legs[this.next]=mud;
    if(mud){
      this.kits.add(mud);
      this.stains[this.next]=side*k*ground.y;
    }
    data[n]=p.x; data[n+1]=p.z; data[n+2]=t; data[n+3]=k;
    data[n+4]=speed>.01 ? dx/speed : 1; data[n+5]=speed>.01 ? dz/speed : 0;
    data[n+6]=width; data[n+7]=Math.min(1,water*ground.x);
    this.next=(this.next+1)%S.capacity;
    this.count=Math.min(S.capacity,this.count+1);
    if(sound) splashSound(k,p);
  }

  // Сохранённый гол может быть старше кольца матча. Берём события
  // самого фрагмента и только те ранние следы, которые ещё не смыло.
  excerpt(first,last) {
    if(!this.count)return;
    let count=0, start=0;
    for(let i=0;i<this.count;i++) {
      const n=(this.next+S.capacity-1-i)%S.capacity;
      const t=this.log[n*8+2];
      if(t>last)continue;
      if(t<first-12)break;
      start=n;
      count++;
    }
    if(!count)return;
    const log=new Float32Array(count*8), stains=new Float32Array(count), legs=[];
    for(let i=0;i<count;i++) {
      const n=(start+i)%S.capacity;
      log.set(this.log.subarray(n*8,n*8+8),i*8);
      stains[i]=this.stains[n];
      legs.push(this.legs[n]);
    }
    return {log,stains,legs,count,next:0,bytes:log.byteLength+stains.byteLength+8*count};
  }

  // Тот же журнал касаний определяет мокрые следы на обеих ногах.
  // Вычисляем их заново по времени показа, в том числе при перемотке.
  showMud(clock,source) {
    const {log,count,next,legs,stains}=source;
    const cap=legs.length;
    if(!this.kits.size)return;
    for(const mud of this.kits)mud.x=mud.y=0;
    for(let i=0;i<count;i++) {
      const n=(next+cap-1-i)%cap;
      const age=clock-log[8*n+2];
      if(age>12)break;
      const mud=legs[n];
      if(!mud || age<0)continue;
      const mark=stains[n]*(1-THREE.MathUtils.smoothstep(age,.5,12));
      if(mark>0)mud.x=Math.min(1,mud.x+mark);
      else mud.y=Math.min(1,mud.y-mark);
    }
  }

  // История на 30 секунд хранится на стороне матча. На видеокарту
  // отправляем события всего за 0,61 с до показанного кадра, даже
  // когда зритель отмотал эпизод назад или поставил его на паузу.
  showSpray(clock,source) {
    const data=source.log, cap=source.legs.length;
    let from=-1, to=-1, count=0;
    for(let i=0;i<source.count && count<S.visible;i++) {
      const n=(source.next+cap-1-i)%cap;
      const dt=clock-data[8*n+2];
      if(dt<-.0001) continue;
      if(dt>.61) break;
      if(!count) to=n;
      from=n;
      count++;
    }
    if(this.firstActive===from && this.lastActive===to) return;
    this.firstActive=from;
    this.lastActive=to;
    this.spray.geometry.instanceCount=count;
    for(let i=0;i<count;i++){
      const n=8*((from+i)%cap);
      this.origin.setXYZW(i,data[n],data[n+1],data[n+2],data[n+3]);
      this.motion.setXYZW(i,data[n+4],data[n+5],data[n+6],data[n+7]);
    }
    if(count) this.origin.needsUpdate=this.motion.needsUpdate=true;
  }

  step(m) {
    if(m.state==='intro' && this.count) this.reset();
    if(!W.wet || !this.spray) return;
    if(m.state!=='play' && m.state!=='restart') return;
    const b=m.ball, t=m.replay.elapsed, q=b.mesh.position;
    if(b.seq && b.seq!==this.seq && q.y<=CONFIG.ball.radius+.07) {
      const v=b.vel, speed=Math.hypot(v.x,v.z);
      if(speed>S.kickSpeed) this.mark(t,q,v.x,v.z,Math.min(1,speed/26),.13,1,true);
    }
    this.seq=b.seq;
    for(const p of m.allPlayers) {
      const v=p.vel, pos=p.group.position;
      if(!p.steps || pos.y>.07) continue;
      if(p.tackleT>0 && p.tackleDir) {
        if(t-(this.slides.get(p) ?? -1)>.055) {
          this.slides.set(p,t);
          this.mark(t,pos,p.tackleDir.x,p.tackleDir.z,.91,.62,1,true);
        }
        continue;
      }
      if(p.downT>0 || p.diveT>0) continue;
      const speed=v.x*v.x+v.z*v.z;
      for(const leg of p.steps.limbs) {
        if(!leg.onGrass) { this.steps.delete(leg); continue; }
        if(this.steps.has(leg)) continue;
        this.steps.add(leg);
        // Приставной шаг вратаря тоже поднимает воду. На обычной траве
        // прежний порог сохраняется, неподвижная опора повторно не срабатывает.
        if(speed<.12)continue;
        const slow=speed<S.stepSpeed*S.stepSpeed;
        const boot=leg.toe.getWorldPosition(this.contact);
        if(boot.y>.139) continue;
        if(slow && surfaceAt(boot,this.scene.userData.getPitchWear(),this.surface).x<.84)continue;
        const k=Math.min(.76,Math.sqrt(speed)*.089);
        const nearBall=(q.x-boot.x)**2+(q.z-boot.z)**2<12;
        this.mark(t,boot,-v.x,-v.z,k,.14,slow ? .18 : .54,k>.49 && nearBall,
          p.kitMesh?.material.userData.mud,leg.side);
      }
    }
  }

  bounce(m) {
    const b=m.ball;
    if(W.wet && this.spray && b.landSpeed>S.bounceSpeed && m.state==='play')
      this.mark(m.replay.elapsed,b.mesh.position,b.vel.x,b.vel.z,Math.min(.94,b.landSpeed*.11),.21,1,true);
  }

  update(camera,height,clock,coverTime,source=this) {
    if(!W.wet || !this.rain) return;
    if(coverTime!=null) this.offset=coverTime-clock;
    this.seconds.value=this.offset+clock;
    this.clock.value=clock;
    if(source!==this.source){
      this.firstActive=this.lastActive=-1;
      this.spray.geometry.instanceCount=0;
      this.source=source;
      if(source!==this)for(const mud of source.legs)if(mud)this.kits.add(mud);
    }
    this.showSpray(clock,source);
    this.showMud(clock,source);
    this.height.value=height;
    const d=camera.getWorldDirection(this.forward), p=camera.position;
    this.rain.geometry.instanceCount=p.y<6 ? W.drops+W.close : height<600 ? W.lightDrops : W.drops;
    this.center.value.set(p.x+d.x*15,p.z+d.z*15);
    this.closeCenter.value.set(p.x+d.x*3.1,p.z+d.z*3.1);
  }
}
