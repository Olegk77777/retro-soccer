// Один кусок капрона от стойки до стойки. На сгибах совпадают не только
// координаты, но и сами узлы, поэтому волна свободно огибает угол ворот.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { paintLight } from './stadium-light.js';

const saturate = x => THREE.MathUtils.clamp(x,0,1);

let material;
function twine() {
  if (material) return material;
  const N = CONFIG.goal.net;
  // Квадратное плетение, утолщение в узле и светлая середина шнура.
  // У тени та же карта. Уменьшенные копии гасят муар на эфирном плане.
  const size = 128, data = new Uint8Array(size * size * 4);
  const r = size * N.thread * .5;
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const u = Math.min(x+.5, size-x-.5), v = Math.min(y+.5, size-y-.5);
    const distance = Math.min(Math.min(u,v)/r, Math.hypot(u,v)/(2.05*r));
    const cover = THREE.MathUtils.clamp((1-distance)*r+.5, 0, 1);
    data.fill(Math.round(255*cover*(1-.22*distance)), (y*size+x)*4, (y*size+x+1)*4);
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  material = new THREE.MeshBasicMaterial({
    color:N.color, alphaMap:tex, transparent:true, opacity:N.opacity,
    side:THREE.DoubleSide, depthWrite:false, forceSinglePass:true,
  });
  material.onBeforeCompile = shader => {
    paintLight(shader);
    // Окантовка привязана к кромке полотна и движется вместе с ним.
    shader.vertexShader = 'attribute vec4 hem; varying vec4 vHem;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vHem=hem;');
    shader.fragmentShader = 'varying vec4 vHem;\n' +
      shader.fragmentShader.replace('#include <alphamap_fragment>', `
        #include <alphamap_fragment>
        vec4 aa=max(fwidth(vHem),vec4(.001));
        vec4 cord=clamp((vec4(.008)-vHem)/aa+.5,0.,1.)*min(vec4(1.),.019/aa);
        float edge=max(max(cord.x,cord.y),max(cord.z,cord.w));
        vec3 n=normalize(cross(dFdx(vStadium),dFdy(vStadium)));
        float light=.81+.22*abs(n.y)+.14*abs(n.x);
        diffuseColor.rgb*=light*mix(vec3(.52,.59,.48),vec3(1.),smoothstep(.02,.48,vStadium.y));
        diffuseColor.a=max(diffuseColor.a,edge*.97);
      `);
  };
  return material;
}

