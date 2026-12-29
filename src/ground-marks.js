// Карта в метрах газона. R суммирует мягкие следы нагрузки, G хранит
// узкие борозды от шипов, вырванные куртины, подкат и приземление.
// Обновляем только новые контакты. Снимки матча используют тот же журнал.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { KEEPER, LAND, SLIDE, STRIKE } from './pitch-damage.js';
import { Sod } from './turf-debris.js';

const F=CONFIG.field, batch=4096;
export const damageRig={uTrampled:{value:null},uMarked:{value:0}};

// Один и тот же участок для плоскости и живых стеблей. Кромка слегка
// изгибается по влажным волокнам почвы, оставаясь на месте при проезде камеры.
export const marksGLSL=/* glsl */`
  uniform sampler2D uTrampled;
  uniform float uMarked;
  vec2 turfLoad(vec2 p,vec4 soil,vec2 size) {
    if(uMarked<.5)return vec2(0.);
    vec2 jag=soil.ab+soil.gg*vec2(.18,-.32)-vec2(.56,.4);
    return texture2D(uTrampled,.5+(p+.157*jag)/size).rg;
  }
`;

const vertexShader=/* glsl */`
  attribute vec4 origin,contact;
  uniform vec2 pitch;
  varying vec2 offset,trail;
  varying vec4 stamp;
  void main() {
    float k=contact.z;
    vec2 size=vec2(1.72,.95);
    if(k==${KEEPER}.)size=vec2(1.86,1.92);
    if(k==${SLIDE}.)size=vec2(.53,.42);
    if(k==${LAND}.)size=vec2(.77,.49);
    if(k==${STRIKE}.)size=vec2(.55,.37);
    float seed=fract(dot(origin.xyz,vec3(4.371,7.113,.621)));
    offset=position.xy*size*(.8+.36*seed);
    vec2 v=contact.xy;
    vec2 p=origin.xy+v*offset.x+vec2(-v.y,v.x)*offset.y;
    trail=vec2(dot(p,v),dot(p,vec2(-v.y,v.x)));
    gl_Position=vec4(p*2./pitch,0.,1.);
    stamp=vec4(k,origin.w,contact.w,seed);
  }
`;

const fragmentShader=/* glsl */`
  varying vec2 offset,trail;
  varying vec4 stamp;
  void main() {
    float kind=stamp.x,load=stamp.y,bite=stamp.z,seed=stamp.w;
    float x=offset.x,y=offset.y;
    float pull=0.;
    // Крупный след мягкий. Неравномерный край рыхлой земли читается
    // уже на поле по рельефу, освещению и фактуре прикрывающих стеблей.
    vec2 q=offset/((.8+.36*seed)*vec2(1.72,.95));
    if(kind==${KEEPER}.)q*=vec2(.93,.5);
    float mat=max(0.,1.-dot(q,q));
    float loadMap=mat*mat*load*(kind==${KEEPER}. ? .435 : .38);
    if(kind==${SLIDE}.) {
      // Смятый дёрн под бедром и две полосы от края подошвы и пятки.
      // Риски тянутся вдоль скольжения. Соседние мазки используют
      // одну и ту же фактуру в метрах, на стыке нет повторяющихся насечек.
      float groove=sin(trail.x*8.4+trail.y*54.)+.63*sin(27.*trail.y-5.1*trail.x);
      float catchRoot=sin(trail.x*12.+trail.y*18.)+sin(trail.x*19.-trail.y*41.);
      float crosswise=y+.022*groove+.042*(seed-.5);
      float along=1.-smoothstep(.056,.363,abs(x));
      float hip=1.-smoothstep(.034,.227,abs(crosswise+.057));
      float heel=1.-smoothstep(.012,.067,abs(crosswise-.107+.042*sin(trail.x*6.)));
      float edge=1.-smoothstep(.01,.075,abs(crosswise+.19+.014*groove));
      float tear=clamp(.48+.42*groove+.39*catchRoot+.31*(seed-.5),0.,1.);
      pull=along*(hip*(.137+.53*tear)+heel*(.235+.52*tear)+edge*.285*tear);
      loadMap=load*(1.-smoothstep(.13,.42,length(offset)))*(.69+.14*catchRoot);
    } else if(kind==${LAND}.) {
      vec2 l=offset/vec2(.64,.35);
      pull=(1.-smoothstep(.085,.93,dot(l,l)))*(.65+.23*seed);
      loadMap=load*(1.-smoothstep(.19,.48,length(offset)));
    } else {
      // Задний срез подошвы глубже носка. Рывок вырывает длинный лоскут.
      bool torn=kind==${STRIKE}. || bite>.55;
      vec2 shoe=vec2(x,y+.023*sin(22.*x+seed*5.))/
        (torn ? vec2(.145+.103*seed,.059+.05*seed) : vec2(.16,.063));
      float sole=1.-smoothstep(.075,1.,dot(shoe,shoe));
      float teeth=.74+.26*cos(shoe.y*6.+seed*2.+shoe.x*4.);
      pull=sole*(torn ? .89 : .69)*(.66+.41*seed)*teeth;
      // Вратарь много раз переступает по одной дуге. Приставной шаг
      // укладывает траву почти всей подошвой, но редко прорезает грунт.
      if(kind==${KEEPER}. && !torn)pull*=.035+.38*smoothstep(.13,.36,bite);
      if(kind==${STRIKE}.)loadMap=load*(1.-smoothstep(.12,.37,length(offset)));
    }
    gl_FragColor=vec4(loadMap,bite*pull,0.,1.);
  }
`;

