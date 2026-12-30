const N=68;
const clamp=x=>Math.min(1,Math.max(0,x));

// В GNM v4 движение глаз приходит отдельно от 383 параметров выражения.
// Последние две оси вращения из четырёх описывают левый и правый глаз.
// Используем пределы EyeLookConverter и ослабляем поворот при смыкании.
function gaze(out,rotations) {
  if(rotations?.length!==4||!rotations.every(v=>v?.length===3&&v.every(Number.isFinite)))
    throw Error('Ожидаются повороты четырёх суставов GNM Head');
  for(let i=0;i<2;i++){
    const v=rotations[2+i];
    const a=Math.hypot(...v),s=a?Math.sin(.5*a)/a:0;
    const [x,y,z]=v.map(k=>s*k),w=Math.cos(.5*a);
    const deg=180/Math.PI*clamp(2-2*out[12+i]);
    const pitch=deg*Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y));
    const yaw=deg*Math.asin(Math.max(-1,Math.min(1,2*(w*y-z*x))));
    out[14+i]=clamp(pitch/30);
    out[16+i]=clamp(yaw/(i?30:35));
    out[18+i]=clamp(-yaw/(i?35:30));
    out[20+i]=clamp(-pitch/15);
    out[12+i]=clamp(out[12+i]-.5*out[14+i]);
  }
}

function rowsOf(data) {
  const f=Array.isArray(data)?data:(data?.openxr??data?.frames??data?.expression??data?.expressions);
  if(!Array.isArray(f)||!f.length)throw Error('Не найдена мимика. Выбери файл с записью движения лица.');
  return typeof f[0]==='number'?[f]:f;
}

function* decode(data,rig,mapper) {
  const fps=data?.fps??30;
  if(!(Number.isFinite(fps)&&fps>=1&&fps<=240))throw Error('Нужна частота от 1 до 240 кадров/с');
  const rows=rowsOf(data),pca=rows[0]?.length===383;
  if(pca&&!mapper)throw Error('Для 383 коэффициентов GNM нужен OpenXR Mapper');
  if(pca&&data.rotations && data.rotations.length!==rows.length)
    throw Error('Число поворотов и кадров мимики не совпадает');
  const names=(!pca && data.names)||rig.map(m=>m.name);
  if(!Array.isArray(names)||names.length!==N||new Set(names).size!==N)
    throw Error('Нужны 68 разных имён OpenXR');
  const order=rig.map(m=>names.indexOf(m.name));
  if(order.includes(-1))throw Error('Незнакомые каналы OpenXR');
  if(rows.length>64*1024*1024/(4*N))throw Error('Мимика превышает 64 МБ');
  const values=new Float32Array(N*rows.length);
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(row?.length!==(pca?383:N)||!row.every?.(Number.isFinite))
      throw Error('Кадр '+(i+1)+' должен содержать 68 или 383 числа');
    if(pca){
      const out=values.subarray(N*i,N*i+N);
      mapper(row,out);
      if(data.rotations)gaze(out,data.rotations[i]);
      if(!out.every(Number.isFinite))throw Error('Неверная амплитуда в кадре '+(i+1));
    } else for(let j=0;j<N;j++)values[N*i+j]=clamp(row[order[j]]);
    // На длинной записи отдаём время браузеру между группами кадров.
    if((i+1)%(pca?64:4096)===0)yield;
  }
  // Для смены игрока сохраняем исходные коэффициенты. Повторный
  // проход через 68 каналов потерял бы часть нюансов записи.
  const source=pca?{expression:rows,rotations:data.rotations}:null;
  return {values,fps,count:rows.length,pca,source};
}

export function readClip(data,rig,mapper) {
  const frames=decode(data,rig,mapper);
  let result=frames.next();
  while(!result.done)result=frames.next();
  return result.value;
}

export function sampleClip(clip,time,out) {
  const x=Math.min(clip.count-1,Math.max(0,time*clip.fps));
  const i=Math.floor(x), j=Math.min(i+1,clip.count-1), f=x-i;
  for(let k=0;k<N;k++) out[k]=(1-f)*clip.values[i*N+k]+f*clip.values[j*N+k];
}

