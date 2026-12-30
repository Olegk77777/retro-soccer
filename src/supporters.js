// Передние ряды. На зрителя приходится одна запись с координатами кресла,
// комплекцией, одеждой и характером. Сектор рисуется одним вызовом. Движение
// ног, рук, головы и шарфа считается на видеокарте от общих часов повтора.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { surfaceLight } from './stadium-light.js';
import { sequence, shirts, skin } from './terraces.js';

function fanModel() {
  const points=[], codes=[], ink=[], index=[];
  const white=new THREE.Color('#ffffff');
  function vertex(part,side,x,y,z,k,paint=white) {
    codes.push(part,side);
    ink.push(paint.r*k,paint.g*k,paint.b*k);
    points.push(x,y,z);
    return points.length/3-1;
  }
  // У туловища и головы сечения горизонтальны. У конечностей та же
  // заготовка натягивается между концами кости, y меняется от 0 до 1.
  function ring(part,side,n,rows,paint) {
    const start=points.length/3;
    for(const [j,[y,rx,rz,z,k]] of rows.entries()) for(let i=0;i<n;i++) {
      const a=2*Math.PI*i/n;
      const p=vertex(part,side,rx*Math.sin(a),y,z+rz*Math.cos(a),k*(.75+.25*Math.cos(a+.44)),paint);
      if(!j) continue;
      const q=i<n-1 ? p+1 : p+1-n;
      index.push(p-n,q-n,p,q,q-n,p);
    }
    const top=start+(rows.length-1)*n;
    for(let i=1;i<n-1;i++) index.push(top,top+i,top+i+1);
  }
  // Торс, шея, овал лица и волосы. Кепки используют цвет своего сектора.
  ring(0,0,6,[[0,.17,.13,0,.42],[.33,.21,.135,0,.83],[.47,.25,.121,0,1],[.56,.115,.095,0,.85]]);
  ring(1,0,5,[[.52,.071,.064,.006,.46],[.61,.072,.072,.02,.67]]);
  ring(2,0,6,[[.59,.078,.091,.034,.72],[.695,.114,.12,.02,1],[.784,.11,.115,.011,.9]]);
  ring(3,0,6,[[.701,.118,.097,-.024,.64],[.787,.116,.131,0,.86],[.842,.067,.079,0,1.12]]);
  for(const side of [-1,1]) {
    ring(4,side,4,[[0,.091,.095,0,1],[.57,.083,.081,0,.85]]);
    ring(5,side,4,[[.52,.057,.06,0,.71],[1,.045,.048,0,.87]]);
    ring(6,side,4,[[0,.049,.05,0,.84],[.8,.036,.036,0,1],[1.06,.059,.064,0,1]]);
    ring(7,side,4,[[0,.096,.096,0,.68],[1,.071,.068,0,1]],new THREE.Color('#474f61'));
    ring(9,side,4,[[0,.077,.079,0,.89],[1,.064,.068,0,.51]],new THREE.Color('#414a5c'));
  }
  // Тёмные спинки прерывают дальний рисунок в просветах между рядами.
  const a=points.length/3;
  const blue=new THREE.Color('#3e4756');
  for(const y of [-.18,.74,.79]) for(const x of [-.311,.311])
    vertex(10,0,x,y,-.182,y>.75 ? 1.15 : .55+.29*y,blue);
  index.push(a,a+1,a+2,a+2,a+1,a+3,a+2,a+3,a+4,a+4,a+3,a+5);
  // Полоса ткани с каймой между кистями. Несущий её зритель тянет
  // концы двумя руками. Расстояние между ними задаёт провис середины.
  for(let i=0;i<=6;i++) for(let j=0;j<3;j++) {
    const p=vertex(8,0,i/6,j*.073,0,j===0?.62:1);
    if(i && j) index.push(p-4,p-3,p-1,p-1,p-3,p);
  }
  const geo=new THREE.BufferGeometry();
  geo.setIndex(index);
  geo.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(ink,3));
  geo.setAttribute('kind',new THREE.Float32BufferAttribute(codes,2));
  return geo;
}

