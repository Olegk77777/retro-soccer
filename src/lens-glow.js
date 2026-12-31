// Свет внутри объектива. Два явления, по которым ночную трансляцию узнают
// с первого взгляда:
//   1) ореол. Яркая точка расплывается сразу на нескольких масштабах, от
//      узкого сияния у лампы до мягкой пелены на полкадра;
//   2) блик от мачты. Лучи от лепестков диафрагмы, тонкая полоса поперёк
//      кадра и вертикальный след, который давала матрица камер тех лет.
// Лампу за головой игрока или за перекладиной блик не пробивает: видимость
// проверяется по глубине готового кадра.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { floodRig } from './floodlight.js';

const VERT=/* glsl */`
  varying vec2 vUv;
  void main() { vUv=uv; gl_Position=vec4(position.xy,0.,1.); }
`;
// Яркая часть кадра с мягким порогом. Четыре выборки между пикселями
// усредняют сразу шестнадцать точек исходника. Порог считаем по светлоте:
// по самому яркому каналу оранжевая футболка проходила за лампу и светилась
// неоном. Четверть максимума оставлена цветному огню файеров.
const BRIGHT=/* glsl */`
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel,uKnee;       // порог и мягкость
  varying vec2 vUv;
  vec3 pick(vec2 at) {
    vec3 c=min(texture2D(tDiffuse,vUv+uTexel*at).rgb,vec3(48.));
    float light=mix(dot(c,vec3(.2126,.7152,.0722)),max(c.r,max(c.g,c.b)),.25);
    float soft=clamp(light-uKnee.x+uKnee.y,0.,2.*uKnee.y);
    soft*=soft/(4.*uKnee.y+.0001);
    return c*max(soft,light-uKnee.x)/max(light,.0001);
  }
  void main() {
    gl_FragColor=vec4(.25*(pick(vec2(-1.))+pick(vec2(1.,-1.))+pick(vec2(-1.,1.))+pick(vec2(1.))),1.);
  }
`;
const DOWN=/* glsl */`
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec2 s=vec2(uTexel.x,-uTexel.y);
    vec3 c=texture2D(tDiffuse,vUv).rgb*4.;
    c+=texture2D(tDiffuse,vUv+uTexel).rgb+texture2D(tDiffuse,vUv-uTexel).rgb;
    c+=texture2D(tDiffuse,vUv+s).rgb+texture2D(tDiffuse,vUv-s).rgb;
    gl_FragColor=vec4(c*.125,1.);
  }
`;
const UP=/* glsl */`
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uTexel;
  uniform float uShare;
  varying vec2 vUv;
  void main() {
    vec2 h=uTexel*.5;
    vec3 c=texture2D(tDiffuse,vUv+vec2(-2.*h.x,0.)).rgb+texture2D(tDiffuse,vUv+vec2(2.*h.x,0.)).rgb
      +texture2D(tDiffuse,vUv+vec2(0.,2.*h.y)).rgb+texture2D(tDiffuse,vUv-vec2(0.,2.*h.y)).rgb;
    c+=2.*(texture2D(tDiffuse,vUv+h).rgb+texture2D(tDiffuse,vUv-h).rgb
      +texture2D(tDiffuse,vUv+vec2(h.x,-h.y)).rgb+texture2D(tDiffuse,vUv+vec2(-h.x,h.y)).rgb);
    gl_FragColor=vec4(c*(uShare/12.),1.);
  }
`;

const pass=(fragmentShader,uniforms,more={})=>new THREE.ShaderMaterial({
  vertexShader:VERT,fragmentShader,uniforms,depthTest:false,depthWrite:false,...more,
});

/** Пирамида размытий: вниз по степеням двойки и обратно со сложением. */
export class LensGlow {
  constructor(renderer,hdr) {
    this.renderer=renderer;
    const type=hdr?THREE.HalfFloatType:THREE.UnsignedByteType;
    this.levels=Array.from({length:6},()=>new THREE.WebGLRenderTarget(8,8,{
      minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,depthBuffer:false,type,
    }));
    const map=()=>({tDiffuse:{value:null},uTexel:{value:new THREE.Vector2()}});
    this.bright=pass(BRIGHT,{...map(),uKnee:{value:new THREE.Vector2()}});
    this.down=pass(DOWN,map());
    this.up=pass(UP,{...map(),uShare:{value:0}},{transparent:true,blending:THREE.CustomBlending,
      blendSrc:THREE.OneFactor,blendDst:THREE.OneFactor});
    this.quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.down);
    this.quad.frustumCulled=false;
    this.scene=new THREE.Scene();
    this.scene.add(this.quad);
    this.camera=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
    this.count=1;
  }

  get texture() { return this.levels[0].texture; }

  resize(w,h) {
    const k=Math.max(2,CONFIG.render.bloom.downscale);
    this.count=0;
    for(const level of this.levels) {
      const s=k*2**this.count;
      if(this.count && h/s<7) break;
      level.setSize(Math.max(4,Math.round(w/s)),Math.max(4,Math.round(h/s)));
      this.count++;
    }
  }

  draw(material,source,target,clear=true) {
    const r=this.renderer;
    material.uniforms.tDiffuse.value=source.texture;
    material.uniforms.uTexel.value.set(1/source.width,1/source.height);
    this.quad.material=material;
    r.setRenderTarget(target);
    r.autoClear=clear;
    r.render(this.scene,this.camera);
  }

  render(source) {
    const B=CONFIG.render.bloom, auto=this.renderer.autoClear;
    this.bright.uniforms.uKnee.value.set(B.threshold,B.knee);
    this.draw(this.bright,source,this.levels[0]);
    for(let i=1;i<this.count;i++) this.draw(this.down,this.levels[i-1],this.levels[i]);
    this.up.uniforms.uShare.value=B.spread;
    for(let i=this.count-1;i>0;i--) this.draw(this.up,this.levels[i],this.levels[i-1],false);
    this.renderer.autoClear=auto;
  }
}

