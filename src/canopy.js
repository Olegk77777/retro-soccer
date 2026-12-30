// Одна проекция стадиона для всех поверхностей. На карте глубины записана
// высота самого верхнего препятствия на пути к солнцу, в том числе у мачт.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { roofMesh } from './roof-mesh.js';
import { cloudField } from './solar-cycle.js';

const R=CONFIG.atmosphere.roof;
// Даже спящему sampler2DShadow нужна текстура сравнения. В ночном
// старте, на стенде и с отключённой тенью большая карта ещё не создана.
function depthMap(w,h) {
  const map=new THREE.DepthTexture(w,h,THREE.UnsignedShortType);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.compareFunction=THREE.LessEqualCompare;
  map.needsUpdate=true;
  return map;
}
export const sunRig={
  uCanopy:{value:null}, // красный — осадки, зелёный — доля видимого неба
  uCanopyScale:{value:new THREE.Vector2(1/R.width,1/R.depth)},
  uBowl:{value:depthMap(1,1)},
  uBowlSize:{value:new THREE.Vector3(CONFIG.track.straightHalf,R.outer,R.height)},
  uShift:{value:new THREE.Vector2()},
  uRoof:{value:new THREE.Vector4(0,0,R.height,1)},
  uCloudMap:{value:null},
  uFront:{value:new THREE.Vector4(0,0,0,1)}, // сдвиг, облачность, прямой свет
  uFlood:{value:0},
  uDay:{value:0},
};
export const roofGLSL=/* glsl */`
  uniform highp sampler2DShadow uBowl;
  uniform sampler2D uCloudMap,uCanopy;
  uniform vec2 uCanopyScale,uShift;
  uniform vec4 uRoof,uFront;
  uniform float uDay,uFlood;
  float skyLight(vec3 p) {
    if(uRoof.w<=0. || uFlood>=1.)return 1.;
    float gap=texture2D(uCanopy,.5+p.xz*uCanopyScale).g;
    float light=clamp(1.+(gap-.884)*1.92,.28,1.12);
    return mix(1.,light,uRoof.w*(1.-uFlood));
  }
  float aperture(vec3 p) {
    if(uRoof.w<=.0)return 1.;
    vec2 uv=.5+(p.xz+uRoof.xy*(uRoof.z-p.y)+uShift)*uCanopyScale;
    // У самой кровли полутень уже, у газона расходится до 20–45 см.
    float r=clamp((uRoof.z-p.y)*.0046,.019,.16);
    vec2 offset=uCanopyScale*r;
    vec2 axis=uRoof.xy;
    vec2 a=offset*(vec2(.85,.36)+axis*dot(axis,vec2(.85,.36))*.19);
    vec2 b=offset*(vec2(-.36,.85)+axis*dot(axis,vec2(-.36,.85))*.19);
    float depth=1.-(p.y+.13)/48.;
    float open=texture(uBowl,vec3(uv,depth))*.24+
      .19*(texture(uBowl,vec3(uv+a,depth))+texture(uBowl,vec3(uv-a,depth))+
           texture(uBowl,vec3(uv+b,depth))+texture(uBowl,vec3(uv-b,depth)));
    return mix(1.,open,uRoof.w);
  }
  // Один и тот же просвет виден и на небе, и по движению границы на газоне.
  // Выше кровли ветер на треть быстрее. Проекция облаков не привязана к камере.
  vec2 cloudUV(vec2 p) {
    return (p-uFront.xy*1.3)*vec2(.0052,.0058)+vec2(.737,.188);
  }
  float cloudShade(float density) {
    return smoothstep(.40,.678,density+uFront.z*.45-.255);
  }
  float sunlight(vec3 p) {
    if(uFront.z<=0.)return uFront.w;
    float cloud=texture2D(uCloudMap,cloudUV(p.xz-uRoof.xy*p.y)).r;
    return uFront.w*(1.-.755*cloudShade(cloud)*smoothstep(.0,.495,uFront.z));
  }
  float daylight(vec3 p) {
    if(uFront.w<=0.)return 0.;
    return aperture(p)*sunlight(p);
  }
`;

// Координаты карты — метры над полем. Уклон округлён до 2 мм на метр
// высоты. Между перестроениями компенсируем сдвиг на высоте навеса.
// Смена камеры, пауза и движение облаков не требуют перерисовки карты.
class BowlShadow {
  constructor(mesh) {
    this.photo=new THREE.Scene();
    this.camera=new THREE.Camera();
    this.ray=new THREE.Vector2();
    this.mat=new THREE.ShaderMaterial({
      uniforms:{ray:{value:this.ray},scale:sunRig.uCanopyScale},
      side:THREE.DoubleSide,colorWrite:false,
      vertexShader:`
        uniform vec2 ray,scale;
        void main(){
          vec3 p=(modelMatrix*vec4(position,1.)).xyz;
          vec2 q=p.xz+ray*(12.-p.y);
          gl_Position=vec4(2.*scale*q,1.-p.y/24.,1.);
        }`,
      fragmentShader:'void main(){gl_FragColor=vec4(0.);}',
    });
    this.roof=this.add(mesh);
  }
  add(mesh) {
    mesh.updateWorldMatrix(true,false);
    const obj=new THREE.Mesh(mesh.geometry,this.mat);
    obj.frustumCulled=obj.matrixAutoUpdate=false;
    obj.matrix.copy(mesh.matrixWorld);
    this.photo.add(obj);
    this.dirty=true;
    return obj;
  }
  update(renderer,sun) {
    if(!sun || !sunRig.uRoof.value.w || sunRig.uFront.value.w===0)return;
    const x=Math.round(sun.x*500)/500, z=Math.round(sun.z*500)/500;
    if(!this.dirty && this.ray.x===x && this.ray.y===z)return;
    if(!this.target) {
      const w=R.width*R.texels, h=R.depth*R.texels;
      const depth=depthMap(w,h);
      this.target=new THREE.WebGLRenderTarget(w,h,{depthTexture:depth,format:THREE.RedFormat});
      sunRig.uBowl.value.dispose();
      sunRig.uBowl.value=depth;
    }
    this.ray.set(x,z);
    sunRig.uShift.value.copy(this.ray).multiplyScalar(12-R.height);
    const saved=renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.target);
      renderer.render(this.photo,this.camera);
      this.dirty=false;
    } finally {
      renderer.setRenderTarget(saved);
    }
  }
}

