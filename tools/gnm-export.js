// Обратная проба для установленной на ПК библиотеки google/GNM.
// Только числовые параметры. Модель, материалы и волосы остаются в игре.
export function makeHead(bytes) {
  if(bytes.byteLength<8)throw Error('Неполная таблица GNM Head');
  const view=new DataView(bytes);
  const n=view.getUint32(4,true),decoder=new TextDecoder();
  if(view.getUint32(0)!==0x48454434 || !n ||
    bytes.byteLength!==8+16*n+4*(170*n+383*68))throw Error('Неполная таблица GNM Head');
  const names=Array.from({length:n},(_,i)=>
    decoder.decode(new Uint8Array(bytes,8+16*i,16)).replace(/\0+$/,''));
  const shapes=new Float32Array(bytes,8+16*n,n*170);
  const moves=new Float32Array(bytes,8+16*n+4*170*n);
  return (shape,rig,{count,values,fps,source})=>{
    if(count*648*4+1024>64*1024*1024)throw Error('Клип для ПК получится больше 64 МБ. Выбери фрагмент короче.');
    const identity=new Float32Array(count*253), expression=new Float32Array(count*383);
    const rotations=new Float32Array(count*12);
    const channels=Object.fromEntries(rig.map((r,i)=>[r.name,i]));
    // Первые 170 коэффициентов задают голову, прочие оставляем нейтральными.
    // В GNM все аргументы должны иметь одинаковую длину.
    for(let i=0;i<n;i++){
      const value=names[i]==='neutral'?1:shape[names[i]]??0;
      for(let j=0;j<170;j++)identity[j]+=value*shapes[170*i+j];
    }
    for(let t=0;t<count;t++){
      if(t)identity.set(identity.subarray(0,170),253*t);
      if(source){
        expression.set(source.expression[t],383*t);
        if(source.rotations)for(let j=0;j<4;j++)rotations.set(source.rotations[t][j],12*t+j*3);
        continue;
      }
      for(let i=0;i<68;i++){
        const value=values[t*68+i];
        if(!value)continue;
        for(let j=0;j<383;j++)expression[383*t+j]+=value*moves[383*i+j];
      }
      // Угол поворота в радианах, сначала шея и голова, затем глаза.
      for(let i=0;i<2;i++){
        const eye=part=>values[t*68+channels['eyes_look_'+part+(i?'_r':'_l')]];
        const offset=t*12+6+i*3;
        rotations[offset]=(30*eye('down')-15*eye('up'))*Math.PI/180;
        rotations[offset+1]=((35-5*i)*eye('left')-(30+5*i)*eye('right'))*Math.PI/180;
      }
    }
    return {identity,expression,rotations,count,fps};
  };
}

const encoder=new TextEncoder();
function numpy(values,shape) {
  // Заголовок NumPy 1.0 целиком помещается в 128 байт для наших четырёх форм.
  const header="{'descr': '<f4', 'fortran_order': False, 'shape': ("+shape.join(', ')+"), }";
  const out=new Uint8Array(128+values.byteLength);
  out.set([147,78,85,77,80,89,1,0,118,0]);
  out.set(encoder.encode(header.padEnd(117,' ')+'\n'),10);
  out.set(new Uint8Array(values.buffer,values.byteOffset,values.byteLength),128);
  return out;
}

const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);
  return v;
});
function crc32(data) {
  let sum=-1;
  for(const byte of data)sum=(sum>>>8)^crcTable[(sum^byte)&255];
  return ~sum;
}

// NPZ без сжатия. Достаточно обычного ZIP с четырьмя числовыми массивами.
export function archive({identity,expression,rotations,count,fps}) {
  const files=[
    ['identity',identity,[count,253]],['expression',expression,[count,383]],
    ['rotations',rotations,[count,4,3]],['fps',Float32Array.of(fps),[]],
  ].map(([key,values,shape])=>({name:encoder.encode(key+'.npy'),data:numpy(values,shape)}));
  const end=files.reduce((n,f)=>n+30+46+2*f.name.length+f.data.length,0);
  const out=new Uint8Array(end+22),view=new DataView(out.buffer);
  const u16=(at,v)=>view.setUint16(at,v,true),u32=(at,v)=>view.setUint32(at,v,true);
  let at=0;
  for(const f of files) {
    f.start=at;
    u32(at,0x04034b50);
    u16(at+4,20);
    u16(at+12,33);
    u32(at+14,crc32(f.data));
    u32(at+18,f.data.length);
    u32(at+22,f.data.length);
    u16(at+26,f.name.length);
    out.set(f.name,at+30);
    out.set(f.data,at+30+f.name.length);
    at+=30+f.name.length+f.data.length;
  }
  const catalog=at;
  for(const f of files) {
    u32(at,0x02014b50);
    u16(at+4,20);
    out.set(out.subarray(f.start+4,f.start+30),at+6);
    u32(at+42,f.start);
    out.set(f.name,at+46);
    at+=46+f.name.length;
  }
  u32(end,0x06054b50);
  u16(end+8,files.length);
  u16(end+10,files.length);
  u32(end+12,end-catalog);
  u32(end+16,catalog);
  return out.buffer;
}
