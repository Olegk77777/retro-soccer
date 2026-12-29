import * as THREE from 'three';
import { CONFIG } from './config.js';

export const waterRig={
  uMirror:{value:null},
  uMirrorGain:{value:0},
};

// На вытоптанных участках между стеблями появляется тонкая плёнка.
// Перекладина и стойки вычисляются в отражённом луче по размерам рамы.
// Для стоек и прожекторов не нужна вторая отрисовка стадиона.
export const filmGLSL=/* glsl */`
  uniform vec3 uGoalFrame;
  uniform sampler2D uMirror;
  uniform float uMirrorGain;
  varying vec4 vWaterClip;
  vec3 rainFilm(vec3 base,vec2 p,float rough,float tuft,float blade,float chalk) {
    vec2 edge=uPitch.xy-abs(p);
    float mouth=exp2(-dot(vec2(edge.x*.119,p.y*.17),vec2(edge.x*.119,p.y*.17)));
    float flank=1.-smoothstep(.0,3.,min(edge.x,edge.y));
    float dirt=texture2D(uCloudMap,p*vec2(.095,.17)+.21).r;
    float fill=dirt*.53+.397*mouth+.09*flank+.27*rough+.23*tuft+.17*blade;
    float layer=smoothstep(.435,.607,fill)*(1.-chalk*.76);
    if(layer<.006)return base;

    vec2 flow=p*vec2(.73,1.7);
    float ripple=texture2D(uCloudMap,flow+uWetTime*vec2(.02,-.28)).r-.5;
    vec3 n=normalize(vec3(.023*tuft+.018*ripple,1.,.027*rough+.021*ripple));
    vec3 mirror=reflect(normalize(vec3(p.x,0.,p.y)-cameraPosition),n);
    float up=max(.0,mirror.y);
    float fresnel=.095+.9*pow(1.-up,4.);
    float bowl=smoothstep(.19,.42,up);
    vec3 reflected=mix(vec3(.078,.087,.096),mix(uSky[2],uSky[1],up),bowl);
    reflected+=vec3(.04,.05,.065)*(1.-bowl)*uFlood;
    // Зеркальный луч пересекает плоскость ворот. Засветку в луже
    // разрывают стебли и мелкие волны от дождя.
    if(mouth>.015 && abs(mirror.x)>.001) {
      float t=(sign(mirror.x)*uPitch.x-p.x)/mirror.x;
      vec2 q=vec2(abs(p.y+mirror.z*t),mirror.y*t);
      vec2 e=q-uGoalFrame.xy;
      float dist=min(length(vec2(e.x,max(e.y,0.))),length(vec2(max(e.x,0.),e.y)));
      float blur=.021+.009*t;
      float paint=1.-smoothstep(uGoalFrame.z-blur,uGoalFrame.z+blur,dist);
      reflected+=vec3(.74,.79,.82)*paint*clamp(1.-t*.042,0.,1.);
    }
    if(uFlood>0.) for(int i=0;i<4;i++) {
      vec3 l=normalize(uFloods[i]-vec3(p.x,0.,p.y));
      float cone=max(0.,dot(l,mirror));
      reflected+=mix(vec3(.7,.83,1.),vec3(1.,.72,.46),uMastPools[i].w)
        *uFlood*pow(cone,195.)*uMastPools[i].z;
    }
    if(uMirrorGain>.0) {
      vec2 screen=vWaterClip.xy/vWaterClip.w*.5+.5;
      vec2 bump=vec2(.008*ripple+.003*tuft,.013*rough+.017*ripple);
      vec4 image=texture2D(uMirror,screen+bump);
      // Полупрозрачная кромка уже смешана с чёрным при фильтрации.
      reflected=reflected*(1.-image.a*uMirrorGain)+image.rgb*uMirrorGain;
    }
    return mix(base,base*vec3(.49,.35,.28)+fresnel*reflected,.91*layer);
  }
`;

// При низкой камере на воде видны перевёрнутые фигуры. Берём сегменты
// костей, уже подготовленные для теней. Все силуэты вместе с мячом идут
// одной командой в маленькую текстуру. С трибуны этого прохода нет.
class WaterImage {
  constructor(capacity) {
    this.scene=new THREE.Scene();
    this.target=new THREE.WebGLRenderTarget(416,256);
    this.mesh=new THREE.InstancedMesh(new THREE.SphereGeometry(1,7,5),new THREE.MeshBasicMaterial(),capacity*12+1);
    this.mesh.frustumCulled=false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.scale.y=-1;
    this.scene.add(this.mesh);
    this.from=new THREE.Vector3();
    this.to=new THREE.Vector3();
    this.tint=new THREE.Color();
    this.clear=new THREE.Color();
    this.piece=new THREE.Object3D();
    waterRig.uMirror.value=this.target.texture;
  }
  build(shadows) {
    const {mesh,from,to,tint,piece}=this;
    let n=0;
    for(const {player:p} of shadows.casters) {
      if(!p?.steps||!p.group.visible)continue;
      p.group.updateWorldMatrix(true,true);
      for(const [a,b,width] of shadows.silhouette(p.steps)) {
        from.setFromMatrixPosition(a.matrixWorld);
        to.setFromMatrixPosition(b.matrixWorld);
        const r=width*.335;
        piece.position.lerpVectors(from,to,.5);
        piece.scale.set(r,.5*to.distanceTo(from)+r*.78,r);
        piece.quaternion.setFromUnitVectors(piece.up,to.sub(from).normalize());
        piece.updateMatrix();
        tint.set(a===p.steps.hips ? p.kitColor : 0x392f28).multiplyScalar(.31);
        mesh.setColorAt(n,tint);
        mesh.setMatrixAt(n++,piece.matrix);
      }
    }
    const b=shadows.ball;
    if(b?.mesh.visible) {
      b.mesh.getWorldPosition(piece.position);
      piece.scale.setScalar(CONFIG.ball.radius*b.mesh.scale.x);
      piece.updateMatrix();
      mesh.setColorAt(n,tint.set(0xb2b5af));
      mesh.setMatrixAt(n++,piece.matrix);
    }
    mesh.count=n;
    mesh.instanceMatrix.needsUpdate=true;
    if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  }
  draw(renderer,camera,shadows) {
    this.build(shadows);
    const saved=renderer.getRenderTarget(),alpha=renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    try {
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0,0);
      renderer.render(this.scene,camera);
    } finally {
      renderer.setClearColor(this.clear,alpha);
      renderer.setRenderTarget(saved);
    }
  }
}

export function wetView(renderer,camera,shadows) {
  const amount=CONFIG.weather.wet ? 1-THREE.MathUtils.smoothstep(camera.position.y,3.5,8) : 0;
  waterRig.uMirrorGain.value=amount;
  if(!amount)return;
  shadows.water??=new WaterImage(shadows.maxCasters);
  shadows.water.draw(renderer,camera,shadows);
}
