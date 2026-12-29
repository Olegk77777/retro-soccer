// Для вратарей кисть под рукавом заменяется цельной перчаткой с лентой
// на запястье и пятью отдельными пальцами. Все части рисуются одним мешем.
// В координатах кости +Y направлен к пальцам, +Z идёт внутрь ладони.
// Черновая точка X=.836 в позе привязки — уже костяшки, запястье X=.775.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { addRim } from './rimlight.js';

export const GLOVES={color:'#e8e4d8',cuff:'#c8402f'};
const matCache=new Map();
let geoCache=null;

function gloveGeometry() {
  if(geoCache)return geoCache;
  const pos=[],uv=[],idx=[],seams=[];
  // Шов развёртки располагаем со стороны большого пальца. Совмещённым
  // вершинам вернём общую нормаль, чтобы не было разрыва на свету.
  const rounded=(v,power)=>Math.sign(v)*Math.abs(v)**power;
  function part(rows,segments,power) {
    let start=null,prev;
    for(const [x,y,z,rx,rz,v,bend=0,turn=0] of rows) {
      const base=pos.length/3;
      start??=base;
      seams.push([base,base+segments]);
      const c=Math.cos(bend),s=Math.sin(bend), ct=Math.cos(turn),st=Math.sin(turn);
      for(let i=0;i<=segments;i++) {
        const a=i*2*Math.PI/segments;
        const w=rx*rounded(Math.cos(a),power);
        const h=rz*rounded(Math.sin(a),power);
        pos.push(x+w*ct-h*s*st,y-w*st-h*s*ct,z+h*c);
        uv.push(i/segments,v);
        if(prev!=null && i<segments) {
          const j=prev+i,k=base+i;
          idx.push(j,k,k+1,j,k+1,j+1);
        }
      }
      prev=base;
    }
    for(const first of [true,false]) {
      const end=first?start:prev;
      const [x,y,z,,,v]=rows[first ? 0:rows.length-1];
      const o=pos.length/3;
      pos.push(x,y,z);uv.push(.5,v);
      for(let i=0;i<segments;i++) {
        const k=end+i;
        if(first)idx.push(o,k,k+1);else idx.push(o,k+1,k);
      }
    }
  }
  // Запястье чуть заходит под эластичный манжет формы.
  part([
    [0,-.143,0,.031,.027,.003],[0,-.139,0,.040,.035,.017],
    [0,-.129,0,.042,.037,.055],[0,-.108,0,.041,.035,.117],
    [0,-.076,0,.039,.030,.154],[0,-.071,0,.037,.028,.171],
    [0,-.064,0,.038,.026,.292],[0,-.053,0,.045,.027,.338],
    [0,-.039,0,.051,.027,.415],[0,-.018,0,.055,.026,.519],
    [0,-.005,0,.056,.024,.574],[0,.004,.002,.054,.022,.615],
    [0,.012,.003,.047,.016,.631]
  ],24,.79);
  part([
    [0,-.12,0,.041,.034,.177],[0,-.117,0,.045,.039,.185],
    [0,-.112,0,.046,.040,.197],[0,-.083,0,.044,.037,.263],
    [0,-.078,0,.043,.036,.279],[0,-.076,0,.039,.031,.283]
  ],24,.89);
  // Мягкая дуга каждого пальца строится по длине и углу сгиба.
  // Накладки чуть толще на проксимальной и средней фалангах.
  for(const [x,len,rad,angle,spread] of [
    [.038,.079,.0147,.72,.006],[.012,.084,.0148,.76,.001],
    [-.014,.079,.0145,.83,-.002],[-.038,.067,.0135,.95,-.007]
  ]) {
    const rows=[];
    for(const [u,k] of [[0,.78],[.13,1],[.28,1.03],[.39,.96],[.44,.88],
      [.50,.98],[.65,.98],[.71,.9],[.77,.94],[.86,.9],[.92,.79],[.98,.49],[1,.18]]) {
      const a=u*angle;
      rows.push([x+spread*u,.002+len*Math.sin(a)/angle,
        .001+len*(1-Math.cos(a))/angle,rad*k,.018*k,.642+.345*u,a]);
    }
    part(rows,12,.76);
  }
  // Скос у основания большого пальца. Отдельная накладка на кончике.
  part([
    [.022,-.059,.002,.017,.019,.644,.25,.71],
    [.038,-.047,.007,.022,.022,.692,.32,.66],
    [.050,-.034,.015,.021,.020,.754,.45,.53],
    [.059,-.021,.026,.018,.018,.8,.55,.36],
    [.062,-.012,.034,.016,.016,.826,.67,.14],
    [.062,-.003,.040,.017,.016,.89,.83,-.09],
    [.059,.006,.049,.014,.013,.951,.94,-.32],
    [.056,.009,.055,.007,.007,.985,1.03,-.37]
  ],14,.82);
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const a=g.attributes.normal,n=new THREE.Vector3(),b=new THREE.Vector3();
  for(const [l,r] of seams) {
    n.fromBufferAttribute(a,l).add(b.fromBufferAttribute(a,r)).normalize();
    a.setXYZ(l,n.x,n.y,n.z);a.setXYZ(r,n.x,n.y,n.z);
  }
  geoCache=g;
  return g;
}

