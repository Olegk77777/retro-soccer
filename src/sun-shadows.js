// Солнечные силуэты. Рисуем в один вызов отрезки между суставами уже
// показанной позы. Трафарет не даёт наложившимся рукам и ногам затемнить
// один пиксель несколько раз. Сам матч и скелет эти расчёты не меняют.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { sunRig, roofGLSL } from './canopy.js';
import { surfaceLight } from './stadium-light.js';

const vertexShader=/* glsl */`
  attribute vec4 segment;
  attribute vec3 shape;
  varying vec2 vLocal;
  varying vec3 vSize;
  varying float vFringe;
  varying vec3 vPoint;
  void main(){
    vec2 delta=segment.zw-segment.xy;
    float l=length(delta);
    vec2 dir=l<.0001 ? vec2(0.,1.) : delta/l;
    float r=max(shape.x,shape.y)+.035;
    vLocal=vec2((position.x+.5)*(l+2.*r)-r,position.y*2.*r);
    vSize=vec3(l,shape.xy);
    vFringe=shape.z;
    vec2 p=segment.xy+dir*vLocal.x+vec2(-dir.y,dir.x)*vLocal.y;
    vPoint=vec3(p.x,.013,p.y);
    gl_Position=projectionMatrix*viewMatrix*vec4(vPoint,1.);
  }
`;
const fragmentShader=roofGLSL+/* glsl */`
  uniform float strength;
  varying vec2 vLocal;
  varying vec3 vSize;
  varying float vFringe;
  varying vec3 vPoint;
  void main(){
    float x=clamp(vLocal.x,0.,vSize.x);
    float r=mix(vSize.y,vSize.z,x/max(.001,vSize.x));
    float d=length(vLocal-vec2(x,0.))-r;
    float blur=max(.013,fwidth(d)*.58);
    // Сначала твёрдая часть ВСЕХ силуэтов, затем ещё свободная кромка.
    // Иначе полупрозрачная граница локтя прорезает тень корпуса.
    if (vFringe<.5 && d>-.55*blur) discard;
    float a=(1.-smoothstep(-blur,blur,d))*strength*daylight(vPoint);
    if(a<.012) discard;
    gl_FragColor=vec4(.003,.009,.018,a);
  }
`;

// Вблизи силуэт из отрезков выдают углы на локтях и коленях. Ближним
// фигурам кладём на газон их же сетку: вершина уже стоит в показанной
// позе, остаётся сдвинуть её по лучу солнца до земли. Трафарет общий.
const crowd=8, closeFrom=.115, closeTo=.10;      // доля высоты кадра
class FigureShadows {
  constructor(scene,power) {
    this.ray={value:new THREE.Vector2()};
    const make=()=>{
      const mat=new THREE.MeshBasicMaterial({
        transparent:true,depthWrite:false,fog:false,side:THREE.DoubleSide,forceSinglePass:true,
        stencilWrite:true,stencilFunc:THREE.NotEqualStencilFunc,stencilRef:1,stencilZPass:THREE.ReplaceStencilOp,
      });
      mat.onBeforeCompile=shader=>{
        Object.assign(shader.uniforms,sunRig,{strength:power,uRay:this.ray});
        shader.vertexShader='uniform vec2 uRay;\nvarying vec3 vPoint;\n'+shader.vertexShader.replace('#include <project_vertex>',
          `vec4 land=modelMatrix*vec4(transformed,1.);
          land.xz-=uRay*max(0.,land.y);
          land.y=.013;
          vPoint=land.xyz;
          vec4 mvPosition=viewMatrix*land;
          gl_Position=projectionMatrix*mvPosition;`);
        shader.fragmentShader=roofGLSL+'uniform float strength;\nvarying vec3 vPoint;\n'+shader.fragmentShader.replace(
          '#include <opaque_fragment>',`float dark=strength*daylight(vPoint);
          if(dark<.012)discard;
          gl_FragColor=vec4(.003,.009,.018,dark);`);
      };
      return mat;
    };
    const skin=make(), cap=make();
    this.near=new Map();
    this.ranked=[];
    this.slots=Array.from({length:crowd},()=>{
      const parts=['kitMesh','skinMesh','faceMesh','cap'].map(key=>{
        const m=key==='cap'?new THREE.Mesh(undefined,cap):new THREE.SkinnedMesh(undefined,skin);
        m.name='Sun silhouette';
        m.key=key;
        m.frustumCulled=m.matrixAutoUpdate=m.matrixWorldAutoUpdate=m.visible=false;
        m.renderOrder=-2;
        // Границы тела three.js хочет знать для порядка рисования.
        if(m.isSkinnedMesh)m.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,.95,0),1.4);
        scene.add(m);
        return m;
      });
      return {parts};
    });
  }

  // Кому сейчас нужна подробная тень. Небольшой запас между порогами не
  // даёт ей меняться туда-обратно на границе.
  pick(casters,camera) {
    const list=this.ranked, was=this.near;
    list.length=0;
    if(camera) for(const {player:p} of casters) {
      if(!p?.steps || !p.kitMesh || !p.group.visible)continue;
      const range=camera.position.distanceTo(p.group.position);
      const size=.9*camera.projectionMatrix.elements[5]/Math.max(.5,range);
      if(size>(was.has(p)?closeTo:closeFrom))list.push([size,p]);
    }
    list.sort((a,b)=>b[0]-a[0]);
    if(list.length>crowd)list.length=crowd;
    was.clear();
    for(const [size,p] of list)was.set(p,size);
    return was;
  }

  show(sun) {
    this.ray.value.set(sun.x,sun.z);
    for(let i=0;i<crowd;i++) {
      const p=this.ranked[i]?.[1];
      for(const m of this.slots[i].parts) {
        const from=!p?null:m.key==='cap'?p.hair?.cap:p[m.key];
        m.visible=!!from?.geometry;
        if(!m.visible)continue;
        m.geometry=from.geometry;
        m.matrixWorld.copy(from.matrixWorld);
        m.morphTargetInfluences=from.morphTargetInfluences;
        m.morphTargetDictionary=from.morphTargetDictionary;
        if(m.isSkinnedMesh) {
          m.skeleton=from.skeleton;
          m.bindMode=from.bindMode;
          m.bindMatrix.copy(from.bindMatrix);
          m.bindMatrixInverse.copy(from.bindMatrixInverse);
        }
      }
    }
  }
  // Программы собираем под обложкой. Для них нужна настоящая сетка: число
  // форм лица и фигуры входит в вариант шейдера.
  warm(p) {
    this.ranked=[[1,p]];
    this.show({x:0,z:0});
    this.near.set(p,1);
    this.hide();
  }
  hide() {
    if(!this.near.size && !this.slots[0].parts[0].visible)return;
    this.near.clear();
    for(const {parts} of this.slots)for(const m of parts)m.visible=false;
  }
}

