// След быстрого мяча. Телекамера держит затвор открытым около одной
// пятидесятой секунды. За это время удар в 30 м/с проносит мяч на три своих
// диаметра, и в эфире он выглядит вытянутым пятном, а не точкой, которая
// прыгает через полметра. Рисуем одно пятно вдоль пути, сам мяч резкий.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const vertexShader=/* glsl */`
  uniform vec3 uFrom,uTo;
  uniform float uRadius;
  varying vec2 vAt;
  varying float vLong;
  void main() {
    vec3 a=(viewMatrix*vec4(uFrom,1.)).xyz, b=(viewMatrix*vec4(uTo,1.)).xyz;
    vec2 d=b.xy/max(.1,-b.z)-a.xy/max(.1,-a.z);
    d=length(d)<1.e-6?vec2(1.,0.):normalize(d);
    // Длина в метрах на глубине мяча, концы скруглены радиусом.
    float len=dot(b.xy-a.xy*(b.z/a.z),d);
    float along=position.x*.5+.5;
    vAt=vec2(along*(len+2.*uRadius)-uRadius,position.y*uRadius);
    vLong=len;
    vec3 p=vec3(a.xy*(b.z/a.z)+d*vAt.x+vec2(-d.y,d.x)*vAt.y,b.z);
    gl_Position=projectionMatrix*vec4(p,1.);
  }
`;
const fragmentShader=/* glsl */`
  uniform float uRadius,uPower;
  uniform vec3 uTint;
  varying vec2 vAt;
  varying float vLong;
  void main() {
    float t=clamp(vAt.x/max(.001,vLong),0.,1.);
    float d=length(vAt-vec2(t*vLong,0.))/uRadius;
    float edge=1.-smoothstep(.55,1.,d);
    gl_FragColor=vec4(uTint,edge*uPower*(.15+.85*t));
  }
`;

export class BallTrail {
  constructor(scene) {
    this.uniforms={uFrom:{value:new THREE.Vector3()},uTo:{value:new THREE.Vector3()},
      uRadius:{value:.1},uPower:{value:0},uTint:{value:new THREE.Color()}};
    this.mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      vertexShader,fragmentShader,uniforms:this.uniforms,transparent:true,depthWrite:false,side:THREE.DoubleSide,
    }));
    this.mesh.name='Ball trail';
    this.mesh.frustumCulled=false;
    this.mesh.visible=false;
    scene.add(this.mesh);
    this.last=new THREE.Vector3();
    this.time=null;
    this.speed=new THREE.Vector3();
  }

  // Скорость берём из показанных кадров и показанного времени. Так след
  // одинаков в эфире, на замедленном повторе и при перемотке.
  update(ball,time,slow) {
    const C=CONFIG.atmosphere.trail, at=ball.mesh.position, u=this.uniforms;
    const dt=this.time===null?0:time-this.time;
    const step=dt>0 && dt<.12 ? this.speed.subVectors(at,this.last).divideScalar(dt).length() : 0;
    if(dt!==0 || this.time===null) { this.last.copy(at); this.time=time; this.v=step<60?step:0; }
    const v=this.v||0;
    this.mesh.visible=v>C.from && ball.mesh.visible;
    if(!this.mesh.visible) return;
    const r=CONFIG.ball.radius*ball.mesh.scale.x;
    const long=v*C.shutter*(slow?.45:1);
    if(dt!==0) this.dir=(this.dir||new THREE.Vector3()).copy(this.speed).normalize();
    u.uTo.value.copy(at);
    u.uFrom.value.copy(at).addScaledVector(this.dir,-long);
    u.uFrom.value.y=Math.max(r*.8,u.uFrom.value.y);
    u.uRadius.value=r*.94;
    // Свет одного мяча размазан по всему пути, поэтому длинный след бледнее.
    u.uPower.value=C.power*THREE.MathUtils.smoothstep(v,C.from,C.full)*2*r/(2*r+long);
    u.uTint.value.setScalar(C.tint);
  }
}
