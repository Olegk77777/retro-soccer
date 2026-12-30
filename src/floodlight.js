// Ночные прожекторы. Свет каждой из четырёх мачт считается отдельно:
// у каждой своё пятно на поле, свой оттенок, свой блеск на траве и своя
// тень от игрока. Раньше газон освещали почти ровно, а тени рисовались
// тёмными пятнами поверх готового цвета, поэтому ночь выглядела плоской.
//
// Здесь две карты в координатах поля, четыре канала — по одному на мачту:
//   uFloodMap   сколько света эта мачта даёт в точке (строится один раз);
//   uFloodShade какую долю этого света закрыли люди, мяч и ворота (каждый кадр).
// Газон перемножает их и складывает лампы. Где игрок закрыл тёплую мачту,
// остаётся холодный свет остальных трёх, а у ног все четыре тени сходятся.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { lightSources } from './daylight.js';

const box={ x:154, z:122 };           // м: поле, отбивка и дорожка у мачт
export const floodRig={
  uFloodMap:{ value:null },
  uFloodShade:{ value:null },
  uFloodBox:{ value:new THREE.Vector2(1/box.x,1/box.z) },
  uShadeBox:{ value:new THREE.Vector4(0,0,0,0) },   // центр и обратные полуразмеры, 0 — карты нет
  uMastLevel:{ value:new THREE.Vector4() },         // роль мачты в кадре × её пульс
  uMastTint:{ value:Array.from({length:4},()=>new THREE.Vector3(1,1,1)) },
  uNightFill:{ value:new THREE.Vector3() },         // небо и отражение чаши
  uNightKey:{ value:new THREE.Vector4() },          // блеск травы, роса, сила тени, отсвет чаши
  uFloods:{ value:Array.from({length:4},()=>new THREE.Vector3()) },
  uBoardWall:{ value:new THREE.Vector3() },         // линия щитов и их высота
};

// --- Карта света -----------------------------------------------------------

// На панели 24 лампы. Дальние зоны закрывают узкими и мощными, ближние
// широкими и слабыми, поэтому пятна получаются похожей яркости и видны
// как отдельные овалы. Прицел задан в долях поля от угла своей мачты.
const AIMS=[
  // вдоль, поперёк, ширина луча в градусах, доля мощности
  [.17,.24,15,.62],[.31,.15,13,.55],[.12,.52,12.5,.55],
  [.34,.42,11,1.05],[.47,.27,10.5,.84],[.25,.68,10,.74],
  [.52,.56,9,1.02],[.66,.38,8.6,.78],[.43,.82,8.4,.62],
  [.74,.64,7.8,.66],[.86,.44,7.4,.46],[.63,.92,7.4,.42],
];

/** Освещённость от каждой мачты, средняя по полю у каждой равна единице. */
export function floodPhotometry(w,h) {
  const F=CONFIG.field, masts=lightSources('night');
  const out=new Float32Array(w*h*4);
  masts.forEach((m,k)=>{
    const lamps=AIMS.map(([u,v,deg,power])=>{
      const x=Math.sign(m.x)*(.5-u)*F.length, z=Math.sign(m.z)*(.5-v)*F.width;
      const dx=x-m.x, dy=-m.y, dz=z-m.z, l=Math.hypot(dx,dy,dz);
      return {dx:dx/l,dy:dy/l,dz:dz/l,r2:l*l,sharp:Math.LN2/(1-Math.cos(deg*Math.PI/180)),power};
    });
    let sum=0,count=0;
    for(let j=0;j<h;j++) for(let i=0;i<w;i++) {
      const x=((i+.5)/w-.5)*box.x, z=((j+.5)/h-.5)*box.z;
      const dx=x-m.x, dy=-m.y, dz=z-m.z, r2=dx*dx+dy*dy+dz*dz, r=Math.sqrt(r2);
      let e=0;
      for(const lamp of lamps) {
        const cos=(dx*lamp.dx+dy*lamp.dy+dz*lamp.dz)/r;
        // Гауссов конус с рассеянным светом корпуса вокруг него.
        e+=lamp.power*(Math.exp(-lamp.sharp*(1-cos))+.045)*lamp.r2/r2;
      }
      out[4*(j*w+i)+k]=e;
      if(Math.abs(x)<=F.length/2 && Math.abs(z)<=F.width/2) { sum+=e; count++; }
    }
    const scale=count/Math.max(1e-6,sum);
    // У подножия своей мачты закон квадрата расстояния дал бы пересвет.
    for(let i=k;i<out.length;i+=4) { const e=out[i]*scale; out[i]=e<1.5?e:1.5+(e-1.5)/(1+.9*(e-1.5)); }
  });
  return out;
}