const pose=/* glsl */`
  attribute vec2 kind;
  attribute vec4 seat, shirt, skinTone, stripe, fan;
  uniform vec4 uStand;
  uniform vec2 uPlay;
  varying vec4 vSupport;
  uniform float uWavePhase, uWaveAmp, uWaveWidth;
  vec3 link(vec3 local,vec3 from,vec3 to){
    vec3 axis=normalize(to-from);
    vec3 right=normalize(vec3(0.,axis.z,-axis.y));
    return mix(from,to,local.y)+local.x*right+local.z*cross(right,axis);
  }
`;

const movement=/* glsl */`
  float part=kind.x, side=kind.y, seed=fan.z;
  float time=uStand.x, age=uStand.y-.12-.35*shirt.w;
  float same=step(.5,uStand.z*stripe.w);
  float goal=smoothstep(0.,.4,age)*(1.-smoothstep(4.8,8.6,age));
  float joy=same*goal, loss=(1.-same)*goal;
  float attention=max(0.,uStand.w*stripe.w);
  float waveAngle=seat.w-uWavePhase;
  float wave=uWaveAmp*(1.-smoothstep(0.,uWaveWidth*.87,abs(atan(sin(waveAngle),cos(waveAngle)))));
  float breath=sin(time*(1.87+fan.w*.47)+seed*23.);
  float chant=sin(time*2.49+seat.w*3.+3.6*seed+.95*shirt.w);
  float rise=clamp(joy+wave+.51*attention+step(.86,fan.w)*.68*(1.-loss),0.,1.);
  float bounce=max(0.,sin(age*(10.+3.*seed)));
  vec3 hip=vec3(.026*breath+.045*chant*rise,.56+.31*rise+.119*bounce*joy,.08*rise);
  float sway=.026*breath+.071*chant*rise;
  float lean=.064+.08*attention+.144*loss+.02*breath;
  vec3 shoulder=hip+vec3(sway,.472,lean*.72);
  float scarf=1.-step(.16,seed);
  float claps=step(.39,seed)*smoothstep(-.25,.51,chant+.38*attention)*(1.-loss);
  float clap=sin(time*(12.8+seed*3.5)+seed*31.);
  float arms=clamp(wave+joy*(.76+.24*breath)+scarf*(.62+.38*chant)+.2*attention,0.,1.)*(1.-loss);
  float both=step(.36,fan.w);
  float pulse=sin(time*6.+seed*14.+side*1.41);
  float lift=arms*mix(.58+.35*side*breath,1.,max(both,scarf))+.075*joy*pulse;
  lift=clamp(lift,0.,1.);
  vec3 elbow=shoulder+vec3(.235*side,-.247,.15);
  vec3 palm=shoulder+vec3(.123*side,-.403,.38);
  elbow=mix(elbow,shoulder+vec3(.253*side,-.17,.19),claps);
  palm=mix(palm,shoulder+vec3((.083+.069*clap)*side,.035,.412),claps);
  elbow=mix(elbow,shoulder+vec3(.34*side,.208,.134),lift);
  palm=mix(palm,shoulder+vec3((.35+.051*breath)*side,.485,.17+.072*chant),lift);
  if(scarf>.5){
    elbow=shoulder+vec3(.293*side,-.172+.414*arms,.138);
    palm=shoulder+vec3(.392*side,-.014+.477*arms,.371-.174*arms);
  }
  vec3 body=position;
  vec3 knee=hip+vec3(side*.118,-.094-.34*rise,.312-.161*rise);
  vSupport=vec4(0.);
  if(part<.5) vSupport=vec4(position.xy,-1.,seed);
  if(part>1.5 && part<2.5) vSupport=vec4(position.xy,position.z+.5,joy);
  if(part>7.5 && part<8.5) vSupport=vec4(position.xy,-2.,shirt.w);
  if(part<3.5) {
    body+=hip+vec3(sway,0.,lean)*position.y*1.54;
    if(part>.5){
      vec2 toBall=uPlay-seat.xz;
      float scan=clamp(dot(toBall,vec2(fan.y,-fan.x))/max(length(toBall),1.),-.83,.83);
      float ca=sqrt(1.-scan*scan);
      body.xz+=vec2(ca*position.x+scan*position.z,ca*position.z-scan*position.x)-position.xz;
      body.y-=loss*.082;
      body.z+=attention*.022;
    }
  } else if(part<5.5) {
    body=link(position,shoulder+vec3(side*.17,0.,0.),elbow);
  } else if(part<6.5) {
    body=link(position,elbow,palm);
  } else if(part<7.5) {
    body=link(position,hip+vec3(side*.09,0.,0.),knee);
  } else if(part>9.5) {
    body=position;
  } else if(part>8.5) {
    body=link(position,knee,vec3(side*.132,.015,.284-.157*rise));
  } else {
    float slack=sin(3.14159265*position.x);
    body=palm+vec3((position.x-.5)*.86,position.y-.084-.055*slack,.04+slack*.046*breath);
    if(scarf<.5) body=vec3(0.);
  }
  vec3 paint=shirt.rgb;
  if(part>.5 && part<3.5) paint=skinTone.rgb;
  if(part>2.5 && part<3.5) paint=fan.w>.79 ? stripe.rgb : mix(vec3(.017,.012,.009),vec3(.22,.118,.06),shirt.w*shirt.w);
  if(part>4.5 && part<6.5) paint=skinTone.rgb;
  if(part>6.5 && part<7.5) paint=vec3(1.);
  if(part>7.5 && part<8.5) paint=mix(stripe.rgb,vec3(.92,.89,.85),.18);
  if(part>8.5) paint=vec3(1.);
  vColor.rgb*=paint*(.72+.35*shirt.w+.079*joy+.16*wave);
  if(part<9.5) body*=skinTone.w;
  vec3 transformed=seat.xyz+vec3(fan.y*body.x+fan.x*body.z,body.y,-fan.x*body.x+fan.y*body.z);
`;

