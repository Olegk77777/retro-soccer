// Небольшие проплешины и выбитая шипами трава. Одна команда рисования
// на поле. Положение каждой частицы зависит только от времени контакта.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { sunRig, roofGLSL } from './canopy.js';
import { strikeTrace } from './turf.js';
import { PitchDamage, STRIKE, SLIDE } from './pitch-damage.js';
import { GroundMarks } from './ground-marks.js';
import { KickSpray } from './turf-debris.js';
import { floodRig } from './floodlight.js';
import { turfBrush } from './sfx.js';

const T=CONFIG.atmosphere.pitchTexture.traces;
const vertexShader=/* glsl */`
  attribute vec4 origin;
  attribute vec4 motion;
  uniform float seconds;
  varying vec2 local;
  varying vec3 point;
  varying float tone, alpha, chip;
  float rand(float a) {return fract(sin(a*46.12+27.31)*1678.318);}
  void main(){
    float t=seconds-origin.z;
    local=position.xy;
    float n=position.z;
    chip=step(.5,n);
    float k=origin.w;
    float id=dot(origin.xy,vec2(71.17,23.4))+n*1.732;
    tone=rand(id+.5);
    vec2 dir=motion.xy, side=vec2(-dir.y,dir.x);
    float y=.008;
    vec2 p=origin.xy;
    alpha=.22+k*.56;
    if(n<.5) {
      p+=dir*position.x*motion.z + side*position.y*motion.w;
      alpha*=smoothstep(-.03,.08,t);
    } else {
      float vy=.52+rand(id)*1.82*k;
      float vx=.45+rand(id+2.)*3.*k;
      float turn=22.*t+id;
      float size=.009+.015*rand(id+3.);
      p+=dir*(vx*t-.08+tone*.15)+side*(rand(id+4.)-.5)*t*2.1;
      p+=dir*size*(position.x+.27*position.y*sin(turn))+side*size*position.y*cos(turn);
      y=.009+t*(vy-4.905*t)+position.y*.93*size*sin(turn);
      alpha=1.-smoothstep(.25,.50,t);
    }
    point=vec3(p.x,y,p.y);
    if(t<0. || y<0. || alpha<.001) gl_Position=vec4(2.,2.,2.,1.);
    else gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
  }
`;
const fragmentShader=roofGLSL+/* glsl */`
  varying vec2 local;
  varying vec3 point;
  varying float tone, alpha, chip;
  void main(){
    float a=alpha;
    vec3 c=mix(vec3(.09,.052,.027),vec3(.158,.251,.065),tone);
    if(chip<.5){
      vec2 uv=local;
      float grain=fract(sin(dot(floor(uv*vec2(24.,7.)),vec2(4.53,24.32)))*1904.13);
      float edge=length(uv)+.28*grain+.10*sin(uv.x*11.);
      a*=1.-smoothstep(.47,1.,edge);
      c=mix(vec3(.032,.042,.019),vec3(.242,.164,.081),grain*grain);
    }
    if(a<.015) discard;
    c*=mix(mix(vec3(.27,.38,.48),vec3(1.09,1.06,.97),daylight(point)),vec3(.70,.86,.92),uFlood);
    gl_FragColor=vec4(c,a);
  }
`;

