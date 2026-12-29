// Свет и изгиб используют один касательный вектор вдоль пряди.
// В трёх строках текстуры поворот, перенос и гибкие кончики.
// Все футболисты используют одну программу, независимо от числа прядей.
import * as T from 'three';
import { injectRim } from './rimlight.js';
import { CONFIG } from './config.js';
import { LINKS } from './hair-motion.js';

function table(n){
  const t=new T.DataTexture(new Float32Array(n*12),n,3,T.RGBAFormat,T.FloatType);
  for(let i=0;i<n;i++)t.image.data[i*4+3]=1;
  t.needsUpdate=true;
  return t;
}
const staticTable=table(1);
const a=new T.Vector3(),b=new T.Vector3(),q=new T.Quaternion(),pivot=new T.Vector3();

export class Comb{
  constructor(motion){
    const n=motion.guides.rest.length/3;
    this.buffer=n?table(n):staticTable;
    this.front=new T.Vector3();
    this.back=new T.Vector3();
    this.enabled=true;
    this.close={value:0};
    this.motion=motion;
  }
  upload(){
    const m=this.motion;
    this.front.fromArray(m.pose);
    this.back.fromArray(m.pose,3);
    const r=m.guides.rest,p=m.offsets,data=this.buffer.image.data;
    for(let i=0;i<r.length;i+=3){
      const k=(i/3)%(LINKS+1),l=k?i-3:i,h=k<LINKS?i+3:i;
      a.set(r[h]-r[l],r[h+1]-r[l+1],r[h+2]-r[l+2]);
      b.set(a.x+p[h]-p[l],a.y+p[h+1]-p[l+1],a.z+p[h+2]-p[l+2]);
      if(k===0)q.identity();
      else q.setFromUnitVectors(a.normalize(),b.normalize());
      pivot.fromArray(r,i).applyQuaternion(q);
      const texel=i/3*4;
      q.toArray(data,texel);
      const t=texel+data.length/3;
      data[t]=r[i]+p[i]-pivot.x;
      data[t+1]=r[i+1]+p[i+1]-pivot.y;
      data[t+2]=r[i+2]+p[i+2]-pivot.z;
    }
    const end=data.length*2/3;
    for(let j=0;j<m.guides.count;j++){
      for(let a=0;a<3;a++)data[end+4*j+a]=m.tips[3*j+a];
    }
    if(r.length)this.buffer.needsUpdate=true;
  }
}

const vertex=/* glsl */`
  #ifdef HAIR_THREAD
    attribute vec2 strandWidth;
    uniform float uPixel;
    varying vec2 vEdge;
  #endif
  uniform highp sampler2D uComb;
  uniform vec3 uForeMotion,uNapeMotion;
  uniform float uHairPower;
  attribute vec4 binding;
  attribute vec3 fibre;
  varying vec3 vFibre;
  varying vec2 vSilk;
  vec3 turnLock(vec4 r,vec3 local) {
    return local+2.*cross(r.xyz,cross(r.xyz,local)+r.w*local);
  }
`;
const move=/* glsl */`
  vec4 knot=vec4(binding.x,binding.yzw*(1./8192.));
  vec3 strandAxis=fibre;
  vec3 hairShift=mix(uNapeMotion,uForeMotion,smoothstep(-.115,.047,position.z));
  hairShift*=knot.z*uHairPower;
  // Небольшие движения верхнего слоя идут вдоль головы. Иначе
  // при резкой остановке чёлка исчезнет под поверхностью лба.
  hairShift-=normal*min(0.,dot(hairShift,normal))*.88;
  if(knot.x>=0. && uHairPower>.5) {
    int j=int(knot.x+.25);
    vec4 r=texelFetch(uComb,ivec2(j,0),0);
    vec4 s=texelFetch(uComb,ivec2(j+1,0),0);
    vec3 t=texelFetch(uComb,ivec2(j,1),0).xyz;
    vec3 u=texelFetch(uComb,ivec2(j+1,1),0).xyz;
    vec3 deformed=mix(turnLock(r,position)+t,turnLock(s,position)+u,knot.y);
    hairShift=deformed-position;
    objectNormal=normalize(mix(turnLock(r,normal),turnLock(s,normal),knot.y));
    strandAxis=mix(turnLock(r,fibre),turnLock(s,fibre),knot.y);
    if(abs(knot.z)>.0001){
      vec3 flex=knot.z*texelFetch(uComb,ivec2(j/${LINKS+1},2),0).xyz;
      hairShift+=flex;
      // Вместе с кончиком наклоняется и узкий продольный блик.
      strandAxis+=flex*12.;
    }
  }
  vFibre=normalize(mat3(modelViewMatrix)*strandAxis);
  vSilk=vec2(knot.w,knot.x>=0.?1.:-knot.y);
`;