export function buildCanopy(scene,profile) {
  const noise=new THREE.DataTexture(cloudField(256),256,256,THREE.RedFormat);
  noise.wrapS=noise.wrapT=THREE.RepeatWrapping;
  noise.magFilter=noise.minFilter=THREE.LinearFilter;
  noise.needsUpdate=true;
  sunRig.uCloudMap.value=noise;
  const {geo,rain,plan}=roofMesh(profile);
  sunRig.uCanopy.value=rain;
  sunRig.uBowlSize.value.z=profile.height;
  const mat=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,sunRig);
    const F=CONFIG.field;
    shader.uniforms.uBounds={value:new THREE.Vector2(F.length*.5+10,F.width*.5+10)};
    const stands=CONFIG.atmosphere.stands;
    shader.uniforms.uPane={value:stands.height*Math.cos(stands.tilt)+.94};
    shader.vertexShader='attribute float luminaire; varying float vLit; varying vec3 vDeck,vNormalRoof;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\n vDeck=position; vNormalRoof=normal; vLit=luminaire;');
    shader.fragmentShader=roofGLSL+'uniform vec2 uBounds; uniform vec3 uBowlSize; uniform float uPane; varying float vLit; varying vec3 vDeck,vNormalRoof;\n'+shader.fragmentShader.replace(
      '#include <opaque_fragment>',`
        // Точка, куда луч камеры за крышей пришёл бы на земле.
        // Проверяем до деления на высоту, включая полёт камеры над кровлей.
        float drop=cameraPosition.y-vDeck.y;
        vec2 ground=vDeck.xz*cameraPosition.y-cameraPosition.xz*vDeck.y;
        if (vFogDepth<18. || all(lessThan(abs(ground),drop*uBounds))) discard;
        vec3 n=gl_FrontFacing?vNormalRoof:-vNormalRoof;
        vec3 s=normalize(vec3(uRoof.x,1.,uRoof.y));
        float diffuse=max(0.,dot(n,s));
        float sky=.5+.5*n.y;
        vec3 fill=vec3(.26,.34,.45)*(.63+.72*sky);
        vec3 key=vec3(1.35,1.19,.92)*diffuse*daylight(vDeck);
        float bank=smoothstep(.02,.66,uFlood);
        // Ночью навес снизу подсвечен линейками под карнизом, поэтому
        // у кромки он светлее, а в глубине яруса темнеет.
        vec2 way=vec2(max(0.,abs(vDeck.x)-uBowlSize.x),vDeck.z);
        float inner=max(0.,length(way)-uBowlSize.y);
        vec3 night=vec3(.10,.115,.15)+vec3(.30,.255,.19)*exp(-.30*inner)*smoothstep(.2,-.6,n.y)
          +vec3(.10,.11,.12)*max(0.,n.y);
        outgoingLight*=mix(fill+key,night,uFlood);
        if(vLit>1.)outgoingLight+=vec3(1.,.86,.63)*vLit*1.5*bank;
        else if(vLit>0.) {
          // За стеклом ложи лампы под потолком, внизу головы гостей.
          // Простенки повторяются через метр.
          float t=dot(vDeck.xz,normalize(vec2(-vNormalRoof.z,vNormalRoof.x)+1.e-5));
          float h=clamp((fract((vDeck.y-uPane)/1.02))*1.26,0.,1.);
          float px=fwidth(t);
          float cell=abs(fract(t/1.04)-.5);
          float frame=1.-smoothstep(.435-px,.455+px,cell);
          float guests=textureLod(uCloudMap,vec2(t*.093,floor((vDeck.y-uPane)/1.02)*.37+.11),0.).r;
          float room=mix(.30,1.,h)*smoothstep(-.05,.10,h-.62*smoothstep(.45,.72,guests));
          float warm=fract(sin(floor(t/3.12)*12.99+vDeck.y*0.)*43.7);
          vec3 tint=mix(vec3(1.,.62,.30),vec3(1.,.86,.66),warm);
          outgoingLight+=tint*vLit*(1.1+1.9*warm)*frame*room*bank;
        }
        #include <opaque_fragment>`);
  };
  const mesh=new THREE.Mesh(geo,mat);
  scene.add(mesh);
  const map=new BowlShadow(mesh);
  map.plan=plan;
  scene.userData.bowl=map;
  scene.userData.setRoof=next=>{
    const fresh=roofMesh(next);
    map.plan=fresh.plan;
    mesh.geometry.dispose();
    mesh.geometry=map.roof.geometry=fresh.geo;
    sunRig.uCanopy.value.dispose();
    sunRig.uCanopy.value=fresh.rain;
    sunRig.uBowlSize.value.z=next.height;
    map.dirty=true;
  };
  return mesh;
}
