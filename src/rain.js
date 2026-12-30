// Дождь над полем живёт в координатах стадиона. Объём переезжает с камерой
// только целыми ячейками за краем видимости. Капля на защитном стекле
// рисуется отдельно в ТВ-проходе. Для сухого матча геометрия не создаётся.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { sequence } from './match-random.js';
import { sunRig } from './canopy.js';
import { KitDirt } from './kit-dirt.js';
import { FOOT, LAND } from './pitch-damage.js';
import { surfaceAt } from './puddles.js';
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
    // Длина штриха ограничена 15 пикселями, полуширина — 1,28.
    // С запасом отсекаем только целые капли за кадром до чтения карты крыши.
    float margin=depth+34.*depth/height;
    if(fade<.001 || abs(view.y*projectionMatrix[1][1])>margin ||
       abs(view.x*projectionMatrix[0][0])>depth+34.*depth/height*projectionMatrix[0][0]/projectionMatrix[1][1]){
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
  varying float vAlpha, vGlint, vSheet;
  float rand(float a){return fract(sin(a*11.873)*1384.16);}
  void main(){
    vLocal=position.xy;
    float age=clock-origin.z;
    vAlpha=0.;vGlint=0.;vSheet=0.;
    gl_Position=vec4(2.,2.,2.,1.);
    if(age<0. || age>.61)return;
    float seed=dot(origin.xy,vec2(31.5,21.4))+position.z*12.23+fract(origin.z)*2.31;
    float k=origin.w, f=rand(seed), g=rand(seed+2.), h=rand(seed+1.);
    // У катящегося мяча в ширине записана скорость со знаком минус.
    // На ходу вода выходит двумя усами. При падении — коротким венцом.
    bool ball=motion.z<0., bow=motion.z<-1.;
    float speed=bow ? -motion.z : 0.;
    vec2 dir=motion.xy, side=vec2(-dir.y,dir.x);
    if(position.z<0.) {
      if(age>.216 || motion.w<.45 || motion.z>.25 || distance(origin.xy,cameraPosition.xz)>10.)return;
      float bank=position.z<-1. ? -1. : 1., a=position.x, top=position.y;
      float noise=rand(dot(origin.xy,vec2(13.,7.21))+bank*51.+a*27.);
      float launch=bow ? min(age,.056*a-.018) : .0;
      float t=age-launch;
      float power=k*(.56+.52*motion.w);
      float slope=bow ? .44+.56*power : .57+.74*power;
      float y=max(0.,.004+t*(slope-6.5*t))*(.78+.22*noise)*top;
      vec2 p=origin.xy;
      if(bow) {
        p+=dir*(.068+speed*(launch+.41*t));
        p+=side*bank*(.048+t*(.73+.51*k)+top*(.02+.43*t)*(.45+.82*noise));
      } else {
        float angle=a*(ball?3.14159:2.02)+.026*noise;
        vec2 radial=dir*cos(angle)+side*bank*sin(angle);
        p+=radial*((ball?.078:.047)+(.57+.45*power+.13*noise)*t+top*(.014+.49*t)*(.44+.91*noise));
        p+=dir*t*(ball?.96:.67);
      }
      vLocal=vec2(a,top);
      vSheet=1.+fract(dot(origin.xy,vec2(5.2,9.1))+.12*bank);
      vGlint=noise;
      vAlpha=power*(.49+.24*noise)*smoothstep(0.,.018,t)*
        (1.-smoothstep(bow?.046:.058,bow?.139:.19,t));
      gl_Position=projectionMatrix*viewMatrix*vec4(p.x,y+.004,p.y,1.);
      return;
    }
    float delay=bow ? rand(seed+9.)*.046-.013 : f*.027;
    float t=age-delay;
    if(t<0. || rand(seed+40.)>motion.w)return;
    float up=(.36+h*2.19)*(.36+.67*k);
    if(bow)up=(.43+1.93*h)*(.37+.75*k);
    float y=.012+t*(up-4.905*t);
    if(y<0.)return;
    vec2 start=side*motion.z*(g-.5);
    vec2 v=(dir*(g*3.65-.81)+side*(f-.5)*4.8)*(.36+.67*k);
    if(bow) {
      vec2 jet=side*(mod(position.z,2.)<1. ? -1. : 1.);
      start=jet*(.038+.05*f)+dir*(.064+speed*delay);
      v=dir*(.25+.45*g)*speed+jet*(.53+f*2.29)*(.28+.9*k);
    } else if(ball) {
      vec2 radial=vec2(cos(6.2831853*f),sin(6.2831853*f));
      start=.089*radial;
      v=(radial*(.91+g*2.57)+dir*.67)*(.43+.66*k);
    }
    vec2 p=origin.xy+v*t*(1.-.74*t)+start;
    vec4 view=viewMatrix*vec4(p.x,y,p.y,1.);
    float depth=-view.z;
    if(position.z>16. && (depth>13. || motion.w<.34))return;
    float pixel=max(.0001,2.*depth/(height*projectionMatrix[1][1]));
    float grain=rand(seed+4.);
    float width=(.001+.00314*grain*grain)*(.63+.67*k);
    float w=min(.022,max(width,pixel*.73));
    // Капли вытягиваются вдоль короткого пути за выдержку кадра.
    vec2 delta=(mat3(viewMatrix)*vec3(v.x,up-9.81*t,v.y)).xy;
    float len=max(.03,length(delta));
    vec2 axis=delta/len;
    float trail=min(.019,len*(.00083+.00124*grain));
    view.xy+=w*vec2(-axis.y,axis.x)*vLocal.x+axis*vLocal.y*(w+trail);
    vGlint=rand(seed+17.);
    vAlpha=(.39+.45*grain)*(.63+.41*k)*(1.-smoothstep(.09,.48,age))*
      min(1.,.46+width/pixel);
    gl_Position=projectionMatrix*view;
  }
`;
const sprayFragment=/* glsl */`
  uniform sampler2D uCloudMap;
  varying vec2 vLocal;
  varying float vAlpha, vGlint, vSheet;
  void main(){
    if(vSheet>.5) {
      // Разрывы между струйками, тёмное основание и редкие светлые блики.
      vec2 p=vec2(vLocal.x*5.21,vLocal.y*.82)+vSheet;
      float edge=texture2D(uCloudMap,p).r;
      float fleck=texture2D(uCloudMap,p*vec2(2.83,2.28)+edge*.18).r;
      float crest=texture2D(uCloudMap,vec2(vLocal.x*4.5+.16*edge,vSheet)).r;
      float height=.13+.51*crest+.24*edge+.15*fleck;
      float wash=1.-smoothstep(height-.095,height+.025,vLocal.y);
      float film=smoothstep(.33,.72,.44*edge+.56*fleck+.11*vGlint-.19*vLocal.y);
      float sun=smoothstep(.46,.87,.3*edge+.7*fleck+.24*vLocal.y);
      vec3 water=mix(vec3(.039,.052,.061),vec3(.48,.62,.73),sun);
      gl_FragColor=vec4(water,vAlpha*film*wash*(.29+.32*sun)*(.47+.49*vGlint));
      return;
    }
    float r=dot(vLocal,vLocal);
    float a=1.-smoothstep(.16,1.,r);
    float flash=smoothstep(.36,.91,vGlint+.60*vLocal.y+.24*r);
    vec3 water=mix(vec3(.052,.072,.09),vec3(.72,.85,.96),flash);
    gl_FragColor=vec4(water,a*vAlpha);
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

// Вода с кромки крыши. Капля отрывается и разгоняется, поэтому рисунок
// струи растягивается к земле. Рисуем его по времени падения, а не по высоте.
const dripVertex=/* glsl */`
  attribute vec4 spout;          // место на кромке, её высота, сила
  attribute vec2 away;           // куда от поля смотрит кромка
  uniform vec2 wind;
  uniform float height;
  varying vec2 vAt;
  varying float vPower,vSeed;
  void main(){
    float drop=(1.-position.y)*.5, t=sqrt(2.*spout.y*drop/9.81);
    vec3 p=vec3(spout.x,spout.y*(1.-drop),spout.z);
    p.xz+=wind*.11*t*t;
    vec4 v=viewMatrix*vec4(p,1.);
    float pixel=-2.*v.z/(height*projectionMatrix[1][1]);
    float w=mix(.018,.075,drop)*(.55+.9*spout.w), seen=max(w,pixel*.8);
    v.x+=position.x*seen;
    vAt=vec2(position.x,t);
    vSeed=fract(spout.x*7.13+spout.z*3.71);
    // Телекамера стоит под своим навесом. Струи с его кромки повисли бы
    // перед объективом, поэтому их не показываем.
    float inside=dot(away,spout.xz-cameraPosition.xz);
    vPower=(.35+.65*spout.w)*min(1.,1.6*w/seen)*exp(.0065*v.z)*smoothstep(1.,6.,inside);
    gl_Position=projectionMatrix*v;
  }
`;
const dripFragment=/* glsl */`
  uniform float seconds,uFlood;
  varying vec2 vAt;
  varying float vPower,vSeed;
  float hash(float n){return fract(sin(n*12.989)*43758.55);}
  float noise(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(i),hash(i+1.),f);}
  void main(){
    float phase=vAt.y-seconds+vSeed*57.;
    float flow=.62*noise(phase*14.)+.38*noise(phase*41.);
    // Наверху сплошная нить, ниже её рвёт воздух.
    float torn=mix(.75+.25*flow,smoothstep(.36,.72,flow),smoothstep(.12,.8,vAt.y));
    float gust=.45+.55*noise(phase*1.7+9.);
    float a=torn*gust*(1.-vAt.x*vAt.x)*vPower;
    if(a<.006)discard;
    gl_FragColor=vec4(mix(vec3(.60,.67,.73),vec3(.78,.88,1.),uFlood),a*mix(.50,.62,uFlood));
  }
`;

export class Rain {
  constructor(scene,damage) {
    this.damage=damage;
    this.scene=scene;
    this.center={value:new THREE.Vector2()};
    this.closeCenter={value:new THREE.Vector2()};
    this.seconds={value:0};
    this.height={value:720};
    this.clock={value:0};
    this.forward=new THREE.Vector3();
    this.contact=new THREE.Vector3();
    this.hipPoint=new THREE.Vector3();
    this.offset=0;
    this.surface=new THREE.Vector3();
    this.dirt=new KitDirt();
    this.axis=new THREE.Vector3();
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
    // Две ленты на передней кромке выбитой воды идут в том же вызове,
    // что и капли. Отрицательный индекс отличает их от летящих частиц.
    for(let side=1;side<=2;side++) {
      for(let i=0;i<=34;i++) {
        const j=positions.length/3;
        positions.push(i/34,0,-side,i/34,1,-side);
        if(i>0)index.push(j-2,j-1,j,j,j-1,j+1);
      }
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
    this.spray=particles(this.scene,'Boot spray',geo,{clock:this.clock,height:this.height,uCloudMap:sunRig.uCloudMap},sprayVertex,sprayFragment);
    this.reset();
  }

  // Струи расставляем по кромке показанной крыши. У стыка ферм стоит
  // водосток, там поток сильнее, между ними редкие нити.
  spouts(plan) {
    this.plan=plan;
    const rand=sequence(90417), at=[], away=[];
    for(let i=0;i<plan.length;i++) {
      const a=plan[i],b=plan[(i+1)%plan.length];
      if(a.end || !a.covered)continue;
      const len=Math.hypot(b.x-a.x,b.z-a.z);
      for(let s=0;s<len;s+=.7+1.5*rand()) {
        const k=s/len, drain=s<.5;
        if(!drain && rand()<.42)continue;
        at.push(a.x+(b.x-a.x)*k,a.y+(b.y-a.y)*k-.24,a.z+(b.z-a.z)*k,drain?1:.12+.5*rand()**2);
        away.push(a.dx,a.dz);
      }
    }
    const geo=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2,2,1,7));
    geo.setAttribute('spout',new THREE.InstancedBufferAttribute(new Float32Array(at),4));
    geo.setAttribute('away',new THREE.InstancedBufferAttribute(new Float32Array(away),2));
    geo.instanceCount=at.length/4;
    if(this.drips) {
      this.drips.geometry.dispose();
      this.drips.geometry=geo;
    } else this.drips=particles(this.scene,'Roof water',geo,{...sunRig,seconds:this.seconds,height:this.height,
      wind:{value:new THREE.Vector2(...W.wind)}},dripVertex,dripFragment);
  }

  reset() {
    for(const mud of this.kits)mud.x=mud.y=0;
    this.kits.clear();
    this.legs?.fill(null);
    this.steps=new WeakSet();
    this.skids=new WeakSet();
    this.slides=new WeakMap();
    this.pressure=new WeakMap();
    this.dirt.reset();
    this.lensStart=null;
    this.lastJet=-1;
    this.jetX=this.jetZ=0;
    this.next=this.count=0;
    this.seq=0;
    this.lastActive=this.firstActive=-1;
    this.source=null;
    if(this.spray) this.spray.geometry.instanceCount=0;
  }

  set(wet) {
    if(!wet)this.lensStart=null;
    if(wet && !this.rain) this.build();
    if(this.rain) this.rain.visible=this.spray.visible=wet;
    if(this.drips) this.drips.visible=wet;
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
    const dirt=this.dirt.excerpt(first,last);
    let count=0, start=0;
    for(let i=0;i<this.count;i++) {
      const n=(this.next+S.capacity-1-i)%S.capacity;
      const t=this.log[n*8+2];
      if(t>last)continue;
      if(t<first-12)break;
      start=n;
      count++;
    }
    if(!count && !dirt)return;
    const log=new Float32Array(count*8), stains=new Float32Array(count), legs=[];
    for(let i=0;i<count;i++) {
      const n=(start+i)%S.capacity;
      log.set(this.log.subarray(n*8,n*8+8),i*8);
      stains[i]=this.stains[n];
      legs.push(this.legs[n]);
    }
    return {log,stains,legs,count,next:0,dirt,bytes:log.byteLength+stains.byteLength+8*count+(dirt?.bytes??0)};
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

  // При падении след остаётся на том боку, который действительно лежал
  // на газоне. Считаем прирост прижима и путь скольжения по траве.
  contactDirt(p,t,target,wear) {
    const hips=p._hips, chest=p.steps.chest;
    if(!target || !hips || !chest)return;
    const hip=1-THREE.MathUtils.smoothstep(hips.getWorldPosition(this.hipPoint).y,.23,.55);
    const torso=1-THREE.MathUtils.smoothstep(chest.getWorldPosition(this.contact).y,.32,.56);
    if(hip+torso===0)return;
    let state=this.pressure.get(p);
    const {x,z}=p.group.position;
    if(!state) {
      state={hip:0,torso:0,x,z,splashed:false};
      this.pressure.set(p,state);
    }
    const travel=Math.hypot(state.x-x,state.z-z);
    const drag=travel>.28 ? Math.min(.4,.36*travel) : 0;
    if(drag>0){state.x=x; state.z=z;}
    const lower=Math.max(0,hip-state.hip)+drag*hip;
    const upper=Math.max(0,torso-state.torso)+drag*torso;
    if(!(lower>0 || upper>0))return;
    state.hip=Math.max(state.hip,hip);
    state.torso=Math.max(state.torso,torso);
    const a=this.axis, ground=surfaceAt(this.hipPoint,wear,this.surface);
    const hipDepth=ground.z*hip,soil=ground.y;
    surfaceAt(this.contact,wear,this.surface);
    const chestDepth=ground.z*torso, wetSoil=Math.max(soil,ground.y);
    // У подката уже есть след вдоль пути. После броска выбираем одну
    // точку входа в воду под корпусом, чтобы при подъёме не было второго удара.
    if(!state.splashed && !p.slideRecover && !p.tackleT && Math.max(hipDepth,chestDepth)>.26) {
      state.splashed=true;
      const point=hipDepth>chestDepth?this.hipPoint:this.contact;
      this.mark(t,point,p.vel.x,p.vel.z,.77,.24,.88,true);
    }
    if(!state.landed && !p.slideRecover && !p.tackleT && Math.max(hip,torso)>.58) {
      state.landed=true;
      const hit=hip>torso?this.hipPoint:this.contact;
      this.damage.cut(t,hit.x,hit.z,p.vel.x,p.vel.z,p.isKeeper ? .93 : .65,LAND);
    }
    this.dirt.slide(target,t,
      -a.set(1,0,0).transformDirection(hips.matrixWorld).y,
      -a.set(0,0,1).transformDirection(hips.matrixWorld).y,
      -a.set(1,0,0).transformDirection(chest.matrixWorld).y,
      -a.set(0,0,1).transformDirection(chest.matrixWorld).y,
      wetSoil,lower,upper);
  }

  step(m) {
    if(m.state==='intro' && (this.count || this.dirt.rows.size || this.lensStart!==null)) this.reset();
    if(!W.wet || !this.spray) return;
    // На перебивке после свистка пострадавший ещё катится. Перемотка только читает журнал.
    if(m.replay.playing || (m.inCut && !m.restart?.recovery) || (m.state!=='play' && m.state!=='restart')) return;
    this.lensStart??=m.replay.elapsed;
    const b=m.ball, t=m.replay.elapsed, q=b.mesh.position, wear=this.scene.userData.getPitchWear();
    if(b.seq && b.seq!==this.seq && q.y<=CONFIG.ball.radius+.07) {
      const v=b.vel, speed=Math.hypot(v.x,v.z);
      if(speed>S.kickSpeed && (v.y>0 || surfaceAt(q,wear,this.surface).z<.06)) this.mark(t,q,v.x,v.z,Math.min(1,speed/26),.13,1,true);
    }
    this.seq=b.seq;
    for(const p of m.allPlayers) {
      const v=p.vel, pos=p.group.position;
      if(!p.steps)continue;
      const kit=p.kitMesh?.material.userData;
      if(p.tackleT>0 || p.downT>0 || p.diveT>0 || p.slideRecover)
        this.contactDirt(p,t,kit?.stains,wear);
      else this.pressure.delete(p);
      if(pos.y>.07) continue;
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
        if(!p.isKeeper) {
          if(!leg.onGrass) { this.steps.delete(leg); continue; }
          const slip=p.slip;
          if(slip && slip.side===leg.side && slip.age>=.05 && slip.age<=W.slip.skid && !this.skids.has(slip)){
            const boot=leg.toe.getWorldPosition(this.contact);
            if(boot.y<.115) {
              this.skids.add(slip);
              this.damage.cut(t,boot.x,boot.z,-slip.dx,-slip.dz,slip.strength,FOOT);
              this.mark(t,boot,-slip.dx,-slip.dz,.79*slip.strength,.23,.94,false,kit?.mud,leg.side);
              this.steps.add(leg);
            }
          }
          if(this.steps.has(leg))continue;
        }
        // Приставной шаг вратаря тоже поднимает воду. На обычной траве
        // прежний порог сохраняется, неподвижная опора повторно не срабатывает.
        if(speed<.12){this.steps.add(leg);continue;}
        const slow=speed<S.stepSpeed*S.stepSpeed;
        const boot=leg.toe.getWorldPosition(this.contact);
        if(p.isKeeper) {
          if(!this.damage.plant(leg,t,boot.y))continue;
        } else {
          if(boot.y>.139)continue;
          this.steps.add(leg);
        }
        const ground=surfaceAt(boot,wear,this.surface), run=Math.sqrt(speed);
        // Влага, вырванный пучок и след на форме относятся к одной опоре.
        const balance=p.steps.balance;
        const turn=balance ? Math.abs(balance.cut)+Math.abs(balance.pivot)*.5+
          Math.max(0,-balance.push)*.62 : .25;
        this.damage.foot(t,boot.x,boot.z,v.x,v.z,ground,turn,p.isKeeper);
        this.dirt.step(kit?.stains,t,leg.side,run/7.6,ground.y);
        if(slow && ground.x<.84)continue;
        const k=Math.min(.78,run*(.071+.025*ground.z));
        const nearBall=(q.x-boot.x)**2+(q.z-boot.z)**2<12;
        this.mark(t,boot,-v.x,-v.z,k,.14,slow ? .18 : .36+.45*ground.z,
          k>.49 && nearBall,kit?.mud,leg.side);
      }
    }
  }

  bounce(m) {
    if(!W.wet || !this.spray || m.state!=='play')return;
    const b=m.ball, t=m.replay.elapsed, hit=b.waterHit, v=b.vel;
    const depth=hit?.depth??0, speed=Math.hypot(v.x,v.z);
    if(b.landSpeed>1.2 && depth>.04) {
      this.mark(t,hit,v.x,v.z,Math.min(1,.18+depth*.44+b.landSpeed*.064),-.26,
        .42+.65*depth,true);
    } else if(depth>.04 && speed>1.4) {
      const entry=this.lastJet<0;
      // На малой скорости разводим импульсы по пройденному расстоянию.
      // У быстрого мяча ограничиваем частоту, чтобы не делать белую полосу.
      if(!entry && (t-this.lastJet<.036 ||
        (hit.x-this.jetX)**2+(hit.z-this.jetZ)**2<.22**2))return;
      const k=Math.min(1,.16+.039*speed)*(.38+.62*depth);
      this.mark(t,hit,v.x,v.z,k,-speed,.19+.79*depth,entry && speed>5);
    } else {
      this.lastJet=-1;
      if(b.landSpeed>S.bounceSpeed)
        this.mark(t,b.mesh.position,v.x,v.z,Math.min(.94,b.landSpeed*.11),.21,1,true);
      return;
    }
    this.jetX=hit.x;
    this.jetZ=hit.z;
    this.lastJet=t;
  }

  update(camera,height,clock,coverTime,source=this) {
    // После смены погоды в меню уже прилипший грунт остаётся на форме.
    if(!this.rain)return;
    this.dirt.show(clock,source===this?this.dirt:source.dirt??null);
    if(!W.wet)return;
    const plan=this.scene.userData.bowl?.plan;
    if(plan && plan!==this.plan)this.spouts(plan);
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
