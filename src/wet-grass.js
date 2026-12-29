import * as THREE from 'three';
import { CONFIG } from './config.js';
import { pitchRelief } from './pitch-relief.js';

export const waterRig={
  uMirror:{value:null},
  uMirrorGain:{value:0},
  uWaves:{value:Array.from({length:8},()=>new THREE.Vector4())},
  uWaveCount:{value:0},
  uRelief:{value:null},
  uLevel:{value:0},
};

// Единая отметка уровня воды для травы, плёнки, брызг и камеры.
export const waterLevel=wear=>.755-.215*wear;

export function loadRelief() {
  if(waterRig.uRelief.value)return;
  const {data,width,height}=pitchRelief();
  const tex=new THREE.DataTexture(data,width,height,THREE.RGBAFormat);
  tex.magFilter=THREE.LinearFilter;
  tex.minFilter=THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;
  tex.needsUpdate=true;
  waterRig.uRelief.value=tex;
}

// Сила всплеска меняется вместе с видимой водой и положением ползунка
// износа. Одна выборка из исходного массива, без чтения с видеокарты.
export function surfaceAt(p,wear,out) {
  loadRelief();
  const {width,height,data}=waterRig.uRelief.value.image;
  const x=Math.floor(width*(.5+p.x/CONFIG.field.length));
  const z=Math.floor(height*(.5+p.z/CONFIG.field.width));
  if(x<0 || z<0 || x>=width || z>=height)return out.set(.4,0);
  const k=(z*width+x)*4;
  const level=data[k]/255-waterLevel(wear);
  const pool=THREE.MathUtils.smoothstep(level,-.063,.046);
  const water=.31+.36*data[k+2]/255+.63*pool;
  const soil=THREE.MathUtils.smoothstep(data[k+1]/255,.25,.87)*(.26+.74*wear);
  return out.set(Math.min(1.12,water),soil*water);
}

