// Снег на газоне. Один слой следов на всё поле. На видеокарте собираем
// перекрывающиеся отпечатки максимумом, поэтому след не темнеет с частотой кадров.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { Snowfall } from './snowfall.js';

const F=CONFIG.field, capacity=4096, life=21;
export const trackRig={uTracks:{value:null}};
export const snowGLSL=/* glsl */`
  uniform sampler2D uTracks;
  vec3 snowOnGrass(vec3 base,vec2 p,vec4 soil,float white,float fine,float rough,float tuft,float clump) {
    vec2 map=.5+p/(2.*uPitch.xy);
    float track=texture2D(uTracks,map).r;
    float churn=smoothstep(.25,.91,soil.g)*(.49+.56*uWear);
    // Там, где играют, снег сбит: у ворот, в центре, вдоль бровок. Рисунок
    // берём у карты прежней игры, чтобы белого и зелёного было как в жизни.
    float played=smoothstep(.10,.62,texture2D(uTraffic,map).r);
    float melt=churn*.15+.15*soil.b+.08*soil.r+played*(.17+.16*uWear);
    float grain=.58*fine+.43*clump+.41*rough+.28*tuft;
    float rim=soil.a-.5;
    float ice=uWinter.x+.20-melt*1.25+.16*rim+.40*grain;
    float cleared=chalkBand(p,.105+.07*(clump+rim),rough);
    float edge=chalkBand(p,.19,rough)-cleared;
    float open=texture2D(uCanopy,.5+p*uCanopyScale).r;
    // Каблук приминает верх, но под ним остаётся уплотнённый слой.
    float pressed=smoothstep(.09,.491,ice-(.432+.115*rim)*track);
    float baseIce=smoothstep(.09,.491,ice);
    float blanket=mix(baseIce,pressed,.78-.14*smoothstep(.47,.70,ice));
    // Между плотными пятнами лежит тонкая крупа, сквозь которую видны
    // концы травы. Без неё снег похож на разбросанную бумагу.
    float powder=smoothstep(-.34,.22,ice+.55*grain-.20*track)*.62;
    blanket=max(blanket,powder)*open*(1.-.88*cleared);
    vec3 frost=vec3(.86,.885,.90)*(.93+.20*grain+.17*rim+.10*edge-.30*track);
    vec3 earth=mix(base,base*vec3(.64,.71,.71),.63*churn+.32*track);
    vec3 ground=mix(earth,frost,blanket);
    vec3 line=vec3(.72,.066,.034)*(.91+.32*fine+.34*rough);
    return mix(ground,line,max(white,chalkBand(p,.068,rough))*(.96-.14*track));
  }
`;

const stampVertex=/* glsl */`
  attribute vec4 center;
  attribute vec4 shape;
  uniform float clock;
  uniform vec2 bounds;
  varying vec2 local;
  varying float weight,stride;
  void main(){
    float age=clock-center.z;
    weight=center.w*(1.-smoothstep(2.,${life}.,age));
    if(age<-.0001||weight<=0.) {gl_Position=vec4(2.,2.,2.,1.);return;}
    local=position.xy;
    stride=shape.w;
    vec2 axis=shape.xy;
    vec2 pt=center.xy+axis*shape.z*local.x+vec2(-axis.y,axis.x)*stride*local.y;
    gl_Position=vec4(2.*pt/bounds,0.,1.);
  }
`;
const stampFragment=/* glsl */`
  varying float weight,stride;
  varying vec2 local;
  void main(){
    float r=length(local);
    if(stride>.085 && stride<.134) {
      float heel=length((local-vec2(-.52,0.))*vec2(2.42,1.39));
      float toe=length((local-vec2(.31,.02))*vec2(1.5,1.12));
      r=min(heel,toe);
    }
    gl_FragColor=vec4(weight*(1.-smoothstep(.47,1.,r)),0.,0.,1.);
  }
`;