function fanShader(shader) {
  surfaceLight(shader,'crowd');
  Object.assign(shader.uniforms,this.userData.clock);
  shader.vertexShader=pose+shader.vertexShader.replace('#include <begin_vertex>',movement);
  shader.fragmentShader='varying vec4 vSupport;\n'+shader.fragmentShader.replace('#include <color_fragment>',/* glsl */`
    #include <color_fragment>
    if(vSupport.z>.55){
      vec2 g=vec2(abs(vSupport.x),vSupport.y);
      float eye=length((g-vec2(.04,.711))*vec2(35.,77.));
      float lip=length((g-vec2(0.,.637))*vec2(27.,108.-63.*vSupport.w));
      float brow=length((g-vec2(.044,.732))*vec2(23.,88.));
      float beard=1.-smoothstep(.6,.652,g.y);
      float weight=.62*(1.-smoothstep(.62,1.4,eye))+.7*(1.-smoothstep(.58,1.22,lip));
      weight+=.33*(1.-smoothstep(.57,1.,brow))+.24*beard;
      diffuseColor.rgb*=1.-min(.8,weight);
    } else if(vSupport.z< -1.5) {
      float u=vSupport.x;
      float band=step(.125,vSupport.y)+step(u,.12)+step(.88,u);
      band+=step(.865,fract(11.*u))*step(.76,vSupport.w);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.76,.72,.65)*diffuse,min(1.,band));
    } else if(vSupport.z<-.5) {
      float k=abs(vSupport.y-.487);
      if(vSupport.w<.32) diffuseColor.rgb*=.75+.25*step(.46,fract((vSupport.x+.037)*14.));
      if(k<.016 && vSupport.w>.45) diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.84,.78)*diffuse,.67);
      if(length(vec2(abs(vSupport.x)-.082,vSupport.y-.38))<.024) diffuseColor.rgb*=.56;
    }
  `);
}

