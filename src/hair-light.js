// Свет и изгиб используют один касательный вектор вдоль пряди.
// В трёх строках текстуры поворот, перенос и гибкие кончики.
// Все футболисты используют одну программу, независимо от числа прядей.
import * as T from 'three';
import { injectRim } from './rimlight.js';
import { lightRig } from './stadium-light.js';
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
    this.left=new T.Vector3();
    this.right=new T.Vector3();
    this.enabled=true;
    this.close={value:0};
    this.motion=motion;
  }
  upload(){
    const m=this.motion;
    this.front.fromArray(m.pose);
    this.back.fromArray(m.pose,3);
    this.left.fromArray(m.pose,6);
    this.right.fromArray(m.pose,9);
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
  uniform vec3 uForeMotion,uNapeMotion,uTempleL,uTempleR;
  uniform float uWet;
  attribute vec4 gather;
  varying float vExposure;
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
  vExposure=gather.w;
  vec3 soaked=position+gather.xyz*(.016*uWet);
  vec3 hairShift=mix(uNapeMotion,uForeMotion,smoothstep(-.115,.047,position.z));
  vec3 temple=mix(uTempleL,uTempleR,smoothstep(-.061,.061,position.x));
  hairShift=mix(hairShift,temple,smoothstep(.019,.088,abs(position.x)))*knot.z*uHairPower;
  // Небольшие движения верхнего слоя идут вдоль головы. Иначе
  // при резкой остановке чёлка исчезнет под поверхностью лба.
  hairShift-=normal*min(0.,dot(hairShift,normal))*.88;
  hairShift+=soaked-position;
  if(knot.x>=0. && uHairPower>.5) {
    int j=int(knot.x+.25);
    vec4 r=texelFetch(uComb,ivec2(j,0),0);
    vec4 s=texelFetch(uComb,ivec2(j+1,0),0);
    vec3 t=texelFetch(uComb,ivec2(j,1),0).xyz;
    vec3 u=texelFetch(uComb,ivec2(j+1,1),0).xyz;
    vec3 deformed=mix(turnLock(r,soaked)+t,turnLock(s,soaked)+u,knot.y);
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
  vec3 hairAxis=vec3(0.);
  float hairSheen=0.;
  {
    vec3 F=normalize(vFibre);
    vec3 eyeDir=geometryViewDir;
    float soft=abs(vSilk.x);
    // Блик на поверхности, тёплый внутренний отблеск и просвет
    // на краю. Разброс наклонов закреплён за волосом, без шума по кадрам.
    vec3 energy=vec3(0.), tint=vec3(0.), through=vec3(0.);
    float grain=texture2D(map,vMapUv,-.42).r;
    if(vExposure<0.){
      // Оси мелких витков меняют освещение под верхними кудрями.
      vec3 across=cross(geometryNormal,F);
      vec2 direction=underCurl.gb-.5;
      F=normalize(F*(abs(direction.x)+.058)+across*direction.y*sign(direction.x));
      grain=underCurl.r;
      soft=.21+grain*1.22;
    }
    float split=clamp((grain-.48)*.75+.36*(abs(vExposure)-.75),-.28,.28);
    #ifdef HAIR_THREAD
      split=(vExposure-.78)*.47;
    #endif
    float cuticle=(.102+.13*split)*(1.-.25*uWet);
    float spread=76.+100.*uWet;
    float visibility=smoothstep(.13,.95,abs(vExposure));
    #if NUM_POINT_LIGHTS > 0
      // В матче блик переходит от солнца к мачтам вместе с бликом на форме.
      for(int h=0;h<5;h++){
        if(h>0 && uFlood<=0.)break;
        int mast=max(0,h-1);
        float power=h==0 ? 1.2*uRimSun.w*solarKey : .59*uRimW[mast]*uFlood;
        if(power<=0.)continue;
        vec3 ray=h==0 ? uRimSun.xyz : normalize(uRimMast[mast]+vViewPosition);
        vec3 lamp=mix(vec3(1.,.954,.87),vec3(.86,.933,1.),uFlood)*power;
    #else
      // На портретном стенде собственный свет.
      for(int h=0;h<NUM_DIR_LIGHTS;h++){
        vec3 ray=directionalLights[h].direction;
        vec3 lamp=.414*directionalLights[h].color;
    #endif
        vec3 halfDir=normalize(eyeDir+ray);
        float facing=dot(geometryNormal,ray);
        float backlit=max(0.,-dot(eyeDir,ray));
        float lengthLight=dot(F,ray);
        float cylinder=sqrt(max(0.,1.-lengthLight*lengthLight));
        vec3 diffuseFactor=lamp*smoothstep(-.26,.89,facing)*cylinder;
        float along=dot(F,halfDir);
        float offset=dot(geometryNormal,halfDir);
        float primary=along-cuticle*offset;
        float secondary=along+(.19+.24*split)*offset;
        // Вода собирает пряди. Полоса света становится уже вдоль волоса.
        energy+=exp2(-spread*primary*primary)*diffuseFactor*(1.+1.22*uWet);
        tint+=exp2(-(19.+21.*uWet)*secondary*secondary)*diffuseFactor;
        through+=lamp*cylinder*backlit*backlit*(.24+.76*max(0.,-facing));
    }
    vec3 pigment=sqrt(max(vec3(0.),diffuseColor.rgb));
    float lightness=dot(pigment,vec3(.26,.6,.14));
    float closeFibre=1.-smoothstep(3.,16.,length(vViewPosition));
    float scatter=soft*closeFibre*(.32+.96*visibility);
    vec3 reflectance=vec3(.88,.94,1.)*(.072+.159*lightness);
    vec3 warm=vec3(1.,.758,.57)*(.028+.168*pigment);
    float detail=.78+1.87*split;
    #ifdef HAIR_THREAD
      scatter*=1.17;
      detail*=.79+.47*lightness;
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
      through=vec3(0.);
    }
    // Под глубоко лежащими прядями гасим рассеянный свет. Мокрые
    // пучки темнее в глубине и пропускают меньше света сквозь концы.
    float cavity=1.-closeFibre*(1.-visibility)*.34;
    float absorption=1.-uWet*(.43+.23*lightness);
    reflectedLight.directDiffuse*=absorption*cavity;
    reflectedLight.indirectDiffuse*=absorption*cavity*cavity;
    totalEmissiveRadiance*=absorption*cavity;
    reflectedLight.directDiffuse+=scatter*detail*(reflectance*energy+warm*tint);
    reflectedLight.indirectDiffuse+=scatter*through*(1.-.65*uWet)*(.116+.084*vSilk.y)*
      (vec3(.026,.022,.018)+pigment*vec3(.99,.75,.58));
    // Небо и чашу отражает rimlight.js. В тени трибуны это единственный
    // блик, без него тёмная стрижка сливается в чёрное пятно.
    hairAxis=F;
    hairSheen=step(0.,vSilk.x)*visibility*max(.2,detail)*${CONFIG.player.hair.sheen.toFixed(3)};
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
function bindMotion(shader,u){
  shader.uniforms.uForeMotion={value:u.comb.front};
  shader.uniforms.uNapeMotion={value:u.comb.back};
  shader.uniforms.uTempleL={value:u.comb.left};
  shader.uniforms.uTempleR={value:u.comb.right};
  shader.uniforms.uComb={value:u.comb.buffer};
  shader.uniforms.uHairPower=u.power;
}

function patch(shader){
  const u=this.userData;
  injectRim(shader,u.rimScale);
  bindMotion(shader,u);
  shader.uniforms.uClose=u.comb.close;
  if(u.pixel)shader.uniforms.uPixel=u.pixel;
  shader.vertexShader=vertex+shader.vertexShader
    .replace('#include <uv_vertex>',u.pixel?'vMapUv=vec2(.008,.986);vEmissiveMapUv=vMapUv;':'#include <uv_vertex>')
    .replace('#include <project_vertex>','#include <project_vertex>\n'+threadWidth)
    .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n'+move)
    .replace('#include <begin_vertex>','#include <begin_vertex>\n transformed+=hairShift;');
  shader.fragmentShader='#define HAIR_FIBRE\nuniform float uClose;varying vec3 vFibre;varying vec2 vSilk;varying float vExposure;\n'+shader.fragmentShader
    .replace('#include <map_fragment>',`
      #include <map_fragment>
      vec3 underCurl=vec3(0.);
      if(vExposure<0.){
        vec2 at=vMapUv*vec2(19.,11.);
        vec2 sc=vec2(128./2048.,128./1024.);
        vec2 tc=fract(at)*sc+vec2(8./2048.,8./1024.);
        underCurl=textureGrad(map,tc,dFdx(at)*sc,dFdy(at)*sc).rgb;
        diffuseColor.rgb=diffuse*(.12+1.24*underCurl.r)*vColor.rgb;
      }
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
        // У корня нет жёсткой поперечной кромки над соседним локоном.
        float rootDistance=1.-fract(2.*vMapUv.y);
        diffuseColor.a*=mix(1.,smoothstep(.006,.139,rootDistance+shade*.08),uClose);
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
    .replace('#include <normal_fragment_begin>',`
      #include <normal_fragment_begin>
      // У основания кудрей соседние волоски повёрнуты по-разному.
      // Один и тот же наклон меняет прямой свет и блик на краю.
      if(vExposure<0. && uClose>0.){
        vec3 crossF=cross(normal,vFibre);
        vec3 alongF=cross(crossF,normal);
        vec2 slope=underCurl.gb-.5;
        normal=normalize(normal+1.01*uClose*(slope.y*alongF-slope.x*crossF));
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

// Обычная карта теней Three.js видит исходную геометрию. На стенде
// сгибаем хвост и собираем пряди в точности как в цветном проходе.
export function hairShadow(surface){
  const depth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking});
  depth.onBeforeCompile=shader=>{
    bindMotion(shader,surface.userData);
    shader.uniforms.uWet=lightRig.uWet;
    shader.vertexShader=vertex+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vec3 objectNormal=normal;\n'+move+'\n transformed+=hairShift;');
  };
  return depth;
}

// Цвет волос на свету. Им же, приглушённым, красим корни и короткие волосы
// на коже, поэтому между стрижкой и виском нет ступени.
export function hairTint(hex){
  const c=new T.Color(hex||'#241812');
  // При окрашивании самый яркий канал может быть и зелёным.
  const level=Math.max(c.r,c.g,c.b);
  const light=level>.65;
  const gain=light?1.06:level>.29?1.49:2.41;
  c.multiplyScalar(gain);
  if(light)c.multiply(new T.Color(.978,.936,.914));
  if(level*gain<.08)c.multiply(new T.Color(1.42,1.53,1.64));
  c.add(new T.Color(.004,.004,.0042));
  return Object.assign(c,{light});
}

export function hairSurface(hex,map,comb,layer='hair'){
  const c=hairTint(hex);
  const m=new T.MeshLambertMaterial({
    color:c,map,vertexColors:true,alphaTest:.415,side:T.DoubleSide,
    emissiveMap:map,emissive:c.clone().multiplyScalar(CONFIG.player.emissive.hair*(c.light?.53:.78)),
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