// --- Блики мачт -------------------------------------------------------------

export const glareRig={
  uLampAt:{value:Array.from({length:4},()=>new THREE.Vector4())},  // место, глубина, сила
  uLampSize:{value:new THREE.Vector4()},
  uSmear:{value:0},
};
const at=new THREE.Vector3(), eye=new THREE.Vector3(), ray=new THREE.Vector3();

/** Проекции четырёх панелей на кадр. Яркость зависит от того, в луче ли камера. */
export function aimGlare(camera,flood,power) {
  const u=glareRig.uLampAt.value, size=glareRig.uLampSize.value;
  const level=floodRig.uMastLevel.value;
  eye.setFromMatrixPosition(camera.matrixWorld);
  for(let i=0;i<4;i++) {
    const m=floodRig.uFloods.value[i], out=u[i];
    ray.subVectors(eye,m);
    const range=ray.length();
    ray.divideScalar(range);
    const inward=-(ray.x*m.x+ray.z*m.z)/Math.hypot(m.x,m.z);
    const beam=THREE.MathUtils.smoothstep(inward,.18,.86)*(.16+.84*THREE.MathUtils.smoothstep(-ray.y,-.03,.2));
    at.copy(m).addScaledVector(ray,1.5).applyMatrix4(camera.matrixWorldInverse);
    if(at.z>-.5 || !flood) { out.set(0,0,0,0); continue; }
    at.applyMatrix4(camera.projectionMatrix);
    const far=Math.max(Math.abs(at.x),Math.abs(at.y));
    const near=THREE.MathUtils.clamp(74/range,.45,1.5);
    out.set(at.x*.5+.5,at.y*.5+.5,at.z*.5+.5,
      flood*power*4*level.getComponent(i)*beam*near*(1-THREE.MathUtils.smoothstep(far,1,1.5)));
    size.setComponent(i,1.15*camera.projectionMatrix.elements[5]/range);
  }
}

// Видимость считается в четырёх вершинах кадра, а не в каждом пикселе.
export const glareVertex=/* glsl */`
  uniform sampler2D tDepth;
  uniform vec4 uLampAt[4],uLampSize;
  uniform float uAspect;
  varying vec3 vLamp[4];
  float lampSeen(vec4 lamp,float size) {
    if(lamp.w<=0.)return 0.;
    float seen=0.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++) {
      vec2 p=lamp.xy+vec2(float(x)/uAspect,float(y))*size*.5;
      bool outside=p.x<0.||p.x>1.||p.y<0.||p.y>1.;
      seen+=outside || textureLod(tDepth,p,0.).r>=lamp.z ? 1. : 0.;
    }
    return seen/9.;
  }
`;
// Оттенки ламп уже объявлены в расчёте воздуха, он идёт выше в том же проходе.
export const glareGLSL=/* glsl */`
  uniform float uSmear;
  varying vec3 vLamp[4];
  vec3 lampGlare(vec2 uv) {
    vec3 sum=vec3(0.);
    for(int i=0;i<4;i++) {
      float power=vLamp[i].z;
      if(power<.004)continue;
      vec2 d=(uv-vLamp[i].xy)*vec2(uAspect,1.);
      float r=length(d);
      float turn=atan(d.y,d.x)+.21+.17*float(i);
      // Шесть лепестков диафрагмы дают шесть лучей разной длины.
      float blade=pow(abs(cos(3.*turn)),64.);
      float star=blade*exp(-r*(11.+4.*sin(turn*2.+float(i))))*.20;
      float needle=pow(abs(cos(9.*turn+.6)),24.)*exp(-r*26.)*.13;
      float streak=exp(-abs(d.y)*310.)*exp(-abs(d.x)*2.7)*.30;
      float veil=.0032/(r*r*2.4+.035);
      float ring=exp(-pow((r-.285)*34.,2.))*.010;
      vec3 light=(star+needle+veil)*mix(vec3(1.),uMastTint[i],.7);
      light+=streak*mix(vec3(.56,.76,1.18),uMastTint[i],.35);
      light+=ring*vec3(1.1,.86+.5*(r-.285)*30.,.72);
      // Столб через весь кадр: заряд из засвеченной точки матрицы
      // протекал в соседние строки при считывании.
      light+=uSmear*exp(-abs(d.x)*430.)*vec3(1.05,.93,1.04)*.13;
      // Отражения между линзами трансфокатора лежат на прямой
      // от лампы через центр кадра.
      vec2 axis=(vLamp[i].xy-.5)*vec2(uAspect,1.), q=(uv-.5)*vec2(uAspect,1.);
      float ghosts=smoothstep(.066,.046,length(q+axis*.42))*.013
        +smoothstep(.031,.012,length(q+axis*.76))*.022
        +smoothstep(.108,.092,length(q+axis*1.24))*.0065;
      light+=ghosts*vec3(.58,.92,.82);
      sum+=light*power;
    }
    return sum;
  }
`;