// Два отражения вдоль волокна. Первое почти бесцветное, второе проходит
// глубже и приобретает цвет волоса. Кончики пропускают встречный свет.
const light=/* glsl */`
  {
    vec3 F=normalize(vFibre);
    vec3 eyeDir=geometryViewDir;
    float soft=abs(vSilk.x);
    float energy=0., tint=0., through=0.;
    #if NUM_POINT_LIGHTS > 0
      // В матче блик переходит от солнца к мачтам вместе с бликом на форме.
      for(int h=0;h<5;h++){
        if(h>0 && uFlood<=0.)break;
        int mast=max(0,h-1);
        float power=h==0 ? 1.2*uRimSun.w*solarKey : .59*uRimW[mast]*uFlood;
        if(power<=0.)continue;
        vec3 ray=h==0 ? uRimSun.xyz : normalize(uRimMast[mast]+vViewPosition);
    #else
      // На портретном стенде собственный свет.
      for(int h=0;h<NUM_DIR_LIGHTS;h++){
        vec3 ray=directionalLights[h].direction;
        float power=dot(directionalLights[h].color,vec3(.12,.22,.076));
    #endif
        vec3 halfDir=normalize(eyeDir+ray);
        float facing=dot(geometryNormal,ray);
        float backlit=max(0.,-dot(eyeDir,ray));
        float diffuseFactor=smoothstep(-.3,.93,facing)*power;
        float along=dot(F,halfDir);
        float offset=dot(geometryNormal,halfDir);
        float primary=along-.125*offset;
        float secondary=along+.215*offset;
        // Вода собирает пряди. Полоса света становится уже вдоль волоса.
        energy+=exp2(-(94.+51.*uWet)*primary*primary)*diffuseFactor*(1.+.69*uWet);
        tint+=exp2(-27.*secondary*secondary)*diffuseFactor;
        through+=power*backlit*backlit*(.3+.7*max(0.,-facing));
    }
    vec3 pigment=sqrt(max(vec3(0.),diffuseColor.rgb));
    float lightness=dot(pigment,vec3(.26,.6,.14));
    float closeFibre=1.-smoothstep(3.,16.,length(vViewPosition));
    float scatter=soft*closeFibre*(.73+.517*smoothstep(.046,.56,lightness));
    vec3 reflectance=vec3(.84,.90,1.)*(.043+.152*lightness);
    vec3 warm=vec3(1.,.74,.52)*(.033+.137*pigment);
    float detail=.25+1.24*min(1.,texture2D(map,vMapUv,-.65).r);
    #ifdef HAIR_THREAD
      scatter*=1.26;
      detail*=.59+.64*lightness;
    #endif
    if(vSilk.x<0.) {
      vec2 yarn=(vMapUv-vec2(.002,.973))/vec2(.009,.021);
      float rib=yarn.x*138.+yarn.y*4.;
      float weave=cos(6.2832*rib)*(1.-smoothstep(.21,.61,fwidth(rib)));
      vec3 elastic=vec3(.58,.71,1.)*(1.+.28*weave);
      totalEmissiveRadiance*=.065;
      reflectedLight.directDiffuse*=elastic;
      reflectedLight.indirectDiffuse*=elastic;
      energy*=.6;
      through=0.;
    }
    reflectedLight.directDiffuse*=1.-.21*uWet;
    reflectedLight.indirectDiffuse*=1.-.18*uWet;
    reflectedLight.directDiffuse+=scatter*detail*(reflectance*energy+warm*tint);
    reflectedLight.indirectDiffuse+=scatter*through*(.117+.082*vSilk.y)*
      (vec3(.026,.022,.018)+pigment*vec3(.99,.75,.58));
  }
`;

