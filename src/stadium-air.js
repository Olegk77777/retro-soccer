// Небо в мировых координатах. Цвет меняется от зенита к горизонту,
// а просветы облаков идут с тем же ветром, что и их тени внизу.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { roofGLSL, sunRig } from './canopy.js';
import { floodRig } from './floodlight.js';

const { lighting }=CONFIG.atmosphere;
const gradient=Array.from({length:4},()=>new THREE.Color());
const swatch=new THREE.Color();
export const airRig={
  ...sunRig,
  uSky:{value:gradient},
  uWinter:{value:new THREE.Vector3()}, // слой снега, туман, ход ветра
  uFogBall:{value:new THREE.Vector4()},
  uPenumbra:{value:Array.from({length:8},()=>new THREE.Vector2())},
  uFloods:floodRig.uFloods,
  uMastTint:floodRig.uMastTint,
  uMastLevel:floodRig.uMastLevel,
  uLampAir:{value:0},                  // сколько света мачт рассеивает воздух
  uMoon:{value:new THREE.Vector4(-.53,.40,-.75,0)}, // куда смотреть и видна ли
  uAir:{value:new THREE.Vector4()}, // приземная дымка, тепло, дождь, закат
};

export function skyDome(scene) {
  const mat=new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,uniforms:airRig,
    vertexShader:/* glsl */`
      varying vec3 vRay;
      void main(){
        vRay=position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position=clip.xyww;
      }`,
    fragmentShader:roofGLSL+/* glsl */`
      uniform vec3 uSky[4];
      uniform vec4 uAir,uMoon;
      varying vec3 vRay;
      void main(){
        vec3 ray=normalize(vRay);
        vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
        float h=max(.001,ray.y);
        float facing=clamp(dot(ray,sun),0.,1.);
        vec3 sky=mix(uSky[3],uSky[2],smoothstep(-.08,.21,h));
        sky=mix(sky,uSky[1],smoothstep(.07,.45,h));
        sky=mix(sky,uSky[0],smoothstep(.35,.93,h));
        // Облачный слой на высоте 182 м. Широко размытый рисунок на траве
        // совпадает с направлением просвета, если смотреть на солнце.
        vec2 foot=cameraPosition.xz+ray.xz*((182.-cameraPosition.y)/max(.08,h))-182.*uRoof.xy;
        vec2 pos=cloudUV(foot);
        // У солнца оставляем точный рисунок над полем. Дальше проходят
        // широкие полосы, высотный ветер вытягивает их вдоль горизонта.
        float outside=smoothstep(64.,174.,length(foot));
        float field=texture2D(uCloudMap,pos).r;
        vec2 high=mat2(.117,-.049,.058,.146)*pos;
        vec2 shear=vec2(texture2D(uCloudMap,high*.61+.84).r,
                        texture2D(uCloudMap,high*.442-.18).r)-.5;
        vec2 bank=high+shear*.195;
        float sheet=texture2D(uCloudMap,bank).r;
        float small=texture2D(uCloudMap,bank*3.517+.473).r;
        float fleck=texture2D(uCloudMap,bank*9.7-.22).r;
        float density=mix(field,sheet*.84+.16*small+.075*(fleck-.5),outside);
        float storm=max(uFront.z,uAir.z);
        float cloud=smoothstep(.416,.87,density+storm*.408+(small-.5)*.085);
        cloud=mix(cloud,cloudShade(field), (1.-outside)*(1.-uAir.z));
        cloud*=.18+.82*smoothstep(.0,.20,storm+uFlood*.19);
        float peak=pow(facing,9.);
        // Солнце обрисовывает обращённую к нему кромку. У плотной
        // середины остаётся холодное основание, в сумерках сиреневое.
        vec2 toward=mat2(.117,-.049,.058,.146)*(sun.xz-ray.xz*.6);
        float fringe=texture2D(uCloudMap,bank+toward*.32).r;
        float edge=clamp(.42+1.65*(sheet-fringe)+.43*small-density*.69,.0,1.);
        float gap=smoothstep(.17,.9,1.-density);
        vec3 base=mix(vec3(.29,.39,.54),vec3(.46,.36,.355),uAir.y);
        vec3 tint=mix(vec3(.89,.92,1.),vec3(1.28,.78,.49),uAir.y);
        base=mix(base,vec3(.125,.109,.228),uAir.w);
        tint=mix(tint,vec3(1.,.38,.31),uAir.w);
        vec3 vapor=mix(base,tint,clamp(.07+.62*gap+edge*(.72+peak*.68),.0,1.));
        vapor=mix(vapor,vec3(.39,.45,.52)*(1.03-.56*sheet),uAir.z);
        vapor=mix(vapor,vec3(.026,.035,.073)*(.63+.7*sheet),uFlood*(1.-uAir.w*.4));
        sky=mix(sky,vapor,cloud*.80*smoothstep(.035,.23,h));
        // Дневное небо светлее травы под ним, иначе полдень похож на вечер.
        sky*=mix(1.50,1.,max(uFlood,.6*uAir.z));
        vec3 warmth=mix(vec3(1.,.89,.67),vec3(1.,.54,.26),uAir.y);
        // Яркая сердцевина проявляется только в просвете и даёт ореол
        // через существующую оптику телевизора, когда солнце в кадре.
        float disk=smoothstep(.999935,.999989,facing);
        float glow=.12*peak+.67*pow(facing,61.)+3.2*pow(facing,710.)+10.*disk;
        sky+=warmth*glow*uFront.w*(1.-cloud*.94);
        sky+=vec3(.47,.10,.04)*peak*uAir.w;
        if(uFlood>.01) {
          // Прожекторы подсвечивают пыль над чашей и низ облаков.
          sky+=uFlood*(vec3(.0145,.0150,.0165)*exp2(-h*4.4)+vec3(.012,.0135,.0175)*cloud*exp2(-h*1.7));
          float open=uMoon.w*(1.-.90*smoothstep(.06,.52,cloud));
          if(uMoon.w>.0) {
            vec3 moon=normalize(uMoon.xyz);
            float m=dot(ray,moon);
            if(m>.9) {
              vec3 east=normalize(cross(vec3(0.,1.,0.),moon));
              vec2 q=vec2(dot(ray,east),dot(ray,cross(moon,east)))/.0112;
              float disk=1.-smoothstep(.93,1.,length(q));
              float seas=smoothstep(.40,.64,textureLod(uCloudMap,q*.034+.27,0.).r);
              sky=mix(sky,vec3(1.52,1.46,1.30)*(1.-.40*seas)*(1.-.22*dot(q,q)),disk*open);
              sky+=vec3(.19,.20,.21)*(.55*pow(m,2600.)+.16*pow(m,190.)+.05*pow(m,26.))*uMoon.w*(1.-.55*cloud);
            }
            // Звезда занимает одну точку. В засвеченном небе над городом
            // остаются только самые яркие.
            vec2 star=ray.xz/(1.+h)*96.;
            vec2 cell=floor(star);
            vec3 dice=fract(vec3(cell.xyx)*vec3(.1031,.1030,.0973));
            dice+=dot(dice,dice.yxz+33.33);
            dice=fract((dice.xxy+dice.yzz)*dice.zyx);
            float size=max(.045,length(fwidth(star))*.52);
            float spot=1.-smoothstep(size*.35,size,length(fract(star)-.5-(dice.xy-.5)*.7));
            float light=pow(dice.z,9.)*smoothstep(.10,.46,h)*open;
            sky+=mix(vec3(.72,.84,1.),vec3(1.,.88,.72),dice.x)*spot*light*.62;
          }
        }
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,32,16),mat);
  mesh.frustumCulled=false;
  mesh.renderOrder=1000;
  scene.add(mesh);
}

export function airState(profile,state,wet) {
  const {cover,flood,warm,mist}=state;
  const twilight=4*flood*(1-flood);
  const blue=lighting.modes.night.horizon;
  const haze=Math.max(wet ? .78 : 0,mist);
  airRig.uAir.value.set(haze,warm,wet?1:0,twilight);
  // Восемь направлений по диску солнца одинаковы у всех пикселей дымки.
  // На видеокарте остаются реальные глубины и преграды каждого луча.
  if(haze>=.01 && state.sun>.02) {
    const {x,z}=state;
    let a=.59,b=.57;
    for(const ray of airRig.uPenumbra.value) {
      const skew=.19*(x*a+z*b);
      ray.set(a+x*skew,b+z*skew);
      const next=-.73737*a-.67549*b;
      b=.67549*a-.73737*b;
      a=next;
    }
  }
  for(let i=0;i<4;i++) {
    gradient[i].set(profile.horizon[i])
      .lerp(swatch.set(CONFIG.weather.sky[i]),wet?1:.7*cover)
      .lerp(swatch.set(wet?CONFIG.weather.night[i]:blue[i]),flood)
      .lerp(swatch.set(lighting.dusk[i]),twilight*(wet ? .36 : .95));
    if(airRig.uWinter.value.x>0)gradient[i].lerp(swatch.set(0xcbd3d7),.32*(1-flood));
  }
}

// Отрезок от объектива до ближайшего видимого предмета восстанавливаем по
// глубине. Луч за корпусом игрока на него не попадёт.
const rayGLSL=/* glsl */`
  uniform sampler2D tDepth;
  uniform mat4 uToWorld;
  uniform vec3 uEye;
  vec4 sight(vec2 uv,float depth) {
    vec4 end=uToWorld*vec4(uv*2.-1.,2.*depth-1.,1.);
    vec3 view=end.xyz/max(.00001,end.w)-uEye;
    float len=length(view);
    return vec4(view/max(.001,len),len);
  }
  uniform vec4 uAir;
  uniform vec3 uWinter;
`;

// Суммы вдоль луча стоят дорого, а меняются плавно. Их считает отдельный
// проход в четверть кадра по каждой стороне: шестнадцатая часть точек.
const AIR=/* glsl */`
  precision highp float;
  varying vec2 vUv;
  uniform vec3 uFloods[4],uMastTint[4];
  uniform vec4 uMastLevel;
  uniform float uLampAir;
  uniform vec2 uPenumbra[8];
  ${roofGLSL}
  ${rayGLSL}
  // Свет мачты в воздухе. Вклад точки падает с квадратом расстояния до
  // лампы, поэтому пробы берём гуще у неё: шаг равномерен по углу, под
  // которым луч зрения виден от лампы. Прожекторы смотрят внутрь и вниз,
  // над ними и за ними воздух остаётся тёмным.
  vec3 lampAir(vec3 ray,float len) {
    vec3 sum=vec3(0.);
    for(int i=0;i<4;i++) {
      vec3 m=uFloods[i]-uEye;
      float b=dot(m,ray), d=sqrt(max(.8,dot(m,m)-b*b));
      float from=atan(-b/d), arc=atan((len-b)/d)-from;
      vec2 inward=-normalize(uFloods[i].xz);
      float lit=0.;
      for(int j=0;j<12;j++) {
        vec3 q=ray*(b+d*tan(from+arc*(float(j)+.5)/12.))-m;
        vec3 dir=normalize(q);
        float side=smoothstep(.28,.86,dot(normalize(dir.xz+1.e-4),inward));
        lit+=.05+side*smoothstep(.035,.20,-dir.y)*(1.-.55*smoothstep(.5,.95,-dir.y));
      }
      vec3 mid=uEye+ray*min(len,max(0.,b+d*tan(from+arc*.5)));
      float smoke=textureLod(uCloudMap,(mid.xz+mid.y*.6)*vec2(.0065,.0091)-uFront.xy*.0045,1.).r;
      float body=.45+1.1*smoke;
      if(uAir.z>.5) {
        // Ливень идёт порывами. Полотна воды проходят сквозь луч, то
        // вспыхивая, то редея, и падают быстрее, чем их несёт ветром.
        vec2 n=vec2(mid.x*.7+mid.z*.7,mid.y*.42+uWinter.z*7.)*.021+uWinter.z*vec2(.021,0.);
        float w=.62*textureLod(uCloudMap,n,0.).r+.38*textureLod(uCloudMap,n*vec2(2.7,1.3)+.31,0.).r;
        body*=mix(1.,smoothstep(.34,.74,w)*1.7+.55,1.-.55*smoothstep(8.,24.,uEye.y));
      }
      sum+=uMastTint[i]*uMastLevel[i]*(arc/d*lit/12.*body);
    }
    return sum*uLampAir;
  }
  // Доля солнца на отрезке в приземном слое. Диск имеет ширину, поэтому
  // пробы распределены по его площади: от узкой балки не тянется чёрная
  // полоса. Сдвиг проб постоянный, повтор не «кипит».
  float sunAir(vec3 a,vec3 b) {
    float light=0., shift=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
    for(int i=0;i<16;i++) {
      vec3 p=mix(a,b,(float(i)+shift)*.0625);
      vec2 q=.5+(p.xz+uRoof.xy*(uRoof.z-p.y)+uShift)*uCanopyScale;
      q+=uCanopyScale*uPenumbra[(i*3)&7]*max(.0,uRoof.z-p.y)*.006;
      float lit=texture(uBowl,vec3(q,1.-p.y/48.));
      light+=mix(1.,lit,uRoof.w)*exp2(-max(0.,p.y)*.46);
    }
    return light*.0625;
  }
  void main() {
    vec4 s=sight(vUv,textureLod(tDepth,vUv,0.).r);
    vec3 ray=s.xyz;
    vec3 glow=uLampAir>.01 ? lampAir(ray,s.w) : vec3(0.);
    float sun=0.;
    if(uAir.x>=.01 && uFront.w>.02 && uRoof.w>0.) {
      float from=ray.y<-.001 ? max(0.,(8.-uEye.y)/ray.y) : 0.;
      float to=min(108.,s.w);
      if(ray.y>.001)to=min(to,(8.-uEye.y)/ray.y);
      sun=sunAir(uEye+from*ray,uEye+max(from,to)*ray);
    }
    gl_FragColor=vec4(glow,sun);
  }
`;
const share=4;

/** Буфер света в воздухе. Униформы общие с проходом телевизора. */
export class AirLight {
  constructor(renderer,uniforms,type) {
    this.renderer=renderer;
    this.target=new THREE.WebGLRenderTarget(8,8,{
      minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,depthBuffer:false,type,
    });
    const {uToWorld,uEye,tDepth}=uniforms;
    this.material=new THREE.ShaderMaterial({
      uniforms:{...airRig,uToWorld,uEye,tDepth},fragmentShader:AIR,
      vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
      depthTest:false,depthWrite:false,
    });
    const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.material);
    quad.frustumCulled=false;
    this.scene=new THREE.Scene();
    this.scene.add(quad);
    this.camera=new THREE.Camera();
    uniforms.tAir={value:this.target.texture};
    this.grid=(uniforms.uAirGrid={value:new THREE.Vector2(8,8)}).value;
  }
  resize(w,h) {
    this.grid.set(Math.ceil(w/share),Math.ceil(h/share));
    this.target.setSize(this.grid.x,this.grid.y);
  }
  // В ясный полдень суммировать нечего, проход пропускаем.
  render() {
    const {uLampAir,uAir,uFront,uRoof}=airRig;
    if(uLampAir.value<=.01 && !(uAir.value.x>=.01 && uFront.value.w>.02 && uRoof.value.w>0))return;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene,this.camera);
  }
}

// Остальной воздух идёт в общем телевизионном проходе.
export const mistGLSL=roofGLSL+rayGLSL+/* glsl */`
  uniform float uLampAir;
  uniform vec4 uFogBall;
  uniform vec3 uFloods[4],uMastTint[4];
  uniform sampler2D tAir;
  uniform vec2 uAirGrid;

  // Четыре соседние клетки малого буфера взвешиваем по глубине. Свет
  // дальней трибуны не заходит на плечо игрока, которого она огибает.
  vec4 airLight(vec2 uv,float depth) {
    vec2 at=uv*uAirGrid-.5, cell=floor(at), f=at-cell;
    float near=1./max(1.e-6,1.-depth), total=0.;
    vec4 sum=vec4(0.);
    for(int i=0;i<4;i++) {
      vec2 o=vec2(i&1,i>>1), p=(cell+o+.5)/uAirGrid, w=mix(1.-f,f,o);
      float k=w.x*w.y/(.015+abs(1.-near*max(1.e-6,1.-textureLod(tDepth,p,0.).r)));
      sum+=textureLod(tAir,p,0.)*k;
      total+=k;
    }
    return sum/max(1.e-5,total);
  }
  // Туман долины. У высокой камеры часть пути до газона проходит
  // над самым плотным слоем. Два неоднородных пласта несёт ветром.
  vec3 matchFog(vec3 col,vec3 ray,float lengthToSurface) {
    float high=smoothstep(3.,24.,uEye.y);
    float height=max(.0,uEye.y-18.)*.84+high*11.;
    float span=min(142.,max(.0,lengthToSurface-height));
    vec3 a=uEye+ray*min(height,lengthToSurface);
    vec2 wind=uWinter.z*vec2(.51,-.207);
    vec2 p=a.xz+ray.xz*span*.39;
    float coarse=textureLod(uCloudMap,(p-wind*.32)*.004,1.).r;
    float ribbon=textureLod(uCloudMap,(p+ray.xz*span*.47-wind*.64)*vec2(.008,.014),1.).r;
    float low=1.-smoothstep(1.,18.,a.y+ray.y*span*.72);
    float bank=textureLod(uCloudMap,(a.xz+ray.xz*span*.82-wind)*vec2(.017,.006),1.).r;
    float density=.39+.61*coarse+.42*ribbon+.30*bank;
    float k=uWinter.y>.0 ? mix(.021,.0084,high)*(.86+.34*low) : .0030;
    float tau=k*density*span*(.65+.81*smoothstep(8.,89.,span));
    if(uWinter.y>.0 && high>.0 && ray.y<-.02) {
      // С трибуны туман виден сверху: это слой в рост человека и выше,
      // который ветер собирает в гряды. Между ними трава чистая.
      vec3 foot=uEye+ray*lengthToSurface;
      vec2 q=foot.xz-wind*1.4;
      float puff=.62*textureLod(uCloudMap,q*.0102,0.).r+.38*textureLod(uCloudMap,q*.0247+.37,0.).r;
      float away=smoothstep(48.,112.,lengthToSurface);
      float bed=(1.-exp(-3.2*max(0.,1.-foot.y/7.)))/max(.16,-ray.y);
      tau=mix(tau,tau*.34+bed*.115*(.22+1.9*smoothstep(.40,.72,puff))*(.38+1.25*away),high);
    }
    float fade=1.-exp(-tau);
    vec3 scatter=mix(vec3(.47,.51,.545),vec3(.050,.062,.084),uFlood);
    vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
    float forward=max(.0,dot(ray,sun));
    scatter+=uAir.y*vec3(.115,.054,.012)*(.26+.74*pow(forward,5.));
    if(uWinter.y>.0) {
      // На противоположной бровке сохраняется слабый силуэт. Верхние
      // ряды исчезают дальше, в светлом воздухе под крышей.
      float sky=smoothstep(83.,136.,lengthToSurface-height);
      fade=mix(fade,.976,sky);
      // Белые панели дальше видны в рассеянном свете. Маска по реальной
      // глубине не пролезает сквозь вратаря, сетку или перекладину.
      vec3 delta=uEye+ray*lengthToSurface-uFogBall.xyz;
      if(uFogBall.w>.0 && dot(delta,delta)<1.26*uFogBall.w*uFogBall.w)
        fade*=1.-.52*smoothstep(18.,57.,lengthToSurface);
      scatter*=.92+.084*coarse+.069*bank;
      return mix(col,scatter,fade);
    }
    return mix(col,scatter,fade*.69);
  }
  vec3 mist(vec3 col,vec2 uv) {
    if(uAir.x<.01 && uWinter.x+uWinter.y+uLampAir<.01)return col;
    float d=texture2D(tDepth,uv).r;
    vec4 s=sight(uv,d);
    vec3 ray=s.xyz;
    float len=s.w;
    bool rays=uAir.x>=.01 && uFront.w>.02 && uRoof.w>0.;
    vec4 air=rays || uLampAir>.01 ? airLight(uv,d) : vec4(0.);
    vec3 glow=uLampAir>.01 ? air.rgb : vec3(0.);
    // В тумане и снегопаде светится сам воздух перед фигурами.
    if(uWinter.x+uWinter.y>.01)return matchFog(col,ray,len)+glow;
    col+=glow;
    if(uAir.x<.01)return col;
    // Длина пути в первых восьми метрах. Если смотрим с высокой трибуны,
    // начинаем у верхней границы слоя, а не у самого объектива.
    float start=0., finish=min(108.,len);
    if(ray.y<-.001)start=max(0.,(8.-uEye.y)/ray.y);
    else if(ray.y>.001)finish=min(finish,(8.-uEye.y)/ray.y);
    else if(uEye.y>8.)return col;
    float span=max(.0,finish-start);
    if(span<=.01)return col;
    vec3 a=uEye+start*ray,b=uEye+finish*ray;
    vec3 sun=normalize(vec3(uRoof.x,1.,uRoof.y));
    float forward=pow(clamp(dot(sun,ray)*.5+.5,.0,1.),8.);
    float grazes=1.-smoothstep(.16,.73,abs(ray.y));
    float light=rays ? mix(air.a,.34,.16*forward) : .52;
    float fog=1.-exp2(-.012*span*uAir.x);
    float density=texture2D(uCloudMap,((a.xz+b.xz)*.5-uFront.xy*.23)*.0104).r;
    float amount=fog*(.26+1.16*density)*(.21+.79*grazes);
    vec3 sky=mix(vec3(.19,.22,.26),vec3(.32,.27,.24),uAir.y);
    sky=mix(sky,vec3(.068,.09,.16),uFlood);
    vec3 beam=mix(vec3(1.,.84,.62),vec3(1.,.61,.28),uAir.y);
    float scatter=light*sunlight(mix(a,b,.58))*(.12+3.4*forward*forward);
    return mix(col,sky,amount*(.37+.13*uAir.z))+beam*(amount*scatter);
  }
`;