export class Winter {
  constructor(scene,renderer) {
    this.scene=scene;
    this.renderer=renderer;
    this.toe=new THREE.Vector3();
    this.heel=new THREE.Vector3();
    this.ball=new THREE.Vector3();
    this.reset();
  }

  build() {
    this.fall=new Snowfall(this.scene);
    this.plane=new THREE.Scene();
    this.camera=new THREE.OrthographicCamera(-1,1,1,-1,0,2);
    const scale=Math.min(20,Math.floor(this.renderer.capabilities.maxTextureSize/F.length));
    this.target=new THREE.WebGLRenderTarget(scale*F.length,scale*F.width,{
      format:THREE.RedFormat,depthBuffer:false,generateMipmaps:true,
      minFilter:THREE.LinearMipmapLinearFilter,
    });
    trackRig.uTracks.value=this.target.texture;
    this.clock={value:0};
    this.clear=new THREE.Color();
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setIndex([0,1,2,0,2,3]);
    geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
    this.centers=new Float32Array(capacity*4);
    this.shapes=new Float32Array(capacity*4);
    const attr=()=>new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('center',attr());
    geometry.setAttribute('shape',attr());
    const mat=new THREE.ShaderMaterial({
      uniforms:{clock:this.clock,bounds:{value:new THREE.Vector2(F.length,F.width)}},
      vertexShader:stampVertex,fragmentShader:stampFragment,
      depthTest:false,depthWrite:false,transparent:true,
      blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,
      blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor
    });
    this.stamps=new THREE.Mesh(geometry,mat);
    this.stamps.frustumCulled=false;
    this.plane.add(this.stamps);
  }

  reset() {
    this.next=this.count=0;
    this.revision=0;
    this.steps=new WeakSet();
    this.slides=new WeakMap();
    this.rolling=false;
    this.source=null;
    this.lastTime=-Infinity;
  }

  set(enabled) {
    if(enabled && !this.fall)this.build();
    if(this.fall)this.fall.show(enabled);
    if(this.active&&!enabled){
      this.rolling=false;
      this.steps=new WeakSet();
      this.slides=new WeakMap();
    }
    this.active=enabled;
  }

  stamp(time,x,z,dx,dz,half,width,power) {
    if(Math.abs(x)>F.length*.5||Math.abs(z)>F.width*.5)return;
    const n=this.next*4, l=Math.hypot(dx,dz);
    const a=this.centers, b=this.shapes;
    a[n]=x;a[n+1]=z;a[n+2]=time;a[n+3]=power;
    b[n]=l>.0001?dx/l:1;b[n+1]=l>.0001?dz/l:0;b[n+2]=half;b[n+3]=width;
    this.next=(this.next+1)%capacity;
    this.count=Math.min(this.count+1,capacity);
    this.revision++;
  }

  // Прижим в трёх разных местах. Запоминаем касания для этого
  // падения, чтобы покачивание плеч не оставляло новые следы каждый такт.
  landing(p,t) {
    const rig=p.steps, state=this.slides.get(p.fall)??0;
    if(state===7)return;
    let printed=state;
    const hip=rig.hips.getWorldPosition(this.heel), chest=rig.chest.getWorldPosition(this.toe);
    const dx=chest.x-hip.x,dz=chest.z-hip.z;
    if(!(state&1) && hip.y<.29) {
      this.stamp(t,hip.x,hip.z,dx,dz,.32,.242,.94);
      printed|=1;
    }
    if(!(state&2) && chest.y<.31) {
      this.stamp(t,chest.x,chest.z,dx,dz,.34,.282,.88);
      printed|=2;
    }
    if(!(state&4) && p._fallPhase==='rise') {
      for(const leg of rig.limbs) {
        const knee=leg.lower.getWorldPosition(this.toe);
        if(knee.y>.147)continue;
        this.stamp(t,knee.x,knee.z,dx,dz,.189,.14,.83);
        printed|=4;
      }
    }
    if(printed!==state)this.slides.set(p.fall,printed);
  }

