// На обложке в отдельной вкладке. Проверяем и физику, и графику.
import { flightPath, passPower, passTime } from '../src/ai/steering.js';

export function checkWeather({match:m,ball:b,CONFIG:C,scene,camera,crt}=window.DBG) {
  const checks=[], d=scene.userData, r=d.rain;
  const check=(v,k)=>{ if(!v) throw Error(k); checks.push(k); };
  const old=C.weather.wet, saved=localStorage.getItem('f98.weather');
  const selector=document.getElementById('set-weather');
  const toggle=document.getElementById('rain-toggle');
  const set=wet=>{
    if(wet!==C.weather.wet) toggle.click();
    check(selector.value===(wet?'rain':'dry') && d.light.wet===wet &&
      toggle.getAttribute('aria-pressed')===String(wet),'Кнопка, стадион и физика согласованы');
  };
  function simulate(wet,vertical) {
    set(wet);
    b.reset();
    b.vel.set(17,vertical,0);
    const at=[];
    flightPath(b,(x,y,z)=>{at.push([x,y,z]);},1.25,1/60);
    let diff=0, bounce=0;
    for(let i=0;i<75;i++) {
      b.update(1/60);
      const p=b.mesh.position;
      diff=Math.max(diff,Math.hypot(p.x-at[i][0],p.y-at[i][1],p.z-at[i][2]));
      if(b.landSpeed>0) bounce=Math.max(bounce,b.vel.y);
    }
    check(diff<.00001,'Прогноз на 75 шагов совпал с матчем');
    return {x:b.mesh.position.x,bounce,power:passPower(16,5),time:passTime(16,17)};
  }
  try {
    const dry=simulate(false,0), high=simulate(false,5), low=simulate(true,5), wet=simulate(true,0);
    check(wet.x>dry.x && wet.time<dry.time && wet.power<dry.power,'Мяч лучше скользит, футболист смягчает передачу');
    check(low.bounce<high.bounce && low.bounce>0,'Ниже первый отскок');
    check(!d.midges.points.visible && r.rain.visible,'Капли вместо мошкары');
    r.reset();
    const pos={x:0,z:0};
    for(let i=0;i<C.weather.splash.capacity+40;i++) r.mark(i/80,pos,1,0,.9,.15);
    const end=(C.weather.splash.capacity+39)/80;
    r.update(camera,crt.height,end,null);
    const count=r.spray.geometry.instanceCount;
    const born=r.origin.getZ(0);
    check(count>=48 && count<60 && born>0,'Из кольца взяты лишь летящие брызги');
    r.update(camera,crt.height,end-4,null);
    check(Math.abs(r.origin.getZ(0)-born+4)<.02,'При перемотке брызги вернулись на свои места');
    r.update(camera,crt.height,end+.7,null);
    check(!r.spray.geometry.instanceCount,'Капли вернулись на газон');
    r.update(camera,crt.height,end,null);
    check(r.origin.getZ(0)===born && r.spray.geometry.instanceCount===count,'Повтор той же позы после перемотки');
    set(false);
    check(!r.rain.visible && !r.spray.visible,'Сухой газон отключает обе отрисовки');
    return {checks,dry,wet,low,high};
  } finally {
    r.reset();
    b.reset();
    if(old!==C.weather.wet) toggle.click();
    if(saved==null) localStorage.removeItem('f98.weather');
    else localStorage.setItem('f98.weather',saved);
  }
}