export class Divots {
  constructor(scene,renderer) {
    this.scene=scene;
    this.renderer=renderer;
    this.damage=new PitchDamage();
    const geometry=new THREE.InstancedBufferGeometry();
    const v=[-1,-1,0,1,-1,0,1,1,0, -1,-1,0,1,1,0,-1,1,0];
    for(let i=1;i<=T.chips;i++) v.push(-1,-.4,i,1,-.65,i,.34,1,i);
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
    this.time={value:0};
    this.origin=new THREE.InstancedBufferAttribute(new Float32Array(4*T.capacity),4);
    this.motion=new THREE.InstancedBufferAttribute(new Float32Array(4*T.capacity),4);
    geometry.setAttribute('origin',this.origin.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('motion',this.motion.setUsage(THREE.DynamicDrawUsage));
    const material=new THREE.ShaderMaterial({
      uniforms:{...sunRig,seconds:this.time},vertexShader,fragmentShader,
      transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    });
    this.mesh=new THREE.Mesh(geometry,material);
    this.mesh.frustumCulled=false;
    this.mesh.renderOrder=-3;
    this.mesh.name='Turf marks';
    scene.add(this.mesh);
    this.spray=new KickSpray(scene,this.time,{value:0});
    this.reset();
  }

  reset() {
    this.slides=new WeakMap();
    this.damage.reset();
    this.marks?.reset();
    this.next=0;
    this.origin.array.fill(0);
    this.mesh.geometry.instanceCount=0;
    this.mesh.visible=this.spray.mesh.visible=false;
  }

  mark(t,x,z,dx,dz,power,length,width) {
    if(Math.abs(x)>=CONFIG.field.length*.5 || Math.abs(z)>=CONFIG.field.width*.5) return;
    const i=this.next;
    this.origin.setXYZW(i,x,z,t,power);
    this.motion.setXYZW(i,dx,dz,length,width);
    this.origin.needsUpdate=this.motion.needsUpdate=true;
    this.mesh.visible=true;
    this.mesh.geometry.instanceCount=Math.max(this.mesh.geometry.instanceCount,i+1);
    this.next=(i+1)%T.capacity;
  }

  show(clock,camera,height) {
    this.time.value=clock;
    // Пока видна заставка дождливого матча, готовим программы и карту.
    // Первой опоре остаётся записать след. В сухую погоду карта не нужна.
    if(!this.marks && (CONFIG.weather.wet || this.damage.count))
      this.marks=new GroundMarks(this.scene,this.renderer,this.time);
    if(this.damage.count)this.marks.update(this.damage,clock);
    this.spray.show(this.damage,this.origin,this.motion,clock,CONFIG.weather.mode);
    if(camera && this.spray.mesh.visible) {
      this.spray.lens(camera,height);
      this.spray.uniforms.uDew.value=CONFIG.weather.mode==='dry' ? floodRig.uNightKey.value.y : 0;
    }
  }

  step(match) {
    const {ball,state,replay}=match;
    const seq=ball.seq||0;
    const now=replay.elapsed;
    const wet=CONFIG.weather.wet;
    if(!replay.playing && !match.inCut && (state==='play' || state==='restart')) {
      if(seq!==this.seq && seq>0) {
        const t=strikeTrace(ball.mesh.position,ball.vel);
        if(t) {
          if(wet)this.damage.cut(now,t.x,t.z,t.dx,t.dz,t.strength,STRIKE);
          else this.mark(now,t.x,t.z,t.dx,t.dz,t.strength,.11+t.strength*.14,.076);
          turfBrush(t.strength);
        }
      }
      for(const p of match.allPlayers) {
        if(!p.tackleDir || p.tackleT<=0 || p.tackleT>CONFIG.player.tackle.time*.76) continue;
        const {x,z}=p.group.position;
        const last=this.slides.get(p);
        if(!last || now-last.t>=CONFIG.player.tackle.time) turfBrush(.45+p.tackleT*.75,true,p.group.position);
        if(last && now-last.t<CONFIG.player.tackle.time && Math.hypot(x-last.x,z-last.z)<(wet ? .235 : T.spacing)) continue;
        const {x:dx,z:dz}=p.tackleDir;
        const power=.45+p.tackleT*.75;
        if(wet)this.damage.cut(now,x+.24*dx,z+.24*dz,dx,dz,power,SLIDE);
        else this.mark(now,x+.24*dx,z+.24*dz,dx,dz,power,.32,.114);
        this.slides.set(p,{x,z,t:now});
      }
    }
    this.seq=seq;
  }
}