export function buildFloodMap(w=176,h=140) {
  const src=floodPhotometry(w,h), data=new Uint16Array(src.length);
  for(let i=0;i<src.length;i++) data[i]=THREE.DataUtils.toHalfFloat(src[i]);
  const map=new THREE.DataTexture(data,w,h,THREE.RGBAFormat,THREE.HalfFloatType);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.wrapS=map.wrapT=THREE.ClampToEdgeWrapping;
  map.needsUpdate=true;
  floodRig.uFloodMap.value=map;
  return map;
}

// Общие функции для газона, отбивки, щитов, людей и мяча.
export const floodGLSL=/* glsl */`
  uniform sampler2D uFloodMap,uFloodShade;
  uniform vec2 uFloodBox;
  uniform vec4 uShadeBox,uMastLevel,uNightKey;
  uniform vec3 uFloods[4],uMastTint[4],uNightFill,uBoardWall;
  vec4 mastPools(vec2 p) { return texture2D(uFloodMap,.5+p*uFloodBox); }
  // Доля света каждой мачты, которая дошла до травы.
  vec4 floodOpen(vec2 p) {
    vec2 q=(p-uShadeBox.xy)*uShadeBox.zw;
    float edge=max(abs(q.x),abs(q.y));
    if(uShadeBox.z<=0. || edge>=1.) return vec4(1.);
    return max(vec4(0.),1.-texture2D(uFloodShade,.5+.5*q)*(uNightKey.z*(1.-smoothstep(.88,1.,edge))));
  }
  // Щиты стоят по прямоугольнику вокруг поля. Находим, на какой высоте
  // луч от мачты проходит над ближайшей их линией.
  vec4 boardOpen(vec2 p) {
    vec4 open=vec4(1.);
    vec2 wall=uBoardWall.xy*vec2(p.x<0.?-1.:1.,p.y<0.?-1.:1.);
    for(int i=0;i<4;i++) {
      vec2 d=uFloods[i].xz-p;
      vec2 t=(wall-p)/(abs(d)+1.e-4)*sign(d);
      vec2 across=abs(p.yx+d.yx*t);
      vec2 high=uFloods[i].y*t, soft=.05+.9*t;
      vec2 k=smoothstep(uBoardWall.z-soft,uBoardWall.z+soft,high);
      if(t.x>0. && across.x<uBoardWall.y)open[i]*=k.x;
      if(t.y>0. && across.y<uBoardWall.x)open[i]*=k.y;
    }
    return open;
  }
  vec3 mastSum(vec4 e) {
    return uMastTint[0]*e.x+uMastTint[1]*e.y+uMastTint[2]*e.z+uMastTint[3]*e.w;
  }
`;

// --- Карта теней -----------------------------------------------------------

const vertexShader=/* glsl */`
  attribute vec4 aFrom,aTo;     // точка в мире и радиус
  uniform vec3 uMast[4];
  uniform vec4 uRegion;         // центр, обратные полуразмеры
  uniform float uTexel;
  varying vec2 vAt;
  varying vec4 vForm;           // длина, радиусы, номер мачты
  varying vec2 vSoft;
  vec2 onGrass(vec3 p,vec3 lamp) {
    float y=max(0.,p.y);
    return p.xz+(p.xz-lamp.xz)*y/(lamp.y-y);
  }
  void main() {
    int mast=gl_InstanceID&3;
    vec3 lamp=uMast[mast];
    vec2 a=onGrass(aFrom.xyz,lamp), b=onGrass(aTo.xyz,lamp), d=b-a;
    float len=length(d);
    vec2 dir=len<.0001?vec2(0.,1.):d/len;
    // Панель ламп шириной 5 м видна под углом. Тень ступни резкая,
    // тень головы в четырёх метрах от неё уже размыта.
    vec2 soft=.011+.047*max(vec2(0.),vec2(aFrom.y,aTo.y))+uTexel;
    float wide=max(aFrom.w+soft.x,aTo.w+soft.y);
    vAt=vec2((position.x+.5)*(len+2.*wide)-wide,position.y*2.*wide);
    vForm=vec4(len,aFrom.w,aTo.w,float(mast));
    vSoft=soft;
    vec2 p=a+dir*vAt.x+vec2(-dir.y,dir.x)*vAt.y;
    gl_Position=vec4((p-uRegion.xy)*uRegion.zw,0.,1.);
  }
`;
const fragmentShader=/* glsl */`
  varying vec2 vAt;
  varying vec4 vForm;
  varying vec2 vSoft;
  void main() {
    float t=clamp(vAt.x/max(.0001,vForm.x),0.,1.);
    float r=mix(vForm.y,vForm.z,t), soft=mix(vSoft.x,vSoft.y,t);
    float d=length(vAt-vec2(t*vForm.x,0.))-r;
    // Рука тоньше полутени и закрывает панель лишь частью.
    float dense=clamp(.34+.66*r/(soft*1.25),0.,1.);
    float k=dense*(1.-smoothstep(-soft,soft,d));
    if(k<.004) discard;
    gl_FragColor=k*vec4(equal(vec4(vForm.w),vec4(0.,1.,2.,3.)));
  }
`;