  step(m) {
    if(!this.active || m.replay.playing)return;
    if(m.state!=='play'&&m.state!=='restart') {this.rolling=false;return;}
    const t=m.replay.elapsed;
    // В протокол повтора входят и судьи, их бутсы касаются того же газона.
    for(const p of m.replay.players || m.allPlayers) {
      if(!p.steps||!p.group.visible||p.sentOff)continue;
      if(p.fall) {
        this.landing(p,t);
        continue;
      }
      const pos=p.group.position;
      if(p.tackleT>0||p.diveT>0 && pos.y<.12) {
        if(t-(this.slides.get(p)??-1)>.046) {
          this.stamp(t,pos.x,pos.z,p.vel.x,p.vel.z,.41,.24,.95);
          this.slides.set(p,t);
        }
        continue;
      }
      for(const leg of p.steps.limbs) {
        if(!leg.onGrass){this.steps.delete(leg);continue;}
        if(this.steps.has(leg))continue;
        const toe=leg.toe.getWorldPosition(this.toe);
        if(toe.y>.14)continue;
        const heel=leg.foot.getWorldPosition(this.heel);
        this.steps.add(leg);
        const pressure=.61+Math.min(.37,.046*Math.hypot(p.vel.x,p.vel.z));
        this.stamp(t,(heel.x+toe.x)*.5,(heel.z+toe.z)*.5,toe.x-heel.x,toe.z-heel.z,.196,.113,pressure);
      }
    }
    const p=m.ball.mesh.position, b=this.ball;
    if(p.y>CONFIG.ball.radius+.036){this.rolling=false;return;}
    if(this.rolling) {
      const x=p.x-b.x,z=p.z-b.z,d=Math.hypot(x,z);
      if(d<.095)return;
      if(d<1.2)this.stamp(t,(b.x+p.x)*.5,(b.z+p.z)*.5,x,z,.59*d+.078,.079,.73);
    }
    this.rolling=true;b.copy(p);
  }

  // Кольцо матча живёт дольше видимого следа. Вырезку для сохранённого
  // эпизода нельзя читать из кольца после того, как его перезаписали.
  excerpt(first,last) {
    if(!this.count)return;
    let n=0,start=0;
    for(let i=0;i<this.count;i++){
      const j=(this.next+capacity-1-i)%capacity,t=this.centers[j*4+2];
      if(t>last)continue;
      if(t<first-life)break;
      n++;start=j;
    }
    if(!n)return;
    const part=src=>{
      const out=new Float32Array(4*n),tail=Math.min(n,capacity-start);
      out.set(src.subarray(start*4,(start+tail)*4));
      if(tail<n)out.set(src.subarray(0,4*(n-tail)),4*tail);
      return out;
    };
    return {count:n,centers:part(this.centers),shapes:part(this.shapes),bytes:32*n};
  }

  update(camera,height,clock,cover,source=this) {
    if(!this.active)return;
    this.fall.update(camera,height,clock,cover,source);
    const {renderer:r,stamps,plane}=this;
    const g=stamps.geometry;
    const change=this.source!==source || this.sent!==source.revision;
    if(!change && (!source.count || this.lastTime===clock))return;
    if(change){
      g.instanceCount=source.count;
      if(source.count){
        for(const key of ['center','shape']){
          const a=g.getAttribute(key);
          a.array.set(source[key+'s'].subarray(0,source.count*4));
          a.needsUpdate=true;
        }
      }
      this.source=source;
      this.sent=source.revision;
    }
    this.clock.value=clock;
    this.lastTime=clock;
    const previous=r.getRenderTarget(),alpha=r.getClearAlpha();
    r.getClearColor(this.clear);
    try {
      r.setRenderTarget(this.target);
      r.setClearColor(0,0);
      r.render(plane,this.camera);
    } finally {
      r.setRenderTarget(previous);
      r.setClearColor(this.clear,alpha);
    }
  }
}
