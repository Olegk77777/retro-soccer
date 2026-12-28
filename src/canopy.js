// Один навес над виражами и прямыми. Луч от травинки, лица или мяча
// пересекает одну и ту же плоскость кровли, поэтому нет шва на бровке.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { roofBay, roofPlan } from './daylight.js';

const R = CONFIG.atmosphere.roof;
export const sunRig = {
  uCanopy:{ value:null },
  uCanopyScale:{ value:new THREE.Vector2(1/R.width,1/R.depth) },
  // x,z — уклон луча на метр высоты, z компонента вектора — высота, w — сила тени.
  uRoof:{ value:new THREE.Vector4(0,0,R.height,1) },
  uDay:{ value:0 },
};
export const roofGLSL = /* glsl */`
  uniform sampler2D uCanopy;
  uniform vec2 uCanopyScale;
  uniform vec4 uRoof;
  uniform float uDay;
  float daylight(vec3 p) {
    vec2 uv=.5+(p.xz+uRoof.xy*(uRoof.z-p.y))*uCanopyScale;
    // Небольшая полутень даже в упор. На дальней стороне mip-карты
    // сами смягчат тонкие рёбра и не дадут им мерцать в панораме.
    float aperture=textureLod(uCanopy,uv,1.4).r;
    return p.y>=uRoof.z ? 1. : mix(1.,aperture,uRoof.w);
  }
`;

// Карту строим один раз. Она не привязана ни к углу солнца, ни к камере.
function canopyMask(plan) {
  const c=document.createElement('canvas');
  c.width=R.width*R.texels;
  c.height=R.depth*R.texels;
  const g=c.getContext('2d');
  g.fillStyle='black';
  g.fillRect(0,0,c.width,c.height);
  g.translate(c.width/2,c.height/2);
  g.scale(R.texels,R.texels);
  g.beginPath();
  for (const p of plan) g.lineTo(p.x,p.z);
  g.closePath();
  g.fillStyle='white';
  g.fill();
  const mask=new THREE.CanvasTexture(c);
  mask.flipY=false;
  mask.minFilter=THREE.LinearMipmapLinearFilter;
  return mask;
}

export function buildCanopy(scene) {
  const plan=roofPlan();
  const ridge=roofBay.findIndex(([,tip])=>tip===1);
  sunRig.uCanopy.value=canopyMask(plan);
  // Козырьки, ребра, торец, опоры и перила идут одним буфером.
  const xyz=[], rgb=[];
  const color=new THREE.Color();
  const quad=(a,b,c,d,tint,k=1)=>{
    color.set(tint).multiplyScalar(k);
    for(const p of [a,b,c,a,c,d]) {
      xyz.push(...p);
      rgb.push(color.r,color.g,color.b);
    }
  };
  const at=(p,y,t=0)=>[p.x+(p.outerX-p.x)*t,y,p.z+(p.outerZ-p.z)*t];
  const h=R.height;
  const top=CONFIG.atmosphere.stands.height*Math.cos(CONFIG.atmosphere.stands.tilt);
  for(let i=0;i<plan.length;i++){
    const a=plan[i], b=plan[(i+1)%plan.length];
    const k=1-.43*(a.tip+b.tip);
    quad(at(a,h),at(b,h),at(b,h+1.1,1),at(a,h+1.1,1),0x4d5868,k);
    quad(at(a,h),at(b,h),at(b,h+.36),at(a,h+.36),0xb0b5b9,k);
    quad(at(a,h),at(b,h),at(b,h-.12),at(a,h-.12),0x252b35);
    if(a.tip===1 || a.tip===0) {
      quad(at(a,h),at(a,h-.24),at(a,h-1.1,1),at(a,h+1.1,1),0x313a48);
      const u=at(a,h+1,1), v=at(a,top-.8,1);
      quad(u,v,[v[0]+.32,v[1],v[2]+.28],[u[0]+.32,u[1],u[2]+.28],0x424951);
    }
    // За последним рядом — стекло галереи, перила и открытые фермы.
    // Стояки лежат на внешней дуге и не повторяют зубцы козырька.
    const band=(low,high,tint,t=.99,shade=1)=>{
      quad(at(a,low,t),at(b,low,t),at(b,high,t),at(a,high,t),tint,shade);
    };
    band(top-1.45,top+.46,0x4b5865);
    band(top+.46,top+.64,0xc9c9c3);
    band(top+.64,top+2.84,0x283344);
    band(top+1.14,top+2.65,0x4e6172,.985,.62+.29*Math.cos(i*1.7));
    band(top+1.92,top+2.01,0x192433,.98);
    band(top+2.75,top+2.98,0x9ca7b1,.976);
    band(h-.61,h-.38,0x424750);
    band(h+.7,h+.92,0xb4b7bb);
    const along=j=>plan[(i+j)%plan.length];
    if(a.tip===0) {
      const next=along(ridge);
      for(const p of [a,along(roofBay.length)]) {
        quad(at(p,h-.62,1),at(p,h-.39,1),at(next,h+.85,1),at(next,h+.62,1),0x6c747f);
        quad(at(p,top+2.89,1),at(p,top+3.10,1),at(next,h-.38,1),at(next,h-.58,1),0x454c57);
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(xyz,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  const material=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  // ТВ-камера стоит на уровне кровли. Ближний козырёк не должен
  // загораживать поле, когда оператор отъезжает на общий план.
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\n if (vFogDepth < 18.) discard;');
  };
  const canopy=new THREE.Mesh(geo,material);
  scene.add(canopy);
  return canopy;
}