export class Supporters {
  constructor(scene,stands,teams) {
    const S=CONFIG.atmosphere.stands, cfg=S.front;
    const seed=sequence(9807),pick=a=>a[Math.floor(seed()*a.length)];
    const model=fanModel(),palettes=[0,1].map(i=>
      new THREE.Color(teams?.[i]?.colors?.primary || (i?'#496187':'#dddbd4')));
    const clock=this.clock={...scene.userData.wave.uniforms,
      uStand:{value:new THREE.Vector4(0,-10,0,0)},uPlay:{value:new THREE.Vector2()}};
    this.view=new THREE.Frustum();
    this.projection=new THREE.Matrix4();
    this.sectors=[];
    this.count=0;
    this.goalTime=-100;
    const base=new THREE.Vector3();
    for(const s of stands) {
      const yaw=s.rotation.y;
      const length=s.geometry.parameters.width-S.seamOverlap;
      const batches=Math.ceil(length/cfg.block);
      for(let strip=0;strip<batches;strip++) {
        const seat=[],shirt=[],skinTone=[],stripe=[],fan=[],rows=[];
        const bounds=new THREE.Box3();
        const width=length/batches;
        const offset=strip*width-length/2;
        for(let row=0;row<cfg.rows;row++) for(let j=0;j<Math.floor(width/cfg.space);j++) {
          const x=offset+cfg.space*(j+.5+.27*(row%2)+.12*(seed()-.5));
          const sector=(s.material.map.offset.x+(x+s.geometry.parameters.width/2)/S.textureWorldWidth)*6;
          const aisle=sector-Math.floor(sector);
          if(aisle<.095 || aisle>.987 || seed()<.044) continue;
          s.localToWorld(base.set(x,-S.height/2,0));
          base.y=cfg.base+row*cfg.rise;
          const front=.042-row*cfg.step;
          base.x+=front*Math.sin(yaw);
          base.z+=front*Math.cos(yaw);
          const team=Number(base.x>0);
          const turn=yaw+(seed()-.5)*.53;
          bounds.expandByPoint(base);
          seat.push(base.x,base.y,base.z,Math.atan2(base.z,base.x));
          rows[row]=seat.length/4;
          const primary=palettes[team];
          const fabric=seed()<.42?primary:new THREE.Color(pick(shirts));
          shirt.push(fabric.r,fabric.g,fabric.b,seed());
          const tone=new THREE.Color(pick(skin));
          skinTone.push(tone.r,tone.g,tone.b,.86+.18*seed());
          stripe.push(primary.r,primary.g,primary.b,team===0?-1:1);
          fan.push(Math.sin(turn),Math.cos(turn),seed(),seed());
        }
        const geo=new THREE.InstancedBufferGeometry();
        geo.index=model.index;
        for(const [name,attr] of Object.entries(model.attributes)) geo.setAttribute(name,attr);
        for(const [name,array] of Object.entries({seat,shirt,skinTone,stripe,fan}))
          geo.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(array),4));
        geo.instanceCount=seat.length/4;
        const center=s.localToWorld(new THREE.Vector3(offset+width*.5,-S.height/2,0));
        center.y=cfg.base+cfg.rise*cfg.rows*.5+.66;
        geo.boundingSphere=new THREE.Sphere(center,Math.hypot(.5*width,3.5)+.45);
        this.count+=geo.instanceCount;
        const mat=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
        mat.color=s.material.color;
        mat.userData.clock=clock;
        mat.onBeforeCompile=fanShader;
        const mesh=new THREE.Mesh(geo,mat);
        mesh.userData.rows=rows;
        bounds.max.y+=2.36;
        mesh.userData.bounds=bounds.expandByScalar(.47);
        mesh.name='Передние ряды';
        this.sectors.push(mesh);
        scene.add(mesh);
      }
    }
  }

  cheer(team,at) {
    this.goalTeam=team===0?-1:1;
    this.goalTime=at;
  }

  update(camera,m,time,height) {
    const C=CONFIG.atmosphere.stands.front;
    const b=m.ball.mesh.position;
    const danger=Math.max(0,Math.min(1,(Math.abs(b.x)-22)/26));
    if(!m.fixture.goals.length && !m.shootout?.result && !m.fixture.series) this.goalTime=-100;
    this.clock.uStand.value.set(time,time-this.goalTime,this.goalTeam||0,
      -Math.sign(b.x)*m.teams[0].side*danger);
    this.clock.uPlay.value.set(b.x,b.z);
    // Если высота зрителя меньше нескольких пикселей, оставляем дальний
    // рисунок трибуны. Над полем видны лишь несколько ближних секторов.
    const projection=height*camera.projectionMatrix.elements[5]*.5;
    this.view.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const s of this.sectors) {
      const sphere=s.geometry.boundingSphere;
      const d=Math.max(1,camera.position.distanceTo(sphere.center)-.35*sphere.radius);
      const pixels=projection*1.65/d;
      s.visible=pixels>C.pixels && this.view.intersectsBox(s.userData.bounds);
      const rows=s.userData.rows;
      const level=pixels>C.full ? rows.length-1 : pixels>C.medium ? 1 : 0;
      s.geometry.instanceCount=rows[level] ?? rows[rows.length-1] ?? 0;
    }
  }
}