export class SunShadows {
  constructor(scene,maxCasters) {
    this.goals=scene.userData.goals;
    this.flags=scene.userData.corners.flags;
    this.crew=scene.userData.press;
    // Сетка деформируется в физике ворот. Проецируем на газон её же
    // вершины, вместе с провисанием и волной после попадания.
    this.net=new THREE.Group();
    this.net.matrixAutoUpdate=false;
    const thread=new THREE.MeshBasicMaterial({
      alphaMap:this.goals.panels[0].mesh.material.alphaMap,
      color:0x101815, opacity:.42, transparent:true, depthWrite:false,
      side:THREE.DoubleSide, forceSinglePass:true,
    });
    thread.onBeforeCompile=shader=>surfaceLight(shader,'net');
    for(const panel of this.goals.panels) {
      const net=new THREE.Mesh(panel.mesh.geometry,thread);
      net.renderOrder=-1;
      this.net.add(net);
    }
    scene.add(this.net);
    const capacity=2*(16*maxCasters+this.crew.length*2+this.goals.frames.length+this.goals.supports.length+2*this.flags.length+5);
    const geo=new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry());
    this.segments=new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4);
    this.shapes=new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3);
    geo.setAttribute('segment',this.segments.setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('shape',this.shapes.setUsage(THREE.DynamicDrawUsage));
    geo.instanceCount=0;
    this.power={value:0};
    this.figures=new FigureShadows(scene,this.power);
    const mat=new THREE.ShaderMaterial({
      vertexShader, fragmentShader, uniforms:{...sunRig,strength:this.power},
      transparent:true, depthWrite:false, side:THREE.DoubleSide, forceSinglePass:true,
      stencilWrite:true, stencilFunc:THREE.NotEqualStencilFunc,
      stencilRef:1, stencilZPass:THREE.ReplaceStencilOp,
    });
    this.mesh=new THREE.Mesh(geo,mat);
    this.mesh.frustumCulled=false;
    this.mesh.visible=false;
    this.mesh.renderOrder=-2;
    scene.add(this.mesh);
    this.a=new THREE.Vector3();
    this.b=new THREE.Vector3();
    this.c=new THREE.Vector3();
  }

  line(a,b,r1,r2=r1) {
    const {x,z}=this.sun;
    this.segments.setXYZW(this.count,a.x-x*a.y,a.z-z*a.y,b.x-x*b.y,b.z-z*b.y);
    this.shapes.setXYZ(this.count++,r1,r2,0);
  }

  bone(from,to,r1,r2) {
    this.line(this.a.setFromMatrixPosition(from.matrixWorld),
      this.b.setFromMatrixPosition(to.matrixWorld),r1,r2);
  }

  update(sun,casters,ball,camera) {
    this.net.visible=this.mesh.visible=!!sun;
    if(!sun) {this.figures.hide();return;}
    const near=this.figures.pick(casters,camera);
    if(this.x!==sun.x || this.z!==sun.z) {
      this.x=sun.x; this.z=sun.z;
      this.net.matrix.set(1,-sun.x,0,0, 0,0,0,.005, 0,-sun.z,1,0, 0,0,0,1);
      this.net.matrixWorldNeedsUpdate=true;
    }
    this.sun=sun;
    this.count=0;
    const {a,b,c}=this;
    for(const anchor of casters) {
      const p=anchor.player, rig=p?.steps;
      if(!rig || !p.group.visible) continue;
      p.group.updateWorldMatrix(true,true);
      if(near.has(p)) continue;
      const tall=p.tall || 1;
      // Голова продолжается выше сустава, в том числе у лежащего вратаря.
      a.setFromMatrixPosition(rig.neck.matrixWorld);
      b.setFromMatrixPosition(rig.head.matrixWorld);
      c.subVectors(b,a).normalize().multiplyScalar(.117*tall).add(b);
      this.line(b,c,.093*tall,.108*tall);
      this.line(a,b,.071);
      this.bone(rig.hips,rig.chest,.14*tall,.163*tall);
      this.bone(rig.chest,rig.neck,.167*tall,.109*tall);
      for(const leg of rig.limbs) {
        this.bone(rig.chest,leg.arm,.115,.084);
        this.bone(leg.arm,leg.fore,.084,.052);
        this.bone(leg.fore,leg.hand,.055,.045);
        this.bone(leg.upper,leg.lower,.116,.067);
        this.bone(leg.lower,leg.foot,.076,.047);
        this.bone(leg.foot,leg.toe,.062,.063);
      }
    }
    this.figures.show(sun);
    for(const frame of this.goals.frames) this.line(frame.a0,frame.a1,CONFIG.goal.postRadius);
    for(const {a0,a1,radius} of this.goals.supports) this.line(a0,a1,radius);
    // Полоса от печатного борта до проекции его верхней кромки.
    // Маска общая с людьми — две тени на земле не суммируются.
    const {field:F,boards:B}=CONFIG;
    const x=F.length*.5+B.marginX, z=F.width*.5+B.marginZ;
    const h=.5*(B.visualHeight||B.height);
    for(const s of [-1,1]) {
      this.line(a.set(-x,h,z*s),b.set(x,h,z*s),.125+h*Math.abs(sun.z));
      this.line(a.set(x*s,h,-z),b.set(x*s,h,z),.125+h*Math.abs(sun.x));
    }
    for(const {x,z,eye,headX,headZ} of this.crew) {
      this.line(a.set(x,0,z),b.set(headX,eye-.21,headZ),.22,.25);
      this.line(b,c.set(headX,eye+.06,headZ),.119,.115);
    }
    for(const f of this.flags) {
      const pos=f.group.position;
      f.flag.getWorldPosition(a);
      this.line(pos,a,.028);
      b.copy(a).addScaledVector(c.setFromMatrixColumn(f.group.matrixWorld,0),.36);
      this.line(a,b,.104,.114);
    }
    // Проекция сферы вытянута вдоль луча, особенно заметно вечером.
    const p=ball.mesh.position, r=CONFIG.ball.radius*ball.mesh.scale.x;
    const l=Math.hypot(sun.x,sun.z);
    c.set(sun.x,0,sun.z).multiplyScalar((Math.hypot(1,l)-1)*r/Math.max(.001,l));
    a.copy(p).sub(c);
    b.copy(p).add(c);
    a.y+=ball.mount.position.y;
    b.y+=ball.mount.position.y;
    this.line(a,b,r);
    this.segments.array.copyWithin(4*this.count,0,4*this.count);
    this.shapes.array.copyWithin(3*this.count,0,3*this.count);
    for(let i=this.count;i<2*this.count;i++) this.shapes.setZ(i,1);
    this.mesh.geometry.instanceCount=2*this.count;
    this.segments.needsUpdate=this.shapes.needsUpdate=true;
  }
}