export class GroundMarks {
  constructor(scene,renderer,clock) {
    this.renderer=renderer;
    this.plane=new THREE.Scene();
    this.camera=new THREE.OrthographicCamera(-1,1,1,-1,0,2);
    this.clear=new THREE.Color();
    const scale=Math.min(18,Math.floor(renderer.capabilities.maxTextureSize/F.length));
    // У карты нет глубины и пирамиды уменьшенных копий. Цена кадра
    // определяется числом новых шагов, а не тем, сколько уже сыграли.
    this.target=new THREE.WebGLRenderTarget(F.length*scale,F.width*scale,{
      format:THREE.RGFormat,depthBuffer:false,generateMipmaps:false,minFilter:THREE.LinearFilter,
    });
    damageRig.uTrampled.value=this.target.texture;
    this.events=new THREE.InstancedInterleavedBuffer(new Float32Array(batch*8),8)
      .setUsage(THREE.DynamicDrawUsage);
    const geo=this.geo=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(2,2));
    geo.setAttribute('origin',new THREE.InterleavedBufferAttribute(this.events,4,0));
    geo.setAttribute('contact',new THREE.InterleavedBufferAttribute(this.events,4,4));
    const mesh=new THREE.Mesh(geo,new THREE.ShaderMaterial({
      uniforms:{pitch:{value:new THREE.Vector2(F.length,F.width)}},
      vertexShader,fragmentShader,depthTest:false,depthWrite:false,
      transparent:true,blending:THREE.CustomBlending,
      blendEquation:THREE.AddEquation,blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor,
    }));
    mesh.frustumCulled=false;
    this.plane.add(mesh);
    this.sod=new Sod(scene,clock);
    renderer.initRenderTarget(this.target);
    renderer.compile(this.plane,this.camera);
    renderer.compile(this.sod.mesh,this.camera,scene);
    this.reset();
    renderer.domElement.addEventListener('webglcontextrestored',()=>this.reset());
  }

  reset() {
    this.drawn=0;
    damageRig.uMarked.value=0;
    this.sod.reset();
  }

  update(log,t) {
    const end=log.endAt(t);
    this.sod.update(log,t,end);
    if(this.drawn===end)return;
    if(!end){this.reset();return;}
    // Для старого эпизода заново складываем только уже сыгранную
    // часть. При возврате вперёд добавляем пропущенный интервал.
    const r=this.renderer, previous=r.getRenderTarget();
    const auto=r.autoClear, alpha=r.getClearAlpha();
    r.getClearColor(this.clear);
    try {
      r.setRenderTarget(this.target);
      r.autoClear=false;
      if(!this.drawn || this.drawn>end) {
        r.setClearColor(0,0);
        r.clear(true,false,false);
        this.drawn=0;
      }
      while(this.drawn<end) {
        const n=Math.min(batch,end-this.drawn), k=this.drawn*8;
        this.events.array.set(log.data.subarray(k,k+n*8));
        this.events.addUpdateRange(0,n*8);
        this.events.needsUpdate=true;
        this.geo.instanceCount=n;
        r.render(this.plane,this.camera);
        this.drawn+=n;
      }
      damageRig.uMarked.value=1;
    } finally {
      r.autoClear=auto;
      r.setRenderTarget(previous);
      r.setClearColor(this.clear,alpha);
    }
  }
}
