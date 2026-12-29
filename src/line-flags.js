// Ткань и древки обоих помощников — один вызов отрисовки. Опору и
// направление берём с уже показанных костей. При перемотке в ту же
// секунду виден ровно тот же взмах, даже на паузе между двумя шагами.
import * as THREE from 'three';

const n=6;
const origin=new THREE.Vector3(), dir=new THREE.Vector3(), lateral=new THREE.Vector3();
const normal=new THREE.Vector3(), across=new THREE.Vector3();
const hand=new THREE.Vector3(), elbow=new THREE.Vector3(), shoulder=new THREE.Vector3();

export class LineFlags {
  constructor(scene,lines) {
    this.lines=lines;
    const colors=[], indices=[], pole=new THREE.Color('#34323b'), cap=new THREE.Color('#ffdf74');
    const ink=[new THREE.Color('#fff23c'),new THREE.Color('#ff5811')];
    for(let i=0;i<lines.length;i++) {
      // Отдельные вершины у квадратов сохраняют чёткую диагональ расцветки.
      for(let a=0;a<4;a++) {
        const j=colors.length/3;
        for(let b=0;b<4;b++) colors.push(...(a<2 ? pole : cap).toArray());
        indices.push(j,j+1,j+2,j,j+2,j+3);
      }
      for(let x=0;x<n;x++) for(let y=0;y<n;y++) {
        const j=colors.length/3;
        const color=ink[Number((x<n/2)===(y<n/2))].clone()
          .multiplyScalar(.95+.05*Math.sin(x*.87+y*.65));
        for(let b=0;b<4;b++) colors.push(...color.toArray());
        indices.push(j,j+1,j+2,j,j+2,j+3);
      }
    }
    const geo=new THREE.BufferGeometry();
    this.pos=new THREE.BufferAttribute(new Float32Array(colors.length),3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position',this.pos);
    geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    geo.setIndex(indices);
    this.mesh=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({
      vertexColors:true,side:THREE.DoubleSide,toneMapped:false
    }));
    this.mesh.name='Флажки боковых судей';
    this.mesh.frustumCulled=false;
    this.mesh.visible=false;
    scene.add(this.mesh);
  }

  update(time) {
    this.mesh.visible=this.lines.every(l=>l.body.steps && l.body.group.visible);
    if(!this.mesh.visible) return;
    this.i=0;
    for(const l of this.lines) this.write(l,time);
    this.pos.needsUpdate=true;
  }

  vertex(a,b,c) {
    this.pos.setXYZ(this.i++,
      origin.x+a*dir.x+b*normal.x+c*across.x,
      origin.y+a*dir.y+b*normal.y+c*across.y,
      origin.z+a*dir.z+b*normal.z+c*across.z);
  }

  write(l,time) {
    const leg=l.body.steps.limbs[1];
    leg.hand.getWorldPosition(hand);
    elbow.setFromMatrixPosition(leg.fore.matrixWorld);
    shoulder.setFromMatrixPosition(leg.arm.matrixWorld);
    lateral.set(-1,0,0).applyQuaternion(l.body.group.quaternion);
    dir.subVectors(hand,shoulder).normalize();
    const carry=1-THREE.MathUtils.smoothstep(dir.y,-.72,-.3);
    // Кисть слегка выносит рукоять в сторону. Даже на низком шаге
    // древко направлено за пределы силуэта и остаётся над травой.
    dir.multiplyScalar(.67).addScaledVector(elbow.subVectors(hand,elbow).normalize(),.33)
      .addScaledVector(lateral,.48*carry).normalize();
    origin.copy(hand).addScaledVector(dir,.055);
    normal.set(.82,.03,-.43*l.side);
    normal.y-=.83*(1-Math.abs(dir.y));
    normal.addScaledVector(dir,-dir.dot(normal));
    if(normal.lengthSq()<.001) normal.crossVectors(lateral,dir);
    normal.normalize();
    across.crossVectors(dir,normal);
    for(let a=0;a<4;a++) {
      const v=a%2 ? .012 : -.012, s=a<2 ? -.115 : .2, e=a<2 ? .2 : .58;
      if(a%2) {
        this.vertex(s,v,v); this.vertex(e,v,v);
        this.vertex(e,-v,v); this.vertex(s,-v,v);
      } else {
        this.vertex(s,v,v); this.vertex(e,v,v);
        this.vertex(e,v,-v); this.vertex(s,v,-v);
      }
    }
    const t=10*time+l.side*1.8;
    for(let x=0;x<n;x++) for(let y=0;y<n;y++) {
      for(let k=0;k<4;k++) {
        const u=(x+Number(k===1||k===2))/n, v=(y+Number(k>=2))/n;
        const wave=Math.sin(t-6.1*v+1.5*u)+.45*Math.cos(1.4*t-9*v-u);
        this.vertex(.2+.376*u+.033*v*wave,.35*v,.063*wave*v);
      }
    }
  }
}