// Если волос тоньше пикселя, ширину оставляем видимой, а покрытие
// уменьшаем в той же пропорции. Плавное затухание без случайной маски.
const threadWidth=/* glsl */`
  #ifdef HAIR_THREAD
    vec2 dir=vFibre.xy*gl_Position.w+vFibre.z*mvPosition.xy;
    vec2 sideDir=vec2(-dir.y,dir.x)*inversesqrt(dot(dir,dir)+1.e-12);
    float pixels=gl_Position.w*uPixel/projectionMatrix[1][1];
    float radius=abs(strandWidth.x)*1.e-8*length(modelViewMatrix[0].xyz);
    float halfWidth=max(radius,pixels);
    float edge=sign(strandWidth.x);
    gl_Position.xy+=sideDir*edge*halfWidth*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
    vEdge=vec2(edge,(strandWidth.y/4096.)*radius/halfWidth);
  #endif
`;
function patch(shader){
  const u=this.userData;
  injectRim(shader,u.rimScale);
  shader.uniforms.uForeMotion={value:u.comb.front};
  shader.uniforms.uNapeMotion={value:u.comb.back};
  shader.uniforms.uComb={value:u.comb.buffer};
  shader.uniforms.uHairPower=u.power;
  shader.uniforms.uClose=u.comb.close;
  if(u.pixel)shader.uniforms.uPixel=u.pixel;
  shader.vertexShader=vertex+shader.vertexShader
    .replace('#include <project_vertex>','#include <project_vertex>\n'+threadWidth)
    .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n'+move)
    .replace('#include <begin_vertex>','#include <begin_vertex>\n transformed+=hairShift;');
  shader.fragmentShader='#define HAIR_FIBRE\nuniform float uClose;varying vec3 vFibre;varying vec2 vSilk;\n'+shader.fragmentShader
    .replace('#include <map_fragment>',`
      #include <map_fragment>
      if(vSilk.y<0.){
        float density=1.+vSilk.y;
        float noise=texture2D(map,vMapUv,-.81).r-.48;
        diffuseColor.a*=mix(1.,smoothstep(-.012,1.,density+.56*noise),uClose);
      }
      if(vSilk.y>1.5){
        // Подложка длинных волос сохраняет узкие светлые волокна,
        // а между ними видны тёмные корни без прозрачных прорезей.
        diffuseColor.rgb=diffuseColor.rgb*.72+.161*diffuse;
        diffuseColor.a=1.;
      }else if(vMapUv.x>.4999){
        // У скользящего света должны остаться видны отдельные нити.
        float bias=1.-smoothstep(2.,6.,length(vViewPosition));
        vec4 grain=texture2D(map,vMapUv,-1.25*bias);
        float shade=clamp((grain.r-.466)*bias,-.22,.25);
        diffuseColor.rgb*=1.+.82*shade;
        // На вершине локона видна отдельная прядь в просвете. Уходим
        // от прямого обреза по ширине карты, сохраняя сплошной центр.
        float across=abs(2.*fract(16.*vMapUv.x)-1.);
        float feather=smoothstep(.55,.99,across);
        diffuseColor.a*=1.-uClose*feather*clamp(.86-1.98*shade,.27,1.);
        // На гребне плоская полоса обращена к камере ребром. Контур
        // здесь образуют круглые волоски, ширина которых считается отдельно.
        float grazing=abs(dot(normalize(vFibre),normalize(vViewPosition)));
        diffuseColor.a*=1.-uClose*smoothstep(.86,.998,grazing)*.56;
        // Мелкие mip-уровни не должны закрашивать весь тонкий конец.
        float distanceToEnd=fract(2.*vMapUv.y);
        diffuseColor.a*=smoothstep(.022,.183,distanceToEnd);
        diffuseColor.a*=1.-.155*uClose*vSilk.y*smoothstep(.48,.95,1.-distanceToEnd);
      }
    `)
    .replace('#include <lights_fragment_end>','#include <lights_fragment_end>\n'+light);
  if(!u.pixel){
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`
      // Плотная часть пишет глубину. Полупрозрачный край использует
      // ту же маску в обратную сторону и закрывает только просветы.
      float threshold=.38+.341*uClose;
      #ifdef HAIR_EDGE
        if(diffuseColor.a>=threshold || diffuseColor.a<.026)discard;
        diffuseColor.a=smoothstep(.022,threshold+.165,diffuseColor.a)*smoothstep(0.,.57,uClose);
      #else
        if(diffuseColor.a<threshold)discard;
      #endif
    `);
  }else{
    shader.fragmentShader='varying vec2 vEdge;\n'+shader.fragmentShader
      .replace('#include <alphatest_fragment>',`
        diffuseColor.rgb*=4.;
        diffuseColor.a*=uClose*vEdge.y*(1.-smoothstep(.04,1.,abs(vEdge.x)));
        if(diffuseColor.a<.002)discard;
      `)
      .replace('#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n if(!gl_FrontFacing)normal=-normal;');
  }
}

export function hairSurface(hex,map,comb,layer='hair'){
  const c=new T.Color(hex||'#241812');
  const light=c.r>.65;
  c.multiplyScalar(light?1.06:c.r>.29?1.49:2.41);
  if(light)c.multiply(new T.Color(.978,.936,.914));
  if(c.r<.08)c.multiply(new T.Color(1.42,1.53,1.64));
  c.add(new T.Color(.004,.004,.0042));
  const m=new T.MeshLambertMaterial({
    color:c,map,vertexColors:true,alphaTest:.415,side:T.DoubleSide,
    emissiveMap:map,emissive:c.clone().multiplyScalar(CONFIG.player.emissive.skin*(light?.53:.78)),
  });
  m.name=layer;
  if(layer!=='hair'){
    m.transparent=true;
    m.depthWrite=false;
    m.forceSinglePass=true;
    m.alphaTest=0;
    if(layer==='filaments'){
      m.defines={HAIR_THREAD:1};
      m.userData.pixel={value:.0016};
    }else m.defines={HAIR_EDGE:1};
  }
  m.userData.comb=comb;
  m.userData.power={value:1};
  m.userData.rimScale=CONFIG.atmosphere.rim.hairScale*.57;
  m.onBeforeCompile=patch;
  return m;
}
