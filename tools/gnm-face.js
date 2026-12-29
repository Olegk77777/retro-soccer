// Стенд принимает выход OpenXRConversion для GNM Head v4.
// Привязка к сетке игрока подготовлена в build-gnm-face.py.
// Измерения односторонние. Слева у игрока = справа для зрителя.
const N=68;
const clamp=x=>Math.min(1,Math.max(0,x));

// У GNM Head и у этих двух костей GLB в исходной стойке совпадают
// оси (+Y вверх, +Z вперёд). Между кадрами идём по короткой дуге.
export function withHeadPose(head,clip,age,draw){
  const turns=clip?.source?.rotations;
  if(!turns)return draw();
  const x=Math.min(clip.count-1,age%(clip.count/clip.fps)*clip.fps);
  const i=Math.floor(x),j=Math.min(i+1,clip.count-1);
  const neck=head.parent;
  const n=neck.quaternion.clone(),h=head.quaternion.clone();
  function rotation([x,y,z]){
    const a=Math.hypot(x,y,z),s=a?Math.sin(.5*a)/a:0;
    return h.clone().set(s*x,s*y,s*z,Math.cos(.5*a));
  }
  function sample(k){return rotation(turns[i][k]).slerp(rotation(turns[j][k]),x-i);}
  try {
    neck.quaternion.multiply(sample(0));
    head.quaternion.multiply(sample(1));
    return draw();
  }finally{
    neck.quaternion.copy(n);
    head.quaternion.copy(h);
    neck.updateWorldMatrix(true,true);
  }
}

export function readRig(buffer,positions) {
  const view=new DataView(buffer);
  let fingerprint=2166136261;
  for(const b of new Uint8Array(positions.buffer,positions.byteOffset,positions.byteLength))
    fingerprint=Math.imul(fingerprint^b,16777619);
  if(view.getUint32(0)!==0x474e4d34 || view.getUint32(4,true)*3!==positions.length ||
     view.getUint32(8,true)!==(fingerprint>>>0))
    throw Error('Движения записаны для другой сетки. Обнови страницу.');
  const decoder=new TextDecoder();
  let offset=12;
  const muscles=[];
  for(let i=0;i<N;i++) {
    const name=decoder.decode(new Uint8Array(buffer,offset,24)).replace(/\0+$/,'');
    const scale=view.getFloat32(offset+24,true),count=view.getUint32(offset+28,true);
    offset+=32;
    const index=new Uint16Array(count);
    for(let j=0;j<count;j++) index[j]=view.getUint16(offset+2*j,true);
    const delta=new Int8Array(buffer,offset+2*count,3*count);
    offset+=count*5;
    muscles.push({name,index,delta,scale});
  }
  if(offset!==buffer.byteLength) throw Error('Неполная таблица GNM');
  return muscles;
}

// Одно рабочее лицо для выбранного игрока. Не клонируем 68 полных
// атрибутов и не меняем буферы, которыми пользуются партнёры.
export function bindRig(base,rig) {
  const geo=new base.constructor();
  geo.setIndex(base.index);
  for(const [key,a] of Object.entries(base.attributes))
    geo.setAttribute(key,key==='position'||key==='normal'?a.clone():a);
  geo.morphAttributes=base.morphAttributes;
  geo.morphTargetsRelative=true;
  const rest=base.attributes.position.array;
  const {position,normal}=geo.attributes;
  geo.computeVertexNormals();
  const fix=base.attributes.normal.array.map((x,i)=>x-normal.array[i]);
  const last=new Float32Array(N).fill(-1);
  const lookup=Object.fromEntries(rig.map((r,i)=>[r.name,i]));
  function deform(values) {
    if(last.every((v,i)=>v===values[i]))return;
    last.set(values);
    const p=position.array;
    p.set(rest);
    for(let k=0;k<N;k++){
      const {index,delta,scale,name}=rig[k];
      let strength=values[k];
      if(!strength)continue;
      if(name==='lips_toward')strength*=values[lookup.jaw_drop];
      if(name.startsWith('tongue_')){
        const gap=values[lookup.jaw_drop]*(1-values[lookup.lips_toward]);
        strength*=name==='tongue_out'?clamp((gap-.34)/.57):clamp(gap*2);
        if(name==='tongue_down'||name==='tongue_up')strength*=1-values[lookup.tongue_out];
      }
      const s=strength*scale;
      for(let i=0;i<index.length;i++) {
        const j=index[i]*3;
        p[j]+=s*delta[i*3];
        p[j+1]+=s*delta[i*3+1];
        p[j+2]+=s*delta[i*3+2];
      }
    }
    position.needsUpdate=true;
    geo.computeVertexNormals();
    for(let i=0;i<fix.length;i++)normal.array[i]+=fix[i];
  }
  // Вызывается после updateEyes. В конце кадра возвращаем ровно те же
  // материалы и веса. Альбом и другие ракурсы не наследуют тестовую позу.
  return function renderPose(face,values,render,pca=false) {
    const mat=face.material.userData;
    const controls=mat.controls;
    if(face.geometry!==base || !controls)return render();
    const get=name=>values[lookup[name]];
    const both=part=>(get(part+'_l')+get(part+'_r'))*.5;
    function eye(side,out){
      // Полное моргание через Head v4 и Mapper даёт 0,66–0,67 и
      // немного прищура. Калибруем ход века только на игровой сетке.
      // Ползунок и исходная запись сохраняют показания конвертера.
      const raw=get('eyes_closed_'+side);
      const blink=pca?clamp(raw*1.52):raw;
      const tight=get('lid_tightener_'+side);
      out.set(.4*(get('eyes_look_left_'+side)-get('eyes_look_right_'+side)),
        .28*(get('eyes_look_down_'+side)-get('eyes_look_up_'+side)),
        blink,.53*Math.max(0,tight-(pca?.18*blink:0))-.26*get('upper_lid_raiser_'+side));
    }
    deform(values);
    const weights=face.morphTargetInfluences, saved=weights.slice(), m=face.morphTargetDictionary;
    const state=[mat.gaze,mat.action,mat.expression,mat.muscles];
    const restore=state.map(x=>x.clone());
    try {
      face.geometry=geo;
      eye('l',controls.left);
      eye('r',controls.right);
      const jaw=get('jaw_drop'),open=jaw*(1-get('lips_toward'));
      weights[m.shout]=weights[m.press]=weights[m.smile]=0;
      weights[m.mouthPucker]=weights[m.mouthUpperUp]=weights[m.mouthLowerDown]=weights[m.tongueUp]=0;
      weights[m.jawOpen]=jaw;
      controls.parted.value=.0175*open+.006*both('upper_lip_raiser')+.004*both('lower_lip_depressor');
      mat.gaze.set(0,0,0);
      mat.action.set(0,0,0,0);
      mat.expression.set(0,0,0);
      mat.muscles.set(both('brow_lowerer'),both('lip_corner_puller'),0,0);
      return render();
    } finally {
      face.geometry=base;
      for(let i=0;i<saved.length;i++)weights[i]=saved[i];
      state.forEach((v,i)=>v.copy(restore[i]));
      controls.left.set(0,0,0,0);
      controls.right.set(0,0,0,0);
      controls.parted.value=0;
    }
  };
}
