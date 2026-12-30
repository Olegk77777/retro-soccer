// Три размера хлопьев. Положение привязано к полю, а объём возле камеры
// обновляется только за краем видимости. Повтор использует то же время.
import * as THREE from 'three';
import { sunRig } from './canopy.js';
import { sequence } from './match-random.js';

const broad=37120, lens=2080;
const vertex=/* glsl */`
  attribute vec4 flake;
  uniform float seconds,height,uFlood;
  uniform vec2 middle,closeMiddle;
  uniform sampler2D uCanopy;
  uniform vec2 uCanopyScale;
  varying vec2 disk;
  varying float alpha,soft,tint;
  void main() {
    bool nearLens=flake.w>1.;
    float h=fract(flake.w);
    float size=nearLens?13.:90.;
    float top=nearLens?8.:32.;
    float phase=seconds*(1.08+1.29*h)/top+flake.z;
    float y=(1.-fract(phase))*top;
    vec2 base=(flake.xy+floor(phase)*vec2(.7452,.2457))*size;
    vec2 gust=vec2(sin(seconds*.44),sin(seconds*.72+.51))*.7;
    float spin=seconds*(.84+1.63*h)+flake.x*37.;
    vec2 floatBy=vec2(sin(spin),cos(.73*spin))*(.117+.31*h);
    vec2 wind=seconds*vec2(1.14,-.31)+gust+floatBy;
    vec2 center=nearLens?closeMiddle:middle;
    vec2 place=mod(base+wind-center+size*.5,size)-size*.5;
    vec2 p=place+center;
    vec4 view=viewMatrix*vec4(p.x,y,p.y,1.);
    float d=-view.z, reach=length(place);
    float fade=1.-smoothstep(.33,.49,reach/size);
    fade*=nearLens?smoothstep(.3,1.25,d)*(1.-smoothstep(3.4,8.,d))
                  :smoothstep(.68,4.5,d)*(1.-smoothstep(39.,67.,d));
    if(fade<=.002) {gl_Position=vec4(2.,2.,2.,1.);return;}
    float sky=texture2D(uCanopy,.5+p*uCanopyScale).r;
    float pixel=max(.0001,2.*d/(height*projectionMatrix[1][1]));
    float radius=.011+.031*h*h;
    float angle=spin*1.5;
    float flutter=.54+.46*abs(cos(angle));
    float blur=1.-smoothstep(.7,3.7,d);
    float w=min(11.*pixel,max(1.01*pixel,radius*.68)+blur*pixel*2.);
    disk=position.xy;
    vec2 shape=disk*vec2(flutter*.52+.5,1.21);
    vec2 tilt=vec2(shape.x-.22*shape.y,shape.y);
    // За полевую выдержку хлопок успевает сместиться. Вблизи камеры он
    // виден короткой чертой, вдали остаётся точкой.
    vec3 fall=mat3(viewMatrix)*vec3(1.14,-(1.08+1.29*h),-.31);
    vec2 streak=fall.xy*.021;
    streak*=streak.y<0.?-1.:1.;
    float drag=length(streak)*(1.-.5*blur);
    view.xy+=w*tilt+streak/length(streak)*drag*tilt.y*smoothstep(0.,1.,drag/(3.*w));
    alpha=sky*fade*smoothstep(.0,.137,y)*(.41+.57*h)*(.61+.39*flutter);
    // Чем длиннее след, тем он прозрачнее: света на него столько же.
    alpha*=min(1.,radius*1.14/pixel)*(1.-.81*blur)*mix(1.,w/(w+drag),.75);
    soft=clamp(blur+.65*pixel/radius+.8*drag/(drag+4.*w),.17,1.);
    tint=.85+.28*h+.11*uFlood;
    gl_Position=projectionMatrix*view;
  }
`;
const fragment=/* glsl */`
  varying vec2 disk;
  varying float alpha,soft,tint;
  void main(){
    float d=dot(disk,disk);
    float coverage=1.-smoothstep(.67-.66*soft,1.,d);
    gl_FragColor=vec4(vec3(.85,.934,1.)*tint,alpha*coverage);
    #include <colorspace_fragment>
  }
`;
// На близком плане быстрый шаг и скольжение подбрасывают рыхлый снег.
// Отсчёт от контакта, а не от кадра. Тот же веер виден при обратной перемотке.
const grains=9, sprays=48;
const powderVertex=/* glsl */`
  attribute vec4 stepAt;
  attribute vec4 foot;
  uniform float height;
  varying vec2 disk;
  varying float alpha,soft,tint;
  void main(){
    float t=stepAt.z;
    float k=mod(float(gl_InstanceID),${grains}.);
    vec3 seed=fract(vec3(stepAt.xy,k)*vec3(.1081,.1292,.1278));
    seed+=dot(seed,seed.yzx+31.71);
    vec3 h=fract((seed.xxy+seed.yzz)*seed.zyx);
    vec2 axis=foot.xy,side=vec2(-axis.y,axis.x);
    float power=stepAt.w;
    float y=.022+t*((.87+1.46*h.y)*power-4.905*t);
    vec2 p=stepAt.xy-axis*(foot.z*(.8-h.z)+t*(.53+1.65*h.x)*power)
           +side*(2.*h.z-1.)*(foot.w*.78+t*power*1.17);
    vec4 view=viewMatrix*vec4(p.x,y,p.y,1.);
    float pixel=max(.0001,-2.*view.z/(height*projectionMatrix[1][1]));
    float radius=.005+h.z*h.x*.017;
    disk=position.xy;
    view.xy+=disk*max(radius,1.14*pixel);
    alpha=smoothstep(.0,.047,y)*(.46+.52*h.x)*min(1.,radius/pixel);
    soft=.48;
    tint=.69+.33*h.y;
    gl_Position=projectionMatrix*view;
  }
`;
export class Snowfall {
  constructor(scene){
    const random=sequence(12121998);
    const g=new THREE.InstancedBufferGeometry();
    g.setIndex([0,1,2,0,2,3]);
    g.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
    const points=new Float32Array((broad+lens)*4);
    for(let i=0;i<points.length;i++)points[i]=random()+(i>=4*broad && i%4===3?1:0);
    g.setAttribute('flake',new THREE.InstancedBufferAttribute(points,4));
    this.forward=new THREE.Vector3();
    this.offset=0;
    const uniforms=this.vars={...sunRig,seconds:{value:0},height:{value:720},
      middle:{value:new THREE.Vector2()},closeMiddle:{value:new THREE.Vector2()}};
    const mat=new THREE.ShaderMaterial({
      vertexShader:vertex,fragmentShader:fragment,uniforms,transparent:true,depthWrite:false
    });
    this.mesh=new THREE.Mesh(g,mat);
    this.mesh.name='Snowfall';
    this.mesh.renderOrder=5;
    this.mesh.frustumCulled=false;
    const spray=new THREE.InstancedBufferGeometry();
    spray.setIndex(g.index);
    spray.setAttribute('position',g.getAttribute('position'));
    const group=()=>new THREE.InstancedBufferAttribute(new Float32Array(4*sprays),4,false,grains)
      .setUsage(THREE.DynamicDrawUsage);
    spray.setAttribute('stepAt',group());
    spray.setAttribute('foot',group());
    const powder=this.powder=new THREE.Mesh(spray,new THREE.ShaderMaterial({
      vertexShader:powderVertex,fragmentShader:fragment,uniforms,
      depthWrite:false,transparent:true
    }));
    powder.name='Kicked snow';
    powder.frustumCulled=false;
    powder.renderOrder=5;
    powder.visible=false;
    scene.add(this.mesh,powder);
  }
  show(enabled){
    this.mesh.visible=enabled;
    if(!enabled)this.powder.visible=false;
  }
  contacts(p,t,source) {
    const {geometry:g}=this.powder,a=g.getAttribute('stepAt'),b=g.getAttribute('foot');
    const {centers:c,shapes:s,count,next=count}=source;
    let n=0;
    for(let i=0;p.y<6 && i<count && n<sprays;++i) {
      const j=4*((next+count-i-1)%count),age=t-c[j+2];
      if(age>.5)break;
      if(age<0||c[j+3]<.758||(p.x-c[j])**2+(p.z-c[j+1])**2>196)continue;
      a.setXYZW(n,c[j],c[j+1],age,c[j+3]);
      b.setXYZW(n,s[j],s[j+1],s[j+2],s[j+3]);
      n++;
    }
    this.powder.visible=n>0;
    g.instanceCount=n*grains;
    if(n)a.needsUpdate=b.needsUpdate=true;
  }
  update(camera,height,t,cover,source) {
    this.contacts(camera.position,t,source);
    const u=this.vars,d=camera.getWorldDirection(this.forward),p=camera.position;
    if(cover!=null)this.offset=cover-t;
    u.seconds.value=t+this.offset;
    u.height.value=height;
    u.middle.value.set(p.x+38*d.x,p.z+38*d.z);
    u.closeMiddle.value.set(p.x+3.6*d.x,p.z+3.6*d.z);
    this.mesh.geometry.instanceCount=p.y<6 ? broad+lens : height<600 ? Math.floor(broad*.74) : broad;
  }
}