function gloveTexture(color,cuff) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const ctx=canvas.getContext('2d');
  const rect=(x,y,w,h,tint)=>{ctx.fillStyle=tint;ctx.fillRect(x,y,w,h);};
  const dark='#182339',edge='rgba(11,22,38,.55)',bright='rgba(255,255,243,.67)';
  const seam=(x,y,w)=>{
    rect(x,y,w,2,edge);rect(x,y+2,w,1,bright);
    for(let i=x+3;i<x+w-3;i+=7) rect(i,y+4,4,1.3,bright);
  };
  rect(0,0,512,512,color);
  rect(0,0,512,147,cuff);
  // Резинка, торец ленты и тёмная застёжка на тыльной стороне.
  for(let i=1;i<512;i+=5) {
    rect(i,0,2,91,'rgba(18,12,29,.33)');rect(i+2,0,1.5,91,'rgba(255,255,255,.31)');
  }
  rect(0,91,512,55,dark);rect(0,96,512,44,cuff);
  rect(301,98,150,40,dark);rect(312,103,128,30,'#303a47');
  for(let i=0;i<5;i++)rect(320+i*9,109,4,17,color);
  rect(448,97,5,43,color);seam(0,94,512);seam(0,133,512);
  // Матовый латекс с тонкой фактурой на ладони, рельефные панели с тыла.
  rect(0,148,256,364,'rgba(248,213,161,.22)');
  for(let row=0;row<61;row++)for(let i=0;i<256;i+=6)
    rect(i+row%2*3,149+row*6,1.4,1.65,'rgba(68,38,18,.18)');
  for(const x of [0,255,508]) {
    rect(x,150,4,362,'rgba(14,27,46,.34)');rect(x,153,1,359,bright);
  }
  const stripe=(y,h,fill)=>{
    ctx.fillStyle=fill;ctx.beginPath();
    for(const [x,v] of [[282,0],[396,-19],[479,0],[479,h],[396,h-19],[282,h]])
      ctx.lineTo(x,y+v);
    ctx.closePath();ctx.fill();
  };
  stripe(203,62,dark);stripe(207,54,cuff);
  stripe(216,7,bright);stripe(237,8,dark);
  for(let j=0;j<4;j++) {
    const x=302+j*41;
    rect(x,274,37,35,edge);rect(x+2,275,33,30,color);
    rect(x+3,276,31,3,bright);
  }
  for(const y of [333,405,451,493]) {
    rect(260,y,244,7,edge);
    rect(269,y+7,225,3,bright);
  }
  rect(269,354,227,29,cuff);rect(269,377,227,8,dark);
  rect(273,359,220,5,bright);
  // Мелкие вариации света не расходуют случайность игрового матча.
  const dots=ctx.getImageData(0,0,512,512),pixels=dots.data;
  let seed=97;
  for(let i=0;i<pixels.length;i+=4) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=(seed/4294967296-.5)*(i<512*147*4?23:13);
    for(let j=0;j<3;j++)pixels[i+j]+=noise;
  }
  ctx.putImageData(dots,0,0);
  const tex=new THREE.CanvasTexture(canvas);
  tex.colorSpace=THREE.SRGBColorSpace;
  tex.flipY=false;
  tex.anisotropy=4;
  return tex;
}

function material(color, cuff) {
  const key = `${color}|${cuff}`;
  if (matCache.has(key)) return matCache.get(key);
  const tex = gloveTexture(color, cuff);
  const m = new THREE.MeshLambertMaterial({ map: tex, emissiveMap: tex });
  // Тот же уровень самосвечения, что у формы: перчатка — снаряжение, а не кожа
  m.emissive.setScalar(CONFIG.player.emissive.kit);
  m.userData.latex=true;
  addRim(m, CONFIG.atmosphere.rim.gearScale);
  matCache.set(key, m);
  return m;
}

const _mRel = new THREE.Matrix4();

/**
 * Посадить перчатки на кисти вратаря. Возвращает массив мешей (пустой, если
 * костей нет — тогда игрок просто остаётся без перчаток, а не падает).
 * look.gloves / look.glovesCuff в составе задают цвета; нет данных — базовые.
 */
export function attachGloves(model, look) {
  const out = [];
  model.updateMatrixWorld(true);
  const geo = gloveGeometry();
  const mat = material(
    (look && look.gloves) || GLOVES.color,
    (look && look.glovesCuff) || GLOVES.cuff,
  );
  for (const side of ['Left', 'Right']) {
    const bone = model.getObjectByName(`mixamorig${side}Hand`);
    if (!bone) continue;
    // Масштаб арматуры — из матрицы кости ОТНОСИТЕЛЬНО МОДЕЛИ (см. шапку)
    const rel = _mRel.copy(model.matrixWorld).invert().multiply(bone.matrixWorld);
    const e = rel.elements;
    const sx = Math.hypot(e[0], e[1], e[2]) || 1;
    const sy = Math.hypot(e[4], e[5], e[6]) || 1;
    const sz = Math.hypot(e[8], e[9], e[10]) || 1;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.set(1 / sx, 1 / sy, 1 / sz);
    // Левая и правая — зеркальные: большой палец обязан смотреть ВПЕРЁД у
    // обеих. Зеркалим по X кости — это и есть ось, по которой руки зеркальны
    // (замер в шапке файла). Прежний код зеркалил по Z, то есть переворачивал
    // перчатку вверх ногами. Порядок обхода three.js правит сам: при
    // отрицательном определителе матрицы он меняет лицевую сторону.
    if (side === 'Left') mesh.scale.x *= -1;
    mesh.frustumCulled = false;   // скелет уводит вершины мимо исходной рамки
    bone.add(mesh);
    out.push(mesh);
  }
  return out;
}
