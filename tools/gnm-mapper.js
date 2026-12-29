// Браузерная версия Google GNM Head OpenXR Expression Mapper v4.0.
// Apache 2.0, сведения об адаптации в models/gnm-face.LICENSE.txt.
// Все промежуточные массивы выделяем один раз на загрузку клипа.
export function makeMapper(buffer) {
  const net=new Float32Array(buffer);
  let pos=0;
  const take=n=>net.subarray(pos,pos+=n);
  function layer(cols,rows,activation='linear') {
    const kernel=take(cols*rows), bias=take(rows), out=new Float32Array(rows);
    const norm=activation==='gelu';
    const gain=norm&&take(rows),offset=norm&&take(rows);
    return input=>{
      let sum=0,squares=0;
      for(let i=0;i<rows;i++) {
        let x=bias[i];
        for(let j=0,k=i*cols;j<cols;j++)x+=input[j]*kernel[k+j];
        out[i]=activation==='relu'?Math.max(0,x):x;
        sum+=x;squares+=x*x;
      }
      if(norm){
        const mean=sum/rows,inv=1/Math.sqrt(Math.max(0,squares/rows-mean*mean)+1e-6);
        for(let i=0;i<rows;i++){
          const x=(out[i]-mean)*inv*gain[i]+offset[i];
          out[i]=.5*x*(1+Math.tanh(.79788456*x*(1+.044715*x*x)));
        }
      }
      return out;
    };
  }
  const input=new Float32Array(250), lingual=new Float32Array(12);
  const shared=layer(250,256,'gelu');
  const brow=layer(256,64,'gelu'), top=layer(64,20);
  const cheek=layer(256,128,'gelu'), mouth=layer(128,64,'gelu'), low=layer(64,43);
  const order=take(63), mask=take(63);
  const a=layer(12,128,'relu'),b=layer(128,128,'relu'),c=layer(128,64,'relu'),tip=layer(64,5);
  if(pos!==net.length)throw Error('Повреждены данные OpenXR Mapper');
  const sigmoid=x=>1/(1+Math.exp(-x));
  return (v,out)=>{
    for(let i=0;i<250;i++) input[i]=v[i<50?i:i<100?i+50:i+100];
    for(let i=0;i<12;i++)lingual[i]=v[350+i];
    const features=shared(input);
    const upper=top(brow(features)), lower=low(mouth(cheek(features)));
    for(let i=0;i<63;i++){
      const k=order[i];
      out[i]=Math.min(1,mask[i]*1.5*sigmoid(k<20?upper[k]:lower[k-20]));
    }
    const tongue=tip(c(b(a(lingual))));
    for(let i=0;i<5;i++)out[63+i]=sigmoid(tongue[i]);
    return out;
  };
}