// Для повтора храним нормальное смещение, затем две касательные компоненты.
// Номер узла общего полотна на шве у двух панелей один, а развёртки разные.
class Panel {
  constructor(net, scene, name, cols, rows, at, axis, sign) {
    this.net = net;
    this.cols = cols+1;
    this.rows = rows+1;
    this.count = this.cols*this.rows;
    this.axis = axis;
    this.sign = sign;
    this.normal = new THREE.Vector3().setComponent(axis,sign);
    this.nodes = new Uint16Array(this.count);
    this.rest = new Float32Array(3*this.count);
    this.motion = new Float32Array(3*this.count);
    this.offset = this.motion.subarray(0,this.count);
    this.velocity = new Float32Array(this.count);
    this.positions = new Float32Array(3*this.count);
    this.asleep = true;
    const indices = [], uv = [], hem = [];
    const {cell} = CONFIG.goal.net;
    const start = at(0,0), width = at(cols,0).distanceTo(start), height = at(0,rows).distanceTo(start);
    const nu = Math.round(width/cell), nv = Math.round(height/cell);
    this.origin = start;
    this.u = at(cols,0).sub(start).multiplyScalar(cols/(width*width));
    this.v = at(0,rows).sub(start).multiplyScalar(rows/(height*height));
    for (let j=0; j<=rows; j++) for (let i=0; i<=cols; i++) {
      const k = j*this.cols+i, a = i/cols, b = j/rows;
      const node = this.nodes[k] = net.node(at(i,j));
      net.points[node].toArray(this.rest,k*3);
      if (i) net.link(node,this.nodes[k-1]);
      if (j) net.link(node,this.nodes[k-this.cols]);
      if (i && j) {
        const p = k-this.cols-1;
        indices.push(p,k-1,k,p,k,p+1);
      }
      uv.push(a*nu,b*nv);
      hem.push(a*width,(1-a)*width,b*height,(1-b)*height);
    }
    const geometry = new THREE.BufferGeometry();
    this.positions.set(this.rest);
    geometry.setAttribute('position',new THREE.BufferAttribute(this.positions,3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geometry.setAttribute('hem',new THREE.Float32BufferAttribute(hem,4));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    geometry.boundingSphere.radius += CONFIG.goal.net.visualMaxStretch;
    this.mesh = new THREE.Mesh(geometry,twine());
    this.mesh.name = 'net-'+name;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  // Глубина вдоль нормали относительно провисшего полотна. Те же два
  // треугольника, что видит камера, включая диагональ каждой ячейки.
  distance(p) {
    const x = p.x-this.origin.x, y = p.y-this.origin.y, z = p.z-this.origin.z;
    const {u,v,cols,rows,rest,axis} = this;
    const a = THREE.MathUtils.clamp(x*u.x+y*u.y+z*u.z,0,cols-1);
    const b = THREE.MathUtils.clamp(x*v.x+y*v.y+z*v.z,0,rows-1);
    const i = Math.min(cols-2, Math.floor(a)), j = Math.min(rows-2, Math.floor(b));
    const s = a-i, t = b-j, k = 3*(i+j*cols)+axis;
    const l = k+cols*3;
    const surface = rest[k]*(1-Math.max(s,t)) + rest[l+3]*Math.min(s,t) +
      (s>t ? rest[k+3]*(s-t) : rest[l]*(t-s));
    return (p.getComponent(axis)-surface)*this.sign;
  }

  wake() { this.net.awake = true; }

  // Радиус первоначального толчка невелик. Остальное полотно включится
  // с задержкой, когда до него добежит волна натяжения.
  excite(point, speed, gain=1, radius=null) {
    this.wake();
    const N = CONFIG.goal.net;
    const r = radius ?? (.24+.38*Math.min(1,Math.abs(speed)/N.impactReferenceSpeed));
    const kick = this.sign*gain*N.impactTransfer*THREE.MathUtils.clamp(speed,-N.impactMaxSpeed,N.impactMaxSpeed);
    const {velocity,pinned,points} = this.net;
    for (const id of this.nodes) {
      if (pinned[id]) continue;
      const d = points[id].distanceToSquared(point)/(r*r);
      if (d<1) velocity[3*id+this.axis] += kick*(1-d)**2;
    }
  }

  press(point, depth, dt, radius) {
    this.wake();
    const blend = 1-Math.exp(-CONFIG.goal.net.followRate*dt);
    const {shift,pinned,points} = this.net;
    for (const id of this.nodes) {
      if (pinned[id]) continue;
      const d = points[id].distanceToSquared(point)/(radius*radius);
      if (d>=1) continue;
      const k = 3*id+this.axis;
      shift[k] += (this.sign*depth*(1-d)**2-shift[k])*blend;
    }
  }

  reset() {
    this.motion.fill(0);
    this.velocity.fill(0);
    this.asleep = true;
    this.showNet(null);
  }

  sync() {
    const {nodes,axis,sign,count,motion} = this;
    const {shift,velocity} = this.net;
    this.asleep = false;
    for (let i=0; i<count; i++) {
      const k = 3*nodes[i];
      motion[i] = sign*shift[k+axis];
      motion[count+i] = shift[k+(axis+1)%3];
      motion[count*2+i] = shift[k+(axis+2)%3];
      this.velocity[i] = sign*velocity[k+axis];
    }
    this.showNet(motion);
  }

  showNet(a,b=a,t=0) {
    if (!a && !b && !this.deformed) return;
    this.deformed = !!(a || b);
    const {count,axis,sign,positions,rest} = this;
    const value = i => a===b ? a[i] : (a ? a[i]*(1-t) : 0)+(b ? b[i]*t : 0);
    if (!this.deformed) positions.set(rest);
    else for (let i=0; i<count; i++) {
      const k = 3*i+axis, l = 3*i+(axis+1)%3, m = 3*i+(axis+2)%3;
      positions[k] = rest[k]+sign*value(i);
      positions[l] = rest[l]+value(i+count);
      positions[m] = rest[m]+value(i+count*2);
    }
    this.positionsChanged();
  }

  positionsChanged() {
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.alignCords?.();
  }
}

export class GoalNet {
  constructor(scene,dir) {
    const G = CONFIG.goal, N = G.net;
    const d = G.depth-G.postRadius, w = G.width+2*G.postRadius, h = G.height+G.postRadius;
    const D = Math.ceil(d/N.sim), W = Math.ceil(w/N.sim), H = Math.ceil(h/N.sim);
    this.dir = dir;
    this.points = [];
    this.pinned = [];
    this.ties = [];
    this.keys = new Map();
    this.links = new Set();
    this.edges = [];
    this.awake = false;
    const point = (i,j,k) => new THREE.Vector3(
      dir*(CONFIG.field.length/2+G.postRadius+i*d/D),j*h/H,(k/W-.5)*w);
    this.panels = [
      new Panel(this,scene,'back',W,H,(i,j)=>point(D,j,i),0,dir),
      new Panel(this,scene,'roof',D,W,(i,j)=>point(i,H,j),1,1),
      ...[-1,1].map(side=>new Panel(this,scene,'side',D,H,(i,j)=>point(i,j,side<0?0:W),2,side)),
    ];
    this.keys = this.links = null;
    this.edges = new Uint16Array(this.edges);
    this.shift = new Float32Array(this.points.length*3);
    this.velocity = new Float32Array(this.shift.length);
    this.force = new Float32Array(this.shift.length);
    this.pinned = new Uint8Array(this.pinned);
  }

  node(p) {
    const key = p.toArray().join(',');
    if (this.keys.has(key)) return this.keys.get(key);
    const G = CONFIG.goal, N = G.net;
    const a = (Math.abs(p.x)-CONFIG.field.length/2-G.postRadius)/(G.depth-G.postRadius);
    const b = p.y/(G.height+G.postRadius), c = p.z/(G.width/2+G.postRadius);
    const id = this.points.length;
    this.keys.set(key,id);
    // Жёстко привязаны рама и низ. Верхние углы могут уступить под
    // ударом, затем подвес вытягивает их в исходное положение.
    this.pinned.push(a<1e-6 || b<1e-6);
    if (a>.999 && b>.999 && Math.abs(c)>.999) this.ties.push(id*3);
    const arch = 1-c*c, span = Math.sin(Math.PI*a), hang = Math.sin(Math.PI*b);
    const fold = Math.sin(16*p.z+9*a)*.018*Math.exp(-((b-.14)**2)/.018)*hang;
    p.y -= b*(N.sagCable*a*arch + N.sagRoof*span*(.35+.65*arch));
    p.x -= this.dir*a*(N.sagBack*hang*(.4+.6*arch)-fold);
    p.z -= c*hang*(N.sagSide*span+.035*a);
    this.points.push(p);
    return id;
  }

  link(i,j) {
    const key = Math.max(i,j)*65536+Math.min(i,j);
    if (this.links.has(key)) return;
    this.links.add(key);
    this.edges.push(3*i,3*j);
  }

  reset() {
    this.awake = false;
    this.ball = null;
    this.shift.fill(0);
    this.velocity.fill(0);
    for (const panel of this.panels) panel.reset();
  }

  // Непроникновение сферы. Нити могут обогнать отскакивающий мяч,
  // но при нагружении не могут отстать и нарисоваться у него внутри.
  wrap(panel,p,side) {
    const {axis,sign,nodes} = panel;
    const {points,pinned,shift,velocity} = this;
    const G = CONFIG.goal, s = sign*side, r = CONFIG.ball.radius;
    const center = p.getComponent(axis);
    // У угла мяч выходит сразу за две исходные плоскости. Точка нагрузки
    // доходит до общего шва и увлекает его с собой, не уезжая за край.
    const cx = this.dir*Math.min(Math.abs(p.x),CONFIG.field.length/2+G.depth);
    const cy = Math.min(p.y,G.height+G.postRadius);
    const cz = Math.sign(p.z)*Math.min(Math.abs(p.z),G.width/2+G.postRadius);
    const corner = this.ball.netContact.excited.size<2 ? 0 :
      saturate((Math.abs(cx-p.x)+Math.abs(cy-p.y)+Math.abs(cz-p.z))/.15);
    for (const id of nodes) {
      if (pinned[id]) continue;
      const a = points[id], k = 3*id;
      const depth = (center-a.getComponent(axis))*s + r;
      if (depth<=0) continue;
      // Низовой удар вытягивает слабину на траву. Первый подвижный ряд
      // ложится под мяч, иначе диагональ от нижней рамы сечёт сферу.
      if (axis!==1 && p.y<.35 && a.y<.47) {
        const lat = axis===0 ? a.z-cz : a.x-cx;
        const lower = saturate((.35-p.y)/.16)*saturate((depth-.04)/.19)*
          saturate((.45-Math.abs(lat))/.27)*saturate((.47-a.y)/.16)*Math.min(a.y-.018,.132);
        if (lower>0 && shift[k+1]>-lower) {
          shift[k+1]=-lower;
          if (velocity[k+1]>0) velocity[k+1]*=.12;
        }
      }
      const x = Math.min(Math.abs(a.x+shift[k]-p.x),Math.abs(a.x-cx));
      const y = Math.min(Math.abs(a.y+shift[k+1]-p.y),Math.abs(a.y-cy));
      const z = Math.min(Math.abs(a.z+shift[k+2]-p.z),Math.abs(a.z-cz));
      const u = axis===0 ? y : x, v = axis===2 ? y : z;
      const d2 = u*u+v*v;
      if (d2>.65*.65) continue;
      // Крутой скат у мяча, пологий переход к свободному полотну.
      const need = depth - (Math.sqrt(d2+.021)-.145)*1.03 + .031*corner;
      const j = k+axis;
      if (need>0 && need>shift[j]*s) {
        shift[j] = need*s;
        if (velocity[j]*s<0) velocity[j] *= .12;
      }
    }
  }

  update(dt) {
    if (!this.awake) return;
    const N = CONFIG.goal.net;
    const {shift,velocity,force,pinned,edges} = this;
    const steps = Math.ceil(dt*180), h = dt/steps;
    let peak = 0;
    for (let step=0; step<steps; step++) {
      force.fill(0);
      for (const k of this.ties) for (let j=k; j<k+3; j++) {
        force[j] = -shift[j]*N.cableSpring-velocity[j]*N.cableDamping;
      }
      // Рёбра считаем один раз, обе стороны получают встречный импульс.
      for (let e=0; e<edges.length; e+=2) {
        const i = edges[e], j = edges[e+1];
        const x = shift[j]-shift[i], y = shift[j+1]-shift[i+1], z = shift[j+2]-shift[i+2];
        const tension = N.spring*(1+Math.min(N.tightenMax,N.tighten*(x*x+y*y+z*z)));
        for (let a=0; a<3; a++) {
          const f = (shift[j+a]-shift[i+a])*tension + (velocity[j+a]-velocity[i+a])*N.shearDamping;
          force[i+a] += f;
          force[j+a] -= f;
        }
      }
      peak = 0;
      for (let i=0; i<pinned.length; i++) {
        if (pinned[i]) continue;
        for (let j=3*i; j<3*i+3; j++) {
          velocity[j] += (force[j]-shift[j]*N.restore-velocity[j]*N.damping)*h;
          shift[j] = THREE.MathUtils.clamp(shift[j]+velocity[j]*h,-N.visualMaxStretch,N.visualMaxStretch);
          peak = Math.max(peak,Math.abs(shift[j])+.04*Math.abs(velocity[j]));
        }
      }
      const contact = this.ball?.netContact;
      if (contact) {
        for (const panel of contact.excited) this.wrap(panel,this.ball.mesh.position,contact.side);
      }
    }
    if (peak<.001 && !this.ball?.netContact) this.reset();
    else for (const panel of this.panels) panel.sync();
    this.ball = null;
  }
}