const corner=new THREE.Vector3(), eye=new THREE.Vector3();
export class FloodShadows {
  constructor(scene,maxCasters) {
    this.data=scene.userData;
    this.masts=lightSources('night');
    const {goals,corners,press}=this.data;
    this.fixed=[];
    const P=CONFIG.goal.postRadius;
    for(const f of goals.frames) this.fixed.push([f.a0,P,f.a1,P]);
    for(const s of goals.supports) this.fixed.push([s.a0,s.radius,s.a1,s.radius]);
    for(const {x,z,eye:top,headX,headZ} of press) {
      const neck=new THREE.Vector3(headX,top-.21,headZ);
      this.fixed.push([new THREE.Vector3(x,0,z),.21,neck,.23],
        [neck,.11,new THREE.Vector3(headX,top+.06,headZ),.115]);
    }
    this.flags=corners.flags;
    const capacity=17*maxCasters+this.fixed.length+2*this.flags.length+2;
    const geo=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry());
    geo.deleteAttribute('normal'); geo.deleteAttribute('uv');
    // Один отрезок рисуется четыре раза, по разу на мачту.
    this.from=new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4,false,4);
    this.to=new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4,false,4);
    geo.setAttribute('aFrom',this.from.setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aTo',this.to.setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount=0;
    this.uniforms={
      uMast:{value:this.masts.map(m=>new THREE.Vector3(m.x,m.y,m.z))},
      uRegion:{value:new THREE.Vector4()}, uTexel:{value:0},
    };
    // Выбираем самое тёмное значение, а не сумму: рука перед корпусом
    // не делает тень темнее, двух слоёв на одном пикселе не бывает.
    const mat=new THREE.ShaderMaterial({vertexShader,fragmentShader,uniforms:this.uniforms,
      depthTest:false,depthWrite:false,transparent:true,side:THREE.DoubleSide,forceSinglePass:true,
      blending:THREE.CustomBlending,blendEquation:THREE.MaxEquation,
      blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor});
    this.mesh=new THREE.Mesh(geo,mat);
    this.mesh.frustumCulled=false;
    this.scene=new THREE.Scene();
    this.scene.add(this.mesh);
    this.camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
    this.head=new THREE.Vector3();
    this.clear=new THREE.Color();
    this.count=0;
    this.target=new THREE.WebGLRenderTarget(64,48,{depthBuffer:false,
      minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false});
    floodRig.uFloodShade.value=this.target.texture;
    this.resize(CONFIG.render.targetHeight);
  }

  // На слабом планшете карта меньше вместе с размером картинки.
  resize(height) {
    const w=height>=900?2048:height>=600?1536:1024;
    if(this.target.width!==w) this.target.setSize(w,w*3/4);
  }

  // Карта покрывает только видимый кусок поля. У низкой камеры он
  // ограничен расстоянием, на котором тень ещё различима под таким углом.
  fit(camera) {
    const F=CONFIG.field, X=F.length/2+9, Z=F.width/2+8;
    eye.setFromMatrixPosition(camera.matrixWorld);
    const reach=Math.max(30,eye.y*4.6);
    let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
    const add=(x,z)=>{x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z);};
    for(let i=0;i<4;i++) {
      corner.set(i&1?1:-1,i&2?1:-1,.5).unproject(camera).sub(eye).normalize();
      const flat=Math.hypot(corner.x,corner.z)||1e-4;
      const s=corner.y<-1e-4?Math.min(-eye.y/corner.y,reach/flat):reach/flat;
      add(eye.x+corner.x*s,eye.z+corner.z*s);
    }
    if(eye.y<9) add(eye.x,eye.z);
    // Тень длиной до шести метров может прийти в кадр от игрока за краем.
    x0=Math.max(-X,x0-1); x1=Math.min(X,x1+1); z0=Math.max(-Z,z0-1); z1=Math.min(Z,z1+1);
    if(x1-x0<1 || z1-z0<1) return false;
    let hx=Math.max(4,(x1-x0)/2), hz=Math.max(3,(z1-z0)/2);
    const cx=(x0+x1)/2, cz=(z0+z1)/2;
    hx/=.88; hz/=.88;          // за этой долей карта плавно гаснет
    const {width,height}=this.target;
    this.uniforms.uRegion.value.set(cx,cz,1/hx,1/hz);
    this.uniforms.uTexel.value=Math.max(2*hx/width,2*hz/height);
    floodRig.uShadeBox.value.set(cx,cz,1/hx,1/hz);
    return true;
  }

  line(a,ra,b,rb) {
    const i=this.count++;
    this.from.setXYZW(i,a.x,a.y,a.z,ra);
    this.to.setXYZW(i,b.x,b.y,b.z,rb);
  }

  bone(from,to,ra,rb) {
    const a=from.matrixWorld.elements,b=to.matrixWorld.elements,i=this.count++;
    this.from.setXYZW(i,a[12],a[13],a[14],ra);
    this.to.setXYZW(i,b[12],b[13],b[14],rb);
  }

  person(p) {
    const rig=p.steps, k=p.tall||1;
    const n=rig.neck.matrixWorld.elements,h=rig.head.matrixWorld.elements;
    // Голова продолжается выше сустава вдоль шеи, в том числе у лежащего.
    let x=h[12]-n[12],y=h[13]-n[13],z=h[14]-n[14];
    const s=.121*k/(Math.hypot(x,y,z)||1);
    this.head.set(h[12]+x*s,h[13]+y*s,h[14]+z*s);
    let i=this.count++;
    this.from.setXYZW(i,h[12],h[13],h[14],.088*k);
    this.to.setXYZW(i,this.head.x,this.head.y,this.head.z,.102*k);
    this.bone(rig.neck,rig.head,.069,.07);
    this.bone(rig.hips,rig.chest,.139*k,.168*k);
    this.bone(rig.chest,rig.neck,.172*k,.1*k);
    for(const leg of rig.limbs) {
      this.bone(rig.chest,leg.arm,.112,.082);
      this.bone(leg.arm,leg.fore,.079,.05);
      this.bone(leg.fore,leg.hand,.05,.046);
      this.bone(leg.upper,leg.lower,.117,.068);
      this.bone(leg.lower,leg.foot,.072,.049);
      this.bone(leg.foot,leg.toe,.055,.058);
    }
  }

  // Собираем отрезки до того, как эфирная камера спрячет тела за кадром:
  // их тень может лежать внутри кадра.
  update(camera,casters,ball) {
    this.count=0;
    if(!this.fit(camera)) { this.off(); return; }
    const {x,y,z,w}=this.uniforms.uRegion.value, hx=1/z, hz=1/w;
    for(const anchor of casters) {
      const p=anchor.player;
      if(!p?.steps || !p.group.visible) continue;
      const at=p.group.position;
      if(Math.abs(at.x-x)>hx+7 || Math.abs(at.z-y)>hz+7) continue;
      p.group.updateWorldMatrix(true,true);
      this.person(p);
    }
    for(const [a,ra,b,rb] of this.fixed) this.line(a,ra,b,rb);
    for(const f of this.flags) {
      f.flag.getWorldPosition(this.head);
      this.line(f.group.position,.024,this.head,.024);
    }
    if(ball) {
      const r=CONFIG.ball.radius*ball.mesh.scale.x;
      this.head.copy(ball.mesh.position).y+=ball.mount.position.y;
      this.line(this.head,r*.98,this.head,r*.98);
    }
    for(const list of [this.from,this.to]) {
      list.clearUpdateRanges();
      list.addUpdateRange(0,4*this.count);
      list.needsUpdate=true;
    }
    this.mesh.geometry.instanceCount=4*this.count;
  }

  off() {
    this.count=0;
    floodRig.uShadeBox.value.setScalar(0);
  }

  /** Один вызов перед основным проходом. */
  render(renderer) {
    if(!this.count) return;
    const old=renderer.getRenderTarget(), auto=renderer.autoClear;
    renderer.getClearColor(this.clear);
    const alpha=renderer.getClearAlpha();
    renderer.setClearColor(0,0);
    renderer.autoClear=true;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene,this.camera);
    renderer.setRenderTarget(old);
    renderer.setClearColor(this.clear,alpha);
    renderer.autoClear=auto;
  }
}