// Вывод np.save для одного лица. Только числовые данные в порядке C.
// Здесь нет исполнения Python, десериализации объектов и отправки файла.
const text=new TextDecoder();
export function arrayFromNpy(buffer) {
  const view=new DataView(buffer);
  if(buffer.byteLength<10 || view.getUint8(0)!==147 ||
      text.decode(new Uint8Array(buffer,1,5))!=='NUMPY')throw Error('Это не файл NumPy');
  const prefix=view.getUint8(6)===1?10:12;
  if(view.getUint8(6)>3 || buffer.byteLength<prefix)throw Error('Неизвестная версия NumPy');
  const length=prefix===10?view.getUint16(8,true):view.getUint32(8,true);
  if(length>65536||prefix+length>buffer.byteLength)throw Error('Повреждён заголовок NumPy');
  const header=text.decode(new Uint8Array(buffer,prefix,length));
  const shape=header.match(/'shape':\s*\(([\d\s,]*)\)/)?.[1].split(',').filter(s=>s.trim()).map(Number);
  const type=header.match(/'descr':\s*'<([fi][48])'/)?.[1];
  const Type={f4:Float32Array,f8:Float64Array,i4:Int32Array,i8:globalThis.BigInt64Array}[type];
  if(!Type||!shape||shape.length>4||!header.match(/'fortran_order':\s*False/))
    throw Error('Нужен числовой массив NumPy в порядке C');
  if(buffer.byteLength%Type.BYTES_PER_ELEMENT || (prefix+length)%Type.BYTES_PER_ELEMENT)
    throw Error('Неполный файл NumPy');
  const arr=new Type(buffer,prefix+length);
  if(shape.reduce((n,s)=>n*s,1)!==arr.length)throw Error('Неполный файл NumPy');
  if(arr.length===1)return Number(arr[0]);
  if(!type.startsWith('f'))throw Error('Для мимики нужны float32 или float64');
  const cols=shape[shape.length-1];
  if(![3,68,383].includes(cols))throw Error('Ожидается GNM Head v4 или OpenXR');
  // Разрешаем дополнительную ось размера 1 до или после оси времени.
  // Несколько лиц в одном кадре перемешали бы движения разных людей.
  const dims=shape.slice(0,cols===3?-2:-1);
  if(dims.length>2||dims.filter(n=>n!==1).length>1)throw Error('Нужна запись одного лица');
  const frames=[];
  if(cols===3) {
    if(shape[shape.length-2]!==4)throw Error('Нужны четыре поворота GNM Head');
    for(let i=0;i<arr.length;i+=12)frames.push(Array.from({length:4},(_,j)=>arr.subarray(i+3*j,i+3*j+3)));
  } else {
    for(let i=0;i<arr.length;i+=cols)frames.push(arr.subarray(i,i+cols));
  }
  return frames;
}

// У np.savez смещения находятся в конце ZIP. Читаем только нужные
// числовые массивы в памяти, без распаковки файлов на диск.
export async function arraysFromNpz(bytes) {
  const d=new DataView(bytes);
  const u16=i=>d.getUint16(i,true),u32=i=>d.getUint32(i,true);
  let end=bytes.byteLength-22;
  const first=Math.max(0,end-65535);
  while(end>=first && u32(end)!==0x06054b50)end--;
  if(end<first||u32(end+16)+u32(end+12)>end)throw Error('Не найден каталог NPZ');
  const data={};
  let at=u32(end+16),budget=64*1024*1024;
  for(let i=0;i<u16(end+10);i++){
    if(at+46>end||u32(at)!==0x02014b50||at+46+u16(at+28)>end)
      throw Error('Повреждён каталог NPZ');
    const name=text.decode(new Uint8Array(bytes,at+46,u16(at+28)));
    const offset=u32(at+42),size=u32(at+20),length=u32(at+24),method=u16(at+10);
    at+=46+u16(at+28)+u16(at+30)+u16(at+32);
    if(!/^(expression|expressions|openxr|rotations|fps)\.npy$/.test(name))continue;
    if((budget-=length)<0)throw Error('Мимика в NPZ превышает 64 МБ');
    if(offset+30>end||u32(offset)!==0x04034b50||method!==u16(offset+8))
      throw Error('Повреждён массив NPZ');
    const start=offset+30+u16(offset+26)+u16(offset+28);
    if(start+size>u32(end+16)||(method===0&&size!==length))throw Error('Неполный массив NPZ');
    let content=bytes.slice(start,start+size);
    if(method===8){
      if(typeof DecompressionStream==='undefined')throw Error('В этом браузере нужен NPZ без сжатия');
      const stream=new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      const reader=stream.getReader(),raw=new Uint8Array(length);
      let written=0;
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        if(written+value.length>length){await reader.cancel();throw Error('Неверная длина NPZ');}
        raw.set(value,written);
        written+=value.length;
      }
      if(written!==length)throw Error('Неполный массив NPZ');
      content=raw.buffer;
    }else if(method!==0)throw Error('Неизвестное сжатие NPZ');
    data[name.slice(0,-4)]=arrayFromNpy(content);
  }
  return data;
}

let mapping;
async function loadMapper(){
  const {makeMapper}=await import('./gnm-mapper.js?v=receive143');
  const r=await fetch('./models/gnm-mapper.bin?v=receive143');
  if(!r.ok)throw Error('Не удалось загрузить OpenXR Mapper');
  return makeMapper(await r.arrayBuffer());
}
export async function loadClip(file,rig,current=()=>true){
  if(file.size>64*1024*1024)throw Error('Для стенда выбери клип до 64 МБ');
  const data=/\.npy$/i.test(file.name)?{frames:arrayFromNpy(await file.arrayBuffer())}:
    /\.npz$/i.test(file.name)?await arraysFromNpz(await file.arrayBuffer()):JSON.parse(await file.text());
  if(rowsOf(data)[0]?.length===383) mapping??=await loadMapper();
  const parts=decode(data,rig,mapping);
  let now=performance.now();
  while(current()){
    const part=parts.next();
    if(part.done)return part.value;
    if(performance.now()-now>12){
      await new Promise(done=>setTimeout(done,0));
      now=performance.now();
    }
  }
}
