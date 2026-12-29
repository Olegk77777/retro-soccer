// Небо в мировых координатах. Цвет меняется от зенита к горизонту,
// а просветы облаков идут с тем же ветром, что и их тени внизу.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { roofGLSL, sunRig } from './canopy.js';

const { lighting }=CONFIG.atmosphere;
const gradient=Array.from({length:4},()=>new THREE.Color());
const swatch=new THREE.Color();
export const airRig={
  ...sunRig,
  uSky:{value:gradient},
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
      uniform vec4 uAir;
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
        vec2 pos=(cameraPosition.xz+ray.xz*((182.-cameraPosition.y)/max(.08,h))-182.*uRoof.xy-uFront.xy)
          *vec2(.0028,.0036)+vec2(.285,.56);
        float density=texture2D(uCloudMap,pos).r;
        float small=texture2D(uCloudMap,pos*3.3+.36).r;
        float storm=max(uFront.z,uAir.z);
        float cloud=smoothstep(.45,.79,density+storm*.48+(small-.5)*.23);
        cloud*=.21+.79*smoothstep(.0,.19,storm+uFlood*.18);
        float peak=pow(facing,9.);
        vec3 vapor=mix(vec3(.73,.81,.9),vec3(1.32,.91,.64),uAir.y);
        vapor=mix(vapor,vec3(.55,.70,.81),smoothstep(.22,.71,h)*.64);
        vapor*=1.52-.78*density-.28*small;
        vapor=mix(vapor,vec3(.39,.45,.52)*(.95-.51*small),uAir.z);
        vapor=mix(vapor,vec3(.026,.035,.073),uFlood);
        sky=mix(sky,vapor,cloud*.7*smoothstep(.01,.19,h));
        vec3 warmth=mix(vec3(1.,.89,.67),vec3(1.,.54,.26),uAir.y);
        // Яркая сердцевина проявляется только в просвете и даёт ореол
        // через существующую оптику телевизора, когда солнце в кадре.
        float disk=smoothstep(.999935,.999989,facing);
        float glow=.12*peak+.67*pow(facing,61.)+3.2*pow(facing,710.)+10.*disk;
        sky+=warmth*glow*uFront.w*(1.-cloud*.94);
        sky+=vec3(.47,.10,.04)*peak*uAir.w;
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
  for(let i=0;i<4;i++) {
    gradient[i].set(profile.horizon[i])
      .lerp(swatch.set(CONFIG.weather.sky[i]),wet?1:.7*cover)
      .lerp(swatch.set(wet?CONFIG.weather.night[i]:blue[i]),flood)
      .lerp(swatch.set(lighting.dusk[i]),twilight*(wet ? .36 : .95));
  }
}

// В одном телевизионном проходе восстановим отрезок от объектива до
// ближайшего видимого предмета. Луч за корпусом игрока на него не попадёт.
// Считается только нижний слой воздуха, в ясный день выборок вообще нет.
export const mistGLSL=roofGLSL+/* glsl */`
  uniform mat4 uToWorld;
  uniform vec3 uEye;
  uniform vec4 uAir;
  vec3 mist(vec3 col,vec2 uv) {
    if(uAir.x<.01)return col;
    float d=texture2D(tDepth,uv).r;
    vec4 endPoint=uToWorld*vec4(uv*2.-1.,2.*d-1.,1.);
    vec3 view=endPoint.xyz/max(.00001,endPoint.w)-uEye;
    float len=length(view);
    vec3 ray=view/max(.001,len);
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
    float light=0.;
    if(uFront.w>.02 && uRoof.w>.0) {
      // В каждой пробе сравнение по глубине, сглаженное четырьмя
      // соседними текселями. Шум неподвижный, повтор не «кипит».
      float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
      for(int i=0;i<8;i++) {
        vec3 p=mix(a,b,(float(i)+jitter)*.125);
        vec2 q=.5+(p.xz+uRoof.xy*(uRoof.z-p.y)+uShift)*uCanopyScale;
        float lit=texture(uBowl,vec3(q,1.-p.y/48.));
        light+=mix(1.,lit,uRoof.w)*exp2(-max(0.,p.y)*.46);
      }
      light*=.125;
    } else light=.52;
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