// Дно, влажная кромка и зеркало берут уровень из одного рельефа.
// В центре лужи отражение спокойнее. Возле травы оно разрывается.
export const filmGLSL=/* glsl */`
  uniform sampler2D uRelief, uMirror;
  uniform float uWear,uMirrorGain,uLevel;
  uniform vec4 uWaves[8];
  uniform int uWaveCount;
  varying vec4 vWaterClip;

  // У каждой капли своё место и время. Кольцо исчезает до того, как
  // достигнет края ячейки. Ход часов воспроизводится вместе с повтором.
  vec2 drops(vec2 q,float clock,float pixel) {
    vec2 cell=floor(q);
    vec3 hash=fract(vec3(cell.xyx)*vec3(.1031,.11369,.13787));
    hash+=dot(hash,hash.yzx+33.33);
    vec3 seed=fract((hash.xxy+hash.yzz)*hash.zyx);
    float age=fract(clock*(.71+seed.x*.56)+seed.z);
    vec2 d=fract(q)-.5-(seed.xy-.5)*.48;
    float r=length(d);
    float front=(r-age*.251)/(.018+.044*age+pixel);
    float wave=exp2(-front*front)*front*age*(1.-age);
    return d/max(.001,r)*wave;
  }
  vec3 rainFilm(vec3 base,vec2 p,vec4 soil,float rough,float tuft,float blade,float chalk,float dist) {
    float level=soil.r-uLevel;
    float footprint=max(length(dFdx(p)),length(dFdy(p)));
    float edge=.027+min(.085,fwidth(level)*.52);
    float broken=level+(.19*tuft+.19*blade+.18*rough+.07*(soil.a-.5))*(1.-smoothstep(.01,.23,level));
    float pool=smoothstep(-edge,edge,broken);
    if(pool<.004)return base;
    float deep=smoothstep(.0,.21,level);
    float reed=clamp(1.8*blade+tuft+.87*rough+.75*soil.a-.39,0.,1.);
    pool*=1.-.72*reed*(1.-deep);
    float close=1.-smoothstep(8.,27.,dist);
    vec3 point=vec3(p.x,0.,p.y);
    vec3 V=normalize(cameraPosition-point);
    vec2 slope=(vec2(rough,tuft)*.028+vec2(blade,rough)*.017)*(1.-.87*deep);
    float lip=0.;
    if(close>.0) {
      float fade=close*(1.-smoothstep(.013,.067,footprint));
      vec2 q=p*1.86;
      mat2 rot=mat2(.837,.547,-.547,.837);
      vec2 rings=fade*(drops(q,uWetTime*1.6,footprint)*.172+
        drops(rot*q*1.47+8.34,uWetTime*1.91,footprint)*rot*.123);
      slope+=rings;
      lip=abs(rings.x*.67+rings.y)*.92;
      slope+=.0012*close*sin(vec2(p.y*17.+p.x*8.,p.x*14.-p.y*4.)+uWetTime*vec2(2.3,-1.8));
      for(int i=0;i<8;i++){
        if(i>=uWaveCount)break;
        vec4 splash=uWaves[i];
        vec2 d=p-splash.xy;
        float r=length(d), t=max(0.,splash.z);
        float line=r-.067-t*(.68+.27*splash.w);
        float crest=sin(line*93.)*exp2(-line*line*139.);
        float ring=crest*(.42+splash.w)*smoothstep(.0,.031,t)*(1.-smoothstep(.10,.60,t));
        slope+=.048*close*d/max(.002,r)*ring;
        lip+=.081*abs(ring)*close;
      }
    }
    vec3 n=normalize(vec3(slope.x,1.,slope.y));
    vec3 mirror=reflect(-V,n);
    float fresnel=.023+.93*pow(1.-clamp(dot(V,n),0.,1.),4.7);
    vec3 reflected=stadiumRadiance(point,mirror,.24-.16*deep);
    reflected*=mix(.84,1.,skyLight(point));
    float local=uMirrorGain*(1.-smoothstep(17.,28.,dist))*smoothstep(-.008,.071,level);
    if(local>0.) {
      vec2 screen=vWaterClip.xy/vWaterClip.w*vec2(.5,-.5)+.5;
      vec3 bend=mat3(viewMatrix)*(mirror-vec3(-V.x,V.y,-V.z))*vec3(1.,-1.,1.);
      vec2 uv=screen+bend.xy*vec2(.50,.82);
      float border=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
      float blend=local*smoothstep(.0,.028,border);
      float lod=.58+1.94*(1.-deep)+.86*(1.-close)+min(1.23,length(slope)*49.);
      vec3 image=textureLod(uMirror,uv,lod).rgb;
      // Взвесь в воде смягчает контраст цветных щитов.
      float value=dot(image,vec3(.25,.62,.13));
      reflected=mix(reflected,mix(image,vec3(value),.27)*(.57+.27*deep),blend);
    }
    // Источники света ярче диапазона карты отражения. Возвращаем их
    // энергию поверх изображения, включая общий план с трибуны.
    if(uDay>.5){
      vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
      float cone=max(0.,dot(sun,mirror));
      reflected+=vec3(1.,.84,.58)*daylight(point)*pow(cone,166.)*2.6;
    }
    if(uFlood>0.)for(int i=0;i<4;i++) {
      vec3 l=normalize(uFloods[i]-point);
      float cone=max(0.,dot(l,mirror));
      reflected+=mix(vec3(.7,.83,1.),vec3(1.,.79,.54),uMastPools[i].w)
        *uFlood*pow(cone,210.)*uMastPools[i].z*1.84;
    }
    vec3 bed=mix(base*vec3(.72,.53,.43),vec3(.043,.032,.022)*(.63+.47*soil.b),.68*deep);
    bed=mix(bed,base*.56,.62*chalk);
    float glaze=.048+.041*deep;
    bed+=lip*mix(vec3(.71,.74,.78),vec3(.29,.42,.59),uFlood);
    return mix(base,bed*(1.-fresnel)+reflected*(fresnel+glaze),pool*(1.-.32*chalk));
  }
`;
